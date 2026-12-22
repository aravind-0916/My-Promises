// Unit tests for worker/worker.js: runs on plain Node (WebCrypto), mocked push service. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { encryptPayload, vapidAuth, appKeys, rateLimit, _resetRateLimit, runCron, dueFor, istParts, MAX_SENDS_PER_RUN } from '../worker/worker.js';

test.beforeEach(() => _resetRateLimit());

const b64u = (b) => Buffer.from(b).toString('base64url');
const unb64u = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const ORIGIN = 'https://aravind-0916.github.io';
const ENDPOINT = 'https://web.push.apple.com/mock-endpoint-123';

async function makeKeys() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  return { VAPID_PRIVATE_KEY: jwk.d, VAPID_PUBLIC_KEY: b64u(pub), VAPID_SUBJECT: 'mailto:test@example.com', APP_KEY: 'test-app-key-123' };
}
async function makeSubscription() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  return { kp, pub, auth, subscription: { endpoint: ENDPOINT, keys: { p256dh: b64u(pub), auth: b64u(auth) } } };
}
/* independent receiver side of RFC 8291 (what the browser does) */
async function decrypt(body, kp, uaPub, auth) {
  const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen), ct = body.slice(21 + idlen);
  assert.equal(new DataView(body.buffer, body.byteOffset).getUint32(16), 4096, 'record size');
  const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, kp.privateKey, 256));
  const hk = async (s, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const te = new TextEncoder();
  const cat = (...a) => Buffer.concat(a.map((x) => Buffer.from(x)));
  const ikm = await hk(auth, secret, cat(te.encode('WebPush: info\0'), uaPub, asPub), 32);
  const cek = await hk(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hk(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), ct));
  assert.equal(pt[pt.length - 1], 2, 'last-record delimiter');
  return new TextDecoder().decode(pt.slice(0, -1));
}
const req = (path, { method = 'POST', headers = {}, body } = {}) => new Request('https://relay.test' + path, { method, headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
function mockPush(status = 201) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response('', { status }); };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test('RFC 8291 example inputs encrypt to exactly the reference implementation bytes', async () => {
  const ephPriv = unb64u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), ephPub = unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const jwk = { kty: 'EC', crv: 'P-256', d: b64u(ephPriv), x: b64u(ephPub.slice(1, 33)), y: b64u(ephPub.slice(33)), ext: true };
  const eph = { privateKey: await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']), publicKey: await crypto.subtle.importKey('raw', ephPub, { name: 'ECDH', namedCurve: 'P-256' }, true, []) };
  const body = await encryptPayload('When I grow up, I want to be a watermelon', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHGzALGk-PfvQqbhw', { salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw'), ephemeral: eph });
  // Expected bytes produced by the independent reference implementation `http_ece` (used by web-push) with the RFC 8291 §5 inputs.
  assert.equal(b64u(body), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A-E6TWdNdCfixS_oha1umACCSDwj7ylIGVAMDcdU07LJUhgajDdjYetVMq1pwB27inTiG3ugZW521gf');
});

test('GET /health is ok and reports configuration', async () => {
  const env = await makeKeys();
  const r = await worker.fetch(req('/health', { method: 'GET' }), env);
  assert.equal(r.status, 200); const j = await r.json(); assert.equal(j.ok, true); assert.equal(j.configured, true);
  assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
  const r2 = await worker.fetch(req('/health', { method: 'GET' }), {}); assert.equal((await r2.json()).configured, false);
});

test('CORS: preflight allowed only for the GitHub Pages origin; other origins are rejected', async () => {
  const env = await makeKeys();
  const ok = await worker.fetch(req('/send', { method: 'OPTIONS' }), env);
  assert.equal(ok.status, 204); assert.match(ok.headers.get('access-control-allow-headers'), /x-app-key/);
  const bad = await worker.fetch(req('/send', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }), env);
  assert.equal(bad.status, 403);
  const post = await worker.fetch(req('/send', { headers: { origin: 'https://evil.example', 'x-app-key': env.APP_KEY }, body: {} }), env);
  assert.equal(post.status, 403);
});

