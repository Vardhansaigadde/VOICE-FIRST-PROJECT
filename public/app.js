// Udhaar Bolo UI: hash routing, rendering, mic handling. The server is the source of truth.
import { parse } from '/lib/parser.js';
import * as voice from './voice.js';
import { icon, ledgerArt } from './icons.js';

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
const money = (n, cls = '') => `<span class="money ${cls}"><span class="cur">₹</span>${inr(n)}</span>`;

// Warm, readable avatar tints chosen from the name so each customer keeps a colour.
const TINTS = [['#FDE6D3', '#9A4A0F'], ['#E3F1E7', '#1E6B3B'], ['#F8E1DE', '#9B2C21'], ['#E4ECF6', '#264F7A'], ['#F3E8D2', '#7A5714'], ['#ECE4F1', '#5B3B72']];
function avatar(name, size = '') {
  const n = String(name || '?').trim();
  let h = 0;
  for (const ch of n) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const [bg, fg] = TINTS[h % TINTS.length];
  const letters = n.split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('');
  return `<span class="avatar ${size}" style="--av-bg:${bg};--av-fg:${fg}" aria-hidden="true">${esc(letters)}</span>`;
}

const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
function dayLabel(iso, long = false) {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86400000);
  if (diff === 0) return long ? 'Aaj' : 'aaj';
  if (diff === 1) return long ? 'Kal' : 'kal';
  return d.toLocaleDateString('en-IN', long ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' });
}
const timeOf = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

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
function toast(msg, kind = 'ok', ms = 3200) {
  const el = $('#toast');
  el.innerHTML = `${icon(kind === 'error' ? 'alert' : 'check', 18)}<span>${esc(msg)}</span>`;
  el.className = `toast show toast-${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

function renderHeader() {
  $('#shopName').textContent = app.state?.settings.shopName || 'Udhaar Bolo';
  $('#todayLine').textContent = `Udhaar Bolo · ${new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}`;
  const btn = $('#muteBtn');
  btn.innerHTML = icon(app.muted ? 'volumeOff' : 'volume', 22);
  btn.setAttribute('aria-pressed', String(app.muted));
  btn.setAttribute('aria-label', app.muted ? 'Voice replies off' : 'Voice replies on');
  btn.classList.toggle('is-muted', app.muted);
}
$('#settingsLink').innerHTML = icon('settings', 22);

$('#muteBtn').addEventListener('click', () => {
  app.muted = !app.muted;
  localStorage.setItem('udhaar.muted', app.muted ? '1' : '0');
  if (app.muted) voice.cancelSpeech();
  renderHeader();
  toast(app.muted ? 'Awaaz band · Voice replies off' : 'Awaaz chalu · Voice replies on', 'ok', 1800);
});

// ---------------------------------------------------------------------------
// Home screen
// ---------------------------------------------------------------------------

const EXAMPLES = ['Ramesh ne 200 ka atta liya', 'Ramesh ne 500 diye', 'Ramesh ka kitna baaki hai?', 'Sabko reminder bhejo'];

function renderHome() {
  view.innerHTML = `
    <section class="slip hero" aria-labelledby="totalLabel">
      <div class="eyebrow" id="totalLabel">Kul baaki <span>Total due</span></div>
      <div class="amount-xl" id="totalAmount"></div>
      <div class="slip-sub" id="totalSub"></div>
      <dl class="stats" id="todayStats"></dl>
    </section>

    ${voice.canListen ? '' : `<div class="banner" role="note">${icon('info', 20)}<span>Voice works in Chrome or Edge. You can type the same sentence here.</span></div>`}

    <section class="voice" aria-label="Voice input">
      <button class="mic" id="micBtn" type="button" aria-label="Tap to speak" ${voice.canListen ? '' : 'disabled'}>
        <span class="mic-ring" aria-hidden="true"></span>
        <span class="mic-core">${icon('mic', 46)}</span>
      </button>
      <div class="mic-label" id="micLabel"><strong>Bolne ke liye dabaiye</strong><span>Tap to speak</span></div>
      <div class="wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
      <p class="transcript" id="transcript" aria-live="polite"></p>
    </section>

    <div id="cardSlot" class="card-slot"></div>

    <form class="composer" id="typeForm" autocomplete="off">
      <label class="field-label" for="textInput">Ya likh kar bhejiye <span>Or type it</span></label>
      <div class="composer-field">
        ${icon('keyboard', 20, 'composer-ic')}
        <input id="textInput" name="text" type="text" enterkeyhint="send" placeholder="Ramesh ne 200 ka atta liya" maxlength="300">
        <button class="send-btn" type="submit" aria-label="Send">${icon('send', 20)}</button>
      </div>
    </form>
    <div class="try">
      <span class="try-label">Aise boliye · Try saying</span>
      <div class="chips">${EXAMPLES.map((e) => `<button type="button" class="chip" data-example="${esc(e)}">“${esc(e)}”</button>`).join('')}</div>
    </div>

    <section class="sheet" aria-labelledby="khataTitle">
      <div class="sheet-head">
        <h2 id="khataTitle">Khata <span id="custCount" class="count"></span></h2>
        <a class="text-link" href="#/reminders">${icon('bell', 18)}Reminders</a>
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
  if (app.namePrefix) $('#textInput').value = `${app.namePrefix} `;
}

