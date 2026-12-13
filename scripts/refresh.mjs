// Nightly price refresh.
//
// Pulls end-of-day closes from Massive (formerly Polygon.io, free Stocks Basic plan,
// 5 requests a minute) and rewrites the price-driven parts of the data:
//   - site/data/metrics.csv: price, as_of, ma50, ma200, rsi, chg_52w, and the
//     price-based ratios (mcap, pe, fwd_pe, ps, fwd_ps, fcf_yield) rescaled to the new price.
//     Fundamentals and analyst fields stay as they are; fund_as_of keeps their date.
//   - site/data/volatility.json and correlations.json from the last 90 trading days.
//   - site/data/market.json: S&P 500 vs its 50-day average, stocks vs Treasuries over
//     20 days, and the junk-bond spread from FRED. The options readings stay as they are.
// Closes are kept in history/closes.csv (date,ticker,close), which is not deployed.
//
// Env: MASSIVE_API_KEY (required), FULL=1 to re-download every ticker's history
// (also done on Saturdays, so splits and corrections get picked up).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(root, 'site/data');
const HIST = join(root, 'history/closes.csv');
const KEY = process.env.MASSIVE_API_KEY;
const BASE = 'https://api.massive.com';
const EXTRA = ['SPY', 'QQQ', 'TLT']; // used by the market mood readings
const HISTORY_DAYS = 400; // calendar days to keep: enough for a 52-week change and a 200-day average
const MIN_GAP_MS = Number(process.env.MASSIVE_GAP_MS) || 12_500; // 5 requests a minute

// ---------- small helpers ----------
const round = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(+v) ? null : +v);
const ymd = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

export function parseCsv(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.length);
  const split = (line) => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur); return out;
  };
  const header = split(lines[0]);
  return { header, rows: lines.slice(1).map((l) => { const v = split(l); return Object.fromEntries(header.map((h, i) => [h, v[i] ?? ''])); }) };
}
export function toCsv(header, rows) {
  const cell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return `${[header.join(','), ...rows.map((r) => header.map((h) => cell(r[h])).join(','))].join('\n')}\n`;
}

// Wilder's 14-day RSI over the whole series.
export function rsi(closes, period = 14) {
  if (closes.length <= period) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) { const d = closes[i] - closes[i - 1]; if (d > 0) gain += d; else loss -= d; }
  gain /= period; loss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

// Price-driven fields for one ticker from its closes (oldest first).
export function priceStats(series) {
  const closes = series.map((p) => p.close);
  const last = series[series.length - 1];
  const tail = (n) => closes.slice(-n);
  const yearAgo = series.length > 252 ? series[series.length - 253].close : null;
  return {
    price: last.close,
    as_of: last.date,
    ma50: closes.length >= 50 ? mean(tail(50)) : null,
    ma200: closes.length >= 200 ? mean(tail(200)) : null,
    rsi: rsi(closes),
    chg_52w: yearAgo ? (last.close / yearAgo - 1) * 100 : null,
  };
}

// Rescale a metrics row's price-based ratios to a new price; fundamentals stay put.
export function applyPrice(row, stats) {
  const out = { ...row };
  const oldPrice = num(row.price);
  if (!out.fund_as_of) out.fund_as_of = row.as_of;
  if (oldPrice && stats.price) {
    const r = stats.price / oldPrice;
    for (const f of ['mcap', 'pe', 'fwd_pe', 'ps', 'fwd_ps']) {
      const v = num(row[f]);
      if (v !== null) out[f] = f === 'mcap' ? Math.round(v * r) : round(v * r, 2);
    }
    const fy = num(row.fcf_yield);
    if (fy !== null) out.fcf_yield = round(fy / r, 2);
  }
  out.price = round(stats.price, 2);
  out.as_of = stats.as_of;
  if (stats.ma50 !== null) out.ma50 = round(stats.ma50, 2);
  if (stats.ma200 !== null) out.ma200 = round(stats.ma200, 2);
  if (stats.rsi !== null) out.rsi = round(stats.rsi, 2);
  if (stats.chg_52w !== null) out.chg_52w = round(stats.chg_52w, 2);
  return out;
}

