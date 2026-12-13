// Papers kept in the code come back after the free hosting wipes the database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../server/db.js';
import { config } from '../server/config.js';

const titles = (db) => db.prepare("SELECT title FROM examinations WHERE status = 'published'").all().map((r) => r.title);

test('saved papers are put back on start, once, with options', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pe-saved-'));
  const papers = path.join(dir, 'papers');
  fs.mkdirSync(papers);
  fs.writeFileSync(path.join(papers, 'one.json'), JSON.stringify({
    title: 'Saved Test Paper', subject: 'Science', language: 'en-IN', durationMin: 30, instructions: 'Answer all.',
    questions: [
      { text: 'Which planet is largest?', type: 'mcq', marks: 1, options: ['Mars', 'Jupiter', 'Venus', 'Earth'] },
      { text: 'Explain evaporation.', type: 'long', marks: 5 },
    ],
  }));
  fs.writeFileSync(path.join(papers, 'broken.json'), '{ not json');

  let db = openDatabase(path.join(dir, 'data'), { savedPapersDir: papers });
  assert.ok(titles(db).includes('Saved Test Paper'));
  const q = db.prepare("SELECT q.* FROM examination_questions q JOIN examinations e ON e.id = q.exam_id WHERE e.title = 'Saved Test Paper' ORDER BY position").all();
  assert.equal(q.length, 2);
  assert.deepEqual(JSON.parse(q[0].options), ['Mars', 'Jupiter', 'Venus', 'Earth']);
  db.close();

  db = openDatabase(path.join(dir, 'data'), { savedPapersDir: papers }); // restart: no copies
  assert.equal(titles(db).filter((t) => t === 'Saved Test Paper').length, 1);
  db.close();

  db = openDatabase(path.join(dir, 'wiped'), { savedPapersDir: papers }); // wiped database
  assert.ok(titles(db).includes('Saved Test Paper'));
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the papers kept in the code all load', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pe-saved-'));
  const db = openDatabase(path.join(dir, 'data'), { savedPapersDir: config.savedPapersDir });
  const files = fs.readdirSync(config.savedPapersDir).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    const p = JSON.parse(fs.readFileSync(path.join(config.savedPapersDir, f), 'utf8'));
    assert.ok(titles(db).includes(p.title), f);
    for (const q of p.questions) {
      assert.ok(['mcq', 'short', 'long'].includes(q.type), `${f}: ${q.type}`);
      if (q.type === 'mcq') assert.ok(q.options?.length >= 2, `${f}: options`);
    }
  }
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
