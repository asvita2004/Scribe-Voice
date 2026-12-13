// End-to-end API tests against a real server on a temporary database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../server/db.js';
import { createApp } from '../server/app.js';

let server, base, db, tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pesi-test-'));
  db = openDatabase(tmp, { seedDemo: true, demoPassword: 'demo1234', demoPin: '2468' });
  const { app } = createApp(db, {
    root: path.resolve('.'),
    sessionSecret: null,
    sessionMaxAgeMs: 3600_000,
    trustProxy: '',
    wisprApiKey: '',
    wisprApiUrl: '',
    loginMaxPerMinute: 1000,
    requireRegisteredStudent: false, // most tests use made-up roll numbers; tests/face.test.js checks the rule
  });
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Minimal client with a cookie jar. */
function client() {
  let cookie = '';
  return async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-PE': '1', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* not json */
    }
    return { status: res.status, data };
  };
}

async function loggedInHelper(username = 'helper') {
  const h = client();
  const r = await h('POST', '/api/auth/login', { username, password: 'demo1234' });
  assert.equal(r.status, 200);
  return h;
}

async function newSession(h, overrides = {}) {
  const papers = await h('GET', '/api/helper/papers');
  // The paper must be in the student's language.
  const paper = papers.data.papers.find((p) => p.language === (overrides.language || 'en-IN'));
  const r = await h('POST', '/api/helper/sessions', {
    studentIdentifier: `Roll-${Math.random().toString(36).slice(2, 7)}`,
    profiles: ['visual'],
    language: 'en-IN',
    examId: paper.id,
    durationMin: 30,
    extraMin: 10,
    options: { highContrast: true },
    ...overrides,
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const open = await h('POST', `/api/helper/sessions/${r.data.session.id}/open`, {});
  const token = new URL(base + open.data.url).searchParams.get('t');
  return { id: r.data.session.id, joinCode: r.data.session.joinCode, token };
}

const student = (token) => {
  const c = client();
  return (method, url, body) => c(method, url, body, { 'X-Exam-Token': token });
};

test('health and config work without login or Wispr key', async () => {
  const c = client();
  assert.equal((await c('GET', '/api/health')).status, 200);
  const cfg = await c('GET', '/api/config');
  assert.equal(cfg.data.smartMode.enabled, false);
  assert.ok(cfg.data.languages.some((l) => l.code === 'ta-IN'));
  assert.equal(cfg.data.profiles.filter((p) => p.available).length, 5); // all five conditions
});

test('login: valid, invalid, protected routes, logout', async () => {
  const c = client();
  assert.equal((await c('GET', '/api/helper/sessions')).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { username: 'helper', password: 'wrong' })).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { username: 'nobody', password: 'x' })).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { username: 'helper' })).status, 400);
  const ok = await c('POST', '/api/auth/login', { username: 'helper', password: 'demo1234' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.role, 'helper');
  assert.equal(ok.data.user.password_hash, undefined);
  assert.equal((await c('GET', '/api/auth/me')).status, 200);
  assert.equal((await c('GET', '/api/helper/sessions')).status, 200);
  // Helpers are also the teachers: they can make question papers.
  assert.equal((await c('GET', '/api/papers')).status, 200);
  await c('POST', '/api/auth/logout', {});
  assert.equal((await c('GET', '/api/auth/me')).status, 401);
});

test('expired session in the store is rejected', async () => {
  const h = await loggedInHelper();
  db.prepare('UPDATE http_sessions SET expires = ?').run(Date.now() - 1000);
  assert.equal((await h('GET', '/api/helper/sessions')).status, 401);
});

test('mutating requests without the X-PE header are blocked (CSRF)', async () => {
  const res = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'helper', password: 'demo1234' }),
  });
  assert.equal(res.status, 403);
});