function lastLine(c) {
  if (!c.lastEntry) return 'Abhi koi entry nahi';
  const e = c.lastEntry;
  const what = e.type === 'credit' ? (e.items || 'Udhaar') : 'Jama';
  return `${what} ₹${inr(e.amount)} · ${dayLabel(c.lastEntryAt)}`;
}

function updateHome() {
  if (!$('#totalAmount') || !app.state) return;
  const { total, count, customers, today = { credit: 0, payment: 0, entries: 0 } } = app.state;
  $('#totalAmount').innerHTML = money(total);
  $('#totalSub').textContent = count ? `${count} ${count === 1 ? 'customer se' : 'logon se'} lena hai · ${count} owe you` : 'Kisi ka baaki nahi · Nobody owes you';
  $('#todayStats').innerHTML = `
    <div><dt>Aaj udhaar</dt><dd class="t-credit">${money(today.credit)}</dd></div>
    <div><dt>Aaj jama</dt><dd class="t-payment">${money(today.payment)}</dd></div>
    <div><dt>Entries aaj</dt><dd>${today.entries}</dd></div>`;
  $('#custCount').textContent = customers.length ? customers.length : '';
  const list = $('#customerList');
  if (!customers.length) {
    list.innerHTML = `
      <div class="empty">
        ${ledgerArt}
        <p class="empty-title">Khata khali hai</p>
        <p class="empty-text">Mic dabaiye aur boliye <em>“Ramesh ne 200 ka atta liya”</em>.<br><span>The book is empty. Speak your first entry or load sample data.</span></p>
        <button class="btn btn-primary" type="button" id="demoBtn">${icon('database', 20)}Load demo data</button>
      </div>`;
    $('#demoBtn').addEventListener('click', loadDemo);
    return;
  }
  list.innerHTML = `<ul class="ledger-list">${customers.map((c, i) => {
    const bal = c.balance > 0
      ? money(c.balance, 't-credit')
      : c.balance < 0
        ? `<span class="pill pill-green">₹${inr(-c.balance)} advance</span>`
        : '<span class="pill">Chukta</span>';
    return `<li style="--i:${Math.min(i, 10)}"><a class="row" href="#/c/${esc(c.id)}">
      ${avatar(c.name)}
      <span class="row-main"><span class="row-title">${esc(c.name)}</span><span class="row-sub">${esc(lastLine(c))}</span></span>
      <span class="row-end">${bal}</span>
      ${icon('chevron', 18, 'row-chev')}
    </a></li>`;
  }).join('')}</ul>`;
}

// ---------------------------------------------------------------------------
// Confirmation / question card
// ---------------------------------------------------------------------------

const CARD_ICON = { credit: 'plus', payment: 'minus', info: 'info', question: 'question', error: 'alert' };
const CARD_TAG = { credit: 'Udhaar juda', payment: 'Jama hua', info: 'Jawab', question: 'Sawaal', error: 'Dikkat' };

