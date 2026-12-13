// SQLite database: schema migrations (tracked with PRAGMA user_version) and the demo school seed.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { randomToken } from './util.js';

const MIGRATIONS = [
  // v1 – initial schema
  `
  CREATE TABLE app_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE http_sessions (
    sid     TEXT PRIMARY KEY,
    sess    TEXT NOT NULL,
    expires INTEGER NOT NULL
  );
  CREATE INDEX idx_http_sessions_expires ON http_sessions(expires);

  CREATE TABLE schools (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  -- Staff accounts. role = helper (runs exam rooms) | teacher (builds papers) | admin (both).
  CREATE TABLE helpers (
    id            INTEGER PRIMARY KEY,
    school_id     INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('helper', 'teacher', 'admin')),
    password_hash TEXT NOT NULL,
    pin_hash      TEXT,
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX idx_helpers_school ON helpers(school_id);

  -- Students are stored by an anonymised identifier chosen by the school (e.g. roll number).
  CREATE TABLE students (
    id         INTEGER PRIMARY KEY,
    school_id  INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
    identifier TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (school_id, identifier)
  );

  CREATE TABLE examinations (
    id           INTEGER PRIMARY KEY,
    school_id    INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
    title        TEXT NOT NULL,
    subject      TEXT NOT NULL DEFAULT '',
    language     TEXT NOT NULL,
    duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 1 AND 600),
    instructions TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    created_by   INTEGER REFERENCES helpers(id) ON DELETE SET NULL,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
  );
  CREATE INDEX idx_exams_school ON examinations(school_id, status);

  CREATE TABLE examination_questions (
    id       INTEGER PRIMARY KEY,
    exam_id  INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    text     TEXT NOT NULL,
    marks    INTEGER,
    UNIQUE (exam_id, position)
  );

  CREATE TABLE exam_sessions (
    id                INTEGER PRIMARY KEY,
    school_id         INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
    exam_id           INTEGER NOT NULL REFERENCES examinations(id),
    student_id        INTEGER NOT NULL REFERENCES students(id),
    helper_id         INTEGER NOT NULL REFERENCES helpers(id),
    profiles          TEXT NOT NULL,              -- JSON array of profile ids
    language          TEXT NOT NULL,              -- answer / command language, e.g. ta-IN
    options           TEXT NOT NULL DEFAULT '{}', -- JSON: highContrast, largeText, handsFree, largeButtons
    mode              TEXT NOT NULL DEFAULT 'exam' CHECK (mode IN ('exam', 'practice')),
    base_duration_sec INTEGER NOT NULL,
    extra_time_sec    INTEGER NOT NULL DEFAULT 0,
    status            TEXT NOT NULL DEFAULT 'ready'
                      CHECK (status IN ('ready', 'active', 'paused', 'submitted', 'ended')),
    access_token      TEXT NOT NULL UNIQUE,
    join_code         TEXT NOT NULL UNIQUE,
    current_question  INTEGER NOT NULL DEFAULT 0,
    created_at        INTEGER NOT NULL,
    started_at        INTEGER,
    paused_at         INTEGER,
    paused_total_sec  INTEGER NOT NULL DEFAULT 0,
    submitted_at      INTEGER,
    ended_at          INTEGER,
    end_reason        TEXT
  );
  CREATE INDEX idx_sessions_school_status ON exam_sessions(school_id, status);
  CREATE INDEX idx_sessions_student ON exam_sessions(student_id);

  CREATE TABLE student_answers (
    id          INTEGER PRIMARY KEY,
    session_id  INTEGER NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
    question_id INTEGER NOT NULL REFERENCES examination_questions(id),
    text        TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    UNIQUE (session_id, question_id)
  );

  CREATE TABLE answer_edit_history (
    id            INTEGER PRIMARY KEY,
    answer_id     INTEGER NOT NULL REFERENCES student_answers(id) ON DELETE CASCADE,
    action        TEXT NOT NULL,
    previous_text TEXT NOT NULL,
    new_text      TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX idx_history_answer ON answer_edit_history(answer_id, created_at);

  CREATE TABLE assistance_requests (
    id              INTEGER PRIMARY KEY,
    session_id      INTEGER NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
    requested_at    INTEGER NOT NULL,
    acknowledged_at INTEGER,
    acknowledged_by INTEGER REFERENCES helpers(id) ON DELETE SET NULL
  );
  CREATE INDEX idx_assist_session ON assistance_requests(session_id, acknowledged_at);

  CREATE TABLE integrity_logs (
    id         INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
    event      TEXT NOT NULL,
    detail     TEXT,
    actor      TEXT NOT NULL DEFAULT 'system',  -- student | helper:<id> | system
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_integrity_session ON integrity_logs(session_id, created_at);
  `,
  // v2 – helpers can remove a student from the exam room. The record is kept (exam integrity),
  // only hidden from the dashboard and closed to the student's device.
  `
  ALTER TABLE exam_sessions ADD COLUMN removed_at INTEGER;
  ALTER TABLE exam_sessions ADD COLUMN removed_by INTEGER REFERENCES helpers(id);
  `,
  // v3 – question types: multiple choice (with options), short answer, long answer.
  `
  ALTER TABLE examination_questions ADD COLUMN type TEXT NOT NULL DEFAULT 'long' CHECK (type IN ('mcq', 'short', 'long'));
  ALTER TABLE examination_questions ADD COLUMN options TEXT;
  UPDATE examination_questions SET type = 'short' WHERE marks IS NOT NULL AND marks <= 3;
  `,
  // v4 – face registration (only a 128-number face fingerprint, never a photo), each student's assigned
  // helper and teacher, and a log of staff activity.
  `
  ALTER TABLE students ADD COLUMN helper_id INTEGER REFERENCES helpers(id);
  ALTER TABLE students ADD COLUMN teacher_id INTEGER REFERENCES helpers(id);
  CREATE TABLE face_profiles (
    id            INTEGER PRIMARY KEY,
    person_type   TEXT NOT NULL CHECK (person_type IN ('student', 'staff')),
    person_id     INTEGER NOT NULL,
    descriptor    TEXT NOT NULL,
    consent       INTEGER NOT NULL DEFAULT 0,
    registered_by INTEGER REFERENCES helpers(id),
    created_at    INTEGER NOT NULL,
    UNIQUE (person_type, person_id)
  );
  CREATE TABLE staff_activity (
    id         INTEGER PRIMARY KEY,
    school_id  INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
    helper_id  INTEGER REFERENCES helpers(id),
    event      TEXT NOT NULL,
    detail     TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_staff_activity ON staff_activity(school_id, id);
  `,
  // v5 – sealed papers. A sealed paper has no questions until the seal is opened in the exam hall: the
  // helper scans the printed paper, or scans the board's QR key that unlocks a locked (encrypted) file.
  // locked_papers holds only the encrypted file; the key exists only in the QR code inside the packet.
  `
  CREATE TABLE locked_papers (
    id         INTEGER PRIMARY KEY,
    title      TEXT NOT NULL,
    subject    TEXT NOT NULL DEFAULT '',
    language   TEXT NOT NULL,
    file_name  TEXT NOT NULL,
    ciphertext BLOB NOT NULL,
    size       INTEGER NOT NULL,
    created_by INTEGER REFERENCES helpers(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
  );
  ALTER TABLE examinations ADD COLUMN seal TEXT CHECK (seal IN ('scan', 'qr'));
  ALTER TABLE examinations ADD COLUMN locked_paper_id INTEGER REFERENCES locked_papers(id);
  ALTER TABLE examinations ADD COLUMN seal_opened_at INTEGER;
  ALTER TABLE examinations ADD COLUMN seal_opened_by INTEGER REFERENCES helpers(id);
  ALTER TABLE examinations ADD COLUMN released_at INTEGER;
  ALTER TABLE examinations ADD COLUMN released_by INTEGER REFERENCES helpers(id);
  `,
  // v6 – scheduled release. The board can leave the key with its key server, which hands it out only at
  // the release time and only to a logged-in helper. (The QR key in the sealed envelope stays the offline way.)
  `
  ALTER TABLE locked_papers ADD COLUMN release_at INTEGER;
  ALTER TABLE locked_papers ADD COLUMN release_key TEXT;
  `,
  // v7 – figure questions: a picture shown with the question (map, diagram, photo) and how it is answered:
  // 'text' (written), 'map' (mark places on a grid over the picture) or 'draw' (draw on a grid by voice).
  `
  ALTER TABLE examination_questions ADD COLUMN figure TEXT;
  ALTER TABLE examination_questions ADD COLUMN answer_kind TEXT NOT NULL DEFAULT 'text';
  `,
];

