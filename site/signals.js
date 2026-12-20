// Signals tab: draws site/data/alerts.json, which scripts/signals.mjs writes each night.
(() => {
  const KIND = { buy: ['Possible buy', 'pf-add', 'inv-good'], caution: ['Caution', 'pf-trim', 'inv-bad'], watch: ['Worth a look', '', ''] };
  const F = () => window.invFmt;
  const fmtDate = (d) => (d ? F().date(d) : '—');
  const pc = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v}%`);
  const asOf = (d) => { const m = (d.meta || []).find((x) => x.label === 'As of'); return m ? m.value : null; };

  dash.draw('sig-takeaway', (el) => {
    const d = dash.data('alerts');
    if (d.status !== 'ok') { el.textContent = d.status === 'error' ? 'Signals have not been worked out yet. They appear after the next nightly refresh.' : '—'; return; }
    const live = d.data.filter((r) => r.status !== 'cleared'), n = (k) => live.filter((r) => r.kind === k).length;
    const fresh = d.data.filter((r) => r.status === 'new').length, gone = d.data.filter((r) => r.status === 'cleared').length;
    const when = asOf(d);
    el.textContent = `${when ? `At the ${fmtDate(when)} close: ` : ''}${fresh} new signal${fresh === 1 ? '' : 's'}, ${gone} cleared. `
      + `In force: ${n('buy')} possible buy${n('buy') === 1 ? '' : 's'}, ${n('caution')} caution, ${n('watch')} worth a look, across ${new Set(live.map((r) => r.ticker)).size} stocks.`;
  });

  dash.draw('sig-new-list', (ul) => {
    const d = dash.data('alerts'); ul.replaceChildren();
    const note = (t) => { const l = document.createElement('li'); l.className = 'inv-muted'; l.textContent = t; ul.appendChild(l); };
    if (d.status !== 'ok') { note(d.status === 'error' ? 'Signals have not been worked out yet.' : 'Loading…'); return; }
    const items = d.data.filter((r) => r.status === 'new' || r.status === 'cleared');
    if (!items.length) { note('Nothing changed at the latest close. Everything in force is listed below.'); return; }
    items.forEach((r) => {
      const k = KIND[r.kind] || KIND.watch, l = document.createElement('li');
      if (r.status === 'new' && k[1]) l.className = k[1];
      l.setAttribute('data-key', encodeURIComponent(r.id));
      const b = document.createElement('b'); b.textContent = `${r.ticker} · ${r.title}${r.status === 'cleared' ? ' (cleared)' : ''}`;
      const s = document.createElement('div'); s.className = 'inv-muted'; s.textContent = `${r.status === 'new' ? `${k[0]}. ` : ''}${r.reason}`;
      l.append(b, s); ul.appendChild(l);
    });
  });

  dash.draw('sig-table', (tb) => {
    const d = dash.data('alerts'); tb.replaceChildren();
    const row = (cells) => { const tr = document.createElement('tr'); cells.forEach(([t, c]) => { const td = document.createElement('td'); td.textContent = t; if (c) td.className = c; tr.appendChild(td); }); tb.appendChild(tr); return tr; };
    const live = d.status === 'ok' ? d.data.filter((r) => r.status !== 'cleared') : [];
    if (d.status !== 'ok' || !live.length) {
      const tr = row([[d.status === 'loading' ? 'Loading…' : d.status === 'error' ? 'Signals have not been worked out yet.' : 'No signals in force.', 'inv-muted']]); tr.firstChild.colSpan = 8; return;
    }
    live.forEach((r) => {
      const k = KIND[r.kind] || KIND.watch;
      const tr = row([[r.ticker], [`${r.title}${r.status === 'new' ? ' · new' : ''}`, k[2]], [r.reason, 'inv-muted pf-wrap'], [fmtDate(r.since)],
        [r.price === null || r.price === undefined ? '—' : `$${Number(r.price).toFixed(2)}`], [r.rsi === null || r.rsi === undefined ? '—' : String(r.rsi)], [pc(r.vs_ma200)], [pc(r.upside)]]);
      tr.setAttribute('data-key', encodeURIComponent(r.id));
    });
  });
})();
