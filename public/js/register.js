// Register students in advance: face fingerprint (from a photo, with consent) and their helper.
import { api, requireLogin, logout } from './api.js';
import { $, el, showError, formatDateTime } from './ui.js';
import { describeFile } from './face.js';

const user = await requireLogin(['helper']);
$('#school-name').textContent = `${user.schoolName} · Students`;
$('#logout').addEventListener('click', logout);

let descriptor = null; // the face fingerprint from the chosen photo
const err = $('#reg-error');
const ok = $('#reg-ok');

function setFace(d, how) {
  descriptor = d;
  $('#photo-status').textContent = d ? `✓ Face found (${how}). Only the face fingerprint will be saved.` : 'A clear photo of the face, looking at the camera.';
  $('#photo-status').classList.toggle('ok-text', Boolean(d));
}

$('#photo-file-btn').addEventListener('click', () => $('#photo-file').click());
$('#photo-file').addEventListener('change', async () => {
  const file = $('#photo-file').files[0];
  $('#photo-file').value = '';
  if (!file) return;
  showError(err, '');
  $('#photo-status').textContent = 'Reading the photo…';
  try {
    const { count, descriptor: d } = await describeFile(file);
    if (count === 0) return (setFace(null), showError(err, 'No face was found in that photo. Use a clear, front-facing photo.'));
    if (count > 1) return (setFace(null), showError(err, 'The photo has more than one face. Use a photo of the student alone.'));
    setFace(d, 'from the photo');
  } catch {
    setFace(null);
    showError(err, 'That photo could not be read.');
  }
});


async function load() {
  const { students, staff } = await api('GET', '/api/helper/students');
  const opts = (role) => [el('option', { value: '' }, '— choose —'), ...staff.filter((s) => s.role === role || s.role === 'admin').map((s) => el('option', { value: s.id }, s.name))];
  if (!$('#helper').options.length) {
    $('#helper').replaceChildren(...opts('helper'));
  }
  const list = $('#reg-list');
  if (!students.length) {
    list.replaceChildren(el('p', { class: 'muted' }, 'No students registered yet.'));
    return;
  }
  list.replaceChildren(
    el(
      'table',
      { class: 'reg-table' },
      el('thead', {}, el('tr', {}, ...['Student', 'Face', 'Helper', ''].map((h) => el('th', { scope: 'col' }, h)))),
      el(
        'tbody',
        {},
        ...students.map((s) =>
          el(
            'tr',
            {},
            el('td', {}, el('strong', {}, s.identifier)),
            el('td', {}, s.faceRegistered ? `✓ Registered ${formatDateTime(s.registeredAt)}` : 'Not registered'),
            el('td', {}, s.helper || '—'),
            el(
              'td',
              {},
              s.faceRegistered
                ? el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => removeFace(s) }, 'Delete face')
                : null,
            ),
          ),
        ),
      ),
    ),
  );
}

async function removeFace(s) {
  if (!confirm(`Delete the registered face of ${s.identifier}? The camera will no longer check this student.`)) return;
  await api('DELETE', `/api/helper/students/${s.id}/face`);
  load();
}

$('#reg-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError(err, '');
  ok.hidden = true;
  const identifier = $('#identifier').value.trim();
  if (!identifier) return showError(err, 'Enter the student’s name or roll number.');
  if (!descriptor) return showError(err, 'Choose a photo of the student.');
  if (!$('#consent').checked) return showError(err, 'A parent or guardian must agree before a student’s face is registered.');
  try {
    await api('POST', '/api/helper/students', {
      identifier,
      descriptor,
      consent: true,
      helperId: $('#helper').value || null,
    });
    ok.textContent = `${identifier} is registered.`;
    ok.hidden = false;
    $('#reg-form').reset();
    setFace(null);
    load();
  } catch (ex) {
    showError(err, ex.message);
  }
});

load().catch((e) => showError(err, e.message));