test('/send rejects a missing or wrong X-App-Key', async () => {
  const env = await makeKeys(), { subscription } = await makeSubscription(), m = mockPush();
  try {
    for (const h of [{}, { 'x-app-key': 'nope' }, { 'x-app-key': env.APP_KEY + 'x' }]) {
      const r = await worker.fetch(req('/send', { headers: h, body: { subscription, title: 't' } }), env);
      assert.equal(r.status, 401);
    }
    assert.equal(m.calls.length, 0, 'nothing reaches the push service');
  } finally { m.restore(); }
});

test('/send encrypts the payload, signs VAPID and forwards to the push service', async () => {
  const env = await makeKeys(), sub = await makeSubscription(), m = mockPush(201);
  try {
    const msg = { subscription: sub.subscription, title: '💌 Stupid man sent you a promise to seal', body: '“always share dessert ♥”', url: 'https://aravind-0916.github.io/My-Promises/#letter=abc', tag: 'p-1' };
    const r = await worker.fetch(req('/send', { headers: { 'x-app-key': env.APP_KEY }, body: msg }), env);
    const j = await r.json();
    assert.deepEqual([r.status, j.ok, j.status, j.gone], [200, true, 201, false]);
    assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
    assert.equal(m.calls.length, 1); const c = m.calls[0];
    assert.equal(c.url, ENDPOINT); assert.equal(c.init.method, 'POST');
    const h = c.init.headers;
    assert.equal(h['content-encoding'], 'aes128gcm'); assert.ok(h.ttl);
    const mm = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(h.authorization); assert.ok(mm, h.authorization);
    assert.equal(mm[4], env.VAPID_PUBLIC_KEY);
    const claims = JSON.parse(Buffer.from(mm[2], 'base64url')); assert.equal(claims.aud, 'https://web.push.apple.com'); assert.equal(claims.sub, env.VAPID_SUBJECT); assert.ok(claims.exp > Date.now() / 1000);
    assert.equal(JSON.parse(Buffer.from(mm[1], 'base64url')).alg, 'ES256');
    const pk = await crypto.subtle.importKey('raw', unb64u(env.VAPID_PUBLIC_KEY), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pk, unb64u(mm[3]), new TextEncoder().encode(`${mm[1]}.${mm[2]}`)), 'JWT signature');
    const body = new Uint8Array(c.init.body); assert.ok(body.length < 4096);
    assert.ok(!Buffer.from(body).toString('latin1').includes('promise'), 'ciphertext');
    const plain = JSON.parse(await decrypt(body, sub.kp, sub.pub, sub.auth));
    assert.deepEqual(plain, { title: msg.title, body: msg.body, url: msg.url, tag: 'p-1' });
  } finally { m.restore(); }
});

test('/send validates input: size, JSON, subscription, endpoint host', async () => {
  const env = await makeKeys(), sub = await makeSubscription(), m = mockPush();
  const send = (body, extra) => worker.fetch(req('/send', { headers: { 'x-app-key': env.APP_KEY }, body, ...extra }), env);
  try {
    assert.equal((await send('{not json')).status, 400);
    assert.equal((await send({ title: 'x' })).status, 400);
    assert.equal((await send({ subscription: { endpoint: 'http://web.push.apple.com/x', keys: sub.subscription.keys } })).status, 400, 'http');
    assert.equal((await send({ subscription: { endpoint: 'https://internal.example/x', keys: sub.subscription.keys } })).status, 400, 'ssrf');
    assert.equal((await send({ subscription: { endpoint: ENDPOINT, keys: { p256dh: 'AAAA', auth: 'AAAA' } } })).status, 400, 'bad keys');
    assert.equal((await send({ subscription: sub.subscription, title: 't', body: 'x'.repeat(200), url: 'u'.repeat(4000) })).status, 413, 'payload > 3.5KB');
    assert.equal((await send('x'.repeat(9000))).status, 413, 'body cap');
    assert.equal(m.calls.length, 0);
    const ok = await send({ subscription: sub.subscription, title: 't', body: 'b', url: 'https://x.test/#letter=' + 'A'.repeat(1500) });
    assert.equal(ok.status, 200); assert.equal(m.calls.length, 1); assert.ok(m.calls[0].init.body.length <= 4096);
  } finally { m.restore(); }
});

