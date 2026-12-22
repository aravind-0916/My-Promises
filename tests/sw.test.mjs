// Unit tests for the push + notificationclick handlers in sw.js (stubbed service-worker globals).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function load(clients = []) {
  const handlers = {}, shown = [], opened = [], messages = [];
  const self = {
    location: { host: 'localhost' },
    registration: { scope: 'https://aravind-0916.github.io/My-Promises/', showNotification: async (t, o) => shown.push({ t, o }) },
    clients: { matchAll: async () => clients.map((c) => ({ ...c, postMessage: (m) => messages.push({ to: c.url, m }), focus: async () => (c.focused = true) })), openWindow: async (u) => opened.push(u), claim() {} },
    addEventListener: (n, f) => (handlers[n] = f), skipWaiting() {},
  };
  vm.runInNewContext(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), { self, caches: {}, fetch() {}, URL, location: self.location, console });
  return { handlers, shown, opened, messages, self };
}
const waitable = async (fn, ev) => { let p; fn({ ...ev, waitUntil: (x) => (p = x) }); await p; };

test('cache name carries a version (bump on every release)', () => assert.match(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), /my-promises-v\d+/));

test('push shows a notification with icon, badge, per-promise tag and data.url', async () => {
  const { handlers, shown } = load();
  const data = { title: '💌 Stupid man sent you a promise to seal', body: 'x', url: 'https://aravind-0916.github.io/My-Promises/#letter=abc', tag: 'p-1' };
  await waitable(handlers.push, { data: { json: () => data, text: () => '' } });
  assert.equal(shown.length, 1);
  assert.equal(shown[0].t, data.title); assert.equal(shown[0].o.tag, 'p-1'); assert.equal(shown[0].o.data.url, data.url);
  assert.ok(shown[0].o.icon && shown[0].o.badge);
});

test('push with a broken payload still shows a notification (iOS requires one)', async () => {
  const { handlers, shown } = load();
  await waitable(handlers.push, { data: { json: () => { throw new Error('x'); }, text: () => 'hi' } });
  assert.equal(shown.length, 1); assert.equal(shown[0].o.body, 'hi');
});

test('push while the app is open also tells the app', async () => {
  const { handlers, messages } = load([{ url: 'https://aravind-0916.github.io/My-Promises/' }]);
  await waitable(handlers.push, { data: { json: () => ({ title: 't', url: 'U' }) } });
  assert.equal(JSON.stringify(messages[0].m), JSON.stringify({ type: 'push', url: 'U', title: 't', body: '' }));
});

test('notificationclick focuses an open app window and posts the letter link', async () => {
  const c = { url: 'https://aravind-0916.github.io/My-Promises/' };
  const { handlers, messages, opened } = load([c]); let closed = false;
  await waitable(handlers.notificationclick, { notification: { close: () => (closed = true), data: { url: 'https://aravind-0916.github.io/My-Promises/#letter=zz' } } });
  assert.ok(closed); assert.equal(c.focused, true); assert.equal(opened.length, 0);
  assert.equal(JSON.stringify(messages[0].m), JSON.stringify({ type: 'open', letter: 'https://aravind-0916.github.io/My-Promises/#letter=zz' }));
});

test('notificationclick opens the Home Screen app on the letter when no window is open', async () => {
  const { handlers, opened } = load([]);
  await waitable(handlers.notificationclick, { notification: { close() {}, data: { url: 'https://aravind-0916.github.io/My-Promises/#letter=zz' } } });
  assert.equal(JSON.stringify(opened), JSON.stringify(['https://aravind-0916.github.io/My-Promises/#letter=zz']));
});

/* ---------- caching and updates ---------- */
const ROOT = 'https://aravind-0916.github.io/My-Promises/';
function loadCache() {
  const handlers = {}, store = new Map(), added = [], state = { skipped: 0, deleted: [], subscribed: [], messages: [] };
  const cache = { addAll: async (rs) => { for (const r of rs) { added.push(r); store.set(r.url, 'cached:' + r.url); } }, match: async (k) => store.get(k) };
  const self = {
    location: { href: ROOT + 'sw.js' },
    registration: { scope: ROOT, pushManager: { subscribe: async (o) => state.subscribed.push(o) } },
    clients: { claim: async () => {}, matchAll: async () => [{ postMessage: (m) => state.messages.push(m) }] },
    addEventListener: (n, f) => (handlers[n] = f), skipWaiting: () => state.skipped++,
  };
  class Req { constructor(url, o = {}) { this.url = url; this.cache = o.cache; } }
  const caches = { open: async () => cache, keys: async () => ['my-promises-v19', 'my-promises-v20', 'another-app'], delete: async (k) => state.deleted.push(k) };
  vm.runInNewContext(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), { self, caches, fetch: async (r) => 'network:' + r.url, URL, Request: Req, console });
  return { handlers, store, added, state };
}
const fire = async (h, url, extra = {}) => { let p; h.fetch({ request: { url, method: 'GET', mode: 'no-cors', ...extra }, respondWith: (x) => (p = x) }); return p === undefined ? 'passthrough' : await p; };

