// Helper dashboard: live view of every student in the room, help alerts, pause / resume / end.
import { api, requireLogin, logout } from './api.js';
import { $, el, toast, statusChip, profileLabel, languageLabel, formatTime, END_REASONS, unlockAudio, beep, vibrate } from './ui.js';
import { formatClock } from './timer.js';
import { createProctor } from './proctor.js';
import { encryptSheets, MIN_PASSWORD } from './sheetcrypto.js';

const POLL_MS = 3000;
const user = await requireLogin(['helper']);
$('#school-name').textContent = `${user.schoolName} · ${user.displayName}`;
$('#logout').addEventListener('click', logout);

let sessions = [];
let serverOffset = 0;
let soundOn = false;
const alerted = new Set(); // help requests we already beeped for

// ---------- Sound alerts (browsers need one tap before playing sound) ----------
$('#sound-toggle').addEventListener('click', (e) => {
  soundOn = !soundOn;
  if (soundOn) {
    unlockAudio();
    beep({ times: 1 });
  }
  e.currentTarget.setAttribute('aria-pressed', String(soundOn));
  e.currentTarget.textContent = soundOn ? 'Sound alerts on' : 'Turn on sound alerts';
});

$('#scope').addEventListener('change', refresh);

// ---------- Dialogs ----------
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', (e) => {
    if (e.target.matches('[data-close]')) d.close();
  });
}

function confirmAction(title, text, okLabel = 'Confirm') {
  const d = $('#confirm-dialog');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-ok').textContent = okLabel;
  d.showModal();
  return new Promise((resolve) => {
    const ok = () => {
      cleanup();
      d.close();
      resolve(true);
    };
    const cancel = () => {
      cleanup();
      resolve(false);
    };
    const cleanup = () => {
      $('#confirm-ok').removeEventListener('click', ok);
      d.removeEventListener('close', cancel);
    };
    $('#confirm-ok').addEventListener('click', ok);
    d.addEventListener('close', cancel, { once: true });
  });
}

// ---------- Actions ----------
async function act(s, action) {
  const labels = {
    start: null,
    pause: ['Pause this exam?', `The timer for ${s.studentIdentifier} will stop until you resume.`, 'Pause'],
    resume: null,
    end: ['End this exam?', `${s.studentIdentifier}'s exam will be closed and their answers locked. This cannot be undone.`, 'End exam'],
  };
  if (labels[action] && !(await confirmAction(...labels[action]))) return;
  try {
    await api('POST', `/api/helper/sessions/${s.id}/${action}`, {});
    toast(`${s.studentIdentifier}: ${action === 'start' ? 'exam started' : action === 'end' ? 'exam ended' : action + 'd'}.`);
    refresh();
  } catch (e) {
    toast(e.message, { error: true });
  }
}

async function startEveryone() {
  const waiting = sessions.filter((s) => s.status === 'ready');
  if (!waiting.length) return;
  const ok = await confirmAction(
    `Start all ${waiting.length} students now?`,
    `${waiting.map((s) => s.studentIdentifier).join(', ')} will all start at the same moment, and their timers begin. Check that every student is on the "Waiting" screen first.`,
    'Start all',
  );
  if (!ok) return;
  try {
    const { started } = await api('POST', '/api/helper/sessions/start-all', {});
    toast(`${started} students started together.`);
    refresh();
  } catch (e) {
    toast(e.message, { error: true });
  }
}

async function openOnThisDevice(s, startFirst) {
  try {
    // Handing this laptop to the student: the exam page has its own lock.
    if (roomLock.armed) {
      reportRoom('opened_exam_here', s.studentIdentifier);
      roomLock.armed = false;
      await proctor.release();
    }
    if (startFirst && s.status === 'ready') await api('POST', `/api/helper/sessions/${s.id}/start`, {});
    const { url } = await api('POST', `/api/helper/sessions/${s.id}/open`, {});
    location.assign(url);
  } catch (e) {
    toast(e.message, { error: true });
  }
}

