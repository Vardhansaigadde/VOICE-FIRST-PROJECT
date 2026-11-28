// Load/save db.json and apply ledger actions. Balances are always computed, never stored.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const MAX_AMOUNT = 1000000; // 10,00,000

export function emptyDb() {
  return { settings: { shopName: 'Sharma Kirana Store', replyLang: 'auto' }, customers: [], entries: [] };
}

const newId = (prefix) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;

export class StoreError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function isValidDb(db) {
  return db && typeof db === 'object' && Array.isArray(db.customers) && Array.isArray(db.entries) && db.settings && typeof db.settings === 'object';
}

export function validAmount(amount) {
  return Number.isInteger(amount) && amount > 0 && amount <= MAX_AMOUNT;
}

export class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'db.json');
    this.db = emptyDb();
  }

  /** Load db.json. Missing -> empty db. Corrupt -> keep a .bak copy and start empty. */
  load() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    if (!fs.existsSync(this.file)) {
      this.db = emptyDb();
      return this;
    }
    const raw = fs.readFileSync(this.file, 'utf8');
    try {
      const db = JSON.parse(raw);
      if (!isValidDb(db)) throw new Error('bad shape');
      this.db = { ...emptyDb(), ...db, settings: { ...emptyDb().settings, ...db.settings } };
    } catch {
      fs.writeFileSync(`${this.file}.${Date.now()}.bak`, raw);
      console.warn('db.json was corrupt; saved a .bak copy and started with an empty database');
      this.db = emptyDb();
    }
    return this;
  }

  /** Atomic write: temp file in the same folder, then rename over db.json. */
  save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.db, null, 2));
    fs.renameSync(tmp, this.file);
  }

  // ---- queries -----------------------------------------------------------

  customerNames() {
    return this.db.customers.map((c) => c.name);
  }

  findById(id) {
    return this.db.customers.find((c) => c.id === id) || null;
  }

  findByName(name) {
    const n = String(name || '').trim().toLowerCase();
    return this.db.customers.find((c) => c.name.toLowerCase() === n) || null;
  }

  entriesFor(customerId) {
    return this.db.entries.filter((e) => e.customerId === customerId);
  }

  balance(customerId) {
    return this.entriesFor(customerId).reduce((sum, e) => sum + (e.type === 'credit' ? e.amount : -e.amount), 0);
  }

  lastEntry(customerId) {
    const list = this.entriesFor(customerId);
    return list.length ? list[list.length - 1] : null;
  }

  state() {
    const customers = this.db.customers
      .map((c) => {
        const last = this.lastEntry(c.id);
        return {
          ...c,
          balance: this.balance(c.id),
          lastEntryAt: last ? last.createdAt : null,
          lastEntry: last ? { type: last.type, amount: last.amount, items: last.items } : null,
        };
      })
      .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
    const owing = customers.filter((c) => c.balance > 0);
    // "Today" = entries since local midnight on the server.
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const todays = this.db.entries.filter((e) => new Date(e.createdAt) >= midnight);
    const sum = (type) => todays.filter((e) => e.type === type).reduce((s, e) => s + e.amount, 0);
    return {
      settings: { ...this.db.settings },
      customers,
      total: owing.reduce((s, c) => s + c.balance, 0),
      count: owing.length,
      today: { credit: sum('credit'), payment: sum('payment'), entries: todays.length },
    };
  }

  customerDetail(id) {
    const customer = this.findById(id);
    if (!customer) return null;
    const entries = this.entriesFor(id).slice().reverse();
    return { customer, balance: this.balance(id), entries };
  }

  // ---- mutations (each one saves) ---------------------------------------

  addCustomer({ name, phone = null, lang = 'hi' }) {
    const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!clean) throw new StoreError('bad_name', 'Name is required');
    const existing = this.findByName(clean);
    if (existing) {
      if (phone && !existing.phone) { existing.phone = phone; this.save(); }
      return { customer: existing, created: false };
    }
    const customer = { id: newId('c'), name: clean, phone: phone || null, lang: lang === 'en' ? 'en' : 'hi', createdAt: new Date().toISOString() };
    this.db.customers.push(customer);
    this.save();
    return { customer, created: true };
  }

  updateCustomer(id, { phone, name }) {
    const c = this.findById(id);
    if (!c) throw new StoreError('not_found', 'Customer not found');
    if (phone !== undefined) {
      const digits = String(phone || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
      if (digits && digits.length !== 10) throw new StoreError('bad_phone', 'Phone must have 10 digits');
      c.phone = digits || null;
    }
    if (name !== undefined && String(name).trim()) c.name = String(name).trim().slice(0, 60);
    this.save();
    return c;
  }

  addEntry({ customerId, type, amount, items = null, spoken = '', createdAt }) {
    if (!this.findById(customerId)) throw new StoreError('not_found', 'Customer not found');
    if (type !== 'credit' && type !== 'payment') throw new StoreError('bad_type', 'Type must be credit or payment');
    if (!validAmount(amount)) throw new StoreError('bad_amount', 'Amount must be a whole number from 1 to 10,00,000');
    const entry = {
      id: newId('e'), customerId, type, amount,
      items: items ? String(items).slice(0, 100) : null,
      spoken: String(spoken || '').slice(0, 300),
      createdAt: createdAt || new Date().toISOString(),
    };
    this.db.entries.push(entry);
    this.save();
    return entry;
  }

  /** Remove the most recent entry. Returns it, or null if there is nothing to undo. */
  undoLast() {
    const entry = this.db.entries.pop() || null;
    if (entry) this.save();
    return entry;
  }

  updateSettings({ shopName, replyLang }) {
    if (shopName !== undefined) {
      const s = String(shopName).trim().slice(0, 60);
      if (!s) throw new StoreError('bad_name', 'Shop name cannot be empty');
      this.db.settings.shopName = s;
    }
    if (replyLang !== undefined) {
      if (!['auto', 'hi', 'en'].includes(replyLang)) throw new StoreError('bad_lang', 'replyLang must be auto, hi or en');
      this.db.settings.replyLang = replyLang;
    }
    this.save();
    return this.db.settings;
  }

  reset() {
    const settings = { ...this.db.settings };
    this.db = { ...emptyDb(), settings };
    this.save();
  }

  replaceAll(db) {
    this.db = db;
    this.save();
  }
}

