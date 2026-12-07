// HTTP-server: serveert de interface uit public/ en een kleine JSON-API.
//
// De server luistert alleen op 127.0.0.1, zodat de app niet vanaf het netwerk
// bereikbaar is. Daarnaast worden verzoeken met een vreemde Host-header (DNS
// rebinding) of van een andere website (Origin) geweigerd.
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createStore, StoreError } from './store.js';
import { normalizeSubscription } from '../public/lib/model.js';
import { todayISO } from '../public/lib/schedule.js';

export const APP_ID = 'subscription-tracker';
export const DEFAULT_PORT = 4747;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
export const DEFAULT_DATA_FILE = path.join(ROOT, 'data', 'subscriptions.json');

const MAX_BODY_BYTES = 1_000_000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self'",
    "script-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export async function startServer({ port = DEFAULT_PORT, host = '127.0.0.1', dataFile = DEFAULT_DATA_FILE } = {}) {
  const store = createStore(dataFile);
  let allowedHosts = new Set();

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      const known = err instanceof HttpError || err instanceof StoreError;
      if (!known) console.error(err);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendJson(res, err instanceof HttpError ? err.status : 500, {
        error: known ? err.message : 'Er ging iets mis op de server.',
        ...(err.details ? { details: err.details } : {}),
      });
    });
  });

  async function handle(req, res) {
    if (!allowedHosts.has(req.headers.host)) throw new HttpError(403, 'Onbekende host.');
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      throw new HttpError(400, 'Ongeldige URL.');
    }
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') checkOrigin(req);
      return handleApi(req, res, url);
    }
    return serveStatic(req, res, url);
  }

  function checkOrigin(req) {
    const origin = req.headers.origin;
    if (origin === undefined) return; // geen browser (curl, tests)
    let originHost = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      // "null" of onzin: weigeren
    }
    if (!allowedHosts.has(originHost)) throw new HttpError(403, 'Verzoek van een andere website geweigerd.');
  }

  async function handleApi(req, res, url) {
    const route = url.pathname.replace(/\/+$/, '');
    const itemMatch = /^\/api\/subscriptions\/([^/]+)$/.exec(route);

    if (route === '/api/health' && req.method === 'GET') {
      const home = os.homedir();
      const shown = (p) => (p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p);
      return sendJson(res, 200, {
        app: APP_ID,
        ok: true,
        dataFile: shown(dataFile),
        backupDir: shown(path.join(path.dirname(dataFile), 'backups')),
      });
    }

    if (route === '/api/subscriptions') {
      if (req.method === 'GET') return sendJson(res, 200, publicView(await store.read()));
      if (req.method === 'POST') {
        const value = validate(await readJsonBody(req));
        const now = new Date().toISOString();
        const subscription = { id: randomUUID(), ...value, createdAt: now, updatedAt: now };
        await store.update((doc) => {
          doc.subscriptions.push(subscription);
        });
        return sendJson(res, 201, { subscription });
      }
      throw new HttpError(405, 'Methode niet toegestaan.');
    }

    if (itemMatch) {
      const id = decodeURIComponent(itemMatch[1]);
      if (req.method === 'PUT') {
        const value = validate(await readJsonBody(req));
        const subscription = await store.update((doc) => {
          const index = findIndex(doc, id);
          const previous = doc.subscriptions[index];
          const next = { id, ...value, createdAt: previous.createdAt ?? null, updatedAt: new Date().toISOString() };
          doc.subscriptions[index] = next;
          return next;
        });
        return sendJson(res, 200, { subscription });
      }
      if (req.method === 'DELETE') {
        await store.update((doc) => {
          doc.subscriptions.splice(findIndex(doc, id), 1);
        });
        res.writeHead(204, SECURITY_HEADERS);
        return res.end();
      }
      throw new HttpError(405, 'Methode niet toegestaan.');
    }

    if (route === '/api/import' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const list = Array.isArray(body) ? body : body?.subscriptions;
      if (!Array.isArray(list)) throw new HttpError(400, 'Het bestand bevat geen lijst met abonnementen.');
      const now = new Date();
      const nowISO = now.toISOString();
      const seen = new Set();
      const errors = [];
      const subscriptions = [];
      list.forEach((item, i) => {
        const { value, errors: itemErrors } = normalizeSubscription(item);
        if (itemErrors.length) {
          const label = typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : `nummer ${i + 1}`;
          errors.push(`${label}: ${itemErrors.join(', ')}`);
          return;
        }
        let id = typeof item.id === 'string' && item.id ? item.id : randomUUID();
        if (seen.has(id)) id = randomUUID();
        seen.add(id);
        const createdAt = typeof item.createdAt === 'string' ? item.createdAt : nowISO;
        subscriptions.push({ id, ...value, createdAt, updatedAt: nowISO });
      });
      if (errors.length) throw new HttpError(400, 'Het bestand bevat ongeldige abonnementen. Er is niets gewijzigd.', errors);
      await store.update(async (doc) => {
        const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, '0')).join('');
        await store.backup(`voor-import-${todayISO(now)}-${time}`);
        doc.version = 1;
        doc.subscriptions = subscriptions;
      });
      return sendJson(res, 200, publicView({ subscriptions }));
    }

    throw new HttpError(404, 'Onbekende API-route.');
  }

  async function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Methode niet toegestaan.');
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      throw new HttpError(400, 'Ongeldige URL.');
    }
    if (pathname.includes('\0')) throw new HttpError(400, 'Ongeldige URL.');
    if (pathname.endsWith('/')) pathname += 'index.html';
    const filePath = path.join(PUBLIC_DIR, pathname);
    if (!filePath.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(404, 'Niet gevonden.');

    let data;
    try {
      data = await fs.readFile(filePath);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'EISDIR' || err.code === 'ENOTDIR') throw new HttpError(404, 'Niet gevonden.');
      throw err;
    }
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const actualPort = server.address().port;
  allowedHosts = new Set([`localhost:${actualPort}`, `127.0.0.1:${actualPort}`, `[::1]:${actualPort}`]);

  return {
    server,
    port: actualPort,
    dataFile,
    url: `http://localhost:${actualPort}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** Wat de API teruggeeft: alleen geldige abonnementen, plus een lijst van wat niet klopt. */
function publicView(doc) {
  const subscriptions = [];
  const invalid = [];
  doc.subscriptions.forEach((raw, index) => {
    const { value, errors } = normalizeSubscription(raw);
    if (typeof raw?.id !== 'string' || !raw.id) errors.push('id ontbreekt');
    if (errors.length) {
      invalid.push({ index, name: typeof raw?.name === 'string' ? raw.name : null, errors });
      return;
    }
    subscriptions.push({ id: raw.id, ...value, createdAt: raw.createdAt ?? null, updatedAt: raw.updatedAt ?? null });
  });
  return { subscriptions, invalid };
}

function validate(body) {
  const { value, errors } = normalizeSubscription(body);
  if (errors.length) throw new HttpError(400, 'Niet alle velden zijn goed ingevuld.', errors);
  return value;
}

function findIndex(doc, id) {
  const index = doc.subscriptions.findIndex((s) => s?.id === id);
  if (index === -1) throw new HttpError(404, 'Abonnement niet gevonden. Herlaad de pagina.');
  return index;
}

async function readJsonBody(req) {
  const type = (req.headers['content-type'] ?? '').toLowerCase();
  if (!type.startsWith('application/json')) throw new HttpError(415, 'Verwacht JSON (Content-Type: application/json).');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Het verzoek is te groot.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Ongeldige JSON.');
  }
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}
