// Question paper import: splitting a paper into questions, options and marks; MCQ papers through the API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsePaper, splitOptions } from '../server/services/paperParser.js';
import { fileKind } from '../server/services/paperImport.js';
import { openDatabase } from '../server/db.js';
import { createApp } from '../server/app.js';

// Text as it comes out of a scanned Tamil/English board paper (Sarvam Document AI output, shortened).
const BILINGUAL = `No. of Printed Pages : 12
Register Number APR 2018
கணிதம் / MATHEMATICS
Instructions : (1) Check the question paper for fairness of printing.
பிரிவு - 1/SECTION - I
(மதிப்பெண்கள் : 15)/ (Marks : 15)
குறிப்பு : இப்பிரிவில் உள்ள 15 வினாக்களுக்கும் விடையளிக்கவும். 15x1=15
(6) Answer all the 15 questions.
1. a, b, c என்பன ஒரு பெருக்குத் தொடர் வரிசையில் உள்ளன எனில், (அ) a/c (ஆ) a/b (இ) c/b (ஈ) b/a
If a, b, c are in G.P., then a-b/b-c is equal to :
(a) a/c (b) a/b (c) c/b (d) b/a
2. கொடுக்கப்பட்ட வரிசையின் அடுத்த உறுப்பு √3, √12, √27, ...
(அ) √39 (ஆ) √32 (இ) √54 (ஈ) √48
The next term of the series √3, √12, √27, ... is:
(a) √39 (b) √32 (c) √54 (d) √48
2
பிரிவு - II / SECTION - II
குறிப்பு : எவையேனும் 10 வினாக்களுக்கு விடையளிக்கவும். 10x2=20
3. A = {1, 2} எனில் A x A ஐக் காண்க.
If A = {1, 2}, find A x A.
4. ஒளிச்சேர்க்கை பற்றி விளக்குக.
Explain photosynthesis.
SECTION - IV
47. (a) Prove that the sum of angles of a triangle is 180°. [8 marks]
(OR)
(b) Construct a triangle with sides 5 cm, 6 cm and 7 cm.`;

test('bilingual board paper: questions, MCQ options and section marks (English kept)', () => {
  const r = parsePaper(BILINGUAL, { keep: 'en' });
  assert.equal(r.bilingual, true);
  const [q1, q2, q3, q4, q47] = r.questions;
  assert.equal(r.questions.length, 5);
  assert.deepEqual([q1.number, q1.type, q1.marks], [1, 'mcq', 1]);
  assert.equal(q1.text, 'If a, b, c are in G.P., then a-b/b-c is equal to :');
  assert.deepEqual(q1.options, ['a/c', 'a/b', 'c/b', 'b/a']);
  assert.deepEqual(q2.options, ['√39', '√32', '√54', '√48']);
  assert.deepEqual([q3.type, q3.marks, q3.text], ['short', 2, 'If A = {1, 2}, find A x A.']);
  assert.equal(q4.text, 'Explain photosynthesis.');
  // "(a) … (OR) (b) …" is a choice of questions, not a multiple-choice question.
  assert.deepEqual([q47.number, q47.type, q47.marks], [47, 'long', 8]);
  assert.match(q47.text, /\(OR\)/);
  assert.ok(r.warnings.some((w) => /Question 5 may be missing/.test(w)));
});

test('bilingual board paper: Tamil half kept, with Tamil option labels', () => {
  const r = parsePaper(BILINGUAL, { keep: 'native' });
  const [q1, , q3] = r.questions;
  assert.equal(q1.text, 'a, b, c என்பன ஒரு பெருக்குத் தொடர் வரிசையில் உள்ளன எனில்,');
  assert.deepEqual(q1.options, ['a/c', 'a/b', 'c/b', 'b/a']);
  assert.equal(q3.text, 'A = {1, 2} எனில் A x A ஐக் காண்க.');
});

test('English-only paper with marks after each question', () => {
  const r = parsePaper(`Science test\n1. What is photosynthesis? (2 marks)\n2. Name the three states of matter. [3]\n3. Explain the water cycle with a diagram. (5 marks)\n4. Which gas do plants take in?\n(a) Oxygen (b) Carbon dioxide (c) Nitrogen (d) Helium`);
  assert.deepEqual(
    r.questions.map((q) => [q.type, q.marks]),
    [['short', 2], ['short', 3], ['long', 5], ['mcq', null]],
  );
  assert.equal(r.questions[0].text, 'What is photosynthesis?');
  assert.deepEqual(r.questions[3].options, ['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Helium']);
  assert.equal(r.bilingual, false);
  assert.ok(r.warnings.some((w) => /no marks/.test(w)));
});

test('options need a proper label sequence; text is never reworded', () => {
  assert.deepEqual(splitOptions('Pick one (a) x (b) y').options, ['x', 'y']);
  assert.deepEqual(splitOptions('Values (c) and (d) are given').options, [], 'does not start at (a)');
  assert.deepEqual(splitOptions('ஒன்று (அ) 2 (ஆ) 0 (இ) 4 (ஈ) 1').options, ['2', '0', '4', '1']);
});

