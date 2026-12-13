// Reads an uploaded question paper and returns its text.
//   • Word (.docx) and text files: read directly.
//   • PDF with real text: read directly (pdf.js).
//   • Scanned PDF or photo (JPG/PNG): read with Sarvam Document AI (OCR, Tamil + English and other Indian
//     languages), only when SARVAM_API_KEY is set.
// The text then goes through paperParser.js. Nothing is reworded by AI: OCR only turns the image into text.
import mammoth from 'mammoth';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfTextWithFigures, docxTextWithFigures } from './paperFigures.js';

const MAX_OCR_PAGES = 20;

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export function fileKind(name = '', mime = '') {
  const ext = String(name).toLowerCase().split('.').pop();
  if (ext === 'docx') return 'docx';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (['png', 'jpg', 'jpeg', 'tif', 'tiff'].includes(ext) || /^image\//.test(mime)) return 'image';
  if (['txt', 'text', 'md'].includes(ext) || /^text\//.test(mime)) return 'text';
  if (ext === 'doc') throw fail(400, 'Old Word files (.doc) are not supported. In Word, use File → Save As → Word Document (.docx).');
  throw fail(400, 'Upload a Word (.docx), PDF, photo (JPG/PNG) or text file.');
}

async function pdfText(buffer) {
  const task = getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false });
  const doc = await task.promise;
  const numPages = doc.numPages;
  const pages = [];
  try {
  for (let p = 1; p <= numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let line = '';
    const lines = [];
    let lastY = null;
    for (const item of content.items) {
      const y = item.transform?.[5];
      if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 3 && line.trim()) {
        lines.push(line);
        line = '';
      }
      line += item.str;
      if (item.hasEOL) {
        lines.push(line);
        line = '';
      }
      if (y !== undefined) lastY = y;
    }
    if (line.trim()) lines.push(line);
    pages.push(lines.join('\n'));
  }
  } finally {
    await task.destroy().catch(() => {}); // pdf.js 6: the loading task closes the document
  }
  return { text: pages.join('\n'), pages: numPages };
}

/**
 * Text that a PDF "contains" can be garbage: scans with a bad OCR layer, or old non-Unicode Tamil fonts
 * (Bamini, TAM…) that come out as "~uSl~ LD!!)!l)JLD". Such text must be read from the page image instead.
 */
export function looksGarbled(text, language) {
  const letters = (text.match(/\p{L}/gu) || []).length;
  if (!letters) return true;
  const junk = (text.match(/[~@!{}|\\^`]|[A-Za-z][!)(@~]{1,}[A-Za-z]/g) || []).length;
  if (junk / letters > 0.02) return true;
  // Old (non-Unicode) Tamil/Hindi typing fonts, used by many board papers, hide the text as
  // accented Latin junk such as "£zöuõß£uõ®". Real English papers almost never have these.
  // (°, ², ½, µ, ×, ÷ and accented letters in names show up in real papers, so they are not counted.)
  const legacy = (text.match(/[¡-¯´¶-¸»¾¿ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞßãäåæðñõöøþÿŒœŠšŸƒ˜‰‹›]/gu) || []).length;
  if (legacy / letters > 0.08) return true;
  if (asciiLegacyShare(text) > 0.2) return true;
  // A Tamil (or other Indian-language) paper whose text has almost no characters of that script.
  const scripts = {
    'ta-IN': /[஀-௿]/gu, 'hi-IN': /[ऀ-ॿ]/gu, 'mr-IN': /[ऀ-ॿ]/gu, 'bn-IN': /[ঀ-৿]/gu, 'te-IN': /[ఀ-౿]/gu,
    'gu-IN': /[઀-૿]/gu, 'kn-IN': /[ಀ-೿]/gu, 'ml-IN': /[ഀ-ൿ]/gu, 'pa-IN': /[਀-੿]/gu, 'od-IN': /[଀-୿]/gu, 'or-IN': /[଀-୿]/gu,
  };
  if (scripts[language]) {
    const native = (text.match(scripts[language]) || []).length;
    if (native / letters < 0.05) return true;
  }
  return false;
}

/**
 * Old Hindi/Marathi/Bengali typing fonts (Kruti Dev, Bijoy…) hide the text as plain English letters:
 * "Hkkjr ,d fo'kky ns'k gS" is really "भारत एक विशाल देश है". English words almost always have a vowel,
 * no capital in the middle and no apostrophe inside; these junk words often break all three.
 * Returns the share of Latin words that look like such junk.
 */
const UNITS = new Set(['km', 'kg', 'cm', 'mm', 'ml', 'mg', 'hr', 'hrs', 'ph', 'mr', 'mrs', 'dr', 'st', 'sq', 'nd', 'rd', 'th', 'pvt', 'ltd', 'vs', 'pts', 'kw', 'kwh', 'hz', 'db']);
function asciiLegacyShare(text) {
  const words = text.match(/[A-Za-z][A-Za-z'_`]*[A-Za-z]/g) || [];
  let latin = 0;
  let odd = 0;
  for (const w of words) {
    if (!/[a-z]/.test(w)) continue; // ALL CAPS: acronyms like DNA, CPU
    latin += 1;
    if (UNITS.has(w.toLowerCase())) continue;
    if (/[a-z][A-Z]/.test(w) || /[A-Za-z]['_`][A-Za-z]/.test(w.replace(/'(s|t|re|ve|ll|d|m)$/i, '')) || !/[aeiouyAEIOUY]/.test(w)) odd += 1;
  }
  return latin >= 20 ? odd / latin : 0;
}

