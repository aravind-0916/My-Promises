// Gestures and motion (owner: motion): drag-to-dismiss on every sheet, swipe-down on the stage,
// the spring helpers, and the tap sound on pointerdown.
// Touches are synthesised as PointerEvents with pointerType 'touch' (works the same in Chromium and WebKit, no CDP).
const { test, expect } = require('@playwright/test');
const path = require('path');
const { boot, expectClean, sealedPromise } = require('./helpers');

const SHOTS = path.join(__dirname, '..', 'screenshots');
const seeded = (list = [sealedPromise('s1', 'to always share the last bite')]) => ({ names: { a: 'Stupid man', b: 'Amazing Jan' }, seals: { a: 'ARAV', b: 'JAN' }, since: '2024-02-14', me: 'a', code: '', list });

/** Install a tiny touch driver in the page: down / move / up on the element under the finger (implicit capture). */
async function driver(page) {
  await page.evaluate(() => {
    const P = (window.__pt = { t: null, x: 0, y: 0 });
    const fire = (type, x, y) => {
      const t = type === 'pointerdown' ? document.elementFromPoint(x, y) || document.body : P.t || document.body;
      if (type === 'pointerdown') P.t = t;
      P.x = x; P.y = y;
      t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1, width: 20, height: 20, pressure: type === 'pointerup' ? 0 : 0.5 }));
      return t;
    };
    P.down = (x, y) => { const t = fire('pointerdown', x, y); return t.id || t.className || t.tagName; };
    P.move = async (dx, dy, ms, steps) => {
      const x0 = P.x, y0 = P.y;
      for (let i = 1; i <= steps; i++) { await new Promise((r) => setTimeout(r, ms / steps)); fire('pointermove', x0 + (dx * i) / steps, y0 + (dy * i) / steps); }
    };
    P.up = (type = 'pointerup') => { fire(type, P.x, P.y); P.t = null; };
  });
}
const down = (page, x, y) => page.evaluate(([x, y]) => __pt.down(x, y), [x, y]);
const move = (page, dx, dy, ms = 300, steps = 10) => page.evaluate(([dx, dy, ms, steps]) => __pt.move(dx, dy, ms, steps), [dx, dy, ms, steps]);
const up = (page, type) => page.evaluate((t) => __pt.up(t), type);
/** a whole drag: down at (x,y), move by dy over ms, optionally hold still, then release */
async function drag(page, x, y, dy, { ms = 400, steps = 12, hold = 150, dx = 0 } = {}) {
  await down(page, x, y); await move(page, dx, dy, ms, steps);
  if (hold) await page.waitForTimeout(hold);
  await up(page);
}
const center = async (page, sel) => { const b = await page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const ty = (page, sel) => page.evaluate((s) => { const t = getComputedStyle(document.querySelector(s)).transform; return t === 'none' ? 0 : new DOMMatrixReadOnly(t).m42; }, sel);
const stackIds = (page) => page.evaluate(() => MP.stack());
/** wait until a sheet has finished sliding in (open transition over) */
const settled = (page, sel) => expect.poll(() => ty(page, sel), { timeout: 3000 }).toBeLessThan(0.5);
async function openSettings(page) {
  await page.click('#setBtn'); await expect(page.locator('#st')).toHaveClass(/open/); await settled(page, '#st');
}

test.describe('drag to dismiss: sheets', () => {
  test('settings: the sheet follows the finger, the veil fades, a slow drag past the threshold closes it cleanly', async ({ page }, info) => {
    await boot(page, { data: seeded() }); await driver(page);
    await openSettings(page);
    const [x, y] = await center(page, '#stTitle');
    await down(page, x, y); await move(page, 0, 240, 400, 12);
    const mid = await page.evaluate(() => ({ t: getComputedStyle(document.getElementById('st')).transform, veil: +getComputedStyle(document.getElementById('veil')).opacity, st: MP.motion.state() }));
    expect(new DOMMatrixReadOnlyShim(mid.t).y).toBeGreaterThan(200); // follows the finger 1:1
    expect(new DOMMatrixReadOnlyShim(mid.t).y).toBeLessThan(260);
    expect(mid.veil).toBeGreaterThan(0.2); expect(mid.veil).toBeLessThan(0.95); // fades in proportion
    expect(mid.st).toMatchObject({ kind: 'sheet', id: 'st', phase: 'drag' });
    await page.screenshot({ path: path.join(SHOTS, `motion-sheet-drag-${info.project.name}.png`) });
    await page.waitForTimeout(160); await up(page);
    expect(await stackIds(page)).toEqual([]);
    await expectClean(page, 'after drag-dismiss');
    // the inline styles are handed back, so the normal CSS open/close transition still works
    await expect.poll(() => page.evaluate(() => document.getElementById('st').style.cssText.replace(/z-index:[^;]*;?/, '').trim())).toBe('');
    await expect.poll(() => page.evaluate(() => document.getElementById('veil').style.cssText.replace(/z-index:[^;]*;?/, '').trim())).toBe('');
    await openSettings(page);
    await page.click('#st [data-close]'); await expectClean(page, 'X after drag');
    expect(page.errors).toEqual([]);
  });

  test('a short slow drag springs back and the sheet stays open', async ({ page }) => {
    await boot(page, { data: seeded() }); await driver(page);
    await openSettings(page);
    const [x, y] = await center(page, '#stTitle');
    await drag(page, x, y, 50, { ms: 500, hold: 200 });
    expect(await stackIds(page)).toEqual(['st']);
    await expect.poll(() => ty(page, '#st'), { timeout: 3000 }).toBeLessThan(0.5);
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.getElementById('veil')).opacity)).toBe('1');
    await expect.poll(() => page.evaluate(() => document.getElementById('st').style.transform + document.getElementById('st').style.transition)).toBe('');
    await expect(page.locator('#st')).toHaveClass(/open/);
    // a tap after the drag still works (the swallowed click is only the drag's own)
    await page.waitForTimeout(450); await page.click('#st [data-close]'); await expectClean(page);
    expect(page.errors).toEqual([]);
  });

  test('a fast short flick closes the sheet', async ({ page }) => {
    await boot(page, { data: seeded() }); await driver(page);
    await openSettings(page);
    const [x, y] = await center(page, '#stTitle');
    await drag(page, x, y, 90, { ms: 48, steps: 4, hold: 0 });
    expect(await stackIds(page)).toEqual([]);
    await expectClean(page, 'flick');
    expect(page.errors).toEqual([]);
  });

  test('dragging up rubber-bands (moves much less than the finger) and returns', async ({ page }) => {
    await boot(page, { data: seeded() }); await driver(page);
    await openSettings(page);
    const [x, y] = await center(page, '#stTitle');
    await down(page, x, y); await move(page, 0, -240, 300, 10);
    const t = await ty(page, '#st');
    expect(t).toBeLessThan(-5); expect(t).toBeGreaterThan(-120);
    await up(page);
    await expect.poll(() => ty(page, '#st'), { timeout: 3000 }).toBeCloseTo(0, 0);
    expect(await stackIds(page)).toEqual(['st']);
    await page.keyboard.press('Escape'); await expectClean(page);
  });

  test('body of the sheet: drags down only from the top; not when scrolled, not from inputs', async ({ page }) => {
    await boot(page, { data: seeded() }); await driver(page);
    await openSettings(page);
    // from an input: nothing moves
    const [ix, iy] = await center(page, '#na');
    await drag(page, ix, iy, 260);
    expect(await stackIds(page)).toEqual(['st']); expect(await ty(page, '#st')).toBeCloseTo(0, 0);
    // from a label in the body while at the top: closes
    const [lx, ly] = await center(page, 'label[for=since]');
    await drag(page, lx, ly, 300);
    expect(await stackIds(page)).toEqual([]); await expectClean(page, 'body drag');
    // scrolled down: the body pans natively instead (the sheet never moves)
    await openSettings(page);
    const scrolled = await page.evaluate(() => { const s = document.getElementById('st'); s.scrollTop = 120; return s.scrollTop; });
    if (scrolled > 0) {
      const [bx, by] = await center(page, '#pushState');
      await drag(page, bx, by, 260);
      expect(await stackIds(page)).toEqual(['st']); expect(await ty(page, '#st')).toBeCloseTo(0, 0);
    }
    await page.keyboard.press('Escape'); await expectClean(page);
    expect(page.errors).toEqual([]);
  });

  test('editor: a drag that starts on the stamping canvas never moves the sheet; the header still drags it', async ({ page }) => {
    await boot(page, { data: seeded() }); await driver(page);
    await page.click('#addBtn'); await settled(page, '#ed');
    await page.fill('#ptext', 'to dance in the kitchen'); await page.click('#s1Next');
    await expect(page.locator('#wrapA')).toBeVisible();
    await page.waitForFunction(() => document.getElementById('cA').getBoundingClientRect().width > 50);
    const [cx, cy] = await center(page, '#cA');
    await down(page, cx, cy); await move(page, 0, 300, 400, 12);
    expect(await page.evaluate(() => MP.motion.state())).toBeNull();
    expect(await ty(page, '#ed')).toBeCloseTo(0, 0);
    await up(page);
    expect(await stackIds(page)).toEqual(['ed']);
    // the ink pad button (inside .paper) is excluded too
    const [px, py] = await center(page, '#inkA');
    await drag(page, px, py, 300);
    expect(await stackIds(page)).toEqual(['ed']);
    // the header drags the editor down and closes it like ✕ / back
    const [hx, hy] = await center(page, '#edTitle');
    await drag(page, hx, hy, 420);
    expect(await stackIds(page)).toEqual([]); await expectClean(page, 'editor drag');
    expect(page.errors).toEqual([]);
  });

  test('a horizontal swipe on a sheet does nothing', async ({ page }) => {
    await boot(page, { data: seeded() }); await driver(page);
    await openSettings(page);
    const [x, y] = await center(page, '#stTitle');
    await drag(page, x - 100, y, 30, { dx: 200 });
    expect(await stackIds(page)).toEqual(['st']); expect(await ty(page, '#st')).toBeCloseTo(0, 0);
    await page.keyboard.press('Escape'); await expectClean(page);
  });

  test('sheets created later (other modules) get drag-to-dismiss too', async ({ page }) => {
    await boot(page, { data: seeded() }); await driver(page);
    await page.evaluate(() => { const s = document.createElement('div'); s.className = 'sheet'; s.id = 'tmpSheet'; s.innerHTML = '<div class="grab"></div><h2 id="tmpH" style="padding:20px">New sheet</h2><p style="height:200px">body</p>'; document.body.appendChild(s); MP.openOverlay(s); });
    await settled(page, '#tmpSheet');
    const [x, y] = await center(page, '#tmpH');
    await drag(page, x, y, 260);
    expect(await stackIds(page)).toEqual([]); await expectClean(page, 'dynamic sheet');
  });
});

