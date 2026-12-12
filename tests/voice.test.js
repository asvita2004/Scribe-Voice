// Unit tests for the command engine, language packs and answer editor (the parts of the voice pipeline
// that do not need a browser). Real microphone / TTS behaviour must be tested in Chrome – see README.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CommandParser, compilePack, parseNumber, normalize, format } from '../public/js/commands.js';
import { appendDictation, deleteLastWord, deleteLastSentence, lastSentence, newParagraph, addFullStop, replaceWords, AnswerBuffer } from '../public/js/editor.js';
import { resolveProfile } from '../public/js/profiles.js';
import { LANGUAGES, scriptRuns } from '../public/js/languages.js';
import en from '../public/js/lang/en.js';
import ta from '../public/js/lang/ta.js';
import hi from '../public/js/lang/hi.js';
import bn from '../public/js/lang/bn.js';
import te from '../public/js/lang/te.js';
import mr from '../public/js/lang/mr.js';

const EN = compilePack(en);
const PACKS = { ta: compilePack(ta), hi: compilePack(hi), bn: compilePack(bn), te: compilePack(te), mr: compilePack(mr) };
const enP = new CommandParser([EN]);
const parser = (code) => new CommandParser([PACKS[code], EN]);
const taP = parser('ta');
const hiP = parser('hi');

test('six languages, each with a complete pack', () => {
  assert.deepEqual(LANGUAGES.map((l) => l.code), ['en-IN', 'ta-IN', 'hi-IN', 'bn-IN', 'te-IN', 'mr-IN']);
  const uiKeys = Object.keys(en.ui);
  const msgKeys = Object.keys(en.messages);
  for (const [code, pack] of Object.entries({ ta, hi, bn, te, mr })) {
    for (const k of uiKeys) assert.ok(pack.ui[k], `${code}: ui.${k} missing`);
    for (const k of msgKeys) assert.ok(pack.messages[k], `${code}: messages.${k} missing`);
    // Spoken guidance tells students to use English commands.
    assert.match(pack.messages.howTo, /Hey, next question/, `${code}: howTo mentions English commands`);
    // Placeholders survive translation.
    for (const k of msgKeys) {
      const want = (en.messages[k].match(/\{\w+\}/g) || []).sort().join();
      const got = (pack.messages[k].match(/\{\w+\}/g) || []).sort().join();
      assert.equal(got, want, `${code}: placeholders in messages.${k}`);
    }
  }
});

test('split: dictation before the wake word, command after', () => {
  assert.deepEqual(enP.split('plants make their own food'), { dictation: 'plants make their own food', commands: [], wakeOnly: false });
  assert.deepEqual(enP.split('plants make food Hey, new paragraph'), { dictation: 'plants make food', commands: ['new paragraph'], wakeOnly: false });
  assert.deepEqual(enP.split('Hey next question'), { dictation: '', commands: ['next question'], wakeOnly: false });
  assert.deepEqual(enP.split('hey'), { dictation: '', commands: [], wakeOnly: true });
  assert.deepEqual(enP.split('Hey read my answer hey time left').commands, ['read my answer', 'time left']);
  // Words that merely contain or resemble the wake word must NOT trigger it.
  assert.equal(enP.split('they said the heyday of rome').commands.length, 0);
  assert.equal(enP.split('cows eat hay in winter').commands.length, 0);
  assert.equal(enP.split('cows eat hay in winter').dictation, 'cows eat hay in winter');
});

test('"Hey" in every script', () => {
  assert.deepEqual(taP.split('ஒளிச்சேர்க்கை முக்கியம் ஹே நெக்ஸ்ட் க்வெஸ்டின்').commands, ['நெக்ஸ்ட் க்வெஸ்டின்']);
  assert.equal(taP.split('ஒளிச்சேர்க்கை முக்கியம் ஹே நெக்ஸ்ட் க்வெஸ்டின்').dictation, 'ஒளிச்சேர்க்கை முக்கியம்');
  assert.deepEqual(hiP.split('हे स्टॉप').commands, ['स्टॉप']);
  assert.deepEqual(parser('bn').split('হে স্টপ').commands, ['স্টপ']);
  assert.deepEqual(parser('te').split('హే స్టాప్').commands, ['స్టాప్']);
  // "है" (is) must never be taken as the wake word.
  assert.equal(hiP.split('पानी जीवन के लिए ज़रूरी है').commands.length, 0);
  // Latin "Hey" works in every language.
  assert.deepEqual(taP.split('Hey next question').commands, ['next question']);
});

