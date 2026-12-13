// Central configuration. Every value has a safe default so the app starts with no .env file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

const env = process.env;
const isProd = env.NODE_ENV === 'production';
const secret = (env.SESSION_SECRET || '').trim();

export const config = {
  root,
  isProd,
  port: Number(env.PORT) || 3000,
  dataDir: env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.join(root, 'data'),
  // Papers kept in the code, put back after the free hosting wipes the database (see npm run save-papers).
  savedPapersDir: path.join(root, 'server', 'saved-papers'),
  // null means "generate one and persist it in the database".
  sessionSecret: secret && secret !== 'change-me' ? secret : null,
  sessionMaxAgeMs: (Number(env.SESSION_MAX_AGE_HOURS) || 8) * 3600 * 1000,
  // Behind Render/Railway the TLS terminates at a proxy; trust one hop in production.
  trustProxy: env.TRUST_PROXY !== undefined ? env.TRUST_PROXY : isProd ? '1' : '',
  seedDemo: env.SEED_DEMO !== 'false',
  demoPassword: env.DEMO_PASSWORD || 'demo1234',
  demoPin: env.DEMO_PIN || '2468',
  // Show the demo accounts' username, password and PIN on the login page (for judges). Set to false on a real school server.
  showDemoLogin: env.SHOW_DEMO_LOGIN !== 'false',
  wisprApiKey: (env.WISPR_API_KEY || '').trim(),
  wisprApiUrl: (env.WISPR_API_URL || '').trim(),
  // Cloud speech (Sarvam AI). Empty key = browser speech only.
  // New student: only students registered on the Students page can be set up for an exam.
  requireRegisteredStudent: env.REQUIRE_REGISTERED_STUDENT !== 'false',
  sarvamApiKey: (env.SARVAM_API_KEY || '').trim(),
  sarvamTtsModel: env.SARVAM_TTS_MODEL || 'bulbul:v3',
  sarvamTtsSpeaker: env.SARVAM_TTS_SPEAKER || 'kavya',
  sarvamSttModel: env.SARVAM_STT_MODEL || 'saaras:v4',
};