// Volatility and theme-shrunk correlations, as the portfolio model expects them.
const CLUSTER = {
  gpu: 'aihw', memory: 'aihw', semicap: 'aihw', networking: 'aihw', hardware: 'aihw', power: 'aihw', cloud: 'aihw',
  frontier: 'platform', bigtech: 'platform', cyber: 'platform', fintech: 'platform', space: 'ft', defense: 'ft', robotics: 'ft',
  quantum: 'ft', mobility: 'ft', biotech: 'health', cancer: 'health', longevity: 'health', obesity: 'health', energy: 'res', minerals: 'res',
};
export function riskTables(hist, themeOf, window = 90) {
  const calendar = [...new Set([...hist.values()].flatMap((s) => s.map((p) => p.date)))].sort().slice(-(window + 1));
  const rets = new Map(), vol = [];
  for (const [t, s] of [...hist.entries()].sort()) {
    if (!themeOf.has(t)) continue;
    const px = new Map(s.map((p) => [p.date, p.close]));
    const r = new Map();
    for (let i = 1; i < calendar.length; i++) {
      const a = px.get(calendar[i - 1]), b = px.get(calendar[i]);
      if (a && b) r.set(calendar[i], Math.log(b / a));
    }
    rets.set(t, r);
    const v = [...r.values()], n = v.length;
    const inWin = s.filter((p) => p.date >= calendar[0]);
    const first = inWin[0], lastP = inWin[inWin.length - 1];
    if (n < 20) { vol.push({ ticker: t, vol: null, days: n, first: first?.date ?? null, last: lastP?.date ?? null, window_ret: null }); continue; }
    const m = mean(v), sd = Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1));
    vol.push({ ticker: t, vol: round(sd * Math.sqrt(252) * 100, 1), days: n, first: first.date, last: lastP.date, window_ret: round((lastP.close / first.close - 1) * 100, 1) });
  }
  const prior = (a, b) => {
    const ta = themeOf.get(a), tb = themeOf.get(b);
    if (ta === tb) return 0.65;
    return CLUSTER[ta] && CLUSTER[ta] === CLUSTER[tb] ? 0.5 : 0.3;
  };
  const ok = vol.filter((r) => r.vol !== null).map((r) => r.ticker);
  const corr = [];
  for (let i = 0; i < ok.length; i++) {
    for (let j = i + 1; j < ok.length; j++) {
      const a = ok[i], b = ok[j], ra = rets.get(a), rb = rets.get(b);
      const common = [...ra.keys()].filter((d) => rb.has(d)), n = common.length, p = prior(a, b);
      if (n < 10) { corr.push({ a, b, corr: p, sample: null, days: n }); continue; }
      const x = common.map((d) => ra.get(d)), y = common.map((d) => rb.get(d));
      const mx = mean(x), my = mean(y);
      let sxy = 0, sxx = 0, syy = 0;
      for (let k = 0; k < n; k++) { sxy += (x[k] - mx) * (y[k] - my); sxx += (x[k] - mx) ** 2; syy += (y[k] - my) ** 2; }
      const s = sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
      corr.push({ a, b, corr: round((n / (n + 20)) * s + (20 / (n + 20)) * p, 3), sample: round(s, 3), days: n });
    }
  }
  return { vol, corr };
}

