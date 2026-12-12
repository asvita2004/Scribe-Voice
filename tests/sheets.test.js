// Encrypted answer sheets: password encryption round trip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptSheets, decryptSheets } from '../public/js/sheetcrypto.js';

const bundle = { school: 'Demo School', createdAt: 1, sheets: [{ student: 'Kusuma', questions: [{ number: 1, answer: 'The answer is 15. இது சரி.' }] }] };

test('answer sheets: the right password opens them exactly; the file holds no readable answers', async () => {
  const file = await encryptSheets(bundle, 'correct horse');
  assert.deepEqual(await decryptSheets(file, 'correct horse'), bundle);
  const raw = new TextDecoder('latin1').decode(file);
  assert.ok(!raw.includes('Kusuma') && !raw.includes('answer'), 'no plain text inside');
  const again = await encryptSheets(bundle, 'correct horse');
  assert.notDeepEqual(again, file, 'fresh salt and iv every time');
});

test('answer sheets: wrong password, changed file, other file and short password all fail', async () => {
  const file = await encryptSheets(bundle, 'correct horse');
  await assert.rejects(decryptSheets(file, 'wrong password'), /Wrong password/);
  const changed = file.slice();
  changed[changed.length - 1] ^= 1;
  await assert.rejects(decryptSheets(changed, 'correct horse'), /Wrong password, or the file was changed/);
  await assert.rejects(decryptSheets(new TextEncoder().encode('hello world, not a sheet file at all'), 'x'), /not a Scribe Voice/);
  await assert.rejects(encryptSheets(bundle, 'short'), /at least 8/);
});
