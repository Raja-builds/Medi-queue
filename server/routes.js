'use strict';
const { all, get, run, tx } = require('./db');
const auth = require('./auth');

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const bad = (m, code = 'INVALID') => new HttpError(400, code, m);
const conflict = (code, m) => new HttpError(409, code, m);

const SLOT_MIN = 30;
const MIN_ADVANCE = Math.max(0, parseInt(process.env.MIN_ADVANCE_DAYS || '0', 10));
const ACTIVE = "('BOOKED','WAITING','CALLED','IN_CONSULTATION')";
const LIVE = "('WAITING','CALLED','IN_CONSULTATION')";

// ---------- helpers ----------
const pad = n => String(n).padStart(2, '0');
const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => fmt(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return fmt(d); };
const weekday = s => new Date(s + 'T00:00:00').getDay();
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && fmt(new Date(s + 'T00:00:00')) === s;
const isTime = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || '');
const toMin = t => +t.slice(0, 2) * 60 + +t.slice(3);
const toTime = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const clean = (s, max = 200) => String(s ?? '').trim().slice(0, max);
const audit = (uid, action, entity, id) => run('INSERT INTO audit_logs (user_id,action,entity,entity_id) VALUES (?,?,?,?)', uid, action, entity, id ?? null);
const notify = (uid, title, body) => run('INSERT INTO notifications (user_id,title,body) VALUES (?,?,?)', uid, title, body);
const needStr = (v, name, min = 1, max = 200) => { const s = clean(v, max); if (s.length < min) throw bad(`${name} is required`); return s; };
const needInt = (v, name) => { const n = parseInt(v, 10); if (!Number.isInteger(n)) throw bad(`${name} is required`); return n; };

const APPT_SELECT = `SELECT a.*, p.name patient_name, p.phone patient_phone, du.name doctor_name, dep.name department, d.room
  FROM appointments a JOIN users p ON p.id = a.patient_id JOIN doctors d ON d.id = a.doctor_id
  JOIN users du ON du.id = d.user_id JOIN departments dep ON dep.id = d.department_id`;

function doctorOf(user) { return get('SELECT * FROM doctors WHERE user_id = ?', user.id); }

function avgMinutes(doctorId) {
  const r = get(`SELECT AVG((julianday(completed_at) - julianday(started_at)) * 1440) m FROM appointments
    WHERE doctor_id = ? AND status = 'COMPLETED' AND started_at IS NOT NULL AND completed_at IS NOT NULL AND date >= date('now','-90 day')`, doctorId);
  if (!r || r.m == null) return { avg: 15, estimated: true };
  return { avg: Math.min(120, Math.max(5, Math.round(r.m))), estimated: false };
}

// Slots for a doctor on a date. Returns { slots:[{time,available}], closed:reason|null }
function slotsFor(doctorId, date) {
  const doc = get('SELECT d.id FROM doctors d JOIN users u ON u.id = d.user_id WHERE d.id = ? AND u.active = 1', doctorId);
  if (!doc) throw new HttpError(404, 'NOT_FOUND', 'Doctor not found');
  if (date < addDays(today(), MIN_ADVANCE)) return { slots: [], closed: MIN_ADVANCE ? `Bookings open ${MIN_ADVANCE} day(s) ahead or later` : 'This date has passed' };
  const off = get('SELECT reason FROM time_off WHERE doctor_id = ? AND date = ?', doctorId, date);
  if (off) return { slots: [], closed: off.reason || 'Doctor unavailable on this date' };
  const sch = get('SELECT start_time, end_time FROM schedules WHERE doctor_id = ? AND weekday = ?', doctorId, weekday(date));
  if (!sch) return { slots: [], closed: 'Doctor does not see patients on this day' };
  const taken = new Set(all(`SELECT time FROM appointments WHERE doctor_id = ? AND date = ? AND status NOT IN ('CANCELLED','NO_SHOW')`, doctorId, date).map(r => r.time));
  const slots = [];
  for (let m = toMin(sch.start_time); m + SLOT_MIN <= toMin(sch.end_time); m += SLOT_MIN) {
    const t = toTime(m);
    slots.push({ time: t, available: !taken.has(t) && !(date === today() && t <= nowTime()) });
  }
  return { slots, closed: null };
}

