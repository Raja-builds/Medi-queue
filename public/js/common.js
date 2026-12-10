'use strict';
/* Shared helpers: tiny DOM builder, API client, shell layout, booking panel. No inline HTML strings anywhere (XSS-safe). */
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  kids.flat(9).forEach(c => { if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c)); });
  return e;
}
async function api(path, opt = {}) {
  const r = await fetch('/api' + path, {
    method: opt.method || (opt.body ? 'POST' : 'GET'), credentials: 'same-origin',
    headers: opt.body ? { 'Content-Type': 'application/json' } : {}, body: opt.body ? JSON.stringify(opt.body) : undefined
  });
  let j; try { j = await r.json(); } catch { j = { success: false, message: 'Server error' }; }
  if (!j.success) { const e = new Error(j.message || 'Request failed'); e.code = j.code; e.status = r.status; throw e; }
  return j.data;
}
let toastTimer;
function toast(msg) {
  let t = $('#toast'); if (!t) { t = h('div', { id: 'toast', role: 'status' }); document.body.append(t); }
  t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 3200);
}
const fail = e => { if (e.status === 401) location.href = '/login.html'; else toast(e.message); };
async function act(fn, done) { try { await fn(); if (done) await done(); } catch (e) { fail(e); } }

const LABEL = { BOOKED: 'Booked', WAITING: 'Waiting', CALLED: 'Called', IN_CONSULTATION: 'In consultation', COMPLETED: 'Completed', NO_SHOW: 'No-show', CANCELLED: 'Cancelled' };
const badge = s => h('span', { class: 'badge ' + (['CALLED', 'IN_CONSULTATION'].includes(s) ? 'on' : ['WAITING'].includes(s) ? 'mid' : '') }, LABEL[s] || s);
const pad = n => String(n).padStart(2, '0');
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => isoDate(new Date());
const prettyDate = s => new Date(s + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const empty = t => h('div', { class: 'empty' }, t);
const field = (label, input) => h('label', {}, label, input);
function table(cols, rows, emptyText) {
  if (!rows.length) return empty(emptyText || 'Nothing here yet.');
  return h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, cols.map(c => h('th', {}, c)))), h('tbody', {}, rows.map(r => h('tr', {}, r.map(c => h('td', {}, c)))))));
}
function etaText(a) {
  if (a.ahead == null) return '';
  if (a.status === 'IN_CONSULTATION') return 'With the doctor now';
  return `${a.ahead} ahead, about ${a.eta_min} min${a.eta_estimated ? ' (estimate)' : ''}`;
}

/* Shell: sidebar + tabs. tabs = [{id,label,render(container,me),live?}] */
async function boot(role, tabs) {
  let me;
  try { me = await api('/auth/me'); } catch { location.href = '/login.html?role=' + role; return; }
  if (me.role !== role) { location.href = `/${me.role}.html`; return; }
  const app = $('#app'), main = h('main', { class: 'main', id: 'main' });
  const nav = h('nav', { class: 'nav', 'aria-label': 'Sections' });
  let current, timer;
  const unread = h('span', {});
  tabs.forEach(t => { t.btn = h('button', { onclick: () => go(t.id) }, t.label); nav.append(t.btn); });
  async function go(id) {
    clearInterval(timer);
    current = tabs.find(t => t.id === id) || tabs[0];
    history.replaceState(null, '', '#' + current.id);
    tabs.forEach(t => t === current ? t.btn.setAttribute('aria-current', 'page') : t.btn.removeAttribute('aria-current'));
    const draw = async () => { const box = h('div', {}); try { await current.render(box, me); main.replaceChildren(box); } catch (e) { fail(e); } };
    await draw();
    if (current.live) timer = setInterval(() => { if (!document.hidden) draw(); }, 6000);
  }
  app.replaceChildren(h('div', { class: 'shell' },
    h('aside', { class: 'side' }, h('a', { class: 'brand', href: '/' }, 'MediQueue'), h('div', { class: 'role' }, role[0].toUpperCase() + role.slice(1) + ' portal'), nav,
      h('div', { class: 'who' }, h('div', {}, h('b', {}, me.name), h('div', { class: 'small mute' }, me.email)),
        h('button', { class: 'btn ghost sm', onclick: () => act(() => api('/auth/logout', { method: 'POST', body: {} }), () => { location.href = '/login.html'; }) }, 'Sign out'))),
    main));
  go(location.hash.slice(1));
}
const pageHead = (title, sub, ...right) => h('div', { class: 'page-h' }, h('div', {}, h('h2', {}, title), sub && h('p', { class: 'mute' }, sub)), h('div', { class: 'row' }, right));

