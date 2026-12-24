// Nightly portfolio check and alert email.
//
// Reads the holdings saved on the site (Workers KV), prices them at the latest close,
// applies the rules below, and emails what is new since the last email. On the run
// after Friday's close it also sends a weekly summary of everything in force.
//
// Privacy: nothing about holdings is written to the repo or printed to the log (counts
// only). Emails state percentages, never dollar amounts or share counts. What has
// already been sent is remembered in the same KV namespace, not in git.
//
// Env: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, RESEND_API_KEY, ALERT_EMAIL.
// Skips cleanly if any is missing or no holdings are saved.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv } from './refresh.mjs';
import { client } from './cloudflare.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(root, 'site/data');
const SITE = 'https://investing-dashboard-ao7.pages.dev';

// Thresholds. The take-profit and harvest rules match the Portfolio tab (window.PF).
export const RULES = {
  stockMax: 15, // % of invested in one stock
  themeMax: 35, // % of invested in one theme
  takeProfit: 100, takeProfitHot: 30, rsiHot: 70, // lot gain %, or a smaller gain with a hot RSI
  harvestPct: 10, harvestUsd: 1000, // taxable lot down this much
  buyMoreBelow: 10, // a buy signal on a stock you hold counts as "buy more" only under this weight
  ideas: 5, // most new buy signals on stocks you don't hold to list
};

const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(+v) ? null : +v);
const r0 = (v) => Math.round(v);

// Everything worth saying about a portfolio today. `signals` are rows from alerts.json.
export function portfolioAlerts({ doc, metrics, signals }, R = RULES) {
  const met = new Map(metrics.map((m) => [m.ticker, m]));
  const lots = Object.entries((doc && doc.holdings) || {}).map(([id, h]) => {
    const m = met.get(h.ticker), price = m ? num(m.price) : null;
    const value = price === null ? h.shares * h.cost : h.shares * price, basis = h.shares * h.cost;
    return { id, ...h, price, value, basis, gain: value - basis, gainPct: basis ? (value / basis - 1) * 100 : null, rsi: m ? num(m.rsi) : null, theme: m ? String(m.theme || '').split(' ')[0] : 'other' };
  });
  const invested = lots.reduce((a, l) => a + l.value, 0);
  const out = [];
  if (!lots.length || !(invested > 0)) return out;
  const add = (id, kind, ticker, title, text) => out.push({ id, kind, ticker, title, text });

  const byTicker = new Map(), byTheme = new Map();
  lots.forEach((l) => { byTicker.set(l.ticker, (byTicker.get(l.ticker) || 0) + l.value); byTheme.set(l.theme, (byTheme.get(l.theme) || 0) + l.value); });
  const weight = (t) => (byTicker.get(t) || 0) / invested * 100;

  for (const [t, v] of byTicker) {
    const w = v / invested * 100;
    if (w >= R.stockMax) add(`conc:${t}`, 'trim', t, 'Too concentrated', `${t} is ${r0(w)}% of your holdings, over the ${R.stockMax}% line. Adding more raises the damage one bad quarter can do; consider trimming or directing new money elsewhere.`);
  }
  for (const [th, v] of byTheme) {
    const w = v / invested * 100;
    if (th !== 'other' && w >= R.themeMax) add(`theme:${th}`, 'trim', th, 'Theme too heavy', `The "${th}" theme is ${r0(w)}% of your holdings, over the ${R.themeMax}% line. Stocks in one theme tend to fall together.`);
  }
  for (const l of lots) {
    if (l.gainPct === null || l.price === null) continue;
    const hot = l.rsi !== null && l.rsi >= R.rsiHot;
    if (l.gainPct >= R.takeProfit || (l.gainPct >= R.takeProfitHot && hot)) {
      add(`tp:${l.id}`, 'trim', l.ticker, 'Take some profit', `Your ${l.ticker} lot${l.bought ? ` from ${l.bought}` : ''} is up ${r0(l.gainPct)}%${hot ? ` and RSI is ${r0(l.rsi)}` : ''}. Trimming part locks in gains and cuts concentration.`);
    }
    if (l.account === 'taxable' && -l.gainPct >= R.harvestPct && -l.gain >= R.harvestUsd) {
      add(`tlh:${l.id}`, 'harvest', l.ticker, 'Harvest a loss', `Your taxable ${l.ticker} lot${l.bought ? ` from ${l.bought}` : ''} is down ${r0(-l.gainPct)}%. Selling books a loss that can offset gains on your taxes; the Portfolio tab suggests a same-theme swap.`);
    }
  }
  const live = (signals || []).filter((s) => s.status !== 'cleared');
  for (const s of live) {
    if (!byTicker.has(s.ticker)) continue;
    const w = weight(s.ticker);
    if (s.kind === 'buy' && w < R.buyMoreBelow) add(`more:${s.id}`, 'add', s.ticker, `Buy-more candidate: ${s.title.toLowerCase()}`, `${s.reason} It is ${r0(w)}% of your holdings, so there is room to add.`);
    else if (s.kind === 'buy') add(`hold:${s.id}`, 'watch', s.ticker, `${s.title}, but you already hold a lot`, `${s.reason} It is already ${r0(w)}% of your holdings, so adding raises concentration.`);
    else if (s.kind === 'caution') add(`own:${s.id}`, 'trim', s.ticker, `Caution on a holding: ${s.title.toLowerCase()}`, s.reason);
    else if (s.signal === 'big_move' || s.signal === 'low_52w') add(`own:${s.id}:${s.since}`, 'watch', s.ticker, `${s.title} in a holding`, s.reason);
  }
  const ideas = live.filter((s) => s.kind === 'buy' && s.status === 'new' && !byTicker.has(s.ticker)).sort((a, b) => (b.quality || 0) - (a.quality || 0)).slice(0, R.ideas);
  for (const s of ideas) add(`idea:${s.id}:${s.since}`, 'idea', s.ticker, `New idea: ${s.title.toLowerCase()}`, s.reason);
  return out;
}

