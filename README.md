<div align="center">

<img src="public/favicon.svg" width="72" alt="Udhaar Bolo logo">

# Udhaar Bolo

**A voice-first credit ledger for India's kirana shops: speak in Hindi, English or Hinglish, and the books keep themselves.**

![Node.js 20](https://img.shields.io/badge/Node.js-20-339933?logo=nodedotjs&logoColor=white)
![Zero dependencies](https://img.shields.io/badge/npm_dependencies-0-E8731A)
![Tests](https://img.shields.io/badge/tests-96_passing-1E8449)
![Docker](https://img.shields.io/badge/docker-compose_up-2496ED?logo=docker&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-1B1B1B)

<img src="docs/screenshots/home.png" width="300" alt="Home screen: total due, big mic button, customer ledger">
&nbsp;&nbsp;
<img src="docs/screenshots/customer.png" width="300" alt="Customer page: balance, WhatsApp reminder, day-grouped history">

</div>

---

## The problem

Millions of kirana stores across India sell on credit (*udhaar*) to regular customers many times a day. Most shopkeepers track it in a paper notebook or from memory, so entries are missed, customers dispute amounts and money goes uncollected. Ledger apps exist, but they expect typing, menus and English, which is impractical while serving a queue with your hands full.

## The solution

Tap one big button and say what happened, the way you'd say it to a person:

> **"Ramesh ne 200 ka atta liya"** → *"Ramesh, 200 rupaye jode. Kul baaki 1,150."* 🔊

The app understands the customer, item and amount, saves the entry and **speaks the confirmation back**, with an 8-second Undo. When it isn't sure (an unknown customer, a missing amount, two people with similar names) it **asks a short follow-up question and listens for the answer** instead of guessing.

## Highlights

| | |
|---|---|
| 🎙️ **Voice-first, not voice-added** | One tap → speech-to-text → parse → save → spoken reply. Typing is a fallback, not the main path. |
| 🧠 **Hand-written Hinglish parser** | Understands mixed Hindi-English, Hindi number words (`dedh hazaar` = 1,500, `saade teen sau` = 350), and Devanagari text via a small built-in transliterator. Pure functions, never throws. |
| 🔤 **Fuzzy name matching** | Levenshtein distance + spelling normalisation (`Rameshh` → Ramesh, `Priya` → Priya Sharma). Asks *"Kaun sa Ramesh?"* when two names match equally. |
| 💬 **Conversational follow-ups** | Server returns a `pending` action; the client re-opens the mic after the question is spoken so the shopkeeper can just answer *"haan"* or *"dedh sau"*. |
| 📲 **WhatsApp reminders** | One tap sends a polite pre-filled payment reminder (Hindi or English) via `wa.me` links. |
| 📦 **Zero dependencies** | Server, parser and UI use only Node built-ins and browser APIs. No framework, no bundler, no CDN, so the Docker build can't fail on package installs and the app works offline once loaded. |
| ✅ **Tested** | 96 `node:test` cases covering number words, every parser example, ledger maths, undo, atomic file writes and the full clarification flow. |

## Quick start

```bash
git clone https://github.com/Vardhansaigadde/VOICE-FIRST-PROJECT.git
cd VOICE-FIRST-PROJECT
docker compose up --build
```

Open **http://localhost:3000**, tap **Load demo data**, then tap the mic. **No API keys or `.env` file needed.**

Without Docker (Node.js 20+, nothing to install):

```bash
npm start
```

> Voice input uses the Web Speech API, so it works best in **Chrome or Edge**. Typing works in every browser.

## Try saying

| Intent | Example sentences |
|---|---|
| Add credit | `Ramesh ne 200 ka atta liya` · `Sunita ko 150 ka tel diya` · `Ramesh 200 udhaar` · `Ramesh ke khate mein 80 likh do` · `Ramesh took 200 of atta` |
| Payment | `Ramesh ne 500 diye` · `Ramesh paid 500` · `Sunita se 300 mile` · `Ramesh ne 300 jama kiye` |
| Balance | `Ramesh ka kitna baaki hai?` · `Ramesh balance` · `Ramesh ka hisaab` |
| Total due | `kul kitna baaki hai` · `total kitna hai` |
| New customer | `naya customer Kavita number 98765 43210` |
| Reminders | `sabko reminder bhejo` · `send reminders` |
| Undo | `undo` · `last entry cancel karo` · `galat ho gaya hatao` |

Follow-up answers: `haan` / `yes` / `nahi` / `no`, an amount (`dedh sau`, `150`), or a name.

## How it works

```mermaid
flowchart LR
    A[🎙️ Tap mic] --> B[Web Speech API<br/>hi-IN / en-IN]
    B -->|up to 3 transcripts| C[Browser picks the best one<br/>using the shared parser]
    C -->|POST /api/command| D[Rule-based parser]
    D -->|clear| E[(db.json<br/>atomic write)]
    D -->|unsure| F[Follow-up question<br/>+ pending action]
    F -->|spoken, then mic re-opens| B
    E --> G[Reply text + 🔊 speechSynthesis<br/>+ Undo card]
```

**Parser pipeline** (`src/parser.js`, ~370 lines, shared by server and browser):

1. **Normalise:** transliterate Devanagari to Latin, lower-case, strip punctuation and currency words (`rs`, `rupaye`, `₹`).
2. **Numbers:** convert spoken number phrases to digits (`do sau` → 200). Ambiguous words like *do* ("two" / "do it") only count inside a number phrase.
3. **Intent:** ordered keyword rules (undo → reminders → new customer → total → balance → payment → credit). Grammar resolves the classic *diya/diye* ambiguity: *"Ramesh **ne** 500 diye"* is a payment, *"Ramesh **ko** tel diya"* is credit.
4. **Entities:** fuzzy-match a known customer, take the first number as the amount (skipping 10-digit phone numbers), and read items from `<amount> ka <item> liya`.
5. **Clarify:** anything missing goes into `needs: ["confirm_new_customer" | "amount" | "name"]`; the server turns it into a question.

## Screens

<p align="center">
<img src="docs/screenshots/reminders.png" width="280" alt="Reminders screen with WhatsApp message previews">
&nbsp;&nbsp;
<img src="docs/screenshots/desktop.png" width="520" alt="Desktop view: centred mobile column">
</p>

Design: a "modern bahi-khata". Paper slips with the red margin rule of a traditional Indian ledger, tabular numerals, Hinglish-first labels with English as a quiet second line, 48px+ tap targets, WCAG AA contrast and `prefers-reduced-motion` support.

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Server | Node.js 20, `http` module | No framework needed for 10 JSON routes; zero install risk |
| Parser | Hand-written rules, pure ES module | Fast, offline, predictable, testable; served to the browser at `/lib/parser.js` |
| Storage | JSON file, temp-file + rename | Atomic writes; a corrupt file is backed up and the app recovers |
| Frontend | Vanilla HTML/CSS/JS, hash routing | No build step; works offline after first load |
| Voice | Web Speech API + `speechSynthesis` | Built into Chrome/Edge, free, with Hindi and Indian-English voices |
| AI (optional) | OpenAI Chat Completions with a 5s timeout | Only used when the rules return "unknown" **and** a key is set |
| Ops | Docker + Compose, named volume | One command to run; data survives restarts |

## API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | `{ ok, aiEnabled }` |
| `GET` | `/api/state` | Customers with computed balances, total due, today's activity |
| `POST` | `/api/command` | `{ text, confirm? }` → `{ status: done \| needs \| unknown, reply, replyLang, pending?, state }` |
| `POST` | `/api/undo` | Remove the last entry |
| `GET` / `PUT` | `/api/customers/:id` | Customer history / update phone |
| `GET` | `/api/reminders` | Reminder messages with WhatsApp links |
| `PUT` | `/api/settings` | Shop name, reply language |
| `POST` | `/api/demo` · `/api/reset` | Load sample data · clear everything |

Hardening: 10 KB body limit (413), invalid JSON → 400, path-traversal protection on static files, and client-supplied `pending` objects are re-validated on the server.

## Project structure

```
├── server.js            HTTP server, static files, JSON API
├── src/
│   ├── parser.js        Hinglish command parser (pure functions)
│   ├── numbers.js       Hindi/English number words → integers
│   ├── commands.js      Parse → clarify → apply flow
│   ├── store.js         db.json load/save, ledger maths, undo, demo data
│   ├── replies.js       Hindi / English reply templates
│   ├── reminders.js     Reminder text + wa.me links
│   └── ai.js            Optional AI fallback (no-op without a key)
├── public/              index.html · styles.css · app.js · voice.js · icons.js
├── tests/               numbers · parser · store (96 cases)
├── Dockerfile · docker-compose.yml · .env.example
```

## Running the tests

```bash
npm test
```

Inside Docker (the image ships only app files, so mount the tests):

```bash
docker compose run --rm -v "$PWD/tests:/app/tests" app node --test tests/numbers.test.js tests/parser.test.js tests/store.test.js
```

## Optional AI fallback

The app is fully usable without any key. To let an LLM handle sentences the rules don't understand:

```bash
cp .env.example .env   # then set OPENAI_API_KEY=...
docker compose up --build
```

The model's JSON output is validated against the same intent schema before use; on any error or timeout the app falls back to its normal "please try again" reply.

## Roadmap

- Per-customer voice notes and photo of the paper bill
- Multi-device sync and shop-owner login
- More Indian languages (Telugu, Marathi, Tamil) via the same rule engine
- Daily summary spoken at closing time

## Author

**Gadde Vardhan Sai** · [GitHub @Vardhansaigadde](https://github.com/Vardhansaigadde)

Built for *India Runs on Voice* (Scaler × Wispr Flow), Round 2. Licensed under the [MIT License](LICENSE).
