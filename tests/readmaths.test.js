// Question papers read aloud: maths and science notation as spoken words (real TN Class 10 questions).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { speakQuestion, hasNotation } from '../public/js/readmaths.js';

const cases = [
  ['If (x-6) is the H.C.F of x²-2x-24 and x²-kx-6, then the value of k is :', 'If (x minus 6) is the H.C.F of x squared minus 2 x minus 24 and x squared minus kx minus 6, then the value of k is'],
  ['7x - 3y + 4 = 0', '7 x minus 3 y plus 4 equals 0'],
  ['joining the points (0, 0) and (-8, 8) is :', 'joining the points (0, 0) and (minus 8, 8) is'],
  ['-1', 'minus 1'],
  ['1/3', '1 over 3'],
  ['4/3 π', '4 over 3 pi'],
  ['√(3):1', 'square root of 3 is to 1'],
  ['45°', '45 degrees'],
  ['60 π cm²', '60 pi square centimetres'],
  ['The volume (in cm³) of the greatest sphere', 'The volume (in cubic centimetres) of the greatest sphere'],
  ['mⁿ', 'm to the power n,'],
  ['2ᵐⁿ − 1', '2 to the power m n, minus 1'],
  ['0 ≤r < b', '0 less than or equal to r less than b'],
  ['If 6 times of 6ᵗʰ term of an A.P. is equal to 7 times the 7ᵗʰ term', 'If 6 times of 6th term of an A.P. is equal to 7 times the 7th term'],
  ['{2, 3, 5, 7, 11}', 'the set 2, 3, 5, 7, 11,'],
  ['P(A) + P(Ā) = 1', 'P of A, plus P of A bar, equals 1'],
  ['10 notes of ₹ 2000', '10 notes of rupees 2000'],
  ['Let f : A →B be a function defined by f(x) = x/2 -1', 'Let f from A to B be a function defined by f of x, equals x over 2 minus 1'],
  ['Represent f by (i) set of ordered pairs (ii) a table', 'Represent f by part 1, set of ordered pairs part 2, a table'],
  ['(a) Draw a triangle ABC of base BC=8 cm, ∠A=60° OR (b) Take a point', 'part A, Draw a triangle ABC of base BC equals 8 cm, angle A equals 60 degrees OR part B, Take a point'],
  ['A bus is travelling at 50 km/hr.', 'A bus is travelling at 50 kilometres per hour.'],
  ['H₂O and CO₂', 'H 2 O and C O 2'],
  ['C₂H₅OH + 3O₂ → 2CO₂ + 3H₂O', 'C 2 H 5 O H plus 3 O 2 gives 2 C O 2 plus 3 H 2 O'],
  ['Its [OH⁻] concentration is', 'Its [O H minus] concentration is'],
  ['1 × 10⁻¹¹ M', '1 times 10 to the power minus 11, M'],
  ['observed to be 30^○.', 'observed to be 30 degrees.'],
  ['(sin³A + cos³A)/(sinA + cosA)', '(sin cubed A plus cos cubed A) over (sin A plus cos A)'],
  ['x³/(x−y)', 'x cubed over (x minus y)'],
  ['A = (row 1: 2, 1; row 2: 1, 3)', 'A equals (row 1: 2, 1; row 2: 1, 3)'],
  ['(AB)ᵀ = BᵀAᵀ', '(AB) transpose equals B transpose A transpose'],
  ['Aᵀ and A⁻¹', 'A transpose and A inverse'],
  ['a₁ + a₂ + ⋯ + aₙ', 'a 1 plus a 2 plus, and so on, plus a n'],
  ['Fill in the blank: The SI unit of force is ______.', 'Fill in the blank: The SI unit of force is blank.'],
];

test('maths and science notation is read as words', () => {
  for (const [input, spoken] of cases) assert.equal(speakQuestion(input), spoken, input);
});

test('ordinary sentences are not changed', () => {
  for (const s of [
    'Draw the distance - time graph',
    'the x-axis and the y-intercept',
    'a well-known result in a long-term study',
    'What is photosynthesis? Explain with an example.',
    'COVID-19 spread quickly.',
    'Name the parts of a flower.',
    'பூவின் பாகங்களைக் குறிப்பிடுக.',
  ]) assert.equal(speakQuestion(s), s, s);
  assert.equal(speakQuestion('In 2019-20 there were floods.'), 'In 2019 to 20 there were floods.');
});

test('every question and option in the saved Maths and Science papers reads without leftover symbols', () => {
  for (const f of ['tn-maths-class10-english.json', 'tn-science-class10-english.json']) {
    const paper = JSON.parse(fs.readFileSync(new URL(`../server/saved-papers/${f}`, import.meta.url), 'utf8'));
    for (const q of paper.questions) {
      for (const t of [q.text, ...(q.options || [])]) {
        const s = speakQuestion(t);
        assert.doesNotMatch(s, /[²³⁰-⁹ⁿᵐˣᵀ⁻₀-₉=+×÷√π°∠{}₹≤≥→∩]/u, `${f}: ${t}\n→ ${s}`);
      }
    }
  }
  assert.ok(hasNotation('x² + 1'));
  assert.ok(!hasNotation('Name the parts of a flower.'));
});
