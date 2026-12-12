// Helper / teacher login with express-session + bcrypt. Credentials live only in the database.
import express from 'express';
import bcrypt from 'bcryptjs';
import { HttpError, asyncHandler, text } from './util.js';
import { rateLimit } from './middleware/rateLimit.js';

// Constant-time-ish failure: compare against a dummy hash when the user does not exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

/** Logged-in staff only (optionally limited to some roles; an admin may do everything). */
export function requireStaff(...roles) {
  return (req, res, next) => {
    const user = req.session?.user;
    if (!user) return next(new HttpError(401, 'Please log in again (your session has expired).'));
    if (roles.length && !roles.includes(user.role) && user.role !== 'admin') {
      return next(new HttpError(403, 'Your account cannot use this page.'));
    }
    req.user = user;
    next();
  };
}

export function createAuthRouter(db, { loginMaxPerMinute = 10, faces } = {}) {
  const router = express.Router();
  const findUser = db.prepare(
    `SELECT h.*, s.name AS school_name FROM helpers h JOIN schools s ON s.id = h.school_id WHERE h.username = ?`,
  );
  const loginLimiter = rateLimit({ windowMs: 60_000, max: loginMaxPerMinute });

  router.post(
    '/login',
    loginLimiter,
    asyncHandler(async (req, res) => {
      const username = text(req.body?.username, { name: 'Username', max: 60 });
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!password) throw new HttpError(400, 'Password is required.');
      const row = findUser.get(username);
      const ok = await bcrypt.compare(password, row ? row.password_hash : DUMMY_HASH);
      if (!row || !ok) {
        if (row) faces?.logStaff(row.school_id, row.id, 'login_failed');
        throw new HttpError(401, 'Incorrect username or password.');
      }
      const user = {
        id: row.id,
        schoolId: row.school_id,
        schoolName: row.school_name,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
      };
      // New session id on login (prevents session fixation).
      req.session.regenerate((err) => {
        if (err) return res.status(500).json({ error: 'Could not start a session.' });
        req.session.user = user;
        faces?.logStaff(user.schoolId, user.id, 'logged_in');
        res.json({ user });
      });
    }),
  );

  router.post('/logout', (req, res) => {
    const u = req.session?.user;
    if (u) faces?.logStaff(u.schoolId, u.id, 'logged_out');
    req.session.destroy(() => {
      res.clearCookie('pe.sid');
      res.json({ ok: true });
    });
  });

  router.get('/me', requireStaff(), (req, res) => res.json({ user: req.user }));

  return router;
}

/** Check a helper PIN typed on a student's device against every helper of that school. */
export function createPinVerifier(db) {
  const helpers = db.prepare(
    "SELECT id, pin_hash FROM helpers WHERE school_id = ? AND role IN ('helper', 'admin') AND pin_hash IS NOT NULL",
  );
  return async function verifyPin(schoolId, pin) {
    if (typeof pin !== 'string' || !/^\d{4,8}$/.test(pin)) return null;
    for (const h of helpers.all(schoolId)) {
      if (await bcrypt.compare(pin, h.pin_hash)) return h.id;
    }
    return null;
  };
}
