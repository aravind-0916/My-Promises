/* My promises: Web Push relay + daily/anniversary reminders (Cloudflare Worker, free plan).
 *
 *   GET  /health      -> {ok, configured, reminders}
 *   POST /send        -> {subscription:{endpoint,keys:{p256dh,auth}}, title, body, url, tag}      (X-App-Key, rate limited per IP)
 *   POST /register    -> {coupleId, who:'a'|'b', subscription, prefs:{daily, time:'HH:MM' IST, anniversary, since:'YYYY-MM-DD', names:{a,b}}, app}
 *   POST /unregister  -> {coupleId, who}
 *   scheduled (cron every 30 min, see wrangler.toml) -> sends "Today's promise ♥" at each person's chosen IST time and
 *                                      "Happy anniversary ♥" on the "together since" date
 *
 * Secrets (never in git): VAPID_PRIVATE_KEY, VAPID_PUBLIC_KEY, VAPID_SUBJECT (mailto:…),
 *   APP_KEY (one key, or several separated by commas), optional APP_KEY_PREVIOUS (accepted during a key rotation)
 * Vars: ALLOWED_ORIGIN (default https://aravind-0916.github.io), optional SEND_PER_MIN (default 30)
 * KV binding (only for reminders): COUPLES
 *
 * Implements RFC 8030 (Web Push), RFC 8292 (VAPID, ES256 JWT) and RFC 8291 (aes128gcm payload encryption)
 * with WebCrypto only. /send stores nothing. Reminders store, per person, only: push subscription, app URL,
 * the two first names and the "together since" date (never promise text). Nothing is logged. */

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

const json = (obj, status, cors, extra) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...cors, ...(extra || {}) } });
const safeEq = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };

/* ---------- app keys: a list, so a key can be rotated without downtime ---------- */
export const appKeys = (env) => [env.APP_KEY, env.APP_KEY_PREVIOUS].flatMap((v) => String(v || '').split(',')).map((k) => k.trim()).filter((k) => k.length >= 8);
export function keyOk(given, env) { let ok = false; for (const k of appKeys(env)) ok = safeEq(given, k) || ok; return ok; } // checks every key (no early exit)

/* ---------- best-effort per-IP rate limit ----------
 * In-memory sliding window per Worker isolate (no KV writes, free-plan friendly). Cloudflare runs many isolates,
 * so this is a speed bump against a runaway loop or a leaked key, not a hard guarantee. */
const RL = new Map();
export function rateLimit(key, limit, now = Date.now(), windowMs = 60000) {
  if (RL.size > 5000) RL.clear();
  const hits = (RL.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) { RL.set(key, hits); return Math.max(1, Math.ceil((hits[0] + windowMs - now) / 1000)); } // seconds until a slot frees up
  hits.push(now); RL.set(key, hits); return 0;
}
export const _resetRateLimit = () => RL.clear();

