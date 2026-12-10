'use strict';
// End-to-end smoke test: starts the server on a temp database and walks the main workflow.
const os = require('os'), path = require('path'), fs = require('fs'), assert = require('assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mq-'));
process.env.DB_PATH = path.join(dir, 't.sqlite');
process.env.MIN_ADVANCE_DAYS = '0';
const { createServer, seed } = require('../server/index');
seed();
const srv = createServer();

function client(port) {
  let cookie = '';
  return async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: r.status, ...(await r.json()) };
  };
}
const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

srv.listen(0, async () => {
  const port = srv.address().port;
  try {
    const admin = client(port), pat = client(port), pat2 = client(port), doc = client(port), staff = client(port);
    let r = await pat('POST', '/api/auth/login', { email: 'patient@mediqueue.test', password: 'wrong' });
    assert.equal(r.status, 401);
    r = await admin('POST', '/api/auth/login', { email: 'admin@mediqueue.test', password: 'Admin@123', role: 'patient' });
    assert.equal(r.code, 'WRONG_PORTAL');
    assert.ok((await admin('POST', '/api/auth/login', { email: 'admin@mediqueue.test', password: 'Admin@123', role: 'admin' })).success);
    assert.equal((await pat('GET', '/api/admin/users')).status, 401);
    assert.ok((await pat('POST', '/api/auth/login', { email: 'patient@mediqueue.test', password: 'Patient@123', role: 'patient' })).success);
    assert.equal((await pat('GET', '/api/admin/users')).status, 403);
    assert.ok((await pat2('POST', '/api/auth/register', { name: 'Second Patient', email: 'p2@x.com', password: 'longenough1' })).success);

    // find the next weekday so a schedule exists
    let d = new Date(); d.setDate(d.getDate() + 1); while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1);
    const date = fmt(d);
    const doctors = (await pat('GET', '/api/doctors')).data; const did = doctors[0].id;
    const slots = (await pat('GET', `/api/slots?doctor_id=${did}&date=${date}`)).data.slots;
    assert.equal(slots.length, 8);
    r = await pat('POST', '/api/appointments', { doctor_id: did, date, time: slots[0].time });
    assert.ok(r.success, r.message);
    r = await pat2('POST', '/api/appointments', { doctor_id: did, date, time: slots[0].time });
    assert.equal(r.code, 'SLOT_TAKEN');

    // fill the day, then waitlist + cancellation fulfilment
    for (let i = 1; i < slots.length; i++) {
      const s = client(port); await s('POST', '/api/auth/register', { name: 'Filler ' + i, email: `f${i}@x.com`, password: 'longenough1' });
      assert.ok((await s('POST', '/api/appointments', { doctor_id: did, date, time: slots[i].time })).success);
    }
    assert.ok((await pat2('POST', '/api/waitlist', { doctor_id: did, date })).success);
    const mine = (await pat('GET', '/api/appointments')).data[0];
    assert.ok((await pat('POST', `/api/appointments/${mine.id}/cancel`)).success);
    const got = (await pat2('GET', '/api/appointments')).data;
    assert.equal(got.length, 1, 'waitlisted patient received the released slot');
    assert.equal((await pat2('GET', '/api/notifications')).data[0].title, 'Waitlist slot assigned');

    // same-day queue: staff books a walk-in for today, check-in, doctor runs it
    const today = fmt(new Date());
    const dl = (await doc('POST', '/api/auth/login', { email: 'dr.sharma@mediqueue.test', password: 'Doctor@123', role: 'doctor' }));
    assert.ok(dl.success);
    const me = (await doc('GET', '/api/auth/me')).data.doctor;
    assert.ok((await staff('POST', '/api/auth/login', { email: 'staff@mediqueue.test', password: 'Staff@123', role: 'staff' })).success);
    const t = new Date(); const wd = t.getDay();
    if (wd >= 1 && wd <= 5 && t.getHours() < 12) {
      const open = (await staff('GET', `/api/slots?doctor_id=${me.id}&date=${today}`)).data.slots.find(s => s.available);
      if (open) {
        const pid = (await staff('GET', '/api/patients?q=Demo')).data[0].id;
        const b = await staff('POST', '/api/appointments', { patient_id: pid, doctor_id: me.id, date: today, time: open.time });
        assert.ok(b.success, b.message);
        assert.ok((await staff('POST', `/api/appointments/${b.data.id}/check-in`)).success);
        for (const a of ['call', 'start', 'complete']) assert.ok((await doc('POST', `/api/queue/${b.data.id}/${a}`)).success, a);
        assert.equal((await doc('POST', `/api/queue/${b.data.id}/call`)).code, 'INVALID_STATE');
      }
    }
    assert.ok((await admin('GET', '/api/admin/audit')).data.length > 5);
    console.log('All smoke checks passed');
    process.exitCode = 0;
  } catch (e) { console.error('FAILED:', e.message); process.exitCode = 1; }
  srv.close(); fs.rmSync(dir, { recursive: true, force: true });
});
