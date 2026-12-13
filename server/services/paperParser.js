// Turns the text of a question paper into questions: number, text, type (MCQ / short / long), options and marks.
// It is a best guess from the layout of the paper – the teacher reviews every question before saving.
// Nothing is reworded: question and option text are copied exactly as they appear in the document.
//
// Handles the common Indian board layout, including bilingual papers (Tamil first, then English):
//   பிரிவு - I / SECTION - I          ← section heading
//   15x1=15                           ← marks per question for the section
//   1. உறவு இல்லாத ... (அ) y=x (ஆ) …  ← question in the first language, options (அ)(ஆ)(இ)(ஈ)
//   An example for a function …       ← the same question in English
//   (a) y = x (b) y = x - 1 …         ← English options

const INDIC = /[ऀ-෿]/; // Devanagari, Bengali, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada, Malayalam, Sinhala
const LATIN_WORD = /[A-Za-z]{3,}/;

// Option labels: (a) a) A. – (அ) – (क) – (ক) – (అ) ...
const LABELS = {
  latin: ['a', 'b', 'c', 'd', 'e', 'f'],
  ta: ['அ', 'ஆ', 'இ', 'ஈ', 'உ', 'ஊ'],
  deva: ['क', 'ख', 'ग', 'घ', 'ङ', 'च'],
  bn: ['ক', 'খ', 'গ', 'ঘ', 'ঙ', 'চ'],
  te: ['అ', 'ఆ', 'ఇ', 'ఈ', 'ఉ', 'ఊ'],
};
const ALL_LABELS = Object.values(LABELS).flat();
const LABEL_RE = new RegExp(`\\(\\s*-?\\s*(${ALL_LABELS.join('|')}|[A-F])\\s*\\)`, 'g');

const SECTION_RE = /^(?:part|section|பிரிவு|பகுதி|खण्ड|खंड|भाग|বিভাগ|విభాగం)\b|(?:^|\/)\s*(?:part|section)\s*[-–:]?\s*[ivx\d]+/i;
const HEADER_RE =
  /^(?:note|instructions?|அறிவுரை|குறிப்பு|निर्देश|नोट|time allowed|maximum marks|register number|no\. of printed pages|answer (?:all|any)|choose the correct|நேரம்|மொத்த மதிப்பெண்|பதிவு எண்|turn over)/i;
const MARKS_RULE = /(\d{1,3})\s*[x×X*]\s*(\d{1,2})\s*=\s*(\d{1,4})/; // 15x1=15
// "(5 marks)", "[5 marks]" or a bare "[5]" at the end ("(5)" alone is not used: it could be √(5) or a sub-part).
const MARKS_INLINE = /[[(]\s*(\d{1,2})\s*(?:marks?|mark|மதிப்பெண்(?:கள்)?|अंक)\s*[\])]|\[\s*(\d{1,2})\s*\]\s*$/i;
// Section totals and how many questions to answer – a backup when the "15x1=15" line is missing or misread.
const SECTION_TOTAL = /\(?\s*(?:marks?|mar\w{0,2}|மதிப்பெண்கள்)\s*[:：]\s*(\d{1,3})\s*\)?/i;
const ANSWER_COUNT = /answer\s+(?:all\s+(?:the\s+)?|any\s+)?(\d{1,2})\s+questions/i;
const QUESTION_START = /^(?:Q\.?\s*|प्रश्न\s*|வினா\s*)?(\d{1,3})\s*[.)]\s*(.*)$/i;
// Numbered "General instructions" at the top of a paper look like questions; these words give them away.
const INSTRUCTION_WORDS =
  /question paper|questions? paper|instructions?|candidates?|right[- ]hand margin|maximum marks|sealed|reverse jacket|answer (?:book|sheet|script)|reading time|minutes? (?:is|are|has)|time allowed|blue or black|ink|calculators?|mobile|electronic|not allowed|is compulsory|are compulsory|consists? of|contains? d+ questions|internal choice|section[s]? [a-e]|parts? [a-e]|write (?:your|the) (?:roll|register|name)|indicate (?:the )?(?:full|maximum) marks|வினாத்தாள்|அறிவுரை|निर्देश|प्रश्न[- ]पत्र/i;
