// Checks the signal rules and the new/cleared bookkeeping. Part of `npm test`.
import assert from 'node:assert/strict';
import { signalsFor, diff, run, quality } from '../scripts/signals.mjs';

const series = (closes) => closes.map((close, i) => ({ date: `2026-01-${String(i + 1).padStart(3, '0')}`, close }));
const good = { ticker: 'AAA', name: 'A', theme: 'gpu', fwd_pe: '15', rev_growth_3y: '30', fcf_margin: '25', net_cash: '5', target: '150' };
assert.equal(quality(good), 4);
assert.equal(quality({ fwd_pe: '', fwd_ps: '4', rev_growth_3y: '10', fcf_margin: '', net_cash: '-1' }), 1);

const ids = (row, closes) => signalsFor(row, series(closes)).map((s) => s.signal).sort();
// Too little history: nothing.
assert.deepEqual(ids(good, [1, 2, 3]), []);
// A long climb then a steady slide: quality on sale, oversold, at the low.
const slide = [...Array.from({ length: 220 }, (_, i) => 100 + i * 0.5), ...Array.from({ length: 40 }, (_, i) => 210 - (i + 1) * 3)];
assert.deepEqual(ids(good, slide), ['low_52w', 'oversold', 'quality_dip']);
// Same prices, weak fundamentals: no buy call on quality.
assert.ok(!ids({ ...good, fwd_pe: '90', rev_growth_3y: '5', fcf_margin: '2' }, slide).includes('quality_dip'));
// A steady climb: hot, at the high, and over a low target.
const climb = Array.from({ length: 260 }, (_, i) => 100 * 1.004 ** i);
assert.deepEqual(ids({ ...good, target: '100' }, climb), ['high_52w', 'over_target', 'overheated']);
// Flat under the average, then one jump over it.
const flat = [...Array.from({ length: 150 }, () => 120), ...Array.from({ length: 109 }, () => 100), 115];
assert.deepEqual(ids({ ...good, target: '' }, flat), ['big_move', 'trend_up']);
const drop = [...Array.from({ length: 150 }, () => 90), ...Array.from({ length: 109 }, () => 100), 85];
assert.ok(ids({ ...good, target: '' }, drop).includes('trend_down'));

// Bookkeeping
const s = (id, signal = 'oversold') => ({ id, ticker: id.split(':')[0], name: '', theme: '', signal, kind: 'buy', title: 't', reason: 'r' });
const d1 = diff([s('A:oversold')], null, 'd1');
assert.equal(d1.rows[0].status, 'active'); // first ever run: nothing is "new"
const d2 = diff([s('A:oversold'), s('B:oversold'), s('C:big_move', 'big_move')], d1.state, 'd2');
assert.deepEqual(d2.rows.map((r) => [r.id, r.status, r.since]), [['A:oversold', 'active', 'd1'], ['B:oversold', 'new', 'd2'], ['C:big_move', 'new', 'd2']]);
const again = diff([s('A:oversold'), s('B:oversold'), s('C:big_move', 'big_move')], d2.state, 'd2');
assert.deepEqual(again.rows.map((r) => r.status), ['active', 'new', 'new']); // a re-run the same day keeps "new"
const d3 = diff([s('B:oversold')], again.state, 'd3');
assert.deepEqual(d3.rows.map((r) => [r.id, r.status]), [['B:oversold', 'active'], ['A:oversold', 'cleared']]); // the one-day event is not listed as cleared

const out = run({ metrics: [good], hist: new Map([['AAA', series(slide)]]), state: null });
assert.equal(out.rows.length, 3); assert.equal(out.state.as_of, out.asOf);
console.log('signals tests passed');
