// Pairing by invitation and by a short code. The real Worker code, a real SQLite, and phones that start with nothing.
const { test, expect } = require('@playwright/test');
const H = require('./helpers');
const { boot, state, sealedPromise } = H;
const { RELAY, KEY, subscription, makeServer, fakePush } = require('./server');

const LINK = /^http:\/\/localhost:\d+\/index\.html\?for=jan&c=[A-Za-z0-9_-]{16}$/;
async function open(browser, info, srv, url, { data, init } = {}) {
  const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });
  await srv.attach(ctx);
  const page = await ctx.newPage();
  await boot(page, { data, extraInit: init, hash: url ? url.slice(url.indexOf('?')) : '' });
  return page;
}
/** His phone: relay key and notifications set up, not paired with anyone. */
const his = (browser, info, srv, over = {}) => { const mine = subscription('A'); return open(browser, info, srv, '', { data: { v: 2, me: 'a', list: over.list || [], push: { mySub: mine, relay: { url: RELAY, key: KEY }, ...over.push } }, init: over.init === undefined ? fakePush(mine) : over.init }); };
/** Her Home Screen app, opened for the first time from the icon that kept the invitation's address. */
const hers = (browser, info, srv, link, o = {}) => open(browser, info, srv, link, { init: fakePush(subscription('B'), 'default'), ...o });
const settings = async (page) => { await page.click('#setBtn'); await expect(page.locator('#st')).toHaveClass(/open/); await page.waitForTimeout(400); };
const back = async (page) => { await page.click('#st [data-close]'); await page.waitForTimeout(350); };
async function invite(A) {
  await settings(A); await A.click('#inviteBtn');
  await expect.poll(() => A.evaluate(() => window.__shared.length)).toBe(1);
  const s = await A.evaluate(() => window.__shared.pop()); await back(A); return s;
}
const look = (page) => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); return Mailbox.sync(); });
const linked = (page) => page.evaluate(() => Sync.linked());
const done = async (...pages) => { for (const p of pages) { expect(p.errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]); await p.context().close(); } };
const opens = (srv) => srv.calls.filter((c) => c === '/invite/open').length;

test('the invitation: Safari changes nothing, the Home Screen app pairs by itself, both say Paired, books are one', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv, { list: [sealedPromise('p1', 'from before you came')] });
  const { url, title, text } = await invite(A);
  expect(url).toMatch(LINK); expect(title).toContain('My Promises'); expect(text).toContain('An invitation, just for you, Amazing Jan');

  const safari = await open(browser, info, srv, url);
  await safari.waitForTimeout(800); await look(safari);
  expect(opens(srv)).toBe(0); expect(await linked(safari)).toBe(false); expect((await state(safari))?.push?.relay).toBeUndefined();
  expect(new URL(safari.url()).search).toBe(new URL(url).search); // Add to Home Screen keeps this address

  const B = await hers(browser, info, srv, url);
  await expect.poll(() => linked(B)).toBe(true);
  await expect(B.locator('#list')).toContainText('from before you came');
  expect((await state(B)).me).toBe('b');
  await expect.poll(() => srv.DB.invites().map((r) => [r.used, r.data])).toEqual([[1, '']]); // the details are gone
  await look(A); expect(await linked(A)).toBe(true);
  for (const p of [A, B]) { await settings(p); await expect(p.locator('#pushState')).toContainText('Paired with'); await expect(p.locator('#pushState')).toContainText('two books stay the same'); await back(p); }
  await expect(B.locator('#meSeg [aria-pressed=true]')).toHaveText('Amazing Jan'); await settings(B); await expect(B.locator('#inviteBtn')).toBeHidden(); await back(B);

  await B.click('#letMe'); // the one thing left for her
  await expect(B.locator('#letMe')).toHaveCount(0);
  await expect.poll(async () => { await look(A); return (await state(A)).push.partnerSub?.endpoint; }).toContain('fake-B');
  expect(await A.evaluate(() => Sync.paired())).toBe(true); expect(await B.evaluate(() => Sync.paired())).toBe(true);

  const n = opens(srv); await B.reload(); await B.waitForFunction(() => window.Sync && Sync.paired()); await B.waitForTimeout(400);
  expect(opens(srv)).toBe(n); // answered once and for all
  await done(A, B, safari);
});

