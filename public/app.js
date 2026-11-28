// Udhaar Bolo UI: hash routing, rendering, mic handling. The server is the source of truth.
import { parse } from '/lib/parser.js';
import * as voice from './voice.js';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');

const app = {
  state: null,
  aiEnabled: false,
  pending: null, // clarification the server is waiting for
  muted: localStorage.getItem('udhaar.muted') === '1',
  inputMode: 'type', // 'voice' | 'type' - follow-up questions re-open the mic only after voice input
  namePrefix: null, // set by the "Bolo" shortcut on a customer page
  undoTimer: null,
  card: null, // last confirmation card, re-rendered when coming back home
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const inr = (n) => Number(n || 0).toLocaleString('en-IN');
const initial = (name) => esc(String(name || '?').trim().charAt(0).toUpperCase());

function dayLabel(iso) {
  if (!iso) return 'Koi entry nahi';
  const d = new Date(iso);
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(new Date()) - start(d)) / 86400000);
  if (diff === 0) return 'aaj';
  if (diff === 1) return 'kal';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

const timeLabel = (iso) => {
  const d = new Date(iso);
  return `${dayLabel(iso)}, ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;
};

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

let toastTimer = null;
function toast(msg, ms = 3500) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

const ICONS = {
  mic: '<svg viewBox="0 0 24 24" width="52" height="52" aria-hidden="true"><path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11h-2Z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" width="44" height="44" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>',
  soundOn: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M3 10v4h4l5 5V5L7 10H3Zm13.5 2A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4ZM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6Z"/></svg>',
  soundOff: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M16.5 12A4.5 4.5 0 0 0 14 8v2.2l2.4 2.4.1-.6ZM19 12a7 7 0 0 1-.6 2.8l1.5 1.5A9 9 0 0 0 14 3.2v2.1a7 7 0 0 1 5 6.7ZM4.3 3 3 4.3 7.7 9H3v6h4l5 5v-6.7l4.3 4.3c-.7.5-1.4.9-2.3 1.2v2.1a9 9 0 0 0 3.7-1.8l2 2 1.3-1.3L4.3 3ZM12 4 9.9 6.1 12 8.2V4Z"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20v-2Z"/></svg>',
};

const CARD_ICON = { credit: '🧾', payment: '✅', info: 'ℹ️', question: '❓', error: '⚠️' };

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

function renderHeader() {
  $('#shopName').textContent = app.state?.settings.shopName || 'Udhaar Bolo';
  const btn = $('#muteBtn');
  btn.innerHTML = app.muted ? ICONS.soundOff : ICONS.soundOn;
  btn.setAttribute('aria-pressed', String(app.muted));
  btn.setAttribute('aria-label', app.muted ? 'Voice replies off' : 'Voice replies on');
  btn.classList.toggle('muted', app.muted);
}

$('#muteBtn').addEventListener('click', () => {
  app.muted = !app.muted;
  localStorage.setItem('udhaar.muted', app.muted ? '1' : '0');
  if (app.muted) voice.cancelSpeech();
  renderHeader();
  toast(app.muted ? 'Awaaz band (voice replies off)' : 'Awaaz chalu (voice replies on)', 1800);
});

// ---------------------------------------------------------------------------
// Home screen
// ---------------------------------------------------------------------------

const EXAMPLES = ['Ramesh ne 200 ka atta liya', 'Ramesh ne 500 diye', 'Ramesh ka kitna baaki hai?', 'Sabko reminder bhejo'];

function renderHome() {
  view.innerHTML = `
    <section class="total-card" aria-live="polite">
      <div class="total-label">Kul baaki <span>/ Total due</span></div>
      <div class="total-amount" id="totalAmount"></div>
      <div class="total-sub" id="totalSub"></div>
    </section>

    ${voice.canListen ? '' : '<div class="banner" role="note">🎙️ Voice works in Chrome or Edge. You can type the same sentence here.</div>'}

    <section class="mic-area">
      <button class="mic" id="micBtn" type="button" aria-label="Tap to speak" ${voice.canListen ? '' : 'disabled'}>${ICONS.mic}</button>
      <div class="mic-label" id="micLabel">Bolne ke liye dabaiye <span>/ Tap to speak</span></div>
      <div class="transcript" id="transcript" aria-live="polite"></div>
    </section>

    <div id="cardSlot"></div>

    <form class="type-form" id="typeForm" autocomplete="off">
      <label class="sr-only" for="textInput">Type a sentence</label>
      <input id="textInput" name="text" type="text" enterkeyhint="send" placeholder="Ya likhiye… / Or type" maxlength="300">
      <button class="btn btn-secondary" type="submit">Send</button>
    </form>
    <div class="chips" aria-label="Examples">
      ${EXAMPLES.map((e) => `<button type="button" class="chip" data-example="${esc(e)}">${esc(e)}</button>`).join('')}
    </div>

    <section class="list-section">
      <div class="section-head">
        <h2>Customers</h2>
        <a class="link-btn" href="#/reminders">📲 Reminders</a>
      </div>
      <div id="customerList"></div>
    </section>`;

  $('#micBtn').addEventListener('click', onMicTap);
  $('#typeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#textInput');
    const text = input.value.trim();
    if (!text && !app.pending) return;
    input.value = '';
    app.inputMode = 'type';
    submit([text]);
  });
  view.querySelectorAll('.chip').forEach((chip) =>
    chip.addEventListener('click', () => {
      const input = $('#textInput');
      input.value = chip.dataset.example;
      input.focus();
    }));
  updateHome();
  renderCard(app.card);
  if (app.namePrefix) {
    $('#textInput').value = `${app.namePrefix} `;
  }
}

function updateHome() {
  if (!$('#totalAmount') || !app.state) return;
  const { total, count, customers } = app.state;
  $('#totalAmount').textContent = `₹${inr(total)}`;
  $('#totalSub').textContent = count
    ? `${count} customer${count === 1 ? '' : 's'} se baaki · ${count} owe money`
    : 'Kisi ka baaki nahi · Nobody owes money';
  const list = $('#customerList');
  if (!customers.length) {
    list.innerHTML = `
      <div class="empty">
        <div class="empty-emoji" aria-hidden="true">📒</div>
        <p><strong>Khata khali hai.</strong><br>Mic dabaiye aur boliye: <em>"Ramesh ne 200 ka atta liya"</em></p>
        <p class="muted">The book is empty. Speak your first entry, or load sample data to try it out.</p>
        <button class="btn btn-primary" type="button" id="demoBtn">Load demo data</button>
      </div>`;
    $('#demoBtn').addEventListener('click', loadDemo);
    return;
  }
  list.innerHTML = `<ul class="customers">${customers.map((c) => `
    <li><a class="customer-row" href="#/c/${esc(c.id)}">
      <span class="avatar" aria-hidden="true">${initial(c.name)}</span>
      <span class="c-main"><span class="c-name">${esc(c.name)}</span><span class="c-date">${esc(dayLabel(c.lastEntryAt))}</span></span>
      <span class="c-bal ${c.balance > 0 ? 'due' : c.balance < 0 ? 'adv' : 'zero'}">${c.balance < 0 ? `+₹${inr(-c.balance)} adv` : `₹${inr(c.balance)}`}</span>
    </a></li>`).join('')}</ul>`;
}

// ---------------------------------------------------------------------------
// Confirmation / question card
// ---------------------------------------------------------------------------

function renderCard(card) {
  const slot = $('#cardSlot');
  if (!slot) return;
  clearInterval(app.undoTimer);
  if (!card) {
    slot.innerHTML = '';
    return;
  }
  let actions = '';
  if (card.kind === 'question' && app.pending) {
    if (card.need === 'confirm_new_customer') {
      actions = `<button class="btn btn-primary" data-answer="yes">Haan, jodo / Yes</button><button class="btn btn-secondary" data-answer="no">Nahi / No</button>`;
    } else if (card.need === 'name' && app.pending.candidates?.length) {
      actions = app.pending.candidates.map((c) => `<button class="btn btn-secondary" data-choice="${esc(c)}">${esc(c)}</button>`).join('');
    } else {
      actions = `<span class="hint">${card.need === 'amount' ? 'Rakam boliye ya likhiye / Say or type the amount' : 'Naam boliye ya likhiye / Say or type the name'}</span>`;
    }
    actions += '<button class="btn btn-ghost" data-cancel>Cancel</button>';
  } else if (card.undoable && card.expiresAt > Date.now()) {
    actions = `<button class="btn btn-undo" data-undo>↩ Undo <span class="countdown"></span></button>`;
  }
  slot.innerHTML = `
    <div class="card card-${card.kind}" role="status">
      <div class="card-icon" aria-hidden="true">${CARD_ICON[card.kind] || 'ℹ️'}</div>
      <div class="card-body">
        ${card.heard ? `<div class="card-heard">“${esc(card.heard)}”</div>` : ''}
        <div class="card-text">${esc(card.text)}</div>
        ${actions ? `<div class="card-actions">${actions}</div>` : ''}
      </div>
    </div>`;

  slot.querySelectorAll('[data-answer]').forEach((b) => b.addEventListener('click', () => submit([''], { answer: b.dataset.answer })));
  slot.querySelectorAll('[data-choice]').forEach((b) => b.addEventListener('click', () => submit([b.dataset.choice], { choice: b.dataset.choice })));
  slot.querySelector('[data-cancel]')?.addEventListener('click', () => {
    app.pending = null;
    voice.stopListening();
    showCard({ kind: 'info', text: 'Theek hai, chhod diya. / Cancelled.' });
  });
  const undoBtn = slot.querySelector('[data-undo]');
  if (undoBtn) {
    undoBtn.addEventListener('click', undoLast);
    const tick = () => {
      const left = Math.ceil((card.expiresAt - Date.now()) / 1000);
      if (left <= 0) {
        clearInterval(app.undoTimer);
        undoBtn.remove();
        card.undoable = false;
        return;
      }
      undoBtn.querySelector('.countdown').textContent = `${left}s`;
    };
    tick();
    app.undoTimer = setInterval(tick, 250);
  }
}

function showCard(card) {
  app.card = card;
  renderCard(card);
}

// ---------------------------------------------------------------------------
// Sending commands
// ---------------------------------------------------------------------------

/** Order speech alternatives: the first one our own parser understands goes first. */
function rankAlternatives(alternatives) {
  if (app.pending || alternatives.length < 2) return alternatives;
  const names = (app.state?.customers || []).map((c) => c.name);
  const understood = alternatives.filter((a) => parse(a, names).intent !== 'unknown');
  return [...understood, ...alternatives.filter((a) => !understood.includes(a))];
}

/** Add the customer name from the "Bolo" shortcut when the sentence does not name anyone. */
function withNamePrefix(text) {
  if (!app.namePrefix || app.pending) return text;
  const names = (app.state?.customers || []).map((c) => c.name);
  const p = parse(text, names);
  const prefix = app.namePrefix;
  app.namePrefix = null;
  if (p.name && !p.isNewName) return text;
  return `${prefix} ${text}`;
}

let busy = false;
async function submit(alternatives, extra = {}) {
  if (busy) return;
  busy = true;
  const ranked = rankAlternatives(alternatives).map(withNamePrefix);
  try {
    let res = null;
    let heard = ranked[0];
    for (const text of ranked) {
      const body = { text };
      if (app.pending) body.confirm = { ...app.pending, ...extra };
      res = await api('POST', '/api/command', body);
      heard = text;
      if (res.status !== 'unknown') break; // otherwise try the next alternative
    }
    handleResult(res, heard);
  } catch (err) {
    showCard({ kind: 'error', text: `Server se baat nahi ho payi. ${err.message}` });
  } finally {
    busy = false;
  }
}

function handleResult(res, heard) {
  app.state = res.state;
  const transcript = $('#transcript');
  if (transcript && heard && app.inputMode === 'voice') {
    transcript.textContent = `“${heard}”`;
    transcript.classList.add('final');
  }
  renderHeader();
  updateHome();
  if (res.status === 'needs') {
    app.pending = res.pending;
    showCard({ kind: 'question', need: res.need, text: res.reply, heard });
    // Re-open the mic after the question is spoken, so the shopkeeper can just answer.
    say(res.reply, res.replyLang, () => {
      const onHome = ['', '#', '#/'].includes(location.hash);
      if (app.inputMode === 'voice' && app.pending && voice.canListen && onHome) voice.startListening();
    });
    return;
  }
  app.pending = null;
  const kind = res.status === 'unknown' ? 'info' : res.kind || 'info';
  showCard({ kind, text: res.reply, heard, undoable: !!res.undoable, expiresAt: Date.now() + 8000 });
  say(res.reply, res.replyLang);
  if (res.intent === 'reminders') setTimeout(() => { location.hash = '#/reminders'; }, 1400);
}

function say(text, lang, onEnd) {
  voice.speak(text, lang, { muted: app.muted, onEnd });
}

async function undoLast() {
  try {
    const res = await api('POST', '/api/undo');
    app.state = res.state;
    app.pending = null;
    updateHome();
    showCard({ kind: 'info', text: res.reply });
    say(res.reply, res.replyLang);
  } catch (err) {
    toast(err.message);
  }
}

async function loadDemo() {
  try {
    const res = await api('POST', '/api/demo');
    app.state = res.state;
    app.pending = null;
    app.card = null;
    renderHeader();
    toast('Demo data load ho gaya ✓');
    route();
  } catch (err) {
    toast(err.message);
  }
}

// ---------------------------------------------------------------------------
// Mic
// ---------------------------------------------------------------------------

function setMicUi(listening) {
  const btn = $('#micBtn');
  if (!btn) return;
  btn.classList.toggle('listening', listening);
  btn.innerHTML = listening ? ICONS.stop : ICONS.mic;
  btn.setAttribute('aria-label', listening ? 'Stop listening' : 'Tap to speak');
  $('#micLabel').innerHTML = listening ? 'Sun raha hoon… <span>/ Listening…</span>' : 'Bolne ke liye dabaiye <span>/ Tap to speak</span>';
}

function onMicTap() {
  if (voice.isListening()) {
    voice.stopListening();
    return;
  }
  app.inputMode = 'voice';
  voice.setRecognitionLang(app.state?.settings.replyLang);
  voice.startListening();
}

voice.initRecognition({
  onStart: () => {
    setMicUi(true);
    const t = $('#transcript');
    if (t) { t.textContent = ''; t.classList.remove('final'); }
  },
  onInterim: (text) => {
    const t = $('#transcript');
    if (t) t.textContent = `${text}…`;
  },
  onFinal: (alternatives) => {
    const t = $('#transcript');
    if (t) { t.textContent = `“${alternatives[0]}”`; t.classList.add('final'); }
    app.inputMode = 'voice';
    submit(alternatives);
  },
  onError: (msg) => {
    const t = $('#transcript');
    if (t) { t.textContent = msg; t.classList.remove('final'); }
    else toast(msg);
  },
  onEnd: () => setMicUi(false),
});

// ---------------------------------------------------------------------------
// Customer detail
// ---------------------------------------------------------------------------

async function renderCustomer(id) {
  view.innerHTML = '<div class="loading">Loading…</div>';
  let data;
  try {
    data = await api('GET', `/api/customers/${encodeURIComponent(id)}`);
  } catch {
    view.innerHTML = `<div class="page"><a class="back" href="#/">${ICONS.back} Back</a><div class="empty"><p>Customer nahi mila. / Customer not found.</p></div></div>`;
    return;
  }
  const { customer: c, balance, entries } = data;
  const reminder = (await api('GET', '/api/reminders').catch(() => [])).find((r) => r.customerId === c.id);
  view.innerHTML = `
    <div class="page">
      <a class="back" href="#/">${ICONS.back} Back</a>
      <section class="detail-head">
        <span class="avatar avatar-lg" aria-hidden="true">${initial(c.name)}</span>
        <div>
          <h1>${esc(c.name)}</h1>
          ${c.phone ? `<a class="phone" href="tel:+91${esc(c.phone)}">📞 ${esc(c.phone)}</a>` : '<span class="muted">Number nahi hai</span>'}
        </div>
      </section>
      <section class="balance-box ${balance > 0 ? 'due' : balance < 0 ? 'adv' : 'zero'}">
        <div class="total-label">${balance < 0 ? 'Advance' : 'Baaki <span>/ Due</span>'}</div>
        <div class="total-amount">₹${inr(Math.abs(balance))}</div>
      </section>
      <div class="detail-actions">
        ${reminder?.waLink
          ? `<a class="btn btn-wa" href="${esc(reminder.waLink)}" target="_blank" rel="noopener">WhatsApp reminder</a>`
          : `<button class="btn btn-secondary" type="button" disabled title="${balance > 0 ? 'No phone number' : 'Nothing due'}">WhatsApp reminder</button>`}
        <button class="btn btn-primary" type="button" id="boloBtn">🎙️ Bolo</button>
      </div>
      <h2>History</h2>
      ${entries.length ? `<ul class="history">${entries.map((e) => `
        <li class="entry">
          <span class="badge badge-${e.type}" aria-label="${e.type}">${e.type === 'credit' ? '+' : '−'}</span>
          <div class="e-main">
            <div class="e-top"><span class="e-items">${esc(e.items || (e.type === 'credit' ? 'Udhaar' : 'Payment / Jama'))}</span><span class="e-amt ${e.type}">₹${inr(e.amount)}</span></div>
            <div class="e-time">${esc(timeLabel(e.createdAt))}</div>
            ${e.spoken ? `<div class="e-spoken">“${esc(e.spoken)}”</div>` : ''}
          </div>
        </li>`).join('')}</ul>` : '<p class="muted">Abhi koi entry nahi. / No entries yet.</p>'}
    </div>`;
  $('#boloBtn').addEventListener('click', () => {
    app.namePrefix = c.name;
    app.pending = null;
    app.card = null;
    location.hash = '#/';
    if (voice.canListen) {
      app.inputMode = 'voice';
      voice.setRecognitionLang(app.state?.settings.replyLang);
      voice.startListening(); // still inside the click, so the browser allows it
    }
  });
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

async function renderReminders() {
  view.innerHTML = '<div class="loading">Loading…</div>';
  const list = await api('GET', '/api/reminders').catch(() => null);
  if (!list) {
    view.innerHTML = '<div class="page"><p>Reminders load nahi hue.</p></div>';
    return;
  }
  view.innerHTML = `
    <div class="page">
      <a class="back" href="#/">${ICONS.back} Back</a>
      <h1>Reminders</h1>
      <p class="muted">Jinka paisa baaki hai, unhe WhatsApp par yaad dilaiye. / Remind everyone who owes money.</p>
      ${list.length ? `<ul class="reminders">${list.map((r) => `
        <li class="reminder">
          <div class="r-head"><span class="avatar" aria-hidden="true">${initial(r.name)}</span><a class="r-name" href="#/c/${esc(r.customerId)}">${esc(r.name)}</a><span class="c-bal due">₹${inr(r.balance)}</span></div>
          <p class="r-msg">${esc(r.message)}</p>
          ${r.waLink
            ? `<a class="btn btn-wa" href="${esc(r.waLink)}" target="_blank" rel="noopener">Send on WhatsApp</a>`
            : `<form class="add-phone" data-id="${esc(r.customerId)}">
                <span class="no-phone">Number nahi hai</span>
                <label class="sr-only" for="ph-${esc(r.customerId)}">Phone number for ${esc(r.name)}</label>
                <input id="ph-${esc(r.customerId)}" type="tel" inputmode="numeric" placeholder="10-digit number" maxlength="14" required>
                <button class="btn btn-secondary" type="submit">Add</button>
              </form>`}
        </li>`).join('')}</ul>` : '<div class="empty"><div class="empty-emoji" aria-hidden="true">🎉</div><p>Kisi ka paisa baaki nahi hai. / Nobody owes money.</p></div>'}
    </div>`;
  view.querySelectorAll('.add-phone').forEach((form) =>
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('PUT', `/api/customers/${encodeURIComponent(form.dataset.id)}`, { phone: form.querySelector('input').value });
        app.state = res.state;
        toast('Number save ho gaya ✓');
        renderReminders();
      } catch (err) {
        toast(err.message);
      }
    }));
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function renderSettings() {
  const s = app.state?.settings || { shopName: '', replyLang: 'auto' };
  view.innerHTML = `
    <div class="page">
      <a class="back" href="#/">${ICONS.back} Back</a>
      <h1>Settings</h1>
      <form class="setting" id="shopForm">
        <label for="shopInput">Dukaan ka naam / Shop name</label>
        <div class="row"><input id="shopInput" type="text" maxlength="60" required value="${esc(s.shopName)}"><button class="btn btn-primary" type="submit">Save</button></div>
      </form>
      <fieldset class="setting">
        <legend>Jawab ki bhasha / Reply language</legend>
        <div class="segmented" role="radiogroup">
          ${[['auto', 'Auto'], ['hi', 'Hindi'], ['en', 'English']].map(([v, l]) => `
            <label><input type="radio" name="replyLang" value="${v}" ${s.replyLang === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}
        </div>
        <p class="muted small">Auto: aap jis bhasha mein bolenge, usi mein jawab. Hindi also listens in hi-IN, English in en-IN.</p>
      </fieldset>
      <div class="setting">
        <div class="label">Data</div>
        <div class="row wrap">
          <button class="btn btn-secondary" type="button" id="demoBtn">Load demo data</button>
          <button class="btn btn-danger" type="button" id="resetBtn">Reset all data</button>
        </div>
        <div id="resetConfirm"></div>
      </div>
      <div class="setting">
        <div class="label">AI</div>
        <p class="ai-status ${app.aiEnabled ? 'on' : ''}">${app.aiEnabled ? '🟢 AI fallback: on' : '⚪ AI key not set, using built-in parser'}</p>
      </div>
    </div>`;
  $('#shopForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveSettings({ shopName: $('#shopInput').value });
  });
  view.querySelectorAll('input[name="replyLang"]').forEach((r) => r.addEventListener('change', () => saveSettings({ replyLang: r.value })));
  $('#demoBtn').addEventListener('click', async () => {
    await loadDemo();
    location.hash = '#/';
  });
  $('#resetBtn').addEventListener('click', () => {
    $('#resetConfirm').innerHTML = `
      <div class="confirm-box" role="alertdialog" aria-label="Confirm reset">
        <p><strong>Pakka?</strong> Saare customers aur entries mit jayenge. / This deletes all customers and entries.</p>
        <div class="row"><button class="btn btn-danger" type="button" id="resetYes">Haan, sab mitao</button><button class="btn btn-ghost" type="button" id="resetNo">Cancel</button></div>
      </div>`;
    $('#resetNo').addEventListener('click', () => { $('#resetConfirm').innerHTML = ''; });
    $('#resetYes').addEventListener('click', async () => {
      try {
        const res = await api('POST', '/api/reset');
        app.state = res.state;
        app.card = null;
        app.pending = null;
        toast('Sab data mita diya.');
        location.hash = '#/';
      } catch (err) {
        toast(err.message);
      }
    });
  });
}

async function saveSettings(patch) {
  try {
    const res = await api('PUT', '/api/settings', patch);
    app.state = res.state;
    renderHeader();
    toast('Save ho gaya ✓', 1500);
  } catch (err) {
    toast(err.message);
  }
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

function route() {
  const hash = location.hash.replace(/^#/, '') || '/';
  if (hash !== '/' && voice.isListening()) voice.stopListening();
  const detail = hash.match(/^\/c\/([\w-]+)$/);
  if (detail) renderCustomer(detail[1]);
  else if (hash === '/reminders') renderReminders();
  else if (hash === '/settings') renderSettings();
  else renderHome();
  view.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

async function boot() {
  renderHeader();
  try {
    const data = await api('GET', '/api/state');
    app.aiEnabled = !!data.aiEnabled;
    app.state = data;
  } catch {
    app.state = { settings: { shopName: 'Udhaar Bolo', replyLang: 'auto' }, customers: [], total: 0, count: 0 };
    toast('Server se connect nahi ho paya. Page refresh kariye.', 6000);
  }
  renderHeader();
  window.addEventListener('hashchange', route);
  route();
}

boot();
