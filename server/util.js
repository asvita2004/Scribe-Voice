import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const badRequest = (msg) => new HttpError(400, msg);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const conflict = (msg) => new HttpError(409, msg);

export function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

// No 0/O/1/I/L so codes are easy to read aloud and type on a phone.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function randomCode(len = 6) {
  let out = '';
  while (out.length < len) {
    const byte = crypto.randomBytes(1)[0];
    if (byte < 248) out += CODE_ALPHABET[byte % CODE_ALPHABET.length]; // 248 = 8*31, no modulo bias
  }
  return out;
}

export function text(value, { name, max = 200, required = true, multiline = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw badRequest(`${name} is required.`);
    return '';
  }
  if (typeof value !== 'string') throw badRequest(`${name} must be text.`);
  let v = multiline ? value.replace(/\r\n/g, '\n').trim() : value.replace(/\s+/g, ' ').trim();
  if (required && !v) throw badRequest(`${name} is required.`);
  if (v.length > max) throw badRequest(`${name} is too long (maximum ${max} characters).`);
  return v;
}

export function integer(value, { name, min, max }) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw badRequest(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}

export function oneOf(value, allowed, name) {
  if (!allowed.includes(value)) throw badRequest(`${name} is not valid.`);
  return value;
}

export const asyncHandler = (fn) => (req, res, next) => {
  try {
    const out = fn(req, res, next);
    if (out && typeof out.catch === 'function') out.catch(next);
  } catch (err) {
    next(err);
  }
};
