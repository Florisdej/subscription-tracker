// De interface van de abonnementen-app. Geen framework: de pagina wordt bij elke
// wijziging opnieuw opgebouwd uit `state`. Alle tekst gaat via textContent, dus
// namen of notities kunnen nooit als HTML worden uitgevoerd.
import {
  costsByCategory,
  daysBetween,
  estimatedTotalPaid,
  isActive,
  isTrialRunning,
  isValidDate,
  monthlyAmount,
  monthlyForecast,
  nextPaymentDate,
  summarize,
  todayISO,
  upcomingPayments,
  yearlyAmount,
} from './lib/schedule.js';
import { STATUS_LABELS, normalizeSubscription, normalizeUrl, parseAmount } from './lib/model.js';
import {
  cycleLabel,
  formatDate,
  formatDateLong,
  formatMoney,
  formatMoneyWhole,
  formatMonthLong,
  formatMonthShort,
  formatWeekday,
  plural,
  relativeDays,
  unitName,
} from './lib/format.js';

const DEFAULT_CATEGORIES = [
  'Streaming',
  'Muziek',
  'Software',
  'Cloudopslag',
  'Nieuws & tijdschriften',
  'Gaming',
  'Sport & fitness',
  'Telefoon & internet',
  'Verzekeringen',
  'Goede doelen',
  'Overig',
];
const DEFAULT_PAYMENT_METHODS = ['Automatische incasso', 'Creditcard', 'iDEAL', 'PayPal', 'Apple', 'Google Play'];
const CYCLE_PRESETS = new Set(['1-week', '2-week', '4-week', '1-month', '3-month', '6-month', '1-year']);
const UPCOMING_LIMIT = 8;
const TRIAL_WARNING_DAYS = 7;
const PREFS_KEY = 'abonnementen:weergave';

const collator = new Intl.Collator('nl', { sensitivity: 'base', numeric: true });
const longDate = new Intl.DateTimeFormat('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

const state = {
  subs: [],
  invalid: [],
  loaded: false,
  loadError: null,
  notice: null,
  today: todayISO(),
  showAllUpcoming: false,
  view: { status: 'active', sort: 'next', query: '', category: null, forecastTable: false, ...loadPrefs() },
};

// ---------- Kleine hulpjes ----------

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const capitalize = (text) => text.charAt(0).toLocaleUpperCase('nl') + text.slice(1);
const categoryKey = (sub) => (sub.category ?? '').trim().toLocaleLowerCase('nl');

/** Bouw een element: h('p', { class: 'x', onclick: fn }, 'tekst', kindElement). */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'style') {
      for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v);
    } else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...flatten(children));
  return el;
}

function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  el.append(...flatten(children));
  return el;
}

function flatten(children) {
  return children
    .flat(Infinity)
    .filter((child) => child !== null && child !== undefined && child !== false)
    .map((child) => (child instanceof Node ? child : String(child)));
}

/** Vervang de inhoud van een element; null/undefined worden overgeslagen. */
const setChildren = (el, ...children) => el.replaceChildren(...flatten(children));

const ICONS = {
  plus: ['M5 12h14', 'M12 5v14'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  alert: ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3', 'M12 9v4', 'M12 17h.01'],
  external: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
  repeat: [
    'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
    'M21 3v5h-5',
    'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
    'M8 16H3v5',
  ],
};

const icon = (name) =>
  svg('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, ...ICONS[name].map((d) => svg('path', { d })));

function loadPrefs() {
  try {
    const prefs = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return {
      ...(['active', 'stopped', 'all'].includes(prefs.status) ? { status: prefs.status } : {}),
      ...(['next', 'amount', 'name', 'category'].includes(prefs.sort) ? { sort: prefs.sort } : {}),
      forecastTable: prefs.forecastTable === true,
    };
  } catch {
    return {};
  }
}

function savePrefs() {
  try {
    const { status, sort, forecastTable } = state.view;
    localStorage.setItem(PREFS_KEY, JSON.stringify({ status, sort, forecastTable }));
  } catch {
    // Geen opslag beschikbaar (privévenster): dan onthouden we het gewoon niet.
  }
}

// ---------- Server ----------

async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('De server is niet bereikbaar. Draait de app nog? Start hem opnieuw met npm start.');
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error ?? `Er ging iets mis (foutcode ${res.status}).`);
    err.details = Array.isArray(data?.details) ? data.details : [];
    throw err;
  }
  return data;
}

async function load() {
  try {
    const data = await api('/api/subscriptions');
    state.subs = data.subscriptions;
    state.invalid = data.invalid ?? [];
    state.loadError = null;
  } catch (err) {
    state.loadError = err;
  }
  state.loaded = true;
  render();
}

// ---------- Weergave ----------

function render() {
  state.today = todayISO();
  $('#today-label').textContent = capitalize(longDate.format(new Date()));
  renderBanner();
  renderAlerts();
  renderKpis();
  renderFilters();
  renderList();
  renderUpcoming();
  renderCategories();
  renderForecast();
  renderDatalists();
}