/* Booking panel used by patient and staff portals. opts.patient = {id,name} for staff booking. */
async function bookingPanel(box, opts = {}) {
  const [deps, docs, cfg] = await Promise.all([api('/departments'), api('/doctors'), api('/config')]);
  const addD = n => { const d = new Date(); d.setDate(d.getDate() + n); return isoDate(d); };
  const first = opts.patient ? todayStr() : addD(Math.max(1, cfg.min_advance_days));
  const depSel = h('select', {}, h('option', { value: '' }, 'All departments'), deps.map(d => h('option', { value: d.id }, d.name)));
  const docSel = h('select', {});
  const dateIn = h('input', { type: 'date', min: addD(cfg.min_advance_days), value: first });
  const reason = h('input', { maxlength: 200, placeholder: 'Optional, e.g. fever for 2 days' });
  const out = h('div', {});
  let chosen = null;
  const fillDocs = () => { docSel.replaceChildren(...docs.filter(d => !depSel.value || d.department_id == depSel.value).map(d => h('option', { value: d.id }, `${d.name} (${d.department})`))); };
  async function load() {
    chosen = null; out.replaceChildren(h('p', { class: 'mute' }, 'Loading slots…'));
    if (!docSel.value) return out.replaceChildren(empty('No doctors found.'));
    try {
      const r = await api(`/slots?doctor_id=${docSel.value}&date=${dateIn.value}`);
      if (r.closed) return out.replaceChildren(empty(r.closed));
      const free = r.slots.filter(s => s.available);
      const confirm = h('button', { class: 'btn', disabled: true, onclick: () => act(async () => {
        await api('/appointments', { body: { doctor_id: +docSel.value, date: dateIn.value, time: chosen, reason: reason.value, patient_id: opts.patient?.id } });
        toast('Appointment booked'); opts.onBooked && opts.onBooked();
      }, load) }, 'Confirm booking');
      const grid = h('div', { class: 'slots' }, r.slots.map(s => h('button', { class: 'slot', disabled: !s.available, 'aria-pressed': 'false', onclick: ev => {
        chosen = s.time; grid.querySelectorAll('.slot').forEach(b => b.setAttribute('aria-pressed', 'false')); ev.currentTarget.setAttribute('aria-pressed', 'true'); confirm.disabled = false; } }, s.time)));
      out.replaceChildren(grid, h('div', { class: 'row', 'data-row': 1 }, confirm,
        !free.length && !opts.patient && h('button', { class: 'btn ghost', onclick: () => act(() => api('/waitlist', { body: { doctor_id: +docSel.value, date: dateIn.value } }), () => toast('You are on the waitlist. We will book the first slot that opens.')) }, 'Join waitlist')),
        !free.length && h('p', { class: 'note' }, 'This day is full. Join the waitlist and the first released slot is booked for you.'));
      out.lastChild && (out.style.display = 'grid', out.style.gap = '14px');
    } catch (e) { out.replaceChildren(empty(e.message)); }
  }
  depSel.onchange = () => { fillDocs(); load(); }; docSel.onchange = load; dateIn.onchange = load;
  fillDocs();
  box.append(h('div', { class: 'card' }, opts.patient && h('p', { class: 'note' }, 'Booking for ' + opts.patient.name),
    h('div', { class: 'form' }, h('div', { class: 'grid2' }, field('Department', depSel), field('Doctor', docSel)), h('div', { class: 'grid2' }, field('Date', dateIn), field('Reason', reason)))),
    h('div', { class: 'card' }, h('h3', {}, 'Available times'), out));
  load();
}
