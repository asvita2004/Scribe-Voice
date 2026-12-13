// Copy the published papers from this computer's database into server/saved-papers/,
// so they come back after the free hosting wipes its database. Then commit and push the folder.
//   npm run save-papers            (published papers only; the built-in sample papers are skipped)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { config } from '../server/config.js';
import { SAMPLE_PAPERS } from '../server/db.js';

const file = path.join(config.dataDir, 'pesi-ezhuthu.db');
if (!fs.existsSync(file)) {
  console.error(`No database at ${file}. Start the app once and publish a paper first.`);
  process.exit(1);
}
const db = new Database(file, { readonly: true, fileMustExist: true });
const samples = new Set(SAMPLE_PAPERS.map((p) => p.title));
const exams = db
  .prepare(
    `SELECT e.* FROM examinations e JOIN schools s ON s.id = e.school_id
     WHERE s.name = 'Demo School' AND e.status = 'published' ORDER BY e.id`,
  )
  .all()
  .filter((e) => !samples.has(e.title));
const questions = db.prepare('SELECT * FROM examination_questions WHERE exam_id = ? ORDER BY position');

fs.mkdirSync(config.savedPapersDir, { recursive: true });
// A paper saved before keeps its file (matched by title), so saving again updates it instead of copying it.
const existing = new Map();
for (const f of fs.readdirSync(config.savedPapersDir).filter((n) => n.endsWith('.json'))) {
  try {
    existing.set(JSON.parse(fs.readFileSync(path.join(config.savedPapersDir, f), 'utf8')).title, f);
  } catch {
    /* unreadable file: leave it */
  }
}
for (const e of exams) {
  const paper = {
    title: e.title,
    subject: e.subject,
    language: e.language,
    durationMin: e.duration_min,
    instructions: e.instructions,
    questions: questions.all(e.id).map((q) => ({
      text: q.text,
      type: q.type,
      marks: q.marks,
      ...(q.options ? { options: JSON.parse(q.options) } : {}),
      ...(q.figure ? { figure: q.figure } : {}),
      ...(q.answer_kind && q.answer_kind !== 'text' ? { answerKind: q.answer_kind } : {}),
    })),
  };
  const ascii = e.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
  const name = existing.get(e.title) || `${ascii || 'paper'}-${crypto.createHash('sha1').update(e.title).digest('hex').slice(0, 6)}.json`;
  fs.writeFileSync(path.join(config.savedPapersDir, name), JSON.stringify(paper, null, 2) + '\n');
  console.log(`saved: ${e.title} (${paper.questions.length} questions) → server/saved-papers/${name}`);
}
console.log(exams.length ? `\n${exams.length} paper(s) saved. Commit and push server/saved-papers/ to keep them on the live site.` : 'No published papers to save (sample papers are already built in).');
