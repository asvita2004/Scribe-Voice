// Exam sessions: creation, the server-authoritative timer, and status transitions.
// The server owns the clock, so refreshing or reconnecting a phone never resets the timer.
import { AVAILABLE_PROFILE_IDS, OPTION_KEYS, resolveProfile } from '../../public/js/profiles.js';
import { LANGUAGE_CODES } from '../../public/js/languages.js';
import { HttpError, badRequest, conflict, notFound, randomCode, randomToken, text, integer, oneOf } from '../util.js';
import { questionFromRow } from './questionFormat.js';

/** Remaining / elapsed seconds for a session row at time `now` (ms). Never negative. */
export function computeTiming(s, now = Date.now()) {
  const total = s.base_duration_sec + s.extra_time_sec;
  if (!s.started_at) return { total, elapsed: 0, remaining: total };
  let ref = now;
  if (s.status === 'paused' && s.paused_at) ref = s.paused_at;
  else if (s.status === 'submitted' && s.submitted_at) ref = s.submitted_at;
  else if (s.status === 'ended' && s.ended_at) ref = s.ended_at;
  const elapsed = Math.min(total, Math.max(0, Math.floor((ref - s.started_at) / 1000) - s.paused_total_sec));
  return { total, elapsed, remaining: total - elapsed };
}

