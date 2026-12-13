// Student exam screen – main controller.
// Wires together: server state (api.js), voice input/output (speech.js), command parsing (commands.js),
// answer editing (editor.js), the timer (timer.js) and the profile presets (profiles.js).
// Every on-screen button calls the same action as its voice command, so voice and touch never drift apart.
import { api, ApiError } from './api.js';
import { $, $$, el, unlockAudio, beep, vibrate, MIC_SVG } from './ui.js';
import { Recognizer, Speaker, recognitionSupported, synthesisSupported, RECOGNITION_ERRORS, configureCloudVoice } from './speech.js';
import { CommandParser, loadPack, format } from './commands.js';
import * as edit from './editor.js';
import { AnswerBuffer } from './editor.js';
import { ExamTimer, formatClock } from './timer.js';
import { languageInfo, languageLabel, optionLabel } from './languages.js';
import { createProctor } from './proctor.js';
import { mathify, speakMaths, isMathsSubject, needsHelp } from './maths.js';
import { speakQuestion } from './readmaths.js';
import { figureCommand, parseFigure, speakItem } from './grid.js';
import { renderFigure } from './figureview.js';
import { BASE_MAPS, baseMapOf, setBaseMap, withoutBaseMap, mapCommand, mapGuide, mapMessage } from './basemaps.js';
import { SHEETS, sheetOf, openSheet, withoutSheet, parseSheet, describe as describeSheetItem, sheetCommand, sheetVoiceCommand, sheetGuide, sheetMessage } from './sheets.js';
import { renderSheet } from './sheetdraw.js';

const token = new URLSearchParams(location.search).get('t');
const POLL_MS = 4000;

const S = {
  data: null,
  questions: [],
  index: 0,
  status: 'ready',
  features: {},
  lang: 'en-IN', // the student's language: answers, on-screen text, spoken guidance (commands: English)
  examLang: 'en-IN', // language the questions are written in (setup only allows papers in the student's language)
  pack: null,
  enPack: null,
  parser: null,
  buffers: new Map(),
  dictating: false,
  awaitingConfirm: false,
  expectCommand: false,
  expectTimer: null,
  begun: false,
  started: false, // welcome flow done
  lastSpoken: null,
  helpState: 'none',
  sayGen: 0,
  speaking: false,
  lastNotWriting: 0,
  maths: false, // maths mode: spoken operators become symbols (on by itself for a Maths paper)
  figureLast: null, // the mark last placed or moved on a figure question (for "Hey, little right")
};

// Figure questions: a picture with a grid; the student marks places (map) or draws (diagram) by voice.
// A question without a picture can get a built-in map: "Hey, world map" / "Hey, India map" (basemaps.js).
const baseMap = (q = question()) => (q.figure ? null : baseMapOf(S.buffers.get(q.id)?.text));
const figureMode = (q = question()) => (baseMap(q) ? 'map' : q.answerKind === 'map' || q.answerKind === 'draw' ? q.answerKind : null);
const mathsOn = () => S.maths && !figureMode();

/**
 * Command mode by default: once the exam starts the microphone listens for "Hey" + a command for EVERY
 * condition, so "Hey, start" or "Hey, next question" works without tapping. (Hands-free students – motor
 * disability – always had this; set to false to make other students tap to switch the microphone on.)
 */
const COMMAND_MODE_BY_DEFAULT = true;
// A student who types (hearing profile, "Typing") never has the microphone on.
const listensForCommands = () => !S.features?.typingFirst && (COMMAND_MODE_BY_DEFAULT || S.features.handsFree);

const speaker = new Speaker();
speaker.rate = Number(localStorage.getItem('pe_rate')) || 1;
let rec;
let timer;
let proctor = null; // full-screen lock during the exam (not in practice sessions)

// ---------------------------------------------------------------- startup

async function init() {
  $('#speak-icon').innerHTML = MIC_SVG;
  if (!token) return fatal('This page needs an exam link. Ask your helper for the exam code.');
  let data;
  try {
    data = await api('GET', '/api/student/state', undefined, { token });
  } catch (e) {
    return fatal(e.message);
  }
  S.data = data;
  S.natural = Boolean(data.naturalCommands); // "Hey" + a command in the student's own words
  // Cloud speech (Sarvam) when the server has it: same voice and recognition on every device and browser.
  configureCloudVoice({ token, enabled: data.cloudVoice?.enabled, languages: data.cloudVoice?.languages });
  S.questions = data.questions;
  S.status = data.session.status;
  S.features = data.session.profile.features;
  S.lang = data.session.language;
  S.examLang = data.exam.language;
  S.maths = isMathsSubject(data.exam.subject);
  S.index = Math.min(data.session.currentQuestion || 0, S.questions.length - 1);
  S.helpState = data.help.state;
  for (const q of S.questions) S.buffers.set(q.id, new AnswerBuffer(data.answers[q.id] || ''));

  applyProfile();
  await loadLanguage(S.lang);

  rec = new Recognizer({
    lang: recognitionLang(),
    onFinal: handleSpeech,
    onInterim: handleInterim,
    onState: updateListenState,
    onError: handleRecognitionError,
  });

  proctor = createProctor({
    token,
    // Practice sessions stay relaxed; the test harness can switch it off.
    enabled: data.session.mode !== 'practice' && !localStorage.getItem('pe_test_no_proctor'),
    isRunning: () => S.begun && S.status === 'active',
    // While the screen is covered the microphone keeps listening – but only for "Hey, full screen".
    onLock: (reason) => {
      speaker.cancel();
      const started = reason === 'start';
      $('#lock-title').textContent = started ? 'Your exam has started' : 'Exam paused';
      $('#lock-text').textContent = started
        ? 'Tap anywhere or press any key to open it in full screen. You can also say “Hey, full screen”.'
        : 'You left the exam screen. Tap here, press any key, or say “Hey, full screen” to go back.';
      return started
        ? 'Your exam has started. Tap the screen once, or press any key, to open it. Or say: Hey, full screen.'
        : 'The exam is paused because you left the full screen. Tap the screen, press any key, or say: Hey, full screen.';
    },
    onUnlock: () => {
      rec?.resume();
      $('#speak-btn').focus();
    },
    speak: (text) => say(text, { lang: 'en-IN', remember: false }),
  });

  timer = new ExamTimer({ onTick: renderTimer, onWarning: timeWarning, onExpire: () => pollStatus() });
  timer.sync(data.timing, S.status);

  bindUi();
  renderQuestion();
  renderHelp();
  $('#loading-overlay').hidden = true;

  if (S.status === 'submitted' || S.status === 'ended') return showDone(S.status, data.session.endReason, false);

  $('#begin-student').textContent = `${data.exam.title} · ${data.session.studentIdentifier}`;
  await faceGate(); // the right student must be in front of the camera before the exam opens
  $('#begin-overlay').hidden = false;
  $('#begin-btn').focus();
  offerVoiceBegin();

  if (!recognitionSupported) showBanner(RECOGNITION_ERRORS.unsupported, 'error');
  else if (!window.isSecureContext) showBanner(RECOGNITION_ERRORS.insecure, 'error');
  if (!synthesisSupported) showBanner('This browser cannot read text aloud. Please use Google Chrome.', 'error');

  setInterval(pollStatus, POLL_MS);
}

function fatal(text) {
  $('#loading-overlay').hidden = true;
  $('#fatal-text').textContent = text;
  $('#fatal-overlay').hidden = false;
}

/** A beep, plus a screen flash and vibration for students who cannot hear it (hearing profile). */
function cue(opts = {}) {
  beep(opts);
  if (!S.features?.visualAlerts) return;
  const strong = (opts.times || 1) > 1;
  const f = $('#screen-flash');
  f.className = 'screen-flash';
  void f.offsetWidth; // restart the animation
  f.classList.add(strong ? 'strong' : 'on');
  vibrate(strong ? [200, 120, 200, 120, 200] : [80]);
}

/** Simple mode: short instructions with only the few commands it needs. */
const SIMPLE_HOWTO = 'Say Hey, start, to answer. Say Hey, next, for the next question. Say Hey, help, if you need help.';
/** Typing (hearing profile): no voice needed at all. */
const TYPING_HOWTO = 'Type your answer in the box. Use the buttons below to move between questions, call your helper, or submit.';

