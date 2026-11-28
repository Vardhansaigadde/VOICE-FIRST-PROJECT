import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, normalize, transliterate, canonical, matchCustomer, extractPhone } from '../src/parser.js';

const CUSTOMERS = ['Ramesh', 'Sunita', 'Priya Sharma', 'Mohan'];
const p = (text) => parse(text, CUSTOMERS);

// Every row of the table in Section 11 of the spec
const table = [
  ['Ramesh ne 200 ka atta liya', { intent: 'add_credit', name: 'Ramesh', amount: 200, items: 'atta', lang: 'hi' }],
  ['Sunita ko 150 ka tel diya', { intent: 'add_credit', name: 'Sunita', amount: 150, items: 'tel' }],
  ['Ramesh 200 udhaar', { intent: 'add_credit', name: 'Ramesh', amount: 200 }],
  ['ramesh ne do sau ka doodh liya', { intent: 'add_credit', name: 'Ramesh', amount: 200, items: 'doodh' }],
  ['Mohan ne dedh hazaar ka saaman liya', { intent: 'add_credit', name: 'Mohan', amount: 1500 }],
  ['Ramesh ne 500 diye', { intent: 'payment', name: 'Ramesh', amount: 500 }],
  ['Ramesh paid 500', { intent: 'payment', name: 'Ramesh', amount: 500, lang: 'en' }],
  ['Sunita se 300 mile', { intent: 'payment', name: 'Sunita', amount: 300 }],
  ['Ramesh ka kitna baaki hai?', { intent: 'balance', name: 'Ramesh' }],
  ['Priya balance', { intent: 'balance', name: 'Priya Sharma' }],
  ['Rameshh ne 100 diye', { intent: 'payment', name: 'Ramesh' }],
  ['kul kitna baaki hai', { intent: 'total' }],
  ['naya customer Kavita number 98765 43210', { intent: 'add_customer', name: 'Kavita', phone: '9876543210' }],
  ['last entry cancel karo', { intent: 'undo' }],
  ['sabko reminder bhejo', { intent: 'reminders' }],
  ['Vikram ne 250 ka chawal liya', { intent: 'add_credit', name: 'Vikram', isNewName: true, needs: ['confirm_new_customer'] }],
  ['Ramesh ne atta liya', { intent: 'add_credit', name: 'Ramesh', needs: ['amount'] }],
  ['aaj mausam kaisa hai', { intent: 'unknown' }],
];

for (const [input, expected] of table) {
  test(`spec: "${input}"`, () => {
    const r = p(input);
    for (const [key, value] of Object.entries(expected)) {
      assert.deepEqual(r[key], value, `${key} for "${input}": got ${JSON.stringify(r)}`);
    }
  });
}

// Other trigger examples from Section 6.2
const more = [
  ['undo', 'undo'],
  ['galat ho gaya hatao', 'undo'],
  ['send reminders', 'reminders'],
  ['new customer Priya', 'add_customer'],
  ['total kitna hai', 'total'],
  ['Ramesh ka hisaab', 'balance'],
  ['Ramesh balance', 'balance'],
  ['Ramesh ne 300 jama kiye', 'payment'],
  ['Ramesh ke khate mein 80 likh do', 'add_credit'],
  ['Ramesh took 200 of atta', 'add_credit'],
  ['Ramesh bought rice for 120', 'add_credit'],
  ['Mohan ne udhaar chukaya 400', 'payment'],
];
for (const [input, intent] of more) {
  test(`intent: "${input}" -> ${intent}`, () => assert.equal(p(input).intent, intent));
}

test('diya/diye ambiguity: ko = credit, ne = payment', () => {
  assert.equal(p('Sunita ko 150 ka tel diya').intent, 'add_credit');
  assert.equal(p('Sunita ne 150 diye').intent, 'payment');
  assert.equal(p('Sunita ne 150 diya').intent, 'payment');
});

