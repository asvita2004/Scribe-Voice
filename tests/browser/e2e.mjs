// Browser end-to-end test: drives real (headless) Chrome through the full exam journey.
// The microphone and text-to-speech are replaced by stubs so the test is repeatable:
// window.__speak("...") delivers a "recognised" utterance; window.__said records what the app spoke.
//
// Usage:  node tests/browser/e2e.mjs [--chrome "C:/path/to/chrome.exe"] [--shots ./shots]
// Starts its own server on a temporary database. Not part of `npm test` because it needs Chrome.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { openDatabase } from '../../server/db.js';
import { createApp } from '../../server/app.js';

const args = process.argv.slice(2);
const argVal = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const CHROME =
  argVal('--chrome') ||
  process.env.CHROME_PATH ||
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => fs.existsSync(p));
const SHOTS = argVal('--shots');
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Temporary database + Chrome profile live inside the project (not the system temp drive, which may be
// small), and leftovers from earlier runs are cleared first – Chrome on Windows can hold files open.
const tmpRoot = path.resolve('.e2e-tmp');
try {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
} catch {
  /* still locked from a previous run – a new subfolder is used below */
}
fs.mkdirSync(tmpRoot, { recursive: true });
const tmp = fs.mkdtempSync(path.join(tmpRoot, 'run-'));
const db = openDatabase(path.join(tmp, 'data'));
const { app } = createApp(db, { root: path.resolve('.'), sessionSecret: null, sessionMaxAgeMs: 3600e3, trustProxy: '', wisprApiKey: '', wisprApiUrl: '', seedDemo: true, requireRegisteredStudent: false });
const server = await new Promise((r) => {
  const s = app.listen(0, () => r(s));
});
const BASE = `http://localhost:${server.address().port}`;

const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${path.join(tmp, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });

let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  try {
    wsUrl = (await (await fetch('http://127.0.0.1:9333/json/version')).json()).webSocketDebuggerUrl;
  } catch {
    await sleep(200);
  }
}
assert.ok(wsUrl, 'Chrome did not start');

// ---------- minimal CDP client ----------
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let nextId = 1;
const pending = new Map();
const listeners = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(m.error.message)) : resolve(m.result);
  } else if (m.method) listeners.forEach((fn) => fn(m));
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

const errors = [];
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const page = (method, params) => send(method, params, sessionId);
listeners.push((m) => {
  if (m.sessionId !== sessionId) return;
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/fonts\.g/.test(m.params.entry.url || '')) {
    // 4xx responses we trigger on purpose are fine; real script errors are not.
    if (!/status of 4\d\d/.test(m.params.entry.text)) errors.push(m.params.entry.text);
  }
});
await page('Runtime.enable');
await page('Page.enable');
await page('Log.enable');

