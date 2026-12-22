// The real service worker: after one visit the whole app must start with no network.
const { test, expect } = require('@playwright/test');
test.use({ serviceWorkers: 'allow' });

test('the app starts offline from the service worker, scripts, fonts and art included', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'offline emulation with a service worker is reliable only in Chromium here');
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { sessionStorage.setItem('mpSplash', '1'); localStorage.setItem('mpOnboarded', '1'); });
  await page.goto('/index.html');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.MP && window.Fx && window.Sync && window.Art && window.Envelope, null, { timeout: 10000 });
  await page.click('#addBtn');
  await page.fill('#ptext', 'offline promise');
  await page.click('#s1Next');
  await page.click('#inkA', { force: true });
  await expect(page.locator('#wrapA')).toHaveAttribute('data-p', 'print');
  expect(await page.evaluate(async () => (await document.fonts.load('700 20px "Playfair Display"')).length)).toBeGreaterThan(0);
  expect(await page.evaluate(async () => (await Art.print('a', 1234, 2)).w)).toBe(100);
  expect(errors).toEqual([]);
});
