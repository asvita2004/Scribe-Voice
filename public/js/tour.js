// Start page: "Who are you?" → a short tour for that role → its starting point.
// Students only see what students need (no staff login); anyone can switch to another role's tour.
// The student tour is read aloud (browser voice), because many students using this app cannot see the screen.
import { $ } from './ui.js';
import { api } from './api.js';
import { Recognizer, recognitionSupported } from './speech.js';
import { parseSpokenCode, spellCode } from './spokencode.js';

const TOURS = {
  student: {
    label: 'Student',
    steps: [
      {
        art: '🎧',
        title: 'Your exam, in your own voice',
        body: '<p>Scribe Voice reads the questions to you and writes down your answers <strong>exactly as you say them</strong>. Nothing is changed or improved.</p><p>Use earphones with a microphone if you can.</p><p>Move through this tour with your voice: <kbd>Hey, next</kbd> · <kbd>Hey, back</kbd> · <kbd>Hey, skip</kbd> · <kbd>Hey, say that again</kbd>.</p>',
        say: 'Scribe Voice reads the questions to you and writes down your answers exactly as you say them. Nothing is changed. Use earphones with a microphone if you can. You can move through this tour with your voice. Say: Hey, next. Hey, back. Or: Hey, skip.',
      },
      {
        art: '👂',
        title: 'Listen to the question',
        body: '<p>Each question is read aloud. To hear it again, say <kbd>Hey, read the question</kbd>.</p><p>Move around with <kbd>Hey, next question</kbd> or <kbd>Hey, go to question 5</kbd>.</p>',
        say: 'Each question is read aloud. To hear it again, say: Hey, read the question. Move around with: Hey, next question. Or: Hey, go to question 5.',
      },
      {
        art: '🎤',
        title: 'Speak your answer',
        body: '<p>Say <kbd>Hey, start</kbd> (or tap the big speak button) – you hear a high beep – then speak your answer in your language.</p><p>Say <kbd>Hey, stop</kbd> when you finish – a low beep.</p>',
        say: 'Say: Hey, start, or tap the big speak button. You hear a high beep. Then speak your answer in your language. Say: Hey, stop, when you finish. You hear a low beep.',
      },
      {
        art: '✏️',
        title: 'Check and correct',
        body: '<p><kbd>Hey, read my answer</kbd> · <kbd>Hey, delete last word</kbd> · <kbd>Hey, change Delhi to Mumbai</kbd> · <kbd>Hey, undo</kbd></p><p>You can speak naturally after “Hey” – the app understands what you mean.</p>',
        say: 'To check and correct, say: Hey, read my answer. Hey, delete last word. Hey, change Delhi to Mumbai. Or: Hey, undo. You can speak naturally after Hey. The app understands what you mean.',
      },
      {
        art: '🙋',
        title: 'Help, time and finishing',
        body: '<p><kbd>Hey, help</kbd> calls your helper. <kbd>Hey, time left</kbd> tells you the time.</p><p>When you are done, say <kbd>Hey, submit</kbd>, then <kbd>Hey, yes</kbd>.</p>',
        say: 'Hey, help, calls your helper. Hey, time left, tells you the time. When you are done, say: Hey, submit. Then: Hey, yes.',
      },
      {
        art: '🔑',
        title: 'Join your exam',
        body: '<p>Say or type the code your helper gives you – say it one letter or number at a time, then <kbd>Hey, open</kbd>. Or your helper can open the exam on this device for you.</p>',
        say: 'Say the 6 character code your helper gives you, one letter or number at a time. I will read it back. Then say: Hey, open. You can also type it and press Open my exam. Or your helper can open the exam on this device for you.',
        final: 'join',
      },
    ],
  },
};

// Helpers (who are also the teachers) log in, then get a guided tour on the real pages (see pagetours.js).
const STAFF = { helper: { label: 'Helper', page: '/dashboard.html' } };
const staffTour = (role) => `/login.html?next=${encodeURIComponent(`${STAFF[role].page}?tour=1`)}`;

const state = { role: null, i: 0, voice: false };

