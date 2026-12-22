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

/* ---------- mailbox, key rotation, rate limiting ---------- */
import { purge, network, rateLimited, KEEP_MS } from '../worker/worker.js';
import { fakeD1 } from './d1.mjs';

const BOX = 'ab'.repeat(32), A = 'a1'.repeat(12), B = 'b2'.repeat(12), ID = (n) => String(n).padStart(32, '0');
const subAt = async (n) => { const s = await makeSubscription(); s.subscription.endpoint = ENDPOINT + '-' + n; return s; };
const sync = (env, body, path = '/sync', headers = {}) => worker.fetch(req(path, { headers: { 'x-app-key': env.APP_KEY, ...headers }, body }), env);
const got = async (env, body) => (await sync(env, body)).json();

test('/sync needs key, origin, valid ids and the database', async () => {
  const env = { ...(await makeKeys()), DB: fakeD1() }, body = { box: BOX, dev: A, since: 0, items: [{ id: ID(1), data: 'AAAA' }] };
  assert.equal((await sync(env, body, '/sync', { 'x-app-key': 'no' })).status, 401);
  assert.equal((await sync(env, body, '/sync', { origin: 'https://evil.example' })).status, 403);
  for (const bad of [{ box: 'short' }, { box: undefined }, { dev: "x' OR 1=1" }, { since: -1 }, { since: '5' }, { items: 'x' }, { items: [{ id: 'nope', data: 'AAAA' }] }, { items: [{ id: ID(1), data: '{"text":"plain"}' }] }, { items: [{ id: ID(1), data: 'A'.repeat(8001) }] }, { items: Array(51).fill({ id: ID(1), data: 'AAAA' }) }]) assert.equal((await sync(env, { ...body, ...bad })).status, 400, JSON.stringify(bad).slice(0, 60));
  assert.equal((await sync({ ...env, DB: undefined }, body)).status, 501);
  assert.equal((await sync({ ...env, DB: { prepare() { throw new Error('quota'); } } }, body)).status, 503);
  assert.equal(env.DB.count(), 0);
  const h = await (await worker.fetch(req('/health', { method: 'GET' }), env)).json(); assert.equal(h.mailbox, true);
});

test('/sync gives each phone what the others stored, once, newest version only', async () => {
  const env = { ...(await makeKeys()), DB: fakeD1() };
  assert.deepEqual(await got(env, { box: BOX, dev: A, since: 0, items: [{ id: ID(1), data: 'one' }, { id: ID(2), data: 'two' }] }), { ok: true, items: [], cursor: 0, more: false }, 'never my own');
  const r = await got(env, { box: BOX, dev: B, since: 0, items: [{ id: ID(1), data: 'hers' }] });
  assert.deepEqual(r.items.map((i) => [i.id, i.data]), [[ID(1), 'one'], [ID(2), 'two']]);
  assert.deepEqual((await got(env, { box: BOX, dev: B, since: r.cursor })).items, [], 'nothing twice');
  assert.deepEqual((await got(env, { box: BOX, dev: A, since: 0 })).items.map((i) => i.data), ['hers']);
  await got(env, { box: BOX, dev: A, since: 0, items: [{ id: ID(1), data: 'one-b' }] });
  assert.equal(env.DB.count(), 3, 'replaced, not added');
  const r2 = await got(env, { box: BOX, dev: B, since: r.cursor }); assert.deepEqual(r2.items.map((i) => i.data), ['one-b']); assert.ok(r2.cursor > r.cursor);
  assert.deepEqual((await got(env, { box: 'cd'.repeat(32), dev: B, since: 0 })).items, [], 'other couples see nothing');
});

test('/sync pages long books', async () => {
  const env = { ...(await makeKeys()), DB: fakeD1() };
  for (let k = 0; k < 5; k++) await got(env, { box: BOX, dev: A, items: Array.from({ length: 50 }, (_, i) => ({ id: ID(k * 50 + i), data: 'x' + (k * 50 + i) })) });
  let since = 0, all = [], r; do { r = await got(env, { box: BOX, dev: B, since }); all.push(...r.items.map((i) => i.data)); since = r.cursor; } while (r.more);
  assert.equal(all.length, 250); assert.equal(new Set(all).size, 250);
});

test('/sync/leave removes only that phone; the daily job deletes what is older than 30 days', async () => {
  const env = { ...(await makeKeys()), DB: fakeD1() }, now = Date.now();
  await got(env, { box: BOX, dev: A, items: [{ id: ID(1), data: 'a' }] }); await got(env, { box: BOX, dev: B, items: [{ id: ID(1), data: 'b' }] });
  assert.equal((await sync(env, { box: BOX, dev: A }, '/sync/leave')).status, 200); assert.equal(env.DB.count(), 1);
  await purge(env, now + KEEP_MS - 60000); assert.equal(env.DB.count(), 1);
  await worker.scheduled({ scheduledTime: now + KEEP_MS + 60000 }, env); assert.equal(env.DB.count(), 0);
});

test('/sync reads use the indexes, not a table scan', async () => {
  const plan = fakeD1().plan('SELECT seq, id, data FROM mailbox WHERE box = ? AND seq > ? AND dev <> ? ORDER BY seq LIMIT ?');
  assert.match(plan, /USING INDEX mailbox_seq/); assert.doesNotMatch(plan, /SCAN|TEMP B-TREE/);
});

