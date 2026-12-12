// The exam code, said out loud: "Q N seven J K two", "7EFPCZ", "kilo seven mike ...".
// Turns what speech recognition heard into a 6-character code, or null if it is not one.
// Codes use only these characters (no I, L, O, 0 or 1, which sound or look alike).

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const WORDS = {
  two: '2', to: '2', too: '2', three: '3', tree: '3', four: '4', for: '4', fore: '4', five: '5', six: '6',
  seven: '7', eight: '8', ate: '8', nine: '9',
  ay: 'A', eh: 'A', bee: 'B', be: 'B', see: 'C', sea: 'C', si: 'C', dee: 'D', de: 'D', ee: 'E',
  ef: 'F', eff: 'F', gee: 'G', ji: 'G', aitch: 'H', ech: 'H', edge: 'H', jay: 'J', je: 'J', kay: 'K', ke: 'K',
  em: 'M', en: 'N', pee: 'P', pea: 'P', queue: 'Q', cue: 'Q', kyu: 'Q', are: 'R', ar: 'R', es: 'S', ess: 'S',
  tea: 'T', tee: 'T', you: 'U', yu: 'U', vee: 'V', ex: 'X', eks: 'X', why: 'Y', wye: 'Y', zed: 'Z', zee: 'Z',
  // Phonetic alphabet (used by some teachers when reading codes)
  alpha: 'A', alfa: 'A', bravo: 'B', charlie: 'C', delta: 'D', echo: 'E', foxtrot: 'F', golf: 'G', hotel: 'H',
  juliet: 'J', juliett: 'J', kilo: 'K', mike: 'M', november: 'N', papa: 'P', quebec: 'Q', romeo: 'R',
  sierra: 'S', tango: 'T', uniform: 'U', victor: 'V', whiskey: 'W', whisky: 'W', xray: 'X', yankee: 'Y', zulu: 'Z',
};
// Words around the code that are not part of it ("my code is ...").
const FILLER = new Set(['hey', 'my', 'the', 'code', 'exam', 'is', 'its', "it's", 'it', 'number', 'please', 'okay', 'ok', 'and', 'then', 'letter', 'capital', 'small']);

export function parseSpokenCode(text) {
  const words = String(text || '')
    .toLowerCase()
    .replace(/x-ray/g, 'xray')
    .replace(/double (u|you)\b/g, 'w')
    .replace(/[^a-z0-9' ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !FILLER.has(w));
  let out = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === 'double' && words[i + 1]) {
      const next = WORDS[words[i + 1]] ?? (words[i + 1].length === 1 ? words[i + 1].toUpperCase() : null);
      if (next) {
        out += next + next;
        i++;
        continue;
      }
    }
    if (WORDS[w]) out += WORDS[w];
    else if (/^[a-z0-9]+$/.test(w)) out += w.toUpperCase(); // "q", "7", or the whole code as one word
    else return null;
  }
  if (out.length !== 6) return null;
  for (const ch of out) if (!CODE_ALPHABET.includes(ch)) return null;
  return out;
}

/** "7EFPCZ" → "7, E, F, P, C, Z" – read back one character at a time. */
export const spellCode = (code) => code.split('').join(', ');
