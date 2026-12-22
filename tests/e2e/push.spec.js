const { test, expect } = require('@playwright/test');
const H = require('./helpers');
const { boot, shot, stamp, writePromise, actionBtn, ceremonyDone, openEnvelope, state, expectClean, sealedPromise } = H;

test.use({ serviceWorkers: 'allow' }); // real service worker so navigator.serviceWorker.ready resolves

const RELAY = 'https://relay.test';
const KEY = 'test-app-key-123';
const RELAY_CODE = RELAY + ' ' + KEY;

/** Fake what only a real iPhone Home Screen app can do: standalone display, permission, push subscription.
 *  opts.granted: permission already granted; opts.subscribed: the browser already holds this subscription. */
const fakePush = (tag, opts) => {
  Object.defineProperty(navigator, 'standalone', { get: () => true });
  const sub = { endpoint: 'https://web.push.apple.com/fake-' + tag, expirationTime: null, keys: { p256dh: 'BPfake' + tag.padEnd(80, 'x'), auth: 'auth' + tag.padEnd(12, 'y') } };
  let current = opts.subscribed ? { toJSON: () => sub } : null;
  let perm = opts.granted ? 'granted' : 'default';
  Object.defineProperty(Notification, 'permission', { get: () => perm });
  Notification.requestPermission = async () => (perm = 'granted');
  PushManager.prototype.subscribe = async function () { window.__subscribed = (window.__subscribed || 0) + 1; current = { toJSON: () => sub }; return current; };
  PushManager.prototype.getSubscription = async function () { return current; };
  try { localStorage.setItem('ourPromises.onboarded', '1'); } catch (e) {}
};
const initFor = (tag, opts = {}) => `(${fakePush.toString()})(${JSON.stringify(tag)}, ${JSON.stringify(opts)})`;
const subOf = (tag) => ({ endpoint: 'https://web.push.apple.com/fake-' + tag, expirationTime: null, keys: { p256dh: 'BPfake' + tag.padEnd(80, 'x'), auth: 'auth' + tag.padEnd(12, 'y') } });
const COUPLE = 'couple-test-0123456789';
/** a phone that is already paired (me = 'a' or 'b') */
const pairedState = (me, extra = {}, push = {}) => ({
  v: 2, names: { a: 'Stupid man', b: 'Amazing Jan' }, seals: { a: 'ARAV', b: 'JAN' }, since: '', me, code: '', list: [], prefs: { onboarded: true },
  push: { mySub: subOf(me === 'a' ? 'A' : 'B'), partnerSub: subOf(me === 'a' ? 'B' : 'A'), relay: { url: RELAY, key: KEY }, announced: true, coupleId: COUPLE, ...push }, ...extra,
});

/** The relay is mocked by replacing fetch() for https://relay.test inside the page and answering from the test.
 *  (Playwright's context.route does not see requests from pages a service worker controls in WebKit, so we never
 *  depend on it: this works the same in Chromium and WebKit.) mock.handler(call) may return {status, body} or {error:true}. */
async function relayMock(context) {
  const mock = { calls: [], sent: [], handler: null };
  await context.exposeBinding('__relayFetch', async (_src, req) => {
    const call = { path: new URL(req.url).pathname, headers: req.headers, body: JSON.parse(req.body || '{}') };
    mock.calls.push(call);
    const r = mock.handler ? await mock.handler(call) : null;
    if (r && r.error) return { error: true };
    if (call.path === '/send' && !(r && r.status >= 400)) mock.sent.push(call);
    return r || { status: 200, body: call.path === '/send' ? { ok: true, status: 201 } : { ok: true, changed: true } };
  });
  await context.addInitScript((RELAY) => {
    const real = window.fetch;
    window.fetch = async function (input, init) {
      const url = String(typeof input === 'string' ? input : input && input.url);
      if (!url.startsWith(RELAY)) return real.apply(this, arguments);
      init = init || {};
      if (navigator.onLine === false) throw new TypeError('Load failed');
      const headers = {}; for (const [k, v] of Object.entries(init.headers || {})) headers[k.toLowerCase()] = v;
      const r = await window.__relayFetch({ url, method: init.method || 'GET', headers, body: init.body || '' });
      if (r.error) throw new TypeError('Load failed');
      return new Response(JSON.stringify(r.body || {}), { status: r.status || 200, headers: { 'content-type': 'application/json', ...(r.headers || {}) } });
    };
  }, RELAY);
  return mock;
}
/** What notificationclick does: the service worker posts the link to the open app. */
const click = (page, url) => page.evaluate((u) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'open', letter: u } })), url);

