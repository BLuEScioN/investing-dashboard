// dash-lite: a small stand-in for the dashboard runtime the page was written against.
// It gives the page's scripts the same `dash` API (data, calc, draw, params) and a
// `claude.use('db' | 'user')` shim, backed by static files and this browser's localStorage.
(() => {
  const DATA_DIR = 'data/';
  const LS = { params: 'inv:params', holdings: 'inv:holdings', cash: 'inv:cash' };
  const manifest = window.__DASH_DATASETS || {};
  const defaults = window.__DASH_PARAMS || {};

  const sources = {}; // id -> {status, data, columns, message}
  const calcs = {}; // id -> {inputs, fn, title, description}
  let gen = 0;
  const calcCache = {}; // id -> {gen, result}
  const draws = new Map(); // name -> fn
  const listeners = [];
  let started = false, pending = false;

  const readLS = (k, fallback) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } };
  const writeLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

  const storeRows = (kind) => {
    if (kind === 'holdings') return Object.entries(readLS(LS.holdings, {})).map(([id, doc]) => ({ id, ...doc }));
    if (kind === 'cash') { const c = readLS(LS.cash, null); return c ? [c] : []; }
    return [];
  };

  const changed = () => { gen += 1; schedule(); };
  const schedule = () => {
    if (!started || pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; renderAll(); });
  };

  const csvRows = (text) => {
    const rows = d3.csvParse(text);
    const cols = rows.columns;
    const out = rows.map((r) => { const o = {}; cols.forEach((c) => { o[c] = r[c] === '' ? null : r[c]; }); return o; });
    out.columns = cols;
    return out;
  };

  const load = async (id) => {
    const m = manifest[id];
    if (!m) { sources[id] = { status: 'missing', data: [] }; return; }
    if (m.store) { sources[id] = { status: 'ok', data: storeRows(m.store) }; return; }
    sources[id] = { status: 'loading', data: [] };
    try {
      const res = await fetch(DATA_DIR + m.file, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`${m.file}: HTTP ${res.status}`);
      if (m.format === 'csv') {
        const rows = csvRows(await res.text());
        sources[id] = { status: 'ok', data: rows, columns: rows.columns };
      } else {
        const j = await res.json();
        const rows = Array.isArray(j) ? j : (j && Array.isArray(j.rows) ? j.rows : j);
        sources[id] = { status: 'ok', data: rows, meta: j && j.meta, columns: Array.isArray(rows) && rows[0] ? Object.keys(rows[0]) : [] };
      }
    } catch (e) {
      sources[id] = { status: 'error', data: [], message: String(e && e.message || e) };
      console.error('[dash-lite]', id, e);
    }
    changed();
  };

  const data = (id) => {
    if (calcs[id]) return calcData(id);
    if (!sources[id]) { load(id); }
    const s = sources[id];
    return { status: s.status, data: s.data, columns: s.columns || [], message: s.message, meta: s.meta, refreshing: false, truncated: false };
  };

  const calcData = (id) => {
    const c = calcs[id];
    const cached = calcCache[id];
    if (cached && cached.gen === gen) return cached.result;
    const ins = c.inputs.map((i) => data(i));
    let result;
    const bad = ins.find((d) => d.status !== 'ok');
    if (bad) {
      result = { status: bad.status === 'missing' ? 'error' : bad.status, data: null, message: bad.message };
    } else {
      try {
        const v = c.fn(...ins.map((d) => d.data));
        result = { status: 'ok', data: v, columns: Array.isArray(v) && v[0] && typeof v[0] === 'object' ? Object.keys(v[0]) : [] };
      } catch (e) {
        console.error('[dash-lite] calc', id, e);
        result = { status: 'error', data: null, message: String(e && e.message || e) };
      }
    }
    calcCache[id] = { gen, result };
    return result;
  };

  const runDraw = (name, fn) => {
    document.querySelectorAll(`[data-draw="${CSS.escape(name)}"]`).forEach((el) => {
      try { fn(el); } catch (e) { console.error('[dash-lite] draw', name, e); }
    });
  };
  const renderAll = () => {
    draws.forEach((fn, name) => runDraw(name, fn));
    listeners.forEach((fn) => { try { fn(); } catch (e) { console.error('[dash-lite] onData', e); } });
  };

  const params = () => ({ ...defaults, ...readLS(LS.params, {}) });

  window.dash = {
    data,
    calc: (id, spec) => { calcs[id] = { inputs: spec.inputs || [], fn: spec.fn, title: spec.title, description: spec.description }; },
    loader: () => {},
    draw: (name, fn) => {
      if (fn) { draws.set(name, fn); if (started) runDraw(name, fn); return; }
      const f = draws.get(name); if (f) runDraw(name, f);
    },
    onData: (fn) => { listeners.push(fn); if (started) fn(); },
    refresh: (id) => { if (manifest[id]) load(id); },
    params,
    setParams: (p) => { writeLS(LS.params, { ...readLS(LS.params, {}), ...p }); changed(); },
    resetParams: () => { writeLS(LS.params, {}); changed(); },
    setLink: (name) => { try { history.replaceState(null, '', `#${name}`); } catch { /* ignore */ } },
    colors: ['#2f6fd6', '#d9822b', '#3c9a5f', '#8e5bc4', '#c94f4f', '#2a9d9a', '#b58900', '#6c71c4'],
    _start: () => {
      started = true;
      Object.keys(manifest).forEach((id) => { if (!sources[id]) load(id); });
      renderAll();
      let w = window.innerWidth;
      window.addEventListener('resize', () => { if (window.innerWidth !== w) { w = window.innerWidth; schedule(); } });
    },
  };

  // Saved rows: the page writes holdings and cash through claude.use('db'); keep them in this browser.
  const doc = (path) => {
    const h = path.match(/portfolio\/holdings\/([^/]+)$/);
    const isCash = /\/cash$/.test(path);
    const refresh = (kind) => { sources[kind] = { status: 'ok', data: storeRows(kind) }; changed(); };
    return {
      async set(v) {
        if (h) { const all = readLS(LS.holdings, {}); all[h[1]] = v; writeLS(LS.holdings, all); refresh('holdings'); return; }
        if (isCash) { writeLS(LS.cash, v); refresh('cash'); return; }
        throw new Error('unsupported path');
      },
      async delete() {
        if (h) { const all = readLS(LS.holdings, {}); delete all[h[1]]; writeLS(LS.holdings, all); refresh('holdings'); return; }
        if (isCash) { localStorage.removeItem(LS.cash); refresh('cash'); return; }
      },
    };
  };
  window.claude = window.claude || {
    use: async (name) => {
      if (name === 'db') return { doc };
      if (name === 'user') return { id: async () => 'me' };
      return null;
    },
  };
})();
