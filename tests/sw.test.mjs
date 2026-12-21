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
  const ctx = { self, caches: {}, fetch() {}, URL, location: self.location, console };
  ctx.importScripts = (...f) => f.forEach((x) => vm.runInContext(fs.readFileSync(new URL('../' + x, import.meta.url), 'utf8'), ctx));
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), ctx);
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