test.describe('stage and stacked overlays', () => {
  test('swipe down on the stage closes the viewer; a drag from a button does not', async ({ page }, info) => {
    await boot(page, { data: seeded() }); await driver(page);
    await page.click('#list .item'); await expect(page.locator('#stage')).toBeVisible(); await page.waitForTimeout(300);
    // from a button: nothing
    const [bx, by] = await center(page, '#sact button');
    await drag(page, bx, by, 300);
    expect(await stackIds(page)).toEqual(['stage']); expect(await ty(page, '#stage')).toBeCloseTo(0, 0);
    // a short drag springs back
    const [x, y] = await center(page, '#stH');
    await drag(page, x, y, 40, { ms: 500, hold: 200 });
    await expect.poll(() => ty(page, '#stage'), { timeout: 3000 }).toBeCloseTo(0, 0);
    expect(await stackIds(page)).toEqual(['stage']);
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.getElementById('stage')).opacity)).toBe('1');
    // a real swipe: follows the finger with translate + fade, then closes
    await down(page, x, y); await move(page, 0, 260, 400, 12);
    const mid = await page.evaluate(() => ({ o: +getComputedStyle(document.getElementById('stage')).opacity }));
    expect(await ty(page, '#stage')).toBeGreaterThan(200); expect(mid.o).toBeLessThan(0.9);
    await page.screenshot({ path: path.join(SHOTS, `motion-stage-swipe-${info.project.name}.png`) });
    await up(page);
    await expect.poll(() => stackIds(page), { timeout: 3000 }).toEqual([]);
    await expectClean(page, 'stage swipe');
    expect(await page.evaluate(() => document.getElementById('stage').style.transform + document.getElementById('stage').style.opacity)).toBe('');
    // it opens again normally
    await page.click('#list .item'); await expect(page.locator('#stage')).toBeVisible();
    expect(await ty(page, '#stage')).toBeCloseTo(0, 0);
    await page.keyboard.press('Escape'); await expectClean(page);
    expect(page.errors).toEqual([]);
  });

  test('stage + tear-up sheet: dragging #dl closes only #dl, and the stage does not move', async ({ page }) => {
    await boot(page, { data: seeded() }); await driver(page);
    await page.click('#list .item'); await expect(page.locator('#stage')).toBeVisible();
    await page.evaluate(() => askTearUp(MP.state.list[0]));
    await expect(page.locator('#dl')).toHaveClass(/open/); await settled(page, '#dl');
    expect(await stackIds(page)).toEqual(['stage', 'dl']);
    const [x, y] = await center(page, '#dlTitle');
    await drag(page, x, y, 260);
    expect(await stackIds(page)).toEqual(['stage']);
    expect(await ty(page, '#stage')).toBeCloseTo(0, 0);
    await expect(page.locator('#veil')).not.toHaveClass(/open/);
    expect((await page.evaluate(() => MP.state.list.length))).toBe(1); // nothing was torn up
    // a swipe that starts on the stage while #dl is on top does nothing to the stage
    await page.evaluate(() => askTearUp(MP.state.list[0])); await settled(page, '#dl');
    await drag(page, 195, 80, 300);
    expect(await stackIds(page)).toEqual(['stage', 'dl']);
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await expectClean(page);
    expect(page.errors).toEqual([]);
  });
});

