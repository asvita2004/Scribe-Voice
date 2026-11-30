// Languages offered for exams. Shared by the browser and the server.
//
// The student's language is chosen once, on the setup page. Questions, answers, on-screen text and the
// app's spoken guidance are all in that language; buttons and voice commands are in English.
// Each language has a pack in /js/lang/<pack>.js. To add a language: write one pack file and add a line here.

export const LANGUAGES = Object.freeze([
  { code: 'en-IN', name: 'English (India)', native: 'English', pack: 'en' },
  { code: 'ta-IN', name: 'Tamil', native: 'தமிழ்', pack: 'ta' },
  { code: 'hi-IN', name: 'Hindi', native: 'हिन्दी', pack: 'hi' },
  { code: 'bn-IN', name: 'Bengali', native: 'বাংলা', pack: 'bn' },
  { code: 'te-IN', name: 'Telugu', native: 'తెలుగు', pack: 'te' },
  { code: 'mr-IN', name: 'Marathi', native: 'मराठी', pack: 'mr' },
]);

export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code);

/** Multiple-choice option labels as printed on papers in each language: (அ) (ஆ) … / (a) (b) … */
const OPTION_LABELS = {
  'ta-IN': ['அ', 'ஆ', 'இ', 'ஈ', 'உ', 'ஊ', 'எ', 'ஏ'],
  'hi-IN': ['क', 'ख', 'ग', 'घ', 'ङ', 'च', 'छ', 'ज'],
  'mr-IN': ['क', 'ख', 'ग', 'घ', 'ङ', 'च', 'छ', 'ज'],
  'bn-IN': ['ক', 'খ', 'গ', 'ঘ', 'ঙ', 'চ', 'ছ', 'জ'],
  'te-IN': ['అ', 'ఆ', 'ఇ', 'ఈ', 'ఉ', 'ఊ', 'ఋ', 'ఎ'],
};
export function optionLabel(lang, i) {
  return (OPTION_LABELS[lang] || 'abcdefgh'.split(''))[i] ?? String(i + 1);
}

export function languageInfo(code) {
  return LANGUAGES.find((l) => l.code === code) || null;
}

export function languageLabel(code) {
  const l = languageInfo(code);
  return l ? (l.name.includes(l.native) ? l.name : `${l.name} (${l.native})`) : code;
}

/**
 * Which language a piece of text is written in, judged by its script (Unicode block).
 * Used to read a mixed-language answer aloud with the right voice for each part.
 * Devanagari is shared by Hindi and Marathi: the student's own language is used when it is one of them.
 */
const SCRIPTS = [
  [/[஀-௿]/u, ['ta-IN']],
  [/[ऀ-ॿ]/u, ['hi-IN', 'mr-IN']],
  [/[ঀ-৿]/u, ['bn-IN']],
  [/[ఀ-౿]/u, ['te-IN']],
  [/[A-Za-z]/, ['en-IN']],
];

function langOfChar(ch, prefer) {
  for (const [re, langs] of SCRIPTS) {
    if (re.test(ch)) return langs.find((l) => prefer.includes(l)) ?? langs[0];
  }
  return null; // spaces, digits, punctuation: belong to the surrounding text
}

/**
 * Split text into runs of one language each: "Delhi டெல்லி है" →
 * [{lang:'en-IN', text:'Delhi '}, {lang:'ta-IN', text:'டெல்லி '}, {lang:'hi-IN', text:'है'}].
 * `offset` is where each run starts in the original text (used for word highlighting).
 */
export function scriptRuns(text, prefer = [], fallback = 'en-IN') {
  const runs = [];
  let cur = null;
  let lead = '';
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const lang = langOfChar(ch, prefer);
    if (!lang) {
      if (cur) cur.text += ch;
      else lead += ch;
      continue;
    }
    if (cur && cur.lang === lang) cur.text += ch;
    else {
      cur = { lang, text: (runs.length ? '' : lead) + ch, offset: runs.length ? i : 0 };
      runs.push(cur);
    }
  }
  if (!runs.length && s.trim()) return [{ lang: fallback, text: s, offset: 0 }];
  return runs.filter((r) => r.text.trim());
}