for (const [name, spoil] of [['expired', (srv) => srv.DB.exec('UPDATE invites SET exp = 1')], ['used', (srv) => srv.DB.exec("UPDATE invites SET used = 1, data = ''")], ['unknown', (srv) => srv.DB.exec('DELETE FROM invites')]]) {
  test(`an invitation that is ${name}: a kind word, nothing paired, not asked again`, async ({ browser }, info) => {
    const srv = await makeServer(), A = await his(browser, info, srv), { url } = await invite(A); spoil(srv);
    const B = await hers(browser, info, srv, url);
    await expect(B.locator('#toast')).toContainText('I’ll send you another');
    expect(await linked(B)).toBe(false);
    await B.waitForLoadState('networkidle'); await B.reload(); await B.waitForFunction(() => window.Invite); await B.waitForTimeout(500);
    expect(opens(srv)).toBe(1);
    await done(A, B);
  });
}

test('no connection the first time: it pairs as soon as there is one', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv), { url } = await invite(A);
  srv.down = true;
  const B = await hers(browser, info, srv, url); await B.waitForTimeout(500);
  expect(await linked(B)).toBe(false); await expect(B.locator('#toast')).not.toHaveClass(/on/);
  srv.down = false; await B.evaluate(() => dispatchEvent(new Event('online')));
  await expect.poll(() => linked(B)).toBe(true);
  await done(A, B);
});

test('a phone that already has a book keeps it, and shares it', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv, { list: [sealedPromise('a1', 'one of mine')] }), { url } = await invite(A);
  const B = await hers(browser, info, srv, url, { data: { v: 2, me: 'b', since: '2024-02-14', list: [sealedPromise('b1', 'one of yours', { kept: true, keptNote: 'that night' })], push: {} } });
  await expect.poll(async () => (await state(B)).list.length).toBe(2);
  const b1 = (await state(B)).list.find((p) => p.id === 'b1'); expect(b1.keptNote).toBe('that night'); expect(b1.kept).toBe(true);
  await look(A); expect((await state(A)).list.map((p) => p.id).sort()).toEqual(['a1', 'b1']); expect((await state(A)).since).toBe('2024-02-14');
  await done(A, B);
});

test('a phone that is already paired is left alone, and the code is not used up', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv), { url } = await invite(A);
  const push = { mySub: subscription('B'), partnerSub: subscription('X'), relay: { url: RELAY, key: KEY }, announced: true, hello: true }, couple = '7'.repeat(32);
  const B = await hers(browser, info, srv, url, { data: { v: 2, me: 'b', couple, list: [sealedPromise('b1', 'ours already')], push } });
  await B.waitForTimeout(700);
  const s = await state(B); expect(s.couple).toBe(couple); expect(s.push.partnerSub.endpoint).toContain('fake-X'); expect(opens(srv)).toBe(0);
  expect(srv.DB.invites()[0].used).toBe(0);
  await done(A, B);
});

test('nothing goes out before my side is ready, and I am told why', async ({ browser }, info) => {
  const srv = await makeServer(), note = (p) => p.locator('#inviteNote'), shared = (p) => p.evaluate(() => window.__shared.length);
  const noKey = await his(browser, info, srv, { push: { relay: undefined } });
  await settings(noKey); await noKey.click('#inviteBtn'); await expect(note(noKey)).toContainText('relay key is missing'); expect(await shared(noKey)).toBe(0);
  const off = await his(browser, info, srv, { push: { mySub: undefined }, init: fakePush(subscription('A'), 'default') });
  await settings(off); await off.click('#inviteBtn'); await expect(note(off)).toContainText('notifications are off'); expect(await shared(off)).toBe(0);
  const badKey = await his(browser, info, srv, { push: { relay: { url: RELAY, key: 'not-the-key' } } });
  await settings(badKey); await badKey.click('#inviteBtn'); await expect(note(badKey)).toContainText('isn’t accepted'); expect(await shared(badKey)).toBe(0);
  const A = await his(browser, info, srv); srv.down = true;
  await settings(A); await A.click('#inviteBtn'); await expect(note(A)).toContainText('no connection'); expect(await shared(A)).toBe(0);
  srv.down = false; await A.click('#inviteBtn'); await expect(note(A)).toBeHidden(); await expect.poll(() => shared(A)).toBe(1);
  await done(noKey, off, badKey, A);
});