// ---------- reading aloud (student tour) ----------
const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
let speakGen = 0;
// What the tour is saying right now. The microphone stays on while it reads, so "Hey, skip" works at any
// moment; heard() uses this to ignore the tour's own voice coming back through the microphone.
let talk = null;
function speak(text, { force = false } = {}) {
  if (!synth) return;
  const gen = ++speakGen;
  synth.cancel();
  if ((!state.voice && !force) || !text) {
    talk = null;
    return listen.resume();
  }
  const u = new SpeechSynthesisUtterance(text);
  listen.resume();
  const t = { words: wordsOf(text), text: String(text), start: performance.now(), pos: 0, posAt: 0, end: 0 };
  talk = t;
  u.onboundary = (e) => {
    t.pos = e.charIndex;
    t.posAt = performance.now();
  };
  const done = () => {
    t.end = performance.now();
    if (gen === speakGen) listen.resume();
  };
  u.onend = done;
  u.onerror = done;
  u.lang = 'en-IN';
  const v = synth.getVoices().find((x) => /^en[-_]IN/i.test(x.lang)) || synth.getVoices().find((x) => /^en/i.test(x.lang));
  try {
    if (v) u.voice = v;
  } catch {
    /* unusual voice object – the lang code is enough */
  }
  synth.speak(u);
}
function setVoice(on) {
  state.voice = on;
  $('#tour-voice').setAttribute('aria-pressed', String(on));
  $('#tour-voice').textContent = on ? '🔊 Reading aloud' : '🔈 Read aloud';
  if (on) speak(currentSay());
  else synth?.cancel();
}
const currentSay = () => {
  const step = TOURS[state.role]?.steps[state.i];
  return step ? `${step.title}. ${step.say || ''}${step.final ? '' : ' Say Hey, next, to continue.'}` : '';
};

// ---------- rendering ----------
function showRoles() {
  state.role = null;
  synth?.cancel();
  listen.stop();
  $('#role-view').hidden = false;
  $('#tour-view').hidden = true;
  document.title = 'Scribe Voice – speak and write your exam';
}

function render({ focus = true } = {}) {
  const tour = TOURS[state.role];
  const step = tour.steps[state.i];
  const last = state.i === tour.steps.length - 1;
  $('#role-view').hidden = true;
  $('#tour-view').hidden = false;
  $('#tour-role').textContent = `${tour.label} tour`;
  $('#tour-progress').textContent = `Step ${state.i + 1} of ${tour.steps.length}`;
  $('#tour-dots').replaceChildren(
    ...tour.steps.map((_, j) => Object.assign(document.createElement('span'), { className: j === state.i ? 'on' : j < state.i ? 'done' : '' })),
  );
  $('#tour-art').textContent = step.art;
  $('#tour-title').textContent = step.title;
  $('#tour-body').innerHTML = step.body; // static text from this file only
  $('#join-form').hidden = step.final !== 'join';
  const login = $('#tour-login');
  login.hidden = step.final !== 'login';
  if (step.final === 'login') {
    login.href = `/login.html?next=${encodeURIComponent(step.next)}`;
    login.textContent = `Log in as ${tour.label.toLowerCase()}`;
  }
  $('#tour-back').disabled = false;
  $('#tour-back').textContent = state.i === 0 ? '← Who are you?' : '← Back';
  $('#tour-next').hidden = last;
  $('#tour-skip').hidden = last;

  // Switch to another role's tour.
  const sw = $('#tour-switch');
  sw.replaceChildren(
    document.createTextNode(`Not a ${tour.label.toLowerCase()}? `),
    ...Object.keys(STAFF).flatMap((r, j) => {
      const link = Object.assign(document.createElement('a'), { href: staffTour(r), textContent: `I'm a ${STAFF[r].label.toLowerCase()}` });
      return j ? [document.createTextNode(' · '), link] : [link];
    }),
  );

  document.title = `${tour.label} tour – Scribe Voice`;
  if (focus) (step.final === 'join' ? $('#code') : $('#tour-title')).focus();
  speak(currentSay());
}

function go(role, i = 0, { push = true } = {}) {
  state.role = role;
  state.i = Math.max(0, Math.min(i, TOURS[role].steps.length - 1));
  localStorage.setItem('sv_role', role);
  if (push) history.pushState({ role, i: state.i }, '', `#${role}${state.i ? `-${state.i + 1}` : ''}`);
  $('#tour-voice').hidden = !synth;
  // Voice commands on the student tour only (staff use the mouse and keyboard).
  $('#tour-listen').hidden = role !== 'student' || !recognitionSupported;
  if (role !== 'student') listen.stop();
  render();
}

