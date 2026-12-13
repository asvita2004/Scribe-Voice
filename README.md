# Scribe Voice – a voice scribe for exams

**Live demo:** https://scribe-voice.onrender.com (open in Microsoft Edge or Chrome; demo logins are shown on the login page). It runs with basic features, without an API key. The free server sleeps when idle, so the first visit can take about a minute.

**Demo video:** https://youtu.be/Tx9DZYLMy68

**Team The Voice:** Asvita Selvakumar · Kusuma Dulam

A free, multilingual voice scribe that lets students with disabilities write exams **on their own, in their own language**.
The app reads each question aloud, the student answers by voice, edits and checks the answer by voice, and submits.
One helper supervises the whole room.

**3 students · 1 helper · 0 human scribes.**

> Built for the Scaler x Wispr Flow hackathon (Round 2, theme: Inclusive education).

---

## What works today

| Area | Status |
|---|---|
| Helper login (bcrypt + server sessions), demo school | ✅ |
| Create independent exam sessions per student (profile, language, paper, time, extra time) | ✅ |
| Student joins with a 6-character code, or the helper opens the exam on the phone they hold | ✅ |
| Questions read aloud (browser text-to-speech), per-language voices, honest "no voice installed" fallback | ✅ |
| Six languages: English, Tamil, Hindi, Bengali, Telugu, Marathi – questions, answers, on-screen text and spoken guidance in the student's language | ✅ |
| Voice dictation in the student's language (Chrome Web Speech API), word for word | ✅ |
| Voice commands in **English** with the wake word **"Hey"**, in every language | ✅ |
| Mixed-language text (e.g. a Tamil answer with English terms) read back with the right voice for each part | ✅ |
| Voice editing: delete last word/sentence, replace X with Y, new paragraph, full stop, undo | ✅ |
| Read-back of the whole answer or the last line | ✅ |
| Server-side timer: survives refresh, 10/5/1-minute spoken warnings, auto-submit at zero | ✅ |
| "Hey, help" → alert on the helper dashboard (banner + sound), helper acknowledges | ✅ |
| Pause / resume / end only by the helper (dashboard login or PIN on the student phone) | ✅ |
| Submit with confirmation → answers locked → printable answer sheet (PDF via browser print) | ✅ |
| Integrity log of every session event and every answer edit (with previous text) | ✅ |
| Teacher paper builder: create, dictate, preview aloud, publish, duplicate | ✅ |
| Profiles: **Visual**, **Dyslexia / learning**, **Motor** | ✅ (phase 1) |
| Profiles: Intellectual (Simple mode), Hearing | ✅ Simple mode with picture buttons; captions and screen flashes |
| Wispr Flow "Smart mode" | ⚙️ optional, off by default, never used for graded answers (see below) |

---

## Quick start (local)

Requirements: **Node.js 22.13+** and **Google Chrome** (for speech recognition).

```bash
npm install
npm start
```

Open <http://localhost:3000>. No `.env` file is needed: a session secret is generated and stored in the database,
and a demo school is created on first start.

| Account | Username | Password | Helper PIN |
|---|---|---|---|
| Helper / invigilator | `helper` | `demo1234` | `2468` |
| Admin / exam board | `admin` | `demo1234` | `2468` |
| Teacher (papers only) | `teacher` | `demo1234` | – |

Change these with `DEMO_PASSWORD` / `DEMO_PIN` before the first start, or set `SEED_DEMO=false` for a real deployment.

### With Docker

```bash
docker compose up --build
```

The SQLite database lives in the `pesi-data` volume, so exam records survive restarts.

### Testing on a phone

The microphone only works on **HTTPS** or **localhost**. A phone opening `http://192.168.x.x:3000` will be blocked.
Use one of:

1. **Deploy** (Render/Railway give you HTTPS, see below) – simplest for demos.
2. **USB + Chrome port forwarding**: connect the Android phone, open `chrome://inspect` on the computer →
   *Port forwarding* → `3000 → localhost:3000`, then open `http://localhost:3000` on the phone.

---

## How to run an exam (2 minutes)

1. Log in as `helper` → **New student**.
2. Enter a roll number, tick the condition(s), choose the **student's language** (only question papers written in
   that language are offered), add extra time → **Create exam session** (or **Create practice session**).
