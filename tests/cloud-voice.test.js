// Cloud speech (Sarvam) routes, tested with a fake Sarvam API – no network, no real key.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../server/db.js';
import { createApp } from '../server/app.js';
import { stripAutoPunctuation } from '../server/services/voice.js';

const calls = [];
async function fakeSarvam(url, init) {
  calls.push({ url, init });
  if (init.headers['api-subscription-key'] !== 'test-key') return new Response('{}', { status: 403 });
  if (url.endsWith('/text-to-speech')) {
    const body = JSON.parse(init.body);
    return Response.json({ request_id: 'x', audios: [Buffer.from(`MP3:${body.language_code}:${body.text}`).toString('base64')] });
  }
  if (url.endsWith('/speech-to-text')) {
    const lang = init.body.get('language_code');
    return Response.json({ request_id: 'y', transcript: 'ஒளிச்சேர்க்கை என்பது, தாவரங்கள் 3.5 முறை.', language_code: lang });
  }
  if (url.endsWith('/chat/completions')) {
    const msgs = JSON.parse(init.body).messages;
    if (/maths answer/.test(msgs[0].content)) {
      // an honest reply, and one that "corrects" the student's answer (must be rejected)
      const said = msgs[1].content;
      return Response.json({ choices: [{ message: { content: said.includes('fifteen') ? '{"maths":"5 × 3 = 15"}' : '{"maths":"5 × 3 = 16"}' } }] });
    }
    return Response.json({ choices: [{ message: { content: '{"action":"startDictation","number":0,"old":"","new":"","dictation":""}' } }] });
  }
  return new Response('{}', { status: 404 });
}

const servers = [];
let tmp;
async function start(sarvamApiKey) {
  const dir = fs.mkdtempSync(path.join(tmp, 'db-'));
  const db = openDatabase(dir, { seedDemo: true, demoPassword: 'demo1234', demoPin: '2468' });
  const { app } = createApp(db, {
    requireRegisteredStudent: false,
    root: path.resolve('.'),
    dataDir: dir,
    sessionSecret: null,
    sessionMaxAgeMs: 3600_000,
    trustProxy: '',
    loginMaxPerMinute: 1000,
    sarvamApiKey,
    voiceFetch: fakeSarvam,
    intentFetch: fakeSarvam,
  });
  const server = await new Promise((r) => {
    const s = app.listen(0, () => r(s));
  });
  servers.push({ server, db });
  return `http://127.0.0.1:${server.address().port}`;
}

let base, offBase, token, offToken;

async function examToken(b) {
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(b + url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-PE': '1', ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return res.json();
  };
  await call('POST', '/api/auth/login', { username: 'helper', password: 'demo1234' });
  const { papers } = await call('GET', '/api/helper/papers');
  const paper = papers.find((p) => p.language === 'ta-IN');
  const { session } = await call('POST', '/api/helper/sessions', {
    studentIdentifier: 'Roll-1',
    profiles: ['visual'],
    language: 'ta-IN',
    examId: paper.id,
    durationMin: 30,
  });
  const open = await call('POST', `/api/helper/sessions/${session.id}/open`, {});
  return new URL(b + open.url).searchParams.get('t');
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pesi-voice-'));
  base = await start('test-key');
  offBase = await start('');
  token = await examToken(base);
  offToken = await examToken(offBase);
});

after(() => {
  for (const { server, db } of servers) {
    server.close();
    db.close();
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

const post = (b, url, tok, body, type = 'application/json') =>
  fetch(b + url, { method: 'POST', headers: { 'X-PE': '1', 'X-Exam-Token': tok, 'Content-Type': type }, body });

test('auto-added punctuation is removed, decimal points are kept', () => {
  assert.equal(stripAutoPunctuation('Plants make food, using sunlight. Is it 3.5?'), 'Plants make food using sunlight Is it 3.5');
  assert.equal(stripAutoPunctuation('यह पौधा है।'), 'यह पौधा है');
});

test('exam state tells the page whether cloud voice is on', async () => {
  const on = await (await fetch(`${base}/api/student/state`, { headers: { 'X-PE': '1', 'X-Exam-Token': token } })).json();
  assert.equal(on.cloudVoice.enabled, true);
  assert.ok(on.cloudVoice.languages.includes('ta-IN'));
  const off = await (await fetch(`${offBase}/api/student/state`, { headers: { 'X-PE': '1', 'X-Exam-Token': offToken } })).json();
  assert.equal(off.cloudVoice.enabled, false);
});

test('text-to-speech returns audio and caches repeated text', async () => {
  calls.length = 0;
  const body = JSON.stringify({ text: 'ஒளிச்சேர்க்கை என்றால் என்ன?', lang: 'ta-IN', pace: 1 });
  const r1 = await post(base, '/api/student/voice/tts', token, body);
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('content-type'), 'audio/mpeg');
  assert.equal(Buffer.from(await r1.arrayBuffer()).toString(), 'MP3:ta-IN:ஒளிச்சேர்க்கை என்றால் என்ன?');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.language_code, 'ta-IN');
  assert.equal(sent.output_audio_codec, 'mp3');
  await new Promise((r) => setTimeout(r, 100)); // cache file is written asynchronously
  const r2 = await post(base, '/api/student/voice/tts', token, body);
  assert.equal(r2.status, 200);
  assert.equal(calls.length, 1, 'second request is served from the cache');
});

test('speech-to-text is plain transcription in the requested language', async () => {
  calls.length = 0;
  const r = await post(base, '/api/student/voice/stt?lang=ta-IN', token, Buffer.from('RIFF....WAVEfake'), 'audio/wav');
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.text, 'ஒளிச்சேர்க்கை என்பது தாவரங்கள் 3.5 முறை');
  const form = calls[0].init.body;
  assert.equal(form.get('mode'), 'transcribe'); // never translate / rewrite
  assert.equal(form.get('language_code'), 'ta-IN');
});

test('unsupported language and missing token are rejected; disabled server answers 501', async () => {
  const bad = await post(base, '/api/student/voice/tts', token, JSON.stringify({ text: 'hi', lang: 'fr-FR' }));
  assert.equal(bad.status, 400);
  const noTok = await post(base, '/api/student/voice/tts', 'nope', JSON.stringify({ text: 'hi', lang: 'en-IN' }));
  assert.equal(noTok.status, 401);
  const off = await post(offBase, '/api/student/voice/tts', offToken, JSON.stringify({ text: 'hi', lang: 'en-IN' }));
  assert.equal(off.status, 501);
});

test('maths safety net: the AI may only write symbols – a reply that changes a number is thrown away', async () => {
  const ok = await (await post(base, '/api/student/voice/maths', token, JSON.stringify({ text: '5 multiplication 3 equals fifteen' }))).json();
  assert.equal(ok.text, '5 × 3 = 15');
  const cheat = await (await post(base, '/api/student/voice/maths', token, JSON.stringify({ text: '5 multiplication 3 equals 15' }))).json();
  assert.equal(cheat.text, null, 'the model wrote 16 – rejected, the student keeps their own answer');
});

test('natural command route: "start the exam" → startDictation; off without a key', async () => {
  const st = await (await fetch(`${base}/api/student/state`, { headers: { 'X-PE': '1', 'X-Exam-Token': token } })).json();
  assert.equal(st.naturalCommands, true);
  const r = await post(base, '/api/student/voice/intent', token, JSON.stringify({ text: 'start the exam', context: { beginning: true, questionCount: 4 } }));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { action: 'startDictation' });
  const off = await post(offBase, '/api/student/voice/intent', offToken, JSON.stringify({ text: 'start the exam' }));
  assert.equal(off.status, 501);
});
