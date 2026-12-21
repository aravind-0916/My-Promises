const { test, expect } = require('@playwright/test');
const { boot, stamp, writePromise, actionBtn, ceremonyDone } = require('./helpers');

test('no long task over 50 ms while stamping and during the ceremony; animations are transform/opacity only', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'PerformanceObserver longtask is Chromium-only');
  await boot(page, { extraInit: () => { window.__long = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] }); } });
  await writePromise(page, 'to be kind');
  await page.click('#s1Next'); await stamp(page, 'A'); await page.click('#s2Next'); await stamp(page, 'B'); await page.click('#s3Next');
  await ceremonyDone(page);
  const long = await page.evaluate(() => window.__long);
  console.log('long tasks (ms):', JSON.stringify(long));
  expect(Math.max(0, ...long)).toBeLessThanOrEqual(50);
  const bad = await page.evaluate(() => document.getAnimations().flatMap((a) => (a.effect?.getKeyframes?.() || []).flatMap((k) => Object.keys(k))).filter((k) => !['offset', 'easing', 'composite', 'computedOffset', 'transform', 'opacity', 'visibility', 'filter'].includes(k)));
  expect(bad).toEqual([]);
});
