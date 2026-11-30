import { api } from './api.js';
import { $, showError } from './ui.js';

const form = $('#join-form');
const input = $('#code');
const err = $('#join-error');

input.addEventListener('input', () => {
  input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  showError(err, '');
  const code = input.value.trim();
  if (code.length < 6) {
    showError(err, 'Please type the full 6-character exam code.');
    input.focus();
    return;
  }
  const btn = form.querySelector('button');
  btn.disabled = true;
  try {
    const { url } = await api('POST', '/api/student/join', { code });
    location.assign(url);
  } catch (ex) {
    showError(err, ex.message);
    btn.disabled = false;
  }
});
