// Two phones, the real Worker code and a real SQLite behind it. Every notification is lost unless a test says otherwise:
// the books must still end up the same.
const { test, expect } = require('@playwright/test');
const crypto = require('crypto');
const H = require('./helpers');
const { boot, state, stamp, writePromise, ceremonyDone, openEnvelope, actionBtn, sealedPromise } = H;

const RELAY = 'https://relay.test', KEY = 'test-app-key-123', COUPLE = '0123456789abcdef'.repeat(2);
const b64u = (b) => Buffer.from(b).toString('base64url');
function subscription(tag) {
  const e = crypto.createECDH('prime256v1'); e.generateKeys();
  return { endpoint: 'https://web.push.apple.com/fake-' + tag, expirationTime: null, keys: { p256dh: b64u(e.getPublicKey()), auth: b64u(crypto.randomBytes(16)) } };
}
async function makeServer() {
  const [{ default: worker }, { fakeD1 }] = await Promise.all([import('../../worker/worker.js'), import('../d1.mjs')]);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' });
  const srv = { gone: [], pushes: [], sync: [], bodies: [], down: false, DB: fakeD1() };
  const env = { VAPID_PRIVATE_KEY: privateKey.export({ format: 'jwk' }).d, VAPID_PUBLIC_KEY: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')])), VAPID_SUBJECT: 'mailto:test@example.com', APP_KEY: KEY, ALLOWED_ORIGIN: 'http://localhost:4173', DB: srv.DB };
  globalThis.fetch = async (url) => { srv.pushes.push(String(url)); return new Response('', { status: srv.gone.includes(String(url)) ? 410 : 201 }); }; // Apple says yes, and nobody ever sees it
  srv.attach = (ctx) => ctx.route(RELAY + '/**', async (route) => {
    if (srv.down) return route.abort();
    const q = route.request(), h = q.headers();
    if (new URL(q.url()).pathname === '/sync') { srv.sync.push(JSON.parse(q.postData())); srv.bodies.push(q.postData()); }
    const r = await worker.fetch(new Request(q.url(), { method: q.method(), headers: { origin: 'http://localhost:4173', 'content-type': 'application/json', 'x-app-key': h['x-app-key'] || '' }, body: q.method() === 'POST' ? q.postData() : undefined }), env);
    return route.fulfill({ status: r.status, headers: { ...Object.fromEntries(r.headers), 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, body: await r.text() });
  });
  return srv;
}
function fakePush(json) {
  let current = json, perm = 'granted';
  Object.defineProperty(navigator, 'standalone', { get: () => true });
  window.PushManager = window.PushManager || function () {};
  window.Notification = window.Notification || function () {};
  Object.defineProperty(window.Notification, 'permission', { configurable: true, get: () => perm });
  window.Notification.requestPermission = async () => (perm = 'granted');
  const sub = { toJSON: () => current }, sw = new EventTarget();
  Object.assign(sw, { ready: Promise.resolve({ pushManager: { getSubscription: async () => sub, subscribe: async () => sub } }), register: async () => null, controller: null });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, get: () => sw });
}
/** A phone that already belongs to the couple. `other` = the subscription it knows of the other phone (none: one-sided pairing). */
async function phone(browser, info, srv, me, { list = [], mine, other, couple = COUPLE, data = {} } = {}) {
  const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });
  await srv.attach(ctx);
  const page = await ctx.newPage();
  const push = { relay: { url: RELAY, key: KEY }, announced: true, ...(mine ? { mySub: mine } : {}), ...(other ? { partnerSub: other } : {}) };
  await boot(page, { data: { v: 2, me, list, couple, push, ...data }, extraInit: mine ? `(${fakePush})(${JSON.stringify(mine)})` : undefined });
  return page;
}
/** What happens when someone switches back to the app. */
const look = (page) => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); return Mailbox.sync(); });
const first = async (page) => (await state(page)).list[0];
const done = async (...pages) => { for (const p of pages) { expect(p.errors).toEqual([]); await p.context().close(); } };
const half = (id, text, who = 'a') => ({ id, created: 1700000000000, text, note: '', who, kept: false, ['m' + who.toUpperCase()]: who === 'a' ? H.rA : H.rB });