3. Either type the shown code on the student's phone (home page → *Student: join your exam*),
   or press **Start exam on this device** if you are holding the student's phone.
4. The student taps **Tap to begin** once (browsers require one tap before an app may speak).
5. The student answers by voice. The helper watches the **Exam room** dashboard.

---

## Question papers

Teachers build papers in **Question papers**. Each question is **Multiple choice** (with 2–8 options), **Short answer**
or **Long answer**, with marks. Two quick ways to add questions:

* **Upload paper** – a Word file (.docx), PDF, or a photo/scan of the paper. The app finds the numbered questions, the
  options ((a) (b) … or (அ) (ஆ) …) and the marks (from lines like `15x1=15` or `(5 marks)`). For two-language papers
  (Tamil + English) it keeps the paper's language, English, or both. Scans and photos are read with Sarvam Document AI
  (needs `SARVAM_API_KEY`). Text is copied exactly – nothing is reworded. The teacher checks every question before saving.
* **Question builder** – asks how many questions, then for each one: type → (MCQ) how many options → marks, and creates
  the blank questions to type in.

On the exam page MCQ options are shown under the question and read aloud with their labels.

Old (non-Unicode) Tamil, Hindi, Bengali… fonts in board PDFs come out as junk letters; such PDFs are detected and read
with OCR. If one slips through, tick **Read pages as images (OCR)** and upload again.

**Papers that survive a restart.** The free Render plan wipes the database on every deploy and sleep. Papers kept in
`server/saved-papers/*.json` are put back (published) on every start. To keep papers made on your computer:
`npm run save-papers`, then commit and push `server/saved-papers/`.

## Languages

The helper chooses the **student's language** on the setup page: English, Tamil, Hindi, Bengali, Telugu or Marathi.

| Part of the exam | Language |
|---|---|
| Question paper (on screen and read aloud) | Student's language – only papers written in it can be chosen |
| Student's spoken answer | Student's language |
| All app text: buttons, headings, status and the app's spoken guidance | **English** |
| Voice commands | **English, always** |

A sample science paper is included in all six languages. Teachers add more in **Question papers**
(*Duplicate* an existing paper and translate it to make another language version).

**Adding a language** = one file in `public/js/lang/` (screen text, spoken guidance, and how that language's
recogniser writes the English command words) + one line in `public/js/languages.js`.

## Natural commands (with a Sarvam key)

After "Hey" the student can speak naturally – "Hey, start the exam", "Hey, can you read that question again",
"Hey, take me to question five", "Hey, I'm done, submit it", "Hey, मुझे मदद चाहिए". The exact commands below still
work instantly; anything else is sent (command words only, never the answer) to `POST /api/student/voice/intent`,
where Sarvam's language model (`sarvam-105b`, about 0.3–0.6 s) picks one of the app's actions.
**The model only chooses the action.** Words it returns – for "replace X with Y", or answer words after "start" –
are used only if they appear exactly in what the student said. Without a key, only the exact commands work.

## Voice commands (English, in every language)

Say **"Hey"** first, then the command – e.g. "Hey, start", "Hey, stop", "Hey, next question".
("Hey" was chosen after testing: "Scribe" was heard as "subscribe", and "Command" was hard to say.)

How English commands work during a Tamil (or Hindi, Bengali…) answer:
* **Not writing:** the microphone listens in **English**, so "Hey, start" is heard reliably.
* **Writing:** the microphone listens in the **student's language**. If "Hey, stop" comes out in that script
  ("ஹே ஸ்டாப்", "हे स्टॉप", "হে স্টপ", "హే స్టాప్") it is still recognised.
* **Not understood:** the app says "say the command in English", switches the microphone to English, and the student
  repeats the command. Nothing is written into the answer. ("Hey" alone, then a pause, does the same.)
* Short commands act **while the student is still speaking**; start/stop confirm with a beep
  (high = writing, low = stopped), so the microphone never switches off between commands.
* The **Say a command** button listens for one English command without "Hey".
* Words like "they", "hay" and Hindi "है" never trigger "Hey". In Marathi, "हे" also means "this", so it only counts
  as "Hey" when a real command follows it.

