// Admin / exam board: logs of students and helpers, and every student's answer sheet.
// (Question papers and board papers have their own routes; an admin may use those too.)
import express from 'express';
import { requireStaff } from '../auth.js';
import { integer } from '../util.js';

export function createAdminRouter(services) {
  const { db } = services;
  const router = express.Router();
  router.use(requireStaff('admin'));

  const q = {
    studentLogs: db.prepare(
      `SELECT l.id, l.event, l.detail, l.actor, l.created_at, s.id AS session_id, s.mode, st.identifier AS student, e.title AS paper,
              h.display_name AS helper
       FROM integrity_logs l
       JOIN exam_sessions s ON s.id = l.session_id
       JOIN students st ON st.id = s.student_id
       JOIN examinations e ON e.id = s.exam_id
       LEFT JOIN helpers h ON h.id = s.helper_id
       WHERE s.school_id = ?
       ORDER BY l.id DESC LIMIT ?`,
    ),
    sheets: db.prepare(
      `SELECT s.id, s.mode, s.status, s.submitted_at, s.ended_at, s.end_reason, s.removed_at, st.identifier AS student,
              e.title AS paper, e.subject, h.display_name AS helper,
              (SELECT COUNT(*) FROM student_answers a WHERE a.session_id = s.id AND TRIM(a.text) <> '') AS answered,
              (SELECT COUNT(*) FROM examination_questions x WHERE x.exam_id = s.exam_id) AS questions
       FROM exam_sessions s
       JOIN students st ON st.id = s.student_id
       JOIN examinations e ON e.id = s.exam_id
       LEFT JOIN helpers h ON h.id = s.helper_id
       WHERE s.school_id = ? AND s.status IN ('submitted', 'ended')
       ORDER BY COALESCE(s.submitted_at, s.ended_at) DESC, s.id DESC`,
    ),
  };
  const limit = (req) => integer(req.query.limit ?? 500, { name: 'Limit', min: 1, max: 2000 });

  // Helpers' activity: logins, exam room lock, students registered, papers unlocked…
  router.get('/logs/staff', (req, res) => res.json({ log: services.faces.activity(req.user.schoolId, limit(req)) }));

  // Every student's exam events: started, answers saved, help asked, left the screen, face checks…
  router.get('/logs/students', (req, res) =>
    res.json({
      log: q.studentLogs.all(req.user.schoolId, limit(req)).map((r) => ({
        event: r.event,
        detail: r.detail ? JSON.parse(r.detail) : null,
        actor: r.actor,
        at: r.created_at,
        sessionId: r.session_id,
        mode: r.mode,
        student: r.student,
        paper: r.paper,
        helper: r.helper,
      })),
    }),
  );

  // Finished answer sheets (submitted or ended). Each opens at /sheet.html?session=<id> (print / save as PDF).
  router.get('/sheets', (req, res) =>
    res.json({
      sheets: q.sheets.all(req.user.schoolId).map((r) => ({
        sessionId: r.id,
        student: r.student,
        paper: r.paper,
        subject: r.subject,
        helper: r.helper,
        mode: r.mode,
        status: r.status,
        finishedAt: r.submitted_at || r.ended_at,
        endReason: r.end_reason,
        removed: Boolean(r.removed_at),
        answered: r.answered,
        questions: r.questions,
      })),
    }),
  );

  return router;
}