const EITHER_OR = /^\s*\(?\s*(?:or|அல்லது|अथवा|या|অথবা|లేదా)\s*\)?\s*$/im;

const scriptOf = (line) => (INDIC.test(line) ? 'native' : LATIN_WORD.test(line) || /^\(?\s*[a-f]\s*\)/.test(line) ? 'en' : 'neutral');

/** Board papers print "8526 2" / "3 8526" (paper code + page number) and "Turn over" on every page; drop those lines. */
function dropPageFooters(lines) {
  const FOOT = /^(?:(\d{3,6}) (\d{1,2})|(\d{1,2}) (\d{3,6}))$/;
  const count = {};
  for (const l of lines) {
    const m = l.match(FOOT);
    if (m) count[m[1] || m[4]] = (count[m[1] || m[4]] || 0) + 1;
  }
  // "[ திருப்புக / Turn over", "P.T.O." at the bottom of a page.
  const TURN = /^\[?\s*(?:[^[\]]*\/\s*)?(?:turn over|p\.?\s?t\.?\s?o\.?)\s*\]?$/i;
  return lines.filter((l) => {
    if (TURN.test(l)) return false;
    const m = l.match(FOOT);
    return !(m && count[m[1] || m[4]] >= 3);
  });
}

/**
 * @param {string} text  plain text of the paper (one line per line of the document)
 * @param {object} opts  keep: 'native' | 'en' | 'both' – which half of a bilingual paper to keep
 * @returns {{ questions: Array<{text, type, options, marks}>, bilingual: boolean, warnings: string[] }}
 */