function decorate(rows, viewer) {
  const t = today();
  return rows.map(a => {
    if (a.date === t && ['BOOKED', 'WAITING', 'CALLED', 'IN_CONSULTATION'].includes(a.status)) {
      const ahead = a.status === 'IN_CONSULTATION' ? 0 : get(
        `SELECT COUNT(*) n FROM appointments WHERE doctor_id = ? AND date = ? AND id != ? AND (
           status IN ('CALLED','IN_CONSULTATION') OR (status = 'WAITING' AND (? NOT IN ('WAITING','CALLED') OR checked_in_at < ? OR (checked_in_at = ? AND id < ?))))`,
        a.doctor_id, a.date, a.id, a.status, a.checked_in_at, a.checked_in_at, a.id).n;
      const { avg, estimated } = avgMinutes(a.doctor_id);
      a.ahead = ahead; a.eta_min = ahead * avg; a.eta_estimated = estimated;
    }
    return a;
  });
}

function fulfillWaitlist(doctorId, date, time) {
  const w = get(`SELECT * FROM waitlist WHERE doctor_id = ? AND date = ? AND status = 'WAITING' ORDER BY id LIMIT 1`, doctorId, date);
  if (!w) return;
  if (date === today() && time <= nowTime()) return;
  if (get(`SELECT 1 x FROM appointments WHERE patient_id = ? AND date = ? AND time = ? AND status NOT IN ('CANCELLED','NO_SHOW')`, w.patient_id, date, time)) return;
  const id = insertAppointment(w.patient_id, doctorId, date, time, 'From waitlist');
  run(`UPDATE waitlist SET status = 'FULFILLED' WHERE id = ?`, w.id);
  notify(w.patient_id, 'Waitlist slot assigned', `A slot opened on ${date} at ${time}. It has been booked for you.`);
  audit(null, 'WAITLIST_FULFILLED', 'appointment', id);
}

function insertAppointment(patientId, doctorId, date, time, reason) {
  const dep = get('SELECT dep.id, dep.prefix FROM doctors d JOIN departments dep ON dep.id = d.department_id WHERE d.id = ?', doctorId);
  const n = get(`SELECT COUNT(*) n FROM appointments a JOIN doctors d ON d.id = a.doctor_id WHERE d.department_id = ? AND a.date = ?`, dep.id, date).n + 1;
  const token = `${dep.prefix}-${String(n).padStart(3, '0')}`;
  return Number(run('INSERT INTO appointments (patient_id,doctor_id,date,time,token,reason) VALUES (?,?,?,?,?,?)', patientId, doctorId, date, time, token, reason || null).lastInsertRowid);
}

const FLOW = { // action -> [allowed from, to]
  call: [['WAITING'], 'CALLED'],
  start: [['CALLED'], 'IN_CONSULTATION'],
  complete: [['IN_CONSULTATION'], 'COMPLETED'],
  noshow: [['CALLED', 'WAITING', 'BOOKED'], 'NO_SHOW'],
  recall: [['NO_SHOW'], 'WAITING']
};

// ---------- route table ----------
const ANY = ['patient', 'staff', 'doctor', 'admin'];
const OPS = ['staff', 'admin'];
const routes = [];
const add = (method, path, roles, fn) => routes.push({ method, re: new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), roles, fn });

