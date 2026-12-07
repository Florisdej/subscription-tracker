import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  costsByCategory,
  daysBetween,
  estimatedTotalPaid,
  monthlyAmount,
  monthlyForecast,
  nextPaymentDate,
  parseDate,
  paymentsBetween,
  paymentsMadeUntil,
  summarize,
  upcomingPayments,
} from '../public/lib/schedule.js';

const TODAY = '2026-12-07'; // een maandag

const sub = (overrides = {}) => ({
  id: overrides.name ?? 'test',
  name: 'Test',
  amount: 10,
  cycle: { every: 1, unit: 'month' },
  startDate: '2026-01-15',
  trial: false,
  category: '',
  status: 'active',
  statusDate: null,
  ...overrides,
});

test('maandelijks: volgende betaling schuift door naar de volgende maand', () => {
  assert.equal(nextPaymentDate(sub(), TODAY), '2026-12-15');
  assert.equal(nextPaymentDate(sub(), '2026-12-15'), '2026-12-15');
  assert.equal(nextPaymentDate(sub(), '2026-12-16'), '2027-01-15');
});

test('een eerste betaling in de toekomst is zelf de volgende betaling', () => {
  assert.equal(nextPaymentDate(sub({ startDate: '2027-03-01' }), TODAY), '2027-03-01');
});

test('maandeinde blijft maandeinde: 31 jan → 28 feb → 31 mrt', () => {
  assert.deepEqual(paymentsBetween(sub({ startDate: '2026-01-31' }), '2026-01-01', '2026-05-31'), [
    '2026-01-31',
    '2026-02-28',
    '2026-03-31',
    '2026-04-30',
    '2026-05-31',
  ]);
});

test('elke 2 maanden vanaf 31 januari', () => {
  const s = sub({ startDate: '2026-01-31', cycle: { every: 2, unit: 'month' } });
  assert.deepEqual(paymentsBetween(s, '2026-01-01', '2026-12-31'), [
    '2026-01-31',
    '2026-03-31',
    '2026-05-31',
    '2026-07-31',
    '2026-09-30',
    '2026-11-30',
  ]);
  assert.equal(nextPaymentDate(s, TODAY), '2027-01-31');
});

test('jaarlijks op 29 februari valt in gewone jaren op 28 februari', () => {
  const s = sub({ startDate: '2024-02-29', cycle: { every: 1, unit: 'year' } });
  assert.deepEqual(paymentsBetween(s, '2024-01-01', '2028-12-31'), [
    '2024-02-29',
    '2025-02-28',
    '2026-02-28',
    '2027-02-28',
    '2028-02-29',
  ]);
});

test('per kwartaal', () => {
  const s = sub({ cycle: { every: 3, unit: 'month' } });
  assert.equal(nextPaymentDate(s, TODAY), '2027-01-15');
  assert.deepEqual(paymentsBetween(s, '2026-01-01', '2026-12-31'), ['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15']);
});

test('wekelijks, elke 4 weken en elke 3 dagen', () => {
  const weekly = sub({ startDate: '2026-11-02', cycle: { every: 1, unit: 'week' } });
  assert.equal(nextPaymentDate(weekly, TODAY), '2026-12-07');
  assert.equal(nextPaymentDate(weekly, '2026-12-08'), '2026-12-14');

  const fourWeekly = sub({ startDate: '2026-11-02', cycle: { every: 4, unit: 'week' } });
  assert.equal(nextPaymentDate(fourWeekly, TODAY), '2026-12-28');

  const everyThreeDays = sub({ startDate: '2026-12-01', cycle: { every: 3, unit: 'day' } });
  assert.equal(nextPaymentDate(everyThreeDays, TODAY), '2026-12-07');
  assert.equal(nextPaymentDate(everyThreeDays, '2026-12-08'), '2026-12-10');
});

test('heel oude startdatum blijft snel en klopt', () => {
  const daily = sub({ startDate: '1990-01-01', cycle: { every: 1, unit: 'day' } });
  assert.equal(nextPaymentDate(daily, TODAY), TODAY);
  const yearly = sub({ startDate: '1990-06-30', cycle: { every: 1, unit: 'year' } });
  assert.equal(nextPaymentDate(yearly, TODAY), '2027-06-30');
});