test('/send passes the push service status through, flagging dead subscriptions', async () => {
  const env = await makeKeys(), sub = await makeSubscription();
  for (const [st, ok, gone] of [[201, true, false], [410, false, true], [404, false, true], [429, false, false], [500, false, false]]) {
    const m = mockPush(st);
    try {
      const r = await worker.fetch(req('/send', { headers: { 'x-app-key': env.APP_KEY }, body: { subscription: sub.subscription, title: 't' } }), env);
      const j = await r.json(); assert.deepEqual([j.ok, j.status, j.gone], [ok, st, gone]);
    } finally { m.restore(); }
  }
  const real = globalThis.fetch; globalThis.fetch = async () => { throw new Error('down'); };
  try { const r = await worker.fetch(req('/send', { headers: { 'x-app-key': env.APP_KEY }, body: { subscription: sub.subscription } }), env); assert.equal(r.status, 502); } finally { globalThis.fetch = real; }
});

test('unknown routes 404 and /send needs POST', async () => {
  const env = await makeKeys();
  assert.equal((await worker.fetch(req('/nope', { method: 'GET' }), env)).status, 404);
  assert.equal((await worker.fetch(req('/send', { method: 'GET' }), env)).status, 404);
});

test('CPU budget: one encrypt+sign is far below the 10 ms free-plan limit', async () => {
  const env = await makeKeys(), sub = await makeSubscription();
  await encryptPayload('warm', sub.subscription.keys.p256dh, sub.subscription.keys.auth); await vapidAuth(ENDPOINT, env);
  const t = performance.now(); for (let i = 0; i < 20; i++) { await encryptPayload('x'.repeat(1500), sub.subscription.keys.p256dh, sub.subscription.keys.auth); await vapidAuth(ENDPOINT, env); }
  const per = (performance.now() - t) / 20; console.log(`  ~${per.toFixed(2)} ms per message (Node; Workers bill CPU time only)`); assert.ok(per < 10);
});

/* ---------- app key list + rotation ---------- */
test('app keys: comma-separated APP_KEY and APP_KEY_PREVIOUS are all accepted during a rotation', async () => {
  const env = { ...(await makeKeys()), APP_KEY: 'new-key-2222, second-key-333', APP_KEY_PREVIOUS: 'old-key-1111' };
  assert.deepEqual(appKeys(env), ['new-key-2222', 'second-key-333', 'old-key-1111']);
  assert.deepEqual(appKeys({ APP_KEY: 'short,,', APP_KEY_PREVIOUS: '' }), [], 'keys under 8 chars are ignored');
  const { subscription } = await makeSubscription(), m = mockPush(201);
  try {
    for (const k of ['new-key-2222', 'second-key-333', 'old-key-1111']) {
      const r = await worker.fetch(req('/send', { headers: { 'x-app-key': k }, body: { subscription, title: 't' } }), env);
      assert.equal(r.status, 200, k);
    }
    for (const k of ['new-key-2222, second-key-333', 'new-key-222', '', 'old-key-1111,new-key-2222']) {
      const r = await worker.fetch(req('/send', { headers: { 'x-app-key': k }, body: { subscription, title: 't' } }), env);
      assert.equal(r.status, 401, 'rejects ' + JSON.stringify(k));
    }
    // step 3 of the rotation: the previous key is removed -> it stops working
    const after = { ...env, APP_KEY_PREVIOUS: undefined };
    assert.equal((await worker.fetch(req('/send', { headers: { 'x-app-key': 'old-key-1111' }, body: { subscription } }), after)).status, 401);
    assert.equal((await worker.fetch(req('/health', { method: 'GET' }), { ...after, APP_KEY: '' })).status, 200);
    assert.equal((await (await worker.fetch(req('/health', { method: 'GET' }), { ...after, APP_KEY: '' })).json()).configured, false);
  } finally { m.restore(); }
});

