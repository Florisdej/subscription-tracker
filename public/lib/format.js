// Nederlandse weergave van bedragen, datums en frequenties.
import { parseDate } from './schedule.js';

const money = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const moneyWhole = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

const dates = {
  short: new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
  long: new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
  weekday: new Intl.DateTimeFormat('nl-NL', { weekday: 'short', timeZone: 'UTC' }),
  month: new Intl.DateTimeFormat('nl-NL', { month: 'short', timeZone: 'UTC' }),
  monthLong: new Intl.DateTimeFormat('nl-NL', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
};

const toDate = (iso) => {
  const { y, m, d } = parseDate(iso);
  return new Date(Date.UTC(y, m - 1, d));
};

export const formatMoney = (amount) => money.format(Math.round(amount * 100) / 100);
export const formatMoneyWhole = (amount) => moneyWhole.format(amount);

/** "15 dec." — met jaartal als het niet in hetzelfde jaar als `today` valt. */
export function formatDate(iso, today) {
  const sameYear = today && iso.slice(0, 4) === today.slice(0, 4);
  return (sameYear ? dates.short : dates.long).format(toDate(iso));
}

export const formatDateLong = (iso) => dates.long.format(toDate(iso));
export const formatWeekday = (iso) => dates.weekday.format(toDate(iso)).replace('.', '');
export const formatMonthShort = (y, m) => dates.month.format(new Date(Date.UTC(y, m - 1, 1))).replace('.', '');
export const formatMonthLong = (y, m) => dates.monthLong.format(new Date(Date.UTC(y, m - 1, 1)));

export function relativeDays(days) {
  if (days === 0) return 'vandaag';
  if (days === 1) return 'morgen';
  if (days === -1) return 'gisteren';
  if (days > 1) return `over ${days} dagen`;
  return `${-days} dagen geleden`;
}

const UNIT_NAMES = {
  day: ['dag', 'dagen'],
  week: ['week', 'weken'],
  month: ['maand', 'maanden'],
  year: ['jaar', 'jaar'],
};

/** "per maand", "per kwartaal", "per 2 weken", … */
export function cycleLabel({ every, unit }) {
  if (unit === 'month' && every === 3) return 'per kwartaal';
  if (unit === 'month' && every === 6) return 'per half jaar';
  if (unit === 'month' && every === 12) return 'per jaar';
  const [one, many] = UNIT_NAMES[unit];
  return every === 1 ? `per ${one}` : `per ${every} ${many}`;
}

export const unitName = (unit, every) => UNIT_NAMES[unit][every === 1 ? 0 : 1];

export const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