function applyProfile() {
  const f = S.features;
  const b = document.body.classList;
  b.toggle('f-simple', Boolean(f.simpleMode));
  b.toggle('f-typing', Boolean(f.typingFirst));
  if (f.typingFirst) f.touchEditing = true; // typing needs an editable answer box
  b.toggle('f-captions', Boolean(f.captions));
  if (f.slowSpeech && !localStorage.getItem('pe_rate')) speaker.rate = 0.8;
  b.toggle('f-big-speak', f.bigSpeakButton);
  b.toggle('f-large-text', f.largeText);
  b.toggle('f-large-buttons', f.largeButtons);
  b.toggle('f-dyslexia', f.dyslexiaFont);
  b.toggle('f-high-contrast', f.highContrast);
  b.toggle('f-hands-free', f.handsFree);
  const answer = $('#answer');
  answer.readOnly = !f.touchEditing;
  answer.setAttribute(
    'aria-description',
    f.touchEditing ? 'You can type here or speak.' : 'Your spoken answer appears here. Use voice commands to edit it.',
  );
  if (f.handsFree) $('#speak-label').textContent = 'Start writing';
}

/** Load the student's language pack (fixed for the whole exam) and translate the page text. */
async function loadLanguage(code) {
  S.lang = code;
  [S.pack, S.enPack] = await Promise.all([loadPack(code), loadPack('en-IN')]);
  // English commands, plus the same English words as written in the student's script.
  S.parser = new CommandParser([S.pack, S.enPack]);
  document.documentElement.lang = 'en'; // app text is English; question and answer carry their own lang
  $('#answer').lang = code;
  localizePage();
  renderCommandHelp();
}

/**
 * Which language the microphone listens in:
 *  • while the student is writing → their own language (the answer);
 *  • otherwise → English, because then only English commands are expected ("Hey, start").
 */
function recognitionLang() {
  return S.dictating && !S.expectCommand ? S.lang : 'en-IN';
}
function syncRecognitionLang() {
  rec?.setLang(recognitionLang());
}

/** On-screen app text is always English. (The question paper and the answer stay in the student's language.) */
const t = (key, vars) => format(S.enPack.ui[key] ?? key, vars);

function localizePage() {
  const set = (sel, key) => {
    const node = $(sel);
    if (node) node.textContent = t(key);
  };
  set('#answer-label', 'yourAnswer');
  set('#begin-note', 'tapNote');
  set('#wait-title', 'waitTitle');
  set('#wait-text', 'waitText');
  set('#pause-title', 'pauseTitle');
  set('#pause-text', 'pauseText');
  set('#group-questions', 'groupQuestions');
  set('#group-edit', 'groupEdit');
  set('#group-finish', 'groupFinish');
  set('#commands-title', 'commandsTitle');
  set('#commands-help', 'commandsHelp');
  set('#submit-title', 'submitTitle');
  set('#submit-note', 'submitNote');
}

/**
 * Spoken app messages (guidance, confirmations) are in English, like the on-screen text.
 * Questions and the student's answer are still read in the student's language.
 * Set APP_TEXT_IN_STUDENT_LANGUAGE to true to speak guidance in the student's language again.
 */
const APP_TEXT_IN_STUDENT_LANGUAGE = false;
const nativeVoice = () => APP_TEXT_IN_STUDENT_LANGUAGE && S.pack.code !== 'en' && speaker.hasVoice(S.lang) !== false;
const uiLang = () => (nativeVoice() ? S.lang : 'en-IN');
const msg = (key, vars) => format((nativeVoice() ? S.pack.messages[key] : null) ?? S.enPack.messages[key] ?? key, vars);
const question = () => S.questions[S.index];
const buffer = () => S.buffers.get(question().id);

// ---------------------------------------------------------------- speaking

/**
 * Speak a message. Recognition is paused while speaking so the app never writes down its own voice.
 * Shows the text on screen too (useful for low vision / dyslexia, and when no voice is installed).
 */
async function say(text, { lang = uiLang(), highlight = false, remember = true } = {}) {
  if (!text) return;
  $('#assistant-says').textContent = text.length > 120 ? `${text.slice(0, 117)}…` : text;
  if (S.features?.captions) {
    $('#caption-bar').textContent = text;
    $('#caption-bar').hidden = false;
  }
  if (remember) S.lastSpoken = { text, lang };
  const gen = ++S.sayGen;
  S.speaking = true;
  rec?.suspend();
  updateListenState();
  // Each part is read in its own language's voice: a Tamil sentence with "Hey, start" in it, or an
  // answer with English terms, is read correctly instead of one voice garbling the other script.
  const res = await speaker.speakMixed(text, {
    prefer: [S.lang, S.examLang],
    fallback: lang,
    onBoundary: highlight ? (i) => highlightWord(i) : undefined,
  });
  if (highlight) highlightWord(-1);
  if (gen !== S.sayGen) return res; // a newer message took over
  S.speaking = false;
  for (const missing of res.missing || []) noVoice(missing);
  rec?.resume();
  updateListenState();
  return res;
}

/** How to install a text-to-speech voice on the device the exam is running on. */
function voiceInstallHelp(lang) {
  const name = languageInfo(lang)?.name || lang;
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return `On Android: Settings → Accessibility → Text-to-speech → Google → Install voice data → ${name}, then reload.`;
  if (/Windows/i.test(ua)) {
    if (!/Edg\//.test(ua)) {
      return `Quickest fix: open this page in Microsoft Edge – it has ${name} voices built in (needs internet). ` +
        'Chrome on Windows has no voices for most Indian languages.';
    }
    return `Edge's online ${name} voice did not load – check the internet connection and reload. Or: Settings → Time & language → Language & region → Add a language → ${name} (tick "Text-to-speech"), then restart the browser. ` +
      'An Android phone (Google voices) also works well.';
  }
  if (/Mac/i.test(ua)) return `On Mac: System Settings → Accessibility → Spoken Content → System voice → Manage voices → ${name}.`;
  return `Install a ${name} text-to-speech voice in the system settings, then restart the browser.`;
}

const warnedVoices = new Set(); // banner shown for the helper
const toldStudent = new Set(); // spoken notice given to the student
function noVoice(lang) {
  if (!warnedVoices.has(lang)) {
    warnedVoices.add(lang);
    showBanner(noVoiceText(lang), 'warn');
  }
  // Tell a blind student, in a language this device *can* speak, the first time exam content can't be read.
  if (!toldStudent.has(lang) && lang !== 'en-IN' && speaker.hasVoice('en-IN')) {
    toldStudent.add(lang);
    say(S.enPack.messages.noVoice, { lang: 'en-IN', remember: false });
  }
}

/** Check voices up front, so the helper sees the problem before the student starts. */
function checkVoices() {
  for (const lang of new Set([S.lang, S.examLang])) {
    if (speaker.hasVoice(lang) === false) {
      warnedVoices.add(lang);
      showBanner(noVoiceText(lang), 'warn');
    }
  }
}

function noVoiceText(lang) {
  const label = languageLabel(lang);
  return (
    `This device has no ${label} voice, so ${label} text is shown on screen but not read aloud. ` +
    `Speaking answers in ${label} still works${lang === S.lang ? '; spoken guidance is in English for now' : ''}. ` +
    `Helper: ${voiceInstallHelp(lang)}`
  );
}

function stopSpeaking() {
  S.sayGen++;
  speaker.cancel();
  S.speaking = false;
  highlightWord(-1);
  rec?.resume();
  updateListenState();
}

async function readQuestion() {
  const q = question();
  await say(`${msg('questionHeader', { n: q.number, total: S.questions.length })}${q.marks != null ? ' ' + msg('marks', { marks: q.marks }) : ''}`);
  // Maths and science notation is read as words ("x²-2x" → "x squared minus 2 x"); word highlighting follows
  // the printed text, so it is used only when nothing had to be changed.
  const spoken = speakQuestion(q.text);
  await say(spoken, { lang: S.examLang, highlight: S.features.wordHighlight && spoken === q.text });
  if (q.type === 'mcq' && q.options?.length) {
    // Each option with its label, as printed: "(அ) y = x". In English "Option A", so "(a)" is not read as "uh".
    for (const [i, o] of q.options.entries()) {
      const label = optionLabel(S.examLang, i);
      const head = /^[a-z]$/i.test(label) ? `Option ${label.toUpperCase()}.` : `(${label})`;
      const r = await say(`${head} ${speakQuestion(o)}`, { lang: S.examLang, remember: false });
      if (r && !r.ok && r.reason === 'cancelled') break;
    }
  }
}

// ---------------------------------------------------------------- rendering

