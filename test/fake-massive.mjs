// Replaces fetch with a fake Massive API: a random walk per ticker on weekdays; FRED returns a small CSV.
const seed = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const days = (from, to) => { const out = []; for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) { const w = d.getUTCDay(); if (w && w !== 6) out.push(new Date(d)); } return out; };
const walk = (t, ds) => { let x = 50 + (seed(t) % 400), r = seed(t); return ds.map((d) => { r = (r * 1103515245 + 12345) >>> 0; x *= 1 + ((r % 1000) / 1000 - 0.5) * 0.06; return { t: d.getTime(), c: Math.round(x * 100) / 100 }; }); };
globalThis.fetch = async (url) => {
  const u = new URL(url);
  const json = (b) => ({ ok: true, status: 200, json: async () => b, text: async () => JSON.stringify(b) });
  if (u.hostname === 'fred.stlouisfed.org') return { ok: true, status: 200, text: async () => 'observation_date,BAMLH0A0HYM2\n2026-12-01,3.5\n2026-12-02,3.4\n2026-12-03,3.45\n2026-12-04,3.3\n2026-12-05,3.31\n2026-12-08,3.2\n' };
  const m = u.pathname.match(/\/v2\/aggs\/ticker\/([^/]+)\/range\/1\/day\/([\d-]+)\/([\d-]+)/);
  if (m) { if (m[1] === 'ANT') return json({ results: [] }); return json({ results: walk(decodeURIComponent(m[1]), days(m[2], m[3])) }); }
  const g = u.pathname.match(/\/v2\/aggs\/grouped\/locale\/us\/market\/stocks\/([\d-]+)/);
  if (g) { if (g[1] > (process.env.FAKE_PUBLISHED || '9999')) return { ok: false, status: 403, json: async () => ({}) };
    globalThis.__grouped = (globalThis.__grouped || 0) + 1;
    return json({ results: ['NVDA', 'SPY', 'TLT', 'AAPL'].map((T) => ({ T, c: 123.45 })) }); }
  return { ok: false, status: 404, json: async () => ({}) };
};
