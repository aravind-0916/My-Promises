// Shared by mailbox.spec.js and invite.spec.js.
const crypto = require('crypto');
// the address built into the app: a new phone knows no other. Every request to it is answered here, nothing leaves the machine.
const RELAY = 'https://promises-push.aravind-promises.workers.dev', KEY = 'test-app-key-123';
const b64u = (b) => Buffer.from(b).toString('base64url');
function subscription(tag) {
  const e = crypto.createECDH('prime256v1'); e.generateKeys();
  return { endpoint: 'https://web.push.apple.com/fake-' + tag, expirationTime: null, keys: { p256dh: b64u(e.getPublicKey()), auth: b64u(crypto.randomBytes(16)) } };
}
/** The real Worker code over a real SQLite; Apple's answer is faked and nothing is ever shown on a phone. */
async function makeServer() {
  const [{ default: worker }, { fakeD1 }] = await Promise.all([import('../../worker/worker.js'), import('../d1.mjs')]);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' });
  const srv = { posts: [], ip: '', calls: [], old: false, gone: [], pushes: [], sync: [], bodies: [], down: false, DB: fakeD1() };
  const env = { VAPID_PRIVATE_KEY: privateKey.export({ format: 'jwk' }).d, VAPID_PUBLIC_KEY: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')])), VAPID_SUBJECT: 'mailto:test@example.com', APP_KEY: KEY, ALLOWED_ORIGIN: 'http://localhost:4173', DB: srv.DB };
  globalThis.fetch = async (url) => { srv.pushes.push(String(url)); return new Response('', { status: srv.gone.includes(String(url)) ? 410 : 201 }); }; // Apple says yes, and nobody ever sees it
  srv.attach = (ctx) => ctx.route(RELAY + '/**', async (route) => {
    if (srv.down) return route.abort();
    const q = route.request(), h = q.headers();
    const path = new URL(q.url()).pathname; srv.calls.push(path); srv.posts.push(q.postData() || '');
    if (srv.old && path !== '/send') return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"ok":false,"error":"not found"}' });
    if (path === '/sync') { srv.sync.push(JSON.parse(q.postData())); srv.bodies.push(q.postData()); }
    const r = await worker.fetch(new Request(q.url(), { method: q.method(), headers: { origin: 'http://localhost:4173', 'content-type': 'application/json', 'x-app-key': h['x-app-key'] || '', ...(srv.ip ? { 'cf-connecting-ip': srv.ip } : {}) }, body: q.method() === 'POST' ? q.postData() : undefined }), env);
    return route.fulfill({ status: r.status, headers: { ...Object.fromEntries(r.headers), 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, body: await r.text() });
  });
  return srv;
}
/** What only a Home Screen app on an iPhone has. `json` = its push subscription; `perm` 'default' = not asked yet. */
const fakePush = (json, perm = 'granted') => `(${(json, perm0) => {
  let perm = perm0, current = perm0 === 'granted' ? json : null;
  Object.defineProperty(navigator, 'standalone', { get: () => true });
  window.PushManager = window.PushManager || function () {};
  window.Notification = window.Notification || function () {};
  Object.defineProperty(window.Notification, 'permission', { configurable: true, get: () => perm });
  window.Notification.requestPermission = async () => (perm = 'granted');
  const sub = { toJSON: () => json }, sw = new EventTarget();
  Object.assign(sw, { ready: Promise.resolve({ pushManager: { getSubscription: async () => current && sub, subscribe: async () => { current = json; return sub; } } }), register: async () => null, controller: null });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, get: () => sw });
}})(${JSON.stringify(json)}, ${JSON.stringify(perm)})`;

module.exports = { RELAY, KEY, subscription, makeServer, fakePush };
