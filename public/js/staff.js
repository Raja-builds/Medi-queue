'use strict';
const NEXT = { BOOKED: [['checkin', 'Check in'], ['cancel', 'Cancel']], WAITING: [['call', 'Call in'], ['noshow', 'No-show']], CALLED: [['start', 'Start'], ['noshow', 'No-show']], IN_CONSULTATION: [['complete', 'Complete']], NO_SHOW: [['recall', 'Recall']] };
function actions(a, after) {
  return (NEXT[a.status] || []).map(([k, label]) => {
    const path = k === 'checkin' ? `/appointments/${a.id}/check-in` : k === 'cancel' ? `/appointments/${a.id}/cancel` : `/queue/${a.id}/${k}`;
    return h('button', { class: 'btn sm' + (['cancel', 'noshow'].includes(k) ? ' ghost' : ''), onclick: () => (k !== 'cancel' || confirm('Cancel this appointment?')) && act(() => api(path, { method: 'POST', body: {} }), after) }, label);
  });
}
boot('staff', [
  { id: 'desk', label: 'Queue desk', live: true, async render(box) {
    const [q, sum] = await Promise.all([api('/queue'), api('/admin/summary')]);
    box.append(pageHead('Queue desk', prettyDate(q.date) + ' · refreshes every few seconds'),
      h('div', { class: 'stats' }, [['today_total', 'Booked today'], ['today_waiting', 'In queue'], ['today_done', 'Completed']].map(([k, l]) => h('div', { class: 'stat' }, h('b', {}, sum[k]), l))));
    const by = {}; q.appointments.forEach(a => (by[a.doctor_name] ||= { dep: a.department, room: a.room, rows: [] }).rows.push(a));
    if (!Object.keys(by).length) box.append(empty('No appointments today.'));
    Object.entries(by).forEach(([doc, g]) => box.append(h('div', { class: 'card queue-doc' }, h('h3', {}, doc), h('p', { class: 'mute small' }, `${g.dep} · ${g.room}`),
      table(['Token', 'Time', 'Patient', 'Status', 'Wait', ''], g.rows.filter(a => a.status !== 'COMPLETED').map(a => [a.token, a.time, a.patient_name, badge(a.status), a.ahead != null ? etaText(a) : '-', h('div', { class: 'row' }, actions(a))]), 'Everyone seen.'))));
  } },
  { id: 'appts', label: 'Appointments', async render(box) {
    const d = h('input', { type: 'date', value: todayStr() }), qin = h('input', { placeholder: 'Search patient or token' }), res = h('div', {});
    const load = async () => { const a = await api(`/appointments?date=${d.value}&q=${encodeURIComponent(qin.value)}`);
      res.replaceChildren(table(['Time', 'Doctor', 'Patient', 'Token', 'Status', ''], a.map(x => [x.time, x.doctor_name, x.patient_name, x.token, badge(x.status), h('div', { class: 'row' }, actions(x, load))]), 'No appointments found.')); };
    d.onchange = () => act(load); qin.oninput = () => act(load);
    box.append(pageHead('Appointments', null, qin, d), h('div', { class: 'card' }, res)); await load();
  } },
  { id: 'book', label: 'Book for patient', async render(box) {
    box.append(pageHead('Book for a patient', 'Search the patient first, then choose the doctor and slot. Works for walk-ins today.'));
    const qin = h('input', { placeholder: 'Search patient by name, email or phone' }), results = h('div', { class: 'row' }), panel = h('div', {});
    qin.oninput = () => act(async () => {
      if (qin.value.length < 2) return results.replaceChildren();
      const p = await api('/patients?q=' + encodeURIComponent(qin.value));
      results.replaceChildren(...(p.length ? p.map(x => h('button', { class: 'btn ghost sm', onclick: async () => { results.replaceChildren(); panel.replaceChildren(); await bookingPanel(panel, { patient: x, onBooked: () => toast('Booked for ' + x.name) }); } }, `${x.name} · ${x.phone || x.email}`)) : [h('span', { class: 'mute' }, 'No patient found. Ask them to sign up first.')]));
    });
    box.append(h('div', { class: 'card' }, field('Patient', qin), results), panel);
  } }
]);