function renderCard(card) {
  const slot = $('#cardSlot');
  if (!slot) return;
  clearTimeout(app.undoTimer);
  if (!card) {
    slot.innerHTML = '';
    return;
  }
  let actions = '';
  if (card.kind === 'question' && app.pending) {
    if (card.need === 'confirm_new_customer') {
      actions = `<button class="btn btn-primary btn-sm" data-answer="yes">${icon('check', 18)}Haan, jodo</button><button class="btn btn-quiet btn-sm" data-answer="no">Nahi</button>`;
    } else if (card.need === 'name' && app.pending.candidates?.length) {
      actions = app.pending.candidates.map((c) => `<button class="btn btn-outline btn-sm" data-choice="${esc(c)}">${esc(c)}</button>`).join('');
    } else {
      actions = `<span class="hint">${card.need === 'amount' ? 'Rakam boliye ya neeche likhiye · Say or type the amount' : 'Naam boliye ya likhiye · Say or type the name'}</span>`;
    }
    actions += '<button class="btn btn-quiet btn-sm" data-cancel>Cancel</button>';
  }
  const showUndo = card.undoable && card.expiresAt > Date.now();
  const left = Math.max(0, card.expiresAt - Date.now());
  slot.innerHTML = `
    <div class="note note-${card.kind}" role="status">
      <span class="note-icon">${icon(CARD_ICON[card.kind] || 'info', 20)}</span>
      <div class="note-body">
        <div class="note-tag">${CARD_TAG[card.kind] || 'Jawab'}</div>
        <p class="note-text">${esc(card.text)}</p>
        ${card.heard ? `<p class="note-heard">Suna: “${esc(card.heard)}”</p>` : ''}
        ${actions ? `<div class="note-actions">${actions}</div>` : ''}
      </div>
      ${showUndo ? `<button class="undo" type="button" data-undo aria-label="Undo this entry">
        <svg class="undo-ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16"/><circle class="undo-progress" cx="18" cy="18" r="16" style="animation-duration:${left}ms"/></svg>
        ${icon('undo', 18)}<span>Undo</span></button>` : ''}
    </div>`;

  slot.querySelectorAll('[data-answer]').forEach((b) => b.addEventListener('click', () => submit([''], { answer: b.dataset.answer })));
  slot.querySelectorAll('[data-choice]').forEach((b) => b.addEventListener('click', () => submit([b.dataset.choice], { choice: b.dataset.choice })));
  slot.querySelector('[data-cancel]')?.addEventListener('click', () => {
    app.pending = null;
    voice.stopListening();
    showCard({ kind: 'info', text: 'Theek hai, chhod diya. · Cancelled.' });
  });
  const undoBtn = slot.querySelector('[data-undo]');
  if (undoBtn) {
    undoBtn.addEventListener('click', undoLast);
    app.undoTimer = setTimeout(() => {
      card.undoable = false;
      undoBtn.classList.add('is-gone');
      setTimeout(() => undoBtn.remove(), 200);
    }, left);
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
  $('#cardSlot')?.classList.add('is-busy');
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
    $('#cardSlot')?.classList.remove('is-busy');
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
    toast(err.message, 'error');
  }
}

async function loadDemo() {
  try {
    const res = await api('POST', '/api/demo');
    app.state = res.state;
    app.pending = null;
    app.card = null;
    renderHeader();
    toast('Demo data load ho gaya');
    route();
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ---------------------------------------------------------------------------
// Mic
// ---------------------------------------------------------------------------

function setMicUi(listening) {
  const btn = $('#micBtn');
  if (!btn) return;
  btn.classList.toggle('listening', listening);
  $('.voice')?.classList.toggle('is-listening', listening);
  btn.querySelector('.mic-core').innerHTML = icon(listening ? 'stop' : 'mic', listening ? 40 : 46);
  btn.setAttribute('aria-label', listening ? 'Stop listening' : 'Tap to speak');
  $('#micLabel').innerHTML = listening
    ? '<strong>Sun raha hoon…</strong><span>Listening · tap to stop</span>'
    : '<strong>Bolne ke liye dabaiye</strong><span>Tap to speak</span>';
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
    if (t) { t.textContent = ''; t.classList.remove('final', 'is-error'); }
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
    if (t) { t.textContent = msg; t.classList.remove('final'); t.classList.add('is-error'); } else toast(msg, 'error');
  },
  onEnd: () => setMicUi(false),
});

// ---------------------------------------------------------------------------
// Customer detail
// ---------------------------------------------------------------------------

const pageBar = (label = 'Khata') => `<nav class="pagebar"><a class="back" href="#/">${icon('back', 22)}<span>${label}</span></a></nav>`;

