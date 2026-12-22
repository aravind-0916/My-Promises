// envelope.js + sound.js in isolation (tests/e2e/fixtures/envelope.html), so app integration cannot affect them.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');

test.beforeEach(async ({ page }) => {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text() + m.location().url)) page.errors.push(m.text()); });
  // served from disk, so these do not depend on the shared web server
  await page.route('http://envelope.test/**', (r) => {
    const name = new URL(r.request().url()).pathname.slice(1), js = name === 'envelope.js' || name === 'sound.js';
    r.fulfill({ body: fs.readFileSync(path.join(ROOT, js ? name : 'tests/e2e/fixtures/envelope.html')), contentType: js ? 'application/javascript' : 'text/html; charset=utf-8' });
  });
  await page.goto('http://envelope.test/');
});
test.afterEach(async ({ page }) => { expect(page.errors).toEqual([]); });

test('art is bitmaps: no SVG, no filters, flap needs no backface-visibility', async ({ page }) => {
  const r = await page.evaluate(() => {
    mk({ state: 'closed' });
    const css = document.getElementById('envelope-css').textContent;
    return { svg: env.el.querySelectorAll('svg').length, canvas: env.el.querySelectorAll('canvas').length, bad: /filter\s*:|backface|preserve-3d|background-clip\s*:\s*text/.test(css) };
  });
  expect(r.svg).toBe(0);
  expect(r.canvas).toBeGreaterThan(6);
  expect(r.bad).toBe(false);
});

test('seal and open animate only transform and opacity and end in the right rest state', async ({ page }) => {
  await page.evaluate(() => mk());
  for (const [fn, end] of [['seal', 'closed'], ['open', 'open']]) {
    const keys = await page.evaluate((fn) => {
      window.done = env[fn]();
      const ignore = ['offset', 'easing', 'composite', 'computedOffset'];
      return [...new Set(document.getAnimations().flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k))).filter((k) => !ignore.includes(k)))].sort();
    }, fn);
    expect(keys).toEqual(['opacity', 'transform']);
    await page.evaluate(() => window.done);
    const s = await page.evaluate(() => ({
      state: env.state,
      busy: env.el.classList.contains('env-busy'),
      out: env.el.querySelector('.env-face-out').style.opacity,
      inn: env.el.querySelector('.env-face-in').style.opacity,
      seal: env.el.querySelector('.env-seal').style.visibility,
      front: env.el.querySelector('.env-clip').classList.contains('env-front'),
      filled: document.getAnimations().filter((a) => a.effect.getTiming().iterations === 1).length,
    }));
    expect(s).toEqual(end === 'closed'
      ? { state: end, busy: false, out: '1', inn: '0', seal: 'visible', front: false, filled: 0 }
      : { state: end, busy: false, out: '0', inn: '1', seal: 'hidden', front: true, filled: 0 });
  }
});

test('sounds are scheduled at the gesture when the callback takes a delay, deferred when it does not', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const calls = [];
    const sfx = {}; ['flap', 'wax', 'crack'].forEach((n) => { sfx[n] = (d) => calls.push([n, d]); });
    let legacy = 0; sfx.chime = () => { legacy++; };
    mk({ sfx });
    const p = env.seal();
    const atGesture = calls.slice(), early = legacy;
    await p;
    await new Promise((res) => setTimeout(res, 100));
    return { atGesture, early, legacy };
  });
  expect(r.atGesture.map((c) => c[0])).toEqual(['flap', 'wax']);
  for (const [, d] of r.atGesture) { expect(d).toBeGreaterThan(0.3); expect(d).toBeLessThan(1.5); }
  expect(r.early).toBe(0);
  expect(r.legacy).toBe(1);
});

test('thumbnails are one cached bitmap per style; wax and kept change it', async ({ page }) => {
  const r = await page.evaluate(() => {
    const src = (o) => Envelope.thumb(o).querySelector('img').src;
    const a = Envelope.thumb({ fast: true });
    return { kids: a.children.length, same: src({}) === src({ fast: true, wax: 'crimson' }), wax: src({}) !== src({ wax: 'navy' }), kept: src({}) !== src({ kept: true }), unknown: src({ wax: 'nope' }) === src({}), png: src({}).startsWith('data:image/png') };
  });
  expect(r).toEqual({ kids: 1, same: true, wax: true, kept: true, unknown: true, png: true });
});

