const { test, expect } = require('@playwright/test');
const H = require('./helpers');
const { boot, shot, expectClean, state } = H;

/* The shared helper may mark the phone as onboarded (localStorage['ourPromises.onboarded']='1') so other specs skip the tour.
 * These tests want a real first launch, so they remove that flag again (init scripts run in the order they were added). */
const fresh = () => localStorage.removeItem('ourPromises.onboarded');
const firstLaunch = (page, opts = {}) => boot(page, { ...opts, extraInit: fresh });
const ob = (page) => page.locator('#ob');
const idx = (page) => page.evaluate(() => MP.onboarding.index());
const noPageScroll = async (page, label) => {
  const o = await page.evaluate(() => ({ x: scrollX, html: document.documentElement.scrollWidth - document.documentElement.clientWidth, body: document.body.scrollWidth - document.body.clientWidth }));
  expect(o, label).toEqual({ x: 0, html: 0, body: 0 });
};
/** a real horizontal swipe: touch events in Chromium (CDP), a horizontal wheel elsewhere */
async function swipe(page, dir = 1) {
  const box = await page.locator('#obTrack').boundingBox();
  const y = box.y + box.height * 0.3, x0 = box.x + box.width * (dir > 0 ? 0.85 : 0.15), x1 = box.x + box.width * (dir > 0 ? 0.1 : 0.9);
  if (page.context().browser().browserType().name() === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
    for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * i / 8, y }] }); await page.waitForTimeout(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  } else {
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.wheel(dir * box.width * 0.7, 0);
  }
}

