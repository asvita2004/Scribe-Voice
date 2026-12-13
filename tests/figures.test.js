// Maths mode, the voice grid (maps and diagrams), and pictures found in uploaded papers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { mathify, speakMaths, isMathsSubject } from '../public/js/maths.js';
import { figureCommand, parseFigure, parsePlace, describePlace } from '../public/js/grid.js';
import { pdfTextWithFigures, attachFigures } from '../server/services/paperFigures.js';
import { parsePaper } from '../server/services/paperParser.js';
import { extractPaperText } from '../server/services/paperImport.js';

// ---------------------------------------------------------------- maths

test('maths: spoken operators become symbols; ordinary words stay exactly as spoken', () => {
  const cases = [
    ['two x square plus five into three equals twenty', '2x² + 5 × 3 = 20'],
    ['x plas 2 equals 7', 'x + 2 = 7'], // fuzzy spelling
    ['12 devided by 4 equals 3', '12 ÷ 4 = 3'],
    ['3 by 4 plus 1 by 4 equals 1', '3/4 + 1/4 = 1'],
    ['square root of 49 equals 7', '√49 = 7'],
    ['open bracket a plus b close bracket square', '(a + b)²'],
    ['area equals pi r square', 'area = π r²'],
    ['3 point 5 times 2 equals 7', '3.5 × 2 = 7'],
    ['2 to the power 10 equals 1024', '2¹⁰ = 1024'],
    ['twenty five minus seven equals eighteen', '25 − 7 = 18'],
    ['y equals minus 3 x plus 2', 'y = −3x + 2'],
    ['x is greater than or equal to 5', 'x ≥ 5'],
    ['angle equals 90 degrees', 'angle = 90°'],
    ['5 கூட்டல் 3 சமம் 8', '5 + 3 = 8'],
    ['7 गुणा 6 बराबर 42', '7 × 6 = 42'],
    ['I went into the room by bus', 'I went into the room by bus'],
    ['The square has 4 sides', 'The square has 4 sides'],
  ];
  for (const [said, written] of cases) assert.equal(mathify(said).text, written, said);
});

test('maths: read back speaks symbols as words; Maths papers switch it on', () => {
  assert.equal(speakMaths('2x² + 5 × 3 = 20'), '2 x squared plus 5 times 3 equals 20');
  assert.equal(speakMaths('√49 ÷ 7'), 'square root of 49 divided by 7');
  assert.equal(speakMaths('3/4'), '3 over 4');
  assert.ok(isMathsSubject('Mathematics') && isMathsSubject('Maths') && isMathsSubject('கணிதம்') && isMathsSubject('गणित'));
  assert.equal(isMathsSubject('Science'), false);
});

// ---------------------------------------------------------------- grid

test('grid: places on the chess-style grid, including the 9 spots of a square', () => {
  const d7 = parsePlace('D7');
  assert.equal(describePlace(d7.x, d7.y), 'D7');
  const right = parsePlace('right side of D7');
  assert.ok(right.x > d7.x && right.y === d7.y);
  assert.equal(describePlace(right.x, right.y), 'D7 right');
  assert.equal(describePlace(...Object.values(parsePlace('top left corner of b2'))), 'B2 top left');
  assert.equal(describePlace(...Object.values(parsePlace('dee seven'))), 'D7');
  assert.equal(parsePlace('the kitchen'), null);
});

test('grid: map by voice – mark, little moves, move, remove, read; other commands pass through', () => {
  let text = '';
  let last = null;
  const run = (phrase) => {
    const r = figureCommand(text, phrase, { mode: 'map', last });
    if (r) ({ text, last } = r);
    return r;
  };
  assert.match(run('mark Chennai at right side of D7').say, /Chennai placed at D7 right/);
  const before = parseFigure(text).items[0];
  assert.match(run('little up').say, /Chennai moved up/);
  const after = parseFigure(text).items[0];
  assert.ok(after.y < before.y && after.x === before.x, 'moved up a little');
  run('mark Delhi at C2');
  assert.match(run('move Chennai to E7').say, /E7/);
  assert.match(run('more left').say, /Chennai moved left/, 'little moves act on the last mark');
  assert.match(run('read my marks').say, /2 marked\. Chennai at .*Delhi at C2/);
  assert.match(run('remove Delhi').say, /Delhi removed/);
  assert.equal(parseFigure(text).items.length, 1);
  // ordinary commands are not figure commands
  for (const p of ['next question', 'delete last word', 'read my answer', 'start', 'submit']) assert.equal(figureCommand(text, p, { mode: 'map' }), null, p);
  // the answer is readable text with exact positions; written words are kept
  assert.match(text, /^📍 Chennai — E7 \S* ?⟨[\d.]+, [\d.]+⟩$/u);
  const mixed = `Rivers flow east.\n${text}`;
  assert.equal(parseFigure(mixed).other, 'Rivers flow east.');
  assert.ok(figureCommand(mixed, 'mark Pune at B6', { mode: 'map' }).text.startsWith('Rivers flow east.\n📍 Chennai'));
});