function renderQuestion() {
  const q = question();
  $('#q-count').textContent = t('question', { n: q.number, total: S.questions.length });
  $('#q-label').textContent = t('questionShort', { n: q.number });
  $('#q-marks').textContent = q.marks != null ? t('marks', { marks: q.marks }) : '';
  const qt = $('#q-text');
  qt.lang = S.examLang;
  if (S.features.wordHighlight) {
    // Wrap each word so it can be highlighted while it is read aloud.
    const parts = [];
    const re = /\S+|\s+/gu;
    let m;
    while ((m = re.exec(q.text))) {
      parts.push(/\s/.test(m[0][0]) ? m[0] : el('span', { class: 'w', dataset: { s: m.index, e: m.index + m[0].length } }, m[0]));
    }
    qt.replaceChildren(...parts);
  } else qt.textContent = q.text;
  const opts = $('#q-options');
  const options = q.type === 'mcq' && Array.isArray(q.options) ? q.options : [];
  opts.hidden = !options.length;
  opts.lang = S.examLang;
  opts.replaceChildren(...options.map((o, i) => el('li', {}, el('span', { class: 'opt-label' }, `(${optionLabel(S.examLang, i)})`), o)));
  $('#answer').value = buffer().text;
  $('#interim').textContent = '';
  S.figureLast = null;
  refreshFigure();
  $('#maths-chip').hidden = !mathsOn();
  updatePalette();
  $$('[data-action=prevQuestion]').forEach((b) => (b.disabled = S.index === 0));
  $$('[data-action=nextQuestion]').forEach((b) => (b.disabled = S.index === S.questions.length - 1));
  if (S.features.autoScroll) window.scrollTo({ top: 0 });
}

/** Has the student written, marked or drawn anything for this question? */
const isAnswered = (q) => Boolean(S.buffers.get(q.id)?.text.trim());

/**
 * All questions as buttons (beside the question on wide screens, a strip above it on phones):
 * the current one highlighted, answered ones ticked. Tap to jump, or say "Hey, go to question 43".
 */
function updatePalette() {
  const grid = $('#q-grid');
  if (!grid) return;
  if (grid.children.length !== S.questions.length) {
    grid.replaceChildren(...S.questions.map((q, i) => {
      const b = el('button', { type: 'button', class: 'q-btn', 'data-index': String(i) }, String(q.number ?? i + 1));
      b.addEventListener('click', () => {
        if (S.status !== 'active' || i === S.index) return;
        unlockAudio();
        stopSpeaking();
        goTo(i, { read: true });
      });
      return b;
    }));
  }
  let done = 0;
  S.questions.forEach((q, i) => {
    const b = grid.children[i];
    const answered = isAnswered(q);
    if (answered) done += 1;
    b.classList.toggle('answered', answered);
    if (i === S.index) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
    b.setAttribute('aria-label', `Question ${q.number ?? i + 1}${answered ? ', answered' : ', not answered yet'}${i === S.index ? ', current' : ''}`);
  });
  $('#q-done').textContent = `${done} of ${S.questions.length} answered`;
  // keep the current question's button in view in the phone strip
  const cur = grid.children[S.index];
  if (cur && grid.scrollWidth > grid.clientWidth) grid.scrollLeft = Math.max(0, cur.offsetLeft - grid.clientWidth / 2);
}

/** The question's picture with the grid and the student's marks (redrawn after every change). */
function refreshFigure() {
  const q = question();
  const box = $('#q-figure');
  const base = baseMap(q);
  const picture = q.figure || (base ? BASE_MAPS[base].url : null);
  const show = Boolean(picture) || q.answerKind === 'draw';
  box.hidden = !show;
  if (show) renderFigure(box, { figure: picture, answer: figureMode(q) ? buffer().text : '', grid: Boolean(figureMode(q)), title: base ? BASE_MAPS[base].name : `Picture for question ${q.number}` });
  // graph / geometry sheet the student opened ("Hey, graph sheet", "Hey, geometry sheet")
  const sheetBox = $('#q-sheet');
  const kind = sheetOf(buffer().text);
  sheetBox.hidden = !kind;
  if (kind) renderSheet(sheetBox, buffer().text, { title: SHEETS[kind].name });
  updateFigureHelp();
}

const MAP_WORDS = /\bmaps?\b|வரைபட|नक्श|मानचित्र|নকশ|মানচিত্র|పటం|మ్యాప్|नकाश/iu;
const GRAPH_WORDS = /\bgraph|\bplot\b|வரைபடம் வரை|ग्राफ़|ग्राफ|আলেখ|লেখচিত্র|గ్రాఫ్|आलेख/iu;
const GEOMETRY_WORDS = /\bconstruct|\btangents?\b|\bdraw (?:a |an |the )?(?:triangle|circle|quadrilateral|perpendicular|bisector|angle|line segment|pair of tangents)|வரைக|रचना|অঙ্কন|నిర్మించ|रचना करा/iu;

/** The line under the picture: how to mark or draw by voice (for a built-in map, in the student's language). */
function updateFigureHelp() {
  const q = question();
  const mode = figureMode(q);
  const help = $('#figure-help');
  let text = '';
  const kind = sheetOf(buffer().text);
  if (kind) text = sheetGuide(S.lang, kind).slice(1).join(' ');
  else if (baseMap(q)) text = mapGuide(S.lang, baseMap(q)).slice(1).join(' ');
  else if (mode === 'map') text = 'Mark places by voice: "Hey, mark Chennai at right side of D7", or "Hey, point at D7" then "Hey, name it Chennai". Then "Hey, little right / left / up / down", "Hey, move Chennai to E7", "Hey, remove Chennai", "Hey, read my marks".';
  else if (mode === 'draw') text = 'Draw by voice: "Hey, add battery at B2", "Hey, connect battery to bulb", "Hey, draw line from B2 to D2", "Hey, draw circle at C3 big", "Hey, label C3 nucleus", "Hey, little right", "Hey, read my drawing".';
  else {
    const hints = [];
    if (GRAPH_WORDS.test(q.text || '')) hints.push('Need graph paper? Say "Hey, graph sheet".');
    if (GEOMETRY_WORDS.test(q.text || '')) hints.push('Need a ruler, compass and protractor? Say "Hey, geometry sheet".');
    if (!q.figure && MAP_WORDS.test(q.text || '') && !hints.length) hints.push('Need a map? Say "Hey, India map" or "Hey, world map". Say "Hey, map help" to hear how it works.');
    text = hints.join(' ');
  }
  help.hidden = !text;
  help.textContent = text;
  help.lang = kind || baseMap(q) ? S.lang : 'en';
  $('#maths-chip').hidden = !mathsOn(); // a map opened on a Maths paper: no maths symbols while marking
}

function highlightWord(charIndex) {
  for (const w of $$('#q-text .w.on')) w.classList.remove('on');
  if (charIndex < 0) return;
  const w = $$('#q-text .w').find((x) => charIndex >= Number(x.dataset.s) && charIndex < Number(x.dataset.e));
  w?.classList.add('on');
}

function renderTimer(rem) {
  const t = $('#timer');
  t.textContent = formatClock(rem);
  t.classList.toggle('low', rem <= 300 && rem > 60);
  t.classList.toggle('critical', rem <= 60);
  t.setAttribute('aria-label', `Time left ${formatClock(rem)}`);
}

function updateListenState() {
  const box = $('#listen-state');
  const txt = $('#listen-text');
  let state = 'idle';
  let label = t('micOff');
  const recState = rec?.state || 'idle';
  if (S.speaking) {
    state = 'speaking';
    label = t('speaking');
  } else if (recState === 'error') {
    state = 'error';
    label = t('micProblem');
  } else if (rec?.wanted) {
    if (S.expectCommand) {
      state = 'listening';
      label = t('sayCommand');
    } else if (S.dictating) {
      state = 'dictating';
      label = t('writing');
    } else {
      state = 'listening';
      label = t('listening');
    }
  }
  box.dataset.state = state;
  txt.textContent = label;
  const btn = $('#speak-btn');
  btn.setAttribute('aria-pressed', String(S.dictating));
  $('#speak-label').textContent = S.dictating
    ? 'Writing… tap to stop'
    : S.features.handsFree
      ? 'Start writing'
      : 'Tap to speak your answer';
}

function showBanner(text, kind = 'info') {
  const b = $('#banner');
  b.className = `alert alert-${kind} exam-banner`;
  b.textContent = text;
  b.hidden = !text;
}

function renderCommandHelp() {
  // Commands are English in every language, so the on-screen list is always the English one.
  const m = S.enPack.messages.commandsList;
  const items = m.split(/[.।]\s*/u).slice(1).filter(Boolean);
  $('#command-help').replaceChildren(...items.map((t) => el('li', {}, t)));
}

// ---------------------------------------------------------------- answers & saving

const saveQueue = new Map(); // questionId -> { text, action }
const saving = new Set();
let saveFailures = 0;
let manualTimer = null;

