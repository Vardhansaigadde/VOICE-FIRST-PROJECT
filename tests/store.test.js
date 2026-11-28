import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, demoDb, StoreError } from '../src/store.js';
import { handleCommand, yesNo } from '../src/commands.js';
import { buildReminders, formatINR, reminderMessage } from '../src/reminders.js';

let dir;
let store;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'udhaar-'));
  store = new Store(dir).load();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test('credit, payment and balance maths', () => {
  const { customer } = store.addCustomer({ name: 'Ramesh' });
  store.addEntry({ customerId: customer.id, type: 'credit', amount: 200 });
  store.addEntry({ customerId: customer.id, type: 'credit', amount: 150 });
  store.addEntry({ customerId: customer.id, type: 'payment', amount: 100 });
  assert.equal(store.balance(customer.id), 250);
  const s = store.state();
  assert.equal(s.total, 250);
  assert.equal(s.count, 1);
  assert.equal(s.customers[0].balance, 250);
  assert.deepEqual(s.today, { credit: 350, payment: 100, entries: 3 });
  assert.deepEqual(s.customers[0].lastEntry, { type: 'payment', amount: 100, items: null });
});

test('advance makes balance negative and is not counted in total', () => {
  const { customer } = store.addCustomer({ name: 'Sunita' });
  store.addEntry({ customerId: customer.id, type: 'payment', amount: 100 });
  assert.equal(store.balance(customer.id), -100);
  assert.equal(store.state().total, 0);
  assert.equal(store.state().count, 0);
});

test('rejects zero, negative, fractional and too-large amounts', () => {
  const { customer } = store.addCustomer({ name: 'Mohan' });
  for (const amount of [0, -5, 10.5, 1000001, '200']) {
    assert.throws(() => store.addEntry({ customerId: customer.id, type: 'credit', amount }), StoreError);
  }
  assert.doesNotThrow(() => store.addEntry({ customerId: customer.id, type: 'credit', amount: 1000000 }));
});

test('undo removes the last entry only', () => {
  const { customer } = store.addCustomer({ name: 'Ramesh' });
  store.addEntry({ customerId: customer.id, type: 'credit', amount: 200 });
  const last = store.addEntry({ customerId: customer.id, type: 'credit', amount: 50 });
  assert.equal(store.undoLast().id, last.id);
  assert.equal(store.balance(customer.id), 200);
  store.undoLast();
  assert.equal(store.undoLast(), null);
});

test('atomic save and load round-trip in a temp directory', () => {
  const { customer } = store.addCustomer({ name: 'Abdul', phone: '9765432109' });
  store.addEntry({ customerId: customer.id, type: 'credit', amount: 480, items: 'chai patti' });
  const files = fs.readdirSync(dir);
  assert.deepEqual(files, ['db.json'], 'no temp files left behind');
  const again = new Store(dir).load();
  assert.equal(again.balance(customer.id), 480);
  assert.equal(again.findByName('abdul').phone, '9765432109');
});

test('missing db starts empty; corrupt db is backed up', () => {
  assert.equal(store.state().customers.length, 0);
  fs.writeFileSync(path.join(dir, 'db.json'), '{not json');
  const s = new Store(dir).load();
  assert.equal(s.state().customers.length, 0);
  assert.ok(fs.readdirSync(dir).some((f) => f.endsWith('.bak')));
});

test('demo data balances match the spec', () => {
  store.replaceAll(demoDb());
  const by = Object.fromEntries(store.state().customers.map((c) => [c.name, c.balance]));
  assert.deepEqual(by, { Ramesh: 1150, Sunita: 640, Mohan: 2350, 'Priya Sharma': 0, Abdul: 480 });
  assert.equal(store.state().customers[0].name, 'Mohan', 'sorted by balance, highest first');
});

test('reminders: only customers who owe, wa.me link only with phone', () => {
  store.replaceAll(demoDb());
  const list = buildReminders(store.state());
  assert.deepEqual(list.map((r) => r.name).sort(), ['Abdul', 'Mohan', 'Ramesh', 'Sunita']);
  const mohan = list.find((r) => r.name === 'Mohan');
  assert.equal(mohan.waLink, null);
  const ramesh = list.find((r) => r.name === 'Ramesh');
  assert.equal(ramesh.message, 'Namaste Ramesh ji, Sharma Kirana Store par aapka 1,150 rupaye baaki hai. Jab suvidha ho, kripya bhugtan karein. Dhanyavaad.');
  assert.equal(ramesh.waLink, `https://wa.me/919876543210?text=${encodeURIComponent(ramesh.message)}`);
  assert.equal(reminderMessage({ name: 'A', balance: 125000, shopName: 'S', lang: 'en' }), 'Hello A, you have Rs 1,25,000 due at S. Please pay when convenient. Thank you.');
});

test('Indian number formatting', () => {
  assert.equal(formatINR(1150), '1,150');
  assert.equal(formatINR(125000), '1,25,000');
});

// ---- command flow (what POST /api/command does) ----

test('new customer: asks, then confirms and applies the entry', async () => {
  const first = await handleCommand(store, { text: 'Ramesh ne 200 ka atta liya' });
  assert.equal(first.status, 'needs');
  assert.equal(first.reply, 'Ramesh naya customer hai. Jod doon?');
  const second = await handleCommand(store, { text: 'haan', confirm: first.pending });
  assert.equal(second.status, 'done');
  assert.equal(second.reply, 'Ramesh, 200 rupaye jode. Kul baaki 200.');
  assert.equal(second.state.total, 200);
  assert.equal(second.entry.items, 'atta');
});

