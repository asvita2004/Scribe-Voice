# Finale script – 8 slides + live demo (about 8 minutes)

Two roles: the **Speaker** talks to the panel; the **Driver** clicks on the laptop and speaks into the phone.
Decide who is who before you go on stage, and swap only at the demo if you have practised it that way.

---

## Before you go on stage (30 minutes before)

- Open **https://scribe-voice.onrender.com** on the laptop to wake the free server (it can take a minute).
- Laptop (helper): Chrome or Edge, logged in as `helper` / `demo1234`, on the **Exam room** page. Sound on.
- Phone (student): Chrome, wired earphones with mic plugged in, volume up, notifications off.
  Allow the microphone and camera when asked.
- Already done the night before (on the live site, after the last deploy):
  - **Students:** "Roll 101" registered with a photo of the person who will sit as the student (consent ticked).
  - **Question papers:** the Tamil (or English) science paper is published.
  - The board's **QR code** is printed, and the **.svpaper** file is on the laptop.
- Deck open: `Scribe-Voice-Finale-8-slides.pptx`, slide 1, in presenter view (notes visible to you).
- Backup ready: `npm start` in the `pesi-ezhuthu` folder → http://localhost:3000, and the demo video.

---

## Slide 1 – Title (20 seconds)

> "Imagine writing your board exam while someone else holds the pen – and you cannot check what they wrote.
> Millions of students live with that. We are Team The Voice, and Scribe Voice lets them write their own exam,
> by voice."

## Slide 2 – The problem (40 seconds)

> "India has 2.68 crore people with disabilities – about 50 lakh with a visual impairment. 21 lakh children with
> special needs are in school today. Many of them need a scribe in every written exam.
> But scribes are scarce – students are told to find their own. The scribe decides what is written, so the
> student loses independence. And it is hard to trust: rules differ by board, and paid proxy scribes have been
> reported."

## Slide 3 – The solution (40 seconds)

> "With Scribe Voice the student speaks and the app writes – exactly, word for word. Three ideas:
> voice-first – the whole exam by voice, even the exam code;
> personalised – one app adapts to five conditions: vision, dyslexia, motor, intellectual and hearing;
> and exam-grade – no AI ever changes an answer, and every edit is logged.
> This phone shows a student answering in Tamil."

## Slide 4 – How an exam runs → LIVE DEMO (about 3 minutes)

> "Let us show you a real exam, end to end."

Driver switches to the laptop and phone. Speaker narrates each step in one sentence.

**1. Helper sets up the student (laptop, 20 s)**
- **New student** → "Roll 101" → tick **Visual impairment** → language **Tamil** → choose the paper → **Create exam session** (not practice – a practice session skips the face check).
- Point at the **join code**.
  > "One helper sets up every student in the room in seconds."

**2. Student joins by voice (phone, 30 s)**
- Open the site → tap **Student** → the tour speaks. Say **"Hey, skip."**
- Say the code letter by letter, e.g. **"Q N seven J K two"** → the app reads it back → **"Hey, open."**
  > "A blind student does not need to see the code box – the app reads the code back before it opens."

**3. Face check (phone, 15 s)**
- The camera compares the live face with the registered photo → **Tap to begin** appears.
  > "Only the registered student can open this exam. A mismatch goes to the helper."
- Tap once → the student waits on the **Waiting** screen (already in full screen).

**4. Start all (laptop, 15 s)**
- Exam room → **▶ Start all** → the box lists the students → **Start all**.
  > "Every student in the room starts at the same moment – nobody gets a head start.
  > And the helper's own screen is now locked to the exam room until everyone submits."
- If the phone is not in full screen it says "Your exam has started" – tap once, or say **"Hey, full screen."**

**5. Answer by voice (phone, 60 s)**
- The question is read aloud in Tamil.
- **"Hey, start"** (high beep) → speak the answer in Tamil, and include one word you will change (e.g. a city name) → **"Hey, stop"** (low beep).
- **"Hey, change Delhi to Mumbai"** (or **"Hey, delete last word"**) → the answer changes.
- **"Hey, read my answer"** → it is read back.
  > "The student checks every word themselves – no scribe in between. Commands are simple English; the answer
  > stays in Tamil."

**6. Help and submit (phone + laptop, 30 s)**
- **"Hey, help"** → the laptop shows a red **needs help** banner → **I'm coming**.
- **"Hey, submit"** → **"Hey, yes"** → submitted and locked.
- Laptop → the card's **Answer sheet**: exact words plus the full log of every edit.
  > "Helpers can never change an answer – there is no button for it."

Back to the deck.

## Slide 5 – Built for a real board exam (40 seconds)

> "What makes this an exam, not a dictation app: no AI on answers, every edit logged, the right student by
> face check, board papers locked until exam time – even our server cannot read them early – the exam room locked,
> and privacy: no audio stored, only a face fingerprint. It is tested: 63 automated tests and 47 browser checks of
> a full exam."

## Slide 6 – Our edge (30 seconds)

> "Human scribes, generic voice typing and screen readers each solve part of it. None of them is an exam with a
> timer, a lock and a log, for all five conditions, in Indian languages. Code can be copied – the exam-grade rules,
> board integration and pilot data cannot. That is our moat."

## Slide 7 – Why now, and who pays (40 seconds)

> "The government's August 2025 guidelines push candidates to write exams on a computer, independently. The rule
> exists – the software in Indian languages does not. Students always use it free. Schools pay for the exam room,
> and exam boards and recruiters pay for locked papers and audit logs."

## Slide 8 – Risks and what comes next (40 seconds)

> "We know the risks. Noisy halls – earphones and the 'Hey' wake word. Speech mistakes – the student reads back
> and corrects. Cheap devices – it runs in a phone browser. Approval – every action is logged as evidence.
> Next: a pilot with a school for the blind in Tamil Nadu, then offline mode and more languages, then a board exam.
> Our ask: introductions for a pilot, and mentorship on approvals.
> Their answers. Their words. Their exam. Try it on your phone right now."

---

## If something fails live

| Problem | What to do |
|---|---|
| The wake word is not heard | Use the on-screen buttons (**Say a command** and the big speak button) – say "everything also works by touch" |
| Tamil voice missing on the phone | Set the student's language to English – the demo is identical |
| Face check does not match (lighting) | Helper enters the PIN `2468` on the phone – "the helper can override after checking in person, and it is logged" |
| Live site slow or down | Switch to the laptop: `npm start` → http://localhost:3000 |
| Everything fails | Play the demo video and keep talking over it |

## Panel questions – short answers

- **Speech recognition is wrong?** The student hears it back ("Hey, read my answer") and fixes it by voice; every change is logged.
- **Noisy hall?** Earphones with mic; only words after "Hey" are commands.
- **Why not Google voice typing?** It is not an exam: no timer, lock or log, and commands would end up in the answer.
- **Can AI cheat?** No AI ever touches an answer – it is word for word.
- **Business model?** Free for students; schools and boards pay.
- **What stops copying?** Trust: exam rules, board approval and pilot data.
- **Face data?** Only a 128-number fingerprint, with consent, deletable. No photos or audio stored.
- **Internet?** It runs in the browser; answers are saved continuously. Offline exam room is on the roadmap.