test('file types', () => {
  assert.equal(fileKind('paper.docx'), 'docx');
  assert.equal(fileKind('scan.PDF'), 'pdf');
  assert.equal(fileKind('photo.jpg'), 'image');
  assert.equal(fileKind('q.txt'), 'text');
  assert.throws(() => fileKind('old.doc'), /Save As/);
  assert.throws(() => fileKind('x.exe'), /Upload a Word/);
});

// ---------- API ----------
let server, base, db, tmp, cookie = '';
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pesi-import-'));
  db = openDatabase(tmp, { seedDemo: true, demoPassword: 'demo1234', demoPin: '2468' });
  ({ app: server } = createApp(db, { root: path.resolve('.'), dataDir: tmp, sessionSecret: null, sessionMaxAgeMs: 3600_000, trustProxy: '', loginMaxPerMinute: 1000, requireRegisteredStudent: false }));
  server = await new Promise((r) => {
    const s = server.listen(0, () => r(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await call('POST', '/api/auth/login', { username: 'teacher', password: 'demo1234' });
  assert.equal(res.status, 200);
});
after(() => {
  server.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function call(method, url, body, headers = {}) {
  const isRaw = typeof body === 'string' && headers['Content-Type'];
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-PE': '1', ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body === undefined ? undefined : isRaw ? body : JSON.stringify(body),
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => null) };
}

test('upload a text paper → questions to review (nothing saved yet)', async () => {
  const r = await call('POST', '/api/papers/import?language=en-IN', BILINGUAL, { 'Content-Type': 'text/plain', 'X-File-Name': 'maths.txt' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.method, 'text');
  assert.equal(r.data.questions[0].type, 'mcq');
  assert.equal(r.data.bilingual, true);
  const bad = await call('POST', '/api/papers/import?language=en-IN', 'x', { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'virus.exe' });
  assert.equal(bad.status, 400);
  // A photo needs the OCR service, which is not configured in this test.
  const photo = await call('POST', '/api/papers/import?language=ta-IN', 'fake', { 'Content-Type': 'image/png', 'X-File-Name': 'scan.png' });
  assert.equal(photo.status, 422);
});

test('MCQ, short and long questions are saved and returned with options', async () => {
  const r = await call('POST', '/api/papers', {
    title: 'Mixed paper',
    language: 'ta-IN',
    durationMin: 30,
    questions: [
      { text: 'அடுத்த உறுப்பு?', type: 'mcq', marks: 1, options: ['√39', '√32', '√54', '√48'] },
      { text: 'A x A ஐக் காண்க.', type: 'short', marks: 2 },
      { text: 'ஒளிச்சேர்க்கை பற்றி விளக்குக.', type: 'long', marks: 5 },
    ],
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const [mcq, short, long] = r.data.paper.questions;
  assert.deepEqual([mcq.type, mcq.options], ['mcq', ['√39', '√32', '√54', '√48']]);
  assert.deepEqual([short.type, short.options, long.type], ['short', null, 'long']);
  const bad = await call('POST', '/api/papers', { title: 'Bad', language: 'en-IN', durationMin: 30, questions: [{ text: 'Q', type: 'mcq', options: ['only one'] }] });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /2 to 8 options/);
});

test('PDF text that is garbage (bad scan layer, old Tamil fonts) is detected', async () => {
  const { looksGarbled } = await import('../server/services/paperImport.js');
  const junk = '( ~uSl~ LD!!)!l)JLD ~ ffi.l~6\.l QJ~ / Tamil & English Version) C,(!)IJ"LO : 21 ~ LO~ ] [ Qwrr~~ ll)~UGU~dim : 100 Instructions : Check the question paper.';
  assert.equal(looksGarbled(junk, 'en-IN'), true);
  assert.equal(looksGarbled('1. What is photosynthesis? (2 marks) 2. Which gas do plants take in?', 'en-IN'), false);
  assert.equal(looksGarbled('1. ஒளிச்சேர்க்கை என்றால் என்ன? An example', 'ta-IN'), false);
  assert.equal(looksGarbled('1. What is photosynthesis? Only English here', 'ta-IN'), true, 'a Tamil paper with no Tamil text');
  // TN board paper in an old Tamil typing font, with its English half (bilingual), uploaded as English.
  const legacyTamil = '£zöuõß£uõ® ¡ØÓõsk •iÁøh²¢u¸Áõ°À QÇUS B]¯õÂÀ Eu¯©õÚ Á¼ø© Áõ´¢u |õk Gx ? (A) ^Úõ (B) á¨£õß (C) öPõ›¯õ (D) ©[÷Põ¼¯õ Which country emerged as the strongest in East Asia towards the close of the 19th century? (a) China (b) Japan';
  assert.equal(looksGarbled(legacyTamil, 'en-IN'), true, 'legacy Tamil font junk');
  assert.equal(looksGarbled('1. Water boils at 100°C. Area = 25 m². “Explain” the café’s rôle. ½ mark each. 3 × 4 ÷ 2. Müller.', 'en-IN'), false, 'normal symbols are fine');
  // Old Hindi font (Kruti Dev) and old Bengali font (Bijoy) hide the text as plain English letters.
  const krutiDev = "1. fuEufyf[kr iz'uksa ds mÙkj nhft, A Hkkjr ,d fo'kky ns'k gS A Hkkjr dh jkt/kkuh D;k gS ? (a) eqacbZ (b) fnYyh (c) dksydkrk (d) psUubZ What is the capital of India? (a) Mumbai (b) Delhi (c) Kolkata (d) Chennai 2. ikS/kksa esa izdk'k la'ys\"k.k dh fdz;k dk o.kZu dhft, A Describe the process of photosynthesis in plants.";
  assert.equal(looksGarbled(krutiDev, 'en-IN'), true, 'Kruti Dev Hindi with English');
  const bijoy = '1. evsjvq K_v ewj| Avwg evsjv fkL| evsjv‡`‡ki ivRavbx †Kv_vq? (a) XvKv (b) PÆMÖvg Which city is the capital of Bangladesh? (a) Dhaka (b) Chittagong (c) Khulna 2. evsjv fvlv Avgv‡`i gvZ…fvlv| Bengali is our mother tongue. Write a short note on it.';
  assert.equal(looksGarbled(bijoy, 'en-IN'), true, 'Bijoy Bengali with English');
  const science = "1. A body of mass 5 kg moves at 10 m/s. Find its kinetic energy in J. (2 marks) 2. The pH of pure water is 7. Name the gas evolved when Zn reacts with dil. HCl. 3. Draw a ray diagram for a convex lens when the object is placed at 2F. 4. Mr. Sharma's car travels 60 km in 1 hr. Find the speed in km/hr. 5. Why don't we see DNA replication in prokaryotes? Answer in 30 words. 6. Calculate the resistance of a 100 W bulb at 220 V. 7. Explain the CPU's role. (3 marks)";
  assert.equal(looksGarbled(science, 'en-IN'), false, 'science paper with units');
  const english = "1. Read the passage and answer the questions that follow. Rhythm and myth: Gypsy lyrics by Mr. Lynch. 2. Write a letter to your friend describing your school trip. 3. Fill in the blanks: I've been waiting. We'll see. She'd go. They're here. O'Brien's shop.";
  assert.equal(looksGarbled(english, 'en-IN'), false, 'English paper with apostrophes');
  assert.equal(looksGarbled('1. What is photosynthesis? Only English here', 'kn-IN'), true, 'a Kannada paper with no Kannada text');
  assert.equal(looksGarbled('1. ದ್ಯುತಿಸಂಶ್ಲೇಷಣೆ ಎಂದರೇನು? What is photosynthesis?', 'kn-IN'), false);
});

test('marks from "(Marks : 20)" + "Answer 10 questions"; √(48) is not marks', () => {
  const r = parsePaper('SECTION - II\n(Marks : 20)\nAnswer 10 questions.\n16. Find the value of √(48)\n17. Simplify (x+1)(x-1)\nSECTION - III\n18. Explain photosynthesis.');
  assert.deepEqual(r.questions.map((q) => q.marks), [2, 2, null]);
  assert.equal(r.questions[0].text, 'Find the value of √(48)');
});

test('numbered general instructions are skipped; numbering that restarts at 1 is followed', () => {
  const r = parsePaper(`General Instructions:
1. This question paper consists of 45 questions.
2. This question paper has been sealed by reverse jacket. You have to cut on the right side to open the paper.
3. Follow the instructions given against the questions.
4. Figures in the right hand margin indicate maximum marks for the questions.
PART - A
Answer all questions. 10x1=10
1. Which gas do plants take in?
(a) Oxygen (b) Carbon dioxide (c) Nitrogen (d) Helium
2. Name the largest planet.
PART - B
3. Explain photosynthesis. (5 marks)`);
  assert.deepEqual(r.questions.map((q) => [q.number, q.type, q.marks]), [[1, 'mcq', 1], [2, 'short', 1], [3, 'long', 5]]);
  assert.equal(r.questions[0].text, 'Which gas do plants take in?');
  assert.ok(r.warnings.some((w) => /Skipped 4 numbered instruction/.test(w)));
});

test('sections that each number from 1 are all kept', () => {
  const r = parsePaper('SECTION A\n1. What is a cell?\n2. Define force.\nSECTION B\n1. Explain osmosis with an example.\n2. Describe the water cycle.');
  assert.deepEqual(r.questions.map((q) => q.text), ['What is a cell?', 'Define force.', 'Explain osmosis with an example.', 'Describe the water cycle.']);
});

test('parser: board-paper page footers ("8526 2", "3 8526") are removed', () => {
  const text = ['1. Which country emerged strongest in East Asia ?', '(a) China (b) Japan', '8526 2',
    '(c) Korea (d) Mongolia', '3 8526', '2. When was Vietnam united ?', '(a) 1975 (b) 1976 (c) 1973 (d) 1974', '8526 4'].join('\n');
  const { questions } = parsePaper(text, { keep: 'en' });
  assert.equal(questions.length, 2);
  assert.deepEqual(questions[0].options, ['China', 'Japan', 'Korea', 'Mongolia']);
});
