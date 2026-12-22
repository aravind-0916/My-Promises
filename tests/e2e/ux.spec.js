/* motion.js, ux.js, debug.js. Chromium uses real touch input through CDP (it scrolls and cancels pointers like a
 * phone). WebKit has no CDP, so the same gestures are dispatched as DOM events. */
const { test, expect } = require('@playwright/test');

const URL0 = '/tests/e2e/fixtures/ux.html';
async function open(page, query = '', init) {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) page.errors.push(m.text()); });
  if (init) await page.addInitScript(init);
  await page.goto(URL0 + query);
  await page.waitForFunction(() => window.MP && window.Motion && window.UX);
}
const log = (page) => page.evaluate(() => MP.log);
const stack = (page) => page.evaluate(() => MP.stack());

const isChromium = (page) => page.context().browser().browserType().name() === 'chromium';
async function touch(page) {
  if (isChromium(page)) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y }] });
    return { start: (x, y) => send('touchStart', x, y), move: (x, y) => send('touchMove', x, y), end: () => send('touchEnd') };
  }
  let last = [0, 0];
  const send = (type, x, y) => page.evaluate(([type, x, y]) => {
    if (type === 'touchstart') window.__target = document.elementFromPoint(x, y);
    const t = window.__target, p = { identifier: 1, clientX: x, clientY: y, target: t };
    const touches = type === 'touchend' ? [] : [p];
    const fire = (name, props) => { const e = new Event(name, { bubbles: true, cancelable: true }); for (const k in props) Object.defineProperty(e, k, { value: props[k] }); return t.dispatchEvent(e); };
    fire(type, { touches, changedTouches: [p] });
    // the pointer events a real finger would produce as well
    const pt = { touchstart: 'pointerdown', touchmove: 'pointermove', touchend: 'pointerup' }[type];
    t.dispatchEvent(new PointerEvent(pt, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerType: 'touch', isPrimary: true, button: 0, pointerId: 7 }));
  }, [type, x, y]);
  return { start: (x, y) => { last = [x, y]; return send('touchstart', x, y); }, move: (x, y) => { last = [x, y]; return send('touchmove', x, y); }, end: () => send('touchend', ...last) };
}
/** drag from (x,y) by dy in `steps` moves taking about `ms` */
async function swipe(page, x, y, dy, { ms = 300, steps = 10, hold = 0, dx = 0 } = {}) {
  const f = await touch(page);
  await f.start(x, y);
  for (let i = 1; i <= steps; i++) { await page.waitForTimeout(ms / steps); await f.move(x + (dx * i) / steps, y + (dy * i) / steps); }
  if (hold) await page.waitForTimeout(hold);
  await f.end();
}
async function openSheet(page) {
  await page.evaluate(() => MP.openOverlay(document.getElementById('sh')));
  await settled(page, '#sh');
}
const settled = (page, sel) => page.waitForFunction((s) => {
  const e = document.querySelector(s);
  return !e.getAnimations().length && ['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(getComputedStyle(e).transform);
}, sel);
const center = async (page, sel) => { const b = await page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const inline = (page, sel) => page.locator(sel).evaluate((e) => [e.style.transform, e.style.transition, e.style.opacity, e.classList.contains('mo-drag')]);

test.describe('drag-to-dismiss sheet', () => {
  test('a long drag from the header closes it and leaves no inline styles', async ({ page }) => {
    await open(page);
    await openSheet(page);
    const [x, y] = await center(page, '#shTitle');
    await swipe(page, x, y, 350, { ms: 400 });
    await expect.poll(() => stack(page)).toEqual([]);
    await expect(page.locator('#sh')).toBeHidden();
    await expect.poll(() => inline(page, '#sh')).toEqual(['', '', '', false]);
    expect(await page.locator('#veil').evaluate((v) => v.style.opacity)).toBe('');
    // and it opens again normally
    await openSheet(page);
    await expect(page.locator('#sh')).toBeInViewport();
    expect(page.errors).toEqual([]);
  });

  test('a short, slow drag springs back; a quick flick closes', async ({ page }) => {
    await open(page);
    await openSheet(page);
    let [x, y] = await center(page, '#shTitle');
    await swipe(page, x, y, 60, { ms: 300, hold: 150 });
    await settled(page, '#sh');
    expect(await stack(page)).toEqual(['sh']);
    await expect.poll(() => inline(page, '#sh')).toEqual(['', '', '', false]);
    await swipe(page, x, y, 120, { ms: 60, steps: 4 });
    await expect.poll(() => stack(page)).toEqual([]);
  });

  test('follows the finger 1:1 and rubber-bands upwards', async ({ page }) => {
    await open(page);
    await openSheet(page);
    const [x, y] = await center(page, '#shTitle');
    const ty = () => page.locator('#sh').evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).m42);
    const f = await touch(page);
    await f.start(x, y);
    for (const d of [20, 60, 100]) await f.move(x, y + d);
    expect(await ty()).toBeCloseTo(92, 0); // 100 minus the slop
    const veil = await page.locator('#veil').evaluate((v) => +v.style.opacity);
    expect(veil).toBeLessThan(1);
    expect(veil).toBeGreaterThan(0.5);
    for (const d of [0, -100, -300]) await f.move(x, y + d);
    const up = await ty();
    expect(up).toBeLessThan(0);
    expect(up).toBeGreaterThan(-44);
    await f.end();
    await settled(page, '#sh');
    expect(await stack(page)).toEqual(['sh']);
  });

  test('content at the top drags the sheet; scrolled content, canvas and inputs do not', async ({ page }) => {
    await open(page);
    await openSheet(page);
    for (const sel of ['#cv', '#in']) {
      const [x, y] = await center(page, sel);
      await swipe(page, x, y, 250, { ms: 80, steps: 5 });
      expect(await stack(page), sel).toEqual(['sh']);
      expect((await inline(page, '#sh'))[0], sel).toBe('');
    }
    await page.locator('#sh').evaluate((e) => (e.scrollTop = 300));
    const box = await page.locator('#sh').boundingBox();
    await swipe(page, box.x + 100, box.y + 120, 200, { ms: 80, steps: 5 });
    expect(await stack(page)).toEqual(['sh']);
    await page.waitForTimeout(600); // let native momentum end
    await page.locator('#sh').evaluate((e) => (e.scrollTop = 0));
    await page.waitForTimeout(100);
    const [x, y] = await center(page, '#filler').then(([x]) => [x, box.y + box.height - 60]);
    await swipe(page, x, y, 300, { ms: 100, steps: 5 });
    await expect.poll(() => stack(page)).toEqual([]);
  });

  test('a tap on a button still works, a drag that starts on it does not press it', async ({ page }) => {
    await open(page);
    await openSheet(page);
    await page.locator('#inner').tap();
    expect(await log(page)).toContain('inner');
    await page.evaluate(() => (MP.log.length = 0));
    const [x, y] = await center(page, '#inner');
    await swipe(page, x, y, 40, { ms: 200, hold: 150 });
    await settled(page, '#sh');
    expect(await log(page)).toEqual([]);
    expect(await stack(page)).toEqual(['sh']);
  });

  test('canDismiss false springs back', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const el = MP.makeSheet('locked', 'Locked', '<p>keep me</p>');
      el.replaceWith(el.cloneNode(true));
      const n = document.getElementById('locked');
      Motion.sheet(n, { canDismiss: () => false });
      MP.openOverlay(n);
    });
    await settled(page, '#locked');
    const [x, y] = await center(page, '#locked h2');
    await swipe(page, x, y, 150, { ms: 60, steps: 4 });
    await settled(page, '#locked');
    expect(await stack(page)).toEqual(['locked']);
  });
});

