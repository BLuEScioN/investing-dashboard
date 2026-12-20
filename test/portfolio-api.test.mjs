// Checks the holdings endpoint: it refuses requests without a valid Access token,
// validates what it stores, and never overwrites a newer copy. Part of `npm test`.
import assert from 'node:assert/strict';
import { onRequest, clean } from '../functions/api/portfolio.js';

const DOMAIN = 'team.cloudflareaccess.com', AUD = 'aud123';
const b64 = (buf) => Buffer.from(buf).toString('base64url');
const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
globalThis.fetch = async (url) => { assert.equal(String(url), `https://${DOMAIN}/cdn-cgi/access/certs`); return new Response(JSON.stringify({ keys: [jwk] })); };
const token = async (claims, key = pair.privateKey, alg = 'RS256') => {
  const head = b64(JSON.stringify({ alg, kid: 'k1' })), body = b64(JSON.stringify(claims));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64(sig)}`;
};
const now = Math.floor(Date.now() / 1000);
const good = await token({ iss: `https://${DOMAIN}`, aud: [AUD], exp: now + 600, nbf: now - 10 });

const store = new Map();
const kv = { get: async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), put: async (k, v) => { store.set(k, v); } };
const env = { PORTFOLIO: kv, ACCESS_TEAM_DOMAIN: DOMAIN, ACCESS_AUD: AUD };
const call = (method, { jwt = good, body, e = env } = {}) => onRequest({ env: e, request: new Request('https://x/api/portfolio', { method, headers: jwt ? { 'cf-access-jwt-assertion': jwt } : {}, body: body === undefined ? undefined : JSON.stringify(body) }) });

// Not set up: 503, whatever the token.
assert.equal((await call('GET', { e: { ...env, ACCESS_AUD: '' } })).status, 503);
assert.equal((await call('GET', { e: { ...env, PORTFOLIO: undefined } })).status, 503);
// Bad tokens: 403.
for (const jwt of [null, 'a.b.c', await token({ iss: `https://${DOMAIN}`, aud: [AUD], exp: now - 5 }), await token({ iss: `https://${DOMAIN}`, aud: ['other'], exp: now + 600 }),
  await token({ iss: 'https://evil.cloudflareaccess.com', aud: [AUD], exp: now + 600 }), await token({ iss: `https://${DOMAIN}`, aud: [AUD], exp: now + 600 }, other.privateKey),
  `${good.split('.')[0]}.${b64(JSON.stringify({ iss: `https://${DOMAIN}`, aud: [AUD], exp: now + 9999 }))}.${good.split('.')[2]}`]) {
  assert.equal((await call('GET', { jwt })).status, 403);
  assert.equal((await call('PUT', { jwt, body: { base: 0, holdings: {} } })).status, 403);
}
assert.equal(store.size, 0);

// Empty to start, then save and read back.
assert.deepEqual(await (await call('GET')).json(), { v: 1, updated: 0, holdings: {}, cash: null });
const lot = { ticker: 'nvda', shares: 3, cost: 120.5, bought: '2026-01-05', account: 'taxable', extra: 'dropped' };
const saved = await (await call('PUT', { body: { base: 0, holdings: { abc1: lot }, cash: { amount: 500 } } })).json();
assert.ok(saved.ok && saved.updated > 0);
const got = await (await call('GET')).json();
assert.deepEqual(got.holdings, { abc1: { ticker: 'NVDA', shares: 3, cost: 120.5, bought: '2026-01-05', account: 'taxable' } });
assert.deepEqual(got.cash, { amount: 500 });
// A stale device can't overwrite: it gets the newer copy back.
const stale = await call('PUT', { body: { base: 0, holdings: {} } });
assert.equal(stale.status, 409); assert.equal((await stale.json()).current.updated, saved.updated);
assert.equal((await call('PUT', { body: { base: saved.updated, holdings: {} } })).status, 200);
// Junk is refused.
assert.equal(clean({ holdings: { a: { ticker: 'BAD TICKER!', shares: 1, cost: 1 } } }), null);
assert.equal(clean({ holdings: { a: { ticker: 'OK', shares: -1, cost: 1 } } }), null);
assert.equal(clean({ holdings: { 'a/b': { ticker: 'OK', shares: 1, cost: 1 } } }), null);
assert.equal((await call('PUT', { body: { base: 0, holdings: { a: { ticker: '<script>', shares: 1, cost: 1 } } } })).status, 400);
assert.equal((await call('POST', { body: {} })).status, 405);
console.log('portfolio API tests passed');