async function phone(browser, info, tag, opts = {}) {
  const ctx = await browser.newContext({ ...info.project.use, serviceWorkers: 'allow' });
  const mock = await relayMock(ctx);
  const page = await ctx.newPage();
  await boot(page, { ...opts, extraInit: initFor(tag, opts.push || {}) });
  await page.evaluate(() => navigator.serviceWorker.ready);
  return { ctx, page, mock, sent: mock.sent };
}
async function openSettings(page) {
  await page.click('#setBtn'); await expect(page.locator('#st')).toHaveClass(/open/); await page.waitForTimeout(350);
}
async function closeSettings(page) { await page.click('#st [data-close]'); await expect(page.locator('#st')).not.toHaveClass(/open/); }
async function enable(page) {
  await openSettings(page);
  await page.click('#pushOn');
  await expect(page.locator('#pushState')).toContainText('Notifications are on');
}
const sends = (mock) => mock.calls.filter((c) => c.path === '/send');
const linkData = (url, kind) => JSON.parse(Buffer.from(url.split('#' + kind + '=')[1], 'base64url').toString());

test('unsupported outside the Home Screen app: clear message, button does nothing harmful', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { try { MP.onboarding?.close?.(); } catch (e) {} });
  await page.click('#setBtn'); await page.waitForTimeout(300);
  await expect(page.locator('#pushState')).toContainText(/Home Screen|not supported/);
  await expect(page.locator('#pairBtn')).toBeDisabled();
  expect(page.errors).toEqual([]);
});

