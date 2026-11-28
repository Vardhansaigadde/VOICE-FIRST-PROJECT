# Udhaar Bolo

**A voice-first credit book (udhaar khata) for kirana shops: speak in Hindi, English or Hinglish, and the app keeps the account.**

## The problem

Kirana shopkeepers give goods on credit to regular customers many times a day. They write it in a paper notebook or keep it in their head, so entries get missed, customers dispute amounts and money goes uncollected. Existing ledger apps need typing, menus and English, which is impractical while serving a queue. Udhaar Bolo lets the shopkeeper tap one big button and say *"Ramesh ne 200 ka atta liya"*: the app saves it and replies out loud, *"Ramesh, 200 rupaye jode. Kul baaki 1,150."*

## Quick start

```bash
git clone <your-repo-url> udhaar-bolo
cd udhaar-bolo
docker compose up --build
```

Open **http://localhost:3000**. No API keys, accounts or `.env` file are needed.

Without Docker (Node.js 20 or newer, no `npm install` needed, there are no dependencies):

```bash
npm start
```

## How to use

1. Tap the big orange mic button and allow microphone access when the browser asks.
2. Speak one sentence. The button turns red and pulses while it listens; the words appear under it.
3. The app saves the entry, shows a confirmation card with an **Undo** button (8 seconds) and speaks the reply.
4. If it is unsure (new customer, missing amount, two similar names) it asks a short question by voice and on screen, then listens again for your answer.

Try these sentences (or tap **Load demo data** first):

- `Ramesh ne 200 ka atta liya`
- `Sunita ko 150 ka tel diya`
- `Ramesh ne 500 diye`
- `Ramesh paid 500`
- `Ramesh ka kitna baaki hai?`
- `kul kitna baaki hai`
- `naya customer Kavita number 98765 43210`
- `sabko reminder bhejo`
- `last entry cancel karo`

Voice works best in **Chrome or Edge** (they support the Web Speech API). Typing the same sentence into the box under the mic works in every browser.

## Features

- One-tap voice input in Hindi (hi-IN) or English (en-IN), with live transcript
- Spoken replies (hi-IN / en-IN voices) with a mute toggle
- Rule-based Hinglish parser: Hindi and English number words (`dedh hazaar`, `saade teen sau`, `two hundred fifty`), Devanagari input, fuzzy names (`Rameshh` → Ramesh, `Priya` → Priya Sharma)
- Never guesses: asks to confirm new customers, asks for missing amounts, asks which of two similar names
- Customer list sorted by balance, customer history with the original spoken sentence
- WhatsApp reminders with a prefilled message (wa.me links), add a missing number in place
- Settings: shop name, reply language (Auto / Hindi / English), load demo data, reset all data
- Optional AI fallback for sentences the rules do not understand (off unless a key is set)
- Mobile-first layout, works offline once loaded, data stored in a JSON file on the server

## Supported commands

| Intent | Example sentences |
| --- | --- |
| Add credit (udhaar) | `Ramesh ne 200 ka atta liya`, `Sunita ko 150 ka tel diya`, `Ramesh 200 udhaar`, `Ramesh ke khate mein 80 likh do`, `Ramesh took 200 of atta` |
| Payment | `Ramesh ne 500 diye`, `Ramesh paid 500`, `Sunita se 300 mile`, `Ramesh ne 300 jama kiye` |
| Balance | `Ramesh ka kitna baaki hai?`, `Ramesh balance`, `Ramesh ka hisaab` |
| Total due | `kul kitna baaki hai`, `total kitna hai` |
| New customer | `naya customer Ramesh number 9876543210`, `new customer Priya` |
| Reminders | `sabko reminder bhejo`, `send reminders` |
| Undo | `undo`, `last entry cancel karo`, `galat ho gaya hatao` |

Follow-up answers: `haan` / `yes` / `nahi` / `no`, an amount (`dedh sau`, `150`), or a name.

## Tech stack

- **Node.js 20**, zero npm dependencies (only `http`, `fs`, `path`, `url`, `crypto`, `node:test`)
- **Plain HTML, CSS and JavaScript** in `public/`, no framework, no build step, no CDN
- **Web Speech API** for speech to text, **speechSynthesis** for spoken replies
- **Own rule-based parser** (`src/parser.js`), shared by the server and the browser (served at `/lib/parser.js`)
- **JSON file storage** at `${DATA_DIR}/db.json`, written atomically (temp file + rename), in a named Docker volume

## Project structure

```
udhaar-bolo/
  docker-compose.yml   Dockerfile   .dockerignore   .env.example   .gitignore
  package.json         # "type": "module", scripts: start, test. No dependencies.
  server.js            # HTTP server, static files, JSON API
  src/
    parser.js          # rule-based Hinglish command parser (pure functions)
    numbers.js         # Hindi/English number words -> integer
    store.js           # load/save db.json, apply actions, undo, demo data
    commands.js        # POST /api/command flow: parse, ask follow-ups, apply
    replies.js         # Hindi / English reply templates
    reminders.js       # reminder message text + wa.me links
    ai.js              # optional OpenAI fallback (no-op without key)
  public/
    index.html  styles.css  app.js (UI, routing, mic)  voice.js (speech wrappers)
  tests/
    numbers.test.js  parser.test.js  store.test.js
```

### API

| Method + path | Purpose |
| --- | --- |
| `GET /api/health` | `{ ok: true, aiEnabled }` |
| `GET /api/state` | settings, customers with balances, total, count |
| `POST /api/command` | `{ text, confirm? }` → `{ status: done/needs/unknown, intent, reply, replyLang, entry?, pending?, state }` |
| `POST /api/undo` | undo the last entry |
| `GET /api/customers/:id` | customer, balance, entries (newest first) |
| `PUT /api/customers/:id` | update a customer's phone |
| `GET /api/reminders` | reminder list with WhatsApp links |
| `PUT /api/settings` | `{ shopName?, replyLang? }` |
| `POST /api/demo` | load demo data (replaces current data) |
| `POST /api/reset` | clear all data |

## Running the tests

```bash
npm test
```

or inside Docker (the image holds only the app files, so the tests folder is mounted in):

```bash
docker compose run --rm -v "$PWD/tests:/app/tests" app node --test tests/numbers.test.js tests/parser.test.js tests/store.test.js
```

## Optional AI fallback

The app is fully usable without any key. To let an AI model handle sentences the built-in parser does not understand:

```bash
cp .env.example .env
# edit .env and set OPENAI_API_KEY=sk-...
docker compose up --build
```

Settings then shows "AI fallback: on". Without a key it shows "AI key not set, using built-in parser". The AI is only called when the rules return "unknown", times out after 5 seconds, and its JSON is validated before use.

---

Built for **India Runs on Voice (Scaler x Wispr Flow), Round 2**.
