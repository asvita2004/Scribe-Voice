// Draws a graph sheet or a geometry sheet (sheets.js) as SVG: the exam page, the answer sheet and previews.
// Geometry is drawn to scale in centimetres; graphs on graph paper with the student's axes.
import { parseSheet } from './sheets.js';

const NS = 'http://www.w3.org/2000/svg';
const RAD = Math.PI / 180;

function svg(tag, attrs = {}, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  if (text != null) n.textContent = text;
  return n;
}

const FONT = 'Noto Sans, Arial, sans-serif';
const INK = '#0b3d91';
const fmt = (v) => String(Math.round(v * 100) / 100).replace(/^-/, '−');

function niceStep(range) {
  const raw = range / 10;
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const k of [1, 2, 5, 10]) if (raw <= k * p) return k * p;
  return 10 * p;
}

/** Smooth curve through points (Catmull–Rom as cubic Béziers). */
function smoothPath(pts) {
  if (pts.length < 3) return `M${pts.map((q) => q.join(',')).join(' L')}`;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`;
  }
  return d;
}

function drawGraph(root, { axes, items }) {
  const W = 100;
  const H = 80;
  const m = { l: 9, r: 3, t: 3, b: 7 };
  const { x0, x1, y0, y1 } = axes;
  const X = (x) => m.l + ((x - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = (y) => H - m.b - ((y - y0) / (y1 - y0)) * (H - m.t - m.b);
  root.setAttribute('viewBox', `0 0 ${W} ${H}`);
  root.style.aspectRatio = `${W} / ${H}`;
  root.append(svg('rect', { x: 0, y: 0, width: W, height: H, fill: '#fffef8' }));
  const sx = niceStep(x1 - x0);
  const sy = niceStep(y1 - y0);
  const grid = svg('g', { stroke: '#e3a36b', 'stroke-width': 0.08 });
  const fine = svg('g', { stroke: '#f3d2b4', 'stroke-width': 0.05 });
  for (let v = Math.ceil(x0 / (sx / 5)) * (sx / 5); v <= x1 + 1e-9; v += sx / 5) fine.append(svg('line', { x1: X(v), y1: Y(y0), x2: X(v), y2: Y(y1) }));
  for (let v = Math.ceil(y0 / (sy / 5)) * (sy / 5); v <= y1 + 1e-9; v += sy / 5) fine.append(svg('line', { x1: X(x0), y1: Y(v), x2: X(x1), y2: Y(v) }));
  root.append(fine);
  const labels = svg('g', { 'font-size': 2.2, fill: '#333', 'font-family': FONT });
  const ax = Math.min(Math.max(0, x0), x1); // where the y axis is drawn
  const ay = Math.min(Math.max(0, y0), y1);
  for (let v = Math.ceil(x0 / sx) * sx; v <= x1 + 1e-9; v += sx) {
    grid.append(svg('line', { x1: X(v), y1: Y(y0), x2: X(v), y2: Y(y1) }));
    if (Math.abs(v) > 1e-9 || ax !== 0) labels.append(svg('text', { x: X(v), y: Math.min(H - 1.5, Y(ay) + 3), 'text-anchor': 'middle' }, fmt(v)));
  }
  for (let v = Math.ceil(y0 / sy) * sy; v <= y1 + 1e-9; v += sy) {
    grid.append(svg('line', { x1: X(x0), y1: Y(v), x2: X(x1), y2: Y(v) }));
    labels.append(svg('text', { x: Math.max(m.l - 1, X(ax) - 1), y: Y(v) + 0.8, 'text-anchor': 'end' }, fmt(v)));
  }
  root.append(grid);
  const axesG = svg('g', { stroke: '#111', 'stroke-width': 0.35 });
  axesG.append(svg('line', { x1: X(x0), y1: Y(ay), x2: X(x1), y2: Y(ay) }));
  axesG.append(svg('line', { x1: X(ax), y1: Y(y0), x2: X(ax), y2: Y(y1) }));
  root.append(axesG, labels);
  labels.append(svg('text', { x: X(x1) - 0.5, y: Y(ay) - 1, 'text-anchor': 'end', 'font-weight': 700 }, 'x'));
  labels.append(svg('text', { x: X(ax) + 1, y: Y(y1) + 2.5, 'font-weight': 700 }, 'y'));

  for (const it of items) {
    if (it.t === 'curve') {
      const pts = (it.ext ? edgeToEdge(it.pts, x0, x1, y0, y1) : it.pts).map(([x, y]) => [X(x), Y(y)]);
      root.append(svg('path', { d: it.smooth ? smoothPath(pts) : `M${pts.map((q) => q.join(',')).join(' L')}`, fill: 'none', stroke: INK, 'stroke-width': 0.45, 'stroke-linejoin': 'round' }));
    } else if (it.t === 'vline' || it.t === 'hline') {
      const a = it.t === 'vline' ? { x1: X(it.v), y1: Y(y0), x2: X(it.v), y2: Y(y1) } : { x1: X(x0), y1: Y(it.v), x2: X(x1), y2: Y(it.v) };
      root.append(svg('line', { ...a, stroke: '#b00020', 'stroke-width': 0.3, 'stroke-dasharray': '1 0.8' }));
    }
  }
  for (const it of items) {
    if (it.t !== 'pt') continue;
    root.append(svg('circle', { cx: X(it.x), cy: Y(it.y), r: 0.7, fill: '#d62828', stroke: '#fff', 'stroke-width': 0.2 }));
    root.append(svg('text', { x: X(it.x) + 1, y: Y(it.y) - 1, 'font-size': 2.2, 'font-weight': 700, fill: '#111', stroke: '#fff', 'stroke-width': 0.5, 'paint-order': 'stroke', 'font-family': FONT }, `${it.n ? `${it.n} ` : ''}(${fmt(it.x)}, ${fmt(it.y)})`));
  }
}

/** The line through two points, cut at the edges of the graph (x0..x1, y0..y1). */
function edgeToEdge([[ax, ay], [bx, by]], x0, x1, y0, y1) {
  const dx = bx - ax;
  const dy = by - ay;
  const ts = [];
  if (dx) ts.push((x0 - ax) / dx, (x1 - ax) / dx);
  if (dy) ts.push((y0 - ay) / dy, (y1 - ay) / dy);
  const inside = ts
    .map((t) => [ax + t * dx, ay + t * dy, t])
    .filter(([x, y]) => x >= x0 - 1e-9 && x <= x1 + 1e-9 && y >= y0 - 1e-9 && y <= y1 + 1e-9)
    .sort((p, q) => p[2] - q[2]);
  if (inside.length < 2) return [[ax, ay], [bx, by]];
  return [inside[0].slice(0, 2), inside[inside.length - 1].slice(0, 2)];
}

function drawGeometry(root, { items }) {
  const pts = new Map(items.filter((it) => it.t === 'pt').map((it) => [it.n, it]));
  // the view: everything drawn, in centimetres, at least 12 × 8 cm
  const xs = [];
  const ys = [];
  for (const p of pts.values()) {
    xs.push(p.x);
    ys.push(p.y);
  }
  for (const it of items) {
    const c = (it.t === 'circle' || it.t === 'arc') && pts.get(it.c);
    if (c && it.t === 'circle') {
      xs.push(c.x - it.r, c.x + it.r);
      ys.push(c.y - it.r, c.y + it.r);
    }
  }
  if (!xs.length) xs.push(0, 12);
  if (!ys.length) ys.push(0, 8);
  let minX = Math.min(...xs) - 1.5;
  let maxX = Math.max(...xs) + 1.5;
  let minY = Math.min(...ys) - 1.5;
  let maxY = Math.max(...ys) + 1.5;
  if (maxX - minX < 12) [minX, maxX] = [(minX + maxX) / 2 - 6, (minX + maxX) / 2 + 6];
  if (maxY - minY < 8) [minY, maxY] = [(minY + maxY) / 2 - 4, (minY + maxY) / 2 + 4];
  const w = maxX - minX;
  const h = maxY - minY;
  // y grows upwards in the construction, downwards in SVG
  const Y = (y) => -y;
  root.setAttribute('viewBox', `${minX} ${-maxY} ${w} ${h}`);
  root.style.aspectRatio = `${w} / ${h}`;
  const fs = Math.max(0.42, Math.min(w, h) * 0.035);
  const sw = fs * 0.09;
  root.append(svg('rect', { x: minX, y: -maxY, width: w, height: h, fill: '#fffef8' }));
  const grid = svg('g', { stroke: '#dfe6f1', 'stroke-width': sw * 0.6 });
  for (let x = Math.ceil(minX); x <= maxX; x++) grid.append(svg('line', { x1: x, y1: -maxY, x2: x, y2: -minY }));
  for (let y = Math.ceil(minY); y <= maxY; y++) grid.append(svg('line', { x1: minX, y1: Y(y), x2: maxX, y2: Y(y) }));
  root.append(grid);
  // scale bar: 1 cm
  root.append(svg('line', { x1: minX + 0.5, y1: -minY - 0.5, x2: minX + 1.5, y2: -minY - 0.5, stroke: '#555', 'stroke-width': sw * 1.5 }));
  root.append(svg('text', { x: minX + 1.7, y: -minY - 0.35, 'font-size': fs * 0.8, fill: '#555', 'font-family': FONT }, '1 cm'));

  const far = Math.hypot(w, h) * 2;
  const label = (x, y, text, size = fs, anchor = 'start', color = '#111') =>
    svg('text', { x, y, 'font-size': size, 'text-anchor': anchor, 'font-weight': 700, fill: color, stroke: '#fff', 'stroke-width': size / 5, 'paint-order': 'stroke', 'font-family': FONT }, text);
  const line = (a, b, extra = {}) => svg('line', { x1: a.x, y1: Y(a.y), x2: b.x, y2: Y(b.y), stroke: INK, 'stroke-width': sw * 1.6, 'stroke-linecap': 'round', ...extra });

  for (const it of items) {
    if (it.t === 'seg') {
      const a = pts.get(it.a);
      const b = pts.get(it.b);
      if (!a || !b) continue;
      root.append(line(a, b));
      if (it.len != null) {
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        root.append(label(mx + ((a.y - b.y) / d) * fs * 1.2, Y(my + ((b.x - a.x) / d) * fs * 1.2) + fs * 0.35, `${fmt(it.len)} cm`, fs * 0.85, 'middle', '#444'));
      }
    } else if (it.t === 'ray') {
      const a = pts.get(it.a);
      if (!a) continue;
      const end = { x: a.x + far * Math.cos(it.ang * RAD), y: a.y + far * Math.sin(it.ang * RAD) };
      root.append(line(a, end, { 'stroke-width': sw * 1.2, stroke: '#3d5a99' }));
      const lab = { x: a.x + Math.min(w, h) * 0.45 * Math.cos(it.ang * RAD), y: a.y + Math.min(w, h) * 0.45 * Math.sin(it.ang * RAD) };
      root.append(label(lab.x + fs * 0.3, Y(lab.y) - fs * 0.3, it.n.slice(1), fs * 0.9, 'start', '#3d5a99'));
      if (it.deg != null && it.ref) {
        const o = pts.get(it.ref[1]);
        const base = o ? Math.atan2(o.y - a.y, o.x - a.x) : 0;
        let delta = it.ang * RAD - base;
        while (delta > Math.PI) delta -= 2 * Math.PI;
        while (delta < -Math.PI) delta += 2 * Math.PI;
        const r = fs * 1.6;
        const p1 = { x: a.x + r * Math.cos(base), y: a.y + r * Math.sin(base) };
        const p2 = { x: a.x + r * Math.cos(base + delta), y: a.y + r * Math.sin(base + delta) };
        root.append(svg('path', { d: `M${p1.x},${Y(p1.y)} A${r},${r} 0 0 ${delta > 0 ? 0 : 1} ${p2.x},${Y(p2.y)}`, fill: 'none', stroke: '#b00020', 'stroke-width': sw }));
        const mid = base + delta / 2;
        root.append(label(a.x + r * 1.5 * Math.cos(mid), Y(a.y + r * 1.5 * Math.sin(mid)) + fs * 0.3, `${fmt(it.deg)}°`, fs * 0.8, 'middle', '#b00020'));
      }
    } else if (it.t === 'line') {
      const dx = Math.cos(it.ang * RAD) * far;
      const dy = Math.sin(it.ang * RAD) * far;
      root.append(line({ x: it.x - dx, y: it.y - dy }, { x: it.x + dx, y: it.y + dy }, { 'stroke-width': sw * 1.1, stroke: '#3d5a99', 'stroke-dasharray': `${fs * 0.6} ${fs * 0.3}` }));
    } else if (it.t === 'circle' || it.t === 'arc') {
      const c = pts.get(it.c);
      if (!c) continue;
      if (it.t === 'circle') {
        root.append(svg('circle', { cx: c.x, cy: Y(c.y), r: it.r, fill: 'none', stroke: INK, 'stroke-width': sw * 1.4 }));
        continue;
      }
      // an arc: drawn as short arcs through the points marked on it (as with a compass), else faintly in full
      const on = [...pts.values()].filter((p) => p !== c && Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - it.r) < 0.05);
      if (!on.length) {
        root.append(svg('circle', { cx: c.x, cy: Y(c.y), r: it.r, fill: 'none', stroke: '#7a8fbf', 'stroke-width': sw, 'stroke-dasharray': `${fs * 0.4} ${fs * 0.3}` }));
        continue;
      }
      for (const p of on) {
        const a0 = Math.atan2(p.y - c.y, p.x - c.x);
        const span = Math.min(0.45, 1.6 / it.r);
        const s = { x: c.x + it.r * Math.cos(a0 - span), y: c.y + it.r * Math.sin(a0 - span) };
        const e = { x: c.x + it.r * Math.cos(a0 + span), y: c.y + it.r * Math.sin(a0 + span) };
        root.append(svg('path', { d: `M${s.x},${Y(s.y)} A${it.r},${it.r} 0 0 0 ${e.x},${Y(e.y)}`, fill: 'none', stroke: '#3d5a99', 'stroke-width': sw * 1.1 }));
      }
    }
  }
  for (const p of pts.values()) {
    root.append(svg('circle', { cx: p.x, cy: Y(p.y), r: fs * 0.16, fill: '#111' }));
    root.append(label(p.x + fs * 0.3, Y(p.y) - fs * 0.35, p.n));
  }
}

/** Draw the sheet in `text` into `container`; returns false when the text has no sheet. */
export function renderSheet(container, text, { title = 'Graph or geometry sheet' } = {}) {
  const sheet = parseSheet(text);
  if (!sheet) {
    container.replaceChildren();
    return false;
  }
  const root = svg('svg', { class: 'sheet-svg', role: 'img', 'aria-label': `${title}: ${sheet.items.length} drawn` });
  if (sheet.kind === 'graph') drawGraph(root, sheet);
  else drawGeometry(root, sheet);
  const wrap = document.createElement('div');
  wrap.className = 'figure-wrap sheet-wrap';
  wrap.append(root);
  container.replaceChildren(wrap);
  return true;
}