for (const [w, r] of [['a', 'b'], ['b', 'a']]) {
  test(`${w} writes and seals, ${r} seals back, every notification lost: both books say sealed forever`, async ({ browser }, info) => {
    const srv = await makeServer(), sa = subscription('A'), sb = subscription('B'), subs = { a: sa, b: sb };
    const W = await phone(browser, info, srv, w, { mine: subs[w], other: subs[r] }), R = await phone(browser, info, srv, r, { mine: subs[r], other: subs[w] });
    await writePromise(W, 'to always come home to you');
    await W.click('#s1Next'); await stamp(W, w.toUpperCase()); await W.click(w === 'a' ? '#s2Next' : '#s3Next');
    await expect(W.locator('#stH')).toHaveText('Sent ♥');
    expect(await W.evaluate(() => window.__shared.length)).toBe(0); // never the share sheet
    await actionBtn(W, 'Done').click();
    await W.evaluate(() => Mailbox.sync());

    await look(R);
    await expect(R.locator('#waitBtn')).toContainText('1 promise is waiting for your seal');
    await R.click('#waitBtn');
    await expect(R.locator(`#wrap${r.toUpperCase()}`)).toBeVisible(); await expect(R.locator(`#wrap${w.toUpperCase()}`)).toBeHidden();
    await expect(R.locator('#edBack')).toBeHidden(); // the words are settled
    await stamp(R, r.toUpperCase()); await R.click(r === 'a' ? '#s2Next' : '#s3Next'); await R.click('#scYes');
    await ceremonyDone(R);
    await expect(actionBtn(R, 'Send to')).toHaveCount(0);
    await R.evaluate(() => Mailbox.sync());

    await look(W);
    await expect(W.locator('#toast')).toContainText('sealed your promise ♥');
    await expect(W.locator('#list .sealedCard')).toHaveCount(1);
    const [x, y] = [await first(W), await first(R)];
    expect(x.mA).toEqual(y.mA); expect(x.mB).toEqual(y.mB); expect(x.sealedAt).toBeGreaterThan(0);
    await done(W, R);
  });
}

test('a book that was already out of step repairs itself on opening', async ({ browser }, info) => {
  const srv = await makeServer();
  const B = await phone(browser, info, srv, 'b', { list: [sealedPromise('h1', 'Hhh'), sealedPromise('h2', 'only on hers')] });
  await look(B);
  const A = await phone(browser, info, srv, 'a', { list: [half('h1', 'Hhh'), half('h3', 'she never got this')] });
  await expect(A.locator('#list .sealedCard')).toHaveCount(2);
  await look(B);
  await expect(B.locator('#waitBtn')).toContainText('1 promise');
  await expect(B.locator('#list .item')).toHaveCount(3);
  await done(A, B);
});

test('one-sided pairing: the other phone learns my subscription from the mailbox', async ({ browser }, info) => {
  const srv = await makeServer(), sa = subscription('A'), sb = subscription('B');
  const A = await phone(browser, info, srv, 'a', { mine: sa });
  const B = await phone(browser, info, srv, 'b', { mine: sb, other: sa });
  await look(B); await look(A);
  expect((await state(A)).push.partnerSub.endpoint).toBe(sb.endpoint);
  expect(await A.evaluate(() => Sync.paired() && Sync.linked())).toBe(true);
  await A.reload(); await A.waitForFunction(() => window.Sync && Sync.paired()); // a refresh never unpairs
  await A.click('#setBtn'); await expect(A.locator('#pushState')).toContainText('Paired with Amazing Jan ✓'); await expect(A.locator('#pushState')).toContainText('two books stay the same');
  await done(A, B);
});

