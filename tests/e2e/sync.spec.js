// js/sync.js against the real app, with a mocked relay and faked iOS push APIs.
const { test, expect } = require('@playwright/test');
const H = require('./helpers');
const { boot, state, sealedPromise, openEnvelope } = H;

const RELAY = 'https://relay.test';
const KEY = 'test-app-key-123';
const sub = (t) => ({ endpoint: 'https://web.push.apple.com/fake-' + t, expirationTime: null, keys: { p256dh: 'BP' + t, auth: 'au' + t } });
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const dec = (url) => JSON.parse(Buffer.from(url.split('=').pop(), 'base64url').toString());

/** Fake the Home Screen app: standalone, permission already granted, a push subscription called `tag`. No service worker needed. */
function fakePush({ tag, granted }) {
  const json = { endpoint: 'https://web.push.apple.com/fake-' + tag, expirationTime: null, keys: { p256dh: 'BP' + tag, auth: 'au' + tag } };
  let current = null, perm = granted ? 'granted' : 'default';
  Object.defineProperty(navigator, 'standalone', { get: () => true });
  window.PushManager = window.PushManager || function () {};
  window.Notification = window.Notification || function () {};
  Object.defineProperty(window.Notification, 'permission', { configurable: true, get: () => perm });
  window.Notification.requestPermission = async () => (perm = 'granted');
  const reg = { pushManager: { getSubscription: async () => current, subscribe: async () => (current = { toJSON: () => json }) } };
  const sw = new EventTarget();
  Object.assign(sw, { ready: Promise.resolve(reg), register: async () => null, controller: null });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, get: () => sw });
}

async function relay(page, opts = {}) {
  const r = { send: [], couple: [], leave: [], mode: 'ok', coupleStatus: 200, partner: null, ...opts };
  await page.route(RELAY + '/**', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-type': 'application/json' };
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const body = JSON.parse(req.postData() || '{}'), path = new URL(req.url()).pathname;
    const reply = (status, j) => route.fulfill({ status, headers, body: JSON.stringify(j) });
    if (path === '/couple/leave') { r.leave.push(body); return reply(200, { ok: true }); }
    if (path === '/couple') { r.couple.push(body); return reply(r.coupleStatus, r.coupleStatus === 200 ? { ok: true, partner: r.partner } : { ok: false, error: 'not found' }); }
    r.send.push({ ...body, key: req.headers()['x-app-key'] });
    if (r.mode === 'offline') return route.abort();
    if (r.mode === '401') return reply(401, { ok: false });
    if (r.mode === 'gone' && body.subscription.endpoint.endsWith('-B')) return reply(200, { ok: false, status: 410, gone: true });
    if (r.mode === 'busy') return reply(200, { ok: false, status: 429, gone: false });
    return reply(200, { ok: true, status: 201 });
  });
  return r;
}
const pairedData = (extra = {}, push = {}) => ({
  names: { a: 'Stupid man', b: 'Amazing Jan' }, seals: { a: 'ARAV', b: 'JAN' }, me: 'a', list: [sealedPromise('s1', 'to always share')],
  push: { mySub: sub('A'), partnerSub: sub('B'), relay: { url: RELAY, key: KEY }, announced: true, ...push }, couple: 'c'.repeat(32), ...extra,
});
const open = async (page, data, { granted = true } = {}) => boot(page, { data, extraInit: `(${fakePush})(${JSON.stringify({ tag: 'A', granted })})` });
const settings = async (page) => { await page.click('#setBtn'); await expect(page.locator('#pushState')).toBeVisible(); await page.waitForTimeout(400); };
const msg = { title: 't', body: 'b', url: 'u', tag: 'p-9' };
const send = (page, m = msg) => page.evaluate((x) => Sync.send(x), m);

test('retry queue: network and 429 are queued (deduped by tag), 401 is not, flush on reconnect', async ({ page }) => {
  const r = await relay(page);
  await open(page, pairedData());
  r.mode = 'offline';
  expect(await send(page)).toMatchObject({ ok: false, queued: true });
  r.mode = 'busy';
  expect(await send(page, { ...msg, body: 'newer' })).toMatchObject({ ok: false, queued: true, status: 429 });
  let s = await state(page);
  expect(s.outbox).toHaveLength(1); expect(s.outbox[0].msg.body).toBe('newer');
  r.mode = '401';
  expect(await send(page, { ...msg, tag: 'other' })).toMatchObject({ ok: false, queued: false, status: 401 });
  r.mode = 'ok'; r.send.length = 0;
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect.poll(async () => (await state(page)).outbox.length).toBe(0);
  expect(r.send.map((x) => x.body)).toEqual(['newer']);
  expect(page.errors.filter((e) => !/401|Failed to load/.test(e))).toEqual([]);
});

