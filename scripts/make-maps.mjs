// Builds the built-in outline maps (World, India) as small SVG files from Natural Earth (public domain),
// India point-of-view boundaries. No place names: students find and mark the places themselves.
// Data: https://www.naturalearthdata.com (Admin 0 countries, 10m, "ind" point of view) – public domain.
// Usage: node scripts/make-maps.mjs <ne_10m_admin_0_countries_ind.geojson> public/maps
import fs from 'node:fs';
import path from 'node:path';

const [src, outDir] = process.argv.slice(2);
const geo = JSON.parse(fs.readFileSync(src, 'utf8'));

// Douglas–Peucker simplification (in output pixels).
function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    let best = -1;
    let far = 0;
    for (let i = a + 1; i < b; i++) {
      // A closed ring starts and ends at the same point: measure from that point instead of a line.
      const d = len ? Math.abs(dy * (pts[i][0] - ax) - dx * (pts[i][1] - ay)) / len : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
      if (d > far) {
        far = d;
        best = i;
      }
    }
    if (far > tol && best > 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function rings(feature) {
  const g = feature.geometry;
  if (!g) return [];
  if (g.type === 'Polygon') return g.coordinates;
  if (g.type === 'MultiPolygon') return g.coordinates.flat();
  return [];
}

function makeMap({ name, lon0, lon1, lat0, lat1, width, tol, style, minArea }) {
  const kx = Math.cos((((lat0 + lat1) / 2) * Math.PI) / 180);
  const scale = width / ((lon1 - lon0) * kx);
  const height = Math.round((lat1 - lat0) * scale);
  const P = ([lon, lat]) => [(lon - lon0) * kx * scale, (lat1 - lat) * scale];
  const out = [];
  for (const f of geo.features) {
    const iso = f.properties.ADM0_A3 || f.properties.ISO_A3 || '';
    const cls = style(iso, f.properties);
    if (!cls) continue;
    let d = '';
    for (const ring of rings(f)) {
      const xy = ring.map(P);
      const xs = xy.map((p) => p[0]);
      const ys = xy.map((p) => p[1]);
      if (Math.max(...xs) < 0 || Math.min(...xs) > width || Math.max(...ys) < 0 || Math.min(...ys) > height) continue;
      if ((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) < minArea) continue; // tiny islands
      const s = simplify(xy, tol);
      if (s.length < 3) continue;
      d += 'M' + s.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L') + 'Z';
    }
    if (d) out.push(`<path class="${cls}" d="${d}"/>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
<title>${name}</title>
<style>.sea{fill:#dcecf7}.land{fill:#f4f1e8;stroke:#6b6b6b;stroke-width:0.6;stroke-linejoin:round}.main{fill:#fffdf6;stroke:#222;stroke-width:1.4;stroke-linejoin:round}.near{fill:#ecebe6;stroke:#9a9a9a;stroke-width:0.6;stroke-linejoin:round}</style>
<rect class="sea" width="${width}" height="${height}"/>
${out.join('\n')}
</svg>
`;
  return { svg, width, height };
}

fs.mkdirSync(outDir, { recursive: true });
const world = makeMap({
  name: 'World map (outline)',
  lon0: -170, lon1: 190, lat0: -58, lat1: 84,
  width: 1200, tol: 0.9, minArea: 6,
  style: (iso) => (iso === 'ATA' ? null : 'land'),
});
// The world map is wider than 180°: draw the far east (Russia's tip, Fiji…) again on the right.
fs.writeFileSync(path.join(outDir, 'world.svg'), world.svg);
const india = makeMap({
  name: 'India map (outline)',
  lon0: 66, lon1: 99, lat0: 5.5, lat1: 37.8,
  width: 1000, tol: 0.7, minArea: 2,
  style: (iso) => (iso === 'IND' ? 'main' : 'near'),
});
fs.writeFileSync(path.join(outDir, 'india.svg'), india.svg);
for (const f of ['world.svg', 'india.svg']) console.log(f, fs.statSync(path.join(outDir, f)).size, 'bytes');
console.log('world', world.width, 'x', world.height, ' india', india.width, 'x', india.height);
