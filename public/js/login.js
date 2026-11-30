import { api } from './api.js';
import { $, showError } from './ui.js';

const form = $('#login-form');
const err = $('#login-error');

// If already logged in, go straight in – except when the guided tour brought us here (show the login form).
const fromTour = /tour=1/.test(new URLSearchParams(location.search).get('next') || '');
if (!fromTour) {
  api('GET', '/api/auth/me')
    .then(({ user }) => go(user))
    .catch(() => {});
}

api('GET', '/api/config')
  .then((cfg) => {
    if (cfg.demo) {
      const box = $('#demo-hint');
      for (const role of ['teacher', 'helper']) {
        const row = $(`#demo-${role}`);
        row.querySelector('.demo-user').textContent = cfg.demo[role];
        row.querySelector('.demo-pass').textContent = cfg.demo.password || '(see README)';
        row.querySelector('button').hidden = !cfg.demo.password;
        row.querySelector('button').addEventListener('click', () => {
          $('#username').value = cfg.demo[role];
          $('#password').value = cfg.demo.password;
          form.querySelector('button[type=submit]').focus();
        });
      }
      if (cfg.demo.pin) {
        $('#demo-pin').hidden = false;
        $('#demo-pin code').textContent = cfg.demo.pin;
      }
      $('#demo-note').textContent = 'Teacher: question papers. Helper: the exam room – set up students and watch them write.';
      // Coming from the start page as a teacher or helper: show that row first.
      if (/teacher\.html/.test(next() || '')) $('#demo-teacher').classList.add('demo-pick');
      if (/dashboard\.html/.test(next() || '')) $('#demo-helper').classList.add('demo-pick');
      box.hidden = false;
      document.dispatchEvent(new CustomEvent('demo-ready'));
    }
  })
  .catch(() => {});

function next() {
  return new URLSearchParams(location.search).get('next');
}

function go(user) {
  const next = new URLSearchParams(location.search).get('next');
  // Only follow same-site relative paths.
  if (next && /^\/(?!\/)[\w\-./?=&%]*$/.test(next)) return location.replace(next);
  location.replace(user.role === 'teacher' ? '/teacher.html' : '/dashboard.html');
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  showError(err, '');
  const username = $('#username').value.trim();
  const password = $('#password').value;
  if (!username || !password) return showError(err, 'Enter your username and password.');
  const btn = form.querySelector('button');
  btn.disabled = true;
  try {
    const { user } = await api('POST', '/api/auth/login', { username, password });
    go(user);
  } catch (ex) {
    showError(err, ex.message);
    btn.disabled = false;
    $('#password').select();
  }
});