test('from nothing: one pairing link is enough for both phones, with notifications off on hers', async ({ browser }, info) => {
  const srv = await makeServer();
  const A = await phone(browser, info, srv, 'a', { mine: subscription('A'), couple: '' });
  const link = await A.evaluate(() => Sync.pairLink());
  const B = await phone(browser, info, srv, 'a', { couple: '', data: { push: {} } });
  await B.evaluate((u) => MP.handleUrl(u.slice(u.indexOf('#'))), link);
  await look(B); await look(A);
  expect((await state(B)).me).toBe('b');
  expect(await A.evaluate(() => [Sync.linked(), Sync.paired()])).toEqual([true, false]);
  await writePromise(A, 'without a single notification');
  await A.click('#s1Next'); await stamp(A, 'A'); await A.click('#s2Next');
  await expect(A.locator('#stH')).toHaveText('Sent ♥'); await expect(A.locator('#stP')).toContainText('Amazing Jan’s book');
  await look(B); await expect(B.locator('#list')).toContainText('without a single notification');
  await done(A, B);
});

test('paired long ago with two different couple ids: they agree on one', async ({ browser }, info) => {
  const srv = await makeServer(), sa = subscription('A'), sb = subscription('B');
  const A = await phone(browser, info, srv, 'a', { mine: sa, other: sb, couple: '1'.repeat(32), list: [half('d1', 'apart')] });
  await expect.poll(() => srv.pushes.length).toBe(1); // it says hello once
  const hello = await A.evaluate(() => Sync.pairLink(true));
  const B = await phone(browser, info, srv, 'b', { mine: sb, other: sa, couple: '2'.repeat(32) });
  await B.evaluate((u) => MP.handleUrl(u.slice(u.indexOf('#')), { fromPush: true }), hello);
  await look(B);
  expect((await state(B)).couple).toBe('1'.repeat(32));
  await expect(B.locator('#list')).toContainText('apart');
  await done(A, B);
});

test('her phone got a new address: the first send finds it by itself', async ({ browser }, info) => {
  const srv = await makeServer(), sa = subscription('A'), old = subscription('OLD'), sb = subscription('B');
  const A = await phone(browser, info, srv, 'a', { mine: sa, other: old }); await look(A);
  const B = await phone(browser, info, srv, 'b', { mine: sb, other: sa }); await look(B);
  srv.gone.push(old.endpoint); srv.pushes.length = 0;
  expect(await A.evaluate(() => Sync.send({ title: 't', body: 'b', url: 'u', tag: 'x' }))).toMatchObject({ ok: true, gone: false });
  expect(srv.pushes.pop()).toBe(sb.endpoint);
  await done(A, B);
});

test('offline: sealed without a connection, it goes out when the connection is back', async ({ browser }, info) => {
  const srv = await makeServer(), sa = subscription('A'), sb = subscription('B');
  const A = await phone(browser, info, srv, 'a', { mine: sa, other: sb }), B = await phone(browser, info, srv, 'b', { mine: sb, other: sa });
  await look(A); await look(B); srv.down = true;
  await writePromise(A, 'even underground'); await A.click('#s1Next'); await stamp(A, 'A'); await A.click('#s2Next');
  await expect(A.locator('#stH')).toHaveText('Saved to send');
  await actionBtn(A, 'Done').click();
  srv.down = false; await A.evaluate(() => dispatchEvent(new Event('online')));
  await expect.poll(async () => { await look(B); return (await state(B)).list.length; }).toBe(1);
  await done(A, B);
});

test('an open app shows her seal by itself, without a tap or a reload', async ({ browser }, info) => {
  const srv = await makeServer();
  const A = await phone(browser, info, srv, 'a', { list: [half('l1', 'live')] }), B = await phone(browser, info, srv, 'b');
  await look(A); await look(B);
  await B.click('#waitBtn'); await stamp(B, 'B'); await B.click('#s3Next'); await B.click('#scYes'); await ceremonyDone(B);
  await expect(A.locator('#list .sealedCard')).toHaveCount(1, { timeout: 15000 });
  await done(A, B);
});

test('her seal arriving while I am writing changes nothing on my screen', async ({ browser }, info) => {
  const srv = await makeServer();
  const A = await phone(browser, info, srv, 'a', { list: [half('m1', 'mid')] }), B = await phone(browser, info, srv, 'b', { list: [sealedPromise('m1', 'mid')] });
  await look(B); await writePromise(A, 'half a thought'); await look(A);
  expect(await A.evaluate(() => MP.stack())).toEqual(['ed']); await expect(A.locator('#ptext')).toHaveValue('half a thought');
  await A.click('#edClose'); await expect(A.locator('#list .sealedCard')).toHaveCount(1);
  await done(A, B);
});

