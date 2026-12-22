// The lead's areas: data migrations, backup/restore across versions, undo, draft autosave, page layout.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { boot, expectClean, writePromise, openEnvelope, actionBtn, state, sealedPromise } = require('./helpers');

// v0: oldest saves (sigA/sigB images, live-sync code). v1: push + mark recipes. v2: style, daily, couple, outbox.
const V0 = { names: { a: 'A', b: 'B' }, code: 'ABCD-EFGH', list: [{ id: 'old', created: 1, text: 'legacy', sigA: 'data:image/png;base64,x', sigB: 'data:image/png;base64,y', extra: 1 }] };
const V1 = { names: { a: 'A', b: 'B' }, seals: { a: 'AA', b: 'BB' }, since: '2020-02-29', me: 'b', list: [sealedPromise('one', 'v1 promise', { kept: true })], push: { mySub: { endpoint: 'https://web.push.apple.com/me' }, partnerSub: { endpoint: 'https://web.push.apple.com/you' }, relay: { url: 'https://relay.example', key: 'k'.repeat(12) } } };
const V2 = { ...V1, v: 2, style: { wax: 'navy', mono: 'A&B' }, daily: { on: true, time: '07:30', anniv: true }, couple: 'c'.repeat(32), outbox: [{ tag: 't' }] };

for (const [name, save] of [['v0', V0], ['v1', V1], ['v2', V2]]) {
  test(`migration ${name} -> v2 keeps everything and fills defaults`, async ({ page }) => {
    await boot(page);
    const m = await page.evaluate((s) => MP.migrate(s), save);
    expect(m.v).toBe(2);
    expect(m.style).toEqual(save.style || { wax: 'crimson', mono: '' });
    expect(m.daily).toEqual(save.daily || { on: false, time: '08:00', anniv: false });
    expect(Array.isArray(m.outbox)).toBe(true);
    expect(typeof m.couple).toBe('string');
    for (const p of save.list) expect(m.list.find((q) => q.id === p.id)).toMatchObject(p);
    for (const k of ['code', 'since', 'me', 'push']) if (save[k] !== undefined) expect(m[k]).toEqual(save[k]);
    expect(await page.evaluate((s) => MP.migrate(MP.migrate(s)), save)).toEqual(m); // idempotent
  });

  test(`restore a ${name} backup onto a new phone`, async ({ page }, info) => {
    await boot(page);
    const file = info.outputPath('backup.json'); fs.writeFileSync(file, JSON.stringify(save));
    await page.click('#setBtn');
    await page.setInputFiles('#rsIn', file);
    await expect(page.locator('#bkNote')).toContainText('Restored 1 promise');
    const s = await state(page);
    expect(s.list.map((p) => p.id)).toEqual(save.list.map((p) => p.id));
    expect(s.names).toEqual(save.names);
    if (save.style) { expect(s.style).toEqual(save.style); expect(s.couple).toBe(save.couple); }
    expect(s.push.mySub).toBeUndefined(); // the push subscription belongs to the old install
  });
}

test('an invalid wax colour falls back to crimson', async ({ page }) => {
  await boot(page);
  expect(await page.evaluate(() => MP.migrate({ list: [], style: { wax: '"><x' } }).style.wax)).toBe('crimson');
});

async function tear(page) {
  await page.locator('[data-open]').first().click();
  await openEnvelope(page);
  await actionBtn(page, 'Tear up').click();
  await page.click('#dlYes');
}
const DATA = { names: { a: 'A', b: 'B' }, list: [sealedPromise('one', 'first'), sealedPromise('two', 'second')] };

test('undo brings a torn-up promise back', async ({ page }) => {
  await boot(page, { data: DATA });
  await tear(page);
  await expect(page.locator('.item')).toHaveCount(1);
  await page.locator('#toast button', { hasText: 'Undo' }).click();
  await expect(page.locator('.item')).toHaveCount(2);
  expect((await state(page)).list.map((p) => p.id)).toEqual(['one', 'two']);
  expect((await state(page)).trash).toBeUndefined();
  await expectClean(page);
});