test('WAX, sealBitmap and the kept stamp', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const px = async (w, n) => { const c = await Envelope.sealBitmap('A \u2665 J', w, n); return { n: c.width, rgba: [...c.getContext('2d').getImageData(n / 2, Math.round(n * 0.75), 1, 1).data] }; };
    mk({ kept: true });
    const had = !!env.el.querySelector('.env-stamp[aria-label="Kept"]');
    env.setKept(false); const off = !env.el.querySelector('.env-stamp');
    env.setKept(true); const on = !!env.el.querySelector('.env-stamp');
    return { keys: Object.keys(Envelope.WAX), shape: Object.values(Envelope.WAX).every((w) => w.name && w.light && w.mid && w.dark), small: await px('navy', 120), big: await px('emerald', 900), had, off, on };
  });
  expect(r.keys).toEqual(['crimson', 'rose', 'navy', 'emerald']);
  expect(r.shape).toBe(true);
  expect(r.small.n).toBe(120);
  expect(r.big.n).toBe(900);
  expect(r.small.rgba[2]).toBeGreaterThan(r.small.rgba[0]); // navy is blue
  expect(r.big.rgba[1]).toBeGreaterThan(r.big.rgba[0]); // emerald is green
  expect(r.had && r.off && r.on).toBe(true);
});

test('seal is a labelled keyboard button; reduced motion is instant; destroy mid-animation settles', async ({ page }) => {
  await page.evaluate(() => mk({ state: 'closed', tapToOpen: true }));
  const seal = page.getByRole('button', { name: 'Break the wax seal' });
  await seal.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => env.state), { timeout: 15000 }).toBe('open');
  const settled = await page.evaluate(async () => { const p = env.seal(); env.destroy(); await p; return !document.querySelector('.env-stage'); });
  expect(settled).toBe(true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const r = await page.evaluate(async () => { mk(); const p = env.seal(); const n = document.getAnimations().length; await p; return { n, state: env.state }; });
  expect(r).toEqual({ n: 0, state: 'closed' });
});

test('SFX: same names, every effect pre-renders and accepts a delay, mute persists', async ({ page }) => {
  await page.mouse.click(5, 5); // gesture: creates and unlocks the AudioContext
  const r = await page.evaluate(async () => {
    const names = ['pop', 'tap', 'ink', 'press', 'stamp', 'wax', 'crack', 'flap', 'chime', 'kept', 'heart', 'melody'];
    await SFX.ready();
    names.forEach((n) => { SFX[n](); SFX[n](0.29); });
    SFX.setMuted(true); const muted = SFX.muted, stored = localStorage.getItem('mpMuted'); SFX.setMuted(false);
    SFX.volume = 0.5;
    return { missing: names.filter((n) => typeof SFX[n] !== 'function' || SFX[n].length !== 1), rendered: SFX.rendered().sort(), want: names.sort(), muted, stored, volume: SFX.volume };
  });
  expect(r.missing).toEqual([]);
  expect(r.rendered).toEqual(r.want);
  expect([r.muted, r.stored, r.volume]).toEqual([true, '1', 0.5]);
});

test('no long task over 50 ms while sealing and opening once warmed (Chromium)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'longtask is Chromium-only');
  await page.evaluate(() => { Envelope.prewarm({ monogram: 'A \u2665 J' }); });
  await page.waitForTimeout(1200);
  const long = await page.evaluate(async () => {
    mk();
    await new Promise((r) => setTimeout(r, 300));
    const out = [];
    const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => out.push(e.duration)));
    po.observe({ entryTypes: ['longtask'] });
    await env.seal(); await env.open();
    po.disconnect();
    return out;
  });
  expect(long.filter((d) => d > 50), 'long tasks (ms)').toEqual([]);
});
