// Locking a question paper for the board, and unlocking it in the exam hall with the QR key.
//
// The board's browser encrypts the paper file with a fresh random key (AES-GCM, 256 bits, Web Crypto).
// Only the encrypted file is uploaded. The key is printed as a QR code that goes inside the sealed packet:
//   SV1.<locked paper id>.<key>.<iv>        (key and iv in base64url)
// Without the QR code nobody can read the paper – not the school, not someone who copies the file, and not
// the Scribe Voice server.

const PREFIX = 'SV1';

const toB64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromB64url(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Encrypt a file. Returns the locked bytes and the key + iv for the QR code. */
export async function lockFile(bytes) {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, bytes));
  return { locked, key: toB64url(key), iv: toB64url(iv) };
}

export const qrText = (id, key, iv) => `${PREFIX}.${id}.${key}.${iv}`;

/** Read the text of a QR key. Returns { id, key, iv } or null if it is not a Scribe Voice key. */
export function parseQr(text) {
  const m = String(text || '').trim().match(/^SV1\.(\d+)\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{16})$/);
  return m ? { id: Number(m[1]), key: m[2], iv: m[3] } : null;
}

/** Unlock a locked file with the key from the QR code. Throws if the key is wrong (or the file was changed). */
export async function unlockFile(locked, { key, iv }) {
  const k = await crypto.subtle.importKey('raw', fromB64url(key), 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(iv) }, k, locked));
}