function commit(newText, action, { chunkStart = null } = {}) {
  const buf = buffer();
  if (!buf.apply(newText, { chunkStart })) return false;
  $('#answer').value = buf.text;
  if (S.features.autoScroll) {
    const a = $('#answer');
    a.scrollTop = a.scrollHeight;
    a.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  queueSave(question().id, buf.text, action);
  refreshFigure();
  return true;
}

function queueSave(qid, text, action) {
  saveQueue.set(qid, { text, action });
  setSaveState(t('saving'));
  flushSave(qid);
  updatePalette(); // answered / not answered
}

async function flushSave(qid) {
  if (saving.has(qid) || !saveQueue.has(qid)) return;
  const item = saveQueue.get(qid);
  saveQueue.delete(qid);
  saving.add(qid);
  try {
    await api('PUT', `/api/student/answers/${qid}`, item, { token });
    saveFailures = 0;
    if (!saveQueue.size) setSaveState(t('saved'));
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      setSaveState(e.message, true);
      pollStatus();
    } else {
      if (!saveQueue.has(qid)) saveQueue.set(qid, item); // keep the newest text, retry
      saveFailures++;
      setSaveState(t('notSaved'), true);
      if (saveFailures === 3) say(msg('saveFailed'));
      setTimeout(() => flushSave(qid), 3000);
    }
  } finally {
    saving.delete(qid);
    if (saveQueue.has(qid)) flushSave(qid);
  }
}

async function flushAll() {
  clearTimeout(manualTimer);
  for (let i = 0; i < 20 && (saveQueue.size || saving.size); i++) {
    for (const qid of saveQueue.keys()) flushSave(qid);
    await new Promise((r) => setTimeout(r, 250));
  }
  return !saveQueue.size && !saving.size;
}

function setSaveState(text, error = false) {
  const s = $('#save-state');
  s.textContent = text;
  s.classList.toggle('error', error);
}

// ---------------------------------------------------------------- speech input

// Short, unambiguous commands are acted on while the student is still speaking (from Chrome's
// "interim" text) instead of waiting for the pause that produces the final text. This is what makes
// "Hey, stop" respond immediately. Commands that need care (submit, replace, language, question
// numbers) still wait for the final text.
const INSTANT_ACTIONS = new Set([
  'startDictation', 'stopDictation', 'nextQuestion', 'prevQuestion', 'help', 'undo',
  'deleteLastWord', 'deleteLastSentence', 'newParagraph', 'fullStop', 'timeLeft',
  'slower', 'faster', 'readAnswer', 'readLastLine',
]);
// After these commands, words that follow in the same breath are part of the answer.
const TRAILING_DICTATION = new Set(['startDictation', 'newParagraph', 'fullStop']);
const INSTANT_TTL_MS = 8000;

// Language of the speech result being processed (the microphone switches between the student's
// language and English, so a result can be in either).
let resultLang = 'en-IN';
const resultIsAnswerLanguage = () => resultLang === S.lang;

function handleInterim(text, lang = 'en-IN') {
  resultLang = lang;
  if (proctor?.locked) return;
  $('#interim').textContent = text;
  if (!text || !S.begun || S.status !== 'active' || S.awaitingConfirm || S.expectCommand) return;
  if (S.instant && Date.now() - S.instant.at < INSTANT_TTL_MS) return; // already acted on this utterance
  const { commands } = S.parser.split(text);
  if (commands.length !== 1) return;
  const cmd = S.parser.parse(commands[0]);
  if (!cmd || !INSTANT_ACTIONS.has(cmd.action)) return;
  S.instant = { action: cmd.action, wasDictating: S.dictating, at: Date.now() };
  ACTIONS[cmd.action](cmd.args);
}

/** Add dictated words to the answer – only if they were recognised in the student's own language. */
function appendAnswer(text) {
  if (!resultIsAnswerLanguage()) return;
  const spokenWords = text;
  if (mathsOn()) text = mathify(text).text;
  // After a mark, a map or a sheet line, written words start on a new line (never glued to a drawing line).
  let current = buffer().text;
  if (/(?:[⟩⟧]|^🗺 (?:World|India) map|^(?:📈|📐) (?:Graph|Geometry) sheet)\s*$/u.test(current.split('\n').pop())) current += '\n';
  const r = edit.appendDictation(current, text);
  commit(r.text, 'dictation', { chunkStart: r.chunkStart });
  if (mathsOn() && S.natural && needsHelp(text)) mathsSecondLook(question().id, spokenWords, text);
}

function handleSpeech(text, confidence, lang = 'en-IN') {
  resultLang = lang;
  if (proctor?.locked) {
    // Covered screen: nothing is written; only "(Hey,) full screen" is acted on.
    if (/full ?screen/i.test(text)) fullscreenByVoice();
    return;
  }
  if (!S.begun || S.status !== 'active') return;
  const { dictation, commands, wakeOnly } = S.parser.split(text);

  // The command in this utterance was already carried out from the interim text.
  const instant = S.instant && Date.now() - S.instant.at < INSTANT_TTL_MS ? S.instant : null;
  S.instant = null;
  if (instant && commands.length) {
    // Words before the wake word were spoken while writing was on, so they belong in the answer.
    if (dictation && instant.wasDictating) appendAnswer(dictation);
    const [first, ...others] = commands;
    const p = S.parser.parsePrefix(first);
    if (p && p.cmd.action === instant.action) {
      if (p.rest && TRAILING_DICTATION.has(instant.action) && S.dictating) {
        if (S.natural) {
          // "Hey, start the exam" → nothing to write; "Hey, start plants make food" → write "plants make food".
          understand(first).then((n) => {
            if (n === undefined) appendAnswer(p.rest);
            else if (n?.dictation && S.dictating) appendAnswer(n.dictation);
          });
        } else appendAnswer(p.rest);
      }
    } else {
      others.unshift(first); // final text differs from what we acted on: treat it normally
    }
    (async () => {
      for (const c of others) await runCommand(c);
    })();
    return;
  }

  // "Say a command" button, or the student said just "Hey": the whole utterance is a command.
  if (S.expectCommand) {
    endExpectCommand();
    runCommand(commands.length ? commands.join(' ') : dictation);
    return;
  }
  // Waiting for "confirm"/"cancel" after "submit": accept the answer with or without the wake word,
  // and never write it into the answer.
  if (S.awaitingConfirm) {
    runCommand(commands[0] ?? dictation);
    return;
  }

  // "Hey" was heard while listening in the student's language, but the English command after it was
  // not recognised (it came out in their script in a way we don't know).
  if (commands.length && lang !== 'en-IN' && commands.every((c) => !S.parser.parsePrefix(c))) {
    if (S.natural) {
      (async () => {
        const n = await understand(commands.join(' '));
        if (n) {
          if (dictation && S.dictating) appendAnswer(dictation);
          return execute(n);
        }
        if (S.pack.wakeIsCommonWord) {
          if (S.dictating) appendAnswer(text.trim()); // Marathi "हे" = "this": an ordinary sentence
          return;
        }
        if (dictation && S.dictating) appendAnswer(dictation);
        beginExpectCommand();
        say(msg('sayCommand'), { remember: false });
      })();
      return;
    }
    if (S.pack.wakeIsCommonWord) {
      // Marathi "हे" also means "this": an ordinary sentence, keep it all as answer text.
      if (S.dictating) appendAnswer(text.trim());
      return;
    }
    // Keep what came before "Hey", then listen in English for the command (no words are written).
    if (dictation && S.dictating) appendAnswer(dictation);
    beginExpectCommand();
    say(msg('sayCommand'), { remember: false });
    return;
  }

  if (dictation) {
    if (S.dictating) {
      appendAnswer(dictation);
    } else if (Date.now() - S.lastNotWriting > 45000) {
      S.lastNotWriting = Date.now();
      say(msg('notWriting'), { remember: false });
    }
  }
  (async () => {
    for (const c of commands) await runCommand(c);
    if (wakeOnly) {
      beginExpectCommand();
      say(msg('sayCommand'), { remember: false });
    }
  })();
}

/** Listen for one command, in English (the microphone switches to English until it is heard). */
function beginExpectCommand() {
  S.expectCommand = true;
  syncRecognitionLang();
  clearTimeout(S.expectTimer);
  S.expectTimer = setTimeout(() => {
    endExpectCommand();
    if (!S.dictating && !listensForCommands()) rec.stop();
  }, 9000);
  updateListenState();
}

function endExpectCommand() {
  S.expectCommand = false;
  clearTimeout(S.expectTimer);
  syncRecognitionLang();
  updateListenState();
}

function handleRecognitionError(code) {
  const text = RECOGNITION_ERRORS[code] || 'Speech recognition error.';
  const soft = code === 'network' || code === 'cloud-down'; // listening carries on
  showBanner(text, soft ? 'warn' : 'error');
  if (!soft) {
    S.dictating = false;
    updateListenState();
  }
}

