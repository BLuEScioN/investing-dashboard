// Runs the refresh against a fake Massive API and checks the outputs. `npm test`
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { rsi, priceStats, applyPrice, parseCsv } from '../scripts/refresh.mjs';

// Pure functions
assert.equal(rsi([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]), 100);
const flatUpDown = Array.from({ length: 60 }, (_, i) => 100 + (i % 2 ? 1 : -1));
assert.ok(Math.abs(rsi(flatUpDown) - 50) < 5);
const series = Array.from({ length: 260 }, (_, i) => ({ date: `d${String(i).padStart(3, '0')}`, close: 100 + i }));
const st = priceStats(series);
assert.equal(st.price, 359); assert.equal(st.ma50, 334.5); assert.equal(st.ma200, 259.5);
assert.equal(Math.round(st.chg_52w * 100) / 100, Math.round((359 / 107 - 1) * 10000) / 100);
const row = applyPrice({ price: '100', as_of: '2026-12-05', mcap: '1000', pe: '20', fwd_pe: '', ps: '5', fwd_ps: '4', fcf_yield: '2' }, { price: 110, as_of: '2026-12-12', ma50: null, ma200: null, rsi: null, chg_52w: null });
assert.deepEqual([row.mcap, row.pe, row.fwd_pe, row.ps, row.fcf_yield, row.fund_as_of, row.as_of], [1100, 22, '', 5.5, 1.82, '2026-12-05', '2026-12-12']);

// Whole run against a fake API (fetch is replaced through a preload module)
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const work = mkdtempSync(join(tmpdir(), 'refresh-'));
cpSync(join(root, 'site'), join(work, 'site'), { recursive: true });
mkdirSync(join(work, 'scripts'));
cpSync(join(root, 'scripts/refresh.mjs'), join(work, 'scripts/refresh.mjs'));
const run = (env) => execFileSync(process.execPath, ['--import', join(root, 'test/fake-massive.mjs'), join(work, 'scripts/refresh.mjs')], {
  env: { ...process.env, MASSIVE_API_KEY: 'test', MASSIVE_GAP_MS: '1', FULL: '', ...env }, encoding: 'utf8',
});
// First run: no history yet, so every ticker's range is downloaded (Friday Dec 11).
const out = run({ REFRESH_TODAY: '2026-12-11' });
console.log(out.trim());
const m = parseCsv(readFileSync(join(work, 'site/data/metrics.csv'), 'utf8'));
assert.ok(m.header.includes('fund_as_of'));
const nvda = m.rows.find((r) => r.ticker === 'NVDA');
assert.ok(nvda.as_of > '2026-12-05' && Number(nvda.ma200) > 0 && Number(nvda.rsi) >= 0 && nvda.fund_as_of === '2026-12-05', JSON.stringify(nvda));
const vol = JSON.parse(readFileSync(join(work, 'site/data/volatility.json'), 'utf8'));
assert.ok(vol.rows.length > 50 && vol.rows.every((r) => r.vol === null || r.vol > 0));
const market = JSON.parse(readFileSync(join(work, 'site/data/market.json'), 'utf8'));
assert.equal(market.rows.find((r) => r.key === 'sp500_vs_avg').source, 'Massive daily closes');
const hist = readFileSync(join(work, 'history/closes.csv'), 'utf8').split('\n');
assert.equal(hist[0], 'date,ticker,close');
// Second run the next Tuesday: Monday's close comes from one grouped call, Tuesday's isn't published yet.
console.log(run({ REFRESH_TODAY: '2026-12-15', FAKE_PUBLISHED: '2026-12-14' }).trim());
const m2 = parseCsv(readFileSync(join(work, 'site/data/metrics.csv'), 'utf8'));
const n2 = m2.rows.find((r) => r.ticker === 'NVDA');
assert.equal(n2.as_of, '2026-12-14'); assert.equal(n2.price, '123.45'); assert.equal(n2.fund_as_of, '2026-12-05');
const msft = m2.rows.find((r) => r.ticker === 'MSFT');
assert.equal(msft.as_of, '2026-12-11'); // not in the fake grouped answer: keeps its last close
console.log('ok');
