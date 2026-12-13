// Guided tours for staff pages (teacher: Question papers; helper: Exam room → New student).
// Starts when the page is opened with ?tour=1 (from the start page's Teacher / Helper buttons),
// and any time from the "Take the tour" button in the top bar.
import { startTour } from './coachmarks.js';

const page = location.pathname.replace(/\/$/, '') || '/';
const params = new URLSearchParams(location.search);

const click = (sel) => document.querySelector(sel)?.click();
const isHidden = (sel) => document.querySelector(sel)?.hidden !== false;
/** Wait until something exists (pages load their data after login). */
const until = (fn, ms = 4000) =>
  new Promise((resolve) => {
    const t0 = Date.now();
    (function poll() {
      if (fn() || Date.now() - t0 > ms) return resolve();
      setTimeout(poll, 100);
    })();
  });

// ---------------------------------------------------------------- teacher
let openedEditor = false;
// A helper sees every paper, opens the board's official paper (QR code / encrypted file), and cannot change the admin's papers.
const HELPER_PAPERS = [
  {
    el: '#paper-list',
    title: 'Question papers',
    text: 'The papers made by the admin / exam board are view only: press View to read one. Only published papers can be chosen for a student.',
    before: async () => {
      if (isHidden('#list-view')) click('#back');
      await until(() => document.querySelector('#paper-list li'));
    },
  },
  {
    el: '#new-paper',
    title: 'Open the official paper',
    text: 'At the exam time, open the board’s paper here: scan the QR code from the sealed envelope, or choose the board’s encrypted file. Check the questions, then save and publish.',
  },
];

const TEACHER = [
  {
    el: '#new-paper',
    title: 'Create a question paper',
    text: 'Start every paper here. A paper is a set of questions in one language, with marks.',
    before: async () => {
      if (isHidden('#list-view')) click('#back');
    },
  },
  {
    el: '#paper-list',
    title: 'Your papers',
    text: 'Drafts and published papers. Helpers can only choose published papers. A paper used in an exam is locked – Duplicate it to change it.',
    before: () => until(() => document.querySelector('#paper-list li')),
  },
  {
    el: '#language',
    title: 'Language of the questions',
    text: 'Write each paper in one language. Helpers only see papers in the student’s own language, so a Tamil student gets the Tamil paper.',
    before: async () => {
      if (isHidden('#edit-view')) {
        click('#new-paper');
        openedEditor = true;
      }
    },
  },
  {
    el: '#import-btn',
    title: 'Upload a paper',
    text: 'Choose a Word file, PDF or photo of the paper. Questions, options and marks are picked out automatically – you check them before saving.',
  },
  {
    el: '#import-keep',
    title: 'Two-language papers',
    text: 'For papers printed in Tamil and English (or another pair), choose which half to keep – the paper’s language, English or both.',
  },
  {
    el: '#open-builder',
    title: 'Question builder',
    text: 'No file? The builder asks how many questions, then for each one: MCQ, short or long answer, how many options, and the marks.',
  },
  {
    el: '#questions',
    title: 'Each question',
    text: 'Set the type and marks, type the question (or 🎤 dictate it), and fill in the options for multiple choice. Reorder with Up and Down.',
  },
  {
    el: '#preview',
    title: 'Preview aloud',
    text: 'Hear the paper exactly as students will – questions and options read aloud.',
  },
  {
    el: '#publish',
    title: 'Save and publish',
    text: 'Publishing makes the paper available to helpers in the exam room. You can save a draft first and publish later.',
  },
];

// ---------------------------------------------------------------- helper: exam room
const DASHBOARD = [
  {
    el: '.page-head a[href="/setup.html"]',
    title: 'Add a student',
    text: 'Set up each student before the exam: their condition, language, question paper and extra time.',
  },
  {
    el: '#summary',
    title: 'The room at a glance',
    text: 'How many students are waiting, writing, paused or finished.',
  },
  {
    el: '#sessions',
    title: 'Student cards',
    text: 'One card per student: live status, time left and the join code. Start, pause or end an exam here (with your PIN), open the answer sheet or the log, or remove a student with ×.',
    before: () => until(() => document.querySelector('#sessions > *'), 2000),
  },
  {
    el: '#sound-toggle',
    title: 'Sound alerts',
    text: 'Turn this on so you hear a beep when a student says “Hey, help”. A red Needs help banner also appears at the top – click I’m coming.',
  },
  {
    el: '#scope',
    title: 'Today or all sessions',
    text: 'Show only today’s and running exams, or every session.',
  },
  {
    el: null,
    title: 'Next: set up a student',
    text: 'Continue to the New student page for a short tour of the setup form.',
  },
];

