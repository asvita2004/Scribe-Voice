// Question papers read aloud: maths and science notation turned into the words a teacher would say,
// so a speech voice never skips "²", says "dash" for minus, or reads "(a)" as "uh".
//   "x²-2x-24"      → "x squared minus 2 x minus 24"
//   "√(3):1"        → "square root of 3 is to 1"
//   "{2, 3, 5}"     → "the set 2, 3, 5"
//   "mⁿ", "2ᵐⁿ − 1" → "m to the power n", "2 to the power m n, minus 1"
//   "6ᵗʰ term"      → "6th term";  "H₂O" → "H 2 O";  "₹ 500" → "rupees 500";  "f : A → B" → "f from A to B"
// Ordinary sentences are left as they are (hyphenated words, years, abbreviations).
// Pure function, no DOM: unit-tested in Node.

const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-', 'ⁿ': 'n', 'ᵐ': 'm', 'ˣ': 'x', 'ʸ': 'y', 'ᵃ': 'a', 'ᵇ': 'b', 'ᶜ': 'c', 'ᵈ': 'd', 'ᵉ': 'e', 'ᶠ': 'f', 'ᵍ': 'g', 'ʰ': 'h', 'ⁱ': 'i', 'ʲ': 'j', 'ᵏ': 'k', 'ˡ': 'l', 'ᵒ': 'o', 'ᵖ': 'p', 'ʳ': 'r', 'ˢ': 's', 'ᵗ': 't', 'ᵘ': 'u', 'ᵛ': 'v', 'ʷ': 'w', 'ᶻ': 'z', 'ᵀ': 'T' };
const SUB = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', 'ₙ': 'n', 'ₓ': 'x', 'ₐ': 'a', 'ₑ': 'e', 'ₒ': 'o', 'ᵢ': 'i' };
const SUP_RE = new RegExp(`[${Object.keys(SUP).join('')}]+`, 'gu');
const SUB_RE = new RegExp(`[${Object.keys(SUB).join('')}]+`, 'gu');

const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };

