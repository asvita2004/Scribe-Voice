# Testing checklist

## Automated

| Command | Covers |
|---|---|
| `npm test` | Login (valid/invalid/expired/logout/roles), CSRF header, session validation, full exam journey via API, independent sessions, timer refresh + auto-submit, pause freezing the clock, helper end, teacher papers, Smart mode off without a key; command parsing in English/Tamil/Hindi, numbers in several scripts, wake-word splitting, every editor operation, undo, profile merging |
| `npm run test:browser` | Same journey in real headless Chrome with a stubbed microphone and TTS, plus all three profile layouts, language switching by voice, refresh recovery, dashboard help alert, PDF printing, no console errors |

## Manual (real devices) – run before every demo

Use Chrome on an Android phone with wired earphones + mic, over HTTPS (deployed link) or USB port forwarding.

### Authentication
- [ ] Log in as `helper` / `demo1234` → Exam room
- [ ] Wrong password → clear error, stays on login
- [ ] Log out → protected pages send you to login

### Setup
- [ ] Create a session for each profile (Visual, Dyslexia, Motor) and one with two profiles
- [ ] Phase-2 profiles are visible but cannot be selected
- [ ] Choosing a paper fills duration and language; extra time adds to the timer

### Voice – microphone states
- [ ] First tap on "Tap to begin" → app speaks; first speak tap → Chrome asks for mic permission
- [ ] **Permission denied** → red banner explains how to allow it; app does not crash
- [ ] **Firefox / unsupported browser** → banner says to use Chrome; questions still readable
- [ ] **Airplane mode** during dictation → "needs internet" banner, retries, recovers when back online
- [ ] Listening indicator matches reality (Microphone off / Listening for "Hey" / Writing / Speaking)

### Dictation and commands
- [ ] English dictation appears word for word
- [ ] Tamil dictation (ta-IN) appears in Tamil script
- [ ] Hindi dictation (hi-IN) appears in Devanagari
- [ ] "Hey, next question" / "Hey, read question two" navigate and read
- [ ] Commands are never written into the answer; unknown command → "did not understand"
- [ ] "Say a command" button works without the wake word

### Editing
- [ ] Delete last word · delete last sentence · new paragraph · replace X with Y · full stop · undo
- [ ] Tamil exam: "Hey, stop" while dictating Tamil works; if not caught, the app asks for the command in English
- [ ] Choosing a language on the setup page shows only papers in that language; the exam page text is in that language
- [ ] "Read my answer" reads the corrected answer; "read last line" reads the last sentence
- [ ] "Saved" appears; reload the page → answer still there

### Exam controls
- [ ] Two students at once on two phones: different timers, answers never mix
- [ ] Timer warnings spoken at 10 and 5 minutes (use a 6-minute paper to test quickly)
- [ ] Reload mid-exam → timer continues, does not reset
- [ ] Timer reaches 0 → auto-submitted, "time is up" spoken
- [ ] "Hey, help" → phone beeps/flashes; dashboard banner + sound; "I'm coming" → phone says helper is coming
- [ ] Helper pause (dashboard or PIN on phone) → overlay, edits blocked; resume → continues
- [ ] Wrong PIN rejected and logged
- [ ] "Hey, submit" → summary + confirm; "cancel" returns; "confirm" submits and locks
- [ ] Answer sheet → Download PDF → Tamil/Hindi text renders correctly in the PDF

### Accessibility
- [ ] Visual: TalkBack on Android can reach every control; big speak button fills the lower screen
- [ ] High contrast option: black/yellow, all text readable
- [ ] Dyslexia: Lexend spacing, word highlighting during reading (where the voice supports it), typing works
- [ ] Motor: whole exam completed without touching the screen after "Tap to begin"
- [ ] Keyboard only (desktop): Tab reaches everything, focus ring visible, Space toggles speaking
- [ ] Phone (360 px wide), tablet and desktop layouts have no horizontal scrolling