function toggleDictation() {
  if (S.status !== 'active') return;
  unlockAudio();
  stopSpeaking();
  if (S.dictating) {
    S.dictating = false;
    syncRecognitionLang();
    cue({ times: 1, freq: 520 });
    if (!listensForCommands()) rec.stop();
  } else {
    S.dictating = true;
    endExpectCommand(); // also switches the microphone to the student's language
    if (!rec.start()) {
      S.dictating = false;
      syncRecognitionLang();
      return;
    }
    cue({ times: 1, freq: 1040 });
  }
  updateListenState();
}

function commandButton() {
  if (S.status !== 'active') return;
  unlockAudio();
  stopSpeaking();
  if (!rec.wanted && !rec.start()) return;
  beginExpectCommand();
  cue({ times: 1, freq: 1040 });
}

// ---------------------------------------------------------------- commands

/** "Hey, full screen". Browsers usually need one tap or key press for full screen, so say so if it did not work. */
let lastFullscreenTry = 0;
async function fullscreenByVoice() {
  if (Date.now() - lastFullscreenTry < 4000) return;
  lastFullscreenTry = Date.now();
  const ok = proctor?.enabled
    ? await proctor.goFullscreen()
    : await document.documentElement.requestFullscreen().then(() => true, () => false);
  if (ok) return;
  if (proctor?.locked) $('#lock-text').textContent = 'The browser needs one tap: tap anywhere on the screen, or press any key.';
  say('The browser needs one tap. Tap the screen once, anywhere, or press any key.', { lang: 'en-IN', remember: false });
}

const ACTIONS = {
  fullscreen: () => fullscreenByVoice(),
  async mathsOn() {
    S.maths = true;
    renderQuestion();
    return say('Maths mode on. Say plus, minus, into, divided by, equals, square, root. They are written as symbols.', { lang: 'en-IN' });
  },
  async mathsOff() {
    S.maths = false;
    renderQuestion();
    return say('Maths mode off.', { lang: 'en-IN' });
  },
  async readQuestion({ number } = {}) {
    if (number != null) {
      if (number < 1 || number > S.questions.length) return say(msg('noSuchQuestion', { n: number, total: S.questions.length }));
      await goTo(number - 1, { read: false });
    }
    return readQuestion();
  },
  async nextQuestion() {
    if (S.index >= S.questions.length - 1) return say(msg('lastQuestion'));
    await goTo(S.index + 1, { read: true });
  },
  async prevQuestion() {
    if (S.index === 0) return say(msg('firstQuestion'));
    await goTo(S.index - 1, { read: true });
  },
  // Start/stop confirm with a short tone (high = writing, low = stopped) instead of speech:
  // speaking would switch the microphone off for a moment and swallow the student's next words.
  async startDictation() {
    S.dictating = true;
    syncRecognitionLang(); // listen in the student's language for the answer
    if (!rec.wanted) rec.start();
    cue({ times: 1, freq: 1040 });
    vibrate([60]);
    updateListenState();
    $('#assistant-says').textContent = msg('dictationOn');
  },
  async stopDictation() {
    S.dictating = false;
    syncRecognitionLang(); // back to English: only commands are expected now
    if (!listensForCommands()) rec.stop();
    cue({ times: 1, freq: 520 });
    vibrate([60]);
    updateListenState();
    $('#assistant-says').textContent = msg('dictationOff');
  },
  async deleteLastWord() {
    const r = edit.deleteLastWord(buffer().text);
    if (!r) return say(msg('nothingToDelete'));
    commit(r.text, 'delete_last_word');
    return say(msg('deletedWord', { word: r.removed }), { lang: S.lang });
  },
  async deleteLastSentence() {
    const r = edit.deleteLastSentence(buffer().text, buffer().lastChunkStart);
    if (!r) return say(msg('nothingToDelete'));
    commit(r.text, 'delete_last_sentence');
    return say(msg('deletedSentence'));
  },
  async replace({ old, new: neu, oldCandidates }) {
    if (mathsOn()) {
      oldCandidates = [...(oldCandidates || [old]), mathify(old).text];
      neu = mathify(neu).text;
    }
    const r = edit.replaceWords(buffer().text, oldCandidates || [old], neu);
    if (!r.count) return say(msg('notFound', { old }), { lang: S.lang });
    commit(r.text, 'replace');
    return say(msg(r.count > 1 ? 'replacedMany' : 'replaced', { old: r.matched, new: neu, count: r.count }), { lang: S.lang });
  },
  async newParagraph() {
    const t = edit.newParagraph(buffer().text);
    if (t != null) commit(t, 'new_paragraph');
    return say(msg('newParagraph'));
  },
  async fullStop() {
    const t = edit.addFullStop(buffer().text, S.pack.fullStop || '.');
    if (t != null) commit(t, 'full_stop');
    return say(msg('fullStop'));
  },
  async undo() {
    const buf = buffer();
    if (!buf.undo()) return say(msg('nothingToUndo'));
    $('#answer').value = buf.text;
    queueSave(question().id, buf.text, 'undo');
    refreshFigure();
    return say(msg('undone'));
  },
  async readAnswer() {
    const sheet = parseSheet(buffer().text);
    const text = withoutBaseMap(sheet ? sheet.other : buffer().text).trim();
    if (!text && !sheet?.items.length) return say(msg('answerEmpty', { n: question().number }));
    await say(msg('answerIntro', { n: question().number }));
    if (sheet) {
      if (text) await say(mathsOn() ? speakMaths(text) : text, { lang: S.lang });
      const list = sheet.items.map((it) => describeSheetItem(it, sheet.kind).replace(/−/g, 'minus ').replace(/°/g, ' degrees'));
      return say(list.length ? `${SHEETS[sheet.kind].name}: ${list.length} drawn. ${list.join('. ')}.` : `${SHEETS[sheet.kind].name}: nothing drawn yet.`, { lang: 'en-IN' });
    }
    if (figureMode()) {
      const { items, other } = parseFigure(text);
      if (other.trim()) await say(other, { lang: S.lang });
      return say(items.length ? `${items.length} marked. ${items.map(speakItem).join('. ')}.` : 'Nothing is marked yet.', { lang: 'en-IN' });
    }
    return say(mathsOn() ? speakMaths(text) : text, { lang: S.lang });
  },
  async readLastLine() {
    const line = edit.lastSentence(buffer().text, buffer().lastChunkStart);
    if (!line) return say(msg('answerEmpty', { n: question().number }));
    await say(msg('lastLine'));
    return say(mathsOn() ? speakMaths(line) : line, { lang: S.lang });
  },
  async timeLeft() {
    const r = timer.current();
    const min = Math.floor(r / 60);
    const sec = r % 60;
    return say(msg(min && sec ? 'timeLeft' : min ? 'timeLeftMin' : 'timeLeftSec', { min, sec }));
  },
  async slower() {
    setRate(speaker.rate - 0.2);
    return say(msg('slower'));
  },
  async faster() {
    setRate(speaker.rate + 0.2);
    return say(msg('faster'));
  },
  async help() {
    return requestHelp();
  },
  async submit() {
    return askSubmit();
  },
  async confirm() {
    if (!S.awaitingConfirm) return say(msg('unknown'));
    return doSubmit();
  },
  async cancel() {
    if (!S.awaitingConfirm) return;
    cancelSubmit();
    return say(msg('submitCancelled'));
  },
  async repeat() {
    if (S.lastSpoken) return say(S.lastSpoken.text, { lang: S.lastSpoken.lang });
    return readQuestion();
  },
  async listCommands() {
    return say(msg('commandsList'));
  },
};

/**
 * Natural commands: when the words after "Hey" are not an exact command, the server asks a language model
 * which action the student meant. Returns a command, null (not a command), or undefined (service unavailable).
 * The model only chooses the action; any words it returns were checked on the server to be the student's own.
 */
async function understand(phrase, extra = {}) {
  if (!S.natural || !String(phrase || '').trim()) return undefined;
  $('#assistant-says').textContent = `Understanding: "${phrase}"…`;
  try {
    const r = await api(
      'POST',
      '/api/student/voice/intent',
      { text: phrase, context: { dictating: S.dictating, confirming: S.awaitingConfirm, questionCount: S.questions.length, ...extra } },
      { token },
    );
    if (!r || r.action === 'none' || !ACTIONS[r.action]) return null;
    const args = {};
    if (r.number) args.number = r.number;
    if (r.action === 'replace') Object.assign(args, { old: r.old, new: r.new, oldCandidates: [r.old] });
    return { action: r.action, args, dictation: r.dictation || '' };
  } catch {
    return undefined;
  }
}