test('session creation validates profiles, language and paper', async () => {
  const h = await loggedInHelper();
  const papers = (await h('GET', '/api/helper/papers')).data.papers;
  const tamilPaper = papers.find((p) => p.language === 'ta-IN');
  const englishPaper = papers.find((p) => p.language === 'en-IN');
  const base = { studentIdentifier: 'S1', language: 'ta-IN', examId: tamilPaper.id };
  assert.equal((await h('POST', '/api/helper/sessions', { ...base, profiles: [] })).status, 400);
  assert.equal((await h('POST', '/api/helper/sessions', { ...base, profiles: ['telepathy'] })).status, 400);
  assert.equal((await h('POST', '/api/helper/sessions', { ...base, profiles: ['visual'], language: 'xx' })).status, 400);
  assert.equal((await h('POST', '/api/helper/sessions', { ...base, profiles: ['visual'], examId: 99999 })).status, 400);
  // The paper must be written in the student's language.
  const mismatch = await h('POST', '/api/helper/sessions', { ...base, profiles: ['visual'], examId: englishPaper.id });
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.data.error, /different language/);
  assert.equal((await h('POST', '/api/helper/sessions', { ...base, profiles: ['visual', 'motor'] })).status, 201);
});

test('sample papers exist in all six languages', async () => {
  const h = await loggedInHelper();
  const langs = new Set((await h('GET', '/api/helper/papers')).data.papers.map((p) => p.language));
  for (const l of ['en-IN', 'ta-IN', 'hi-IN', 'bn-IN', 'te-IN', 'mr-IN']) assert.ok(langs.has(l), `paper in ${l}`);
});

test('full exam journey: join, start, answer, edit, help, submit, sheet', async () => {
  const h = await loggedInHelper();
  const { id, joinCode, token } = await newSession(h);

  // Join with the 6-character code (as typed on the student phone).
  const j = await client()('POST', '/api/student/join', { code: joinCode.toLowerCase() });
  assert.equal(j.status, 200);
  assert.ok(j.data.url.includes(token));

  const s = student(token);
  let st = await s('GET', '/api/student/state');
  assert.equal(st.status, 200);
  assert.equal(st.data.session.status, 'ready');
  assert.equal(st.data.timing.total, 40 * 60);
  assert.equal(st.data.session.profile.features.highContrast, true);
  assert.equal(st.data.session.profile.features.autoReadQuestion, true);
  const [q1, q2] = st.data.questions;

  // Answers cannot be written before the exam starts.
  assert.equal((await s('PUT', `/api/student/answers/${q1.id}`, { text: 'x', action: 'dictation' })).status, 409);

  // Wrong PIN, then helper starts the exam on the student device with the right PIN.
  assert.equal((await s('POST', '/api/student/helper-action', { action: 'start', pin: '0000' })).status, 403);
  assert.equal((await s('POST', '/api/student/helper-action', { action: 'start', pin: '2468' })).data.status, 'active');

  assert.equal((await s('POST', '/api/student/question', { index: 1 })).status, 200);
  assert.equal((await s('POST', '/api/student/question', { index: 99 })).status, 400);

  const tamil = 'ஒளிச்சேர்க்கை என்பது தாவரங்கள் உணவு தயாரிக்கும் முறை';
  assert.equal((await s('PUT', `/api/student/answers/${q1.id}`, { text: tamil, action: 'dictation' })).data.changed, true);
  assert.equal((await s('PUT', `/api/student/answers/${q1.id}`, { text: tamil, action: 'dictation' })).data.changed, false);
  await s('PUT', `/api/student/answers/${q1.id}`, { text: 'ஒளிச்சேர்க்கை என்பது', action: 'delete_last_word' });
  await s('PUT', `/api/student/answers/${q2.id}`, { text: 'Solid, liquid, gas', action: 'dictation' });
  assert.equal((await s('PUT', `/api/student/answers/${q2.id}`, { text: 'x', action: 'rewrite_with_ai' })).status, 400);

  // Help request reaches the helper dashboard; duplicates are merged; helper acknowledges.
  assert.equal((await s('POST', '/api/student/help', {})).data.duplicate, false);
  assert.equal((await s('POST', '/api/student/help', {})).data.duplicate, true);
  let list = (await h('GET', '/api/helper/sessions')).data.sessions;
  let row = list.find((x) => x.id === id);
  assert.ok(row.helpPendingSince);
  assert.equal(row.answeredCount, 2);
  assert.equal((await h('POST', `/api/helper/sessions/${id}/help/ack`, {})).status, 200);
  assert.equal((await s('GET', '/api/student/status')).data.help.state, 'acknowledged');

  // Helper cannot read the sheet while the exam is running.
  assert.equal((await h('GET', `/api/helper/sessions/${id}/sheet`)).status, 400);

  // Pause blocks edits; resume allows them again.
  await h('POST', `/api/helper/sessions/${id}/pause`, {});
  assert.equal((await s('PUT', `/api/student/answers/${q2.id}`, { text: 'changed', action: 'manual_edit' })).status, 409);
  await h('POST', `/api/helper/sessions/${id}/resume`, {});

  assert.equal((await s('POST', '/api/student/submit', {})).status, 400); // needs confirm
  const sub = await s('POST', '/api/student/submit', { confirm: true });
  assert.equal(sub.data.status, 'submitted');

  // Locked after submission.
  assert.equal((await s('PUT', `/api/student/answers/${q2.id}`, { text: 'late', action: 'manual_edit' })).status, 409);
  assert.equal((await client()('POST', '/api/student/join', { code: joinCode })).status, 404);

  const sheet = await h('GET', `/api/helper/sessions/${id}/sheet`);
  assert.equal(sheet.status, 200);
  assert.equal(sheet.data.questions[0].answer, 'ஒளிச்சேர்க்கை என்பது');
  assert.equal(sheet.data.questions[1].answer, 'Solid, liquid, gas');
  assert.equal(sheet.data.integrity.edits, 3);
  assert.equal(sheet.data.integrity.helpRequests, 1);
  assert.equal(sheet.data.integrity.pauses, 1);
  assert.equal((await s('GET', '/api/student/sheet')).status, 200);

  const log = (await h('GET', `/api/helper/sessions/${id}/log`)).data.log.map((e) => e.event);
  for (const e of ['session_created', 'exam_started', 'question_accessed', 'answer_saved', 'answer_edited', 'help_requested', 'help_acknowledged', 'exam_paused', 'exam_resumed', 'exam_submitted', 'helper_pin_failed']) {
    assert.ok(log.includes(e), `log has ${e}`);
  }
});

