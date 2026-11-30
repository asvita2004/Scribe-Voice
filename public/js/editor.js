// Answer editing. Pure functions with no DOM access, so they are unit-tested in Node.
// None of these functions ever adds, rewrites or "improves" the student's words: they only append
// what was dictated, or remove / replace exactly what the student asked for.

const TERMINATORS = /[.!?।॥]/;

/** Append a dictated chunk. Returns the new text and where the chunk starts (for "delete last sentence"). */
export function appendDictation(text, chunk) {
  const c = String(chunk).trim();
  if (!c) return { text, chunkStart: null };
  if (!text) return { text: c, chunkStart: 0 };
  const sep = /\s$/.test(text) ? '' : ' ';
  const base = text + sep;
  return { text: base + c, chunkStart: base.length };
}

export function deleteLastWord(text) {
  const m = /^([\s\S]*?)(\S+)\s*$/u.exec(text);
  if (!m) return null;
  return { text: m[1].replace(/[ \t]+$/, ''), removed: m[2] };
}

/**
 * Range of the last sentence. A sentence ends at . ! ? । or a line break. Browser speech recognition
 * often adds no punctuation, so if the last dictated chunk started later than the last sentence break,
 * the chunk counts as the last sentence.
 */
export function lastSentenceRange(text, chunkStart = null) {
  const end = text.replace(/\s+$/u, '').length;
  if (end === 0) return null;
  let i = end - 1;
  while (i >= 0 && TERMINATORS.test(text[i])) i--; // skip the sentence's own closing mark
  let start = 0;
  for (let j = i; j >= 0; j--) {
    if (TERMINATORS.test(text[j]) || text[j] === '\n') {
      start = j + 1;
      break;
    }
  }
  if (chunkStart != null && chunkStart > start && chunkStart < end) start = chunkStart;
  while (start < end && /\s/.test(text[start])) start++;
  return [start, end];
}

export function deleteLastSentence(text, chunkStart = null) {
  const r = lastSentenceRange(text, chunkStart);
  if (!r) return null;
  return { text: text.slice(0, r[0]).replace(/[ \t]+$/, ''), removed: text.slice(r[0], r[1]) };
}

export function lastSentence(text, chunkStart = null) {
  const r = lastSentenceRange(text, chunkStart);
  return r ? text.slice(r[0], r[1]) : '';
}

export function newParagraph(text) {
  if (!text.trim() || /\n\n$/.test(text)) return null;
  return text.replace(/[ \t]+$/, '').replace(/\n?$/, '\n\n');
}

export function addFullStop(text, mark = '.') {
  const t = text.replace(/[ \t]+$/, '');
  if (!t.trim() || /\n$/.test(t) || TERMINATORS.test(t[t.length - 1])) return null;
  return t + mark;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Replace whole-word occurrences. `candidates` are alternative spellings of the old word
 * (e.g. Tamil forms with and without a suffix); the first one found is used.
 */
export function replaceWords(text, candidates, replacement) {
  const neu = String(replacement).trim();
  for (const cand of candidates) {
    const old = String(cand).trim();
    if (!old) continue;
    const words = old.split(/\s+/).map(escapeRe).join('\\s+');
    const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${words}(?![\\p{L}\\p{M}\\p{N}])`, 'giu');
    let count = 0;
    const out = text.replace(re, () => {
      count++;
      return neu;
    });
    if (count) return { text: out, count, matched: old };
  }
  return { text, count: 0, matched: null };
}

/** Per-question answer buffer with undo history and dictation-chunk boundaries. */
export class AnswerBuffer {
  constructor(text = '') {
    this.text = text;
    this.undoStack = [];
    this.chunkStarts = [];
  }

  /** Record a change. Returns false if nothing changed. */
  apply(newText, { chunkStart = null, manual = false } = {}) {
    if (newText === this.text) return false;
    this.undoStack.push({ text: this.text, chunks: [...this.chunkStarts] });
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.text = newText;
    this.chunkStarts = manual ? [] : this.chunkStarts.filter((s) => s < newText.length);
    if (chunkStart != null) this.chunkStarts.push(chunkStart);
    return true;
  }

  undo() {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.text = prev.text;
    this.chunkStarts = prev.chunks;
    return true;
  }

  get lastChunkStart() {
    return this.chunkStarts.length ? this.chunkStarts[this.chunkStarts.length - 1] : null;
  }
}
