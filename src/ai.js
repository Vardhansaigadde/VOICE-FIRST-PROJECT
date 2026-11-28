// Optional AI fallback, used only when the rule parser returns "unknown" AND OPENAI_API_KEY is set.
// Without a key this module does nothing and the app works exactly the same. The key is never logged.
import { matchCustomer } from './parser.js';

const KEY = (process.env.OPENAI_API_KEY || '').trim();
const MODEL = (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim();
const TIMEOUT_MS = 5000;
const INTENTS = ['add_credit', 'payment', 'balance', 'add_customer', 'undo', 'reminders', 'total', 'unknown'];

export const aiEnabled = KEY.length > 0;

const SYSTEM = `You turn a kirana shopkeeper's spoken sentence (Hindi, English or Hinglish, may be in Devanagari) into JSON.
Reply with ONLY a JSON object: {"intent": one of ${INTENTS.join('|')}, "name": string|null, "amount": integer|null,
"items": string|null, "phone": 10-digit string|null, "lang": "hi"|"en"}.
add_credit = the customer took goods on credit. payment = the customer paid the shop. balance = how much one customer owes.
total = how much everyone owes. reminders = send payment reminders. undo = remove the last entry.
"lang" is "hi" if the sentence is Hindi/Hinglish, else "en". Use "unknown" if it is not about the credit book.`;

/** Validate the model's JSON and turn it into a parser-style intent object, or null. */
export function toIntent(raw, customerNames) {
  if (!raw || typeof raw !== 'object' || !INTENTS.includes(raw.intent)) return null;
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : null;
  const amount = Number.isInteger(raw.amount) && raw.amount > 0 ? raw.amount : null;
  const items = typeof raw.items === 'string' && raw.items.trim() ? raw.items.trim().slice(0, 100) : null;
  const phone = typeof raw.phone === 'string' && /^\d{10}$/.test(raw.phone) ? raw.phone : null;
  const lang = raw.lang === 'en' ? 'en' : 'hi';
  const out = { intent: raw.intent, name: null, isNewName: false, amount, items, phone, lang, needs: [], candidates: [] };
  if (!['add_credit', 'payment', 'balance', 'add_customer'].includes(raw.intent)) return out;

  const match = name ? matchCustomer(name.toLowerCase().split(/\s+/), customerNames) : { name: null, candidates: [] };
  if (match.candidates.length) {
    out.candidates = match.candidates;
    out.needs.push('name');
  } else if (match.name) {
    out.name = match.name;
  } else if (name) {
    out.name = name;
    out.isNewName = true;
    if (raw.intent !== 'add_customer' && raw.intent !== 'balance') out.needs.push('confirm_new_customer');
  } else {
    out.needs.push('name');
  }
  if ((raw.intent === 'add_credit' || raw.intent === 'payment') && !amount) out.needs.push('amount');
  return out;
}

export async function aiParse(text, customerNames = []) {
  if (!aiEnabled) return null;
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: `Known customers: ${customerNames.join(', ') || '(none)'}\nSentence: ${text}` },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`AI fallback failed with HTTP ${res.status}`);
      return null;
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    return toIntent(JSON.parse(content), customerNames);
  } catch (err) {
    console.warn(`AI fallback skipped: ${err.name === 'TimeoutError' ? 'timed out' : 'error'}`);
    return null;
  }
}