/** Sarvam Document AI: submit → poll → results (JSON blocks in reading order). */
async function ocr(buffer, { name, mime, language, apiKey, fetchImpl = fetch, pollMs = 2500, timeoutMs = 180000 }) {
  const headers = { 'api-subscription-key': apiKey };
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type: mime || 'application/octet-stream' }), name || 'paper');
  // English-mode uploads use 'indic' (mixed Indian language + English), so a bilingual paper's other half stays readable.
  fd.append('language', !language || language === 'en-IN' ? 'indic' : language);
  fd.append('output_format', 'md');
  const submit = await fetchImpl('https://api.sarvam.ai/doc-ai/v1/job/parse', { method: 'POST', headers, body: fd });
  const job = await submit.json().catch(() => ({}));
  if (!submit.ok || !job.job_id) {
    console.warn('[import] Sarvam Document AI submit failed:', submit.status, job?.error?.message || '');
    throw fail(503, 'The document reading service is not available right now. Try a Word file instead.');
  }
  const t0 = Date.now();
  let status;
  do {
    await new Promise((r) => setTimeout(r, pollMs));
    const s = await fetchImpl(`https://api.sarvam.ai/doc-ai/v1/job/${job.job_id}/status`, { headers });
    status = (await s.json().catch(() => ({}))).status;
    if (Date.now() - t0 > timeoutMs) throw fail(504, 'Reading the document took too long. Try fewer pages.');
  } while (status === 'pending' || status === 'running');
  if (!['completed', 'partially_completed'].includes(status)) {
    throw fail(422, 'The document could not be read. Make sure the scan is clear and straight.');
  }
  const res = await fetchImpl(`https://api.sarvam.ai/doc-ai/v1/job/${job.job_id}/results`, { headers });
  const data = await res.json().catch(() => ({}));
  const text = (data.documents || [])
    .flatMap((d) => (d.pages || []).sort((a, b) => a.page_num - b.page_num))
    .flatMap((p) => [...(p.blocks || [])].sort((a, b) => a.reading_order - b.reading_order).map((b) => b.text || ''))
    .join('\n');
  return { text, partial: status === 'partially_completed' };
}

/**
 * @returns {{ text: string, method: 'word'|'pdf-text'|'ocr'|'text', notes: string[], figures: string[] }}
 * figures: pictures found in the file; the text carries a marker where each one belongs (see paperFigures.js).
 */
export async function extractPaperText(buffer, { name, mime, language, apiKey, fetchImpl, forceOcr = false }) {
  if (!buffer?.length) throw fail(400, 'The file is empty.');
  const kind = fileKind(name, mime);
  const notes = [];
  if (kind === 'docx') {
    // Pictures (maps, diagrams) are taken from the file too; a document without pictures is read as before.
    const withFigures = await docxTextWithFigures(buffer, mammoth).catch((e) => {
      console.warn('[import] pictures in the Word file could not be read:', e?.message);
      return null;
    });
    const oldFont = 'This Word file seems to use an old (non-Unicode) font, so the text may be junk. Save it as PDF and upload that with "Read pages as images" ticked.';
    if (withFigures) {
      if (looksGarbled(withFigures.text, language)) notes.push(oldFont);
      return { text: withFigures.text, method: 'word', notes, figures: withFigures.figures };
    }
    const { value } = await mammoth.extractRawText({ buffer }).catch(() => {
      throw fail(400, 'This Word file could not be opened.');
    });
    if (looksGarbled(value, language)) notes.push(oldFont);
    return { text: value, method: 'word', notes };
  }
  if (kind === 'text') return { text: buffer.toString('utf8'), method: 'text', notes };

  if (kind === 'pdf') {
    let parsed = null;
    try {
      parsed = await pdfText(buffer);
    } catch (e) {
      console.warn('[import] pdf.js could not read the PDF:', e?.message);
      if (!apiKey) throw fail(400, 'This PDF could not be opened. Try saving it again, or upload the Word file.');
    }
    if (parsed) {
      const letters = (parsed.text.match(/\p{L}/gu) || []).length;
      if (!forceOcr && letters >= 40 * parsed.pages && !looksGarbled(parsed.text, language)) {
        // Pictures with their place on the page; if that fails, the text alone (as before).
        const withFigures = await pdfTextWithFigures(buffer).catch((e) => {
          console.warn('[import] pictures in the PDF could not be read:', e?.message);
          return null;
        });
        if (withFigures?.figures.length) return { text: withFigures.text, method: 'pdf-text', notes, figures: withFigures.figures };
        return { text: parsed.text, method: 'pdf-text', notes };
      }
    }
    // A scan, or a PDF whose text layer is garbage: read the page images instead.
    if (!apiKey) {
      throw fail(422, 'This PDF is a scan (or its text cannot be read), so it needs the document reading service. Upload the Word file, or set SARVAM_API_KEY.');
    }
    if (parsed && parsed.pages > MAX_OCR_PAGES) throw fail(400, `Scanned PDFs can have at most ${MAX_OCR_PAGES} pages. Split the file and upload each part.`);
    notes.push('The PDF is a scan (or its text was unreadable), so it was read with OCR. Check the questions carefully.');
  } else if (!apiKey) {
    throw fail(422, 'Photos of a paper need the document reading service (SARVAM_API_KEY). Upload a Word or PDF file instead.');
  } else {
    notes.push('The photo was read with OCR. Check the questions carefully.');
  }
  const out = await ocr(buffer, { name, mime: kind === 'pdf' ? 'application/pdf' : mime, language, apiKey, fetchImpl });
  if (out.partial) notes.push('Some pages could not be read.');
  return { text: out.text, method: 'ocr', notes };
}
