// Figure answers by voice on a chess-style grid (A–H across, 1–8 down) laid over the question's picture.
//   Map:     "Hey, mark Chennai at right side of D7", "Hey, little right", "Hey, move Chennai to E7"
//   Diagram: "Hey, label C3 nucleus", "Hey, draw line from B2 to D2", "Hey, add battery at B2",
//            "Hey, connect battery to bulb", "Hey, draw circle at C3 big"
// The answer is stored as readable lines in the answer text, e.g.
//   📍 Chennai — D7 right ⟨59.4, 84.4⟩
//   ✏ line — B2 → D2 ⟨18.8, 18.8, 43.8, 18.8⟩
// so saving, edit history, undo, the answer sheet and encryption work exactly as for written answers.
// Pure functions, no DOM: unit-tested in Node.

export const COLS = 'ABCDEFGH';
export const ROWS = 8;
const CELL = 1 / 8;
const SPOT = CELL / 3; // the 9 spots of a cell are a third of a cell apart
const SMALL_STEP = CELL / 4;
const BIG_STEP = CELL / 2;

const LETTER_WORDS = {
  a: ['a', 'ay', 'eh'],
  b: ['b', 'bee', 'be', 'bi'],
  c: ['c', 'see', 'sea', 'si'],
  d: ['d', 'dee', 'di'],
  e: ['e', 'ee'],
  f: ['f', 'ef', 'eff'],
  g: ['g', 'gee', 'ji', 'jee'],
  h: ['h', 'aitch', 'edge', 'etch', 'ech'],
};
const LETTER_OF = Object.fromEntries(Object.entries(LETTER_WORDS).flatMap(([l, ws]) => ws.map((w) => [w, l])));
const ROW_WORDS = { one: 1, won: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5, six: 6, seven: 7, eight: 8, ate: 8 };

// Where inside a cell: [dx, dy] in thirds of a cell.
const SPOTS = {
  centre: [0, 0], center: [0, 0], middle: [0, 0],
  right: [1, 0], left: [-1, 0], top: [0, -1], bottom: [0, 1], up: [0, -1], down: [0, 1], upper: [0, -1], lower: [0, 1],
  'top right': [1, -1], 'top left': [-1, -1], 'bottom right': [1, 1], 'bottom left': [-1, 1],
  'upper right': [1, -1], 'upper left': [-1, -1], 'lower right': [1, 1], 'lower left': [-1, 1],
  'right top': [1, -1], 'left top': [-1, -1], 'right bottom': [1, 1], 'left bottom': [-1, 1],
};
const SPOT_NAMES = Object.keys(SPOTS).sort((a, b) => b.length - a.length);

// Diagram parts that can be added by name.
export const PARTS = ['battery', 'cell', 'bulb', 'lamp', 'switch', 'resistor', 'ammeter', 'voltmeter', 'lens', 'mirror', 'beaker', 'flask', 'burner', 'test tube', 'prism', 'magnet'];
const SHAPES = ['circle', 'oval', 'box', 'square', 'rectangle', 'dot', 'triangle'];
const SIZE_WORDS = { small: 0.5, little: 0.5, medium: 1, big: 1.5, large: 1.5, huge: 2 };

const ICON = { pin: '📍', label: '🏷', draw: '✏' };
const round = (v) => Math.round(v * 1000) / 10; // 0–1 → percent with one decimal
const clamp = (v) => Math.min(1, Math.max(0, v));