export function parsePaper(text, { keep = 'native' } = {}) {
  const lines = dropPageFooters(String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    .filter(Boolean));

  const runs = [[]]; // numbered lists; numbering that starts again at 1 begins a new list
  let cur = null;
  let sectionMarks = null;
  let expected = 1;
  let section = { total: null, answer: null };

  for (const line of lines) {
    if (SECTION_RE.test(line)) {
      section = { total: null, answer: null }; // marks never carry over into the next section
      sectionMarks = null;
    }
    const rule = line.match(MARKS_RULE);
    if (rule) sectionMarks = Number(rule[2]);
    const total = line.match(SECTION_TOTAL);
    if (total && !line.match(QUESTION_START)) section.total = Number(total[1]);
    const count = line.match(ANSWER_COUNT);
    if (count) section.answer = Number(count[1]);

    const start = line.match(QUESTION_START);
    const num = start ? Number(start[1]) : NaN;
    // A new question only if its number follows on (stops "2. ..." inside a question from splitting it).
    // Right after a heading (no open question) any later number is accepted: a section may start anywhere.
    const restart = start && num === 1 && runs[runs.length - 1].length > 0;
    if (start && (start[2] || '').length > 0 && (restart || (num >= expected && (num <= expected + 3 || !cur)))) {
      if (restart) runs.push([]);
      cur = { number: num, lines: [start[2]], marks: sectionMarks, section };
      runs[runs.length - 1].push(cur);
      expected = num + 1;
      continue;
    }
    if (SECTION_RE.test(line) || HEADER_RE.test(line) || rule) {
      cur = null; // headings and instructions never belong to a question
      continue;
    }
    if (line.length <= 3 && !/[a-z]{2}/i.test(line)) continue; // page numbers and stray marks
    if (/^\(?(?:மதிப்பெண்கள்|marks)\s*:/i.test(line)) continue;
    if (cur) cur.lines.push(line);
  }

  // Drop lists that are instructions ("1. This question paper consists of 45 questions. 2. …").
  const nonEmpty = runs.filter((r) => r.length);
  const isInstructions = (run) => run.filter((q) => INSTRUCTION_WORDS.test(q.lines.join(' '))).length >= Math.ceil(run.length / 2);
  let kept = nonEmpty.filter((r) => !isInstructions(r));
  if (!kept.length && nonEmpty.length) kept = [nonEmpty.reduce((a, b) => (b.length > a.length ? b : a))];
  const skippedInstructions = nonEmpty.filter((r) => !kept.includes(r)).reduce((n, r) => n + r.length, 0);
  const raw = kept.flat();

  let bilingual = false;
  const questions = raw.map((r) => {
    const parts = splitLanguages(r.lines);
    if (parts.native.length && parts.en.length) bilingual = true;
    let chosen;
    if (keep === 'both') chosen = [...parts.native, ...parts.en];
    else chosen = (keep === 'en' ? parts.en : parts.native).length ? parts[keep === 'en' ? 'en' : 'native'] : [...parts.native, ...parts.en];

    let body = chosen.join('\n');
    let marks = r.marks;
    // No "15x1=15": "(Marks : 20)" + "Answer 10 questions" → 2 marks each.
    if (marks == null && r.section.total && r.section.answer && r.section.total % r.section.answer === 0) {
      marks = r.section.total / r.section.answer;
    }
    const inline = body.match(MARKS_INLINE);
    if (inline) {
      marks = Number(inline[1] || inline[2]);
      body = body.replace(MARKS_INLINE, '').trim();
    }

    const { stem, options } = EITHER_OR.test(body) || keep === 'both' ? { stem: body, options: [] } : splitOptions(body);
    const isMcq = options.length >= 3 || (options.length >= 2 && marks === 1);
    return {
      number: r.number,
      text: (isMcq ? stem : body).trim(),
      type: isMcq ? 'mcq' : marks != null && marks <= 3 ? 'short' : 'long',
      options: isMcq ? options : null,
      marks: marks ?? null,
    };
  });

  const warnings = [];
  if (!questions.length) warnings.push('No numbered questions were found. Check that questions start with "1.", "2." …');
  const missing = questions.filter((q) => q.marks == null).length;
  if (missing) warnings.push(`${missing} question(s) have no marks – please fill them in.`);
  if (skippedInstructions) warnings.push(`Skipped ${skippedInstructions} numbered instruction(s) at the top of the paper.`);
  for (let i = 1; i < questions.length; i++) {
    if (questions[i].number !== 1 && questions[i].number !== questions[i - 1].number + 1) {
      warnings.push(`Question ${questions[i - 1].number + 1} may be missing – check the paper.`);
    }
  }
  return { questions: questions.filter((q) => q.text || q.options), bilingual, warnings };
}

/** Bilingual question: lines before the first English line are the native half, the rest English. */
function splitLanguages(lines) {
  const native = [];
  const en = [];
  let target = null;
  for (const line of lines) {
    const s = scriptOf(line);
    if (target === null) target = s === 'en' ? en : native;
    else if (target === native && s === 'en' && native.some((l) => INDIC.test(l))) target = en;
    target.push(line);
  }
  // A paper with no Indic text at all is English.
  if (!native.some((l) => INDIC.test(l))) return { native: [], en: [...native, ...en] };
  return { native, en };
}

/** "Question (a) one (b) two" → stem + options. Labels must start at the first label of a set (a / அ / क ...). */
export function splitOptions(body) {
  const marks = [...body.matchAll(LABEL_RE)];
  if (marks.length < 2) return { stem: body, options: [] };
  const first = marks[0][1].toLowerCase();
  const firstLabels = Object.values(LABELS).map((l) => l[0]);
  if (!firstLabels.includes(first)) return { stem: body, options: [] };
  const stem = body.slice(0, marks[0].index).trim();
  const options = marks.map((m, i) => body.slice(m.index + m[0].length, i + 1 < marks.length ? marks[i + 1].index : undefined).replace(/\s+/g, ' ').trim());
  if (options.some((o) => !o)) return { stem: body, options: [] };
  return { stem, options };
}
