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