test.describe('onboarding', () => {
  test('first launch shows it; Next/Back through three cards; choosing "her" sets me=b; never shows again', async ({ page }, info) => {
    await firstLaunch(page);
    await expect(ob(page)).toHaveClass(/open/);
    await expect(page.locator('#obH1')).toHaveText('Your promise book, sealed with your thumbprints');
    expect(await page.evaluate(() => MP.stack())).toEqual(['ob']);
    await expect(page.locator('#obBack')).toBeHidden();
    await page.waitForTimeout(400);
    await shot(page, 'onboarding-1', info);
    await noPageScroll(page, 'card 1');

    await page.click('#obNext');
    await expect.poll(() => idx(page)).toBe(1);
    await expect(page.locator('#obH2')).toHaveText('Ink, thumb, seal');
    await expect(page.locator('.ob-card').nth(1)).toHaveAttribute('aria-hidden', 'false');
    await expect(page.locator('.ob-card').nth(0)).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('#obLive')).toContainText('Step 2 of 3');
    await page.waitForTimeout(600);
    await shot(page, 'onboarding-2', info);
    await page.click('#obBack');
    await expect.poll(() => idx(page)).toBe(0);
    await page.click('#obNext'); await expect.poll(() => idx(page)).toBe(1);
    await page.click('#obNext'); await expect.poll(() => idx(page)).toBe(2);
    await expect(page.locator('#obNext')).toHaveText('Start ♥');
    await page.waitForTimeout(600);
    await shot(page, 'onboarding-3', info);
    await noPageScroll(page, 'card 3');
    // the card really is scrolled into view (and only it)
    const vis = await page.evaluate(() => { const t = document.getElementById('obTrack'); return Math.round(t.scrollLeft / t.clientWidth); });
    expect(vis).toBe(2);

    await page.fill('#obNb', 'Jan ♥');
    await page.locator('label.ob-pick', { hasText: 'Her phone' }).click();
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(ob(page)).not.toHaveClass(/open/);
    await expectClean(page, 'after onboarding');
    const st = await state(page);
    expect(st.me).toBe('b');
    expect(st.prefs.onboarded).toBe(true);
    expect(st.names.b).toBe('Jan ♥');
    await expect(page.locator('#nB')).toHaveText('Jan ♥');
    await expect(page.locator('#list .empty h3')).toHaveText('Your promise book is empty');

    await page.reload(); await page.waitForFunction(() => window.MP);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => MP.stack())).toEqual([]);
    await expect(ob(page)).toHaveCount(0);
    expect(page.errors).toEqual([]);
  });

  test('splash first, then the tour, then home', async ({ page }) => {
    await firstLaunch(page, { splash: true });
    await expect(page.locator('#splash')).toBeVisible();
    await page.click('#splash');
    await expect(page.locator('#splash')).toHaveCount(0, { timeout: 5000 });
    await expect(ob(page)).toBeVisible();
    await page.click('#obSkip');
    await expectClean(page);
    await expect(page.locator('#list .empty h3')).toHaveText('Your promise book is empty');
    expect(page.errors).toEqual([]);
  });

  test('Skip closes it, keeps defaults and marks the phone onboarded; Escape counts as skip', async ({ page }) => {
    await firstLaunch(page);
    await expect(ob(page)).toHaveClass(/open/);
    await page.click('#obSkip');
    await expectClean(page, 'skip');
    let st = await state(page);
    expect(st.prefs.onboarded).toBe(true); expect(st.me).toBe('a'); expect(st.names.a).toBe('Stupid man');
    // replay from Settings, then Escape
    await page.click('#setBtn'); await expect(page.locator('#st')).toHaveClass(/open/);
    await page.click('#obAgain');
    await expect(ob(page)).toHaveClass(/open/);
    expect(await page.evaluate(() => MP.stack())).toEqual(['ob']);
    await page.keyboard.press('Escape');
    await expectClean(page, 'escape');
    st = await state(page);
    expect(st.prefs.onboarded).toBe(true);
    expect(page.errors).toEqual([]);
  });

  test('never shown for upgraded v1 data, nor for a phone that already has promises', async ({ page }) => {
    await firstLaunch(page, { data: { names: { a: 'A', b: 'B' }, seals: { a: 'ARAV', b: 'JAN' }, since: '', me: 'a', code: 'X', list: [] } });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => MP.stack())).toEqual([]);
    await expect(ob(page)).toHaveCount(0);
    expect(await page.evaluate(() => MP.state.prefs.onboarded)).toBe(true);
    // v2 save that has promises but no onboarded flag (e.g. restored by hand): an existing user, no tour
    await page.evaluate(() => { localStorage.setItem('ourPromises.v1', JSON.stringify({ v: 2, list: [{ id: 'q', text: 'hi', created: 1 }], prefs: { onboarded: false } })); });
    await page.reload(); await page.waitForFunction(() => window.MP); await page.waitForTimeout(300);
    expect(await page.evaluate(() => MP.stack())).toEqual([]);
    expect((await state(page)).prefs.onboarded).toBe(true);
    expect(page.errors).toEqual([]);
  });

  test('not shown when the app is opened from a #letter= link; marked onboarded after handling', async ({ page }) => {
    await boot(page); // any phone: just to build a link
    const link = await page.evaluate(() => MP.linkFor({ id: 'L1', created: 1700000000000, text: 'to dance in the kitchen', note: '', who: 'both', mA: { p: 1, s: 2, dx: 30, dy: 5, t: 'ARAV' } }));
    const hash = link.slice(link.indexOf('#'));
    await page.evaluate(() => localStorage.clear());
    await page.addInitScript(fresh);
    await page.goto('/index.html?fresh=1' + hash); // a different URL, so this is a real new launch
    await page.waitForFunction(() => window.MP);
    await expect(page.locator('#stage')).toBeVisible();
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => MP.stack())).not.toContain('ob');
    await expect.poll(async () => (await state(page))?.prefs?.onboarded).toBe(true);
    await page.reload(); await page.waitForFunction(() => window.MP); await page.waitForTimeout(300);
    expect(await page.evaluate(() => MP.stack())).toEqual([]);
    expect(page.errors).toEqual([]);
  });

  test('the notifications button calls enablePush and explains the Home Screen requirement', async ({ page }) => {
    await firstLaunch(page);
    await page.evaluate(() => { window.__pushCalls = 0; window.enablePush = async () => { window.__pushCalls++; }; });
    await page.click('#obNext'); await page.click('#obNext');
    await expect.poll(() => idx(page)).toBe(2);
    await expect(page.locator('#obPushNote')).toContainText('Home Screen');
    await page.click('#obPush');
    await expect.poll(() => page.evaluate(() => window.__pushCalls)).toBe(1);
    // after a successful subscribe the card says so
    await page.evaluate(() => { window.enablePush = async () => { window.__pushCalls++; MP.state.push.mySub = { endpoint: 'https://web.push.apple.com/x', keys: {} }; }; });
    await page.click('#obPush');
    await expect(page.locator('#obPushNote')).toContainText('Notifications are on');
    expect(page.errors).toEqual([]);
  });

  test('swiping moves between cards without any page-level horizontal scroll', async ({ page }) => {
    await firstLaunch(page);
    await expect(ob(page)).toHaveClass(/open/);
    await page.waitForTimeout(400);
    await swipe(page, 1);
    await expect.poll(() => idx(page), { timeout: 4000 }).toBe(1);
    await noPageScroll(page, 'after swipe 1');
    await swipe(page, 1);
    await expect.poll(() => idx(page), { timeout: 4000 }).toBe(2);
    await noPageScroll(page, 'after swipe 2');
    await swipe(page, -1);
    await expect.poll(() => idx(page), { timeout: 4000 }).toBe(1);
    // snapped exactly to a card
    await expect.poll(() => page.evaluate(() => { const t = document.getElementById('obTrack'); return t.scrollLeft % t.clientWidth; }), { timeout: 4000 }).toBeLessThan(2);
    await noPageScroll(page, 'after swipe back');
    expect(page.errors).toEqual([]);
  });

  test('keyboard: arrows move, Tab stays inside, focus starts on the title; reduced motion jumps without sliding', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await firstLaunch(page);
    await expect(ob(page)).toHaveClass(/open/);
    expect(await page.evaluate(() => document.activeElement.id)).toBe('obH1');
    await page.keyboard.press('ArrowRight');
    expect(await idx(page)).toBe(1);
    // reduced motion: the track is already at card 2, no smooth scroll
    expect(await page.evaluate(() => { const t = document.getElementById('obTrack'); return Math.abs(t.scrollLeft - t.clientWidth); })).toBeLessThan(2);
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement.closest('#ob')), 'tab ' + i).toBe(true);
    }
    await page.keyboard.press('Shift+Tab');
    expect(await page.evaluate(() => !!document.activeElement.closest('#ob'))).toBe(true);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.ob-float')).animationName)).toBe('none');
    expect(page.errors).toEqual([]);
  });
});