export function createExamService(db, integrity) {
  const q = {
    byId: db.prepare('SELECT * FROM exam_sessions WHERE id = ?'),
    // Removed sessions can no longer be opened from a student device.
    byToken: db.prepare('SELECT * FROM exam_sessions WHERE access_token = ? AND removed_at IS NULL'),
    byCode: db.prepare('SELECT * FROM exam_sessions WHERE join_code = ? AND removed_at IS NULL'),
    markRemoved: db.prepare('UPDATE exam_sessions SET removed_at = ?, removed_by = ? WHERE id = ?'),
    codeExists: db.prepare('SELECT 1 FROM exam_sessions WHERE join_code = ?'),
    exam: db.prepare('SELECT * FROM examinations WHERE id = ?'),
    questions: db.prepare('SELECT id, position, text, marks, type, options, figure, answer_kind FROM examination_questions WHERE exam_id = ? ORDER BY position'),
    student: db.prepare('SELECT * FROM students WHERE id = ?'),
    findStudent: db.prepare(`SELECT id FROM students WHERE school_id = ? AND identifier = ? COLLATE NOCASE ORDER BY (NOT EXISTS (SELECT 1 FROM face_profiles f WHERE f.person_type = 'student' AND f.person_id = students.id)), id LIMIT 1`),
    addStudent: db.prepare('INSERT INTO students (school_id, identifier, created_at) VALUES (?, ?, ?)'),
    insert: db.prepare(
      `INSERT INTO exam_sessions (school_id, exam_id, student_id, helper_id, profiles, language, options, mode,
         base_duration_sec, extra_time_sec, access_token, join_code, created_at)
       VALUES (@school_id, @exam_id, @student_id, @helper_id, @profiles, @language, @options, @mode,
         @base_duration_sec, @extra_time_sec, @access_token, @join_code, @created_at)`,
    ),
    setStatus: db.prepare(
      `UPDATE exam_sessions SET status = @status, started_at = @started_at, paused_at = @paused_at,
         paused_total_sec = @paused_total_sec, submitted_at = @submitted_at, ended_at = @ended_at,
         end_reason = @end_reason WHERE id = @id`,
    ),
    setQuestion: db.prepare('UPDATE exam_sessions SET current_question = ? WHERE id = ?'),
    listForSchool: db.prepare(
      `SELECT s.*, st.identifier AS student_identifier, e.title AS exam_title, h.display_name AS helper_name,
         (SELECT COUNT(*) FROM examination_questions WHERE exam_id = s.exam_id) AS question_count,
         (SELECT COUNT(*) FROM student_answers WHERE session_id = s.id AND length(trim(text)) > 0) AS answered_count,
         (SELECT MIN(requested_at) FROM assistance_requests WHERE session_id = s.id AND acknowledged_at IS NULL) AS help_pending_since,
         (SELECT COUNT(*) FROM integrity_logs WHERE session_id = s.id AND event IN ('left_fullscreen', 'left_exam_window')) AS proctor_exits,
         (SELECT event FROM integrity_logs WHERE session_id = s.id AND event IN ('left_fullscreen', 'left_exam_window', 'returned_to_exam') ORDER BY id DESC LIMIT 1) AS proctor_last,
         (SELECT MAX(created_at) FROM integrity_logs WHERE session_id = s.id AND event IN ('left_fullscreen', 'left_exam_window')) AS proctor_left_at,
         EXISTS (SELECT 1 FROM face_profiles f WHERE f.person_type = 'student' AND f.person_id = s.student_id) AS face_registered,
         (SELECT event FROM integrity_logs WHERE session_id = s.id AND event IN ('face_verified', 'face_mismatch', 'face_missing', 'multiple_faces', 'face_not_registered') ORDER BY id DESC LIMIT 1) AS face_last
       FROM exam_sessions s
       JOIN students st ON st.id = s.student_id
       JOIN examinations e ON e.id = s.exam_id
       JOIN helpers h ON h.id = s.helper_id
       WHERE s.school_id = ? AND s.removed_at IS NULL AND (? = 'all' OR s.status IN ('ready', 'active', 'paused') OR s.created_at > ?)
       ORDER BY s.created_at DESC
       LIMIT 200`,
    ),
  };

  function newJoinCode() {
    for (let i = 0; i < 20; i++) {
      const code = randomCode(6);
      if (!q.codeExists.get(code)) return code;
    }
    throw new Error('Could not allocate a join code');
  }

  /** If an active exam has run out of time, submit it automatically. Returns the fresh row. */
  function refresh(s) {
    if (!s || s.status !== 'active') return s;
    const t = computeTiming(s);
    if (t.remaining > 0) return s;
    const submittedAt = s.started_at + (t.total + s.paused_total_sec) * 1000;
    db.transaction(() => {
      q.setStatus.run({ ...s, status: 'submitted', submitted_at: submittedAt, end_reason: 'time_up' });
      integrity.log(s.id, 'time_expired', null, 'system', submittedAt);
      integrity.log(s.id, 'exam_submitted', { reason: 'time_up' }, 'system', submittedAt);
    })();
    return q.byId.get(s.id);
  }

  function getById(id, schoolId) {
    const s = q.byId.get(id);
    if (!s || s.removed_at || (schoolId !== undefined && s.school_id !== schoolId)) throw notFound('Exam session not found.');
    return refresh(s);
  }

  /**
   * Remove a student from the exam room. A running exam must be ended first, so a student is never
   * cut off mid-answer without their answers being locked and logged. The record itself is kept.
   */
  function remove(s, helperId) {
    s = refresh(s);
    if (['active', 'paused'].includes(s.status)) throw conflict('This exam is still running. End it before removing the student.');
    const now = Date.now();
    db.transaction(() => {
      q.markRemoved.run(now, helperId, s.id);
      integrity.log(s.id, 'session_removed', { status: s.status }, `helper:${helperId}`, now);
    })();
  }

  function getByToken(token) {
    if (typeof token !== 'string' || token.length < 20) return null;
    return refresh(q.byToken.get(token) || null);
  }

  function create(helper, body) {
    const identifier = text(body.studentIdentifier, { name: 'Student name or ID', max: 80 });
    const profiles = Array.isArray(body.profiles) ? [...new Set(body.profiles)] : [];
    if (!profiles.length) throw badRequest('Select at least one disability profile.');
    for (const p of profiles) {
      if (!AVAILABLE_PROFILE_IDS.includes(p)) throw badRequest(`Profile "${p}" is not available in this version.`);
    }
    const language = oneOf(body.language, LANGUAGE_CODES, 'Exam language');
    const examId = integer(body.examId, { name: 'Question paper', min: 1, max: Number.MAX_SAFE_INTEGER });
    const exam = q.exam.get(examId);
    if (!exam || exam.school_id !== helper.schoolId) throw badRequest('Question paper not found.');
    if (exam.status !== 'published') throw badRequest('Only published question papers can be used for an exam.');
    // Questions are read and shown in the student's language, so the paper must be written in it.
    if (exam.language !== language) {
      throw badRequest('This question paper is in a different language. Choose a paper written in the student\'s language.');
    }
    if (!q.questions.all(examId).length) throw badRequest('This question paper has no questions.');
    const durationMin = body.durationMin == null || body.durationMin === ''
      ? exam.duration_min
      : integer(body.durationMin, { name: 'Duration (minutes)', min: 1, max: 600 });
    const extraMin = body.extraMin == null || body.extraMin === ''
      ? 0
      : integer(body.extraMin, { name: 'Extra time (minutes)', min: 0, max: 300 });
    const mode = body.mode === 'practice' ? 'practice' : 'exam';
    const options = {};
    for (const k of OPTION_KEYS) if (typeof body.options?.[k] === 'boolean') options[k] = body.options[k];

    const now = Date.now();
    return db.transaction(() => {
      let studentId = q.findStudent.get(helper.schoolId, identifier)?.id;
      if (!studentId) studentId = q.addStudent.run(helper.schoolId, identifier, now).lastInsertRowid;
      const id = q.insert.run({
        school_id: helper.schoolId,
        exam_id: examId,
        student_id: studentId,
        helper_id: helper.id,
        profiles: JSON.stringify(profiles),
        language,
        options: JSON.stringify(options),
        mode,
        base_duration_sec: durationMin * 60,
        extra_time_sec: extraMin * 60,
        access_token: randomToken(24),
        join_code: newJoinCode(),
        created_at: now,
      }).lastInsertRowid;
      integrity.log(id, 'session_created', { profiles, language, examId, durationMin, extraMin, mode }, `helper:${helper.id}`, now);
      return q.byId.get(id);
    })();
  }

  /** Apply a helper action. `actor` is e.g. "helper:3". */
  function transition(s, action, actor) {
    s = refresh(s);
    const now = Date.now();
    const next = { ...s };
    let event;
    switch (action) {
      case 'start':
        if (s.status !== 'ready') throw conflict('This exam has already started.');
        Object.assign(next, { status: 'active', started_at: now });
        event = 'exam_started';
        break;
      case 'pause':
        if (s.status !== 'active') throw conflict('Only a running exam can be paused.');
        Object.assign(next, { status: 'paused', paused_at: now });
        event = 'exam_paused';
        break;
      case 'resume':
        if (s.status !== 'paused') throw conflict('This exam is not paused.');
        Object.assign(next, {
          status: 'active',
          paused_at: null,
          paused_total_sec: s.paused_total_sec + Math.floor((now - s.paused_at) / 1000),
        });
        event = 'exam_resumed';
        break;
      case 'end': {
        if (!['ready', 'active', 'paused'].includes(s.status)) throw conflict('This exam is already finished.');
        // Freeze the clock at the moment of ending (account for an open pause).
        const extraPause = s.status === 'paused' ? Math.floor((now - s.paused_at) / 1000) : 0;
        Object.assign(next, {
          status: 'ended',
          ended_at: now,
          paused_at: null,
          paused_total_sec: s.paused_total_sec + extraPause,
          end_reason: 'ended_by_helper',
        });
        event = 'exam_ended';
        break;
      }
      default:
        throw badRequest('Unknown action.');
    }
    db.transaction(() => {
      q.setStatus.run(next);
      integrity.log(s.id, event, null, actor, now);
    })();
    return q.byId.get(s.id);
  }

  /**
   * "Start all": every waiting student of this school starts at the same moment (one timestamp, one
   * transaction), so nobody gets a head start. Returns how many were started.
   */
  function startAll(schoolId, actor) {
    const now = Date.now();
    const waiting = q.listForSchool.all(schoolId, 'today', now).filter((r) => r.status === 'ready').map((r) => q.byId.get(r.id));
    db.transaction(() => {
      for (const s of waiting) {
        q.setStatus.run({ ...s, status: 'active', started_at: now });
        integrity.log(s.id, 'exam_started', { together: waiting.length }, actor, now);
      }
    })();
    return waiting.length;
  }

  function submit(s) {
    s = refresh(s);
    if (s.status === 'submitted') return s; // idempotent
    if (s.status !== 'active') throw conflict(s.status === 'paused' ? 'The exam is paused.' : 'This exam is not running.');
    const now = Date.now();
    db.transaction(() => {
      q.setStatus.run({ ...s, status: 'submitted', submitted_at: now, end_reason: 'submitted_by_student' });
      integrity.log(s.id, 'exam_submitted', { reason: 'student' }, 'student', now);
    })();
    return q.byId.get(s.id);
  }

  function setCurrentQuestion(s, index) {
    const questions = q.questions.all(s.exam_id);
    if (!Number.isInteger(index) || index < 0 || index >= questions.length) throw badRequest('No such question.');
    if (!['active', 'paused'].includes(s.status)) return;
    q.setQuestion.run(index, s.id);
    integrity.log(s.id, 'question_accessed', { question: index + 1 }, 'student');
  }

  function details(s) {
    const exam = q.exam.get(s.exam_id);
    const questions = q.questions.all(s.exam_id).map(questionFromRow);
    const student = q.student.get(s.student_id);
    const profileIds = JSON.parse(s.profiles);
    const options = JSON.parse(s.options);
    return {
      session: {
        id: s.id,
        status: s.status,
        mode: s.mode,
        language: s.language,
        profiles: profileIds,
        options,
        profile: resolveProfile(profileIds, options),
        currentQuestion: s.current_question,
        studentIdentifier: student.identifier,
        endReason: s.end_reason,
        createdAt: s.created_at,
        faceRegistered: Boolean(s.face_registered),
        startedAt: s.started_at,
        submittedAt: s.submitted_at,
        endedAt: s.ended_at,
        baseDurationSec: s.base_duration_sec,
        extraTimeSec: s.extra_time_sec,
      },
      exam: {
        id: exam.id,
        title: exam.title,
        subject: exam.subject,
        language: exam.language,
        instructions: exam.instructions,
      },
      questions,
      timing: computeTiming(s),
      serverNow: Date.now(),
    };
  }

  function listForSchool(schoolId, scope = 'today') {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    return q.listForSchool.all(schoolId, scope, startOfDay.getTime()).map((row) => {
      const s = refresh(row) === row ? row : { ...row, ...q.byId.get(row.id) };
      return {
        id: s.id,
        studentIdentifier: s.student_identifier,
        examId: s.exam_id,
        examTitle: s.exam_title,
        helperName: s.helper_name,
        profiles: JSON.parse(s.profiles),
        language: s.language,
        mode: s.mode,
        status: s.status,
        joinCode: s.join_code,
        timing: computeTiming(s),
        questionCount: s.question_count,
        answeredCount: s.answered_count,
        helpPendingSince: s.help_pending_since,
        // Out of the exam screen right now (only matters while the exam runs).
        proctor: {
          exits: s.proctor_exits || 0,
          away: s.status === 'active' && (s.proctor_last === 'left_fullscreen' || s.proctor_last === 'left_exam_window'),
          leftAt: s.proctor_left_at || null,
          // Latest face check while the exam runs: face_mismatch / face_missing / multiple_faces are problems.
          face: s.status === 'active' ? s.face_last || null : null,
        },
        endReason: s.end_reason,
        createdAt: s.created_at,
        faceRegistered: Boolean(s.face_registered),
      };
    });
  }

  return { refresh, getById, getByToken, remove, byCode: (c) => refresh(q.byCode.get(c) || null), create, transition, startAll, submit, setCurrentQuestion, details, listForSchool, questionsFor: (examId) => q.questions.all(examId) };
}

export { HttpError };