async function execute(cmd) {
  // In the "Submit your exam?" dialog the spoken words match its buttons: "Yes, submit" / "Go back".
  if (S.awaitingConfirm) {
    if (cmd.action === 'submit') cmd = { ...cmd, action: 'confirm' }; // "Hey, submit" (again) = yes
    else if (cmd.action === 'prevQuestion') cmd = { ...cmd, action: 'cancel' }; // "Hey, go back" = Go back
  }
  // Any other command while confirming a submission means "not yet".
  if (S.awaitingConfirm && !['confirm', 'cancel', 'repeat', 'timeLeft', 'help', 'readAnswer'].includes(cmd.action)) {
    cancelSubmit();
  }
  await ACTIONS[cmd.action]?.(cmd.args);
  // "Hey, start plants make food": the answer words after "start" are written (exactly as spoken).
  if (cmd.dictation && TRAILING_DICTATION.has(cmd.action) && S.dictating) appendAnswer(cmd.dictation);
}

/**
 * Maths safety net: a word the list does not know sits between two numbers ("5 multiplication 3"). The server
 * asks the language model and returns its version only if every number and letter is unchanged. The chunk is
 * then swapped in place (only if the student has not changed it meanwhile), and kept in the edit history.
 */
async function mathsSecondLook(qid, spokenWords, written) {
  let out = null;
  try {
    out = await api('POST', '/api/student/voice/maths', { text: spokenWords }, { token });
  } catch {
    return;
  }
  const better = out?.text;
  const buf = S.buffers.get(qid);
  if (!better || better === written || !buf || question().id !== qid || !buf.text.endsWith(written)) return;
  commit(buf.text.slice(0, buf.text.length - written.length) + better, 'replace');
}

/** "Hey, mark Chennai at right side of D7", "Hey, little right", "Hey, draw line from B2 to D2" … */
async function figureVoice(phrase) {
  const mode = figureMode();
  if (!mode || S.awaitingConfirm) return false;
  const r = figureCommand(buffer().text, phrase || '', { mode, last: S.figureLast });
  if (!r) return false;
  S.figureLast = r.last;
  if (r.text !== buffer().text) commit(r.text, 'figure');
  $('#assistant-says').textContent = r.say;
  await say(r.say, { lang: 'en-IN', remember: false });
  return true;
}

/** The built-in map's guide and messages are spoken in the student's language when a voice for it exists. */
const guideLang = () => (speaker.hasVoice(S.lang) !== false ? S.lang : 'en-IN');

/** "Hey, world map", "Hey, open India map", "Hey, close map", "Hey, map help". */
async function mapVoice(phrase) {
  if (S.awaitingConfirm) return false;
  const c = mapCommand(phrase || '');
  if (!c) return false;
  const q = question();
  const lang = guideLang();
  const tell = (text) => say(text, { lang });
  if (c.action === 'open') {
    if (q.figure) {
      await tell(mapMessage(lang, 'hasPicture'));
      return true;
    }
    S.figureLast = null;
    commit(setBaseMap(withoutSheet(buffer().text), c.map), 'figure');
    await tell(mapGuide(lang, c.map).join(' '));
    return true;
  }
  const open = baseMap(q);
  if (c.action === 'help') {
    if (open) await tell(mapGuide(lang, open).join(' '));
    else if (figureMode(q)) await say($('#figure-help').textContent, { lang: 'en-IN' });
    else await tell(mapMessage(lang, 'noMap'));
    return true;
  }
  // close: the map and its marks go; written words stay. "Hey, undo" brings them back.
  if (!open) {
    await tell(mapMessage(lang, 'noMap'));
    return true;
  }
  S.figureLast = null;
  commit(parseFigure(withoutBaseMap(buffer().text)).other, 'figure');
  await tell(mapMessage(lang, 'closed'));
  return true;
}

/** "Hey, graph sheet", "Hey, geometry sheet", "Hey, plot 2 comma 5", "Hey, draw line BC 8 cm" … (sheets.js) */
async function sheetVoice(phrase) {
  if (S.awaitingConfirm) return false;
  const lang = guideLang();
  const tell = (text) => say(text, { lang });
  const c = sheetVoiceCommand(phrase || '');
  const open = sheetOf(buffer().text);
  if (c?.action === 'open') {
    // one drawing area at a time: a built-in map and its marks make way (Hey, undo brings them back)
    let text = buffer().text;
    if (baseMap()) text = parseFigure(withoutBaseMap(text)).other;
    commit(openSheet(text, c.sheet), 'figure');
    await tell(sheetGuide(lang, c.sheet).join(' '));
    return true;
  }
  if (c?.action === 'help') {
    if (open) await tell(sheetGuide(lang, open).join(' '));
    else await tell(sheetMessage(lang, 'none'));
    return true;
  }
  if (c?.action === 'close') {
    if (!open) await tell(sheetMessage(lang, 'none'));
    else {
      commit(withoutSheet(buffer().text), 'figure');
      await tell(sheetMessage(lang, 'closed'));
    }
    return true;
  }
  if (!open) return false;
  const r = sheetCommand(buffer().text, phrase || '');
  if (!r) return false;
  if (r.text !== buffer().text) commit(r.text, 'figure');
  $('#assistant-says').textContent = r.say;
  await say(r.say, { lang: 'en-IN', remember: false });
  return true;
}

async function runCommand(phrase) {
  if (await sheetVoice(phrase)) return;
  if (await mapVoice(phrase)) return;
  if (await figureVoice(phrase)) return;
  let cmd = S.parser.parse(phrase || '');
  if (!cmd) {
    const n = await understand(phrase);
    if (n) return execute(n);
    if (n === null) {
      $('#assistant-says').textContent = `Not a command: "${phrase}"`;
      return say(msg('unknown'), { remember: false });
    }
    // undefined: natural commands unavailable – exact commands only, as before.
  }
  // "Hey, start plants make food": run "start", then write the rest.
  if (!cmd && !S.awaitingConfirm) {
    const p = S.parser.parsePrefix(phrase);
    if (p && TRAILING_DICTATION.has(p.cmd.action)) {
      await ACTIONS[p.cmd.action](p.cmd.args);
      if (S.dictating && p.rest) appendAnswer(p.rest);
      return;
    }
  }
  if (!cmd) {
    $('#assistant-says').textContent = `Not a command: "${phrase}"`;
    return say(msg('unknown'), { remember: false });
  }
  return execute(cmd);
}

function setRate(r) {
  speaker.rate = Math.round(Math.min(1.8, Math.max(0.5, r)) * 10) / 10;
  localStorage.setItem('pe_rate', String(speaker.rate));
}

async function goTo(index, { read }) {
  if (index < 0 || index >= S.questions.length) return;
  S.index = index;
  renderQuestion();
  api('POST', '/api/student/question', { index }, { token }).catch(() => {});
  if (read) await readQuestion();
}

// ---------------------------------------------------------------- help / submit

async function requestHelp() {
  try {
    await api('POST', '/api/student/help', {}, { token });
    S.helpState = 'pending';
    renderHelp();
    cue({ times: 3 });
    vibrate();
    document.body.classList.add('flash-alert');
    setTimeout(() => document.body.classList.remove('flash-alert'), 2200);
    return say(msg('helpCalled'));
  } catch (e) {
    showBanner(e.message, 'error');
  }
}

function renderHelp() {
  const b = $('#help-btn');
  b.textContent = S.helpState === 'pending' ? '🔔 Helper called' : S.helpState === 'acknowledged' ? '🔔 Helper is coming' : '🔔 Call helper';
}

function answeredCount() {
  return S.questions.filter((q) => S.buffers.get(q.id).text.trim()).length;
}

function askSubmit() {
  S.awaitingConfirm = true;
  const answered = answeredCount();
  $('#submit-summary').textContent = t('submitSummary', { answered, total: S.questions.length });
  const d = $('#submit-dialog');
  if (!d.open) d.showModal();
  return say(msg('submitConfirm', { answered, total: S.questions.length }));
}

function cancelSubmit() {
  S.awaitingConfirm = false;
  const d = $('#submit-dialog');
  if (d.open) d.close();
}

async function doSubmit() {
  S.awaitingConfirm = false;
  $('#submit-confirm').disabled = true;
  const saved = await flushAll();
  if (!saved) {
    $('#submit-confirm').disabled = false;
    showBanner('Some answers are not saved yet. Check the connection and try again.', 'error');
    return say(msg('saveFailed'));
  }
  try {
    await api('POST', '/api/student/submit', { confirm: true }, { token });
    const d = $('#submit-dialog');
    if (d.open) d.close();
    return showDone('submitted', 'submitted_by_student', true);
  } catch (e) {
    showBanner(e.message, 'error');
  } finally {
    $('#submit-confirm').disabled = false;
  }
}