test('sessions are independent: tokens only reach their own answers', async () => {
  const h = await loggedInHelper();
  const a = await newSession(h);
  const b = await newSession(h, { profiles: ['dyslexia'], language: 'hi-IN' });
  await h('POST', `/api/helper/sessions/${a.id}/start`, {});
  await h('POST', `/api/helper/sessions/${b.id}/start`, {});
  const sa = student(a.token);
  const sb = student(b.token);
  const qa = (await sa('GET', '/api/student/state')).data.questions[0];
  await sa('PUT', `/api/student/answers/${qa.id}`, { text: 'answer A', action: 'dictation' });
  const stateB = (await sb('GET', '/api/student/state')).data;
  assert.deepEqual(stateB.answers, {});
  assert.equal(stateB.session.language, 'hi-IN');
  assert.equal(stateB.session.profile.features.wordHighlight, true);
  assert.equal((await student('not-a-real-token-xxxxxxxxxxxx')('GET', '/api/student/state')).status, 401);
});

test('start all: every waiting student starts at the same moment; running exams are untouched', async () => {
  const h = await loggedInHelper();
  const running = await newSession(h);
  await h('POST', `/api/helper/sessions/${running.id}/start`, {});
  db.prepare('UPDATE exam_sessions SET started_at = ? WHERE id = ?').run(Date.now() - 60_000, running.id);
  const before = db.prepare('SELECT started_at FROM exam_sessions WHERE id = ?').get(running.id).started_at;
  const a = await newSession(h);
  const b = await newSession(h, { profiles: ['dyslexia'] });
  const r = await h('POST', '/api/helper/sessions/start-all', {});
  assert.equal(r.status, 200);
  assert.ok(r.data.started >= 2);
  const row = (id) => db.prepare('SELECT status, started_at FROM exam_sessions WHERE id = ?').get(id);
  assert.equal(row(a.id).status, 'active');
  assert.equal(row(b.id).status, 'active');
  assert.equal(row(a.id).started_at, row(b.id).started_at, 'same start time');
  assert.equal(row(running.id).started_at, before, 'an exam already running keeps its start time');
  const log = (await h('GET', `/api/helper/sessions/${a.id}/log`)).data.log.map((e) => e.event);
  assert.ok(log.includes('exam_started'));
  // The student's screen sees the start.
  assert.equal((await student(b.token)('GET', '/api/student/status')).data.status, 'active');
  // Nothing waiting: starts nobody.
  assert.equal((await h('POST', '/api/helper/sessions/start-all', {})).data.started, 0);
  assert.equal((await client()('POST', '/api/helper/sessions/start-all', {})).status, 401);
});