test('pair two phones, send for seal by push, delivery receipt, seal, sealed-forever push, merge', async ({ browser }, info) => {
  const A = await phone(browser, info, 'A'), B = await phone(browser, info, 'B');
  const [a, b] = [A.page, B.page];

  // --- A: relay + enable + pairing link
  await openSettings(a);
  await a.fill('#relayIn', RELAY_CODE); await a.click('#relaySave');
  await closeSettings(a);
  await enable(a);
  await shot(a, '19-settings-notifications', info);
  await a.click('#pairBtn');
  await expect.poll(() => a.evaluate(() => window.__shared.length)).toBe(1);
  const pairA = await a.evaluate(() => window.__shared[0].url);
  expect(pairA).toContain('#pair=');
  await closeSettings(a);
  const pl = linkData(pairA, 'pair'); // the relay travels with the link so the partner needs no setup
  expect(pl.r).toEqual({ url: RELAY, key: KEY }); expect(pl.w).toBe('a');
  expect(pl.c).toMatch(/^[A-Za-z0-9_-]{16,64}$/); // the couple id both phones share (reminders)

  // --- B opens the pairing link: stores A's subscription, learns the relay, is "b"
  await b.goto('/index.html' + pairA.slice(pairA.indexOf('#'))); await b.waitForFunction(() => window.MP);
  await expect(b.locator('#toast')).toContainText('Paired with Stupid man');
  let sb = await state(b);
  expect(sb.push.partnerSub.endpoint).toContain('fake-A'); expect(sb.push.relay.url).toBe(RELAY); expect(sb.me).toBe('b');
  expect(sb.push.coupleId).toBe(pl.c);
  expect(new URL(b.url()).hash).toBe('');
  // B enables notifications -> B's own subscription is pushed back to A so pairing completes on both sides
  await enable(b);
  await expect.poll(() => B.sent.length).toBe(1);
  expect(B.sent[0].headers['x-app-key']).toBe(KEY);
  expect(B.sent[0].body.subscription.endpoint).toContain('fake-A');
  expect(B.sent[0].body.url).toContain('#pair=');
  expect(linkData(B.sent[0].body.url, 'pair')).toMatchObject({ w: 'b', b: 1, c: pl.c });
  await expect(b.locator('#pushState')).toContainText('Paired with Stupid man ✓');
  await expect(b.locator('#pairBtn')).toHaveText('Re-pair');
  await closeSettings(b);
  // A taps that notification
  await click(a, B.sent[0].body.url);
  await expect.poll(async () => (await state(a)).push.partnerSub?.endpoint).toContain('fake-B');
  expect((await state(a)).push.announced).toBe(true);
  await openSettings(a);
  await expect(a.locator('#pushState')).toContainText('Paired with Amazing Jan ✓');
  await closeSettings(a);
  await a.waitForTimeout(300);
  expect(A.sent).toHaveLength(0); // the reply needs no answer: no ping-pong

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

  // --- B taps the notification: the envelope opens in the app; opening it sends ONE delivery receipt
  await click(b, p1.url);
  await expect(b.locator('#stH')).toContainText('a promise awaits your seal');
  await shot(b, '21-notification-opens-envelope', info);
  await openEnvelope(b);
  await expect.poll(() => B.sent.length).toBe(2);
  const rc = B.sent[1].body;
  expect(rc.title).toBe('💌 Amazing Jan opened your promise'); expect(rc.url).toContain('#rcpt='); expect(rc.subscription.endpoint).toContain('fake-A');
  await actionBtn(b, 'Add my seal').click();
  await stamp(b, 'B'); await b.click('#s3Next');
  await ceremonyDone(b);
  // final seal -> "Sealed forever" push to A
  await expect.poll(() => B.sent.length).toBe(3);
  const p2 = B.sent[2].body;
  expect(p2.subscription.endpoint).toContain('fake-A'); expect(p2.title).toBe('Sealed forever ♥'); expect(p2.body).toContain('Amazing Jan sealed your promise'); expect(p2.url).toContain('#letter=');
  await actionBtn(b, 'Done').click(); await expectClean(b);

  // --- A gets the receipt: openedAt on A's copy, toast
  await click(a, rc.url);
  await expect(a.locator('#toast')).toContainText('💌 Amazing Jan opened your promise');
  expect(typeof (await state(a)).list[0].openedAt).toBe('number');

  // --- A taps the sealed-forever push: merged as sealed, envelope shown, toast
  await click(a, p2.url);
  await expect(a.locator('#stH')).toHaveText('Sealed forever ♥');
  await expect(a.locator('#toast')).toContainText('Saved to your promises');
  await a.click('#stBack'); await expectClean(a);
  await expect(a.locator('#list .sealedCard')).toHaveCount(1);
  expect((await state(a)).list[0].mB.t).toBe('JAN');
  await a.waitForTimeout(1500); // the launch-time flush/health checks ran: nothing extra was sent
  expect(A.sent).toHaveLength(1); expect(B.sent).toHaveLength(3);
  expect(a.errors).toEqual([]); expect(b.errors).toEqual([]);
  await A.ctx.close(); await B.ctx.close();
});

test('push failure falls back to the share sheet (and is queued for a retry)', async ({ browser }, info) => {
  const A = await phone(browser, info, 'A', { data: pairedState('a') });
  const a = A.page;
  A.mock.handler = () => ({ error: true }); // relay unreachable
  await writePromise(a, 'fallback'); await a.click('#s1Next'); await stamp(a, 'A'); await a.click('#s2Next'); await a.click('#s3Send');
  await expect(actionBtn(a, 'Send to Amazing Jan')).toBeVisible({ timeout: 10000 });
  await expect(a.locator('#toast')).toContainText('we’ll keep trying');
  expect((await state(a)).push.queue).toHaveLength(1);
  await actionBtn(a, 'Send to Amazing Jan').click();
  await expect.poll(() => a.evaluate(() => window.__shared.length)).toBe(1);
  expect((await a.evaluate(() => window.__shared[0].url))).toContain('#letter=');
  expect(a.errors).toEqual([]);
  await A.ctx.close();
});

test('a push arriving while someone is mid-edit never interrupts them', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('ourPromises.onboarded', '1'); } catch (e) {} });
  await boot(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await writePromise(page, 'half written');
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'push', url: location.origin + '/#letter=zzz' } })));
  expect(await page.evaluate(() => MP.stack())).toEqual(['ed']);
  await expect(page.locator('#ptext')).toHaveValue('half written');
});

