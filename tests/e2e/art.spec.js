const { test, expect } = require('@playwright/test');
const URL_ = '/tests/e2e/fixtures/art.html';
const PX = `window.px = c => { const t = document.createElement('canvas'); t.width = c.width; t.height = c.height; const x = t.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
window.diff = (a, b) => { if (a.length !== b.length) return -1; let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };`;

test.beforeEach(async ({ page }) => { await page.goto(URL_); await page.addScriptTag({ content: PX }); });

test('sync generators match the original app.js pixel for pixel', async ({ page }) => {
  const out = await page.evaluate(() => {
    const res = [];
    for (const [k, seed] of [['a', 1], ['b', 123456789], ['a', 4294967295], ['b', 2654435761]]) for (const dpr of [1, 2]) {
      res.push(diff(px(Art.genPrint(Art.INK[k], dpr, seed).c), px(Original.genPrint(Original.INK[k], dpr, seed).c)));
      res.push(diff(px(Art.genSeal('Stupid man', Art.INK[k], dpr, seed).c), px(Original.genSeal('Stupid man', Original.INK[k], dpr, seed).c)));
    }
    return res;
  });
  expect(out.every(n => n === 0)).toBe(true);
});

test('worker prints and seals, composed marks and the IndexedDB round trip are identical to the original', async ({ page }) => {
  const run = () => page.evaluate(async () => {
    const out = [];
    for (const [k, seed] of [['a', 42], ['b', 987654321]]) {
      const p = await Art.print(k, seed, 2), s = await Art.seal(k, 'Amazing', seed + 1, 2);
      out.push(diff(px(p.c), px(Original.genPrint(Art.INK[k], 2, seed).c)), diff(px(s.c), px(Original.genSeal('Amazing', Art.INK[k], 2, seed + 1).c)));
      const m = { p: seed, s: seed + 1, dx: 60, dy: -12, t: 'ARAV' };
      const load = url => new Promise(r => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; c.getContext('2d').drawImage(i, 0, 0); r(c); }; i.src = url; });
      const [mine, theirs] = [await load(await Art.mark(k, m, 'x')), await load(Original.markImage(k, m))];
      out.push(diff(px(mine), px(theirs)), Art.peek(k, m, 'x') ? 0 : 1);
    }
    return { out, info: await Art.info() };
  });
  const first = await run();
  expect(first.info.worker).toBe(true);
  expect(first.out).toEqual(first.out.map(() => 0));
  await page.waitForTimeout(500); // let the writes finish
  expect((await page.evaluate(() => Store.keys('art1:'))).length).toBeGreaterThanOrEqual(4);
  await page.reload(); await page.addScriptTag({ content: PX });
  const again = await run(); // served from IndexedDB
  expect(again.out).toEqual(again.out.map(() => 0));
  console.log('worker seals trusted:', first.info.workerSeals);
});

test('generation does not block the main thread and prefetch makes the print instant', async ({ page }) => {
  await page.evaluate(() => Art.info()); // the once-per-browser-version seal probe runs at idle in the app
  await page.reload(); await page.addScriptTag({ content: PX });
  const r = await page.evaluate(async () => {
    let worst = 0, last = performance.now(), on = true;
    const beat = () => { const n = performance.now(); worst = Math.max(worst, n - last); last = n; if (on) setTimeout(beat, 0); }; beat();
    Art.prefetch('a', 555, 2);
    await Promise.all([1, 2, 3, 4, 5, 6].map(i => Art.mark('b', { p: 1000 + i, s: 2000 + i, dx: 40, dy: 0, t: 'JAN' })));
    on = false;
    await Art.print('a', 555, 2);
    const t = performance.now(); await Art.print('a', 555, 2); 
    return { worst, hit: performance.now() - t };
  });
  console.log('worst main-thread gap ms', r.worst.toFixed(1), 'cached print ms', r.hit.toFixed(1));
  expect(r.worst).toBeLessThan(50);
  expect(r.hit).toBeLessThan(16);
});

test('falls back to the main thread when the worker cannot load', async ({ page }) => {
  await page.route('**/art-worker.js', r => r.abort());
  await page.reload(); await page.addScriptTag({ content: PX });
  const out = await page.evaluate(async () => {
    const p = await Art.print('a', 77, 2), s = await Art.seal('a', 'JAN', 78, 2);
    return [diff(px(p.c), px(Original.genPrint(Art.INK.a, 2, 77).c)), diff(px(s.c), px(Original.genSeal('JAN', Art.INK.a, 2, 78).c))];
  });
  expect(out).toEqual([0, 0]);
});

test('mark without a recipe is empty', async ({ page }) => {
  expect(await page.evaluate(async () => [await Art.mark('a', 0, 'x'), Art.peek('a', null, 'x'), Art.markSync('a', undefined, 'x')])).toEqual(['', '', '']);
});
