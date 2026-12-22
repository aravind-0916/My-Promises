const { test, expect } = require('@playwright/test');
const H = require('./helpers');
const { boot, shot, stamp, writePromise, actionBtn, ceremonyDone, openEnvelope, state, expectClean } = H;

// The service worker is faked: Playwright's WebKit cannot intercept requests from a page a real worker controls.
// sw.js itself is covered by tests/sw.test.mjs.

const RELAY = 'https://relay.test';
const RELAY_CODE = RELAY + ' test-app-key-123';

/** Fake what only a real iPhone Home Screen app can do: standalone display, permission, push subscription. */
const fakePush = (tag) => () => {
  Object.defineProperty(navigator, 'standalone', { get: () => true });
  const sub = { endpoint: 'https://web.push.apple.com/fake-' + '__TAG__', expirationTime: null, keys: { p256dh: 'BPfake' + '__TAG__'.padEnd(80, 'x'), auth: 'auth' + '__TAG__'.padEnd(12, 'y') } };
  let current = null;
  let perm = 'default';
  // Linux WebKit's emulated iPhone has neither API, so provide them where missing
  window.Notification = window.Notification || function () {};
  window.PushManager = window.PushManager || function () {};
  Object.defineProperty(Notification, 'permission', { configurable: true, get: () => perm });
  Notification.requestPermission = async () => (perm = 'granted');
  const manager = { subscribe: async () => { current = { toJSON: () => sub }; return current; }, getSubscription: async () => current };
  const sw = new EventTarget();
  Object.assign(sw, { ready: Promise.resolve({ pushManager: manager }), register: async () => null, controller: null });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, get: () => sw });
};
const initFor = (tag) => `(${fakePush(tag).toString().replace(/__TAG__/g, tag)})()`;

async function relayMock(context) {
  const sent = [];
  await context.route(RELAY + '/**', async (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (!route.request().url().endsWith('/send')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, partner: null }) });
    sent.push({ headers: route.request().headers(), body: JSON.parse(route.request().postData() || '{}') });
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, status: 201 }) });
  });
  return sent;
}
/** What notificationclick does: the service worker posts the link to the open app. */
const click = (page, url) => page.evaluate((u) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'open', letter: u } })), url);

async function phone(browser, info, tag, opts = {}) {
  const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });
  const sent = await relayMock(ctx);
  const page = await ctx.newPage();
  await boot(page, { ...opts, extraInit: initFor(tag) });
  return { ctx, page, sent };
}
async function enable(page) {
  await page.click('#setBtn'); await expect(page.locator('#st')).toHaveClass(/open/); await page.waitForTimeout(350);
  await page.click('#pushOn');
  await expect(page.locator('#pushState')).toContainText('Notifications are on');
}

test('unsupported outside the Home Screen app: clear message, button does nothing harmful', async ({ page }) => {
  await boot(page);
  await page.click('#setBtn'); await page.waitForTimeout(300);
  await expect(page.locator('#pushState')).toContainText(/Home Screen|not supported/);
  await expect(page.locator('#pairBtn')).toBeDisabled();
  expect(page.errors).toEqual([]);
});