// ---------- Massive API ----------
let lastCall = 0;
async function api(path) {
  const wait = lastCall + MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  const url = `${BASE}${path}${path.includes('?') ? '&' : '?'}apiKey=${encodeURIComponent(KEY)}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url);
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 65_000)); lastCall = Date.now(); continue; }
    if (res.status === 403 || res.status === 404) return { status: res.status, body: null };
    if (!res.ok) throw new Error(`${path.split('?')[0]}: HTTP ${res.status}`);
    return { status: res.status, body: await res.json() };
  }
  throw new Error(`${path.split('?')[0]}: still rate-limited`);
}

async function fetchRange(ticker, from, to) {
  const { body } = await api(`/v2/aggs/ticker/${encodeURIComponent(ticker)}/range/1/day/${from}/${to}?adjusted=true&sort=asc&limit=50000`);
  return (body?.results || []).map((b) => ({ date: ymd(new Date(b.t)), close: b.c }));
}

async function fetchGrouped(date) {
  const { status, body } = await api(`/v2/aggs/grouped/locale/us/market/stocks/${date}?adjusted=true`);
  if (status === 403) return null; // not published yet
  return body?.results || [];
}

// ---------- files ----------
function loadHistory() {
  const hist = new Map();
  if (!existsSync(HIST)) return hist;
  for (const r of parseCsv(readFileSync(HIST, 'utf8')).rows) {
    const c = num(r.close);
    if (!r.ticker || !r.date || c === null) continue;
    if (!hist.has(r.ticker)) hist.set(r.ticker, []);
    hist.get(r.ticker).push({ date: r.date, close: c });
  }
  for (const s of hist.values()) s.sort((a, b) => (a.date < b.date ? -1 : 1));
  return hist;
}
function saveHistory(hist, keepFrom) {
  const rows = [];
  for (const [t, s] of [...hist.entries()].sort()) for (const p of s) if (p.date >= keepFrom) rows.push({ date: p.date, ticker: t, close: p.close });
  rows.sort((a, b) => (a.date === b.date ? (a.ticker < b.ticker ? -1 : 1) : a.date < b.date ? -1 : 1));
  mkdirSync(dirname(HIST), { recursive: true });
  writeFileSync(HIST, toCsv(['date', 'ticker', 'close'], rows));
}
const merge = (hist, t, points) => {
  const m = new Map((hist.get(t) || []).map((p) => [p.date, p.close]));
  for (const p of points) if (Number.isFinite(p.close)) m.set(p.date, p.close);
  hist.set(t, [...m.entries()].map(([date, close]) => ({ date, close })).sort((a, b) => (a.date < b.date ? -1 : 1)));
};

async function fredLatest(series) {
  try {
    const res = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${series}`);
    if (!res.ok) return null;
    const rows = parseCsv(await res.text()).rows.filter((r) => num(Object.values(r)[1]) !== null);
    const last = rows[rows.length - 1], weekAgo = rows[rows.length - 6];
    const [dk, vk] = Object.keys(last);
    return { date: last[dk], value: num(last[vk]), weekAgo: weekAgo ? num(weekAgo[vk]) : null };
  } catch { return null; }
}