test('grid: diagram by voice – parts, connections, lines, arrows, shapes, labels', () => {
  let text = '';
  for (const p of ['add battery at B2', 'put a bulb at F2', 'connect battery to bulb', 'draw arrow from A1 to C1', 'draw circle at D4 big', 'label C3 nucleus', 'label cell wall at E5']) {
    const r = figureCommand(text, p, { mode: 'draw' });
    assert.ok(r, p);
    text = r.text;
  }
  const items = parseFigure(text).items;
  assert.deepEqual(items.map((i) => i.t), ['part', 'part', 'line', 'arrow', 'shape', 'label', 'label']);
  assert.equal(items[4].s, 1.5, 'big circle keeps its size after saving');
  assert.equal(items[2].x, items[0].x, 'the line starts at the battery');
  assert.equal(items[2].x2, items[1].x, 'and ends at the bulb');
  assert.deepEqual(items.slice(5).map((i) => i.name), ['nucleus', 'cell wall']);
});

// ---------------------------------------------------------------- pictures in uploaded papers

/** A one-page PDF: question 1, a picture under it, then questions 2 and 3. */
function pdfWithPicture() {
  const w = 4;
  const h = 3;
  const rgb = Buffer.alloc(w * h * 3, 0);
  for (let i = 0; i < w * h; i++) rgb.set([200, 30 + i * 10, 40], i * 3);
  const img = zlib.deflateSync(rgb);
  const content = [
    'BT /F1 14 Tf 72 720 Td (1. Look at the map below and mark the river.) Tj ET',
    'q 200 0 0 150 72 540 cm /Im1 Do Q',
    'BT /F1 14 Tf 72 500 Td (2. Name the largest planet in the solar system.) Tj ET',
    'BT /F1 14 Tf 72 470 Td (3. What is the boiling point of water at sea level?) Tj ET',
  ].join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> /XObject << /Im1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    null, // image (binary stream)
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
  ];
  const parts = [Buffer.from('%PDF-1.4\n')];
  const offsets = [];
  let len = parts[0].length;
  objs.forEach((o, i) => {
    offsets.push(len);
    const body =
      o === null
        ? Buffer.concat([Buffer.from(`${i + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${img.length} >>\nstream\n`), img, Buffer.from('\nendstream\nendobj\n')])
        : Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`);
    parts.push(body);
    len += body.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return Buffer.concat(parts);
}

test('pictures in a PDF are found and put with the question just above them', async () => {
  const pdf = pdfWithPicture();
  const { text, figures } = await pdfTextWithFigures(pdf);
  assert.equal(figures.length, 1);
  assert.match(figures[0], /^data:image\/png;base64,/);
  const parsed = attachFigures(parsePaper(text, { keep: 'en' }), figures);
  assert.equal(parsed.questions.length, 3);
  assert.equal(parsed.questions[0].figure, figures[0], 'the map belongs to question 1');
  assert.equal(parsed.questions[0].text, 'Look at the map below and mark the river.', 'no marker left in the text');
  assert.equal(parsed.questions[1].figure, undefined);
  assert.equal(parsed.figuresAttached, 1);
  // through the normal upload path too
  const out = await extractPaperText(pdf, { name: 'paper.pdf', mime: 'application/pdf', language: 'en-IN' });
  assert.equal(out.figures.length, 1);
});

test('maths safety net: only a word the list does not know triggers it; the guard keeps every number and letter', async () => {
  const { needsHelp, mathsGuard } = await import('../public/js/maths.js');
  assert.equal(needsHelp(mathify('5 multiplication 3 equals 15').text), true);
  assert.equal(needsHelp(mathify('x plus 2 equals 7').text), false);
  assert.equal(needsHelp(mathify('I went into the room').text), false);
  assert.equal(mathsGuard('5 multiplication 3 equals 15', '5 × 3 = 15'), '5 × 3 = 15');
  assert.equal(mathsGuard('5 multiplication 3 equals 15', '5 × 3 = 16'), null, 'a changed number');
  assert.equal(mathsGuard('5 multiplication 3 equals 15', '5 × 3 = 15, so x = 5'), null, 'added content');
  assert.equal(mathsGuard('a multiplication b', 'a × c'), null, 'a changed letter');
  assert.equal(mathsGuard('five multiplication three', '5 × 3'), '5 × 3', 'number words written as digits');
});

test('pictures in a Word file are found and put with the question just above them', async () => {
  const fs = await import('node:fs');
  const buf = fs.readFileSync(new URL('./fixtures/paper-with-map.docx', import.meta.url));
  const out = await extractPaperText(buf, { name: 'paper.docx', mime: '', language: 'en-IN' });
  assert.equal(out.figures.length, 1);
  const parsed = attachFigures(parsePaper(out.text, { keep: 'en' }), out.figures);
  assert.deepEqual(parsed.questions.map((q) => Boolean(q.figure)), [true, false, false]);
  assert.equal(parsed.questions[0].text, 'Look at the map below and mark the river.');
});

test('"Read pages as images" sends even a readable PDF to OCR', async () => {
  const pdf = pdfWithPicture();
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const body = url.endsWith('/parse') ? { job_id: 'j1' } : url.endsWith('/status') ? { status: 'completed' }
      : { documents: [{ pages: [{ page_num: 1, blocks: [{ reading_order: 1, text: '1. भारत की राजधानी क्या है ?' }] }] }] };
    return { ok: true, status: 200, json: async () => body };
  };
  const normal = await extractPaperText(pdf, { name: 'p.pdf', mime: 'application/pdf', language: 'en-IN', apiKey: 'k', fetchImpl });
  assert.equal(normal.method, 'pdf-text');
  assert.equal(calls.length, 0, 'a readable PDF does not use OCR by itself');
  const forced = await extractPaperText(pdf, { name: 'p.pdf', mime: 'application/pdf', language: 'en-IN', apiKey: 'k', fetchImpl, forceOcr: true });
  assert.equal(forced.method, 'ocr');
  assert.match(forced.text, /भारत/);
});

test('maths: algebra identities as students say them ("a plus b whole square equal to a square plus b square")', () => {
  const cases = [
    ['a plus b whole square equal to a square plus b square', '(a + b)² = a² + b²'],
    ['a plus b whole square equals a square plus b square plus 2 a b', '(a + b)² = a² + b² + 2ab'],
    ['A plus B the whole square is equal to A square plus B square plus 2AB', '(A + B)² = A² + B² + 2AB'],
    ['a+b whole square = a square + b square', '(a+b)² = a² + b²'],
    ['open bracket a plus b close bracket square', '(a + b)²'],
    ['bracket a plus b whole square', '(a + b)²'],
    ['a minus b whole cube equals a cube minus 3 a square b plus 3 a b square minus b cube', '(a − b)³ = a³ − 3a²b + 3ab² − b³'],
    ['x plus 1 whole square', '(x + 1)²'],
    ['a squared plus b squared', 'a² + b²'],
    ['a into b', 'a × b'],
    ['a by b', 'a/b'],
    ['so a plus b whole square equals 25', 'so (a + b)² = 25'],
    ['two x square plus five into three equals twenty', '2x² + 5 × 3 = 20'],
  ];
  for (const [said, written] of cases) assert.equal(mathify(said).text, written, said);
  // "a" stays a word in sentences
  for (const s of ['draw a square', 'a cube has 6 faces', 'this is a square number', 'I have a pen and 2 apples', 'take a b c triangle']) {
    assert.equal(mathify(s).text, s, s);
  }
});
