// Builds the Express application. Kept separate from index.js so tests can run it on a temp database.
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import { SqliteSessionStore } from './sessionStore.js';
import { ensureSessionSecret } from './db.js';
import { createAuthRouter, createPinVerifier } from './auth.js';
import { securityHeaders, requireApiHeader, noStore } from './middleware/security.js';
import { createIntegrityService } from './services/integrityService.js';
import { createExamService } from './services/examService.js';
import { createAnswerService } from './services/answerService.js';
import { createAssistService } from './services/assistService.js';
import { createPaperService } from './services/paperService.js';
import { createWisprService } from './services/wispr.js';
import { createVoiceService } from './services/voice.js';
import { createIntentService } from './services/intent.js';
import { rateLimit } from './middleware/rateLimit.js';
import { asyncHandler } from './util.js';
import { createHelperRouter } from './routes/helper.js';
import { createStudentRouter } from './routes/student.js';
import { createPaperRouter } from './routes/papers.js';
import { LANGUAGES } from '../public/js/languages.js';
import { PROFILES } from '../public/js/profiles.js';

export function createApp(db, config) {
  const integrity = createIntegrityService(db);
  const services = {
    db,
    integrity,
    exams: createExamService(db, integrity),
    answers: createAnswerService(db, integrity),
    assists: createAssistService(db, integrity),
    papers: createPaperService(db),
    wispr: createWisprService({ apiKey: config.wisprApiKey, apiUrl: config.wisprApiUrl }),
    verifyPin: createPinVerifier(db),
    // Natural voice commands ("Hey, start the exam"): a language model picks the action. Same Sarvam key.
    intent: createIntentService({ apiKey: config.sarvamApiKey || '', fetchImpl: config.intentFetch }),
    // Document reading (OCR) for uploaded question papers uses the same Sarvam key.
    importOptions: { apiKey: config.sarvamApiKey || '', fetchImpl: config.importFetch },
    voice: createVoiceService({
      apiKey: config.sarvamApiKey,
      dataDir: config.dataDir,
      ttsModel: config.sarvamTtsModel || 'bulbul:v3',
      ttsSpeaker: config.sarvamTtsSpeaker || 'kavya',
      sttModel: config.sarvamSttModel || 'saaras:v4',
      fetchImpl: config.voiceFetch,
    }),
  };

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  const store = new SqliteSessionStore(db, { defaultMaxAgeMs: config.sessionMaxAgeMs });
  app.locals.sessionStore = store;

  app.use(securityHeaders);
  app.use(express.json({ limit: '2mb' }));

  const sessionMiddleware = session({
    name: 'pe.sid',
    secret: ensureSessionSecret(db, config.sessionSecret),
    store,
    resave: false,
    saveUninitialized: false,
    rolling: true, // inactivity timeout: each request extends the session
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: 'auto', // Secure flag whenever the request arrived over HTTPS
      maxAge: config.sessionMaxAgeMs,
    },
  });

  const api = express.Router();
  api.use(noStore);
  api.use(requireApiHeader);

  api.get('/health', (req, res) => res.json({ ok: true }));
  api.get('/config', (req, res) =>
    res.json({
      languages: LANGUAGES,
      profiles: Object.values(PROFILES).map(({ id, label, short, description, available, phase }) => ({ id, label, short, description, available, phase })),
      smartMode: services.wispr.status(),
      cloudVoice: services.voice.status(),
      // Demo accounts. The password and PIN are included only for a demo server (SHOW_DEMO_LOGIN, on by default),
      // so judges can log in without the README. Real schools set SEED_DEMO=false or SHOW_DEMO_LOGIN=false.
      demo: config.seedDemo
        ? {
            helper: 'helper',
            teacher: 'teacher',
            ...(config.showDemoLogin !== false ? { password: config.demoPassword || 'demo1234', pin: config.demoPin || '2468' } : {}),
          }
        : null,
    }),
  );

  // Start-page tour voice commands ("Hey, next please"). No login – limited per address, short text only.
  const tourLimiter = rateLimit({ windowMs: 60_000, max: 30, message: 'Too many voice commands. Please wait a moment.' });
  api.get('/tour/voice', (req, res) => res.json({ natural: services.intent.enabled }));
  api.post('/tour/voice', tourLimiter, asyncHandler(async (req, res) => res.json(await services.intent.understandTour(String(req.body?.text || '')))));

  // Student routes are token-authenticated and do not need the cookie session.
  api.use('/student', createStudentRouter(services));
  api.use('/auth', sessionMiddleware, createAuthRouter(db, { loginMaxPerMinute: config.loginMaxPerMinute ?? 10 }));
  api.use('/helper', sessionMiddleware, createHelperRouter(services));
  api.use('/papers', sessionMiddleware, createPaperRouter(services));

  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use('/api', api);

  app.use(
    express.static(path.join(config.root, 'public'), {
      extensions: ['html'],
      setHeaders(res, file) {
        if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );

  // JSON errors for the API; friendly text otherwise.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500 && ![501, 503, 504].includes(status)) console.error(err); // 501/503/504: optional services, logged where they fail
    const message = status >= 500 ? 'Something went wrong on the server. Please try again.' : err.message;
    if (req.path.startsWith('/api/')) return res.status(status).json({ error: message });
    res.status(status).type('text').send(message);
  });

  return { app, services };
}