// Which alerts have not been emailed yet, and the state to remember afterwards.
export function unsent(alerts, state) {
  const seen = (state && state.sent) || {};
  const fresh = alerts.filter((a) => !seen[a.id]);
  const today = new Date().toISOString().slice(0, 10);
  // Alerts that stop holding are forgotten, so they are reported again if they come back.
  const sent = Object.fromEntries(alerts.map((a) => [a.id, seen[a.id] || today]));
  return { fresh, state: { sent } };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ORDER = ['trim', 'add', 'harvest', 'watch', 'idea'];
const HEAD = { trim: 'Trim or hold back', add: 'Buy-more candidates', harvest: 'Tax-loss harvest', watch: 'Worth a look', idea: 'New ideas (not held)' };

export function email(alerts, { asOf, weekly }) {
  const groups = ORDER.map((k) => [k, alerts.filter((a) => a.kind === k)]).filter(([, a]) => a.length);
  const subject = weekly ? `Weekly portfolio summary: ${alerts.length} signal${alerts.length === 1 ? '' : 's'} in force` : `${alerts.length} new portfolio signal${alerts.length === 1 ? '' : 's'}`;
  const foot = 'Rule-based prompts from your investing dashboard, not predictions and not investment advice.';
  const text = [`${weekly ? 'Everything in force' : 'New'} at the ${asOf} close.`, '',
    ...groups.flatMap(([k, a]) => [HEAD[k].toUpperCase(), ...a.map((x) => `- ${x.ticker}: ${x.title}. ${x.text}`), '']), `${SITE}/#signals`, '', foot].join('\n');
  const html = `<div style="font-family:system-ui,sans-serif;max-width:640px"><p>${weekly ? 'Everything in force' : 'New'} at the ${esc(asOf)} close.</p>${
    groups.map(([k, a]) => `<h3 style="margin:16px 0 4px">${esc(HEAD[k])}</h3><ul style="padding-left:18px;margin:0">${a.map((x) => `<li style="margin-bottom:8px"><b>${esc(x.ticker)}: ${esc(x.title)}</b><br><span style="color:#555">${esc(x.text)}</span></li>`).join('')}</ul>`).join('')
  }<p><a href="${SITE}/#signals">Open the dashboard</a></p><p style="color:#888;font-size:12px">${foot}</p></div>`;
  return { subject, text, html };
}

async function main() {
  const { RESEND_API_KEY, ALERT_EMAIL } = process.env;
  const cf = client();
  if (!cf || !RESEND_API_KEY || !ALERT_EMAIL) { console.log('::notice::Portfolio alerts skipped: CLOUDFLARE_API_TOKEN, RESEND_API_KEY or ALERT_EMAIL is not set.'); return; }
  const ns = await cf.namespaceId();
  if (!ns) { console.log('::notice::Portfolio alerts skipped: holdings storage is not set up yet.'); return; }
  const doc = await cf.get(ns, 'portfolio');
  if (!doc || !Object.keys(doc.holdings || {}).length) { console.log('Portfolio alerts skipped: no holdings saved yet.'); return; }

  const metrics = parseCsv(readFileSync(join(DATA, 'metrics.csv'), 'utf8')).rows;
  const sig = JSON.parse(readFileSync(join(DATA, 'alerts.json'), 'utf8'));
  const asOf = (sig.meta.find((m) => m.label === 'As of') || {}).value || '';
  const alerts = portfolioAlerts({ doc, metrics, signals: sig.rows });
  const state = (await cf.get(ns, 'alert-state')) || {};
  if (state.as_of === asOf && !process.env.FORCE) { console.log('Portfolio alerts: already handled this close.'); return; }
  const { fresh, state: next } = unsent(alerts, state);
  const weekly = new Date(`${asOf}T00:00:00Z`).getUTCDay() === 5 && alerts.length > 0;
  const list = weekly ? alerts : fresh;
  if (list.length) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { authorization: `Bearer ${RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: 'Investing dashboard <onboarding@resend.dev>', to: [ALERT_EMAIL], ...email(list, { asOf, weekly }) }),
    });
    if (!res.ok) throw new Error(`Email failed: HTTP ${res.status}`);
  }
  await cf.put(ns, 'alert-state', { ...next, as_of: asOf });
  console.log(`Portfolio alerts for ${asOf}: ${list.length ? `emailed ${list.length} (${weekly ? 'weekly summary' : 'new'})` : 'nothing new, no email'}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
