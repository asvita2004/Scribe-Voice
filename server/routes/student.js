// Student exam API. A student device is authorised by the session's secret access token
// (sent in the X-Exam-Token header), never by a password. One token = one student session.
import express from 'express';
import { HttpError, asyncHandler, badRequest, integer, text } from '../util.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { buildAnswerSheet } from './sheet.js';

import { mathsGuard } from '../../public/js/maths.js';

export function createStudentRouter(services) {
  const { exams, answers, assists, integrity, verifyPin, voice, intent } = services;
  const router = express.Router();

  const joinLimiter = rateLimit({ windowMs: 60_000, max: 20 });
  const pinLimiter = rateLimit({ windowMs: 5 * 60_000, max: 8, message: 'Too many PIN attempts. Wait 5 minutes.' });

  // Exchange the 6-character join code (typed on the student phone) for the session token.
  router.post('/join', joinLimiter, (req, res) => {
    const code = text(req.body?.code, { name: 'Exam code', max: 12 }).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const s = exams.byCode(code);
    if (!s || !['ready', 'active', 'paused'].includes(s.status)) {
      throw new HttpError(404, 'No open exam was found for that code. Check the code with your helper.');
    }
    integrity.log(s.id, 'opened_on_device', { via: 'join_code' }, 'student');
    res.json({ url: `/exam.html?t=${encodeURIComponent(s.access_token)}` });
  });

  // Everything below needs a valid exam token.
  router.use((req, res, next) => {
    const s = exams.getByToken(req.get('X-Exam-Token'));
    if (!s) return next(new HttpError(401, 'This exam link is not valid. Ask your helper for a new one.'));
    req.examSession = s;
    next();
  });

  router.get('/state', (req, res) => {
    const s = req.examSession;
    res.json({ ...exams.details(s), answers: answers.forSession(s.id), help: assists.status(s.id), cloudVoice: voice.status(), naturalCommands: Boolean(intent?.enabled), faceRegistered: services.faces.studentRegistered(s.student_id) });
  });

  // Cloud speech for the exam page (only when SARVAM_API_KEY is set). Limits keep one device from running up costs.
  const voiceLimiter = rateLimit({ windowMs: 60_000, max: 90, keyFn: (req) => req.examSession.id, message: 'Too many speech requests. Please slow down.' });
  const voiceOpen = (req) => {
    if (!['ready', 'active', 'paused'].includes(req.examSession.status)) throw new HttpError(409, 'This exam is closed.');
  };

  router.post('/voice/tts', voiceLimiter, asyncHandler(async (req, res) => {
    voiceOpen(req);
    const audio = await voice.tts({ text: req.body?.text, lang: req.body?.lang, pace: req.body?.pace });
    res.set('Cache-Control', 'private, max-age=86400').type('audio/mpeg').send(audio);
  }));

  // Natural command → action. Only the command words are sent (never the answer).
  router.post('/voice/intent', voiceLimiter, asyncHandler(async (req, res) => {
    voiceOpen(req);
    const c = req.body?.context || {};
    const out = await intent.understand(String(req.body?.text || ''), {
      dictating: Boolean(c.dictating),
      confirming: Boolean(c.confirming),
      beginning: Boolean(c.beginning),
      questionCount: Math.min(500, Math.max(1, Number(c.questionCount) || 1)),
    });
    res.json(out);
  }));

  // Maths mode safety net. Only the dictated maths words are sent; the reply is accepted only if every number
  // and letter is exactly what the student said (mathsGuard) – otherwise the word-list result stays.
  router.post('/voice/maths', voiceLimiter, asyncHandler(async (req, res) => {
    voiceOpen(req);
    const spokenText = String(req.body?.text || '').slice(0, 300);
    if (!intent?.enabled) return res.json({ text: null });
    let candidate = '';
    try {
      candidate = await intent.mathsFormat(spokenText);
    } catch {
      return res.json({ text: null });
    }
    res.json({ text: mathsGuard(spokenText, candidate) });
  }));

  // Proctoring reports from the exam page (full screen left, window switched, returned, blocked copy/paste).
  const proctorLimiter = rateLimit({ windowMs: 60_000, max: 60, keyFn: (req) => `proctor:${req.examSession.id}` });
  const PROCTOR_EVENTS = ['left_fullscreen', 'left_exam_window', 'returned_to_exam', 'blocked_action'];
  router.post('/proctor', proctorLimiter, (req, res) => {
    const s = req.examSession;
    const event = String(req.body?.event || '');
    if (!PROCTOR_EVENTS.includes(event)) throw badRequest('Unknown proctoring event.');
    if (s.status !== 'active') return res.json({ ok: true, ignored: true });
    const kind = typeof req.body?.kind === 'string' ? req.body.kind.slice(0, 20) : undefined;
    integrity.log(s.id, event, kind ? { kind } : null, 'student');
    res.json({ ok: true });
  });

  // Face check from the exam page: the live camera compared with the student's registered photo.
  // Only changes are logged (a problem, or the face matching again), not every check.
  const FACE_EVENTS = { match: 'face_verified', mismatch: 'face_mismatch', no_face: 'face_missing', multiple: 'multiple_faces', not_registered: 'face_not_registered' };
  const lastFace = services.db.prepare(`SELECT event FROM integrity_logs WHERE session_id = ? AND event IN ('face_verified', 'face_mismatch', 'face_missing', 'multiple_faces', 'face_not_registered') ORDER BY id DESC LIMIT 1`);
  const faceLimiter = rateLimit({ windowMs: 60_000, max: 20, keyFn: (req) => `face:${req.examSession.id}` });
  router.post('/face', faceLimiter, (req, res) => {
    const s = req.examSession;
    if (!['ready', 'active', 'paused'].includes(s.status)) return res.json({ result: 'closed' });
    const count = Number(req.body?.count) || 0;
    const result = services.faces.checkStudent(s.student_id, { count, descriptor: count === 1 ? req.body?.descriptor : null });
    const event = FACE_EVENTS[result];
    if (lastFace.get(s.id)?.event !== event) integrity.log(s.id, event, count > 1 ? { faces: count } : null, 'system');
    res.json({ result });
  });

  router.post('/voice/stt', voiceLimiter, express.raw({ type: ['audio/*'], limit: '2mb' }), asyncHandler(async (req, res) => {
    voiceOpen(req);
    if (!Buffer.isBuffer(req.body)) throw badRequest('Send the audio as audio/wav.');
    const out = await voice.stt({ audio: req.body, mime: req.get('Content-Type'), lang: String(req.query.lang || '') });
    res.json(out);
  }));

  // Lightweight poll used every few seconds by the exam screen.
  router.get('/status', (req, res) => {
    const s = req.examSession;
    const d = exams.details(s);
    res.json({ status: s.status, endReason: s.end_reason, timing: d.timing, serverNow: d.serverNow, help: assists.status(s.id) });
  });

  router.post('/question', (req, res) => {
    exams.setCurrentQuestion(req.examSession, integer(req.body?.index, { name: 'Question', min: 0, max: 1000 }));
    res.json({ ok: true });
  });

  router.put('/answers/:questionId', (req, res) => {
    const qid = integer(req.params.questionId, { name: 'Question id', min: 1, max: Number.MAX_SAFE_INTEGER });
    const out = answers.save(req.examSession, qid, req.body?.text, req.body?.action);
    res.json(out);
  });

  router.post('/help', (req, res) => {
    res.json(assists.request(req.examSession));
  });

  router.post('/submit', (req, res) => {
    if (req.body?.confirm !== true) throw badRequest('Submission must be confirmed.');
    const s = exams.submit(req.examSession);
    res.json({ status: s.status, submittedAt: s.submitted_at });
  });

  // Helper actions performed on the student's phone. Requires a helper PIN.
  router.post(
    '/helper-action',
    pinLimiter,
    asyncHandler(async (req, res) => {
      const s = req.examSession;
      const action = req.body?.action;
      if (!['start', 'pause', 'resume', 'end', 'face_override'].includes(action)) throw badRequest('Unknown action.');
      const helperId = await verifyPin(s.school_id, req.body?.pin);
      if (!helperId) {
        integrity.log(s.id, 'helper_pin_failed', { action }, 'student');
        throw new HttpError(403, 'Incorrect PIN.');
      }
      if (action === 'face_override') {
        // The helper checked the student in person (e.g. new glasses, poor light) and lets them in.
        integrity.log(s.id, 'face_override', null, `helper:${helperId}`);
        return res.json({ ok: true });
      }
      const updated = exams.transition(s, action, `helper:${helperId}`);
      res.json({ status: updated.status });
    }),
  );

  router.get('/sheet', (req, res) => {
    const s = req.examSession;
    if (!['submitted', 'ended'].includes(s.status)) throw badRequest('The answer sheet is available after you submit.');
    // Students can read their answer sheet; only the admin / exam board downloads or prints it.
    res.json({ ...buildAnswerSheet(services, s), canDownload: false });
  });

  return router;
}