function showDone(status, reason, speak) {
  S.status = status;
  proctor?.release(); // the full-screen lock ends with the exam
  stopFaceWatch();
  S.dictating = false;
  rec?.stop();
  timer?.stop();
  $$('dialog[open]').forEach((d) => d.close());
  $('#begin-overlay').hidden = true;
  $('#wait-overlay').hidden = true;
  $('#pause-overlay').hidden = true;
  const key = reason === 'time_up' ? 'timeUp' : status === 'ended' ? 'ended' : 'submitted';
  $('#done-title').textContent = t(status === 'ended' ? 'doneEnded' : 'doneSubmitted');
  $('#done-text').textContent = msg(key);
  $('#sheet-link').href = `/sheet.html?t=${encodeURIComponent(token)}`;
  $('#done-overlay').hidden = false;
  if (speak) say(msg(key));
}

// ---------------------------------------------------------------- timer & status

function timeWarning(sec) {
  const key = sec === 600 ? 'warn10' : sec === 300 ? 'warn5' : 'warn1';
  showBanner(S.enPack.messages[key] === msg(key) ? msg(key) : `${msg(key)} (${S.enPack.messages[key]})`, 'warn');
  vibrate([300, 150, 300]);
  cue({ times: 2, freq: 660 });
  if (S.features.spokenTimer) say(msg(key));
}

let polling = false;
async function pollStatus() {
  if (polling || !S.data) return;
  polling = true;
  try {
    const st = await api('GET', '/api/student/status', undefined, { token });
    timer.sync(st.timing, st.status);
    if (st.help.state !== S.helpState) {
      const was = S.helpState;
      S.helpState = st.help.state;
      renderHelp();
      if (was === 'pending' && st.help.state === 'acknowledged' && S.begun) say(msg('helpAck'));
    }
    if (st.status !== S.status) onStatusChange(S.status, st.status, st.endReason);
  } catch (e) {
    if (e.status === 401) fatal(e.message);
    else showBanner('Connection lost. Your answers will be saved when it comes back.', 'warn');
  } finally {
    polling = false;
  }
}

function onStatusChange(from, to, reason) {
  S.status = to;
  if (to === 'submitted' || to === 'ended') return showDone(to, reason, S.begun);
  if (!S.begun) return;
  if (to === 'paused') {
    S.dictating = false;
    rec.stop();
    endExpectCommand();
    $('#pause-overlay').hidden = false;
    say(msg('paused'));
  } else if (to === 'active') {
    $('#wait-overlay').hidden = true;
    $('#pause-overlay').hidden = true;
    if (!S.started) startExamFlow();
    else {
      say(msg('resumed'));
      if (listensForCommands()) rec.start();
    }
  }
  updateListenState();
}

// ---------------------------------------------------------------- "Hey, begin"

let beginRec = null;

/**
 * Browsers only let a page speak after a user interaction. When the exam page was opened by a click on
 * this same site ("Start exam on this device" or "Open my exam"), Chrome usually carries that
 * interaction over, and sound is allowed straight away. We test that with an AudioContext: if it starts
 * in the "running" state, sound is allowed, so we speak a prompt and listen for "Hey, begin".
 * Otherwise the page needs one tap, exactly as before.
 */
async function offerVoiceBegin() {
  if (!recognitionSupported || !synthesisSupported || window.isSecureContext === false) return;
  let allowed = false;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    allowed = ctx.state === 'running';
    ctx.close();
  } catch {
    return;
  }
  if (!allowed) return;

  await speaker.ready();
  if (S.begun) return;
  const prompt = msg('beginPrompt');
  $('#begin-voice').textContent = prompt;
  $('#begin-voice').hidden = false;
  $('#begin-note').hidden = true;
  // Speak the prompt first, then listen (so the app never hears its own "Hey, begin").
  const res = await speaker.speakMixed(prompt, { prefer: [S.lang], fallback: uiLang() });
  if (S.begun) return;
  if (!res.ok && res.reason !== 'no-voice') {
    // Speech was blocked after all: fall back to the tap.
    $('#begin-voice').hidden = true;
    $('#begin-note').hidden = false;
    return;
  }
  beginRec = new Recognizer({
    lang: 'en-IN', // "Hey, begin" is an English command
    onFinal: (t) => {
      const { commands } = S.parser.split(t);
      const phrase = commands[0] ?? t; // "Hey, begin" or just "begin"
      const cmd = S.parser.parse(phrase);
      if (cmd?.action === 'startDictation') return begin();
      if (!cmd && commands.length) {
        // "Hey, start the exam", "Hey, let's begin" …
        understand(phrase, { beginning: true }).then((n) => n?.action === 'startDictation' && begin());
      }
    },
    onInterim: (t) => {
      const { commands } = S.parser.split(t);
      if (commands.length && S.parser.parse(commands[0])?.action === 'startDictation') begin();
    },
    onError: () => {
      // Microphone not available yet: the tap still works.
      $('#begin-voice').hidden = true;
      $('#begin-note').hidden = false;
    },
  });
  beginRec.start();
}

function stopVoiceBegin() {
  if (!beginRec) return;
  if (beginRec.dispose) beginRec.dispose();
  else beginRec.stop();
  beginRec = null;
}

async function begin() {
  if (S.begun) return; // tap and voice can both arrive
  stopVoiceBegin();
  proctor?.enter();
  speaker.cancel();
  unlockAudio();
  S.begun = true;
  $('#begin-overlay').hidden = true;
  await speaker.ready();
  checkVoices();
  if (S.status === 'ready') {
    $('#wait-overlay').hidden = false;
    return;
  }
  if (S.status === 'paused') {
    $('#pause-overlay').hidden = false;
    S.started = true;
    return say(msg('paused'));
  }
  startExamFlow();
}

// ---------------------------------------------------------------- face check before the exam opens
const GATE_TRIES = 6; // about 15 seconds of looking for a matching face
const GATE_EVERY_MS = 2500;

/**
 * For a student with a registered photo: open the camera and compare the live face with it. The exam
 * opens only when it matches. If it does not, the student is asked to check with the helper, who can
 * try again or (after checking in person) let them in with the helper PIN. Every result is logged.
 */
function faceGate() {
  if (!S.data.faceRegistered || S.data.session.mode === 'practice') return Promise.resolve();
  return new Promise((resolve) => {
    const gate = $('#face-gate');
    const status = $('#gate-status');
    const video = $('#gate-cam');
    let stream = null;
    let face = null;
    const done = () => {
      stream?.getTracks().forEach((t) => t.stop());
      gate.hidden = true;
      resolve();
    };
    const fail = (text) => {
      status.textContent = text;
      gate.classList.add('problem');
      $('#gate-retry').hidden = false;
      $('#gate-helper').hidden = false;
      $('#gate-retry').focus();
    };
    const run = async () => {
      gate.classList.remove('problem');
      $('#gate-retry').hidden = true;
      $('#gate-helper').hidden = true;
      try {
        if (!stream) {
          face = await import('./face.js');
          stream = await face.startCamera(video);
        }
        status.textContent = 'Loading…';
        await face.loadFaceEngine();
      } catch {
        api('POST', '/api/student/face', { count: 0 }, { token }).catch(() => {});
        return fail('The camera could not be opened. Please check with your helper.');
      }
      let mismatches = 0;
      for (let i = 0; i < GATE_TRIES; i++) {
        status.textContent = 'Look straight at the camera…';
        const { count, descriptor } = await face.describeFaces(video).catch(() => ({ count: 0, descriptor: null }));
        const { result } = await api('POST', '/api/student/face', { count, descriptor }, { token }).catch(() => ({ result: null }));
        if (result === 'match' || result === 'not_registered' || result === 'closed') {
          status.textContent = '✓ Face matched.';
          await new Promise((r) => setTimeout(r, 700));
          return done();
        }
        if (result === 'mismatch' && ++mismatches >= 2) break; // twice in a row: not the registered student
        status.textContent = result === 'multiple' ? 'Only the student should be in front of the camera.' : result === 'mismatch' ? 'Checking again – look straight at the camera.' : 'No face seen – move closer and look at the camera.';
        await new Promise((r) => setTimeout(r, GATE_EVERY_MS));
      }
      fail(mismatches >= 2 ? 'Your face does not match the registered photo. Please check with your helper.' : 'Your face could not be checked. Please check with your helper.');
    };
    $('#gate-retry').onclick = run;
    $('#gate-helper').onsubmit = async (e) => {
      e.preventDefault();
      const pin = $('#gate-pin').value.trim();
      const err = $('#gate-pin-error');
      err.hidden = true;
      try {
        await api('POST', '/api/student/helper-action', { action: 'face_override', pin }, { token });
        done();
      } catch (ex) {
        err.textContent = ex.status === 403 ? 'Incorrect PIN.' : ex.message;
        err.hidden = false;
      }
    };
    gate.hidden = false;
    run();
  });
}

