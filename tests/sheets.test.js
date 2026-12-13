// Graph sheet and geometry sheet by voice: the real TN Class 10 questions (Q43, Q44) done command by command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSheet, serializeSheet, openSheet, withoutSheet, sheetCommand, sheetVoiceCommand, sheetGuide, sheetMessage, SHEET_GUIDE_LANGS, normalizeSheetPhrase, wordsToNumbers } from '../public/js/sheets.js';

/** Run spoken commands one after another; every one must be understood. */
function run(text, commands) {
  const said = [];
  for (const c of commands) {
    const r = sheetCommand(text, c);
    assert.ok(r, `not understood: "${c}"`);
    text = r.text;
    said.push(r.say);
  }
  return { text, said, sheet: parseSheet(text) };
}
const pt = (sheet, n) => sheet.items.find((it) => it.t === 'pt' && it.n === n);
const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angle = (a, v, c) => {
  let x = Math.abs(Math.atan2(a.y - v.y, a.x - v.x) - Math.atan2(c.y - v.y, c.x - v.x)) * (180 / Math.PI);
  if (x > 180) x = 360 - x;
  return x;
};
const near = (a, b, tol = 0.05) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);

test('spoken numbers and names', () => {
  assert.equal(wordsToNumbers('minus two point five'), '-2.5');
  assert.equal(wordsToNumbers('twenty five'), '25');
  assert.equal(wordsToNumbers('two and a half'), '2.5');
  assert.equal(wordsToNumbers('one hundred and fifty'), '100 and 50'); // "and" between: two numbers, as spoken in a list
  assert.equal(wordsToNumbers('plot zero twenty'), 'plot 0 20');
  assert.equal(normalizeSheetPhrase('Draw line B.C. = 8 centimetres'), 'draw line b c = 8 cm');
  assert.equal(normalizeSheetPhrase('circle centre oh radius four cm'), 'circle centre o radius 4 cm');
  assert.equal(normalizeSheetPhrase('Plot (0, 20), (1, 12)'), 'plot 0 20 1 12');
  assert.equal(normalizeSheetPhrase('plot minus 2 comma 5'), 'plot -2 5');
  assert.equal(normalizeSheetPhrase('angle 60° at B'), 'angle 60 deg at b');
});

test('open, close and help by voice; written working is kept', () => {
  assert.deepEqual(sheetVoiceCommand('graph sheet'), { action: 'open', sheet: 'graph' });
  assert.deepEqual(sheetVoiceCommand('Open graph paper'), { action: 'open', sheet: 'graph' });
  assert.deepEqual(sheetVoiceCommand('geometry box'), { action: 'open', sheet: 'geometry' });
  assert.deepEqual(sheetVoiceCommand('construction sheet'), { action: 'open', sheet: 'geometry' });
  assert.deepEqual(sheetVoiceCommand('close graph'), { action: 'close' });
  assert.deepEqual(sheetVoiceCommand('close the geometry sheet'), { action: 'close' });
  assert.deepEqual(sheetVoiceCommand('geometry help'), { action: 'help' });
  assert.equal(sheetVoiceCommand('next question'), null);
  assert.equal(sheetCommand('just words', 'plot 1 2'), null, 'no sheet open: not a sheet command');

  let text = openSheet('Table of values: x 0 1 2', 'graph');
  assert.equal(parseSheet(text).kind, 'graph');
  text = sheetCommand(text, 'plot 1 2').text;
  assert.equal(parseSheet(text).other, 'Table of values: x 0 1 2');
  assert.equal(withoutSheet(text), 'Table of values: x 0 1 2');
  // switching sheets keeps the words, not the drawing
  const g = openSheet(text, 'geometry');
  assert.equal(parseSheet(g).kind, 'geometry');
  assert.equal(parseSheet(g).items.length, 0);
  assert.equal(parseSheet(g).other, 'Table of values: x 0 1 2');
});