/* ---------- retry queue ---------- */
test('offline: a send is queued with a friendly message, then flushed exactly once when back online', async ({ browser }, info) => {
  const A = await phone(browser, info, 'A', { data: pairedState('a') });
  const a = A.page;
  await a.waitForTimeout(1400); // launch checks done
  await A.ctx.setOffline(true);
  await writePromise(a, 'offline promise'); await a.click('#s1Next'); await stamp(a, 'A'); await a.click('#s2Next'); await a.click('#s3Send');
  await expect(a.locator('#toast')).toHaveText('You’re offline — we’ll send it when you’re back ♥');
  await expect(actionBtn(a, 'Send to Amazing Jan')).toBeVisible(); // the share sheet is still offered
  await shot(a, '22-offline-queued', info);
  // more sends while offline: deduped by tag (same tag replaces), different tags kept
  await a.evaluate(() => Promise.all([MP.push.send({ title: 'x', body: '1', url: 'u', tag: 't1' }), MP.push.send({ title: 'y', body: '2', url: 'u', tag: 't1' }), MP.push.send({ title: 'z', body: '3', url: 'u', tag: 't2' })]));
  let q = (await state(a)).push.queue;
  expect(q.map((x) => x.msg.tag).sort()).toEqual(['p-' + (await state(a)).list[0].id, 't1', 't2'].sort());
  expect(q.find((x) => x.msg.tag === 't1').msg.title).toBe('y');
  expect(A.sent).toHaveLength(0);
  await actionBtn(a, 'Later').click();
  await openSettings(a);
  await expect(a.locator('#pushState')).toContainText('3 messages waiting to send');
  await closeSettings(a);

  await A.ctx.setOffline(false);
  await expect.poll(() => A.sent.length).toBe(3);
  await expect(a.locator('#toast')).toContainText('3 messages sent to Amazing Jan ♥');
  // more triggers (visible again, another online event, a manual flush): nothing goes out twice
  await a.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); dispatchEvent(new Event('online')); return MP.push.flush(true); });
  await a.waitForTimeout(500);
  expect(A.sent).toHaveLength(3);
  expect(A.sent[0].body.title).toBe('💌 Stupid man sent you a promise to seal');
  expect((await state(a)).push.queue).toEqual([]);
  expect(a.errors).toEqual([]);
  await A.ctx.close();
});

test('queue: auth/validation errors are not retried, server errors back off, old items expire after 3 days', async ({ browser }, info) => {
  const old = { msg: { title: 'old', body: '', url: 'u', tag: 'old' }, at: Date.now() - 4 * 864e5, tries: 3, next: 0 };
  const A = await phone(browser, info, 'A', { data: pairedState('a', {}, { queue: [old] }) });
  const a = A.page;
  await expect.poll(async () => (await state(a)).push.queue.length).toBe(0); // dropped on launch, never sent
  expect(A.sent).toHaveLength(0);
  // 401: not queued, the status says the key was rejected
  A.mock.handler = () => ({ status: 401, body: { ok: false, error: 'bad key' } });
  let r = await a.evaluate(() => MP.push.send({ title: 'k', body: '', url: 'u', tag: 'k' }));
  expect(r).toMatchObject({ ok: false, status: 401 }); expect(r.queued).toBeFalsy();
  expect((await state(a)).push.queue).toHaveLength(0);
  await openSettings(a);
  await expect(a.locator('#pushState')).toContainText('relay key was not accepted');
  await closeSettings(a);
  // 503 from the push service: queued with backoff; a "visible" flush before it is due does not resend
  A.mock.handler = () => ({ status: 200, body: { ok: false, status: 503, gone: false } });
  r = await a.evaluate(() => MP.push.send({ title: 's', body: '', url: 'u', tag: 's' }));
  expect(r.queued).toBe(true);
  const n = A.mock.calls.length;
  await a.evaluate(() => MP.push.flush());
  expect(A.mock.calls.length).toBe(n);
  const it = (await state(a)).push.queue[0];
  expect(it.next - it.at).toBeGreaterThanOrEqual(29000);
  A.mock.handler = null;
  await a.evaluate(() => MP.push.flush(true));
  expect((await state(a)).push.queue).toHaveLength(0);
  await A.ctx.close();
});

