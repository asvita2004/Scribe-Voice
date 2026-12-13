// Draws a question's picture with the A–H × 1–8 grid and the student's marks (pins, labels, lines, shapes,
// diagram parts). Used by the exam page, the answer sheet and the paper previews.
import { COLS, ROWS, parseFigure } from './grid.js';

const NS = 'http://www.w3.org/2000/svg';
let uid = 0;

function svg(tag, attrs = {}, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  if (text != null) n.textContent = text;
  return n;
}

/** Text with a white outline so it reads on any map. */
const label = (x, y, text, size = 2.6, anchor = 'middle') =>
  svg('text', { x, y, 'font-size': size, 'text-anchor': anchor, 'font-weight': 700, fill: '#111', stroke: '#fff', 'stroke-width': size / 4, 'paint-order': 'stroke', 'font-family': 'Noto Sans, Arial, sans-serif' }, text);

/**
 * Render into `container`.
 * @param {{ figure?: string|null, answer?: string, grid?: boolean, title?: string }} opts
 */
export function renderFigure(container, { figure = null, answer = '', grid = true, title = 'Picture for this question' } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'figure-wrap';
  let img = null;
  if (figure) {
    img = document.createElement('img');
    img.src = figure;
    img.alt = title;
    img.className = 'figure-img';
    wrap.append(img);
  } else {
    wrap.classList.add('figure-blank'); // drawing without a picture: a blank page with the grid
  }
  const drawing = svg('svg', { class: 'figure-svg', role: 'img', 'aria-label': 'Grid and marks', preserveAspectRatio: 'none' });
  wrap.append(drawing);
  container.replaceChildren(wrap);

  const draw = (aspect) => {
    const W = 100;
    const H = 100 * aspect;
    drawing.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const id = `fa${++uid}`;
    const defs = svg('defs');
    const marker = svg('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto-start-reverse' });
    marker.append(svg('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#0b3d91' }));
    defs.append(marker);
    drawing.replaceChildren(defs);
    const cw = W / COLS.length;
    const ch = H / ROWS;
    if (grid) {
      const g = svg('g', { stroke: '#0b3d91', 'stroke-opacity': 0.45, 'stroke-width': 0.2 });
      for (let i = 0; i <= COLS.length; i++) g.append(svg('line', { x1: i * cw, y1: 0, x2: i * cw, y2: H }));
      for (let j = 0; j <= ROWS; j++) g.append(svg('line', { x1: 0, y1: j * ch, x2: W, y2: j * ch }));
      drawing.append(g);
      // a small name in every square ("D7"), so the student can always find a square
      const names = svg('g', { 'font-size': Math.min(cw, ch) * 0.16, fill: '#0b3d91', 'fill-opacity': 0.55, 'font-family': 'Noto Sans, Arial, sans-serif', 'font-weight': 700 });
      for (let i = 0; i < COLS.length; i++) {
        for (let j = 0; j < ROWS; j++) names.append(svg('text', { x: i * cw + 0.5, y: j * ch + Math.min(cw, ch) * 0.19 }, `${COLS[i]}${j + 1}`));
      }
      drawing.append(names);
    }
    const { items } = parseFigure(answer);
    for (const it of items) {
      const x = it.x * W;
      const y = it.y * H;
      if (it.t === 'pin') {
        drawing.append(svg('circle', { cx: x, cy: y, r: 1.3, fill: '#d62828', stroke: '#fff', 'stroke-width': 0.5 }));
        drawing.append(label(x, y - 2, it.name));
      } else if (it.t === 'label') {
        drawing.append(svg('circle', { cx: x, cy: y, r: 0.6, fill: '#111' }));
        drawing.append(label(x + 1.2, y + 0.9, it.name, 2.6, 'start'));
      } else if (it.t === 'line' || it.t === 'arrow') {
        drawing.append(svg('line', { x1: x, y1: y, x2: it.x2 * W, y2: it.y2 * H, stroke: '#0b3d91', 'stroke-width': 0.6, 'stroke-linecap': 'round', 'marker-end': it.t === 'arrow' ? `url(#${id})` : null }));
      } else if (it.t === 'shape') {
        const r = (it.s || 1) * Math.min(cw, ch) * 0.5;
        const common = { fill: 'none', stroke: '#0b3d91', 'stroke-width': 0.6 };
        if (it.name === 'circle') drawing.append(svg('circle', { cx: x, cy: y, r, ...common }));
        else if (it.name === 'oval') drawing.append(svg('ellipse', { cx: x, cy: y, rx: r * 1.5, ry: r, ...common }));
        else if (it.name === 'dot') drawing.append(svg('circle', { cx: x, cy: y, r: r * 0.25, fill: '#0b3d91' }));
        else if (it.name === 'triangle') drawing.append(svg('polygon', { points: `${x},${y - r} ${x - r},${y + r} ${x + r},${y + r}`, ...common }));
        else {
          const w = it.name === 'rectangle' ? r * 3 : r * 2;
          drawing.append(svg('rect', { x: x - w / 2, y: y - r, width: w, height: r * 2, ...common }));
        }
      } else if (it.t === 'part') {
        drawing.append(part(it.name, x, y, Math.min(cw, ch)));
        drawing.append(label(x, y + Math.min(cw, ch) * 0.55, it.name, 2.2));
      }
    }
  };

  if (img) {
    const go = () => draw(img.naturalWidth ? img.naturalHeight / img.naturalWidth : 0.75);
    if (img.complete && img.naturalWidth) go();
    else {
      img.addEventListener('load', go, { once: true });
      img.addEventListener('error', () => draw(0.75), { once: true });
    }
  } else draw(0.75);
  return wrap;
}

