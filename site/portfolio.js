window.PF = { band: 5, tp: 100, tp2: 30, rsiHot: 70, tlhPct: 10, tlhUsd: 1000, rf: 4.5, longTermDays: 365 };
window.PF_DEFAULTS = { pf_risk: 3, pf_n: 12, pf_maxpos: 12, pf_maxtheme: 30, pf_mode: 'sharpe', pf_themes: '', pf_years: 10, pf_monthly: 0, pf_start: 100000 };
window.PF_CLUSTER = { gpu: 'aihw', memory: 'aihw', semicap: 'aihw', networking: 'aihw', hardware: 'aihw', power: 'aihw', cloud: 'aihw',
  frontier: 'platform', bigtech: 'platform', cyber: 'platform', fintech: 'platform',
  space: 'frontiertech', defense: 'frontiertech', robotics: 'frontiertech', quantum: 'frontiertech', mobility: 'frontiertech',
  biotech: 'health', cancer: 'health', longevity: 'health', obesity: 'health', energy: 'resources', minerals: 'resources' };
window.pfCorr = (a, b) => a === b ? 0.65 : (window.PF_CLUSTER[a] && window.PF_CLUSTER[a] === window.PF_CLUSTER[b] ? 0.5 : 0.3);
window.pfCorrFrom = (rows) => {
  const m = new Map(); (rows || []).forEach((r) => { m.set(`${r.a}|${r.b}`, +r.corr); m.set(`${r.b}|${r.a}`, +r.corr); });
  return (a, b, ta, tb) => a === b ? 1 : (m.has(`${a}|${b}`) ? m.get(`${a}|${b}`) : window.pfCorr(ta, tb));
};
window.PF_AVERSION = { 1: 12, 2: 7, 3: 4, 4: 2.5, 5: 1.5 };
window.pfParam = (k) => { const p = dash.params() || {}; return (p[k] === undefined || p[k] === null || p[k] === '') ? window.PF_DEFAULTS[k] : p[k]; };

dash.calc('estimates', {
  title: 'Risk and return estimates',
  description: 'Per-stock risk score (0-5), volatility (measured from daily prices where available, else estimated from the risk score) and expected 12-month return. See "How the model works" on the Portfolio tab.',
  inputs: ['metrics', 'signals', 'volatility'],
  fn: (metrics, signals, volatility) => {
    const mv = new Map((volatility || []).filter((v) => v.vol !== null && v.vol !== undefined && v.vol !== '').map((v) => [v.ticker, +v.vol]));
    const th0 = (r) => String(r.theme || '').split(' ')[0];
    const byTheme = {}; metrics.forEach((r) => { if (mv.has(r.ticker)) (byTheme[th0(r)] = byTheme[th0(r)] || []).push(mv.get(r.ticker)); });
    const med = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? (b.length % 2 ? b[(b.length - 1) / 2] : (b[b.length / 2 - 1] + b[b.length / 2]) / 2) : null; };
    const allMed = med([...mv.values()]);
    const n = (v) => (v === null || v === undefined || v === '' || isNaN(+v)) ? null : +v;
    const sig = new Map(signals.map((s) => [s.ticker, s]));
    return metrics.map((r) => {
      const s = sig.get(r.ticker) || {};
      const mcap = n(r.mcap), fcf = n(r.fcf), fpe = n(r.fwd_pe), fps = n(r.fwd_ps), short = n(r.short_float), chg = n(r.chg_52w);
      const vs200 = s.vs_ma200 ?? null, upside = s.upside ?? null;
      const risk = (mcap !== null && mcap < 10e9 ? 1 : 0) + (fcf !== null && fcf < 0 ? 1 : 0)
        + ((fpe === null || fpe <= 0 || fpe > 60 || (fps !== null && fps > 15)) ? 1 : 0)
        + (short !== null && short > 10 ? 1 : 0)
        + ((chg !== null && Math.abs(chg) > 60) || (vs200 !== null && vs200 < -30) ? 1 : 0);
      const longRun = 22 + 8 * risk, measured = mv.has(r.ticker);
      const recent = measured ? mv.get(r.ticker) : (med(byTheme[th0(r)] || []) ?? allMed ?? longRun);
      const vol = Math.round((recent + longRun) / 2 * 10) / 10;
      const exp_ret = upside === null ? 7 : 8 + 22 * Math.tanh((upside - 10) / 60);
      return { ticker: r.ticker, theme: String(r.theme || '').split(' ')[0], risk, vol, vol_source: measured ? 'measured' : 'estimated', exp_ret: Math.round(exp_ret * 10) / 10 };
    });
  },
});

