// Hindi / English number words -> integers.
// Plain ES module with no Node-only imports: it is also served to the browser at /lib/numbers.js.

const UNITS = {
  // Hindi (romanised, with common spelling variants)
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, panc: 5,
  chhe: 6, chhah: 6, chah: 6, che: 6, chhay: 6, cheh: 6, saat: 7, sat: 7, aath: 8, aat: 8,
  nau: 9, das: 10, gyarah: 11, gyaarah: 11, barah: 12, baarah: 12, terah: 13,
  chaudah: 14, pandrah: 15, pandraa: 15, solah: 16, satrah: 17, atharah: 18, unnis: 19,
  bees: 20, bis: 20, pachchis: 25, pachis: 25, tees: 30, tis: 30, chalis: 40, chaalis: 40,
  pachas: 50, pachaas: 50, saath: 60, sattar: 70, pachattar: 75, assi: 80, nabbe: 90, nabe: 90,
  dedh: 1.5, derh: 1.5, dhai: 2.5, dhaai: 2.5, dhaee: 2.5,
  // English
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40,
  fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

// Multipliers below 1000 scale the running group; 1000 and above close the group.
const MULTIPLIERS = {
  sau: 100, so: 100, sao: 100, hundred: 100,
  hazaar: 1000, hazar: 1000, hajar: 1000, hajaar: 1000, hazaaar: 1000, thousand: 1000,
  lakh: 100000, lac: 100000, laakh: 100000, lakhs: 100000,
};

// sava / saade add a fraction to the next unit ("saade teen sau" = 3.5 x 100).
const FRACTIONS = { sava: 0.25, sawa: 0.25, saade: 0.5, sade: 0.5, saadhe: 0.5, sadhe: 0.5, saarhe: 0.5 };

// Words that are also ordinary Hindi/English words. Alone they are never read as numbers
// ("likh do" must not become "likh 2"); they only count as part of a longer number phrase.
const AMBIGUOUS = new Set(['do', 'so', 'saath', 'sat', 'tin', 'che', 'bis', 'tis', 'aat']);

const isDigits = (w) => /^\d+$/.test(w);
const kind = (w) => {
  if (isDigits(w)) return 'unit';
  if (w in UNITS) return 'unit';
  if (w in MULTIPLIERS) return 'mult';
  if (w in FRACTIONS) return 'frac';
  if (w === 'and') return 'and';
  return null;
};
const unitValue = (w) => (isDigits(w) ? Number(w) : UNITS[w]);

/** Evaluate a list of number tokens, e.g. ["paanch","sau","pachaas"] -> 550. */
function evaluate(tokens) {
  let total = 0;
  let group = 0;
  let frac = 0;
  for (const w of tokens) {
    const k = kind(w);
    if (k === 'unit') {
      group += unitValue(w) + frac;
      frac = 0;
    } else if (k === 'frac') {
      frac = FRACTIONS[w];
    } else if (k === 'mult') {
      const m = MULTIPLIERS[w];
      if (m >= 1000) {
        total += (group || 1) * m;
        group = 0;
      } else {
        group = (group || 1) * m;
      }
    }
  }
  return Math.round(total + group);
}

/**
 * Split a token list into number phrases. A unit may follow another unit only for
 * English "twenty five" style (tens + single digit); otherwise it starts a new phrase.
 */
function canExtend(phrase, w) {
  const k = kind(w);
  if (!k) return false;
  if (phrase.length === 0) {
    if (k === 'mult' && (w === 'so' || w === 'sao')) return false; // "so" alone is English "so"
    return k !== 'and';
  }
  const prev = phrase[phrase.length - 1];
  const pk = kind(prev);
  if (k === 'and') return pk === 'mult';
  if (k === 'frac') return pk === 'mult';
  if (k === 'mult') return pk === 'unit' || pk === 'mult';
  // k === 'unit'
  if (pk === 'mult' || pk === 'frac' || pk === 'and') return true;
  const pv = unitValue(prev);
  const v = unitValue(w);
  return !isDigits(prev) && !isDigits(w) && pv >= 20 && pv % 10 === 0 && v < 10;
}

function isRealNumber(phrase) {
  if (phrase.length === 0) return false;
  if (phrase.length === 1 && AMBIGUOUS.has(phrase[0])) return false;
  if (phrase.every((w) => kind(w) === 'frac' || kind(w) === 'and')) return false;
  return true;
}

/** Remove thousands separators from digit groups: "1,200" -> "1200", "1,25,000" -> "125000". */
export function stripDigitCommas(text) {
  return String(text).replace(/(\d),(?=\d)/g, '$1');
}

/**
 * Replace every number phrase in a (lower-case, space separated) sentence with digits.
 * "ramesh ne do sau ka doodh liya" -> "ramesh ne 200 ka doodh liya"
 */
export function wordsToNumbers(text) {
  const words = stripDigitCommas(String(text ?? '')).split(/\s+/).filter(Boolean);
  const out = [];
  let phrase = [];
  const flush = () => {
    // Drop a trailing "and" ("two hundred and") - it belongs to the sentence, not the number.
    let tail = null;
    if (phrase.length && phrase[phrase.length - 1] === 'and') tail = phrase.pop();
    if (isRealNumber(phrase)) out.push(String(evaluate(phrase)));
    else out.push(...phrase);
    if (tail) out.push(tail);
    phrase = [];
  };
  for (const raw of words) {
    const w = raw.toLowerCase();
    if (canExtend(phrase, w)) {
      phrase.push(w);
    } else {
      flush();
      if (canExtend(phrase, w)) phrase.push(w);
      else out.push(raw);
    }
  }
  flush();
  return out.join(' ');
}

/** First whole number in a piece of text (words or digits), or null. */
export function parseNumber(text) {
  const converted = wordsToNumbers(String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s,]/gu, ' '));
  const m = converted.match(/\b\d+\b/);
  return m ? Number(m[0]) : null;
}