test('timer survives refresh and auto-submits when time runs out', async () => {
  const h = await loggedInHelper();
  const { id, token } = await newSession(h, { durationMin: 1, extraMin: 0 });
  await h('POST', `/api/helper/sessions/${id}/start`, {});
  const s = student(token);
  const t1 = (await s('GET', '/api/student/status')).data.timing.remaining;
  assert.ok(t1 <= 60 && t1 >= 58);
  // Pretend the exam started 2 minutes ago.
  db.prepare('UPDATE exam_sessions SET started_at = ? WHERE id = ?').run(Date.now() - 120_000, id);
  const st = (await s('GET', '/api/student/status')).data;
  assert.equal(st.status, 'submitted');
  assert.equal(st.endReason, 'time_up');
  assert.equal(st.timing.remaining, 0); // never negative
});

test('pause freezes the timer', async () => {
  const h = await loggedInHelper();
  const { id, token } = await newSession(h, { durationMin: 10, extraMin: 0 });
  await h('POST', `/api/helper/sessions/${id}/start`, {});
  await h('POST', `/api/helper/sessions/${id}/pause`, {});
  // Simulate a 5-minute pause.
  db.prepare('UPDATE exam_sessions SET paused_at = paused_at - 300000, started_at = started_at - 300000 WHERE id = ?').run(id);
  await h('POST', `/api/helper/sessions/${id}/resume`, {});
  const rem = (await student(token)('GET', '/api/student/status')).data.timing.remaining;
  assert.ok(rem >= 598, `remaining was ${rem}`);
});

test('helper end locks the exam and releases the sheet', async () => {
  const h = await loggedInHelper();
  const { id, token } = await newSession(h);
  await h('POST', `/api/helper/sessions/${id}/start`, {});
  assert.equal((await h('POST', `/api/helper/sessions/${id}/end`, {})).data.status, 'ended');
  assert.equal((await h('POST', `/api/helper/sessions/${id}/end`, {})).status, 409);
  assert.equal((await student(token)('GET', '/api/student/sheet')).status, 200);
});

test('answer sheets: only the admin downloads them; students and helpers can read them', async () => {
  const h = await loggedInHelper();
  const a = await loggedInHelper('admin');
  const { id, token } = await newSession(h);
  const running = await newSession(h);
  await h('POST', `/api/helper/sessions/${id}/start`, {});
  await h('POST', `/api/helper/sessions/${running.id}/start`, {});
  await h('POST', `/api/helper/sessions/${id}/end`, {});
  // Admin: every finished sheet, for the encrypted download.
  const r = await a('GET', '/api/helper/sheets');
  assert.equal(r.status, 200);
  const ids = r.data.sheets.map((s) => s.session.id);
  assert.ok(ids.includes(id), 'ended exam is included');
  assert.ok(!ids.includes(running.id), 'a running exam is not included (answers not final)');
  // Helper: no download of all sheets.
  assert.equal((await h('GET', '/api/helper/sheets')).status, 403, 'helper cannot download answer sheets');
  assert.equal((await client()('GET', '/api/helper/sheets')).status, 401, 'login needed');
  // One sheet: everyone may read it; only the admin may download / print it.
  const asHelper = await h('GET', `/api/helper/sessions/${id}/sheet`);
  assert.equal(asHelper.status, 200);
  assert.equal(asHelper.data.canDownload, false, 'helper: read only');
  const asStudent = await student(token)('GET', '/api/student/sheet');
  assert.equal(asStudent.status, 200);
  assert.equal(asStudent.data.canDownload, false, 'student: read only');
  assert.equal((await a('GET', `/api/helper/sessions/${id}/sheet`)).data.canDownload, true, 'admin can download');
});

