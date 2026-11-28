import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNumber, wordsToNumbers } from '../src/numbers.js';

const cases = [
  // Every example from Section 6.4 of the spec
  ['do sau', 200],
  ['paanch sau pachaas', 550],
  ['dedh hazaar', 1500],
  ['dhai sau', 250],
  ['saade teen sau', 350],
  ['ek hazaar do sau', 1200],
  ['two hundred fifty', 250],
  ['1,200', 1200],
  // Extra coverage of the required vocabulary
  ['dedh sau', 150],
  ['sava do sau', 225],
  ['teen lakh', 300000],
  ['dedh lakh', 150000],
  ['do hazaar paanch sau', 2500],
  ['char sau assi', 480],
  ['chaar sau', 400],
  ['gyarah', 11],
  ['barah sau', 1200],
  ['pandrah', 15],
  ['sattar', 70],
  ['nabbe', 90],
  ['das hazaar', 10000],
  ['hajar', 1000],
  ['two hundred and fifty', 250],
  ['one thousand two hundred', 1200],
  ['twenty five', 25],
  ['five thousand', 5000],
  ['1,25,000', 125000],
  ['2 hazaar', 2000],
  ['850', 850],
];

for (const [input, expected] of cases) {
  test(`"${input}" = ${expected}`, () => {
    assert.equal(parseNumber(input), expected);
  });
}

test('number words are replaced inside a sentence', () => {
  assert.equal(wordsToNumbers('ramesh ne do sau ka doodh liya'), 'ramesh ne 200 ka doodh liya');
  assert.equal(wordsToNumbers('mohan ne dedh hazaar ka saaman liya'), 'mohan ne 1500 ka saaman liya');
});

test('ambiguous words alone are not numbers', () => {
  assert.equal(wordsToNumbers('ramesh ke khate mein 80 likh do'), 'ramesh ke khate mein 80 likh do');
  assert.equal(wordsToNumbers('mita do'), 'mita do');
  assert.equal(wordsToNumbers('so ramesh paid'), 'so ramesh paid');
  assert.equal(parseNumber('likh do'), null);
});

test('a digit after an ambiguous word stays separate', () => {
  assert.equal(wordsToNumbers('de do 200'), 'de do 200');
});

test('no number gives null', () => {
  assert.equal(parseNumber('ramesh ne atta liya'), null);
  assert.equal(parseNumber(''), null);
  assert.equal(parseNumber(undefined), null);
});