let lastBannerKey = '';

function renderBanner() {
  const boxes = [];
  if (state.loadError) {
    boxes.push({
      kind: 'error',
      title: state.loadError.message,
      details: state.loadError.details,
      action: h('button', { type: 'button', class: 'btn btn-small', onclick: load }, 'Opnieuw proberen'),
    });
  }
  if (state.notice) {
    boxes.push({
      ...state.notice,
      action: h('button', { type: 'button', class: 'btn btn-small', onclick: () => ((state.notice = null), renderBanner()) }, 'Sluiten'),
    });
  }
  if (state.invalid.length) {
    const n = state.invalid.length;
    boxes.push({
      kind: 'warning',
      title: `${plural(n, 'regel', 'regels')} in het databestand ${n === 1 ? 'klopt' : 'kloppen'} niet en ${n === 1 ? 'wordt' : 'worden'} daarom niet getoond.`,
      details: state.invalid.map((item) => `${item.name ?? `Regel ${item.index + 1}`}: ${item.errors.join(', ')}`),
    });
  }

  const key = JSON.stringify(boxes.map(({ kind, title, details }) => [kind, title, details]));
  if (key === lastBannerKey) return;
  lastBannerKey = key;

  const banner = $('#banner');
  setChildren(banner,
    ...boxes.map((box) =>
      h(
        'div',
        { class: `notice notice-${box.kind}` },
        icon('alert'),
        h(
          'div',
          { class: 'notice-body' },
          h('p', { class: 'notice-title' }, box.title),
          box.details?.length ? h('ul', { class: 'notice-details' }, ...box.details.map((d) => h('li', {}, d))) : null,
        ),
        box.action ?? null,
      ),
    ),
  );
  banner.hidden = boxes.length === 0;
}

function renderAlerts() {
  const { today } = state;
  const endingTrials = state.subs
    .filter((s) => isActive(s) && s.trial && s.startDate >= today && daysBetween(today, s.startDate) <= TRIAL_WARNING_DAYS)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  setChildren($('#alerts'),
    ...endingTrials.map((sub) => {
      const days = daysBetween(today, sub.startDate);
      const when = days === 0 ? 'vandaag' : days === 1 ? 'morgen' : `over ${days} dagen`;
      return h(
        'div',
        { class: 'alert' },
        icon('alert'),
        h(
          'p',
          { class: 'alert-text' },
          h('strong', {}, `Proefperiode van ${sub.name} loopt af. `),
          `De eerste betaling van ${formatMoney(sub.amount)} is ${when} (${formatDate(sub.startDate, today)}).`,
        ),
        h(
          'div',
          { class: 'alert-actions' },
          sub.url ? h('a', { class: 'btn btn-small', href: sub.url, target: '_blank', rel: 'noopener noreferrer' }, 'Opzeggen', icon('external')) : null,
          h('button', { type: 'button', class: 'btn btn-small', onclick: () => openDialog(sub) }, 'Bekijken'),
        ),
      );
    }),
  );
}

function renderKpis() {
  const s = summarize(state.subs, state.today);
  const tiles = [
    {
      label: 'Per maand',
      value: formatMoney(s.monthly),
      sub: s.trialCount ? `gemiddeld, incl. ${plural(s.trialCount, 'proefperiode', 'proefperiodes')}` : 'gemiddeld, jaarbetalingen omgerekend',
    },
    { label: 'Per jaar', value: formatMoney(s.yearly), sub: `ongeveer ${formatMoney(s.yearly / 365.2425)} per dag` },
    { label: 'Actieve abonnementen', value: String(s.activeCount), sub: s.stoppedCount ? `en ${s.stoppedCount} gestopt` : 'geen gestopte' },
    {
      label: 'Komende 30 dagen',
      value: formatMoney(s.next30Total),
      sub: s.next30Count ? plural(s.next30Count, 'betaling', 'betalingen') : 'geen betalingen',
    },
  ];
  setChildren($('#kpis'),
    ...tiles.map((tile) =>
      h('div', { class: 'kpi' }, h('p', { class: 'kpi-label' }, tile.label), h('p', { class: 'kpi-value' }, tile.value), h('p', { class: 'kpi-sub' }, tile.sub)),
    ),
  );
}

function categoryLabel(key) {
  const match = state.subs.find((s) => categoryKey(s) === key);
  return match?.category.trim() || 'Zonder categorie';
}

function renderFilters() {
  const active = state.subs.filter(isActive).length;
  const counts = { active, stopped: state.subs.length - active, all: state.subs.length };
  for (const button of $$('#status-filter button')) {
    button.setAttribute('aria-pressed', String(button.dataset.status === state.view.status));
    button.querySelector('.seg-count').textContent = counts[button.dataset.status];
  }
  $('#sort').value = state.view.sort;

  const chip = $('#category-chip');
  if (state.view.category === null) {
    chip.hidden = true;
    return;
  }
  setChildren(chip,
    h(
      'span',
      { class: 'chip' },
      'Categorie: ',
      h('strong', {}, categoryLabel(state.view.category)),
      h('button', { type: 'button', class: 'chip-x', 'aria-label': 'Categoriefilter wissen', onclick: () => setCategory(null) }, icon('x')),
    ),
  );
  chip.hidden = false;
}