| Action | Say |
|---|---|
| Start / stop writing | Hey, start · Hey, stop |
| Next / previous question | Hey, next question · Hey, previous question |
| Read question 2 | Hey, read question two |
| Jump to any question (also: tap its number in "All questions") | Hey, go to question 43 · Hey, go to question forty three · Hey, jump to question 43 · Hey, go to 43 · Hey, 43rd question |
| Read my answer / last line | Hey, read my answer · Hey, read last line |
| Delete last word / sentence | Hey, delete last word · Hey, delete last sentence |
| Replace a word | Hey, replace Delhi with Mumbai |
| New paragraph · full stop · undo | Hey, new paragraph · Hey, full stop · Hey, undo |
| Time left | Hey, time left |
| Speak slower / faster | Hey, slower · Hey, faster |
| Call helper | Hey, help |
| Submit (then confirm) | Hey, submit → Hey, yes / Hey, cancel |
| Repeat · list commands | Hey, repeat · Hey, list commands |
| Start the exam (begin screen) | Hey, begin |
| Open a built-in map (question without a picture) | Hey, world map · Hey, India map |
| Mark places on a map | Hey, mark Chennai at D7 · Hey, point at D7 → Hey, name it Chennai · Hey, mark Delhi at top right of C3 |
| Adjust marks | Hey, little right / up · Hey, more left · Hey, move Chennai to E7 · Hey, remove Chennai · Hey, read my marks |
| Map guide · close the map | Hey, map help · Hey, close map (Hey, undo brings it back) |

| Graph paper | Hey, graph sheet · Hey, plot 2 comma 5 (several points at once) · Hey, x axis from minus 2 to 8 · Hey, join the points with a smooth curve / with straight lines · Hey, draw line x = 4 |
| Geometry (ruler, compass, protractor) | Hey, geometry sheet · Hey, draw line BC 8 cm · Hey, angle 60 degrees at B · Hey, mark point A on BX at 5 cm · Hey, circle centre O radius 4 cm · Hey, arc centre B radius 5 cm · Hey, mark point P where the arcs meet · Hey, perpendicular bisector of BC · Hey, bisect angle ABC · Hey, midpoint of OP as M · Hey, perpendicular to BX at B · Hey, extend MD to meet the circle at A · Hey, join AB and AC · Hey, measure AB / angle ABC |
| Fix · read back · close | Hey, remove last · Hey, read my graph / construction · Hey, graph help · Hey, close graph / geometry |

**Graphs and geometry.** For any question, the student can open a **graph sheet** or a **geometry sheet**. The app works
only as the student's instruments (graph paper, ruler, compass, protractor) and draws exactly what the student says,
to scale. It never plots an equation, finds an answer or constructs a figure by itself. The student writes the table of
values and the steps of construction as usual. A spoken guide in the student's language explains the commands. The
answer sheet shows the graph or the construction, with the steps listed in words.

**How a spoken instruction becomes a drawing.** Fixed rules in `public/js/sheets.js` (no AI) turn each command into a
drawing item – point, line, arc, circle, angle or curve – with exact numbers. The items are stored **as text inside the
answer** (so they are saved, logged and shown on the answer sheet like any other answer). `public/js/sheetdraw.js`
draws them as **SVG**. A **graph sheet** uses x/y grid units (the axes grow to fit the points); a **geometry sheet**
works in **centimetres**, drawn to scale. "Hey, remove last" takes a step away; "Hey, read my graph" reads it back.

