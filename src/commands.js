// POST /api/command logic: parse a sentence, ask follow-up questions when unsure, apply it.
import { parse, normalize, matchCustomer } from './parser.js';
import { replies } from './replies.js';
import { buildReminders } from './reminders.js';
import { validAmount } from './store.js';

const PENDING_INTENTS = new Set(['add_credit', 'payment', 'balance', 'add_customer']);
const NEEDS = new Set(['amount', 'name', 'confirm_new_customer']);

const YES = ['haan', 'han', 'ha', 'haa', 'hanji', 'yes', 'yeah', 'yep', 'ji', 'jod', 'jodo', 'joddo', 'ok', 'okay', 'theek', 'thik', 'sure', 'bilkul', 'zaroor'];
const NO = ['nahi', 'nahin', 'nai', 'na', 'no', 'nope', 'mat', 'cancel', 'rehne', 'chhodo'];

export function yesNo(text) {
  const words = normalize(text).split(' ');
  if (words.some((w) => NO.includes(w))) return 'no';
  if (words.some((w) => YES.includes(w))) return 'yes';
  return null;
}

function replyLang(store, detected) {
  const forced = store.db.settings.replyLang;
  return forced === 'hi' || forced === 'en' ? forced : detected === 'en' ? 'en' : 'hi';
}

/** Never trust the pending object sent back by the browser: rebuild it from known fields. */
export function sanitizePending(confirm) {
  if (!confirm || typeof confirm !== 'object' || !confirm.action || typeof confirm.action !== 'object') return null;
  const a = confirm.action;
  if (!PENDING_INTENTS.has(a.intent)) return null;
  const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const needs = Array.isArray(confirm.needs) ? confirm.needs.filter((n) => NEEDS.has(n)) : [];
  if (!needs.length) return null;
  return {
    action: {
      intent: a.intent,
      name: str(a.name, 60),
      isNewName: a.isNewName === true,
      amount: Number.isInteger(a.amount) ? a.amount : null,
      items: str(a.items, 100),
      phone: typeof a.phone === 'string' && /^\d{10}$/.test(a.phone) ? a.phone : null,
      lang: a.lang === 'en' ? 'en' : 'hi',
      spoken: str(a.spoken, 300) || '',
    },
    needs,
    candidates: Array.isArray(confirm.candidates) ? confirm.candidates.filter((c) => typeof c === 'string').slice(0, 5) : [],
  };
}

function respond(store, fields) {
  return { entry: null, pending: null, kind: 'info', ...fields, state: store.state() };
}

/** Ask about the first thing still missing. */
function ask(store, pending, lang, prefix = '') {
  const need = pending.needs[0];
  const { action, candidates } = pending;
  let q;
  if (need === 'confirm_new_customer') q = replies.ask_new_customer({ name: action.name }, lang);
  else if (need === 'amount') q = replies.ask_amount({}, lang);
  else if (candidates.length) q = replies.ask_which({ candidates }, lang);
  else if (action.intent === 'add_customer') q = replies.ask_customer_name({}, lang);
  else q = replies.ask_name({}, lang);
  return respond(store, {
    status: 'needs', intent: action.intent, reply: prefix ? `${prefix} ${q}` : q, replyLang: lang, pending, need,
  });
}

/** Run a fully understood action, or ask for whatever is still missing. */
function execute(store, pending, lang) {
  const { action } = pending;
  if (pending.needs.length) return ask(store, pending, lang);

  if (action.intent === 'add_customer') {
    const { customer, created } = store.addCustomer({ name: action.name, phone: action.phone, lang: action.lang });
    const reply = created ? replies.add_customer({ name: customer.name }, lang) : replies.customer_exists({ name: customer.name }, lang);
    return respond(store, { status: 'done', intent: 'add_customer', reply, replyLang: lang, customerId: customer.id });
  }

  const customer = store.findByName(action.name);
  if (!customer) {
    if (action.intent === 'balance') {
      return respond(store, { status: 'done', intent: 'balance', reply: replies.not_found({ name: action.name }, lang), replyLang: lang });
    }
    // A money action for a name we do not know yet: confirm before creating.
    return ask(store, { ...pending, action: { ...action, isNewName: true }, needs: ['confirm_new_customer'] }, lang);
  }

  if (action.intent === 'balance') {
    const balance = store.balance(customer.id);
    const reply = replies.balance({ name: customer.name, balance, last: store.lastEntry(customer.id) }, lang);
    return respond(store, { status: 'done', intent: 'balance', reply, replyLang: lang, customerId: customer.id });
  }

  if (!validAmount(action.amount)) {
    return ask(store, { ...pending, action: { ...action, amount: null }, needs: ['amount'] }, lang, replies.bad_amount({}, lang));
  }
  const entry = store.addEntry({
    customerId: customer.id,
    type: action.intent === 'add_credit' ? 'credit' : 'payment',
    amount: action.amount,
    items: action.items,
    spoken: action.spoken,
  });
  const balance = store.balance(customer.id);
  const reply = replies[action.intent]({ name: customer.name, amount: action.amount, balance }, lang);
  return respond(store, {
    status: 'done', intent: action.intent, reply, replyLang: lang, entry, customerId: customer.id,
    kind: action.intent === 'add_credit' ? 'credit' : 'payment', undoable: true,
  });
}

