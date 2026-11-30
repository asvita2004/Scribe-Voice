// Answer sheet: structured, printable, exact words. Printed to PDF by the browser so every script renders.
import { api } from './api.js';
import { optionLabel } from './languages.js';
import { $, el, languageLabel, formatDateTime, formatDuration, END_REASONS } from './ui.js';

const params = new URLSearchParams(location.search);
const token = params.get('t');
const sessionId = params.get('session');

$('#print').addEventListener('click', () => window.print());
if (token) $('#back').href = `/exam.html?t=${encodeURIComponent(token)}`;

async function load() {
  try {
    const data = token
      ? await api('GET', '/api/student/sheet', undefined, { token })
      : await api('GET', `/api/helper/sessions/${encodeURIComponent(sessionId || '')}/sheet`);
    render(data);
  } catch (e) {
    if (e.status === 401 && !token) return location.replace(`/login.html?next=${encodeURIComponent(location.pathname + location.search)}`);
    $('#error').textContent = e.message;
    $('#error').hidden = false;
  }
}

function render(d) {
  const s = d.session;
  document.title = `Answer sheet – ${d.student} – ${d.exam.title}`;
  const rows = [
    ['School', d.school],
    ['Student', d.student],
    ['Examination', d.exam.title],
    ['Subject', d.exam.subject || '—'],
    ['Language', languageLabel(s.language)],
    ['Support profile', s.profiles.join(', ')],
    ['Time allowed', `${formatDuration(s.baseDurationSec)}${s.extraTimeSec ? ` + ${formatDuration(s.extraTimeSec)} extra` : ''}`],
    ['Time used', formatDuration(s.timeUsedSec)],
    ['Started', formatDateTime(s.startedAt)],
    [s.status === 'ended' ? 'Ended' : 'Submitted', formatDateTime(s.submittedAt || s.endedAt)],
    ['How it finished', END_REASONS[s.endReason] || s.endReason || '—'],
    ['Session ID', String(s.id)],
  ];

  const sheet = $('#sheet');
  sheet.replaceChildren(
    el('header', {},
      el('h1', { id: 'sheet-title' }, 'Answer sheet'),
      el('p', { class: 'small', style: 'margin:0' }, 'Scribe Voice – voice scribe'),
      s.mode === 'practice' ? el('p', {}, el('span', { class: 'practice-mark' }, 'PRACTICE – NOT FOR GRADING')) : null,
    ),
    el('table', {}, el('tbody', {}, ...rows.map(([k, v]) => el('tr', {}, el('th', { scope: 'row' }, k), el('td', {}, v))))),
    ...d.questions.map((q) =>
      el('section', { class: 'qa' },
        el('h2', { lang: d.exam.language }, `Q${q.number}. ${q.text}${q.marks != null ? ` (${q.marks} marks)` : ''}`),
        q.type === 'mcq' && q.options?.length
          ? el('p', { class: 'small', lang: d.exam.language }, q.options.map((o, i) => `(${optionLabel(d.exam.language, i)}) ${o}`).join('   '))
          : null,
        q.answer.trim()
          ? el('div', { class: 'answer', lang: s.language, dir: 'auto' }, q.answer)
          : el('div', { class: 'answer empty-answer' }, 'No answer given.'),
      ),
    ),
    el('footer', {},
      el('p', { style: 'margin:0 0 .3rem' },
        'Answers were dictated by the student and transcribed word for word by browser speech recognition (Exact mode). ' +
        'No AI rewriting, correction or summarising was applied. Recognition errors the student did not correct are shown as recognised.'),
      el('p', { style: 'margin:0' },
        `Integrity record: ${d.integrity.edits} answer edits · ${d.integrity.helpRequests} help requests · ${d.integrity.pauses} pauses. ` +
        `Generated ${formatDateTime(d.generatedAt)}.`),
    ),
  );
  sheet.hidden = false;
}

load();
