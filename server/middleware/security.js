// Basic hardening without extra dependencies.
import { HttpError } from '../util.js';

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  // Microphone is allowed for this origin only; nothing else is needed.
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", // inline style attributes only; scripts stay strict
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "media-src 'self' data: blob:",
      "frame-src 'self' blob:; frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
  );
  next();
}

/**
 * CSRF protection for cookie-authenticated APIs: every state-changing request must carry the
 * custom header X-PE (set by /js/api.js). Browsers never let another site send custom headers
 * cross-origin without a CORS preflight, which this server never approves.
 */
export function requireApiHeader(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-PE') !== '1') return next(new HttpError(403, 'Request blocked (missing X-PE header).'));
  next();
}

export function noStore(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  next();
}
