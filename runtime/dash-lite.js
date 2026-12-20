// dash-lite: a small stand-in for the dashboard runtime the page was written against.
// It gives the page's scripts the same `dash` API (data, calc, draw, params) and a
// `claude.use('db' | 'user')` shim, backed by static files and this browser's localStorage.
// Holdings and cash are also synced to the site's own storage (/api/portfolio) when that is set up.
(() => {
  const DATA_DIR = 'data/';
  const LS = { params: 'inv:params', holdings: 'inv:holdings', cash: 'inv:cash', sync: 'inv:sync' };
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
      pull();
      let w = window.innerWidth;
      window.addEventListener('resize', () => { if (window.innerWidth !== w) { w = window.innerWidth; schedule(); } });
    },
  };

  // ---------- Sync with the site's holdings storage ----------
  // This browser's copy is always kept, so the page works offline or before sync is set up.
  // state: 'checking' | 'synced' | 'local' (storage not set up) | 'offline' (could not reach it; will retry on next load or save)
  const SYNC_URL = 'api/portfolio';
  let syncState = 'checking';
  const syncInfo = () => readLS(LS.sync, { updated: 0, dirty: false });
  const setSync = (state) => { syncState = state; document.querySelectorAll('[data-sync-status]').forEach((el) => { el.textContent = SYNC_TEXT[state]; }); };
  const SYNC_TEXT = {
    checking: 'Checking where your holdings are saved…',
    synced: 'Holdings and cash are saved to your private storage on this site and follow you across devices.',
    local: 'Holdings and cash are saved in this browser only.',
    offline: 'Holdings and cash are saved in this browser. They could not be synced just now and will sync the next time the page loads.',
  };
  const refreshStore = (kind) => { sources[kind] = { status: 'ok', data: storeRows(kind) }; changed(); };
  const adopt = (remote) => {
    writeLS(LS.holdings, remote.holdings || {});
    if (remote.cash) writeLS(LS.cash, remote.cash); else { try { localStorage.removeItem(LS.cash); } catch { /* ignore */ } }
    writeLS(LS.sync, { updated: remote.updated || 0, dirty: false, ...baseNow() });
    refreshStore('holdings'); refreshStore('cash');
  };
  // What this browser last agreed with the server on, so a clash can be merged instead of losing an edit.
  const baseNow = () => ({ ids: Object.keys(readLS(LS.holdings, {})), cash: readLS(LS.cash, null) });
  const mergeWith = (remote) => {
    const info = syncInfo(), mine = readLS(LS.holdings, {}), base = new Set(info.ids || []), out = { ...(remote.holdings || {}) };
    Object.entries(mine).forEach(([id, lot]) => { if (!base.has(id)) out[id] = lot; }); // lots added here
    base.forEach((id) => { if (!(id in mine)) delete out[id]; }); // lots removed here
    const myCash = readLS(LS.cash, null), cashChanged = JSON.stringify(myCash) !== JSON.stringify(info.cash === undefined ? null : info.cash);
    return { updated: remote.updated, holdings: out, cash: cashChanged ? myCash : remote.cash };
  };
  const hasLocal = () => Object.keys(readLS(LS.holdings, {})).length > 0 || readLS(LS.cash, null) !== null;
  let pushing = Promise.resolve();
  const push = () => { pushing = pushing.then(() => pushNow(false), () => pushNow(false)); return pushing; };
  const pushNow = async (retried) => {
    if (syncState === 'local' || !syncInfo().dirty) return;
    try {
      const res = await fetch(SYNC_URL, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ base: syncInfo().updated, holdings: readLS(LS.holdings, {}), cash: readLS(LS.cash, null) }) });
      if (res.status === 409 && !retried) {
        // Another device saved first: fold this browser's edits into its copy and save once more.
        const current = (await res.json()).current, merged = mergeWith(current);
        adopt(merged); writeLS(LS.sync, { updated: current.updated, dirty: true, ids: Object.keys(current.holdings || {}), cash: current.cash || null });
        return pushNow(true);
      }
      if (!res.ok) { setSync(res.status === 503 || res.status === 404 ? 'local' : 'offline'); return; }
      writeLS(LS.sync, { updated: (await res.json()).updated, dirty: false, ...baseNow() }); setSync('synced');
    } catch { setSync('offline'); }
  };
  const pull = async () => {
    setSync('checking');
    try {
      const res = await fetch(SYNC_URL, { cache: 'no-store' });
      const type = res.headers.get('content-type') || '';
      if (res.status === 404 || res.status === 503 || res.status === 405) { setSync('local'); return; }
      if (!res.ok || !type.includes('json')) { setSync('offline'); return; }
      const remote = await res.json(), info = syncInfo();
      setSync('synced');
      const firstSync = !remote.updated && hasLocal();
      if (firstSync || (info.dirty && info.updated === remote.updated)) { writeLS(LS.sync, { ...info, updated: remote.updated || 0, dirty: true }); await push(); return; }
      if (remote.updated && !info.updated && info.dirty) {
        // This browser has never synced but already holds lots: keep both sets (lot ids are random, so they can't clash).
        const mine = readLS(LS.holdings, {}), cash = remote.cash || readLS(LS.cash, null);
        adopt({ updated: remote.updated, holdings: { ...mine, ...(remote.holdings || {}) }, cash });
        writeLS(LS.sync, { updated: remote.updated, dirty: true, ids: Object.keys(remote.holdings || {}), cash: remote.cash || null }); await push(); return;
      }
      if (info.dirty) { await push(); return; } // unsynced edits here and a newer copy there: the save merges them
      if (remote.updated && remote.updated !== info.updated) adopt(remote); // newer copy from another device wins
    } catch { setSync('offline'); }
  };
  const touched = () => { writeLS(LS.sync, { ...syncInfo(), dirty: true }); push(); };

  // Saved rows: the page writes holdings and cash through claude.use('db'); keep them in this browser and sync.
  const doc = (path) => {
    const h = path.match(/portfolio\/holdings\/([^/]+)$/);
    const isCash = /\/cash$/.test(path);
    const refresh = (kind) => { refreshStore(kind); touched(); };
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
