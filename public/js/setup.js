// Helper: create a student exam session.
import { api, requireLogin, logout } from './api.js';
import { $, el, showError } from './ui.js';
import { PROFILES } from './profiles.js';
import { LANGUAGES, languageLabel } from './languages.js';

const user = await requireLogin(['helper']);
$('#school-name').textContent = `${user.schoolName} · ${user.displayName}`;
$('#logout').addEventListener('click', logout);

const form = $('#setup-form');
const err = $('#form-error');
let papers = [];
let created = null;

// Only students on the Students page can be set up (the server refuses other names): suggest them while typing.
api('GET', '/api/helper/students')
  .then(({ students }) => {
    $('#registered-list').replaceChildren(...students.map((s) => el('option', { value: s.identifier })));
  })
  .catch(() => {});

// Profiles – phase 2 profiles are shown but disabled so helpers know they are coming.
$('#profiles').replaceChildren(
  ...Object.values(PROFILES).map((p) =>
    el(
      'label',
      { class: 'choice' },
      el('input', { type: 'checkbox', name: 'profile', value: p.id, disabled: !p.available }),
      el('div', {}, el('strong', {}, p.label), el('span', {}, p.available ? p.description : `${p.short}.`)),
    ),
  ),
);

$('#language').replaceChildren(...LANGUAGES.map((l) => el('option', { value: l.code }, languageLabel(l.code))));

// The question paper must be in the student's language, so the paper list follows the language.
$('#language').addEventListener('change', renderPapers);

$('#paper').addEventListener('change', () => {
  const p = papers.find((x) => String(x.id) === $('#paper').value);
  if (p) $('#duration').value = p.durationMin;
});

const selectedProfiles = () => [...form.querySelectorAll('input[name=profile]:checked')].map((i) => i.value);

function renderPapers() {
  const lang = $('#language').value;
  const matching = papers.filter((p) => p.language === lang);
  showError(err, '');
  if (!matching.length) {
    $('#paper').replaceChildren(el('option', { value: '' }, `No ${languageLabel(lang)} paper yet`));
    $('#duration').value = '';
    if (papers.length) {
      showError(err, `There is no published question paper in ${languageLabel(lang)} yet. Create one in Question papers (you can duplicate an existing paper and translate it).`);
    }
    return;
  }
  $('#paper').replaceChildren(...matching.map((p) => el('option', { value: p.id }, `${p.title} · ${p.questionCount} questions`)));
  $('#paper').dispatchEvent(new Event('change'));
}

async function loadPapers() {
  try {
    ({ papers } = await api('GET', '/api/helper/papers'));
    if (!papers.length) {
      $('#paper').replaceChildren(el('option', { value: '' }, 'No published papers yet'));
      showError(err, 'There are no published question papers. Publish one in Question papers first.');
      return;
    }
    renderPapers();
  } catch (e) {
    showError(err, e.message);
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  showError(err, '');
  const profiles = selectedProfiles();
  const studentIdentifier = $('#student').value.trim();
  if (!studentIdentifier) return showError(err, 'Enter the student name or ID.');
  if (!profiles.length) return showError(err, 'Choose at least one condition.');
  if (!$('#paper').value) return showError(err, 'Choose a question paper.');
  // Which button was pressed decides exam vs practice. Screen/voice options come from the profile presets.
  const mode = e.submitter?.value === 'practice' ? 'practice' : 'exam';
  const buttons = [...form.querySelectorAll('button[type=submit]')];
  buttons.forEach((b) => (b.disabled = true));
  try {
    const { session } = await api('POST', '/api/helper/sessions', {
      studentIdentifier,
      profiles,
      language: $('#language').value,
      examId: Number($('#paper').value),
      durationMin: $('#duration').value === '' ? null : Number($('#duration').value),
      extraMin: $('#extra').value === '' ? 0 : Number($('#extra').value),
      mode,
    });
    created = session;
    $('#created-title').textContent = mode === 'practice' ? 'Practice session ready' : 'Session ready';
    $('#created-code').textContent = session.joinCode;
    // Exam sessions check the student's face – but only if their photo was registered under the same name.
    const faceNote = $('#created-face');
    faceNote.hidden = mode === 'practice' || session.faceRegistered;
    faceNote.textContent = 'No face check for this student: no photo is registered under this name. To turn it on, register the photo on the Students page with the same name, then set up the student again.';
    $('#created-code').setAttribute('aria-label', `Code: ${session.joinCode.split('').join(' ')}`);
    form.hidden = true;
    $('#created').hidden = false;
    $('#created').focus();
  } catch (ex) {
    showError(err, ex.message);
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
});

async function openHere(start) {
  try {
    if (start) await api('POST', `/api/helper/sessions/${created.id}/start`, {});
    const { url } = await api('POST', `/api/helper/sessions/${created.id}/open`, {});
    location.assign(url);
  } catch (e) {
    showError(err, e.message);
    form.hidden = false;
  }
}
$('#start-here').addEventListener('click', () => openHere(true));

// Kiosk launcher: a small Windows file that opens this student's exam in Chrome (or Edge) kiosk mode.
$('#kiosk-download')?.addEventListener('click', async () => {
  try {
    const { url } = await api('POST', `/api/helper/sessions/${created.id}/open`, {});
    const examUrl = new URL(url, location.origin).href;
    const bat = [
      '@echo off',
      'rem Scribe Voice - opens the exam in kiosk mode (full screen, no tabs or address bar).',
      'rem Close all Chrome and Edge windows first. To leave kiosk mode after the exam: Alt+F4.',
      `start "" chrome --kiosk --no-first-run "${examUrl}" || start "" msedge --kiosk "${examUrl}" --edge-kiosk-type=fullscreen`,
      '',
    ].join(String.fromCharCode(13, 10));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bat], { type: 'application/octet-stream' }));
    a.download = `scribe-voice-kiosk-${created.joinCode}.bat`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (e) {
    showError(err, e.message);
  }
});
$('#open-here').addEventListener('click', () => openHere(false));
$('#another').addEventListener('click', () => {
  form.reset();
  $('#created').hidden = true;
  form.hidden = false;
  renderPapers();
  $('#student').focus();
});

loadPapers();