// ---------- voice commands on the student tour: "Hey" + anything ("Hey, next please") ----------
const WAKE = /(?:^|[\s,.!?])(hey|heyy|hei|hay|hi|ஹே|ஹேய்|हे|हेय|হে|హే)(?=$|[\s,.!?])[\s,.!?]*(.*)$/iu;
const listen = {
  rec: null,
  on: false,
  suspended: false,
  expectUntil: 0, // after a bare "Hey", the next words are the command
  start() {
    if (!recognitionSupported || this.on) return;
    this.on = true;
    this.rec = new Recognizer({
      lang: 'en-IN',
      onFinal: (t) => this.heard(t),
      onError: (code) => {
        if (code === 'mic-denied' || code === 'no-mic' || code === 'unsupported') this.stop();
      },
    });
    this.rec.start();
    if (this.suspended) this.rec.suspend();
    this.show();
  },
  stop() {
    this.on = false;
    this.rec?.stop();
    this.rec = null;
    this.show();
  },
  suspend() {
    this.suspended = true;
    this.rec?.suspend();
  },
  resume() {
    this.suspended = false;
    this.rec?.resume();
  },
  show() {
    const b = $('#tour-listen');
    b.setAttribute('aria-pressed', String(this.on));
    b.textContent = this.on ? '🎤 Listening for “Hey”' : '🎤 Voice commands';
  },
  heard(text) {
    if (state.role !== 'student') return;
    const m = text.match(WAKE);
    if (isEcho(m ? m[2] : text)) return; // the tour's own voice, not the student
    if (onJoinStep() && heardOnJoin(text)) return;
    let command = m ? m[2].trim() : Date.now() < this.expectUntil ? text.trim() : null;
    if (command === null) return; // not for us (no "Hey")
    this.expectUntil = 0;
    if (!command) {
      this.expectUntil = Date.now() + 8000;
      heardNote('Heard “Hey” – say next, back or skip.');
      return;
    }
    heardNote(`Heard: “${command}”`);
    understandTour(command).then(runTour);
  },
};

// ---------- saying the exam code (last step) ----------
const onJoinStep = () => state.role === 'student' && TOURS.student.steps[state.i]?.final === 'join';
const code = { pending: null, until: 0 };

/** On the join step: a spoken code is filled in and read back; "Hey, open" (or "yes") then opens the exam. */
function heardOnJoin(text) {
  const m = text.match(WAKE);
  const words = (m ? m[2] : text).trim();
  if (!words) return false;
  const found = parseSpokenCode(words);
  if (found) {
    $('#code').value = found;
    code.pending = found;
    code.until = Date.now() + 20000;
    codeNote(`Heard the code: ${found}. Say “Hey, open” – or say the code again.`);
    speak(`I heard ${spellCode(found)}. Say Hey, open, to open your exam. Or say the code again.`, { force: true });
    return true;
  }
  const opening = /\b(open|yes|start|enter|go)\b/i.test(words);
  if (opening && (m || Date.now() < code.until)) {
    if (!code.pending && $('#code').value.length < 6) {
      speak('First say your exam code, one letter or number at a time.', { force: true });
      return true;
    }
    codeNote(`Opening the exam ${$('#code').value}…`);
    code.pending = null;
    $('#join-form').requestSubmit();
    return true;
  }
  // Sounds like an attempt at a code (several short words, no "Hey"): ask again.
  const n = words.split(/\s+/).length;
  if (!m && n >= 3 && n <= 12) {
    codeNote(`Heard “${words}” – that is not a 6-character code. Say it again, slowly.`);
    speak('Sorry, I did not catch the code. Say it again, slowly, one letter or number at a time.', { force: true });
    return true;
  }
  return false; // "Hey, back" and other tour commands still work here
}
function codeNote(t) {
  const n = $('#code-heard');
  n.hidden = false;
  n.textContent = t;
}

function heardNote(t) {
  const n = $('#tour-heard');
  n.hidden = false;
  n.textContent = t;
}

