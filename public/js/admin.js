// Admin / exam board: every student's answer sheet (open or download as PDF) and the logs of students and helpers.
import { api, requireLogin, logout } from './api.js';
import { $, el, showError, statusChip, formatDateTime, END_REASONS } from './ui.js';
import { EVENT_TEXT, HELPER_LOG, describeEvent } from './loglabels.js';

const user = await requireLogin(['admin']);
$('#school-name').textContent = `${user.schoolName} · ${user.displayName}`;
$('#logout').addEventListener('click', logout);

const norm = (s) => String(s || '').toLowerCase();

// ---------- Answer sheets ----------
let sheets = [];
function renderSheets() {
  const f = norm($('#sheet-filter').value).trim();
  const shown = sheets.filter((s) => !f || norm(`${s.student} ${s.paper} ${s.subject} ${s.helper}`).includes(f));
  const list = $('#sheet-list');
  if (!shown.length) {
    list.replaceChildren(el('li', { class: 'empty' }, sheets.length ? 'No sheet matches the search.' : 'No answer sheets yet. They appear here when an exam is submitted or ended.'));
    return;
  }
  list.replaceChildren(
    ...shown.map((s) => {
      const url = `/sheet.html?session=${s.sessionId}&from=admin`;
      return el(
        'li',
        { class: 'paper-item' },
        el(
          'div',
          {},
          el('strong', {}, s.student),
          ' · ',
          el('span', {}, s.paper),
          el(
            'div',
            { class: 'small muted' },
            [
              s.mode === 'practice' ? 'Practice' : 'Exam',
              `finished ${formatDateTime(s.finishedAt)}`,
              END_REASONS[s.endReason] || null,
              `${s.answered} of ${s.questions} answered`,
              s.helper ? `helper: ${s.helper}` : null,
              s.removed ? 'removed from the room' : null,
            ]
              .filter(Boolean)
              .join(' · '),
          ),
        ),
        el(
          'div',
          { class: 'row' },
          statusChip(s.status),
          el('a', { class: 'btn btn-secondary btn-sm', href: url }, 'Open'),
          el('a', { class: 'btn btn-sm', href: `${url}&print=1`, target: '_blank', rel: 'noopener', 'aria-label': `Download PDF of ${s.student}'s answer sheet` }, '⬇ Download PDF'),
        ),
      );
    }),
  );
}
async function loadSheets() {
  try {
    ({ sheets } = await api('GET', '/api/admin/sheets'));
    showError($('#sheets-error'), '');
    renderSheets();
  } catch (e) {
    showError($('#sheets-error'), e.message);
  }
}
$('#sheet-filter').addEventListener('input', renderSheets);

// ---------- Logs ----------
let which = 'students';
let entries = [];
function logText(e) {
  if (which === 'staff') return { who: e.by || 'Staff', text: describeEvent(HELPER_LOG, e) };
  const by = e.actor?.startsWith('helper') ? ' · by helper' : '';
  return { who: `${e.student} · ${e.paper}${e.mode === 'practice' ? ' (practice)' : ''}`, text: describeEvent(EVENT_TEXT, e) + by };
}
function renderLog() {
  const f = norm($('#log-filter').value).trim();
  const rows = entries.map((e) => ({ e, ...logText(e) })).filter((r) => !f || norm(`${r.who} ${r.text}`).includes(f));
  $('#log-list').replaceChildren(
    ...(rows.length
      ? rows.map((r) =>
          el(
            'li',
            {},
            el('span', { class: 'when' }, formatDateTime(r.e.at)),
            el('span', { class: r.text.startsWith('⚠') ? 'warn' : '' }, el('strong', {}, r.who), ' – ', r.text),
          ),
        )
      : [el('li', {}, entries.length ? 'Nothing matches the search.' : 'Nothing logged yet.')]),
  );
}
async function loadLog() {
  try {
    ({ log: entries } = await api('GET', `/api/admin/logs/${which}`));
    showError($('#logs-error'), '');
    renderLog();
  } catch (e) {
    showError($('#logs-error'), e.message);
  }
}
for (const b of document.querySelectorAll('.log-tab')) {
  b.addEventListener('click', () => {
    which = b.dataset.log;
    for (const t of document.querySelectorAll('.log-tab')) {
      const on = t === b;
      t.setAttribute('aria-pressed', String(on));
      t.classList.toggle('btn-secondary', !on);
    }
    loadLog();
  });
}
$('#log-filter').addEventListener('input', renderLog);
$('#log-refresh').addEventListener('click', () => {
  loadSheets();
  loadLog();
});

loadSheets();
loadLog();
