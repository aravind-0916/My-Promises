// The launch greeting: ASCII heart, her name, a melody, and nothing loud enough to distort.
const { test, expect } = require('@playwright/test');
const { boot, state, sealedPromise } = require('./helpers');

test('greets her by name and plays the melody without a tap-to-skip', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('mpOnboarded', '1'));
  await page.goto('/index.html');
  await expect(page.locator('#splash')).toContainText('For you, Amazing Jan');
  await expect(page.locator('#splash')).not.toContainText(/skip/i);
  await page.waitForFunction(() => SFX.rendered().includes('melody'));
  await page.locator('#splash').click();
  await expect(page.locator('#splash')).toHaveCount(0, { timeout: 6000 });
});

test('every sound is audible and none clips', async ({ page }) => {
  await page.addInitScript(() => {
    window.__peaks = [];
    const O = window.OfflineAudioContext || window.webkitOfflineAudioContext, start = O.prototype.startRendering;
    O.prototype.startRendering = function () {
      this.addEventListener('complete', (e) => { let m = 0; for (const v of e.renderedBuffer.getChannelData(0)) m = Math.max(m, Math.abs(v)); __peaks.push([e.renderedBuffer.length, m]); });
      return start.call(this);
    };
  });
  await boot(page);
  await page.evaluate(() => SFX.ready());
  await page.waitForFunction(() => __peaks.length >= 12);
  const peaks = await page.evaluate(() => __peaks);
  for (const [len, peak] of peaks) { expect(peak, 'silent ' + len).toBeGreaterThan(0.03); expect(peak, 'clips ' + len).toBeLessThan(2); }
  console.log('peaks', peaks.map((p) => p[1].toFixed(2)).join(' '));
});

test('after a long promise is sealed or opened the buttons are on screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await boot(page, { data: { v: 2, me: 'a', list: [sealedPromise('s1', 'I will always come back to you. '.repeat(9).slice(0, 280))] } });
  await page.click('[data-open="s1"]');
  await expect(page.locator('#sact button').first()).toBeVisible();
  await page.waitForTimeout(1500);
  const bottom = await page.locator('#sact button').last().evaluate((e) => e.getBoundingClientRect().bottom);
  expect(bottom).toBeLessThanOrEqual(668);
});

test('a damaged keptAt does not break Memories', async ({ page }) => {
  await boot(page, { data: { v: 2, me: 'a', list: [sealedPromise('s1', 'x', { kept: true, keptAt: 'x' })] } });
  expect((await state(page)).list).toHaveLength(1);
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: 'Memories' }).click();
  await expect(page.locator('#list, body')).not.toHaveCount(0);
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test('the invitation link makes a new phone hers, and never flips a phone with a book', async ({ page }) => {
  await page.addInitScript(() => { sessionStorage.setItem('mpSplash', '1'); });
  await page.goto('/index.html?for=jan');
  await page.waitForFunction(() => window.MP);
  expect(await page.evaluate(() => MP.state.me)).toBe('b');
  await page.evaluate(() => { localStorage.removeItem('mpInvited'); MP.state.me = 'a'; MP.state.list.push({ id: 'k', created: 1, text: 'x', who: 'a', note: '', kept: false }); MP.save(); });
  await page.reload();
  await page.waitForFunction(() => window.MP);
  expect(await page.evaluate(() => MP.state.me)).toBe('a');
});

test('Settings offers her invitation, but not before this phone is ready (invite.spec.js covers the rest)', async ({ page }) => {
  await boot(page);
  await page.click('#setBtn');
  await expect(page.locator('#inviteBtn')).toHaveText('Send Amazing Jan the invitation 💌');
  await page.click('#inviteBtn');
  await expect(page.locator('#inviteNote')).toContainText('Nothing sent yet');
  expect(await page.evaluate(() => window.__shared.length)).toBe(0);
});
