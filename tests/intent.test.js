// Natural voice commands: the model picks an action; its words are used only if the student said them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIntentService, ACTIONS } from '../server/services/intent.js';

/** Fake Sarvam chat API that returns the given reply text. */
function fake(reply, calls = []) {
  return async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return Response.json({ choices: [{ message: { content: typeof reply === 'function' ? reply(JSON.parse(init.body)) : reply } }] });
  };
}

test('the model chooses from the app actions, with the command in context', async () => {
  const calls = [];
  const s = createIntentService({ apiKey: 'k', fetchImpl: fake('{"action":"startDictation","number":0,"old":"","new":"","dictation":""}', calls) });
  assert.deepEqual(await s.understand('start the exam', { beginning: true }), { action: 'startDictation' });
  const body = calls[0].body;
  assert.equal(body.messages[1].content, 'start the exam');
  assert.match(body.messages[0].content, /start screen/);
  assert.deepEqual(body.response_format.json_schema.schema.properties.action.enum, Object.keys(ACTIONS));
  assert.equal(body.temperature, 0);
});

test('question number is range-checked', async () => {
  const s = createIntentService({ apiKey: 'k', fetchImpl: fake('{"action":"readQuestion","number":5,"old":"","new":"","dictation":""}') });
  assert.deepEqual(await s.understand('take me to question five', { questionCount: 10 }), { action: 'readQuestion', number: 5 });
  assert.deepEqual(await s.understand('take me to question five', { questionCount: 3 }), { action: 'readQuestion' });
});

test('replace: words must be in what the student said – the model cannot invent answer text', async () => {
  const ok = createIntentService({ apiKey: 'k', fetchImpl: fake('{"action":"replace","number":0,"old":"Delhi","new":"Mumbai","dictation":""}') });
  assert.deepEqual(await ok.understand('please change Delhi to Mumbai'), { action: 'replace', old: 'Delhi', new: 'Mumbai' });
  const invented = createIntentService({ apiKey: 'k', fetchImpl: fake('{"action":"replace","number":0,"old":"Delhi","new":"New Delhi, the capital","dictation":""}') });
  assert.deepEqual(await invented.understand('please change Delhi to Mumbai'), { action: 'none' });
});

test('dictation after "start" is kept only if it was spoken', async () => {
  const s = createIntentService({ apiKey: 'k', fetchImpl: fake((b) => `{"action":"startDictation","number":0,"old":"","new":"","dictation":"${b.messages[1].content.includes('plants') ? 'plants make food' : 'improved answer text'}"}`) });
  assert.deepEqual(await s.understand('start plants make food'), { action: 'startDictation', dictation: 'plants make food' });
  assert.deepEqual(await s.understand('start the exam'), { action: 'startDictation' });
});

test('a cut-off reply is still understood; unknown actions become none', async () => {
  const cut = createIntentService({ apiKey: 'k', fetchImpl: fake('{\n  "action": "help"\n  \n  \n  ') });
  assert.deepEqual(await cut.understand('உதவி தேவை'), { action: 'help' });
  const bad = createIntentService({ apiKey: 'k', fetchImpl: fake('{"action":"deleteEverything"}') });
  assert.deepEqual(await bad.understand('delete everything'), { action: 'none' });
});

test('disabled without a key; service errors are reported as unavailable', async () => {
  await assert.rejects(createIntentService({ apiKey: '' }).understand('start'), (e) => e.status === 501);
  const down = createIntentService({ apiKey: 'k', fetchImpl: async () => new Response('{}', { status: 500 }) });
  await assert.rejects(down.understand('start the exam'), (e) => e.status === 503);
});

test('tour commands: next / back / skip from natural words; anything else is none', async () => {
  const calls = [];
  const s = createIntentService({ apiKey: 'k', fetchImpl: fake((b) => (b.messages[1].content.includes('please') ? '{"action":"next"}' : '{"action":"submit"}'), calls) });
  assert.deepEqual(await s.understandTour('next please'), { action: 'next' });
  assert.deepEqual(await s.understandTour('submit my exam'), { action: 'none' }, 'exam actions are not tour actions');
  assert.match(calls[0].body.messages[0].content, /tour/);
  await assert.rejects(createIntentService({ apiKey: '' }).understandTour('next'), (e) => e.status === 501);
});