/* ---------- gone subscription ---------- */
test('gone: the partner subscription is marked stale, a clear message shows, nothing retries, share link still works', async ({ browser }, info) => {
  const A = await phone(browser, info, 'A', { data: pairedState('a') });
  const a = A.page;
  A.mock.handler = (c) => (c.path === '/send' ? { status: 200, body: { ok: false, status: 410, gone: true } } : null);
  await writePromise(a, 'to the moon'); await a.click('#s1Next'); await stamp(a, 'A'); await a.click('#s2Next'); await a.click('#s3Send');
  await expect(a.locator('#toast')).toContainText('Your partner needs to reopen the app to reconnect notifications');
  await expect(actionBtn(a, 'Send to Amazing Jan')).toBeVisible();
  const s = await state(a);
  expect(s.push.partnerStale).toBe(true); expect(s.push.queue || []).toHaveLength(0);
  expect(await a.evaluate(() => MP.push.paired())).toBe(false);
  await actionBtn(a, 'Later').click();
  const n = A.mock.calls.length;
  await a.evaluate(() => MP.push.flush(true));
  expect(A.mock.calls.length).toBe(n); // stops retrying that subscription
  await openSettings(a);
  await expect(a.locator('#pushState')).toContainText('Your partner needs to reopen the app');
  await shot(a, '23-partner-stale', info);
  await closeSettings(a);
  // the partner reopens the app -> a new subscription arrives (pair-back message): reconnected
  const reply = await a.evaluate(() => { const b64 = (o) => MP.b64u.enc(JSON.stringify(o)); return location.origin + '/index.html#pair=' + b64({ w: 'b', s: { endpoint: 'https://web.push.apple.com/fake-B2', keys: { p256dh: 'x'.repeat(87), auth: 'y'.repeat(22) } }, b: 1 }); });
  A.mock.handler = null;
  await click(a, reply);
  await expect.poll(async () => (await state(a)).push.partnerStale).toBe(false);
  expect(await a.evaluate(() => MP.push.paired())).toBe(true);
  await A.ctx.close();
});

/* ---------- subscription health ---------- */
test('launch: a changed push subscription is re-subscribed and re-sent to the partner automatically', async ({ browser }, info) => {
  // stored subscription is "OLD"; the browser has none any more (expired) -> subscribe again -> fake-A -> pair-back to the partner
  const A = await phone(browser, info, 'A', { data: pairedState('a', {}, { mySub: subOf('OLD') }), push: { granted: true } });
  const a = A.page;
  await expect.poll(() => A.sent.length, { timeout: 8000 }).toBe(1);
  expect(await a.evaluate(() => window.__subscribed)).toBe(1);
  const m = A.sent[0].body;
  expect(m.subscription.endpoint).toContain('fake-B'); expect(m.tag).toBe('pair');
  expect(linkData(m.url, 'pair')).toMatchObject({ w: 'a', b: 1, s: { endpoint: 'https://web.push.apple.com/fake-A' } });
  const s = await state(a);
  expect(s.push.mySub.endpoint).toContain('fake-A'); expect(s.push.announced).toBe(true);
  // next launch: subscription unchanged -> nothing sent
  await a.reload(); await a.waitForFunction(() => window.MP);
  await a.waitForTimeout(1800);
  expect(A.sent).toHaveLength(1);
  expect(a.errors).toEqual([]);
  await A.ctx.close();
});

test('launch: an unchanged subscription sends nothing', async ({ browser }, info) => {
  const A = await phone(browser, info, 'A', { data: pairedState('a'), push: { granted: true, subscribed: true } });
  await A.page.waitForTimeout(1800);
  expect(await A.page.evaluate(() => MP.push.health())).toBe('ok');
  expect(A.mock.calls).toHaveLength(0);
  await A.ctx.close();
});