test('Q44(a) graph of x² − 9x + 20: the student plots the table and joins with a smooth curve', () => {
  const { sheet, said } = run(openSheet('', 'graph'), [
    'x axis from 0 to 8',
    'y axis from minus 2 to 20',
    'plot 0 comma 20, 1 comma 12, 2 comma 6',
    'plot 3, 2',
    'plot four comma zero',
    'plot 5 0 and 6 2 and 7 6',
    'join the points with a smooth curve',
    'draw line y = 0',
  ]);
  const ptsXY = sheet.items.filter((it) => it.t === 'pt').map((p) => [p.x, p.y]);
  assert.deepEqual(ptsXY, [[0, 20], [1, 12], [2, 6], [3, 2], [4, 0], [5, 0], [6, 2], [7, 6]]);
  const curve = sheet.items.find((it) => it.t === 'curve');
  assert.equal(curve.smooth, true);
  assert.equal(curve.pts.length, 8);
  assert.deepEqual(sheet.axes, { x0: 0, x1: 8, y0: -2, y1: 20 }, 'the student’s axes are kept');
  assert.match(said[2], /Plotted 0, 20; 1, 12; 2, 6/);
  // the app never solves: there is no command that plots an equation
  assert.equal(sheetCommand(openSheet('', 'graph'), 'plot y = x squared - 9 x + 20'), null);
});

test('Q44(b) distance–time graph: straight line, read off with x = 1.5', () => {
  const { sheet } = run(openSheet('', 'graph'), [
    'plot 1 50 2 100 3 150 4 200',
    'join with straight lines',
    'draw line x = 1.5',
    'plot point A at 1.5 75',
  ]);
  assert.equal(sheet.items.find((it) => it.t === 'curve').smooth, false);
  assert.deepEqual(sheet.items.find((it) => it.t === 'vline'), { t: 'vline', v: 1.5 });
  assert.deepEqual(pt(sheet, 'A'), { t: 'pt', n: 'A', x: 1.5, y: 75 });
  // mistakes: remove last, remove a point
  const r = sheetCommand(sheetCommand(serializeText(sheet), 'remove last').text, 'remove point 4 200');
  const after = parseSheet(r.text);
  assert.ok(!pt(after, 'A'));
  assert.equal(after.items.filter((it) => it.t === 'pt').length, 3);
});
const serializeText = (s) => serializeSheet(s);

test('Q43(a) triangle: BC = 8 cm, ∠A = 60°, bisector of ∠A meets BC at D with BD = 6 cm', () => {
  const { sheet, said } = run(openSheet('Steps of construction:', 'geometry'), [
    'draw line BC 8 cm',
    'angle 60 degrees at B below',
    'perpendicular to BX at B',
    'perpendicular bisector of BC',
    'mark point O where the perpendicular meets the perpendicular bisector',
    'circle centre O radius OB',
    'mark point D on BC at 6 cm',
    'mark point M where the perpendicular bisector meets the circle below',
    'extend MD to meet the circle at A',
    'join AB and AC',
  ]);
  const [A, B, C, D] = ['A', 'B', 'C', 'D'].map((n) => pt(sheet, n));
  near(d(B, C), 8);
  near(d(B, D), 6);
  near(angle(B, A, C), 60, 0.2);
  near(angle(B, A, D), angle(D, A, C), 0.2); // AD bisects angle A
  assert.ok(A.y > B.y, 'A is above BC');
  assert.match(sheetCommand(serializeText(sheet), 'measure angle BAC').say, /Angle BAC is 60 degrees/);
  assert.match(sheetCommand(serializeText(sheet), 'measure BD').say, /BD is 6 centimetres/);
  assert.match(said[1], /ray BX/);
  assert.equal(sheet.other, 'Steps of construction:');
});

test('Q43(b) tangents from a point 11 cm from the centre of a circle of radius 4 cm', () => {
  const { sheet } = run(openSheet('', 'geometry'), [
    'draw a circle with centre O and radius 4 cm',
    'draw line OP 11 cm',
    'mark the midpoint of OP as M',
    'draw circle centre M radius MO',
    'mark points A and B where the circles meet',
    'join PA and PB',
  ]);
  const [O, P, A, B] = ['O', 'P', 'A', 'B'].map((n) => pt(sheet, n));
  near(d(O, P), 11);
  near(d(O, A), 4);
  near(d(O, B), 4);
  near(angle(O, A, P), 90, 0.2); // PA is a tangent
  near(d(P, A), Math.sqrt(105), 0.05);
  assert.match(sheetCommand(serializeText(sheet), 'measure PA').say, /PA is 10\.2 centimetres/);
});

test('compass arcs: triangle with three sides (SSS), arcs meet above', () => {
  const { sheet } = run(openSheet('', 'geometry'), [
    'draw line AB 6 cm',
    'arc centre A radius 5 cm',
    'arc from B radius 4 cm',
    'the arcs meet at C',
    'join AC and BC',
  ]);
  const [A, B, C] = ['A', 'B', 'C'].map((n) => pt(sheet, n));
  near(d(A, C), 5);
  near(d(B, C), 4);
  assert.ok(C.y > A.y);
  // too short: they do not meet
  const r = sheetCommand(run(openSheet('', 'geometry'), ['draw line AB 10 cm', 'arc centre A radius 3 cm', 'arc centre B radius 3 cm']).text, 'mark point C where the arcs meet');
  assert.match(r.say, /do not meet/);
});