/* ---------- rate limit ---------- */
test('rate limit: /send allows 30 per minute per IP, then 429 with Retry-After; other IPs are unaffected', async () => {
  const env = await makeKeys(), { subscription } = await makeSubscription(), m = mockPush(201);
  const send = (ip) => worker.fetch(req('/send', { headers: { 'x-app-key': env.APP_KEY, 'cf-connecting-ip': ip }, body: { subscription, title: 't' } }), env);
  try {
    for (let i = 0; i < 30; i++) assert.equal((await send('1.2.3.4')).status, 200, 'request ' + i);
    const r = await send('1.2.3.4');
    assert.equal(r.status, 429);
    const ra = +r.headers.get('retry-after'); assert.ok(ra >= 1 && ra <= 60, 'retry-after ' + ra);
    assert.equal((await r.json()).error, 'too many requests');
    assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN, 'the app can read the 429');
    assert.equal((await send('5.6.7.8')).status, 200, 'another IP');
    assert.equal(m.calls.length, 31, 'the limited request never reached the push service');
    // custom limit via SEND_PER_MIN
    _resetRateLimit();
    const env2 = { ...env, SEND_PER_MIN: '2' };
    const s2 = () => worker.fetch(req('/send', { headers: { 'x-app-key': env.APP_KEY, 'cf-connecting-ip': '9.9.9.9' }, body: { subscription } }), env2);
    assert.deepEqual([(await s2()).status, (await s2()).status, (await s2()).status], [200, 200, 429]);
  } finally { m.restore(); }
});

test('rate limit window slides: a slot frees up after a minute', () => {
  const t0 = 1_000_000;
  for (let i = 0; i < 3; i++) assert.equal(rateLimit('k', 3, t0 + i * 1000), 0);
  assert.equal(rateLimit('k', 3, t0 + 5000), 55, 'seconds until the oldest hit leaves the window');
  assert.equal(rateLimit('k', 3, t0 + 60001), 0, 'free again');
});

/* ---------- reminders: /register, /unregister ---------- */
function mockKV() {
  const m = new Map(), ops = { get: 0, put: 0, delete: 0, list: 0 };
  const clone = (x) => (x == null ? null : JSON.parse(JSON.stringify(x)));
  return {
    m, ops,
    async get(k, type) { ops.get++; const v = m.get(k); if (!v) return null; return type === 'json' ? JSON.parse(v.value) : v.value; },
    async getWithMetadata(k, type) { ops.get++; const v = m.get(k); if (!v) return { value: null, metadata: null }; return { value: type === 'json' ? JSON.parse(v.value) : v.value, metadata: clone(v.metadata) }; },
    async put(k, value, o = {}) { ops.put++; assert.equal(typeof value, 'string'); assert.ok(JSON.stringify(o.metadata || {}).length <= 1024, 'metadata <= 1024 bytes'); m.set(k, { value, metadata: clone(o.metadata) }); },
    async delete(k) { ops.delete++; m.delete(k); },
    async list({ prefix = '' } = {}) { ops.list++; return { keys: [...m].filter(([k]) => k.startsWith(prefix)).map(([name, v]) => ({ name, metadata: clone(v.metadata) })), list_complete: true }; },
  };
}
const COUPLE = 'c0ffee-c0uple-1234567';
const regBody = (sub, prefs = {}, extra = {}) => ({ coupleId: COUPLE, who: 'a', subscription: sub, prefs: { daily: true, time: '08:00', anniversary: true, since: '2021-12-22', names: { a: 'Stupid man', b: 'Amazing Jan' }, ...prefs }, app: ORIGIN + '/My-Promises/', ...extra });