/* ---------- pairing ---------- */
test('pairing is idempotent: the same link twice changes nothing and sends no duplicate announce', async ({ browser }, info) => {
  const B = await phone(browser, info, 'B', { data: pairedState('b', {}, { partnerSub: undefined, announced: false, coupleId: undefined }) });
  const b = B.page;
  const link = await b.evaluate((c) => location.origin + '/index.html#pair=' + MP.b64u.enc(JSON.stringify({ w: 'a', s: { endpoint: 'https://web.push.apple.com/fake-A', keys: { p256dh: 'BPfake' + 'A'.padEnd(80, 'x'), auth: 'auth' + 'A'.padEnd(12, 'y') } }, r: { url: 'https://relay.test', key: 'test-app-key-123' }, c })), COUPLE);
  await click(b, link);
  await expect(b.locator('#toast')).toContainText('Paired with Stupid man ✓');
  await expect.poll(() => B.sent.length).toBe(1); // one announce
  const s1 = await state(b);
  expect(s1.push.coupleId).toBe(COUPLE); expect(s1.push.announced).toBe(true);
  await click(b, link);
  await expect(b.locator('#toast')).toContainText('Already paired with Stupid man ✓');
  await b.waitForTimeout(400);
  expect(B.sent).toHaveLength(1);
  expect(await state(b)).toEqual(s1);
  // the pasted-link route behaves the same
  await openSettings(b);
  await b.fill('#pairIn', link); await b.click('#pairGo');
  await b.waitForTimeout(300);
  expect(B.sent).toHaveLength(1);
  // a different couple id converges on the smaller one (both phones end up with the same)
  await b.evaluate(() => MP.applyPair({ w: 'a', s: { endpoint: 'https://web.push.apple.com/fake-A', keys: { p256dh: 'BPfake' + 'A'.padEnd(80, 'x'), auth: 'auth' + 'A'.padEnd(12, 'y') } }, c: 'zzzzzzzzzzzzzzzzzzzz' }, { silent: true }));
  expect((await state(b)).push.coupleId).toBe(COUPLE);
  await b.evaluate(() => MP.applyPair({ w: 'a', s: { endpoint: 'https://web.push.apple.com/fake-A', keys: { p256dh: 'BPfake' + 'A'.padEnd(80, 'x'), auth: 'auth' + 'A'.padEnd(12, 'y') } }, c: 'AAAAAAAAAAAAAAAAAAAA' }, { silent: true }));
  expect((await state(b)).push.coupleId).toBe('AAAAAAAAAAAAAAAAAAAA');
  expect(b.errors).toEqual([]);
  await B.ctx.close();
});

test('settings: paired shows Re-pair (fresh link) and Unpair (with confirmation) which clears pairing and unregisters reminders', async ({ browser }, info) => {
  const A = await phone(browser, info, 'A', { data: pairedState('a', {}, { queue: [{ msg: { title: 'q', body: '', url: 'u', tag: 'q' }, at: Date.now(), tries: 1, next: Date.now() + 3600e3 }] }) });
  const a = A.page;
  await openSettings(a);
  await expect(a.locator('#pushState')).toContainText('Paired with Amazing Jan ✓');
  await expect(a.locator('#pairBtn')).toHaveText('Re-pair');
  await a.click('#pairBtn');
  await expect.poll(() => a.evaluate(() => window.__shared.length)).toBe(1);
  const url = await a.evaluate(() => window.__shared[0].url);
  expect(linkData(url, 'pair')).toMatchObject({ w: 'a', c: COUPLE, s: { endpoint: 'https://web.push.apple.com/fake-A' }, r: { url: RELAY, key: KEY } });
  // Unpair asks first; "Keep pairing" changes nothing
  await a.click('#unpairBtn');
  await expect(a.locator('#unpairAsk')).toBeVisible();
  await expect(a.locator('#unpairQ')).toContainText('Unpair from Amazing Jan?');
  for (const id of ['#unpairNo', '#unpairYes']) expect((await a.locator(id).boundingBox()).height).toBeGreaterThanOrEqual(44);
  await shot(a, '24-unpair-confirm', info);
  await a.click('#unpairNo');
  await expect(a.locator('#unpairAsk')).toBeHidden();
  expect((await state(a)).push.partnerSub).toBeTruthy();
  await a.click('#unpairBtn'); await a.click('#unpairYes');
  await expect(a.locator('#toast')).toContainText('Unpaired from Amazing Jan');
  await expect(a.locator('#pushState')).toContainText('Not paired yet');
  await expect(a.locator('#pairBtn')).toHaveText('Pair with partner');
  await expect(a.locator('#unpairBox')).toBeHidden();
  const s = await state(a);
  expect(s.push.partnerSub).toBeUndefined(); expect(s.push.coupleId).toBeUndefined(); expect(s.push.queue).toEqual([]);
  expect(s.push.mySub.endpoint).toContain('fake-A'); expect(s.push.relay.url).toBe(RELAY); // this phone's own notifications stay on
  await expect.poll(() => A.mock.calls.filter((c) => c.path === '/unregister').length).toBe(1);
  expect(A.mock.calls.find((c) => c.path === '/unregister').body).toEqual({ coupleId: COUPLE, who: 'a' });
  expect(await a.evaluate(() => MP.push.paired())).toBe(false);
  // re-pair after an unpair: a fresh couple id travels in the new link
  await a.click('#pairBtn');
  await expect.poll(() => a.evaluate(() => window.__shared.length)).toBe(2);
  const c2 = linkData(await a.evaluate(() => window.__shared[1].url), 'pair').c;
  expect(c2).toMatch(/^[A-Za-z0-9_-]{16,64}$/); expect(c2).not.toBe(COUPLE);
  expect(a.errors).toEqual([]);
  await A.ctx.close();
});