test('new customer: "No" button cancels', async () => {
  const first = await handleCommand(store, { text: 'Vikram ne 250 ka chawal liya' });
  const second = await handleCommand(store, { text: '', confirm: { ...first.pending, answer: 'no' } });
  assert.equal(second.status, 'done');
  assert.equal(second.state.customers.length, 0);
});

test('missing amount: next utterance is read as the amount', async () => {
  store.addCustomer({ name: 'Ramesh' });
  const first = await handleCommand(store, { text: 'Ramesh ne atta liya' });
  assert.equal(first.status, 'needs');
  assert.equal(first.reply, 'Kitne rupaye?');
  const second = await handleCommand(store, { text: 'dedh sau', confirm: first.pending });
  assert.equal(second.status, 'done');
  assert.equal(second.entry.amount, 150);
  assert.equal(second.entry.items, 'atta');
});

test('two similar names: asks which one, button choice resolves it', async () => {
  store.addCustomer({ name: 'Ramesh Kumar' });
  store.addCustomer({ name: 'Ramesh Singh' });
  const first = await handleCommand(store, { text: 'Ramesh ne 100 diye' });
  assert.equal(first.status, 'needs');
  assert.match(first.reply, /^Kaun sa Ramesh\?/);
  const second = await handleCommand(store, { text: 'Singh', confirm: first.pending });
  assert.equal(second.status, 'done');
  assert.equal(second.reply, 'Ramesh Singh se 100 rupaye mile. Ab advance 100.');
});

test('replies follow the spec templates', async () => {
  store.replaceAll(demoDb());
  const pay = await handleCommand(store, { text: 'Ramesh paid 500' });
  assert.equal(pay.reply, 'Received 500 rupees from Ramesh. Now due 650.');
  assert.equal(pay.replyLang, 'en');
  const bal = await handleCommand(store, { text: 'Ramesh ka kitna baaki hai?' });
  assert.match(bal.reply, /^Ramesh ka 650 rupaye baaki hai\. Aakhri entry: 500 rupaye jama, aaj\.$/);
  const total = await handleCommand(store, { text: 'kul kitna baaki hai' });
  assert.equal(total.reply, 'Sab milakar 4,120 rupaye baaki hain, 4 customers se.');
  const rem = await handleCommand(store, { text: 'sabko reminder bhejo' });
  assert.equal(rem.reply, '4 customers ke reminder taiyaar hain.');
  const undo = await handleCommand(store, { text: 'last entry cancel karo' });
  assert.equal(undo.reply, 'Aakhri entry hata di.');
  assert.equal(undo.state.customers.find((c) => c.name === 'Ramesh').balance, 1150);
  const add = await handleCommand(store, { text: 'naya customer Kavita number 98765 43210' });
  assert.equal(add.reply, 'Kavita jod diya.');
  assert.equal(store.findByName('Kavita').phone, '9876543210');
  const unk = await handleCommand(store, { text: 'aaj mausam kaisa hai' });
  assert.equal(unk.status, 'unknown');
  assert.equal(unk.reply, 'Samajh nahi aaya. Aise boliye: Ramesh ne 200 ka atta liya.');
});

test('settings can force the reply language', async () => {
  store.replaceAll(demoDb());
  store.updateSettings({ replyLang: 'en' });
  const r = await handleCommand(store, { text: 'Sunita ko 150 ka tel diya' });
  assert.equal(r.reply, 'Sunita, 150 rupees added. Total due 790.');
});

test('too-large amount is rejected with a follow-up question', async () => {
  store.addCustomer({ name: 'Ramesh' });
  const r = await handleCommand(store, { text: 'Ramesh ne 20 lakh diye' });
  assert.equal(r.status, 'needs');
  assert.equal(store.db.entries.length, 0);
});

test('a tampered pending object is ignored', async () => {
  const r = await handleCommand(store, { text: 'haan', confirm: { action: { intent: 'reset' }, needs: ['x'] } });
  assert.equal(r.status, 'unknown');
});

test('AI fallback is off without a key and validates model JSON', async () => {
  const { aiEnabled, aiParse, toIntent } = await import('../src/ai.js');
  assert.equal(aiEnabled, false);
  assert.equal(await aiParse('kuch bhi'), null);
  assert.equal(toIntent({ intent: 'hack' }, []), null);
  assert.equal(toIntent('nope', []), null);
  const r = toIntent({ intent: 'payment', name: 'ramesh', amount: 300, lang: 'hi' }, ['Ramesh', 'Sunita']);
  assert.equal(r.name, 'Ramesh');
  assert.deepEqual(r.needs, []);
  const n = toIntent({ intent: 'add_credit', name: 'Vikram', amount: -4 }, ['Ramesh']);
  assert.deepEqual(n.needs, ['confirm_new_customer', 'amount']);
});

test('yes / no answers in Hindi, English and Devanagari', () => {
  assert.equal(yesNo('haan ji'), 'yes');
  assert.equal(yesNo('yes'), 'yes');
  assert.equal(yesNo('हाँ'), 'yes');
  assert.equal(yesNo('nahi'), 'no');
  assert.equal(yesNo('नहीं'), 'no');
  assert.equal(yesNo('Ramesh'), null);
});
