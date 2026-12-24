// Small Cloudflare API helpers for the holdings store (a Workers KV namespace).
// Used by the deploy workflow (to bind the namespace to the site) and by the nightly
// portfolio alerts (to read holdings). Needs CLOUDFLARE_API_TOKEN with
// "Workers KV Storage: Edit" and CLOUDFLARE_ACCOUNT_ID.
//
// `node scripts/cloudflare.mjs bind` finds or creates the namespace and appends its
// binding to wrangler.toml. It exits 0 without changes if the token can't do that,
// so a deploy still goes out (holdings then stay in the browser).

import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NAMESPACE = 'investing-dashboard-portfolio';
const API = 'https://api.cloudflare.com/client/v4';

export function client({ token = process.env.CLOUDFLARE_API_TOKEN, account = process.env.CLOUDFLARE_ACCOUNT_ID } = {}) {
  if (!token || !account) return null;
  const base = `${API}/accounts/${account}/storage/kv/namespaces`;
  const call = (url, init = {}) => fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers || {}) } });
  const api = {
    // Returns the namespace id, or null if the token isn't allowed to see or make it.
    async namespaceId({ create = false } = {}) {
      for (let page = 1; page <= 10; page++) {
        const res = await call(`${base}?per_page=100&page=${page}`);
        if (!res.ok) return null;
        const j = await res.json();
        const hit = (j.result || []).find((n) => n.title === NAMESPACE);
        if (hit) return hit.id;
        if ((j.result || []).length < 100) break;
      }
      if (!create) return null;
      const res = await call(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: NAMESPACE }) });
      if (!res.ok) return null;
      return (await res.json()).result.id;
    },
    async get(ns, key) {
      const res = await call(`${base}/${ns}/values/${encodeURIComponent(key)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`KV read failed: HTTP ${res.status}`);
      return res.json();
    },
    async put(ns, key, value) {
      const res = await call(`${base}/${ns}/values/${encodeURIComponent(key)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
      if (!res.ok) throw new Error(`KV write failed: HTTP ${res.status}`);
    },
  };
  return api;
}

async function bind() {
  const toml = join(dirname(fileURLToPath(import.meta.url)), '..', 'wrangler.toml');
  const cf = client();
  const id = cf ? await cf.namespaceId({ create: true }) : null;
  if (!id) { console.log('::notice::Holdings storage is not set up (the Cloudflare token lacks "Workers KV Storage: Edit"), so holdings stay in the browser.'); return; }
  if (!readFileSync(toml, 'utf8').includes('[[kv_namespaces]]')) appendFileSync(toml, `\n[[kv_namespaces]]\nbinding = "PORTFOLIO"\nid = "${id}"\n`);
  console.log('Holdings storage is bound to the site.');
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === 'bind') bind().catch((e) => { console.log(`::warning::Could not set up holdings storage: ${e.message}`); });