test('English commands', () => {
  const p = (s) => enP.parse(s);
  assert.deepEqual(p('next question'), { action: 'nextQuestion', args: {}, pack: 'en' });
  assert.equal(p('Previous question.').action, 'prevQuestion');
  assert.deepEqual(p('read question two').args, { number: 2 });
  assert.deepEqual(p('read question 3').args, { number: 3 });
  assert.deepEqual(p('go to question number four').args, { number: 4 });
  assert.equal(p('read question').action, 'readQuestion');
  assert.equal(p('delete last word').action, 'deleteLastWord');
  assert.equal(p('delete the last sentence').action, 'deleteLastSentence');
  const r = p('replace Delhi with Mumbai');
  assert.equal(r.action, 'replace');
  assert.equal(r.args.old, 'delhi');
  assert.equal(r.args.new, 'mumbai');
  assert.equal(p('new paragraph').action, 'newParagraph');
  assert.equal(p('read my answer').action, 'readAnswer');
  assert.equal(p('read last line').action, 'readLastLine');
  assert.equal(p('how much time is left?').action, 'timeLeft');
  assert.equal(p('help').action, 'help');
  assert.equal(p('submit').action, 'submit');
  assert.equal(p('yes').action, 'confirm');
  assert.equal(p('undo').action, 'undo');
  assert.equal(p('list commands').action, 'listCommands');
  assert.equal(p('full screen').action, 'fullscreen');
  assert.equal(p('go full screen').action, 'fullscreen');
  assert.equal(p('fullscreen').action, 'fullscreen');
  assert.equal(p('full stop').action, 'fullStop'); // not confused with full screen
  assert.equal(p('make me a sandwich'), null);
  assert.equal(p('hindi'), null); // no language switching by voice: language is set by the helper
  assert.equal(p('read question banana'), null);
});

test('English commands work in every language (Latin script)', () => {
  for (const code of Object.keys(PACKS)) {
    const p = parser(code);
    assert.equal(p.parse('next question').action, 'nextQuestion', code);
    assert.equal(p.parse('stop').action, 'stopDictation', code);
    assert.equal(p.parse('read my answer').action, 'readAnswer', code);
  }
});

test('English commands as written in each script by that language\'s recogniser', () => {
  const cases = {
    ta: { 'ஸ்டார்ட்': 'startDictation', 'ஸ்டாப்': 'stopDictation', 'நெக்ஸ்ட் க்வெஸ்டின்': 'nextQuestion', 'டிலீட் லாஸ்ட் வேர்ட்': 'deleteLastWord', 'ரீட் மை ஆன்சர்': 'readAnswer', 'ஹெல்ப்': 'help', 'சப்மிட்': 'submit' },
    hi: { 'स्टार्ट': 'startDictation', 'स्टॉप': 'stopDictation', 'नेक्स्ट क्वेश्चन': 'nextQuestion', 'डिलीट लास्ट वर्ड': 'deleteLastWord', 'रीड माय आंसर': 'readAnswer', 'हेल्प': 'help', 'सबमिट': 'submit' },
    bn: { 'স্টার্ট': 'startDictation', 'স্টপ': 'stopDictation', 'নেক্সট কোয়েশ্চেন': 'nextQuestion', 'ডিলিট লাস্ট ওয়ার্ড': 'deleteLastWord', 'রিড মাই অ্যান্সার': 'readAnswer', 'হেল্প': 'help', 'সাবমিট': 'submit' },
    te: { 'స్టార్ట్': 'startDictation', 'స్టాప్': 'stopDictation', 'నెక్స్ట్ క్వశ్చన్': 'nextQuestion', 'డిలీట్ లాస్ట్ వర్డ్': 'deleteLastWord', 'రీడ్ మై ఆన్సర్': 'readAnswer', 'హెల్ప్': 'help', 'సబ్మిట్': 'submit' },
    mr: { 'स्टार्ट': 'startDictation', 'स्टॉप': 'stopDictation', 'नेक्स्ट क्वेश्चन': 'nextQuestion', 'हेल्प': 'help' },
  };
  for (const [code, map] of Object.entries(cases)) {
    const p = parser(code);
    for (const [phrase, action] of Object.entries(map)) assert.equal(p.parse(phrase)?.action, action, `${code}: ${phrase}`);
  }
  assert.deepEqual(taP.parse('ரீட் க்வெஸ்டின் டூ').args, { number: 2 });
  assert.deepEqual(hiP.parse('रीड क्वेश्चन थ्री').args, { number: 3 });
  // Ordinary words in the student's language are not commands.
  assert.equal(taP.parse('தாவரங்கள் உணவு தயாரிக்கின்றன'), null);
  assert.equal(hiP.parse('पौधे भोजन बनाते हैं'), null);
});

