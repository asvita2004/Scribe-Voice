// Teacher paper builder: list, create, edit, preview aloud, publish.
import { api, requireLogin, logout } from './api.js';
import { $, el, toast, showError, languageLabel, formatDateTime } from './ui.js';
import { LANGUAGES, optionLabel } from './languages.js';
import { Recognizer, Speaker, recognitionSupported, RECOGNITION_ERRORS } from './speech.js';

const user = await requireLogin(['teacher', 'helper']);
$('#school-name').textContent = `${user.schoolName} · ${user.displayName}`;
// Helpers see every paper and open the board's official paper (envelope QR code or encrypted file); they can
// change only the papers they opened themselves. The admin / exam board (and teachers) make and change the rest.
const isHelper = user.role === 'helper';
document.body.dataset.role = user.role; // the guided tour shows the helper's steps
const readOnlyFor = (p) => isHelper && Boolean(p.id) && p.createdBy !== user.id;
$('#logout').addEventListener('click', logout);

const speaker = new Speaker();
let current = null; // paper being edited (null id = new)
let dictating = null; // { rec, textarea, button }

$('#language').replaceChildren(...LANGUAGES.map((l) => el('option', { value: l.code }, languageLabel(l.code))));
if (!recognitionSupported) $('#dictate-note').textContent = 'Dictation needs Google Chrome. You can type questions here.';

if (isHelper) {
  $('#new-paper').textContent = '🔓 Open official paper (QR code / encrypted file)';
  const intro = $('#list-view .page-head p');
  if (intro) intro.textContent = 'Open the board’s official paper with the QR code from the sealed envelope or the board’s encrypted file. Papers made by the admin / exam board are view only.';
  // Ordinary uploads and the question builder are for the admin / exam board.
  $('#import-btn').hidden = true;
  $('#open-builder').hidden = true;
}

