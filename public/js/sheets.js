// Graph sheet and geometry sheet, by voice – the student's ruler, compass, protractor and graph paper.
//   Graph:    "Hey, graph sheet", "Hey, x axis from minus 2 to 8", "Hey, plot 1 comma 12",
//             "Hey, plot point A at 4, 0", "Hey, join the points with a smooth curve", "Hey, draw line x = 4"
//   Geometry: "Hey, geometry sheet", "Hey, draw line BC 8 cm", "Hey, angle 60 degrees at B",
//             "Hey, mark point A on BX at 5 cm", "Hey, circle centre O radius 4 cm", "Hey, arc centre B radius 5 cm",
//             "Hey, mark point P where the arcs meet", "Hey, perpendicular bisector of BC", "Hey, join AB and AC",
//             "Hey, measure AB", "Hey, measure angle ABC"
// The app only carries out what the student says, exactly like the instruments in a geometry box: it never
// plots an equation, finds a root or constructs a figure by itself. The student's working (table of values,
// steps of construction) is written as usual.
// Everything is stored as readable lines in the answer text, so saving, undo, the answer sheet and
// encryption work as for written answers. Pure functions, no DOM: unit-tested in Node.

export const SHEETS = {
  graph: { name: 'Graph sheet', icon: '📈' },
  geometry: { name: 'Geometry sheet', icon: '📐' },
};

const HEAD_RE = /^(📈|📐) (Graph|Geometry) sheet(?: ⟦(\{.*\})⟧)?\s*$/u;
const ITEM_RE = /^(\S+) (.*?) ⟦(\{.*\})⟧\s*$/u;
const DEFAULT_AXES = { x0: -2, x1: 10, y0: -2, y1: 10 };

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
const r1 = (v) => Math.round(v * 10) / 10;
const fmt = (v) => String(r2(v)).replace(/^-/, '−');
const sayNum = (v) => (v < 0 ? `minus ${r2(-v)}` : String(r2(v)));
const RAD = Math.PI / 180;

// ---------------------------------------------------------------- answer text ↔ sheet

/** { kind: 'graph'|'geometry', axes, items, other } or null when no sheet is open. */
export function parseSheet(text) {
  const lines = String(text || '').split('\n');
  let kind = null;
  let axes = { ...DEFAULT_AXES };
  const items = [];
  const other = [];
  for (const line of lines) {
    const h = HEAD_RE.exec(line);
    if (h) {
      kind = h[2] === 'Graph' ? 'graph' : 'geometry';
      if (h[3]) try { axes = { ...axes, ...JSON.parse(h[3]) }; } catch { /* keep defaults */ }
      continue;
    }
    const m = ITEM_RE.exec(line);
    if (m) {
      try {
        items.push(JSON.parse(m[3]));
        continue;
      } catch { /* not ours: keep as written text */ }
    }
    other.push(line);
  }
  if (!kind) return null;
  while (other.length && !other[other.length - 1].trim()) other.pop();
  while (other.length && !other[0].trim()) other.shift();
  return { kind, axes, items, other: other.join('\n') };
}

export const sheetOf = (text) => parseSheet(text)?.kind || null;

function headLine(kind, axes) {
  if (kind === 'graph') return `📈 Graph sheet ⟦${JSON.stringify(axes)}⟧`;
  return '📐 Geometry sheet';
}

/** A readable description of one item (also what the student hears). */
export function describe(it, kind = 'geometry') {
  const u = kind === 'graph' ? '' : ' cm';
  switch (it.t) {
    case 'pt': return kind === 'graph' ? `point ${it.n ? `${it.n} ` : ''}(${fmt(it.x)}, ${fmt(it.y)})` : `point ${it.n}`;
    case 'seg': return `line ${it.a}${it.b}${it.len != null ? ` = ${fmt(it.len)}${u}` : ''}`;
    case 'ray': return `ray ${it.n}${it.deg != null ? ` at ${fmt(it.deg)}° to ${it.ref || 'the horizontal'}` : ''}`;
    case 'line': return it.n;
    case 'circle': return `circle centre ${it.c}, radius ${fmt(it.r)}${u}`;
    case 'arc': return `arc centre ${it.c}, radius ${fmt(it.r)}${u}`;
    case 'curve': {
      if (!it.smooth && it.pts.length === 2) {
        const [[ax, ay], [bx, by]] = it.pts;
        return `straight line ${it.ext ? 'through' : 'from'} (${fmt(ax)}, ${fmt(ay)}) ${it.ext ? 'and' : 'to'} (${fmt(bx)}, ${fmt(by)})`;
      }
      return `${it.smooth ? 'smooth curve' : 'straight lines'} through ${it.pts.length} points`;
    }
    case 'hline': return `line y = ${fmt(it.v)}`;
    case 'vline': return `line x = ${fmt(it.v)}`;
    default: return it.t;
  }
}

const ICONS = { pt: '•', seg: '—', ray: '↗', line: '↔', circle: '◯', arc: '◠', curve: '〰', hline: '↔', vline: '↕' };

export function serializeSheet({ kind, axes, items, other }) {
  const lines = [headLine(kind, axes), ...items.map((it) => `${ICONS[it.t] || '•'} ${describe(it, kind)} ⟦${JSON.stringify(it)}⟧`)];
  if (other && other.trim()) lines.push(other.trim());
  return lines.join('\n');
}

/** Open a sheet (keeps written words; replaces another sheet). */
export function openSheet(text, kind) {
  const s = parseSheet(text);
  if (s && s.kind === kind) return serializeSheet(s);
  const other = s ? s.other : String(text || '').trim();
  return serializeSheet({ kind, axes: { ...DEFAULT_AXES }, items: [], other });
}

/** The answer without the sheet (written words only). */
export const withoutSheet = (text) => {
  const s = parseSheet(text);
  return s ? s.other : String(text || '');
};

// ---------------------------------------------------------------- words → numbers and names

const UNITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const DIGIT = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' };

/** "minus two point five" → "-2.5", "twenty five" → "25", "two and a half" → "2.5", "one hundred" → "100". */
export function wordsToNumbers(s) {
  const t = s.split(' ');
  const out = [];
  for (let i = 0; i < t.length; i++) {
    let neg = false;
    let j = i;
    if ((t[j] === 'minus' || t[j] === 'negative') && j + 1 < t.length && (t[j + 1] in UNITS || t[j + 1] in TENS || /^\d/.test(t[j + 1]) || t[j + 1] === 'a')) {
      neg = true;
      j += 1;
    }
    let val = null;
    if (/^\d+(?:\.\d+)?$/.test(t[j])) {
      val = Number(t[j]);
      j += 1;
    } else if (t[j] in UNITS || t[j] in TENS || (t[j] === 'a' && t[j + 1] === 'hundred') || (t[j] === 'a' && t[j + 1] === 'half')) {
      if (t[j] === 'a' && t[j + 1] === 'half') {
        val = 0.5;
        j += 2;
      } else {
        let total = 0;
        let cur = 0;
        let any = false;
        while (j < t.length) {
          const w = t[j];
          if (w in UNITS) cur += UNITS[w];
          else if (w in TENS) cur += TENS[w];
          else if (w === 'hundred' && (any || t[j - 1] === 'a')) cur = (cur || 1) * 100;
          else if (w === 'thousand' && any) {
            total += (cur || 1) * 1000;
            cur = 0;
          } else if (w === 'a' && t[j + 1] === 'hundred') { /* "a hundred" */ } else break;
          any = true;
          j += 1;
          if (w in UNITS && UNITS[w] < 10 && !(t[j] === 'hundred' || t[j] === 'thousand')) break; // "two three" = two numbers
        }
        val = total + cur;
      }
    }
    if (val == null) {
      out.push(t[i]);
      continue;
    }
    // decimals: "point five", "point two five"
    if (t[j] === 'point' && (t[j + 1] in DIGIT || /^\d+$/.test(t[j + 1] || ''))) {
      let dec = '';
      j += 1;
      while (j < t.length && (t[j] in DIGIT || /^\d+$/.test(t[j]))) dec += DIGIT[t[j++]] ?? t[j - 1];
      val = Number(`${Math.trunc(val)}.${dec}`);
    } else if (t[j] === 'and' && t[j + 1] === 'a' && t[j + 2] === 'half') {
      val += 0.5;
      j += 3;
    }
    out.push(String(neg ? -val : val));
    i = j - 1;
  }
  return out.join(' ');
}