test('helper removes a student: running exams protected, record kept, device locked out', async () => {
  const h = await loggedInHelper();
  const { id, token, joinCode } = await newSession(h);
  await h('POST', `/api/helper/sessions/${id}/start`, {});
  // A running exam cannot be removed.
  assert.equal((await h('DELETE', `/api/helper/sessions/${id}`)).status, 409);
  await h('POST', `/api/helper/sessions/${id}/end`, {});
  assert.equal((await h('DELETE', `/api/helper/sessions/${id}`)).status, 200);
  // Gone from the dashboard (both scopes) and from helper routes.
  for (const scope of ['today', 'all']) {
    const list = (await h('GET', `/api/helper/sessions?scope=${scope}`)).data.sessions;
    assert.ok(!list.some((s) => s.id === id));
  }
  assert.equal((await h('GET', `/api/helper/sessions/${id}`)).status, 404);
  assert.equal((await h('DELETE', `/api/helper/sessions/${id}`)).status, 404);
  // The student device can no longer open it.
  assert.equal((await student(token)('GET', '/api/student/state')).status, 401);
  assert.equal((await client()('POST', '/api/student/join', { code: joinCode })).status, 404);
  // …but the record and its integrity log are kept in the database.
  const row = db.prepare('SELECT removed_at, removed_by FROM exam_sessions WHERE id = ?').get(id);
  assert.ok(row.removed_at && row.removed_by);
  const events = db.prepare('SELECT event FROM integrity_logs WHERE session_id = ?').all(id).map((r) => r.event);
  assert.ok(events.includes('session_removed'));
  // A session that never started can be removed directly.
  const ready = await newSession(h);
  assert.equal((await h('DELETE', `/api/helper/sessions/${ready.id}`)).status, 200);
});

test('teacher builds, publishes and protects papers', async () => {
  const t = client();
  await t('POST', '/api/auth/login', { username: 'teacher', password: 'demo1234' });
  const bad = await t('POST', '/api/papers', { title: '', language: 'en-IN', durationMin: 10, questions: [] });
  assert.equal(bad.status, 400);
  const created = await t('POST', '/api/papers', {
    title: 'Maths quiz',
    subject: 'Maths',
    language: 'ta-IN',
    durationMin: 20,
    instructions: '',
    questions: [{ text: 'இரண்டும் இரண்டும் எவ்வளவு?', marks: 2 }, { text: 'What is 3 x 3?', marks: '' }],
  });
  assert.equal(created.status, 201);
  const pid = created.data.paper.id;
  assert.equal(created.data.paper.status, 'draft');
  assert.equal(created.data.paper.questions[1].marks, null);
  assert.equal((await t('POST', `/api/papers/${pid}/publish`, {})).data.paper.status, 'published');
  // Published papers are view-only until unpublished.
  const edit = { title: 'Maths quiz v2', language: 'ta-IN', durationMin: 20, questions: [{ text: 'இரண்டும் இரண்டும் எவ்வளவு?', marks: 2 }, { text: 'What is 3 x 3?' }] };
  assert.equal((await t('PUT', `/api/papers/${pid}`, edit)).status, 409);
  assert.equal((await t('GET', `/api/papers/${pid}`)).data.paper.title, 'Maths quiz', 'unchanged');
  assert.equal((await t('POST', `/api/papers/${pid}/unpublish`, {})).data.paper.status, 'draft');
  assert.equal((await t('PUT', `/api/papers/${pid}`, { ...edit, title: 'Maths quiz' })).status, 200, 'a draft can be changed');
  assert.equal((await t('POST', `/api/papers/${pid}/publish`, {})).data.paper.status, 'published');
  // The helper in the exam room can read the paper.
  const helperView = await (await loggedInHelper())('GET', `/api/papers/${pid}`);
  assert.equal(helperView.status, 200);
  assert.equal(helperView.data.paper.questions.length, 2);

  // Used papers are frozen.
  const h = await loggedInHelper();
  await h('POST', '/api/helper/sessions', { studentIdentifier: 'T1', profiles: ['motor'], language: 'ta-IN', examId: pid });
  const upd = await t('PUT', `/api/papers/${pid}`, { title: 'X', language: 'en-IN', durationMin: 5, questions: [{ text: 'q' }] });
  assert.equal(upd.status, 409);
  assert.equal((await t('DELETE', `/api/papers/${pid}`)).status, 409);
  const dup = await t('POST', `/api/papers/${pid}/duplicate`, {});
  assert.equal(dup.status, 201);
  assert.equal(dup.data.paper.questions.length, 2);
  assert.equal((await t('DELETE', `/api/papers/${dup.data.paper.id}`)).status, 200);
  // Smart mode is off without a key.
  assert.equal((await t('POST', '/api/papers/smart-transcribe', { audioBase64: 'AAAA' })).status, 501);
});