export function normalizePhrase(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[.,!?;:"“”]+/g, ' ')
    .replace(/(^|\s)([a-h])\s*-\s*(\d)/g, '$1$2$3')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "D7", "d 7", "dee seven", "D for" → { col: 3, row: 7 } (0-based column, 1-based row) or null. */
export function parseCell(words, i = 0) {
  const w = words[i];
  if (!w) return null;
  let m = /^([a-h])([1-8])(?:st|nd|rd|th)?$/.exec(w);
  if (m) return { col: COLS.toLowerCase().indexOf(m[1]), row: Number(m[2]), used: 1 };
  const letter = LETTER_OF[w];
  if (letter) {
    const n = words[i + 1];
    const row = /^[1-8]$/.test(n || '') ? Number(n) : ROW_WORDS[n];
    if (row) return { col: COLS.toLowerCase().indexOf(letter), row, used: 2 };
  }
  return null;
}

/**
 * A place on the grid from words like "right side of D7", "D7 right", "top left corner of b2", "c3".
 * Returns { x, y } (0–1) or null.
 */
export function parsePlace(phrase) {
  const p = normalizePhrase(phrase).replace(/\b(?:side|corner|part|edge)\b/g, ' ').replace(/\bof\b/g, ' ').replace(/\bthe\b/g, ' ').replace(/\s+/g, ' ').trim();
  const words = p.split(' ').filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const cell = parseCell(words, i);
    if (!cell) continue;
    const before = words.slice(0, i).join(' ');
    const after = words.slice(i + cell.used).join(' ');
    const spotText = (before || after).trim();
    let spot = [0, 0];
    if (spotText) {
      const name = SPOT_NAMES.find((s) => spotText === s || spotText.startsWith(`${s} `) || spotText.endsWith(` ${s}`));
      if (!name) return null; // words we do not understand around the cell: not a place
      spot = SPOTS[name];
    }
    return {
      x: clamp((cell.col + 0.5) * CELL + spot[0] * SPOT),
      y: clamp((cell.row - 0.5) * CELL + spot[1] * SPOT),
    };
  }
  return null;
}

/** "D7 right" for a point – the cell and the nearest of its 9 spots. */
export function describePlace(x, y) {
  const col = Math.min(COLS.length - 1, Math.floor(x / CELL));
  const row = Math.min(ROWS - 1, Math.floor(y / CELL));
  const fx = (x - col * CELL) / CELL;
  const fy = (y - row * CELL) / CELL;
  const h = fx < 1 / 3 ? 'left' : fx > 2 / 3 ? 'right' : '';
  const v = fy < 1 / 3 ? 'top' : fy > 2 / 3 ? 'bottom' : '';
  const spot = [v, h].filter(Boolean).join(' ');
  return `${COLS[col]}${row + 1}${spot ? ` ${spot}` : ''}`;
}

// ---------------------------------------------------------------- answer text ↔ items

const LINE_RE = /^(📍|🏷|✏) (.+?) ⟨([-\d., ]+)⟩\s*$/u;

/** Items in an answer. Lines that are not figure items (written words) are kept separately. */
export function parseFigure(text) {
  const items = [];
  const other = [];
  for (const line of String(text || '').split('\n')) {
    const m = LINE_RE.exec(line);
    if (!m) {
      other.push(line);
      continue;
    }
    const raw = m[3].split(',').map(Number);
    const n = raw.map((v) => v / 100);
    const desc = m[2];
    if (m[1] === ICON.pin) items.push({ t: 'pin', name: desc.split(' — ')[0], x: n[0], y: n[1] });
    else if (m[1] === ICON.label) items.push({ t: 'label', name: desc.split(' — ')[0], x: n[0], y: n[1] });
    else {
      const kind = desc.split(' — ')[0];
      if (n.length >= 4) items.push({ t: kind === 'arrow' ? 'arrow' : 'line', x: n[0], y: n[1], x2: n[2], y2: n[3] });
      else if (n.length === 3) items.push({ t: 'shape', name: kind, x: n[0], y: n[1], s: raw[2] });
      else items.push({ t: 'part', name: kind, x: n[0], y: n[1] });
    }
  }
  while (other.length && !other[other.length - 1].trim()) other.pop();
  return { items, other: other.join('\n') };
}

export function itemLine(it) {
  const at = describePlace(it.x, it.y);
  if (it.t === 'pin') return `${ICON.pin} ${it.name} — ${at} ⟨${round(it.x)}, ${round(it.y)}⟩`;
  if (it.t === 'label') return `${ICON.label} ${it.name} — ${at} ⟨${round(it.x)}, ${round(it.y)}⟩`;
  if (it.t === 'line' || it.t === 'arrow') {
    return `${ICON.draw} ${it.t} — ${at} → ${describePlace(it.x2, it.y2)} ⟨${round(it.x)}, ${round(it.y)}, ${round(it.x2)}, ${round(it.y2)}⟩`;
  }
  if (it.t === 'shape') return `${ICON.draw} ${it.name} — ${at} ⟨${round(it.x)}, ${round(it.y)}, ${it.s}⟩`; // size in cells
  return `${ICON.draw} ${it.name} — ${at} ⟨${round(it.x)}, ${round(it.y)}⟩`;
}

export function serializeFigure(other, items) {
  const lines = items.map(itemLine);
  return [other.trim(), lines.join('\n')].filter(Boolean).join('\n');
}

/** What the student hears for one item: "Chennai at D7 right", "line from B2 to D2". */
export function speakItem(it) {
  const at = describePlace(it.x, it.y);
  if (it.t === 'line' || it.t === 'arrow') return `${it.t} from ${at} to ${describePlace(it.x2, it.y2)}`;
  return `${it.name} at ${at}`;
}

// ---------------------------------------------------------------- voice commands

const findItem = (items, name) => {
  const n = normalizePhrase(name);
  if (!n) return -1;
  let i = items.findIndex((it) => it.name && normalizePhrase(it.name) === n);
  if (i < 0) i = items.findIndex((it) => it.name && normalizePhrase(it.name).startsWith(n));
  return i;
};

/** Keep the student's own words for names, tidily capitalised for place names. */
const nameOf = (raw, kind) => {
  const s = String(raw).replace(/\s+/g, ' ').trim();
  return kind === 'pin' ? s.replace(/(^|\s)(\p{Ll})/gu, (m, a, b) => a + b.toUpperCase()) : s;
};

/** A point from a place ("D7 right") or from an item's name ("battery"). */
function pointOf(phrase, items) {
  const place = parsePlace(phrase);
  if (place) return place;
  const i = findItem(items, phrase);
  return i >= 0 ? { x: items[i].x, y: items[i].y } : null;
}

const DIRECTIONS = { right: [1, 0], left: [-1, 0], up: [0, -1], upward: [0, -1], upwards: [0, -1], above: [0, -1], down: [0, 1], downward: [0, 1], downwards: [0, 1], below: [0, 1] };

/**
 * Carry out a figure command on the answer text.
 * @param text current answer text
 * @param phrase the words after "Hey" (in English)
 * @param opts { mode: 'map'|'draw', last: index of the item last placed or moved }
 * @returns null if the phrase is not a figure command, else { text, say, last }
 */
export function figureCommand(text, phrase, { mode = 'map', last = null } = {}) {
  const p = normalizePhrase(phrase);
  if (!p) return null;
  const { items, other } = parseFigure(text);
  const done = (say, lastIndex = last) => ({ text: serializeFigure(other, items), say, last: lastIndex });
  let m;

  // read back
  if (/^read (?:out )?(?:my |the |all )?(?:marks|map|pins|places|points|diagram|drawing|labels|figure|grid)$/.test(p)) {
    if (!items.length) return { text, say: 'Nothing is marked yet.', last };
    return { text, say: `${items.length} marked. ${items.map(speakItem).join('. ')}.`, last };
  }

  // name the last mark: "name it Chennai", "call it Chennai", "name that Delhi"; "rename Point 1 to Chennai"
  if ((m = /^(?:name|call|label) (?:it|that|this|that one|this one|the point|the last one) (?:as |to )?(.+)$/.exec(p)) || (m = /^rename (?:it|that) (?:as |to )?(.+)$/.exec(p))) {
    const i = last != null && items[last] ? last : items.length - 1;
    if (i < 0 || !items[i]) return { text, say: 'Nothing is marked yet. Say, for example: point at D7.', last };
    const it = items[i];
    const old = it.name || it.t;
    it.name = nameOf(m[1], it.t === 'pin' ? 'pin' : 'label');
    return done(`${old} is now called ${it.name}.`, i);
  }
  if ((m = /^rename (.+?) (?:to|as) (.+)$/.exec(p))) {
    const i = findItem(items, m[1]);
    if (i < 0) return null;
    const old = items[i].name;
    items[i].name = nameOf(m[2], items[i].t === 'pin' ? 'pin' : 'label');
    return done(`${old} is now called ${items[i].name}.`, i);
  }

  // a mark without a name yet: "point at D7", "mark at top right of C3", "put a pin at E2" → "Point 1"
  if ((m = /^(?:point|pointer|mark|pin|put a (?:pin|point|mark)|drop a pin|place a (?:pin|mark)) (?:at|to|on|in) (.+)$/.exec(p))) {
    const place = parsePlace(m[1]);
    if (place) {
      let n = 1;
      while (findItem(items, `point ${n}`) >= 0) n += 1;
      items.push({ t: mode === 'draw' ? 'label' : 'pin', name: `Point ${n}`, ...place });
      return done(`Point ${n} at ${describePlace(place.x, place.y)}. To name it, say: name it, and the place name.`, items.length - 1);
    }
  }

  // little moves: "little right", "move Chennai a little up", "more left", "right a bit"
  const words = p.split(' ');
  const dirIdx = words.findIndex((w) => DIRECTIONS[w]);
  if (dirIdx >= 0 && !/\b(?:to|at|from)\b/.test(p) && words.length <= 8) {
    const size = /\b(?:more|much|lot|bigger|big)\b/.test(p) ? BIG_STEP : SMALL_STEP;
    const rest = words.filter((w, k) => k !== dirIdx && !['move', 'go', 'a', 'little', 'bit', 'slightly', 'more', 'much', 'lot', 'tiny', 'the', 'to', 'it', 'that', 'side', 'further', 'bigger', 'big', 'please'].includes(w)).join(' ');
    let i = rest ? findItem(items, rest) : last != null && items[last] ? last : items.length - 1;
    if (rest && i < 0) return null;
    if (i < 0 || !items[i]) return { text, say: 'Nothing is marked yet. Say, for example: mark Chennai at D7.', last };
    const [dx, dy] = DIRECTIONS[words[dirIdx]];
    const it = items[i];
    it.x = clamp(it.x + dx * size);
    it.y = clamp(it.y + dy * size);
    if (it.x2 != null) {
      it.x2 = clamp(it.x2 + dx * size);
      it.y2 = clamp(it.y2 + dy * size);
    }
    return done(`${it.name || it.t} moved ${words[dirIdx]}. Now at ${describePlace(it.x, it.y)}.`, i);
  }

  // move X to place
  if ((m = /^move (.+?) to (.+)$/.exec(p))) {
    const i = findItem(items, m[1]);
    const place = parsePlace(m[2]);
    if (i < 0 || !place) return null;
    const it = items[i];
    if (it.x2 != null) {
      it.x2 = clamp(it.x2 + place.x - it.x);
      it.y2 = clamp(it.y2 + place.y - it.y);
    }
    Object.assign(it, place);
    return done(`${it.name || it.t} moved to ${describePlace(it.x, it.y)}.`, i);
  }

  // remove X
  if ((m = /^(?:remove|delete|erase|clear) (?:the )?(.+)$/.exec(p))) {
    const target = m[1];
    if (/^(?:last|that|it)(?: one| mark| line| item)?$/.test(target) && items.length) {
      const i = last != null && items[last] ? last : items.length - 1;
      const [it] = items.splice(i, 1);
      return done(`${it.name || it.t} removed.`, null);
    }
    const i = findItem(items, target);
    if (i < 0) return null; // "delete last word" etc. are ordinary commands
    const [it] = items.splice(i, 1);
    return done(`${it.name || it.t} removed.`, null);
  }

  // lines and arrows: "draw line from B2 to D2", "arrow from A1 to B1", "connect battery to bulb"
  if ((m = /^(?:draw |add |make )?(?:a |an )?(line|arrow)s? from (.+?) to (.+)$/.exec(p)) || (m = /^(connect|join) (.+?) (?:to|and|with) (.+)$/.exec(p))) {
    const a = pointOf(m[2], items);
    const b = pointOf(m[3], items);
    if (!a || !b) return null;
    items.push({ t: m[1] === 'arrow' ? 'arrow' : 'line', x: a.x, y: a.y, x2: b.x, y2: b.y });
    const it = items[items.length - 1];
    return done(`${speakItem(it)}.`, items.length - 1);
  }

  // shapes: "draw circle at C3 big", "add a big box at D4"
  if ((m = /^(?:draw |add |make |put )(?:a |an )?(?:(small|medium|big|large|huge) )?(circle|oval|box|square|rectangle|dot|triangle) (?:at|in|on) (.+?)(?: (small|medium|big|large|huge))?$/.exec(p))) {
    const place = parsePlace(m[3]);
    if (!place) return null;
    items.push({ t: 'shape', name: m[2], ...place, s: SIZE_WORDS[m[1] || m[4]] || 1 });
    return done(`${m[2]} at ${describePlace(place.x, place.y)}.`, items.length - 1);
  }

  // parts: "add battery at B2", "put a bulb at D2"
  if ((m = /^(?:draw |add |put |place )(?:a |an )?(.+?) (?:at|in|on) (.+)$/.exec(p)) && PARTS.includes(m[1])) {
    const place = parsePlace(m[2]);
    if (!place) return null;
    items.push({ t: 'part', name: m[1], ...place });
    return done(`${m[1]} at ${describePlace(place.x, place.y)}.`, items.length - 1);
  }

  // labels (diagrams): "label C3 nucleus", "label nucleus at C3", "write cell wall at B5"
  if ((m = /^(?:label|write) (.+)$/.exec(p))) {
    const body = m[1];
    let place = null;
    let name = '';
    const at = /^(.+?) (?:at|in|on) (.+)$/.exec(body);
    if (at && parsePlace(at[2])) {
      place = parsePlace(at[2]);
      name = at[1];
    } else {
      const ws = body.split(' ');
      for (let k = 1; k <= 3 && k < ws.length; k++) {
        const pl = parsePlace(ws.slice(0, k).join(' '));
        if (pl) {
          place = pl;
          name = ws.slice(k).join(' ').replace(/^(?:as|is|:)\s*/, '');
        }
      }
    }
    if (!place || !name) return null;
    items.push({ t: 'label', name: nameOf(name, 'label'), ...place });
    return done(`Label ${name} at ${describePlace(place.x, place.y)}.`, items.length - 1);
  }

  // pins: "mark Chennai at right side of D7", "put Delhi in C2", "Chennai at D7"
  if ((m = /^(?:mark|put|place|plot|pin|locate|show)? ?(.+?) (?:at|in|on) (.+)$/.exec(p))) {
    const place = parsePlace(m[2]);
    if (!place || !m[1]) return null;
    const name = nameOf(m[1].replace(/^(?:the|a) /, ''), mode === 'draw' ? 'label' : 'pin');
    const existing = findItem(items, name);
    if (existing >= 0) {
      Object.assign(items[existing], place);
      return done(`${items[existing].name} moved to ${describePlace(place.x, place.y)}.`, existing);
    }
    items.push({ t: mode === 'draw' ? 'label' : 'pin', name, ...place });
    return done(`${name} placed at ${describePlace(place.x, place.y)}.`, items.length - 1);
  }
  return null;
}
