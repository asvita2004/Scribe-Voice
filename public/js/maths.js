// Maths mode: spoken maths words become symbols – "two x square plus five into three equals twenty" →
// "2x² + 5 × 3 = 20". A fixed word list with fuzzy spelling ("plas", "devided", "multiplyed"), so the same
// words always give the same result and nothing is added, removed or "corrected": only the way the student's
// own words are written changes. Works in the browser and in Node (unit tests).

const NUM_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SCALES = { hundred: 100, thousand: 1000, lakh: 100000, lakhs: 100000 };

// Longest phrases first. kind: 'bin' (between two terms), 'pre' (before a term), 'post' (after a term),
// 'cond' (only between two terms – the word is ordinary English otherwise), 'sym' (always).
const PHRASES = [
  ['is greater than or equal to', '≥', 'bin'],
  ['is less than or equal to', '≤', 'bin'],
  ['greater than or equal to', '≥', 'bin'],
  ['less than or equal to', '≤', 'bin'],
  ['is not equal to', '≠', 'bin'],
  ['not equal to', '≠', 'bin'],
  ['is equal to', '=', 'bin'],
  ['is equals to', '=', 'bin'],
  ['equal to', '=', 'bin'],
  ['equals to', '=', 'bin'],
  ['equals', '=', 'bin'],
  ['equal', '=', 'bin'],
  ['is greater than', '>', 'bin'],
  ['greater than', '>', 'bin'],
  ['is less than', '<', 'bin'],
  ['less than', '<', 'bin'],
  ['plus', '+', 'bin'],
  ['minus', '−', 'bin'],
  ['negative', '−', 'pre'],
  ['multiplied by', '×', 'bin'],
  ['multiplied with', '×', 'bin'],
  ['multiply by', '×', 'bin'],
  ['multiply with', '×', 'bin'],
  ['multiply', '×', 'bin'],
  ['times', '×', 'bin'],
  ['into', '×', 'cond'], // Indian usage: "5 into 3" = 5 × 3
  ['divided by', '÷', 'bin'],
  ['divided with', '÷', 'bin'],
  ['divide by', '÷', 'bin'],
  ['by', '/', 'cond'], // "3 by 4" = 3/4
  ['over', '/', 'cond'],
  ['cube root of', '∛', 'pre'],
  ['cube root', '∛', 'pre'],
  ['square root of', '√', 'pre'],
  ['square root', '√', 'pre'],
  ['root of', '√', 'pre'],
  ['root', '√', 'pre'],
  ['the whole squared', '²', 'whole'], // "a plus b whole square" → (a + b)²
  ['the whole square', '²', 'whole'],
  ['whole squared', '²', 'whole'],
  ['whole square', '²', 'whole'],
  ['the whole cubed', '³', 'whole'],
  ['the whole cube', '³', 'whole'],
  ['whole cubed', '³', 'whole'],
  ['whole cube', '³', 'whole'],
  ['squared', '²', 'post'],
  ['square', '²', 'post'],
  ['cubed', '³', 'post'],
  ['cube', '³', 'post'],
  ['open bracket', '(', 'sym'],
  ['bracket', '(', 'pre'],
  ['brackets', '(', 'pre'],
  ['bracket open', '(', 'sym'],
  ['open brackets', '(', 'sym'],
  ['open parenthesis', '(', 'sym'],
  ['close bracket', ')', 'sym'],
  ['bracket close', ')', 'sym'],
  ['close brackets', ')', 'sym'],
  ['close parenthesis', ')', 'sym'],
  ['percent', '%', 'post'],
  ['per cent', '%', 'post'],
  ['degrees', '°', 'post'],
  ['degree', '°', 'post'],
  ['pi', 'π', 'sym'],
  // Tamil
  ['கூட்டல்', '+', 'bin'],
  ['கழித்தல்', '−', 'bin'],
  ['பெருக்கல்', '×', 'bin'],
  ['வகுத்தல்', '÷', 'bin'],
  ['சமம்', '=', 'bin'],
  // Hindi
  ['प्लस', '+', 'bin'],
  ['जोड़', '+', 'bin'],
  ['माइनस', '−', 'bin'],
  ['घटा', '−', 'bin'],
  ['गुणा', '×', 'bin'],
  ['भाग', '÷', 'bin'],
  ['बराबर', '=', 'bin'],
].map(([words, sym, kind]) => ({ words: words.split(' '), sym, kind })).sort((a, b) => b.words.length - a.words.length);

