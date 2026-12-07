// Het gegevensmodel van een abonnement, plus controle en opschoning van invoer.
// Wordt gebruikt door het formulier in de browser én door de server.
import { UNITS, isValidDate } from './schedule.js';

export const STATUSES = ['active', 'paused', 'cancelled'];

export const STATUS_LABELS = {
  active: 'Actief',
  paused: 'Gepauzeerd',
  cancelled: 'Opgezegd',
};

/**
 * Lees een bedrag zoals mensen het typen: "13,99", "13.99", "€ 1.234,56".
 * Geeft NaN terug als het geen bedrag is.
 */
export function parseAmount(input) {
  if (typeof input === 'number') return input;
  if (typeof input !== 'string') return NaN;
  let text = input.replace(/[\s €]/g, '').replace(/^eur/i, '');
  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  if (lastComma !== -1 && lastDot !== -1) {
    // Beide tekens: het laatste is het decimaalteken, het andere scheidt duizendtallen.
    const [decimal, thousands] = lastComma > lastDot ? [',', '.'] : ['.', ','];
    text = text.split(thousands).join('').replace(decimal, '.');
  } else if (lastComma !== -1) {
    text = text.indexOf(',') === lastComma ? text.replace(',', '.') : text.split(',').join('');
  } else if (lastDot !== -1 && text.indexOf('.') !== lastDot) {
    text = text.split('.').join(''); // "1.234.567"
  }
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(text) ? Number(text) : NaN;
}

/** Een website-adres netjes maken: "netflix.com" wordt "https://netflix.com/". */
export function normalizeUrl(input) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text) return { url: '' };
  let candidate = text;
  if (!/^https?:\/\//i.test(candidate)) {
    // Een ander schema (javascript:, mailto:, …) weigeren we; "host:8080" niet.
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(candidate)) return { error: 'Website moet met http:// of https:// beginnen' };
    candidate = `https://${candidate}`;
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('schema');
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') throw new Error('host');
    return { url: url.href };
  } catch {
    return { error: 'Website is geen geldig adres' };
  }
}

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/**
 * Controleer en schoon een abonnement op. Geeft { value, errors } terug;
 * `value` bevat alleen bekende velden in de juiste vorm.
 */
export function normalizeSubscription(input) {
  const src = input && typeof input === 'object' ? input : {};
  const errors = [];

  const name = text(src.name, 100);
  if (!name) errors.push('Vul een naam in');

  const amount = parseAmount(src.amount);
  if (!Number.isFinite(amount) || amount < 0) errors.push('Vul een geldig bedrag in (0 of meer)');
  else if (amount >= 1_000_000) errors.push('Dat bedrag is wel erg hoog');

  const every = Number(src.cycle?.every);
  const unit = src.cycle?.unit;
  if (!Number.isInteger(every) || every < 1 || every > 365) errors.push('De frequentie moet een heel getal van 1 tot en met 365 zijn');
  if (!UNITS.includes(unit)) errors.push('Kies een geldige periode');

  const startDate = src.startDate;
  if (!isValidDate(startDate)) errors.push('Vul een geldige datum voor de eerste betaling in');

  const status = STATUSES.includes(src.status) ? src.status : 'active';
  const statusDate = status !== 'active' && isValidDate(src.statusDate) ? src.statusDate : null;

  const website = normalizeUrl(src.url);
  if (website.error) errors.push(website.error);

  return {
    value: {
      name,
      amount: Number.isFinite(amount) ? Math.round(amount * 100) / 100 : amount,
      cycle: { every, unit },
      startDate,
      trial: Boolean(src.trial),
      category: text(src.category, 60),
      paymentMethod: text(src.paymentMethod, 60),
      url: website.url ?? '',
      notes: text(src.notes, 2000),
      status,
      statusDate,
    },
    errors,
  };
}
