'use strict';
const PORTALS = [['patient', 'Patient'], ['doctor', 'Doctor'], ['staff', 'Staff'], ['admin', 'Admin']];
const DEMO = { patient: 'patient@mediqueue.test / Patient@123', doctor: 'dr.sharma@mediqueue.test / Doctor@123', staff: 'staff@mediqueue.test / Staff@123', admin: 'admin@mediqueue.test / Admin@123' };

(async function () {
  try { const me = await api('/auth/me'); location.href = `/${me.role}.html`; return; } catch {}
  const isSignup = document.body.dataset.mode === 'signup';
  let role = new URLSearchParams(location.search).get('role');
  if (!PORTALS.some(p => p[0] === role)) role = 'patient';
  const err = h('div', { class: 'err hidden', role: 'alert' });
  const form = $('#form'), demo = $('#demo');
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, PORTALS.map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === role), onclick: () => { role = id; paint(); } }, label)));
  const email = h('input', { type: 'email', required: true, autocomplete: 'email' });
  const pw = h('input', { type: 'password', required: true, minlength: isSignup ? 8 : 1, autocomplete: isSignup ? 'new-password' : 'current-password' });
  const name = h('input', { required: true, autocomplete: 'name', maxlength: 80 });
  const phone = h('input', { type: 'tel', autocomplete: 'tel', maxlength: 20 });
  const btn = h('button', { class: 'btn', type: 'submit' }, isSignup ? 'Create patient account' : 'Sign in');
  const showBtn = h('button', {
    type: 'button', class: 'pw-toggle', 'aria-label': 'Show password', 'aria-pressed': 'false',
    onclick: () => {
      const show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      showBtn.textContent = show ? 'Hide' : 'Show';
      showBtn.setAttribute('aria-pressed', String(show));
      showBtn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    }
  }, 'Show');
  const pwBox = h('div', { class: 'pw-wrap' }, pw, showBtn);

  function paint() {
    tabs.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-selected', String(PORTALS[i][0] === role)));
    if (!isSignup) { $('#title').textContent = `Sign in to the ${role} portal`; demo.textContent = 'Demo login: ' + DEMO[role]; $('#alt').classList.toggle('hidden', role !== 'patient'); }
  }
  form.replaceChildren(...(isSignup ? [] : [tabs]), err,
    ...(isSignup ? [field('Full name', name)] : []), field('Email', email),
    ...(isSignup ? [field('Phone (optional)', phone)] : []), field('Password' + (isSignup ? ' (8+ characters)' : ''), pwBox), btn);
  paint();
  form.onsubmit = async e => {
    e.preventDefault(); err.classList.add('hidden'); btn.disabled = true;
    try {
      const u = isSignup
        ? await api('/auth/register', { body: { name: name.value, email: email.value, phone: phone.value, password: pw.value } })
        : await api('/auth/login', { body: { email: email.value, password: pw.value, role } });
      location.href = `/${u.role}.html`;
    } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false; }
  };
})();