test('pair two phones, send for seal by push, seal, sealed-forever push, merge', async ({ browser }, info) => {
  const A = await phone(browser, info, 'A'), B = await phone(browser, info, 'B');
  const [a, b] = [A.page, B.page];

  // --- A: relay + enable + pairing link
  await a.click('#setBtn'); await a.waitForTimeout(350);
  await a.fill('#relayIn', RELAY_CODE); await a.click('#relaySave');
  await a.click('#st [data-close]');
  await enable(a);
  await shot(a, '19-settings-notifications', info);
  await a.click('#pairBtn');
  await expect.poll(() => a.evaluate(() => window.__shared.length)).toBe(1);
  const pairA = await a.evaluate(() => window.__shared[0].url);
  expect(pairA).toContain('#pair=');
  await a.click('#st [data-close]');
  const pl = JSON.parse(Buffer.from(pairA.split('#pair=')[1], 'base64url').toString()); // the relay travels with the link so the partner needs no setup
  expect(pl.r).toEqual({ url: RELAY, key: 'test-app-key-123' }); expect(pl.w).toBe('a');

  // --- B opens the pairing link: stores A's subscription, learns the relay, is "b"
  await b.goto('/index.html' + pairA.slice(pairA.indexOf('#'))); await b.waitForFunction(() => window.MP);
  await expect(b.locator('#toast')).toContainText('Paired with Stupid man');
  let sb = await state(b);
  expect(sb.push.partnerSub.endpoint).toContain('fake-A'); expect(sb.push.relay.url).toBe(RELAY); expect(sb.me).toBe('b');
  expect(new URL(b.url()).hash).toBe('');
  // B enables notifications -> B's own subscription is pushed back to A so pairing completes on both sides
  await enable(b);
  await expect.poll(() => B.sent.length).toBe(1);
  expect(B.sent[0].headers['x-app-key']).toBe('test-app-key-123');
  expect(B.sent[0].body.subscription.endpoint).toContain('fake-A');
  expect(B.sent[0].body.url).toContain('#pair=');
  await expect(b.locator('#pushState')).toContainText('Paired with Stupid man ✓');
  await b.click('#st [data-close]');
  // A taps that notification
  await click(a, B.sent[0].body.url);
  await expect.poll(async () => (await state(a)).push.partnerSub?.endpoint).toContain('fake-B');
  await a.click('#setBtn'); await a.waitForTimeout(350);
  await expect(a.locator('#pushState')).toContainText('Paired with Amazing Jan ✓');
  await a.click('#st [data-close]');

  // --- A writes, stamps ARAV, sends: a push goes to B's subscription, not the share sheet
  await writePromise(a, 'to hold your hand in every crowd');
  await a.click('#s1Next'); await stamp(a, 'A'); await a.click('#s2Next'); await a.click('#s3Send');
  await expect(a.locator('#stH')).toHaveText('Sent ♥');
  expect(A.sent).toHaveLength(1);
  const p1 = A.sent[0].body;
  expect(p1.subscription.endpoint).toContain('fake-B'); expect(p1.title).toBe('💌 Stupid man sent you a promise to seal');
  expect(p1.url).toContain('#letter='); expect(p1.tag).toMatch(/^p-/); expect(JSON.stringify(p1).length).toBeLessThan(3500);
  expect(await a.evaluate(() => window.__shared.length)).toBe(1); // just the earlier pairing share: the letter went by push, not the share sheet
  await shot(a, '20-sent-by-push', info);
  await actionBtn(a, 'Done').click(); await expectClean(a);

  // --- B taps the notification: the envelope opens in the app
  await click(b, p1.url);
  await expect(b.locator('#stH')).toContainText('a promise awaits your seal');
  await shot(b, '21-notification-opens-envelope', info);
  await openEnvelope(b);
  await actionBtn(b, 'Add my seal').click();
  await stamp(b, 'B'); await b.click('#s3Next');
  await ceremonyDone(b);
  // final seal -> "Sealed forever" push to A
  // B also sent one "opened your promise" receipt when she opened the envelope
  await expect.poll(() => B.sent.length).toBe(3);
  expect(B.sent[1].body.title).toBe('💌 Amazing Jan opened your promise'); expect(B.sent[1].body.url).toContain('#opened=');
  const p2 = B.sent[2].body;
  expect(p2.subscription.endpoint).toContain('fake-A'); expect(p2.title).toBe('Sealed forever ♥'); expect(p2.body).toContain('Amazing Jan sealed your promise'); expect(p2.url).toContain('#letter=');
  await actionBtn(b, 'Done').click(); await expectClean(b);

  // --- A taps it: merged as sealed, envelope shown, toast
  await click(a, p2.url);
  await expect(a.locator('#stH')).toHaveText('Sealed forever ♥');
  await expect(a.locator('#toast')).toContainText('Saved to your promises');
  await a.click('#stBack'); await expectClean(a);
  await expect(a.locator('#list .sealedCard')).toHaveCount(1);
  expect((await state(a)).list[0].mB.t).toBe('JAN');
  expect(a.errors).toEqual([]); expect(b.errors).toEqual([]);
  await A.ctx.close(); await B.ctx.close();
});

test('offline: the letter is queued, and the share sheet is still offered', async ({ browser }, info) => {
  const A = await phone(browser, info, 'A');
  const a = A.page;
  await A.ctx.unroute(RELAY + '/**');
  await A.ctx.route(RELAY + '/**', (r) => r.request().method() === 'OPTIONS' ? r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }) : r.abort());
  await a.evaluate((c) => { const s = MP.state; s.push = { mySub: { endpoint: 'https://web.push.apple.com/fake-A' }, partnerSub: { endpoint: 'https://web.push.apple.com/fake-B', keys: {} }, relay: { url: c.split(' ')[0], key: c.split(' ')[1] } }; MP.state = s; MP.save(); }, RELAY_CODE);
  await writePromise(a, 'fallback'); await a.click('#s1Next'); await stamp(a, 'A'); await a.click('#s2Next'); await a.click('#s3Send');
  await expect(a.locator('#stH')).toHaveText('Saved to send', { timeout: 10000 });
  expect((await state(a)).outbox[0].msg.url).toContain('#letter=');
  await actionBtn(a, 'Share link instead').click();
  await expect.poll(() => a.evaluate(() => window.__shared.length)).toBe(1);
  expect((await a.evaluate(() => window.__shared[0].url))).toContain('#letter=');
  await A.ctx.close();
});

test('a rejected push (bad key) falls back to the share sheet', async ({ browser }, info) => {
  const A = await phone(browser, info, 'A');
  const a = A.page;
  await A.ctx.unroute(RELAY + '/**');
  await A.ctx.route(RELAY + '/**', (r) => r.request().method() === 'OPTIONS' ? r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }) : r.fulfill({ status: 401, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"ok":false}' }));
  await a.evaluate((c) => { const s = MP.state; s.push = { mySub: { endpoint: 'https://web.push.apple.com/fake-A' }, partnerSub: { endpoint: 'https://web.push.apple.com/fake-B', keys: {} }, relay: { url: c.split(' ')[0], key: c.split(' ')[1] } }; MP.state = s; MP.save(); }, RELAY_CODE);
  await writePromise(a, 'fallback'); await a.click('#s1Next'); await stamp(a, 'A'); await a.click('#s2Next'); await a.click('#s3Send');
  await expect(actionBtn(a, 'Send to Amazing Jan')).toBeVisible({ timeout: 10000 });
  await actionBtn(a, 'Send to Amazing Jan').click();
  await expect.poll(() => a.evaluate(() => window.__shared.length)).toBe(1);
  expect((await state(a)).outbox).toEqual([]);
  await A.ctx.close();
});

test('a push arriving while someone is mid-edit never interrupts them', async ({ page }) => {
  await boot(page, { extraInit: initFor('A') });
  await writePromise(page, 'half written');
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'push', url: location.origin + '/#letter=zzz' } })));
  expect(await page.evaluate(() => MP.stack())).toEqual(['ed']);
  await expect(page.locator('#ptext')).toHaveValue('half written');
});
