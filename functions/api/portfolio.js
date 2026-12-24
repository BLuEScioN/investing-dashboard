// Holdings storage: GET and PUT /api/portfolio.
//
// One JSON document per site, kept in a Workers KV namespace bound as PORTFOLIO.
// Every request must carry a valid Cloudflare Access token for this site's Access
// application, so the data is readable only after the owner's Access login, even if
// the Access lock on the site were removed by mistake. Until the two Access settings
// below and the KV binding exist, the endpoint answers 503 and the page keeps holdings
// in the browser.
//
// Settings (wrangler.toml [vars]): ACCESS_TEAM_DOMAIN (e.g. myteam.cloudflareaccess.com)
// and ACCESS_AUD (the Access application's audience tag).

const KEY = 'portfolio';
const MAX_BYTES = 200_000, MAX_LOTS = 1000;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

let certCache = { at: 0, domain: '', keys: [] };
async function accessKeys(domain) {
  if (certCache.domain === domain && Date.now() - certCache.at < 3_600_000 && certCache.keys.length) return certCache.keys;
  const res = await fetch(`https://${domain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('certs');
  const { keys } = await res.json();
  certCache = { at: Date.now(), domain, keys: keys || [] };
  return certCache.keys;
}

// Checks the Access token: signature (RS256), issuer, audience and time window.
export async function verifyAccess(token, domain, aud, now = Date.now() / 1000) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return false;
  let header, claims;
  try { header = JSON.parse(new TextDecoder().decode(b64url(parts[0]))); claims = JSON.parse(new TextDecoder().decode(b64url(parts[1]))); } catch { return false; }
  if (header.alg !== 'RS256') return false;
  if (claims.iss !== `https://${domain}`) return false;
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!auds.includes(aud)) return false;
  if (typeof claims.exp !== 'number' || claims.exp <= now) return false;
  if (typeof claims.nbf === 'number' && claims.nbf > now + 60) return false;
  const jwk = (await accessKeys(domain)).find((k) => k.kid === header.kid);
  if (!jwk) return false;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
}

// Keeps only the fields the dashboard uses, with sane types and sizes.
export function clean(input) {
  const out = { holdings: {}, cash: null };
  const lots = input && typeof input.holdings === 'object' && input.holdings ? Object.entries(input.holdings) : [];
  if (lots.length > MAX_LOTS) return null;
  for (const [id, h] of lots) {
    if (!/^[a-z0-9]{1,24}$/i.test(id) || !h || typeof h !== 'object') return null;
    const ticker = String(h.ticker || '').toUpperCase(), shares = Number(h.shares), cost = Number(h.cost);
    const bought = String(h.bought || ''), account = String(h.account || 'taxable');
    if (!/^[A-Z0-9.]{1,12}$/.test(ticker) || !(shares > 0) || !(cost >= 0) || !Number.isFinite(shares) || !Number.isFinite(cost)) return null;
    if (bought && !/^\d{4}-\d{2}-\d{2}$/.test(bought)) return null;
    if (!/^[a-z0-9_-]{1,20}$/i.test(account)) return null;
    out.holdings[id] = { ticker, shares, cost, bought, account };
  }
  if (input && input.cash && Number.isFinite(Number(input.cash.amount)) && Number(input.cash.amount) >= 0) out.cash = { amount: Number(input.cash.amount) };
  return out;
}

export async function onRequest({ request, env }) {
  if (!env.PORTFOLIO || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return json({ error: 'not_configured' }, 503);
  let ok = false;
  try { ok = await verifyAccess(request.headers.get('cf-access-jwt-assertion'), env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD); } catch { ok = false; }
  if (!ok) return json({ error: 'forbidden' }, 403);

  const stored = (await env.PORTFOLIO.get(KEY, 'json')) || { v: 1, updated: 0, holdings: {}, cash: null };
  if (request.method === 'GET') return json(stored);
  if (request.method !== 'PUT') return json({ error: 'method' }, 405);

  const text = await request.text();
  if (text.length > MAX_BYTES) return json({ error: 'too_large' }, 413);
  let body; try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  const doc = clean(body);
  if (!doc) return json({ error: 'invalid' }, 400);
  // Another device saved since this one last loaded: hand back the newer copy instead of overwriting it.
  if (Number(body.base || 0) !== Number(stored.updated || 0)) return json({ error: 'conflict', current: stored }, 409);
  const next = { v: 1, updated: Date.now(), ...doc };
  await env.PORTFOLIO.put(KEY, JSON.stringify(next));
  return json({ ok: true, updated: next.updated });
}