dash.calc('model', {
  title: 'Model portfolio',
  description: 'Stocks and weights picked from your dials on the Portfolio tab (risk level, positions, caps, themes, method).',
  inputs: ['metrics', 'estimates', 'themes', 'correlations'],
  fn: (metrics, estimates, themes, correlations) => {
    const corr = window.pfCorrFrom(correlations);
    const P = (k) => window.pfParam(k);
    const lab = new Map((themes || []).map((t) => [t.id, t.label]));
    const n = (v) => (v === null || v === undefined || v === '' || isNaN(+v)) ? null : +v;
    const riskDial = +P('pf_risk'), N = Math.max(3, Math.min(30, +P('pf_n')));
    const maxpos = +P('pf_maxpos') / 100, maxth = +P('pf_maxtheme') / 100, mode = P('pf_mode');
    const pick = String(P('pf_themes')).split(',').filter(Boolean);
    const rf = window.PF.rf / 100;
    const est = new Map(estimates.map((e) => [e.ticker, e]));
    let pool = metrics.map((r) => ({ r, e: est.get(r.ticker) })).filter((x) => x.e && x.e.risk <= riskDial);
    if (pick.length) pool = pool.filter((x) => String(x.r.theme).split(' ').some((t) => pick.includes(t)));
    if (!pool.length) return [];
    const rank = (vals) => { const idx = vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]); const out = []; idx.forEach(([, i], k) => { out[i] = idx.length > 1 ? k / (idx.length - 1) : 0.5; }); return out; };
    const q = rank(pool.map(({ r }) => (n(r.fcf_margin) ?? (n(r.fcf) !== null && n(r.fcf) < 0 ? -50 : 0)) + 100 * Math.max(-0.5, Math.min(0.5, (n(r.net_cash) ?? 0) / (n(r.mcap) || 1)))));
    const g = rank(pool.map(({ r }) => n(r.rev_growth_3y) ?? 0));
    const v = rank(pool.map(({ r }) => { const pe = n(r.fwd_pe); return pe !== null && pe > 0 ? -pe : -999; }));
    const m = rank(pool.map(({ r }) => { const p = n(r.price), ma = n(r.ma200); return p && ma ? p / ma : 1; }));
    const wq = 6 - riskDial, wg = riskDial, wv = 1.5, wm = 1;
    pool.forEach((x, i) => { x.score = (wq * q[i] + wg * g[i] + wv * v[i] + wm * m[i]) / (wq + wg + wv + wm); });
    pool.sort((a, b) => b.score - a.score);
    const cand = pool.slice(0, Math.min(pool.length, N * 2));
    const mu = cand.map((x) => x.e.exp_ret / 100), sd = cand.map((x) => x.e.vol / 100), th = cand.map((x) => x.e.theme), gr = th.map((t) => window.PF_CLUSTER[t] || t);
    const maxgr = Math.min(1, 2 * maxth);
    const S = cand.map((_, i) => cand.map((__, j) => (i === j ? 1 : corr(cand[i].r.ticker, cand[j].r.ticker, th[i], th[j])) * sd[i] * sd[j]));
    const cap = (w) => {
      w = w.map((x) => Math.max(0, x));
      let s0 = w.reduce((a, b) => a + b, 0) || 1; w = w.map((x) => x / s0);
      for (let it = 0; it < 200; it++) {
        w = w.map((x) => Math.min(x, maxpos));
        const tsum = {}; w.forEach((x, i) => { tsum[th[i]] = (tsum[th[i]] || 0) + x; });
        w = w.map((x, i) => tsum[th[i]] > maxth ? x * maxth / tsum[th[i]] : x);
        const gsum = {}; w.forEach((x, i) => { gsum[gr[i]] = (gsum[gr[i]] || 0) + x; });
        w = w.map((x, i) => gsum[gr[i]] > maxgr ? x * maxgr / gsum[gr[i]] : x);
        const s = w.reduce((a, b) => a + b, 0);
        if (1 - s < 1e-6) break;
        const t2 = {}, g2 = {}; w.forEach((x, i) => { t2[th[i]] = (t2[th[i]] || 0) + x; g2[gr[i]] = (g2[gr[i]] || 0) + x; });
        const free = w.map((x, i) => x < maxpos - 1e-9 && t2[th[i]] < maxth - 1e-9 && g2[gr[i]] < maxgr - 1e-9 && x > 0);
        const fs = w.reduce((a, x, i) => a + (free[i] ? x : 0), 0);
        if (fs <= 0) break;
        w = w.map((x, i) => free[i] ? x + (1 - s) * x / fs : x);
      }
      return w;
    };
    let w;
    if (mode === 'sharpe') {
      const lam = window.PF_AVERSION[riskDial] || 4;
      const opt = (on) => {
        let x = cap(cand.map((_, i) => (on[i] ? 1 : 0)));
        for (let it = 0; it < 500; it++) {
          const Sw = cand.map((_, i) => S[i].reduce((a, s, j) => a + s * x[j], 0));
          x = cap(x.map((v, i) => (on[i] ? v * Math.exp(3 * (mu[i] - lam * Sw[i])) : 0)));
        }
        return x;
      };
      w = opt(cand.map(() => true));
      const keep = new Set(w.map((x, i) => [x, i]).sort((a, b) => b[0] - a[0]).slice(0, N).map(([, i]) => i));
      w = opt(cand.map((_, i) => keep.has(i)));
      w = cap(w.map((x) => (x >= 0.005 ? x : 0)));
    } else {
      const kexp = (6 - riskDial) / 2;
      w = cap(cand.map((x, i) => x.score / Math.pow(sd[i], kexp)));
      const keep = w.map((x, i) => [x, i]).sort((a, b) => b[0] - a[0]).slice(0, N).map(([, i]) => i);
      w = cap(cand.map((x, i) => keep.includes(i) ? x.score / Math.pow(sd[i], kexp) : 0));
    }
    const names = new Map(metrics.map((r) => [r.ticker, r.name]));
    return cand.map((x, i) => ({
      ticker: x.r.ticker, name: names.get(x.r.ticker), theme: th[i], theme_label: lab.get(th[i]) || th[i], weight: Math.round(w[i] * 1000) / 10,
      exp_ret: x.e.exp_ret, vol: x.e.vol, vol_source: x.e.vol_source, risk: x.e.risk, score: Math.round(x.score * 100),
    })).filter((x) => x.weight > 0).sort((a, b) => b.weight - a.weight);
  },
});

