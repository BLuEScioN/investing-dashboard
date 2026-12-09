window.OPT_T = window.OPT_T || 'SPY';
window.OPT_ORDER = ['SPY', 'QQQ', 'NVDA', 'AVGO', 'AMD', 'MU', 'SNDK', 'TSM', 'GOOGL', 'META', 'ANT', 'PLTR', 'TSLA'];
window.optRedraw = () => ['opt-pills', 'opt-k-price', 'opt-k-iv', 'opt-k-hv', 'opt-k-ivpct', 'opt-k-pcoi', 'opt-k-pcvol', 'opt-k-oi', 'opt-read', 'opt-oi-chart', 'opt-cone', 'opt-term', 'opt-source'].forEach((d) => dash.draw(d));

(() => {
  const F = window.invFmt;
  const msg = (el, t) => { el.replaceChildren(); const p = document.createElement('p'); p.className = 'inv-muted'; p.textContent = t; el.appendChild(p); };
  const sum = () => { const d = dash.data('options_summary'); return d.status === 'ok' ? d.data.find((r) => r.ticker === window.OPT_T) : null; };
  const exps = () => { const d = dash.data('options_expiries'); return d.status === 'ok' ? d.data.filter((r) => r.ticker === window.OPT_T) : []; };
  const fmtN = (v) => v === null || v === undefined ? '—' : d3.format(',')(v);

  dash.draw('opt-pills', (el) => {
    const d = dash.data('options_summary'); el.replaceChildren();
    if (d.status !== 'ok') { el.textContent = d.status === 'error' ? 'Options data failed to load.' : 'Loading…'; return; }
    const have = new Set(d.data.map((r) => r.ticker));
    window.OPT_ORDER.filter((t) => have.has(t)).forEach((t) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'inv-pill'; b.textContent = t;
      b.setAttribute('aria-pressed', String(t === window.OPT_T));
      b.onclick = () => { window.OPT_T = t; window.optRedraw(); };
      el.appendChild(b);
    });
  });

  const kpi = (field, fmt) => (el) => {
    const d = dash.data('options_summary'); el.classList.toggle('dash-skeleton', d.status === 'loading');
    const r = sum();
    el.setAttribute('data-where', `ticker=${encodeURIComponent(window.OPT_T)}`);
    el.textContent = r ? fmt(r[field]) : '—';
  };
  dash.draw('opt-k-price', kpi('price', (v) => F.money(v)));
  dash.draw('opt-k-iv', kpi('iv30', (v) => F.pctPlain(v, 1)));
  dash.draw('opt-k-hv', kpi('hv', (v) => F.pctPlain(v, 1)));
  dash.draw('opt-k-ivpct', kpi('iv_pct', (v) => v === null ? '—' : `${Math.round(v)}`));
  dash.draw('opt-k-pcoi', kpi('pc_oi', (v) => v === null ? '—' : v.toFixed(2)));
  dash.draw('opt-k-pcvol', kpi('pc_vol', (v) => v === null ? '—' : v.toFixed(2)));
  dash.draw('opt-k-oi', kpi('total_oi', (v) => v === null ? '—' : d3.format('.3s')(v).replace('G', 'B')));
  dash.draw('opt-source', (a) => { a.href = `https://optioncharts.io/options/${encodeURIComponent(window.OPT_T)}`; a.textContent = `${window.OPT_T} on optioncharts.io`; });

  dash.draw('opt-read', (ul) => {
    ul.replaceChildren();
    const r = sum(), e = exps();
    if (!r) { const li = document.createElement('li'); li.className = 'inv-muted'; li.textContent = 'Loading…'; ul.appendChild(li); return; }
    const say = (head, text) => { const li = document.createElement('li'); const b = document.createElement('b'); b.textContent = head; const s = document.createElement('div'); s.className = 'inv-muted'; s.textContent = text; li.append(b, s); ul.appendChild(li); };
    const gap = r.iv30 - r.hv;
    say('Implied vs. actual movement', gap < -10
      ? `Options price ${r.iv30.toFixed(0)}% a year of movement, but the stock actually moved at a ${r.hv.toFixed(0)}% pace recently. Traders expect things to calm down from here, so options are cheap relative to the recent ride.`
      : gap > 10 ? `Options price ${r.iv30.toFixed(0)}% a year of movement, more than the ${r.hv.toFixed(0)}% the stock actually moved recently. Traders are paying up for protection or for a known event like earnings.`
        : `Options price about the same movement (${r.iv30.toFixed(0)}%) as the stock actually delivered (${r.hv.toFixed(0)}%).`);
    say('How expensive options are vs. the past year', `Implied volatility is higher than on ${Math.round(r.iv_pct)}% of days in the past year. ${r.iv_pct > 80 ? 'That is near the top of the range: fear is high, and option buyers are paying a lot.' : r.iv_pct < 30 ? 'That is near the bottom: the market is calm, and protection is cheap.' : 'That is middle of the range.'}`);
    say('Who is positioned for what', `${fmtN(r.put_oi)} puts and ${fmtN(r.call_oi)} calls are open, a put/call ratio of ${r.pc_oi.toFixed(2)}. ${['SPY', 'QQQ'].includes(r.ticker) ? 'Index funds always carry more puts because big investors use them as portfolio insurance, so compare this with its own normal (about 1.2 to 1.8 for SPY), not with 1.' : r.pc_oi > 1.1 ? 'More puts than calls: more traders are hedged or betting on a fall. Extremes often mark short-term lows.' : r.pc_oi < 0.7 ? 'Calls dominate: traders are leaning bullish. Extremes often mark short-term highs.' : 'Roughly balanced.'}`);
    const next = e.filter((x) => x.monthly)[0];
    if (next) say(`Next monthly expiration: ${F.date(next.expiry)}`, `${fmtN(next.oi)} contracts expire, ${r.top_expiry === next.expiry ? 'the biggest pile on the calendar' : 'one of the biggest piles'}. Options price a move of about ±${next.move_pct}% by then (${F.money(next.low)} to ${F.money(next.high)}). Max pain is ${F.money(next.max_pain)}, ${next.max_pain_vs > 0 ? `${next.max_pain_vs}% above` : `${Math.abs(next.max_pain_vs)}% below`} the price.`);
  });

  const tipBox = (el) => window.invTip(el);

  dash.draw('opt-oi-chart', (el) => {
    const rows = exps(); el.replaceChildren();
    if (!rows.length) { msg(el, dash.data('options_expiries').status === 'loading' ? 'Loading…' : 'No expirations for this ticker.'); return; }
    const W = el.clientWidth || 500, H = 280, m = { t: 10, r: 10, b: 54, l: 56 };
    const x = d3.scaleBand().domain(rows.map((r) => r.expiry)).range([m.l, W - m.r]).padding(0.2);
    const y = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.oi) || 1]).nice().range([H - m.b, m.t]);
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', 'Open interest by expiration date, calls and puts');
    const ax = (g) => g.selectAll('line,path').style('stroke', 'var(--cds-chart-axis)');
    svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickFormat((d) => d3.utcFormat('%b %-d')(new Date(`${d}T00:00:00Z`)))).call(ax)
      .selectAll('text').attr('transform', 'rotate(-50)').attr('text-anchor', 'end').attr('dx', '-0.4em').attr('dy', '0.3em');
    svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format('~s'))).call(ax);
    const tip = tipBox(el);
    const g = svg.selectAll('g.b').data(rows).join('g').attr('class', 'b')
      .on('mousemove', (ev, r) => tip.show(ev, [`${F.date(r.expiry)}${r.monthly ? ' (monthly)' : ''}`, `Calls open: ${fmtN(r.call_oi)}`, `Puts open: ${fmtN(r.put_oi)}`, `Put/call: ${r.pc_oi}`])).on('mouseleave', () => tip.hide());
    g.append('rect').attr('x', (r) => x(r.expiry)).attr('width', x.bandwidth()).attr('y', (r) => y(r.call_oi)).attr('height', (r) => y(0) - y(r.call_oi)).style('fill', dash.colors[0]).style('opacity', (r) => r.monthly ? 1 : 0.55);
    g.append('rect').attr('x', (r) => x(r.expiry)).attr('width', x.bandwidth()).attr('y', (r) => y(r.oi)).attr('height', (r) => y(r.call_oi) - y(r.oi)).style('fill', dash.colors[1]).style('opacity', (r) => r.monthly ? 1 : 0.55);
  });

  dash.draw('opt-cone', (el) => {
    const rows = exps(), r0 = sum(); el.replaceChildren();
    if (!rows.length || !r0) { msg(el, 'Loading…'); return; }
    const pts = [{ expiry: r0.as_of, low: r0.price, high: r0.price, max_pain: null }, ...rows];
    const W = el.clientWidth || 500, H = 280, m = { t: 10, r: 60, b: 28, l: 60 };
    const t = (s) => new Date(`${s}T00:00:00Z`);
    const x = d3.scaleUtc().domain(d3.extent(pts, (p) => t(p.expiry))).range([m.l, W - m.r]);
    const lo = d3.min(pts, (p) => Math.min(p.low, p.max_pain ?? p.low)), hi = d3.max(pts, (p) => Math.max(p.high, p.max_pain ?? p.high));
    const y = d3.scaleLinear().domain([lo * 0.97, hi * 1.03]).nice().range([H - m.b, m.t]);
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', 'Expected price range by expiration, with max pain points');
    const ax = (g) => g.selectAll('line,path').style('stroke', 'var(--cds-chart-axis)');
    svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(6).tickFormat(d3.utcFormat('%b %y'))).call(ax);
    svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickFormat((v) => `$${d3.format('~s')(v)}`)).call(ax);
    svg.append('path').datum(pts).attr('d', d3.area().x((p) => x(t(p.expiry))).y0((p) => y(p.low)).y1((p) => y(p.high))).style('fill', dash.colors[0]).style('opacity', 0.15);
    svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(r0.price)).attr('y2', y(r0.price)).style('stroke', 'var(--cds-chart-reference)').style('stroke-dasharray', '4 3');
    svg.append('text').attr('x', W - m.r + 4).attr('y', y(r0.price) + 4).text('Price');
    const tip = tipBox(el);
    svg.append('g').selectAll('circle').data(rows).join('circle').attr('cx', (p) => x(t(p.expiry))).attr('cy', (p) => y(p.max_pain)).attr('r', (p) => p.monthly ? 4.5 : 3)
      .style('fill', dash.colors[1]).style('opacity', (p) => p.monthly ? 1 : 0.5)
      .on('mousemove', (ev, p) => tip.show(ev, [F.date(p.expiry), `Expected range: ${F.money(p.low)} to ${F.money(p.high)} (±${p.move_pct}%)`, `Max pain: ${F.money(p.max_pain)} (${p.max_pain_vs > 0 ? '+' : ''}${p.max_pain_vs}%)`, `Open contracts: ${fmtN(p.oi)}`])).on('mouseleave', () => tip.hide());
  });

  dash.draw('opt-term', (el) => {
    const rows = exps(), r0 = sum(); el.replaceChildren();
    if (!rows.length || !r0) { msg(el, 'Loading…'); return; }
    const W = el.clientWidth || 500, H = 240, m = { t: 10, r: 60, b: 28, l: 50 };
    const t = (s) => new Date(`${s}T00:00:00Z`);
    const x = d3.scaleUtc().domain(d3.extent(rows, (p) => t(p.expiry))).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([0, d3.max([...rows.map((p) => p.iv), r0.hv]) * 1.1]).nice().range([H - m.b, m.t]);
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', 'Implied volatility by expiration date');
    const ax = (g) => g.selectAll('line,path').style('stroke', 'var(--cds-chart-axis)');
    svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(6).tickFormat(d3.utcFormat('%b %y'))).call(ax);
    svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => `${v}%`)).call(ax);
    svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(r0.hv)).attr('y2', y(r0.hv)).style('stroke', 'var(--cds-chart-reference)').style('stroke-dasharray', '4 3');
    svg.append('text').attr('x', W - m.r + 4).attr('y', y(r0.hv) + 4).text('Actual');
    svg.append('path').datum(rows).attr('d', d3.line().x((p) => x(t(p.expiry))).y((p) => y(p.iv))).style('fill', 'none').style('stroke', dash.colors[0]).style('stroke-width', 2);
    const tip = tipBox(el);
    svg.append('g').selectAll('circle').data(rows).join('circle').attr('cx', (p) => x(t(p.expiry))).attr('cy', (p) => y(p.iv)).attr('r', 3).style('fill', dash.colors[0])
      .on('mousemove', (ev, p) => tip.show(ev, [F.date(p.expiry), `Implied volatility: ${p.iv}%`, `Actual recent: ${r0.hv}%`])).on('mouseleave', () => tip.hide());
  });

  dash.draw('opt-compare', (tb) => {
    const d = dash.data('options_summary'); tb.replaceChildren();
    if (d.status !== 'ok') return;
    const order = new Map(window.OPT_ORDER.map((t, i) => [t, i]));
    [...d.data].sort((a, b) => (order.get(a.ticker) ?? 99) - (order.get(b.ticker) ?? 99)).forEach((r) => {
      const tr = document.createElement('tr'); tr.setAttribute('data-key', encodeURIComponent(r.ticker));
      const cell = (text, c) => { const td = document.createElement('td'); td.textContent = text; if (c) td.className = c; tr.appendChild(td); };
      cell(r.ticker); cell(F.pctPlain(r.iv30, 1)); cell(F.pctPlain(r.hv, 1)); cell(`${Math.round(r.iv_pct)}`, r.iv_pct > 80 ? 'inv-warn' : '');
      cell(r.pc_oi.toFixed(2), r.pc_oi > 1.1 ? 'inv-bad' : r.pc_oi < 0.7 ? 'inv-good' : ''); cell(r.pc_vol.toFixed(2)); cell(d3.format(',')(r.total_oi)); cell(F.date(r.top_expiry), 'inv-muted');
      tr.style.cursor = 'pointer'; tr.onclick = () => { window.OPT_T = r.ticker; window.optRedraw(); };
      tb.appendChild(tr);
    });
  });
})();
