// Student face registration and checks, and the helper log (server side), with made-up 128-number face fingerprints – no photos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../server/db.js';
import { createApp } from '../server/app.js';

let server, base, db, tmp;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pesi-face-'));
  db = openDatabase(tmp, { seedDemo: true, demoPassword: 'demo1234', demoPin: '2468' });
  const { app } = createApp(db, { root: path.resolve('.'), sessionSecret: null, sessionMaxAgeMs: 3600_000, trustProxy: '', loginMaxPerMinute: 1000 });
  server = await new Promise((r) => {
    const s = app.listen(0, () => r(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function client(extra = {}) {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-PE': '1', ...(cookie ? { Cookie: cookie } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
}
// A "face": 128 numbers. The same person = tiny differences; another person = a different face.
const faceOf = (seed) => Array.from({ length: 128 }, (_, i) => { const x = Math.sin(seed * 9301 + i * 49297) * 233280; return (x - Math.floor(x) - 0.5) * 0.3; });
const sameAs = (f) => f.map((v, i) => v + (i % 2 ? 0.004 : -0.004));

test('the helper log records logins and every exit from the locked exam room', async () => {
  const bad = client();
  assert.equal((await bad('POST', '/api/auth/login', { username: 'helper', password: 'wrong-one' })).status, 401);
  const h = client();
  const login = await h('POST', '/api/auth/login', { username: 'helper', password: 'demo1234' });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.faceRequired, undefined, 'no face check for staff');
  for (const event of ['room_locked', 'left_fullscreen', 'returned_to_exam', 'room_unlocked']) {
    assert.equal((await h('POST', '/api/helper/proctor', { event })).status, 200, event);
  }
  assert.equal((await h('POST', '/api/helper/proctor', { event: 'teleported' })).status, 400);
  assert.equal((await client()('POST', '/api/helper/proctor', { event: 'room_locked' })).status, 401, 'staff only');
  const act = (await h('GET', '/api/helper/activity')).data.activity.map((a) => a.event);
  for (const e of ['login_failed', 'logged_in', 'room_locked', 'left_fullscreen', 'returned_to_exam', 'room_unlocked']) assert.ok(act.includes(e), e);
});

test('helpers (who are also the teachers) can make question papers', async () => {
  const h = client();
  await h('POST', '/api/auth/login', { username: 'helper', password: 'demo1234' });
  assert.equal((await h('GET', '/api/papers')).status, 200);
});

test('students are registered in advance with consent, and their helper; the exam checks the live face', async () => {
  const h = client();
  await h('POST', '/api/auth/login', { username: 'helper', password: 'demo1234' });
  const { staff } = (await h('GET', '/api/helper/students')).data;
  const helper = staff.find((s) => s.role === 'helper');
  const reg = { identifier: 'Roll 900', descriptor: faceOf(5), helperId: helper.id };
  assert.equal((await h('POST', '/api/helper/students', { ...reg, consent: false })).status, 400, 'consent is required');
  assert.equal((await h('POST', '/api/helper/students', { ...reg, consent: true })).status, 201);
  const listed = (await h('GET', '/api/helper/students')).data.students.find((s) => s.identifier === 'Roll 900');
  assert.equal(listed.faceRegistered, true);
  assert.equal(listed.helper, helper.name);

  // Exam day: the same roll number is set up; the exam page checks the face.
  const papers = (await h('GET', '/api/helper/papers')).data.papers;
  const s = (await h('POST', '/api/helper/sessions', { studentIdentifier: 'Roll 900', profiles: ['dyslexia'], language: 'en-IN', examId: papers.find((p) => p.language === 'en-IN').id, durationMin: 30 })).data.session;
  await h('POST', `/api/helper/sessions/${s.id}/start`, {});
  const open = await h('POST', `/api/helper/sessions/${s.id}/open`, {});
  const token = new URL(base + open.data.url).searchParams.get('t');
  const st = client({ 'X-Exam-Token': token });
  assert.equal((await st('GET', '/api/student/state')).data.faceRegistered, true);
  const check = async (body) => (await st('POST', '/api/student/face', body)).data.result;
  const card = async () => (await h('GET', '/api/helper/sessions')).data.sessions.find((x) => x.id === s.id).proctor.face;
  assert.equal(await check({ count: 1, descriptor: sameAs(faceOf(5)) }), 'match');
  assert.equal(await check({ count: 1, descriptor: faceOf(6) }), 'mismatch');
  assert.equal(await card(), 'face_mismatch', 'helper sees it');
  assert.equal(await check({ count: 2, descriptor: null }), 'multiple');
  assert.equal(await check({ count: 0 }), 'no_face');
  assert.equal(await check({ count: 1, descriptor: sameAs(faceOf(5)) }), 'match');
  assert.equal(await card(), 'face_verified');
  const log = (await h('GET', `/api/helper/sessions/${s.id}/log`)).data.log.map((e) => e.event);
  for (const e of ['face_verified', 'face_mismatch', 'multiple_faces', 'face_missing']) assert.ok(log.includes(e), e);
  assert.equal(log.filter((e) => e === 'face_verified').length, 2, 'only changes are logged');

  // The registered face can be deleted (e.g. after the exam, or if consent is withdrawn).
  assert.equal((await h('DELETE', `/api/helper/students/${listed.id}/face`)).status, 200);
  assert.equal(await check({ count: 1, descriptor: faceOf(5) }), 'not_registered');
});

test('only registered students can be set up (any capital letters or spaces); the face check finds them', async () => {
  const h = client();
  await h('POST', '/api/auth/login', { username: 'helper', password: 'demo1234' });
  const { staff } = (await h('GET', '/api/helper/students')).data;
  const helper = staff.find((s) => s.role === 'helper');
  assert.equal((await h('POST', '/api/helper/students', { identifier: 'Roll 777', descriptor: faceOf(7), helperId: helper.id, consent: true })).status, 201);
  const papers = (await h('GET', '/api/helper/papers')).data.papers;
  const paper = papers.find((p) => p.language === 'en-IN').id;
  const mk = (studentIdentifier, mode) => h('POST', '/api/helper/sessions', { studentIdentifier, profiles: ['dyslexia'], language: 'en-IN', examId: paper, durationMin: 30, mode });
  const same = (await mk('  roll   777 ')).data.session;
  assert.equal(same.faceRegistered, true, '"roll 777" is the registered "Roll 777"');
  const unknown = await mk('Roll 778');
  assert.equal(unknown.status, 400, 'a name that is not on the Students page is refused');
  assert.match(unknown.data.error, /not a registered student/);
  assert.equal((await mk('Roll 778', 'practice')).status, 400, 'practice too');
  const cards = (await h('GET', '/api/helper/sessions')).data.sessions;
  assert.equal(cards.find((x) => x.id === same.id).faceRegistered, true);
  assert.ok(!cards.some((x) => x.studentIdentifier === 'Roll 778'), 'no session was made');
  // Registering again under another spelling updates the same student, not a second one.
  assert.equal((await h('POST', '/api/helper/students', { identifier: 'ROLL 777', descriptor: faceOf(7), helperId: helper.id, consent: true })).status, 201);
  assert.equal((await h('GET', '/api/helper/students')).data.students.filter((s) => s.identifier.toLowerCase() === 'roll 777').length, 1);
});

test('the browser is allowed to use the camera (face check) and the microphone on this site', async () => {
  const policy = (await fetch(base + '/register.html')).headers.get('permissions-policy');
  assert.match(policy, /camera=\(self\)/);
  assert.match(policy, /microphone=\(self\)/);
});

test('helper PIN lets a student in after a failed face check, and it is logged', async () => {
  const h = client();
  await h('POST', '/api/auth/login', { username: 'helper', password: 'demo1234' });
  const helper = (await h('GET', '/api/helper/students')).data.staff.find((x) => x.role === 'helper');
  assert.equal((await h('POST', '/api/helper/students', { identifier: 'Roll 901', descriptor: faceOf(9), helperId: helper.id, consent: true })).status, 201);
  const papers = (await h('GET', '/api/helper/papers')).data.papers;
  const s = (await h('POST', '/api/helper/sessions', { studentIdentifier: 'Roll 901', profiles: ['dyslexia'], language: 'en-IN', examId: papers.find((p) => p.language === 'en-IN').id, durationMin: 30 })).data.session;
  const open = await h('POST', `/api/helper/sessions/${s.id}/open`, {});
  const st = client({ 'X-Exam-Token': new URL(base + open.data.url).searchParams.get('t') });
  assert.equal((await st('POST', '/api/student/helper-action', { action: 'face_override', pin: '0000' })).status, 403);
  assert.equal((await st('POST', '/api/student/helper-action', { action: 'face_override', pin: '2468' })).status, 200);
  const log = (await h('GET', `/api/helper/sessions/${s.id}/log`)).data.log.map((e) => e.event);
  assert.ok(log.includes('face_override'));
  assert.ok(log.includes('helper_pin_failed'));
});
