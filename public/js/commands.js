// Voice command engine: separates answer dictation from commands, and parses commands.
//
// Rule: anything after the wake word "Hey" is a command and is never written into the answer.
// Anything before the wake word in the same utterance is dictation.
// Works in the browser and in Node (unit tests); it has no DOM dependencies.
import { languageInfo } from './languages.js';

const packCache = new Map();

/** Load the command pack for an exam language (falls back to English). */
export async function loadPack(langCode) {
  const name = languageInfo(langCode)?.pack || 'en';
  if (!packCache.has(name)) {
    packCache.set(
      name,
      import(`./lang/${name}.js`).then((m) => compilePack(m.default)),
    );
  }
  return packCache.get(name);
}

export function compilePack(pack) {
  if (pack.compiled) return pack;
  const commands = pack.commands.map((c) => ({
    ...c,
    regexes: c.patterns.map((p) => new RegExp(`^(?:${p.normalize('NFC')})$`, 'u')),
  }));
  return { ...pack, commands, compiled: true };
}

const STRIP = /[.,!?;:"“”()\[\]{}…।॥،؟|]+/g;

export function normalize(s) {
  return String(s)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(STRIP, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BOUNDARY = `[\\s.,!?;:।"“”()\\-]`;

/** Converts "2", "२", "௨", "two", "இரண்டு", "दो", "2nd" … into a number, or null. */
export function parseNumber(word, packs) {
  if (!word) return null;
  let w = normalize(word).replace(/(?:ஆவது|வது|வது|वां|वाँ|वा)$/u, '').replace(/(?<=\p{Nd})(?:st|nd|rd|th)$/u, ''); // 43rd, not "third"
  if (/^\p{Nd}+$/u.test(w)) {
    let n = 0;
    for (const ch of w) {
      const cp = ch.codePointAt(0);
      const d = cp >= 0x30 && cp <= 0x39 ? cp - 0x30 : (cp & 0xf) - 6; // Indic digit blocks start at …6
      if (d < 0 || d > 9) return null;
      n = n * 10 + d;
    }
    return n;
  }
  for (const p of packs) if (p.numbers && Object.hasOwn(p.numbers, w)) return p.numbers[w];
  return spokenNumber(w, packs);
}

const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const TENS_ORDINAL = { twentieth: 20, thirtieth: 30, fortieth: 40, fiftieth: 50, sixtieth: 60, seventieth: 70, eightieth: 80, ninetieth: 90 };

/** "forty three", "forty-third", "one hundred and five", "4 3" (said digit by digit) → number, else null. */
function spokenNumber(w, packs) {
  const words = w.replace(/-/g, ' ').split(' ').filter((x) => x && x !== 'and');
  if (words.length < 2 && !(words[0] in TENS) && !(words[0] in TENS_ORDINAL)) return null;
  if (words.every((x) => /^\d$/.test(x))) return Number(words.join('')); // "4 3"
  const unit = (x) => {
    if (/^\d+$/.test(x)) return Number(x);
    for (const p of packs) if (p.numbers && Object.hasOwn(p.numbers, x) && p.numbers[x] < 20) return p.numbers[x];
    return null;
  };
  let total = 0;
  let current = 0;
  for (let i = 0; i < words.length; i++) {
    const x = words[i];
    if (x === 'hundred' && current > 0 && current < 10) current *= 100;
    else if (x in TENS || x in TENS_ORDINAL) {
      if (current % 100 >= 10) return null;
      current += TENS[x] ?? TENS_ORDINAL[x];
    } else {
      const u = unit(x);
      if (u == null || (current % 100 !== 0 && current % 10 !== 0) || (current % 100 >= 10 && u >= 10)) return null;
      current += u;
    }
  }
  total += current;
  return total > 0 ? total : null;
}

export class CommandParser {
  /** @param packs compiled packs, most specific first (exam language, then English). */
  constructor(packs) {
    this.packs = packs.filter(Boolean).filter((p, i, a) => a.findIndex((x) => x.code === p.code) === i);
    const wakes = [...new Set(this.packs.flatMap((p) => p.wake).map((w) => w.normalize('NFC')))].sort((a, b) => b.length - a.length);
    this.wakeRe = new RegExp(`(^|${BOUNDARY})(${wakes.map(escapeRe).join('|')})(?=$|${BOUNDARY})`, 'giu');
  }

  /**
   * Split a recognised utterance into dictation and commands.
   * "plants make food hey new paragraph" → { dictation: "plants make food", commands: ["new paragraph"] }
   * A wake word on its own produces wakeOnly: true (the next utterance is then treated as a command).
   */
  split(utterance) {
    const text = String(utterance).normalize('NFC');
    const parts = [];
    let last = 0;
    let first = null;
    this.wakeRe.lastIndex = 0;
    for (const m of text.matchAll(this.wakeRe)) {
      const start = m.index + m[1].length;
      if (first === null) first = start;
      else parts.push(text.slice(last, start));
      last = start + m[2].length;
    }
    if (first === null) return { dictation: text.trim(), commands: [], wakeOnly: false };
    parts.push(text.slice(last));
    const commands = parts.map((p) => p.replace(/^[\s,.:;!?\-–]+/, '').trim()).filter((p) => normalize(p));
    return {
      dictation: text.slice(0, first).replace(/[\s,]+$/, '').trim(),
      commands,
      wakeOnly: commands.length === 0,
    };
  }

  /** Parse a command phrase (text after the wake word). Returns { action, args } or null. */
  parse(phrase) {
    const norm = normalize(phrase);
    if (!norm) return null;
    for (const pack of this.packs) {
      for (const cmd of pack.commands) {
        for (const re of cmd.regexes) {
          const m = re.exec(norm);
          if (!m) continue;
          const args = {};
          let ok = true;
          (cmd.args || []).forEach((name, i) => {
            const v = (m[i + 1] || '').trim();
            if (name === 'number') {
              args.number = parseNumber(v, this.packs);
              if (args.number == null) ok = false;
            } else {
              args[name] = v;
            }
          });
          if (!ok) continue;
          if (cmd.action === 'replace') {
            // Keep the student's original casing/script for the replacement text.
            args.oldCandidates = [args.old];
          }
          return { action: cmd.action, args, pack: pack.code };
        }
      }
    }
    return null;
  }
}

/**
 * Longest leading part of `phrase` that is a valid command, and the words left over.
 * "start plants make food" → { cmd: startDictation, rest: "plants make food" }.
 * Returns null if no prefix is a command.
 */
CommandParser.prototype.parsePrefix = function parsePrefix(phrase) {
  const words = String(phrase || '').trim().split(/\s+/).filter(Boolean);
  for (let k = words.length; k >= 1; k--) {
    const cmd = this.parse(words.slice(0, k).join(' '));
    if (cmd) return { cmd, rest: words.slice(k).join(' ') };
  }
  return null;
};

/** Fill "{name}" placeholders in a message template. */
export function format(template, vars = {}) {
  return String(template).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? `{${k}}`));
}
