// The board's locked papers: QR key and encrypted package with scheduled release (server side).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../server/db.js';
import { createApp } from '../server/app.js';

let server, base, db, tmp;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pesi-seal-'));
  db = openDatabase(tmp, { seedDemo: true, demoPassword: 'demo1234', demoPin: '2468' });
  const { app } = createApp(db, { root: path.resolve('.'), sessionSecret: null, sessionMaxAgeMs: 3600_000, trustProxy: '', loginMaxPerMinute: 1000, requireRegisteredStudent: false });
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
  return async (method, url, body, headers = {}) => {
    const raw = body instanceof Uint8Array;
    const res = await fetch(base + url, {
      method,
      headers: { 'X-PE': '1', ...(raw ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}), ...extra, ...headers },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, data: type.includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer()) };
  };
}
// The admin / exam board locks and unlocks board papers (helpers only view papers).
async function helper() {
  const h = client();
  await h('POST', '/api/auth/login', { username: 'admin', password: 'demo1234' });
  return h;
}
test('QR key: the board stores only the locked file; the school downloads it to unlock in the browser', async () => {
  const h = await helper();
  const lockedBytes = Uint8Array.from({ length: 64 }, (_, i) => (i * 37) % 256); // stands in for an encrypted file
  const up = await h('POST', '/api/board/locked', lockedBytes, { 'Content-Type': 'application/octet-stream', 'X-Title': encodeURIComponent('Board Maths'), 'X-Language': 'en-IN', 'X-File-Name': 'maths.pdf' });
  assert.equal(up.status, 201);
  assert.equal((await client()('POST', '/api/board/locked', lockedBytes, { 'X-Title': 'x', 'X-Language': 'en-IN' })).status, 401, 'staff only');
  assert.ok((await h('GET', '/api/board/locked')).data.locked.some((l) => l.id === up.data.id && l.title === 'Board Maths'));
  const file = await h('GET', `/api/papers/locked/${up.data.id}/file`);
  assert.deepEqual(Array.from(file.data), Array.from(lockedBytes), 'the locked file comes back unchanged (it is unlocked in the browser)');
  assert.equal((await client()('GET', `/api/papers/locked/${up.data.id}/file`)).status, 401, 'logged-in staff only');
});

test('encrypted package: the board key server gives the key only at the release time, to logged-in staff', async () => {
  const h = await helper();
  const locked = Uint8Array.from({ length: 64 }, (_, i) => (i * 11) % 256);
  const key = 'A'.repeat(43);
  const iv = 'B'.repeat(16);
  const lock = (headers) => h('POST', '/api/board/locked', locked, { 'Content-Type': 'application/octet-stream', 'X-Title': 'Chemistry', 'X-Language': 'en-IN', 'X-File-Name': 'chem.pdf', ...headers });
  assert.equal((await lock({ 'X-Release-Key': `${key}.${iv}` })).status, 400, 'an online key needs a release time');
  assert.equal((await lock({ 'X-Release-At': String(Date.now() + 3600_000), 'X-Release-Key': 'short.key' })).status, 400, 'bad key');
  const up = await lock({ 'X-Release-At': String(Date.now() + 3600_000), 'X-Release-Key': `${key}.${iv}` });
  assert.equal(up.status, 201);
  const info = (await h('GET', `/api/papers/locked/${up.data.id}/info`)).data;
  assert.equal(info.keyOnline, true);
  assert.ok(info.releaseAt > info.serverNow);
  // Before the release time: refused (and logged).
  const early = await h('POST', `/api/papers/locked/${up.data.id}/key`, {});
  assert.equal(early.status, 423);
  assert.equal(early.data.releaseAt, info.releaseAt);
  assert.equal((await client()('POST', `/api/papers/locked/${up.data.id}/key`, {})).status, 401, 'logged-in staff only');
  // At the release time: the key is handed out.
  db.prepare('UPDATE locked_papers SET release_at = ? WHERE id = ?').run(Date.now() - 1000, up.data.id);
  const on = await h('POST', `/api/papers/locked/${up.data.id}/key`, {});
  assert.equal(on.status, 200);
  assert.deepEqual([on.data.key, on.data.iv], [key, iv]);
  const act = (await h('GET', '/api/helper/activity')).data.activity.map((a) => a.event);
  assert.ok(act.includes('paper_key_refused') && act.includes('paper_key_released'));
  // A paper locked without the online key opens only with the QR code.
  const qrOnly = await lock({});
  assert.equal((await h('POST', `/api/papers/locked/${qrOnly.data.id}/key`, {})).status, 404);
});