/* ---------- subscriptions + delivery ---------- */
function checkSub(sub) { // -> error string or ''
  let endpoint;
  try { endpoint = new URL(sub.endpoint); } catch { return 'bad subscription'; }
  if (endpoint.protocol !== 'https:' || !PUSH_HOSTS.some((r) => r.test(endpoint.hostname))) return 'endpoint not allowed';
  if (!sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string') return 'bad subscription keys';
  return '';
}
const payloadOf = (msg) => JSON.stringify({ title: String(msg.title || 'My promises').slice(0, 120), body: String(msg.body || '').slice(0, 300), url: String(msg.url || ''), tag: String(msg.tag || 'mp').slice(0, 80) });
/* -> {status, gone} ; throws 'keys' for undecodable subscription keys, 'unreachable' if the push service cannot be reached */
async function deliver(sub, payload, env) {
  let body, auth;
  try { body = await encryptPayload(payload, sub.keys.p256dh, sub.keys.auth); auth = await vapidAuth(new URL(sub.endpoint).href, env); }
  catch (e) { throw new Error('keys'); }
  let res;
  try { res = await fetch(new URL(sub.endpoint).href, { method: 'POST', headers: { authorization: auth, 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' }, body }); }
  catch (e) { throw new Error('unreachable'); }
  return { status: res.status, gone: res.status === 404 || res.status === 410 };
}

/* ---------- reminders (KV) ----------
 * One KV key per person: "r:<coupleId>:<a|b>". Value: {sub, app, names, since}. Metadata (read by list(), so the
 * cron needs no get() unless someone is due): {d: daily 0|1, t: 'HHMM' IST, an: anniversary 0|1, s: 'MM-DD', y: since year,
 * l: last daily 'YYYY-MM-DD' IST, la: last anniversary year}. Writes happen only when something changed or a reminder was sent. */
const IST_MS = 330 * 60000;
const COUPLE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const TIME_RE = /^([01]\d|2[0-3]):(00|30)$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const MAX_SENDS_PER_RUN = 24; // keeps one cron run well inside the free plan's CPU limit
const kvKey = (c, w) => `r:${c}:${w}`;
function validDate(s) { const m = DATE_RE.exec(s); if (!m) return false; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]; }
export function istParts(ms) { // IST day + slot, rounded to the nearest half hour (cron fires on :00/:30 UTC = :30/:00 IST)
  const d = new Date(Math.round((ms + IST_MS) / 1800000) * 1800000), slot = d.getUTCHours() * 60 + d.getUTCMinutes();
  const p2 = (n) => String(n).padStart(2, '0');
  return { day: `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`, year: d.getUTCFullYear(), md: `${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`, slot };
}
const slotOf = (hhmm) => +hhmm.slice(0, 2) * 60 + +hhmm.slice(2);
const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

function parseRegistration(msg, origin) { // -> {error} | {coupleId, who, rec, meta}
  if (!msg || typeof msg !== 'object') return { error: 'bad json' };
  const { coupleId, who, subscription, prefs } = msg;
  if (typeof coupleId !== 'string' || !COUPLE_RE.test(coupleId)) return { error: 'bad coupleId' };
  if (who !== 'a' && who !== 'b') return { error: 'bad who' };
  if (!subscription || typeof subscription !== 'object') return { error: 'bad subscription' };
  const se = checkSub(subscription); if (se) return { error: se };
  if (!prefs || typeof prefs !== 'object') return { error: 'bad prefs' };
  const daily = prefs.daily === true, anniversary = prefs.anniversary === true;
  const time = prefs.time === undefined ? '08:00' : prefs.time;
  if (typeof time !== 'string' || !TIME_RE.test(time)) return { error: 'bad time' };
  const since = prefs.since || '';
  if (since && (typeof since !== 'string' || !validDate(since))) return { error: 'bad since' };
  if (anniversary && !since) return { error: 'anniversary needs since' };
  const nm = prefs.names && typeof prefs.names === 'object' ? prefs.names : {};
  const names = { a: String(nm.a || '').slice(0, 40), b: String(nm.b || '').slice(0, 40) };
  let app = origin + '/';
  if (msg.app !== undefined) { if (typeof msg.app !== 'string' || msg.app.length > 300 || !msg.app.startsWith(origin + '/')) return { error: 'bad app url' }; app = msg.app.replace(/#.*$/, ''); }
  const rec = { sub: { endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } }, app, names, since };
  const meta = { d: daily ? 1 : 0, t: time.replace(':', ''), an: anniversary ? 1 : 0, s: since ? since.slice(5) : '', y: since ? +since.slice(0, 4) : 0 };
  return { coupleId, who, rec, meta, off: !daily && !anniversary };
}

async function register(msg, env, origin) {
  const r = parseRegistration(msg, origin);
  if (r.error) return [{ ok: false, error: r.error }, 400];
  const key = kvKey(r.coupleId, r.who);
  const cur = await env.COUPLES.getWithMetadata(key, 'json');
  if (r.off) { // both reminders off = unregister
    if (cur && cur.value) await env.COUPLES.delete(key);
    return [{ ok: true, registered: false, changed: !!(cur && cur.value) }, 200];
  }
  const old = cur && cur.value, om = (cur && cur.metadata) || {};
  const meta = { ...r.meta, l: om.l || '', la: om.la || 0 }; // keep "already sent today" so re-registering never double-sends
  if (old && JSON.stringify(old) === JSON.stringify(r.rec) && ['d', 't', 'an', 's', 'y'].every((k) => om[k] === meta[k])) return [{ ok: true, registered: true, changed: false }, 200];
  await env.COUPLES.put(key, JSON.stringify(r.rec), { metadata: meta });
  return [{ ok: true, registered: true, changed: true }, 200];
}
async function unregister(msg, env) {
  if (!msg || typeof msg.coupleId !== 'string' || !COUPLE_RE.test(msg.coupleId) || (msg.who !== 'a' && msg.who !== 'b')) return [{ ok: false, error: 'bad request' }, 400];
  const key = kvKey(msg.coupleId, msg.who);
  const cur = await env.COUPLES.get(key);
  if (cur === null || cur === undefined) return [{ ok: true, changed: false }, 200];
  await env.COUPLES.delete(key);
  return [{ ok: true, changed: true }, 200];
}

/* What is due for one person at this run: 'anniversary' | 'daily' | ''. The anniversary replaces the daily line that day. */
export function dueFor(m, now) {
  if (!m || !/^\d{4}$/.test(m.t || '')) return '';
  const delta = (now.slot - slotOf(m.t) + 1440) % 1440;
  if (delta > 30) return ''; // the chosen slot, or the next one if a cron run was skipped
  if (m.an && m.s && m.y && now.year > m.y && m.la !== now.year) {
    const md = m.s === '02-29' && !leap(now.year) ? '02-28' : m.s;
    if (md === now.md) return 'anniversary';
  }
  if (m.d && m.l !== now.day) return 'daily';
  return '';
}

/* Cron: one list() per run (48 runs/day <= the 1,000 list calls/day free limit; up to 1,000 people per page),
 * a get() only for someone who is due, one put() per reminder sent, a delete() for a dead subscription. */
export async function runCron(env, scheduledTime = Date.now()) {
  const out = { listed: 0, sent: 0, gone: 0, failed: 0 };
  if (!env.COUPLES || !env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY || !env.VAPID_SUBJECT) return out;
  const now = istParts(scheduledTime);
  const page = await env.COUPLES.list({ prefix: 'r:' });
  for (const k of page.keys || []) {
    out.listed++;
    const m = k.metadata, what = dueFor(m, now);
    if (!what) continue;
    if (out.sent + out.failed >= MAX_SENDS_PER_RUN) break;
    const rec = await env.COUPLES.get(k.name, 'json');
    if (!rec || !rec.sub || checkSub(rec.sub)) { await env.COUPLES.delete(k.name); out.gone++; continue; }
    const n = now.year - m.y, nm = rec.names || {};
    const msg = what === 'anniversary'
      ? { title: 'Happy anniversary ♥', body: `${n} year${n === 1 ? '' : 's'} together${nm.a && nm.b ? ` · ${nm.a} & ${nm.b}` : ''} ♥`, url: rec.app, tag: 'anniversary' }
      : { title: "Today's promise ♥", body: 'Open to read today\u2019s promise', url: rec.app, tag: 'daily' };
    let r;
    try { r = await deliver(rec.sub, payloadOf(msg), env); } catch (e) { r = { status: 0, gone: e.message === 'keys' }; }
    if (r.gone) { await env.COUPLES.delete(k.name); out.gone++; continue; }
    if (r.status >= 200 && r.status < 300) {
      const meta = { ...m, l: now.day }; if (what === 'anniversary') meta.la = now.year; // one write per reminder sent
      await env.COUPLES.put(k.name, JSON.stringify(rec), { metadata: meta });
      out.sent++;
    } else out.failed++; // try again at the next run (still inside the window), nothing written
  }
  return out;
}

export default {
  async fetch(request, env) {
    const origin = env.ALLOWED_ORIGIN || DEFAULT_ORIGIN;
    const cors = { 'access-control-allow-origin': origin, 'vary': 'origin', 'access-control-allow-methods': 'POST, GET, OPTIONS', 'access-control-allow-headers': 'content-type, x-app-key', 'access-control-max-age': '86400', 'access-control-expose-headers': 'retry-after' };
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: request.headers.get('origin') === origin ? 204 : 403, headers: cors });
    if (url.pathname === '/health' && request.method === 'GET') return json({ ok: true, configured: !!(env.VAPID_PRIVATE_KEY && env.VAPID_PUBLIC_KEY && env.VAPID_SUBJECT && appKeys(env).length), reminders: !!env.COUPLES }, 200, cors);
    const route = url.pathname;
    if (!['/send', '/register', '/unregister'].includes(route) || request.method !== 'POST') return json({ ok: false, error: 'not found' }, 404, cors);

    const reqOrigin = request.headers.get('origin');
    if (reqOrigin && reqOrigin !== origin) return json({ ok: false, error: 'origin not allowed' }, 403, cors);
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const limit = route === '/send' ? (+env.SEND_PER_MIN || 30) : 10;
    const wait = rateLimit(route + '|' + ip, limit);
    if (wait) return json({ ok: false, error: 'too many requests', retryAfter: wait }, 429, cors, { 'retry-after': String(wait) });
    if (!appKeys(env).length || !keyOk(request.headers.get('x-app-key') || '', env)) return json({ ok: false, error: 'bad key' }, 401, cors);
    if (!env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY || !env.VAPID_SUBJECT) return json({ ok: false, error: 'worker not configured' }, 500, cors);

    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ ok: false, error: 'body too large' }, 413, cors);
    let msg; try { msg = JSON.parse(raw); } catch { return json({ ok: false, error: 'bad json' }, 400, cors); }

    if (route !== '/send') {
      if (!env.COUPLES) return json({ ok: false, error: 'reminders not configured' }, 501, cors);
      const [o, st] = route === '/register' ? await register(msg, env, origin) : await unregister(msg, env);
      return json(o, st, cors);
    }

    const sub = msg && msg.subscription;
    if (!sub || typeof sub !== 'object') return json({ ok: false, error: 'bad subscription' }, 400, cors);
    const se = checkSub(sub); if (se) return json({ ok: false, error: se }, 400, cors);
    const payload = payloadOf(msg);
    if (enc.encode(payload).length > MAX_PLAINTEXT) return json({ ok: false, error: 'payload too large' }, 413, cors);
    let r;
    try { r = await deliver(sub, payload, env); }
    catch (e) { return e.message === 'keys' ? json({ ok: false, error: 'bad subscription keys' }, 400, cors) : json({ ok: false, error: 'push service unreachable' }, 502, cors); }
    return json({ ok: r.status >= 200 && r.status < 300, status: r.status, gone: r.gone }, 200, cors);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env, event.scheduledTime));
  },
};