test('/register and /unregister are rate limited per IP too (10/min)', async () => {
  const env = { ...(await makeKeys()), COUPLES: mockKV() };
  const r = () => worker.fetch(req('/unregister', { headers: { 'x-app-key': env.APP_KEY, 'cf-connecting-ip': '7.7.7.7' }, body: { coupleId: COUPLE, who: 'a' } }), env);
  for (let i = 0; i < 10; i++) assert.equal((await r()).status, 200);
  assert.equal((await r()).status, 429);
});

test('/register validates input, needs the app key, and writes to KV only when something changed', async () => {
  const env = { ...(await makeKeys()), COUPLES: mockKV() }, { subscription } = await makeSubscription();
  let n = 0; // a fresh IP per call: this test is about validation, not the rate limit
  const reg = (body, h = {}) => worker.fetch(req('/register', { headers: { 'x-app-key': env.APP_KEY, 'cf-connecting-ip': '10.0.0.' + n++, ...h }, body }), env);
  assert.equal((await reg(regBody(subscription), { 'x-app-key': 'wrong-key-123' })).status, 401);
  const bad = [
    { coupleId: 'short' }, { coupleId: 'has spaces in it 12345' }, { who: 'c' },
    { subscription: { endpoint: 'https://evil.example/x', keys: subscription.keys } }, { subscription: { endpoint: ENDPOINT } },
    { prefs: { time: '08:15' } }, { prefs: { time: '24:00' } }, { prefs: { time: 8 } }, { prefs: { since: '2021-02-30' } }, { prefs: { since: 'yesterday' } },
    { prefs: { anniversary: true, since: '' } }, { app: 'https://evil.example/' }, { prefs: null },
  ];
  for (const b of bad) {
    const body = regBody(subscription); for (const [k, v] of Object.entries(b)) body[k] = k === 'prefs' && v ? { ...body.prefs, ...v } : v;
    const r = await reg(body); assert.equal(r.status, 400, JSON.stringify(b));
  }
  assert.equal((await reg('{nope')).status, 400);
  assert.equal(env.COUPLES.ops.put, 0, 'nothing written for bad input');

  let j = await (await reg(regBody(subscription))).json();
  assert.deepEqual(j, { ok: true, registered: true, changed: true });
  assert.equal(env.COUPLES.ops.put, 1);
  const stored = env.COUPLES.m.get('r:' + COUPLE + ':a');
  assert.deepEqual(stored.metadata, { d: 1, t: '0800', an: 1, s: '12-22', y: 2021, l: '', la: 0 });
  const val = JSON.parse(stored.value);
  assert.deepEqual(Object.keys(val).sort(), ['app', 'names', 'since', 'sub'], 'only what the reminder needs: no promise text');
  assert.equal(val.app, ORIGIN + '/My-Promises/');

  j = await (await reg(regBody(subscription))).json();
  assert.equal(j.changed, false); assert.equal(env.COUPLES.ops.put, 1, 'same registration again: no write');
  j = await (await reg(regBody(subscription, { time: '21:30' }))).json();
  assert.equal(j.changed, true); assert.equal(env.COUPLES.ops.put, 2);
  assert.equal(env.COUPLES.m.get('r:' + COUPLE + ':a').metadata.t, '2130');
  j = await (await reg(regBody(subscription, { daily: false, anniversary: false }))).json();
  assert.deepEqual([j.registered, j.changed], [false, true]); assert.equal(env.COUPLES.m.size, 0, 'both off = removed');
  j = await (await reg(regBody(subscription, { daily: false, anniversary: false }))).json();
  assert.equal(j.changed, false); assert.equal(env.COUPLES.ops.delete, 1, 'nothing to delete the second time');
  // without the KV binding the relay still works but reminders say so
  const r = await worker.fetch(req('/register', { headers: { 'x-app-key': env.APP_KEY }, body: regBody(subscription) }), { ...env, COUPLES: undefined });
  assert.equal(r.status, 501);
  assert.equal((await (await worker.fetch(req('/health', { method: 'GET' }), env)).json()).reminders, true);
});