// ---------- List ----------
async function loadList() {
  try {
    const { papers } = await api('GET', '/api/papers');
    const list = $('#paper-list');
    if (!papers.length) {
      list.replaceChildren(el('li', { class: 'empty' }, 'No papers yet. Create the first one.'));
      return;
    }
    list.replaceChildren(
      ...papers.map((p) =>
        el(
          'li',
          { class: 'paper-item' },
          el(
            'div',
            {},
            el('strong', { lang: p.language }, p.title),
            el('div', { class: 'small muted' }, `${p.subject || 'No subject'} · ${languageLabel(p.language)} · ${p.questionCount} questions · ${p.durationMin} min · updated ${formatDateTime(p.updatedAt)}`),
          ),
          el(
            'div',
            { class: 'row' },
            el('span', { class: `chip chip-${p.status}` }, p.status === 'published' ? 'Published' : 'Draft'),
            p.inUse ? el('span', { class: 'chip' }, 'Used in exams') : null,
            el('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => openPaper(p.id) }, readOnlyFor(p) || p.inUse ? 'View' : 'Edit'),
          ),
        ),
      ),
    );
  } catch (e) {
    showError($('#list-error'), e.message);
  }
}

// ---------- Editor ----------
const TYPE_LABELS = { mcq: 'Multiple choice (MCQ)', short: 'Short answer', long: 'Long answer' };
const KIND_LABELS = { text: 'Answered in words', map: '🗺 Mark places on the picture (map)', draw: '✏ Draw or label by voice (diagram)' };

/** A picture for a question, made small enough to store: at most 1600 px on the longest side. */
export async function pictureToDataUrl(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Choose a PNG, JPEG or WebP picture.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    if (scale === 1 && file.size < 900_000) {
      return await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error('The picture could not be read.'));
        r.readAsDataURL(file);
      });
    }
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function questionRow(q = {}) {
  const type = q.type || 'short';
  const li = el('li', { class: 'question-row' });
  const num = el('span', { class: 'num', 'aria-hidden': 'true' });
  const typeSel = el('select', { class: 'q-type', 'aria-label': 'Question type' }, ...Object.entries(TYPE_LABELS).map(([v, label]) => el('option', { value: v }, label)));
  typeSel.value = type;
  const marks = el('input', { type: 'number', min: 0, max: 1000, class: 'marks', 'aria-label': 'Marks', placeholder: 'Marks', inputmode: 'numeric' });
  marks.value = q.marks ?? '';
  const kindSel = el('select', { class: 'q-kind', 'aria-label': 'How is it answered?' }, ...Object.entries(KIND_LABELS).map(([v, label]) => el('option', { value: v }, label)));
  kindSel.value = q.answerKind || 'text';
  // Picture (map, diagram, photo) shown with the question; a grid is laid over it for map / drawing answers.
  li._figure = q.figure || null;
  const thumb = el('img', { class: 'figure-thumb', alt: 'Picture for this question', hidden: true });
  const picInput = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, class: 'q-pic-file', 'aria-label': 'Picture file' });
  const picBtn = el('button', { type: 'button', class: 'btn btn-secondary btn-sm q-pic-btn' }, '🖼 Add picture');
  const picDel = el('button', { type: 'button', class: 'btn btn-ghost btn-sm q-pic-del', hidden: true }, 'Remove picture');
  const showPic = () => {
    thumb.hidden = !li._figure;
    if (li._figure) thumb.src = li._figure;
    else thumb.removeAttribute('src');
    picDel.hidden = !li._figure;
    picBtn.textContent = li._figure ? '🖼 Change picture' : '🖼 Add picture';
  };
  picBtn.addEventListener('click', () => picInput.click());
  picInput.addEventListener('change', async () => {
    const file = picInput.files[0];
    picInput.value = '';
    if (!file) return;
    try {
      li._figure = await pictureToDataUrl(file);
      showPic();
    } catch (e) {
      toast(e.message, { error: true });
    }
  });
  picDel.addEventListener('click', () => {
    li._figure = null;
    showPic();
  });
  showPic();
  const figureBox = el('div', { class: 'figure-tools' }, kindSel, picBtn, picDel, picInput, thumb);
  const ta = el('textarea', { rows: 2, maxlength: 3000, 'aria-label': 'Question text', dir: 'auto', placeholder: 'Question' });
  ta.value = q.text || '';
  ta.lang = $('#language').value;

  // Options (multiple choice only)
  const optList = el('ol', { class: 'option-list' });
  const addOpt = el('button', { type: 'button', class: 'btn btn-ghost btn-sm' }, '+ Add option');
  const optBox = el('div', { class: 'stack options-box' }, optList, addOpt);
  const addOption = (value = '') => {
    const input = el('input', { type: 'text', maxlength: 500, class: 'opt-text', dir: 'auto', lang: $('#language').value });
    input.value = value;
    const rm = el('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': 'Remove option' }, '×');
    const row = el('li', {}, el('span', { class: 'opt-label', 'aria-hidden': 'true' }), input, rm);
    rm.addEventListener('click', () => {
      if (optList.children.length <= 2) return toast('A multiple-choice question needs at least 2 options.', { error: true });
      row.remove();
      relabel(li);
    });
    optList.append(row);
    relabel(li);
    return input;
  };
  addOpt.addEventListener('click', () => {
    if (optList.children.length >= 8) return toast('At most 8 options.', { error: true });
    addOption().focus();
  });
  const opts = q.options?.length ? q.options : type === 'mcq' ? Array(q.optionCount || 4).fill('') : [];
  opts.forEach((o) => addOption(o));
  const showOptions = () => {
    optBox.hidden = typeSel.value !== 'mcq';
    if (typeSel.value === 'mcq') while (optList.children.length < 2) addOption();
  };
  typeSel.addEventListener('change', showOptions);
  showOptions();

  const mic = el('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'aria-pressed': 'false', disabled: !recognitionSupported }, '🎤 Dictate');
  mic.addEventListener('click', () => toggleDictation(ta, mic));
  const up = el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => move(li, -1) }, '↑ Up');
  const down = el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => move(li, 1) }, '↓ Down');
  const del = el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { li.remove(); renumber(); } }, 'Remove');
  li.append(num, el('div', { class: 'stack' }, el('div', { class: 'q-head' }, typeSel, marks), ta, optBox, figureBox, el('div', { class: 'tools' }, mic, up, down, del)));
  return li;
}

