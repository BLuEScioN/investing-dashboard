window.MOOD_BANDS = [[25, 'Extreme fear'], [45, 'Fear'], [56, 'Neutral'], [76, 'Greed'], [101, 'Extreme greed']];
window.moodLabel = (s) => s === null || s === undefined ? '—' : window.MOOD_BANDS.find(([hi]) => s < hi)[1];

dash.calc('mood', {
  title: 'Fear & greed readings',
  description: 'Each reading turned into a 0 (extreme fear) to 100 (extreme greed) score. Market readings come from the market file; "your stocks" readings are worked out from the metrics snapshot and the options summaries.',
  inputs: ['market', 'metrics', 'signals', 'options_summary'],
  fn: (market, metrics, signals, options_summary) => {
    const clamp = (x) => Math.round(Math.max(0, Math.min(100, x)));
    const n = (v) => (v === null || v === undefined || v === '' || isNaN(+v)) ? null : +v;
    const m = new Map(market.map((r) => [r.key, r]));
    const out = [];
    const add = (key, group, label, value, reading, score, means, as_of) => { const sc = score === null ? null : clamp(score); out.push({ key, group, label, value, reading, score: sc, band: window.moodLabel(sc), means, as_of: as_of || null }); };
    const g = (k) => (m.get(k) ? n(m.get(k).value) : null);
    let v;
    v = g('sp500_vs_avg'); add('sp500_vs_avg', 'market', 'S&P 500 vs its recent average', v, v === null ? '—' : `${v > 0 ? '+' : ''}${v}%`, v === null ? null : 50 + v * 10,
      'Prices above their average mean buyers are in control (greed). 5% under scores 0, 5% over scores 100.', m.get('sp500_vs_avg')?.as_of);
    v = g('junk_spread'); add('junk_spread', 'market', 'Junk-bond spread', v, v === null ? '—' : `${v} pts`, v === null ? null : (6 - v) / 3.5 * 100,
      'The extra yield lenders demand from risky companies. Low spreads mean lenders are relaxed (greed). 2.5 scores 100, 6 or more scores 0.', m.get('junk_spread')?.as_of);
    v = g('stocks_vs_bonds'); add('stocks_vs_bonds', 'market', 'Stocks vs Treasuries, 20 days', v, v === null ? '—' : `${v > 0 ? '+' : ''}${v} pts`, v === null ? null : 50 + v * 5,
      'When scared, investors sell stocks and buy safe government bonds. Stocks trailing bonds by 10 points scores 0.', m.get('stocks_vs_bonds')?.as_of);
    v = g('spy_iv_pct'); add('spy_iv_pct', 'market', 'S&P 500 implied volatility (like the VIX)', v, v === null ? '—' : `percentile ${Math.round(v)}`, v === null ? null : 100 - v,
      'How much movement options traders are paying to protect against. High versus its own past year means fear.', m.get('spy_iv_pct')?.as_of);
    v = g('spy_pc_vol'); add('spy_pc_vol', 'market', 'S&P 500 put/call volume', v, v === null ? '—' : v.toFixed(2), v === null ? null : (1.6 - v) / 0.8 * 100,
      'More puts (bets on or insurance against a fall) than usual means fear. SPY normally runs about 1.2 because big funds hedge with it.', m.get('spy_pc_vol')?.as_of);

    const sig = new Map(signals.map((s) => [s.ticker, s]));
    const above200 = signals.filter((s) => s.vs_ma200 !== null), pct200 = above200.length ? above200.filter((s) => s.vs_ma200 >= 0).length / above200.length * 100 : null;
    add('breadth200', 'universe', 'Share above their 200-day average', pct200, pct200 === null ? '—' : `${Math.round(pct200)}%`, pct200,
      'Breadth: how many stocks are in long-term uptrends. The score is the share itself.', null);
    const r50 = metrics.filter((r) => n(r.price) && n(r.ma50)), pct50 = r50.length ? r50.filter((r) => n(r.price) >= n(r.ma50)).length / r50.length * 100 : null;
    add('breadth50', 'universe', 'Share above their 50-day average', pct50, pct50 === null ? '—' : `${Math.round(pct50)}%`, pct50,
      'Short-term trend breadth. Turns before the 200-day measure does.', null);
    const rsis = metrics.map((r) => n(r.rsi)).filter((x) => x !== null), rsi = rsis.length ? rsis.reduce((a, b) => a + b, 0) / rsis.length : null;
    add('rsi', 'universe', 'Average RSI', rsi, rsi === null ? '—' : rsi.toFixed(0), rsi === null ? null : (rsi - 30) / 40 * 100,
      'RSI runs 0 to 100. Under 30 is oversold (fear), over 70 overbought (greed).', null);
    const stocks = options_summary.filter((o) => !['SPY', 'QQQ'].includes(o.ticker));
    const pcs = stocks.map((o) => n(o.pc_oi)).filter((x) => x !== null), pc = pcs.length ? pcs.reduce((a, b) => a + b, 0) / pcs.length : null;
    add('stock_pc', 'universe', 'Put/call open interest, key stocks', pc, pc === null ? '—' : pc.toFixed(2), pc === null ? null : (1.3 - pc) / 0.6 * 100,
      'Average across the stocks on the Options tab. Under 0.7 means call-heavy (greed), over 1.3 put-heavy (fear).', stocks[0]?.as_of);
    const ivp = stocks.map((o) => n(o.iv_pct)).filter((x) => x !== null), iv = ivp.length ? ivp.reduce((a, b) => a + b, 0) / ivp.length : null;
    add('stock_iv', 'universe', 'Implied volatility percentile, key stocks', iv, iv === null ? '—' : `percentile ${Math.round(iv)}`, iv === null ? null : 100 - iv,
      'Options on your stocks are pricier than usual when traders expect big moves, which usually means fear.', stocks[0]?.as_of);
    return out;
  },
});