async function removeSession(s) {
  const running = ['active', 'paused'].includes(s.status);
  const ok = await confirmAction(
    `Remove ${s.studentIdentifier}?`,
    running
      ? `${s.studentIdentifier} is still taking the exam. Removing will END the exam now and lock their answers, then remove them from the exam room.`
      : `${s.studentIdentifier} will be removed from the exam room. The exam record and answer sheet are kept for the school's records.`,
    running ? 'End exam and remove' : 'Remove',
  );
  if (!ok) return;
  try {
    if (running) await api('POST', `/api/helper/sessions/${s.id}/end`, {});
    await api('DELETE', `/api/helper/sessions/${s.id}`);
    toast(`${s.studentIdentifier} removed.`);
    refresh();
  } catch (e) {
    toast(e.message, { error: true });
  }
}

async function acknowledge(s) {
  try {
    await api('POST', `/api/helper/sessions/${s.id}/help/ack`, {});
    toast(`Told ${s.studentIdentifier} you are coming.`);
    refresh();
  } catch (e) {
    toast(e.message, { error: true });
  }
}

/** The question paper this student is sitting – read only (no editing in the exam room). */
async function showPaper(s) {
  try {
    const { paper } = await api('GET', `/api/papers/${s.examId}`);
    $('#paper-title').textContent = paper.title;
    const marks = paper.questions.reduce((t, q) => t + (Number(q.marks) || 0), 0);
    $('#paper-meta').textContent = [paper.subject, languageLabel(paper.language), `${paper.durationMin} minutes`, `${paper.questions.length} questions`, marks ? `${marks} marks` : null]
      .filter(Boolean)
      .join(' · ');
    $('#paper-instructions').hidden = !paper.instructions;
    $('#paper-instructions').textContent = paper.instructions || '';
    $('#paper-questions').replaceChildren(
      ...paper.questions.map((q) =>
        el(
          'li',
          {},
          el('p', { class: 'paper-q' }, q.text, q.marks ? el('span', { class: 'muted small' }, ` (${q.marks} ${Number(q.marks) === 1 ? 'mark' : 'marks'})`) : null),
          q.options?.length ? el('ol', { class: 'paper-options', type: 'a' }, ...q.options.map((o) => el('li', {}, o))) : null,
          q.figure ? el('img', { class: 'figure-thumb', src: q.figure, alt: `Picture for question ${q.number}` }) : null,
          q.answerKind === 'map' ? el('p', { class: 'small muted' }, '🗺 Answered by marking places on the picture (grid)') : q.answerKind === 'draw' ? el('p', { class: 'small muted' }, '✏ Answered by drawing / labelling by voice (grid)') : null,
        ),
      ),
    );
    $('#paper-dialog').showModal();
  } catch (e) {
    toast(e.message, { error: true });
  }
}

async function showLog(s) {
  try {
    const { log } = await api('GET', `/api/helper/sessions/${s.id}/log`);
    $('#log-title').textContent = `Integrity log – ${s.studentIdentifier}`;
    const list = $('#log-list');
    list.replaceChildren(
      ...log.map((e) =>
        el('li', {}, el('time', { datetime: new Date(e.at).toISOString() }, formatTime(e.at)), el('span', {}, describe(e))),
      ),
    );
    $('#log-dialog').showModal();
  } catch (e) {
    toast(e.message, { error: true });
  }
}

