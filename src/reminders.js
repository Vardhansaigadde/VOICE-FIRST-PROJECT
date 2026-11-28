// Reminder message text and WhatsApp links.

export function formatINR(n) {
  return Math.round(Number(n) || 0).toLocaleString('en-IN');
}

export function reminderMessage({ name, balance, shopName, lang = 'hi' }) {
  const amount = formatINR(balance);
  if (lang === 'en') {
    return `Hello ${name}, you have Rs ${amount} due at ${shopName}. Please pay when convenient. Thank you.`;
  }
  return `Namaste ${name} ji, ${shopName} par aapka ${amount} rupaye baaki hai. Jab suvidha ho, kripya bhugtan karein. Dhanyavaad.`;
}

export function waLink(phone, message) {
  if (!phone) return null;
  return `https://wa.me/91${phone}?text=${encodeURIComponent(message)}`;
}

/** Reminder list for every customer who owes money (state comes from Store#state). */
export function buildReminders(state) {
  const { shopName, replyLang } = state.settings;
  return state.customers
    .filter((c) => c.balance > 0)
    .map((c) => {
      const lang = replyLang === 'en' ? 'en' : replyLang === 'hi' ? 'hi' : c.lang || 'hi';
      const message = reminderMessage({ name: c.name, balance: c.balance, shopName, lang });
      return { customerId: c.id, name: c.name, phone: c.phone || null, balance: c.balance, message, waLink: waLink(c.phone, message) };
    });
}
