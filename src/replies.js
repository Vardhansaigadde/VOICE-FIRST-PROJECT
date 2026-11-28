// Spoken / on-screen reply templates (spec 6.6 and 6.7). Romanised Hindi or English.
import { formatINR } from './reminders.js';

const f = formatINR;

function dayLabel(iso, lang, now = new Date()) {
  const d = new Date(iso);
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (diff === 0) return lang === 'hi' ? 'aaj' : 'today';
  if (diff === 1) return lang === 'hi' ? 'kal' : 'yesterday';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function describeEntry(e, lang) {
  if (!e) return lang === 'hi' ? 'koi entry nahi' : 'none';
  const when = dayLabel(e.createdAt, lang);
  if (lang === 'hi') {
    const what = e.type === 'credit' ? `${f(e.amount)} rupaye udhaar${e.items ? ` (${e.items})` : ''}` : `${f(e.amount)} rupaye jama`;
    return `${what}, ${when}`;
  }
  const what = e.type === 'credit' ? `credit of ${f(e.amount)}${e.items ? ` for ${e.items}` : ''}` : `payment of ${f(e.amount)}`;
  return `${what}, ${when}`;
}

const dueHi = (b) => (b < 0 ? `advance ${f(-b)}` : `baaki ${f(b)}`);
const dueEn = (b) => (b < 0 ? `advance ${f(-b)}` : `due ${f(b)}`);

export const replies = {
  add_credit: ({ name, amount, balance }, lang) =>
    lang === 'hi'
      ? `${name}, ${f(amount)} rupaye jode. Kul ${dueHi(balance)}.`
      : `${name}, ${f(amount)} rupees added. Total ${dueEn(balance)}.`,
  payment: ({ name, amount, balance }, lang) =>
    lang === 'hi'
      ? `${name} se ${f(amount)} rupaye mile. Ab ${dueHi(balance)}.`
      : `Received ${f(amount)} rupees from ${name}. Now ${dueEn(balance)}.`,
  balance: ({ name, balance, last }, lang) => {
    const l = describeEntry(last, lang);
    if (lang === 'hi') {
      return balance < 0
        ? `${name} ka ${f(-balance)} rupaye advance hai. Aakhri entry: ${l}.`
        : `${name} ka ${f(balance)} rupaye baaki hai. Aakhri entry: ${l}.`;
    }
    return balance < 0
      ? `${name} has ${f(-balance)} rupees advance. Last entry: ${l}.`
      : `${name} owes ${f(balance)} rupees. Last entry: ${l}.`;
  },
  total: ({ total, count }, lang) =>
    lang === 'hi'
      ? `Sab milakar ${f(total)} rupaye baaki hain, ${count} customers se.`
      : `In total ${f(total)} rupees are due from ${count} customers.`,
  add_customer: ({ name }, lang) => (lang === 'hi' ? `${name} jod diya.` : `Added ${name}.`),
  customer_exists: ({ name }, lang) => (lang === 'hi' ? `${name} pehle se list mein hai.` : `${name} is already in your list.`),
  undo: (_, lang) => (lang === 'hi' ? 'Aakhri entry hata di.' : 'Last entry removed.'),
  nothing_to_undo: (_, lang) => (lang === 'hi' ? 'Hatane ke liye koi entry nahi hai.' : 'There is nothing to undo.'),
  reminders: ({ count }, lang) => (lang === 'hi' ? `${count} customers ke reminder taiyaar hain.` : `${count} reminders are ready.`),
  unknown: (_, lang) =>
    lang === 'hi'
      ? 'Samajh nahi aaya. Aise boliye: Ramesh ne 200 ka atta liya.'
      : "Sorry, I didn't get that. Try: Ramesh took 200 of atta.",
  not_found: ({ name }, lang) =>
    lang === 'hi' ? `${name} naam ka koi customer nahi mila.` : `No customer called ${name} was found.`,
  bad_amount: (_, lang) =>
    lang === 'hi' ? 'Rakam 1 se 10,00,000 rupaye ke beech honi chahiye.' : 'The amount must be between 1 and 10,00,000 rupees.',
  cancelled: (_, lang) => (lang === 'hi' ? 'Theek hai, kuch nahi joda.' : 'Okay, nothing was added.'),
  // Clarification questions (6.6)
  ask_new_customer: ({ name }, lang) => (lang === 'hi' ? `${name} naya customer hai. Jod doon?` : `${name} is a new customer. Add them?`),
  ask_amount: (_, lang) => (lang === 'hi' ? 'Kitne rupaye?' : 'How much?'),
  ask_which: ({ candidates }, lang) => {
    const first = String(candidates[0] || '').split(' ')[0];
    const list = candidates.join(lang === 'hi' ? ' ya ' : ' or ');
    return lang === 'hi' ? `Kaun sa ${first}? ${list}?` : `Which ${first}? ${list}?`;
  },
  ask_name: (_, lang) => (lang === 'hi' ? 'Kis customer ka? Naam boliye.' : 'Which customer? Say the name.'),
  ask_customer_name: (_, lang) => (lang === 'hi' ? 'Naye customer ka naam kya hai?' : "What is the new customer's name?"),
};
