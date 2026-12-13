// Answer sheet: structured, printable, exact words. Printed to PDF by the browser so every script renders.
import { api } from './api.js';
import { $ } from './ui.js';
import { sheetParts } from './sheetview.js';

const params = new URLSearchParams(location.search);
const token = params.get('t');
const sessionId = params.get('session');

$('#print').addEventListener('click', () => window.print());
if (token) $('#back').href = `/exam.html?t=${encodeURIComponent(token)}`;
else if (params.get('from') === 'admin') $('#back').href = '/admin.html';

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
  document.title = `Answer sheet – ${d.student} – ${d.exam.title}`;
  $('#sheet').replaceChildren(...sheetParts(d));
  $('#sheet').hidden = false;
  // Opened with Download PDF (admin page): the print dialog opens straight away – choose Save as PDF.
  if (params.get('print') === '1') setTimeout(() => window.print(), 400);
}

load();