dash.calc('modelstats', {
  title: 'Model portfolio estimates',
  description: 'Expected return, volatility and Sharpe ratio of the model portfolio, using the correlation assumptions in "How the model works".',
  inputs: ['model', 'correlations'],
  fn: (model, correlations) => {
    const rf = window.PF.rf, corr = window.pfCorrFrom(correlations);
    const w = model.map((r) => r.weight / 100), mu = model.map((r) => r.exp_ret), sd = model.map((r) => r.vol / 100);
    const E = w.reduce((a, x, i) => a + x * mu[i], 0) + (1 - w.reduce((a, b) => a + b, 0)) * rf;
    let V = 0;
    for (let i = 0; i < w.length; i++) for (let j = 0; j < w.length; j++) V += w[i] * w[j] * sd[i] * sd[j] * corr(model[i].ticker, model[j].ticker, model[i].theme, model[j].theme);
    const vol = Math.sqrt(V) * 100;
    const cash = Math.max(0, 100 - model.reduce((a, r) => a + r.weight, 0));
    return [{ exp_ret: Math.round(E * 10) / 10, vol: Math.round(vol * 10) / 10, sharpe: vol ? Math.round((E - rf) / vol * 100) / 100 : null, positions: model.length, cash_pct: Math.round(cash * 10) / 10 }];
  },
});

dash.calc('positions', {
  title: 'Your positions',
  description: 'Each lot you saved, valued at the snapshot price, with its weight and the model weight for that stock.',
  inputs: ['holdings', 'metrics', 'model'],
  fn: (holdings, metrics, model) => {
    const n = (v) => (v === null || v === undefined || v === '' || isNaN(+v)) ? null : +v;
    const px = new Map(metrics.map((r) => [r.ticker, n(r.price)]));
    const tgt = new Map(model.map((r) => [r.ticker, r.weight]));
    const today = Date.now();
    const lots = holdings.filter((h) => h && h.ticker).map((h) => {
      const t = String(h.ticker).toUpperCase().trim(), shares = n(h.shares) || 0, cost = n(h.cost) || 0;
      const price = px.get(t) ?? null, value = shares * (price ?? cost), basis = shares * cost;
      const days = h.bought ? Math.floor((today - Date.parse(`${h.bought}T00:00:00Z`)) / 86400000) : null;
      return { id: h.id, ticker: t, account: h.account || 'taxable', bought: h.bought || null, shares, cost, price, value, basis,
        gain: value - basis, gain_pct: basis ? Math.round((value / basis - 1) * 1000) / 10 : null, days, tracked: price !== null };
    });
    const total = lots.reduce((a, l) => a + l.value, 0);
    const byT = {}; lots.forEach((l) => { byT[l.ticker] = (byT[l.ticker] || 0) + l.value; });
    return lots.map((l) => ({ ...l, ticker_weight: total ? Math.round(byT[l.ticker] / total * 1000) / 10 : 0, target: tgt.get(l.ticker) ?? 0 }));
  },
});

dash.calc('networth', {
  title: 'Net worth',
  description: 'Holdings at snapshot prices plus the cash you saved.',
  inputs: ['positions', 'cash'],
  fn: (positions, cash) => {
    const c = cash && cash[0] && !isNaN(+cash[0].amount) ? +cash[0].amount : 0;
    const invested = positions.reduce((a, p) => a + p.value, 0), basis = positions.reduce((a, p) => a + p.basis, 0);
    const harvestable = positions.filter((p) => p.account === 'taxable' && p.gain < 0 && p.gain_pct !== null && -p.gain_pct >= window.PF.tlhPct && -p.gain >= window.PF.tlhUsd).reduce((a, p) => a - p.gain, 0);
    return [{ total: Math.round(invested + c), invested: Math.round(invested), cash: Math.round(c), basis: Math.round(basis), gain: Math.round(invested - basis), harvestable: Math.round(harvestable), lots: positions.length }];
  },
});

