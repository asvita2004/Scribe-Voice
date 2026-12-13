// Pictures inside an uploaded question paper (maps, diagrams, photos), found automatically.
//   • PDF: every embedded picture, with where it sits on the page (pdf.js). It belongs to the question whose
//     text is just above it, so a marker "⟦🖼n⟧" is added to the end of that text line; the paper parser
//     carries it into the right question, and attachFigures() turns it into the question's picture.
//   • Word (.docx): pictures in the order they appear in the document.
// Scanned papers (the whole page is one picture) are skipped – the teacher adds those pictures by hand.
// The teacher always checks: every picture shows in the paper editor with "Remove picture".
import zlib from 'node:zlib';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

const MAX_FIGURES = 30;
const MAX_SIDE = 1400; // pixels; bigger pictures are scaled down
const MAX_DATA_URL = 1_900_000;
const MIN_SIDE_PT = 40; // smaller than this on the page: a logo, bullet or line, not a figure
export const MARKER_RE = /\s*⟦🖼(\d+)⟧/gu;
export const marker = (n) => ` ⟦🖼${n}⟧`;

// ---------------------------------------------------------------- PNG (no extra dependency)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** RGBA / RGB / grey pixels → PNG data URL (scaled down to MAX_SIDE). */
export function pngDataUrl({ width, height, channels, pixels }) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const raw = Buffer.alloc((w * channels + 1) * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(height - 1, Math.floor(y / scale));
    const row = y * (w * channels + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const sx = Math.min(width - 1, Math.floor(x / scale));
      const src = (sy * width + sx) * channels;
      for (let c = 0; c < channels; c++) raw[row + 1 + x * channels + c] = pixels[src + c];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = channels === 4 ? 6 : channels === 3 ? 2 : 0; // RGBA / RGB / grey
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

/** pdf.js image object → { width, height, channels, pixels } (or null if it cannot be read). */
function pixelsOf(img) {
  if (!img?.data || !img.width || !img.height) return null;
  const { width, height, data } = img;
  if (img.kind === 3) return { width, height, channels: 4, pixels: data };
  if (img.kind === 2) return { width, height, channels: 3, pixels: data };
  if (img.kind === 1) {
    // 1 bit per pixel, rows padded to whole bytes
    const rowBytes = Math.ceil(width / 8);
    const pixels = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) pixels[y * width + x] = (data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
    }
    return { width, height, channels: 1, pixels };
  }
  return null;
}

const mul = (a, b) => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];

function objOf(page, id) {
  return new Promise((resolve) => {
    const objs = id.startsWith('g_') ? page.commonObjs : page.objs;
    const timer = setTimeout(() => resolve(null), 4000);
    try {
      objs.get(id, (v) => {
        clearTimeout(timer);
        resolve(v);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/**
 * Text lines (with their height on the page) and pictures of every page of a PDF.
 * @returns {{ pages: { lines: {y:number,text:string}[], images: {top:number, dataUrl:string}[] }[] }}
 */
export async function readPdfLayout(buffer) {
  const task = getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false, isOffscreenCanvasSupported: false });
  const doc = await task.promise;
  const pages = [];
  let count = 0;
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const [vx0, vy0, vx1, vy1] = page.view;
      const pageArea = Math.abs((vx1 - vx0) * (vy1 - vy0));
      // text lines, as pdfText() builds them
      const content = await page.getTextContent();
      const lines = [];
      let line = '';
      let lineY = null;
      let lastY = null;
      for (const item of content.items) {
        const y = item.transform?.[5];
        if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 3 && line.trim()) {
          lines.push({ y: lineY, text: line });
          line = '';
          lineY = null;
        }
        if (lineY === null && y !== undefined) lineY = y;
        line += item.str;
        if (item.hasEOL) {
          lines.push({ y: lineY ?? lastY ?? 0, text: line });
          line = '';
          lineY = null;
        }
        if (y !== undefined) lastY = y;
      }
      if (line.trim()) lines.push({ y: lineY ?? 0, text: line });

      // pictures, with the transform in force when each is painted
      const images = [];
      if (count < MAX_FIGURES) {
        const ops = await page.getOperatorList();
        let ctm = [1, 0, 0, 1, 0, 0];
        const stack = [];
        for (let i = 0; i < ops.fnArray.length && count < MAX_FIGURES; i++) {
          const fn = ops.fnArray[i];
          const args = ops.argsArray[i];
          if (fn === OPS.save) stack.push(ctm);
          else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
          else if (fn === OPS.transform) ctm = mul(ctm, args);
          else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
            const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => [ctm[0] * u + ctm[2] * v + ctm[4], ctm[1] * u + ctm[3] * v + ctm[5]]);
            const xs = corners.map((c) => c[0]);
            const ys = corners.map((c) => c[1]);
            const w = Math.max(...xs) - Math.min(...xs);
            const h = Math.max(...ys) - Math.min(...ys);
            if (w < MIN_SIDE_PT || h < MIN_SIDE_PT) continue; // logos, bullets, rules
            if (w * h > pageArea * 0.8) continue; // a scanned page or a background, not a figure
            const img = fn === OPS.paintInlineImageXObject ? args[0] : await objOf(page, args[0]);
            const px = pixelsOf(img);
            if (!px) continue;
            const dataUrl = pngDataUrl(px);
            if (dataUrl.length > MAX_DATA_URL) continue;
            images.push({ top: Math.max(...ys), dataUrl });
            count++;
          }
        }
      }
      pages.push({ lines, images });
      page.cleanup();
    }
  } finally {
    await task.destroy().catch(() => {});
  }
  return { pages };
}