/** Option labels follow the paper's language: (a) (b) … or (அ) (ஆ) … */
function relabel(li) {
  const lang = $('#language').value;
  [...li.querySelectorAll('.option-list li')].forEach((row, i) => {
    row.querySelector('.opt-label').textContent = `(${optionLabel(lang, i)})`;
    row.querySelector('input').setAttribute('aria-label', `Option ${optionLabel(lang, i)}`);
  });
}

function move(li, dir) {
  const sib = dir < 0 ? li.previousElementSibling : li.nextElementSibling;
  if (!sib) return;
  dir < 0 ? sib.before(li) : sib.after(li);
  renumber();
  li.querySelector('textarea').focus();
}

function renumber() {
  [...$('#questions').children].forEach((li, i) => {
    li.querySelector('.num').textContent = i + 1;
    li.querySelector('textarea').setAttribute('aria-label', `Question ${i + 1} text`);
    relabel(li);
  });
}

function readForm() {
  return {
    title: $('#title').value,
    subject: $('#subject').value,
    language: $('#language').value,
    durationMin: $('#duration').value === '' ? null : Number($('#duration').value),
    instructions: $('#instructions').value,
    questions: [...$('#questions').children].map((li) => {
      const type = li.querySelector('.q-type').value;
      return {
        text: li.querySelector('textarea').value,
        marks: li.querySelector('.marks').value === '' ? null : Number(li.querySelector('.marks').value),
        type,
        options: type === 'mcq' ? [...li.querySelectorAll('.opt-text')].map((x) => x.value.trim()) : null,
        figure: li._figure || null,
        answerKind: li.querySelector('.q-kind').value,
      };
    }),
  };
}

function fillForm(p) {
  current = p;
  $('#edit-title').textContent = p.id ? p.title : 'New paper';
  $('#edit-status').textContent = p.id ? `${p.status === 'published' ? 'Published' : 'Draft'} · last saved ${formatDateTime(p.updatedAt)}` : 'Not saved yet';
  $('#title').value = p.title || '';
  $('#subject').value = p.subject || '';
  $('#language').value = p.language || 'en-IN';
  $('#duration').value = p.durationMin || 30;
  $('#instructions').value = p.instructions || '';
  $('#questions').replaceChildren(...(p.questions?.length ? p.questions : [{ text: '', marks: '' }]).map((q) => questionRow(q)));
  renumber();
  const readOnly = readOnlyFor(p);
  const locked = readOnly || Boolean(p.inUse) || p.status === 'published';
  $('#locked-note').hidden = !locked;
  $('#locked-note').textContent = readOnly
    ? 'View only – this paper was made by the admin / exam board. Helpers can change only the official papers they opened with the QR code or encrypted file.'
    : p.inUse
    ? 'This paper has been used in an exam, so it is locked to protect students’ answers. Use "Duplicate" to make an editable copy.'
    : 'This paper is published, so it is view-only – nobody can change a paper students are about to sit. To change it, press "Unpublish" first.';
  for (const x of $('#paper-form').querySelectorAll('input, textarea, select, #add-q, #import-btn, #open-builder, #qr-btn, #pkg-btn, .question-row button')) x.disabled = locked;
  $('#save').hidden = locked;
  $('#publish').hidden = locked || p.status === 'published';
  $('#unpublish').hidden = isHelper || p.status !== 'published';
  $('#duplicate').hidden = isHelper || !p.id;
  $('.import-box').hidden = readOnly; // helpers: QR code and encrypted file only (upload and builder are hidden above)
  $('#delete').hidden = !p.id || locked;
  showError($('#form-error'), '');
}

function showEditor(show) {
  $('#list-view').hidden = show;
  $('#edit-view').hidden = !show;
  if (show) $('#edit-title').focus();
  else {
    stopDictation();
    speaker.cancel();
    loadList();
  }
}