dash.calc('exposure', {
  title: 'Theme exposure',
  description: 'Your weight in each main theme against the model portfolio, in percentage points.',
  inputs: ['positions', 'model', 'metrics', 'themes'],
  fn: (positions, model, metrics, themes) => {
    const lab = new Map((themes || []).map((t) => [t.id, t.label]));
    const th = new Map(metrics.map((r) => [r.ticker, String(r.theme || '').split(' ')[0]]));
    const total = positions.reduce((a, p) => a + p.value, 0);
    const yours = {}, mod = {};
    positions.forEach((p) => { const t = th.get(p.ticker) || 'other'; yours[t] = (yours[t] || 0) + (total ? p.value / total * 100 : 0); });
    model.forEach((r) => { mod[r.theme] = (mod[r.theme] || 0) + r.weight; });
    const keys = [...new Set([...Object.keys(yours), ...Object.keys(mod)])];
    return keys.map((t) => ({ theme: t, label: lab.get(t) || t, yours: Math.round((yours[t] || 0) * 10) / 10, model: Math.round((mod[t] || 0) * 10) / 10, diff: Math.round(((yours[t] || 0) - (mod[t] || 0)) * 10) / 10 })).sort((a, b) => b.diff - a.diff);
  },
});

dash.calc('actions', {
  title: 'Portfolio signals',
  description: 'Rebalance, take-profit and tax-loss harvest suggestions from the rules on the Portfolio tab.',
  inputs: ['positions', 'model', 'metrics', 'networth'],
  fn: (positions, model, metrics, networth) => {
    const R = window.PF;
    const n = (v) => (v === null || v === undefined || v === '' || isNaN(+v)) ? null : +v;
    const met = new Map(metrics.map((r) => [r.ticker, r]));
    const invested = networth[0] ? networth[0].invested : 0;
    const held = new Set(positions.map((p) => p.ticker));
    const out = [];
    positions.forEach((p) => {
      const m = met.get(p.ticker) || {}, rsi = n(m.rsi);
      if (p.account === 'taxable' && p.gain < 0 && p.gain_pct !== null && -p.gain_pct >= R.tlhPct && -p.gain >= R.tlhUsd) {
        const theme = String(m.theme || '').split(' ')[0];
        const swap = model.find((x) => x.theme === theme && !held.has(x.ticker)) || metrics.find((x) => String(x.theme).split(' ')[0] === theme && !held.has(x.ticker) && x.ticker !== p.ticker);
        out.push({ id: `tlh-${p.id}`, ticker: p.ticker, kind: 'harvest', action: 'Harvest loss', amount: Math.round(-p.gain), reason: `Lot bought ${p.bought || 'n/a'} is down ${Math.abs(p.gain_pct)}%.${swap ? ` Swap into ${swap.ticker} to stay in the theme.` : ''}`, priority: 1 });
      }
      if (p.gain_pct !== null && (p.gain_pct >= R.tp || (p.gain_pct >= R.tp2 && rsi !== null && rsi >= R.rsiHot))) {
        const wait = p.account === 'taxable' && p.days !== null && p.days < R.longTermDays ? R.longTermDays - p.days : 0;
        out.push({ id: `tp-${p.id}`, ticker: p.ticker, kind: 'trim', action: 'Take profits', amount: Math.round(p.gain), reason: `Lot is up ${p.gain_pct}%${rsi !== null && rsi >= R.rsiHot ? ` and RSI is ${Math.round(rsi)}` : ''}.${wait > 0 && wait <= 60 ? ` Waiting ${wait} days makes it a long-term gain.` : wait > 0 ? ' Short-term gain: taxed at your income rate.' : ''}`, priority: 2 });
      }
    });
    const seen = new Set();
    positions.forEach((p) => {
      if (seen.has(p.ticker)) return; seen.add(p.ticker);
      const drift = p.ticker_weight - p.target;
      if (Math.abs(drift) > R.band) {
        const amt = Math.round(Math.abs(drift) / 100 * invested);
        if (p.target === 0) out.push({ id: `rv-${p.ticker}`, ticker: p.ticker, kind: 'trim', action: 'Review', amount: amt, reason: `${p.ticker_weight}% of your holdings but not in the current model. Check the thesis still holds.`, priority: 3 });
        else out.push({ id: `rb-${p.ticker}`, ticker: p.ticker, kind: drift > 0 ? 'trim' : 'add', action: drift > 0 ? 'Trim' : 'Add', amount: amt, reason: `${p.ticker_weight}% vs model ${p.target}%.`, priority: 3 });
      }
    });
    if (invested > 0) model.forEach((x) => { if (!held.has(x.ticker) && x.weight > R.band) out.push({ id: `new-${x.ticker}`, ticker: x.ticker, kind: 'add', action: 'Add', amount: Math.round(x.weight / 100 * invested), reason: `In the model at ${x.weight}% and you don't hold it.`, priority: 4 }); });
    return out.sort((a, b) => a.priority - b.priority || b.amount - a.amount);
  },
});