export function openDatabase(dataDir, { seedDemo = true, demoPassword = 'demo1234', demoPin = '2468', savedPapersDir = null } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, 'pesi-ezhuthu.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  if (seedDemo) {
    seed(db, { demoPassword, demoPin });
    if (savedPapersDir) restoreSavedPapers(db, savedPapersDir);
  }
  return db;
}

function migrate(db) {
  const current = db.pragma('user_version', { simple: true });
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export function getSetting(db, key) {
  return db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key)?.value ?? null;
}

export function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

/** Returns the configured secret, or a random one generated once and kept in the database. */
export function ensureSessionSecret(db, configured) {
  if (configured) return configured;
  let s = getSetting(db, 'session_secret');
  if (!s) {
    s = randomToken(48);
    setSetting(db, 'session_secret', s);
  }
  return s;
}

export const SAMPLE_PAPERS = [
  {
    title: 'Science – Practice Paper',
    subject: 'Science',
    language: 'en-IN',
    duration: 30,
    instructions: 'Answer all questions. Speak clearly. You can edit your answer at any time before you submit.',
    questions: [
      ['What is photosynthesis? Explain in two or three sentences.', 5],
      ['Name the three states of matter and give one example of each.', 3],
      ['Why do we see lightning before we hear thunder?', 4],
      ['Describe one way to save water at home.', 3],
    ],
  },
  {
    title: 'அறிவியல் – பயிற்சித் தாள்',
    subject: 'அறிவியல்',
    language: 'ta-IN',
    duration: 30,
    instructions: 'எல்லா கேள்விகளுக்கும் பதில் சொல்லுங்கள். சமர்ப்பிக்கும் முன் உங்கள் பதிலைத் திருத்தலாம்.',
    questions: [
      ['ஒளிச்சேர்க்கை என்றால் என்ன? இரண்டு அல்லது மூன்று வாக்கியங்களில் விளக்குக.', 5],
      ['பொருளின் மூன்று நிலைகளைக் குறிப்பிட்டு, ஒவ்வொன்றுக்கும் ஓர் எடுத்துக்காட்டு தருக.', 3],
      ['இடி ஓசை கேட்பதற்கு முன் மின்னல் ஏன் தெரிகிறது?', 4],
      ['வீட்டில் தண்ணீரைச் சேமிக்கும் ஒரு வழியை விவரிக்கவும்.', 3],
    ],
  },
  {
    title: 'विज्ञान – अभ्यास प्रश्न पत्र',
    subject: 'विज्ञान',
    language: 'hi-IN',
    duration: 30,
    instructions: 'सभी प्रश्नों के उत्तर दीजिए। जमा करने से पहले आप अपना उत्तर बदल सकते हैं।',
    questions: [
      ['प्रकाश संश्लेषण क्या है? दो या तीन वाक्यों में समझाइए।', 5],
      ['पदार्थ की तीन अवस्थाओं के नाम लिखिए और प्रत्येक का एक उदाहरण दीजिए।', 3],
      ['बादल गरजने की आवाज़ सुनने से पहले हमें बिजली क्यों दिखाई देती है?', 4],
      ['घर में पानी बचाने का एक तरीका बताइए।', 3],
    ],
  },
  {
    title: 'বিজ্ঞান – অনুশীলন প্রশ্নপত্র',
    subject: 'বিজ্ঞান',
    language: 'bn-IN',
    duration: 30,
    instructions: 'সব প্রশ্নের উত্তর দাও। জমা দেওয়ার আগে তুমি তোমার উত্তর বদলাতে পারো।',
    questions: [
      ['সালোকসংশ্লেষ কী? দুই বা তিনটি বাক্যে ব্যাখ্যা করো।', 5],
      ['পদার্থের তিনটি অবস্থার নাম লেখো এবং প্রতিটির একটি উদাহরণ দাও।', 3],
      ['বজ্রপাতের শব্দ শোনার আগে আমরা বিদ্যুৎ চমকাতে দেখি কেন?', 4],
      ['বাড়িতে জল বাঁচানোর একটি উপায় বর্ণনা করো।', 3],
    ],
  },
  {
    title: 'విజ్ఞాన శాస్త్రం – అభ్యాస ప్రశ్నాపత్రం',
    subject: 'విజ్ఞాన శాస్త్రం',
    language: 'te-IN',
    duration: 30,
    instructions: 'అన్ని ప్రశ్నలకు సమాధానం చెప్పండి. సమర్పించే ముందు మీ సమాధానాన్ని మార్చుకోవచ్చు.',
    questions: [
      ['కిరణజన్య సంయోగక్రియ అంటే ఏమిటి? రెండు లేదా మూడు వాక్యాలలో వివరించండి.', 5],
      ['పదార్థం యొక్క మూడు స్థితుల పేర్లు చెప్పి, ప్రతిదానికి ఒక ఉదాహరణ ఇవ్వండి.', 3],
      ['ఉరుము వినిపించకముందే మెరుపు ఎందుకు కనిపిస్తుంది?', 4],
      ['ఇంట్లో నీటిని ఆదా చేసే ఒక మార్గాన్ని వివరించండి.', 3],
    ],
  },
  {
    title: 'विज्ञान – सराव प्रश्नपत्रिका',
    subject: 'विज्ञान',
    language: 'mr-IN',
    duration: 30,
    instructions: 'सर्व प्रश्नांची उत्तरे द्या. सबमिट करण्यापूर्वी तुम्ही तुमचे उत्तर बदलू शकता.',
    questions: [
      ['प्रकाशसंश्लेषण म्हणजे काय? दोन किंवा तीन वाक्यांत स्पष्ट करा.', 5],
      ['पदार्थाच्या तीन अवस्थांची नावे लिहा आणि प्रत्येकाचे एक उदाहरण द्या.', 3],
      ['ढगांचा गडगडाट ऐकू येण्याआधी आपल्याला वीज का दिसते?', 4],
      ['घरी पाणी वाचवण्याचा एक मार्ग सांगा.', 3],
    ],
  },
];

