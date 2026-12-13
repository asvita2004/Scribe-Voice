// Student answers. Text is stored exactly as the student produced it – the server never rewrites it.
// Every change keeps the previous version in answer_edit_history and is written to the integrity log.
import { badRequest, conflict, notFound } from '../util.js';

export const ANSWER_ACTIONS = Object.freeze([
  'dictation',
  'delete_last_word',
  'delete_last_sentence',
  'replace',
  'new_paragraph',
  'full_stop',
  'undo',
  'manual_edit',
  'figure', // a mark placed, moved or removed on a figure question (map / diagram)
]);

export const MAX_ANSWER_LENGTH = 20000;

export function createAnswerService(db, integrity) {
  const q = {
    question: db.prepare('SELECT id, position FROM examination_questions WHERE id = ? AND exam_id = ?'),
    get: db.prepare('SELECT * FROM student_answers WHERE session_id = ? AND question_id = ?'),
    insert: db.prepare(
      'INSERT INTO student_answers (session_id, question_id, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ),
    update: db.prepare('UPDATE student_answers SET text = ?, updated_at = ? WHERE id = ?'),
    history: db.prepare(
      'INSERT INTO answer_edit_history (answer_id, action, previous_text, new_text, created_at) VALUES (?, ?, ?, ?, ?)',
    ),
    all: db.prepare('SELECT question_id, text, updated_at FROM student_answers WHERE session_id = ?'),
    editCount: db.prepare(
      `SELECT COUNT(*) AS n FROM answer_edit_history h JOIN student_answers a ON a.id = h.answer_id WHERE a.session_id = ?`,
    ),
  };

  function save(session, questionId, newText, action) {
    if (session.status !== 'active') {
      throw conflict(session.status === 'paused' ? 'The exam is paused. Your answer was not changed.' : 'This exam is finished. Answers can no longer be changed.');
    }
    if (typeof newText !== 'string') throw badRequest('Answer must be text.');
    if (newText.length > MAX_ANSWER_LENGTH) throw badRequest(`Answer is too long (maximum ${MAX_ANSWER_LENGTH} characters).`);
    if (!ANSWER_ACTIONS.includes(action)) throw badRequest('Unknown edit action.');
    const question = q.question.get(questionId, session.exam_id);
    if (!question) throw notFound('Question not found in this exam.');

    const now = Date.now();
    return db.transaction(() => {
      const existing = q.get.get(session.id, questionId);
      const previous = existing ? existing.text : '';
      if (previous === newText) return { changed: false, updatedAt: existing?.updated_at ?? null };
      let answerId;
      if (existing) {
        q.update.run(newText, now, existing.id);
        answerId = existing.id;
      } else {
        answerId = q.insert.run(session.id, questionId, newText, now, now).lastInsertRowid;
      }
      q.history.run(answerId, action, previous, newText, now);
      integrity.log(
        session.id,
        existing ? 'answer_edited' : 'answer_saved',
        { question: question.position, action, length: newText.length },
        'student',
        now,
      );
      return { changed: true, updatedAt: now };
    })();
  }

  function forSession(sessionId) {
    const out = {};
    for (const r of q.all.all(sessionId)) out[r.question_id] = r.text;
    return out;
  }

  return { save, forSession, editCount: (sessionId) => q.editCount.get(sessionId).n };
}
