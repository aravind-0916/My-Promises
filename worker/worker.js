/* My promises: Web Push relay (Cloudflare Worker, free plan).
 *
 *   GET  /health        -> {ok, configured, reminders}
 *   POST /send          -> {subscription:{endpoint,keys:{p256dh,auth}}, title, body, url, tag}
 *   POST /couple        -> {couple, who:'a'|'b', subscription, prefs:{daily,time,anniv,since}}  => {ok, partner}
 *   POST /couple/leave  -> {couple, who}
 *   cron (every 5 min)  -> "Today's promise" at each phone's IST time, and the anniversary
 *
 * Secrets (never in git): VAPID_PRIVATE_KEY, VAPID_PUBLIC_KEY, VAPID_SUBJECT (mailto:...), APP_KEY
 * Optional: APP_KEYS (comma-separated extra keys, for rotation), ALLOWED_ORIGIN, APP_URL (opened by reminders)
 * KV binding: COUPLES (only needed for /couple and reminders)
 *
 * Implements RFC 8030 (Web Push), RFC 8292 (VAPID, ES256 JWT) and RFC 8291 (aes128gcm payload encryption)
 * with WebCrypto only. /send stores nothing. KV holds push subscriptions and reminder settings only:
 * no promise text, no names. Nothing is logged. */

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
const LIMITS = { '/send': 30, '/couple': 20, '/couple/leave': 20 };
const hits = new Map();
export function rateLimited(ip, path, now = Date.now()) {
  if (!ip) return false; // Cloudflare always sets cf-connecting-ip
  const k = path.split('/')[1] + ' ' + ip;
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

/* ---------- couples (KV) ---------- */
const COUPLE_ID = /^[A-Za-z0-9_-]{22,64}$/;
const key = (couple) => 'c:' + couple;
const cleanPrefs = (v) => ((p) => ({
  daily: p.daily === true,
  time: /^([01]\d|2[0-3]):[0-5]\d$/.test(p.time) ? p.time : '08:00',
  anniv: p.anniv === true,
  since: /^\d{4}-\d{2}-\d{2}$/.test(p.since) ? p.since : '',
}))(v && typeof v === 'object' ? v : {});
/* the schedule is copied into KV metadata so the cron can find who is due from list() alone */
const metaOf = (rec) => { const m = {}; for (const w of ['a', 'b']) if (rec[w]) { const p = rec[w].p; if (p.daily || p.anniv) m[w] = [p.daily ? 1 : 0, p.time, p.anniv ? 1 : 0, p.since]; } return m; };
async function writeCouple(env, couple, rec) {
  if (!rec.a && !rec.b) return env.COUPLES.delete(key(couple));
  return env.COUPLES.put(key(couple), JSON.stringify(rec), { metadata: metaOf(rec) });
}
const readCouple = async (env, couple) => (await env.COUPLES.get(key(couple), 'json')) || {};

async function coupleRoute(path, msg, env, reply) {
  if (!env.COUPLES) return reply({ ok: false, error: 'reminders not set up' }, 501);
  if (!msg || typeof msg.couple !== 'string' || !COUPLE_ID.test(msg.couple) || (msg.who !== 'a' && msg.who !== 'b')) return reply({ ok: false, error: 'bad request' }, 400);
  const { couple, who } = msg, partner = who === 'a' ? 'b' : 'a';
  const rec = await readCouple(env, couple);
  if (path === '/couple/leave') {
    if (rec[who]) { delete rec[who]; await writeCouple(env, couple, rec); }
    return reply({ ok: true });
  }
  const c = checkSub(msg.subscription);
  if (c.error) return reply({ ok: false, error: c.error }, 400);
  if (c.sub.endpoint.length > 1000 || c.sub.keys.p256dh.length > 200 || c.sub.keys.auth.length > 64) return reply({ ok: false, error: 'bad subscription' }, 400);
  const next = { s: c.sub, p: cleanPrefs(msg.prefs) };
  let changed = JSON.stringify(rec[who]) !== JSON.stringify(next);
  rec[who] = next;
  if (rec[partner] && rec[partner].s.endpoint === c.sub.endpoint) { delete rec[partner]; changed = true; } // this phone switched sides
  if (changed) await writeCouple(env, couple, rec); // free plan: KV writes are limited, so only on change
  return reply({ ok: true, partner: rec[partner] ? rec[partner].s : null });
}

/* ---------- reminders (cron) ---------- */
const SLOT = 5 * 60 * 1000, IST = 330 * 60 * 1000;
const slotTime = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m - (m % 5)); };
/* Which messages are due for one phone in the 5-minute slot of `scheduledTime`? Stateless: each slot matches once. */
export function dueNow([daily, time, anniv, since], scheduledTime) {
  const d = new Date(Math.floor(scheduledTime / SLOT) * SLOT + IST); // read with getUTC*: India wall-clock
  const now = d.getUTCHours() * 60 + d.getUTCMinutes();
  const out = [];
  if (daily && now === slotTime(time)) out.push({ kind: 'daily' });
  if (anniv && since && now === slotTime(daily ? time : '09:00')) {
    const [y, m, day] = since.split('-').map(Number);
    const year = d.getUTCFullYear(), leap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;
    const onDay = m === 2 && day === 29 && !leap ? 28 : day;
    if (year > y && d.getUTCMonth() + 1 === m && d.getUTCDate() === onDay) out.push({ kind: 'anniv', years: year - y });
  }
  return out;
}
function reminder(env, due) {
  const url = env.APP_URL || (env.ALLOWED_ORIGIN || DEFAULT_ORIGIN) + '/My-Promises/';
  return JSON.stringify(due.kind === 'daily'
    ? { title: "Today's promise \u2665", body: 'Open your promise book to see it.', url, tag: 'daily' }
    : { title: 'Happy anniversary \u2665', body: `${due.years} year${due.years === 1 ? '' : 's'} together today.`, url, tag: 'anniversary' });
}
export async function runReminders(env, scheduledTime) {
  if (!env.COUPLES || !hasVapid(env)) return;
  let cursor;
  do {
    const page = await env.COUPLES.list({ prefix: 'c:', cursor });
    for (const k of page.keys) {
      const due = [];
      for (const w of ['a', 'b']) if (k.metadata && k.metadata[w]) for (const d of dueNow(k.metadata[w], scheduledTime)) due.push([w, d]);
      if (!due.length) continue;
      try {
        const couple = k.name.slice(2), rec = await readCouple(env, couple), gone = new Set();
        for (const [w, d] of due) {
          if (!rec[w] || gone.has(w)) continue;
          const r = await deliver(env, rec[w].s, reminder(env, d), 12 * 3600);
          if (r.gone) gone.add(w);
        }
        if (gone.size) { for (const w of gone) delete rec[w]; await writeCouple(env, couple, rec); }
      } catch (e) { /* one broken record must not stop the others */ }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
}

export default {
  async fetch(request, env) {
    const origin = env.ALLOWED_ORIGIN || DEFAULT_ORIGIN;
    const cors = { 'access-control-allow-origin': origin, 'vary': 'origin', 'access-control-allow-methods': 'POST, GET, OPTIONS', 'access-control-allow-headers': 'content-type, x-app-key', 'access-control-max-age': '86400' };
    const url = new URL(request.url), path = url.pathname;
    const reply = (obj, status = 200) => json(obj, status, cors);
    if (request.method === 'OPTIONS') return new Response(null, { status: request.headers.get('origin') === origin ? 204 : 403, headers: cors });
    if (path === '/health' && request.method === 'GET') return reply({ ok: true, configured: hasVapid(env) && appKeys(env).length > 0, reminders: !!env.COUPLES });
    if (!Object.prototype.hasOwnProperty.call(LIMITS, path) || request.method !== 'POST') return reply({ ok: false, error: 'not found' }, 404);

    const reqOrigin = request.headers.get('origin');
    if (reqOrigin && reqOrigin !== origin) return reply({ ok: false, error: 'origin not allowed' }, 403);
    if (rateLimited(request.headers.get('cf-connecting-ip'), path)) return json({ ok: false, error: 'too many requests' }, 429, { ...cors, 'retry-after': '60' });
    if (!keyOk(env, request.headers.get('x-app-key') || '')) return reply({ ok: false, error: 'bad key' }, 401);
    if (!hasVapid(env)) return reply({ ok: false, error: 'worker not configured' }, 500);

    const raw = await request.text();
    if (raw.length > MAX_BODY) return reply({ ok: false, error: 'body too large' }, 413);
    let msg; try { msg = JSON.parse(raw); } catch { return reply({ ok: false, error: 'bad json' }, 400); }

    if (path !== '/send') {
      try { return await coupleRoute(path, msg, env, reply); }
      catch (e) { return reply({ ok: false, error: 'storage unavailable' }, 503); } // e.g. the daily KV quota
    }
    const c = checkSub(msg && msg.subscription);
    if (c.error) return reply({ ok: false, error: c.error }, 400);
    const payload = JSON.stringify({ title: String(msg.title || 'My promises').slice(0, 120), body: String(msg.body || '').slice(0, 300), url: String(msg.url || ''), tag: String(msg.tag || 'mp').slice(0, 80) });
    if (enc.encode(payload).length > MAX_PLAINTEXT) return reply({ ok: false, error: 'payload too large' }, 413);
    const r = await deliver(env, c.sub, payload);
    if (r.error) return reply({ ok: false, error: r.error }, r.code);
    return reply({ ok: r.ok, status: r.status, gone: r.gone });
  },
  async scheduled(event, env, ctx) {
    const run = runReminders(env, event.scheduledTime);
    if (ctx && ctx.waitUntil) ctx.waitUntil(run);
    await run;
  },
};