const SUPERSCRIPT = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
const OPERATOR = /^[+−×÷=/<>≤≥≠(]$/u;
const VARIABLE_WORDS = { ex: 'x', eks: 'x', why: 'y', zed: 'z', zee: 'z' };

function distance(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
}

/** A spoken word matches a maths word exactly, or with one letter off for longer words ("plas", "devided"). */
function wordMatches(spoken, target) {
  if (spoken === target) return true;
  if (target.length < 4 || spoken.length < 4) return false;
  if (/^\d/.test(spoken)) return false;
  return distance(spoken, target) <= 1;
}

const clean = (w) => w.toLowerCase().replace(/[.,!?;:"“”]+$/u, '').replace(/^["“]+/u, '');
const isNumber = (t) => /^\d+(?:\.\d+)?$/.test(t);
// "a" is usually the English word; when it is clearly a maths letter it is marked with VAR (removed at the end).
const VAR = '⁣';
const isVariable = (t) => /^[a-zA-Z]⁣?$/.test(t) && !/^[aAiI]$/.test(t);
const MATHS_AFTER_A = new Set(['plus', 'minus', 'times', 'into', 'equals', 'equal', 'by', 'multiplied', 'multiply', 'divided', 'whole', 'over', '+', '−', '-', '=', '×', '÷']);
const POWER_WORDS = new Set(['square', 'squared', 'cube', 'cubed']);
/** Is the word "a" at words[i] a maths letter? ("a square plus b square", "2 a b", "= a + b"; not "draw a square") */
function aIsVariable(words, i, prev) {
  if (clean(words[i]) !== 'a') return false;
  const n1 = clean(words[i + 1] || '');
  const n2 = clean(words[i + 2] || '');
  if (prev != null && (isNumber(prev) || OPERATOR.test(prev) || isVariable(prev) || /[²³⁰¹⁴⁵⁶⁷⁸⁹)]$/u.test(prev))) return true;
  if (MATHS_AFTER_A.has(n1) || isNumber(n1) || /^[b-hj-z]$/.test(n1)) return true;
  if (POWER_WORDS.has(n1) && (MATHS_AFTER_A.has(n2) || n2 === 'is')) return true;
  return false;
}
const isOperand = (t) => t != null && ((/[+−×÷=-]/u.test(t) && /[\da-zA-Z)]$/.test(t) && t.length > 2) ||isNumber(t) || isVariable(t) || /^[)²³⁰¹⁴⁵⁶⁷⁸⁹%°π]$/u.test(t.slice(-1)) || /^\d+[a-z]$/i.test(t));
const startsOperand = (t) => t != null && (isNumber(t) || isVariable(t) || /^[(√∛π−]/u.test(t));

/** Read number words ("twenty five", "two hundred and five", "three point five") into digits. */
function readNumbers(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const w = clean(words[i]);
    if (!(w in NUM_WORDS) && !(w in SCALES && out.length && isNumber(out[out.length - 1]))) {
      out.push(words[i]);
      continue;
    }
    if (w in SCALES) {
      // "two hundred": multiply the number just read
      out[out.length - 1] = String(Number(out[out.length - 1]) * SCALES[w]);
      continue;
    }
    let total = 0;
    let current = NUM_WORDS[w];
    let j = i + 1;
    while (j < words.length) {
      const n = clean(words[j]);
      if (current >= 20 && current % 10 === 0 && current < 100 && n in NUM_WORDS && NUM_WORDS[n] < 10) current += NUM_WORDS[n];
      else if (n in SCALES) {
        current *= SCALES[n];
        if (SCALES[n] >= 1000) {
          total += current;
          current = 0;
        }
      } else if (n === 'and' && j + 1 < words.length && clean(words[j + 1]) in NUM_WORDS && (current >= 100 || total)) {
        // "two hundred and five"
      } else if ((current >= 100 || total) && n in NUM_WORDS) {
        current += NUM_WORDS[n];
      } else break;
      j++;
    }
    out.push(String(total + current));
    i = j - 1;
  }
  return out;
}

/**
 * Convert spoken maths in a dictated chunk to symbols. Ordinary words are kept exactly as spoken.
 * @returns {{ text: string, changed: boolean }}
 */