const EVENT_TEXT = {
  session_created: 'Session created',
  exam_started: 'Exam started',
  question_accessed: (d) => `Opened question ${d?.question}`,
  answer_saved: (d) => `Answer saved – question ${d?.question} (${d?.action?.replace(/_/g, ' ')})`,
  answer_edited: (d) => `Answer edited – question ${d?.question} (${d?.action?.replace(/_/g, ' ')})`,
  language_switched: (d) => `Language changed ${languageLabel(d?.from)} → ${languageLabel(d?.to)}`,
  help_requested: 'Student asked for help',
  help_acknowledged: 'Helper acknowledged help request',
  exam_paused: 'Exam paused',
  exam_resumed: 'Exam resumed',
  exam_submitted: (d) => (d?.reason === 'time_up' ? 'Submitted automatically (time up)' : 'Submitted by student'),
  exam_ended: 'Exam ended by helper',
  time_expired: 'Time expired',
  opened_on_device: (d) => (d?.via === 'join_code' ? 'Opened on student device (join code)' : 'Opened on helper device'),
  helper_pin_failed: (d) => `Wrong helper PIN entered (${d?.action})`,
  session_removed: 'Removed from the exam room',
  left_fullscreen: '⚠ Left full screen',
  left_exam_window: '⚠ Switched to another window',
  returned_to_exam: 'Returned to the exam screen',
  blocked_action: (d) => `Blocked: ${d?.kind || 'shortcut'}`,
  face_verified: 'Face matched the registered photo',
  face_mismatch: '⚠ Face did not match the registered photo',
  face_missing: '⚠ No face seen by the camera',
  multiple_faces: (d) => `⚠ ${d?.faces || 'Several'} faces seen by the camera`,
  face_not_registered: 'No registered photo for this student',
  face_override: 'Helper let the student in after a failed face check (PIN)',
};
function describe(e) {
  const t = EVENT_TEXT[e.event];
  const text = typeof t === 'function' ? t(e.detail) : t || e.event;
  return e.actor.startsWith('helper') ? `${text} · by helper` : text;
}

// Face check results that need the helper's attention.
const FACE_PROBLEMS = { face_mismatch: 'Face does not match', face_missing: 'No face seen', multiple_faces: 'More than one face' };

// ---------- Rendering ----------
function remainingNow(s) {
  if (s.status !== 'active') return s.timing.remaining;
  const drift = Math.floor((Date.now() + serverOffset - s._fetchedAt) / 1000);
  return Math.max(0, s.timing.remaining - drift);
}

function card(s) {
  const help = Boolean(s.helpPendingSince);
  const running = ['ready', 'active', 'paused'].includes(s.status);
  const actions = [];
  if (help) actions.push(el('button', { class: 'btn btn-danger btn-sm', onclick: () => acknowledge(s) }, "I'm coming"));
  if (s.status === 'ready') {
    actions.push(el('button', { class: 'btn btn-sm', onclick: () => openOnThisDevice(s, true) }, 'Start on this device'));
    actions.push(el('button', { class: 'btn btn-secondary btn-sm', 'data-start': '', onclick: () => act(s, 'start') }, 'Start (student device)'));
  }
  if (s.status === 'active') actions.push(el('button', { class: 'btn btn-secondary btn-sm', onclick: () => act(s, 'pause') }, 'Pause'));
  if (s.status === 'paused') actions.push(el('button', { class: 'btn btn-sm', onclick: () => act(s, 'resume') }, 'Resume'));
  if (s.status === 'active' || s.status === 'paused') {
    actions.push(el('button', { class: 'btn btn-secondary btn-sm', onclick: () => openOnThisDevice(s, false) }, 'Open on this device'));
  }
  if (running) actions.push(el('button', { class: 'btn btn-ghost btn-sm', onclick: () => act(s, 'end') }, 'End exam'));
  if (!running) actions.push(el('a', { class: 'btn btn-sm', href: `/sheet.html?session=${s.id}` }, 'Answer sheet'));
  actions.push(el('button', { class: 'btn btn-ghost btn-sm', onclick: () => showLog(s) }, 'Log'));
  actions.push(el('button', { class: 'btn btn-ghost btn-sm', 'data-view-paper': '', onclick: () => showPaper(s) }, 'View paper'));

  const rem = remainingNow(s);
  return el(
    'article',
    { class: `card session-card${help ? ' needs-help' : ''}`, 'aria-label': `Student ${s.studentIdentifier}` },
    el(
      'header',
      {},
      el('div', {}, el('h3', {}, s.studentIdentifier), el('div', { class: 'small muted' }, s.examTitle)),
      el(
        'div',
        { class: 'session-head-right' },
        el(
          'div',
          { class: 'session-meta', style: 'justify-content:flex-end' },
          help ? el('span', { class: 'chip chip-help' }, 'Needs help') : null,
          s.proctor?.away ? el('span', { class: 'chip chip-help' }, '⚠ Out of full screen') : null,
          FACE_PROBLEMS[s.proctor?.face] ? el('span', { class: 'chip chip-help' }, `⚠ ${FACE_PROBLEMS[s.proctor.face]}`) : null,
          !s.proctor?.away && s.proctor?.exits ? el('span', { class: 'chip', title: 'Times the student left the exam screen' }, `Left screen ×${s.proctor.exits}`) : null,
          statusChip(s.status),
        ),
        el('button', { type: 'button', class: 'remove-btn', 'aria-label': `Remove ${s.studentIdentifier}`, title: 'Remove student', onclick: () => removeSession(s) }, '×'),
      ),
    ),
    el(
      'div',
      { class: 'session-meta' },
      ...s.profiles.map((p) => el('span', { class: 'chip' }, profileLabel(p))),
      el('span', { class: 'chip' }, languageLabel(s.language)),
      s.mode === 'practice' ? el('span', { class: 'chip' }, 'Practice') : null,
      // Without a registered photo the exam opens without a face check – say so plainly.
      s.mode !== 'practice' && !s.faceRegistered
        ? el('span', { class: 'chip chip-ready', title: 'Register this student\'s photo on the Students page (same name) to turn on the face check.' }, '⚠ No face check – photo not registered')
        : null,
      s.mode !== 'practice' && s.faceRegistered ? el('span', { class: 'chip chip-active' }, '✓ Face check on') : null,
    ),
    el(
      'div',
      { class: 'session-stats' },
      el('div', { class: 'stat' }, el('b', { 'data-timer': s.id }, formatClock(rem)), el('span', {}, 'time left')),
      el('div', { class: 'stat' }, el('b', {}, `${s.answeredCount}/${s.questionCount}`), el('span', {}, 'answered')),
      el('div', { class: 'stat' }, el('b', { class: 'join-code', style: 'font-size:1.05rem' }, running ? s.joinCode : '—'), el('span', {}, 'join code')),
    ),
    s.endReason ? el('p', { class: 'small muted', style: 'margin:0' }, END_REASONS[s.endReason] || s.endReason) : null,
    el('div', { class: 'row' }, ...actions),
  );
}

