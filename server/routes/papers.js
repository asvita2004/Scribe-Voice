// Teacher paper builder API.
import express from 'express';
import { requireStaff } from '../auth.js';
import { HttpError, asyncHandler, integer, oneOf } from '../util.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { extractPaperText } from '../services/paperImport.js';
import { parsePaper } from '../services/paperParser.js';
import { attachFigures } from '../services/paperFigures.js';
import { LANGUAGE_CODES } from '../../public/js/languages.js';

export function createPaperRouter(services) {
  const { papers, wispr, importOptions } = services;
  const router = express.Router();
  router.use(requireStaff('teacher', 'helper'));
  // Helpers see every paper. At the exam centre they also open the board's official paper – with the QR code
  // from the sealed envelope or the board's encrypted file – read it into questions, check it, save and publish
  // it, and may change or delete only the papers they made themselves. Making papers from scratch, ordinary
  // uploads in the page, and changing the admin's papers are for the admin / exam board (and teacher accounts).
  const HELPER_OPEN = [
    ['GET', /^\/(?:\d+)?$/], // the list and one paper
    ['GET', /^\/locked\/\d+\/(?:info|file)$/], // the locked official paper and its release time
    ['POST', /^\/locked\/\d+\/key$/], // the board's key, at the release time
    ['POST', /^\/import$/], // read the unlocked official paper into questions
    ['POST', /^\/$/], // save it as a new paper
  ];
  const HELPER_OWN = [['PUT', /^\/(\d+)$/], ['POST', /^\/(\d+)\/publish$/], ['DELETE', /^\/(\d+)$/]];
  router.use((req, res, next) => {
    if (req.user.role !== 'helper') return next();
    if (HELPER_OPEN.some(([m, re]) => req.method === m && re.test(req.path))) return next();
    for (const [m, re] of HELPER_OWN) {
      const hit = req.method === m && re.exec(req.path);
      if (hit && papers.ownerOf(Number(hit[1]), req.user.schoolId) === req.user.id) return next();
    }
    next(new HttpError(403, 'Helpers can open official papers with the QR code or encrypted file, and change only the papers they opened. Other papers are changed by the admin / exam board.'));
  });

  const id = (req) => integer(req.params.id, { name: 'Paper id', min: 1, max: Number.MAX_SAFE_INTEGER });

  router.get('/', (req, res) => res.json({ papers: papers.list(req.user.schoolId) }));

  // Upload a paper (Word, PDF, photo or text) → questions for the teacher to review. Nothing is saved here.
  const importLimiter = rateLimit({ windowMs: 60_000, max: 10, keyFn: (req) => `import:${req.user.id}`, message: 'Too many uploads. Wait a minute.' });
  router.post(
    '/import',
    importLimiter,
    express.raw({ type: () => true, limit: '25mb' }),
    asyncHandler(async (req, res) => {
      const language = oneOf(req.query.language || 'en-IN', LANGUAGE_CODES, 'Paper language');
      const keep = oneOf(req.query.keep || (language === 'en-IN' ? 'en' : 'native'), ['native', 'en', 'both'], 'Language to keep');
      let name = 'paper';
      try {
        name = decodeURIComponent(req.get('X-File-Name') || 'paper').slice(0, 200);
      } catch {
        /* keep default */
      }
      const { text, method, notes, figures } = await extractPaperText(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), {
        name,
        mime: req.get('Content-Type'),
        language,
        forceOcr: req.query.ocr === '1',
        ...importOptions,
      });
      const parsed = attachFigures(parsePaper(text, { keep }), figures);
      if (parsed.figuresFound) {
        notes.push(
          parsed.figuresAttached === parsed.figuresFound
            ? `Found ${parsed.figuresFound} picture(s) and put each with its question – check them, and choose "Mark places on the picture" for map questions.`
            : `Found ${parsed.figuresFound} picture(s); ${parsed.figuresAttached} were put with their question. Add the others with 🖼 Add picture.`,
        );
      }
      res.json({ ...parsed, method, notes });
    }),
  );
  // Encrypted package: its release time, and the key (online release) once the time has come.
  router.get('/locked/:id/info', (req, res) => res.json({ ...papers.lockedInfo(id(req)), serverNow: Date.now() }));
  const keyLimiter = rateLimit({ windowMs: 60_000, max: 20, keyFn: (req) => `key:${req.user.id}` });
  router.post('/locked/:id/key', keyLimiter, (req, res) => {
    try {
      const out = papers.releaseKey(id(req));
      services.faces.logStaff(req.user.schoolId, req.user.id, 'paper_key_released', { paper: out.id });
      res.json(out);
    } catch (e) {
      if (e.code === 'not_yet') {
        services.faces.logStaff(req.user.schoolId, req.user.id, 'paper_key_refused', { paper: id(req), reason: 'too early' });
        return res.status(423).json({ error: e.message, code: e.code, releaseAt: e.releaseAt, serverNow: Date.now() });
      }
      throw e;
    }
  });

  // The government's locked paper (encrypted). It is unlocked in the browser with the QR key from the envelope.
  router.get('/locked/:id/file', (req, res) => {
    const l = papers.lockedFile(id(req));
    res.set('Content-Type', 'application/octet-stream');
    res.set('X-File-Name', encodeURIComponent(l.file_name));
    res.set('X-Title', encodeURIComponent(l.title));
    res.set('X-Language', l.language);
    res.send(l.ciphertext);
  });
  router.post('/', (req, res) => res.status(201).json({ paper: papers.create(req.user, req.body || {}) }));
  router.get('/:id', (req, res) => res.json({ paper: papers.get(id(req), req.user.schoolId) }));
  router.put('/:id', (req, res) => res.json({ paper: papers.update(id(req), req.user, req.body || {}) }));
  router.post('/:id/publish', (req, res) => res.json({ paper: papers.setPublished(id(req), req.user, true) }));
  router.post('/:id/unpublish', (req, res) => res.json({ paper: papers.setPublished(id(req), req.user, false) }));
  router.post('/:id/duplicate', (req, res) => res.status(201).json({ paper: papers.duplicate(id(req), req.user) }));
  router.delete('/:id', (req, res) => {
    papers.remove(id(req), req.user);
    res.json({ ok: true });
  });

  // Optional Smart-mode dictation for teachers (disabled unless Wispr is configured).
  router.post(
    '/smart-transcribe',
    asyncHandler(async (req, res) => {
      const audio = req.body?.audioBase64;
      if (typeof audio !== 'string' || !audio) return res.status(400).json({ error: 'Audio is missing.' });
      const out = await wispr.transcribe({ audioBase64: audio, language: req.body?.language, context: req.body?.context });
      res.json(out);
    }),
  );

  return router;
}
