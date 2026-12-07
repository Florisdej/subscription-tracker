// Opslag in één JSON-bestand.
//
// - Schrijven gebeurt atomair (eerst naar een tijdelijk bestand, dan hernoemen),
//   zodat een crash halverwege nooit een half bestand achterlaat.
// - Alle wijzigingen lopen via één wachtrij, zodat gelijktijdige verzoeken
//   elkaars werk niet overschrijven.
// - Bij de eerste wijziging van elke dag wordt de vorige stand bewaard in
//   data/backups/ (de laatste 14 dagen blijven staan).
// - Is het bestand kapot (geen geldige JSON), dan weigert de store te schrijven
//   in plaats van je gegevens te overschrijven.
import fs from 'node:fs/promises';
import path from 'node:path';
import { todayISO } from '../public/lib/schedule.js';

export class StoreError extends Error {}

export function createStore(file, { backupsToKeep = 14 } = {}) {
  const dir = path.dirname(file);
  const backupDir = path.join(dir, 'backups');
  const base = path.basename(file, path.extname(file));
  const dailyBackupPattern = new RegExp(`^${escapeRegExp(base)}-\\d{4}-\\d{2}-\\d{2}\\.json$`);
  let queue = Promise.resolve();

  async function read() {
    let text;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return { version: 1, subscriptions: [] };
      throw err;
    }
    let doc;
    try {
      doc = JSON.parse(text);
    } catch {
      throw new StoreError(
        `Het databestand ${file} bevat geen geldige JSON. Herstel het (bijvoorbeeld met een bestand uit ${backupDir}) en herlaad de pagina.`,
      );
    }
    if (Array.isArray(doc)) return { version: 1, subscriptions: doc };
    if (!doc || !Array.isArray(doc.subscriptions)) {
      throw new StoreError(`Het databestand ${file} heeft een onbekende opbouw (de lijst "subscriptions" ontbreekt).`);
    }
    return doc;
  }

  async function write(doc) {
    await fs.mkdir(dir, { recursive: true });
    await dailyBackup();
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
    await fs.rename(tmp, file);
  }

  /** Kopieer het huidige bestand naar data/backups/<naam>-<label>.json (als het bestaat). */
  async function backup(label) {
    if (!(await exists(file))) return null;
    await fs.mkdir(backupDir, { recursive: true });
    const target = path.join(backupDir, `${base}-${label}.json`);
    await fs.copyFile(file, target);
    return target;
  }

  async function dailyBackup() {
    const label = todayISO();
    if (await exists(path.join(backupDir, `${base}-${label}.json`))) return;
    if (!(await backup(label))) return;
    const daily = (await fs.readdir(backupDir)).filter((name) => dailyBackupPattern.test(name)).sort();
    const expired = daily.slice(0, Math.max(0, daily.length - backupsToKeep));
    await Promise.all(expired.map((name) => fs.unlink(path.join(backupDir, name))));
  }

  /**
   * Lees het document, laat `mutator` het aanpassen en schrijf het terug.
   * Gooit de mutator een fout, dan wordt er niets geschreven.
   */
  function update(mutator) {
    const run = queue.then(async () => {
      const doc = await read();
      const result = await mutator(doc);
      await write(doc);
      return result;
    });
    queue = run.catch(() => {});
    return run;
  }

  return { file, read, update, backup };
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