test('angle bisector and "remove last"; unknown phrases fall through to ordinary commands', () => {
  const { sheet } = run(openSheet('', 'geometry'), ['draw line BA 5 cm', 'angle 70 degrees at B', 'bisect angle B']);
  const bis = sheet.items.find((it) => it.t === 'ray' && it.bis);
  near(bis.ang, 35, 0.01);
  const t = serializeText(sheet);
  assert.equal(parseSheet(sheetCommand(t, 'remove last').text).items.length, sheet.items.length - 1);
  for (const p of ['delete last word', 'next question', 'read my answer', 'start']) assert.equal(sheetCommand(t, p), null, p);
});

test('the guide is in the student’s language with the commands in English', () => {
  assert.deepEqual([...SHEET_GUIDE_LANGS].sort(), ['bn', 'en', 'hi', 'mr', 'ta', 'te']);
  for (const lang of ['en-IN', 'ta-IN', 'hi-IN', 'bn-IN', 'te-IN', 'mr-IN']) {
    const g = sheetGuide(lang, 'graph').join(' ');
    for (const c of ['Hey, plot 2 comma 5', 'Hey, join the points with a smooth curve', 'Hey, close graph']) assert.ok(g.includes(c), `${lang} ${c}`);
    const geo = sheetGuide(lang, 'geometry').join(' ');
    for (const c of ['Hey, draw line BC 8 cm', 'Hey, angle 60 degrees at B', 'Hey, circle centre O radius 4 cm', 'Hey, mark point P where the arcs meet', 'Hey, close geometry']) assert.ok(geo.includes(c), `${lang} ${c}`);
    assert.ok(sheetMessage(lang, 'closed') && sheetMessage(lang, 'none'));
  }
});

test('graph: a straight line between two points said as numbers', () => {
  const lineOf = (text) => parseSheet(text).items.filter((it) => it.t === 'curve').at(-1);
  // the exact way a student said it; speech wrote "0,2" as "0.2"
  for (const phrase of [
    'join the straight line between 2,0 and 0.2',
    'join the straight line between 2 comma 0 and 0 comma 2',
    'Join 2, 0 and 0, 2.',
    'draw a line from (2, 0) to (0, 2)',
    'draw line joining two comma zero and zero comma two',
    'join 2 0 to 0 2 with a ruler',
    'connect (2,0) and (0,2)',
  ]) {
    const r = sheetCommand(openSheet('', 'graph'), phrase);
    assert.ok(r, `not understood: "${phrase}"`);
    const c = lineOf(r.text);
    assert.deepEqual(c && c.pts, [[2, 0], [0, 2]], phrase);
    assert.equal(c.smooth, false);
    assert.ok(!c.ext);
    assert.match(r.say, /Straight line from 2, 0 to 0, 2/);
    const dots = parseSheet(r.text).items.filter((it) => it.t === 'pt').map((p) => [p.x, p.y]);
    assert.deepEqual(dots, [[2, 0], [0, 2]], 'both points are marked');
  }
  // through: runs to the edges of the graph
  const t = sheetCommand(openSheet('', 'graph'), 'draw the line through 1 comma 1 and 2 comma 3');
  assert.equal(lineOf(t.text).ext, true);
  assert.match(t.say, /through 1, 1 and 2, 3/);
  assert.match(t.text, /straight line through \(1, 1\) and \(2, 3\)/);
  // points already plotted are not marked twice; plotting several points still plots
  const twice = run(openSheet('', 'graph'), ['plot 2 0', 'join 2 0 and 0 2']).sheet;
  assert.equal(twice.items.filter((it) => it.t === 'pt').length, 2);
  const plotted = run(openSheet('', 'graph'), ['plot 2 0 and 0 2']).sheet;
  assert.equal(plotted.items.filter((it) => it.t === 'curve').length, 0);
  // not enough numbers: asks again
  assert.match(sheetCommand(openSheet('', 'graph'), 'join 2 and 3').say, /Say both points/);
  // the other join commands still work
  run(openSheet('', 'graph'), ['plot 1 1 2 2', 'join the points with a smooth curve', 'join with straight lines']);
});
