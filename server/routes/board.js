// Exam board (demo): lock a question paper and get its QR key.
// The browser encrypts the file (AES-GCM) before it is sent: the server only ever stores the locked file.
// The key is printed as a QR code and goes inside the sealed packet; it is never sent here.
import express from 'express';
import { requireStaff } from '../auth.js';
import { asyncHandler } from '../util.js';
import { rateLimit } from '../middleware/rateLimit.js';

export function createBoardRouter(services) {
  const { papers } = services;
  const router = express.Router();
  // Demo: any staff login may use the board page. In real use only the exam board would have this page.
  router.use(requireStaff());

  const header = (req, name) => {
    try {
      return decodeURIComponent(req.get(name) || '');
    } catch {
      return '';
    }
  };
  const lockLimiter = rateLimit({ windowMs: 60_000, max: 10, keyFn: (req) => `lock:${req.user.id}`, message: 'Too many uploads. Wait a minute.' });
  router.post(
    '/locked',
    lockLimiter,
    express.raw({ type: () => true, limit: '25mb' }),
    asyncHandler(async (req, res) => {
      const out = papers.createLocked(
        req.user,
        {
          title: header(req, 'X-Title'),
          subject: header(req, 'X-Subject'),
          language: header(req, 'X-Language'),
          fileName: header(req, 'X-File-Name'),
          releaseAt: header(req, 'X-Release-At'),
          releaseKey: header(req, 'X-Release-Key'), // optional: left with the board's key server until the release time
        },
        req.body,
      );
      res.status(201).json(out);
    }),
  );
  router.get('/locked', (req, res) => res.json({ locked: papers.listLocked() }));
  return router;
}
