// Rule-based Hindi / English / Hinglish command parser.
// Pure functions, plain ES module: also served to the browser at /lib/parser.js.
import { wordsToNumbers, stripDigitCommas } from './numbers.js';

// ---------------------------------------------------------------------------
// 1. Devanagari -> Latin (rough, just enough to make keywords, names and numbers match)
// ---------------------------------------------------------------------------

const DEVA_WORDS = {
  'लिया': 'liya', 'लिये': 'liye', 'लिए': 'liye', 'ली': 'li', 'दिया': 'diya', 'दिए': 'diye', 'दिये': 'diye',
  'बाकी': 'baaki', 'बाक़ी': 'baaki', 'कितना': 'kitna', 'कितने': 'kitne', 'कैंसल': 'cancel', 'कैंसिल': 'cancel',
  'रिमाइंडर': 'reminder', 'नया': 'naya', 'नई': 'nayi', 'ने': 'ne', 'को': 'ko', 'से': 'se', 'का': 'ka',
  'की': 'ki', 'के': 'ke', 'है': 'hai', 'हैं': 'hain', 'उधार': 'udhaar', 'कस्टमर': 'customer', 'ग्राहक': 'grahak',
  'बैलेंस': 'balance', 'हिसाब': 'hisaab', 'टोटल': 'total', 'नंबर': 'number', 'पेमेंट': 'payment', 'जमा': 'jama',
  'गलत': 'galat', 'ग़लत': 'galat', 'हटाओ': 'hatao', 'अनडू': 'undo', 'खाते': 'khate', 'खाता': 'khata',
  'हजार': 'hazaar', 'हज़ार': 'hazaar', 'सौ': 'sau', 'डेढ़': 'dedh', 'ढाई': 'dhai', 'साढ़े': 'saade', 'सवा': 'sava',
  'रुपये': 'rupaye', 'रुपए': 'rupaye', 'रुपया': 'rupiya', 'मिले': 'mile', 'मिला': 'mila', 'भेजो': 'bhejo', 'करो': 'karo',
  'सबको': 'sabko', 'कुल': 'kul', 'लास्ट': 'last', 'एंट्री': 'entry',
};

const DEVA_VOWELS = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai',
  'ओ': 'o', 'औ': 'au', 'ऑ': 'o',
};
const DEVA_MATRAS = {
  'ा': 'aa', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o',
};
const DEVA_CONSONANTS = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
  'ष': 'sh', 'स': 's', 'ह': 'h', 'क़': 'k', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f', 'य़': 'y',
};
// Nukta forms: base consonant + U+093C
const NUKTA = { 'क': 'k', 'ख': 'kh', 'ग': 'g', 'ज': 'z', 'ड': 'r', 'ढ': 'rh', 'फ': 'f', 'य': 'y' };
const VIRAMA = '्';
const NUKTA_SIGN = '़';
const NASAL = { 'ं': 'n', 'ँ': 'n', 'ः': 'h' };

const hasDevanagari = (s) => /[ऀ-ॿ]/.test(s);

function transliterateWord(word) {
  const chars = [...word];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const code = c.codePointAt(0);
    if (code >= 0x0966 && code <= 0x096f) { out += String(code - 0x0966); continue; }
    if (DEVA_VOWELS[c]) { out += DEVA_VOWELS[c]; continue; }
    if (NASAL[c]) { out += NASAL[c]; continue; }
    if (DEVA_MATRAS[c] || c === VIRAMA || c === NUKTA_SIGN) continue; // handled with consonant
    let cons = DEVA_CONSONANTS[c];
    if (cons === undefined) { out += c; continue; }
    if (chars[i + 1] === NUKTA_SIGN) { cons = NUKTA[c] ?? cons; i++; }
    out += cons;
    const next = chars[i + 1];
    if (next && DEVA_MATRAS[next]) { out += DEVA_MATRAS[next]; i++; continue; }
    if (next === VIRAMA) { i++; continue; }
    // Inherent "a": dropped at the end of a word, and mid-word before a consonant that
    // carries its own vowel sign (simple schwa deletion: कितना -> kitna).
    const isLast = !next || !(DEVA_CONSONANTS[next] || DEVA_VOWELS[next] || NASAL[next]);
    if (isLast) continue;
    const afterNext = chars[i + 2];
    const prevIsVowel = out.length > cons.length && /[aeiou]$/.test(out.slice(0, -cons.length));
    if (prevIsVowel && DEVA_CONSONANTS[next] && afterNext && DEVA_MATRAS[afterNext]) continue;
    out += 'a';
  }
  return out.replace(/aa$/, 'a');
}