test('khate mein ... likh do gives amount and name', () => {
  const r = p('Ramesh ke khate mein 80 likh do');
  assert.equal(r.name, 'Ramesh');
  assert.equal(r.amount, 80);
});

test('items with several words keep the original words', () => {
  const r = p('Sunita ne 150 ki chini aur chai patti li');
  assert.equal(r.intent, 'add_credit');
  assert.equal(r.items, 'chini aur chai patti');
  assert.equal(r.amount, 150);
});

test('new customer phone with +91 prefix', () => {
  const r = p('new customer Kavita phone +91 98765 43210');
  assert.equal(r.name, 'Kavita');
  assert.equal(r.phone, '9876543210');
  assert.equal(r.isNewName, true);
});

test('phone numbers are not read as the amount', () => {
  const r = p('Ramesh 9876543210 ne 200 diye');
  assert.equal(r.amount, 200);
});

test('currency words and symbols are ignored', () => {
  assert.equal(p('Ramesh ne ₹500 diye').amount, 500);
  assert.equal(p('Ramesh ne 500 rupaye diye').amount, 500);
  assert.equal(p('Ramesh paid Rs. 1,200').amount, 1200);
});

test('two similar names asks which one', () => {
  const r = parse('Ramesh ne 100 diye', ['Ramesh Kumar', 'Ramesh Singh']);
  assert.deepEqual(r.needs, ['name']);
  assert.deepEqual(r.candidates.sort(), ['Ramesh Kumar', 'Ramesh Singh']);
  assert.equal(r.name, null);
});

test('full name beats a first-name match', () => {
  assert.equal(parse('Ramesh Kumar ne 100 diye', ['Ramesh Kumar', 'Ramesh Singh']).name, 'Ramesh Kumar');
  assert.equal(parse('Ramesh ne 100 diye', ['Ramesh', 'Ramesh Singh']).name, 'Ramesh');
});

test('spelling variants match', () => {
  assert.equal(canonical('Rameshh'), canonical('Ramesh'));
  assert.equal(canonical('Sunitaa'), canonical('Sunita'));
  assert.equal(matchCustomer(['mohun'], CUSTOMERS).name, 'Mohan');
  assert.equal(matchCustomer(['xyz'], CUSTOMERS).name, null);
});

test('stop words are not part of a new name', () => {
  const r = p('aaj Vikram bhai ne 250 diye');
  assert.equal(r.name, 'Vikram');
  assert.equal(r.isNewName, true);
});

test('missing name asks for the name', () => {
  assert.deepEqual(p('200 ka atta liya').needs, ['name']);
});

test('Devanagari input from hi-IN speech', () => {
  assert.equal(transliterate('रमेश'), 'ramesh');
  assert.equal(normalize('रमेश ने २०० का आटा लिया'), 'ramesh ne 200 ka aata liya');
  const r = p('रमेश ने २०० का आटा लिया');
  assert.equal(r.intent, 'add_credit');
  assert.equal(r.name, 'Ramesh');
  assert.equal(r.amount, 200);
  assert.equal(r.lang, 'hi');
  assert.equal(p('सुनीता ने दो सौ रुपये दिए').amount, 200);
  assert.equal(p('सुनीता ने दो सौ रुपये दिए').intent, 'payment');
  assert.equal(p('मोहन का कितना बाकी है').intent, 'balance');
  assert.equal(p('मोहन का कितना बाकी है').name, 'Mohan');
});

test('extractPhone handles spaced numbers', () => {
  assert.equal(extractPhone('kavita 98765 43210').phone, '9876543210');
  assert.equal(extractPhone('kavita 200').phone, null);
});

test('never throws on odd input', () => {
  for (const bad of [null, undefined, '', '   ', 42, {}, '???', 'ने ने ने']) {
    assert.doesNotThrow(() => parse(bad, CUSTOMERS));
    assert.ok(parse(bad, CUSTOMERS).intent);
  }
  assert.equal(parse('Ramesh ne 200 diye', null).intent, 'payment');
});
