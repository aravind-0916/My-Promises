// Thumbprints + ink seals (js/marks.js, js/marks-worker.js): pixel identity with the reference implementation,
// the worker, the memory/IndexedDB cache, async placeholders, prewarmed prints and the no-Worker fallback.
const { test, expect } = require('@playwright/test');
const { boot, sealedPromise, LEGACY_PNG } = require('./helpers');

// Recorded from the implementation BEFORE the worker/cache rewrite (commit 2f4f22e), Chromium and WebKit.
// Prints are pure arithmetic: SHA-256 (first 16 hex) of getImageData() is the same in every engine.
const PRINT_GOLDEN = {
  '99@1': '3c8c382146977f85', '99@2': '0cd2fce76d72b1ec', '99@3': 'e1dabfec7e7933a0',
  '100@2': 'e38c020030bdacbc', '123456789@2': '18ba9db0f89ee104', '4294967295@2': '5b5801b4fe68a4c7', '0@2': '08f64b98ddb5fc15',
};
// Composed marks include the seal's text, so they depend on the machine's fonts: they are checked only when the
// seal itself renders exactly as when the hashes were recorded (same engine + same fonts).
const MARK_GOLDEN = {
  chromium: { seal777: '1fe96d6ece18cdc9', mark: { a424242: 'e3911ae64d74a65c', b33333: '03f993feb1f1e581', a11111: '24367beb46e74a80' } },
  webkit: { seal777: '3b354a13bc1d7973', mark: { a424242: 'c657746a395706ec', b33333: '8ea9786d2402b53c', a11111: '7525bcb8e14a9aec' } },
};
const RECIPES = [['a', { p: 424242, s: 777, dx: 30, dy: 8, t: 'ARAV' }], ['b', { p: 33333, s: 44444, dx: -40, dy: 12, t: 'JAN' }], ['a', { p: 11111, s: 22222, dx: 40, dy: 10, t: 'ARAV' }]];

/** In-page helpers: hash(bytes|string), px(canvas|ImageBitmap) → RGBA bytes, decode(url) → {w,h,hash}. */
const tools = () => {
  window.__h = async (s) => { const b = typeof s === 'string' ? new TextEncoder().encode(s) : s; const d = await crypto.subtle.digest('SHA-256', b); return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 16); };
  window.__px = (c) => { if (c.getContext) return c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const o = document.createElement('canvas'); o.width = c.width; o.height = c.height; const x = o.getContext('2d'); x.drawImage(c, 0, 0); return x.getImageData(0, 0, o.width, o.height).data; };
  window.__decode = async (url) => { const im = new Image(); im.src = url; await im.decode(); const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0); return { w: c.width, h: c.height, hash: await window.__h(window.__px(c)) }; };
};
const engine = (info) => (info.project.name.startsWith('webkit') ? 'webkit' : 'chromium');
const many = (n, base = 5000) => Array.from({ length: n }, (_, i) => sealedPromise('s' + i, 'promise ' + i, { mA: { p: base + i, s: 9000 + i, dx: 30 + (i % 7), dy: 8, t: 'ARAV' }, mB: { p: base + 100 + i, s: 9100 + i, dx: -40, dy: 12 - (i % 5), t: 'JAN' } }));
const allReal = (page, sel) => page.waitForFunction((s) => { const im = [...document.querySelectorAll(s)]; return im.length > 0 && im.every((i) => i.getAttribute('src').startsWith('data:image/png') && i.complete && i.naturalWidth > 0); }, sel, { timeout: 45000 });