test('install precaches every app file fresh, and does not skip waiting', async () => {
  const { handlers, added, state } = loadCache();
  await waitable(handlers.install, {});
  assert.equal(state.skipped, 0);
  assert.ok(added.every((r) => r.cache === 'reload'));
  const paths = added.map((r) => r.url.slice(ROOT.length));
  for (const f of ['', 'index.html', 'app.js', 'sound.js', 'envelope.js', 'js/splash.js', 'js/motion.js', 'js/store.js', 'js/art.js', 'js/art-worker.js', 'js/fx.js', 'js/mailbox.js', 'js/invite.js', 'js/sync.js', 'js/ux.js', 'js/features.js', 'js/debug.js', 'manifest.json']) assert.ok(paths.includes(f), f);
  for (const f of fs.readdirSync(new URL('../fonts', import.meta.url))) if (f.endsWith('.woff2')) assert.ok(paths.includes('fonts/' + f), f);
});

test('every precached file exists (one missing file would fail the whole install)', async () => {
  const { handlers, added } = loadCache();
  await waitable(handlers.install, {});
  const missing = added.map((r) => r.url.slice(ROOT.length) || 'index.html').filter((f) => !fs.existsSync(new URL('../' + f, import.meta.url)));
  assert.deepEqual(missing, []);
});

test('activate deletes only old versions of this app', async () => {
  const { handlers, state } = loadCache();
  await waitable(handlers.activate, {});
  assert.deepEqual(state.deleted, ['my-promises-v19']);
});

test('cache first for app files; navigations ignore the query; relay and other requests go to the network', async () => {
  const { handlers } = loadCache();
  await waitable(handlers.install, {});
  assert.equal(await fire(handlers, ROOT + 'app.js'), 'cached:' + ROOT + 'app.js');
  assert.equal(await fire(handlers, ROOT + '?debug=1', { mode: 'navigate' }), 'cached:' + ROOT + 'index.html');
  assert.equal(await fire(handlers, ROOT + 'index.html?x=1#letter=a', { mode: 'navigate' }), 'cached:' + ROOT + 'index.html');
  assert.equal(await fire(handlers, ROOT + 'app.js?v=2'), 'passthrough');
  assert.equal(await fire(handlers, ROOT + 'other.html', { mode: 'navigate' }), 'passthrough');
  assert.equal(await fire(handlers, 'https://promises-push.aravind-promises.workers.dev/health'), 'passthrough');
  assert.equal(await fire(handlers, ROOT + 'app.js', { method: 'POST' }), 'passthrough');
});

test("skipWaiting only when asked with {type:'skip'}", () => {
  const { handlers, state } = loadCache();
  handlers.message({ data: { type: 'other' } }); handlers.message({ data: null });
  assert.equal(state.skipped, 0);
  handlers.message({ data: { type: 'skip' } });
  assert.equal(state.skipped, 1);
});

test('pushsubscriptionchange subscribes again and tells the open app', async () => {
  const { handlers, state } = loadCache();
  await waitable(handlers.pushsubscriptionchange, { oldSubscription: { options: { applicationServerKey: 'KEY' } } });
  assert.equal(state.subscribed[0].applicationServerKey, 'KEY'); assert.equal(state.subscribed[0].userVisibleOnly, true);
  assert.equal(JSON.stringify(state.messages), '[{"type":"subscription"}]');
});

test('versioned script URLs of this release are served from the precache, other queries are not', async () => {
  const fs2 = await import('node:fs');
  const html = fs2.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const sw = fs2.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const release = sw.match(/my-promises-v(\d+)/)[1];
  const h = {}, self = { location: { href: 'https://x.test/app/sw.js', host: 'x.test' }, addEventListener: (n, f) => (h[n] = f), skipWaiting() {}, clients: {} };
  const caches = { open: async () => ({ match: async (k) => 'cache:' + k }) };
  vm.runInNewContext(sw, { self, caches, fetch: async (r) => 'network:' + r.url, URL, Request: function () {}, console });
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(scripts.length > 5);
  for (const s of scripts) assert.equal(await fire(h, 'https://x.test/app/' + s), 'cache:https://x.test/app/' + s.split('?')[0], s);
  assert.equal(await fire(h, 'https://x.test/app/app.js?v=' + (Number(release) + 1)), 'passthrough');
});