function visibleSubs() {
  const { status, category, query, sort } = state.view;
  const q = query.trim().toLocaleLowerCase('nl');
  const next = new Map(state.subs.filter(isActive).map((s) => [s.id, nextPaymentDate(s, state.today)]));
  const byName = (a, b) => collator.compare(a.name, b.name);
  const comparators = {
    next: (a, b) =>
      Number(isActive(b)) - Number(isActive(a)) || (next.get(a.id) ?? '').localeCompare(next.get(b.id) ?? '') || byName(a, b),
    amount: (a, b) => monthlyAmount(b) - monthlyAmount(a) || byName(a, b),
    name: byName,
    category: (a, b) => Number(!a.category) - Number(!b.category) || collator.compare(a.category, b.category) || byName(a, b),
  };
  return state.subs
    .filter((s) => status === 'all' || (status === 'active') === isActive(s))
    .filter((s) => category === null || categoryKey(s) === category)
    .filter((s) => !q || [s.name, s.category, s.paymentMethod, s.notes].some((v) => v && v.toLocaleLowerCase('nl').includes(q)))
    .sort(comparators[sort] ?? comparators.next);
}

function renderList() {
  const items = visibleSubs();
  setChildren($('#sub-list'), ...items.map(subRow));

  const empty = $('#list-empty');
  if (!state.loaded || (state.loadError && state.subs.length === 0)) {
    empty.hidden = true;
  } else if (state.subs.length === 0) {
    setChildren(empty,
      h('div', { class: 'empty-icon' }, icon('repeat')),
      h('p', { class: 'empty-title' }, 'Nog geen abonnementen'),
      h('p', { class: 'empty-text' }, 'Voeg je eerste toe: streaming, muziek, cloudopslag, de sportschool, je telefoonabonnement…'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => openDialog() }, icon('plus'), 'Abonnement toevoegen'),
    );
    empty.hidden = false;
  } else if (items.length === 0) {
    setChildren(empty,
      h('p', { class: 'empty-title' }, 'Niets gevonden'),
      h('p', { class: 'empty-text' }, 'Geen abonnementen die bij je zoekopdracht of filters passen.'),
      h('button', { type: 'button', class: 'btn', onclick: clearFilters }, 'Filters wissen'),
    );
    empty.hidden = false;
  } else {
    empty.hidden = true;
  }
}

function subRow(sub) {
  const { today } = state;
  const active = isActive(sub);
  const next = active ? nextPaymentDate(sub, today) : null;
  const days = active ? daysBetween(today, next) : null;
  const trial = isTrialRunning(sub, today);
  const meta = [sub.category, sub.paymentMethod].filter(Boolean).join(' · ') || 'Geen categorie';
  const stoppedText = `${STATUS_LABELS[sub.status]}${sub.statusDate ? ` sinds ${formatDate(sub.statusDate, today)}` : ''}`;
  const isMonthly = sub.cycle.unit === 'month' && sub.cycle.every === 1;

  return h(
    'li',
    {},
    h(
      'button',
      { type: 'button', class: `sub-row${active ? '' : ' is-stopped'}`, onclick: () => openDialog(sub) },
      h('span', { class: `avatar slot-${colorSlot(sub.name)}`, 'aria-hidden': 'true' }, initials(sub.name)),
      h(
        'span',
        { class: 'sub-main' },
        h('span', { class: 'sub-title' }, h('span', { class: 'sub-name' }, sub.name), trial ? badge('trial', 'Proefperiode') : null),
        h('span', { class: 'sub-meta' }, meta),
        h('span', { class: 'sub-when-inline' }, active ? `Volgende: ${formatDate(next, today)} · ${relativeDays(days)}` : stoppedText),
      ),
      h(
        'span',
        { class: 'sub-when' },
        active
          ? [
              h('span', { class: 'sub-when-date' }, formatDate(next, today)),
              h('span', { class: `sub-when-rel${days <= 3 ? ' is-soon' : ''}` }, relativeDays(days)),
            ]
          : [
              h('span', { class: 'sub-when-date' }, STATUS_LABELS[sub.status]),
              sub.statusDate ? h('span', { class: 'sub-when-rel' }, `sinds ${formatDate(sub.statusDate, today)}`) : null,
            ],
      ),
      h(
        'span',
        { class: 'sub-price' },
        h('span', { class: 'sub-amount' }, formatMoney(sub.amount)),
        h('span', { class: 'sub-cycle' }, cycleLabel(sub.cycle)),
        isMonthly ? null : h('span', { class: 'sub-monthly' }, `≈ ${formatMoney(monthlyAmount(sub))} p/m`),
      ),
    ),
  );
}