/** Simple textbook symbols for diagram parts, centred on (x, y); u = one grid square. */
function part(name, x, y, u) {
  const s = u * 0.32;
  const g = svg('g', { stroke: '#111', 'stroke-width': 0.5, fill: 'none', 'stroke-linecap': 'round' });
  const L = (x1, y1, x2, y2, extra = {}) => g.append(svg('line', { x1, y1, x2, y2, ...extra }));
  switch (name) {
    case 'battery':
    case 'cell':
      L(x - s * 0.25, y - s, x - s * 0.25, y + s);
      L(x + s * 0.25, y - s * 0.5, x + s * 0.25, y + s * 0.5, { 'stroke-width': 1 });
      break;
    case 'bulb':
    case 'lamp':
      g.append(svg('circle', { cx: x, cy: y, r: s }));
      L(x - s * 0.7, y - s * 0.7, x + s * 0.7, y + s * 0.7);
      L(x - s * 0.7, y + s * 0.7, x + s * 0.7, y - s * 0.7);
      break;
    case 'switch':
      g.append(svg('circle', { cx: x - s, cy: y, r: s * 0.15, fill: '#111' }));
      g.append(svg('circle', { cx: x + s, cy: y, r: s * 0.15, fill: '#111' }));
      L(x - s, y, x + s * 0.8, y - s * 0.7);
      break;
    case 'resistor':
      g.append(svg('rect', { x: x - s, y: y - s * 0.35, width: s * 2, height: s * 0.7 }));
      break;
    case 'ammeter':
    case 'voltmeter':
      g.append(svg('circle', { cx: x, cy: y, r: s }));
      g.append(svg('text', { x, y: y + s * 0.4, 'font-size': s * 1.1, 'text-anchor': 'middle', fill: '#111', stroke: 'none' }, name === 'ammeter' ? 'A' : 'V'));
      break;
    case 'lens':
      g.append(svg('path', { d: `M${x},${y - s * 1.6} Q${x + s * 0.8},${y} ${x},${y + s * 1.6} Q${x - s * 0.8},${y} ${x},${y - s * 1.6}` }));
      break;
    case 'mirror':
      L(x, y - s * 1.6, x, y + s * 1.6, { 'stroke-width': 0.9 });
      for (let k = -1.4; k <= 1.4; k += 0.5) L(x, y + s * k, x + s * 0.4, y + s * (k + 0.3));
      break;
    case 'beaker':
      g.append(svg('path', { d: `M${x - s},${y - s} L${x - s},${y + s} L${x + s},${y + s} L${x + s},${y - s}` }));
      break;
    case 'flask':
      g.append(svg('path', { d: `M${x - s * 0.3},${y - s * 1.2} L${x - s * 0.3},${y - s * 0.3} L${x - s},${y + s} L${x + s},${y + s} L${x + s * 0.3},${y - s * 0.3} L${x + s * 0.3},${y - s * 1.2}` }));
      break;
    case 'burner':
      g.append(svg('path', { d: `M${x - s * 0.6},${y + s} L${x - s * 0.3},${y - s * 0.2} L${x + s * 0.3},${y - s * 0.2} L${x + s * 0.6},${y + s} Z` }));
      g.append(svg('path', { d: `M${x},${y - s * 0.3} Q${x - s * 0.4},${y - s} ${x},${y - s * 1.4} Q${x + s * 0.4},${y - s} ${x},${y - s * 0.3}`, stroke: '#d62828' }));
      break;
    case 'test tube':
      g.append(svg('path', { d: `M${x - s * 0.35},${y - s * 1.3} L${x - s * 0.35},${y + s * 0.9} Q${x},${y + s * 1.4} ${x + s * 0.35},${y + s * 0.9} L${x + s * 0.35},${y - s * 1.3}` }));
      break;
    case 'prism':
      g.append(svg('polygon', { points: `${x},${y - s * 1.2} ${x - s * 1.1},${y + s} ${x + s * 1.1},${y + s}` }));
      break;
    case 'magnet':
      g.append(svg('rect', { x: x - s * 1.4, y: y - s * 0.4, width: s * 1.4, height: s * 0.8, fill: '#d62828' }));
      g.append(svg('rect', { x, y: y - s * 0.4, width: s * 1.4, height: s * 0.8, fill: '#0b3d91' }));
      break;
    default:
      g.append(svg('circle', { cx: x, cy: y, r: s * 0.4 }));
  }
  return g;
}
