// Udhaar Bolo HTTP server: static files, shared parser at /lib/, JSON API. Built-in modules only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, StoreError, demoDb } from './src/store.js';
import { handleCommand } from './src/commands.js';
import { buildReminders } from './src/reminders.js';
import { replies } from './src/replies.js';
import { aiEnabled, aiParse } from './src/ai.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const MAX_BODY = 10 * 1024;
const SHARED_LIB = { 'parser.js': 'parser.js', 'numbers.js': 'numbers.js' };

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const store = new Store(DATA_DIR).load();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooBig = false;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) tooBig = true; // keep draining so the client still gets a reply
      else chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) return reject(new HttpError(413, 'Request body too large (max 10 KB)'));
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        const data = JSON.parse(raw);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
        resolve(data);
      } catch {
        reject(new HttpError(400, 'Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function serveFile(res, filePath, method) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const type = TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Cache-Control': 'no-cache' });
    if (method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, 'Bad path');
  }
  if (decoded.includes('\0')) throw new HttpError(400, 'Bad path');
  if (decoded.startsWith('/lib/')) {
    const name = SHARED_LIB[decoded.slice(5)];
    if (!name) throw new HttpError(404, 'Not found');
    return serveFile(res, path.join(ROOT, 'src', name), req.method);
  }
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, rel);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(403, 'Forbidden');
  return serveFile(res, filePath, req.method);
}

async function handleApi(req, res, pathname) {
  const route = `${req.method} ${pathname}`;
  const customerMatch = pathname.match(/^\/api\/customers\/([\w-]+)$/);

  if (route === 'GET /api/health') return sendJson(res, 200, { ok: true, aiEnabled });
  if (route === 'GET /api/state') return sendJson(res, 200, { ...store.state(), aiEnabled });

  if (route === 'POST /api/command') {
    const body = await readJson(req);
    if (typeof body.text !== 'string' && !body.confirm) throw new HttpError(400, 'text is required');
    const result = await handleCommand(store, body, aiEnabled ? aiParse : null);
    return sendJson(res, 200, result);
  }

  if (route === 'POST /api/undo') {
    const entry = store.undoLast();
    const forced = store.db.settings.replyLang;
    const lang = forced === 'en' ? 'en' : 'hi';
    const reply = entry ? replies.undo({}, lang) : replies.nothing_to_undo({}, lang);
    return sendJson(res, 200, { reply, replyLang: lang, entry, state: store.state() });
  }

  if (customerMatch && req.method === 'GET') {
    const detail = store.customerDetail(customerMatch[1]);
    if (!detail) throw new HttpError(404, 'Customer not found');
    return sendJson(res, 200, detail);
  }
  if (customerMatch && req.method === 'PUT') {
    const body = await readJson(req);
    const customer = store.updateCustomer(customerMatch[1], { phone: body.phone, name: body.name });
    return sendJson(res, 200, { customer, state: store.state() });
  }

  if (route === 'GET /api/reminders') return sendJson(res, 200, buildReminders(store.state()));

  if (route === 'PUT /api/settings') {
    const body = await readJson(req);
    const settings = store.updateSettings({ shopName: body.shopName, replyLang: body.replyLang });
    return sendJson(res, 200, { settings, state: store.state() });
  }

  if (route === 'POST /api/demo') {
    store.replaceAll(demoDb());
    return sendJson(res, 200, { state: store.state() });
  }
  if (route === 'POST /api/reset') {
    store.reset();
    return sendJson(res, 200, { state: store.state() });
  }

  throw new HttpError(404, 'Unknown API route');
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  res.on('finish', () => {
    console.log(`${new Date().toISOString()} ${req.method} ${req.url} ${res.statusCode} ${Date.now() - started}ms`);
  });
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
    return serveStatic(req, res, pathname);
  } catch (err) {
    if (res.headersSent) return res.end();
    if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
    if (err instanceof StoreError) return sendJson(res, err.code === 'not_found' ? 404 : 400, { error: err.message, code: err.code });
    console.error(err);
    return sendJson(res, 500, { error: 'Something went wrong' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Udhaar Bolo running on http://localhost:${PORT} (data: ${DATA_DIR}, AI fallback: ${aiEnabled ? 'on' : 'off'})`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
