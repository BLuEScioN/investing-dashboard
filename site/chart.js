// Full chart view: click a ticker in the scorecard, model portfolio or holdings table
// to open TradingView's Advanced Chart widget for it. The widget is display-only and
// loads from TradingView's servers; it is created only when a chart is opened.
(() => {
  const TABLES = 'table[data-source="metrics"], table[data-source="model"], table[data-source="positions"], table[data-source="alerts"]';
  const WIDGET_SRC = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
  let dlg = null;

  const build = () => {
    dlg = document.createElement('dialog');
    dlg.className = 'inv-chartdlg';
    dlg.setAttribute('aria-label', 'Full chart');
    const head = document.createElement('div'); head.className = 'inv-chartdlg-head';
    const title = document.createElement('b'); title.id = 'inv-chartdlg-title';
    const note = document.createElement('span'); note.className = 'inv-muted'; note.textContent = 'Chart by TradingView. Stock prices are delayed.';
    const link = document.createElement('a'); link.target = '_blank'; link.rel = 'noopener'; link.className = 'inv-muted'; link.textContent = 'Open on TradingView';
    const close = document.createElement('button'); close.type = 'button'; close.className = 'inv-pill'; close.textContent = 'Close';
    close.addEventListener('click', () => dlg.close());
    head.append(title, note, link, close);
    const body = document.createElement('div'); body.className = 'inv-chartdlg-body';
    dlg.append(head, body);
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => body.replaceChildren()); // stop the widget when closed
    document.body.appendChild(dlg);
  };

  window.invOpenChart = (ticker) => {
    const t = String(ticker || '').toUpperCase().trim();
    if (!/^[A-Z0-9.\-]{1,12}$/.test(t)) return;
    if (!dlg) build();
    dlg.querySelector('#inv-chartdlg-title').textContent = t;
    dlg.querySelector('a').href = `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(t)}`;
    const body = dlg.querySelector('.inv-chartdlg-body');
    body.replaceChildren();
    const box = document.createElement('div'); box.className = 'tradingview-widget-container'; box.style.height = '100%'; box.style.width = '100%';
    const inner = document.createElement('div'); inner.className = 'tradingview-widget-container__widget'; inner.style.height = '100%'; inner.style.width = '100%';
    const s = document.createElement('script'); s.type = 'text/javascript'; s.async = true; s.src = WIDGET_SRC;
    s.textContent = JSON.stringify({
      autosize: true, symbol: t, interval: 'D', timezone: 'America/Chicago',
      theme: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
      style: '1', locale: 'en', allow_symbol_change: true, hide_side_toolbar: false, calendar: false,
      studies: ['STD;SMA'], support_host: 'https://www.tradingview.com',
    });
    s.addEventListener('error', () => { const p = document.createElement('p'); p.className = 'inv-muted'; p.style.padding = '16px'; p.textContent = 'The TradingView chart could not load. Use the link above to open it on TradingView.'; body.replaceChildren(p); });
    box.append(inner, s); body.appendChild(box);
    if (!dlg.open) dlg.showModal();
  };

  const cellOf = (el) => { const td = el.closest && el.closest('td'); return td && td.cellIndex === 0 && td.closest(TABLES) && td.closest('tbody') ? td : null; };
  document.addEventListener('click', (ev) => { const td = cellOf(ev.target); if (td && td.colSpan === 1) window.invOpenChart(td.textContent); });
  document.addEventListener('keydown', (ev) => { if (ev.key !== 'Enter' && ev.key !== ' ') return; const td = cellOf(ev.target); if (td && td === ev.target) { ev.preventDefault(); window.invOpenChart(td.textContent); } });
  // Make ticker cells reachable by keyboard as tables redraw.
  const mark = () => document.querySelectorAll(TABLES).forEach((tb) => tb.querySelectorAll('tbody td:first-child').forEach((td) => { if (td.colSpan === 1 && !td.hasAttribute('tabindex')) { td.tabIndex = 0; td.setAttribute('role', 'button'); td.title = 'Open full chart'; } }));
  new MutationObserver(mark).observe(document.getElementById('dash-root') || document.body, { childList: true, subtree: true });
  mark();
})();
