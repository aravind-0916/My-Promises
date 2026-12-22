// Unit tests for worker/worker.js: runs on plain Node (WebCrypto), mocked push service. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { encryptPayload, vapidAuth } from '../worker/worker.js';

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

/* ---------- couples, reminders, key rotation, rate limiting ---------- */
import { dueNow, runReminders, rateLimited } from '../worker/worker.js';

function fakeKV() {
  const m = new Map(), stats = { put: 0, del: 0, get: 0, list: 0 };
  return {
    m, stats,
    async get(k, type) { stats.get++; const v = m.get(k); return v ? (type === 'json' ? JSON.parse(v.value) : v.value) : null; },
    async put(k, value, o = {}) { stats.put++; m.set(k, { value, metadata: o.metadata }); },
    async delete(k) { stats.del++; m.delete(k); },
    async list({ prefix }) { stats.list++; return { keys: [...m].filter(([k]) => k.startsWith(prefix)).map(([name, v]) => ({ name, metadata: v.metadata })), list_complete: true }; },
  };
}
const CID = 'a'.repeat(32);
const subAt = async (n) => { const s = await makeSubscription(); s.subscription.endpoint = ENDPOINT + '-' + n; return s; };
const couple = (env, body, path = '/couple', headers = {}) => worker.fetch(req(path, { headers: { 'x-app-key': env.APP_KEY, ...headers }, body }), env);
const ist = (s) => Date.parse(s + '+05:30');

test('/couple needs key, origin, an allowed endpoint and the KV binding', async () => {
  const env = { ...(await makeKeys()), COUPLES: fakeKV() }, a = await subAt('a');
  const body = { couple: CID, who: 'a', subscription: a.subscription, prefs: {} };
  assert.equal((await couple(env, body, '/couple', { 'x-app-key': 'no' })).status, 401);
  assert.equal((await couple(env, body, '/couple', { origin: 'https://evil.example' })).status, 403);
  assert.equal((await couple(env, { ...body, couple: 'short' })).status, 400);
  assert.equal((await couple(env, { ...body, who: 'z' })).status, 400);
  assert.equal((await couple(env, { ...body, subscription: { endpoint: 'https://internal.example/x', keys: a.subscription.keys } })).status, 400);
  assert.equal((await couple({ ...env, COUPLES: undefined }, body)).status, 501);
  assert.equal(env.COUPLES.stats.put, 0);
});

test('/couple upserts, returns the partner, stores nothing extra and writes only on change; leave removes', async () => {
  const env = { ...(await makeKeys()), COUPLES: fakeKV() }, a = await subAt('a'), b = await subAt('b');
  const A = { couple: CID, who: 'a', subscription: { ...a.subscription, secretNote: 'x' }, prefs: { daily: true, time: '07:30', anniv: true, since: '2024-02-14', names: 'x', text: 'y' }, name: 'n' };
  assert.deepEqual(await (await couple(env, A)).json(), { ok: true, partner: null });
  await couple(env, A); assert.equal(env.COUPLES.stats.put, 1, 'no write when nothing changed');
  const r = await (await couple(env, { couple: CID, who: 'b', subscription: b.subscription, prefs: {} })).json();
  assert.equal(r.partner.endpoint, a.subscription.endpoint);
  const stored = env.COUPLES.m.get('c:' + CID);
  assert.ok(!/secretNote|names|"text"|"name"/.test(stored.value), stored.value);
  assert.deepEqual(stored.metadata, { a: [1, '07:30', 1, '2024-02-14'] });
  await couple(env, { couple: CID, who: 'b' }, '/couple/leave');
  assert.equal(JSON.parse(env.COUPLES.m.get('c:' + CID).value).b, undefined);
  await couple(env, { couple: CID, who: 'a' }, '/couple/leave');
  assert.equal(env.COUPLES.m.size, 0);
});

test('one phone switching sides does not stay registered twice', async () => {
  const env = { ...(await makeKeys()), COUPLES: fakeKV() }, a = await subAt('a');
  await couple(env, { couple: CID, who: 'a', subscription: a.subscription });
  assert.equal((await (await couple(env, { couple: CID, who: 'b', subscription: a.subscription })).json()).partner, null);
  assert.equal(JSON.parse(env.COUPLES.m.get('c:' + CID).value).a, undefined);
});

