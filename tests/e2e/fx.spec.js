const { test, expect } = require('@playwright/test');
const FX = '/tests/e2e/fixtures/fx.html', SPLASH = '/tests/e2e/fixtures/fx-splash.html';
const inked = (page, sel) => page.evaluate(sel => { const c = document.querySelector(sel), t = document.createElement('canvas'); t.width = c.width; t.height = c.height; const x = t.getContext('2d'); x.drawImage(c, 0, 0); const d = x.getImageData(0, 0, t.width, t.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++; return n; }, sel);
/* put a balloon on screen, away from the fixture's button */
const target = async page => {
  let t;
  await expect.poll(async () => { t = await page.evaluate(() => Fx.balloons().map((b, i) => ({ ...b, i })).find(b => !b.popped && b.x > 30 && b.x < innerWidth - 30 && b.y > 120 && b.y < innerHeight - 30)); return !!t; }, { timeout: 30000 }).toBe(true);
  return t;
};

test('balloons drift on one capped canvas and a tap pops one with sound and confetti', async ({ page }) => {
  await page.goto(FX);
  const info = await page.evaluate(() => ({ n: Fx.balloons().length, w: document.getElementById('fx-bg').width, iw: innerWidth, dpr: Math.min(devicePixelRatio, 2), pe: getComputedStyle(document.getElementById('fx-bg')).pointerEvents, canvases: document.querySelectorAll('canvas').length }));
  expect(info.n).toBeGreaterThanOrEqual(3); expect(info.n).toBeLessThanOrEqual(7);
  expect(info.w).toBe(Math.round(info.iw * info.dpr)); expect(info.pe).toBe('none'); expect(info.canvases).toBe(2);
  const a = await page.evaluate(() => Fx.balloons()[0].y);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => Fx.balloons()[0].y)).not.toBe(a);
  await expect.poll(() => inked(page, '#fx-bg')).toBeGreaterThan(200);
  const t = await target(page);
  await page.touchscreen.tap(t.x, t.y - 1);
  expect(await page.evaluate(() => sounds)).toContain('pop');
  expect(await page.evaluate(() => Fx.balloons().filter(b => b.popped).length)).toBe(1);
  expect(await page.evaluate(() => Fx.stats().particles)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => Fx.stats().particles)).toBe(0);
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('fx-top')).visibility)).toBe('hidden');
});

test('taps on controls do not pop, and the loop pauses under an overlay or when hidden', async ({ page }) => {
  await page.goto(FX);
  const t = await target(page);
  await page.evaluate(({ x, y }) => { const b = document.getElementById('btn'); b.style.cssText = `position:fixed;left:${x - 40}px;top:${y - 40}px;width:80px;height:80px`; }, t);
  await page.touchscreen.tap(t.x, t.y);
  expect(await page.evaluate(() => sounds)).toEqual([]);
  await page.evaluate(() => document.documentElement.classList.add('lock'));
  await expect.poll(() => page.evaluate(() => Fx.stats().running)).toBe(false);
  const y = await page.evaluate(() => Fx.balloons()[0].y);
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => Fx.balloons()[0].y)).toBe(y);
  await page.evaluate(() => document.documentElement.classList.remove('lock'));
  await expect.poll(() => page.evaluate(() => Fx.stats().running)).toBe(true);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  expect(await page.evaluate(() => Fx.stats().running)).toBe(false);
});

test('burst draws hearts or emoji, and plays the sound unless quiet', async ({ page }) => {
  await page.goto(FX);
  await page.evaluate(() => Fx.burst(150, 300, 12));
  await page.evaluate(() => Fx.burst(150, 300, 5, { emoji: ['🤗'], quiet: true }));
  expect(await page.evaluate(() => sounds)).toEqual(['heart']);
  expect(await page.evaluate(() => Fx.stats().particles)).toBe(17);
  await expect.poll(() => inked(page, '#fx-top')).toBeGreaterThan(50);
  await expect.poll(() => page.evaluate(() => Fx.stats().particles), { timeout: 8000 }).toBe(0);
});

test('reduced motion: no balloons, no heart bursts, a still emoji for reactions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(FX);
  expect(await page.evaluate(() => [Fx.balloons().length, Fx.stats().running])).toEqual([0, false]);
  await page.evaluate(() => Fx.burst(150, 300, 12));
  expect(await page.evaluate(() => Fx.stats().particles)).toBe(0);
  await page.evaluate(() => Fx.burst(150, 300, 12, { emoji: ['💋'] }));
  expect(await page.evaluate(() => Fx.stats().particles)).toBe(3);
});

test('launch splash draws the ASCII heart, types the title, ends by itself and shows once per session', async ({ page }) => {
  await page.goto(SPLASH);
  await expect(page.locator('#splash')).toBeVisible();
  await expect.poll(() => inked(page, '#ascii')).toBeGreaterThan(500);
  await expect(page.locator('#stitle')).toHaveText('For you, Amazing Jan');
  await expect(page.locator('#splash')).toHaveCount(0, { timeout: 6000 });
  await page.reload();
  await expect(page.locator('#splash')).toHaveCount(0, { timeout: 100 });
});