// --- public + auth ---
add('GET', '/api/health', null, () => ({ ok: true }));
add('GET', '/api/config', null, () => ({ min_advance_days: MIN_ADVANCE, slot_minutes: SLOT_MIN }));
add('GET', '/api/departments', null, () => all('SELECT id, name, prefix, description FROM departments ORDER BY name'));
add('GET', '/api/doctors', null, ({ query }) => all(
  `SELECT d.id, u.name, d.specialization, d.room, d.department_id, dep.name department FROM doctors d
   JOIN users u ON u.id = d.user_id JOIN departments dep ON dep.id = d.department_id
   WHERE u.active = 1 ${query.department_id ? 'AND d.department_id = ' + (parseInt(query.department_id, 10) || 0) : ''} ORDER BY dep.name, u.name`));

add('POST', '/api/auth/register', null, ({ body, res, ip }) => {
  const name = needStr(body.name, 'Name', 2, 80);
  const email = needStr(body.email, 'Email', 5, 120).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid email address');
  const pw = String(body.password || '');
  if (pw.length < 8 || pw.length > 100) throw bad('Password must be 8 to 100 characters');
  const phone = clean(body.phone, 20);
  if (phone && !/^[0-9+\-\s]{7,20}$/.test(phone)) throw bad('Enter a valid phone number');
  if (get('SELECT 1 x FROM users WHERE email = ?', email)) throw conflict('EMAIL_TAKEN', 'An account with this email already exists');
  const id = Number(run('INSERT INTO users (name,email,phone,password,role) VALUES (?,?,?,?,?)', name, email, phone || null, auth.hashPassword(pw), 'patient').lastInsertRowid);
  audit(id, 'REGISTER', 'user', id);
  auth.createSession(res, id);
  return { id, name, email, role: 'patient' };
});

