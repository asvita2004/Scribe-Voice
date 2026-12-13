// Built-in World / India maps opened by voice, the spoken guide, and "point at D7" + "name it Chennai".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BASE_MAPS, baseMapOf, setBaseMap, withoutBaseMap, mapCommand, mapGuide, mapMessage, GUIDE_LANGS } from '../public/js/basemaps.js';
import { figureCommand, parseFigure } from '../public/js/grid.js';

test('map commands: open, close, help', () => {
  for (const p of ['world map', 'Hey world map', 'open world map', 'Open the World Map.', 'show me the world map', 'map of the world']) {
    assert.deepEqual(mapCommand(p.replace(/^hey /i, '')), { action: 'open', map: 'world' }, p);
  }
  for (const p of ['india map', 'India map', 'open india map', 'open the Indian map', 'give me india map please', 'map of India', 'switch to india map']) {
    assert.deepEqual(mapCommand(p), { action: 'open', map: 'india' }, p);
  }
  for (const p of ['close map', 'close the map', 'hide map', 'remove the india map']) assert.deepEqual(mapCommand(p), { action: 'close' }, p);
  for (const p of ['map help', 'how to use the map', 'help with the map', 'map commands']) assert.deepEqual(mapCommand(p), { action: 'help' }, p);
  for (const p of ['next question', 'mark Chennai at D7', 'the map shows rivers', 'remove Chennai', 'help']) assert.equal(mapCommand(p), null, p);
});

test('the chosen map is one line in the answer; marks and written words are kept', () => {
  let text = setBaseMap('Delhi is the capital.', 'india');
  assert.equal(text, '🗺 India map\nDelhi is the capital.');
  assert.equal(baseMapOf(text), 'india');
  text = figureCommand(text, 'mark Delhi at C3').text;
  assert.equal(baseMapOf(text), 'india');
  assert.equal(parseFigure(text).items[0].name, 'Delhi');
  text = setBaseMap(text, 'world'); // switching keeps one map line
  assert.equal(text.match(/🗺/gu).length, 1);
  assert.equal(baseMapOf(text), 'world');
  assert.ok(!withoutBaseMap(text).includes('🗺'));
  assert.equal(baseMapOf('no map here'), null);
  assert.equal(setBaseMap('', 'world'), '🗺 World map');
});

test('the guide is in the student’s language with the commands in English', () => {
  assert.deepEqual(GUIDE_LANGS.sort(), ['bn', 'en', 'hi', 'mr', 'ta', 'te']);
  for (const lang of ['en-IN', 'ta-IN', 'hi-IN', 'bn-IN', 'te-IN', 'mr-IN']) {
    const g = mapGuide(lang, 'india').join(' ');
    for (const cmd of ['Hey, mark Chennai at D7', 'Hey, point at D7', 'Hey, name it Chennai', 'Hey, little right', 'Hey, move Chennai to E7', 'Hey, close map']) {
      assert.ok(g.includes(cmd), `${lang}: ${cmd}`);
    }
    assert.ok(!g.includes('{map}'));
    for (const k of ['closed', 'noMap', 'hasPicture']) assert.ok(mapMessage(lang, k));
  }
  assert.match(mapGuide('ta-IN', 'world')[0], /உலக வரைபடம்/u);
  assert.match(mapGuide('hi-IN', 'india')[0], /भारत का नक्शा/u);
  assert.match(mapGuide('en-IN', 'world')[0], /^The World map is open/);
  assert.equal(mapGuide('kn-IN')[0], mapGuide('en-IN')[0]); // no Kannada guide yet: English
});

test('the map files exist and are small outline SVGs', () => {
  for (const m of Object.values(BASE_MAPS)) {
    const svg = fs.readFileSync(new URL(`../public${m.url}`, import.meta.url), 'utf8');
    assert.match(svg, /^<svg [^>]*viewBox="0 0 \d+ \d+"/);
    assert.ok(svg.length < 150_000, `${m.url} is ${svg.length} bytes`);
    assert.ok(!/<text\b/.test(svg), 'no place names on the map');
  }
});

test('"point at D7" makes an unnamed mark, "name it Chennai" names it', () => {
  let r = figureCommand('', 'point at D7');
  assert.equal(parseFigure(r.text).items[0].name, 'Point 1');
  assert.match(r.say, /Point 1 at D7/);
  r = figureCommand(r.text, 'name it chennai', { last: r.last });
  assert.equal(parseFigure(r.text).items[0].name, 'Chennai');
  r = figureCommand(r.text, 'point at top right of C3', { last: r.last });
  r = figureCommand(r.text, 'point at B2', { last: r.last });
  assert.deepEqual(parseFigure(r.text).items.map((i) => i.name), ['Chennai', 'Point 1', 'Point 2']);
  r = figureCommand(r.text, 'call it new delhi', { last: r.last });
  assert.deepEqual(parseFigure(r.text).items.map((i) => i.name), ['Chennai', 'Point 1', 'New Delhi']);
  r = figureCommand(r.text, 'rename point 1 to Mumbai', { last: r.last });
  assert.deepEqual(parseFigure(r.text).items.map((i) => i.name), ['Chennai', 'Mumbai', 'New Delhi']);
  r = figureCommand(r.text, 'little right', { last: r.last });
  assert.match(r.say, /Mumbai moved right/);
  assert.match(figureCommand('', 'name it Delhi').say, /Nothing is marked yet/);
  // "mark Chennai at D7" still names the pin directly
  assert.equal(parseFigure(figureCommand('', 'mark Chennai at D7').text).items[0].name, 'Chennai');
});
