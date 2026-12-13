// Exam board (demo): lock a question paper on this computer and print its QR key.
import { api, requireLogin, logout } from './api.js';
import { $, el, showError, formatDateTime, languageLabel } from './ui.js';
import { LANGUAGES } from './languages.js';
import { lockFile, qrText } from './sealcrypto.js';

await requireLogin(['teacher']);
$('#logout').addEventListener('click', logout);
$('#lock-language').replaceChildren(...LANGUAGES.map((l) => el('option', { value: l.code }, languageLabel(l.code))));
const err = $('#lock-error');

$('#lock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError(err, '');
  const title = $('#lock-title').value.trim();
  const file = $('#lock-file').files[0];
  if (!title) return showError(err, 'Enter the name of the paper.');
  if (!file) return showError(err, 'Choose the question paper file.');
  const releaseAt = $('#lock-release').value ? new Date($('#lock-release').value).getTime() : null;
  const online = $('#lock-online').checked;
  if (online && !releaseAt) return showError(err, 'Choose the release time for the online key (or untick it).');
  const btn = $('#lock-form button[type=submit]');
  btn.disabled = true;
  try {
    // Locked here, in the browser: the readable paper and the key never leave this computer.
    const { locked, key, iv } = await lockFile(new Uint8Array(await file.arrayBuffer()));
    const res = await fetch('/api/board/locked', {
      method: 'POST',
      headers: {
        'X-PE': '1',
        'Content-Type': 'application/octet-stream',
        'X-Title': encodeURIComponent(title),
        'X-Subject': encodeURIComponent($('#lock-subject').value.trim()),
        'X-Language': $('#lock-language').value,
        'X-File-Name': encodeURIComponent(file.name),
        ...(releaseAt ? { 'X-Release-At': String(releaseAt) } : {}),
        // Online release: the key is left with the board's key server, which hands it out only at the release time.
        ...(online ? { 'X-Release-Key': `${key}.${iv}` } : {}),
      },
      body: locked,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'The paper could not be locked.');
    showQr(title, qrText(data.id, key, iv));
    makePackage({ id: data.id, title, language: $('#lock-language').value, fileName: file.name, releaseAt, online, locked });
    $('#qr-release').textContent = releaseAt
      ? `Opens at ${new Date(releaseAt).toLocaleString()}${online ? ' – the board\'s key server releases the key at that time, or scan this QR code.' : ' – only with this QR code (the key is not kept anywhere else: if it is lost, the paper cannot be opened).'}`
      : 'Opens whenever this QR code is scanned. The key is not kept anywhere else: if it is lost, the paper cannot be opened.';
    $('#lock-form').reset();
    loadList();
  } catch (ex) {
    showError(err, ex.message);
  } finally {
    btn.disabled = false;
  }
});

function showQr(title, text) {
  const code = window.qrcode(0, 'M');
  code.addData(text);
  code.make();
  const img = el('img', { src: code.createDataURL(8, 4), alt: `QR key for ${title}` });
  $('#qr-image').replaceChildren(img);
  $('#qr-title').textContent = title;
  $('#qr-key').textContent = text;
  $('#qr-card').dataset.qr = text; // read by the automated test
  $('#qr-card').hidden = false;
  $('#lock-form').hidden = true;
  $('#qr-card').focus();
}
$('#qr-print').addEventListener('click', () => window.print());

// The encrypted package for schools: the locked paper plus its name and release time (no key inside).
let pkg = null;
function makePackage({ id, title, language, fileName, releaseAt, online, locked }) {
  let bin = '';
  for (let i = 0; i < locked.length; i += 0x8000) bin += String.fromCharCode(...locked.subarray(i, i + 0x8000));
  const text = JSON.stringify({ format: 'scribe-voice-paper', version: 1, id, title, language, fileName, releaseAt, keyOnline: online, data: btoa(bin) });
  pkg = { name: `${title.replace(/[^\w\- ]+/g, '').trim() || 'paper'}.svpaper`, text };
  window.__svPackage = pkg; // read by the automated test
}
$('#pkg-download').addEventListener('click', () => {
  if (!pkg) return;
  const a = el('a', { href: URL.createObjectURL(new Blob([pkg.text], { type: 'application/octet-stream' })), download: pkg.name });
  document.body.append(a);
  a.click();
  a.remove();
});
$('#qr-another').addEventListener('click', () => {
  $('#qr-card').hidden = true;
  $('#lock-form').hidden = false;
  $('#lock-title').focus();
});

async function loadList() {
  const { locked } = await api('GET', '/api/board/locked');
  $('#locked-list').replaceChildren(
    locked.length
      ? el('ul', { class: 'locked-list' }, ...locked.map((l) => el('li', {}, el('strong', {}, l.title), ` · ${languageLabel(l.language)} · locked ${formatDateTime(l.createdAt)}${l.releaseAt ? ` · opens ${formatDateTime(l.releaseAt)}` : ''}`)))
      : el('p', { class: 'muted' }, 'No locked papers yet.'),
  );
}
loadList().catch((e) => showError(err, e.message));