async function openPaper(id) {
  try {
    const { paper } = await api('GET', `/api/papers/${id}`);
    fillForm(paper);
    showEditor(true);
  } catch (e) {
    toast(e.message, { error: true });
  }
}

async function save({ publish = false } = {}) {
  const err = $('#form-error');
  showError(err, '');
  const body = readForm();
  if (!body.title.trim()) return showError(err, 'Give the paper a title.');
  if (!body.questions.length || body.questions.some((q) => !q.text.trim())) return showError(err, 'Every question needs text. Remove empty questions.');
  const badMcq = body.questions.findIndex((q) => q.type === 'mcq' && (q.options.length < 2 || q.options.some((o) => !o)));
  if (badMcq >= 0) return showError(err, `Question ${badMcq + 1} is multiple choice: fill in every option (at least 2).`);
  const mapNoPicture = body.questions.findIndex((q) => q.answerKind === 'map' && !q.figure);
  if (mapNoPicture >= 0) return showError(err, `Question ${mapNoPicture + 1} is answered on a map: add the map picture (🖼 Add picture).`);
  try {
    let { paper } = current?.id ? await api('PUT', `/api/papers/${current.id}`, body) : await api('POST', '/api/papers', body);
    if (publish) ({ paper } = await api('POST', `/api/papers/${paper.id}/publish`, {}));
    fillForm(paper);
    toast(publish ? 'Saved and published. Helpers can now use this paper.' : 'Draft saved.');
  } catch (e) {
    showError(err, e.message);
  }
}

// ---------- Dictation for question text (Exact mode: word for word) ----------
function toggleDictation(textarea, button) {
  if (dictating?.textarea === textarea) return stopDictation();
  stopDictation();
  const rec = new Recognizer({
    lang: $('#language').value,
    onFinal: (t) => {
      textarea.value = textarea.value ? `${textarea.value.replace(/\s+$/, '')} ${t}` : t;
    },
    onError: (code) => {
      toast(RECOGNITION_ERRORS[code] || 'Speech recognition error.', { error: true });
      if (code !== 'network') stopDictation();
    },
  });
  if (!rec.start()) return;
  dictating = { rec, textarea, button };
  button.setAttribute('aria-pressed', 'true');
  button.textContent = '⏹ Stop';
}

function stopDictation() {
  if (!dictating) return;
  dictating.rec.stop();
  dictating.button.setAttribute('aria-pressed', 'false');
  dictating.button.textContent = '🎤 Dictate';
  dictating = null;
}

async function preview() {
  const p = readForm();
  await speaker.ready();
  if (speaker.hasVoice(p.language) === false) {
    toast(`This device has no ${languageLabel(p.language)} voice. Students' phones need one to hear these questions.`, { error: true, ms: 7000 });
    return;
  }
  for (const [i, q] of p.questions.entries()) {
    if (!q.text.trim()) continue;
    const opts = q.type === 'mcq' ? q.options.map((o, j) => `(${optionLabel(p.language, j)}) ${o}`).join('. ') : '';
    const r = await speaker.speak(`${i + 1}. ${q.text}${opts ? `. ${opts}` : ''}`, { lang: p.language });
    if (!r.ok) break;
  }
}