const badge = (kind, label) => h('span', { class: `badge badge-${kind}` }, h('span', { class: 'badge-dot', 'aria-hidden': 'true' }), label);

/** Vaste kleur per naam (niet per positie), zodat een abonnement altijd dezelfde kleur houdt. */
function colorSlot(name) {
  let hash = 5381;
  for (const char of name.trim().toLocaleLowerCase('nl')) hash = ((hash * 33) ^ char.codePointAt(0)) >>> 0;
  return (hash % 8) + 1;
}

/** "Spotify Premium" → "SP", "Netflix" → "N", "iCloud+ 200 GB" → "I". */
function initials(name) {
  const [first, second] = name.trim().split(/\s+/);
  const firstLetter = first?.match(/[\p{L}\p{N}]/u)?.[0] ?? '?';
  const secondLetter = /^\p{L}/u.test(second ?? '') ? second[0] : '';
  return (firstLetter + secondLetter).toLocaleUpperCase('nl');
}

function renderUpcoming() {
  const el = $('#upcoming');
  const items = upcomingPayments(state.subs, state.today, 30);
  if (!items.length) {
    setChildren(el,
      h('p', { class: 'muted-empty' }, state.subs.length ? 'Geen betalingen in de komende 30 dagen.' : 'Hier zie je straks welke betalingen eraan komen.'),
    );
    return;
  }
  const shown = state.showAllUpcoming ? items : items.slice(0, UPCOMING_LIMIT);
  setChildren(el,
    h(
      'ol',
      { class: 'upcoming' },
      ...shown.map((item) => {
        const days = daysBetween(state.today, item.date);
        const [y, m, d] = item.date.split('-').map(Number);
        return h(
          'li',
          {},
          h(
            'button',
            { type: 'button', class: 'upcoming-row', onclick: () => openDialog(item.sub) },
            h(
              'span',
              { class: `date-chip${days <= 1 ? ' is-soon' : ''}` },
              h('span', { class: 'date-day' }, String(d)),
              h('span', { class: 'date-month' }, formatMonthShort(y, m)),
            ),
            h(
              'span',
              { class: 'upcoming-main' },
              h('span', { class: 'upcoming-name' }, item.sub.name),
              h(
                'span',
                { class: `upcoming-rel${days <= 1 ? ' is-soon' : ''}` },
                `${formatWeekday(item.date)} · ${relativeDays(days)}${item.trialEnds ? ' · einde proef' : ''}`,
              ),
            ),
            h('span', { class: 'upcoming-amount' }, formatMoney(item.amount)),
          ),
        );
      }),
    ),
    items.length > UPCOMING_LIMIT
      ? h(
          'button',
          {
            type: 'button',
            class: 'link-btn more-btn',
            onclick: () => {
              state.showAllUpcoming = !state.showAllUpcoming;
              renderUpcoming();
            },
          },
          state.showAllUpcoming ? 'Minder tonen' : `Alle ${items.length} tonen`,
        )
      : null,
  );
}

function renderCategories() {
  const el = $('#categories');
  const groups = costsByCategory(state.subs);
  if (!groups.length) {
    setChildren(el, h('p', { class: 'muted-empty' }, 'Nog geen actieve abonnementen.'));
    return;
  }
  const total = groups.reduce((sum, g) => sum + g.monthly, 0);
  const max = groups[0].monthly || 1;
  setChildren(el,
    h(
      'ul',
      { class: 'bars' },
      ...groups.map((group) => {
        const selected = state.view.category === group.key;
        const share = total ? Math.round((group.monthly / total) * 100) : 0;
        return h(
          'li',
          {},
          h(
            'button',
            {
              type: 'button',
              class: `bar-row${selected ? ' is-selected' : ''}`,
              'aria-pressed': String(selected),
              title: selected ? 'Filter wissen' : 'Alleen deze categorie tonen',
              onclick: () => setCategory(selected ? null : group.key),
            },
            h('span', { class: 'bar-label' }, group.label || 'Zonder categorie', h('span', { class: 'bar-count' }, `${group.count}×`)),
            h('span', { class: 'bar-value' }, formatMoney(group.monthly), h('span', { class: 'bar-share' }, ` · ${share}%`)),
            h(
              'span',
              { class: 'bar-track', 'aria-hidden': 'true' },
              h('span', { class: 'bar-fill', style: { '--w': `${(group.monthly / max) * 100}%` } }),
            ),
          ),
        );
      }),
    ),
  );
}

function renderForecast() {
  const el = $('#forecast');
  const toggle = $('#forecast-toggle');
  const buckets = monthlyForecast(state.subs, state.today, 12);
  const max = Math.max(...buckets.map((b) => b.total));
  hideTooltip();
  if (max === 0) {
    toggle.hidden = true;
    setChildren(el, h('p', { class: 'muted-empty' }, 'Nog niets te tonen.'));
    return;
  }
  toggle.hidden = false;
  toggle.textContent = state.view.forecastTable ? 'Grafiek' : 'Tabel';
  toggle.setAttribute('aria-pressed', String(state.view.forecastTable));

  const peak = buckets.reduce((a, b) => (b.total > a.total ? b : a));
  setChildren(el,
    state.view.forecastTable ? forecastTable(buckets) : forecastChart(buckets, max, peak),
    h(
      'p',
      { class: 'chart-summary' },
      `Duurste maand: ${formatMonthLong(peak.y, peak.m)} met ${formatMoney(peak.total)}.`,
      state.view.forecastTable ? null : ' Wijs een maand aan voor de details.',
    ),
  );
}