**Built-in maps.** Any question without its own picture can use an outline **World** or **India** map (no place
names). The map has a grid of squares named A1 to H8, and each square has 9 spots. When a map opens, a short guide is
spoken in the student's language: English, Tamil, Hindi, Bengali, Telugu or Marathi. The commands in the guide stay in
English. The map and the marks are saved in the answer, so the answer sheet shows them. The maps are made from
[Natural Earth](https://www.naturalearthdata.com) data (public domain), using India's official boundaries, by
`scripts/make-maps.mjs`.

---

## The five conditions

One voice engine; each condition is a preset of feature flags (`public/js/profiles.js`). A student can have more than
one condition – the presets are merged.

| | Visual (blind / low vision) | Dyslexia / learning | Motor (hand injury / missing limb) | Intellectual (Simple mode) | Hearing (deaf / hard of hearing) |
|---|---|---|---|---|---|
| Question read aloud | Automatically | On tap, with word highlighting | On request | Automatically, more slowly | On request; always shown as text |
| Speaking | One huge speak button | Speak button | **Hands-free**: always listening for "Hey" | Huge speak button | Voice **or typing** |
| Buttons | All, large | All | All, large | **Four picture buttons**: Next, Hear again, Help, Finish | All |
| Display | Large text, high contrast | Lexend font, extra spacing, cream background | Large buttons, auto-scroll | Very large text, extra controls hidden | **Large captions** of everything the app says |
| Alerts and timer | Spoken + vibration | Spoken + on screen | Spoken + vibration | Spoken, simple instructions | **Screen flash + vibration** |

These settings are applied automatically from the chosen condition(s) – the helper only picks the condition. "Create practice session" makes a session whose answer sheet is marked PRACTICE.

---

## Proctoring (full-screen lock)

In an exam (not a practice session) the exam page **stays in full screen until the student submits**:

* Full screen starts with the tap that begins the exam. In Chrome and Edge the **Esc key is captured**, so it does not leave full screen.
* **Copy, paste, the right-click menu** and common shortcuts (print, save, view source, developer tools) are blocked.
* If the student is forced out anyway (Alt+Tab, the Windows key, a phone's home button), the exam is **covered at once** with “Exam paused – press any key or tap to go back”, also spoken aloud. Voice input is ignored until they return.
* Every exit and return is **written to the integrity log**, and the helper’s dashboard shows **“⚠ Out of full screen”** on that student’s card, plus a count of how often it happened.
* Full screen closes automatically when the exam is submitted.

**What a website cannot do:** stop Alt+Tab or the Windows key entirely. For a full lockdown, run the exam in **kiosk mode**: on the “Session ready” screen, open *Lock this laptop to the exam* and download the **kiosk launcher** for Windows (it opens the exam in Chrome or Edge kiosk mode; Alt+F4 leaves it after the exam). On Android, use **App pinning**.

## Face recognition (students)

So that the right student writes the exam, each student's face is registered **at least a week before** and checked on the day.

* **Register students** (*Students* page): name or roll number, a photo file, their **helper**, and a tick that a **parent or guardian agreed**. Without consent nothing is saved.
* **Before the exam opens** the camera compares the live face with the registered photo. Only a match shows *Tap to begin*. If it does not match, the student is told to check with the helper, who can try again or – after checking in person – let them in with the helper PIN (logged as a face override).
* **During the exam** a small camera preview sits in the corner. The face is checked at the start and **every 30 seconds**. If it is a different person, no one, or more than one face, the student is told, it is **logged**, and the helper's dashboard shows a warning on that card. The exam is not stopped – the helper decides.

**Privacy:** recognition runs **in the browser** ([face-api](https://github.com/vladmandic/face-api), MIT). Photos never leave the device and are never stored – only a “face fingerprint” of 128 numbers is sent to the server. A match means a distance below 0.5 (in tests: same person 0.04, different person 0.62). A registered face can be deleted at any time from the *Students* page. Schools should follow the DPDP Act 2023 for children’s data (verifiable parent consent).

## Helper lock (exam room)

**Roles.** The **helper** registers students and runs the exam room. Helpers open the official paper with the **QR code** or the **encrypted file**, and can change only papers they opened themselves; the admin's papers are **view only** for them (the server refuses any change). The **admin / exam board** makes the papers (upload, question builder, QR code, encrypted file), locks board papers, and on **Logs & sheets** (`/admin.html`) sees every student's exam log, the helpers' activity, and every answer sheet.

**Answer sheets: only the admin can print or download them.** Students and helpers can view a sheet, but the print/download button is hidden for them and the server refuses their downloads.

* While any student is writing, the helper's **Exam room is locked to full screen**. The menu and other pages are hidden, and closing or reloading the tab asks first.
* If the helper leaves full screen or switches window, the room is covered (“Exams are running – press any key to go back”) and the exit is **written to the helper log** (*Helper log* button).
* The room **unlocks by itself** when every student has submitted (or been ended).
* The helper log also records logins, wrong passwords and logouts.

## Locked papers (board exams)

In a board exam nobody may see the question paper before the exam. The board locks the paper; the school opens it at exam time on *Question papers → New paper*.

**The board locks the paper.** On the board page (/board.html – demo: any staff login), the board uploads the paper. It is **locked in the browser** (AES-GCM, 256-bit key) and only the locked file is uploaded, so schools can load it early but cannot read it – and neither can the server. The key is shown as a **QR code** (with its text underneath) to print and put inside the sealed envelope.

**1. 📷 QR code.** At exam time the helper opens the envelope, presses **QR code** and holds the QR in front of the camera (or types its text). The paper unlocks on the device and is read into questions, just like an uploaded PDF.

**2. 🔐 Encrypted file with scheduled release.** On the board page, set the **release time** (exam start) and, optionally, tick **release the key online**. Download the **encrypted package** (.svpaper) and send it to schools before the exam – it cannot be read. In the school, press **Encrypted file**: before the release time it shows *“Locked. Opens in …”* and refuses, even with the QR code (the **server's clock** decides, not the laptop's). At the release time a logged-in helper unlocks it with the key from the board's key server, or offline with the QR code from the envelope. Every key request (refused or released) is logged. In this demo our server plays the board's key server; in real use the board would run it and manage the keys.

## Exam integrity – design rules

* **No AI ever touches a graded answer.** Answers are the browser's word-for-word recognition (Exact mode).
  Nothing rewrites, corrects, summarises or "improves" them. The editor only appends what was dictated, or removes /
  replaces exactly what the student asked for (`public/js/editor.js`, unit-tested).
* **Commands never enter the answer.** Text after the wake word is parsed as a command; unknown commands are
  rejected out loud, not written.
* **The student stays in control.** Recognised text is always visible and can be read back; corrections are by voice
  (or touch for dyslexia).
* **Every change is recorded.** `answer_edit_history` keeps the previous and new text for every edit;
  `integrity_logs` records session created, started, question accessed, answer saved/edited, language switched,
  help requested/acknowledged, paused, resumed, submitted, ended, time expired, wrong PIN attempts.
* **Helpers cannot edit answers** – there is no API for it – and cannot see the answer sheet until the exam is over.
* **Locked after submission**, server-enforced. Pausing blocks edits; the timer is server-authoritative.
* **No audio is stored.** Only text. Students are stored by an identifier of the school's choice (e.g. roll number).

---

## Architecture

```
Browser (Chrome)                                   Node.js 22 + Express                SQLite
┌──────────────────────────────────────┐          ┌──────────────────────────┐       ┌───────────────┐
│ exam.js   controller                 │  fetch   │ routes/student.js (token)│       │ schools       │
│ ├ speech.js   Web Speech + TTS       │ ───────▶ │ routes/helper.js (login) │ ────▶ │ helpers       │
│ ├ commands.js wake word + parser     │  JSON    │ routes/papers.js (login) │       │ students      │
│ │   └ lang/en.js ta.js hi.js         │          │ services/                │       │ examinations  │
│ ├ editor.js   pure edit functions    │          │  examService  (timer)    │       │ ..._questions │
│ ├ timer.js    local tick, server sync│          │  answerService (history) │       │ exam_sessions │
│ └ profiles.js feature presets ◀──────┼─ shared ─┤  assistService, papers   │       │ student_answers│
│ helper.js · setup.js · teacher.js    │          │  integrityService        │       │ answer_edit_history
│ sheet.js (print → PDF)               │          │  wispr.js (optional)     │       │ assistance_requests
└──────────────────────────────────────┘          └──────────────────────────┘       │ integrity_logs│
                                                                                      │ http_sessions │
                                                                                      └───────────────┘
```

* **Auth:** staff use `express-session` (SQLite-backed store, httpOnly + SameSite cookies, `Secure` over HTTPS,
  8-hour inactivity timeout, session regenerated on login) with bcrypt-hashed passwords (`bcryptjs`, pure JS – no
  native build). Student devices use a per-session random token (`X-Exam-Token`), obtained via the join code.
* **CSRF:** every state-changing request must carry the custom header `X-PE: 1`.
* **Hardening:** strict CSP (`script-src 'self'`), rate limits on login, join code and PIN, input validation on
  every route, no stack traces sent to clients.
* **Timer:** the server stores `started_at`, `paused_total_sec`, etc. and computes remaining time; the browser only
  ticks between 4-second syncs. Expired exams are auto-submitted on the next request.

### Folder structure

```
pesi-ezhuthu/
├── Dockerfile · docker-compose.yml · render.yaml · .env.example · package.json
├── server/
│   ├── index.js            entry point
│   ├── app.js              Express app (used by tests too)
│   ├── config.js           env with safe defaults
│   ├── db.js               schema migrations + demo seed
│   ├── auth.js             login, roles, helper PIN check
│   ├── sessionStore.js     SQLite session store
│   ├── middleware/         security headers, CSRF header, rate limiter
│   ├── routes/             helper, student, papers, answer sheet
│   └── services/           exam, answer, assist, paper, integrity, wispr
├── public/
│   ├── index.html          landing + student join
│   ├── login.html · dashboard.html · setup.html · exam.html · teacher.html · sheet.html
│   ├── css/style.css       design system + print styles
│   ├── css/accessibility.css  exam screen + profile adaptations
│   └── js/  api · ui · speech · commands · editor · timer · profiles · languages
│            exam · helper · setup · teacher · sheet · login · join · lang/{en,ta,hi}.js
└── tests/
    ├── api.test.js         backend end-to-end (temp database)
    ├── voice.test.js       command parser, editor, profiles (EN/TA/HI)
    ├── *.test.js           maths, sheets, maps, seal, face, paper import, cloud voice …
    └── browser/e2e.mjs     full journey in headless Chrome (stubbed mic/TTS)
```

---

## Cloud speech (Sarvam AI)

Browsers differ a lot: Edge can read Tamil aloud, Chrome on Windows cannot, and phones vary. With one
**Sarvam AI** key (`SARVAM_API_KEY` in `.env`), the exam page listens and speaks through Sarvam instead, so it
works the same on every device and browser, in all six languages.

* **Speech-to-text** (`saaras:v4`, *transcribe* mode): the page cuts the microphone audio into utterances at pauses
  and sends each one to `POST /api/student/voice/stt`. Plain transcription only – no translation, no rewriting.
  The only change: punctuation the service adds by itself is removed, because the student decides punctuation.
* **Text-to-speech** (`bulbul:v3`, voice `kavya`): `POST /api/student/voice/tts` returns MP3. Audio is cached in
  `data/tts-cache/`, so each question is paid for once, not once per student.
* **The key stays on the server.** Both routes need a valid exam token and are rate-limited per student.
* **Backup:** with no key, or if Sarvam stops responding (3 failures in a row), the page goes back to the browser's
  own speech automatically.
* **Privacy:** student voice recordings and answer text (for "read my answer") are sent to Sarvam (an Indian
  company). Tell schools this, and check Sarvam's data-retention terms before a pilot.
* **Delay:** a command is understood after the student pauses (about 1–2 seconds), a little slower than browser speech.

## Wispr Flow (Smart mode)

The proposal uses Wispr Flow only where polished text helps (teacher paper drafting, helper notes, practice),
**never for graded student answers**. In this build:

* `server/services/wispr.js` is a server-side proxy so a key never reaches the browser, exposed only to staff at
  `POST /api/papers/smart-transcribe`.
* It is **disabled unless both `WISPR_API_KEY` and `WISPR_API_URL` are set**, and marked *unverified*: we have not yet
  confirmed with the Wispr team whether the hackathon subscription includes API access, the exact request format,
  or Tamil support. No screen depends on it, and the app is fully functional without it.

---

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `SESSION_SECRET` | generated & stored in DB | Cookie signing secret |
| `SESSION_MAX_AGE_HOURS` | `8` | Staff login inactivity timeout |
| `DATA_DIR` | `./data` | SQLite location |
| `SEED_DEMO` | `true` | Create demo school/accounts/papers on first start |
| `DEMO_PASSWORD` / `DEMO_PIN` | `demo1234` / `2468` | Demo credentials |
| `SHOW_DEMO_LOGIN` | `true` | Show the demo username, password and PIN on the login page (with **Use** buttons). Set `false` on a real school server |
| `TRUST_PROXY` | `1` in production | Needed behind Render/Railway for secure cookies |
| `SARVAM_API_KEY` | empty | Cloud speech-to-text and text-to-speech (all six languages). Empty = browser speech |
| `SARVAM_TTS_SPEAKER` / `SARVAM_TTS_MODEL` / `SARVAM_STT_MODEL` | `kavya` / `bulbul:v3` / `saaras:v4` | Sarvam voice and models |
| `WISPR_API_KEY` / `WISPR_API_URL` | empty | Optional Smart mode |

---

## Deployment

**Render** (free HTTPS): push to GitHub → *New → Blueprint* → select the repo (uses `render.yaml` + `Dockerfile`).
Free instances have no persistent disk, so the demo database resets on redeploy; add a disk at `/app/data` on a paid plan.

**Railway:** *New project → Deploy from GitHub repo*. Railway detects the `Dockerfile`. Add a volume mounted at
`/app/data` and set `NODE_ENV=production`.

Any Docker host: `docker compose up -d --build` behind an HTTPS reverse proxy (Caddy, nginx).

---

## Tests

```bash
npm test              # 99 tests in 13 files: API, voice commands, maths, graphs/geometry, maps, encryption, paper import
npm run test:browser  # 60 checks: the full journey in headless Chrome (needs Chrome installed)
```

The browser test replaces the microphone and speech engine with stubs, then drives the real UI: login, setup,
all three profiles, English/Tamil/Hindi commands, voice editing, refresh recovery, help alert on the dashboard,
voice submit with confirmation, answer sheet + PDF, and teacher publishing. It also fails on any console error.
Real microphone and voice quality must be checked by hand – see [docs/TESTING.md](docs/TESTING.md).

---

## Known limitations

* **Without a Sarvam key: Chrome/Edge only, online only** for speech recognition (Web Speech API sends audio to Google's/Microsoft's service). With a key, any modern browser works, but it is still online only. Firefox
  has no recognition; Safari's is limited. Roadmap: on-device open-source models for offline use.
* **Recognition is not perfect.** Accents, background noise and technical terms cause errors. The app shows exactly
  what was recognised so the student can verify and correct it; it never claims a perfect transcript.
* **English commands during dictation in another language** depend on how that language's recogniser writes the
  English words. Common spellings are built in for each script; anything else falls back to "say the command in
  English" (the microphone switches to English for one command). Switching the microphone language takes about a
  second. In literary Hindi answers the vocative "हे" is taken as "Hey".
* **Wake-word reliability varies.** The "Say a command" button is the reliable fallback; hands-free mode depends on
  Chrome's continuous recognition, which pauses after silence and is restarted automatically (Android plays a short
  sound on each restart).
* **Without a Sarvam key, text-to-speech voices** must be installed on the device for each language (most Android phones have Google
  Tamil/Hindi voices; many laptops do not). The app detects a missing voice and says so instead of reading Tamil with
  an English voice.
* **Mixed-language speech** (Tanglish, Hinglish) is less accurate: answers are recognised in the student's chosen
  language. The language is fixed for the exam (set by the helper) so it always matches the question paper.
* **Students with severe speech difficulties** are not served well by voice; they keep a human scribe for now.
* **Without speech:** answers can be typed, and moving between questions and submitting work with buttons and the
  keyboard. **Graphs, geometry and map marks are by voice only** for now (no typed or click drawing yet).
* **Translations need native-speaker review**: screen text, spoken guidance and sample papers in Tamil, Hindi,
  Bengali, Telugu and Marathi were written for this MVP and should be checked in the pilot.
* **Question papers are not translated automatically**: each language version is written by a teacher (no AI
  translation of exam content).
* **Word highlighting** depends on the voice sending word-boundary events (many network voices don't).
* Helper dashboard updates by polling every 3 seconds (no WebSockets) – fine for a room, not for thousands of rooms.
* Sound alerts on the dashboard need one click on "Turn on sound alerts" (browser autoplay rules).
* Free Render instances sleep when idle and lose the database on redeploy.