add('POST', '/api/auth/login', null, ({ body, res, ip }) => {
  const email = clean(body.email, 120).toLowerCase(), pw = String(body.password || '');
  if (auth.throttled(ip, email)) throw new HttpError(429, 'LOGIN_RATE_LIMITED', 'Too many attempts. Try again in a few minutes.');
  const u = get('SELECT * FROM users WHERE email = ?', email);
  if (!u || !u.active || !auth.verifyPassword(pw, u.password)) { auth.noteFail(ip, email); throw new HttpError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password'); }
  if (body.role && body.role !== u.role) throw new HttpError(403, 'WRONG_PORTAL', `This is a ${u.role} account. Choose the ${u.role} portal to sign in.`);
  auth.clearFails(ip, email);
  auth.createSession(res, u.id);
  audit(u.id, 'LOGIN', 'user', u.id);
  return { id: u.id, name: u.name, email: u.email, role: u.role };
});
add('POST', '/api/auth/logout', null, ({ req, res }) => { auth.destroySession(req, res); return { ok: true }; });
add('GET', '/api/auth/me', ANY, ({ user }) => ({ ...user, doctor: user.role === 'doctor' ? doctorOf(user) : null }));

// --- availability ---
add('GET', '/api/slots', ANY, ({ query }) => {
  if (!isDate(query.date)) throw bad('Choose a valid date');
  return slotsFor(needInt(query.doctor_id, 'Doctor'), query.date);
});
add('GET', '/api/schedules', ANY, ({ query }) => ({
  schedules: all('SELECT weekday, start_time, end_time FROM schedules WHERE doctor_id = ? ORDER BY weekday', needInt(query.doctor_id, 'Doctor')),
  time_off: all('SELECT id, date, reason FROM time_off WHERE doctor_id = ? AND date >= ? ORDER BY date', needInt(query.doctor_id, 'Doctor'), today())
}));

// --- appointments ---
add('GET', '/api/appointments', ANY, ({ user, query }) => {
  const w = [], p = [];
  if (user.role === 'patient') { w.push('a.patient_id = ?'); p.push(user.id); }
  if (user.role === 'doctor') { w.push('a.doctor_id = ?'); p.push(doctorOf(user).id); }
  if (OPS.includes(user.role) && query.doctor_id) { w.push('a.doctor_id = ?'); p.push(needInt(query.doctor_id, 'Doctor')); }
  if (query.date) { if (!isDate(query.date)) throw bad('Invalid date'); w.push('a.date = ?'); p.push(query.date); }
  if (query.upcoming) { w.push('a.date >= ?'); p.push(today()); }
  if (query.q && user.role !== 'patient') { w.push('(p.name LIKE ? OR a.token LIKE ?)'); p.push(`%${clean(query.q, 40)}%`, `%${clean(query.q, 40)}%`); }
  const rows = all(`${APPT_SELECT} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY a.date, a.time LIMIT 300`, ...p);
  return decorate(rows, user);
});

add('POST', '/api/appointments', ANY, ({ user, body }) => {
  if (user.role === 'doctor') throw new HttpError(403, 'FORBIDDEN', 'Doctors cannot book appointments');
  const patientId = user.role === 'patient' ? user.id : needInt(body.patient_id, 'Patient');
  const doctorId = needInt(body.doctor_id, 'Doctor'), date = body.date, time = body.time, reason = clean(body.reason, 200);
  if (!isDate(date) || !isTime(time)) throw bad('Choose a date and time');
  return tx(() => {
    if (!get(`SELECT 1 x FROM users WHERE id = ? AND role = 'patient' AND active = 1`, patientId)) throw bad('Patient not found');
    const s = slotsFor(doctorId, date);
    if (s.closed) throw bad(s.closed, 'UNAVAILABLE');
    const slot = s.slots.find(x => x.time === time);
    if (!slot) throw bad('That time is not offered by this doctor', 'UNAVAILABLE');
    if (!slot.available) throw conflict('SLOT_TAKEN', 'That slot was just taken. Pick another time.');
    if (get(`SELECT 1 x FROM appointments WHERE patient_id = ? AND date = ? AND time = ? AND status NOT IN ('CANCELLED','NO_SHOW')`, patientId, date, time))
      throw conflict('PATIENT_CLASH', 'You already have an appointment at this time');
    const id = insertAppointment(patientId, doctorId, date, time, reason);
    run(`UPDATE waitlist SET status = 'CANCELLED' WHERE patient_id = ? AND doctor_id = ? AND date = ? AND status = 'WAITING'`, patientId, doctorId, date);
    notify(patientId, 'Appointment booked', `Your visit is on ${date} at ${time}.`);
    audit(user.id, 'BOOK', 'appointment', id);
    return get(`${APPT_SELECT} WHERE a.id = ?`, id);
  });
});

function loadAppt(id, user) {
  const a = get(`${APPT_SELECT} WHERE a.id = ?`, id);
  if (!a) throw new HttpError(404, 'NOT_FOUND', 'Appointment not found');
  if (user.role === 'patient' && a.patient_id !== user.id) throw new HttpError(403, 'FORBIDDEN', 'Not your appointment');
  if (user.role === 'doctor' && a.doctor_id !== doctorOf(user).id) throw new HttpError(403, 'FORBIDDEN', 'Not your patient');
  return a;
}

add('POST', '/api/appointments/:id/cancel', ['patient', 'staff', 'admin'], ({ user, params }) => tx(() => {
  const a = loadAppt(params.id, user);
  const ok = user.role === 'patient' ? ['BOOKED'] : ['BOOKED', 'WAITING'];
  if (!ok.includes(a.status)) throw conflict('INVALID_STATE', `A ${a.status.toLowerCase().replace('_', ' ')} appointment cannot be cancelled`);
  run(`UPDATE appointments SET status = 'CANCELLED' WHERE id = ?`, a.id);
  audit(user.id, 'CANCEL', 'appointment', a.id);
  if (user.role !== 'patient') notify(a.patient_id, 'Appointment cancelled', `Your visit on ${a.date} at ${a.time} was cancelled by the clinic.`);
  fulfillWaitlist(a.doctor_id, a.date, a.time);
  return { ok: true };
}));

add('POST', '/api/appointments/:id/check-in', ['patient', 'staff', 'admin'], ({ user, params }) => tx(() => {
  const a = loadAppt(params.id, user);
  if (a.status !== 'BOOKED') throw conflict('INVALID_STATE', 'Only booked appointments can be checked in');
  if (a.date !== today()) throw conflict('NOT_TODAY', 'Check-in opens on the day of the visit');
  run(`UPDATE appointments SET status = 'WAITING', checked_in_at = datetime('now') WHERE id = ?`, a.id);
  audit(user.id, 'CHECK_IN', 'appointment', a.id);
  return { ok: true };
}));

// --- waitlist ---
add('GET', '/api/waitlist', ['patient'], ({ user }) => all(
  `SELECT w.id, w.date, w.status, u.name doctor_name FROM waitlist w JOIN doctors d ON d.id = w.doctor_id JOIN users u ON u.id = d.user_id
   WHERE w.patient_id = ? AND w.status = 'WAITING' ORDER BY w.date`, user.id));
add('POST', '/api/waitlist', ['patient'], ({ user, body }) => tx(() => {
  const doctorId = needInt(body.doctor_id, 'Doctor');
  if (!isDate(body.date)) throw bad('Choose a valid date');
  const s = slotsFor(doctorId, body.date);
  if (s.closed) throw bad(s.closed);
  if (s.slots.some(x => x.available)) throw conflict('SLOTS_AVAILABLE', 'Slots are still open. Book one instead.');
  try { run('INSERT INTO waitlist (patient_id,doctor_id,date) VALUES (?,?,?)', user.id, doctorId, body.date); }
  catch { throw conflict('ALREADY_WAITING', 'You are already on this waitlist'); }
  return { ok: true };
}));
add('POST', '/api/waitlist/:id/cancel', ['patient'], ({ user, params }) => {
  run(`UPDATE waitlist SET status = 'CANCELLED' WHERE id = ? AND patient_id = ?`, params.id, user.id);
  return { ok: true };
});

// --- queue (doctor, staff, admin) ---
add('GET', '/api/queue', ['doctor', 'staff', 'admin'], ({ user, query }) => {
  const date = isDate(query.date) ? query.date : today();
  const w = ['a.date = ?', `a.status IN ('BOOKED','WAITING','CALLED','IN_CONSULTATION','NO_SHOW','COMPLETED')`], p = [date];
  if (user.role === 'doctor') { w.push('a.doctor_id = ?'); p.push(doctorOf(user).id); }
  else if (query.doctor_id) { w.push('a.doctor_id = ?'); p.push(needInt(query.doctor_id, 'Doctor')); }
  const rows = all(`${APPT_SELECT} WHERE ${w.join(' AND ')} ORDER BY a.doctor_id, CASE a.status WHEN 'IN_CONSULTATION' THEN 0 WHEN 'CALLED' THEN 1 WHEN 'WAITING' THEN 2 WHEN 'BOOKED' THEN 3 WHEN 'NO_SHOW' THEN 4 ELSE 5 END, a.checked_in_at, a.time`, ...p);
  return { date, appointments: decorate(rows, user), avg: user.role === 'doctor' ? avgMinutes(doctorOf(user).id) : null };
});
add('POST', '/api/queue/:id/:action', ['doctor', 'staff', 'admin'], ({ user, params }) => tx(() => {
  const f = FLOW[params.action];
  if (!f) throw bad('Unknown action');
  const a = loadAppt(params.id, user);
  if (!f[0].includes(a.status)) throw conflict('INVALID_STATE', `Cannot ${params.action} an appointment that is ${a.status.toLowerCase().replace('_', ' ')}`);
  if (a.date !== today()) throw conflict('NOT_TODAY', 'Queue actions are only for today');
  const set = { call: '', start: ", started_at = datetime('now')", complete: ", completed_at = datetime('now')", noshow: '', recall: ", checked_in_at = datetime('now')" }[params.action];
  run(`UPDATE appointments SET status = ?${set} WHERE id = ?`, f[1], a.id);
  if (params.action === 'call') notify(a.patient_id, 'Your turn', `Token ${a.token}: please go to ${a.room}.`);
  audit(user.id, 'QUEUE_' + params.action.toUpperCase(), 'appointment', a.id);
  return { status: f[1] };
}));

// --- patients (staff/admin) ---
add('GET', '/api/patients', OPS, ({ query }) => {
  const q = `%${clean(query.q, 40)}%`;
  return all(`SELECT id, name, email, phone FROM users WHERE role = 'patient' AND active = 1 AND (name LIKE ? OR email LIKE ? OR phone LIKE ?) ORDER BY name LIMIT 15`, q, q, q);
});

// --- notifications ---
add('GET', '/api/notifications', ANY, ({ user }) => all('SELECT id, title, body, read, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50', user.id));
add('POST', '/api/notifications/read', ANY, ({ user }) => { run('UPDATE notifications SET read = 1 WHERE user_id = ?', user.id); return { ok: true }; });

// --- admin ---
add('GET', '/api/admin/summary', ['admin', 'staff'], () => ({
  patients: get(`SELECT COUNT(*) n FROM users WHERE role = 'patient'`).n,
  doctors: get('SELECT COUNT(*) n FROM doctors').n,
  today_total: get('SELECT COUNT(*) n FROM appointments WHERE date = ?', today()).n,
  today_waiting: get(`SELECT COUNT(*) n FROM appointments WHERE date = ? AND status IN ${LIVE}`, today()).n,
  today_done: get(`SELECT COUNT(*) n FROM appointments WHERE date = ? AND status = 'COMPLETED'`, today()).n,
  upcoming: get(`SELECT COUNT(*) n FROM appointments WHERE date > ? AND status = 'BOOKED'`, today()).n
}));
add('GET', '/api/admin/users', ['admin'], () => all(
  `SELECT u.id, u.name, u.email, u.role, u.active, u.created_at, dep.name department FROM users u
   LEFT JOIN doctors d ON d.user_id = u.id LEFT JOIN departments dep ON dep.id = d.department_id ORDER BY u.role, u.name LIMIT 500`));
add('POST', '/api/admin/users', ['admin'], ({ user, body }) => tx(() => {
  const role = body.role;
  if (!['staff', 'doctor', 'admin'].includes(role)) throw bad('Role must be staff, doctor or admin');
  const name = needStr(body.name, 'Name', 2, 80), email = needStr(body.email, 'Email', 5, 120).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid email address');
  const pw = String(body.password || '');
  if (pw.length < 8) throw bad('Password must be at least 8 characters');
  if (get('SELECT 1 x FROM users WHERE email = ?', email)) throw conflict('EMAIL_TAKEN', 'Email already in use');
  const id = Number(run('INSERT INTO users (name,email,phone,password,role) VALUES (?,?,?,?,?)', name, email, clean(body.phone, 20) || null, auth.hashPassword(pw), role).lastInsertRowid);
  if (role === 'doctor') {
    const dep = needInt(body.department_id, 'Department');
    if (!get('SELECT 1 x FROM departments WHERE id = ?', dep)) throw bad('Department not found');
    const did = Number(run('INSERT INTO doctors (user_id,department_id,specialization,room) VALUES (?,?,?,?)', id, dep, clean(body.specialization, 80) || null, clean(body.room, 30) || null).lastInsertRowid);
    for (let wd = 1; wd <= 5; wd++) run('INSERT INTO schedules (doctor_id,weekday,start_time,end_time) VALUES (?,?,?,?)', did, wd, '09:00', '13:00');
  }
  audit(user.id, 'CREATE_USER', 'user', id);
  return { id };
}));
add('POST', '/api/admin/users/:id/active', ['admin'], ({ user, params, body }) => {
  if (+params.id === user.id) throw conflict('SELF', 'You cannot deactivate your own account');
  run('UPDATE users SET active = ? WHERE id = ?', body.active ? 1 : 0, params.id);
  if (!body.active) run('DELETE FROM sessions WHERE user_id = ?', params.id);
  audit(user.id, body.active ? 'ACTIVATE_USER' : 'DEACTIVATE_USER', 'user', +params.id);
  return { ok: true };
});
add('POST', '/api/admin/schedules', ['admin'], ({ user, body }) => tx(() => {
  const doctorId = needInt(body.doctor_id, 'Doctor'), wd = needInt(body.weekday, 'Weekday');
  if (wd < 0 || wd > 6) throw bad('Weekday must be 0 to 6');
  if (body.off) {
    const clash = get(`SELECT COUNT(*) n FROM appointments WHERE doctor_id = ? AND date >= ? AND status IN ${ACTIVE} AND strftime('%w', date) = ?`, doctorId, today(), String(wd)).n;
    if (clash) throw conflict('BOOKINGS_EXIST', `${clash} upcoming booking(s) fall on that weekday. Cancel or move them first.`);
    run('DELETE FROM schedules WHERE doctor_id = ? AND weekday = ?', doctorId, wd);
  } else {
    if (!isTime(body.start_time) || !isTime(body.end_time) || toMin(body.end_time) - toMin(body.start_time) < SLOT_MIN) throw bad('End time must be at least 30 minutes after the start time');
    const clash = get(`SELECT COUNT(*) n FROM appointments WHERE doctor_id = ? AND date >= ? AND status IN ${ACTIVE} AND strftime('%w', date) = ? AND (time < ? OR time >= ?)`,
      doctorId, today(), String(wd), body.start_time, toTime(toMin(body.end_time) - SLOT_MIN + 1)).n;
    if (clash) throw conflict('BOOKINGS_EXIST', `${clash} upcoming booking(s) fall outside the new hours.`);
    run(`INSERT INTO schedules (doctor_id,weekday,start_time,end_time) VALUES (?,?,?,?)
         ON CONFLICT(doctor_id, weekday) DO UPDATE SET start_time = excluded.start_time, end_time = excluded.end_time`, doctorId, wd, body.start_time, body.end_time);
  }
  audit(user.id, 'UPDATE_SCHEDULE', 'doctor', doctorId);
  return { ok: true };
}));
add('POST', '/api/admin/time-off', ['admin'], ({ user, body }) => tx(() => {
  const doctorId = needInt(body.doctor_id, 'Doctor');
  if (!isDate(body.date) || body.date < today()) throw bad('Choose today or a future date');
  const clash = get(`SELECT COUNT(*) n FROM appointments WHERE doctor_id = ? AND date = ? AND status IN ${ACTIVE}`, doctorId, body.date).n;
  if (clash) throw conflict('BOOKINGS_EXIST', `${clash} booking(s) exist on that date. Cancel them first.`);
  try { run('INSERT INTO time_off (doctor_id,date,reason) VALUES (?,?,?)', doctorId, body.date, clean(body.reason, 120) || null); }
  catch { throw conflict('DUPLICATE', 'That day is already marked off'); }
  audit(user.id, 'ADD_TIME_OFF', 'doctor', doctorId);
  return { ok: true };
}));
add('POST', '/api/admin/time-off/:id/delete', ['admin'], ({ user, params }) => { run('DELETE FROM time_off WHERE id = ?', params.id); audit(user.id, 'REMOVE_TIME_OFF', 'time_off', +params.id); return { ok: true }; });
add('GET', '/api/admin/audit', ['admin'], () => all(
  `SELECT l.id, l.action, l.entity, l.entity_id, l.created_at, u.name user_name FROM audit_logs l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 100`));

module.exports = { routes, HttpError };