test('iOS wanting a second tap offers the same invitation again', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv);
  await A.evaluate(() => { const real = navigator.share; let n = 0; navigator.share = async (d) => { if (!n++) { window.__first = d.url; throw new DOMException('x', 'NotAllowedError'); } return real(d); }; });
  await settings(A); await A.click('#inviteBtn'); await expect(A.locator('#inviteBtn')).toHaveText('It’s ready. Send it 💌');
  await A.click('#inviteBtn'); await expect.poll(() => A.evaluate(() => window.__shared.length)).toBe(1);
  expect(await A.evaluate(() => window.__shared[0].url === window.__first)).toBe(true); expect(srv.DB.invites()).toHaveLength(1);
  await done(A);
});

const codeOf = async (A) => { await settings(A); await A.click('#pairBtn'); await expect(A.locator('#codeOut b')).toHaveText(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/, { timeout: 15000 }); await expect(A.locator('#codeOut small')).toContainText('15 minutes'); return A.locator('#codeOut b').textContent(); };
const type = async (B, code) => { await B.fill('#pairIn', code); await B.click('#pairGo'); };

test('the short code: read out, typed any way, works once', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv), code = await codeOf(A);
  await type(A, code); await expect(A.locator('#toast')).toContainText('from this very phone'); expect(srv.DB.invites()[0].used).toBe(0);
  const B = await hers(browser, info, srv, ''), C = await hers(browser, info, srv, '');
  await settings(B); await type(B, ' ' + code.toLowerCase().replace('-', ' '));
  await expect.poll(() => linked(B), { timeout: 15000 }).toBe(true); await expect(B.locator('#pairIn')).toHaveValue('');
  expect((await state(B)).me).toBe('b'); expect(srv.DB.invites()[0]).toMatchObject({ used: 1, data: '' });
  await settings(C); await type(C, code); await expect(C.locator('#toast')).toContainText('already did its work', { timeout: 15000 }); expect(await linked(C)).toBe(false);
  await look(A); expect(await linked(A)).toBe(true);
  await done(A, B, C);
});

test('the short code: wrong, expired, offline, nonsense, too often', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv), code = await codeOf(A), B = await hers(browser, info, srv, '');
  const says = (t) => expect(B.locator('#toast')).toContainText(t, { timeout: 15000 });
  await settings(B);
  await type(B, 'hello'); await says('isn’t our code'); expect(opens(srv)).toBe(0);
  await type(B, code[0] === '2' ? '3' + code.slice(1) : '2' + code.slice(1)); await expect.poll(() => opens(srv), { timeout: 15000 }).toBe(1); await says('isn’t our code');
  srv.down = true; await type(B, code); await says('No connection'); srv.down = false;
  srv.DB.exec('UPDATE invites SET exp = 1'); await type(B, code); await says('has faded');
  srv.ip = '203.0.113.7'; for (let i = 0; i < 14; i++) await B.evaluate((u) => fetch(u + '/invite/open', { method: 'POST', body: JSON.stringify({ id: 'ab'.repeat(32) }) }).then((r) => r.status), RELAY);
  await type(B, code); await says('So many tries');
  expect(await linked(B)).toBe(false);
  await done(A, B);
});

test('her phone can show the code just as well, even before its notifications are on', async ({ browser }, info) => {
  const srv = await makeServer();
  const B = await open(browser, info, srv, '', { data: { v: 2, me: 'b', list: [], push: { relay: { url: RELAY, key: KEY } } }, init: fakePush(subscription('B'), 'default') });
  const A = await his(browser, info, srv), code = await codeOf(B);
  await settings(A); await type(A, code); await expect.poll(() => linked(A), { timeout: 15000 }).toBe(true);
  expect((await state(A)).me).toBe('a'); await look(B); expect(await linked(B)).toBe(true);
  expect((await state(B)).push.partnerSub.endpoint).toContain('fake-A');
  await done(A, B);
});

