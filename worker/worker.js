/* My promises: Web Push relay and shared mailbox (Cloudflare Worker, free plan).
 *
 *   GET  /health  -> {ok, configured, mailbox}
 *   POST /send    -> {subscription:{endpoint,keys:{p256dh,auth}}, title, body, url, tag}
 *   POST /sync    -> {box, dev, since, items:[{id, data}]}  => {ok, items:[{seq, id, data}], cursor, more}
 *   POST /sync/leave -> {box, dev}
 *   cron (daily)  -> deletes mailbox rows older than 30 days
 *
 * Secrets (never in git): VAPID_PRIVATE_KEY, VAPID_PUBLIC_KEY, VAPID_SUBJECT (mailto:...), APP_KEY
 * Optional: APP_KEYS (comma-separated extra keys, for rotation), ALLOWED_ORIGIN
 * D1 binding: DB (tables in schema.sql; only needed for /sync)
 *
 * The mailbox: each phone (`dev`) stores its own latest copy of each promise under `id`, and collects what every other
 * phone in the same `box` stored after `since`. `data` is AES-GCM ciphertext made on the phone; `box` and `id` are hashes.
 * The key never comes here, so the database holds nothing readable.
 *
 * Implements RFC 8030 (Web Push), RFC 8292 (VAPID, ES256 JWT) and RFC 8291 (aes128gcm payload encryption)
 * with WebCrypto only. /send stores nothing. Nothing is logged. */

const DEFAULT_ORIGIN = 'https://aravind-0916.github.io';
const MAX_BODY = 8 * 1024;          // request body cap
const MAX_PLAINTEXT = 3500;         // push services cap the encrypted body at 4096 bytes (86 header + 16 tag + padding byte)
const PUSH_HOSTS = [/(^|\.)push\.apple\.com$/, /(^|\.)web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

const enc = new TextEncoder();
const b64uToBytes = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); s += '='.repeat((4 - (s.length % 4)) % 4); return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
const bytesToB64u = (b) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const concat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

/* RFC 8291 §3: encrypt `plaintext` for a subscription (p256dh = receiver public key, auth = 16-byte secret).
 * `opts.salt` / `opts.ephemeral` exist only so tests can reproduce the RFC's example vector. */
export async function encryptPayload(plaintext, p256dh, auth, opts = {}) {
  const uaPub = b64uToBytes(p256dh), authSecret = b64uToBytes(auth);
  if (uaPub.length !== 65 || uaPub[0] !== 4) throw new Error('bad p256dh');
  if (authSecret.length !== 16) throw new Error('bad auth');
  const salt = opts.salt || crypto.getRandomValues(new Uint8Array(16));
  const eph = opts.ephemeral || (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']));
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const data = concat(typeof plaintext === 'string' ? enc.encode(plaintext) : plaintext, new Uint8Array([2])); // 0x02 = last record delimiter
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, data));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // record size 4096
  return concat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}

/* RFC 8292: ES256 JWT. WebCrypto ECDSA already returns the raw r||s form JWT wants. */
export async function vapidAuth(endpoint, env, now = Date.now()) {
  const pub = b64uToBytes(env.VAPID_PUBLIC_KEY);
  const jwk = { kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE_KEY, x: bytesToB64u(pub.slice(1, 33)), y: bytesToB64u(pub.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = bytesToB64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToB64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${bytesToB64u(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
}

const json = (obj, status, cors) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...cors } });
const safeEq = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };

const appKeys = (env) => [env.APP_KEY, ...String(env.APP_KEYS || '').split(',')].map((k) => String(k || '').trim()).filter(Boolean);
const keyOk = (env, given) => appKeys(env).reduce((ok, k) => safeEq(given, k) || ok, false);
const hasVapid = (env) => !!(env.VAPID_PRIVATE_KEY && env.VAPID_PUBLIC_KEY && env.VAPID_SUBJECT);

/* Best-effort per-IP limit, held in memory by one isolate (no KV writes, resets when the isolate is recycled). */
const LIMITS = { '/send': 30, '/sync': 120, '/sync/leave': 20 }; // two phones on one Wi-Fi share an address
const hits = new Map();
export function rateLimited(ip, path, now = Date.now()) {
  if (!ip) return false; // Cloudflare always sets cf-connecting-ip
  const k = path + ' ' + ip;
  let h = hits.get(k);
  if (!h || now - h.t >= 60000) { if (hits.size > 5000) hits.clear(); h = { t: now, n: 0 }; hits.set(k, h); }
  return ++h.n > LIMITS[path];
}

/* returns {sub} with only the fields we use, or {error} */
function checkSub(sub) {
  let endpoint;
  try { endpoint = new URL(sub.endpoint); } catch { return { error: 'bad subscription' }; }
  if (endpoint.protocol !== 'https:' || !PUSH_HOSTS.some((r) => r.test(endpoint.hostname))) return { error: 'endpoint not allowed' };
  const k = sub.keys;
  if (!k || typeof k.p256dh !== 'string' || typeof k.auth !== 'string') return { error: 'bad subscription keys' };
  return { sub: { endpoint: endpoint.href, keys: { p256dh: k.p256dh, auth: k.auth } } };
}

/* encrypt + sign + POST one message to the push service */
async function deliver(env, sub, payload, ttl = 86400) {
  let body, auth;
  try { body = await encryptPayload(payload, sub.keys.p256dh, sub.keys.auth); auth = await vapidAuth(sub.endpoint, env); }
  catch (e) { return { error: 'bad subscription keys', code: 400 }; }
  let res;
  try {
    res = await fetch(sub.endpoint, { method: 'POST', headers: { authorization: auth, 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(ttl), urgency: 'high' }, body });
  } catch (e) { return { error: 'push service unreachable', code: 502 }; }
  return { status: res.status, ok: res.status >= 200 && res.status < 300, gone: res.status === 404 || res.status === 410 };
}

