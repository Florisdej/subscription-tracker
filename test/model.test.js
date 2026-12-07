import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSubscription, normalizeUrl, parseAmount } from '../public/lib/model.js';
import { cycleLabel, formatMoney, relativeDays } from '../public/lib/format.js';

test('bedragen in Nederlandse en Engelse notatie', () => {
  const cases = [
    ['13,99', 13.99],
    ['13.99', 13.99],
    ['€ 9,99', 9.99],
    ['€9', 9],
    ['1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    [',99', 0.99],
    ['10', 10],
    [12.5, 12.5],
  ];
  for (const [input, expected] of cases) assert.equal(parseAmount(input), expected, String(input));
  for (const input of ['', 'abc', '12,5x', null, undefined]) assert.ok(Number.isNaN(parseAmount(input)), String(input));
});

test('website-adressen', () => {
  assert.deepEqual(normalizeUrl('netflix.com/account'), { url: 'https://netflix.com/account' });
  assert.deepEqual(normalizeUrl(' http://example.com '), { url: 'http://example.com/' });
  assert.deepEqual(normalizeUrl('example.com:8080/x'), { url: 'https://example.com:8080/x' });
  assert.deepEqual(normalizeUrl(''), { url: '' });
  assert.ok(normalizeUrl('javascript:alert(1)').error);
  assert.ok(normalizeUrl('mailto:iemand@example.com').error);
  assert.ok(normalizeUrl('geen adres').error);
});

test('een geldig abonnement wordt opgeschoond', () => {
  const { value, errors } = normalizeSubscription({
    name: '  Netflix ',
    amount: '13,99',
    cycle: { every: '1', unit: 'month' },
    startDate: '2026-01-15',
    category: ' Streaming ',
    statusDate: '2026-02-01',
    onbekendVeld: 'weg ermee',
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(value, {
    name: 'Netflix',
    amount: 13.99,
    cycle: { every: 1, unit: 'month' },
    startDate: '2026-01-15',
    trial: false,
    category: 'Streaming',
    paymentMethod: '',
    url: '',
    notes: '',
    status: 'active',
    statusDate: null,
  });
});

test('ongeldige invoer geeft begrijpelijke fouten', () => {
  const { errors } = normalizeSubscription({ name: ' ', amount: '-3', cycle: { every: 0, unit: 'eeuw' }, startDate: '2026-02-30' });
  assert.equal(errors.length, 5);
  assert.equal(normalizeSubscription(null).errors.length, 5);
});

test('status en stopdatum', () => {
  const base = { name: 'X', amount: 1, cycle: { every: 1, unit: 'month' }, startDate: '2026-01-01' };
  assert.equal(normalizeSubscription({ ...base, status: 'cancelled', statusDate: '2026-06-01' }).value.statusDate, '2026-06-01');
  assert.equal(normalizeSubscription({ ...base, status: 'onzin' }).value.status, 'active');
  assert.equal(normalizeSubscription({ ...base, amount: '9,999' }).value.amount, 10);
});

test('Nederlandse weergave', () => {
  assert.equal(cycleLabel({ every: 1, unit: 'month' }), 'per maand');
  assert.equal(cycleLabel({ every: 3, unit: 'month' }), 'per kwartaal');
  assert.equal(cycleLabel({ every: 6, unit: 'month' }), 'per half jaar');
  assert.equal(cycleLabel({ every: 2, unit: 'week' }), 'per 2 weken');
  assert.equal(cycleLabel({ every: 2, unit: 'year' }), 'per 2 jaar');
  assert.equal(relativeDays(0), 'vandaag');
  assert.equal(relativeDays(1), 'morgen');
  assert.equal(relativeDays(5), 'over 5 dagen');
  assert.match(formatMoney(1234.5), /^€\s1\.234,50$/);
});
