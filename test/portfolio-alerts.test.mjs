// Checks the portfolio rules, the "only email what's new" bookkeeping and the email text. Part of `npm test`.
import assert from 'node:assert/strict';
import { portfolioAlerts, unsent, email } from '../scripts/portfolio-alerts.mjs';

const metrics = [
  { ticker: 'AAA', price: '200', rsi: '75', theme: 'gpu' }, { ticker: 'BBB', price: '50', rsi: '40', theme: 'gpu' },
  { ticker: 'CCC', price: '100', rsi: '50', theme: 'space' }, { ticker: 'DDD', price: '10', rsi: '50', theme: 'cyber' },
];
const doc = { holdings: {
  a1: { ticker: 'AAA', shares: 10, cost: 90, bought: '2025-01-02', account: 'taxable' }, // +122%, 2000 of 6500
  b1: { ticker: 'BBB', shares: 40, cost: 80, bought: '2026-03-01', account: 'taxable' }, // -37.5%, -1200, 2000
  b2: { ticker: 'BBB', shares: 4, cost: 80, bought: '2026-04-01', account: 'ira' }, // loss, but not taxable
  c1: { ticker: 'CCC', shares: 23, cost: 100, bought: '', account: 'taxable' }, // flat, 2300
} };
const signals = [
  { id: 'CCC:oversold', ticker: 'CCC', signal: 'oversold', kind: 'buy', title: 'Oversold', reason: 'RSI 25.', status: 'new', since: 'd' },
  { id: 'BBB:quality_dip', ticker: 'BBB', signal: 'quality_dip', kind: 'buy', title: 'Quality on sale', reason: 'Cheap.', status: 'active', since: 'd' },
  { id: 'AAA:overheated', ticker: 'AAA', signal: 'overheated', kind: 'caution', title: 'Running hot', reason: 'Hot.', status: 'active', since: 'd' },
  { id: 'DDD:oversold', ticker: 'DDD', signal: 'oversold', kind: 'buy', title: 'Oversold', reason: 'RSI 20.', status: 'new', since: 'd', quality: 3 },
  { id: 'CCC:low_52w', ticker: 'CCC', signal: 'low_52w', kind: 'watch', title: '52-week low', reason: 'Low.', status: 'cleared', since: 'd' },
];
const alerts = portfolioAlerts({ doc, metrics, signals });
const ids = alerts.map((a) => a.id).sort();
assert.deepEqual(ids, ['conc:AAA', 'conc:BBB', 'conc:CCC', 'hold:BBB:quality_dip', 'hold:CCC:oversold', 'idea:DDD:oversold:d', 'own:AAA:overheated', 'theme:gpu', 'theme:space', 'tlh:b1', 'tp:a1'].sort());
// A small position with a buy signal is a buy-more candidate.
const small = portfolioAlerts({ doc: { holdings: { ...doc.holdings, c1: { ...doc.holdings.c1, shares: 2 } } }, metrics, signals });
assert.ok(small.some((a) => a.id === 'more:CCC:oversold'));
// No holdings: nothing, not even ideas.
assert.deepEqual(portfolioAlerts({ doc: { holdings: {} }, metrics, signals }), []);
// No dollar amounts or share counts in any text.
assert.ok(alerts.every((a) => !/\$|shares/.test(a.text + a.title)));

// Only what's new is emailed; an alert that goes away and returns is new again.
const first = unsent(alerts, {});
assert.equal(first.fresh.length, alerts.length);
const second = unsent(alerts, first.state);
assert.equal(second.fresh.length, 0);
const fewer = unsent(alerts.filter((a) => a.id !== 'tp:a1'), second.state);
assert.equal(unsent(alerts, fewer.state).fresh.map((a) => a.id).join(), 'tp:a1');

const mail = email([{ id: 'x', kind: 'trim', ticker: 'A<b>', title: 'T', text: 'x & y' }], { asOf: '2026-12-18', weekly: false });
assert.equal(mail.subject, '1 new portfolio signal');
assert.ok(mail.html.includes('A&lt;b&gt;') && mail.html.includes('x &amp; y') && !mail.html.includes('<b>A<b>'));
assert.ok(mail.text.includes('TRIM OR HOLD BACK'));
console.log('portfolio alert tests passed');