/* ---------- reactions + receipts ---------- */
test('reactions both ways: push with an #rx= link, the partner sees a burst and a toast, stored once', async ({ browser }, info) => {
  const p = sealedPromise('p-rx-1', 'to dance in the kitchen');
  const A = await phone(browser, info, 'A', { data: pairedState('a', { list: [p] }) });
  const B = await phone(browser, info, 'B', { data: pairedState('b', { list: [p] }) });
  const [a, b] = [A.page, B.page];
  let r = await a.evaluate(() => MP.push.react(MP.state.list[0], 'hug'));
  expect(r.ok).toBe(true);
  expect(A.sent).toHaveLength(1);
  const m = A.sent[0].body;
  expect(m.title).toBe('🤗 Stupid man sent you a hug'); expect(m.subscription.endpoint).toContain('fake-B'); expect(m.url).toContain('#rx=');
  expect(linkData(m.url, 'rx')).toMatchObject({ id: 'p-rx-1', k: 'hug', from: 'a' });
  // B: tapping the notification (or a push while the app is open) shows the burst + toast and stores it once
  await click(b, m.url);
  await expect(b.locator('#toast')).toHaveText('Stupid man sent you a hug 🤗');
  await expect(b.locator('.burst').first()).toBeAttached();
  await click(b, m.url);
  expect((await state(b)).list[0].reactions).toEqual([{ k: 'hug', from: 'a', at: linkData(m.url, 'rx').at }]);
  // the link in the address bar works too (stripped from the URL)
  r = await b.evaluate(() => MP.push.react(MP.state.list[0], 'kiss'));
  expect(r.ok).toBe(true);
  const k = B.sent[0].body;
  expect(k.title).toBe('💋 Amazing Jan sent you a kiss');
  await a.goto('/index.html' + k.url.slice(k.url.indexOf('#'))); await a.waitForFunction(() => window.MP);
  await expect(a.locator('#toast')).toHaveText('Amazing Jan sent you a kiss 💋');
  expect(new URL(a.url()).hash).toBe('');
  expect((await state(a)).list[0].reactions).toMatchObject([{ k: 'kiss', from: 'b' }]);
  // not paired -> no send, a clear reason
  await a.evaluate(() => { const s = MP.state; delete s.push.partnerSub; MP.state = s; MP.save(); });
  r = await a.evaluate(() => MP.push.react(MP.state.list[0], 'heart'));
  expect(r.ok).toBe(false); expect(A.sent).toHaveLength(1);
  expect(await a.evaluate(() => MP.push.react(MP.state.list[0], 'slap'))).toEqual({ ok: false });
  expect(a.errors).toEqual([]); expect(b.errors).toEqual([]);
  await A.ctx.close(); await B.ctx.close();
});

