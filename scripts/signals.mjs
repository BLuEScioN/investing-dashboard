// Nightly signal engine.
//
// Reads site/data/metrics.csv and history/closes.csv (both written by refresh.mjs) and
// works out rule-based signals for every tracked stock. Writes:
//   - site/data/alerts.json: every active signal with its reason, the date it started,
//     and whether it is new today or cleared today. The Signals tab draws this.
//   - history/signals-state.json: which signals were active after the last run, so the
//     next run can tell what is new. Not deployed.
// Signals are prompts to look at a stock, not predictions and not advice.
// Needs no API key. `node scripts/signals.mjs`

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv, rsi } from './refresh.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(root, 'site/data');
const HIST = join(root, 'history/closes.csv');
const STATE = join(root, 'history/signals-state.json');

// Every threshold in one place. The Signals tab's help text quotes these.
export const RULES = {
  qualityMin: 3, // of 4 fundamentals checks, for "Quality on sale"
  dipUpside: 20, // % to the analyst target
  dipRsi: 35,
  dipDrawdown: -25, // % under the 52-week high
  oversoldRsi: 30,
  hotRsi: 70,
  hotAbove200: 25, // % over the 200-day average
  overTarget: -5, // % upside (price at least 5% over the target)
  bigMove: 8, // % in one day
  minCloses: 30,
  yearSessions: 252,
};