test.describe('stage swipe-down', () => {
  test('small drag returns, long drag closes, no leftovers', async ({ page }) => {
    await open(page);
    await page.evaluate(() => MP.openOverlay(document.getElementById('stage')));
    const w = page.viewportSize().width / 2;
    await swipe(page, w, 250, 60, { ms: 300, hold: 150 });
    await settled(page, '#stage');
    expect(await stack(page)).toEqual(['stage']);
    await swipe(page, w, 250, 320, { ms: 300 });
    await expect.poll(() => stack(page)).toEqual([]);
    await expect.poll(() => inline(page, '#stage')).toEqual(['', '', '', false]);
    await page.evaluate(() => MP.openOverlay(document.getElementById('stage')));
    await expect(page.locator('#stage')).toHaveCSS('opacity', '1');
    expect(page.errors).toEqual([]);
  });
});

test.describe('long-press menu', () => {
  const hold = async (page, sel, ms = 650, drift = 0) => {
    const [x, y] = await center(page, sel);
    const f = await touch(page);
    await f.start(x, y);
    if (drift) await f.move(x, y - drift);
    await page.waitForTimeout(ms);
    await f.end();
  };

  test('long press opens the menu without clicking the card; draft has Edit, sealed does not', async ({ page }) => {
    await open(page);
    await hold(page, '[data-open="s1"]');
    await expect.poll(() => stack(page)).toEqual(['cardMenu']);
    await expect(page.locator('#cardMenu [data-act]')).toHaveText(['Share', 'Tear up', 'Cancel']);
    expect((await log(page)).filter((l) => l.startsWith('card:'))).toEqual([]);
    await settled(page, '#cardMenu');
    await page.locator('#cardMenu [data-act="tear"]').tap();
    expect(await log(page)).toContain('tear:s1');
    await page.waitForTimeout(350);
    await hold(page, '[data-edit="d1"]');
    await expect(page.locator('#cardMenu [data-act]')).toHaveText(['Edit draft', 'Share', 'Tear up', 'Cancel']);
    await settled(page, '#cardMenu');
    await page.locator('#cardMenu [data-act="share"]').tap();
    expect(await log(page)).toContain('share:d1:sign');
    expect(page.errors).toEqual([]);
  });

  test('a tap still opens the card, and movement cancels the press', async ({ page }) => {
    await open(page);
    await page.locator('[data-open="s1"]').tap();
    expect(await log(page)).toEqual(['card:s1']);
    await hold(page, '[data-open="s1"]', 650, 30);
    expect(await stack(page)).toEqual([]);
  });

  test('contextmenu and the screen-reader button open the same menu', async ({ page }) => {
    await open(page);
    await page.locator('[data-open="s1"]').dispatchEvent('contextmenu');
    expect(await stack(page)).toEqual(['cardMenu']);
    await page.evaluate(() => MP.closeOverlay(document.getElementById('cardMenu')));
    const more = page.getByRole('button', { name: 'More actions for “a draft one”' });
    await expect(more).toHaveCount(1);
    await more.dispatchEvent('click');
    await expect(page.locator('#cardMenu [data-act="edit"]')).toBeVisible();
    await page.evaluate(() => { MP.render(); MP.render(); });
    await expect(page.locator('.mo-more')).toHaveCount(2);
  });
});

