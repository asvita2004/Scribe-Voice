// Helper / invigilator API: create and monitor exam sessions, answer help calls, pause or end exams.
// Helpers can never change a student's answers – there is deliberately no route for that.
import express from 'express';
import { requireStaff } from '../auth.js';
import { badRequest, conflict, integer, text } from '../util.js';
import { buildAnswerSheet } from './sheet.js';
import { rateLimit } from '../middleware/rateLimit.js';

export function createHelperRouter(services) {
  const { exams, assists, papers } = services;
  const router = express.Router();
  router.use(requireStaff('helper'));

  const idParam = (req) => integer(req.params.id, { name: 'Session id', min: 1, max: Number.MAX_SAFE_INTEGER });

  // Students registered in advance (face fingerprint with consent, plus their helper).
  router.get('/students', (req, res) => {
    res.json({ students: services.faces.registeredStudents(req.user.schoolId), staff: services.faces.staffList(req.user.schoolId) });
  });
  router.post('/students', (req, res) => {
    const identifier = text(req.body?.identifier, { name: 'Student name or ID', max: 60 });
    const id = services.faces.registerStudent(req.user, { identifier, descriptor: req.body?.descriptor, consent: req.body?.consent, helperId: req.body?.helperId });
    res.status(201).json({ id });
  });
  router.delete('/students/:id/face', (req, res) => {
    services.faces.removeStudentFace(req.user, integer(req.params.id, { name: 'Student id', min: 1, max: Number.MAX_SAFE_INTEGER }));
    res.json({ ok: true });
  });
  router.get('/activity', (req, res) => res.json({ activity: services.faces.activity(req.user.schoolId, 200) }));

  // The helper's screen is locked to full screen while students are writing: exits and returns are logged.
  const HELPER_EVENTS = ['room_locked', 'room_unlocked', 'left_fullscreen', 'left_exam_window', 'returned_to_exam', 'blocked_action', 'opened_exam_here'];
  const proctorLimiter = rateLimit({ windowMs: 60_000, max: 60, keyFn: (req) => `hp:${req.user.id}` });
  router.post('/proctor', proctorLimiter, (req, res) => {
    const event = req.body?.event;
    if (!HELPER_EVENTS.includes(event)) throw badRequest('Unknown event.');
    const kind = typeof req.body?.kind === 'string' ? req.body.kind.slice(0, 40) : null;
    services.faces.logStaff(req.user.schoolId, req.user.id, event, kind ? { kind } : null);
    res.json({ ok: true });
  });

  router.get('/papers', (req, res) => {
    res.json({ papers: papers.list(req.user.schoolId, { publishedOnly: true }) });
  });

  router.get('/sessions', (req, res) => {
    const scope = req.query.scope === 'all' ? 'all' : 'today';
    res.json({ sessions: exams.listForSchool(req.user.schoolId, scope), serverNow: Date.now() });
  });

  router.post('/sessions', (req, res) => {
    // Only students on the Students page (registered in advance, with consent) can be given an exam.
    const norm = (v) => String(v).trim().replace(/\s+/g, ' ').toLowerCase();
    const name = typeof req.body?.studentIdentifier === 'string' ? req.body.studentIdentifier.trim().replace(/\s+/g, ' ') : '';
    if (services.requireRegisteredStudent && name) {
      const known = services.faces.registeredStudents(req.user.schoolId).some((r) => norm(r.identifier) === norm(name));
      if (!known) throw badRequest(`"${name}" is not a registered student. Register them on the Students page first, then use the same name or roll number here.`);
    }
    const s = exams.create(req.user, req.body || {});
    res.status(201).json({ session: { id: s.id, joinCode: s.join_code, status: s.status, faceRegistered: services.faces.studentRegistered(s.student_id) } });
  });

  router.get('/sessions/:id', (req, res) => {
    const s = exams.getById(idParam(req), req.user.schoolId);
    const d = exams.details(s);
    res.json({ ...d, joinCode: s.join_code, help: assists.status(s.id) });
  });

  // Returns the device link so the helper can open the exam on the phone they are holding.
  router.post('/sessions/:id/open', (req, res) => {
    const s = exams.getById(idParam(req), req.user.schoolId);
    if (!['ready', 'active', 'paused'].includes(s.status)) throw conflict('This exam is already finished.');
    services.integrity.log(s.id, 'opened_on_device', null, `helper:${req.user.id}`);
    res.json({ url: `/exam.html?t=${encodeURIComponent(s.access_token)}` });
  });

  // Start every waiting student at the same moment.
  router.post('/sessions/start-all', (req, res) => {
    res.json({ started: exams.startAll(req.user.schoolId, `helper:${req.user.id}`) });
  });

  router.post('/sessions/:id/:action(start|pause|resume|end)', (req, res) => {
    const s = exams.getById(idParam(req), req.user.schoolId);
    const updated = exams.transition(s, req.params.action, `helper:${req.user.id}`);
    res.json({ status: updated.status });
  });

  // Remove a student from the exam room (record kept for integrity; see examService.remove).
  router.delete('/sessions/:id', (req, res) => {
    const s = exams.getById(idParam(req), req.user.schoolId);
    exams.remove(s, req.user.id);
    res.json({ ok: true });
  });

  router.post('/sessions/:id/help/ack', (req, res) => {
    const s = exams.getById(idParam(req), req.user.schoolId);
    res.json(assists.acknowledge(s, req.user.id));
  });

  router.get('/sessions/:id/log', (req, res) => {
    const s = exams.getById(idParam(req), req.user.schoolId);
    res.json({ log: services.integrity.list(s.id) });
  });

  // The answer sheet is only released once the exam is over, so a helper cannot read
  // (and be tempted to influence) an answer while the student is still writing it.
  router.get('/sessions/:id/sheet', (req, res) => {
    const s = exams.getById(idParam(req), req.user.schoolId);
    if (!['submitted', 'ended'].includes(s.status)) throw badRequest('The answer sheet is available after the exam is submitted or ended.');
    // Helpers can read it; only the admin / exam board downloads or prints it.
    res.json({ ...buildAnswerSheet(services, s), canDownload: req.user.role === 'admin' });
  });

  // Every finished answer sheet in the school (submitted or ended, including students removed from the
  // room – their records are kept). The admin's browser encrypts these with a password and downloads the file.
  // Downloading answer sheets is for the admin / exam board only.
  router.get('/sheets', requireStaff('admin'), (req, res) => {
    const rows = services.db
      .prepare("SELECT * FROM exam_sessions WHERE school_id = ? AND status IN ('submitted', 'ended') ORDER BY COALESCE(submitted_at, ended_at), id")
      .all(req.user.schoolId);
    res.json({ sheets: rows.map((s) => buildAnswerSheet(services, s)) });
  });

  return router;
}