test('the launch greeting plays through even when tapped; letter links and reduced motion never show it', async ({ page, context }) => {
  await page.goto(SPLASH);
  await page.locator('#splash').click();
  await page.waitForTimeout(800);
  await expect(page.locator('#splash')).toHaveCount(1);
  await expect(page.locator('#splash')).not.toContainText('skip');
  await expect(page.locator('#splash')).toHaveCount(0, { timeout: 6000 });
  const p2 = await context.newPage();
  await p2.goto(SPLASH + '#letter=abc');
  await expect(p2.locator('#splash')).toHaveCount(0, { timeout: 100 });
  const p3 = await context.newPage();
  await p3.emulateMedia({ reducedMotion: 'reduce' });
  await p3.goto(SPLASH);
  await expect(p3.locator('#splash')).toHaveCount(0, { timeout: 100 });
});

test('photo art: convert, save, preview and use at launch', async ({ page, context }) => {
  await page.goto(SPLASH);
  const art = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 900; c.height = 1600; const x = c.getContext('2d');
    x.fillStyle = '#222'; x.fillRect(0, 0, 900, 1600); x.fillStyle = '#ddd'; x.beginPath(); x.arc(450, 800, 300, 0, 7); x.fill();
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const art = await Splash.fromImage(blob);
    Splash.save(art);
    const bytes = atob(art.d);
    return { ...art, len: bytes.length, mid: bytes.charCodeAt((art.h >> 1) * art.w + 32), corner: bytes.charCodeAt(0), saved: Splash.load().d === art.d };
  });
  expect(art.w).toBe(64); expect(art.h).toBeLessThanOrEqual(72); expect(art.len).toBe(art.w * art.h);
  expect(art.mid).toBeGreaterThan(200); expect(art.corner).toBeLessThan(40); expect(art.saved).toBe(true);
  await expect(page.locator('#splash')).toHaveCount(0, { timeout: 6000 });
  await page.evaluate(() => { window.pv = Splash.preview(); });
  await expect(page.locator('.mp-splash')).toBeVisible();
  await expect.poll(() => inked(page, '.mp-splash canvas'), { timeout: 8000 }).toBeGreaterThan(300);
  const box = await page.locator('.mp-splash canvas').boundingBox();
  expect(box.width).toBeLessThanOrEqual(page.viewportSize().width);
  await page.locator('.mp-splash').click();
  await page.evaluate(() => window.pv);
  await expect(page.locator('.mp-splash')).toHaveCount(0);
  const p2 = await context.newPage(); // new tab: new session, launch splash uses the photo
  await p2.goto(SPLASH);
  await expect.poll(() => inked(p2, '#ascii'), { timeout: 8000 }).toBeGreaterThan(300);
  expect(await p2.evaluate(() => { const c = document.getElementById('ascii'); return c.height > c.width; })).toBe(true);
  expect(await page.evaluate(async () => { Splash.clear(); const bad = await Splash.fromImage(new Blob(['x'], { type: 'text/plain' })).then(() => 0, () => 1); localStorage.mpSplashArt = '{"w":9,"h":9,"d":"AA=="}'; return [Splash.load(), bad]; })).toEqual([null, 1]);
});

test('animation frames stay inside the budget under load', async ({ page, browserName }) => {
  await page.goto(FX);
  if (browserName === 'chromium') { const cdp = await page.context().newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); }
  const r = await page.evaluate(() => new Promise(res => {
    const cost = [], raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = f => raf(t => { const s = performance.now(); f(t); cost.push(performance.now() - s); });
    let n = 0; const go = () => { if (n % 30 === 0) Fx.burst(150, 300, 26); if (++n < 90) raf(go); else { window.requestAnimationFrame = raf; cost.sort((a, b) => a - b); res({ frames: cost.length, median: cost[cost.length >> 1], p95: cost[cost.length * .95 | 0] }); } };
    raf(go);
  }));
  console.log('fx script cost per callback ms', JSON.stringify(r));
  expect(r.median).toBeLessThan(8);
});

/* against the integrated app */
const saved = { v: 2, names: { a: 'A', b: 'B' }, seals: { a: 'ARAV', b: 'JAN' }, me: 'a', list: [{ id: 'p1', created: 1, text: 'an unsealed draft', who: 'both', note: '', kept: false, mA: { p: 11, s: 12, dx: 70, dy: 4, t: 'ARAV' } }] };
const openApp = async page => {
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(s => { localStorage.setItem('ourPromises.v1', s); localStorage.setItem('mpOnboarded', '1'); sessionStorage.setItem('mpSplash', '1'); }, JSON.stringify(saved));
  await page.goto('/index.html');
  return errors;
};

test('app: saved marks are filled in by the worker and balloons run on the canvas, pausing under a sheet', async ({ page }) => {
  const errors = await openApp(page);
  const img = page.locator('[data-edit="p1"] .slot img');
  await expect(img).toHaveAttribute('src', /^data:image\/png/, { timeout: 15000 });
  expect(await page.evaluate(() => [!!document.getElementById('fx-bg'), !!document.getElementById('balloons'), Fx.stats().running, Fx.balloons().length > 2])).toEqual([true, false, true, true]);
  await page.locator('#setBtn').click();
  await expect.poll(() => page.evaluate(() => Fx.stats().running)).toBe(false);
  expect(errors).toEqual([]);
});

test('app: the first launch of a session shows the canvas splash and then the home screen', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(() => localStorage.setItem('mpOnboarded', '1'));
  await page.goto('/index.html');
  await expect.poll(() => page.evaluate(() => !!window.Splash && Splash.active)).toBe(true);
  await expect.poll(() => inked(page, '#ascii')).toBeGreaterThan(300);
  await expect(page.locator('#splash')).toHaveCount(0, { timeout: 6000 });
  expect(errors).toEqual([]);
});
