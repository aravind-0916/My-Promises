// Two phones, the real Worker code and a real SQLite behind it. Every notification is lost unless a test says otherwise:
// the books must still end up the same.
const { test, expect } = require('@playwright/test');
const H = require('./helpers');
const { RELAY, KEY, subscription, makeServer, fakePush } = require('./server');
const { boot, state, stamp, writePromise, ceremonyDone, openEnvelope, actionBtn, sealedPromise } = H;

const COUPLE = '0123456789abcdef'.repeat(2);
/** A phone that already belongs to the couple. `other` = the subscription it knows of the other phone (none: one-sided pairing). */
async function phone(browser, info, srv, me, { list = [], mine, other, couple = COUPLE, data = {} } = {}) {
  const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });
  await srv.attach(ctx);
  const page = await ctx.newPage();
  const push = { relay: { url: RELAY, key: KEY }, announced: true, ...(mine ? { mySub: mine } : {}), ...(other ? { partnerSub: other } : {}) };
  await boot(page, { data: { v: 2, me, list, couple, push, ...data }, extraInit: mine ? fakePush(mine) : undefined });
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

for (const [w, r] of [['a', 'b'], ['b', 'a']]) test(`torn up by ${w}: sealed or not, it leaves both books and never comes back`, async ({ browser }, info) => {
  const srv = await makeServer(), L = [half('t1', 'never mind'), sealedPromise('t2', 'forever is forever'), sealedPromise('t3', 'this one stays')];
  const W = await phone(browser, info, srv, w, { list: L }), R = await phone(browser, info, srv, r);
  await look(R); await expect(R.locator('#list .item')).toHaveCount(3); await look(W);
  await W.evaluate(() => { MP.tearUp('t1'); MP.tearUp('t2'); });
  await look(R); expect((await state(R)).list.map((p) => p.id)).toContain('t2'); // Undo is still possible
  await expect.poll(async () => (await state(W)).gone.length, { timeout: 9000 }).toBe(2);
  for (const p of [W, R, W, R]) await look(p);
  for (const p of [W, R]) { await p.reload(); await p.waitForFunction(() => window.Mailbox); await look(p); expect((await state(p)).list.map((x) => x.id)).toEqual(['t3']); }
  const N = await phone(browser, info, srv, r); await look(N); await look(W); await look(R); await look(N); // a new phone gets the book without it
  expect((await state(N)).list.map((x) => x.id)).toEqual(['t3']);
  await done(W, R, N);
});

test('torn up while the other one has it open: the view closes; Undo in time changes nothing there', async ({ browser }, info) => {
  const srv = await makeServer(), L = [sealedPromise('o1', 'open right now'), half('o2', 'being sealed')];
  const A = await phone(browser, info, srv, 'a', { list: L }), B = await phone(browser, info, srv, 'b'); await look(B); await look(A);
  const tear = async (id) => { await A.evaluate((x) => MP.askTearUp(MP.state.list.find((p) => p.id === x)), id); await expect(A.locator('#dlHint')).toContainText('It leaves both our books.'); await A.click('#dlYes'); };
  await tear('o1'); await A.click('#toast button'); await look(A); await look(B); expect((await state(B)).list.length).toBe(2);
  await B.evaluate(() => MP.viewSealed(MP.state.list.find((p) => p.id === 'o1'))); await tear('o1');
  await expect.poll(async () => { await look(A); await look(B); return (await state(B)).list.map((p) => p.id); }, { timeout: 12000 }).toEqual(['o2']);
  expect(await B.evaluate(() => MP.stack())).toEqual([]); await expect(B.locator('#toast')).toContainText('tore up a promise');
  await B.evaluate(() => MP.openEditor(MP.state.list[0])); await tear('o2');
  await expect.poll(async () => { await look(A); await look(B); return (await state(B)).list.length; }, { timeout: 12000 }).toBe(0);
  expect(await B.evaluate(() => MP.stack())).toEqual([]);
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

test('torn up while her copy is on its way here: it stays torn up, Undo brings back exactly one', async ({ browser }, info) => {
  const srv = await makeServer();
  const A = await phone(browser, info, srv, 'a', { list: [half('u1', 'on second thought')] }); await look(A);
  const B = await phone(browser, info, srv, 'b', { list: [sealedPromise('u1', 'on second thought')] }); await look(B);
  await A.evaluate(async () => { const real = window.fetch; window.fetch = async (...x) => { const r = await real(...x); if (!window.__torn) { window.__torn = 1; MP.tearUp('u1'); } return r; }; await Mailbox.sync(); });
  expect((await state(A)).list).toEqual([]);
  await A.click('#toast button'); await look(A);
  await expect.poll(async () => { await look(A); return (await state(A)).list.map((p) => [p.id, !!p.mB]); }).toEqual([['u1', true]]);
  await done(A, B);
});

test('a phone that stayed away for months still gets everything', async ({ browser }, info) => {
  const srv = await makeServer(), A = await phone(browser, info, srv, 'a', { list: [half('m1', 'whenever you come back')] }), B = await phone(browser, info, srv, 'b');
  await look(A); await look(B); await look(A); await A.evaluate(() => { MP.state.list.push({ id: 'm2', created: 1, text: 'still here', note: '', who: 'a', kept: false, mA: MP.state.list[0].mA }); MP.save(); return Mailbox.sync(); });
  srv.DB.exec('DELETE FROM mailbox'); // what the daily job does after 30 days
  await A.evaluate(() => { const m = JSON.parse(localStorage.getItem('mpMailbox.v1')); m.full = Date.now() - 21 * 864e5; localStorage.setItem('mpMailbox.v1', JSON.stringify(m)); });
  await A.reload(); await A.waitForFunction(() => window.Mailbox); await look(A); await look(B);
  await expect(B.locator('#list')).toContainText('still here');
  await done(A, B);
});

test('torn up, then restored from a backup: her later seal still arrives', async ({ browser }, info) => {
  const srv = await makeServer(), A = await phone(browser, info, srv, 'a', { list: [half('k1', 'kept in a drawer')] });
  await A.evaluate(() => { const copy = JSON.parse(JSON.stringify(MP.state)); MP.state.gone = ['k1']; MP.state.list = []; MP.restore(copy); });
  expect((await state(A)).gone).toEqual([]);
  const B = await phone(browser, info, srv, 'b', { list: [sealedPromise('k1', 'kept in a drawer')] }); await look(B); await look(A);
  await expect(A.locator('#list .sealedCard')).toHaveCount(1);
  await done(A, B);
});

test('a notification about a promise I tore up does not bring it back', async ({ browser }, info) => {
  const srv = await makeServer(), A = await phone(browser, info, srv, 'a', { mine: subscription('A'), data: { gone: ['g1'] } });
  const url = await A.evaluate((p) => MP.linkFor(p), sealedPromise('g1', 'gone is gone'));
  await A.evaluate((u) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'push', url: u } })), url); await A.waitForTimeout(300);
  expect((await state(A)).list).toEqual([]); expect(await A.evaluate(() => MP.stack())).toEqual([]);
  await done(A);
});
