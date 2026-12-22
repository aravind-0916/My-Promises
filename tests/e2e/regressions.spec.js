// One test per bug found by the independent QA pass (QA-REPORT.md).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { boot, actionBtn, openEnvelope, state, sealedPromise, rA, rB } = require('./helpers');

const pushed = { mySub: { endpoint: 'https://web.push.apple.com/me', keys: { p256dh: 'x', auth: 'y' } }, partnerSub: { endpoint: 'https://web.push.apple.com/you', keys: { p256dh: 'x', auth: 'y' } }, relay: { url: 'https://relay.example', key: 'k'.repeat(12) }, announced: true };
const link = (page, p, from) => page.evaluate(({ p, from }) => MP.base() + '#letter=' + MP.b64u.enc(JSON.stringify({ ...MP.pack(p, from) })), { p, from });

/** every visible stage button can be scrolled to and is really on top there (nothing covers it) */
const blocked = (page) => page.evaluate(() => [...document.querySelectorAll('#sact button')].filter((b) => b.getClientRects().length).filter((b) => {
  b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !(t && b.contains(t));
}).map((b) => b.textContent));

for (const [name, text] of [['short', 'be kind'], ['medium', 'to always share the last bite of dessert and to call when the train is late, even if it is very late at night and we are both tired from work'], ['long', 'to always listen '.repeat(17).slice(0, 280)]]) {
  test(`B1: every stage button is reachable with a ${name} promise on a small phone`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await boot(page, { data: { names: { a: 'A', b: 'B' }, push: pushed, list: [sealedPromise('one', text, { kept: true, keptNote: 'we did it' })] } });
    await page.locator('[data-open]').click();
    await page.waitForTimeout(900);
    expect(await blocked(page), 'closed').toEqual([]);
    await page.locator('#sact button', { hasText: 'Open the envelope' }).click();
    await expect(actionBtn(page, 'Tear up')).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(900);
    expect(await blocked(page), 'open').toEqual([]);
    const g = await page.evaluate(() => { const q = (s) => document.querySelector(s); q('#stage').scrollTop = 0; return { title: q('.stitle').getBoundingClientRect().bottom, env: q('#ehost > *').getBoundingClientRect().top, w: q('#ehost > *').getBoundingClientRect().width }; });
    expect(g.env).toBeGreaterThanOrEqual(g.title - 1);
    expect(g.w).toBeGreaterThanOrEqual(200);
  });
}

test('B2: a draft without my seal cannot be shared, and a link never turns the phone into the sender', async ({ page }) => {
  const draft = { id: 'd', created: 1, text: 'draft', who: 'both', mB: rB };
  await boot(page, { data: { names: { a: 'A', b: 'B' }, me: 'a', list: [draft] } });
  await page.locator('[data-edit]').dispatchEvent('contextmenu');
  await expect(page.locator('#cardMenu [data-act=tear]')).toBeVisible();
  await expect(page.locator('#cardMenu [data-act=share]')).toHaveCount(0);
  await page.evaluate(() => MP.closeAll());
  // B's phone receives a letter that A sent without having sealed it
  const url = await link(page, draft, 'a');
  await page.evaluate((u) => { MP.state.me = 'b'; MP.handleUrl(u); }, url);
  await openEnvelope(page).catch(() => {});
  await expect(actionBtn(page, 'Add my seal')).toHaveCount(0);
  expect(await page.evaluate(() => MP.state.me)).toBe('b');
});

test('B3: a long message is shown whole', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await boot(page);
  const cut = await page.evaluate(() => { MP.toast('Turn on notifications first, then send your pairing link to your love again'); const e = document.getElementById('toast'); return { over: e.scrollWidth > e.clientWidth + 1, w: e.getBoundingClientRect().width }; });
  expect(cut.over).toBe(false);
  expect(cut.w).toBeLessThanOrEqual(375);
});

test('B4: opening my own link does not send "opened your promise"', async ({ page }) => {
  const sends = [];
  await page.route('https://relay.example/**', (r) => { sends.push(r.request().postData() || ''); return r.fulfill({ json: { ok: true } }); });
  const p = sealedPromise('one', 'mine');
  await boot(page, { data: { names: { a: 'A', b: 'B' }, me: 'a', push: pushed, list: [p] } });
  const url = await link(page, p, 'a');
  await page.evaluate((u) => MP.handleUrl(u), url);
  await openEnvelope(page);
  await page.waitForTimeout(500);
  expect(sends.filter((s) => s.includes('opened your promise'))).toEqual([]);
});

test('B5: script URLs carry a version, so a new page never runs an HTTP-cached old script', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(__dirname, '../../sw.js'), 'utf8');
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  const release = sw.match(/my-promises-v(\d+)/)[1];
  expect(srcs.length).toBeGreaterThan(5);
  for (const s of srcs) expect(s).toMatch(new RegExp(`\\?v=${release}$`));
});

test('B6 + B7: another message does not remove Undo, and the dialog mentions it', async ({ page }) => {
  await boot(page, { data: { names: { a: 'A', b: 'B' }, list: [sealedPromise('one', 'first')] } });
  await page.evaluate(() => MP.askTearUp(MP.state.list[0]));
  await expect(page.locator('#dlHint')).toContainText('undo');
  await page.click('#dlYes');
  await page.evaluate(() => MP.toast('something else happened'));
  await expect(page.locator('#toast button', { hasText: 'Undo' })).toBeVisible();
  await page.locator('#toast button').click();
  expect((await state(page)).list).toHaveLength(1);
});

test('B8: a damaged save still opens', async ({ page }) => {
  await boot(page, { data: { since: 20240101, names: { a: 5 }, list: [{ id: 'x', text: 'ok', created: 'yesterday', sealedAt: 'nope', mA: rA, mB: rB }] } });
  await expect(page.locator('.item')).toHaveCount(1);
  expect(page.errors).toEqual([]);
});