/** Ronde aslabels: 0, 50, 100, … */
function niceTicks(max, count = 3) {
  const raw = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= raw);
  const ticks = [];
  for (let value = 0; value < max + step; value += step) ticks.push(value);
  return ticks;
}

function forecastChart(buckets, max, peak) {
  const ticks = niceTicks(max);
  const top = ticks.at(-1);
  const tickLabel = (value) => (Number.isInteger(value) ? formatMoneyWhole(value) : formatMoney(value));
  const axisWidth = Math.ceil(Math.max(...ticks.map((t) => tickLabel(t).length)) * 6.2 + 8);

  return h(
    'div',
    { class: 'chart', style: { '--axis-w': `${axisWidth}px` } },
    h(
      'div',
      { class: 'chart-plot' },
      ...ticks.map((t) =>
        h('span', { class: `gridline${t === 0 ? ' is-base' : ''}`, style: { '--y': `${(t / top) * 100}%` } }, h('span', { class: 'tick' }, tickLabel(t))),
      ),
      h(
        'div',
        { class: 'chart-cols' },
        ...buckets.map((bucket) => {
          const height = `${(bucket.total / top) * 100}%`;
          const show = (event) => showTooltip(event.currentTarget, bucket);
          return h(
            'button',
            {
              type: 'button',
              class: 'col',
              'aria-label': `${formatMonthLong(bucket.y, bucket.m)}: ${formatMoney(bucket.total)}`,
              onpointerenter: show,
              onfocus: show,
              onclick: show,
              onpointerleave: hideTooltip,
              onblur: hideTooltip,
            },
            h('span', { class: 'col-bar', style: { '--h': height } }),
            bucket === peak ? h('span', { class: 'col-label', style: { '--h': height }, 'aria-hidden': 'true' }, formatMoneyWhole(bucket.total)) : null,
          );
        }),
      ),
    ),
    h(
      'div',
      { class: 'chart-x', 'aria-hidden': 'true' },
      ...buckets.map((bucket, i) => h('span', { class: i === 0 ? 'is-current' : null }, formatMonthShort(bucket.y, bucket.m))),
    ),
  );
}

function forecastTable(buckets) {
  return h(
    'table',
    { class: 'table' },
    h(
      'thead',
      {},
      h('tr', {}, h('th', { scope: 'col' }, 'Maand'), h('th', { scope: 'col', class: 'num' }, 'Betalingen'), h('th', { scope: 'col', class: 'num' }, 'Bedrag')),
    ),
    h(
      'tbody',
      {},
      ...buckets.map((bucket) =>
        h(
          'tr',
          {},
          h('th', { scope: 'row' }, capitalize(formatMonthLong(bucket.y, bucket.m))),
          h('td', { class: 'num' }, String(bucket.payments.length)),
          h('td', { class: 'num' }, formatMoney(bucket.total)),
        ),
      ),
    ),
  );
}