function fromParsed(store, p, spoken) {
  const lang = replyLang(store, p.lang);
  switch (p.intent) {
    case 'undo': {
      const entry = store.undoLast();
      const reply = entry ? replies.undo({}, lang) : replies.nothing_to_undo({}, lang);
      return respond(store, { status: 'done', intent: 'undo', reply, replyLang: lang, entry });
    }
    case 'reminders': {
      const count = buildReminders(store.state()).length;
      return respond(store, { status: 'done', intent: 'reminders', reply: replies.reminders({ count }, lang), replyLang: lang });
    }
    case 'total': {
      const { total, count } = store.state();
      return respond(store, { status: 'done', intent: 'total', reply: replies.total({ total, count }, lang), replyLang: lang });
    }
    case 'balance':
    case 'add_customer':
    case 'add_credit':
    case 'payment': {
      const pending = {
        action: { intent: p.intent, name: p.name, isNewName: !!p.isNewName, amount: p.amount, items: p.items, phone: p.phone, lang: p.lang, spoken },
        needs: [...(p.needs || [])],
        candidates: [...(p.candidates || [])],
      };
      return execute(store, pending, lang);
    }
    default:
      return respond(store, { status: 'unknown', intent: 'unknown', reply: replies.unknown({}, lang), replyLang: lang });
  }
}

const ORDINALS = { pehla: 0, pehle: 0, first: 0, ek: 0, '1': 0, doosra: 1, dusra: 1, second: 1, '2': 1, teesra: 2, third: 2, '3': 2 };

/**
 * Use the new utterance (or button answer) to fill what the pending action was missing.
 * Returns a response, or null when the utterance looks like a brand-new command instead.
 */
function resolvePending(store, pending, text, confirm) {
  const lang = replyLang(store, pending.action.lang);
  const need = pending.needs[0];
  const rest = { ...pending, needs: pending.needs.slice(1) };
  const norm = normalize(text);
  const answer = confirm.answer === 'yes' || confirm.answer === 'no' ? confirm.answer : yesNo(text);
  const fresh = parse(text, store.customerNames());
  const looksLikeCommand = fresh.intent !== 'unknown' && (fresh.name || fresh.intent === 'undo' || fresh.intent === 'total' || fresh.intent === 'reminders');

  if (need === 'confirm_new_customer') {
    if (answer === 'yes') {
      store.addCustomer({ name: pending.action.name, lang: pending.action.lang });
      return execute(store, { ...rest, action: { ...pending.action, isNewName: false } }, lang);
    }
    if (answer === 'no') return respond(store, { status: 'done', intent: pending.action.intent, reply: replies.cancelled({}, lang), replyLang: lang });
    return looksLikeCommand || norm ? null : ask(store, pending, lang);
  }

  if (need === 'amount') {
    if (answer === 'no' && !/\d/.test(norm)) return respond(store, { status: 'done', intent: pending.action.intent, reply: replies.cancelled({}, lang), replyLang: lang });
    const typed = Number.isInteger(confirm.amount) ? confirm.amount : null;
    const m = norm.match(/\b\d+\b/);
    const amount = typed ?? (m ? Number(m[0]) : null);
    if (amount !== null && !(looksLikeCommand && fresh.name && fresh.name !== pending.action.name)) {
      return execute(store, { ...rest, action: { ...pending.action, amount } }, lang);
    }
    return looksLikeCommand ? null : ask(store, pending, lang);
  }

  // need === 'name'
  const choice = typeof confirm.choice === 'string' && confirm.choice.trim() ? confirm.choice.trim() : text;
  const tokens = normalize(choice).split(' ').filter(Boolean);
  if (pending.candidates.length) {
    const exact = pending.candidates.find((c) => c.toLowerCase() === choice.toLowerCase());
    const ordinal = tokens.map((t) => ORDINALS[t]).find((i) => i !== undefined);
    // "Kumar" picks "Ramesh Kumar": match on the part after the shared first name.
    const surnames = pending.candidates.map((c) => c.split(' ').slice(1).join(' ') || c);
    const bySurname = matchCustomer(tokens, surnames).name;
    const picked = exact
      || (ordinal !== undefined ? pending.candidates[ordinal] : null)
      || (bySurname ? pending.candidates[surnames.indexOf(bySurname)] : null)
      || matchCustomer(tokens, pending.candidates).name;
    if (picked) return execute(store, { ...rest, candidates: [], action: { ...pending.action, name: picked, isNewName: false } }, lang);
    return looksLikeCommand ? null : ask(store, pending, lang);
  }
  if (!tokens.length) return ask(store, pending, lang);
  if (looksLikeCommand && fresh.intent !== pending.action.intent) return null;
  if (pending.action.intent === 'add_customer') {
    const name = choice.trim().split(/\s+/).slice(0, 3).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    return execute(store, { ...rest, action: { ...pending.action, name } }, lang);
  }
  const match = matchCustomer(tokens, store.customerNames());
  if (match.candidates.length) return ask(store, { ...pending, candidates: match.candidates }, lang);
  if (match.name) return execute(store, { ...rest, action: { ...pending.action, name: match.name, isNewName: false } }, lang);
  const spoken = tokens.filter((t) => !/^\d+$/.test(t)).slice(0, 3);
  if (!spoken.length) return ask(store, pending, lang);
  const name = spoken.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  return execute(store, { ...rest, action: { ...pending.action, name, isNewName: true } }, lang);
}

/**
 * Main entry point. body = { text, confirm? }. aiParse is the optional AI fallback.
 */
export async function handleCommand(store, body, aiParse = null) {
  const text = typeof body?.text === 'string' ? body.text.slice(0, 500) : '';
  const pending = sanitizePending(body?.confirm);
  if (pending) {
    const res = resolvePending(store, pending, text, body.confirm);
    if (res) return res;
  }
  let parsed = parse(text, store.customerNames());
  if (parsed.intent === 'unknown' && aiParse && text.trim()) {
    const ai = await aiParse(text, store.customerNames());
    if (ai && ai.intent !== 'unknown') parsed = { ...parsed, ...ai, aiUsed: true };
  }
  return fromParsed(store, parsed, text.trim());
}