dash.calc('forecast', {
  title: 'Forecast',
  description: 'Projected portfolio value by year: 10th, 50th and 90th percentile. Year one uses the estimated return of your holdings (or the model portfolio and starting amount if you have none); later years ease toward 9% a year. Volatility drag and monthly contributions included.',
  inputs: ['positions', 'networth', 'estimates', 'modelstats', 'correlations'],
  fn: (positions, networth, estimates, modelstats, correlations) => {
    const corr = window.pfCorrFrom(correlations);
    const P = (k) => window.pfParam(k);
    const years = +P('pf_years'), monthly = +P('pf_monthly') || 0, rf = window.PF.rf / 100;
    const nw = networth[0] || { invested: 0, cash: 0, total: 0 };
    let mu, sd, V0, basis;
    if (nw.invested > 0) {
      const est = new Map(estimates.map((e) => [e.ticker, e]));
      const byT = {}; positions.forEach((p) => { byT[p.ticker] = (byT[p.ticker] || 0) + p.value; });
      const ts = Object.keys(byT), tot = nw.total || 1;
      const w = ts.map((t) => byT[t] / tot), e = ts.map((t) => est.get(t) || { exp_ret: 7, vol: 40, theme: 'other' });
      const cw = (nw.cash || 0) / tot;
      mu = w.reduce((a, x, i) => a + x * e[i].exp_ret / 100, 0) + cw * rf;
      let V = 0; for (let i = 0; i < ts.length; i++) for (let j = 0; j < ts.length; j++) V += w[i] * w[j] * (e[i].vol / 100) * (e[j].vol / 100) * corr(ts[i], ts[j], e[i].theme, e[j].theme);
      sd = Math.sqrt(V); V0 = nw.total; basis = 'holdings';
    } else {
      const s = modelstats[0] || { exp_ret: 7, vol: 20 };
      mu = s.exp_ret / 100; sd = s.vol / 100; V0 = +P('pf_start'); basis = 'model';
    }
    const rows = [], LR = 0.09;
    let mid = V0, put = V0;
    for (let t = 0; t <= years; t++) {
      if (t > 0) {
        const mt = LR + (mu - LR) * Math.pow(0.5, t - 1);
        mid = mid * (1 + mt - sd * sd / 2) + monthly * 12; put += monthly * 12;
      }
      const z = 1.2816 * sd * Math.sqrt(t);
      rows.push({ year: t, p10: Math.round(mid * Math.exp(-z)), p50: Math.round(mid), p90: Math.round(mid * Math.exp(z)), contributed: Math.round(put), basis, mu: Math.round(mu * 1000) / 10, vol: Math.round(sd * 1000) / 10 });
    }
    return rows;
  },
});

// Tabs: listen, toggle hidden and aria-selected only.
window.pfShowTab = (id) => {
  document.querySelectorAll('.inv-panel').forEach((s) => { s.hidden = s.id !== id; });
  document.querySelectorAll('.inv-tab').forEach((b) => b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === id)));
  dash.setLink(id);
};
document.querySelectorAll('.inv-tab').forEach((b) => b.addEventListener('click', () => window.pfShowTab(b.getAttribute('data-tab'))));
{ const h = location.hash.slice(1); if (['signals', 'portfolio', 'mood', 'options'].includes(h)) window.pfShowTab(h); }
window.addEventListener('beforeprint', () => document.querySelectorAll('.inv-panel').forEach((s) => { s.hidden = false; }));

// Dials: values from params, changes go to params (no query uses them, so nothing re-runs remotely).
document.querySelectorAll('#pf-dials [name], #pf-forecast-dials [name]').forEach((el) => {
  el.value = String(window.pfParam(el.name));
  el.addEventListener('change', () => { if (el.value === '' || !el.validity.valid) return; dash.setParams({ [el.name]: el.name === 'pf_mode' ? el.value : Number(el.value) }); if (el.name === 'pf_risk') dash.draw('pf-risk-label'); });
});

window.pfFlash = (which) => { ['pf-saved', 'pf-unsaved', 'pf-invalid'].forEach((id) => document.querySelectorAll(`#${id}`).forEach((p) => { p.hidden = id !== which; })); };
window.pfDb = async () => {
  const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
  if (!db || !user) throw new Error('unavailable');
  return { db, uid: await user.id() };
};
document.querySelectorAll('#pf-add').forEach((f) => f.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const d = new FormData(f);
  const ticker = String(d.get('ticker') || '').toUpperCase().trim().slice(0, 12), shares = Number(d.get('shares')), cost = Number(d.get('cost'));
  if (!/^[A-Z0-9.]{1,12}$/.test(ticker) || !(shares > 0) || !(cost >= 0)) { window.pfFlash('pf-invalid'); return; }
  try {
    const { db, uid } = await window.pfDb();
    const key = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await db.doc(`data/users/${uid}/portfolio/holdings/${key}`).set({ ticker, shares, cost, bought: String(d.get('bought') || ''), account: String(d.get('account') || 'taxable') });
    f.reset(); window.pfFlash('pf-saved');
  } catch { window.pfFlash('pf-unsaved'); }
}));
document.querySelectorAll('#pf-cash-form').forEach((f) => f.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const amount = Number(new FormData(f).get('cash'));
  if (!(amount >= 0)) { window.pfFlash('pf-invalid'); return; }
  try { const { db, uid } = await window.pfDb(); await db.doc(`data/users/${uid}/cash`).set({ amount }); f.reset(); window.pfFlash('pf-saved'); }
  catch { window.pfFlash('pf-unsaved'); }
}));
window.pfRemove = async (id) => {
  try { const { db, uid } = await window.pfDb(); await db.doc(`data/users/${uid}/portfolio/holdings/${id}`).delete(); window.pfFlash('pf-saved'); }
  catch { window.pfFlash('pf-unsaved'); }
};