/** The demo admin / exam board account: papers, logs and answer sheets. Added to older demo databases too. */
function ensureDemoAdmin(db, { demoPassword, demoPin }) {
  const school = db.prepare("SELECT id FROM schools WHERE name = 'Demo School' ORDER BY id LIMIT 1").get();
  if (!school || db.prepare("SELECT 1 FROM helpers WHERE username = 'admin'").get()) return;
  db.prepare(
    `INSERT INTO helpers (school_id, username, display_name, role, password_hash, pin_hash, created_at)
     VALUES (?, 'admin', 'Demo Admin (Board)', 'admin', ?, ?, ?)`,
  ).run(school.id, bcrypt.hashSync(demoPassword, 10), bcrypt.hashSync(demoPin, 10), Date.now());
}

function seed(db, { demoPassword, demoPin }) {
  if (db.prepare('SELECT COUNT(*) AS n FROM schools').get().n > 0) {
    ensureDemoAdmin(db, { demoPassword, demoPin });
    return addMissingSamplePapers(db);
  }
  const now = Date.now();
  db.transaction(() => {
    const schoolId = db
      .prepare('INSERT INTO schools (name, created_at) VALUES (?, ?)')
      .run('Demo School', now).lastInsertRowid;
    const pwHash = bcrypt.hashSync(demoPassword, 10);
    const pinHash = bcrypt.hashSync(demoPin, 10);
    const addStaff = db.prepare(
      `INSERT INTO helpers (school_id, username, display_name, role, password_hash, pin_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    addStaff.run(schoolId, 'helper', 'Demo Helper', 'helper', pwHash, pinHash, now);
    const teacherId = addStaff.run(schoolId, 'teacher', 'Demo Teacher', 'teacher', pwHash, pinHash, now).lastInsertRowid;
    addStaff.run(schoolId, 'admin', 'Demo Admin (Board)', 'admin', pwHash, pinHash, now);

    const addExam = db.prepare(
      `INSERT INTO examinations (school_id, title, subject, language, duration_min, instructions, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'published', ?, ?, ?)`,
    );
    const addQ = db.prepare('INSERT INTO examination_questions (exam_id, position, text, marks, type) VALUES (?, ?, ?, ?, ?)');
    for (const p of SAMPLE_PAPERS) {
      const examId = addExam.run(schoolId, p.title, p.subject, p.language, p.duration, p.instructions, teacherId, now, now).lastInsertRowid;
      p.questions.forEach(([q, marks], i) => addQ.run(examId, i + 1, q, marks, marks != null && marks <= 3 ? 'short' : 'long'));
    }
  })();
}

/**
 * Papers kept in the code (server/saved-papers/*.json). The free hosting wipes the database on every
 * restart, so on every start each saved paper that is missing (matched by title) is put back, published.
 * Add papers to the folder with: npm run save-papers
 */
export function restoreSavedPapers(db, dir) {
  if (!fs.existsSync(dir)) return 0;
  const school = db.prepare("SELECT id FROM schools WHERE name = 'Demo School' ORDER BY id LIMIT 1").get();
  const teacher = school && db.prepare("SELECT id FROM helpers WHERE school_id = ? AND username = 'teacher'").get(school.id);
  if (!teacher) return 0;
  const has = db.prepare('SELECT 1 FROM examinations WHERE school_id = ? AND title = ?');
  const addExam = db.prepare(
    `INSERT INTO examinations (school_id, title, subject, language, duration_min, instructions, status, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'published', ?, ?, ?)`,
  );
  const addQ = db.prepare(
    'INSERT INTO examination_questions (exam_id, position, text, marks, type, options, figure, answer_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const now = Date.now();
  let added = 0;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    let p;
    try {
      p = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    } catch (e) {
      console.warn(`[saved papers] ${file} could not be read:`, e.message);
      continue;
    }
    if (!p?.title || !Array.isArray(p.questions) || !p.questions.length || has.get(school.id, p.title)) continue;
    db.transaction(() => {
      const examId = addExam.run(school.id, p.title, p.subject || '', p.language || 'en-IN', p.durationMin || 60, p.instructions || '', teacher.id, now, now).lastInsertRowid;
      p.questions.forEach((q, i) =>
        addQ.run(examId, i + 1, q.text, q.marks ?? null, q.type || 'long', q.options?.length ? JSON.stringify(q.options) : null, q.figure || null, q.answerKind || 'text'),
      );
    })();
    added += 1;
  }
  if (added) console.log(`[saved papers] put back ${added} paper(s) from ${dir}`);
  return added;
}

/**
 * When new languages are added, give an existing demo school the sample papers it does not have yet
 * (matched by title; papers already present are left untouched).
 */
function addMissingSamplePapers(db) {
  const school = db.prepare("SELECT id FROM schools WHERE name = 'Demo School' ORDER BY id LIMIT 1").get();
  const teacher = school && db.prepare("SELECT id FROM helpers WHERE school_id = ? AND username = 'teacher'").get(school.id);
  if (!teacher) return;
  const has = db.prepare('SELECT 1 FROM examinations WHERE school_id = ? AND title = ?');
  const addExam = db.prepare(
    `INSERT INTO examinations (school_id, title, subject, language, duration_min, instructions, status, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'published', ?, ?, ?)`,
  );
  const addQ = db.prepare('INSERT INTO examination_questions (exam_id, position, text, marks, type) VALUES (?, ?, ?, ?, ?)');
  const now = Date.now();
  db.transaction(() => {
    for (const p of SAMPLE_PAPERS) {
      if (has.get(school.id, p.title)) continue;
      const examId = addExam.run(school.id, p.title, p.subject, p.language, p.duration, p.instructions, teacher.id, now, now).lastInsertRowid;
      p.questions.forEach(([q, marks], i) => addQ.run(examId, i + 1, q, marks, marks != null && marks <= 3 ? 'short' : 'long'));
    }
  })();
}