test('aantal betalingen tot en met een datum', () => {
  assert.equal(paymentsMadeUntil(sub(), '2026-01-14'), 0);
  assert.equal(paymentsMadeUntil(sub(), '2026-01-15'), 1);
  assert.equal(paymentsMadeUntil(sub(), TODAY), 11);
});

test('kosten omrekenen naar een bedrag per maand', () => {
  assert.equal(monthlyAmount(sub({ amount: 120, cycle: { every: 1, unit: 'year' } })), 10);
  assert.equal(monthlyAmount(sub({ amount: 30, cycle: { every: 3, unit: 'month' } })), 10);
  assert.ok(Math.abs(monthlyAmount(sub({ amount: 7, cycle: { every: 1, unit: 'week' } })) - 30.436875) < 1e-9);
});

const mixed = [
  sub({ name: 'A' }), // € 10 per maand, 15e
  sub({ name: 'B', amount: 120, startDate: '2025-12-20', cycle: { every: 1, unit: 'year' } }),
  sub({ name: 'C', startDate: '2026-01-10', status: 'cancelled', statusDate: '2026-06-01' }),
  sub({ name: 'D', amount: 5, startDate: '2026-12-10', trial: true }),
  sub({ name: 'E', amount: 2, startDate: '2026-11-02', cycle: { every: 1, unit: 'week' } }),
];

test('komende betalingen: gesorteerd, zonder gestopte abonnementen, met einde proefperiode', () => {
  const items = upcomingPayments(mixed, TODAY, 30);
  assert.deepEqual(
    items.map((item) => `${item.date} ${item.sub.name}`),
    [
      '2026-12-07 E',
      '2026-12-10 D',
      '2026-12-14 E',
      '2026-12-15 A',
      '2026-12-20 B',
      '2026-12-21 E',
      '2026-12-28 E',
      '2027-01-04 E',
    ],
  );
  assert.equal(items.find((item) => item.sub.name === 'D').trialEnds, true);
  assert.equal(items.find((item) => item.sub.name === 'A').trialEnds, false);
});

test('samenvatting', () => {
  const summary = summarize(mixed, TODAY);
  assert.equal(summary.activeCount, 4);
  assert.equal(summary.stoppedCount, 1);
  assert.equal(summary.trialCount, 1);
  assert.ok(Math.abs(summary.monthly - (10 + 10 + 5 + (2 * 30.436875) / 7)) < 1e-9);
  assert.equal(summary.next30Count, 8);
  assert.equal(summary.next30Total, 145);
});

test('prognose per maand zet jaarlijkse betalingen in de juiste maand', () => {
  const buckets = monthlyForecast([mixed[0], mixed[1]], TODAY, 12);
  assert.equal(buckets.length, 12);
  assert.equal(buckets[0].key, '2026-12');
  assert.equal(buckets[0].total, 130);
  assert.equal(buckets[1].key, '2027-01');
  assert.equal(buckets[1].total, 10);
  assert.equal(buckets[11].key, '2027-11');
  assert.equal(buckets[11].total, 10);
});

test('kosten per categorie: hoofdletters maken niet uit, duurste eerst', () => {
  const groups = costsByCategory([
    sub({ category: 'Streaming', amount: 10 }),
    sub({ category: 'streaming ', amount: 5 }),
    sub({ category: '', amount: 20 }),
    sub({ category: 'Muziek', amount: 11, status: 'paused' }),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.label, g.monthly, g.count]),
    [
      ['', 20, 1],
      ['Streaming', 15, 2],
    ],
  );
});

test('geschat totaal betaald, ook voor opgezegde abonnementen', () => {
  assert.deepEqual(estimatedTotalPaid(sub(), TODAY), { count: 11, total: 110 });
  assert.deepEqual(estimatedTotalPaid(mixed[2], TODAY), { count: 5, total: 50 });
});

test('datumrekenen over jaargrens en zomertijd heen', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-28', 2), '2026-03-30');
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2);
  assert.equal(daysBetween('2026-10-24', '2026-10-26'), 2);
});

test('ongeldige datums worden herkend', () => {
  assert.equal(parseDate('2026-02-30'), null);
  assert.equal(parseDate('2026-13-01'), null);
  assert.equal(parseDate('26-1-1'), null);
  assert.equal(parseDate(undefined), null);
  assert.deepEqual(parseDate('2028-02-29'), { y: 2028, m: 2, d: 29 });
});
