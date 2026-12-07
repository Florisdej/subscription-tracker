#!/usr/bin/env node
// Start de abonnementen-app.
//
//   npm start              start de server en open de app in je browser
//   node server.js --help  alle opties
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { APP_ID, DEFAULT_DATA_FILE, DEFAULT_PORT, startServer } from './src/server.js';

const HELP = `Gebruik: node server.js [opties]

  --open          open de app in je browser zodra de server draait
  --port <nr>     poort (standaard ${DEFAULT_PORT}, of de omgevingsvariabele PORT)
  --data <pad>    databestand (standaard data/subscriptions.json, of DATA_FILE)
  -h, --help      toon deze hulp`;

let args;
try {
  ({ values: args } = parseArgs({
    options: {
      open: { type: 'boolean', default: false },
      port: { type: 'string' },
      data: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  }));
} catch (err) {
  console.error(`${err.message}\n\n${HELP}`);
  process.exit(2);
}

if (args.help) {
  console.log(HELP);
  process.exit(0);
}

const port = Number(args.port ?? process.env.PORT ?? DEFAULT_PORT);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`Ongeldige poort: ${args.port ?? process.env.PORT}`);
  process.exit(2);
}
const dataFile = path.resolve(args.data ?? process.env.DATA_FILE ?? DEFAULT_DATA_FILE);

try {
  const app = await startServer({ port, dataFile });
  console.log(`\n  Abonnementen draait op ${app.url}`);
  console.log(`  Gegevens: ${dataFile}`);
  console.log('  Stoppen:  Ctrl+C\n');
  if (args.open) openBrowser(app.url);

  const shutdown = () => app.close().then(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} catch (err) {
  if (err.code !== 'EADDRINUSE') throw err;
  const url = `http://localhost:${port}`;
  if (await isAlreadyRunning(url)) {
    console.log(`De app draait al op ${url}`);
    if (args.open) openBrowser(url);
    process.exit(0);
  }
  console.error(`Poort ${port} is al in gebruik door een ander programma.`);
  console.error(`Kies een andere poort, bijvoorbeeld: npm start -- --port ${port + 1}`);
  process.exit(1);
}

async function isAlreadyRunning(url) {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
    return (await res.json())?.app === APP_ID;
  } catch {
    return false;
  }
}

function openBrowser(url) {
  const [command, commandArgs] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];
  spawn(command, commandArgs, { stdio: 'ignore', detached: true })
    .on('error', () => console.log(`Open ${url} in je browser.`))
    .unref();
}