// ---------- Drawings ----------
(() => {
  const F = window.invFmt;
  const usd = (v) => v === null || v === undefined ? '—' : `${v < 0 ? '−' : ''}$${d3.format(',.0f')(Math.abs(v))}`;
  const msg = (el, text) => { el.replaceChildren(); const p = document.createElement('p'); p.className = 'inv-muted'; p.textContent = text; el.appendChild(p); };
  const one = (id, field, fmt) => (el) => {
    const d = dash.data(id);
    el.classList.toggle('dash-skeleton', d.status === 'loading');
    if (d.status !== 'ok' || !d.data[0]) { el.textContent = d.status === 'error' ? 'n/a' : '—'; return; }
    el.textContent = fmt(d.data[0][field]);
  };
  const RISK = { 1: '1 · Conservative', 2: '2 · Cautious', 3: '3 · Balanced', 4: '4 · Growth', 5: '5 · Aggressive' };

  dash.draw('pf-k-total', one('networth', 'total', usd));
  dash.draw('pf-k-invested', one('networth', 'invested', usd));
  dash.draw('pf-k-gain', one('networth', 'gain', usd));
  dash.draw('pf-k-tlh', one('networth', 'harvestable', usd));
  dash.draw('pf-cash-now', one('networth', 'cash', usd));
  dash.draw('pf-m-ret', one('modelstats', 'exp_ret', (v) => F.pct(v, 1)));
  dash.draw('pf-m-vol', one('modelstats', 'vol', (v) => F.pctPlain(v, 1)));
  dash.draw('pf-m-sharpe', one('modelstats', 'sharpe', (v) => v === null ? '—' : v.toFixed(2)));
  dash.draw('pf-m-cash', one('modelstats', 'cash_pct', (v) => F.pctPlain(v, 1)));

  dash.draw('pf-rule-band', (el) => { el.textContent = `${window.PF.band}`; });
  dash.draw('pf-rule-tp', (el) => { el.textContent = `${window.PF.tp}%`; });
  dash.draw('pf-rule-tp2', (el) => { el.textContent = `${window.PF.tp2}%`; });
  dash.draw('pf-rule-tlh', (el) => { el.textContent = `${window.PF.tlhPct}%`; });
  dash.draw('pf-rule-tlh-usd', (el) => { el.textContent = usd(window.PF.tlhUsd); });
  dash.draw('pf-risk-label', (el) => { el.textContent = RISK[+window.pfParam('pf_risk')] || String(window.pfParam('pf_risk')); });

  dash.draw('pf-tickers', (el) => {
    const m = dash.data('metrics'); el.replaceChildren();
    if (m.status !== 'ok') return;
    m.data.forEach((r) => { const o = document.createElement('option'); o.value = r.ticker; o.label = r.name; el.appendChild(o); });
  });

  dash.draw('pf-themes', (el) => {
    const t = dash.data('themes'); el.replaceChildren();
    if (t.status !== 'ok') { el.textContent = t.status === 'error' ? 'Themes failed to load.' : 'Loading…'; return; }
    const pick = String(window.pfParam('pf_themes')).split(',').filter(Boolean);
    const set = (ids) => { dash.setParams({ pf_themes: ids.join(',') }); dash.draw('pf-themes'); };
    const all = document.createElement('label'); const ai = document.createElement('input'); ai.type = 'checkbox'; ai.checked = !pick.length;
    ai.onchange = () => set([]); all.append(ai, 'All themes'); el.appendChild(all);
    [...t.data].sort((a, b) => (+a.order || 0) - (+b.order || 0)).forEach((r) => {
      const l = document.createElement('label'); const i = document.createElement('input'); i.type = 'checkbox'; i.checked = pick.includes(r.id);
      i.onchange = () => set(i.checked ? [...pick, r.id] : pick.filter((x) => x !== r.id));
      l.append(i, r.label); el.appendChild(l);
    });
  });

  const tableMsg = (tb, cols, text) => { const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = cols; td.style.textAlign = 'left'; td.className = 'inv-muted'; td.textContent = text; tr.appendChild(td); tb.appendChild(tr); };

  dash.draw('pf-positions', (tb) => {
    const d = dash.data('positions'); tb.replaceChildren();
    if (d.status !== 'ok') { tableMsg(tb, 13, d.status === 'error' ? 'Holdings failed to load.' : 'Loading…'); return; }
    if (!d.data.length) { tableMsg(tb, 13, 'No holdings yet. Add a lot above; only you can see what you save here.'); return; }
    [...d.data].sort((a, b) => b.value - a.value).forEach((p) => {
      const tr = document.createElement('tr'); tr.setAttribute('data-key', encodeURIComponent(p.id));
      const cell = (text, c) => { const td = document.createElement('td'); td.textContent = text; if (c) td.className = c; tr.appendChild(td); return td; };
      const tk = cell(p.ticker); tk.style.fontWeight = 'var(--cds-font-weight-medium)';
      cell({ taxable: 'Taxable', ira: 'IRA / 401k', roth: 'Roth' }[p.account] || p.account);
      cell(p.bought ? F.date(p.bought) : '—');
      cell(d3.format(',~f')(p.shares));
      cell(F.money(p.cost));
      cell(p.tracked ? F.money(p.price) : 'not tracked', p.tracked ? '' : 'inv-muted');
      cell(usd(Math.round(p.value)));
      cell(usd(Math.round(p.gain)), p.gain > 0 ? 'inv-good' : p.gain < 0 ? 'inv-bad' : '');
      cell(F.pct(p.gain_pct, 1), p.gain_pct > 0 ? 'inv-good' : p.gain_pct < 0 ? 'inv-bad' : '');
      cell(F.pctPlain(p.ticker_weight, 1));
      cell(F.pctPlain(p.target, 1), 'inv-muted');
      cell(p.days === null ? '—' : String(p.days), p.account === 'taxable' && p.days !== null && p.days < window.PF.longTermDays ? 'inv-warn' : '');
      const td = cell(''); const b = document.createElement('button'); b.type = 'button'; b.className = 'pf-btn pf-btn-ghost'; b.textContent = 'Remove';
      b.setAttribute('aria-label', `Remove ${p.ticker} lot`); b.onclick = () => window.pfRemove(p.id); td.appendChild(b);
      tb.appendChild(tr);
    });
  });

  dash.draw('pf-model', (tb) => {
    const d = dash.data('model'); tb.replaceChildren();
    if (d.status !== 'ok') { tableMsg(tb, 8, d.status === 'error' ? 'The model failed to run.' : 'Loading…'); return; }
    if (!d.data.length) { tableMsg(tb, 8, 'No stocks fit these dials. Raise the risk level or pick more themes.'); return; }
    d.data.forEach((r) => {
      const tr = document.createElement('tr'); tr.setAttribute('data-key', encodeURIComponent(r.ticker));
      const cell = (text, c) => { const td = document.createElement('td'); td.textContent = text; if (c) td.className = c; tr.appendChild(td); return td; };
      const tk = cell(r.ticker); tk.style.fontWeight = 'var(--cds-font-weight-medium)';
      cell(r.name); cell(r.theme_label, 'inv-muted');
      cell(F.pctPlain(r.weight, 1)); cell(F.pct(r.exp_ret, 1), r.exp_ret > 0 ? 'inv-good' : r.exp_ret < 0 ? 'inv-bad' : '');
      cell(F.pctPlain(r.vol, 0)); cell(r.vol_source, 'inv-muted'); cell(`${r.risk}/5`);
      tb.appendChild(tr);
    });
  });

  const hbars = (el, items, label, fmt, colorOf) => {
    el.replaceChildren();
    const W = el.clientWidth || 400, rowH = 20, m = { t: 6, r: 56, b: 6, l: 150 };
    const H = m.t + m.b + items.length * rowH;
    const lo = Math.min(0, d3.min(items, (d) => d.v)), hi = Math.max(0, d3.max(items, (d) => d.v));
    const x = d3.scaleLinear().domain([lo, hi === lo ? lo + 1 : hi]).nice().range([m.l, W - m.r]);
    const y = d3.scaleBand().domain(items.map((d) => d.k)).range([m.t, H - m.b]).padding(0.2);
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', label);
    svg.append('line').attr('x1', x(0)).attr('x2', x(0)).attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-axis)');
    const tip = window.invTip(el);
    const g = svg.selectAll('g.r').data(items).join('g').attr('class', 'r').on('mousemove', (ev, d) => tip.show(ev, d.tip)).on('mouseleave', () => tip.hide());
    g.append('rect').attr('x', (d) => Math.min(x(0), x(d.v))).attr('y', (d) => y(d.k)).attr('height', y.bandwidth()).attr('width', (d) => Math.max(1, Math.abs(x(d.v) - x(0)))).style('fill', colorOf);
    g.append('text').attr('x', 4).attr('y', (d) => y(d.k) + y.bandwidth() / 2 + 4).text((d) => d.k.length > 24 ? `${d.k.slice(0, 23)}…` : d.k);
    g.append('text').attr('x', (d) => d.v >= 0 ? x(d.v) + 4 : x(0) + 4).attr('y', (d) => y(d.k) + y.bandwidth() / 2 + 4).text((d) => fmt(d.v));
  };

  dash.draw('pf-weights', (el) => {
    const d = dash.data('model');
    if (d.status !== 'ok') { msg(el, d.status === 'error' ? 'The model failed to run.' : 'Loading…'); return; }
    if (!d.data.length) { msg(el, 'No stocks fit these dials.'); return; }
    const byT = d3.rollups(d.data, (v) => d3.sum(v, (r) => r.weight), (r) => r.theme_label).sort((a, b) => b[1] - a[1]);
    const items = byT.map(([k, v]) => ({ k, v: Math.round(v * 10) / 10, tip: [k, `${v.toFixed(1)}% of the model`, d.data.filter((r) => r.theme_label === k).map((r) => `${r.ticker} ${r.weight}%`).join(', ')] }));
    hbars(el, items, 'Model portfolio weight by theme', (v) => `${v}%`, () => dash.colors[0]);
  });

  dash.draw('pf-exposure', (el) => {
    const d = dash.data('exposure'), pos = dash.data('positions');
    if (d.status !== 'ok') { msg(el, d.status === 'error' ? 'Exposure failed to load.' : 'Loading…'); return; }
    if (pos.status === 'ok' && !pos.data.length) { msg(el, 'Add your holdings above to see where you are over- or under-weight against the model.'); return; }
    const items = d.data.filter((r) => r.diff !== 0).map((r) => ({ k: r.label, v: r.diff, tip: [r.label, `You: ${r.yours}%`, `Model: ${r.model}%`, `${r.diff > 0 ? 'Over' : 'Under'} by ${Math.abs(r.diff)} points`] }));
    if (!items.length) { msg(el, 'Your theme mix matches the model.'); return; }
    hbars(el, items, 'Your theme weight minus model weight, in points', (v) => `${v > 0 ? '+' : ''}${v} pts`, (r) => r.v > 0 ? 'var(--cds-chart-status-critical)' : dash.colors[0]);
  });

  dash.draw('pf-actions', (ul) => {
    const d = dash.data('actions'), pos = dash.data('positions'); ul.replaceChildren();
    const li = (text) => { const l = document.createElement('li'); l.className = 'inv-muted'; l.textContent = text; ul.appendChild(l); };
    if (d.status !== 'ok') { li(d.status === 'error' ? 'Signals failed to load.' : 'Loading…'); return; }
    if (pos.status === 'ok' && !pos.data.length) { li('Signals appear once you add holdings.'); return; }
    if (!d.data.length) { li('Nothing to do: no lot crosses a harvest or profit rule and nothing has drifted past the band.'); return; }
    d.data.forEach((a) => {
      const l = document.createElement('li'); l.className = `pf-${a.kind}`; l.setAttribute('data-key', encodeURIComponent(a.id));
      const b = document.createElement('b'); b.textContent = `${a.action} ${a.ticker} · ${usd(a.amount)}`;
      const s = document.createElement('div'); s.className = 'inv-muted'; s.textContent = a.reason;
      l.append(b, s); ul.appendChild(l);
    });
  });

  dash.draw('pf-forecast-text', (el) => {
    const d = dash.data('forecast');
    if (d.status !== 'ok' || !d.data.length) { el.textContent = d.status === 'error' ? 'The forecast failed to run.' : '—'; return; }
    const last = d.data[d.data.length - 1];
    el.textContent = `In ${last.year} years, the middle estimate is ${usd(last.p50)}, with a range of ${usd(last.p10)} to ${usd(last.p90)}. That assumes ${last.mu}% in the first year, easing toward 9% a year after, and ${last.vol}% volatility from your ${last.basis === 'holdings' ? 'holdings' : 'model portfolio'}, and ${usd(last.contributed)} put in.`;
  });

  dash.draw('pf-forecast-chart', (el) => {
    const d = dash.data('forecast'); el.replaceChildren();
    if (d.status !== 'ok') { msg(el, d.status === 'error' ? 'The forecast failed to run.' : 'Loading…'); return; }
    const rows = d.data, W = el.clientWidth || 600, H = 300, m = { t: 10, r: 70, b: 28, l: 70 };
    const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.year) || 1]).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.p90) || 1]).nice().range([H - m.b, m.t]);
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', 'Projected portfolio value by year with 10th to 90th percentile band');
    const ax = (g) => g.selectAll('line,path').style('stroke', 'var(--cds-chart-axis)');
    svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(Math.min(10, rows.length - 1)).tickFormat((v) => `${v}y`)).call(ax);
    svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickFormat((v) => `$${d3.format('~s')(v)}`)).call(ax);
    svg.append('path').datum(rows).attr('d', d3.area().x((r) => x(r.year)).y0((r) => y(r.p10)).y1((r) => y(r.p90))).style('fill', dash.colors[0]).style('opacity', 0.18);
    svg.append('path').datum(rows).attr('d', d3.line().x((r) => x(r.year)).y((r) => y(r.p50))).style('fill', 'none').style('stroke', dash.colors[0]).style('stroke-width', 2);
    svg.append('path').datum(rows).attr('d', d3.line().x((r) => x(r.year)).y((r) => y(r.contributed))).style('fill', 'none').style('stroke', 'var(--cds-chart-reference)').style('stroke-dasharray', '4 3');
    const last = rows[rows.length - 1];
    [['p90', '90th'], ['p50', 'Middle'], ['p10', '10th'], ['contributed', 'Put in']].forEach(([k, t]) => svg.append('text').attr('x', W - m.r + 4).attr('y', y(last[k]) + 4).text(t));
    const tip = window.invTip(el);
    svg.append('g').selectAll('rect').data(rows).join('rect').attr('x', (r) => x(r.year) - (W - m.l - m.r) / Math.max(1, rows.length - 1) / 2).attr('width', (W - m.l - m.r) / Math.max(1, rows.length - 1)).attr('y', m.t).attr('height', H - m.t - m.b).style('fill', 'transparent')
      .on('mousemove', (ev, r) => tip.show(ev, [`Year ${r.year}`, `Middle ${usd(r.p50)}`, `Range ${usd(r.p10)} to ${usd(r.p90)}`, `Put in ${usd(r.contributed)}`])).on('mouseleave', () => tip.hide());
  });
})();
