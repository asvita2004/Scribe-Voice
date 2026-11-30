// Teacher paper builder: list, create, edit, preview aloud, publish.
import { api, requireLogin, logout } from './api.js';
import { $, el, toast, showError, languageLabel, formatDateTime } from './ui.js';
import { LANGUAGES, optionLabel } from './languages.js';
import { Recognizer, Speaker, recognitionSupported, RECOGNITION_ERRORS } from './speech.js';

const user = await requireLogin(['teacher']);
$('#school-name').textContent = `${user.schoolName} · ${user.displayName}`;
if (user.role === 'admin') $('#nav-room').hidden = false;
$('#logout').addEventListener('click', logout);

const speaker = new Speaker();
let current = null; // paper being edited (null id = new)
let dictating = null; // { rec, textarea, button }

$('#language').replaceChildren(...LANGUAGES.map((l) => el('option', { value: l.code }, languageLabel(l.code))));
if (!recognitionSupported) $('#dictate-note').textContent = 'Dictation needs Google Chrome. You can type questions here.';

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
            el('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => openPaper(p.id) }, p.inUse ? 'View' : 'Edit'),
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

function questionRow(q = {}) {
  const type = q.type || 'short';
  const li = el('li', { class: 'question-row' });
  const num = el('span', { class: 'num', 'aria-hidden': 'true' });
  const typeSel = el('select', { class: 'q-type', 'aria-label': 'Question type' }, ...Object.entries(TYPE_LABELS).map(([v, label]) => el('option', { value: v }, label)));
  typeSel.value = type;
  const marks = el('input', { type: 'number', min: 0, max: 1000, class: 'marks', 'aria-label': 'Marks', placeholder: 'Marks', inputmode: 'numeric' });
  marks.value = q.marks ?? '';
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
  li.append(num, el('div', { class: 'stack' }, el('div', { class: 'q-head' }, typeSel, marks), ta, optBox, el('div', { class: 'tools' }, mic, up, down, del)));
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
  const locked = Boolean(p.inUse);
  $('#locked-note').hidden = !locked;
  for (const x of $('#paper-form').querySelectorAll('input, textarea, select, #add-q, #import-btn, #open-builder, .question-row button')) x.disabled = locked;
  $('#save').hidden = locked;
  $('#publish').hidden = locked || p.status === 'published';
  $('#unpublish').hidden = p.status !== 'published';
  $('#duplicate').hidden = !p.id;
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
  if (!file) return;
  const status = $('#import-status');
  status.hidden = false;
  status.className = 'alert alert-info';
  const scan = /\.(png|jpe?g|tiff?|pdf)$/i.test(file.name) || file.type.startsWith('image/');
  status.textContent = `Reading "${file.name}"…${scan ? ' (a scan or photo can take up to a minute)' : ''}`;
  $('#import-btn').disabled = true;
  try {
    const lang = $('#language').value;
    const keepSel = $('#import-keep').value;
    const keep = keepSel === 'auto' ? (lang === 'en-IN' ? 'en' : 'native') : keepSel;
    const res = await fetch(`/api/papers/import?language=${encodeURIComponent(lang)}&keep=${keep}`, {
      method: 'POST',
      headers: { 'X-PE': '1', 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
      body: file,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Upload failed (${res.status}).`);
    if (!data.questions.length) throw new Error(data.warnings?.[0] || 'No questions were found in this file.');
    addQuestions(data.questions);
    if (!$('#title').value.trim()) $('#title').value = file.name.replace(/\.[^.]+$/, '').slice(0, 150);
    const mcq = data.questions.filter((q) => q.type === 'mcq').length;
    const kept = keep === 'both' ? 'both' : keep === 'en' ? 'English' : "the paper's language";
    const notes = [
      `Found ${data.questions.length} questions (${mcq} multiple choice). Check each one, then save.`,
      data.bilingual ? `This paper has two languages – kept: ${kept}.` : '',
      ...(data.notes || []),
      ...(data.warnings || []),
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