test.describe('onboarding', () => {
  test('first launch: swipe three cards, pick the owner, enable, finish, never again', async ({ page }) => {
    await open(page, '?first');
    await expect(page.locator('#onb')).toBeVisible();
    expect(await stack(page)).toEqual(['onb']);
    await page.waitForTimeout(250);
    if (isChromium(page)) { // a real horizontal swipe scrolls the carousel
      await swipe(page, page.viewportSize().width - 60, 200, 0, { dx: -(page.viewportSize().width - 100), ms: 160, steps: 8 });
      await expect(page.locator('.onb-card').nth(1)).toHaveAttribute('aria-hidden', 'false');
    } else await page.click('.onb-next');
    await expect(page.locator('.onb-dots i').nth(1)).toHaveClass('on');
    await page.click('.onb-next');
    await expect(page.locator('.onb-card').nth(2)).toHaveAttribute('aria-hidden', 'false');
    await page.click('[data-me="b"]');
    expect(await page.evaluate(() => MP.state.me)).toBe('b');
    await page.click('.onb-notify');
    expect(await log(page)).toContain('enable');
    await expect(page.locator('.onb-next')).toHaveText('Start our book ♥');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.click('.onb-next');
    await expect(page.locator('#onb')).toHaveCount(0);
    expect(await stack(page)).toEqual([]);
    await page.reload();
    await page.waitForFunction(() => window.UX);
    await page.evaluate(() => emit('ready'));
    await expect(page.locator('#onb')).toHaveCount(0);
    expect(page.errors).toEqual([]);
  });

  test('skip closes it; not shown when there was saved data', async ({ page }) => {
    await open(page);
    await page.evaluate(() => emit('ready'));
    await expect(page.locator('#onb')).toHaveCount(0);
    await open(page, '?first');
    await page.click('.onb-skip');
    await expect(page.locator('#onb')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('mpOnboarded'))).toBe('1');
  });
});