test('an old pairing link still works in the same field, and by opening it', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv), old = await A.evaluate(() => Sync.pairLink());
  const B = await hers(browser, info, srv, ''); await settings(B); await type(B, old);
  await expect.poll(() => linked(B)).toBe(true);
  const C = await open(browser, info, srv, '', { init: fakePush(subscription('C'), 'default') });
  await C.evaluate((u) => { location.hash = u.slice(u.indexOf('#')); }, old); await expect.poll(async () => (await state(C)).push.partnerSub?.endpoint).toContain('fake-A');
  await done(A, B, C);
});

test('unpairing takes back an invitation that is still on its way', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv), { url } = await invite(A);
  await A.evaluate(() => Sync.unpair()); await expect.poll(() => srv.DB.invites()[0].data).toBe('');
  const B = await hers(browser, info, srv, url); await expect(B.locator('#toast')).toContainText('I’ll send you another'); expect(await linked(B)).toBe(false);
  await done(A, B);
});

test('the server never holds the code or anything readable', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv), { url } = await invite(A), code = await codeOf(A);
  const seen = srv.DB.dump() + srv.posts.join(''), s = await state(A);
  for (const x of [url.split('c=')[1], code, code.replace('-', ''), s.couple, KEY, s.push.mySub.endpoint, s.push.mySub.keys.auth, 'workers.dev']) expect(seen).not.toContain(x);
  expect(srv.DB.invites()).toHaveLength(2);
  await done(A);
});

test('my own link, or my own code after a restart, is never used up here', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv), { url } = await invite(A), code = await codeOf(A);
  await A.reload(); await A.waitForFunction(() => window.Invite); await settings(A);
  for (const v of [url, code]) { await type(A, v); await expect(A.locator('#toast')).toContainText('from this very phone', { timeout: 15000 }); await A.fill('#pairIn', ''); }
  expect((await state(A)).me).toBe('a'); expect(srv.DB.invites().map((r) => r.used)).toEqual([0, 0]); expect(opens(srv)).toBe(0);
  await done(A);
});

test('unpaired without a connection: the old invitation still dies, and is not offered again', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv);
  await A.evaluate(() => { const real = navigator.share; let n = 0; navigator.share = async (d) => { if (!n++) { window.__first = d.url; throw new DOMException('x', 'AbortError'); } return real(d); }; });
  await settings(A); await A.click('#inviteBtn'); await expect(A.locator('#inviteBtn')).toHaveText('It’s ready. Send it 💌');
  srv.down = true; await A.evaluate(() => Sync.unpair()); await expect(A.locator('#inviteBtn')).toHaveText('Send Amazing Jan the invitation 💌');
  srv.down = false; await A.evaluate(() => dispatchEvent(new Event('online'))); await expect.poll(() => srv.DB.invites()[0].data).toBe('');
  await A.click('#inviteBtn'); await expect.poll(() => A.evaluate(() => window.__shared.length)).toBe(1);
  expect(await A.evaluate(() => window.__shared[0].url !== window.__first)).toBe(true);
  await done(A);
});

test('both show a code: whoever types first decides, and the phones end up together', async ({ browser }, info) => {
  const srv = await makeServer(), A = await his(browser, info, srv), a = await codeOf(A);
  const B = await open(browser, info, srv, '', { data: { v: 2, me: 'b', list: [], push: { relay: { url: RELAY, key: KEY } } }, init: fakePush(subscription('B'), 'default') }), b = await codeOf(B);
  await type(B, a); await expect.poll(async () => (await state(B)).couple === (await state(A)).couple, { timeout: 15000 }).toBe(true);
  await expect.poll(() => srv.DB.invites().map((r) => r.used)).toEqual([1, 1]);
  await type(A, b); await expect(A.locator('#toast')).toContainText('already did its work', { timeout: 15000 });
  await look(B); await look(A); expect([await linked(A), await linked(B)]).toEqual([true, true]);
  await done(A, B);
});