// ---------- Bindings ----------
$('#new-paper').addEventListener('click', () => {
  fillForm({ id: null, status: 'draft', language: 'en-IN', durationMin: 30, questions: [] });
  showEditor(true);
});
$('#back').addEventListener('click', () => showEditor(false));
$('#add-q').addEventListener('click', () => {
  const li = questionRow({ type: 'short' });
  $('#questions').append(li);
  renumber();
  li.querySelector('textarea').focus();
});
$('#language').addEventListener('change', () => {
  for (const x of $('#questions').querySelectorAll('textarea, .opt-text')) x.lang = $('#language').value;
  renumber();
  dictating?.rec.setLang($('#language').value);
});
$('#paper-form').addEventListener('submit', (e) => {
  e.preventDefault();
  save();
});
$('#publish').addEventListener('click', () => save({ publish: true }));
$('#unpublish').addEventListener('click', async () => {
  try {
    const { paper } = await api('POST', `/api/papers/${current.id}/unpublish`, {});
    fillForm(paper);
    toast('Paper moved back to draft.');
  } catch (e) {
    toast(e.message, { error: true });
  }
});
$('#duplicate').addEventListener('click', async () => {
  try {
    const { paper } = await api('POST', `/api/papers/${current.id}/duplicate`, {});
    fillForm(paper);
    toast('Copy created. You can edit it now.');
  } catch (e) {
    toast(e.message, { error: true });
  }
});
$('#delete').addEventListener('click', async () => {
  if (!confirm('Delete this paper permanently?')) return;
  try {
    await api('DELETE', `/api/papers/${current.id}`);
    toast('Paper deleted.');
    showEditor(false);
  } catch (e) {
    toast(e.message, { error: true });
  }
});
$('#preview').addEventListener('click', preview);

// ---------- Add questions: upload a paper ----------
/** Put new questions in the editor: replace the current ones, or add after them. */
function addQuestions(list) {
  const rows = [...$('#questions').children];
  const empty = rows.every((li) => !li.querySelector('textarea').value.trim());
  if (empty) $('#questions').replaceChildren();
  else if (confirm(`Replace the ${rows.length} question(s) already here?\n\nOK = replace them.  Cancel = add the new ones after them.`)) {
    $('#questions').replaceChildren();
  }
  for (const q of list) $('#questions').append(questionRow(q));
  renumber();
}

$('#import-btn').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', async () => {
  const file = $('#import-file').files[0];
  $('#import-file').value = '';
  if (file) await importFile(file, file.name);
});