/** A maths "term" character next to a minus or slash: digit, single-letter variable, bracket, power. */
// (one or two letters: "x", "kx"; longer words like "axis", "time" are ordinary words)
const TERM_END = /(?:\d|(?<![\p{L}])\p{L}{1,2}|\)|squared|cubed|pi)$/u;
const TERM_START = /^(?:\d|\p{L}{1,2}(?![\p{L}])|\(|√|π)/u;

function powerWords(base, sup) {
  const s = [...sup].map((c) => SUP[c]).join('');
  if (/^(?:th|st|nd|rd)$/.test(s) && /\d$/.test(base)) return `${base}${s}`; // 6ᵗʰ → 6th
  if (s === 'T') return `${base} transpose `;
  if (s === '-1') return `${base} inverse `;
  if (s === '2') return `${base} squared `;
  if (s === '3') return `${base} cubed `;
  if (s === '-' || s === '+') return `${base} ${s === '-' ? 'minus' : 'plus'} `; // ions: OH⁻, Na⁺
  // numbers stay whole ("minus 11"), letters are spelt ("m n")
  const sign = s[0] === '-' ? 'minus ' : s[0] === '+' ? 'plus ' : '';
  const spoken = sign + s.replace(/^[-+]/, '').replace(/[a-z]{2,}/gi, (w) => w.split('').join(' '));
  return `${base} to the power ${spoken}, `;
}

/** Text for reading a question (or an option) aloud. */
export function speakQuestion(input) {
  let s = String(input || '');
  if (!s.trim()) return s;

  // blanks, money, units with powers
  s = s.replace(/_{2,}|\.{4,}|…{2,}/g, ' blank ');
  s = s.replace(/₹\s*/g, 'rupees ');
  s = s.replace(/\b(k?m|cm|mm)\s*²/g, (m, u) => `square ${UNIT_WORD[u]}`);
  s = s.replace(/\b(k?m|cm|mm)\s*³/g, (m, u) => `cubic ${UNIT_WORD[u]}`);
  s = s.replace(/\b(km|m|cm)\s*\/\s*(hr|h|s|sec|min)\b/g, (m, a, b) => `${UNIT_WORD[a]} per ${TIME_WORD[b]}`);

  // chemical formulas: "C₂H₅OH" → "C 2 H 5 O H", "3O₂" → "3 O 2"
  s = s.replace(/(\d?)((?:[A-Z][a-z]?[₀-₉]*)*[A-Z][a-z]?[₀-₉]+(?:[A-Z][a-z]?[₀-₉]*)*)/gu, (m, n, f) => `${n ? `${n} ` : ''}${f.match(/[A-Z][a-z]?|[₀-₉]+/gu).map((x) => (/[₀-₉]/u.test(x) ? [...x].map((c) => SUB[c]).join('') : x.length === 1 ? x : x)).join(' ')} `);
  s = s.replace(/\b([A-Z]{2,3})(?=[⁺⁻](?![⁰¹²³⁴⁵⁶⁷⁸⁹]))/g, (m) => m.split('').join(' ')); // OH⁻ → O H minus
  s = s.replace(/(\d)\s*\^?\s*[○º]/g, '$1°'); // "30^○" (OCR) → 30°
  s = s.replace(/\b(sin|cos|tan|cot|sec|cosec)(?=[A-Zθαβ])/g, '$1 ');
  // powers and subscripts
  s = s.replace(new RegExp(`([\\p{L}\\d)])(${SUP_RE.source})`, 'gu'), (m, base, sup) => powerWords(base, sup));
  s = s.replace(SUP_RE, (m) => ` to the power ${[...m].map((c) => SUP[c]).join('').replace(/^-/, 'minus ')}, `);
  s = s.replace(SUB_RE, (m) => ` ${[...m].map((c) => SUB[c]).join(' ')} `);

  // functions and sets: "f : A → B", "{x | ...}", "{2, 3}", "n(A)", "f(x)", "A ∩ B"
  s = s.replace(/\b([a-z])\s*:\s*([A-Z])\s*(?:→|->)\s*([A-Z])\b/g, '$1 from $2 to $3');
  s = s.replace(/→|⟶|->/g, ' gives ');
  s = s.replace(/\{\s*/g, ' the set ').replace(/\s*\}/g, ', ');
  s = s.replace(/\s\|\s/g, ' such that ');
  s = s.replace(/(?<![\p{L}])([A-Za-z])\s*\(\s*([^()]{1,12}?)\s*\)/gu, (m, f, arg) => `${f} of ${arg},`);
  s = s.replace(/∩/g, ' intersection ').replace(/∪/g, ' union ').replace(/∈/g, ' belongs to ').replace(/⊂/g, ' is a subset of ').replace(/φ|∅/g, ' phi ');
  s = s.replace(/([A-Za-z])̄|Ā/g, (m, l) => `${l || 'A'} bar`);

  // roots, ratios, angles
  s = s.replace(/√\s*\(\s*([^()]+?)\s*\)/g, ' square root of $1 ').replace(/∛\s*\(\s*([^()]+?)\s*\)/g, ' cube root of $1 ');
  s = s.replace(/√/g, ' square root of ').replace(/∛/g, ' cube root of ');
  s = s.replace(/(?<!row\s?)(\d)\s*:\s*(\d)/g, '$1 is to $2'); // ratios, not "row 1: 2, 1"
  s = s.replace(/∠\s*/g, ' angle ').replace(/△|Δ(?=\s*[A-Z]{3})/g, ' triangle ').replace(/°/g, ' degrees').replace(/∥/g, ' is parallel to ').replace(/⊥/g, ' is perpendicular to ');

  // sub-parts "(i)", "(ii)": "part 1"
  s = s.replace(/\(\s*(i{1,3}|iv|vi{0,3}|ix)\s*\)/g, (m, r) => ` part ${ROMAN[r]}, `);
  s = s.replace(/(^|\s|OR\s)\(([a-d])\)\s/g, (m, pre, l) => `${pre}part ${l.toUpperCase()}, `); // "(a) Draw … OR (b) Take"

  // minus: "x-6", "-8", "7x - 3y"; years and hyphenated words stay
  s = s.replace(/(\b(?:19|20)\d\d)\s*[-–]\s*(\d{2,4})\b/g, '$1 to $2');
  s = s.replace(/\s*([-–−])\s*/g, (m, dash, off, str) => {
    if (dash === '−') return ' minus ';
    const before = str.slice(0, off);
    const after = str.slice(off + m.length);
    const left = /(\S*)$/u.exec(before)[1];
    const rightIsTerm = TERM_START.test(after) || /^\d/.test(after);
    if (!rightIsTerm) return m;
    // "-8", "(-8, 8)", "= -1": a negative number
    if (left === '' || /[(=,<>]$/.test(left) || (/^\s/.test(m) && !/\s$/.test(m))) return ' minus ';
    // "x-6", "7x - 3y", "x squared-2x": between two terms (not "x-axis", "distance-time")
    if (TERM_END.test(left)) return ' minus ';
    return m;
  });
  // "1/3", "x/2", "4/3 π"
  s = s.replace(/(\d|(?<![\p{L}])\p{L}|\)|squared|cubed)\s*\/\s*(?=\d|\(|\p{L}(?![\p{L}]))/gu, '$1 over ');

  // operators and letters
  s = s.replace(/≥/g, ' greater than or equal to ').replace(/≤/g, ' less than or equal to ').replace(/≠/g, ' not equal to ');
  s = s.replace(/=/g, ' equals ').replace(/</g, ' less than ').replace(/>/g, ' greater than ');
  s = s.replace(/\+/g, ' plus ').replace(/×/g, ' times ').replace(/÷/g, ' divided by ').replace(/±/g, ' plus or minus ');
  s = s.replace(/π/g, ' pi ').replace(/θ/g, ' theta ').replace(/α/g, ' alpha ').replace(/β/g, ' beta ').replace(/λ/g, ' lambda ').replace(/∞/g, ' infinity ');
  s = s.replace(/⋯|\.\.\.|…/g, ', and so on, ');
  s = s.replace(/(\d)([a-z])(?![a-z])/g, '$1 $2'); // "2x" → "2 x"
  s = s.replace(/\s*:\s*$/u, ''); // "... is :" at the end
  return s.replace(/,\s*\./g, '.').replace(/\s+([,.?\])])/g, '$1').replace(/([[(])\s+/g, '$1').replace(/,\s*,/g, ',').replace(/\s+/g, ' ').trim();
}

const UNIT_WORD = { km: 'kilometres', m: 'metres', cm: 'centimetres', mm: 'millimetres' };
const TIME_WORD = { hr: 'hour', h: 'hour', s: 'second', sec: 'second', min: 'minute' };

/** True when the text has maths or science notation worth turning into words. */
export const hasNotation = (s) => /[=<>≤≥≠+×÷−√∛π°∠{}₹⁰¹²³⁴⁵⁶⁷⁸⁹ⁿᵐˣᵀ⁻₀₁₂₃₄₅₆₇₈₉→∩∪φ]|\d\s*[-/:]\s*\d|(?<![\p{L}])[a-z]\s*[-/]\s*[\da-z](?![\p{L}])|_{2,}/u.test(String(s || ''));