/* a fake service worker container: registration with a waiting worker, or one found later */
function fakeSW({ waiting }) {
  const listeners = {}, regL = {}, wl = {};
  window.__sw = { posted: [], updates: 0, registered: null, reloads: 0 };
  const worker = { state: 'installing', postMessage: (m) => window.__sw.posted.push(m), addEventListener: (n, f) => (wl[n] = f) };
  const reg = { waiting: waiting ? worker : null, installing: null, addEventListener: (n, f) => (regL[n] = f), update: async () => { window.__sw.updates++; } };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
    controller: {}, register: async (u, o) => { window.__sw.registered = [u, o]; return reg; }, addEventListener: (n, f) => (listeners[n] = f) } });
  window.__sw.found = () => { reg.installing = worker; regL.updatefound(); worker.state = 'installed'; reg.waiting = worker; wl.statechange(); };
  window.__sw.change = () => listeners.controllerchange();
}

test.describe('update prompt', () => {
  test('offers a waiting worker, sends skip only on Refresh, reloads on controllerchange', async ({ page }) => {
    await page.addInitScript(fakeSW, { waiting: false });
    await open(page);
    expect(await page.evaluate(() => __sw.registered)).toEqual(['sw.js', { updateViaCache: 'none' }]);
    await page.evaluate(() => (UX.reload = () => __sw.reloads++));
    await page.evaluate(() => __sw.change()); // a controller change nobody asked for
    expect(await page.evaluate(() => __sw.reloads)).toBe(0);
    await expect(page.locator('.mo-update')).toHaveCount(0);
    await page.evaluate(() => __sw.found());
    await expect(page.locator('.mo-update')).toContainText('A new version is ready ♥');
    expect(await page.evaluate(() => __sw.posted)).toEqual([]);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(await page.evaluate(() => __sw.updates)).toBe(1);
    await page.getByRole('button', { name: 'Refresh' }).click();
    expect(await page.evaluate(() => __sw.posted)).toEqual([{ type: 'skip' }]);
    await page.evaluate(() => __sw.change());
    expect(await page.evaluate(() => __sw.reloads)).toBe(1);
  });

  test('a worker already waiting at launch is offered and can be dismissed', async ({ page }) => {
    await page.addInitScript(fakeSW, { waiting: true });
    await open(page);
    await page.getByRole('button', { name: 'Dismiss update message' }).click();
    await expect(page.locator('.mo-update')).toHaveCount(0);
    expect(await page.evaluate(() => __sw.posted)).toEqual([]);
  });
});

test('offline banner follows the connection', async ({ page, context }) => {
  await open(page);
  await context.setOffline(true);
  await page.evaluate(() => dispatchEvent(new Event('offline')));
  await expect(page.locator('.mo-net')).toContainText('offline');
  await expect(page.locator('.mo-net')).toBeVisible();
  const b = await page.locator('.mo-net').boundingBox();
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize().width);
  await context.setOffline(false);
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect(page.locator('.mo-net')).toContainText('Back online');
  await expect(page.locator('.mo-net')).toBeHidden({ timeout: 5000 });
});