/** Read a paper file (upload, or the PDF unlocked with a QR code) into questions on this page. */
async function importFile(file, fileName, { title } = {}) {
  const status = $('#import-status');
  status.hidden = false;
  status.className = 'alert alert-info';
  const scan = /\.(png|jpe?g|tiff?|pdf)$/i.test(fileName) || file.type.startsWith('image/');
  status.textContent = `Reading "${fileName}"…${scan ? ' (a scan or photo can take up to a minute)' : ''}`;
  $('#import-btn').disabled = true;
  try {
    const lang = $('#language').value;
    const keepSel = $('#import-keep').value;
    const keep = keepSel === 'auto' ? (lang === 'en-IN' ? 'en' : 'native') : keepSel;
    const res = await fetch(`/api/papers/import?language=${encodeURIComponent(lang)}&keep=${keep}${$('#import-ocr').checked ? '&ocr=1' : ''}`, {
      method: 'POST',
      headers: { 'X-PE': '1', 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(fileName) },
      body: file,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Upload failed (${res.status}).`);
    if (!data.questions.length) throw new Error(data.warnings?.[0] || 'No questions were found in this file.');
    addQuestions(data.questions);
    if (!$('#title').value.trim()) $('#title').value = (title || fileName.replace(/\.[^.]+$/, '')).slice(0, 150);
    const mcq = data.questions.filter((q) => q.type === 'mcq').length;
    const kept = keep === 'both' ? 'both' : keep === 'en' ? 'English' : "the paper's language";
    const notes = [
      `Found ${data.questions.length} questions (${mcq} multiple choice). Check each one, then save.`,
      data.bilingual ? `This paper has two languages – kept: ${kept}.` : '',
      ...(data.notes || []),
      ...(data.warnings || []),
      data.method === 'pdf-text' ? 'Text looks like junk letters? Tick "Read pages as images" and upload again.' : '',
    ].filter(Boolean);
    status.textContent = notes.join(' ');
    status.className = data.warnings?.length ? 'alert alert-warn' : 'alert alert-info';
    $('#questions').firstElementChild?.querySelector('textarea').focus();
  } catch (e) {
    status.className = 'alert alert-error';
    status.textContent = e.message;
  } finally {
    $('#import-btn').disabled = false;
  }
}

// ---------- Add questions: QR code or encrypted package from the government ----------
// The paper is locked by the board. It is opened only at the release time (by the server's clock) and only
// by a logged-in helper, with either:
//   • the QR code from the sealed envelope (works without the board's key server), or
//   • the key released online by the board's key server at the release time.
// The unlocked PDF is then read exactly like an uploaded paper.
const qr = { stream: null, timer: null, busy: false };
let pkgOpen = null; // the encrypted package being opened (null: the QR code alone, paper already sent to the app)
const SEALED_TYPES = { pdf: 'application/pdf', txt: 'text/plain', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };

function stopQr() {
  clearInterval(qr.timer);
  qr.stream?.getTracks().forEach((t) => t.stop());
  qr.stream = null;
}

async function openQrScanner() {
  const { parseQr } = await import('./sealcrypto.js');
  qr.busy = false;
  $('#qr-text').value = '';
  $('#qr-status').textContent = 'Starting the camera…';
  $('#qr-dialog').showModal();
  const video = $('#qr-cam');
  try {
    qr.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    video.srcObject = qr.stream;
    await video.play();
  } catch {
    $('#qr-status').textContent = 'The camera could not be opened. Allow the camera, or type the key under the QR code.';
    return;
  }
  $('#qr-status').textContent = 'Looking for the QR code…';
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d', { willReadFrequently: true });
  qr.timer = setInterval(() => {
    if (!video.videoWidth || qr.busy) return;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    g.drawImage(video, 0, 0);
    const found = window.jsQR(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' });
    if (found?.data) unlockWithQr(parseQr(found.data), found.data);
  }, 300);
}
$('#qr-btn').addEventListener('click', () => {
  pkgOpen = null;
  openQrScanner();
});
$('#qr-cancel').addEventListener('click', () => $('#qr-dialog').close());
$('#qr-dialog').addEventListener('close', stopQr);
$('#qr-use-text').addEventListener('click', async () => {
  const { parseQr } = await import('./sealcrypto.js');
  const text = $('#qr-text').value.replace(/\s+/g, '');
  unlockWithQr(parseQr(text), text);
});

const openTime = (at) => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Scheduled release, by the server's clock: throws "opens at …" before the release time. */
async function checkReleased(id) {
  const info = await api('GET', `/api/papers/locked/${id}/info`);
  if (info.releaseAt && info.serverNow < info.releaseAt) throw new Error(`This paper is not released yet. It opens at ${openTime(info.releaseAt)}.`);
  return info;
}

async function unlockWithQr(key, raw) {
  if (qr.busy) return;
  if (!key) return void ($('#qr-status').textContent = raw ? 'That is not a question paper QR code.' : 'Type the key text first.');
  if (pkgOpen && key.id !== pkgOpen.id) return void ($('#qr-status').textContent = '⚠ This QR code is for a different paper.');
  qr.busy = true;
  $('#qr-status').textContent = 'QR code found. Unlocking the question paper…';
  try {
    const info = await checkReleased(key.id);
    let locked;
    let meta;
    if (pkgOpen) {
      locked = pkgOpen.bytes;
      meta = { ...pkgOpen, subject: info.subject };
    } else {
      const res = await fetch(`/api/papers/locked/${key.id}/file`, { headers: { 'X-PE': '1' }, credentials: 'same-origin' });
      if (!res.ok) throw new Error('This question paper was not found. Check that the board has sent it to the school.');
      locked = new Uint8Array(await res.arrayBuffer());
      meta = { fileName: decodeURIComponent(res.headers.get('X-File-Name') || 'paper.pdf'), title: info.title, subject: info.subject, language: info.language };
    }
    const bytes = await decrypt(locked, key, 'This QR code does not open the paper.');
    $('#qr-dialog').close();
    await showUnlocked(bytes, meta, 'the QR code');
  } catch (e) {
    qr.busy = false;
    $('#qr-status').textContent = e.message;
  }
}

async function decrypt(locked, key, wrong) {
  const { unlockFile } = await import('./sealcrypto.js');
  try {
    return await unlockFile(locked, key);
  } catch {
    throw new Error(wrong);
  }
}

async function showUnlocked(bytes, { fileName, title, subject, language }, how) {
  pkgOpen = null;
  // The board's subject comes with the paper (a Maths paper turns on maths dictation by itself).
  if (subject && !$('#subject').value.trim()) $('#subject').value = subject;
  if (language && [...$('#language').options].some((o) => o.value === language)) $('#language').value = language;
  const ext = String(fileName).toLowerCase().split('.').pop();
  const file = new Blob([bytes], { type: SEALED_TYPES[ext] || 'application/octet-stream' });
  // Keep the official paper one click away, to check the questions against it.
  const link = el('a', { href: URL.createObjectURL(file), target: '_blank', rel: 'noopener' }, 'Open the official paper');
  $('#qr-pdf').replaceChildren(`🔓 Unlocked with ${how}: “${title || fileName}”. `, link);
  $('#qr-pdf').hidden = false;
  await importFile(file, fileName, { title });
}

// ---------- the encrypted package (.svpaper) sent by the board before the exam ----------
let pkgTimer = null;
$('#pkg-btn').addEventListener('click', () => $('#pkg-file').click());
$('#pkg-file').addEventListener('change', async () => {
  const file = $('#pkg-file').files[0];
  $('#pkg-file').value = '';
  if (!file) return;
  const status = $('#import-status');
  try {
    const p = JSON.parse(await file.text());
    if (p.format !== 'scribe-voice-paper' || !Number.isInteger(p.id) || typeof p.data !== 'string') throw new Error();
    const bin = atob(p.data);
    pkgOpen = { id: p.id, title: p.title, language: p.language, fileName: p.fileName || 'paper.pdf', bytes: Uint8Array.from(bin, (c) => c.charCodeAt(0)) };
  } catch {
    status.hidden = false;
    status.className = 'alert alert-error';
    status.textContent = 'That is not an encrypted question paper (.svpaper). The exam board makes this file on the board page (/board.html). For a normal PDF, use Upload paper.';
    return;
  }
  let info;
  try {
    info = await api('GET', `/api/papers/locked/${pkgOpen.id}/info`);
  } catch (e) {
    status.hidden = false;
    status.className = 'alert alert-error';
    status.textContent = e.message;
    pkgOpen = null;
    return;
  }
  const offset = info.serverNow - Date.now(); // the server's clock decides, not this laptop's
  $('#pkg-info').textContent = `${pkgOpen.title} · ${languageLabel(pkgOpen.language)}${info.releaseAt ? ` · opens at ${openTime(info.releaseAt)}` : ''}`;
  $('#pkg-online').hidden = !info.keyOnline;
  $('#pkg-status').textContent = '';
  const tick = () => {
    const left = info.releaseAt ? info.releaseAt - (Date.now() + offset) : 0;
    if (left > 0) {
      const s = Math.ceil(left / 1000);
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      $('#pkg-countdown').textContent = `🔒 Locked. Opens in ${h ? `${h} h ` : ''}${m} min ${s % 60} s.`;
    } else $('#pkg-countdown').textContent = '✓ Release time reached: the paper can be opened.';
    $('#pkg-online').disabled = left > 0;
  };
  tick();
  clearInterval(pkgTimer);
  pkgTimer = setInterval(tick, 1000);
  $('#pkg-dialog').showModal();
});
$('#pkg-dialog').addEventListener('close', () => clearInterval(pkgTimer));
$('#pkg-cancel').addEventListener('click', () => {
  pkgOpen = null;
  $('#pkg-dialog').close();
});
$('#pkg-qr').addEventListener('click', () => {
  $('#pkg-dialog').close();
  openQrScanner(); // pkgOpen stays: the QR code unlocks this package
});
$('#pkg-online').addEventListener('click', async () => {
  $('#pkg-online').disabled = true;
  $('#pkg-status').textContent = 'Asking the board for the key…';
  try {
    const res = await fetch(`/api/papers/locked/${pkgOpen.id}/key`, { method: 'POST', headers: { 'X-PE': '1' }, credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (res.status === 423) throw new Error(`Not released yet. It opens at ${openTime(data.releaseAt)}.`);
    if (!res.ok) throw new Error(data.error || 'The key could not be fetched.');
    const bytes = await decrypt(pkgOpen.bytes, data, 'The key does not open this package.');
    const meta = pkgOpen;
    $('#pkg-dialog').close();
    await showUnlocked(bytes, meta, 'the board’s key (released at the exam time)');
  } catch (e) {
    $('#pkg-status').textContent = e.message;
    $('#pkg-online').disabled = false;
  }
});

// ---------- Add questions: question builder (step by step) ----------
// Asks how many questions, then for each one: type → (MCQ) how many options → marks.
const builder = { count: 0, i: 0, answers: [] };

function builderShow() {
  const counting = builder.i === 0;
  $('#builder-count-step').hidden = !counting;
  $('#builder-q-step').hidden = counting;
  $('#b-back').hidden = counting;
  showError($('#builder-error'), '');
  if (counting) {
    $('#builder-progress').textContent = 'Step 1: how many questions does the paper have?';
    $('#b-next').textContent = 'Next →';
    $('#b-count').focus();
    return;
  }
  // Start from this question's earlier answer, or the previous question's (papers repeat the same type).
  const a = builder.answers[builder.i - 1] || builder.answers[builder.i - 2] || { type: 'short', optionCount: 4, marks: '' };
  for (const r of document.querySelectorAll('input[name=b-type]')) r.checked = r.value === a.type;
  $('#b-options').value = a.optionCount || 4;
  $('#b-marks').value = a.marks ?? '';
  $('#b-options-field').hidden = a.type !== 'mcq';
  $('#builder-progress').textContent = `Question ${builder.i} of ${builder.count}`;
  $('#b-next').textContent = builder.i === builder.count ? 'Create questions' : 'Next →';
  document.querySelector('input[name=b-type]:checked')?.focus();
}

$('#open-builder').addEventListener('click', () => {
  Object.assign(builder, { count: 0, i: 0, answers: [] });
  $('#builder').showModal();
  builderShow();
});
for (const r of document.querySelectorAll('input[name=b-type]')) {
  r.addEventListener('change', () => {
    if (r.checked) $('#b-options-field').hidden = r.value !== 'mcq';
  });
}
$('#b-cancel').addEventListener('click', () => $('#builder').close());
$('#b-back').addEventListener('click', () => {
  builder.i--;
  builderShow();
});
$('#builder-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const err = $('#builder-error');
  if (builder.i === 0) {
    const n = Number($('#b-count').value);
    if (!Number.isInteger(n) || n < 1 || n > 100) return showError(err, 'Enter a number of questions from 1 to 100.');
    builder.count = n;
    builder.answers.length = Math.min(builder.answers.length, n);
    builder.i = 1;
    return builderShow();
  }
  const type = document.querySelector('input[name=b-type]:checked')?.value;
  if (!type) return showError(err, 'Choose the type of question.');
  const optionCount = Number($('#b-options').value);
  if (type === 'mcq' && (!Number.isInteger(optionCount) || optionCount < 2 || optionCount > 8)) return showError(err, 'An MCQ needs 2 to 8 options.');
  const marksRaw = $('#b-marks').value;
  const marks = marksRaw === '' ? null : Number(marksRaw);
  if (marks == null || !Number.isInteger(marks) || marks < 0 || marks > 1000) return showError(err, 'Enter the marks for this question.');
  builder.answers[builder.i - 1] = { type, optionCount, marks };
  if (builder.i < builder.count) {
    builder.i++;
    return builderShow();
  }
  $('#builder').close();
  addQuestions(builder.answers.map((x) => ({ text: '', type: x.type, marks: x.marks, optionCount: x.type === 'mcq' ? x.optionCount : 0 })));
  const anyMcq = builder.answers.some((x) => x.type === 'mcq');
  toast(`${builder.count} questions added. Now type each question${anyMcq ? ' and its options' : ''}.`);
  $('#questions').querySelector('textarea')?.focus();
});


loadList();