/* ---------- mailbox (D1) ---------- */
const MAX_SYNC = 96 * 1024, MAX_ITEMS = 50, MAX_DATA = 8000, MAX_ROWS = 4000, PAGE = 100;
export const KEEP_MS = 30 * 864e5;
const HEX = /^[0-9a-f]{16,64}$/, DATA = /^[A-Za-z0-9_-]+$/;

async function syncRoute(path, msg, env, reply, now = Date.now()) {
  if (!env.DB) return reply({ ok: false, error: 'mailbox not set up' }, 501);
  if (!msg || !HEX.test(msg.box) || msg.box.length !== 64 || !HEX.test(msg.dev)) return reply({ ok: false, error: 'bad request' }, 400);
  const { box, dev } = msg;
  if (path === '/sync/leave') {
    await env.DB.prepare('DELETE FROM mailbox WHERE box = ? AND dev = ?').bind(box, dev).run();
    return reply({ ok: true });
  }
  const items = msg.items === undefined ? [] : msg.items, since = msg.since === undefined ? 0 : msg.since;
  if (!Array.isArray(items) || items.length > MAX_ITEMS || !Number.isSafeInteger(since) || since < 0) return reply({ ok: false, error: 'bad request' }, 400);
  for (const i of items) if (!i || !HEX.test(i.id) || typeof i.data !== 'string' || i.data.length > MAX_DATA || !DATA.test(i.data)) return reply({ ok: false, error: 'bad item' }, 400);
  if (items.length) {
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM mailbox WHERE box = ?').bind(box).first();
    if (n + items.length > MAX_ROWS) return reply({ ok: false, error: 'mailbox full' }, 507);
    // REPLACE gives the row a new, higher seq (AUTOINCREMENT), so the other phone sees it as news
    const put = env.DB.prepare('INSERT OR REPLACE INTO mailbox (box, dev, id, data, at) VALUES (?, ?, ?, ?, ?)');
    await env.DB.batch(items.map((i) => put.bind(box, dev, i.id, i.data, now)));
  }
  const { results } = await env.DB.prepare('SELECT seq, id, data FROM mailbox WHERE box = ? AND seq > ? AND dev <> ? ORDER BY seq LIMIT ?').bind(box, since, dev, PAGE).all();
  return reply({ ok: true, items: results, cursor: results.length ? results[results.length - 1].seq : since, more: results.length === PAGE });
}
export const purge = (env, now = Date.now()) => (env.DB ? env.DB.prepare('DELETE FROM mailbox WHERE at < ?').bind(now - KEEP_MS).run() : Promise.resolve());

export default {
  async fetch(request, env) {
    const origin = env.ALLOWED_ORIGIN || DEFAULT_ORIGIN;
    const cors = { 'access-control-allow-origin': origin, 'vary': 'origin', 'access-control-allow-methods': 'POST, GET, OPTIONS', 'access-control-allow-headers': 'content-type, x-app-key', 'access-control-max-age': '86400' };
    const url = new URL(request.url), path = url.pathname;
    const reply = (obj, status = 200) => json(obj, status, cors);
    if (request.method === 'OPTIONS') return new Response(null, { status: request.headers.get('origin') === origin ? 204 : 403, headers: cors });
    if (path === '/health' && request.method === 'GET') return reply({ ok: true, configured: hasVapid(env) && appKeys(env).length > 0, mailbox: !!env.DB });
    if (!Object.prototype.hasOwnProperty.call(LIMITS, path) || request.method !== 'POST') return reply({ ok: false, error: 'not found' }, 404);

    const reqOrigin = request.headers.get('origin');
    if (reqOrigin && reqOrigin !== origin) return reply({ ok: false, error: 'origin not allowed' }, 403);
    if (rateLimited(request.headers.get('cf-connecting-ip'), path)) return json({ ok: false, error: 'too many requests' }, 429, { ...cors, 'retry-after': '60' });
    if (!keyOk(env, request.headers.get('x-app-key') || '')) return reply({ ok: false, error: 'bad key' }, 401);
    if (!hasVapid(env)) return reply({ ok: false, error: 'worker not configured' }, 500);

    const raw = await request.text();
    if (raw.length > (path === '/sync' ? MAX_SYNC : MAX_BODY)) return reply({ ok: false, error: 'body too large' }, 413);
    let msg; try { msg = JSON.parse(raw); } catch { return reply({ ok: false, error: 'bad json' }, 400); }

    if (path !== '/send') {
      try { return await syncRoute(path, msg, env, reply); }
      catch (e) { return reply({ ok: false, error: 'storage unavailable' }, 503); } // e.g. the daily free-plan quota
    }
    const c = checkSub(msg && msg.subscription);
    if (c.error) return reply({ ok: false, error: c.error }, 400);
    const payload = JSON.stringify({ title: String(msg.title || 'My promises').slice(0, 120), body: String(msg.body || '').slice(0, 300), url: String(msg.url || ''), tag: String(msg.tag || 'mp').slice(0, 80) });
    if (enc.encode(payload).length > MAX_PLAINTEXT) return reply({ ok: false, error: 'payload too large' }, 413);
    const r = await deliver(env, c.sub, payload);
    if (r.error) return reply({ ok: false, error: r.error }, r.code);
    return reply({ ok: r.ok, status: r.status, gone: r.gone });
  },
  async scheduled(event, env) { await purge(env, event.scheduledTime); },
};