function showTooltip(target, bucket) {
  const tooltip = $('#tooltip');
  // Meerdere betalingen van hetzelfde abonnement in één maand (bijv. elke 4 weken) samenvoegen.
  const perSub = new Map();
  for (const { sub } of bucket.payments) {
    const entry = perSub.get(sub.id) ?? { name: sub.name, count: 0, total: 0 };
    entry.count += 1;
    entry.total += sub.amount;
    perSub.set(sub.id, entry);
  }
  const lines = [...perSub.values()].sort((a, b) => b.total - a.total || collator.compare(a.name, b.name));
  setChildren(tooltip,
    h('p', { class: 'tt-value' }, formatMoney(bucket.total)),
    h('p', { class: 'tt-label' }, `${capitalize(formatMonthLong(bucket.y, bucket.m))} · ${plural(bucket.payments.length, 'betaling', 'betalingen')}`),
    lines.length
      ? h(
          'ul',
          { class: 'tt-list' },
          ...lines.slice(0, 6).map((line) =>
            h('li', {}, h('span', {}, line.count > 1 ? `${line.name} (${line.count}×)` : line.name), h('span', {}, formatMoney(line.total))),
          ),
          lines.length > 6 ? h('li', { class: 'tt-more' }, `en nog ${lines.length - 6}`) : null,
        )
      : null,
  );
  tooltip.hidden = false;
  const anchor = target.getBoundingClientRect();
  const box = tooltip.getBoundingClientRect();
  const left = Math.max(8, Math.min(anchor.left + anchor.width / 2 - box.width / 2, window.innerWidth - box.width - 8));
  let top = anchor.top - box.height - 8;
  if (top < 8) top = anchor.bottom + 8;
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function hideTooltip() {
  $('#tooltip').hidden = true;
}

function renderDatalists() {
  fillDatalist('#category-options', [...DEFAULT_CATEGORIES, ...state.subs.map((s) => s.category)]);
  fillDatalist('#payment-options', [...DEFAULT_PAYMENT_METHODS, ...state.subs.map((s) => s.paymentMethod)]);
}

function fillDatalist(selector, values) {
  const unique = new Map();
  for (const value of values) {
    const text = value?.trim();
    if (text && !unique.has(text.toLocaleLowerCase('nl'))) unique.set(text.toLocaleLowerCase('nl'), text);
  }
  setChildren($(selector), ...[...unique.values()].sort(collator.compare).map((value) => h('option', { value })));
}

function setCategory(key) {
  state.view.category = key;
  renderFilters();
  renderList();
  renderCategories();
  if (key !== null && window.matchMedia('(max-width: 980px)').matches) {
    $('.list-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function clearFilters() {
  state.view.query = '';
  state.view.category = null;
  state.view.status = 'all';
  $('#search').value = '';
  savePrefs();
  renderFilters();
  renderList();
  renderCategories();
}

let toastTimer;

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 3200);
}

// ---------- Formulier ----------

const dialog = $('#sub-dialog');
const form = $('#sub-form');
const fields = {
  name: $('#f-name'),
  amount: $('#f-amount'),
  cycle: $('#f-cycle'),
  every: $('#f-every'),
  unit: $('#f-unit'),
  start: $('#f-start'),
  trial: $('#f-trial'),
  category: $('#f-category'),
  payment: $('#f-payment'),
  url: $('#f-url'),
  notes: $('#f-notes'),
  status: $('#f-status'),
  statusDate: $('#f-status-date'),
};
let editing = null;

function openDialog(sub = null) {
  editing = sub;
  $('#dialog-title').textContent = sub ? 'Abonnement bewerken' : 'Nieuw abonnement';
  fields.name.value = sub?.name ?? '';
  fields.amount.value = sub ? amountForInput(sub.amount) : '';
  setCycleFields(sub?.cycle ?? { every: 1, unit: 'month' });
  fields.start.value = sub?.startDate ?? state.today;
  fields.trial.checked = Boolean(sub?.trial);
  fields.category.value = sub ? sub.category : state.view.category !== null && state.view.category !== '' ? categoryLabel(state.view.category) : '';
  fields.payment.value = sub?.paymentMethod ?? '';
  fields.url.value = sub?.url ?? '';
  fields.notes.value = sub?.notes ?? '';
  fields.status.value = sub?.status ?? 'active';
  fields.statusDate.value = sub?.statusDate ?? '';
  $('#status-field').hidden = !sub;
  $('#delete-btn').hidden = !sub;
  showFormErrors([]);
  updateDerived();
  dialog.showModal();
  fields.name.focus();
}

const amountForInput = (amount) => amount.toFixed(2).replace('.', ',');

function setCycleFields({ every, unit }) {
  const key = `${every}-${unit}`;
  fields.cycle.value = CYCLE_PRESETS.has(key) ? key : 'custom';
  fields.cycle.dataset.previous = fields.cycle.value;
  fields.every.value = String(every);
  fields.unit.value = unit;
}

function readCycle() {
  if (fields.cycle.value !== 'custom') {
    const [every, unit] = fields.cycle.value.split('-');
    return { every: Number(every), unit };
  }
  return { every: Number(fields.every.value), unit: fields.unit.value };
}

function readForm() {
  const status = editing ? fields.status.value : 'active';
  return {
    name: fields.name.value,
    amount: fields.amount.value,
    cycle: readCycle(),
    startDate: fields.start.value,
    trial: fields.trial.checked,
    category: fields.category.value,
    paymentMethod: fields.payment.value,
    url: fields.url.value,
    notes: fields.notes.value,
    status,
    statusDate: status === 'active' ? null : fields.statusDate.value || state.today,
  };
}

/** Werk alles bij wat van de invoer afhangt: zichtbare velden, uitleg en berekeningen. */
function updateDerived() {
  const { today } = state;
  $('#custom-cycle').hidden = fields.cycle.value !== 'custom';
  const every = Number(fields.every.value);
  for (const option of fields.unit.options) option.textContent = unitName(option.value, every === 1 ? 1 : 2);

  $('#f-start-label').textContent = fields.trial.checked ? 'Eerste betaling (na de proef)' : 'Eerste betaling';
  const stopped = Boolean(editing) && fields.status.value !== 'active';
  $('#status-date-field').hidden = !stopped;
  $('#f-status-date-label').textContent = fields.status.value === 'paused' ? 'Gepauzeerd sinds' : 'Opgezegd op';

  const website = normalizeUrl(fields.url.value);
  const openLink = $('#f-url-open');
  openLink.hidden = !website.url;
  if (website.url) openLink.href = website.url;
  else openLink.removeAttribute('href');

  const amount = parseAmount(fields.amount.value);
  const cycle = readCycle();
  const cycleOk = Number.isInteger(cycle.every) && cycle.every >= 1 && cycle.every <= 365;
  const amountOk = Number.isFinite(amount) && amount >= 0;
  const dateOk = isValidDate(fields.start.value);

  const facts = [];
  if (amountOk && cycleOk) {
    facts.push(`≈ ${formatMoney(monthlyAmount({ amount, cycle }))} per maand, ${formatMoney(yearlyAmount({ amount, cycle }))} per jaar`);
  }
  if (cycleOk && dateOk && !stopped) {
    const next = nextPaymentDate({ startDate: fields.start.value, cycle }, today);
    facts.push(`volgende betaling ${formatDate(next, today)} (${relativeDays(daysBetween(today, next))})`);
  }
  setChildren($('#f-preview'),
    facts.length ? h('span', { class: 'preview-main' }, capitalize(facts.join(' · '))) : null,
    editing ? null : 'Weet je de eerste betaling niet meer? Vul dan de datum van een recente betaling in; de volgende worden daaruit berekend.',
  );

  const history = $('#f-history');
  if (editing && amountOk && cycleOk && dateOk && fields.start.value <= today) {
    const draft = readForm();
    const { count, total } = estimatedTotalPaid({ ...draft, amount, cycle }, today);
    history.textContent = `Sinds ${formatDateLong(fields.start.value)} ${count === 1 ? 'is er 1 keer' : `is er ${count} keer`} betaald: ongeveer ${formatMoney(total)} in totaal (gerekend met de huidige prijs).`;
    history.hidden = false;
  } else {
    history.hidden = true;
  }
}

function invalidFields(draft) {
  const invalid = [];
  if (!draft.name.trim()) invalid.push(fields.name);
  const amount = parseAmount(draft.amount);
  if (!Number.isFinite(amount) || amount < 0 || amount >= 1_000_000) invalid.push(fields.amount);
  const { every } = draft.cycle;
  if (!Number.isInteger(every) || every < 1 || every > 365) invalid.push(fields.every);
  if (!isValidDate(draft.startDate)) invalid.push(fields.start);
  if (normalizeUrl(draft.url).error) invalid.push(fields.url);
  return invalid;
}

function showFormErrors(messages, invalid = []) {
  for (const input of Object.values(fields)) input.removeAttribute('aria-invalid');
  for (const input of invalid) input.setAttribute('aria-invalid', 'true');
  const box = $('#form-errors');
  setChildren(box, messages.length ? h('ul', {}, ...messages.map((m) => h('li', {}, m))) : '');
  box.hidden = messages.length === 0;
}

async function saveForm(event) {
  event.preventDefault();
  const draft = readForm();
  const { errors } = normalizeSubscription(draft);
  if (errors.length) {
    const invalid = invalidFields(draft);
    showFormErrors(errors, invalid);
    invalid[0]?.focus();
    return;
  }
  const saveButton = $('#save-btn');
  saveButton.disabled = true;
  try {
    if (editing) {
      const { subscription } = await api(`/api/subscriptions/${encodeURIComponent(editing.id)}`, { method: 'PUT', body: draft });
      state.subs = state.subs.map((s) => (s.id === subscription.id ? subscription : s));
    } else {
      const { subscription } = await api('/api/subscriptions', { method: 'POST', body: draft });
      state.subs = [...state.subs, subscription];
    }
    dialog.close();
    showToast(`${draft.name.trim()} is opgeslagen`);
    render();
  } catch (err) {
    showFormErrors([err.message, ...(err.details ?? [])]);
  } finally {
    saveButton.disabled = false;
  }
}

async function deleteCurrent() {
  const sub = editing;
  if (!sub) return;
  const confirmed = await confirmAction({
    title: `${sub.name} verwijderen?`,
    message:
      sub.status === 'cancelled'
        ? 'Dit kan niet ongedaan worden gemaakt.'
        : 'Dit kan niet ongedaan worden gemaakt. Wil je de geschiedenis bewaren? Zet de status dan op "Opgezegd".',
    confirmLabel: 'Verwijderen',
    danger: true,
  });
  if (!confirmed) return;
  try {
    await api(`/api/subscriptions/${encodeURIComponent(sub.id)}`, { method: 'DELETE' });
    state.subs = state.subs.filter((s) => s.id !== sub.id);
    dialog.close();
    showToast(`${sub.name} is verwijderd`);
    render();
  } catch (err) {
    showFormErrors([err.message]);
  }
}

function confirmAction({ title, message, confirmLabel, danger = false }) {
  const confirmDialog = $('#confirm-dialog');
  $('#confirm-title').textContent = title;
  $('#confirm-message').textContent = message;
  const ok = $('#confirm-ok');
  ok.textContent = confirmLabel;
  ok.className = `btn ${danger ? 'btn-danger-solid' : 'btn-primary'}`;
  confirmDialog.returnValue = '';
  confirmDialog.showModal();
  return new Promise((resolve) => {
    confirmDialog.addEventListener('close', () => resolve(confirmDialog.returnValue === 'confirm'), { once: true });
  });
}

// ---------- Exporteren en importeren ----------

function exportData() {
  const data = { app: 'abonnementen', version: 1, exportedAt: new Date().toISOString(), subscriptions: state.subs };
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' }));
  const link = h('a', { href: url, download: `abonnementen-${state.today}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`${plural(state.subs.length, 'abonnement', 'abonnementen')} geëxporteerd`);
}

async function importData(event) {
  const input = event.currentTarget;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  let list;
  try {
    const data = JSON.parse(await file.text());
    list = Array.isArray(data) ? data : data?.subscriptions;
  } catch {
    list = null;
  }
  if (!Array.isArray(list)) {
    state.notice = { kind: 'error', title: `"${file.name}" is geen exportbestand van deze app.`, details: [] };
    renderBanner();
    return;
  }

  const confirmed = await confirmAction({
    title: 'Abonnementen importeren?',
    message: `Je huidige ${plural(state.subs.length, 'abonnement', 'abonnementen')} ${state.subs.length === 1 ? 'wordt' : 'worden'} vervangen door de ${list.length} uit "${file.name}". Er wordt eerst een back-up gemaakt in ${backupDir}.`,
    confirmLabel: 'Vervangen',
  });
  if (!confirmed) return;

  try {
    const data = await api('/api/import', { method: 'POST', body: { subscriptions: list } });
    state.subs = data.subscriptions;
    state.invalid = data.invalid ?? [];
    state.notice = null;
    render();
    showToast(`${plural(list.length, 'abonnement', 'abonnementen')} geïmporteerd`);
  } catch (err) {
    state.notice = { kind: 'error', title: err.message, details: err.details ?? [] };
    renderBanner();
  }
}

// ---------- Gebeurtenissen ----------

$('#add-btn').addEventListener('click', () => openDialog());

$('#search').addEventListener('input', (event) => {
  state.view.query = event.target.value;
  renderList();
});

$('#status-filter').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-status]');
  if (!button) return;
  state.view.status = button.dataset.status;
  savePrefs();
  renderFilters();
  renderList();
});

$('#sort').addEventListener('change', (event) => {
  state.view.sort = event.target.value;
  savePrefs();
  renderList();
});

$('#forecast-toggle').addEventListener('click', () => {
  state.view.forecastTable = !state.view.forecastTable;
  savePrefs();
  renderForecast();
});

$('#export-btn').addEventListener('click', exportData);
$('#import-btn').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', importData);

for (const button of $$('[data-close]')) button.addEventListener('click', () => button.closest('dialog').close());

form.addEventListener('submit', saveForm);
$('#delete-btn').addEventListener('click', deleteCurrent);

form.addEventListener('input', (event) => {
  if (event.target === fields.status && fields.status.value !== 'active' && !fields.statusDate.value) {
    fields.statusDate.value = state.today;
  }
  if (event.target === fields.cycle) {
    const previous = fields.cycle.dataset.previous;
    if (fields.cycle.value === 'custom' && previous && previous !== 'custom') {
      const [every, unit] = previous.split('-');
      fields.every.value = every;
      fields.unit.value = unit;
    }
    fields.cycle.dataset.previous = fields.cycle.value;
  }
  if (event.target.hasAttribute('aria-invalid')) event.target.removeAttribute('aria-invalid');
  // Na een mislukte poging tot opslaan: foutmeldingen meteen bijwerken terwijl je typt.
  if (!$('#form-errors').hidden) {
    const draft = readForm();
    const { errors } = normalizeSubscription(draft);
    showFormErrors(errors, invalidFields(draft));
  }
  updateDerived();
});

fields.amount.addEventListener('blur', () => {
  const amount = parseAmount(fields.amount.value);
  if (Number.isFinite(amount) && amount >= 0) fields.amount.value = amountForInput(amount);
});

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  if (document.querySelector('dialog[open]')) return;
  if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  if (event.key === 'n' || event.key === 'N') {
    event.preventDefault();
    openDialog();
  } else if (event.key === '/') {
    event.preventDefault();
    $('#search').focus();
  }
});

// Terug naar het tabblad: gegevens verversen (misschien is er in een ander tabblad iets gewijzigd).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !document.querySelector('dialog[open]')) load();
});

// Blijft de pagina over middernacht open, dan schuiven alle datums netjes mee.
setInterval(() => {
  if (todayISO() !== state.today) render();
}, 60_000);

window.addEventListener('scroll', hideTooltip, { passive: true });
window.addEventListener('resize', hideTooltip);

let backupDir = 'data/backups';

api('/api/health')
  .then((info) => {
    if (info?.dataFile) $('#data-path').textContent = info.dataFile;
    if (info?.backupDir) backupDir = info.backupDir;
  })
  .catch(() => {});

load();
