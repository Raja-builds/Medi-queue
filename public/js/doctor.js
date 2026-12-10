'use strict';
const NEXT = { WAITING: [['call', 'Call in']], CALLED: [['start', 'Start'], ['noshow', 'No-show']], IN_CONSULTATION: [['complete', 'Complete']], NO_SHOW: [['recall', 'Recall']], BOOKED: [['noshow', 'No-show']] };
function queueActions(a) {
  return (NEXT[a.status] || []).map(([act_, label]) => h('button', { class: 'btn sm' + (act_ === 'noshow' ? ' ghost' : ''), onclick: () => act(() => api(`/queue/${a.id}/${act_}`, { method: 'POST', body: {} }), () => toast(label + ': ' + a.token)) }, label));
}
boot('doctor', [
  { id: 'queue', label: "Today's queue", live: true, async render(box) {
    const q = await api('/queue');
    const live = q.appointments.filter(a => ['WAITING', 'CALLED', 'IN_CONSULTATION', 'BOOKED', 'NO_SHOW'].includes(a.status));
    const done = q.appointments.filter(a => a.status === 'COMPLETED').length;
    box.append(pageHead("Today's queue", `${prettyDate(q.date)} · average visit ${q.avg.avg} min${q.avg.estimated ? ' (default until you complete visits)' : ''}`));
    box.append(h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', {}, q.appointments.filter(a => ['WAITING', 'CALLED'].includes(a.status)).length), 'Waiting'),
      h('div', { class: 'stat' }, h('b', {}, done), 'Completed'),
      h('div', { class: 'stat' }, h('b', {}, q.appointments.length), 'Booked today')));
    box.append(h('div', { class: 'card' }, table(['Token', 'Time', 'Patient', 'Status', ''], live.map(a => [a.token, a.time, a.patient_name, badge(a.status), h('div', { class: 'row' }, queueActions(a))]), 'No patients in the queue.')));
  } },
  { id: 'appts', label: 'Appointments', async render(box) {
    const d = h('input', { type: 'date', value: todayStr() }), res = h('div', {});
    const load = async () => { const a = await api('/appointments?date=' + d.value); res.replaceChildren(table(['Time', 'Patient', 'Phone', 'Token', 'Status'], a.map(x => [x.time, x.patient_name, x.patient_phone || '-', x.token, badge(x.status)]), 'No appointments on this date.')); };
    d.onchange = () => act(load);
    box.append(pageHead('Appointments', null, d), h('div', { class: 'card' }, res)); await load();
  } },
  { id: 'schedule', label: 'My schedule', async render(box, me) {
    const s = await api('/schedules?doctor_id=' + me.doctor.id);
    box.append(pageHead('My schedule', 'Ask an administrator to change your hours or mark days off.'),
      h('div', { class: 'card' }, h('h3', {}, 'Weekly hours'), table(['Day', 'Hours'], s.schedules.map(x => [DAYS[x.weekday], `${x.start_time} to ${x.end_time}`]), 'No working days set.')),
      h('div', { class: 'card' }, h('h3', {}, 'Upcoming days off'), table(['Date', 'Reason'], s.time_off.map(x => [prettyDate(x.date), x.reason || '-']), 'None scheduled.')));
  } }
]);