// ---------------------------------------------------------------- helper: new student
const SETUP = [
  { el: '#student', title: 'Who is writing?', text: 'A roll number or name, so you can find the student in the exam room.' },
  {
    el: '#profiles',
    title: 'Condition',
    text: 'Tick every condition that applies. The screen and voice settings (large text, high contrast, hands-free and so on) are chosen automatically.',
  },
  { el: '#language', title: 'The student’s language', text: 'Questions, answers and the reading voice use this language. Voice commands are always English (“Hey, next”).' },
  { el: '#paper', title: 'Question paper', text: 'Only published papers in the student’s language are listed.' },
  { el: '#extra', title: 'Extra time', text: 'Add any extra minutes the student is allowed on top of the paper’s duration.' },
  {
    el: '#setup-form button[value=practice]',
    title: 'Practice first',
    text: 'A practice session lets the student try the voice commands before the real exam. Nothing is marked.',
  },
  {
    el: '#setup-form button[value=exam]',
    title: 'Create the exam',
    text: 'You get a 6-character join code. Then choose “Start exam on this device”, or give the code to the student to type on their own phone.',
  },
];

// ---------------------------------------------------------------- login (first stop of the helper tour)
const nextPage = params.get('next') || '';
const loginRole = 'helper'; // the helper is also the teacher
const demoValue = (cls) => document.querySelector(`#demo-${loginRole} .${cls}`)?.textContent.trim() || '';
const LOGIN = [
  {
    el: '#demo-hint',
    title: 'Demo accounts',
    text: 'No sign-up needed. The demo school’s usernames and passwords are shown in this box.',
  },
  {
    el: `#demo-${loginRole}`,
    title: `The ${loginRole} account`,
    text: `This row has the ${loginRole} username and password. Next, type them into the form.`,
  },
  {
    el: '#username',
    also: `#demo-${loginRole} .demo-user`,
    focusTarget: true,
    title: 'Type the username',
    text: `Look at the Demo accounts box (highlighted below) and type the ${loginRole} username here.`,
    okText: 'Username is right.',
    done: () => document.querySelector('#username').value.trim().toLowerCase() === demoValue('demo-user').toLowerCase(),
  },
  {
    el: '#password',
    also: `#demo-${loginRole} .demo-pass`,
    focusTarget: true,
    title: 'Type the password',
    text: `Now type the ${loginRole} password from the highlighted box below.`,
    okText: 'Password is right.',
    done: () => {
      const want = demoValue('demo-pass');
      return Boolean(want) && document.querySelector('#password').value === want;
    },
  },
  {
    el: '#login-form button[type=submit]',
    title: 'Log in',
    text: `Click Log in. The tour continues on the ${/teacher\.html/.test(nextPage) ? 'Question papers' : 'Exam room'} page.`,
  },
];

const TOURS = {
  '/login.html': {
    steps: LOGIN,
    ready: () => until(() => !document.querySelector('#demo-hint')?.hidden, 2000),
    finishLabel: 'Log in',
    onFinish: () => document.querySelector('#login-form')?.requestSubmit(), // same as clicking the spotlighted Log in button
    auto: /tour=1/.test(nextPage), // only when coming from the start page's Helper button
    noButton: true,
  },
  '/teacher.html': {
    get steps() {
      return document.body.dataset.role === 'helper' ? HELPER_PAPERS : TEACHER;
    },
    ready: () => until(() => document.querySelector('#paper-list li')),
    onEnd: () => {
      // Leave the page as it was: close the empty editor the tour opened.
      if (openedEditor && !document.querySelector('#title')?.value.trim()) click('#back');
      openedEditor = false;
    },
  },
  '/dashboard.html': {
    steps: DASHBOARD,
    ready: () => until(() => document.querySelector('#summary')?.textContent !== 'Loading…'),
    finishLabel: 'Continue to New student',
    onFinish: () => location.assign('/setup.html?tour=1'),
  },
  '/setup.html': {
    steps: SETUP,
    ready: () => until(() => document.querySelector('#paper option')),
  },
};

const tour = TOURS[page];
if (tour && !tour.noButton) {
  // "Take the tour" button in the top bar, before Log out.
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'tour-btn';
  btn.textContent = 'Take the tour';
  btn.addEventListener('click', run);
  const logout = document.querySelector('header nav #logout');
  logout?.before(btn);

}
if (tour?.auto) run();
if (tour && !tour.noButton) {
  if (params.get('tour') === '1') {
    // Remove ?tour=1 so a reload does not restart it.
    params.delete('tour');
    history.replaceState(null, '', location.pathname + (params.size ? `?${params}` : '') + location.hash);
    run();
  }
}

async function run() {
  await tour.ready?.();
  startTour(tour.steps, { onEnd: tour.onEnd, finishLabel: tour.finishLabel, onFinish: tour.onFinish });
}