test.describe('reduced motion', () => {
  test('drag still closes, with no springs (immediate)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await boot(page, { data: seeded() }); await driver(page);
    await page.click('#setBtn'); await expect(page.locator('#st')).toHaveClass(/open/);
    const [x, y] = await center(page, '#stTitle');
    // short drag: snaps straight back, no animation left running
    await drag(page, x, y, 50, { ms: 400, hold: 150 });
    expect(await ty(page, '#st')).toBeCloseTo(0, 0);
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
    // long drag: closes at once
    await drag(page, x, y, 300);
    expect(await stackIds(page)).toEqual([]); await expectClean(page);
    // spring helpers are immediate too
    const r = await page.evaluate(() => { const seen = []; let done = false; MP.motion.spring({ from: 0, to: 10, onUpdate: (v) => seen.push(v), onDone: () => { done = true; } }); return { seen, done, kf: MP.motion.springKeyframes({ from: 0, to: 100 }).options.duration }; });
    expect(r).toEqual({ seen: [10], done: true, kf: 0 });
    // the stage too
    await page.click('#list .item'); await expect(page.locator('#stage')).toBeVisible();
    const [sx, sy] = await center(page, '#stH');
    await drag(page, sx, sy, 300);
    expect(await stackIds(page)).toEqual([]); await expectClean(page);
    expect(page.errors).toEqual([]);
  });
});

