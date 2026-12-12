// Open a password-encrypted answer-sheet file (.svsheets) in the browser. Nothing is uploaded.
import { $, el } from './ui.js';
import { decryptSheets } from './sheetcrypto.js';
import { sheetParts } from './sheetview.js';

$('#print').addEventListener('click', () => window.print());

$('#open-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#open-error');
  err.hidden = true;
  const file = $('#sheets-file').files[0];
  if (!file) return showError('Choose the .svsheets file first.');
  $('#open-btn').disabled = true;
  $('#open-btn').textContent = 'Opening…';
  try {
    const bundle = await decryptSheets(new Uint8Array(await file.arrayBuffer()), $('#sheets-password').value);
    const sheets = Array.isArray(bundle.sheets) ? bundle.sheets : [];
    $('#sheets').replaceChildren(...sheets.map((d) => el('article', { class: 'sheet sheet-page' }, ...sheetParts(d))));
    $('#opened-text').textContent =
      `Opened ${sheets.length} answer sheet${sheets.length === 1 ? '' : 's'} from ${bundle.school || 'the school'}, ` +
      `encrypted ${new Date(bundle.createdAt).toLocaleString()}.`;
    $('#opened').hidden = false;
    $('#open-form').hidden = true;
  } catch (ex) {
    showError(ex.message);
  } finally {
    $('#open-btn').disabled = false;
    $('#open-btn').textContent = 'Open';
  }
});

function showError(text) {
  $('#open-error').textContent = text;
  $('#open-error').hidden = false;
}