test.describe('motion and debug', () => {
  test('spring ends exactly on the target and only animates transform/opacity', async ({ page }) => {
    await open(page);
    const r = await page.evaluate(() => {
      const el = document.querySelector('.item');
      const a = Motion.spring(el, { y: 100, opacity: 0 }, { opacity: 1 });
      const k = a.effect.getKeyframes();
      const props = [...new Set(k.flatMap((f) => Object.keys(f)))].filter((p) => !['offset', 'easing', 'composite', 'computedOffset'].includes(p)).sort();
      Motion.shake(el); Motion.squash(el);
      return { props, last: k[k.length - 1].transform, ms: a.effect.getTiming().duration };
    });
    expect(r.props).toEqual(['opacity', 'transform']);
    expect(r.last).toMatch(/^translate3d\(0(\.00)?px, 0(\.00)?px, 0px\).*scale\(1(, 1)?\)$/);
    expect(r.ms).toBeGreaterThan(120);
    expect(r.ms).toBeLessThanOrEqual(1200);
  });

  test('reduced motion: no thud, and drags still close', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    expect(await page.evaluate(() => Motion.shake(document.querySelector('.item')))).toBeNull();
    await openSheet(page);
    const [x, y] = await center(page, '#shTitle');
    await swipe(page, x, y, 350);
    await expect.poll(() => stack(page)).toEqual([]);
  });

  test('debug overlay only with ?debug=1', async ({ page }) => {
    await open(page);
    await expect(page.locator('#debugHud')).toHaveCount(0);
    expect(await page.evaluate(() => Debug.stats())).toBeNull();
    await open(page, '?debug=1');
    await page.waitForTimeout(700);
    await expect(page.locator('#debugHud')).toContainText(/fps \d+/);
    const before = await page.evaluate(() => Debug.stats());
    expect(before.frames).toBeGreaterThan(5);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(() => { const t = performance.now(); while (performance.now() - t < 120); r(); }, 0))));
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => Debug.stats());
    expect(after.longTasks).toBeGreaterThan(before.longTasks);
    expect(after.dropped).toBeGreaterThan(before.dropped);
  });
});

/* the same behaviour inside the real app (index.html + app.js) */
test.describe('in the app', () => {
  const H = require('./helpers');
  const seeded = () => ({ names: { a: 'Stupid man', b: 'Amazing Jan' }, seals: { a: 'ARAV', b: 'JAN' }, me: 'a', list: [H.sealedPromise('s1', 'to always share the last bite')] });

  test('first launch shows onboarding once; skipping leaves a clean home', async ({ page }) => {
    await H.boot(page, { onboarding: true });
    await expect(page.locator('#onb')).toBeVisible();
    await page.click('.onb-skip');
    await H.expectClean(page);
    await page.reload();
    await page.waitForFunction(() => window.UX);
    await page.waitForTimeout(200);
    await expect(page.locator('#onb')).toHaveCount(0);
    // WebKit reports a script or worker fetch aborted by the reload as an "access control" error
    expect(page.errors.filter((e) => !/due to access control checks/.test(e))).toEqual([]);
  });

  test('settings and editor sheets drag closed; the editor keeps the typed draft', async ({ page }) => {
    await H.boot(page, { data: seeded() });
    await page.click('#setBtn');
    await settled(page, '#st');
    let [x, y] = await center(page, '#stTitle');
    await swipe(page, x, y, 400, { ms: 300 });
    await expect.poll(() => stack(page)).toEqual([]);
    await H.expectClean(page);
    await page.click('#addBtn');
    await settled(page, '#ed');
    await page.fill('#ptext', 'to make the tea');
    await page.waitForTimeout(400);
    [x, y] = await center(page, '#edTitle');
    await swipe(page, x, y, 600, { ms: 300 });
    await expect.poll(() => stack(page)).toEqual([]);
    await H.expectClean(page);
    await page.click('#addBtn');
    await expect(page.locator('#ptext')).toHaveValue('to make the tea');
    expect(page.errors).toEqual([]);
  });

  test('swiping the stage down closes it; long-press tears up through the confirm sheet', async ({ page }) => {
    await H.boot(page, { data: seeded() });
    await page.click('[data-open="s1"]');
    await expect(page.locator('#stage')).toBeVisible();
    await page.waitForTimeout(400);
    const [x, y] = await center(page, '#stH');
    await swipe(page, x, y, 350, { ms: 300 });
    await expect.poll(() => stack(page)).toEqual([]);
    await H.expectClean(page);

    const [cx, cy] = await center(page, '[data-open="s1"]');
    const f = await touch(page);
    await f.start(cx, cy);
    await page.waitForTimeout(650);
    await f.end();
    await expect.poll(() => stack(page)).toEqual(['cardMenu']);
    await settled(page, '#cardMenu');
    await expect(page.locator('#stage')).toBeHidden();
    await page.locator('#cardMenu [data-act="tear"]').tap();
    await expect.poll(() => stack(page)).toEqual(['dl']);
    await settled(page, '#dl');
    await page.locator('#dlYes').tap();
    await expect(page.locator('#list .item')).toHaveCount(0);
    await H.expectClean(page);
    expect(page.errors).toEqual([]);
  });
});