test('opened, reactions and kept travel both ways, once', async ({ browser }, info) => {
  const srv = await makeServer(), L = [sealedPromise('r1', 'dance in the kitchen', { who: 'a' })];
  const A = await phone(browser, info, srv, 'a', { list: L }), B = await phone(browser, info, srv, 'b', { list: L });
  await look(A); await look(B); await look(A);
  await A.click('#list .item'); await openEnvelope(A);
  await A.getByRole('button', { name: 'Send a kiss' }).click(); await expect(A.locator('#toast')).toContainText('Sent 😘');
  await actionBtn(A, 'Mark as kept').click();
  await look(A); await look(B); await look(B);
  let p = await first(B);
  expect(p.reactions.map((x) => [x.r, x.from])).toEqual([['kiss', 'a']]); expect(p.kept).toBe(true); expect(p.keptAt).toBeGreaterThan(0);
  await expect(B.locator('#list .chip.kept')).toHaveCount(1);
  await B.evaluate(() => { const q = MP.state.list[0]; q.kept = false; q.keptT = Date.now() + 5; MP.save(); });
  await look(B); await look(A);
  expect((await first(A)).kept).toBe(false);
  await done(A, B);
});

test('torn up: an unsealed request goes from the other book too, a sealed promise stays, nothing comes back', async ({ browser }, info) => {
  const srv = await makeServer(), L = [half('t1', 'never mind'), sealedPromise('t2', 'forever is forever')];
  const A = await phone(browser, info, srv, 'a', { list: L }), B = await phone(browser, info, srv, 'b');
  await look(B); await expect(B.locator('#list .item')).toHaveCount(2);
  await A.evaluate(() => { MP.tearUp('t1'); MP.tearUp('t2'); });
  await expect.poll(async () => (await state(A)).gone.length, { timeout: 9000 }).toBe(2);
  await look(A); await look(B); await look(A);
  expect((await state(B)).list.map((p) => p.id)).toEqual(['t2']);
  expect((await state(A)).list).toEqual([]);
  await A.reload(); await A.waitForFunction(() => window.Mailbox); await look(A); expect((await state(A)).list).toEqual([]);
  await done(A, B);
});

test('drafts stay private, and the server only ever sees unreadable text', async ({ browser }, info) => {
  const srv = await makeServer(), sa = subscription('A');
  const draft = { id: 'secret', created: 1, text: 'a surprise party', note: '', who: 'a', kept: false };
  const A = await phone(browser, info, srv, 'a', { mine: sa, list: [draft, half('s1', 'whispered words')] });
  await look(A);
  const seen = srv.DB.dump() + srv.bodies.join('');
  expect(srv.DB.count()).toBe(2); // this phone's own row and the sealed promise
  for (const word of ['whispered', 'surprise', 'Aravi', 'Jan', COUPLE, 's1"', 'fake-A']) expect(seen).not.toContain(word);
  await done(A);
});

test('nothing is sent again when nothing changed, and unpairing empties my side', async ({ browser }, info) => {
  const srv = await makeServer();
  const A = await phone(browser, info, srv, 'a', { list: [sealedPromise('q1', 'quiet')] }), B = await phone(browser, info, srv, 'b');
  await look(A); await look(B); await look(A); await look(B); await A.waitForTimeout(400);
  srv.sync.length = 0; await look(A); await look(B);
  expect(srv.sync.flatMap((s) => s.items)).toEqual([]);
  const n = srv.DB.count(); await A.evaluate(() => Sync.unpair()); expect(srv.DB.count()).toBe(n - 2);
  expect(await A.evaluate(() => Sync.linked())).toBe(false);
  await done(A, B);
});

test('a big book: 300 promises arrive whole on a new phone', async ({ browser }, info) => {
  const srv = await makeServer();
  const A = await phone(browser, info, srv, 'a', { list: Array.from({ length: 300 }, (_, i) => sealedPromise('big' + i, 'promise number ' + i)) });
  await look(A);
  const B = await phone(browser, info, srv, 'b'); await look(B);
  expect((await state(B)).list.length).toBe(300);
  await done(A, B);
});
