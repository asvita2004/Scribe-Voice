// Question papers built by teachers (helpers), and the board's locked papers (opened with a QR key, or the
// key released online at the exam time).
import { LANGUAGE_CODES } from '../../public/js/languages.js';
import { badRequest, conflict, notFound, text, integer, oneOf, HttpError } from '../util.js';
import { questionFromRow } from './questionFormat.js';

export const ANSWER_KINDS = ['text', 'map', 'draw'];
const FIGURE_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const MAX_FIGURE = 2_000_000; // characters of base64 (≈1.5 MB picture)

export function createPaperService(db) {
  const q = {
    list: db.prepare(
      `SELECT e.*, (SELECT COUNT(*) FROM examination_questions WHERE exam_id = e.id) AS question_count,
              (SELECT COUNT(*) FROM exam_sessions WHERE exam_id = e.id) AS session_count
       FROM examinations e WHERE e.school_id = ? ORDER BY e.updated_at DESC`,
    ),
    get: db.prepare('SELECT * FROM examinations WHERE id = ?'),
    questions: db.prepare('SELECT id, position, text, marks, type, options, figure, answer_kind FROM examination_questions WHERE exam_id = ? ORDER BY position'),
    insert: db.prepare(
      `INSERT INTO examinations (school_id, title, subject, language, duration_min, instructions, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
    ),
    update: db.prepare(
      'UPDATE examinations SET title = ?, subject = ?, language = ?, duration_min = ?, instructions = ?, updated_at = ? WHERE id = ?',
    ),
    setStatus: db.prepare('UPDATE examinations SET status = ?, updated_at = ? WHERE id = ?'),
    deleteQuestions: db.prepare('DELETE FROM examination_questions WHERE exam_id = ?'),
    addQuestion: db.prepare('INSERT INTO examination_questions (exam_id, position, text, marks, type, options, figure, answer_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    sessionCount: db.prepare('SELECT COUNT(*) AS n FROM exam_sessions WHERE exam_id = ?'),
    delete: db.prepare('DELETE FROM examinations WHERE id = ?'),
    addLocked: db.prepare(
      'INSERT INTO locked_papers (title, subject, language, file_name, ciphertext, size, created_by, created_at, release_at, release_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ),
    listLocked: db.prepare('SELECT id, title, subject, language, file_name, size, created_at, release_at, release_key IS NOT NULL AS key_online FROM locked_papers ORDER BY id DESC'),
    getLocked: db.prepare('SELECT * FROM locked_papers WHERE id = ?'),
  };

  function validate(body) {
    const title = text(body.title, { name: 'Title', max: 150 });
    const subject = text(body.subject, { name: 'Subject', max: 80, required: false });
    const language = oneOf(body.language, LANGUAGE_CODES, 'Paper language');
    const durationMin = integer(body.durationMin, { name: 'Duration (minutes)', min: 1, max: 600 });
    const instructions = text(body.instructions, { name: 'Instructions', max: 2000, required: false, multiline: true });
    return { title, subject, language, durationMin, instructions, questions: checkQuestions(body.questions) };
  }

  function checkQuestions(list) {
    if (!Array.isArray(list)) throw badRequest('Questions are missing.');
    if (list.length > 100) throw badRequest('A paper can have at most 100 questions.');
    return list.map((qq, i) => ({
      text: text(qq?.text, { name: `Question ${i + 1}`, max: 3000, multiline: true }),
      marks: qq?.marks === '' || qq?.marks == null ? null : integer(qq.marks, { name: `Marks for question ${i + 1}`, min: 0, max: 1000 }),
      ...questionType(qq, i),
      ...figureOf(qq, i),
    }));
  }

  // A picture with the question (map, diagram, photo), and how it is answered.
  function figureOf(qq, i) {
    let figure = null;
    if (qq?.figure) {
      if (typeof qq.figure !== 'string' || !FIGURE_RE.test(qq.figure)) throw badRequest(`The picture for question ${i + 1} is not a PNG, JPEG or WebP image.`);
      if (qq.figure.length > MAX_FIGURE) throw badRequest(`The picture for question ${i + 1} is too large (at most about 1.5 MB).`);
      figure = qq.figure;
    }
    const answerKind = qq?.answerKind == null || qq.answerKind === '' ? 'text' : oneOf(qq.answerKind, ANSWER_KINDS, `Answer type of question ${i + 1}`);
    if (answerKind === 'map' && !figure) throw badRequest(`Question ${i + 1} is a map question: add the map picture.`);
    return { figure, answerKind };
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
      createdBy: exam.created_by,
      inUse: q.sessionCount.get(exam.id).n > 0,
      questions: q.questions.all(exam.id).map(questionFromRow),
    };
  }

  function writeQuestions(examId, questions) {
    q.deleteQuestions.run(examId);
    questions.forEach((qq, i) =>
      q.addQuestion.run(examId, i + 1, qq.text, qq.marks, qq.type || 'long', qq.options ? JSON.stringify(qq.options) : null, qq.figure || null, qq.answerKind || 'text'),
    );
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
          createdBy: e.created_by,
        }));
    },
    get(id, schoolId) {
      return full(owned(id, schoolId));
    },
    /** Who made this paper (a staff id). */
    ownerOf(id, schoolId) {
      return owned(id, schoolId).created_by;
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
      // A published paper is what students will sit: it is view-only until it is unpublished.
      if (exam.status === 'published') throw conflict('This paper is published, so it is view-only. Unpublish it first to change it.');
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
    // ---------- locked papers from the board (only the encrypted file is stored; the key is in the QR) ----------
    createLocked(user, { title, subject, language, fileName, releaseAt, releaseKey }, file) {
      const t = text(title, { name: 'Title', max: 150 });
      const sub = text(subject, { name: 'Subject', max: 80, required: false });
      const lang = oneOf(language, LANGUAGE_CODES, 'Paper language');
      const name = text(fileName || 'paper.pdf', { name: 'File name', max: 200 });
      if (!Buffer.isBuffer(file) || file.length < 29) throw badRequest('The locked file is missing.');
      const at = releaseAt ? Number(releaseAt) : null;
      if (at != null && (!Number.isFinite(at) || at < 1e12)) throw badRequest('The release time is not valid.');
      // The key for the online release ("key.iv", base64url), kept until the release time.
      const key = releaseKey ? String(releaseKey) : null;
      if (key && !/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{16}$/.test(key)) throw badRequest('The release key is not valid.');
      if (key && !at) throw badRequest('Choose the release time for the online key.');
      const id = q.addLocked.run(t, sub, lang, name, file, file.length, user.id, Date.now(), at, key).lastInsertRowid;
      return { id, title: t, language: lang, releaseAt: at, keyOnline: Boolean(key) };
    },
    listLocked: () =>
      q.listLocked.all().map((l) => ({ id: l.id, title: l.title, subject: l.subject, language: l.language, fileName: l.file_name, size: l.size, createdAt: l.created_at, releaseAt: l.release_at, keyOnline: Boolean(l.key_online) })),
    /**
     * Scheduled release: the key server hands out the key only at the release time (by the server's clock,
     * not the laptop's), and only to a logged-in staff member. Before that: "opens at …".
     */
    releaseKey(id, now = Date.now()) {
      const l = q.getLocked.get(id);
      if (!l) throw notFound('This question paper was not found.');
      if (l.release_at && now < l.release_at) {
        const err = new HttpError(423, 'This question paper is not released yet.');
        err.code = 'not_yet';
        err.releaseAt = l.release_at;
        throw err;
      }
      if (!l.release_key) throw notFound('This paper opens only with the QR key from the sealed envelope.');
      const [key, iv] = l.release_key.split('.');
      return { id: l.id, key, iv, releaseAt: l.release_at };
    },
    lockedInfo(id) {
      const l = q.getLocked.get(id);
      if (!l) throw notFound('This question paper was not found.');
      return { id: l.id, title: l.title, subject: l.subject || '', language: l.language, releaseAt: l.release_at, keyOnline: Boolean(l.release_key) };
    },
    lockedFile(id) {
      const l = q.getLocked.get(id);
      if (!l) throw notFound('Locked paper not found.');
      return l;
    },

    remove(id, user) {
      const exam = owned(id, user.schoolId);
      if (q.sessionCount.get(exam.id).n > 0) throw conflict('This paper has exam records and cannot be deleted.');
      q.delete.run(exam.id);
    },
  };
}