test('retry queue: capped, and items older than three days are dropped', async ({ page }) => {
  const r = await relay(page, { mode: 'offline' });
  const old = { msg: { ...msg, tag: 'old', body: 'stale' }, at: Date.now() - 4 * 864e5 };
  await open(page, pairedData({ outbox: [old] }));
  await page.evaluate(async () => { for (let i = 0; i < 25; i++) await Sync.send({ title: 't', body: String(i), url: '', tag: 'n' + i }); });
  const s = await state(page);
  expect(s.outbox).toHaveLength(20); expect(s.outbox.some((x) => x.msg.tag === 'old')).toBe(false); expect(s.outbox[19].msg.tag).toBe('n24');
  expect(r.send.some((x) => x.body === 'stale')).toBe(false);
});

test('gone partner: marked once, nothing more is sent, Re-pair clears it', async ({ page }) => {
  const r = await relay(page, { mode: 'gone' });
  await open(page, pairedData());
  expect(await send(page)).toMatchObject({ ok: false, gone: true, queued: false });
  expect((await state(page)).push.partnerGone).toBe(true);
  expect(await page.evaluate(() => Sync.paired())).toBe(false);
  const n = r.send.length;
  expect(await send(page)).toMatchObject({ gone: true });
  expect(r.send.length).toBe(n);
  await settings(page);
  await expect(page.locator('#pushState')).toContainText('stopped receiving');
  await expect(page.locator('#pairBtn')).toHaveText('Re-pair');
  await page.evaluate((o) => Sync.applyPair(o), { w: 'b', s: sub('C'), b: 1 });
  expect((await state(page)).push.partnerGone).toBeUndefined();
  expect(await send(page)).toMatchObject({ ok: true });
});

test('gone partner: a newer subscription on the relay is used at once', async ({ page }) => {
  const r = await relay(page, { mode: 'gone' });
  await open(page, pairedData({}, { relayPartner: sub('B').endpoint }));
  r.partner = sub('B2');
  expect(await send(page)).toMatchObject({ ok: true });
  expect((await state(page)).push.partnerSub.endpoint).toContain('fake-B2');
});

test('launch re-subscribes a changed subscription, tells the partner once and registers the couple', async ({ page }) => {
  const r = await relay(page);
  await open(page, pairedData({}, { mySub: sub('OLD') }));
  await expect.poll(() => r.send.length).toBe(1);
  expect(r.send[0].tag).toBe('pair');
  expect(dec(r.send[0].url)).toMatchObject({ w: 'a', b: 1, c: 'c'.repeat(32), s: { endpoint: sub('A').endpoint } });
  await expect.poll(async () => (await state(page)).push.announced).toBe(true);
  await expect.poll(() => r.couple.length).toBeGreaterThan(0);
  expect(r.couple[0]).toMatchObject({ couple: 'c'.repeat(32), who: 'a', subscription: { endpoint: sub('A').endpoint } });
  await page.reload(); await page.waitForFunction(() => window.Sync);
  await page.waitForTimeout(400);
  expect(r.send.length).toBe(1);
});

test('pairing: idempotent, key rotation for the same url only, couple id adopted, own link ignored', async ({ page }) => {
  const r = await relay(page);
  await open(page, pairedData());
  const apply = (o) => page.evaluate((x) => Sync.applyPair(x), o);
  const link = { w: 'b', s: sub('B'), b: 1, c: 'd'.repeat(32), r: { url: 'https://evil.example', key: 'evil-key-000' } };
  await apply(link); await apply(link);
  let s = await state(page);
  expect(s.push.relay).toEqual({ url: RELAY, key: KEY }); expect(s.couple).toBe('c'.repeat(32)); // crossing replies settle on the smaller id
  await apply({ w: 'b', s: sub('B'), c: 'd'.repeat(32), r: { url: RELAY + '/', key: 'rotated-key-456' } });
  s = await state(page);
  expect(s.push.relay).toEqual({ url: RELAY, key: 'rotated-key-456' }); expect(s.couple).toBe('d'.repeat(32));
  await expect.poll(() => r.leave.length).toBe(1);
  expect(await apply({ w: 'b', s: sub('A') })).toBe(true);
  expect((await state(page)).push.partnerSub.endpoint).toBe(sub('B').endpoint);
  expect(await apply({ w: 'b', s: { endpoint: 'http://x' } })).toBe(false);
});