function render() {
  const box = $('#sessions');
  if (!sessions.length) {
    box.replaceChildren(
      el('div', { class: 'empty', style: 'grid-column:1/-1' }, el('p', {}, 'No students yet.'), el('a', { class: 'btn', href: '/setup.html' }, 'Set up the first student')),
    );
  } else {
    // Keep keyboard focus stable across refreshes.
    const focusedLabel = document.activeElement?.closest?.('.session-card')?.getAttribute('aria-label');
    const focusedText = document.activeElement?.textContent;
    box.replaceChildren(...sessions.map(card));
    if (focusedLabel) {
      const c = [...box.querySelectorAll('.session-card')].find((x) => x.getAttribute('aria-label') === focusedLabel);
      [...(c?.querySelectorAll('button, a') || [])].find((b) => b.textContent === focusedText)?.focus();
    }
  }
  const running = sessions.filter((s) => ['active', 'paused'].includes(s.status)).length;
  const waiting = sessions.filter((s) => s.status === 'ready').length;
  const done = sessions.filter((s) => ['submitted', 'ended'].includes(s.status)).length;
  $('#summary').textContent = `${running} in progress · ${waiting} waiting · ${done} finished`;
  // One button starts every waiting student at the same moment.
  const startAll = $('#start-all');
  startAll.hidden = waiting < 2;
  startAll.textContent = `▶ Start all ${waiting} students`;

  const needHelp = sessions.filter((s) => s.helpPendingSince);
  // The banner is rebuilt on every refresh: one line per student, help requests first.
  const banner = $('#help-banner');
  const lines = needHelp.map((s) =>
    el(
      'div',
      { class: 'row' },
      el('strong', {}, `🔔 ${s.studentIdentifier} needs help (since ${formatTime(s.helpPendingSince)})`),
      el('button', { class: 'btn btn-sm', onclick: () => acknowledge(s) }, "I'm coming"),
    ),
  );
  for (const s of sessions) {
    // Proctoring: out of the exam screen right now, or the camera does not see the registered student.
    const issues = [];
    if (s.proctor?.away) issues.push(`left the exam screen at ${formatTime(s.proctor.leftAt)}`);
    if (FACE_PROBLEMS[s.proctor?.face]) issues.push(FACE_PROBLEMS[s.proctor.face].toLowerCase());
    if (issues.length) lines.push(el('div', { class: 'row' }, el('strong', {}, `⚠ ${s.studentIdentifier}: ${issues.join(' · ')} – please check`)));
  }
  banner.replaceChildren(...lines);
  banner.hidden = !lines.length;

  for (const s of needHelp) {
    const key = `${s.id}:${s.helpPendingSince}`;
    if (!alerted.has(key)) {
      alerted.add(key);
      if (soundOn) beep({ times: 3 });
      vibrate();
      document.title = '🔔 Help needed – Scribe Voice';
    }
  }
  if (!needHelp.length) document.title = 'Exam room – Scribe Voice';
}