const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(+v) ? null : +v);
const round = (v, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
// One-night events: they show on the day they happen and are not reported as "cleared" after.
const EVENTS = new Set(['trend_up', 'trend_down', 'big_move']);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sma = (closes, n, back = 0) => { const end = closes.length - back; return end >= n ? mean(closes.slice(end - n, end)) : null; };
const pct = (v) => `${Math.abs(round(v, 0))}%`;

// The four fundamentals checks from the dashboard's 0-5 score (the fifth is the trend check).
export function quality(row) {
  const fpe = num(row.fwd_pe), fps = num(row.fwd_ps), growth = num(row.rev_growth_3y), fcfm = num(row.fcf_margin), cash = num(row.net_cash);
  const value = fpe !== null ? (fpe > 0 && fpe <= 25) : (fps !== null && fps <= 5);
  return (value ? 1 : 0) + (growth !== null && growth >= 25 ? 1 : 0) + (fcfm !== null && fcfm >= 20 ? 1 : 0) + (cash !== null && cash > 0 ? 1 : 0);
}

// Price facts for one stock from its closes (oldest first).
export function facts(series) {
  const closes = series.map((p) => p.close), n = closes.length;
  const price = closes[n - 1], prev = n > 1 ? closes[n - 2] : null;
  const ma200 = sma(closes, 200), ma200Prev = sma(closes, 200, 1), ma50 = sma(closes, 50);
  const year = closes.slice(-RULES.yearSessions);
  const hi = Math.max(...year), lo = Math.min(...year);
  return {
    date: series[n - 1].date, price, prev, sessions: n,
    chg1d: prev ? (price / prev - 1) * 100 : null,
    ma50, ma200, ma200Prev,
    vs200: ma200 ? (price / ma200 - 1) * 100 : null,
    rsi: rsi(closes),
    hi, lo, drawdown: (price / hi - 1) * 100,
    fullYear: year.length >= 200, // enough history to call a high or low "52-week"
  };
}

// All signals that hold for one stock today.
export function signalsFor(row, series, R = RULES) {
  if (!series || series.length < R.minCloses) return [];
  const f = facts(series), q = quality(row), target = num(row.target);
  const upside = target && f.price ? (target / f.price - 1) * 100 : null;
  const out = [];
  const add = (signal, kind, title, reason) => out.push({ signal, kind, title, reason });
  const rsiTxt = f.rsi === null ? '' : `RSI ${Math.round(f.rsi)}`;

  const dipByRsi = f.rsi !== null && f.rsi <= R.dipRsi, dipByFall = f.drawdown <= R.dipDrawdown;
  if (q >= R.qualityMin && upside !== null && upside >= R.dipUpside && (dipByRsi || dipByFall)) {
    add('quality_dip', 'buy', 'Quality on sale',
      `Passes ${q} of 4 fundamentals checks, sits ${pct(f.drawdown)} under its 52-week high${dipByRsi ? ` with ${rsiTxt}` : ''}, and analysts' average target is ${pct(upside)} higher.`);
  }
  if (f.rsi !== null && f.rsi < R.oversoldRsi) {
    add('oversold', 'buy', 'Oversold', `${rsiTxt}, under ${R.oversoldRsi}. Selling has been heavy and fast; bounces are common from here, but a falling stock can stay oversold.`);
  }
  if (f.ma200 && f.ma200Prev && f.prev !== null) {
    if (f.price > f.ma200 && f.prev <= f.ma200Prev) add('trend_up', 'buy', 'Trend turned up', `Closed back above its 200-day average (${round(f.ma200, 2)}) after being under it. Many investors treat that line as the long-term trend.`);
    if (f.price < f.ma200 && f.prev >= f.ma200Prev) add('trend_down', 'caution', 'Trend broke', `Closed under its 200-day average (${round(f.ma200, 2)}). A break of the long-term trend line is a reason to recheck why you own it.`);
  }
  if (f.rsi !== null && f.rsi >= R.hotRsi && f.vs200 !== null && f.vs200 >= R.hotAbove200) {
    add('overheated', 'caution', 'Running hot', `${rsiTxt} and ${pct(f.vs200)} above its 200-day average. A poor moment to add; if you hold a lot, check the take-profit rules.`);
  }
  if (upside !== null && upside <= R.overTarget) {
    add('over_target', 'caution', 'Above analyst target', `Trades ${pct(upside)} over analysts' average target of ${round(target, 2)}. Either analysts raise targets or the price is ahead of itself.`);
  }
  if (f.chg1d !== null && Math.abs(f.chg1d) >= R.bigMove) {
    add('big_move', 'watch', f.chg1d > 0 ? 'Big jump' : 'Big drop', `${f.chg1d > 0 ? 'Rose' : 'Fell'} ${round(Math.abs(f.chg1d), 1)}% in one day. Look for the news behind it before doing anything.`);
  }
  if (f.fullYear && f.price >= f.hi) add('high_52w', 'watch', '52-week high', 'Closed at its highest price in a year. Strength often continues, but it is not a cheap entry.');
  if (f.fullYear && f.price <= f.lo) add('low_52w', 'watch', '52-week low', 'Closed at its lowest price in a year. Cheap can get cheaper: check whether the business or only the mood has changed.');

  const base = {
    ticker: row.ticker, name: row.name, theme: String(row.theme || '').split(' ')[0],
    price: round(f.price, 2), rsi: round(f.rsi, 0), vs_ma200: round(f.vs200), drawdown: round(f.drawdown), upside: round(upside), quality: q,
  };
  return out.map((s) => ({ id: `${row.ticker}:${s.signal}`, ...base, ...s }));
}

// Compare today's signals with the last run: mark what is new and list what cleared.
export function diff(active, state, asOf) {
  // Re-running for the same day compares against the day before, so "new" stays new.
  const before = state && state.as_of === asOf ? (state.before || null) : (state ? state.active : null);
  const first = before === null || before === undefined;
  const sinceOf = (id) => (before && before[id] ? before[id].since : asOf);
  const rows = active.map((s) => ({ ...s, since: sinceOf(s.id), status: first || (before && before[s.id]) ? 'active' : 'new' }));
  const ids = new Set(active.map((s) => s.id));
  const cleared = first ? [] : Object.entries(before).filter(([id, v]) => !ids.has(id) && !EVENTS.has(v.signal)).map(([id, v]) => ({
    id, ticker: v.ticker, name: v.name, theme: v.theme, signal: v.signal, kind: v.kind, title: v.title,
    reason: `No longer holds. It started on ${v.since}.`, since: v.since, status: 'cleared',
  }));
  const keep = Object.fromEntries(rows.map((s) => [s.id, { ticker: s.ticker, name: s.name, theme: s.theme, signal: s.signal, kind: s.kind, title: s.title, since: s.since }]));
  return { rows: [...rows, ...cleared], state: { as_of: asOf, active: keep, before: first ? null : before } };
}

export function loadCloses(text) {
  const hist = new Map();
  for (const r of parseCsv(text).rows) {
    const c = num(r.close); if (c === null) continue;
    if (!hist.has(r.ticker)) hist.set(r.ticker, []);
    hist.get(r.ticker).push({ date: r.date, close: c });
  }
  for (const s of hist.values()) s.sort((a, b) => a.date.localeCompare(b.date));
  return hist;
}

export function run({ metrics, hist, state }) {
  const active = metrics.flatMap((row) => signalsFor(row, hist.get(row.ticker)));
  const asOf = [...hist.values()].reduce((m, s) => (s.length && s.at(-1).date > m ? s.at(-1).date : m), '');
  const order = { buy: 0, caution: 1, watch: 2 }, st = { new: 0, active: 1, cleared: 2 };
  const d = diff(active, state, asOf);
  d.rows.sort((a, b) => st[a.status] - st[b.status] || order[a.kind] - order[b.kind] || a.ticker.localeCompare(b.ticker));
  return { asOf, rows: d.rows, state: d.state };
}

function main() {
  if (!existsSync(HIST)) { console.log('No price history yet, so no signals.'); return; }
  const metrics = parseCsv(readFileSync(join(DATA, 'metrics.csv'), 'utf8')).rows;
  const hist = loadCloses(readFileSync(HIST, 'utf8'));
  let state = null;
  if (existsSync(STATE)) { try { state = JSON.parse(readFileSync(STATE, 'utf8')); } catch { state = null; } }
  const { asOf, rows, state: next } = run({ metrics, hist, state });
  const meta = [
    { label: 'As of', value: asOf },
    { label: 'Method', value: 'Rules applied to nightly closing prices and the fundamentals snapshot. Code and thresholds: scripts/signals.mjs.' },
  ];
  writeFileSync(join(DATA, 'alerts.json'), `${JSON.stringify({ rows, meta })}\n`);
  mkdirSync(dirname(STATE), { recursive: true });
  writeFileSync(STATE, `${JSON.stringify(next)}\n`);
  const count = (s) => rows.filter((r) => r.status === s).length;
  console.log(`Signals for ${asOf}: ${count('new')} new, ${count('active')} continuing, ${count('cleared')} cleared.`);
  for (const r of rows.filter((x) => x.status === 'new')) console.log(`  NEW ${r.ticker} ${r.title}: ${r.reason}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