test('after 5 seconds the tear-up is final', async ({ page }) => {
  await boot(page, { data: DATA });
  await tear(page);
  await expect(page.locator('#toast button')).toBeVisible();
  await page.waitForTimeout(5300);
  await expect(page.locator('#toast button')).toHaveCount(0);
  const s = await state(page); expect(s.list).toHaveLength(1); expect(s.trash).toBeUndefined();
});

test('an app killed during the undo window does not resurrect the promise', async ({ page }) => {
  await boot(page, { data: DATA });
  await tear(page);
  await page.reload(); await page.waitForFunction(() => window.MP);
  const s = await state(page); expect(s.list).toHaveLength(1); expect(s.trash).toBeUndefined();
});

test('the editor offers the two of us and no note field', async ({ page }) => {
  await boot(page);
  await page.click('#addBtn');
  await expect(page.locator('#whoSeg button')).toHaveCount(2);
  await expect(page.locator('#whoSeg button[aria-pressed="true"]')).toHaveCount(1);
  await expect(page.locator('#pnote')).toHaveCount(0);
});

test('the editor text survives the app being killed', async ({ page }) => {
  await boot(page);
  await writePromise(page, 'half written promise');
  await expect(page.locator('#pcount')).toHaveText('20 / 280');
  await page.waitForTimeout(400);
  await page.reload(); await page.waitForFunction(() => window.MP);
  await page.click('#addBtn');
  await expect(page.locator('#ptext')).toHaveValue('half written promise');
  await page.click('#s1Save');
  await page.click('#addBtn');
  await expect(page.locator('#ptext')).toHaveValue(''); // saved drafts do not come back a second time
});

test('nothing is wider than the screen; every input is at least 16px; controls are labelled', async ({ page }) => {
  await boot(page, { data: DATA });
  const check = (where) => page.evaluate((where) => {
    const d = document.documentElement, out = [];
    if (d.scrollWidth > d.clientWidth) out.push('page ' + where);
    for (const s of document.querySelectorAll('.sheet.open')) if (s.scrollWidth > s.clientWidth) out.push(s.id + ' ' + where);
    for (const i of document.querySelectorAll('input:not([type=file]):not([type=checkbox]),textarea,select')) if (i.offsetParent && parseFloat(getComputedStyle(i).fontSize) < 16) out.push('small input ' + i.id);
    for (const b of document.querySelectorAll('button,[role=button],input')) {
      if (!b.getClientRects().length || b.closest('[inert],[aria-hidden=true]') || b.tabIndex === -1) continue;
      const name = b.getAttribute('aria-label') || b.getAttribute('aria-labelledby') || b.textContent.trim() || b.labels?.length || b.placeholder;
      if (!name) out.push('unlabelled ' + (b.id || b.outerHTML.slice(0, 60)));
    }
    return out;
  }, where);
  expect(await check('home')).toEqual([]);
  await page.click('#addBtn'); await page.waitForTimeout(400); expect(await check('editor')).toEqual([]);
  await page.click('#edClose'); await page.click('#setBtn'); await page.waitForTimeout(400); expect(await check('settings')).toEqual([]);
});

test('opening a sheet hides the page behind it from keyboard and VoiceOver, closing returns focus', async ({ page }) => {
  await boot(page);
  await page.focus('#setBtn'); await page.keyboard.press('Enter');
  await expect(page.locator('#st')).toHaveClass(/open/);
  expect(await page.evaluate(() => [document.getElementById('home').inert, document.getElementById('addBtn').inert])).toEqual([true, true]);
  await expect.poll(() => page.evaluate(() => !!document.activeElement.closest('#st'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => document.activeElement.id)).toBe('setBtn');
  expect(await page.evaluate(() => document.getElementById('home').inert)).toBe(false);
});
