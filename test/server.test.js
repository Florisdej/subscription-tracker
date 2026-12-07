import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server.js';
import { todayISO } from '../public/lib/schedule.js';

const NETFLIX = { name: 'Netflix', amount: '13,99', cycle: { every: 1, unit: 'month' }, startDate: '2024-01-15' };

/** Start een server met een eigen, tijdelijk databestand. */
async function withServer(fn, { initialContent } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'abonnementen-test-'));
  const dataFile = path.join(dir, 'subscriptions.json');
  if (initialContent !== undefined) await fs.writeFile(dataFile, initialContent);
  const app = await startServer({ port: 0, dataFile });
  try {
    await fn({ port: app.port, dataFile, dir, call: (options) => request(app.port, options) });
  } finally {
    await app.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function request(port, { method = 'GET', path: urlPath = '/api/subscriptions', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path: urlPath, headers: { host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // geen JSON
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    if (body === undefined) return req.end();
    if (!('content-type' in headers)) req.setHeader('content-type', 'application/json');
    req.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
}

test('begint met een lege lijst', () =>
  withServer(async ({ call }) => {
    const res = await call();
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { subscriptions: [], invalid: [] });
  }));

test('aanmaken, wijzigen en verwijderen wordt op schijf bewaard (met dagelijkse back-up)', () =>
  withServer(async ({ call, dataFile, dir }) => {
    const created = await call({ method: 'POST', body: NETFLIX });
    assert.equal(created.status, 201);
    const { id, amount, createdAt } = created.json.subscription;
    assert.equal(amount, 13.99);

    const onDisk = JSON.parse(await fs.readFile(dataFile, 'utf8'));
    assert.equal(onDisk.subscriptions[0].name, 'Netflix');

    const updated = await call({ method: 'PUT', path: `/api/subscriptions/${id}`, body: { ...NETFLIX, amount: '15,99' } });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.subscription.amount, 15.99);
    assert.equal(updated.json.subscription.createdAt, createdAt);

    // De back-up van vandaag bevat de stand van vóór de eerste wijziging van de dag.
    const backup = JSON.parse(await fs.readFile(path.join(dir, 'backups', `subscriptions-${todayISO()}.json`), 'utf8'));
    assert.equal(backup.subscriptions[0].amount, 13.99);

    const removed = await call({ method: 'DELETE', path: `/api/subscriptions/${id}` });
    assert.equal(removed.status, 204);
    assert.deepEqual((await call()).json.subscriptions, []);
    assert.equal((await call({ method: 'PUT', path: `/api/subscriptions/${id}`, body: NETFLIX })).status, 404);
  }));

test('ongeldige invoer wordt geweigerd met uitleg', () =>
  withServer(async ({ call, dataFile }) => {
    const res = await call({ method: 'POST', body: { name: '', amount: 'veel' } });
    assert.equal(res.status, 400);
    assert.ok(res.json.details.length >= 3);
    await assert.rejects(fs.access(dataFile));
  }));

test('verzoeken van andere hosts en websites worden geweigerd', () =>
  withServer(async ({ call, port }) => {
    assert.equal((await call({ headers: { host: `evil.example:${port}` } })).status, 403);
    assert.equal((await call({ method: 'POST', body: NETFLIX, headers: { origin: 'http://evil.example' } })).status, 403);
    assert.equal((await call({ method: 'POST', body: NETFLIX, headers: { origin: 'null' } })).status, 403);
    assert.equal((await call({ method: 'POST', body: NETFLIX, headers: { origin: `http://localhost:${port}` } })).status, 201);
  }));

test('alleen JSON wordt geaccepteerd', () =>
  withServer(async ({ call }) => {
    const res = await call({ method: 'POST', body: JSON.stringify(NETFLIX), headers: { 'content-type': 'text/plain' } });
    assert.equal(res.status, 415);
  }));

test('serveert de app, maar niets buiten public/', () =>
  withServer(async ({ call }) => {
    const page = await call({ path: '/' });
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /text\/html/);
    assert.match(page.headers['content-security-policy'], /default-src 'self'/);
    assert.equal((await call({ path: '/lib/schedule.js' })).status, 200);
    for (const attempt of ['/../package.json', '/%2e%2e/server.js', '/..%2fpackage.json', '/lib/..%2f..%2fsrc/store.js']) {
      assert.equal((await call({ path: attempt })).status, 404, attempt);
    }
  }));

test('importeren vervangt alles en bewaart eerst een back-up', () =>
  withServer(async ({ call, dir }) => {
    await call({ method: 'POST', body: NETFLIX });

    const bad = await call({ method: 'POST', path: '/api/import', body: { subscriptions: [{ name: 'Kapot' }] } });
    assert.equal(bad.status, 400);
    assert.equal((await call()).json.subscriptions.length, 1);

    const imported = await call({
      method: 'POST',
      path: '/api/import',
      body: {
        subscriptions: [
          { ...NETFLIX, id: 'dubbel', name: 'Spotify' },
          { ...NETFLIX, id: 'dubbel', name: 'iCloud+' },
        ],
      },
    });
    assert.equal(imported.status, 200);
    const list = (await call()).json.subscriptions;
    assert.deepEqual(list.map((s) => s.name), ['Spotify', 'iCloud+']);
    assert.notEqual(list[0].id, list[1].id);

    const backups = await fs.readdir(path.join(dir, 'backups'));
    const beforeImport = backups.find((name) => name.includes('voor-import'));
    assert.ok(beforeImport, backups.join(', '));
    const saved = JSON.parse(await fs.readFile(path.join(dir, 'backups', beforeImport), 'utf8'));
    assert.equal(saved.subscriptions[0].name, 'Netflix');
  }));

test('een kapot databestand wordt nooit overschreven', () =>
  withServer(
    async ({ call, dataFile }) => {
      const res = await call();
      assert.equal(res.status, 500);
      assert.match(res.json.error, /geen geldige JSON/);
      assert.equal((await call({ method: 'POST', body: NETFLIX })).status, 500);
      assert.equal(await fs.readFile(dataFile, 'utf8'), '{ kapot');
    },
    { initialContent: '{ kapot' },
  ));

test('ongeldige regels in het bestand worden gemeld, maar blijven bewaard', () =>
  withServer(
    async ({ call, dataFile }) => {
      const res = await call();
      assert.deepEqual(res.json.subscriptions.map((s) => s.name), ['Goed']);
      assert.equal(res.json.invalid.length, 1);
      assert.equal(res.json.invalid[0].index, 1);

      await call({ method: 'POST', body: NETFLIX });
      const onDisk = JSON.parse(await fs.readFile(dataFile, 'utf8'));
      assert.equal(onDisk.subscriptions.length, 3);
      assert.equal(onDisk.subscriptions[1].name, 'Half');
    },
    {
      initialContent: JSON.stringify({
        version: 1,
        subscriptions: [
          { ...NETFLIX, id: 'a', name: 'Goed' },
          { id: 'b', name: 'Half' },
        ],
      }),
    },
  ));