// ---------- Exam-room lock: full screen until every student has submitted ----------
const reportRoom = (event, kind) => api('POST', '/api/helper/proctor', { event, kind }).catch(() => {});
const examsRunning = () => sessions.some((s) => ['active', 'paused'].includes(s.status));
const roomLock = { armed: false };
const proctor = createProctor({
  report: reportRoom,
  enabled: !localStorage.getItem('pe_test_no_proctor'), // the automated tests switch it off (headless Chrome)
  isRunning: () => roomLock.armed,
});

function updateRoomLock() {
  if (!proctor.enabled) return;
  const running = examsRunning();
  if (running && !roomLock.armed) {
    roomLock.armed = true;
    reportRoom('room_locked');
    proctor.arm(); // asks for a tap if the screen is not in full screen yet
  } else if (!running && roomLock.armed) {
    roomLock.armed = false;
    proctor.release();
    reportRoom('room_unlocked');
    toast('Every student has submitted. The exam room is unlocked.');
  }
  document.body.classList.toggle('room-locked', roomLock.armed);
  $('#room-lock-note').hidden = !roomLock.armed;
}

// While locked, other pages cannot be opened and the tab cannot be closed or reloaded without a warning.
document.addEventListener(
  'click',
  (e) => {
    const a = e.target.closest?.('a[href]');
    if (!roomLock.armed || !a) return;
    e.preventDefault();
    toast('The exam room is locked until every student has submitted.', { error: true });
    reportRoom('blocked_action', 'navigate');
  },
  true,
);
window.addEventListener('beforeunload', (e) => {
  if (!roomLock.armed) return;
  e.preventDefault();
  e.returnValue = '';
});

// A tap on Start (a real user action) is the moment to enter full screen.
document.addEventListener(
  'click',
  (e) => {
    if (proctor.enabled && !document.fullscreenElement && e.target.closest?.('[data-start]')) proctor.enter();
  },
  true,
);

// Helper log: logins, logouts and every exit from the locked exam room.
const HELPER_LOG = {
  logged_in: 'Logged in',
  logged_out: 'Logged out',
  login_failed: '⚠ Wrong password',
  room_locked: '🔒 Exam room locked (students writing)',
  room_unlocked: 'Exam room unlocked (everyone submitted)',
  left_fullscreen: '⚠ Left full screen',
  left_exam_window: '⚠ Left the exam room window',
  returned_to_exam: 'Returned to the exam room',
  blocked_action: (d) => `Blocked: ${d?.kind || 'shortcut'}`,
  opened_exam_here: (d) => `Opened ${d?.kind || 'a student'}'s exam on this laptop`,
  student_registered: (d) => `Registered ${d?.identifier || 'a student'}`,
  student_face_deleted: (d) => `Deleted the face of ${d?.identifier || 'a student'}`,
};
$('#start-all').addEventListener('click', startEveryone);
$('#helper-log-btn').addEventListener('click', async () => {
  const { activity } = await api('GET', '/api/helper/activity');
  $('#log-title').textContent = 'Helper log';
  $('#log-list').replaceChildren(
    ...(activity.length
      ? activity.map((a) => {
          const t = HELPER_LOG[a.event];
          return el('li', {}, el('span', { class: 'muted' }, `${formatTime(a.at)} · ${a.by || ''} · `), typeof t === 'function' ? t(a.detail) : t || a.event);
        })
      : [el('li', {}, 'Nothing yet.')]),
  );
  $('#log-dialog').showModal();
});