test('figure questions: picture and answer type saved; map needs a picture; a map answer is saved word for word', async () => {
  const h = await loggedInHelper('admin'); // the admin / exam board makes papers (and may run the room too)
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const base = { title: 'Geography map test', subject: 'Social Science', language: 'en-IN', durationMin: 20 };
  const bad = await h('POST', '/api/papers', { ...base, questions: [{ text: 'Mark Chennai on the map.', marks: 2, answerKind: 'map' }] });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /add the map picture/);
  assert.equal((await h('POST', '/api/papers', { ...base, questions: [{ text: 'Q', figure: 'data:text/html;base64,PGI+', answerKind: 'text' }] })).status, 400, 'only pictures');
  const made = await h('POST', '/api/papers', {
    ...base,
    questions: [
      { text: 'Mark Chennai and Delhi on the map of India.', marks: 2, answerKind: 'map', figure: png },
      { text: 'Draw a circuit with a battery and a bulb.', marks: 3, answerKind: 'draw' },
      { text: 'Name the river shown.', marks: 1, figure: png },
    ],
  });
  assert.equal(made.status, 201);
  const qs = made.data.paper.questions;
  assert.deepEqual(qs.map((q) => q.answerKind), ['map', 'draw', 'text']);
  assert.equal(qs[0].figure, png);
  assert.equal(qs[1].figure, null);
  await h('POST', `/api/papers/${made.data.paper.id}/publish`, {});
  const { id, token } = await newSession(h, { examId: made.data.paper.id });
  await h('POST', `/api/helper/sessions/${id}/start`, {});
  const s = student(token);
  const state = await s('GET', '/api/student/state');
  assert.equal(state.data.questions[0].answerKind, 'map');
  assert.equal(state.data.questions[0].figure, png, 'the student gets the picture');
  const answer = '📍 Chennai — D7 right ⟨47.9, 81.3⟩\n📍 Delhi — C2 ⟨31.3, 18.8⟩';
  assert.equal((await s('PUT', `/api/student/answers/${qs[0].id}`, { text: answer, action: 'figure' })).status, 200);
  assert.equal((await s('GET', '/api/student/state')).data.answers[qs[0].id], answer);
});

test('proctoring: leaving full screen is logged and shown on the dashboard until the student returns', async () => {
  const h = await loggedInHelper();
  const { id, token } = await newSession(h);
  const st = student(token);
  // Before the exam starts, reports are ignored.
  assert.equal((await st('POST', '/api/student/proctor', { event: 'left_fullscreen' })).data.ignored, true);
  await h('POST', `/api/helper/sessions/${id}/start`, {});
  assert.equal((await st('POST', '/api/student/proctor', { event: 'teleported' })).status, 400);
  assert.equal((await st('POST', '/api/student/proctor', { event: 'left_fullscreen' })).status, 200);
  const card = async () => (await h('GET', '/api/helper/sessions')).data.sessions.find((s) => s.id === id);
  let s = await card();
  assert.equal(s.proctor.away, true);
  assert.equal(s.proctor.exits, 1);
  await st('POST', '/api/student/proctor', { event: 'returned_to_exam' });
  await st('POST', '/api/student/proctor', { event: 'blocked_action', kind: 'paste' });
  s = await card();
  assert.equal(s.proctor.away, false, 'back in full screen');
  assert.equal(s.proctor.exits, 1);
  const log = (await h('GET', `/api/helper/sessions/${id}/log`)).data.log.map((e) => e.event);
  assert.ok(['left_fullscreen', 'returned_to_exam', 'blocked_action'].every((e) => log.includes(e)));
});

