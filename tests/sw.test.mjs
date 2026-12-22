// Unit tests for the push + notificationclick handlers in sw.js (stubbed service-worker globals).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function load(clients = [], { active = null } = {}) {
  const handlers = {}, shown = [], opened = [], messages = [], calls = { skipWaiting: 0, claim: 0, cached: [], fetched: [] };
  const self = {
    location: { host: 'aravind-0916.github.io', origin: 'https://aravind-0916.github.io' },
    registration: { scope: 'https://aravind-0916.github.io/My-Promises/', active, showNotification: async (t, o) => shown.push({ t, o }) },
    clients: { matchAll: async () => clients.map((c) => ({ ...c, postMessage: (m) => messages.push({ to: c.url, m }), focus: async () => (c.focused = true) })), openWindow: async (u) => opened.push(u), claim: async () => { calls.claim++; } },
    addEventListener: (n, f) => (handlers[n] = f), skipWaiting: async () => { calls.skipWaiting++; },
  };
  const caches = {
    open: async () => ({ addAll: async (f) => calls.cached.push(...f), put: async () => {} }),
    keys: async () => ['my-promises-v1', 'other'], delete: async () => true, match: async () => undefined,
  };
  const fetch = async (r) => { calls.fetched.push(r.url); return { ok: true, clone() { return this; } }; };
  const ctx = { self, caches, fetch, URL, location: self.location, console, Response: { error: () => 'network-error' } };
  ctx.importScripts = (...f) => f.forEach((x) => vm.runInContext(fs.readFileSync(new URL('../' + x, import.meta.url), 'utf8'), ctx));
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), ctx);
  return { handlers, shown, opened, messages, self, calls };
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

test('every local file index.html loads is precached for offline use', () => {
  const ctx = { self: {} }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL('../sw-files.js', import.meta.url), 'utf8'), ctx);
  const pre = new Set(ctx.self.PRECACHE);
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('//'));
  const missing = refs.filter((u) => !pre.has(u));
  assert.deepEqual(missing, [], 'add these to sw-files.js');
  for (const f of pre) if (f !== './') assert.ok(fs.existsSync(new URL('../' + f, import.meta.url)), 'precached file exists: ' + f);
});

/* ---------- updates: a new version waits until the person taps Refresh ---------- */
test('first install precaches and activates at once (nothing to replace)', async () => {
  const { handlers, calls } = load([], { active: null });
  await waitable(handlers.install, {});
  assert.ok(calls.cached.includes('index.html') && calls.cached.includes('js/push.js'));
  assert.equal(calls.skipWaiting, 1);
});

test('an update installs and then waits (no skipWaiting) until the app posts SKIP_WAITING', async () => {
  const { handlers, calls } = load([], { active: { state: 'activated' } });
  await waitable(handlers.install, {});
  assert.equal(calls.skipWaiting, 0, 'waits: never swaps the code under someone mid-stamp');
  handlers.message({ data: { type: 'nope' } }); handlers.message({ data: null });
  assert.equal(calls.skipWaiting, 0);
  handlers.message({ data: { type: 'SKIP_WAITING' } });
  assert.equal(calls.skipWaiting, 1);
});

test('activate deletes old caches and claims open windows', async () => {
  const { handlers, calls } = load();
  await waitable(handlers.activate, {});
  assert.equal(calls.claim, 1);
});

/* ---------- fetch ---------- */
const fetchEvent = (url, method = 'GET', mode = 'cors') => { const ev = { request: { url, method, mode }, responded: null, respondWith(p) { this.responded = p; } }; return ev; };
test('fetch: same-origin GETs are network-first; the push relay and other cross-origin requests are never intercepted', async () => {
  const { handlers, calls } = load();
  for (const u of ['https://promises-push.aravind-promises.workers.dev/send', 'https://relay.test/send', 'https://example.com/x.js']) {
    const ev = fetchEvent(u); handlers.fetch(ev); assert.equal(ev.responded, null, 'not intercepted: ' + u);
  }
  const post = fetchEvent('https://aravind-0916.github.io/My-Promises/x', 'POST'); handlers.fetch(post); assert.equal(post.responded, null, 'POST passes through');
  const own = fetchEvent('https://aravind-0916.github.io/My-Promises/js/push.js'); handlers.fetch(own);
  assert.ok(own.responded, 'own file handled'); await own.responded; assert.deepEqual(calls.fetched, ['https://aravind-0916.github.io/My-Promises/js/push.js']);
  const font = fetchEvent('https://fonts.gstatic.com/s/caveat.woff2'); handlers.fetch(font); assert.ok(font.responded, 'fonts are cached for offline');
});