test('/unregister removes one person only, and is a no-op (no write) when already gone', async () => {
  const env = { ...(await makeKeys()), COUPLES: mockKV() }, s1 = await makeSubscription(), s2 = await makeSubscription();
  const call = (path, body) => worker.fetch(req(path, { headers: { 'x-app-key': env.APP_KEY }, body }), env);
  await call('/register', regBody(s1.subscription)); await call('/register', regBody(s2.subscription, {}, { who: 'b' }));
  assert.equal(env.COUPLES.m.size, 2);
  assert.equal((await call('/unregister', { coupleId: COUPLE, who: 'x' })).status, 400);
  assert.equal((await call('/unregister', { coupleId: 'bad', who: 'a' })).status, 400);
  assert.deepEqual(await (await call('/unregister', { coupleId: COUPLE, who: 'a' })).json(), { ok: true, changed: true });
  assert.deepEqual([...env.COUPLES.m.keys()], ['r:' + COUPLE + ':b']);
  const d = env.COUPLES.ops.delete;
  assert.deepEqual(await (await call('/unregister', { coupleId: COUPLE, who: 'a' })).json(), { ok: true, changed: false });
  assert.equal(env.COUPLES.ops.delete, d);
  assert.equal((await worker.fetch(req('/unregister', { headers: { 'x-app-key': 'nope-nope-nope' }, body: { coupleId: COUPLE, who: 'b' } }), env)).status, 401);
});

/* ---------- reminders: the cron ---------- */
const istUTC = (day, hhmm) => Date.parse(`${day}T${hhmm}:00+05:30`); // a wall-clock time in India
async function cronSetup(prefsA = {}, prefsB = {}) {
  const env = { ...(await makeKeys()), COUPLES: mockKV() }, sa = await makeSubscription(), sb = await makeSubscription();
  sb.subscription.endpoint = ENDPOINT + '-b';
  const call = (body) => worker.fetch(req('/register', { headers: { 'x-app-key': env.APP_KEY }, body }), env);
  await call(regBody(sa.subscription, prefsA));
  await call(regBody(sb.subscription, { time: '21:30', ...prefsB }, { who: 'b' }));
  env.COUPLES.ops.put = 0; env.COUPLES.ops.get = 0;
  return { env, sa, sb };
}
async function cron(env, at, status = 201) {
  const m = mockPush(status);
  try { const out = await runCron(env, at); return { out, calls: m.calls }; } finally { m.restore(); }
}

test('cron: istParts rounds to the IST half-hour slot', () => {
  assert.deepEqual(istParts(Date.parse('2026-12-21T02:30:00Z')), { day: '2026-12-21', year: 2026, md: '12-21', slot: 8 * 60 });
  assert.equal(istParts(Date.parse('2026-12-21T18:29:40Z')).day, '2026-12-22', 'a run a few seconds early still counts as midnight IST');
  assert.equal(istParts(Date.parse('2026-12-21T18:29:40Z')).slot, 0);
  assert.equal(istParts(Date.parse('2026-12-21T18:00:00Z')).day, '2026-12-21');
  assert.equal(istParts(Date.parse('2026-12-21T16:00:05Z')).slot, 21 * 60 + 30);
});

