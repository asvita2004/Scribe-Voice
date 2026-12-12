// Saying the exam code out loud (start page, last step of the student tour).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSpokenCode, spellCode } from '../public/js/spokencode.js';

test('spoken codes: letters, number words, whole word, phonetic alphabet', () => {
  assert.equal(parseSpokenCode('Q N seven J K two'), 'QN7JK2');
  assert.equal(parseSpokenCode('7EFPCZ'), '7EFPCZ');
  assert.equal(parseSpokenCode('7 e f p c z'), '7EFPCZ');
  assert.equal(parseSpokenCode('my code is k 7 m 2 q x'), 'K7M2QX');
  assert.equal(parseSpokenCode('kilo seven mike two quebec x-ray'), 'K7M2QX');
  assert.equal(parseSpokenCode('bee see dee double you eight nine'), 'BCDW89');
  assert.equal(parseSpokenCode('double a b c d e'), 'AABCDE');
  assert.equal(parseSpokenCode('QN7 JK2'), 'QN7JK2');
});

test('not a code: wrong length, letters codes never use, ordinary words', () => {
  assert.equal(parseSpokenCode('Q N seven'), null);
  assert.equal(parseSpokenCode('I L O 1 0 A'), null); // I, L, O, 1 and 0 are never in a code
  assert.equal(parseSpokenCode('hello there how are you'), null);
  assert.equal(parseSpokenCode('next please'), null);
  assert.equal(parseSpokenCode(''), null);
});

test('read back one character at a time', () => {
  assert.equal(spellCode('QN7JK2'), 'Q, N, 7, J, K, 2');
});