test.describe('springs', () => {
  test('MP.motion.spring settles on the target; springKeyframes gives WAAPI keyframes', async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(async () => {
      const vals = []; const t0 = performance.now();
      await new Promise((res) => MP.motion.spring({ from: 0, to: 100, velocity: 0, onUpdate: (v) => vals.push(v), onDone: res }));
      const s = MP.motion.springKeyframes({ from: 300, to: 0, velocity: 2000, frame: (v) => ({ transform: `translate3d(0,${v}px,0)` }) });
      const el = document.createElement('div'); document.body.appendChild(el);
      const a = el.animate(s.keyframes, s.options); a.pause(); a.currentTime = s.duration; const end = getComputedStyle(el).transform; a.cancel(); el.remove();
      const stopper = MP.motion.spring({ from: 0, to: 1, onUpdate() {} }); stopper.stop();
      return { last: vals[vals.length - 1], max: Math.max(...vals), n: vals.length, ms: performance.now() - t0, dur: s.duration, kf: s.keyframes.length, easing: s.options.easing, linear: MP.motion.supportsLinear, end, minVal: Math.min(...s.values), running: stopper.running, css: getComputedStyle(document.documentElement).getPropertyValue('--t-fast').trim() };
    });
    expect(r.last).toBe(100);
    expect(r.max).toBeGreaterThan(100); // a little overshoot: it is a spring
    expect(r.max).toBeLessThan(115);
    expect(r.n).toBeGreaterThan(5);
    expect(r.ms).toBeLessThan(2000);
    expect(r.dur).toBeGreaterThan(150); expect(r.dur).toBeLessThan(1500);
    if (r.linear) { expect(r.kf).toBe(2); expect(r.easing).toMatch(/^linear\(0, /); } else { expect(r.kf).toBeGreaterThan(5); expect(r.easing).toBe('linear'); }
    expect(r.minVal).toBeLessThan(0); // the initial velocity carries it past the target
    expect(r.end === 'none' || /matrix\(1, 0, 0, 1, 0, 0\)/.test(r.end)).toBe(true);
    expect(r.running).toBe(false);
    expect(r.css).toBe('120ms');
    expect(await page.evaluate(() => MP.T)).toMatchObject({ fast: 120, med: 200, slow: 320 });
  });
});

