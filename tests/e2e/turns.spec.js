// Each phone seals only its owner's side: write, seal, send; the other seals, confirms; vice versa.
const { test, expect } = require('@playwright/test');
const { boot, state, stamp, writePromise, ceremonyDone, sealOtherSide } = require('./helpers');

for (const [me, mine, theirs, pad, btn] of [['a', 'mA', 'mB', 'A', '#s2Next'], ['b', 'mB', 'mA', 'B', '#s3Next']]) {
  test(`phone ${me}: only my own thumbprint and seal, then send`, async ({ page }) => {
    await boot(page, { data: { v: 2, me, list: [] } });
    await writePromise(page, 'my turn');
    await page.click('#s1Next');
    await expect(page.locator(`#wrap${pad}`)).toBeVisible();
    await expect(page.locator(`#wrap${pad === 'A' ? 'B' : 'A'}`)).toBeHidden();
    await stamp(page, pad);
    await expect(page.locator(btn)).toHaveText('Seal & send 💌');
    await page.click(btn);
    await expect(page.locator('#stH')).toContainText('Send it to');
    await expect(page.locator('#stP')).toContainText('aren’t paired');
    const p = (await state(page)).list[0];
    expect(p[mine]).toBeTruthy(); expect(p[theirs]).toBeUndefined(); expect(p.sealedAt).toBeUndefined();
    await page.click('#sact button:has-text("Later")');
    await page.click('#list [data-edit]'); // opening it again offers to send, not the other one's pad
    await expect(page.locator('#stH')).toContainText('Send it to');
  });
}

test('the second seal asks to confirm, then seals', async ({ page }) => {
  await boot(page, { data: { v: 2, me: 'a', list: [] } });
  await writePromise(page, 'both of us, in turn');
  await page.click('#s1Next'); await stamp(page, 'A'); await page.click('#s2Next');
  await sealOtherSide(page);
  await ceremonyDone(page);
  expect((await state(page)).list[0].sealedAt).toBeGreaterThan(0);
});

test('a promise and a pairing that arrived by notification apply on opening, without a tap', async ({ page }) => {
  await boot(page, { data: { v: 2, me: 'a', list: [] } });
  await page.evaluate(async () => {
    const letter = MP.linkFor({ id: 'inb1', created: 1, text: 'from your phone', who: 'b', mB: { p: 1, s: 2, dx: 0, dy: 0, t: 'JAN' } });
    const pair = MP.base() + '#pair=' + MP.b64u.enc(JSON.stringify({ w: 'b', s: { endpoint: 'https://web.push.apple.com/fake-B', keys: {} }, b: 1 }));
    const box = await caches.open('mp-inbox');
    await box.put(new URL('inbox/1', location.href).href, new Response(pair));
    await box.put(new URL('inbox/2', location.href).href, new Response(letter));
  });
  // coming back to the app (Playwright's WebKit drops CacheStorage on reload, so no reload here)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#list .item')).toContainText('from your phone');
  const s = await state(page);
  expect(s.push.partnerSub.endpoint).toContain('fake-B');
  expect(await page.evaluate(async () => (await (await caches.open('mp-inbox')).keys()).length)).toBe(0);
});