const LETTER_WORDS = { ay: 'a', oh: 'o', owe: 'o', bee: 'b', be: 'b', see: 'c', sea: 'c', dee: 'd', eff: 'f', ef: 'f', gee: 'g', aitch: 'h', jay: 'j', kay: 'k', el: 'l', em: 'm', en: 'n', pee: 'p', pea: 'p', cue: 'q', queue: 'q', ar: 'r', ess: 's', tee: 't', tea: 't', vee: 'v', ex: 'x', why: 'y', zed: 'z', zee: 'z' };

export function normalizeSheetPhrase(phrase) {
  let p = String(phrase || '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/−|–/g, '-')
    .replace(/°/g, ' degrees ')
    .replace(/∠/g, ' angle ')
    .replace(/(\d),(\d{3})\b/g, '$1$2') // 1,000
    .replace(/[(),;:!?"“”]/g, ' ')
    .replace(/(\d)\.(?!\d)/g, '$1 ')
    .replace(/(^|[^\d])\.+/g, '$1 ')
    .replace(/=/g, ' = ')
    .replace(/\bcomma\b/g, ' ')
    .replace(/(\d)(cm|deg)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  p = p.split(' ').map((w) => LETTER_WORDS[w] || w).join(' ');
  p = wordsToNumbers(p);
  return p
    .replace(/\b(?:centimet(?:er|re)s?|cms?|centimeters?)\b/g, 'cm')
    .replace(/\bdegrees?\b|\bdeg\b/g, 'deg')
    .replace(/\b(?:is equal to|equal to|equals|equal|is)\b(?= -?\d)/g, '=')
    .replace(/\bcenter\b/g, 'centre')
    .replace(/\b(?:the|please)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const N = '(-?\\d+(?:\\.\\d+)?)';
const L = '([a-z])';
const numbersIn = (s) => (s.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);

// ---------------------------------------------------------------- geometry helpers

const findPt = (items, n) => items.find((it) => it.t === 'pt' && it.n === n);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angOf = (a, b) => Math.atan2(b.y - a.y, b.x - a.x) / RAD;

function newName(items, prefer = 'P') {
  const used = new Set(items.filter((it) => it.n).map((it) => it.n));
  for (const c of `${prefer}QRSTUVWEFGHKLMNABCDOXYZ`) if (!used.has(c)) return c;
  return `P${items.length}`;
}

/** Place for a new point: right of everything so far, or the start of the sheet. */
function freeSpot(items) {
  const pts = items.filter((it) => it.t === 'pt');
  if (!pts.length) return { x: 3, y: 3 };
  return { x: Math.max(...pts.map((p) => p.x)) + 3, y: Math.min(...pts.map((p) => p.y)) };
}

/** A straight object as { x, y, dx, dy, from } (infinite line through x,y with unit direction). */
function lineOf(items, it) {
  if (it.t === 'seg') {
    const a = findPt(items, it.a);
    const b = findPt(items, it.b);
    if (!a || !b || dist(a, b) === 0) return null;
    const d = dist(a, b);
    return { x: a.x, y: a.y, dx: (b.x - a.x) / d, dy: (b.y - a.y) / d };
  }
  if (it.t === 'ray' || it.t === 'line') {
    const a = it.t === 'ray' ? findPt(items, it.a) : it;
    if (!a) return null;
    return { x: a.x, y: a.y, dx: Math.cos(it.ang * RAD), dy: Math.sin(it.ang * RAD) };
  }
  return null;
}

function circleOf(items, it) {
  if (it.t !== 'circle' && it.t !== 'arc') return null;
  const c = findPt(items, it.c);
  return c ? { x: c.x, y: c.y, r: it.r } : null;
}

/** "BC", "line BC", "ray BX", "circle", "circle O", "arc from B", "perpendicular bisector of BC", "perpendicular", "bisector". */
function findObject(items, ref) {
  const r = ref.replace(/^(?:a|an) /, '').trim();
  let m;
  const lastOf = (pred) => [...items].reverse().find(pred);
  if ((m = /^(?:circle|circles)(?: (?:centre |with centre |of centre )?([a-z]))?$/.exec(r))) return lastOf((it) => it.t === 'circle' && (!m[1] || it.c === m[1].toUpperCase()));
  if ((m = /^arc(?: (?:from|centre|with centre|at|of))?(?: ([a-z]))?$/.exec(r))) return lastOf((it) => it.t === 'arc' && (!m[1] || it.c === m[1].toUpperCase()));
  if ((m = /^perpendicular bisector(?: of ([a-z]) ?([a-z]))?$/.exec(r))) {
    return lastOf((it) => it.t === 'line' && it.n.startsWith('perpendicular bisector') && (!m[1] || it.n.endsWith(`${m[1]}${m[2]}`.toUpperCase()) || it.n.endsWith(`${m[2]}${m[1]}`.toUpperCase())));
  }
  if ((m = /^(?:angle )?bisector(?: of (?:angle )?([a-z]+))?$/.exec(r))) return lastOf((it) => it.t === 'ray' && it.bis && (!m[1] || it.bis.includes(m[1].toUpperCase())));
  if (/^perpendicular(?: line)?(?: (?:to|on) .+)?$/.test(r)) return lastOf((it) => it.t === 'line' && it.n.startsWith('perpendicular to'));
  if ((m = /^(?:line |ray |segment |line segment )?([a-z]) ?([a-z])$/.exec(r))) {
    const a = m[1].toUpperCase();
    const b = m[2].toUpperCase();
    return items.find((it) => it.t === 'ray' && it.n === a + b)
      || items.find((it) => it.t === 'seg' && ((it.a === a && it.b === b) || (it.a === b && it.b === a)))
      || (findPt(items, a) && findPt(items, b) ? { t: 'seg', a, b, virtual: true } : null);
  }
  return null;
}

function intersect(items, o1, o2) {
  const l1 = lineOf(items, o1);
  const l2 = lineOf(items, o2);
  const c1 = circleOf(items, o1);
  const c2 = circleOf(items, o2);
  if (l1 && l2) {
    const den = l1.dx * l2.dy - l1.dy * l2.dx;
    if (Math.abs(den) < 1e-9) return [];
    const t = ((l2.x - l1.x) * l2.dy - (l2.y - l1.y) * l2.dx) / den;
    return [{ x: l1.x + t * l1.dx, y: l1.y + t * l1.dy }];
  }
  if ((l1 && c2) || (c1 && l2)) {
    const l = l1 || l2;
    const c = c1 || c2;
    const fx = l.x - c.x;
    const fy = l.y - c.y;
    const b = fx * l.dx + fy * l.dy;
    const disc = b * b - (fx * fx + fy * fy - c.r * c.r);
    if (disc < -1e-9) return [];
    const s = Math.sqrt(Math.max(0, disc));
    return [-b - s, -b + s].map((t) => ({ x: l.x + t * l.dx, y: l.y + t * l.dy }));
  }
  if (c1 && c2) {
    const d = dist(c1, c2);
    if (d === 0 || d > c1.r + c2.r + 1e-9 || d < Math.abs(c1.r - c2.r) - 1e-9) return [];
    const a = (c1.r * c1.r - c2.r * c2.r + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, c1.r * c1.r - a * a));
    const mx = c1.x + (a * (c2.x - c1.x)) / d;
    const my = c1.y + (a * (c2.y - c1.y)) / d;
    return [
      { x: mx + (h * (c2.y - c1.y)) / d, y: my - (h * (c2.x - c1.x)) / d },
      { x: mx - (h * (c2.y - c1.y)) / d, y: my + (h * (c2.x - c1.x)) / d },
    ];
  }
  return [];
}

/** Of two crossing points: the upper one (or lower, left, right), never one already named. */
function choose(items, pts, side) {
  const fresh = pts.filter((p) => !items.some((it) => it.t === 'pt' && dist(it, p) < 0.05));
  const list = fresh.length ? fresh : pts;
  const key = { above: (p) => -p.y, top: (p) => -p.y, upper: (p) => -p.y, below: (p) => p.y, bottom: (p) => p.y, lower: (p) => p.y, left: (p) => p.x, right: (p) => -p.x }[side] || ((p) => -p.y);
  return [...list].sort((a, b) => key(a) - key(b));
}

const SIDE = '(?: (?:on )?(above|below|top|bottom|upper|lower|left|right)(?: side)?)?';
const lettersOf = (s) => s.replace(/ /g, '').toUpperCase();

// ---------------------------------------------------------------- commands

/**
 * Carry out a graph / geometry command on the answer text.
 * @returns null if the phrase is not a sheet command (or no sheet is open), else { text, say }
 */
export function sheetCommand(text, phrase) {
  const sheet = parseSheet(text);
  if (!sheet) return null;
  const p = normalizeSheetPhrase(phrase);
  if (!p) return null;
  const { items } = sheet;
  const done = (say) => ({ text: serializeSheet(sheet), say });
  const keep = (say) => ({ text, say });
  let m;

  // read back
  if (/^read (?:out )?(?:my |all )?(?:graph|construction|figure|drawing|sheet|geometry|points|marks)$/.test(p)) {
    if (!items.length) return keep('Nothing is drawn yet.');
    return keep(`${items.length} drawn. ${items.map((it) => describe(it, sheet.kind).replace(/−/g, 'minus ')).join('. ')}.`);
  }

  // remove: "remove last", "remove point A", "remove the curve", "remove line BC", "remove circle"
  if ((m = /^(?:remove|delete|erase|rub out) (.+)$/.exec(p))) {
    const target = m[1].replace(/^(?:a|an) /, '');
    let i = -1;
    if (/^(?:last|that|it)(?: one| step| item| point| line)?$/.test(target)) i = items.length - 1;
    else if ((m = /^(?:point )?([a-z])$/.exec(target)) && findPt(items, m[1].toUpperCase())) i = items.indexOf(findPt(items, m[1].toUpperCase()));
    else if ((m = new RegExp(`^point ${N} ${N}$`).exec(target))) i = items.findIndex((it) => it.t === 'pt' && Math.abs(it.x - m[1]) < 1e-6 && Math.abs(it.y - m[2]) < 1e-6);
    else if (/^(?:curve|graph line|smooth curve|straight lines?)$/.test(target)) i = items.findLastIndex((it) => it.t === 'curve');
    else if ((m = new RegExp(`^line ([xy]) = ${N}$`).exec(target))) i = items.findIndex((it) => (m[1] === 'x' ? it.t === 'vline' : it.t === 'hline') && Math.abs(it.v - m[2]) < 1e-6);
    else {
      const o = findObject(items, target);
      if (o && !o.virtual) i = items.indexOf(o);
    }
    if (i < 0) return null;
    const [it] = items.splice(i, 1);
    return done(`${describe(it, sheet.kind).replace(/−/g, 'minus ')} removed.`);
  }

  return sheet.kind === 'graph' ? graphCommand(sheet, p, done) : geometryCommand(sheet, p, done, keep);
}

function fitAxes(axes, x, y) {
  const pad = (lo, hi, v) => {
    if (v < lo) lo = Math.floor(v) - 1;
    if (v > hi) hi = Math.ceil(v) + 1;
    return [lo, hi];
  };
  [axes.x0, axes.x1] = pad(axes.x0, axes.x1, x);
  [axes.y0, axes.y1] = pad(axes.y0, axes.y1, y);
}

function graphCommand(sheet, p, done) {
  const { items, axes } = sheet;
  let m;

  // axes: "x axis from -2 to 8", "y axis from 0 to 400", "x from -3 to 3 and y from 0 to 20"
  if (/^(?:set |draw |make )?(?:x|y)(?: axis| axes)? (?:from )?-?\d/.test(p) || /^(?:set |draw |make )?axes? /.test(p)) {
    const xs = new RegExp(`\\bx(?: axis)? (?:from )?${N} (?:to|till|until) ${N}`).exec(p);
    const ys = new RegExp(`\\by(?: axis)? (?:from )?${N} (?:to|till|until) ${N}`).exec(p);
    if (xs || ys) {
      if (xs) [axes.x0, axes.x1] = [Math.min(+xs[1], +xs[2]), Math.max(+xs[1], +xs[2])];
      if (ys) [axes.y0, axes.y1] = [Math.min(+ys[1], +ys[2]), Math.max(+ys[1], +ys[2])];
      if (axes.x1 - axes.x0 < 1) axes.x1 = axes.x0 + 1;
      if (axes.y1 - axes.y0 < 1) axes.y1 = axes.y0 + 1;
      return done(`x axis from ${sayNum(axes.x0)} to ${sayNum(axes.x1)}, y axis from ${sayNum(axes.y0)} to ${sayNum(axes.y1)}.`);
    }
  }

  // lines to read the graph: "draw line x = 4", "line y = 0"
  if ((m = new RegExp(`^(?:draw |add )?(?:a )?(?:line|dotted line|vertical line|horizontal line) ([xy]) = ${N}$`).exec(p))) {
    const v = Number(m[2]);
    items.push({ t: m[1] === 'x' ? 'vline' : 'hline', v });
    if (m[1] === 'x') fitAxes(axes, v, axes.y0);
    else fitAxes(axes, axes.x0, v);
    return done(`Line ${m[1]} = ${sayNum(v)}.`);
  }

  // a straight line between two points said as numbers: "join the straight line between 2, 0 and 0, 2",
  // "draw a line from (1, 3) to (4, 9)", "join 2 0 and 0 2", "draw the line through 2 0 and 0 2" (runs edge to edge)
  if ((m = /^(?:join|connect|draw|plot|make)(?: a| an)?(?: straight)?(?: (line segment|line|segment))?(?: (between|from|joining|connecting|through|passing through|of))? ([-\d. ]+?)(?: (?:and|to|till|until))? ([-\d. ]+?)(?: (?:with|using|by) (?:a |an )?(?:straight line|ruler|scale|line))?$/.exec(p))
    && (/^(?:join|connect)/.test(p) || m[1] || m[2])) {
    let ns = numbersIn(`${m[3]} ${m[4]}`);
    // "0,2" is sometimes written as "0.2" by speech recognition: with three numbers, split the one decimal
    if (ns.length === 3) {
      const raw = `${m[3]} ${m[4]}`.split(' ').filter(Boolean);
      const dec = raw.filter((w) => /^-?\d+\.\d+$/.test(w));
      if (dec.length === 1) ns = raw.flatMap((w) => (w === dec[0] ? w.split('.').map(Number) : [Number(w)]));
    }
    if (ns.length !== 4) return { text: serializeSheet(sheet), say: 'Say both points, x then y for each. For example: join 2 comma 0 and 0 comma 2.' };
    const [ax, ay, bx, by] = ns;
    if (ax === bx && ay === by) return { text: serializeSheet(sheet), say: 'Those are the same point. Say two different points.' };
    const through = /through/.test(m[2] || '');
    for (const [x, y] of [[ax, ay], [bx, by]]) {
      if (!items.some((it) => it.t === 'pt' && it.x === x && it.y === y)) items.push({ t: 'pt', n: '', x, y });
      fitAxes(axes, x, y);
    }
    items.push({ t: 'curve', smooth: false, pts: [[ax, ay], [bx, by]], ...(through ? { ext: true } : {}) });
    return done(`Straight line ${through ? 'through' : 'from'} ${sayNum(ax)}, ${sayNum(ay)} ${through ? 'and' : 'to'} ${sayNum(bx)}, ${sayNum(by)}.`);
  }

  // join: "join the points with a smooth curve", "join with straight lines", "join A and B"
  if ((m = /^(?:join|connect|draw)(?: all)?(?: (?:points|plotted points|them|dots))?(?: (?:with|using|by|as))?(?: a| an)? ?(smooth curve|curve|free hand curve|freehand curve|straight lines?|lines?|ruler|line graph|graph)?$/.exec(p)) && /join|connect|curve|line/.test(p)) {
    const pts = items.filter((it) => it.t === 'pt').sort((a, b) => a.x - b.x || a.y - b.y);
    if (pts.length < 2) return { text: serializeSheet(sheet), say: 'Plot at least two points first. Say, for example: plot 1 comma 12.' };
    const smooth = !/straight|line|ruler/.test(m[1] || '') || /curve/.test(m[1] || '');
    items.push({ t: 'curve', smooth, pts: pts.map((q) => [q.x, q.y]) });
    return done(`${pts.length} points joined with ${smooth ? 'a smooth curve' : 'straight lines'}.`);
  }
  if ((m = /^(?:join|connect) (?:point )?([a-z]) (?:and|to|with) (?:point )?([a-z])$/.exec(p))) {
    const a = findPt(items, m[1].toUpperCase());
    const b = findPt(items, m[2].toUpperCase());
    if (!a || !b) return null;
    items.push({ t: 'curve', smooth: false, pts: [[a.x, a.y], [b.x, b.y]] });
    return done(`${a.n} and ${b.n} joined.`);
  }

  // plot: "plot 1 12", "plot point A at 4 0", "plot 0 20 1 12 2 6" (several points), "mark x = 2 y = 3"
  if ((m = /^(?:plot|mark|put|draw)(?: a| the)?(?: points?)?(?: ([a-z]))?(?: (?:at|as))? (.+)$/.exec(p))) {
    const name = m[1] && m[1] !== 'x' && m[1] !== 'y' ? m[1].toUpperCase() : '';
    const rest = m[1] === 'x' || m[1] === 'y' ? `${m[1]} ${m[2]}` : m[2];
    if (!/^[-\d. xy=and,]+$/.test(rest)) return null;
    const ns = numbersIn(rest);
    if (ns.length < 2 || ns.length % 2) return ns.length === 1 ? { text: serializeSheet(sheet), say: 'Say both numbers: x first, then y. For example: plot 2 comma 5.' } : null;
    const added = [];
    for (let k = 0; k < ns.length; k += 2) {
      const pt = { t: 'pt', n: ns.length === 2 ? name : '', x: ns[k], y: ns[k + 1] };
      const same = items.findIndex((it) => it.t === 'pt' && it.x === pt.x && it.y === pt.y);
      if (same >= 0) items.splice(same, 1);
      items.push(pt);
      fitAxes(axes, pt.x, pt.y);
      added.push(`${pt.n ? `${pt.n} ` : ''}${sayNum(pt.x)}, ${sayNum(pt.y)}`);
    }
    return done(`Plotted ${added.join('; ')}.`);
  }
  return null;
}

function geometryCommand(sheet, p, done, keep) {
  const { items } = sheet;
  let m;
  const pt = (n) => findPt(items, n.toUpperCase());
  const addPt = (n, x, y) => {
    const name = n.toUpperCase();
    const old = findPt(items, name);
    if (old) Object.assign(old, { x: r3(x), y: r3(y) });
    else items.push({ t: 'pt', n: name, x: r3(x), y: r3(y) });
    return findPt(items, name);
  };
  const hasSeg = (a, b) => items.some((it) => it.t === 'seg' && ((it.a === a && it.b === b) || (it.a === b && it.b === a)));
  const addSeg = (a, b, len) => {
    if (!hasSeg(a, b)) items.push({ t: 'seg', a, b, ...(len != null ? { len } : {}) });
  };

  // measure: "measure AB", "measure angle ABC", "what is the length of PA"
  if ((m = /^(?:measure|what is|find|length of|how long is)(?: length of| the length of)? (?:line |segment )?([a-z]) ?([a-z])$/.exec(p))) {
    const a = pt(m[1]);
    const b = pt(m[2]);
    if (!a || !b) return null;
    return keep(`${a.n}${b.n} is ${r1(dist(a, b))} centimetres.`);
  }
  if ((m = /^(?:measure|what is|find)(?: the)? angle ([a-z]) ?([a-z]) ?([a-z])$/.exec(p))) {
    const [a, v, c] = [pt(m[1]), pt(m[2]), pt(m[3])];
    if (!a || !v || !c) return null;
    let d = Math.abs(angOf(v, a) - angOf(v, c)) % 360;
    if (d > 180) d = 360 - d;
    return keep(`Angle ${a.n}${v.n}${c.n} is ${Math.round(d)} degrees.`);
  }

  // a point: "point A at 3 4", "mark point O"
  if ((m = new RegExp(`^(?:mark |put |place |draw |take )?(?:a )?point ${L}(?: (?:at|as))?(?: ${N} ${N})?$`).exec(p))) {
    const spot = m[2] != null ? { x: +m[2], y: +m[3] } : freeSpot(items);
    const P = addPt(m[1], spot.x, spot.y);
    return done(`Point ${P.n} marked.`);
  }

  // segment with a length: "draw line BC 8 cm", "line segment AB of length 6.5 cm", "BC = 8 cm"
  if ((m = new RegExp(`^(?:draw |construct |make )?(?:a )?(?:line segment |line |segment |base )?${L} ?${L} (?:of length |length |with length |= |of )?${N} cm(?: (?:at|making) (?:an )?(?:angle )?(?:of )?${N} deg)?${SIDE}$`).exec(p))) {
    const A = m[1].toUpperCase();
    const B = m[2].toUpperCase();
    const len = Number(m[3]);
    let a = pt(A);
    let b = pt(B);
    const dir = (m[4] != null ? Number(m[4]) : 0) * (m[5] === 'below' ? -1 : 1);
    if (a && b) {
      addSeg(A, B);
      return done(`${A} and ${B} are already marked, ${r1(dist(a, b))} centimetres apart. Joined ${A}${B}.`);
    }
    if (!a && b) {
      a = addPt(A, b.x - len * Math.cos(dir * RAD), b.y - len * Math.sin(dir * RAD));
    } else {
      if (!a) a = addPt(A, freeSpot(items).x, freeSpot(items).y);
      b = addPt(B, a.x + len * Math.cos(dir * RAD), a.y + len * Math.sin(dir * RAD));
    }
    addSeg(A, B, len);
    return done(`Line ${A}${B}, ${r2(len)} centimetres.`);
  }

  // join: "join AB", "join A and B", "join AB and AC", "join PA PB"
  if ((m = /^(?:join|connect|draw line|draw lines|draw) (.+)$/.exec(p)) && /^[a-z ]+$/.test(m[1]) && !/\b(?:circle|arc|angle|bisector|perpendicular|ray|mid ?point|measure|extend|produce)\b/.test(m[1])) {
    const parts = m[1].replace(/\b(?:lines?|segments?|points?)\b/g, ' ').trim().split(/ and | to | with |, | (?=[a-z]{2}\b)/).map((s) => s.replace(/ /g, '')).filter(Boolean);
    let pairs;
    if (parts.length === 2 && parts.every((s) => s.length === 1)) pairs = [parts.join('')];
    else if (parts.every((s) => s.length === 2)) pairs = parts;
    else if (parts.length === 1 && /^[a-z]{3,}$/.test(parts[0])) pairs = [...parts[0]].slice(1).map((c, k) => parts[0][k] + c); // "join ABC" → AB, BC
    else return null;
    const made = [];
    for (const pr of pairs) {
      const [A, B] = [pr[0].toUpperCase(), pr[1].toUpperCase()];
      if (!pt(A) || !pt(B)) return keep(`Point ${!pt(A) ? A : B} is not marked yet.`);
      addSeg(A, B);
      made.push(`${A}${B}`);
    }
    return done(`Joined ${made.join(' and ')}.`);
  }

  // angle with the protractor: "angle 60 degrees at B", "at B draw angle CBX = 60 degrees below", "construct angle of 90 deg at C on CB"
  if ((m = new RegExp(`^(?:at ${L} )?(?:draw |construct |make )?(?:an )?angle (?:of )?(?:([a-z]{3}) (?:= |of |as )?)?${N} deg(?: (?:at|on) ${L})?(?: (?:on|with|from|to) ${L} ?${L})?${SIDE}$`).exec(p))) {
    const V = (m[1] || m[4] || (m[2] ? m[2][1] : '')).toUpperCase();
    const v = pt(V);
    if (!v) return V ? keep(`Point ${V} is not marked yet.`) : null;
    const deg = Number(m[3]);
    // the arm the angle is measured from: named, or the first line from the vertex
    let other = m[5] ? pt(m[5] === V.toLowerCase() ? m[6] : m[5]) : m[2] ? pt(m[2][0]) : null;
    if (!other) {
      const s = items.find((it) => it.t === 'seg' && (it.a === V || it.b === V));
      if (s) other = pt(s.a === V ? s.b : s.a);
    }
    const base = other ? angOf(v, other) : 0;
    const cands = [base + deg, base - deg];
    const side = m[7] || '';
    const sinOf = (a) => Math.sin(a * RAD);
    cands.sort((a, b) => (side === 'below' || side === 'bottom' || side === 'lower' ? sinOf(a) - sinOf(b) : sinOf(b) - sinOf(a)));
    const ang = r2(cands[0]);
    const armName = m[2] ? m[2][2].toUpperCase() : null;
    const n = `${V}${armName && !pt(armName) ? armName : newName(items, 'X')}`;
    items.push({ t: 'ray', n, a: V, ang, deg, ref: other ? `${V}${other.n}` : null });
    return done(`Angle ${r2(deg)} degrees at ${V}: ray ${n}.`);
  }

  // compass: circles and arcs. "circle centre O radius 4 cm", "circle with centre M and radius MO", "arc centre B radius 5 cm"
  if ((m = new RegExp(`^(?:draw |construct |make )?(?:a |an )?(circle|arc|arcs)(?: (?:with|of|from|at|on))? (?:centre |center )?${L}(?: (?:and|with|of))?(?: radius)?(?: (?:=|of))? (?:${N} cm|${L} ?${L})(?:${SIDE})?$`).exec(p))
    || (m = new RegExp(`^(?:draw |construct )?(?:a |an )?(circle|arc|arcs) (?:of |with )?radius (?:${N} cm|${L} ?${L}) (?:with |at |and )?(?:centre |center |from )${L}$`).exec(p))) {
    const kind = m[1] === 'circle' ? 'circle' : 'arc';
    let C;
    let r;
    if (m.length === 6 && /radius/.test(p) && new RegExp(`^(?:draw |construct )?(?:a |an )?(?:circle|arc|arcs) (?:of |with )?radius`).test(p)) {
      C = m[5].toUpperCase();
      r = m[2] != null ? Number(m[2]) : (pt(m[3]) && pt(m[4]) ? dist(pt(m[3]), pt(m[4])) : null);
    } else {
      C = m[2].toUpperCase();
      r = m[3] != null ? Number(m[3]) : (pt(m[4]) && pt(m[5]) ? dist(pt(m[4]), pt(m[5])) : null);
    }
    if (r == null) return keep('Say the radius in centimetres, or as two marked points, for example: radius OB.');
    if (!pt(C)) {
      const s = freeSpot(items);
      addPt(C, items.length ? s.x : 8, items.length ? s.y : 7);
    }
    items.push({ t: kind, c: C, r: r2(r) });
    return done(`${kind === 'circle' ? 'Circle' : 'Arc'} with centre ${C}, radius ${r1(r)} centimetres.`);
  }

  // midpoint: "midpoint of OP as M", "mark the midpoint of BC and name it D"
  if ((m = /^(?:mark |find |draw )?(?:a )?mid ?point of ([a-z]) ?([a-z])(?: (?:as|and name it|name it|call it|and call it|is|=|at))? ?([a-z])?$/.exec(p))) {
    const a = pt(m[1]);
    const b = pt(m[2]);
    if (!a || !b) return null;
    const P = addPt(m[3] || newName(items, 'M'), (a.x + b.x) / 2, (a.y + b.y) / 2);
    return done(`Midpoint of ${a.n}${b.n} marked as ${P.n}.`);
  }

  // perpendicular bisector of a segment
  if ((m = /^(?:draw |construct )?(?:a |the )?perpendicular bisector (?:of |to |for )?(?:line |segment )?([a-z]) ?([a-z])$/.exec(p))) {
    const a = pt(m[1]);
    const b = pt(m[2]);
    if (!a || !b) return null;
    items.push({ t: 'line', n: `perpendicular bisector of ${a.n}${b.n}`, x: r2((a.x + b.x) / 2), y: r2((a.y + b.y) / 2), ang: r2(angOf(a, b) + 90) });
    return done(`Perpendicular bisector of ${a.n}${b.n} drawn.`);
  }
  // perpendicular to a line at (or through) a point: "perpendicular to BX at B", "perpendicular from A to BC"
  if ((m = /^(?:draw |construct )?(?:a )?perpendicular (?:line )?(?:to |on )(?:line |ray )?([a-z]) ?([a-z]) (?:at|through|from) (?:point )?([a-z])$/.exec(p))
    || (m = /^(?:draw |construct )?(?:a )?perpendicular (?:line )?from (?:point )?([a-z]) (?:to|on) (?:line |ray )?([a-z]) ?([a-z])$/.exec(p))) {
    const from = /from (?:point )?[a-z] (?:to|on)/.test(p);
    const [l1, l2, at] = from ? [m[2], m[3], m[1]] : [m[1], m[2], m[3]];
    const obj = findObject(items, `${l1}${l2}`);
    const ln = obj && lineOf(items, obj);
    const P = pt(at);
    if (!ln || !P) return null;
    items.push({ t: 'line', n: `perpendicular to ${l1.toUpperCase()}${l2.toUpperCase()} at ${P.n}`, x: P.x, y: P.y, ang: r2(Math.atan2(ln.dy, ln.dx) / RAD + 90) });
    return done(`Perpendicular to ${l1.toUpperCase()}${l2.toUpperCase()} through ${P.n} drawn.`);
  }

  // angle bisector: "bisect angle ABC", "draw the bisector of angle A", "bisector of angle BAC"
  if ((m = /^(?:bisect|draw (?:an |the )?(?:angle )?bisector of|construct (?:an |the )?(?:angle )?bisector of|(?:angle )?bisector of) (?:angle )?([a-z]) ?([a-z])? ?([a-z])?$/.exec(p))) {
    const V = (m[3] ? m[2] : m[1]).toUpperCase();
    const v = pt(V);
    if (!v) return null;
    let arms = [];
    if (m[3]) arms = [pt(m[1]), pt(m[3])].filter(Boolean).map((q) => angOf(v, q));
    else {
      for (const it of items) {
        if (it.t === 'seg' && (it.a === V || it.b === V)) arms.push(angOf(v, pt(it.a === V ? it.b : it.a)));
        if (it.t === 'ray' && it.a === V) arms.push(it.ang);
      }
    }
    if (arms.length < 2) return keep(`Angle ${V} needs two arms first.`);
    const [u, w] = arms.slice(0, 2).map((a) => [Math.cos(a * RAD), Math.sin(a * RAD)]);
    const ang = Math.atan2(u[1] + w[1], u[0] + w[0]) / RAD;
    const n = `${V}${newName(items, 'Y')}`;
    items.push({ t: 'ray', n, a: V, ang: r2(ang), bis: m[3] ? `${m[1]}${m[2]}${m[3]}`.toUpperCase() : V });
    return done(`Bisector of angle ${V} drawn: ray ${n}.`);
  }

  // a point on a line at a distance: "mark point A on BX at 5 cm", "cut BX at A such that BA = 5 cm", "point D on BC with BD = 6 cm"
  if ((m = new RegExp(`^(?:mark |cut off |take |locate |plot )?(?:a )?(?:point )?${L} on (?:line |ray |segment )?${L} ?${L} (?:at |so that |such that |with |where )?(?:${L} ?${L} = )?${N} cm(?: from ${L})?$`).exec(p))
    || (m = new RegExp(`^cut (?:line |ray )?${L} ?${L} at ${L}(?: (?:such that|so that|with|where))? (?:${L} ?${L} = )?${N} cm$`).exec(p))) {
    const cut = p.startsWith('cut ') && !p.startsWith('cut off');
    const [name, l1, l2, f1, , d, from] = cut ? [m[3], m[1], m[2], m[4], m[5], m[6], null] : [m[1], m[2], m[3], m[4], m[5], m[6], m[7]];
    const obj = findObject(items, `${l1}${l2}`);
    const ln = obj && lineOf(items, obj);
    if (!ln) return null;
    const start = pt(from || f1 || (obj.t === 'ray' ? obj.a : obj.a || l1));
    if (!start) return null;
    // along the line, away from the start towards the other end
    let dx = ln.dx;
    let dy = ln.dy;
    if (obj.t !== 'ray') {
      const endName = start.n === obj.a ? obj.b : obj.a;
      const end = pt(endName);
      if (end) {
        const dd = dist(start, end) || 1;
        dx = (end.x - start.x) / dd;
        dy = (end.y - start.y) / dd;
      }
    }
    const P = addPt(name, start.x + Number(d) * dx, start.y + Number(d) * dy);
    return done(`Point ${P.n} on ${l1.toUpperCase()}${l2.toUpperCase()}, ${r2(Number(d))} centimetres from ${start.n}.`);
  }

  // extend a line to meet something: "extend MD to meet the circle at A"
  if ((m = new RegExp(`^(?:produce|extend) (?:line )?${L} ?${L} (?:to meet|to cut|to touch|till it meets|until it meets) (.+?) at ${L}$`).exec(p))) {
    const a = pt(m[1]);
    const b = pt(m[2]);
    const o = findObject(items, m[3]);
    if (!a || !b || !o) return null;
    const pts = intersect(items, { t: 'seg', a: a.n, b: b.n }, o);
    const ahead = pts.filter((q) => (q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y) > 0 && dist(q, a) > 1e-6);
    const best = (ahead.length ? ahead : pts).sort((u, w) => dist(w, a) - dist(u, a))[0];
    if (!best) return keep(`${a.n}${b.n} does not meet ${m[3]}.`);
    const P = addPt(m[4], best.x, best.y);
    addSeg(a.n, P.n);
    return done(`${a.n}${b.n} extended to meet ${m[3]} at ${P.n}.`);
  }

  // crossing points: "mark point O where the perpendicular meets the perpendicular bisector",
  // "mark points A and B where the circles meet", "the arcs meet at P", "P where arc from B cuts arc from C above"
  if ((m = new RegExp(`^(?:mark |name |call |label )?(?:a |the )?(?:points? )?${L}(?: and ${L})? (?:where|at which|at the point where) (.+?) (?:meets?|cuts?|intersects?|crosses?|touches?)(?: each other)?(?: (.+?))?${SIDE}$`).exec(p))
    || (m = new RegExp(`^(?:mark )?(?:where )?(.+?) (?:meet|cut|intersect|cross)(?: each other)? (?:at|in) (?:points? )?${L}(?: and ${L})?${SIDE}$`).exec(p))) {
    let n1;
    let n2;
    let r1s;
    let r2s;
    let side;
    if (/ (?:where|at which|at the point where) /.test(p)) [, n1, n2, r1s, r2s, side] = m;
    else {
      [, r1s, n1, n2, side] = m;
      r2s = null;
    }
    let o1;
    let o2;
    if (!r2s) {
      // "the arcs", "the circles", "the two arcs from B and C", "arc from B and arc from C"
      const both = /^(?:the )?(?:two )?(arcs|circles)(?: (?:from|centre|with centres?) ([a-z]) and ([a-z]))?$/.exec(r1s);
      const split = r1s.split(' and ');
      if (both) {
        const t = both[1] === 'arcs' ? 'arc' : 'circle';
        const list = items.filter((it) => it.t === t && (!both[2] || it.c === both[2].toUpperCase() || it.c === both[3].toUpperCase()));
        [o1, o2] = list.slice(-2);
        if (both[1] === 'arcs' && list.length < 2) [o1, o2] = items.filter((it) => it.t === 'arc' || it.t === 'circle').slice(-2);
      } else if (split.length === 2) {
        o1 = findObject(items, split[0]);
        o2 = findObject(items, split[1]);
      }
    } else {
      o1 = findObject(items, r1s);
      o2 = findObject(items, r2s);
    }
    if (!o1 || !o2) return keep('I could not find those lines or arcs. Say, for example: mark point P where the arcs meet.');
    const pts = choose(items, intersect(items, o1, o2), side);
    if (!pts.length) return keep('They do not meet. Check the lengths and the radius.');
    const A = addPt(n1, pts[0].x, pts[0].y);
    let said = `Point ${A.n} marked`;
    if (n2 && pts[1]) {
      const B = addPt(n2, pts[1].x, pts[1].y);
      said = `Points ${A.n} and ${B.n} marked`;
    }
    return done(`${said} where they meet.`);
  }

  return null;
}

// ---------------------------------------------------------------- opening, closing, help

/** { action: 'open', sheet } | { action: 'close' } | { action: 'help' } | null */
export function sheetVoiceCommand(phrase) {
  const p = String(phrase || '').toLowerCase().replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ').trim();
  let m;
  if ((m = /^(?:please )?(?:open |show |use |give me |start |take |get )?(?:me )?(?:the |a )?(graph|graph paper|graph sheet|geometry|geometry sheet|geometry box|construction|construction sheet|drawing sheet)(?: sheet| paper)?(?: please)?$/.exec(p))) {
    return { action: 'open', sheet: m[1].startsWith('graph') ? 'graph' : 'geometry' };
  }
  if (/^(?:please )?(?:close|hide|remove|exit|clear|delete) (?:the )?(?:graph|geometry|construction|drawing)(?: sheet| paper| box)?$/.test(p)) return { action: 'close' };
  if (/^(?:graph|geometry|construction|sheet) (?:help|commands|tour)$|^how (?:do i |to )(?:use|draw on) (?:the )?(?:graph|geometry|construction)(?: sheet| paper)?$|^help (?:with|for|on) (?:the )?(?:graph|geometry|construction)(?: sheet| paper)?$/.test(p)) return { action: 'help' };
  return null;
}

const GUIDE = {
  graph: {
    en: [
      'The graph sheet is open. Write your table of values as usual, then plot the points.',
      'To plot, say: Hey, plot 2 comma 5. You can say several points together, like Hey, plot 0 comma 20, 1 comma 12.',
      'The axes grow by themselves, or say: Hey, x axis from minus 2 to 8.',
      'Then say: Hey, join the points with a smooth curve, or Hey, join with straight lines.',
      'To join two points with a ruler, say: Hey, join 2 comma 0 and 0 comma 2. For a line across the whole graph: Hey, draw the line through 2 comma 0 and 0 comma 2.',
      'To read the graph, say: Hey, draw line x = 4. Hey, remove last takes a step away. Hey, read my graph reads it.',
      'Say Hey, graph help to hear this again, or Hey, close graph.',
    ],
    ta: [
      'வரைபடத் தாள் திறக்கப்பட்டது. மதிப்புகளின் அட்டவணையை வழக்கம்போல எழுதுங்கள், பிறகு புள்ளிகளைக் குறியுங்கள்.',
      'புள்ளி குறிக்க: Hey, plot 2 comma 5. பல புள்ளிகளை ஒன்றாகவும் சொல்லலாம்: Hey, plot 0 comma 20, 1 comma 12.',
      'அச்சுகள் தானாக நீளும். அல்லது சொல்லுங்கள்: Hey, x axis from minus 2 to 8.',
      'பிறகு: Hey, join the points with a smooth curve, அல்லது Hey, join with straight lines.',
      'இரண்டு புள்ளிகளை நேர்கோட்டால் இணைக்க: Hey, join 2 comma 0 and 0 comma 2. வரைபடம் முழுவதும் நீளும் கோட்டுக்கு: Hey, draw the line through 2 comma 0 and 0 comma 2.',
      'வரைபடத்தைப் படிக்க: Hey, draw line x = 4. Hey, remove last கடைசிப் படியை நீக்கும். Hey, read my graph படித்துக் காட்டும்.',
      'மீண்டும் கேட்க Hey, graph help. மூட Hey, close graph.',
    ],
    hi: [
      'ग्राफ़ शीट खुल गई है। मानों की तालिका हमेशा की तरह लिखिए, फिर बिंदु अंकित कीजिए।',
      'बिंदु अंकित करने के लिए: Hey, plot 2 comma 5. कई बिंदु एक साथ भी बोल सकते हैं: Hey, plot 0 comma 20, 1 comma 12.',
      'अक्ष अपने-आप बढ़ते हैं, या बोलिए: Hey, x axis from minus 2 to 8.',
      'फिर बोलिए: Hey, join the points with a smooth curve, या Hey, join with straight lines.',
      'दो बिंदुओं को सीधी रेखा से मिलाने के लिए: Hey, join 2 comma 0 and 0 comma 2. पूरे ग्राफ़ पर फैली रेखा के लिए: Hey, draw the line through 2 comma 0 and 0 comma 2.',
      'ग्राफ़ पढ़ने के लिए: Hey, draw line x = 4. Hey, remove last आख़िरी चरण हटाता है। Hey, read my graph पढ़कर सुनाता है।',
      'दोबारा सुनने के लिए Hey, graph help. बंद करने के लिए Hey, close graph.',
    ],
    bn: [
      'গ্রাফ শিট খোলা হয়েছে। মানের তালিকা যেমন লেখেন তেমন লিখুন, তারপর বিন্দুগুলো বসান।',
      'বিন্দু বসাতে বলুন: Hey, plot 2 comma 5. একসঙ্গে কয়েকটি বিন্দুও বলা যায়: Hey, plot 0 comma 20, 1 comma 12.',
      'অক্ষ নিজে থেকেই বাড়ে, অথবা বলুন: Hey, x axis from minus 2 to 8.',
      'তারপর বলুন: Hey, join the points with a smooth curve, অথবা Hey, join with straight lines.',
      'দুটি বিন্দু সরলরেখায় যোগ করতে: Hey, join 2 comma 0 and 0 comma 2. পুরো লেখচিত্র জুড়ে রেখার জন্য: Hey, draw the line through 2 comma 0 and 0 comma 2.',
      'গ্রাফ পড়তে: Hey, draw line x = 4. Hey, remove last শেষ ধাপ মুছে দেয়। Hey, read my graph পড়ে শোনায়।',
      'আবার শুনতে Hey, graph help. বন্ধ করতে Hey, close graph.',
    ],
    te: [
      'గ్రాఫ్ షీట్ తెరవబడింది. విలువల పట్టికను ఎప్పటిలాగే రాయండి, తర్వాత బిందువులను గుర్తించండి.',
      'బిందువు గుర్తించడానికి: Hey, plot 2 comma 5. చాలా బిందువులను కలిపి కూడా చెప్పవచ్చు: Hey, plot 0 comma 20, 1 comma 12.',
      'అక్షాలు తమంతట తామే పెరుగుతాయి, లేదా చెప్పండి: Hey, x axis from minus 2 to 8.',
      'తర్వాత: Hey, join the points with a smooth curve, లేదా Hey, join with straight lines.',
      'రెండు బిందువులను సరళరేఖతో కలపడానికి: Hey, join 2 comma 0 and 0 comma 2. గ్రాఫ్ అంతటా రేఖ కోసం: Hey, draw the line through 2 comma 0 and 0 comma 2.',
      'గ్రాఫ్ చదవడానికి: Hey, draw line x = 4. Hey, remove last చివరి అడుగును తీసేస్తుంది. Hey, read my graph చదివి వినిపిస్తుంది.',
      'మళ్ళీ వినడానికి Hey, graph help. మూసివేయడానికి Hey, close graph.',
    ],
    mr: [
      'आलेख कागद उघडला आहे. किमतींची सारणी नेहमीप्रमाणे लिहा, मग बिंदू मांडा.',
      'बिंदू मांडण्यासाठी: Hey, plot 2 comma 5. अनेक बिंदू एकत्रही सांगता येतात: Hey, plot 0 comma 20, 1 comma 12.',
      'अक्ष आपोआप वाढतात, किंवा म्हणा: Hey, x axis from minus 2 to 8.',
      'मग म्हणा: Hey, join the points with a smooth curve, किंवा Hey, join with straight lines.',
      'दोन बिंदू सरळ रेषेने जोडण्यासाठी: Hey, join 2 comma 0 and 0 comma 2. संपूर्ण आलेखभर रेषेसाठी: Hey, draw the line through 2 comma 0 and 0 comma 2.',
      'आलेख वाचण्यासाठी: Hey, draw line x = 4. Hey, remove last शेवटची पायरी काढते. Hey, read my graph वाचून दाखवते.',
      'पुन्हा ऐकण्यासाठी Hey, graph help. बंद करण्यासाठी Hey, close graph.',
    ],
  },
  geometry: {
    en: [
      'The geometry sheet is open. It works like your ruler, compass and protractor. Write the steps of construction as usual.',
      'Ruler: Hey, draw line BC 8 cm. Hey, join AB and AC. Hey, measure AB.',
      'Protractor: Hey, angle 60 degrees at B. That draws a ray, BX. Then: Hey, mark point A on BX at 5 cm.',
      'Compass: Hey, circle centre O radius 4 cm, or Hey, arc centre B radius 5 cm. Then: Hey, mark point P where the arcs meet.',
      'Also: Hey, perpendicular bisector of BC. Hey, bisect angle ABC. Hey, midpoint of OP as M. Hey, perpendicular to BX at B. Hey, extend MD to meet the circle at A.',
      'Hey, remove last takes a step away. Hey, read my construction reads it. Hey, geometry help repeats this. Hey, close geometry closes it.',
    ],
    ta: [
      'வடிவியல் தாள் திறக்கப்பட்டது. இது உங்கள் அளவுகோல், கவராயம், கோணமானி போல வேலை செய்யும். வரைமுறைப் படிகளை வழக்கம்போல எழுதுங்கள்.',
      'அளவுகோல்: Hey, draw line BC 8 cm. Hey, join AB and AC. Hey, measure AB.',
      'கோணமானி: Hey, angle 60 degrees at B. இது BX என்ற கதிரை வரையும். பிறகு: Hey, mark point A on BX at 5 cm.',
      'கவராயம்: Hey, circle centre O radius 4 cm, அல்லது Hey, arc centre B radius 5 cm. பிறகு: Hey, mark point P where the arcs meet.',
      'மேலும்: Hey, perpendicular bisector of BC. Hey, bisect angle ABC. Hey, midpoint of OP as M. Hey, perpendicular to BX at B. Hey, extend MD to meet the circle at A.',
      'Hey, remove last கடைசிப் படியை நீக்கும். Hey, read my construction படித்துக் காட்டும். Hey, geometry help மீண்டும் சொல்லும். Hey, close geometry மூடும்.',
    ],
    hi: [
      'ज्यामिति शीट खुल गई है। यह आपके रूलर, परकार और चाँदे की तरह काम करती है। रचना के चरण हमेशा की तरह लिखिए।',
      'रूलर: Hey, draw line BC 8 cm. Hey, join AB and AC. Hey, measure AB.',
      'चाँदा: Hey, angle 60 degrees at B. इससे किरण BX बनती है। फिर: Hey, mark point A on BX at 5 cm.',
      'परकार: Hey, circle centre O radius 4 cm, या Hey, arc centre B radius 5 cm. फिर: Hey, mark point P where the arcs meet.',
      'और भी: Hey, perpendicular bisector of BC. Hey, bisect angle ABC. Hey, midpoint of OP as M. Hey, perpendicular to BX at B. Hey, extend MD to meet the circle at A.',
      'Hey, remove last आख़िरी चरण हटाता है। Hey, read my construction पढ़कर सुनाता है। Hey, geometry help दोबारा बताता है। Hey, close geometry बंद करता है।',
    ],
    bn: [
      'জ্যামিতি শিট খোলা হয়েছে। এটি আপনার স্কেল, কম্পাস আর চাঁদার মতো কাজ করে। অঙ্কনের ধাপগুলো যেমন লেখেন তেমন লিখুন।',
      'স্কেল: Hey, draw line BC 8 cm. Hey, join AB and AC. Hey, measure AB.',
      'চাঁদা: Hey, angle 60 degrees at B. এতে BX রশ্মি আঁকা হয়। তারপর: Hey, mark point A on BX at 5 cm.',
      'কম্পাস: Hey, circle centre O radius 4 cm, অথবা Hey, arc centre B radius 5 cm. তারপর: Hey, mark point P where the arcs meet.',
      'আরও: Hey, perpendicular bisector of BC. Hey, bisect angle ABC. Hey, midpoint of OP as M. Hey, perpendicular to BX at B. Hey, extend MD to meet the circle at A.',
      'Hey, remove last শেষ ধাপ মুছে দেয়। Hey, read my construction পড়ে শোনায়। Hey, geometry help আবার বলে। Hey, close geometry বন্ধ করে।',
    ],
    te: [
      'జ్యామితి షీట్ తెరవబడింది. ఇది మీ స్కేలు, వృత్తలేఖిని, కోణమానిని లాగా పనిచేస్తుంది. నిర్మాణ సోపానాలను ఎప్పటిలాగే రాయండి.',
      'స్కేలు: Hey, draw line BC 8 cm. Hey, join AB and AC. Hey, measure AB.',
      'కోణమానిని: Hey, angle 60 degrees at B. ఇది BX కిరణాన్ని గీస్తుంది. తర్వాత: Hey, mark point A on BX at 5 cm.',
      'వృత్తలేఖిని: Hey, circle centre O radius 4 cm, లేదా Hey, arc centre B radius 5 cm. తర్వాత: Hey, mark point P where the arcs meet.',
      'ఇంకా: Hey, perpendicular bisector of BC. Hey, bisect angle ABC. Hey, midpoint of OP as M. Hey, perpendicular to BX at B. Hey, extend MD to meet the circle at A.',
      'Hey, remove last చివరి అడుగును తీసేస్తుంది. Hey, read my construction చదివి వినిపిస్తుంది. Hey, geometry help మళ్ళీ చెబుతుంది. Hey, close geometry మూసివేస్తుంది.',
    ],
    mr: [
      'भूमिती कागद उघडला आहे. तो तुमची पट्टी, कंपास आणि कोनमापक यांसारखा काम करतो. रचनेच्या पायऱ्या नेहमीप्रमाणे लिहा.',
      'पट्टी: Hey, draw line BC 8 cm. Hey, join AB and AC. Hey, measure AB.',
      'कोनमापक: Hey, angle 60 degrees at B. यामुळे किरण BX काढला जातो. मग: Hey, mark point A on BX at 5 cm.',
      'कंपास: Hey, circle centre O radius 4 cm, किंवा Hey, arc centre B radius 5 cm. मग: Hey, mark point P where the arcs meet.',
      'आणखी: Hey, perpendicular bisector of BC. Hey, bisect angle ABC. Hey, midpoint of OP as M. Hey, perpendicular to BX at B. Hey, extend MD to meet the circle at A.',
      'Hey, remove last शेवटची पायरी काढते. Hey, read my construction वाचून दाखवते. Hey, geometry help पुन्हा सांगते. Hey, close geometry बंद करते.',
    ],
  },
};

const SHORT = {
  en: { closed: 'Sheet closed. Say Hey, undo to bring it back.', none: 'No graph or geometry sheet is open. Say Hey, graph sheet, or Hey, geometry sheet.' },
  ta: { closed: 'தாள் மூடப்பட்டது. திரும்பப் பெற Hey, undo என்று சொல்லுங்கள்.', none: 'வரைபடத் தாளோ வடிவியல் தாளோ திறக்கப்படவில்லை. Hey, graph sheet அல்லது Hey, geometry sheet என்று சொல்லுங்கள்.' },
  hi: { closed: 'शीट बंद हो गई। वापस लाने के लिए Hey, undo बोलिए।', none: 'कोई ग्राफ़ या ज्यामिति शीट खुली नहीं है। Hey, graph sheet या Hey, geometry sheet बोलिए।' },
  bn: { closed: 'শিট বন্ধ হয়েছে। ফিরিয়ে আনতে বলুন Hey, undo.', none: 'কোনো গ্রাফ বা জ্যামিতি শিট খোলা নেই। বলুন Hey, graph sheet অথবা Hey, geometry sheet.' },
  te: { closed: 'షీట్ మూసివేయబడింది. తిరిగి తెరవడానికి Hey, undo అని చెప్పండి.', none: 'గ్రాఫ్ లేదా జ్యామితి షీట్ తెరవలేదు. Hey, graph sheet లేదా Hey, geometry sheet అని చెప్పండి.' },
  mr: { closed: 'कागद बंद झाला. परत आणण्यासाठी Hey, undo म्हणा.', none: 'आलेख किंवा भूमिती कागद उघडलेला नाही. Hey, graph sheet किंवा Hey, geometry sheet म्हणा.' },
};

const codeOf = (lang) => {
  const c = String(lang || 'en').slice(0, 2).toLowerCase();
  return GUIDE.graph[c] ? c : 'en';
};

export const SHEET_GUIDE_LANGS = Object.keys(GUIDE.graph);
export const sheetGuide = (lang, kind) => GUIDE[kind][codeOf(lang)];
export const sheetMessage = (lang, key) => SHORT[codeOf(lang)][key];