test.describe('press feel and tap sound', () => {
  test('the tap sound plays on pointerdown, once per press, before the click; never for data-quiet', async ({ page }) => {
    await boot(page, { data: seeded() });
    await page.evaluate(() => {
      window.__log = [];
      SFX.tap = () => __log.push('tap');
      document.addEventListener('click', () => __log.push('click'), true);
    });
    // a real tap (touch → pointerdown … click)
    const [x, y] = await center(page, '#setBtn');
    await page.touchscreen.tap(x, y);
    await expect(page.locator('#st')).toHaveClass(/open/);
    expect(await page.evaluate(() => __log)).toEqual(['tap', 'click']);
    await page.keyboard.press('Escape'); await expectClean(page);
    // pointerdown alone already plays it (no waiting for click)
    await page.evaluate(() => { __log.length = 0; document.getElementById('nA').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', isPrimary: true, pointerId: 3 })); });
    expect(await page.evaluate(() => __log)).toEqual(['tap']);
    // a mouse click: one sound
    await page.evaluate(() => { __log.length = 0; });
    await page.click('#soundBtn'); await page.click('#soundBtn'); // toggle twice so the sound setting is unchanged
    expect(await page.evaluate(() => __log.filter((x) => x === 'tap').length)).toBe(2);
    // data-quiet buttons stay quiet
    await page.evaluate(() => { __log.length = 0; const b = document.getElementById('nA'); b.dataset.quiet = '1'; b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', isPrimary: true, pointerId: 4 })); b.click(); });
    expect(await page.evaluate(() => __log.filter((x) => x === 'tap').length)).toBe(0);
    // keyboard activation (click with detail 0) still sounds once
    await page.evaluate(() => { __log.length = 0; const b = document.getElementById('nB'); b.focus(); });
    await page.evaluate(() => { const b = document.getElementById('nB'); b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); });
    expect(await page.evaluate(() => __log.filter((x) => x === 'tap').length)).toBe(1);
    await page.keyboard.press('Escape');
  });

  test('pressed buttons and cards scale to .96 without breaking the FAB centring', async ({ page }) => {
    await boot(page, { data: seeded() });
    const r = await page.evaluate(() => {
      const probe = (el) => { const css = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch (e) { return []; } }); return css.length; };
      const rule = (sel, prop) => { for (const s of document.styleSheets) { let rs; try { rs = s.cssRules; } catch (e) { continue; } for (const r of rs) if (r.selectorText && r.selectorText.split(',').map((x) => x.trim()).includes(sel) && r.style.getPropertyValue(prop)) return r.style.getPropertyValue(prop); } return null; };
      return { n: probe(), btn: rule('html button:active', 'scale'), fab: rule('html .fab:active', 'transform') };
    });
    expect(r.btn).toBe('0.96');
    expect(r.fab).toBe('translateX(-50%)');
    // the FAB keeps its centring transform (pressed state is the separate `scale` property)
    const fab = await page.locator('#addBtn').boundingBox();
    const vw = page.viewportSize().width;
    expect(Math.abs(fab.x + fab.width / 2 - vw / 2)).toBeLessThan(2);
  });
});

/* minimal matrix reader usable on the Node side */
function DOMMatrixReadOnlyShim(t) {
  if (!t || t === 'none') return { y: 0 };
  const m = t.match(/matrix(3d)?\(([^)]+)\)/); if (!m) return { y: 0 };
  const v = m[2].split(',').map(Number);
  return { y: m[1] ? v[13] : v[5] };
}