test('parsePrefix: command followed by more speech', () => {
  const r = enP.parsePrefix('start plants make food');
  assert.equal(r.cmd.action, 'startDictation');
  assert.equal(r.rest, 'plants make food');
  assert.equal(enP.parsePrefix('new paragraph roots absorb water').rest, 'roots absorb water');
  assert.equal(enP.parsePrefix('stop').rest, '');
  assert.equal(taP.parsePrefix('ஸ்டார்ட் தாவரங்கள் உணவு').cmd.action, 'startDictation');
  assert.equal(enP.parsePrefix('sing a song'), null);
});

test('numbers in many scripts', () => {
  const packs = [EN, ...Object.values(PACKS)];
  assert.equal(parseNumber('7', packs), 7);
  assert.equal(parseNumber('१२', packs), 12);
  assert.equal(parseNumber('௩', packs), 3);
  assert.equal(parseNumber('2nd', packs), 2);
  assert.equal(parseNumber('டூ', packs), 2);
  assert.equal(parseNumber('पाँच', packs), 5);
  assert.equal(parseNumber('xyz', packs), null);
});

test('scriptRuns: mixed-language text is split for reading with the right voice', () => {
  assert.deepEqual(
    scriptRuns('தலைநகரம் Delhi ஆகும்', ['ta-IN']).map((r) => [r.lang, r.text.trim()]),
    [['ta-IN', 'தலைநகரம்'], ['en-IN', 'Delhi'], ['ta-IN', 'ஆகும்']],
  );
  // Devanagari: the student's own language wins (Marathi), otherwise Hindi.
  assert.equal(scriptRuns('हे पाणी आहे', ['mr-IN'])[0].lang, 'mr-IN');
  assert.equal(scriptRuns('यह पानी है', ['ta-IN'])[0].lang, 'hi-IN');
  assert.deepEqual(scriptRuns('এটি জল', ['bn-IN']).map((r) => r.lang), ['bn-IN']);
  assert.deepEqual(scriptRuns('ఇది నీరు', ['te-IN']).map((r) => r.lang), ['te-IN']);
  // Numbers and punctuation only: read in the fallback language.
  assert.deepEqual(scriptRuns('12.', [], 'ta-IN'), [{ lang: 'ta-IN', text: '12.', offset: 0 }]);
  // Offsets point back into the original text (for word highlighting).
  const runs = scriptRuns('Hey, தமிழ்', ['ta-IN']);
  assert.equal('Hey, தமிழ்'.slice(runs[1].offset, runs[1].offset + 5), 'தமிழ்');
});

test('helpers', () => {
  assert.equal(normalize('  Read, my ANSWER! '), 'read my answer');
  assert.equal(format('Question {n} of {total}.', { n: 2, total: 4 }), 'Question 2 of 4.');
});

