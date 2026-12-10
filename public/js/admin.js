'use strict';
boot('admin', [
  { id: 'overview', label: 'Overview', live: true, async render(box) {
    const s = await api('/admin/summary');
    box.append(pageHead('Overview', 'Clinic activity at a glance.'), h('div', { class: 'stats' },
      [['patients', 'Patients'], ['doctors', 'Doctors'], ['today_total', 'Booked today'], ['today_waiting', 'In queue now'], ['today_done', 'Seen today'], ['upcoming', 'Upcoming bookings']].map(([k, l]) => h('div', { class: 'stat' }, h('b', {}, s[k]), l))));
  } },
  { id: 'users', label: 'Users', async render(box) {
    const [users, deps] = await Promise.all([api('/admin/users'), api('/departments')]);
    const f = { role: h('select', {}, ['doctor', 'staff', 'admin'].map(r => h('option', { value: r }, r))), name: h('input', { required: true }), email: h('input', { type: 'email', required: true }),
      password: h('input', { type: 'password', minlength: 8, required: true }), dep: h('select', {}, deps.map(d => h('option', { value: d.id }, d.name))), room: h('input', { placeholder: 'Room 110' }) };
    const docOnly = h('div', { class: 'grid2' }, field('Department', f.dep), field('Room', f.room));
    f.role.onchange = () => docOnly.classList.toggle('hidden', f.role.value !== 'doctor');
    const form = h('form', { class: 'form', onsubmit: e => { e.preventDefault(); act(() => api('/admin/users', { body: { role: f.role.value, name: f.name.value, email: f.email.value, password: f.password.value, department_id: f.dep.value, specialization: f.dep.selectedOptions[0]?.text, room: f.room.value } }), () => { toast('Account created'); location.reload(); }); } },
      h('div', { class: 'grid2' }, field('Role', f.role), field('Full name', f.name)), h('div', { class: 'grid2' }, field('Email', f.email), field('Temporary password', f.password)), docOnly, h('div', {}, h('button', { class: 'btn', type: 'submit' }, 'Create account')));
    box.append(pageHead('Users', 'Patients sign up on their own. Create doctor, staff and admin accounts here.'), h('div', { class: 'card' }, h('h3', {}, 'New account'), form),
      h('div', { class: 'card' }, h('h3', {}, 'All accounts'), table(['Name', 'Email', 'Role', 'Department', 'Status', ''], users.map(u => [u.name, u.email, u.role, u.department || '-', h('span', { class: 'badge' + (u.active ? '' : ' mid') }, u.active ? 'Active' : 'Disabled'),
        h('button', { class: 'btn ghost sm', onclick: () => act(() => api(`/admin/users/${u.id}/active`, { body: { active: !u.active } }), () => location.reload()) }, u.active ? 'Disable' : 'Enable')]))));
  } },
  { id: 'schedules', label: 'Schedules', async render(box) {
    const docs = await api('/doctors'), sel = h('select', {}, docs.map(d => h('option', { value: d.id }, `${d.name} (${d.department})`))), area = h('div', {});
    async function load() {
      const s = await api('/schedules?doctor_id=' + sel.value), by = Object.fromEntries(s.schedules.map(x => [x.weekday, x]));
      const rows = [1, 2, 3, 4, 5, 6, 0].map(wd => {
        const st = h('input', { type: 'time', value: by[wd]?.start_time || '09:00' }), en = h('input', { type: 'time', value: by[wd]?.end_time || '13:00' });
        return [DAYS[wd], by[wd] ? h('span', { class: 'badge on' }, 'Working') : h('span', { class: 'badge' }, 'Off'), st, en, h('div', { class: 'row' },
          h('button', { class: 'btn sm', onclick: () => act(() => api('/admin/schedules', { body: { doctor_id: +sel.value, weekday: wd, start_time: st.value, end_time: en.value } }), () => { toast('Saved'); load(); }) }, 'Save'),
          by[wd] && h('button', { class: 'btn ghost sm', onclick: () => act(() => api('/admin/schedules', { body: { doctor_id: +sel.value, weekday: wd, off: true } }), () => { toast('Day marked off'); load(); }) }, 'Set off'))];
      });
      const d = h('input', { type: 'date', min: todayStr(), required: true }), why = h('input', { placeholder: 'Reason (optional)' });
      area.replaceChildren(h('div', { class: 'card' }, h('h3', {}, 'Weekly hours'), table(['Day', 'State', 'From', 'To', ''], rows)),
        h('div', { class: 'card' }, h('h3', {}, 'Days off'), h('form', { class: 'row', onsubmit: e => { e.preventDefault(); act(() => api('/admin/time-off', { body: { doctor_id: +sel.value, date: d.value, reason: why.value } }), () => { toast('Day off added'); load(); }); } }, d, why, h('button', { class: 'btn', type: 'submit' }, 'Add day off')),
          h('div', {}, table(['Date', 'Reason', ''], s.time_off.map(t => [prettyDate(t.date), t.reason || '-', h('button', { class: 'btn ghost sm', onclick: () => act(() => api(`/admin/time-off/${t.id}/delete`, { body: {} }), load) }, 'Remove')]), 'No days off scheduled.'))));
    }
    sel.onchange = () => act(load);
    box.append(pageHead('Schedules', 'Changes are blocked if they would leave existing bookings outside the new hours.', sel), area); await load();
  } },
  { id: 'audit', label: 'Audit log', async render(box) {
    const a = await api('/admin/audit');
    box.append(pageHead('Audit log', 'Latest 100 actions.'), h('div', { class: 'card' }, table(['When', 'Who', 'Action', 'Record'], a.map(x => [x.created_at, x.user_name || 'System', x.action, x.entity ? `${x.entity} #${x.entity_id ?? ''}` : '-']))));
  } }
]);
