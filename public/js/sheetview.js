// Layout of one answer sheet. Shared by /sheet.html (one sheet) and /open-sheets.html (an encrypted file).
import { optionLabel } from './languages.js';
import { el, languageLabel, formatDateTime, formatDuration, END_REASONS } from './ui.js';
import { renderFigure } from './figureview.js';
import { BASE_MAPS, baseMapOf } from './basemaps.js';
import { parseSheet, describe, SHEETS } from './sheets.js';
import { renderSheet } from './sheetdraw.js';

/** The graph or geometry sheet the student drew on, to scale. */
function sheetOf(q) {
  const s = parseSheet(q.answer);
  if (!s) return null;
  const box = el('div', { class: 'figure-box' });
  renderSheet(box, q.answer, { title: `Question ${q.number} – ${SHEETS[s.kind].name}` });
  return box;
}

/** The answer as text; a sheet's steps in words (without the stored coordinates). */
function answerText(q) {
  const s = parseSheet(q.answer);
  if (!s) return q.answer;
  const steps = s.items.map((it, i) => `${i + 1}. ${describe(it, s.kind)}`);
  const nl = '\n';
  return [s.other.trim(), steps.length ? `${SHEETS[s.kind].name}:${nl}${steps.join(nl)}` : ''].filter(Boolean).join(nl + nl);
}

/** The question's picture; for map / drawing answers, with the grid and the student's marks on it. */
function figureOf(q) {
  const base = q.figure ? null : baseMapOf(q.answer); // a built-in map the student opened ("Hey, India map")
  const marked = Boolean(base) || q.answerKind === 'map' || q.answerKind === 'draw';
  const picture = q.figure || (base ? BASE_MAPS[base].url : null);
  if (!picture && !marked) return null;
  const box = el('div', { class: 'figure-box' });
  renderFigure(box, { figure: picture, answer: marked ? q.answer : '', grid: marked, title: `Question ${q.number}${base ? ` – ${BASE_MAPS[base].name}` : ''}${marked ? ' with the student’s marks' : ''}` });
  return box;
}

export function sheetParts(d) {
  const s = d.session;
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

  return [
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
        figureOf(q),
        sheetOf(q),
        q.answer.trim()
          ? el('div', { class: 'answer', lang: s.language, dir: 'auto' }, answerText(q))
          : el('div', { class: 'answer empty-answer' }, 'No answer given.'),
      ),
    ),
    el('footer', {},
      el('p', { style: 'margin:0 0 .3rem' },
        'Answers were dictated by the student and transcribed word for word by speech recognition (Exact mode). ' +
        'No AI rewriting, correction or summarising was applied. Recognition errors the student did not correct are shown as recognised.'),
      el('p', { style: 'margin:0' },
        `Integrity record: ${d.integrity.edits} answer edits · ${d.integrity.helpRequests} help requests · ${d.integrity.pauses} pauses. ` +
        `Generated ${formatDateTime(d.generatedAt)}.`),
    ),
  ];
}