dash.calc('mood_score', {
  title: 'Fear & greed scores',
  description: 'The average of the readings in each group: the market, and your tracked stocks.',
  inputs: ['mood'],
  fn: (mood) => ['market', 'universe'].map((group) => {
    const s = mood.filter((r) => r.group === group && r.score !== null).map((r) => r.score);
    const score = s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : null;
    return { group, score, label: window.moodLabel(score), readings: s.length };
  }),
});

(() => {
  const msg = (el, t) => { el.replaceChildren(); const p = document.createElement('p'); p.className = 'inv-muted'; p.textContent = t; el.appendChild(p); };
  const gauge = (group, title) => (el) => {
    const d = dash.data('mood_score'); el.replaceChildren();
    if (d.status !== 'ok') { msg(el, d.status === 'error' ? 'Could not work out the score.' : 'Loading…'); return; }
    const r = d.data.find((x) => x.group === group); if (!r || r.score === null) { msg(el, 'No readings yet.'); return; }
    const W = Math.min(el.clientWidth || 300, 340), H = W * 0.6, cx = W / 2, cy = H - 10, R = W / 2 - 16;
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H + 8}`).attr('height', H + 8).attr('role', 'img').attr('aria-label', `${title}: ${r.score}, ${r.label}`);
    const a = (s) => Math.PI * (s / 100) - Math.PI / 2;
    const arc = d3.arc().innerRadius(R - 18).outerRadius(R);
    const cols = ['var(--color-bad)', 'var(--color-warn)', 'var(--cds-chart-muted)', 'var(--cds-chart-muted)', 'var(--color-ok)'];
    [[0, 25], [25, 45], [45, 56], [56, 76], [76, 100]].forEach(([s0, s1], i) => svg.append('path').attr('transform', `translate(${cx},${cy})`).attr('d', arc({ startAngle: a(s0), endAngle: a(s1) })).style('fill', cols[i]).style('opacity', i === 2 ? 0.5 : 0.8));
    const ang = a(r.score);
    svg.append('line').attr('x1', cx).attr('y1', cy).attr('x2', cx + Math.sin(ang) * (R - 24)).attr('y2', cy - Math.cos(ang) * (R - 24)).style('stroke', 'var(--color-fg)').style('stroke-width', 3).style('stroke-linecap', 'round');
    svg.append('circle').attr('cx', cx).attr('cy', cy).attr('r', 5).style('fill', 'var(--color-fg)');
    svg.append('text').attr('x', 6).attr('y', cy + 4).text('Fear');
    svg.append('text').attr('x', W - 6).attr('y', cy + 4).attr('text-anchor', 'end').text('Greed');
  };
  dash.draw('mood-gauge-market', gauge('market', 'Market fear & greed'));
  dash.draw('mood-gauge-universe', gauge('universe', 'Your stocks fear & greed'));
  const num = (group, field) => (el) => {
    const d = dash.data('mood_score'); el.classList.toggle('dash-skeleton', d.status === 'loading');
    const r = d.status === 'ok' ? d.data.find((x) => x.group === group) : null;
    el.textContent = r ? (field === 'score' ? (r.score === null ? '—' : String(r.score)) : r.label) : '—';
  };
  dash.draw('mood-n-market', num('market', 'score'));
  dash.draw('mood-l-market', num('market', 'label'));
  dash.draw('mood-n-universe', num('universe', 'score'));
  dash.draw('mood-l-universe', num('universe', 'label'));

  dash.draw('mood-table', (tb) => {
    const d = dash.data('mood'); tb.replaceChildren();
    const row = (cells) => { const tr = document.createElement('tr'); cells.forEach(([t, c]) => { const td = document.createElement('td'); td.textContent = t; if (c) td.className = c; tr.appendChild(td); }); tb.appendChild(tr); return tr; };
    if (d.status !== 'ok') { const tr = row([[d.status === 'error' ? 'Readings failed to load.' : 'Loading…', 'inv-muted']]); tr.firstChild.colSpan = 6; return; }
    d.data.forEach((r) => {
      const cls = r.score === null ? '' : r.score < 45 ? 'inv-bad' : r.score > 55 ? 'inv-good' : '';
      const tr = row([[r.group === 'market' ? 'Market' : 'Your stocks', 'inv-muted'], [r.label], [r.reading], [r.score === null ? '—' : String(r.score), cls], [r.band, cls], [r.means + (r.as_of ? ` (as of ${window.invFmt.date(r.as_of)})` : ''), 'inv-muted pf-wrap']]);
      tr.setAttribute('data-key', encodeURIComponent(r.key));
    });
  });

  dash.draw('mood-bars', (el) => {
    const d = dash.data('mood'); el.replaceChildren();
    if (d.status !== 'ok') { msg(el, d.status === 'error' ? 'Readings failed to load.' : 'Loading…'); return; }
    const items = d.data.filter((r) => r.score !== null);
    const W = el.clientWidth || 400, rowH = 22, m = { t: 18, r: 40, b: 6, l: 210 }, H = m.t + m.b + items.length * rowH;
    const x = d3.scaleLinear().domain([0, 100]).range([m.l, W - m.r]);
    const y = d3.scaleBand().domain(items.map((r) => r.key)).range([m.t, H - m.b]).padding(0.25);
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', 'Score of each fear and greed reading, 0 to 100');
    svg.append('line').attr('x1', x(50)).attr('x2', x(50)).attr('y1', m.t - 4).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-reference)').style('stroke-dasharray', '3 3');
    svg.append('text').attr('x', x(0)).attr('y', 10).text('Fear');
    svg.append('text').attr('x', x(100)).attr('y', 10).attr('text-anchor', 'end').text('Greed');
    const tip = window.invTip(el);
    const g = svg.selectAll('g.r').data(items).join('g').attr('class', 'r').on('mousemove', (ev, r) => tip.show(ev, [r.label, `Reading: ${r.reading}`, `Score: ${r.score} (${window.moodLabel(r.score)})`])).on('mouseleave', () => tip.hide());
    g.append('rect').attr('x', x(0)).attr('y', (r) => y(r.key)).attr('height', y.bandwidth()).attr('width', (r) => Math.max(1, x(r.score) - x(0)))
      .style('fill', (r) => r.score < 45 ? 'var(--color-bad)' : r.score > 55 ? 'var(--color-ok)' : 'var(--cds-chart-muted)');
    g.append('text').attr('x', 4).attr('y', (r) => y(r.key) + y.bandwidth() / 2 + 4).text((r) => (r.group === 'market' ? '' : '• ') + (r.label.length > 34 ? `${r.label.slice(0, 33)}…` : r.label));
    g.append('text').attr('x', (r) => x(r.score) + 4).attr('y', (r) => y(r.key) + y.bandwidth() / 2 + 4).text((r) => r.score);
  });

  dash.draw('mood-takeaway', (el) => {
    const d = dash.data('mood_score');
    if (d.status !== 'ok') { el.textContent = '—'; return; }
    const mk = d.data.find((x) => x.group === 'market'), un = d.data.find((x) => x.group === 'universe');
    if (!mk || !un || mk.score === null || un.score === null) { el.textContent = '—'; return; }
    const gap = un.score - mk.score;
    el.textContent = `The market reads ${mk.label.toLowerCase()} (${mk.score}) and your stocks read ${un.label.toLowerCase()} (${un.score}). `
      + (Math.abs(gap) < 10 ? 'Your themes feel about the same as the market.' : gap < 0 ? 'Your themes are more fearful than the market, which fits a selloff led by AI hardware.' : 'Your themes are greedier than the market overall.')
      + (Math.min(mk.score, un.score) < 25 ? ' Readings this low have often come near short-term bottoms, but they can stay low for weeks.' : Math.max(mk.score, un.score) > 75 ? ' Readings this high often come before pullbacks: a good time to check take-profit signals.' : '');
  });
})();