async function refresh() {
  try {
    const data = await api('GET', `/api/helper/sessions?scope=${$('#scope').value}`);
    serverOffset = data.serverNow - Date.now();
    const now = Date.now() + serverOffset;
    sessions = data.sessions.map((s) => ({ ...s, _fetchedAt: now }));
    $('#load-error').hidden = true;
    render();
    updateRoomLock();
  } catch (e) {
    if (e.status === 401) return location.replace('/login.html?next=/dashboard.html');
    $('#load-error').textContent = `Could not refresh: ${e.message}`;
    $('#load-error').hidden = false;
  }
}

// Tick the visible timers every second without re-rendering the cards.
setInterval(() => {
  for (const s of sessions) {
    const node = document.querySelector(`[data-timer="${s.id}"]`);
    if (node) node.textContent = formatClock(remainingNow(s));
  }
}, 1000);

// ---------- Encrypt every finished answer sheet ----------
// The browser encrypts with the helper's password and downloads one file; nothing readable leaves this computer.
async function openEncrypt() {
  $('#encrypt-error').hidden = true;
  $('#encrypt-done').hidden = true;
  $('#encrypt-pass').value = '';
  $('#encrypt-pass2').value = '';
  $('#encrypt-count').textContent = 'Counting finished answer sheets…';
  $('#encrypt-dialog').showModal();
  try {
    const { sheets } = await api('GET', '/api/helper/sheets');
    $('#encrypt-count').textContent = sheets.length
      ? `${sheets.length} finished answer sheet${sheets.length === 1 ? '' : 's'} will be locked with a password on this computer and downloaded as one file.`
      : 'No finished answer sheets yet – a sheet is ready once the student submits or the exam is ended.';
  } catch (e) {
    $('#encrypt-count').textContent = '';
    encryptError(e.message);
  }
  $('#encrypt-pass').focus();
}

function encryptError(text) {
  $('#encrypt-error').textContent = text;
  $('#encrypt-error').hidden = false;
}

function downloadFile(bytes, name) {
  const a = el('a', { href: URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' })), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 1000);
}

async function encryptAndDownload() {
  $('#encrypt-error').hidden = true;
  $('#encrypt-done').hidden = true;
  const pass = $('#encrypt-pass').value;
  if (pass.length < MIN_PASSWORD) return encryptError(`The password must be at least ${MIN_PASSWORD} characters.`);
  if (pass !== $('#encrypt-pass2').value) return encryptError('The two passwords are not the same.');
  const btn = $('#encrypt-send');
  btn.disabled = true;
  btn.textContent = 'Encrypting…';
  try {
    const { sheets } = await api('GET', '/api/helper/sheets');
    if (!sheets.length) return encryptError('There are no finished answer sheets yet.');
    const file = await encryptSheets({ school: user.schoolName, createdBy: user.displayName, createdAt: Date.now(), sheets }, pass);
    const name = `answer-sheets-${new Date().toISOString().slice(0, 10)}.svsheets`;
    downloadFile(file, name);
    $('#encrypt-done').textContent = `Encrypted ${sheets.length} answer sheet${sheets.length === 1 ? '' : 's'} into ${name}. Give the password separately – it is not in the file.`;
    $('#encrypt-done').hidden = false;
    $('#encrypt-pass').value = '';
    $('#encrypt-pass2').value = '';
  } catch (e) {
    encryptError(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Encrypt & download';
  }
}

$('#encrypt-btn').addEventListener('click', openEncrypt);
$('#encrypt-form').addEventListener('submit', (e) => (e.preventDefault(), encryptAndDownload()));

refresh();
setInterval(refresh, POLL_MS);