// ---------------------------------------------------------------- face check during the exam
const FACE_EVERY_MS = 30_000;
const FACE_NOTES = {
  no_face: 'Please keep your face in view of the camera.',
  multiple: 'Only you should be in front of the camera.',
  mismatch: 'Your face could not be matched. Your helper has been told.',
};
const faceWatch = { stream: null, timer: null };

/** Start the camera and check the face now and every 30 seconds (results are logged on the server). */
async function startFaceWatch() {
  if (!S.data.faceRegistered || faceWatch.timer) return;
  const box = $('#face-watch');
  const video = $('#face-cam');
  try {
    const face = await import('./face.js');
    faceWatch.stream = await face.startCamera(video);
    box.hidden = false;
    await face.loadFaceEngine();
    const check = async () => {
      if (S.status !== 'active' || !faceWatch.stream) return;
      const { count, descriptor } = await face.describeFaces(video).catch(() => ({ count: 0, descriptor: null }));
      const { result } = await api('POST', '/api/student/face', { count, descriptor }, { token }).catch(() => ({ result: null }));
      const note = FACE_NOTES[result] || '';
      $('#face-note').textContent = note;
      box.classList.toggle('problem', Boolean(note));
    };
    await check();
    faceWatch.timer = setInterval(check, FACE_EVERY_MS);
    if (localStorage.getItem('pe_test_camera')) window.__faceCheckNow = check; // for the automated test
  } catch {
    // No camera (or permission refused): tell the server, which logs it for the helper.
    api('POST', '/api/student/face', { count: 0 }, { token }).catch(() => {});
  }
}

function stopFaceWatch() {
  clearInterval(faceWatch.timer);
  faceWatch.timer = null;
  faceWatch.stream?.getTracks().forEach((t) => t.stop());
  faceWatch.stream = null;
  $('#face-watch').hidden = true;
}

/**
 * Hearing profile: the student chooses to type or speak (remembered on this device for this exam).
 * Typing keeps the microphone off; the cursor waits in the answer box for the laptop keyboard.
 */
function chooseAnswerMode() {
  const saved = localStorage.getItem(`sv_mode_${token}`);
  if (saved) return Promise.resolve(saved);
  return new Promise((resolve) => {
    $('#mode-overlay').hidden = false;
    $('#mode-type').focus();
    let voice = null;
    const pick = (mode) => {
      if ($('#mode-overlay').hidden) return; // a click and a voice command can both arrive
      $('#mode-overlay').hidden = true;
      voice?.dispose ? voice.dispose() : voice?.stop();
      voice = null;
      localStorage.setItem(`sv_mode_${token}`, mode);
      resolve(mode);
    };
    $('#mode-type').onclick = () => pick('type');
    $('#mode-speak').onclick = () => pick('speak');
    // Or by voice: "Hey, type" / "Hey, speak" (English commands, like the others).
    if (!recognitionSupported) return;
    const heard = (t) => {
      for (const c of S.parser.split(t).commands) {
        if (/\b(type|typing|keyboard)\b/i.test(c)) return pick('type');
        if (/\b(speak|speaking|voice|talk)\b/i.test(c)) return pick('speak');
      }
    };
    voice = new Recognizer({ lang: 'en-IN', onFinal: heard, onInterim: heard, onError: () => {} });
    voice.start();
  });
}

function setAnswerMode(mode) {
  S.features.typingFirst = mode === 'type';
  applyProfile();
  const sw = $('#mode-switch');
  sw.hidden = false;
  sw.textContent = mode === 'type' ? '🎤 Speak instead' : '⌨️ Type instead';
}

async function startExamFlow() {
  S.started = true;
  if (S.features.captions) setAnswerMode(await chooseAnswerMode());
  await Promise.race([startFaceWatch(), new Promise((r) => setTimeout(r, 8000))]);
  $('#speak-btn').focus();
  const intro = `${msg('welcome')} ${S.features.typingFirst ? TYPING_HOWTO : S.features.simpleMode ? SIMPLE_HOWTO : msg(S.features.handsFree ? 'howToHandsFree' : 'howTo')}`;
  if (S.features.typingFirst) $('#answer').focus();
  if (listensForCommands()) rec.start(); // listen for the wake word straight away
  setTimeout(() => proctor?.arm(), 2500); // after any microphone permission prompt
  await say(intro);
  if (S.features.autoReadQuestion) await readQuestion();
}

// ---------------------------------------------------------------- helper (PIN) controls

function openHelperDialog() {
  const d = $('#helper-dialog');
  $('#helper-error').hidden = true;
  $('#helper-pin').value = '';
  const actions = { ready: ['start'], active: ['pause', 'end'], paused: ['resume', 'end'] }[S.status] || [];
  const labels = { start: 'Start exam', pause: 'Pause', resume: 'Resume', end: 'End exam' };
  $('#helper-actions').replaceChildren(
    ...actions.map((a) =>
      el('button', { type: 'button', class: `btn ${a === 'end' ? 'btn-danger' : ''}`, onclick: () => helperAction(a) }, labels[a]),
    ),
  );
  d.showModal();
  $('#helper-pin').focus();
}

async function helperAction(action) {
  const pin = $('#helper-pin').value.trim();
  const errBox = $('#helper-error');
  if (!pin) {
    errBox.textContent = 'Enter the helper PIN.';
    errBox.hidden = false;
    return;
  }
  if (action === 'end' && !confirm('End this exam now? The student will not be able to continue.')) return;
  try {
    await api('POST', '/api/student/helper-action', { action, pin }, { token });
    $('#helper-dialog').close();
    await pollStatus();
  } catch (e) {
    errBox.textContent = e.message;
    errBox.hidden = false;
    $('#helper-pin').select();
  }
}

// ---------------------------------------------------------------- UI bindings

function bindUi() {
  $('#begin-btn').addEventListener('click', begin);
  // A tap anywhere on the begin screen works too (a blind student need not find the button).
  $('#begin-overlay').addEventListener('click', begin);
  $('#speak-btn').addEventListener('click', toggleDictation);
  $('#cmd-btn').addEventListener('click', commandButton);
  $('#helper-btn').addEventListener('click', openHelperDialog);
  $$('[data-helper-open]').forEach((b) => b.addEventListener('click', openHelperDialog));
  $('#helper-close').addEventListener('click', () => $('#helper-dialog').close());
  $('#helper-form').addEventListener('submit', (e) => e.preventDefault());

  // On-screen buttons run exactly the same actions as voice commands.
  $$('[data-action]').forEach((b) =>
    b.addEventListener('click', () => {
      if (S.status !== 'active') return;
      unlockAudio();
      stopSpeaking();
      ACTIONS[b.dataset.action]?.({});
    }),
  );

  $('#submit-confirm').addEventListener('click', doSubmit);
  $('#submit-cancel').addEventListener('click', () => {
    cancelSubmit();
    say(msg('submitCancelled'));
  });
  $('#submit-dialog').addEventListener('close', () => (S.awaitingConfirm = false));

  // Touch / keyboard editing (dyslexia profile, or helper-enabled).
  $('#answer').addEventListener('input', (e) => {
    if (e.target.readOnly || S.status !== 'active') return;
    buffer().apply(e.target.value, { manual: true });
    if (figureMode()) refreshFigure();
    setSaveState(t('saving'));
    clearTimeout(manualTimer);
    const qid = question().id;
    manualTimer = setTimeout(() => queueSave(qid, S.buffers.get(qid).text, 'manual_edit'), 800);
  });

  // Space bar toggles speaking (desktop), Escape stops the app talking.
  $('#mode-switch').addEventListener('click', () => {
    const toType = !S.features.typingFirst;
    localStorage.setItem(`sv_mode_${token}`, toType ? 'type' : 'speak');
    setAnswerMode(toType ? 'type' : 'speak');
    if (toType) {
      S.dictating = false;
      rec?.stop();
      $('#answer').focus();
    } else if (listensForCommands()) rec?.start();
    updateListenState();
  });

  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('textarea, input, select, dialog');
    if (e.key === 'Escape' && S.speaking) stopSpeaking();
    if (e.code === 'Space' && !typing && !e.target.closest('button') && S.begun && !S.features.typingFirst) {
      e.preventDefault();
      toggleDictation();
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (saveQueue.size || saving.size) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pollStatus();
  });
}

init();