test('roles: helpers open official papers (QR / encrypted file) and change only their own; the admin makes the rest and sees logs and sheets', async () => {
  const h = await loggedInHelper();
  const a = await loggedInHelper('admin');
  const paper = { title: 'Role test paper', subject: 'Science', language: 'en-IN', durationMin: 10, questions: [{ text: 'What is water made of?', marks: 2 }] };
  const adminPaper = (await a('POST', '/api/papers', paper)).data.paper;
  // Helper: lists and opens every paper.
  const list = await h('GET', '/api/papers');
  assert.equal(list.status, 200);
  assert.equal((await h('GET', `/api/papers/${adminPaper.id}`)).status, 200, 'helper can view a paper');
  // Helper: the QR code / encrypted file flow is open (release time, locked file, key, reading the paper).
  for (const [method, url, body] of [
    ['GET', '/api/papers/locked/999999/info'],
    ['GET', '/api/papers/locked/999999/file'],
    ['POST', '/api/papers/locked/999999/key', {}],
    ['POST', '/api/papers/import?language=en-IN', {}],
  ]) assert.notEqual((await h(method, url, body)).status, 403, `helper may: ${method} ${url}`);
  // Helper: saves the unlocked paper, checks it, publishes it, and may delete only their own drafts.
  const mine = await h('POST', '/api/papers', { ...paper, title: 'Official paper opened with the QR code' });
  assert.equal(mine.status, 201);
  assert.equal((await h('PUT', `/api/papers/${mine.data.paper.id}`, { ...paper, title: 'Official paper, checked' })).status, 200);
  assert.equal((await h('POST', `/api/papers/${mine.data.paper.id}/publish`, {})).status, 200);
  const draft = await h('POST', '/api/papers', paper);
  assert.equal((await h('DELETE', `/api/papers/${draft.data.paper.id}`)).status, 200);
  // Helper: cannot change the admin's papers.
  for (const [method, url, body] of [
    ['PUT', `/api/papers/${adminPaper.id}`, paper],
    ['POST', `/api/papers/${adminPaper.id}/publish`, {}],
    ['POST', `/api/papers/${adminPaper.id}/unpublish`, {}],
    ['POST', `/api/papers/${adminPaper.id}/duplicate`, {}],
    ['DELETE', `/api/papers/${adminPaper.id}`],
  ]) {
    const r = await h(method, url, body);
    assert.equal(r.status, 403, `helper: ${method} ${url}`);
    assert.match(r.data.error, /admin/);
  }
  assert.equal((await h('GET', '/api/board/locked')).status, 403, 'helper cannot use the board page');
  assert.equal((await h('GET', '/api/admin/sheets')).status, 403, 'helper cannot see the admin page');
  assert.equal((await h('GET', '/api/admin/logs/students')).status, 403);
  // Admin: makes and deletes papers, sees logs and sheets.
  assert.equal((await a('DELETE', `/api/papers/${adminPaper.id}`)).status, 200);
  const sheets = await a('GET', '/api/admin/sheets');
  assert.equal(sheets.status, 200);
  assert.ok(Array.isArray(sheets.data.sheets));
  for (const s of sheets.data.sheets) assert.ok(['submitted', 'ended'].includes(s.status) && s.student && s.paper);
  const staff = await a('GET', '/api/admin/logs/staff');
  assert.ok(staff.data.log.some((e) => e.event === 'logged_in'), 'helper logins are in the staff log');
  const students = await a('GET', '/api/admin/logs/students');
  assert.equal(students.status, 200);
  for (const e of students.data.log) assert.ok(e.student && e.paper && e.event);
  assert.equal((await client()('GET', '/api/admin/sheets')).status, 401, 'login needed');
});