test('dueNow: IST times, one slot per day, anniversary and Feb 29', () => {
  const p = [1, '08:00', 0, ''];
  assert.deepEqual(dueNow(p, ist('2026-03-10T08:00:00')), [{ kind: 'daily' }]);
  assert.deepEqual(dueNow(p, ist('2026-03-10T08:04:59')), [{ kind: 'daily' }], 'late tick, same slot');
  assert.deepEqual(dueNow(p, ist('2026-03-10T08:05:00')), []);
  assert.deepEqual(dueNow(p, ist('2026-03-10T07:55:00')), []);
  let n = 0; for (let t = ist('2026-03-10T00:00:00'); t < ist('2026-03-11T00:00:00'); t += 300000) n += dueNow([1, '00:00', 0, ''], t).length;
  assert.equal(n, 1);
  const an = [0, '21:00', 1, '2024-02-14'];
  assert.deepEqual(dueNow(an, ist('2026-02-14T09:00:00')), [{ kind: 'anniv', years: 2 }], '09:00 when daily is off');
  assert.deepEqual(dueNow(an, ist('2024-02-14T09:00:00')), [], 'not on the day itself');
  assert.deepEqual(dueNow(an, ist('2026-02-15T09:00:00')), []);
  assert.deepEqual(dueNow([1, '21:00', 1, '2024-02-14'], ist('2026-02-14T21:00:00')).map((d) => d.kind), ['daily', 'anniv']);
  const leap = [0, '08:00', 1, '2024-02-29'];
  assert.deepEqual(dueNow(leap, ist('2026-02-28T09:00:00')), [{ kind: 'anniv', years: 2 }]);
  assert.deepEqual(dueNow(leap, ist('2028-02-28T09:00:00')), []);
  assert.deepEqual(dueNow(leap, ist('2028-02-29T09:00:00')), [{ kind: 'anniv', years: 4 }]);
});

test('cron sends due reminders, reads nothing otherwise, and removes gone subscriptions', async () => {
  const env = { ...(await makeKeys()), COUPLES: fakeKV() }, a = await subAt('a'), b = await subAt('b');
  await couple(env, { couple: CID, who: 'a', subscription: a.subscription, prefs: { daily: true, time: '08:00' } });
  await couple(env, { couple: CID, who: 'b', subscription: b.subscription, prefs: {} });
  let m = mockPush(201);
  try {
    env.COUPLES.stats.get = env.COUPLES.stats.put = 0;
    await runReminders(env, ist('2026-03-10T07:00:00'));
    assert.deepEqual([m.calls.length, env.COUPLES.stats.get, env.COUPLES.stats.put], [0, 0, 0]);
    await worker.scheduled({ scheduledTime: ist('2026-03-10T08:00:00') }, env, { waitUntil() {} });
    assert.equal(m.calls.length, 1); assert.equal(m.calls[0].url, a.subscription.endpoint);
    const plain = JSON.parse(await decrypt(new Uint8Array(m.calls[0].init.body), a.kp, a.pub, a.auth));
    assert.equal(plain.title, "Today's promise \u2665"); assert.equal(env.COUPLES.stats.put, 0, 'no writes per tick');
  } finally { m.restore(); }
  m = mockPush(410);
  try { await runReminders(env, ist('2026-03-11T08:00:00')); } finally { m.restore(); }
  const rec = JSON.parse(env.COUPLES.m.get('c:' + CID).value);
  assert.equal(rec.a, undefined); assert.ok(rec.b);
});

test('APP_KEYS are accepted alongside APP_KEY (rotation)', async () => {
  const env = { ...(await makeKeys()), APP_KEYS: ' next-key-456 , other-key-789' }, s = await subAt('a'), m = mockPush();
  try {
    for (const [k, st] of [[env.APP_KEY, 200], ['next-key-456', 200], ['other-key-789', 200], ['next-key', 401], ['', 401]]) {
      assert.equal((await worker.fetch(req('/send', { headers: { 'x-app-key': k }, body: { subscription: s.subscription } }), env)).status, st, k);
    }
  } finally { m.restore(); }
});

test('rate limit per IP for /send and /couple, resetting each minute', async () => {
  for (let i = 0; i < 30; i++) assert.equal(rateLimited('1.1.1.1', '/send', 1000), false);
  assert.equal(rateLimited('1.1.1.1', '/send', 2000), true);
  assert.equal(rateLimited('2.2.2.2', '/send', 2000), false);
  assert.equal(rateLimited('1.1.1.1', '/couple', 2000), false);
  assert.equal(rateLimited('1.1.1.1', '/send', 62000), false);
  const env = await makeKeys(); let last;
  for (let i = 0; i < 31; i++) last = await worker.fetch(req('/send', { headers: { 'cf-connecting-ip': '9.9.9.9', 'x-app-key': 'wrong' }, body: {} }), env);
  assert.equal(last.status, 429); assert.equal(last.headers.get('retry-after'), '60');
});
