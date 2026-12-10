'use strict';
boot('patient', [
  { id: 'overview', label: 'My visits', live: true, async render(box) {
    const [appts, wl] = await Promise.all([api('/appointments?upcoming=1'), api('/waitlist')]);
    const live = appts.filter(a => !['CANCELLED', 'NO_SHOW', 'COMPLETED'].includes(a.status));
    box.append(pageHead('My visits', 'Your upcoming appointments and live queue position.'));
    const t = todayStr();
    if (!live.length) box.append(empty('No upcoming visits. Open Book a visit to choose a doctor and time.'));
    live.forEach(a => box.append(h('div', { class: 'card ticket' },
      h('div', { class: 'tok' }, a.token),
      h('div', {}, h('b', {}, a.doctor_name), h('div', { class: 'mute small' }, `${a.department} · ${a.room}`), h('div', {}, `${prettyDate(a.date)} at ${a.time}`),
        a.ahead != null && h('div', { class: 'small' }, h('span', { class: 'dot' }), etaText(a))),
      h('div', { class: 'row' }, badge(a.status),
        a.status === 'BOOKED' && a.date === t && h('button', { class: 'btn sm', onclick: () => act(() => api(`/appointments/${a.id}/check-in`, { method: 'POST', body: {} }), () => { toast('Checked in'); }) }, 'Check in'),
        a.status === 'BOOKED' && h('button', { class: 'btn ghost sm', onclick: () => confirm('Cancel this appointment?') && act(() => api(`/appointments/${a.id}/cancel`, { method: 'POST', body: {} }), () => location.reload()) }, 'Cancel')))));
    if (wl.length) box.append(h('div', { class: 'card' }, h('h3', {}, 'Waitlist'), table(['Doctor', 'Date', ''], wl.map(w => [w.doctor_name, prettyDate(w.date),
      h('button', { class: 'btn ghost sm', onclick: () => act(() => api(`/waitlist/${w.id}/cancel`, { method: 'POST', body: {} }), () => location.reload()) }, 'Leave')]))));
  } },
  { id: 'book', label: 'Book a visit', async render(box, me) {
    box.append(pageHead('Book a visit', 'Choose a doctor, a date and a 30-minute slot.'));
    await bookingPanel(box, { onBooked: () => document.querySelector('.nav button').click() });
  } },
  { id: 'history', label: 'History', async render(box) {
    const all = await api('/appointments');
    box.append(pageHead('History'), h('div', { class: 'card' }, table(['Date', 'Time', 'Doctor', 'Token', 'Status'],
      all.slice().reverse().map(a => [prettyDate(a.date), a.time, a.doctor_name, a.token, badge(a.status)]), 'No visits yet.')));
  } },
  { id: 'notices', label: 'Notifications', async render(box) {
    const n = await api('/notifications');
    box.append(pageHead('Notifications', null, h('button', { class: 'btn ghost sm', onclick: () => act(() => api('/notifications/read', { method: 'POST', body: {} }), () => location.reload()) }, 'Mark all read')));
    box.append(n.length ? h('div', {}, n.map(x => h('div', { class: 'card' }, h('b', {}, x.title, x.read ? '' : ' •'), h('p', {}, x.body), h('p', { class: 'small mute' }, x.created_at)))) : empty('No notifications yet.'));
  } }
]);