test.describe('marks', () => {
  test('reference output is unchanged: golden print pixels and composed marks', async ({ page }, info) => {
    await boot(page, { extraInit: tools });
    const r = await page.evaluate(async (recipes) => {
      const out = { print: {}, mark: {} };
      for (const s of [99, 100, 123456789, 4294967295, 0]) for (const d of [1, 2, 3]) out.print[s + '@' + d] = await __h(__px(MP.genPrint([31, 79, 191], d, s).c));
      out.seal777 = await __h(__px(MP.genSeal('ARAV', [214, 36, 94], 2, 777).c));
      for (const [k, m] of recipes) out.mark[k + m.p] = await __h(MP.markImage(k, m));
      return out;
    }, RECIPES);
    for (const [k, v] of Object.entries(PRINT_GOLDEN)) expect(r.print[k], 'print ' + k).toBe(v);
    const g = MARK_GOLDEN[engine(info)];
    if (r.seal777 === g.seal777) expect(r.mark).toEqual(g.mark);
    else test.info().annotations.push({ type: 'note', description: `fonts differ from the recording machine (seal ${r.seal777}); composed-mark goldens skipped` });
    expect(page.errors).toEqual([]);
  });

  test('worker prints are pixel-identical to genPrint, and MP.marks.url is byte-identical to markImage', async ({ page }) => {
    await boot(page, { extraInit: tools });
    const r = await page.evaluate(async (recipes) => {
      // 1. the worker file on its own, raw buffers vs the main-thread reference
      const w = new Worker('js/marks-worker.js'), ask = (m) => new Promise((res) => { w.onmessage = (e) => res(e.data); w.postMessage(m); });
      const same = [];
      for (const [seed, dpr, rgb] of [[99, 2, [31, 79, 191]], [4294967295, 2, [214, 36, 94]], [0, 3, [31, 79, 191]], [123456789, 1.5, [214, 36, 94]], [MP.newSeed(), 2, [31, 79, 191]]]) {
        const o = await ask({ id: 1, seed, rgb, dpr }), ref = MP.genPrint(rgb, dpr, seed).c;
        const im = new ImageData(o.px, o.w, o.h), c = document.createElement('canvas'); c.width = o.w; c.height = o.h; c.getContext('2d').putImageData(im, 0, 0);
        same.push((await __h(__px(c))) === (await __h(__px(ref))) && o.w === ref.width && o.h === ref.height);
      }
      w.terminate();
      // 2. the cache pipeline (worker print + main-thread seal + encode) vs the synchronous markImage
      const urls = [];
      for (const [k, m] of recipes) { await MP.marks.clear(); const u = await MP.marks.url(k, m); await MP.marks.clear(); urls.push(u === MP.markImage(k, m) && u.startsWith('data:image/png')); }
      return { same, urls, stats: MP.marks.stats() };
    }, RECIPES);
    expect(r.same).toEqual([true, true, true, true, true]);
    expect(r.urls).toEqual([true, true, true]);
    expect(r.stats.worker).toBe(true);
    expect(r.stats.workerJobs).toBeGreaterThanOrEqual(3);
    expect(page.errors).toEqual([]);
  });

  test('prewarm → takePrint is instant, deterministic and prewarms the next print', async ({ page }) => {
    await boot(page, { extraInit: tools });
    const r = await page.evaluate(async () => {
      const s1 = MP.marks.prewarm('a'), again = MP.marks.prewarm('a'), sb = MP.marks.prewarm('b');
      await MP.marks.idle();
      const t0 = performance.now(), t = MP.marks.takePrint('a', 2); let resolvedAt = 0; const o = await t.ready.then((x) => { resolvedAt = performance.now(); return x; });
      const ms = resolvedAt - t0;
      const ref = await __h(__px(MP.genPrint([31, 79, 191], 2, s1).c)), got = await __h(__px(o.c));
      const b = MP.marks.takePrint('b', 1); const ob = await b.ready; // other dpr: field cached, only the pixel loop
      const refB = await __h(__px(MP.genPrint([214, 36, 94], 1, sb).c)), gotB = await __h(__px(ob.c));
      await new Promise((r) => setTimeout(r, 400));
      const s2 = MP.marks.prewarm('a'); // the next one was started automatically after the take
      const cold = MP.marks.takePrint('a', 2); // taken immediately (maybe not finished yet): still correct
      const oc = await cold.ready; const coldOk = (await __h(__px(oc.c))) === (await __h(__px(MP.genPrint([31, 79, 191], 2, cold.seed).c)));
      return { same: s1 === again, seedOk: t.seed === s1, ms, now: !!t.now, dims: [o.w, o.h, o.c.width, o.c.height], pixels: ref === got, bSeed: b.seed === sb, bPixels: refB === gotB, next: s2 !== s1 && cold.seed === s2, coldOk, stats: MP.marks.stats() };
    });
    console.log('takePrint after prewarm (ms):', r.ms.toFixed(2));
    expect(r).toMatchObject({ same: true, seedOk: true, now: true, dims: [100, 128, 200, 256], pixels: true, bSeed: true, bPixels: true, next: true, coldOk: true });
    expect(r.ms).toBeLessThan(16);
    expect(r.stats.prewarmHits).toBeGreaterThanOrEqual(1);
    const seal = await page.evaluate(async () => { const s = await MP.marks.seal('b', 'JAN', 2, 4242); return { w: s.w, h: s.h, cw: s.c.width, same: await __h(__px(s.c)) === await __h(__px(MP.genSeal('JAN', [214, 36, 94], 2, 4242).c)) }; });
    expect(seal).toEqual({ w: 124, h: 124, cw: 248, same: true });
    expect(page.errors).toEqual([]);
  });

  test('30 sealed letters + 15 draft cards: no long task over 50 ms, placeholders keep the size, every image arrives', async ({ page, browserName }) => {
    await boot(page, { extraInit: () => { window.__long = []; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push({ at: e.startTime, ms: Math.round(e.duration) }))).observe({ entryTypes: ['longtask'] }); } catch (e) {} } });
    await page.waitForTimeout(800); // let boot settle: only our own work is measured
    const r = await page.evaluate(async ({ sealed, halves }) => {
      MP.state = { ...MP.state, list: [...sealed, ...halves] };
      let t0 = performance.now(); MP.render(); const render = performance.now() - t0; // home + 30 envelope thumbs (not marks code)
      t0 = performance.now();
      const box = document.createElement('div'); box.id = 'mkTest'; box.style.cssText = 'position:absolute;left:0;top:0;width:300px;container-type:inline-size';
      for (const p of sealed) box.appendChild(letterEl(p));
      document.body.appendChild(box);
      const sync = performance.now() - t0; window.__t1 = performance.now();
      const ph = [...document.querySelectorAll('#mkTest img, #list .draftCard img')].filter((i) => i.getAttribute('src').startsWith('data:image/svg+xml')).length;
      const first = document.querySelector('#mkTest img'); await first.decode().catch(() => {}); const phSize = [first.naturalWidth, first.naturalHeight];
      return { sync, render, ph, phSize };
    }, { sealed: many(30), halves: many(15, 7000).map((p, i) => ({ ...p, id: 'h' + i, sealedAt: undefined, mB: undefined })) });
    await allReal(page, '#mkTest img, #list .draftCard img');
    const after = await page.evaluate(async () => {
      await MP.marks.idle();
      const first = document.querySelector('#mkTest img');
      return { n: document.querySelectorAll('#mkTest img, #list .draftCard img').length, size: [first.naturalWidth, first.naturalHeight], long: window.__long.filter((l) => l.at >= window.__t1).map((l) => l.ms), stats: MP.marks.stats() };
    });
    console.log(`30 letters: ${r.sync.toFixed(1)} ms sync (home render with 15 draft cards + 30 thumbs: ${r.render.toFixed(1)} ms), ${r.ph} placeholders; long tasks: ${JSON.stringify(after.long)}; stats ${JSON.stringify(after.stats)}`);
    expect(r.ph).toBe(75);
    expect(after.n).toBe(75);
    expect(r.phSize).toEqual(after.size); // no layout shift when the real image lands
    expect(r.sync).toBeLessThan(50);
    if (browserName === 'chromium') expect(Math.max(0, ...after.long)).toBeLessThanOrEqual(50);
    expect(after.stats.generated).toBe(75);
    expect(page.errors).toEqual([]);
  });

  test('IndexedDB cache survives a reload: the second launch shows the marks without regenerating', async ({ page }) => {
    const halves = many(6, 8000).map((p, i) => ({ ...p, id: 'h' + i, sealedAt: undefined, mB: undefined }));
    await boot(page, { data: { names: { a: 'Stupid man', b: 'Amazing Jan' }, list: [...halves, ...many(3, 8100)] } });
    await allReal(page, '#list .draftCard img');
    await page.waitForTimeout(1500); // background warming of the sealed ones (they show as envelopes on home)
    const first = await page.evaluate(async () => { await MP.marks.idle(); return MP.marks.stats(); });
    expect(first.generated).toBeGreaterThanOrEqual(6);
    await page.reload(); await page.waitForFunction(() => window.MP && MP.marks);
    await allReal(page, '#list .draftCard img');
    const second = await page.evaluate(async () => { await MP.marks.idle(); const u = await MP.marks.url('a', MP.state.list.find((p) => p.mB).mA); return { ...MP.marks.stats(), url: u.startsWith('data:image/png') }; });
    expect(second.idbHits).toBeGreaterThanOrEqual(6);
    expect(second.generated).toBe(0);
    expect(second.workerJobs).toBe(0);
    expect(second.url).toBe(true);
    expect(page.errors).toEqual([]);
  });

  test('without Worker (or with a broken worker) the same pixels are produced on the main thread', async ({ page }) => {
    await boot(page, { extraInit: () => { window.Worker = undefined; } });
    await page.evaluate(tools);
    const r = await page.evaluate(async (recipes) => {
      const urls = [];
      for (const [k, m] of recipes) { await MP.marks.clear(); const u = await MP.marks.url(k, m); await MP.marks.clear(); urls.push(u === MP.markImage(k, m)); }
      const s = MP.marks.prewarm('b'); const t = MP.marks.takePrint('b', 2); const o = await t.ready;
      const pixels = (await __h(__px(o.c))) === (await __h(__px(MP.genPrint([214, 36, 94], 2, s).c)));
      return { urls, pixels, stats: MP.marks.stats() };
    }, RECIPES);
    expect(r).toMatchObject({ urls: [true, true, true], pixels: true, stats: { worker: false, workerJobs: 0 } });
    expect(r.stats.fallbackJobs).toBeGreaterThanOrEqual(4);
    expect(page.errors).toEqual([]);
  });

  test('a worker script that fails to load falls back without errors', async ({ page, context }) => {
    await context.route(/marks-worker\.js/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'throw new Error("boom")' }));
    await boot(page);
    const r = await page.evaluate(async () => { await MP.marks.clear(); const m = { p: 1234, s: 5678, dx: 20, dy: 0, t: 'ARAV' }; const u = await MP.marks.url('a', m); await MP.marks.clear(); return { same: u === MP.markImage('a', m), stats: MP.marks.stats() }; });
    expect(r.same).toBe(true);
    expect(r.stats.worker).toBe(false);
    expect(r.stats.fallbackJobs).toBeGreaterThanOrEqual(1);
    expect(page.errors.filter((e) => !/boom/.test(e))).toEqual([]);
  });

  test('legacy sigA/sigB images are still shown as they are', async ({ page }) => {
    const data = { names: { a: 'Stupid man', b: 'Amazing Jan' }, me: 'b', list: [{ id: 'old2', created: 1600000200000, text: 'legacy half-sealed', who: 'a', kept: false, sigA: LEGACY_PNG }] };
    await boot(page, { data });
    await expect(page.locator('#list .draftCard img')).toHaveAttribute('src', LEGACY_PNG);
    const r = await page.evaluate((L) => ({ a: markOf({ sigA: L, mA: { p: 1, s: 2, dx: 0, dy: 0 } }, 'a'), none: markOf({}, 'b'), html: letterEl({ id: 'x', text: 't', who: 'both', created: 1, sigA: L, sigB: L }).querySelectorAll(`img[src="${L}"]`).length }), LEGACY_PNG);
    expect(r).toEqual({ a: LEGACY_PNG, none: '', html: 2 });
    expect(page.errors).toEqual([]);
  });
});