const inv = (env, path, body, headers = {}) => worker.fetch(req(path, { headers, body }), env);
const keyed = (env) => ({ 'x-app-key': env.APP_KEY });
test('/invite: storing needs the key, opening does not; a link stays until it is done, a short code works once', async () => {
  const env = { ...(await makeKeys()), DB: fakeD1() }, link = 'aa'.repeat(32), code = 'bb'.repeat(32);
  assert.equal((await inv(env, '/invite', { id: link, data: 'x' })).status, 401);
  assert.equal((await inv(env, '/invite', { id: link, data: 'x' }, { ...keyed(env), origin: 'https://evil.example' })).status, 403);
  for (const bad of [{ id: 'aa', data: 'x' }, { id: link }, { id: link, data: '{"c":"plain"}' }, { id: link, data: 'A'.repeat(4001) }]) assert.equal((await inv(env, '/invite', bad, keyed(env))).status, 400);
  const t = Date.now(), r = await (await inv(env, '/invite', { id: link, data: 'sealed' }, keyed(env))).json(); assert.ok(Math.abs(r.exp - t - 7 * 864e5) < 5000);
  const c = await (await inv(env, '/invite', { id: code, data: 'once' , once: true }, keyed(env))).json(); assert.ok(Math.abs(c.exp - t - 15 * 60000) < 5000);
  assert.equal((await inv(env, '/invite', { id: link, data: 'other' }, keyed(env))).status, 409, 'never overwritten');
  for (let i = 0; i < 2; i++) assert.deepEqual(await (await inv(env, '/invite/open', { id: link })).json(), { ok: true, data: 'sealed' });
  assert.equal((await inv(env, '/invite/done', { id: link })).status, 200);
  const gone = await inv(env, '/invite/open', { id: link }); assert.equal(gone.status, 410); assert.equal((await gone.json()).error, 'used');
  assert.deepEqual((await Promise.all([1, 2].map(() => inv(env, '/invite/open', { id: code })))).map((x) => x.status).sort(), [200, 410], 'two phones at once: one gets it');
  assert.deepEqual(env.DB.invites().map((x) => x.data), ['', '']);
  assert.equal((await inv(env, '/invite/open', { id: 'cc'.repeat(32) })).status, 404);
  assert.equal((await inv({ ...env, DB: undefined }, '/invite/open', { id: link })).status, 501);
});
test('/invite: expired details are refused and then deleted', async () => {
  const env = { ...(await makeKeys()), DB: fakeD1() }, id = 'aa'.repeat(32);
  await inv(env, '/invite', { id, data: 'x' }, keyed(env)); env.DB.exec('UPDATE invites SET exp = ' + (Date.now() - 1));
  const r = await inv(env, '/invite/open', { id }); assert.equal(r.status, 410); assert.equal((await r.json()).error, 'expired');
  await purge(env); assert.equal(env.DB.invites().length, 0);
});
test('/invite/open: tries are limited per network, for whole IPv6 lines too, and no address is stored', async () => {
  const env = { ...(await makeKeys()), DB: fakeD1() };
  let last; for (let i = 0; i < 13; i++) { last = await inv(env, '/invite/open', { id: 'cc'.repeat(32) }, { 'cf-connecting-ip': `2401:4900:1:2:${i}::5` }); if (i < 12) assert.equal(last.status, 404, String(i)); }
  assert.equal(last.status, 429);
  assert.equal((await inv(env, '/invite/open', { id: 'cc'.repeat(32) }, { 'cf-connecting-ip': '198.51.100.9' })).status, 404);
  assert.ok(!/2401|198\.51/.test(env.DB.dump()));
  assert.equal(network('2401:4900:0001:2::7'), network('2401:4900:1:2:ffff:1:2:3')); assert.notEqual(network('2401:4900:1:3::7'), network('2401:4900:1:2::7')); assert.equal(network('1.2.3.4'), '1.2.3.4');
  await purge(env, Date.now() + 3600000); assert.ok(!env.DB.dump().includes('"who"'));
});

test('APP_KEYS are accepted alongside APP_KEY (rotation)', async () => {
  const env = { ...(await makeKeys()), APP_KEYS: ' next-key-456 , other-key-789' }, s = await subAt('a'), m = mockPush();
  try {
    for (const [k, st] of [[env.APP_KEY, 200], ['next-key-456', 200], ['other-key-789', 200], ['next-key', 401], ['', 401]]) {
      assert.equal((await worker.fetch(req('/send', { headers: { 'x-app-key': k }, body: { subscription: s.subscription } }), env)).status, st, k);
    }
  } finally { m.restore(); }
});

test('rate limit per IP per route, resetting each minute', async () => {
  for (let i = 0; i < 30; i++) assert.equal(rateLimited('1.1.1.1', '/send', 1000), false);
  assert.equal(rateLimited('1.1.1.1', '/send', 2000), true);
  assert.equal(rateLimited('2.2.2.2', '/send', 2000), false);
  assert.equal(rateLimited('1.1.1.1', '/sync', 2000), false);
  assert.equal(rateLimited('1.1.1.1', '/send', 62000), false);
  const env = await makeKeys(); let last;
  for (let i = 0; i < 31; i++) last = await worker.fetch(req('/send', { headers: { 'cf-connecting-ip': '9.9.9.9', 'x-app-key': 'wrong' }, body: {} }), env);
  assert.equal(last.status, 429); assert.equal(last.headers.get('retry-after'), '60');
});
