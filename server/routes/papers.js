// Teacher paper builder API.
import express from 'express';
import { requireStaff } from '../auth.js';
import { asyncHandler, integer, oneOf } from '../util.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { extractPaperText } from '../services/paperImport.js';
import { parsePaper } from '../services/paperParser.js';
import { LANGUAGE_CODES } from '../../public/js/languages.js';

export function createPaperRouter(services) {
  const { papers, wispr, importOptions } = services;
  const router = express.Router();
  router.use(requireStaff('teacher'));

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
      const { text, method, notes } = await extractPaperText(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), {
        name,
        mime: req.get('Content-Type'),
        language,
        ...importOptions,
      });
      const parsed = parsePaper(text, { keep });
      res.json({ ...parsed, method, notes });
    }),
  );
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