async function renderCustomer(id) {
  view.innerHTML = `${pageBar()}<div class="loading" aria-busy="true"><span></span><span></span><span></span></div>`;
  let data;
  try {
    data = await api('GET', `/api/customers/${encodeURIComponent(id)}`);
  } catch {
    view.innerHTML = `${pageBar()}<div class="empty"><p class="empty-title">Customer nahi mila</p><p class="empty-text">Customer not found.</p></div>`;
    return;
  }
  const { customer: c, balance, entries } = data;
  const reminder = (await api('GET', '/api/reminders').catch(() => [])).find((r) => r.customerId === c.id);
  const state = balance > 0 ? 'due' : balance < 0 ? 'adv' : 'zero';
  const eyebrow = balance > 0 ? 'Baaki <span>Due</span>' : balance < 0 ? 'Advance <span>Paid ahead</span>' : 'Chukta <span>All settled</span>';

  // Group the history by day.
  const groups = [];
  for (const e of entries) {
    const key = dayLabel(e.createdAt, true);
    if (!groups.length || groups[groups.length - 1].key !== key) groups.push({ key, items: [] });
    groups[groups.length - 1].items.push(e);
  }

  view.innerHTML = `
    ${pageBar()}
    <section class="profile">
      ${avatar(c.name, 'avatar-lg')}
      <div class="profile-text">
        <h1>${esc(c.name)}</h1>
        ${c.phone
          ? `<a class="phone-pill" href="tel:+91${esc(c.phone)}">${icon('phone', 16)}${esc(c.phone.replace(/(\d{5})(\d{5})/, '$1 $2'))}</a>`
          : '<span class="phone-pill is-missing">Number nahi hai</span>'}
      </div>
    </section>
    <section class="slip slip-${state}">
      <div class="eyebrow">${eyebrow}</div>
      <div class="amount-xl ${state === 'due' ? 't-credit' : state === 'adv' ? 't-payment' : ''}">${money(Math.abs(balance))}</div>
      <div class="slip-sub">${entries.length} entries${entries.length ? ` · pehli ${esc(dayLabel(entries[entries.length - 1].createdAt))}` : ''}</div>
    </section>
    <div class="action-row">
      ${reminder?.waLink
        ? `<a class="btn btn-wa" href="${esc(reminder.waLink)}" target="_blank" rel="noopener">${icon('whatsapp', 20)}WhatsApp reminder</a>`
        : `<button class="btn btn-outline" type="button" disabled title="${balance > 0 ? 'No phone number' : 'Nothing due'}">${icon('whatsapp', 20)}WhatsApp reminder</button>`}
      <button class="btn btn-primary" type="button" id="boloBtn">${icon('mic', 20)}Bolo</button>
    </div>
    <h2 class="section-title">Hisaab <span>History</span></h2>
    ${groups.length ? groups.map((g) => `
      <h3 class="day">${esc(g.key)}</h3>
      <ul class="ledger-list entries">${g.items.map((e) => `
        <li class="entry">
          <span class="sign sign-${e.type}" aria-label="${e.type === 'credit' ? 'Credit' : 'Payment'}">${icon(e.type === 'credit' ? 'plus' : 'minus', 16)}</span>
          <div class="row-main">
            <span class="row-title">${esc(e.items || (e.type === 'credit' ? 'Udhaar' : 'Jama · Payment'))}</span>
            <span class="row-sub">${esc(timeOf(e.createdAt))}</span>
            ${e.spoken ? `<span class="spoken">“${esc(e.spoken)}”</span>` : ''}
          </div>
          <span class="row-end">${money(e.amount, e.type === 'credit' ? 't-credit' : 't-payment')}</span>
        </li>`).join('')}</ul>`).join('') : '<p class="muted">Abhi koi entry nahi · No entries yet.</p>'}`;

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
  view.innerHTML = `${pageBar()}<div class="loading" aria-busy="true"><span></span><span></span><span></span></div>`;
  const list = await api('GET', '/api/reminders').catch(() => null);
  if (!list) {
    view.innerHTML = `${pageBar()}<div class="empty"><p class="empty-title">Reminders load nahi hue</p></div>`;
    return;
  }
  const total = list.reduce((s, r) => s + r.balance, 0);
  view.innerHTML = `
    ${pageBar()}
    <header class="page-head">
      <h1>Reminders</h1>
      <p class="muted">${list.length ? `${list.length} logon par ${money(total)} baaki. WhatsApp par yaad dilaiye.` : 'Remind everyone who owes money.'}</p>
    </header>
    ${list.length ? `<ul class="remind-list">${list.map((r, i) => `
      <li class="remind" style="--i:${Math.min(i, 10)}">
        <div class="remind-head">
          ${avatar(r.name)}
          <a class="row-title" href="#/c/${esc(r.customerId)}">${esc(r.name)}</a>
          ${money(r.balance, 't-credit')}
        </div>
        <div class="bubble"><p>${esc(r.message)}</p></div>
        ${r.waLink
          ? `<a class="btn btn-wa btn-block" href="${esc(r.waLink)}" target="_blank" rel="noopener">${icon('whatsapp', 20)}Send on WhatsApp</a>`
          : `<form class="add-phone" data-id="${esc(r.customerId)}">
              <label class="field-label is-warn" for="ph-${esc(r.customerId)}">Number nahi hai <span>Add a number to send</span></label>
              <div class="composer-field">
                ${icon('phone', 18, 'composer-ic')}
                <input id="ph-${esc(r.customerId)}" type="tel" inputmode="numeric" autocomplete="tel" placeholder="98765 43210" maxlength="14" required>
                <button class="btn btn-outline btn-sm" type="submit">Add</button>
              </div>
            </form>`}
      </li>`).join('')}</ul>`
      : `<div class="empty">${ledgerArt}<p class="empty-title">Kisi ka paisa baaki nahi</p><p class="empty-text">Nobody owes money right now.</p></div>`}`;
  view.querySelectorAll('.add-phone').forEach((form) =>
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('PUT', `/api/customers/${encodeURIComponent(form.dataset.id)}`, { phone: form.querySelector('input').value });
        app.state = res.state;
        toast('Number save ho gaya');
        renderReminders();
      } catch (err) {
        toast(err.message, 'error');
      }
    }));
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function renderSettings() {
  const s = app.state?.settings || { shopName: '', replyLang: 'auto' };
  view.innerHTML = `
    ${pageBar()}
    <header class="page-head"><h1>Settings</h1></header>

    <section class="group">
      <h2 class="group-title">${icon('store', 18)}Dukaan <span>Shop</span></h2>
      <form class="group-card" id="shopForm">
        <label class="field-label" for="shopInput">Dukaan ka naam <span>Shop name</span></label>
        <div class="composer-field">
          <input id="shopInput" type="text" maxlength="60" required value="${esc(s.shopName)}">
          <button class="btn btn-primary btn-sm" type="submit">Save</button>
        </div>
      </form>
    </section>

    <section class="group">
      <h2 class="group-title">${icon('globe', 18)}Bhasha <span>Reply language</span></h2>
      <fieldset class="group-card">
        <legend class="sr-only">Reply language</legend>
        <div class="segmented">
          ${[['auto', 'Auto'], ['hi', 'Hindi'], ['en', 'English']].map(([v, l]) => `
            <label><input type="radio" name="replyLang" value="${v}" ${s.replyLang === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}
        </div>
        <p class="help">Auto: aap jis bhasha mein bolenge, usi mein jawab. Hindi also listens in hi-IN, English in en-IN.</p>
      </fieldset>
    </section>

    <section class="group">
      <h2 class="group-title">${icon('database', 18)}Data</h2>
      <div class="group-card list-card">
        <button class="list-btn" type="button" id="demoBtn">
          <span><strong>Load demo data</strong><span>5 customers, 20 din ka hisaab · replaces current data</span></span>${icon('chevron', 18)}
        </button>
        <button class="list-btn is-danger" type="button" id="resetBtn">
          <span><strong>Reset all data</strong><span>Saare customers aur entries mitao</span></span>${icon('trash', 18)}
        </button>
        <div id="resetConfirm"></div>
      </div>
    </section>

    <section class="group">
      <h2 class="group-title">${icon('sparkle', 18)}AI</h2>
      <div class="group-card status-row">
        <span class="dot ${app.aiEnabled ? 'is-on' : ''}" aria-hidden="true"></span>
        <span>${app.aiEnabled ? 'AI fallback: on' : 'AI key not set, using built-in parser'}</span>
      </div>
    </section>
    <p class="footnote">Udhaar Bolo · built for India Runs on Voice</p>`;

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
      <div class="confirm-box" role="alertdialog" aria-labelledby="resetQ">
        <p id="resetQ"><strong>Pakka?</strong> Saare customers aur entries mit jayenge. This cannot be undone.</p>
        <div class="note-actions"><button class="btn btn-danger btn-sm" type="button" id="resetYes">${icon('trash', 18)}Haan, sab mitao</button><button class="btn btn-quiet btn-sm" type="button" id="resetNo">Cancel</button></div>
      </div>`;
    $('#resetNo').addEventListener('click', () => { $('#resetConfirm').innerHTML = ''; });
    $('#resetYes').focus();
    $('#resetYes').addEventListener('click', async () => {
      try {
        const res = await api('POST', '/api/reset');
        app.state = res.state;
        app.card = null;
        app.pending = null;
        toast('Sab data mita diya');
        location.hash = '#/';
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });
}

async function saveSettings(patch) {
  try {
    const res = await api('PUT', '/api/settings', patch);
    app.state = res.state;
    renderHeader();
    toast('Save ho gaya', 'ok', 1500);
  } catch (err) {
    toast(err.message, 'error');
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
    toast('Server se connect nahi ho paya. Page refresh kariye.', 'error', 6000);
  }
  renderHeader();
  window.addEventListener('hashchange', route);
  route();
}

boot();