test('unpair needs two taps, leaves the relay record and clears the queue', async ({ page }) => {
  const r = await relay(page);
  await open(page, pairedData());
  await settings(page);
  await page.click('#unpairBtn');
  await expect(page.locator('#unpairBtn')).toHaveText('Tap again to unpair');
  await page.click('#unpairBtn');
  await expect(page.locator('#unpairBtn')).toBeHidden();
  const s = await state(page);
  expect(s.push.partnerSub).toBeUndefined(); expect(s.couple).toBe(''); expect(s.push.mySub).toBeTruthy(); expect(s.push.relay).toBeTruthy();
  await expect.poll(() => r.leave).toEqual([{ couple: 'c'.repeat(32), who: 'a' }]);
});

test('daily opt-in: saved, rounded to 5 minutes, posted to the relay', async ({ page }) => {
  const r = await relay(page);
  await open(page, pairedData({ since: '2024-02-14' }));
  await settings(page);
  await page.locator('#dailyOn').check();
  await page.locator('#dailyTime').fill('07:43'); await page.locator('#dailyTime').dispatchEvent('change');
  await expect(page.locator('#annivOn')).toHaveCount(0);
  await expect.poll(async () => (await state(page)).daily).toEqual({ on: true, time: '07:45', anniv: false });
  await expect.poll(() => r.couple.at(-1)?.prefs).toEqual({ daily: true, time: '07:45', anniv: false, since: '2024-02-14' });
  await expect(page.locator('#dailyNote')).toContainText('Scheduled');
});

test('an old relay (404) is explained, and pushes still work', async ({ page }) => {
  await relay(page, { coupleStatus: 404 });
  await open(page, pairedData({ daily: { on: true, time: '08:00', anniv: false } }));
  await settings(page);
  await expect(page.locator('#dailyNote')).toContainText('older version');
  expect(await send(page)).toMatchObject({ ok: true });
});

test('opened receipt and reactions arriving by link are stored once', async ({ page }) => {
  await relay(page);
  await open(page, pairedData());
  const at = Date.now();
  const opened = '#opened=' + enc({ id: 's1', at }), react = '#react=' + enc({ id: 's1', r: 'hug', at, from: 'b' });
  await page.evaluate(([o, x]) => { MP.handleUrl(o); MP.handleUrl(o); MP.handleUrl(x, { fromPush: true }); MP.handleUrl(x); }, [opened, react]);
  const p = (await state(page)).list[0];
  expect(p.openedAt).toBe(at); expect(p.reactions).toEqual([{ r: 'hug', from: 'b', at }]);
  await page.click('#list .item'); await openEnvelope(page);
  await expect(page.locator('.sy-info')).toContainText('Opened by Amazing Jan');
  await expect(page.locator('.sy-info')).toContainText('🤗');
});

test('sending a reaction pushes a #react link', async ({ page }) => {
  const r = await relay(page);
  await open(page, pairedData());
  await page.click('#list .item'); await openEnvelope(page);
  await page.getByRole('button', { name: 'Send a kiss' }).click();
  await expect.poll(() => r.send.length).toBe(1);
  expect(r.send[0].url).toContain('#react='); expect(dec(r.send[0].url)).toMatchObject({ id: 's1', r: 'kiss', from: 'a' });
  expect(r.send[0].title).toContain('Stupid man sent you a kiss');
});

test('opening a received letter sends one receipt', async ({ page }) => {
  const r = await relay(page);
  await open(page, pairedData({ list: [] }));
  const letter = { v: 1, id: 'L1', t: 'hello', n: '', w: 'both', c: 1, z: 2, f: 'b', na: 'Stupid man', nb: 'Amazing Jan', sa: 'ARAV', sb: 'JAN', A: H.rA, B: H.rB };
  for (let i = 0; i < 2; i++) {
    await page.evaluate((u) => MP.handleUrl(u), '#letter=' + enc(letter));
    await openEnvelope(page);
    await page.click('#stBack');
  }
  await expect.poll(() => r.send.length).toBe(1);
  expect(r.send[0].title).toBe('💌 Stupid man opened your promise'); expect(r.send[0].url).toContain('#opened=');
  expect((await state(page)).list[0].openedSent).toBe(true);
});