/**
 * Text of the PDF with a marker after the line just above each picture, and the pictures.
 * @returns {{ text: string, figures: string[] }}
 */
export async function pdfTextWithFigures(buffer) {
  const { pages } = await readPdfLayout(buffer);
  const figures = [];
  const all = []; // every line, in reading order, so a picture at the top of a page joins the previous page's text
  for (const pg of pages) {
    const start = all.length;
    for (const l of pg.lines) all.push({ ...l });
    for (const img of pg.images.sort((a, b) => b.top - a.top)) {
      // the last line on this page that is above the picture's top edge
      let at = -1;
      for (let i = start; i < all.length; i++) if (all[i].y >= img.top - 2) at = i;
      if (at < 0) at = start - 1; // nothing above it on this page: the question continues from the page before
      if (at < 0) continue; // a picture before any text (letterhead, logo)
      all[at].text += marker(figures.length);
      figures.push(img.dataUrl);
    }
    if (pg.lines.length || all.length) all.push({ y: 0, text: '' }); // page break
  }
  return { text: all.map((l) => l.text).join('\n'), figures };
}

const decode = (s) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

/**
 * Word file → text with a marker after the paragraph above each picture, and the pictures.
 * Returns null when the document has no pictures (the plain text reader is used then).
 */
export async function docxTextWithFigures(buffer, mammoth) {
  const figures = [];
  const { value: html } = await mammoth.convertToHtml(
    { buffer },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        const type = image.contentType || '';
        if (!/^image\/(png|jpeg|webp)$/.test(type) || figures.length >= MAX_FIGURES) return { src: '' };
        const b64 = await image.read('base64');
        const url = `data:${type};base64,${b64}`;
        if (url.length > MAX_DATA_URL) return { src: '' };
        figures.push(url);
        return { src: `#fig${figures.length - 1}` };
      }),
    },
  );
  if (!figures.length) return null;
  const lines = [];
  for (const block of html.split(/<\/(?:p|h[1-6]|li|tr)>/i)) {
    const parts = block.split(/(<img[^>]*>)/i);
    for (const part of parts) {
      const m = /<img[^>]*src="#fig(\d+)"/i.exec(part);
      if (m) {
        // attach the picture to the text just above it
        let k = lines.length - 1;
        while (k >= 0 && !lines[k].trim()) k--;
        if (k >= 0) lines[k] += marker(Number(m[1]));
        continue;
      }
      const text = decode(part.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''));
      for (const l of text.split('\n')) if (l.trim()) lines.push(l);
    }
  }
  return { text: lines.join('\n'), figures };
}

/** Move each marker in the parsed questions into the question's picture. */
export function attachFigures(parsed, figures) {
  if (!figures?.length) return { ...parsed, figuresFound: 0, figuresAttached: 0 };
  const used = new Set();
  const strip = (s) => (s == null ? s : s.replace(MARKER_RE, '').trim());
  const questions = parsed.questions.map((q) => {
    const found = [...[q.text, ...(q.options || [])].join(' ').matchAll(MARKER_RE)].map((m) => Number(m[1])).filter((n) => figures[n]);
    const out = { ...q, text: strip(q.text), options: q.options ? q.options.map(strip) : q.options };
    if (found.length) {
      out.figure = figures[found[0]];
      found.forEach((n) => used.add(n));
    }
    return out;
  });
  return { ...parsed, questions, figuresFound: figures.length, figuresAttached: used.size };
}
