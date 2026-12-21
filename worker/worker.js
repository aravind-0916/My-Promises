/* My promises: stateless Web Push relay (Cloudflare Worker, free plan).
 *
 *   GET  /health  -> {ok:true}
 *   POST /send    -> {subscription:{endpoint,keys:{p256dh,auth}}, title, body, url, tag}
 *
 * Secrets (never in git): VAPID_PRIVATE_KEY, VAPID_PUBLIC_KEY, VAPID_SUBJECT (mailto:…), APP_KEY
 * Optional var: ALLOWED_ORIGIN (default https://aravind-0916.github.io)
 *
 * Implements RFC 8030 (Web Push), RFC 8292 (VAPID, ES256 JWT) and RFC 8291 (aes128gcm payload encryption)
 * with WebCrypto only. No payload or subscription is stored or logged. */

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

export default {
  async fetch(request, env) {
    const origin = env.ALLOWED_ORIGIN || DEFAULT_ORIGIN;
    const cors = { 'access-control-allow-origin': origin, 'vary': 'origin', 'access-control-allow-methods': 'POST, GET, OPTIONS', 'access-control-allow-headers': 'content-type, x-app-key', 'access-control-max-age': '86400' };
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: request.headers.get('origin') === origin ? 204 : 403, headers: cors });
    if (url.pathname === '/health' && request.method === 'GET') return json({ ok: true, configured: !!(env.VAPID_PRIVATE_KEY && env.VAPID_PUBLIC_KEY && env.VAPID_SUBJECT && env.APP_KEY) }, 200, cors);
    if (url.pathname !== '/send' || request.method !== 'POST') return json({ ok: false, error: 'not found' }, 404, cors);

    const reqOrigin = request.headers.get('origin');
    if (reqOrigin && reqOrigin !== origin) return json({ ok: false, error: 'origin not allowed' }, 403, cors);
    if (!env.APP_KEY || !safeEq(request.headers.get('x-app-key') || '', env.APP_KEY)) return json({ ok: false, error: 'bad key' }, 401, cors);
    if (!env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY || !env.VAPID_SUBJECT) return json({ ok: false, error: 'worker not configured' }, 500, cors);

    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ ok: false, error: 'body too large' }, 413, cors);
    let msg; try { msg = JSON.parse(raw); } catch { return json({ ok: false, error: 'bad json' }, 400, cors); }
    const sub = msg && msg.subscription;
    let endpoint;
    try { endpoint = new URL(sub.endpoint); } catch { return json({ ok: false, error: 'bad subscription' }, 400, cors); }
    if (endpoint.protocol !== 'https:' || !PUSH_HOSTS.some((r) => r.test(endpoint.hostname))) return json({ ok: false, error: 'endpoint not allowed' }, 400, cors);
    if (!sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string') return json({ ok: false, error: 'bad subscription keys' }, 400, cors);

    const payload = JSON.stringify({ title: String(msg.title || 'My promises').slice(0, 120), body: String(msg.body || '').slice(0, 300), url: String(msg.url || ''), tag: String(msg.tag || 'mp').slice(0, 80) });
    if (enc.encode(payload).length > MAX_PLAINTEXT) return json({ ok: false, error: 'payload too large' }, 413, cors);

    let body, auth;
    try { body = await encryptPayload(payload, sub.keys.p256dh, sub.keys.auth); auth = await vapidAuth(endpoint.href, env); }
    catch (e) { return json({ ok: false, error: 'bad subscription keys' }, 400, cors); }

    let res;
    try {
      res = await fetch(endpoint.href, { method: 'POST', headers: { authorization: auth, 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' }, body });
    } catch (e) { return json({ ok: false, error: 'push service unreachable' }, 502, cors); }
    const gone = res.status === 404 || res.status === 410;
    return json({ ok: res.status >= 200 && res.status < 300, status: res.status, gone }, 200, cors);
  },
};
