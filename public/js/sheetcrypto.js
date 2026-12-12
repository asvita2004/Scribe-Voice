// Password-encrypted answer sheets (.svsheets). Runs in the helper's browser, so the password and the
// readable answers never leave that computer – only the encrypted file does.
//
// File: "SVS1" | salt (16 bytes) | iv (12 bytes) | AES-GCM-256( gzip( JSON ) )
// Key:  PBKDF2-SHA-256, 310,000 iterations, from the password and the salt.
// AES-GCM also detects any change to the file: a wrong password or an altered file both fail to open.

const MAGIC = [0x53, 0x56, 0x53, 0x31]; // "SVS1"
const ITERATIONS = 310000;
export const MIN_PASSWORD = 8;

async function deriveKey(password, salt, usage) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/** Encrypt any JSON-able value with a password. Returns the file bytes. */
export async function encryptSheets(value, password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) throw new Error(`The password must be at least ${MIN_PASSWORD} characters.`);
  const plain = await pipe(new TextEncoder().encode(JSON.stringify(value)), new CompressionStream('gzip'));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, 'encrypt');
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const out = new Uint8Array(4 + 16 + 12 + sealed.length);
  out.set(MAGIC, 0);
  out.set(salt, 4);
  out.set(iv, 20);
  out.set(sealed, 32);
  return out;
}

/** Open a .svsheets file. Throws a readable error for a wrong password, a changed file or another file type. */
export async function decryptSheets(bytes, password) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 33 || MAGIC.some((m, i) => b[i] !== m)) throw new Error('This is not a Scribe Voice answer-sheet file (.svsheets).');
  const key = await deriveKey(String(password || ''), b.slice(4, 20), 'decrypt');
  let plain;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(20, 32) }, key, b.slice(32)));
  } catch {
    throw new Error('Wrong password, or the file was changed.');
  }
  return JSON.parse(new TextDecoder().decode(await pipe(plain, new DecompressionStream('gzip'))));
}