test('editor: dictation and deletion never invent words', () => {
  let r = appendDictation('', 'plants make food');
  assert.deepEqual(r, { text: 'plants make food', chunkStart: 0 });
  r = appendDictation(r.text, ' using sunlight ');
  assert.deepEqual(r, { text: 'plants make food using sunlight', chunkStart: 17 });
  assert.deepEqual(appendDictation('para one\n\n', 'two'), { text: 'para one\n\ntwo', chunkStart: 10 });

  assert.deepEqual(deleteLastWord('plants make food'), { text: 'plants make', removed: 'food' });
  assert.deepEqual(deleteLastWord('ஒளிச்சேர்க்கை என்பது '), { text: 'ஒளிச்சேர்க்கை', removed: 'என்பது' });
  assert.equal(deleteLastWord('   '), null);

  // Punctuated text: delete the last sentence.
  assert.equal(deleteLastSentence('First one. Second one.').text, 'First one.');
  assert.equal(deleteLastSentence('पहला वाक्य। दूसरा वाक्य।').text, 'पहला वाक्य।');
  // Unpunctuated dictation: the last dictated chunk is the last sentence.
  assert.equal(deleteLastSentence('plants make food using sunlight', 17).text, 'plants make food');
  assert.equal(deleteLastSentence('only one sentence').text, '');
  assert.equal(lastSentence('Para one.\n\nSecond para here'), 'Second para here');
  assert.equal(deleteLastSentence(''), null);

  assert.equal(newParagraph('hello'), 'hello\n\n');
  assert.equal(newParagraph('hello\n\n'), null);
  assert.equal(newParagraph(''), null);
  assert.equal(addFullStop('hello'), 'hello.');
  assert.equal(addFullStop('hello.'), null);
  assert.equal(addFullStop('नमस्ते', '।'), 'नमस्ते।');
});

test('editor: replace whole words only, any script', () => {
  assert.deepEqual(replaceWords('Delhi is the capital. delhi is big.', ['delhi'], 'Mumbai'), { text: 'Mumbai is the capital. Mumbai is big.', count: 2, matched: 'delhi' });
  // Does not touch partial matches.
  assert.equal(replaceWords('cathedral cat', ['cat'], 'dog').text, 'cathedral dog');
  assert.equal(replaceWords('தலைநகரம் டெல்லி ஆகும்', ['டெல்லி'], 'மும்பை').text, 'தலைநகரம் மும்பை ஆகும்');
  assert.equal(replaceWords('abc', ['xyz'], 'q').count, 0);
  assert.equal(replaceWords('a $1 b', ['b'], '$&').text, 'a $1 $&'); // no regex replacement patterns
});

test('answer buffer undo and chunk tracking', () => {
  const b = new AnswerBuffer('');
  let r = appendDictation(b.text, 'one two');
  b.apply(r.text, { chunkStart: r.chunkStart });
  r = appendDictation(b.text, 'three four');
  b.apply(r.text, { chunkStart: r.chunkStart });
  assert.equal(b.lastChunkStart, 8);
  b.apply(deleteLastSentence(b.text, b.lastChunkStart).text);
  assert.equal(b.text, 'one two');
  assert.ok(b.undo());
  assert.equal(b.text, 'one two three four');
  assert.ok(b.undo());
  assert.ok(b.undo());
  assert.equal(b.text, '');
  assert.equal(b.undo(), false);
  assert.equal(b.apply('', {}), false);
});

test('profiles merge for students with more than one condition', () => {
  const v = resolveProfile(['visual']);
  assert.equal(v.features.autoReadQuestion, true);
  assert.equal(v.features.handsFree, false);
  const vm = resolveProfile(['visual', 'motor'], { highContrast: true });
  assert.equal(vm.features.handsFree, true);
  assert.equal(vm.features.bigSpeakButton, true);
  assert.equal(vm.features.highContrast, true);
  assert.deepEqual(resolveProfile(['telepathy']).ids, []); // unknown profiles are ignored
  // Hearing: captions, screen flashes and typing. Intellectual: simple mode, slower reading.
  const hr = resolveProfile(['hearing']).features;
  assert.ok(hr.captions && hr.visualAlerts && hr.touchEditing);
  const sm = resolveProfile(['intellectual']).features;
  assert.ok(sm.simpleMode && sm.slowSpeech && sm.autoReadQuestion && sm.largeText);
  // Hearing + visual together: captions and high contrast both on.
  const hv = resolveProfile(['hearing', 'visual']).features;
  assert.ok(hv.captions && hv.highContrast && hv.autoReadQuestion);
  // Hearing + "Typing": answers are typed (chosen by the helper).
  assert.equal(resolveProfile(['hearing'], { typingFirst: true }).features.typingFirst, true);
  assert.equal(resolveProfile(['hearing']).features.typingFirst, false);
  assert.equal(resolveProfile(['motor'], { handsFree: false }).features.handsFree, false);
});
