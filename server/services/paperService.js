// Question papers built by teachers.
import { LANGUAGE_CODES } from '../../public/js/languages.js';
import { badRequest, conflict, notFound, text, integer, oneOf } from '../util.js';
import { questionFromRow } from './questionFormat.js';

export function createPaperService(db) {
  const q = {
    list: db.prepare(
      `SELECT e.*, (SELECT COUNT(*) FROM examination_questions WHERE exam_id = e.id) AS question_count,
              (SELECT COUNT(*) FROM exam_sessions WHERE exam_id = e.id) AS session_count
       FROM examinations e WHERE e.school_id = ? ORDER BY e.updated_at DESC`,
    ),
    get: db.prepare('SELECT * FROM examinations WHERE id = ?'),
    questions: db.prepare('SELECT id, position, text, marks, type, options FROM examination_questions WHERE exam_id = ? ORDER BY position'),
    insert: db.prepare(
      `INSERT INTO examinations (school_id, title, subject, language, duration_min, instructions, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
    ),
    update: db.prepare(
      'UPDATE examinations SET title = ?, subject = ?, language = ?, duration_min = ?, instructions = ?, updated_at = ? WHERE id = ?',
    ),
    setStatus: db.prepare('UPDATE examinations SET status = ?, updated_at = ? WHERE id = ?'),
    deleteQuestions: db.prepare('DELETE FROM examination_questions WHERE exam_id = ?'),
    addQuestion: db.prepare('INSERT INTO examination_questions (exam_id, position, text, marks, type, options) VALUES (?, ?, ?, ?, ?, ?)'),
    sessionCount: db.prepare('SELECT COUNT(*) AS n FROM exam_sessions WHERE exam_id = ?'),
    delete: db.prepare('DELETE FROM examinations WHERE id = ?'),
  };

  function validate(body) {
    const title = text(body.title, { name: 'Title', max: 150 });
    const subject = text(body.subject, { name: 'Subject', max: 80, required: false });
    const language = oneOf(body.language, LANGUAGE_CODES, 'Paper language');
    const durationMin = integer(body.durationMin, { name: 'Duration (minutes)', min: 1, max: 600 });
    const instructions = text(body.instructions, { name: 'Instructions', max: 2000, required: false, multiline: true });
    if (!Array.isArray(body.questions)) throw badRequest('Questions are missing.');
    if (body.questions.length > 100) throw badRequest('A paper can have at most 100 questions.');
    const questions = body.questions.map((qq, i) => ({
      text: text(qq?.text, { name: `Question ${i + 1}`, max: 3000, multiline: true }),
      marks: qq?.marks === '' || qq?.marks == null ? null : integer(qq.marks, { name: `Marks for question ${i + 1}`, min: 0, max: 1000 }),
      ...questionType(qq, i),
    }));
    return { title, subject, language, durationMin, instructions, questions };
  }

  function questionType(qq, i) {
    const type = qq?.type == null || qq.type === '' ? 'long' : oneOf(qq.type, ['mcq', 'short', 'long'], `Type of question ${i + 1}`);
    if (type !== 'mcq') return { type, options: null };
    if (!Array.isArray(qq.options)) throw badRequest(`Question ${i + 1} is multiple choice: add its options.`);
    const options = qq.options.map((o, j) => text(o, { name: `Option ${j + 1} of question ${i + 1}`, max: 500, multiline: true }));
    if (options.length < 2 || options.length > 8) throw badRequest(`Question ${i + 1} needs 2 to 8 options.`);
    return { type, options };
  }

  function owned(id, schoolId) {
    const exam = q.get.get(id);
    if (!exam || exam.school_id !== schoolId) throw notFound('Question paper not found.');
    return exam;
  }

  function full(exam) {
    return {
      id: exam.id,
      title: exam.title,
      subject: exam.subject,
      language: exam.language,
      durationMin: exam.duration_min,
      instructions: exam.instructions,
      status: exam.status,
      updatedAt: exam.updated_at,
      inUse: q.sessionCount.get(exam.id).n > 0,
      questions: q.questions.all(exam.id).map(questionFromRow),
    };
  }

  function writeQuestions(examId, questions) {
    q.deleteQuestions.run(examId);
    questions.forEach((qq, i) => q.addQuestion.run(examId, i + 1, qq.text, qq.marks, qq.type || 'long', qq.options ? JSON.stringify(qq.options) : null));
  }

  return {
    list(schoolId, { publishedOnly = false } = {}) {
      return q
        .list.all(schoolId)
        .filter((e) => !publishedOnly || e.status === 'published')
        .map((e) => ({
          id: e.id,
          title: e.title,
          subject: e.subject,
          language: e.language,
          durationMin: e.duration_min,
          status: e.status,
          questionCount: e.question_count,
          inUse: e.session_count > 0,
          updatedAt: e.updated_at,
        }));
    },
    get(id, schoolId) {
      return full(owned(id, schoolId));
    },
    create(user, body) {
      const v = validate(body);
      const now = Date.now();
      const id = db.transaction(() => {
        const examId = q.insert.run(user.schoolId, v.title, v.subject, v.language, v.durationMin, v.instructions, user.id, now, now).lastInsertRowid;
        writeQuestions(examId, v.questions);
        return examId;
      })();
      return full(q.get.get(id));
    },
    update(id, user, body) {
      const exam = owned(id, user.schoolId);
      // Never change a paper that a student has already sat: their answers point at these questions.
      if (q.sessionCount.get(exam.id).n > 0) {
        throw conflict('This paper has already been used in an exam and cannot be changed. Duplicate it to make a new version.');
      }
      const v = validate(body);
      db.transaction(() => {
        q.update.run(v.title, v.subject, v.language, v.durationMin, v.instructions, Date.now(), exam.id);
        writeQuestions(exam.id, v.questions);
      })();
      return full(q.get.get(exam.id));
    },
    setPublished(id, user, published) {
      const exam = owned(id, user.schoolId);
      if (published && q.questions.all(exam.id).length === 0) throw badRequest('Add at least one question before publishing.');
      q.setStatus.run(published ? 'published' : 'draft', Date.now(), exam.id);
      return full(q.get.get(exam.id));
    },
    duplicate(id, user) {
      const src = full(owned(id, user.schoolId));
      const now = Date.now();
      const newId = db.transaction(() => {
        const examId = q.insert.run(user.schoolId, `${src.title} (copy)`.slice(0, 150), src.subject, src.language, src.durationMin, src.instructions, user.id, now, now).lastInsertRowid;
        writeQuestions(examId, src.questions);
        return examId;
      })();
      return full(q.get.get(newId));
    },
    remove(id, user) {
      const exam = owned(id, user.schoolId);
      if (q.sessionCount.get(exam.id).n > 0) throw conflict('This paper has exam records and cannot be deleted.');
      q.delete.run(exam.id);
    },
  };
}