test('delivery receipt is sent once per promise, only for a letter from the partner', async ({ browser }, info) => {
  const p = { id: 'p-rc-1', created: 1700000000000, text: 'to always call back', note: '', who: 'both', kept: false, mA: H.rA };
  const A = await phone(browser, info, 'A', { data: pairedState('a', { list: [p] }) });
  const B = await phone(browser, info, 'B', { data: pairedState('b') });
  const [a, b] = [A.page, B.page];
  const letter = await a.evaluate(() => MP.linkFor(MP.state.list[0]));
  for (let i = 0; i < 2; i++) {
    await click(b, letter);
    await expect(b.locator('#stH')).toContainText('a promise awaits your seal');
    await openEnvelope(b);
    await b.click('#stBack'); await expectClean(b);
  }
  await expect.poll(() => B.sent.length).toBe(1);
  await b.waitForTimeout(300); expect(B.sent).toHaveLength(1);
  const rc = B.sent[0].body;
  expect(rc).toMatchObject({ title: '💌 Amazing Jan opened your promise', tag: 'rcpt-p-rc-1' });
  expect(linkData(rc.url, 'rcpt')).toMatchObject({ id: 'p-rc-1', from: 'b' });
  await click(a, rc.url);
  await expect(a.locator('#toast')).toHaveText('💌 Amazing Jan opened your promise');
  const at = (await state(a)).list[0].openedAt;
  expect(at).toBe(linkData(rc.url, 'rcpt').at);
  await click(a, rc.url); expect((await state(a)).list[0].openedAt).toBe(at); // first open is kept
  // A opening its own letter link sends no receipt
  await click(a, letter);
  await openEnvelope(a);
  await a.waitForTimeout(300); expect(A.sent).toHaveLength(0);
  expect(a.errors).toEqual([]); expect(b.errors).toEqual([]);
  await A.ctx.close(); await B.ctx.close();
});

/* ---------- update prompt ---------- */
test('update prompt: a waiting service worker shows "A new version is ready ♥ · Refresh", which posts SKIP_WAITING', async ({ browser }, info) => {
  const A = await phone(browser, info, 'A', { data: pairedState('a') });
  const a = A.page;
  await a.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 }).catch(() => {});
  if (!(await a.evaluate(() => !!navigator.serviceWorker.controller))) { await a.reload(); await a.waitForFunction(() => navigator.serviceWorker.controller); }
  await expect(a.locator('#mpUpd')).toHaveCount(0); // the first install never prompts
  // simulate the browser finding a new sw.js: updatefound -> installing -> installed (waiting)
  await a.evaluate(() => {
    const reg = new EventTarget(), w = new EventTarget();
    window.__posted = [];
    w.state = 'installing'; w.postMessage = (m) => window.__posted.push(m);
    reg.waiting = null; reg.installing = null;
    MP.push.watchUpdates(reg);
    reg.installing = w; reg.dispatchEvent(new Event('updatefound'));
    w.state = 'installed'; reg.waiting = w; reg.installing = null; w.dispatchEvent(new Event('statechange'));
  });
  const bar = a.locator('#mpUpd');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('A new version is ready ♥');
  await expect(bar).toHaveAttribute('aria-live', 'polite');
  const btn = a.locator('#mpUpdBtn');
  expect((await btn.boundingBox()).height).toBeGreaterThanOrEqual(44);
  const bb = await bar.boundingBox(), vp = a.viewportSize();
  expect(bb.x).toBeGreaterThanOrEqual(0); expect(bb.x + bb.width).toBeLessThanOrEqual(vp.width);
  await shot(a, '25-update-ready', info);
  await btn.click();
  expect(await a.evaluate(() => window.__posted)).toEqual([{ type: 'SKIP_WAITING' }]);
  // a second "waiting" event does not stack another banner
  await a.evaluate(() => { const reg = { waiting: { postMessage() {} }, installing: null, addEventListener() {} }; MP.push.watchUpdates(reg); });
  await expect(a.locator('#mpUpd')).toHaveCount(1);
  expect(a.errors).toEqual([]);
  await A.ctx.close();
});