/** Demo data: entries spread over the last 20 days so the list looks realistic. */
export function demoDb(now = Date.now()) {
  const day = 24 * 60 * 60 * 1000;
  const at = (daysAgo, hour = 10) => {
    const d = new Date(now - daysAgo * day);
    d.setHours(hour, (daysAgo * 7) % 60, 0, 0);
    return d.toISOString();
  };
  const db = emptyDb();
  db.settings.shopName = 'Sharma Kirana Store';
  const people = [
    ['Ramesh', '9876543210', [
      [20, 'credit', 200, 'atta', 'Ramesh ne 200 ka atta liya'],
      [16, 'credit', 150, 'tel', 'Ramesh ko 150 ka tel diya'],
      [12, 'payment', 300, null, 'Ramesh ne 300 diye'],
      [9, 'credit', 120, 'chini', 'Ramesh ne 120 ki chini li'],
      [4, 'credit', 60, 'doodh', 'Ramesh ne 60 ka doodh liya'],
      [0, 'credit', 920, 'mahine ka saaman', 'Ramesh ne 920 ka mahine ka saaman liya'],
    ]],
    ['Sunita', '9812345678', [
      [18, 'credit', 240, 'chawal', 'Sunita ne 240 ka chawal liya'],
      [10, 'credit', 180, 'dal', 'Sunita ko 180 ki dal di'],
      [3, 'credit', 220, 'sabun aur tel', 'Sunita ne 220 ka sabun aur tel liya'],
    ]],
    ['Mohan', null, [
      [19, 'credit', 1500, 'saaman', 'Mohan ne dedh hazaar ka saaman liya'],
      [11, 'credit', 450, 'ghee', 'Mohan ne 450 ka ghee liya'],
      [6, 'payment', 400, null, 'Mohan se 400 mile'],
      [1, 'credit', 800, 'rashan', 'Mohan ne 800 ka rashan liya'],
    ]],
    ['Priya Sharma', '9898989898', [
      [15, 'credit', 350, 'biscuit aur namkeen', 'Priya ne 350 ka biscuit aur namkeen liya'],
      [8, 'credit', 250, 'masale', 'Priya ne 250 ke masale liye'],
      [2, 'payment', 600, null, 'Priya ne 600 diye'],
    ]],
    ['Abdul', '9765432109', [
      [14, 'credit', 300, 'chai patti', 'Abdul ne 300 ki chai patti li'],
      [5, 'credit', 180, 'anda', 'Abdul ne 180 ke ande liye'],
    ]],
  ];
  const all = [];
  people.forEach(([name, phone, entries], i) => {
    const id = `c_demo${i + 1}`;
    db.customers.push({ id, name, phone, lang: 'hi', createdAt: at(21) });
    entries.forEach(([daysAgo, type, amount, items, spoken], j) => {
      all.push({ id: `e_demo${i + 1}${j}`, customerId: id, type, amount, items, spoken, createdAt: at(daysAgo, 9 + ((i + j) % 9)) });
    });
  });
  db.entries = all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return db;
}