export function mathify(input) {
  const raw = String(input || '').trim();
  if (!raw) return { text: raw, changed: false };
  const words = readNumbers(raw.split(/\s+/));
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const w = clean(words[i]);
    // decimal point: "3 point 5"
    if (w === 'point' && isNumber(out[out.length - 1] || '') && isNumber(clean(words[i + 1] || ''))) {
      out[out.length - 1] = `${out[out.length - 1]}.${clean(words[i + 1])}`;
      i++;
      continue;
    }
    // powers: "to the power (of) 4", "raised to 4"
    // the letter "a" in maths
    if (w === 'a' && aIsVariable(words, i, out[out.length - 1])) {
      out.push(words[i].replace(/[.,!?;:]+$/, '') + VAR);
      continue;
    }
    const pw = words.slice(i, i + 5).map(clean);
    const powerLen = pw[0] === 'to' && pw[1] === 'the' && pw[2] === 'power' ? (pw[3] === 'of' ? 4 : 3) : pw[0] === 'raised' && pw[1] === 'to' ? 2 : pw[0] === 'power' ? 1 : 0;
    if (powerLen && isOperand(out[out.length - 1]) && /^\d+$/.test(pw[powerLen] || '')) {
      out[out.length - 1] += [...pw[powerLen]].map((d) => SUPERSCRIPT[d]).join('');
      i += powerLen;
      continue;
    }
    let matched = null;
    for (const p of PHRASES) {
      if (i + p.words.length > words.length) continue;
      if (p.words.every((pwd, k) => wordMatches(clean(words[i + k]), pwd))) {
        matched = p;
        break;
      }
    }
    if (matched) {
      const prev = out[out.length - 1];
      const next = readNext(words, i + matched.words.length);
      const ok =
        matched.kind === 'sym' ||
        (matched.kind === 'pre' && (startsOperand(next) || matched.words.at(-1) === 'of')) ||
        (matched.kind === 'post' && isOperand(prev)) ||
        (matched.kind === 'whole' && isOperand(prev)) ||
        (matched.kind === 'bin' && (isOperand(prev) || startsOperand(next) || prev === ')')) ||
        (matched.kind === 'cond' && isOperand(prev) && startsOperand(next));
      // "square" / "cube" also start "square root" / "cube root" – handled by the longer phrase above.
      if (ok && matched.kind === 'whole') {
        wrapWhole(out, matched.sym);
        i += matched.words.length - 1;
        continue;
      }
      if (ok) {
        out.push(matched.sym);
        i += matched.words.length - 1;
        continue;
      }
    }
    // variables said as words: "ex" → x, only next to maths
    const nextSym = readNext(words, i + 1);
    if (VARIABLE_WORDS[w] && (isOperand(out[out.length - 1]) || OPERATOR.test(out[out.length - 1] || '') || startsOperand(nextSym) || OPERATOR.test(nextSym || ''))) {
      out.push(VARIABLE_WORDS[w]);
      continue;
    }
    out.push(isNumber(w) ? w : words[i]); // every other word exactly as spoken (case too)
  }
  const text = tidy(out.join(' '));
  return { text, changed: text !== raw };
}

/** "a + b" then "whole square": bracket the expression just written and raise it, "(a + b)²". */
function wrapWhole(out, sym) {
  const isMathsToken = (t) => isOperand(t) || OPERATOR.test(t) || t === ')' || /^[\d(√∛π−+×÷]/u.test(t) || /[+−×÷²³)]/u.test(t);
  let start = out.length - 1;
  while (start > 0 && isMathsToken(out[start - 1]) && !/^[=<>≤≥≠]$/u.test(out[start - 1])) start--;
  const part = out.slice(start);
  const open = part.filter((t) => t.includes('(')).length - part.filter((t) => t.includes(')')).length;
  if (out[start] === '(' && open > 0) out.push(')');
  else if ((part.length > 1 || /[+−×÷-]/u.test(part[0])) && !(out[start] === '(' && out[out.length - 1] === ')' && open === 0)) {
    out.splice(start, 0, '(');
    out.push(')');
  }
  out[out.length - 1] += sym;
}

function readNext(words, i) {
  if (i >= words.length) return null;
  const w = clean(words[i]);
  if (w === 'a' && aIsVariable(words, i, null)) return 'x';
  if (w in NUM_WORDS) return '0';
  if (VARIABLE_WORDS[w]) return 'x';
  for (const p of PHRASES) {
    if (p.kind === 'pre' || p.kind === 'bin' || p.sym === '(' || p.sym === 'π') {
      if (i + p.words.length <= words.length && p.words.every((pw, k) => wordMatches(clean(words[i + k]), pw))) return p.sym;
    }
  }
  return w;
}

