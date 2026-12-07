// Rekenwerk rond betaaldata en kosten. Puur JavaScript zonder afhankelijkheden,
// zodat de browser, de server en de tests precies dezelfde code gebruiken.
//
// Datums zijn altijd strings in de vorm 'YYYY-MM-DD'. Al het rekenwerk gebeurt
// in UTC, zodat zomer- en wintertijd nooit een dag kunnen verschuiven.
//
// Een abonnement heeft een startDate (de eerste betaling) en een cycle
// ({ every: 1, unit: 'month' }). Betaling k valt op startDate + k × cycle,
// altijd vanaf de startdatum gerekend: wie op 31 januari begint, betaalt op
// 28 februari en daarna weer op 31 maart.

export const UNITS = ['day', 'week', 'month', 'year'];

const DAY_MS = 86_400_000;
const AVG_DAYS_PER_MONTH = 365.2425 / 12;

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function parseDate(iso) {
  const match = typeof iso === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 1900 || y > 2999 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

export const isValidDate = (iso) => parseDate(iso) !== null;

export function formatISO({ y, m, d }) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** De datum van vandaag in de tijdzone van de gebruiker. */
export function todayISO(now = new Date()) {
  return formatISO({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() });
}

const toMs = ({ y, m, d }) => Date.UTC(y, m - 1, d);

function fromMs(ms) {
  const date = new Date(ms);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

export function addDays(iso, days) {
  return formatISO(fromMs(toMs(parseDate(iso)) + days * DAY_MS));
}

export function daysBetween(fromIso, toIso) {
  return Math.round((toMs(parseDate(toIso)) - toMs(parseDate(fromIso))) / DAY_MS);
}

/** Eerste en laatste dag van de maand waarin `iso` valt, plus `offset` maanden. */
export function monthRange(iso, offset = 0) {
  const { y, m } = shift(parseDate(iso), 'month', offset);
  return { y, m, first: formatISO({ y, m, d: 1 }), last: formatISO({ y, m, d: daysInMonth(y, m) }) };
}

function shift(parts, unit, n) {
  if (unit === 'day') return fromMs(toMs(parts) + n * DAY_MS);
  if (unit === 'week') return fromMs(toMs(parts) + n * 7 * DAY_MS);
  if (unit === 'month' || unit === 'year') {
    const index = parts.y * 12 + (parts.m - 1) + (unit === 'year' ? 12 * n : n);
    const y = Math.floor(index / 12);
    const m = index - y * 12 + 1;
    return { y, m, d: Math.min(parts.d, daysInMonth(y, m)) };
  }
  throw new Error(`Onbekende periode: ${unit}`);
}

function assertCycle(cycle) {
  if (!cycle || !Number.isInteger(cycle.every) || cycle.every < 1 || !UNITS.includes(cycle.unit)) {
    throw new Error(`Ongeldige frequentie: ${JSON.stringify(cycle)}`);
  }
}

/** Datum van betaling nummer k (k = 0 is de eerste betaling). */
export function paymentDate(startDate, cycle, k) {
  return formatISO(shift(parseDate(startDate), cycle.unit, cycle.every * k));
}

/** Kleinste k waarvoor betaling k op of na `date` valt. */
function firstPaymentIndexFrom(startDate, cycle, date) {
  assertCycle(cycle);
  if (date <= startDate) return 0;
  let k;
  if (cycle.unit === 'day' || cycle.unit === 'week') {
    const period = cycle.every * (cycle.unit === 'week' ? 7 : 1);
    k = Math.ceil(daysBetween(startDate, date) / period);
  } else {
    const start = parseDate(startDate);
    const target = parseDate(date);
    const period = cycle.every * (cycle.unit === 'year' ? 12 : 1);
    k = Math.floor(((target.y - start.y) * 12 + (target.m - start.m)) / period);
  }
  while (k > 0 && paymentDate(startDate, cycle, k - 1) >= date) k--;
  while (paymentDate(startDate, cycle, k) < date) k++;
  return k;
}

/** Eerstvolgende betaling op of na `today`. */
export function nextPaymentDate(sub, today) {
  return paymentDate(sub.startDate, sub.cycle, firstPaymentIndexFrom(sub.startDate, sub.cycle, today));
}

/** Alle betaaldata van `from` tot en met `to`. */
export function paymentsBetween(sub, from, to) {
  const dates = [];
  for (let k = firstPaymentIndexFrom(sub.startDate, sub.cycle, from); ; k++) {
    const date = paymentDate(sub.startDate, sub.cycle, k);
    if (date > to) return dates;
    dates.push(date);
  }
}

/** Aantal betalingen tot en met `date`. */
export function paymentsMadeUntil(sub, date) {
  if (date < sub.startDate) return 0;
  return firstPaymentIndexFrom(sub.startDate, sub.cycle, addDays(date, 1));
}

/** Gemiddelde kosten per maand, ongeacht hoe vaak je betaalt. */
export function monthlyAmount(sub) {
  const { every, unit } = sub.cycle;
  if (unit === 'day') return (sub.amount * AVG_DAYS_PER_MONTH) / every;
  if (unit === 'week') return (sub.amount * AVG_DAYS_PER_MONTH) / (7 * every);
  if (unit === 'month') return sub.amount / every;
  if (unit === 'year') return sub.amount / (12 * every);
  throw new Error(`Onbekende periode: ${unit}`);
}

export const yearlyAmount = (sub) => monthlyAmount(sub) * 12;

export const isActive = (sub) => sub.status === 'active';

/** Proefperiode die nog loopt: de eerste betaling moet nog komen. */
export const isTrialRunning = (sub, today) => isActive(sub) && Boolean(sub.trial) && sub.startDate > today;

/** Betalingen van actieve abonnementen in de komende `days` dagen (vandaag telt mee). */
export function upcomingPayments(subs, today, days = 30) {
  const end = addDays(today, days - 1);
  const items = [];
  for (const sub of subs) {
    if (!isActive(sub)) continue;
    for (const date of paymentsBetween(sub, today, end)) {
      items.push({ sub, date, amount: sub.amount, trialEnds: Boolean(sub.trial) && date === sub.startDate });
    }
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
}

/** Werkelijke uitgaven per kalendermaand, beginnend bij de huidige maand. */
export function monthlyForecast(subs, today, months = 12) {
  const buckets = Array.from({ length: months }, (_, i) => {
    const { y, m, first } = monthRange(today, i);
    return { key: first.slice(0, 7), y, m, total: 0, payments: [] };
  });
  const from = monthRange(today, 0).first;
  const to = monthRange(today, months - 1).last;
  const byKey = new Map(buckets.map((bucket) => [bucket.key, bucket]));
  for (const sub of subs) {
    if (!isActive(sub)) continue;
    for (const date of paymentsBetween(sub, from, to)) {
      const bucket = byKey.get(date.slice(0, 7));
      bucket.total += sub.amount;
      bucket.payments.push({ sub, date });
    }
  }
  return buckets;
}

/** Maandkosten per categorie (hoofdletters maken niet uit), duurste eerst. */
export function costsByCategory(subs) {
  const groups = new Map();
  for (const sub of subs) {
    if (!isActive(sub)) continue;
    const label = sub.category?.trim() ?? '';
    const key = label.toLocaleLowerCase('nl');
    const group = groups.get(key) ?? { key, label, monthly: 0, count: 0 };
    group.monthly += monthlyAmount(sub);
    group.count += 1;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.monthly - a.monthly || a.label.localeCompare(b.label, 'nl'));
}

/** Kerncijfers voor het overzicht bovenaan. */
export function summarize(subs, today) {
  const active = subs.filter(isActive);
  const monthly = active.reduce((sum, sub) => sum + monthlyAmount(sub), 0);
  const upcoming = upcomingPayments(subs, today, 30);
  return {
    activeCount: active.length,
    stoppedCount: subs.length - active.length,
    trialCount: active.filter((sub) => isTrialRunning(sub, today)).length,
    monthly,
    yearly: monthly * 12,
    next30Total: upcoming.reduce((sum, item) => sum + item.amount, 0),
    next30Count: upcoming.length,
  };
}

/**
 * Geschatte totale uitgave sinds de startdatum, tegen de huidige prijs.
 * Voor gestopte abonnementen tellen alleen betalingen tot de stopdatum.
 */
export function estimatedTotalPaid(sub, today) {
  const end = !isActive(sub) && sub.statusDate && sub.statusDate < today ? sub.statusDate : today;
  const count = paymentsMadeUntil(sub, end);
  return { count, total: count * sub.amount };
}