function wordsOf(s) {
  return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Is this the tour's own voice coming back through the microphone? True when the words were just spoken by the
 * tour, in that order (where the voice is now: from its word events, or about 13 characters a second).
 */
function isEcho(heardText) {
  const t = talk;
  const phrase = wordsOf(heardText);
  if (!t || !phrase) return false;
  const now = performance.now();
  if (t.end && now - t.end > 3000) return false; // a recogniser can finish a phrase a few seconds late
  const at = t.end ? t.text.length : t.posAt && now - t.posAt < 1500 ? t.pos : ((now - t.start) / 1000) * 13;
  const recent = wordsOf(t.text.slice(Math.max(0, Math.floor(at) - 100), Math.floor(at) + 40));
  return ` ${recent} `.includes(` ${phrase} `);
}

/** Plain words first (fast, and the same every time); "skype", "escape" and "kip" are how "skip" is often heard. */
function simpleTour(command) {
  const c = command.toLowerCase();
  if (/\b(stop|end|finish|close|exit|leave|quit|done with)\b.*\btour\b|\b(skip|skips|skipped|skipping|skype|kip|escape|exam|join|code)\b/.test(c)) return 'skip';
  if (/\b(next|continue|go on|forward|ok(ay)?)\b/.test(c)) return 'next';
  if (/\b(back|previous|before)\b/.test(c)) return 'back';
  if (/\b(again|repeat|pardon)\b/.test(c)) return 'repeat';
  if (/\b(stop|quiet|mute|silent)\b/.test(c)) return 'mute';
  return null;
}

/** The meaning of the words after "Hey": plain words first; other wording is asked on the server (if it can). */
let naturalTour = null; // does the server understand natural wording? (asked once)
async function understandTour(command) {
  const simple = simpleTour(command);
  if (simple) return simple;
  try {
    naturalTour ??= api('GET', '/api/tour/voice').then((r) => r.natural, () => false);
    if (!(await naturalTour)) return 'none';
    const { action } = await api('POST', '/api/tour/voice', { text: command });
    return action;
  } catch {
    return 'none';
  }
}

function runTour(action) {
  if (state.role !== 'student') return;
  const lastStep = TOURS.student.steps.length - 1;
  if (action === 'next') {
    if (state.i < lastStep) go('student', state.i + 1);
    else speak('This is the last step. Say or type your exam code.');
  } else if (action === 'back') {
    if (state.i > 0) go('student', state.i - 1);
  } else if (action === 'skip') go('student', lastStep);
  else if (action === 'repeat') {
    if (!state.voice) setVoice(true);
    else speak(currentSay());
  } else if (action === 'mute') setVoice(false);
  else heardNote(`Not a tour command. Say: Hey, next – Hey, back – Hey, skip.`);
}

// ---------- events ----------
for (const b of document.querySelectorAll('.role-btn')) {
  b.addEventListener('click', () => {
    // A blind student taps "Student": the tour starts reading aloud straight away (the tap allows sound).
    if (STAFF[b.dataset.role]) return location.assign(staffTour(b.dataset.role)); // helper: login page, then the guided tour
    if (b.dataset.role === 'student') {
      setVoice(true);
      listen.start(); // "Hey, next" works from the first step (the tap allows the microphone prompt)
    } else setVoice(false);
    go(b.dataset.role, 0);
  });
}
$('#tour-next').addEventListener('click', () => go(state.role, state.i + 1));
$('#tour-back').addEventListener('click', () => (state.i === 0 ? (history.pushState({}, '', '#'), showRoles(), $('#role-title').focus()) : go(state.role, state.i - 1)));
$('#tour-skip').addEventListener('click', () => go(state.role, TOURS[state.role].steps.length - 1));
$('#tour-voice').addEventListener('click', () => setVoice(!state.voice));
$('#tour-listen').addEventListener('click', () => (listen.on ? listen.stop() : listen.start()));
$('#code-say').hidden = !recognitionSupported;
$('#code-say').addEventListener('click', () => {
  listen.start();
  speak('Say your code, one letter or number at a time.', { force: true });
  codeNote('Listening… say the code, one letter or number at a time.');
});
document.addEventListener('keydown', (e) => {
  if ($('#tour-view').hidden || e.target.closest('input, textarea, select')) return;
  if (e.key === 'ArrowRight' && !$('#tour-next').hidden) go(state.role, state.i + 1);
  if (e.key === 'ArrowLeft' && state.i > 0) go(state.role, state.i - 1);
});

// Back/forward buttons and links like /#student-3.
function fromHash() {
  const m = location.hash.match(/^#(student)(?:-(\d+))?$/);
  if (m) go(m[1], (Number(m[2]) || 1) - 1, { push: false });
  else showRoles();
}
window.addEventListener('popstate', fromHash);
fromHash();

// Returning visitor: highlight the role they chose last time.
const last = localStorage.getItem('sv_role');
if (last) document.querySelector(`.role-btn[data-role="${last}"]`)?.classList.add('role-last');