export function transliterate(text) {
  if (!hasDevanagari(text)) return text;
  return text
    .replace(/[।॥]/g, ' ')
    .split(/(\s+)/)
    .map((part) => {
      const bare = part.replace(/[^ऀ-ॿ]/g, '');
      if (bare && DEVA_WORDS[bare]) return part.replace(bare, DEVA_WORDS[bare]);
      return hasDevanagari(part) ? transliterateWord(part) : part;
    })
    .join('');
}

// ---------------------------------------------------------------------------
// 2. Normalisation
// ---------------------------------------------------------------------------

const CURRENCY = /\b(rs|rupees?|rupaye|rupaiye|rupiya|rupay|rupye|rupaiya|rupya|rupe|inr)\b/g;

export function normalize(text) {
  let t = transliterate(String(text ?? ''));
  t = stripDigitCommas(t).toLowerCase();
  t = t.replace(/₹/g, ' ').replace(/\brs\.?(?=\d)/g, ' ');
  t = t.replace(/[,.?!;:"'()[\]{}\-+/\\|_*&]/g, ' ');
  t = t.replace(CURRENCY, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  return wordsToNumbers(t);
}

// ---------------------------------------------------------------------------
// 3. Vocabulary
// ---------------------------------------------------------------------------

const PARTICLES = new Set(['ne', 'ko', 'se', 'ka', 'ki', 'ke', 'paid', 'took', 'gave', 'bought', 'owes']);
const STOP_WORDS = new Set(['aaj', 'abhi', 'bhai', 'ji', 'sir', 'madam', 'mr', 'mrs', 'ms', 'please', 'plz', 'bhaiya', 'didi', 'uncle', 'aunty']);
const PAY_WORDS = ['jama', 'mile', 'mila', 'paid', 'pays', 'payment', 'chukaya', 'chukaye', 'chuka', 'wapas kiye', 'wapas diye', 'lautaye', 'lautaya', 'lauta', 'received', 'returned'];
const TAKE_WORDS = ['liya', 'liye', 'li', 'le gaya', 'le gayi', 'le gaye', 'le liya', 'took', 'bought', 'purchased', 'taken'];
const GIVE_WORDS = ['diya', 'diye', 'de diya', 'de diye', 'dia', 'die'];
const CREDIT_WORDS = ['udhaar', 'udhar', 'udhari', 'khata', 'khate', 'khaate', 'likh do', 'likho', 'likh lo', 'likh dena', 'credit'];
const UNDO_WORDS = ['undo', 'cancel', 'galat', 'hatao', 'hata do', 'mita do', 'mitao', 'wapas lo', 'last entry', 'pichhli entry', 'delete'];
const REMINDER_WORDS = ['reminder', 'reminders', 'yaad dilao', 'sabko bhejo', 'message bhejo'];
const CUSTOMER_WORDS = ['naya customer', 'nayi customer', 'new customer', 'add customer', 'naya grahak', 'nayi grahak', 'customer add', 'customer jodo'];
const TOTAL_WORDS = ['kul kitna', 'total kitna', 'sab ka total', 'sabka total', 'total baaki', 'total due', 'kul baaki', 'total kya', 'grand total', 'total kitne'];
const BALANCE_WORDS = ['kitna baaki', 'kitna hai', 'kitne baaki', 'kitne hai', 'balance', 'hisaab', 'hisab', 'kitna dena', 'how much', 'baaki kitna', 'kitna bacha', 'kitna udhaar', 'kitna udhar', 'due'];
const HINDI_MARKERS = new Set(['ne', 'ka', 'ko', 'se', 'liya', 'liye', 'diye', 'diya', 'kitna', 'kitne', 'baaki', 'hai', 'karo', 'bhejo', 'mile', 'mila', 'udhaar', 'udhar', 'ki', 'ke', 'sabko', 'naya', 'kul', 'jama', 'hisaab', 'galat', 'hatao', 'likh', 'grahak', 'khate']);
const ITEM_STOP = new Set([...PARTICLES, 'liya', 'liye', 'li', 'le', 'diya', 'diye', 'de', 'dia', 'die', 'udhaar', 'udhar', 'likh', 'likho',
  'mile', 'mila', 'jama', 'gaya', 'gayi', 'gaye', 'kiya', 'kiye', 'karo', 'hai', 'mein', 'me', 'khate', 'khata', 'par', 'pe', 'credit', 'on']);
// Words that can never be (part of) a customer name.
const NOT_NAME = new Set([...PARTICLES, ...STOP_WORDS, ...ITEM_STOP, 'naya', 'nayi', 'new', 'customer', 'grahak', 'add', 'number', 'phone',
  'mobile', 'no', 'balance', 'hisaab', 'hisab', 'kitna', 'kitne', 'baaki', 'total', 'kul', 'sab', 'sabko', 'reminder', 'undo',
  'cancel', 'payment', 'paid', 'the', 'of', 'for', 'and', 'aur', 'how', 'much', 'is', 'has', 'rupees', 'jodo', 'karo', 'do', 'ab', 'abhi']);

const pad = (t) => ` ${t} `;
const hasAny = (t, list) => list.some((w) => pad(t).includes(pad(w)));

// ---------------------------------------------------------------------------
// 4. Fuzzy name matching
// ---------------------------------------------------------------------------

export function levenshtein(a, b) {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Collapse common spelling variants so "Rameshh", "Ramessh" and "Ramesh" look the same. */
export function canonical(word) {
  let w = String(word).toLowerCase().replace(/[^a-z]/g, '');
  w = w.replace(/ee/g, 'i').replace(/oo/g, 'u');
  w = w.replace(/(.)\1+/g, '$1');
  w = w.replace(/sh/g, 's').replace(/w/g, 'v');
  if (w.length > 3) w = w.replace(/h$/, '');
  return w;
}

/** Distance between a spoken word and a name word, or Infinity if too far apart. */
function wordDistance(spoken, nameWord) {
  const a = canonical(spoken);
  const b = canonical(nameWord);
  if (!a || !b) return Infinity;
  if (a === b) return 0;
  const len = nameWord.length;
  const allowed = len > 6 ? 2 : len >= 4 ? 1 : 0;
  const d = levenshtein(a, b);
  return d <= allowed ? d : Infinity;
}

/**
 * Find existing customers mentioned in the token list.
 * Returns { name, candidates, span: [start, end) } - name is null if nothing or several match.
 */
export function matchCustomer(tokens, customerNames) {
  const scored = [];
  for (const full of customerNames || []) {
    const parts = String(full).trim().split(/\s+/).filter(Boolean);
    if (!parts.length) continue;
    let best = null;
    for (let i = 0; i < tokens.length; i++) {
      if (NOT_NAME.has(tokens[i]) || /^\d+$/.test(tokens[i])) continue;
      const first = wordDistance(tokens[i], parts[0]);
      if (first === Infinity) continue;
      // Try the whole name (all words in a row), else first name only (small penalty).
      let full = first;
      let ok = true;
      for (let k = 1; k < parts.length; k++) {
        const d = tokens[i + k] ? wordDistance(tokens[i + k], parts[k]) : Infinity;
        if (d === Infinity) { ok = false; break; }
        full += d;
      }
      const cand = ok ? { score: full, span: [i, i + parts.length] } : { score: first + 0.5, span: [i, i + 1] };
      if (!best || cand.score < best.score) best = cand;
    }
    if (best) scored.push({ name: full, ...best });
  }
  if (!scored.length) return { name: null, candidates: [], span: null };
  scored.sort((a, b) => a.score - b.score);
  const top = scored.filter((s) => s.score === scored[0].score);
  if (top.length > 1) return { name: null, candidates: top.map((s) => s.name), span: top[0].span };
  return { name: top[0].name, candidates: [], span: top[0].span };
}

const capitalise = (words) => words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/** A name for someone not yet in the list: the words before the first particle. */
function extractNewName(tokens) {
  const words = [];
  for (const w of tokens) {
    if (PARTICLES.has(w) || /^\d+$/.test(w)) break;
    if (STOP_WORDS.has(w)) continue;
    if (NOT_NAME.has(w) || hasAny(w, [...PAY_WORDS, ...TAKE_WORDS, ...GIVE_WORDS, ...CREDIT_WORDS])) break;
    words.push(w);
    if (words.length === 3) break;
  }
  return words.length ? capitalise(words) : null;
}

// ---------------------------------------------------------------------------
// 5. Amount, phone, items, language
// ---------------------------------------------------------------------------

/** 10-digit Indian mobile number, optionally with 91 / +91 and spaces. Returns { phone, rest }. */
export function extractPhone(text) {
  const m = text.match(/(?:\b91\s?)?\b(\d{10}|\d{5}\s\d{5}|\d{3}\s\d{3}\s\d{4})\b/);
  if (!m) return { phone: null, rest: text };
  return { phone: m[1].replace(/\s/g, ''), rest: (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim() };
}

function extractAmount(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    if (/^\d+$/.test(tokens[i]) && tokens[i].length < 10) {
      const n = Number(tokens[i]);
      return { amount: n > 0 ? n : null, index: i };
    }
  }
  return { amount: null, index: -1 };
}

function extractItems(tokens, amountIndex, nameSpan) {
  const collect = (from) => {
    const words = [];
    for (let i = from; i < tokens.length; i++) {
      if (ITEM_STOP.has(tokens[i]) || /^\d+$/.test(tokens[i])) break;
      words.push(tokens[i]);
    }
    return words.length ? words.join(' ') : null;
  };
  if (amountIndex >= 0) {
    const next = tokens[amountIndex + 1];
    if (['ka', 'ki', 'ke', 'of', 'for'].includes(next)) return collect(amountIndex + 2);
    return null;
  }
  // No amount ("Ramesh ne atta liya"): words after the name and its particle.
  let start = nameSpan ? nameSpan[1] : 0;
  while (start < tokens.length && (PARTICLES.has(tokens[start]) || STOP_WORDS.has(tokens[start]))) start++;
  return collect(start);
}

export function detectLang(raw, normalised) {
  if (hasDevanagari(String(raw ?? ''))) return 'hi';
  return normalised.split(' ').some((w) => HINDI_MARKERS.has(w)) ? 'hi' : 'en';
}

// ---------------------------------------------------------------------------
// 6. Intent
// ---------------------------------------------------------------------------

function particleAfter(tokens, span) {
  if (!span) {
    const p = tokens.find((w) => ['ne', 'ko', 'se'].includes(w));
    return p || null;
  }
  const w = tokens[span[1]];
  return ['ne', 'ko', 'se', 'ka', 'ki', 'ke'].includes(w) ? w : null;
}

function moneyIntent(t, tokens, span, hasItemKa) {
  const particle = particleAfter(tokens, span);
  if (hasAny(t, PAY_WORDS)) return 'payment';
  if (hasAny(t, TAKE_WORDS)) {
    // "Ramesh se 300 liye" = the shop took money from Ramesh; with an item it is a purchase.
    if (particle === 'se' && !hasItemKa && hasAny(t, ['liya', 'liye', 'li'])) return 'payment';
    return 'add_credit';
  }
  if (hasAny(t, GIVE_WORDS)) return particle === 'ko' ? 'add_credit' : 'payment';
  if (hasAny(t, CREDIT_WORDS)) return 'add_credit';
  return null;
}

function result(fields) {
  return {
    intent: 'unknown', name: null, isNewName: false, amount: null, items: null,
    phone: null, lang: 'hi', needs: [], candidates: [], ...fields,
  };
}

/**
 * parse(text, customerNames) -> intent object (see spec Section 6). Never throws.
 */
export function parse(text, customerNames = []) {
  try {
    return parseInner(text, Array.isArray(customerNames) ? customerNames : []);
  } catch {
    return result({ intent: 'unknown', lang: 'hi' });
  }
}

function parseInner(text, customerNames) {
  const norm = normalize(text);
  const lang = detectLang(text, norm);
  if (!norm) return result({ lang });

  const { phone, rest } = extractPhone(norm);
  const tokens = rest.split(' ').filter(Boolean);
  const t = tokens.join(' ');

  if (hasAny(t, UNDO_WORDS)) return result({ intent: 'undo', lang });
  if (hasAny(t, REMINDER_WORDS) || (hasAny(t, ['send', 'bhejo']) && hasAny(t, ['reminder', 'reminders', 'message', 'sabko']))) {
    return result({ intent: 'reminders', lang });
  }

  if (hasAny(t, CUSTOMER_WORDS)) {
    const kw = tokens.findIndex((w) => w === 'customer' || w === 'grahak');
    let after = tokens.slice(kw + 1).filter((w) => !['add', 'jodo', 'karo', 'hai', 'ka', 'naam'].includes(w));
    const stop = after.findIndex((w) => ['number', 'phone', 'mobile', 'no', 'contact'].includes(w));
    if (stop >= 0) after = after.slice(0, stop);
    let name = extractNewName(after);
    if (!name) name = extractNewName(tokens.slice(0, Math.max(0, kw - 1)));
    const existing = name ? matchCustomer(name.toLowerCase().split(' '), customerNames).name : null;
    const isExact = existing && existing.toLowerCase() === name.toLowerCase();
    return result({
      intent: 'add_customer', name: isExact ? existing : name, isNewName: !isExact, phone, lang,
      needs: name ? [] : ['name'],
    });
  }

  const match = matchCustomer(tokens, customerNames);

  if (hasAny(t, TOTAL_WORDS) && !match.name && !match.candidates.length) return result({ intent: 'total', lang });

  const { amount, index: amountIndex } = extractAmount(tokens);
  const hasItemKa = amountIndex >= 0 && ['ka', 'ki', 'ke'].includes(tokens[amountIndex + 1]) && !!tokens[amountIndex + 2];
  const money = moneyIntent(t, tokens, match.span, hasItemKa);

  if (!money && hasAny(t, BALANCE_WORDS)) {
    if (!match.name && !match.candidates.length) {
      const spoken = extractNewName(tokens);
      if (!spoken) return result({ intent: 'total', lang });
      return result({ intent: 'balance', name: spoken, isNewName: true, lang });
    }
    if (match.candidates.length) return result({ intent: 'balance', candidates: match.candidates, needs: ['name'], lang });
    return result({ intent: 'balance', name: match.name, lang });
  }

  if (!money) return result({ intent: 'unknown', lang });

  const items = extractItems(tokens, amountIndex, match.span);
  const needs = [];
  let name = match.name;
  let isNewName = false;
  if (match.candidates.length) {
    needs.push('name');
  } else if (!name) {
    name = extractNewName(tokens);
    if (name) { isNewName = true; needs.push('confirm_new_customer'); } else needs.push('name');
  }
  if (!amount) needs.push('amount');
  return result({ intent: money, name, isNewName, amount, items, lang, needs, candidates: match.candidates });
}