test("cron: daily reminder at each person's chosen IST time, exactly once a day, decryptable, no promise text", async () => {
  const { env, sa, sb } = await cronSetup({ anniversary: false }, { anniversary: false });
  let { out, calls } = await cron(env, istUTC('2026-03-10', '07:30'));
  assert.equal(calls.length, 0, 'not yet');
  ({ out, calls } = await cron(env, istUTC('2026-03-10', '08:00')));
  assert.equal(out.sent, 1); assert.equal(calls.length, 1); assert.equal(calls[0].url, ENDPOINT);
  const plain = JSON.parse(await decrypt(new Uint8Array(calls[0].init.body), sa.kp, sa.pub, sa.auth));
  assert.deepEqual(plain, { title: "Today's promise ♥", body: 'Open to read today’s promise', url: ORIGIN + '/My-Promises/', tag: 'daily' });
  assert.equal(env.COUPLES.ops.put, 1, 'one write: last sent day');
  ({ calls } = await cron(env, istUTC('2026-03-10', '08:00')), assert.equal(calls.length, 0, 'same slot again (retried cron): no double send'));
  ({ calls } = await cron(env, istUTC('2026-03-10', '08:30')), assert.equal(calls.length, 0, 'next slot: no double send'));
  ({ out, calls } = await cron(env, istUTC('2026-03-10', '21:30')));
  assert.equal(calls.length, 1); assert.equal(calls[0].url, ENDPOINT + '-b', 'her own time');
  assert.equal(JSON.parse(await decrypt(new Uint8Array(calls[0].init.body), sb.kp, sb.pub, sb.auth)).tag, 'daily');
  ({ calls } = await cron(env, istUTC('2026-03-11', '08:00')), assert.equal(calls.length, 1, 'next day again'));
});

test('cron: a skipped run is caught up in the next slot, but never later', async () => {
  const { env } = await cronSetup({ anniversary: false }, { daily: false, anniversary: false });
  let { calls } = await cron(env, istUTC('2026-03-10', '08:30'));
  assert.equal(calls.length, 1, 'the 08:00 run was skipped: sent at 08:30');
  const e2 = (await cronSetup({ anniversary: false }, { daily: false, anniversary: false })).env;
  ({ calls } = await cron(e2, istUTC('2026-03-10', '09:00')));
  assert.equal(calls.length, 0, 'an hour late is too late: wait for tomorrow');
});

test('cron: anniversary on the "together since" date (IST), N years, once a year, replaces the daily line that day', async () => {
  const { env, sa } = await cronSetup({ daily: true }, { daily: false, anniversary: false });
  let { calls } = await cron(env, istUTC('2026-12-22', '08:00'));
  assert.equal(calls.length, 1);
  const plain = JSON.parse(await decrypt(new Uint8Array(calls[0].init.body), sa.kp, sa.pub, sa.auth));
  assert.equal(plain.title, 'Happy anniversary ♥'); assert.match(plain.body, /^5 years together · Stupid man & Amazing Jan/); assert.equal(plain.tag, 'anniversary');
  ({ calls } = await cron(env, istUTC('2026-12-22', '08:30'))); assert.equal(calls.length, 0, 'not twice, and no daily line on top');
  ({ calls } = await cron(env, istUTC('2026-12-23', '08:00'))); assert.equal(JSON.parse(await decrypt(new Uint8Array(calls[0].init.body), sa.kp, sa.pub, sa.auth)).tag, 'daily');
  // anniversary only (no daily): just that one day a year
  const e2 = (await cronSetup({ daily: false }, { daily: false, anniversary: false })).env;
  for (const d of ['2026-12-21', '2026-12-23']) assert.equal((await cron(e2, istUTC(d, '08:00'))).calls.length, 0, d);
  assert.equal((await cron(e2, istUTC('2026-12-22', '08:00'))).calls.length, 1);
  // the first "anniversary" is the day they got together: nothing to celebrate yet
  const e3 = (await cronSetup({ daily: false, since: '2026-12-22' }, { daily: false, anniversary: false })).env;
  assert.equal((await cron(e3, istUTC('2026-12-22', '08:00'))).calls.length, 0);
});