/** Spacing like a printed answer: "2 x ²" → "2x²", "( a + b )" → "(a + b)". */
function tidy(s) {
  const maths = /[=+−×÷²³]/u.test(s);
  s = s.replace(new RegExp(VAR, 'g'), '');
  s = s
    .replace(/(\d) (?=[a-zA-Z](?![a-zA-Z]))/g, '$1') // 2 x → 2x (not "2 apples")
    .replace(/ ([²³⁰¹⁴⁵⁶⁷⁸⁹%°])/gu, '$1')
    .replace(/([(√∛]) /gu, '$1')
    .replace(/ \)/g, ')')
    .replace(/(^|[(=+×÷<>≤≥≠] ?)− (?=[\da-z(√π])/gu, '$1−') // unary minus: "= −4", not "25 − 7"
    .replace(/([\da-zA-Z]) \/ ([\da-zA-Z])/g, '$1/$2') // 3 by 4 → 3/4, a by b → a/b
    .replace(/\s+/g, ' ')
    .trim();
  // "2a b" → 2ab, "3a² b" → 3a²b: single letters side by side in a maths line are one term
  if (maths) s = s.replace(/(?<![\p{L}\d])(\d*[a-zA-Z][²³⁰¹⁴⁵⁶⁷⁸⁹]*) (?=[a-zA-Z](?![\p{L}]))/gu, '$1');
  return s;
}

const SPEAK = [
  [/≥/g, ' greater than or equal to '],
  [/≤/g, ' less than or equal to '],
  [/≠/g, ' not equal to '],
  [/=/g, ' equals '],
  [/>/g, ' greater than '],
  [/</g, ' less than '],
  [/\+/g, ' plus '],
  [/[−]/g, ' minus '],
  [/ - /g, ' minus '],
  [/×/g, ' times '],
  [/÷/g, ' divided by '],
  [/(\d)\s*\/\s*(\d)/g, '$1 over $2'],
  [/∛/g, ' cube root of '],
  [/√/g, ' square root of '],
  [/²/g, ' squared '],
  [/³/g, ' cubed '],
  [/π/g, ' pi '],
  [/%/g, ' percent '],
  [/°/g, ' degrees '],
  [/\(/g, ' open bracket '],
  [/\)/g, ' close bracket '],
];

/** Text for reading a maths answer aloud: symbols as words, digits one by one inside long numbers. */
export function speakMaths(text) {
  let s = String(text || '').replace(/([⁰¹⁴⁵⁶⁷⁸⁹]+)/gu, (m) => ` to the power ${[...m].map((c) => Object.keys(SUPERSCRIPT).find((k) => SUPERSCRIPT[k] === c)).join('')} `);
  for (const [re, w] of SPEAK) s = s.replace(re, w);
  return s.replace(/(\d)([a-z])/gi, '$1 $2').replace(/\s+/g, ' ').trim();
}

/** Subjects that switch maths mode on by themselves. */
export const isMathsSubject = (subject) => /math|கணித|गणित|গণিত|గణిత|ganit/i.test(String(subject || ''));

// ---------------------------------------------------------------- the "little AI" safety net
// When the word list leaves an unknown word between two terms ("5 multiplication 3"), the server may ask a
// language model to write it with symbols. mathsGuard() then accepts the result ONLY if every number and
// letter is exactly what the student said, in the same order, and no new words appear. Otherwise the
// word-list result is kept. The student hears it read back either way, and the spoken words stay in the history.

const CONNECTORS = new Set(['and', 'the', 'not', 'then', 'so', 'get', 'gives', 'give', 'we', 'is', 'are', 'was', 'of', 'therefore', 'hence', 'thus', 'answer', 'step', 'that', 'which', 'when', 'where', 'with', 'from', 'for', 'have', 'has', 'all', 'by', 'into', 'over']);

/** True when a word the list does not know sits between two maths terms: worth a second look. */
export function needsHelp(converted) {
  const t = String(converted || '').split(/\s+/);
  for (let i = 1; i < t.length - 1; i++) {
    const w = t[i].toLowerCase().replace(/[.,;:!?]+$/, '');
    if (/^\p{L}{3,}$/u.test(w) && !CONNECTORS.has(w) && /[\dA-Za-z)²³π]$/u.test(t[i - 1]) && /^[\d(√∛πA-Za-z]/u.test(t[i + 1]) && (/\d/.test(t[i - 1]) || /\d/.test(t[i + 1]))) return true;
  }
  return false;
}

const numbersIn = (s) => (String(s).match(/\d+(?:\.\d+)?/g) || []).join(' ');
const lettersIn = (s) => (String(s).match(/(?<![\p{L}])[a-zA-Z](?![\p{L}])/gu) || []).join(' ').toLowerCase();
const wordsIn = (s) => (String(s).toLowerCase().match(/\p{L}{2,}/gu) || []);

/**
 * Accept a model's maths text only if it keeps the student's numbers and letters exactly, in order, and
 * adds no words. Returns the accepted text or null.
 */
export function mathsGuard(spoken, candidate) {
  const c = String(candidate || '').trim();
  if (!c || c.length > 400) return null;
  const base = mathify(spoken).text; // the student's number words already as digits
  if (numbersIn(c) !== numbersIn(base)) return null;
  if (lettersIn(c) !== lettersIn(base)) return null;
  const said = new Set(wordsIn(spoken).concat(wordsIn(base)));
  if (wordsIn(c).some((w) => !said.has(w))) return null;
  if (/[^\p{L}\p{M}\d\s.+\-−×÷=/<>≤≥≠()√∛²³⁰¹⁴⁵⁶⁷⁸⁹%°π^,]/u.test(c)) return null;
  return c;
}