const FAKE_SPEECH = `
  // Headless Chrome cannot enter full screen from a script: proctoring is off, except on pages opened with proctortest.
  try { if (location.search.includes('proctortest')) localStorage.removeItem('pe_test_no_proctor'); else localStorage.setItem('pe_test_no_proctor', '1'); } catch (e) {}
  (() => {
    const real = navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices) : null;
    if (!navigator.mediaDevices) return;
    navigator.mediaDevices.getUserMedia = async (c) => {
      if (!c || !c.video || !localStorage.getItem('pe_test_camera')) return real ? real(c) : Promise.reject(new Error('no camera'));
      const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
      const g = cv.getContext('2d'); const img = new Image(); let shown = '';
      const draw = () => { const src = localStorage.getItem('pe_test_camera'); if (src && src !== shown) { shown = src; img.src = src; } g.fillStyle = '#556'; g.fillRect(0, 0, 640, 480); if (img.complete && img.naturalWidth) { const k = Math.min(640 / img.naturalWidth, 480 / img.naturalHeight); const w = img.naturalWidth * k, h = img.naturalHeight * k; g.drawImage(img, (640 - w) / 2, (480 - h) / 2, w, h); } };
      setInterval(draw, 100); draw();
      return cv.captureStream(10);
    };
  })();
  window.__said = [];
  window.__recs = [];
  class FakeRec {
    constructor() { window.__recs.push(this); window.__rec = this; }
    start() { this.running = true; setTimeout(() => this.onstart && this.onstart(), 5); }
    stop() { if (!this.running) return; this.running = false; setTimeout(() => this.onend && this.onend(), 5); }
    abort() { this.stop(); }
  }
  window.webkitSpeechRecognition = FakeRec;
  window.SpeechRecognition = FakeRec;
  window.__speak = (text) => {
    const r = [...window.__recs].reverse().find((x) => x.running);
    if (!r) throw new Error('recognition is not running');
    const res = [{ transcript: text, confidence: 0.9 }];
    res.isFinal = true;
    r.onresult({ resultIndex: 0, results: [res] });
  };
  // Deliver a final result recognised in a given language (to the newest recogniser in that language,
  // even if it was just stopped – Chrome also delivers pending words after stop()).
  window.__finalIn = (lang, text) => {
    const r = [...window.__recs].reverse().find((x) => x.lang === lang);
    if (!r) throw new Error('no recogniser for ' + lang);
    const res = [{ transcript: text, confidence: 0.9 }];
    res.isFinal = true;
    r.onresult({ resultIndex: 0, results: [res] });
  };
  // Text Chrome shows while the student is still talking (not final yet).
  window.__interim = (text) => {
    const r = [...window.__recs].reverse().find((x) => x.running);
    if (!r) throw new Error('recognition is not running');
    const res = [{ transcript: text, confidence: 0.5 }];
    res.isFinal = false;
    r.onresult({ resultIndex: 0, results: [res] });
  };
  const voices = [
    { name: 'Google English India', lang: 'en-IN', localService: true },
    { name: 'Google Tamil', lang: 'ta-IN', localService: true },
    { name: 'Google Hindi', lang: 'hi-IN', localService: true },
  ];
  // localStorage.pe_test_no_ta simulates a laptop without a Tamil voice.
  speechSynthesis.getVoices = () => (localStorage.getItem('pe_test_no_ta') ? voices.filter((v) => v.lang !== 'ta-IN') : voices);
  speechSynthesis.speak = (u) => {
    window.__said.push(u.text);
    const words = [...u.text.matchAll(/\\S+/g)];
    const ms = window.__slowSpeech ? 250 : 2; // window.__slowSpeech: a voice that takes seconds, like a real one
    words.forEach((w, i) => setTimeout(() => u.onboundary && u.onboundary({ name: 'word', charIndex: w.index }), i * ms));
    setTimeout(() => u.onend && u.onend({}), 15 + words.length * ms);
  };
  speechSynthesis.cancel = () => {};
`;
await page('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_SPEECH });

async function evaluate(expr) {
  const r = await page('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`${expr}\n→ ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
}
async function waitFor(expr, label, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      if (await evaluate(expr)) return;
    } catch {
      /* page navigating */
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for: ${label || expr}`);
}
async function go(url) {
  await page('Page.navigate', { url: BASE + url });
  await waitFor('document.readyState === "complete"', `load ${url}`);
}
async function shot(name, { width = 412, height = 915, mobile = true } = {}) {
  if (!SHOTS) return;
  await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  await sleep(350);
  const { data } = await page('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}
const desktop = () => page('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
const phone = () => page('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 1, mobile: true });
const said = () => evaluate('window.__said.join(" | ")');
const answer = () => evaluate('document.querySelector("#answer").value');
const notSpeaking = 'document.querySelector("#listen-state").dataset.state !== "speaking"';
async function speak(text) {
  await waitFor(notSpeaking, 'app finished speaking');
  await waitFor('window.__recs.some((r) => r.running)', 'recognition running');
  await evaluate(`window.__speak(${JSON.stringify(text)})`);
  await sleep(120);
  await waitFor(notSpeaking, 'app finished speaking');
}
/** Speak while the microphone is listening in a specific language (it switches between English and the student's). */
async function speakIn(lang, text) {
  await waitFor(notSpeaking, 'app finished speaking');
  await waitFor(`window.__recs.some((r) => r.running && r.lang === '${lang}')`, `listening in ${lang}`);
  await evaluate(`window.__finalIn('${lang}', ${JSON.stringify(text)})`);
  await sleep(120);
  await waitFor(notSpeaking, 'app finished speaking');
}
const listeningIn = (lang) => waitFor(`window.__recs.some((r) => r.running && r.lang === '${lang}')`, `listening in ${lang}`);
const step = (t) => console.log(`  ✓ ${t}`);

try {
  // ---------- landing & login ----------
  await desktop();
  await go('/');
  await shot('01-landing-desktop', { width: 1280, height: 860, mobile: false });
  await shot('01-landing-phone');
  // No API key on this server: red banner says it runs with basic features; × closes it.
  await waitFor('document.querySelector(".key-banner")', 'no-key banner shown');
  assert.match(await evaluate('document.querySelector(".key-banner").textContent'), /No API key set – running with basic features/);
  await shot('00-no-key-banner', { width: 1280, height: 860, mobile: false });
  await evaluate(`document.querySelector('.key-banner-close').click()`);
  assert.equal(await evaluate('!!document.querySelector(".key-banner")'), false, 'closed with ×');
  step('no API key: red "basic features" banner, closable');
  // Only two choices: Student and Helper (the helper is also the teacher). No separate staff login link.
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".role-btn")].map((b) => b.dataset.role)'), ['student', 'helper']);
  assert.equal(await evaluate('!!document.querySelector("#staff-link")'), false, 'no Staff login link');
  await shot('01a-start-page', { width: 1280, height: 860, mobile: false });
  step('start page: Student and Helper only; the helper logs in from the Helper card');
  // Start page tour: "Who are you?" → a tour for that role.
  await evaluate(`document.querySelector('.role-btn[data-role=student]').click()`);
  await waitFor('!document.querySelector("#tour-view").hidden', 'student tour');
  assert.equal(await evaluate('document.querySelector("#tour-progress").textContent'), 'Step 1 of 6');
  // Voice: "Hey" + natural words move through the student tour; speech without "Hey" is ignored.
  const tourSay = async (t) => {
    await waitFor('window.__recs.some((r) => r.running)', 'tour listening');
    await evaluate(`window.__speak(${JSON.stringify(t)})`);
  };
  const progress = (n) => waitFor(`document.querySelector("#tour-progress").textContent === "Step ${n} of 6"`, `tour step ${n}`);
  // The tour's own voice coming back through the microphone ("… Hey, next. Hey, back. Or: Hey, skip.") is ignored:
  // it arrives just after the tour has read those words.
  await sleep(500);
  await tourSay('Hey, next. Hey, back. Or: Hey, skip.');
  await sleep(400);
  assert.equal(await evaluate('document.querySelector("#tour-progress").textContent'), 'Step 1 of 6', 'own voice ignored');
  await tourSay('hey next please');
  await progress(2);
  await tourSay('hey go back');
  await progress(1);
  await tourSay('the next one is nice'); // no "Hey": not a command
  await sleep(400);
  assert.equal(await evaluate('document.querySelector("#tour-progress").textContent'), 'Step 1 of 6');
  await tourSay('hey skip the tour');
  await progress(6);
  await tourSay('hey back');
  await progress(5);
  await evaluate(`document.querySelector('#tour-back').click()`);
  await evaluate(`document.querySelector('#tour-back').click()`);
  await evaluate(`document.querySelector('#tour-back').click()`);
  await evaluate(`document.querySelector('#tour-back').click()`);
  await progress(1);
  // "Hey, skip" while the tour is still reading a step aloud (the microphone stays on).
  await evaluate('window.__slowSpeech = true');
  await evaluate(`document.querySelector('#tour-next').click()`);
  await progress(2);
  await tourSay('hey skip');
  await progress(6);
  await evaluate('window.__slowSpeech = false');
  for (let i = 0; i < 5; i++) await evaluate(`document.querySelector('#tour-back').click()`);
  await progress(1);
  step('student tour by voice: "Hey, next please" / "Hey, go back" / "Hey, skip the tour"; "Hey, skip" works while the tour is reading; its own voice is ignored');
  await evaluate(`document.querySelector('#tour-next').click()`);
  assert.equal(await evaluate('document.querySelector("#tour-title").textContent'), 'Listen to the question');
  await evaluate(`document.querySelector('#tour-skip').click()`);
  await waitFor('!document.querySelector("#join-form").hidden', 'last step: join the exam');
  assert.equal(await evaluate('document.activeElement.id'), 'code', 'focus goes to the exam code');
  // Say the code: it is filled in and read back; "Hey, open" then tries to open the exam.
  await tourSay('my code is Q N seven J K two');
  await waitFor('document.querySelector("#code").value === "QN7JK2"', 'spoken code filled in');
  assert.match(await evaluate('document.querySelector("#code-heard").textContent'), /QN7JK2/);
  await tourSay('hello there how are you'); // not a code: asked to say it again, code kept
  await waitFor('/not a 6-character code/.test(document.querySelector("#code-heard").textContent)', 'asked again');
  assert.equal(await evaluate('document.querySelector("#code").value'), 'QN7JK2');
  await tourSay('hey open');
  await waitFor('!document.querySelector("#join-error").hidden', 'unknown code: error shown');
  assert.equal(await evaluate('location.pathname'), '/');
  await evaluate(`document.querySelector('#code').value = ''; document.querySelector('#code-heard').hidden = true; document.querySelector('#join-error').hidden = true`);
  step('join by voice: the code is said, read back letter by letter, then "Hey, open"');
  await shot('01b-tour-student-join');
  // Teachers and helpers: log in, then a guided tour on the real page.
  const switchLinks = await evaluate(`[...document.querySelectorAll('#tour-switch a')].map((a) => a.getAttribute('href'))`);
  assert.deepEqual(switchLinks, ['/login.html?next=%2Fdashboard.html%3Ftour%3D1']);
  step('start page: who are you → spoken student tour; helper → login + guided tour');
  await phone();
  await go('/login.html');
  await waitFor('!document.querySelector("#demo-hint").hidden', 'demo hint');
  await evaluate(`document.querySelector('#username').value='helper'; document.querySelector('#password').value='wrong'; document.querySelector('#login-form').requestSubmit()`);
  await waitFor('!document.querySelector("#login-error").hidden', 'login error shown');
  assert.match(await evaluate('document.querySelector("#login-error").textContent'), /Incorrect/);
  step('invalid login shows an error');
  await evaluate(`document.querySelector('#password').value='demo1234'; document.querySelector('#login-form').requestSubmit()`);
  await waitFor('location.pathname === "/dashboard.html"', 'dashboard after login');
  step('valid login opens the dashboard');
  // Guided tour (spotlight + card) from the "Take the tour" button.
  await waitFor('document.querySelector("#tour-btn")', 'tour button');
  await evaluate(`document.querySelector('#tour-btn').click()`);
  await waitFor('document.querySelector(".cm-tip .cm-title")?.textContent === "Add a student"', 'guided tour step 1');
  assert.equal(await evaluate('document.querySelector(".cm-count").textContent'), '1 of 6');
  await waitFor('document.activeElement.classList.contains("cm-next")', 'focus on Continue');
  await evaluate(`document.querySelector('.cm-next').click()`);
  await waitFor('document.querySelector(".cm-title").textContent === "The room at a glance"');
  await shot('03b-guided-tour', { width: 1280, height: 860, mobile: false });
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await waitFor('!document.querySelector(".cm-tip")', 'Esc ends the tour');
  step('helper: guided tour spotlights the exam room (Continue / Esc)');

  // ---------- setup: visual profile, English ----------
  await go('/setup.html');
  await waitFor('document.querySelector("#paper").value !== ""', 'papers loaded');
  await shot('02-setup-phone', { width: 412, height: 1500 });
  await evaluate(`
    document.querySelector('#student').value = 'Roll 101';
    document.querySelector('input[value=visual]').click();
    document.querySelector('#paper').value = [...document.querySelector('#paper').options].find(o => o.text.startsWith('Science')).value;
    document.querySelector('#paper').dispatchEvent(new Event('change'));
    document.querySelector('#language').value = 'en-IN';
    document.querySelector('#extra').value = '10';
    document.querySelector('#setup-form').requestSubmit();`);
  await waitFor('!document.querySelector("#created").hidden', 'session created');
  const code1 = await evaluate('document.querySelector("#created-code").textContent');
  assert.match(code1, /^[A-Z0-9]{6}$/);
  assert.equal(await evaluate('[...document.querySelectorAll("input[name=profile]")].filter((i) => !i.disabled).length'), 5, 'all five conditions can be chosen');
  step(`session created (join code ${code1}); all five conditions available`);
  await shot('03-created-phone');
  await evaluate(`document.querySelector('#start-here').click()`);
  await waitFor('location.pathname === "/exam.html"', 'exam page');
  await waitFor('!document.querySelector("#begin-overlay").hidden', 'begin overlay');
  await shot('04-exam-begin-visual');
  await evaluate(`document.querySelector('#begin-btn').click()`);
  await waitFor(`window.__said.join(' ').includes('What is photosynthesis')`, 'question read aloud automatically (visual profile)');
  assert.ok(await evaluate('document.body.classList.contains("f-big-speak") && document.body.classList.contains("f-high-contrast")'));
  assert.equal(await evaluate('document.querySelector("#opt-contrast")'), null);
  assert.equal(await evaluate('document.querySelector("#answer").readOnly'), true);
  // Command mode by default: listening for "Hey" without tapping (not only for hands-free students).
  await waitFor('document.querySelector("#listen-state").dataset.state === "listening"', 'listening for "Hey" without a tap');
  assert.equal(await evaluate('document.querySelector("#listen-text").textContent'), 'Listening for "Hey"');
  step('visual profile: big speak button, high contrast applied automatically, question auto-read');

  // ---------- dictation & voice editing ----------
  await waitFor(notSpeaking);
  await evaluate(`document.querySelector('#speak-btn').click()`);
  await waitFor('document.querySelector("#listen-state").dataset.state === "dictating"', 'dictating');
  await speak('plants make food using sunlight');
  assert.equal(await answer(), 'plants make food using sunlight');
  step('dictation appears in the answer box word for word');
  await speak('Hey delete last word');
  assert.equal(await answer(), 'plants make food using');
  assert.match(await said(), /Deleted the word sunlight/);
  await speak('and water Hey replace food with energy');
  assert.equal(await answer(), 'plants make energy using and water');
  await speak('Hey undo');
  assert.equal(await answer(), 'plants make food using and water');
  await speak('Hey new paragraph');
  await speak('this sentence will be removed');
  assert.equal(await answer(), 'plants make food using and water\n\nthis sentence will be removed');
  await speak('Hey delete last sentence');
  assert.equal(await answer(), 'plants make food using and water\n\n'); // paragraph break kept for re-dictation
  await speak('roots absorb water');
  await speak('Hey full stop');
  assert.equal(await answer(), 'plants make food using and water\n\nroots absorb water.');
  step('voice edits: delete word, replace, undo, new paragraph, delete sentence, full stop');
  await evaluate('window.__said.length = 0');
  await speak('Hey read my answer');
  assert.match(await said(), /Your answer to question 1: \| plants make food using and water\s+roots absorb water\./);
  await speak('Hey how much time is left');
  assert.match(await said(), /minutes/);
  await speak('Hey sing a song');
  assert.match(await said(), /did not understand/);
  assert.equal(await answer(), 'plants make food using and water\n\nroots absorb water.', 'unknown command not written into the answer');
  step('read-back, time left, unknown commands never enter the answer');
  await waitFor('document.querySelector("#save-state").textContent === "Saved"', 'answer saved to server');
  await shot('05-exam-visual-answer');

  await speak('Hey next question');
  await waitFor('document.querySelector("#q-count").textContent === "Question 2 of 4"', 'question 2');
  assert.equal(await answer(), '');
  await speak('solid liquid and gas');
  await speak('Hey read question one');
  await waitFor('document.querySelector("#q-count").textContent === "Question 1 of 4"', 'back to question 1');
  assert.equal(await answer(), 'plants make food using and water\n\nroots absorb water.');
  await speak('Hey read question nine');
  assert.match(await said(), /There is no question 9/);
  step('navigation by voice keeps each answer with its question');

  await speak('Hey help');
  await waitFor('document.querySelector("#help-btn").textContent.includes("Helper called")', 'help called');
  step('"Hey, help" calls the helper');

  // Simulated refresh: answers and timer come back from the server.
  const timerBefore = await evaluate('document.querySelector("#timer").textContent');
  await evaluate('location.reload()');
  await sleep(300);
  await waitFor('document.readyState === "complete" && document.querySelector("#loading-overlay").hidden', 'reloaded');
  assert.equal(await answer(), 'plants make food using and water\n\nroots absorb water.');
  const timerAfter = await evaluate('document.querySelector("#timer").textContent');
  assert.ok(timerAfter <= timerBefore && timerAfter >= '39:00', `timer kept running (${timerBefore} → ${timerAfter})`);
  step(`refresh recovery: answers kept, timer continued (${timerBefore} → ${timerAfter})`);
  const examUrl = await evaluate('location.href');

  // ---------- helper dashboard sees the alert ----------
  await desktop();
  await go('/dashboard.html');
  await waitFor('!document.querySelector("#help-banner").hidden', 'help banner on dashboard');
  assert.match(await evaluate('document.querySelector("#help-banner").textContent'), /Roll 101 needs help/);
  await shot('06-dashboard-help', { width: 1280, height: 860, mobile: false });
  await evaluate(`[...document.querySelectorAll('#help-banner button')][0].click()`);
  await waitFor('document.querySelector("#help-banner").hidden', 'help acknowledged');
  step('dashboard shows the help alert; helper acknowledges it');

  // ---------- submit by voice ----------
  await phone();
  await page('Page.navigate', { url: examUrl });
  await waitFor('document.readyState === "complete" && !document.querySelector("#begin-overlay").hidden', 'exam again');
  await evaluate(`document.querySelector('#begin-btn').click()`);
  await waitFor(`document.querySelector("#help-btn").textContent.includes("coming")`, 'student sees helper is coming');
  await waitFor(notSpeaking);
  await evaluate(`document.querySelector('#cmd-btn').click()`);
  await speak('submit'); // command button: no wake word needed
  await waitFor('document.querySelector("#submit-dialog").open', 'submit confirmation dialog');
  assert.match(await said(), /answered 2 of 4/);
  await shot('07-exam-submit-confirm');
  const qBefore = await evaluate('document.querySelector("#q-count").textContent');
  await speak('Hey go back'); // the dialog's "Go back" button, by voice
  await waitFor('!document.querySelector("#submit-dialog").open', 'cancelled with "go back"');
  assert.equal(await evaluate('document.querySelector("#q-count").textContent'), qBefore, '"go back" closes the dialog, not the question');
  await evaluate(`document.querySelector('#cmd-btn').click()`);
  await speak('submit');
  await waitFor('document.querySelector("#submit-dialog").open');
  await speak('Hey submit'); // saying "submit" again = "Yes, submit"
  await waitFor('!document.querySelector("#done-overlay").hidden', 'done screen');
  step('submit needs confirmation; "Hey, go back" returns; "Hey, submit" again submits');
  await shot('08-exam-done');

  // ---------- answer sheet ----------
  await evaluate(`document.querySelector('#sheet-link').click()`);
  await waitFor('location.pathname === "/sheet.html" && !document.querySelector("#sheet").hidden', 'answer sheet');
  const sheetText = await evaluate('document.querySelector("#sheet").innerText');
  assert.match(sheetText, /plants make food using and water\s+roots absorb water\./);
  assert.match(sheetText, /solid liquid and gas/);
  assert.match(sheetText, /Roll 101/);
  assert.match(sheetText, /1 help requests/);
  await shot('09-sheet', { width: 900, height: 1300, mobile: false });
  // The student reads it; downloading / printing is for the admin only.
  assert.equal(await evaluate('document.querySelector("#print").hidden && document.body.classList.contains("no-download")'), true, 'student: no download or print');
  step('answer sheet shows the exact answers to the student (read only: no download or print)');

  // ---------- Tamil + dyslexia: English app text, Tamil questions and answers, English commands ----------
  await phone();
  await go('/setup.html');
  await waitFor('document.querySelector("#paper").value !== ""');
  await evaluate(`
    document.querySelector('#student').value = 'Roll 202';
    document.querySelector('input[value=dyslexia]').click();
    document.querySelector('#language').value = 'ta-IN';
    document.querySelector('#language').dispatchEvent(new Event('change'));`);
  // Only Tamil papers are offered once Tamil is chosen.
  const tamilOptions = await evaluate('[...document.querySelector("#paper").options].map((o) => o.text)');
  assert.ok(tamilOptions.length >= 1 && tamilOptions.every((t) => t.includes('அறிவியல்')), `only Tamil papers: ${tamilOptions}`);
  step('setup: choosing Tamil shows only Tamil question papers');
  await evaluate(`document.querySelector('button[value=practice]').click();`);
  await waitFor('document.querySelector("#created-title").textContent === "Practice session ready"', 'practice session created');
  await evaluate(`document.querySelector('#start-here').click()`);
  await waitFor('location.pathname === "/exam.html" && !document.querySelector("#begin-overlay").hidden');
  await evaluate(`document.querySelector('#begin-btn').click()`);
  await waitFor(`window.__said.join(' ').includes('Exam started')`, 'English welcome');
  // App text in English; the question itself is Tamil.
  assert.equal(await evaluate('document.querySelector("#answer-label").textContent'), 'Your answer');
  assert.equal(await evaluate('document.querySelector("#q-count").textContent'), 'Question 1 of 4');
  assert.match(await evaluate('document.querySelector("#q-text").textContent'), /ஒளிச்சேர்க்கை/);
  assert.equal(await evaluate('document.querySelector("#cmd-btn").textContent'), 'Say a command');
  assert.match(await evaluate('document.querySelector("[data-action=readQuestion]").textContent'), /Read question/);
  // Spoken guidance is English too.
  assert.ok(!(await evaluate(`window.__said.some((x) => /[\u0B80-\u0BFF]/.test(x))`)), 'guidance is not Tamil');
  step('Tamil exam: app text and guidance in English, question paper in Tamil');
  assert.ok(await evaluate('document.body.classList.contains("f-dyslexia")'));
  assert.equal(await evaluate('document.querySelector("#answer").readOnly'), false);
  assert.ok(!(await said()).includes('ஒளிச்சேர்க்கை என்றால்'), 'dyslexia: question not auto-read');
  await waitFor(notSpeaking);
  await evaluate(`document.querySelector('[data-action=readQuestion]').click()`);
  await waitFor('document.querySelectorAll("#q-text .w").length > 3', 'word spans');
  await waitFor(`window.__said.join(' ').includes('ஒளிச்சேர்க்கை என்றால்')`, 'Tamil question read on tap');
  // Writing: the microphone listens in Tamil.
  await evaluate(`document.querySelector('#speak-btn').click()`);
  await speakIn('ta-IN', 'தலைநகரம் டெல்லி ஆகும்');
  assert.equal(await answer(), 'தலைநகரம் டெல்லி ஆகும்');
  // English command, written by the Tamil recogniser in Tamil script.
  await speakIn('ta-IN', 'ஹே டிலீட் லாஸ்ட் வேர்ட்');
  assert.equal(await answer(), 'தலைநகரம் டெல்லி');
  step('Tamil answer by voice; "Hey, delete last word" understood even when written in Tamil script');
  // Not understood in Tamil script → the microphone switches to English for the command; nothing is written.
  await speakIn('ta-IN', 'ஹே ப்ளா ப்ளா');
  await waitFor(`window.__said.join(' ').includes('Say the command in English')`, 'asked for the command in English');
  assert.equal(await answer(), 'தலைநகரம் டெல்லி', 'unrecognised command words are not written');
  await speakIn('en-IN', 'next question');
  await waitFor('document.querySelector("#q-count").textContent === "Question 2 of 4"', 'next question via English fallback');
  await waitFor(`window.__said.join(' ').includes('பொருளின் மூன்று நிலைகளை')`, 'Tamil question 2 read');
  step('"Hey" + command not caught → mic switches to English, command works, answer untouched');
  // Read-back of a mixed answer: each part in its own voice.
  await evaluate(`const a = document.querySelector('#answer'); a.value = 'திடம் திரவம் gas'; a.dispatchEvent(new Event('input'))`);
  await waitFor(`document.querySelector("#save-state").textContent === "Saved"`, 'typed answer saved', 5000);
  await evaluate('window.__said.length = 0');
  await evaluate(`document.querySelector('[data-action=readAnswer]').click()`);
  await waitFor(`window.__said.includes('gas')`, 'English word read separately');
  assert.ok(await evaluate(`window.__said.some((s) => s.includes('திடம் திரவம்'))`));
  await shot('10-exam-dyslexia-tamil');
  step('dyslexia: touch editing saves; mixed Tamil/English answer read back part by part');

  // ---------- Motor: hands-free, Hindi exam, English commands ----------
  await go('/setup.html');
  await waitFor('document.querySelector("#paper").value !== ""');
  await evaluate(`
    document.querySelector('#student').value = 'Roll 303';
    document.querySelector('input[value=motor]').click();
    document.querySelector('#language').value = 'hi-IN';
    document.querySelector('#language').dispatchEvent(new Event('change'));
    document.querySelector('#setup-form').requestSubmit();`);
  await waitFor('!document.querySelector("#created").hidden');
  await evaluate(`document.querySelector('#start-here').click()`);
  await waitFor('location.pathname === "/exam.html" && !document.querySelector("#begin-overlay").hidden');
  // Begin by voice, no tap: the page was opened by the helper's click, so sound is allowed.
  await waitFor('!document.querySelector("#begin-voice").hidden', '"Hey, begin" offered');
  await waitFor(`window.__said.join(' ').includes('Say Hey, begin')`, 'begin prompt spoken (English)');
  await listeningIn('en-IN');
  await evaluate(`window.__finalIn('en-IN', 'hey begin')`);
  await waitFor('document.querySelector("#begin-overlay").hidden', 'exam begun by voice');
  step('"Hey, begin" starts the exam without a tap');
  await waitFor('document.querySelector("#listen-state").dataset.state === "listening"', 'hands-free listening without tapping');
  assert.equal(await evaluate('document.querySelector("#listen-text").textContent'), 'Listening for "Hey"');
  assert.ok(await evaluate('document.body.classList.contains("f-large-buttons") && document.body.classList.contains("f-hands-free")'));
  // Not writing: the microphone listens in English for commands; other speech is not written.
  await speakIn('en-IN', 'some words');
  assert.equal(await answer(), '', 'speech without "start" is not written in hands-free mode');
  await speakIn('en-IN', 'hey start');
  await waitFor('document.querySelector("#listen-state").dataset.state === "dictating"');
  // Writing: the microphone switches to Hindi.
  await speakIn('hi-IN', 'पौधे सूरज की रोशनी से भोजन बनाते हैं');
  await speakIn('hi-IN', 'हे स्टॉप'); // "Hey, stop" as the Hindi recogniser writes it
  assert.equal(await answer(), 'पौधे सूरज की रोशनी से भोजन बनाते हैं');
  await waitFor('document.querySelector("#listen-state").dataset.state === "listening"', 'still listening for the wake word');
  await listeningIn('en-IN');
  await shot('11-exam-motor-contrast');
  step('motor: hands-free; English commands while idle, Hindi answer while writing, "हे स्टॉप" stops');

  // Instant stop: acted on while the student is still speaking; the final text is not applied twice.
  await evaluate(`document.querySelector('[data-action=nextQuestion]').click()`);
  await waitFor('document.querySelector("#q-count").textContent === "Question 2 of 4"');
  await speakIn('en-IN', 'hey start');
  await speakIn('hi-IN', 'ठोस द्रव गैस');
  await evaluate(`window.__interim('और प्लाज़्मा हे स्टॉप')`);
  await waitFor('document.querySelector("#listen-state").dataset.state !== "dictating"', 'stop acted on from interim text', 1500);
  assert.equal(await answer(), 'ठोस द्रव गैस', 'interim text is never written');
  await evaluate(`window.__finalIn('hi-IN', 'और प्लाज़्मा हे स्टॉप')`);
  await sleep(150);
  assert.equal(await answer(), 'ठोस द्रव गैस और प्लाज़्मा', 'words before "stop" are kept, command not repeated');
  step('"Hey, stop" responds instantly (before the pause), no double action');

  // ---------- Device without a Tamil voice ----------
  await evaluate(`localStorage.setItem('pe_test_no_ta', '1')`);
  await go('/setup.html');
  await waitFor('document.querySelector("#paper").value !== ""');
  await evaluate(`
    document.querySelector('#student').value = 'Roll 404';
    document.querySelector('input[value=visual]').click();
    document.querySelector('#language').value = 'ta-IN';
    document.querySelector('#language').dispatchEvent(new Event('change'));
    document.querySelector('#setup-form').requestSubmit();`);
  await waitFor('!document.querySelector("#created").hidden');
  await evaluate(`document.querySelector('#start-here').click()`);
  await waitFor('location.pathname === "/exam.html" && !document.querySelector("#begin-overlay").hidden');
  await evaluate(`document.querySelector('#begin-btn').click()`);
  await waitFor(`window.__said.join(' ').includes('Exam started')`, 'English guidance when no Tamil voice');
  await waitFor(`window.__said.join(' ').includes('no voice for reading this language')`, 'student told the Tamil question cannot be read');
  const banner = await evaluate('document.querySelector("#banner").textContent');
  assert.match(banner, /no Tamil .*voice/);
  assert.match(banner, /still works/);
  assert.match(banner, /Windows|Android|Mac|system settings/);
  assert.ok(!(await evaluate(`window.__said.some((s) => /[\\u0B80-\\u0BFF]/.test(s))`)), 'never tries to speak Tamil without a Tamil voice');
  await waitFor(notSpeaking);
  await evaluate(`document.querySelector('#speak-btn').click()`);
  await speakIn('ta-IN', 'ஒளிச்சேர்க்கை முக்கியம்');
  await speakIn('ta-IN', 'ஹே டிலீட் லாஸ்ட் வேர்ட்');
  assert.equal(await answer(), 'ஒளிச்சேர்க்கை');
  await evaluate(`localStorage.removeItem('pe_test_no_ta')`);
  step('no Tamil voice: English guidance + device-specific help; Tamil answers and commands still work');

  // ---------- remove a student with the × button (running exam: ended first, after confirmation) ----------
  await desktop();
  await go('/dashboard.html');
  await waitFor('document.querySelector(\'[aria-label="Remove Roll 404"]\')', 'remove button on card');
  await shot('13-dashboard-remove', { width: 1280, height: 860, mobile: false });
  await evaluate(`document.querySelector('[aria-label="Remove Roll 404"]').click()`);
  await waitFor('document.querySelector("#confirm-dialog").open', 'confirm dialog');
  assert.match(await evaluate('document.querySelector("#confirm-text").textContent'), /still taking the exam/);
  await evaluate(`document.querySelector('#confirm-ok').click()`);
  await waitFor('!document.querySelector(\'[aria-label="Student Roll 404"]\')', 'card removed');
  assert.ok(await evaluate('!!document.querySelector(\'[aria-label="Student Roll 101"]\')'), 'other students untouched');
  step('× removes a student (running exam ended first, after confirmation)');

  // ---------- the two newer conditions: simple mode and hearing ----------
  const mk = async (who, profile, options = {}) => JSON.parse(await evaluate(`(async () => {
    const H = { 'X-PE': '1', 'Content-Type': 'application/json' };
    const papers = (await (await fetch('/api/helper/papers', { headers: H })).json()).papers;
    const paper = papers.find((p) => p.language === 'en-IN');
    const s = (await (await fetch('/api/helper/sessions', { method: 'POST', headers: H, body: JSON.stringify({ studentIdentifier: '${who}', profiles: ['${profile}'], language: 'en-IN', examId: paper.id, durationMin: 30, options: ${JSON.stringify(options)} }) })).json()).session;
    await fetch('/api/helper/sessions/' + s.id + '/start', { method: 'POST', headers: H, body: '{}' });
    const { url } = await (await fetch('/api/helper/sessions/' + s.id + '/open', { method: 'POST', headers: H, body: '{}' })).json();
    return JSON.stringify({ id: s.id, url });
  })()`));
  // Simple mode (intellectual disability): four big picture buttons, extra controls hidden.
  const simple = await mk('Roll 606', 'intellectual');
  await go(simple.url);
  await waitFor('!document.querySelector("#begin-overlay").hidden');
  await evaluate(`document.querySelector('#begin-btn').click()`);
  await waitFor('document.body.classList.contains("f-simple")', 'simple mode on');
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#simple-bar")).display'), 'grid', 'picture buttons shown');
  assert.equal(await evaluate('document.querySelectorAll("#simple-bar .simple-btn").length'), 4);
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".controls")).display'), 'none', 'extra controls hidden');
  await waitFor(`window.__said.join(' ').includes('Say Hey, next, for the next question')`, 'simple spoken instructions');
  await shot('16-simple-mode');
  await evaluate(`document.querySelector('#simple-bar [data-action=nextQuestion]').click()`);
  await waitFor('document.querySelector("#q-count").textContent.startsWith("Question 2")', 'Next picture button works');
  step('simple mode: four picture buttons (Next / Hear again / Help / Finish), simple instructions, extra controls hidden');
  // Hearing: everything the app says appears as captions; beeps flash the screen.
  const hearing = await mk('Roll 707', 'hearing');
  await go(hearing.url);
  await waitFor('!document.querySelector("#begin-overlay").hidden');
  await evaluate(`document.querySelector('#begin-btn').click()`);
  await waitFor('!document.querySelector("#mode-overlay").hidden', 'student chooses: type or speak');
  await shot('17a-hearing-choice');
  // The student can say it instead of clicking.
  await waitFor('window.__recs.some((r) => r.running)', 'choice screen listens');
  await evaluate(`window.__speak('hey speak')`);
  await waitFor('document.querySelector("#mode-overlay").hidden', 'Hey, speak chooses speaking');
  await waitFor('!document.querySelector("#caption-bar").hidden && document.querySelector("#caption-bar").textContent.includes("Exam started")', 'captions show what the app says');
  assert.equal(await evaluate('document.querySelector("#answer").readOnly'), false, 'can type the answer');
  await evaluate(`document.querySelector('#speak-btn').click()`); // starting to write beeps → the screen flashes
  await waitFor('document.querySelector("#screen-flash").classList.contains("on")', 'screen flash instead of a beep');
  await shot('17-hearing-captions');
  step('hearing: captions for everything the app says, screen flash for beeps, typing allowed');
  // Hearing, "Typing": the big answer box comes first and the microphone stays off.
  const typer = await mk('Roll 808', 'hearing');
  await go(typer.url);
  await waitFor('!document.querySelector("#begin-overlay").hidden');
  await evaluate(`document.querySelector('#begin-btn').click()`);
  await waitFor('!document.querySelector("#mode-overlay").hidden', 'choice screen');
  await evaluate(`document.querySelector('#mode-type').click()`);
  await waitFor('document.body.classList.contains("f-typing")', 'typing layout');
  await waitFor('document.activeElement.id === "answer"', 'cursor in the answer box');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".speak-zone")).display'), 'none', 'no speak button');
  await page('Input.insertText', { text: 'Plants make food from sunlight.' });
  await waitFor('document.querySelector("#save-state").textContent === "Saved"', 'typed answer saved', 6000);
  await sleep(1500);
  assert.equal(await evaluate('window.__recs.filter((r) => r.running).length'), 0, 'microphone stays off');
  assert.equal(await evaluate('window.__recs.filter((r) => r.running).length'), 0, 'microphone off while typing');
  await shot('18-hearing-typing');
  // The student can switch to speaking during the exam.
  assert.equal(await evaluate('document.querySelector("#mode-switch").textContent'), '🎤 Speak instead');
  await evaluate(`document.querySelector('#mode-switch').click()`);
  await waitFor('!document.body.classList.contains("f-typing") && window.__recs.some((r) => r.running)', 'switched to speaking: microphone on');
  step('hearing: the student chooses Type or Speak at the start (click, or "Hey, type" / "Hey, speak"), and can switch during the exam');

  // ---------- proctoring: the exam stays in full screen until it is submitted ----------
  const pr = await evaluate(`(async () => {
    const H = { 'X-PE': '1', 'Content-Type': 'application/json' };
    const papers = (await (await fetch('/api/helper/papers', { headers: H })).json()).papers;
    const paper = papers.find((p) => p.language === 'en-IN');
    const s = (await (await fetch('/api/helper/sessions', { method: 'POST', headers: H, body: JSON.stringify({ studentIdentifier: 'Roll 505', profiles: ['dyslexia'], language: 'en-IN', examId: paper.id, durationMin: 30 }) })).json()).session;
    await fetch('/api/helper/sessions/' + s.id + '/start', { method: 'POST', headers: H, body: '{}' });
    const { url } = await (await fetch('/api/helper/sessions/' + s.id + '/open', { method: 'POST', headers: H, body: '{}' })).json();
    return JSON.stringify({ id: s.id, url });
  })()`);
  const { id: prId, url: prUrl } = JSON.parse(pr);
  await go(`${prUrl}&proctortest=1`);
  await waitFor('!document.querySelector("#begin-overlay").hidden', 'proctored exam page');
  await evaluate(`document.querySelector('#begin-btn').click()`); // a script click: no full screen yet
  await waitFor('!document.querySelector("#lock-overlay").hidden', 'lock screen asks to enter full screen', 8000);
  assert.equal(await evaluate('document.querySelector("#lock-title").textContent'), 'Your exam has started');
  assert.match(await evaluate('document.querySelector("#lock-text").textContent'), /Hey, full screen/);
  // "Hey, full screen" is heard on the covered screen. Without a tap the browser refuses, so the student is told.
  await waitFor('window.__recs.some((r) => r.running)', 'still listening while covered', 8000);
  await evaluate(`window.__speak('hey full screen')`);
  await waitFor('document.querySelector("#lock-text").textContent.includes("needs one tap") || document.querySelector("#lock-overlay").hidden', 'voice full screen tried', 8000);
  await waitFor('window.__recs.some((r) => r.running)', 'listening again after the hint', 15000);
  await evaluate(`window.__speak('the answer is photosynthesis')`); // other speech is ignored while covered
  await sleep(300);
  assert.equal(await evaluate('document.querySelector("#answer").value.includes("photosynthesis")'), false, 'nothing written while covered');
  step('student: after the helper starts, the exam asks for full screen – tap, any key, or "Hey, full screen"');
  // A real key press (trusted) returns to full screen.
  for (const type of ['keyDown', 'keyUp']) await page('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await waitFor('document.querySelector("#lock-overlay").hidden && !!document.fullscreenElement', 'back in full screen after a key press', 8000);
  // Leaving full screen covers the exam again and is logged.
  await evaluate('document.exitFullscreen()');
  await waitFor('!document.querySelector("#lock-overlay").hidden', 'leaving full screen covers the exam', 8000);
  assert.match(await evaluate('document.querySelector("#lock-title").textContent'), /Exam paused/);
  await shot('15-proctor-lock');
  // Copy/paste is blocked during the exam.
  assert.equal(await evaluate(`(() => { const e = new Event('paste', { bubbles: true, cancelable: true }); document.dispatchEvent(e); return e.defaultPrevented; })()`), true, 'paste blocked');
  // The helper sees it.
  await go('/dashboard.html');
  await waitFor('[...document.querySelectorAll(".session-card")].some((c) => c.textContent.includes("Roll 505") && c.textContent.includes("Out of full screen"))', 'dashboard shows the student is out of full screen');
  const prLog = await evaluate(`fetch('/api/helper/sessions/${prId}/log', { headers: { 'X-PE': '1' } }).then((r) => r.json()).then((j) => j.log.map((e) => e.event).join(','))`);
  assert.match(prLog, /left_fullscreen/);
  assert.match(prLog, /returned_to_exam/);
  step('proctoring: exam locked to full screen; leaving covers it, is logged and shown to the helper');

  // ---------- face recognition: registered photo vs the live camera ----------
  // Faces are cut from a sample photo that ships with the face engine (used only by this test). The fake
  // camera shows whichever face is in localStorage "pe_test_camera".
  const sample = 'data:image/jpeg;base64,' + fs.readFileSync(path.resolve('node_modules/@vladmandic/face-api/demo/sample1.jpg')).toString('base64');
  const faces = JSON.parse(await evaluate(`(async () => {
    const face = await import('/js/face.js');
    const api = await face.loadFaceEngine();
    const im = new Image(); im.src = ${JSON.stringify(sample)}; await im.decode();
    const all = await api.detectAllFaces(im, new api.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.45 }));
    const boxes = all.map((f) => f.box).sort((a, b) => a.x - b.x);
    const crop = (b, scale) => { const c = document.createElement('canvas'); const pad = b.width * 0.5; c.width = Math.round((b.width + pad * 2) * scale); c.height = Math.round((b.height + pad * 2) * scale); c.getContext('2d').drawImage(im, b.x - pad, b.y - pad, b.width + pad * 2, b.height + pad * 2, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.92); };
    return JSON.stringify({ a: crop(boxes[0], 1), a2: crop(boxes[0], 1.4), b: crop(boxes[1], 1) });
  })()`));
  const photoA = path.join(tmp, 'student-a.jpg');
  fs.writeFileSync(photoA, Buffer.from(faces.a.split(',')[1], 'base64'));
  const camera = (dataUrl) => evaluate(`localStorage.setItem('pe_test_camera', ${JSON.stringify(dataUrl)})`);

  // Register a student in advance: photo, helper, consent.
  await go('/register.html');
  await waitFor('document.querySelector("#helper").options.length > 1', 'register page');
  await evaluate(`document.querySelector('#identifier').value = 'Roll 909';
    document.querySelector('#helper').selectedIndex = 1;`);
  {
    const { root } = await page('DOM.getDocument');
    const { nodeId } = await page('DOM.querySelector', { nodeId: root.nodeId, selector: '#photo-file' });
    await page('DOM.setFileInputFiles', { nodeId, files: [photoA] });
  }
  await waitFor('document.querySelector("#photo-status").textContent.startsWith("✓ Face found")', 'face found in the photo', 30000);
  await evaluate(`document.querySelector('#reg-form').requestSubmit()`);
  await waitFor('!document.querySelector("#reg-error").hidden', 'consent is required');
  await evaluate(`document.querySelector('#consent').click(); document.querySelector('#reg-form').requestSubmit()`);
  await waitFor('document.querySelector("#reg-list").textContent.includes("Roll 909") && document.querySelector("#reg-list").textContent.includes("✓ Registered")', 'student registered');
  await shot('19-register-students', { width: 1280, height: 1000, mobile: false });
  step('students registered in advance: photo (face fingerprint only), helper, parent consent required');

  // Exam day: the camera matches the registered student, then sees someone else.
  const fr = JSON.parse(await evaluate(`(async () => {
    const H = { 'X-PE': '1', 'Content-Type': 'application/json' };
    const papers = (await (await fetch('/api/helper/papers', { headers: H })).json()).papers;
    const s = (await (await fetch('/api/helper/sessions', { method: 'POST', headers: H, body: JSON.stringify({ studentIdentifier: 'Roll 909', profiles: ['dyslexia'], language: 'en-IN', examId: papers.find((p) => p.language === 'en-IN').id, durationMin: 30 }) })).json()).session;
    await fetch('/api/helper/sessions/' + s.id + '/start', { method: 'POST', headers: H, body: '{}' });
    const { url } = await (await fetch('/api/helper/sessions/' + s.id + '/open', { method: 'POST', headers: H, body: '{}' })).json();
    return JSON.stringify({ id: s.id, url });
  })()`));
  // Before the exam opens: someone else in front of the camera is stopped at the face check.
  await camera(faces.b);
  await go(fr.url);
  await waitFor('!document.querySelector("#face-gate").hidden', 'face check before the exam', 30000);
  await waitFor('document.querySelector("#gate-status").textContent.includes("does not match")', 'wrong face: exam does not open', 40000);
  assert.equal(await evaluate('document.querySelector("#begin-overlay").hidden'), true, 'Tap to begin is not shown');
  await shot('19a-face-gate-mismatch');
  await evaluate(`document.querySelector('#gate-pin').value = '0000'; document.querySelector('#gate-helper').requestSubmit()`);
  await waitFor('!document.querySelector("#gate-pin-error").hidden', 'wrong helper PIN refused');
  // The right student sits down and tries again.
  await camera(faces.a2); // the same student, a different picture
  await sleep(1200);
  await evaluate(`document.querySelector('#gate-retry').click()`);
  await waitFor('!document.querySelector("#begin-overlay").hidden && document.querySelector("#face-gate").hidden', 'right face: Tap to begin', 40000);
  step('face check before the exam: a different face cannot open it (check with helper); the registered student gets in');
  await evaluate(`document.querySelector('#begin-btn').click()`);
  const faceLog = () => evaluate(`fetch('/api/helper/sessions/${fr.id}/log', { headers: { 'X-PE': '1' } }).then((r) => r.json()).then((j) => j.log.map((e) => e.event).join(','))`);
  await waitFor('!document.querySelector("#face-watch").hidden', 'camera preview shown', 30000);
  for (let i = 0; i < 100 && !/face_verified/.test(await faceLog()); i++) await sleep(300);
  assert.match(await faceLog(), /face_verified/, 'registered student recognised');
  await camera(faces.b); // someone else sits down
  await sleep(1200);
  await evaluate('window.__faceCheckNow()');
  for (let i = 0; i < 60 && !/face_mismatch/.test(await faceLog()); i++) await sleep(300);
  assert.match(await faceLog(), /face_mismatch/, 'a different person is caught');
  await waitFor('document.querySelector("#face-note").textContent.includes("could not be matched")', 'student is told');
  await shot('20-face-mismatch');
  await go('/dashboard.html');
  await waitFor('[...document.querySelectorAll(".session-card")].some((c) => c.textContent.includes("Roll 909") && c.textContent.includes("Face does not match"))', 'helper sees: face does not match');
  await sleep(7000); // a few dashboard refreshes: warnings must not pile up
  assert.equal(await evaluate('[...document.querySelectorAll("#help-banner .row")].filter((r) => r.textContent.includes("Roll 909")).length'), 1, 'one warning line per student');
  step('exam: live camera matches the registered student; a different person is logged and shown to the helper');

  await evaluate(`localStorage.removeItem('pe_test_camera')`);

  // The helper's exam room is locked to full screen while students are writing.
  await go('/dashboard.html?proctortest=1');
  await waitFor('!document.querySelector("#lock-overlay").hidden', 'exam room asks for full screen while exams run', 10000);
  assert.match(await evaluate('document.querySelector("#lock-title").textContent'), /Exams are running/);
  for (const type of ['keyDown', 'keyUp']) await page('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await waitFor('document.querySelector("#lock-overlay").hidden && !!document.fullscreenElement', 'exam room in full screen', 8000);
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".topbar nav a")).display'), 'none', 'menu hidden while locked');
  await evaluate('document.exitFullscreen()');
  await waitFor('!document.querySelector("#lock-overlay").hidden', 'leaving full screen covers the exam room', 8000);
  await shot('21-helper-room-lock', { width: 1280, height: 900, mobile: false });
  for (const type of ['keyDown', 'keyUp']) await page('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await waitFor('document.querySelector("#lock-overlay").hidden', 'back in the exam room', 8000);
  // End every running exam: the room unlocks by itself.
  await evaluate(`(async () => {
    const H = { 'X-PE': '1', 'Content-Type': 'application/json' };
    const { sessions } = await (await fetch('/api/helper/sessions?scope=all', { headers: H })).json();
    for (const s of sessions.filter((x) => ['active', 'paused', 'ready'].includes(x.status))) await fetch('/api/helper/sessions/' + s.id + '/end', { method: 'POST', headers: H, body: '{}' });
  })()`);
  await waitFor('!document.body.classList.contains("room-locked") && !document.fullscreenElement', 'exam room unlocks when every student is done', 15000);
  const helperLog = await evaluate(`fetch('/api/helper/activity', { headers: { 'X-PE': '1' } }).then((r) => r.json()).then((j) => j.activity.map((a) => a.event).join(','))`);
  for (const e of ['room_locked', 'left_fullscreen', 'returned_to_exam', 'room_unlocked']) assert.ok(helperLog.includes(e), e);
  await evaluate(`localStorage.setItem('pe_test_no_proctor', '1')`);
  step('helper: exam room locked to full screen while students write; exits are logged; unlocks when all have submitted');

  // "Start all": the helper starts every waiting student at the same moment.
  const waitingIds = JSON.parse(await evaluate(`(async () => {
    const H = { 'X-PE': '1', 'Content-Type': 'application/json' };
    const papers = (await (await fetch('/api/helper/papers', { headers: H })).json()).papers;
    const paper = papers.find((p) => p.language === 'en-IN');
    const ids = [];
    for (const who of ['Roll 301', 'Roll 302', 'Roll 303']) {
      const s = (await (await fetch('/api/helper/sessions', { method: 'POST', headers: H, body: JSON.stringify({ studentIdentifier: who, profiles: ['motor'], language: 'en-IN', examId: paper.id, durationMin: 30 }) })).json()).session;
      ids.push(s.id);
    }
    const { url } = await (await fetch('/api/helper/sessions/' + ids[0] + '/open', { method: 'POST', headers: H, body: '{}' })).json();
    return JSON.stringify({ ids, url });
  })()`));
  // Roll 301 is on the "Waiting" screen.
  await go(waitingIds.url);
  await waitFor('!document.querySelector("#begin-overlay").hidden', 'student: tap to begin');
  await evaluate(`document.querySelector('#begin-btn').click()`);
  await waitFor('!document.querySelector("#wait-overlay").hidden', 'student waits for the helper');
  const studentUrl = waitingIds.url;
  await go('/dashboard.html');
  await waitFor('!document.querySelector("#start-all").hidden', 'Start all button shown');
  assert.equal(await evaluate('document.querySelector("#start-all").textContent'), '▶ Start all 3 students');
  await shot('21a-start-all', { width: 1280, height: 900, mobile: false });
  await evaluate(`document.querySelector('#start-all').click()`);
  await waitFor('document.querySelector("#confirm-dialog")?.open', 'confirm start all');
  { const t = await evaluate('document.querySelector("#confirm-text").textContent'); for (const r of ["Roll 301", "Roll 302", "Roll 303"]) assert.ok(t.includes(r), r); }
  await evaluate(`document.querySelector('#confirm-ok').click()`);
  await waitFor('document.querySelector("#start-all").hidden', 'nobody left waiting');
  const starts = JSON.parse(await evaluate(`(async () => {
    const { sessions } = await (await fetch('/api/helper/sessions', { headers: { 'X-PE': '1' } })).json();
    return JSON.stringify(sessions.filter((s) => ${JSON.stringify(waitingIds.ids)}.includes(s.id)).map((s) => s.status));
  })()`));
  assert.deepEqual(starts, ['active', 'active', 'active']);
  // The waiting student's exam opens by itself.
  await go(studentUrl);
  await waitFor('!document.querySelector("#begin-overlay").hidden', 'student page again');
  await evaluate(`document.querySelector('#begin-btn').click()`);
  await waitFor('document.querySelector("#wait-overlay").hidden && document.querySelector("#q-text")?.textContent.length > 0', 'exam running for the student');
  await evaluate(`(async () => {
    const H = { 'X-PE': '1', 'Content-Type': 'application/json' };
    for (const id of ${JSON.stringify(waitingIds.ids)}) await fetch('/api/helper/sessions/' + id + '/end', { method: 'POST', headers: H, body: '{}' });
  })()`);
  step('helper: "Start all" starts every waiting student at the same moment (after confirming who)');

  // ---------- encrypted answer sheets (download: admin only) ----------
  await go('/dashboard.html');
  await waitFor('document.querySelector("#sessions .card")', 'exam room');
  assert.equal(await evaluate('document.querySelector("#encrypt-btn").hidden'), true, 'helper: no download of answer sheets');
  assert.equal(await evaluate(`fetch('/api/helper/sheets', { headers: { 'X-PE': '1' } }).then((r) => r.status)`), 403, 'the server refuses too');
  await evaluate(`fetch('/api/auth/login', { method: 'POST', headers: { 'X-PE': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'demo1234' }) }).then((r) => r.status)`);
  await go('/dashboard.html');
  await waitFor('document.querySelector("#sessions .card") && !document.querySelector("#encrypt-btn").hidden', 'admin: exam room with the download');
  // Catch the download.
  await evaluate(`const make = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return make(b); }; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__blob.arrayBuffer().then((b) => { window.__download = { name: this.download, bytes: Array.from(new Uint8Array(b)) }; }); }`);
  await evaluate(`document.querySelector('#encrypt-btn').click()`);
  await waitFor('document.querySelector("#encrypt-dialog").open && /finished answer sheet/.test(document.querySelector("#encrypt-count").textContent)', 'encrypt dialog counts sheets');
  await evaluate(`document.querySelector('#encrypt-pass').value = 'exam-hall-42'; document.querySelector('#encrypt-pass2').value = 'exam-hall-4'; document.querySelector('#encrypt-send').click()`);
  await waitFor('!document.querySelector("#encrypt-error").hidden && /not the same/.test(document.querySelector("#encrypt-error").textContent)', 'passwords must match');
  await evaluate(`document.querySelector('#encrypt-pass2').value = 'exam-hall-42'; document.querySelector('#encrypt-send').click()`);
  await waitFor('!document.querySelector("#encrypt-done").hidden && window.__download', 'encrypted and downloaded', 15000);
  await shot('21b-encrypt-sheets', { width: 1280, height: 900, mobile: false });
  const dl = JSON.parse(await evaluate('JSON.stringify(window.__download)'));
  assert.match(dl.name, /^answer-sheets-\d{4}-\d{2}-\d{2}\.svsheets$/);
  const sheetsFile = path.join(tmp, dl.name);
  fs.writeFileSync(sheetsFile, Buffer.from(dl.bytes));
  assert.equal(fs.readFileSync(sheetsFile).includes('Roll 301'), false, 'the file is encrypted');
  // The receiver opens it with the password (no login needed).
  await go('/open-sheets.html');
  const openWith = async (pass) => {
    const { root } = await page('DOM.getDocument');
    const { nodeId } = await page('DOM.querySelector', { nodeId: root.nodeId, selector: '#sheets-file' });
    await page('DOM.setFileInputFiles', { nodeId, files: [sheetsFile] });
    await evaluate(`document.querySelector('#sheets-password').value = ${JSON.stringify(pass)}; document.querySelector('#open-form').requestSubmit()`);
  };
  await openWith('wrong-password');
  await waitFor('/Wrong password/.test(document.querySelector("#open-error").textContent)', 'wrong password refused', 15000);
  await openWith('exam-hall-42');
  await waitFor('document.querySelectorAll("#sheets .sheet").length >= 3', 'sheets opened', 15000);
  assert.ok((await evaluate('document.querySelector("#sheets").textContent')).includes('Roll 301'), 'student answer sheet shown');
  await shot('21c-open-sheets', { width: 1280, height: 900, mobile: false });
  step('answer sheets: only the admin downloads them – encrypted with a password in the browser, one file, opened only with the password');

  // ---------- maths mode, map and diagram questions by voice ----------
  const fig = JSON.parse(await evaluate(`(async () => {
    const H = { 'X-PE': '1', 'Content-Type': 'application/json' };
    const c = document.createElement('canvas');
    c.width = 400; c.height = 400;
    const g = c.getContext('2d');
    g.fillStyle = '#cfe8cf'; g.fillRect(0, 0, 400, 400);
    g.fillStyle = '#7fb3d5'; g.beginPath(); g.moveTo(120, 20); g.lineTo(380, 60); g.lineTo(300, 380); g.lineTo(60, 300); g.fill();
    const map = c.toDataURL('image/png');
    // Papers are made by the admin / exam board (helpers only view them); the admin may run the room too.
    await fetch('/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ username: 'admin', password: 'demo1234' }) });
    const paper = (await (await fetch('/api/papers', { method: 'POST', headers: H, body: JSON.stringify({
      title: 'Maths and maps', subject: 'Mathematics', language: 'en-IN', durationMin: 30,
      questions: [
        { text: 'Solve x²-2x-24 = 0 and write the equation.', marks: 2 },
        { text: 'Mark Chennai on the map.', marks: 2, answerKind: 'map', figure: map },
        { text: 'Draw a circuit with a battery and a bulb.', marks: 3, answerKind: 'draw' },
        { text: 'Mark Delhi on the outline map of India.', marks: 1 },
        { text: 'Construct a triangle with sides 6 cm, 5 cm and 4 cm.', marks: 5 },
        { text: 'Draw the graph of y = 2x + 1.', marks: 5 },
      ] }) })).json()).paper;
    await fetch('/api/papers/' + paper.id + '/publish', { method: 'POST', headers: H, body: '{}' });
    const s = (await (await fetch('/api/helper/sessions', { method: 'POST', headers: H, body: JSON.stringify({ studentIdentifier: 'Roll 606', profiles: ['motor'], language: 'en-IN', examId: paper.id, durationMin: 30 }) })).json()).session;
    await fetch('/api/helper/sessions/' + s.id + '/start', { method: 'POST', headers: H, body: '{}' });
    const { url } = await (await fetch('/api/helper/sessions/' + s.id + '/open', { method: 'POST', headers: H, body: '{}' })).json();
    return JSON.stringify({ id: s.id, url });
  })()`));
  await go(fig.url);
  await waitFor('!document.querySelector("#begin-overlay").hidden', 'maths exam page');
  await evaluate(`document.querySelector('#begin-btn').click()`);
  await waitFor('document.querySelector("#q-text")?.textContent === "Solve x²-2x-24 = 0 and write the equation."', 'question 1');
  await speak('hey read question');
  await waitFor('/Solve x squared minus 2 x minus 24 equals 0 and write the equation/.test(window.__said.join(" "))', 'maths question read as words');
  assert.equal(await evaluate('document.querySelector("#maths-chip").hidden'), false, 'Maths paper: maths mode on by itself');
  await speak('hey start');
  await speak('two x square plus five into three equals twenty');
  await waitFor('document.querySelector("#answer").value === "2x² + 5 × 3 = 20"', 'maths words written as symbols');
  await speak('hey stop');
  await speak('hey read my answer');
  await waitFor('window.__said.some((t) => t.includes("2 x squared plus 5 times 3 equals 20"))', 'symbols read back as words');
  step('maths: spoken operators become symbols ("two x square plus five into three equals twenty" → 2x² + 5 × 3 = 20) and are read back as words');

  await speak('hey next question');
  await waitFor('document.querySelector("#q-text").textContent === "Mark Chennai on the map."', 'map question');
  await waitFor('!document.querySelector("#q-figure").hidden && document.querySelector("#q-figure img") && document.querySelectorAll("#q-figure svg line").length >= 18', 'map with the grid');
  assert.equal(await evaluate('document.querySelector("#maths-chip").hidden'), true, 'maths mode is not used on a map');
  await speak('hey mark Chennai at right side of D7');
  await waitFor('/^📍 Chennai — D7 right ⟨/u.test(document.querySelector("#answer").value)', 'Chennai placed at D7 right');
  await waitFor('[...document.querySelectorAll("#q-figure svg text")].some((t) => t.textContent === "Chennai")', 'pin drawn on the map');
  const y1 = await evaluate('document.querySelector("#q-figure svg circle").getAttribute("cy")');
  await speak('hey little up');
  await waitFor(`document.querySelector("#q-figure svg circle").getAttribute("cy") !== "${y1}"`, 'pin moved up a little');
  assert.ok(Number(await evaluate('document.querySelector("#q-figure svg circle").getAttribute("cy")')) < Number(y1), 'moved up');
  await speak('hey read my marks');
  await waitFor('window.__said.some((t) => /1 marked\. Chennai at D7/.test(t))', 'marks read back');
  await shot('22a-map-question', { width: 1280, height: 900, mobile: false });
  step('map: "Hey, mark Chennai at right side of D7" places a pin on the grid; "Hey, little up" moves it; "Hey, read my marks"');

  await speak('hey next question');
  await waitFor('document.querySelector("#q-text").textContent.startsWith("Draw a circuit")', 'drawing question');
  await waitFor('!document.querySelector("#q-figure").hidden && document.querySelector("#q-figure .figure-blank")', 'blank page with the grid');
  for (const c of ['hey add battery at B2', 'hey add bulb at F2', 'hey connect battery to bulb', 'hey label D3 current flows']) await speak(c);
  await waitFor('document.querySelector("#answer").value.split("\\n").length === 4', 'four drawing steps saved');
  assert.match(await answer(), /✏ battery — B2[\s\S]*✏ bulb — F2[\s\S]*✏ line — B2 → F2[\s\S]*🏷 current flows — D3/u);
  await shot('22b-draw-question', { width: 1280, height: 900, mobile: false });
  step('diagram: "Hey, add battery at B2", "Hey, connect battery to bulb", "Hey, label D3 current flows" draw on the grid');

  // A written question about a map, without a picture: the student opens the built-in India map by voice.
  await speak('hey next question');
  await waitFor('document.querySelector("#q-text").textContent.startsWith("Mark Delhi")', 'map-words question');
  await waitFor('!document.querySelector("#figure-help").hidden && document.querySelector("#figure-help").textContent.includes("Hey, India map")', 'hint: say Hey, India map');
  assert.equal(await evaluate('document.querySelector("#q-figure").hidden'), true, 'no picture yet');
  await speak('hey india map');
  await waitFor('document.querySelector("#q-figure img")?.getAttribute("src") === "/maps/india.svg" && document.querySelector("#q-figure img").naturalWidth > 0', 'India map shown');
  await waitFor('/The India map is open[^]*Hey, point at D7[^]*Hey, close map/.test(window.__said.join(" "))', 'map guide spoken');
  assert.ok((await evaluate('document.querySelector("#figure-help").textContent')).includes('Hey, name it Chennai'), 'guide shown under the map');
  await speak('hey point at top right of C3');
  await waitFor('/📍 Point 1 — C3 top right/u.test(document.querySelector("#answer").value)', 'unnamed point placed');
  await speak('hey name it Delhi');
  await waitFor('/📍 Delhi — C3 top right/u.test(document.querySelector("#answer").value)', 'point named Delhi');
  assert.match(await answer(), /^🗺 India map\n📍 Delhi/u);
  assert.equal(await evaluate('document.querySelector("#maths-chip").hidden'), true, 'maths mode off while a map is open');
  await shot('22d-india-map', { width: 1280, height: 900, mobile: false });
  await speak('hey close map');
  await waitFor('document.querySelector("#q-figure").hidden && document.querySelector("#answer").value === ""', 'map closed');
  await speak('hey undo');
  await waitFor('document.querySelector("#q-figure img")?.getAttribute("src") === "/maps/india.svg" && /Delhi/.test(document.querySelector("#answer").value)', 'undo brings the map back');
  await waitFor('document.querySelector("#save-state").textContent === "Saved"', 'map answer saved', 6000);
  step('built-in map: "Hey, India map" opens it with a spoken guide; "Hey, point at C3" + "Hey, name it Delhi"; "Hey, close map" / "Hey, undo"');

  // Geometry: the student's compass and ruler, by voice.
  await speak('hey next question');
  await waitFor('document.querySelector("#q-text").textContent.startsWith("Construct a triangle")', 'construction question');
  await waitFor('document.querySelector("#figure-help").textContent.includes("Hey, geometry sheet")', 'hint: say Hey, geometry sheet');
  await speak('hey geometry sheet');
  await waitFor('!document.querySelector("#q-sheet").hidden && document.querySelector("#q-sheet svg")', 'geometry sheet shown');
  await waitFor('/The geometry sheet is open[^]*Hey, draw line BC 8 cm/.test(window.__said.join(" "))', 'geometry guide spoken');
  for (const c of ['hey draw line AB 6 cm', 'hey arc centre A radius 5 cm', 'hey arc from B radius 4 cm', 'hey the arcs meet at C', 'hey join AC and BC']) await speak(c);
  await waitFor('[...document.querySelectorAll("#q-sheet svg text")].some((t) => t.textContent === "C") && document.querySelectorAll("#q-sheet svg line").length > 20', 'triangle drawn');
  await speak('hey measure AC');
  await waitFor('window.__said.some((t) => /AC is 5 centimetres/.test(t))', 'AC measured');
  await speak('hey start');
  await speak('steps of construction');
  await speak('hey stop');
  await waitFor('/^steps of construction$/m.test(document.querySelector("#answer").value)', 'written working on its own line');
  assert.match(await answer(), /^📐 Geometry sheet\n[^]*— line AB = 6 cm ⟦[^]*⟧\nsteps of construction$/u);
  await shot('22e-geometry', { width: 1280, height: 900, mobile: false });
  step('geometry: "Hey, geometry sheet"; "Hey, draw line AB 6 cm", arcs from A and B, "Hey, the arcs meet at C", "Hey, join AC and BC", "Hey, measure AC"');

  // Graph: the student plots their table of values.
  await speak('hey next question');
  await waitFor('document.querySelector("#q-text").textContent.startsWith("Draw the graph")', 'graph question');
  await waitFor('document.querySelector("#figure-help").textContent.includes("Hey, graph sheet")', 'hint: say Hey, graph sheet');
  await speak('hey graph sheet');
  await speak('hey plot 0 comma 1, 1 comma 3, 2 comma 5');
  await speak('hey join with straight lines');
  await waitFor('document.querySelectorAll("#q-sheet svg circle").length === 3 && document.querySelector("#q-sheet svg path")', 'points plotted and joined');
  await waitFor('document.querySelector("#save-state").textContent === "Saved"', 'graph saved', 6000);
  await shot('22f-graph', { width: 1280, height: 900, mobile: false });
  step('graph: "Hey, graph sheet"; "Hey, plot 0 comma 1, 1 comma 3, 2 comma 5"; "Hey, join with straight lines"');
  await speak('hey join the straight line between 2,0 and 0.2');
  await waitFor('document.querySelectorAll("#q-sheet svg path").length === 2 && document.querySelectorAll("#q-sheet svg circle").length === 5', 'line between two points drawn, both points marked');
  await waitFor('document.querySelector("#assistant-says").textContent.includes("Straight line from 2, 0 to 0, 2")', 'line confirmed aloud');
  await speak('hey remove last');
  await waitFor('document.querySelectorAll("#q-sheet svg path").length === 1', 'line removed');
  step('graph: "Hey, join the straight line between 2,0 and 0.2" draws it; "Hey, remove last" takes it away');

  // All questions as buttons; jump by voice or by tapping.
  assert.equal(await evaluate('document.querySelectorAll("#q-grid .q-btn").length'), 6, 'a button for every question');
  assert.equal(await evaluate('document.querySelector("#q-grid .q-btn[aria-current=true]").textContent'), '6', 'current question highlighted');
  assert.equal(await evaluate('[...document.querySelectorAll("#q-grid .q-btn")].map((b) => b.classList.contains("answered") ? "✓" : "·").join("")'), '✓✓✓✓✓✓', 'answered questions ticked');
  assert.match(await evaluate('document.querySelector("#q-done").textContent'), /6 of 6 answered/);
  await speak('hey go to question two');
  await waitFor('document.querySelector("#q-text").textContent === "Mark Chennai on the map." && document.querySelector("#q-grid .q-btn[aria-current=true]").textContent === "2"', '"Hey, go to question two" jumps to question 2');
  await evaluate('document.querySelectorAll("#q-grid .q-btn")[4].click()');
  await waitFor('document.querySelector("#q-text").textContent.startsWith("Construct a triangle")', 'tapping 5 jumps to question 5');
  await shot('22h-all-questions', { width: 1280, height: 900, mobile: false });
  await shot('22i-all-questions-phone');
  step('all questions as buttons (answered ticked, current highlighted); "Hey, go to question two" and tapping a number jump there');

  // The answer sheet shows the map with the student's pin, and the drawing.
  await evaluate(`fetch('/api/helper/sessions/${fig.id}/end', { method: 'POST', headers: { 'X-PE': '1', 'Content-Type': 'application/json' }, body: '{}' })`);
  await go(`/sheet.html?session=${fig.id}`);
  await waitFor('document.querySelectorAll("#sheet .figure-wrap").length === 5 && document.querySelectorAll("#sheet .sheet-svg").length === 2 && [...document.querySelectorAll("#sheet svg text")].some((t) => t.textContent === "Chennai") && [...document.querySelectorAll("#sheet svg text")].some((t) => t.textContent === "Delhi") && [...document.querySelectorAll("#sheet img")].some((i) => i.getAttribute("src") === "/maps/india.svg")', 'answer sheet shows the maps with the pins and the drawing');
  assert.ok((await evaluate('document.querySelector("#sheet").textContent')).includes('2x² + 5 × 3 = 20'));
  await shot('22c-sheet-figures', { width: 1280, height: 900, mobile: false });
  await evaluate('document.querySelector("#sheet .sheet-svg").scrollIntoView()');
  await shot('22g-sheet-geometry', { width: 1280, height: 900, mobile: false });
  step('answer sheet: maps and drawings shown with the student\'s marks; maths written with symbols');

  // ---------- teacher ----------
  // Still logged in (as the admin): opened from the tour, the login page must show anyway (not skip ahead).
  // From the start page's Teacher button: login page with demo accounts, guided tour starts there.
  await go('/login.html?next=%2Fteacher.html%3Ftour%3D1');
  await waitFor('document.querySelector(".cm-title")?.textContent === "Demo accounts"', 'login tour starts');
  assert.equal(await evaluate('document.querySelector("#demo-helper .demo-pass").textContent'), 'demo1234', 'demo password shown');
  assert.equal(await evaluate('document.querySelector("#demo-pin code").textContent'), '2468', 'helper PIN shown');
  assert.equal(await evaluate('!!document.querySelector("#demo-teacher")'), false, 'no separate teacher account shown');
  assert.equal(await evaluate('document.querySelector("#demo-admin .demo-user").textContent'), 'admin', 'admin / board account shown');
  assert.equal(await evaluate('location.pathname'), '/login.html', 'login form shown even though already logged in');
  // The visitor reads the demo box and types the username and password; Continue unlocks only when correct.
  await evaluate(`document.querySelector('.cm-next').click()`);
  await waitFor('document.querySelector(".cm-title").textContent === "The helper account"');
  await evaluate(`document.querySelector('.cm-next').click()`);
  await waitFor('document.querySelector(".cm-title").textContent === "Type the username"');
  await waitFor('document.activeElement.id === "username"', 'cursor in the username field');
  assert.equal(await evaluate('document.querySelector(".cm-next").disabled'), true, 'Continue waits for the username');
  assert.equal(await evaluate('document.querySelector("#username").value'), '', 'not filled in for the visitor');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".cm-ring2")).display !== "none"'), true, 'demo username highlighted too');
  await shot('12a-login-tour', { width: 1280, height: 900, mobile: false });
  await page('Input.insertText', { text: 'help' });
  await sleep(300);
  assert.equal(await evaluate('document.querySelector(".cm-title").textContent'), 'Type the username', 'half a username is not enough');
  await page('Input.insertText', { text: 'er' });
  await waitFor('document.querySelector(".cm-title").textContent === "Type the password"', 'moves on when the username is right');
  await waitFor('document.activeElement.id === "password"');
  await page('Input.insertText', { text: 'demo1234' });
  await waitFor('document.querySelector(".cm-title").textContent === "Log in"', 'moves on when the password is right');
  // The visitor clicks the spotlighted Log in button.
  const lb = JSON.parse(await evaluate(`JSON.stringify(document.querySelector('#login-form button[type=submit]').getBoundingClientRect())`));
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page('Input.dispatchMouseEvent', { type, x: lb.x + lb.width / 2, y: lb.y + lb.height / 2, button: 'left', clickCount: 1 });
  }
  await waitFor('location.pathname === "/teacher.html" && document.querySelectorAll("#paper-list li").length >= 3', 'helper opens Question papers');
  await waitFor('document.querySelector(".cm-title")?.textContent === "Question papers"', 'tour continues after login (helper)');
  await evaluate(`document.querySelector('.cm-end').click()`);
  await waitFor('!document.querySelector(".cm-tip")');
  step('login page: demo username, password and PIN shown; tour starts there and continues after login');

  // Helper: the admin's papers are view only; official papers are opened with the QR code or encrypted file.
  assert.equal(await evaluate('document.querySelector("#new-paper").hidden'), false, 'helper can open an official paper');
  assert.match(await evaluate('document.querySelector("#new-paper").textContent'), /QR code \/ encrypted file/);
  assert.equal(
    await evaluate('[...document.querySelectorAll("nav a")].filter((a) => !a.hidden).map((a) => a.getAttribute("href")).join(" ")'),
    '/dashboard.html /setup.html /register.html /teacher.html',
    'helper menu: no board or admin pages',
  );
  await evaluate(`document.querySelector('#paper-list .paper-item button').click()`);
  await waitFor('!document.querySelector("#edit-view").hidden', 'helper opens a paper');
  assert.equal(
    await evaluate('document.querySelector(".import-box").hidden && document.querySelector("#save").hidden && document.querySelector("#delete").hidden && document.querySelector("#duplicate").hidden && document.querySelector("#title").disabled'),
    true,
    "helper: the admin's paper cannot be changed",
  );
  assert.match(await evaluate('document.querySelector("#locked-note").textContent'), /View only/);
  const paperId = await evaluate(`fetch('/api/papers', { headers: { 'X-PE': '1' } }).then((r) => r.json()).then((d) => d.papers.find((p) => p.status === 'published').id)`);
  const denied = await evaluate(`fetch('/api/papers/${paperId}', { method: 'PUT', headers: { 'X-PE': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'x', language: 'en-IN', durationMin: 5, questions: [{ text: 'q' }] }) }).then((r) => r.status)`);
  assert.equal(denied, 403, 'the server refuses too');
  // Open an official paper: only the QR code and the encrypted file (no ordinary upload or question builder).
  await evaluate(`document.querySelector('#back').click()`);
  await waitFor('!document.querySelector("#list-view").hidden');
  await evaluate(`document.querySelector('#new-paper').click()`);
  await waitFor('!document.querySelector("#edit-view").hidden', 'helper: new official paper');
  assert.equal(
    await evaluate('!document.querySelector(".import-box").hidden && !document.querySelector("#qr-btn").hidden && !document.querySelector("#pkg-btn").hidden && document.querySelector("#import-btn").hidden && document.querySelector("#open-builder").hidden'),
    true,
    'helper: QR code and encrypted file shown; upload and builder hidden',
  );
  await evaluate(`document.querySelector('#back').click()`);
  await waitFor('!document.querySelector("#list-view").hidden');
  step("helper: admin's papers view only; official papers opened with the QR code or encrypted file");

  // Admin / exam board: answer sheets and logs.
  await evaluate(`fetch('/api/auth/login', { method: 'POST', headers: { 'X-PE': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'demo1234' }) }).then((r) => r.status)`);
  await go('/admin.html');
  await waitFor('document.querySelectorAll("#sheet-list .paper-item").length >= 2', 'admin: answer sheets listed');
  await waitFor('/Exam started/.test(document.querySelector("#log-list").textContent)', "admin: students' exam log");
  assert.match(await evaluate('document.querySelector("#sheet-list .paper-item a[target=_blank]").getAttribute("href")'), /^\/sheet\.html\?session=\d+&from=admin&print=1$/);
  await evaluate(`document.querySelector('#log-filter').value = 'Roll 606'; document.querySelector('#log-filter').dispatchEvent(new Event('input'))`);
  assert.ok(await evaluate('[...document.querySelectorAll("#log-list li")].every((li) => li.textContent.includes("Roll 606"))'), 'log search');
  await evaluate(`document.querySelector('#log-filter').value = ''; document.querySelector('.log-tab[data-log=staff]').click()`);
  await waitFor('/Logged in/.test(document.querySelector("#log-list").textContent)', "admin: helpers' activity");
  assert.equal(
    await evaluate('[...document.querySelectorAll("nav a")].filter((a) => !a.hidden).map((a) => a.getAttribute("href")).join(" ")'),
    '/admin.html /teacher.html /board.html',
    'admin menu',
  );
  await shot('12b-admin', { width: 1280, height: 1000, mobile: false });
  step("admin / board: every answer sheet (open / download PDF), students' exam log and helpers' activity");
  await go('/teacher.html');
  await waitFor('!document.querySelector("#new-paper").hidden && document.querySelectorAll("#paper-list li").length >= 3', 'admin: question papers');
  await evaluate(`document.querySelector('#new-paper').click()`);
  await evaluate(`
    document.querySelector('#title').value = 'Quick quiz';
    document.querySelector('#questions textarea').value = 'What is 2 + 2?';
    document.querySelector('#add-q').click();
    document.querySelectorAll('#questions textarea')[1].value = 'Name a planet.';
    document.querySelector('#publish').click();`);
  await waitFor('document.querySelector("#edit-status").textContent.startsWith("Published")', 'paper published');
  await shot('12-teacher', { width: 1280, height: 1000, mobile: false });
  step('admin / board creates and publishes a paper');
  await go('/teacher.html?tour=1');
  await waitFor('document.querySelector(".cm-title")?.textContent === "Create a question paper"', 'teacher tour starts from ?tour=1');
  assert.equal(await evaluate('location.search'), '', '?tour=1 removed so a reload does not restart it');
  await evaluate(`document.querySelector('.cm-next').click()`);
  await waitFor('document.querySelector(".cm-title").textContent === "Your papers"');
  await evaluate(`document.querySelector('.cm-next').click()`);
  await waitFor('document.querySelector(".cm-title").textContent === "Language of the questions"');
  assert.equal(await evaluate('document.querySelector("#edit-view").hidden'), false, 'tour opened the editor');
  await evaluate(`document.querySelector('.cm-end').click()`);
  await waitFor('!document.querySelector(".cm-tip") && !document.querySelector("#list-view").hidden', 'End tour closes the empty editor');
  step('question papers: guided tour; End tour leaves the page as it was');

  // Question builder: how many questions, then type → options → marks for each one.
  await evaluate(`document.querySelector('#new-paper').click()`);
  await evaluate(`document.querySelector('#open-builder').click()`);
  await waitFor('document.querySelector("#builder").open', 'builder opened');
  await evaluate(`document.querySelector('#b-count').value = '2'; document.querySelector('#builder-form').requestSubmit()`);
  await waitFor('document.querySelector("#builder-progress").textContent === "Question 1 of 2"');
  await evaluate(`document.querySelector('input[name=b-type][value=mcq]').click();
    document.querySelector('#b-options').value = '3'; document.querySelector('#b-marks').value = '1';
    document.querySelector('#builder-form').requestSubmit()`);
  await waitFor('document.querySelector("#builder-progress").textContent === "Question 2 of 2"');
  assert.ok(await evaluate(`document.querySelector('input[name=b-type][value=mcq]').checked`), 'previous answer offered again');
  await evaluate(`document.querySelector('input[name=b-type][value=long]').click(); document.querySelector('#b-marks').value = '5';
    document.querySelector('#builder-form').requestSubmit()`);
  await waitFor('!document.querySelector("#builder").open', 'builder closed');
  const built = await evaluate(`[...document.querySelectorAll('#questions .question-row')].map((li) => [li.querySelector('.q-type').value, li.querySelector('.marks').value, li.querySelectorAll('.opt-text').length])`);
  assert.deepEqual(built, [['mcq', '1', 3], ['long', '5', 0]]);
  step('question builder: asks type, number of options and marks for each question');

  // Upload a paper: questions, options and marks are found automatically.
  const paperFile = path.join(tmp, 'paper.txt');
  fs.writeFileSync(paperFile, 'SECTION - I\n2x1=2\n1. Which gas do plants take in?\n(a) Oxygen (b) Carbon dioxide (c) Nitrogen (d) Helium\n2. The boiling point of water is\n(a) 50 °C (b) 100 °C (c) 150 °C (d) 200 °C\nSECTION - II\n3. Explain photosynthesis. (5 marks)\n');
  const { root } = await page('DOM.getDocument');
  const { nodeId } = await page('DOM.querySelector', { nodeId: root.nodeId, selector: '#import-file' });
  await page('DOM.setFileInputFiles', { nodeId, files: [paperFile] });
  await waitFor('document.querySelector("#import-status").textContent.startsWith("Found 3 questions")', 'paper uploaded');
  const imported = await evaluate(`[...document.querySelectorAll('#questions .question-row')].map((li) => [li.querySelector('textarea').value, li.querySelector('.q-type').value, li.querySelector('.marks').value, [...li.querySelectorAll('.opt-text')].map((x) => x.value).join('|')])`);
  assert.deepEqual(imported, [
    ['Which gas do plants take in?', 'mcq', '1', 'Oxygen|Carbon dioxide|Nitrogen|Helium'],
    ['The boiling point of water is', 'mcq', '1', '50 °C|100 °C|150 °C|200 °C'],
    ['Explain photosynthesis.', 'long', '5', ''],
  ]);
  assert.equal(await evaluate(`document.querySelector('.option-list .opt-label').textContent`), '(a)');
  await shot('14-teacher-import', { width: 1280, height: 1200, mobile: false });
  step('upload a paper: questions, MCQ options and marks found automatically');

  // ---------- the board locks a paper: QR key (the server never sees the paper) ----------
  const boardFile = path.join(tmp, 'board-paper.txt');
  fs.writeFileSync(boardFile, '1. Name the largest planet. (2 marks)\n2. Explain why the sky is blue. (5 marks)\n');
  await go('/board.html');
  await waitFor('document.querySelector("#lock-language").options.length > 0', 'board page');
  await evaluate(`document.querySelector('#lock-title').value = 'Board Physics'; document.querySelector('#lock-subject').value = 'Physics'; document.querySelector('#lock-language').value = 'en-IN'`);
  {
    const { root } = await page('DOM.getDocument');
    const { nodeId } = await page('DOM.querySelector', { nodeId: root.nodeId, selector: '#lock-file' });
    await page('DOM.setFileInputFiles', { nodeId, files: [boardFile] });
  }
  await evaluate(`document.querySelector('#lock-form').requestSubmit()`);
  await waitFor('!document.querySelector("#qr-card").hidden && document.querySelector("#qr-image img")', 'paper locked: QR key shown', 15000);
  await shot('23-board-qr', { width: 1280, height: 1100, mobile: false });
  const qrKey = await evaluate('document.querySelector("#qr-card").dataset.qr');
  const qrImage = await evaluate('document.querySelector("#qr-image img").src');
  assert.match(qrKey, /^SV1\.\d+\./);
  const lockedId = Number(qrKey.split('.')[1]);
  // The server has only the locked file: it does not contain the paper's words.
  const stored = await evaluate(`fetch('/api/papers/locked/${lockedId}/file', { headers: { 'X-PE': '1' } }).then((r) => r.arrayBuffer()).then((b) => new TextDecoder().decode(b))`);
  assert.equal(stored.includes('largest planet'), false, 'stored file is locked');
  step('board: paper locked in the browser; only the locked file is stored; QR key made');

  // Question papers → New paper → "QR code": the envelope's QR unlocks the government's PDF into questions.
  await go('/teacher.html');
  await waitFor('document.querySelector("#new-paper")', 'question papers page');
  await evaluate(`document.querySelector('#new-paper').click()`);
  await waitFor('!document.querySelector("#edit-view").hidden', 'new paper');
  await evaluate(`localStorage.setItem('pe_test_camera', ${JSON.stringify(qrImage)}); document.querySelector('#qr-btn').click()`);
  await waitFor('!document.querySelector("#qr-pdf").hidden && document.querySelectorAll("#questions .question-row textarea")[0]?.value.includes("largest planet")', 'QR code: paper unlocked and questions filled in', 20000);
  await evaluate(`localStorage.removeItem('pe_test_camera')`);
  assert.equal(await evaluate('document.querySelector("#title").value'), 'Board Physics', 'title from the board');
  assert.equal(await evaluate('document.querySelector("#subject").value'), 'Physics', 'subject from the board');
  assert.equal(await evaluate('document.querySelector("#qr-dialog").open'), false, 'scanner closed');
  await shot('24-paper-from-qr', { width: 1280, height: 1000, mobile: false });
  step('question papers: "QR code" button scans the envelope QR, unlocks the official paper and fills in the questions');

  // Encrypted package: sent before the exam, opens only at the release time (server clock).
  const localTime = (msFromNow) => evaluate(`(() => { const d = new Date(Date.now() + ${msFromNow}); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); })()`);
  const lockPackage = async (title, msFromNow) => {
    await go('/board.html');
    await waitFor('document.querySelector("#lock-language").options.length > 0', 'board page');
    await evaluate(`document.querySelector('#lock-title').value = ${JSON.stringify(title)}; document.querySelector('#lock-language').value = 'en-IN'; document.querySelector('#lock-release').value = ${JSON.stringify(await localTime(msFromNow))}; document.querySelector('#lock-online').checked = true`);
    const { root } = await page('DOM.getDocument');
    const { nodeId } = await page('DOM.querySelector', { nodeId: root.nodeId, selector: '#lock-file' });
    await page('DOM.setFileInputFiles', { nodeId, files: [boardFile] });
    await evaluate(`document.querySelector('#lock-form').requestSubmit()`);
    await waitFor('!document.querySelector("#qr-card").hidden && window.__svPackage', 'paper locked with a release time', 15000);
    const file = path.join(tmp, `${title.replace(/\W+/g, '-')}.svpaper`);
    fs.writeFileSync(file, await evaluate('window.__svPackage.text'));
    assert.equal(fs.readFileSync(file, 'utf8').includes('largest planet'), false, 'the package is encrypted');
    return { file, qr: await evaluate('document.querySelector("#qr-image img").src') };
  };
  const openPackage = async (file) => {
    await go('/teacher.html');
    await waitFor('document.querySelector("#new-paper")');
    await evaluate(`document.querySelector('#new-paper').click()`);
    await waitFor('!document.querySelector("#edit-view").hidden');
    const { root } = await page('DOM.getDocument');
    const { nodeId } = await page('DOM.querySelector', { nodeId: root.nodeId, selector: '#pkg-file' });
    await page('DOM.setFileInputFiles', { nodeId, files: [file] });
    await waitFor('document.querySelector("#pkg-dialog").open', 'package dialog');
  };
  // Release time in one hour: locked, even with the right QR code.
  const later = await lockPackage('Board Chemistry', 3600_000);
  await openPackage(later.file);
  assert.match(await evaluate('document.querySelector("#pkg-countdown").textContent'), /Locked\. Opens in/);
  assert.equal(await evaluate('document.querySelector("#pkg-online").disabled'), true, 'online unlock waits for the time');
  await shot('25-package-locked', { width: 1280, height: 900, mobile: false });
  await evaluate(`localStorage.setItem('pe_test_camera', ${JSON.stringify(later.qr)}); document.querySelector('#pkg-qr').click()`);
  await waitFor('document.querySelector("#qr-status").textContent.includes("not released yet")', 'QR code refused before the release time', 20000);
  await evaluate(`localStorage.removeItem('pe_test_camera'); document.querySelector('#qr-cancel').click()`);
  assert.equal(await evaluate('document.querySelectorAll("#questions .question-row textarea")[0]?.value || ""'), '', 'nothing filled in');
  // Release time reached: the board's key server releases the key, and the paper opens.
  const now = await lockPackage('Board Biology', -60_000);
  await openPackage(now.file);
  await waitFor('document.querySelector("#pkg-countdown").textContent.includes("Release time reached") && !document.querySelector("#pkg-online").disabled');
  await evaluate(`document.querySelector('#pkg-online').click()`);
  await waitFor('!document.querySelector("#qr-pdf").hidden && document.querySelectorAll("#questions .question-row textarea")[0]?.value.includes("largest planet")', 'released: paper unlocked and questions filled in', 20000);
  assert.match(await evaluate('document.querySelector("#qr-pdf").textContent'), /key \(released at the exam time\)/);
  step('encrypted file: package sent early stays locked until the release time (even with the QR); then the board key opens it');

  const realErrors = errors.filter((e) => !/favicon|fonts\.googleapis|fonts\.gstatic|ERR_INTERNET_DISCONNECTED|net::ERR/.test(e));
  assert.deepEqual(realErrors, [], 'no JavaScript errors in the browser');
  step('no JavaScript errors in the browser console');
  console.log('\nBrowser E2E: all checks passed');
} catch (e) {
  console.error('\nBrowser E2E FAILED:', e.message);
  if (errors.length) console.error('Browser errors:', errors);
  try {
    await shot('FAILURE');
  } catch {
    /* ignore */
  }
  process.exitCode = 1;
} finally {
  ws.close();
  chrome.kill();
  server.close();
  db.close();
  await sleep(300);
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* Chrome may still hold files on Windows */
  }
}