test('cron: 29 February anniversaries fall on 28 February in other years', () => {
  const m = { d: 0, t: '0800', an: 1, s: '02-29', y: 2020, l: '', la: 0 };
  assert.equal(dueFor(m, istParts(istUTC('2027-02-28', '08:00'))), 'anniversary');
  assert.equal(dueFor(m, istParts(istUTC('2028-02-28', '08:00'))), '');
  assert.equal(dueFor(m, istParts(istUTC('2028-02-29', '08:00'))), 'anniversary');
});

test('cron: one KV list per run (<= 48 list calls/day), gets only for people who are due, writes only when sending', async () => {
  const { env } = await cronSetup({ anniversary: false }, { anniversary: false });
  let lists = 0, gets = 0, puts = 0;
  for (let i = 0; i < 48; i++) { // a whole day of runs
    const before = { ...env.COUPLES.ops };
    await cron(env, Date.parse('2026-03-10T00:00:00Z') + i * 30 * 60000);
    lists += env.COUPLES.ops.list - before.list; gets += env.COUPLES.ops.get - before.get; puts += env.COUPLES.ops.put - before.put;
  }
  assert.equal(lists, 48); assert.equal(gets, 2, 'one read per reminder sent'); assert.equal(puts, 2, 'one write per reminder sent');
});

test('cron: a dead subscription (404/410) is removed; a failing push service is retried in the next slot without writing', async () => {
  const { env } = await cronSetup({ anniversary: false }, { daily: false, anniversary: false });
  let { out } = await cron(env, istUTC('2026-03-10', '08:00'), 500);
  assert.deepEqual([out.sent, out.failed], [0, 1]); assert.equal(env.COUPLES.ops.put, 0);
  ({ out } = await cron(env, istUTC('2026-03-10', '08:30'), 201)); assert.equal(out.sent, 1, 'retried');
  const { env: e2 } = await cronSetup({ anniversary: false }, { daily: false, anniversary: false });
  ({ out } = await cron(e2, istUTC('2026-03-10', '08:00'), 410));
  assert.equal(out.gone, 1); assert.equal(e2.COUPLES.m.has('r:' + COUPLE + ':a'), false, 'removed');
  assert.equal(e2.COUPLES.m.has('r:' + COUPLE + ':b'), false, 'b had nothing on (never stored)');
  ({ out } = await cron(e2, istUTC('2026-03-11', '08:00'))); assert.equal(out.sent, 0, 'stops trying');
});

test('cron: capped sends per run, scheduled() hands the run to waitUntil, does nothing without KV or VAPID', async () => {
  const env = { ...(await makeKeys()), COUPLES: mockKV() }, s = await makeSubscription();
  for (let i = 0; i < MAX_SENDS_PER_RUN + 5; i++) await env.COUPLES.put(`r:couple-${String(i).padStart(12, '0')}:a`, JSON.stringify({ sub: s.subscription, app: ORIGIN + '/', names: {}, since: '' }), { metadata: { d: 1, t: '0800', an: 0, s: '', y: 0, l: '', la: 0 } });
  let { out } = await cron(env, istUTC('2026-03-10', '08:00'));
  assert.equal(out.sent, MAX_SENDS_PER_RUN);
  ({ out } = await cron(env, istUTC('2026-03-10', '08:30'))); assert.equal(out.sent, 5, 'the rest go out in the next slot');
  assert.deepEqual(await runCron({ ...env, COUPLES: undefined }, Date.now()), { listed: 0, sent: 0, gone: 0, failed: 0 });
  let waited = null;
  const m = mockPush(201);
  try { await worker.scheduled({ scheduledTime: istUTC('2026-03-12', '08:00') }, env, { waitUntil: (p) => (waited = p) }); const r = await waited; assert.equal(r.sent, MAX_SENDS_PER_RUN); } finally { m.restore(); }
});