// ---------- main ----------
async function main() {
  if (!KEY) { console.log('MASSIVE_API_KEY is not set; nothing to refresh.'); return false; }
  const today = process.env.REFRESH_TODAY || ymd(new Date());
  const keepFrom = addDays(today, -HISTORY_DAYS);
  const metricsCsv = parseCsv(readFileSync(join(DATA, 'metrics.csv'), 'utf8'));
  const tickers = [...new Set([...metricsCsv.rows.map((r) => r.ticker), ...EXTRA])];
  const hist = loadHistory();
  const full = process.env.FULL === '1' || new Date(`${today}T00:00:00Z`).getUTCDay() === 6;

  // 1. Tickers with too little history (or everything, on a full refresh): download the range.
  const lastDates = tickers.map((t) => hist.get(t)?.at(-1)?.date).filter(Boolean).sort();
  const commonLast = lastDates[0] || null;
  const stale = !commonLast || commonLast < addDays(today, -14);
  const needRange = tickers.filter((t) => full || stale || (hist.get(t)?.length || 0) < 150);
  for (const t of needRange) {
    const pts = await fetchRange(t, keepFrom, today);
    if (pts.length) merge(hist, t, pts); else console.log(`no data for ${t}`);
  }

  // 2. Everyone else: one grouped call per missing trading day.
  if (needRange.length < tickers.length) {
    const want = new Set(tickers.filter((t) => !needRange.includes(t)));
    const lastKnown = [...want].map((t) => hist.get(t)?.at(-1)?.date).filter(Boolean).sort()[0];
    for (let d = addDays(lastKnown, 1); d <= today; d = addDays(d, 1)) {
      const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const res = await fetchGrouped(d);
      if (res === null) break; // today's close isn't published yet
      for (const b of res) if (want.has(b.T)) merge(hist, b.T, [{ date: d, close: b.c }]);
    }
  }
  saveHistory(hist, keepFrom);

  // 3. metrics.csv
  const header = metricsCsv.header.includes('fund_as_of') ? metricsCsv.header : [...metricsCsv.header, 'fund_as_of'];
  let updated = 0;
  const rows = metricsCsv.rows.map((r) => {
    const s = hist.get(r.ticker);
    if (!s || !s.length) return { ...r, fund_as_of: r.fund_as_of || r.as_of };
    updated++;
    return applyPrice(r, priceStats(s));
  });
  writeFileSync(join(DATA, 'metrics.csv'), toCsv(header, rows));

  // 4. volatility and correlations
  const themeOf = new Map(metricsCsv.rows.map((r) => [r.ticker, String(r.theme || '').split(' ')[0]]));
  const { vol, corr } = riskTables(hist, themeOf);
  const meta = [{ label: 'Method', value: 'Annualized from the last 90 trading days of daily closes (Massive). Correlations are shrunk toward a theme prior with weight n/(n+20). Code: scripts/refresh.mjs.' }];
  writeFileSync(join(DATA, 'volatility.json'), JSON.stringify({ rows: vol, meta }));
  writeFileSync(join(DATA, 'correlations.json'), JSON.stringify({ rows: corr, meta }));

  // 5. market mood readings that come from prices
  const market = JSON.parse(readFileSync(join(DATA, 'market.json'), 'utf8'));
  const setRow = (key, patch) => { const r = market.rows.find((x) => x.key === key); if (r) Object.assign(r, patch); };
  const spy = hist.get('SPY'), tlt = hist.get('TLT');
  if (spy && spy.length >= 50) {
    const last = spy.at(-1), avg = mean(spy.slice(-50).map((p) => p.close)), v = round((last.close / avg - 1) * 100, 1);
    setRow('sp500_vs_avg', { value: v, as_of: last.date, detail: `SPY closed at ${round(last.close, 2)}, ${Math.abs(v)}% ${v < 0 ? 'under' : 'over'} its 50-day average of ${round(avg, 2)}`, source: 'Massive daily closes' });
  }
  if (spy && tlt && spy.length > 20 && tlt.length > 20) {
    const tltMap = new Map(tlt.map((p) => [p.date, p.close]));
    const both = spy.filter((p) => tltMap.has(p.date));
    if (both.length > 20) {
      const a = both.at(-21), b = both.at(-1);
      const rs = (b.close / a.close - 1) * 100, rt = (tltMap.get(b.date) / tltMap.get(a.date) - 1) * 100;
      setRow('stocks_vs_bonds', { value: round(rs - rt, 1), as_of: b.date, detail: `SPY ${rs >= 0 ? 'rose' : 'fell'} ${Math.abs(round(rs, 1))}% while TLT (long Treasuries) ${rt >= 0 ? 'rose' : 'fell'} ${Math.abs(round(rt, 1))}% over the 20 trading days to ${b.date}`, source: 'Massive daily closes for SPY and TLT' });
    }
  }
  const hy = await fredLatest('BAMLH0A0HYM2');
  if (hy && hy.value !== null) {
    setRow('junk_spread', { value: hy.value, as_of: hy.date, detail: `ICE BofA US High Yield option-adjusted spread${hy.weekAgo !== null ? `, ${hy.value <= hy.weekAgo ? 'down' : 'up'} from ${hy.weekAgo} a week earlier` : ''}`, source: 'FRED series BAMLH0A0HYM2' });
  }
  market.meta = [{ label: 'Note', value: 'S&P 500, stocks-vs-bonds and junk-spread readings refresh nightly. The two options readings are a snapshot from Dec 4, 2026.' }];
  writeFileSync(join(DATA, 'market.json'), `${JSON.stringify(market, null, 0)}\n`);

  console.log(`Updated ${updated} of ${metricsCsv.rows.length} stocks; latest close ${spy?.at(-1)?.date ?? 'n/a'}.`);
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
