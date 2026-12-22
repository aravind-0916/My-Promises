/* Frame-time measurement for PERF.md.
 *   node tests/perf/measure.js <url> <chromium|webkit> <label> [cpuRate]
 * Chromium: CPU throttled with CDP (default x4) and long tasks from PerformanceObserver.
 * WebKit: Playwright cannot throttle it, so run the whole command under a CPU quota (tests/perf/run-webkit.sh); long tasks are not observable. */
const { chromium, webkit, devices } = require('@playwright/test');
const [url = 'http://localhost:4173/', engine = 'chromium', label = 'run', rate = '4'] = process.argv.slice(2);

const rA = { p: 11111, s: 22222, dx: 40, dy: 10, t: 'ARAV' }, rB = { p: 33333, s: 44444, dx: -40, dy: 12, t: 'JAN' };
const seeded = (n) => ({ names: { a: 'Stupid man', b: 'Amazing Jan' }, list: Array.from({ length: n }, (_, i) => ({ id: 'p' + i, created: 1700000000000 + i * 864e5, sealedAt: 1700000100000 + i * 864e5, text: 'promise number ' + i, who: 'both', note: '', kept: i % 3 === 0, mA: rA, mB: rB })) });

const probe = () => {
  window.__f = []; window.__lt = []; let last = performance.now();
  const tick = (t) => { window.__f.push(t - last); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push(e.duration))).observe({ type: 'longtask', buffered: true }); } catch (e) {}
};
function stats(f, lt) {
  const s = [...f].sort((a, b) => a - b), sum = f.reduce((a, b) => a + b, 0) || 1;
  return { frames: f.length, fps: +(1000 * f.length / sum).toFixed(1), p95: +(s[Math.floor(s.length * .95)] || 0).toFixed(1), max: +(s[s.length - 1] || 0).toFixed(1),
    dropped: f.reduce((n, d) => n + (d > 25 ? Math.round(d / 16.7) - 1 : 0), 0), longest: lt.length ? Math.round(Math.max(...lt)) : 0 };
}

(async () => {
  const browser = await (engine === 'webkit' ? webkit : chromium).launch();
  const d = devices['iPhone 13'];
  const results = {};
  async function page(data, splash) {
    const ctx = await browser.newContext({ viewport: d.viewport, userAgent: d.userAgent, deviceScaleFactor: engine === 'webkit' ? 3 : 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const p = await ctx.newPage();
    if (engine === 'chromium' && +rate > 1) await (await ctx.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: +rate });
    await p.addInitScript(({ data, splash }) => { if (!splash) sessionStorage.setItem('mpSplash', '1'); localStorage.setItem('mpOnboarded', '1'); if (data) localStorage.setItem('ourPromises.v1', JSON.stringify(data)); }, { data, splash });
    await p.addInitScript(probe);
    await p.goto(url);
    return p;
  }
  const reset = (p) => p.evaluate(() => { window.__f.length = 0; window.__lt.length = 0; });
  async function measure(p, name, act) {
    await reset(p); await act();
    const r = await p.evaluate(() => ({ f: window.__f.slice(1), lt: window.__lt.slice() }));
    results[name] = stats(r.f, r.lt);
  }
  const idle = (p, ms) => p.waitForTimeout(ms);

  let p = await page(null, true);
  await measure(p, 'splash', () => idle(p, 1800));
  await p.context().close();

  p = await page(null, false); await idle(p, 1200);
  await measure(p, 'balloons (home idle)', () => idle(p, 3000));
  await measure(p, 'sheet open', async () => { await p.click('#addBtn'); await idle(p, 600); });
  await p.fill('#ptext', 'to always be kind'); await p.click('#s1Next'); await idle(p, 800);
  const stamp = async (K) => {
    await p.click('#ink' + K, { force: true }); await idle(p, 250);
    const b = await p.locator('#c' + K).boundingBox();
    await p.mouse.click(b.x + b.width * .3, b.y + b.height * .4);
    await p.waitForSelector(`#wrap${K}[data-p=seal]`, { timeout: 30000 });
    await p.mouse.click(b.x + b.width * .35, b.y + b.height * .6);
    await p.waitForSelector(`#wrap${K}[data-p=done]`, { timeout: 30000 });
    await idle(p, 300);
  };
  await measure(p, 'stamp (print + seal)', () => stamp('A'));
  await p.click('#s2Next'); await idle(p, 500); await stamp('B');
  await measure(p, 'ceremony', async () => { await p.click('#s3Next'); await p.locator('#sact button', { hasText: 'Done' }).waitFor({ timeout: 40000 }); });
  await p.context().close();

  p = await page(seeded(40), false); await idle(p, 2000);
  await measure(p, 'list scroll (40 items)', () => p.evaluate(() => new Promise((res) => { let y = 0; const step = () => { y += 24; scrollTo(0, y); if (y < document.documentElement.scrollHeight - innerHeight && y < 2400) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); })));
  await p.evaluate(() => scrollTo(0, 0)); await idle(p, 500);
  await p.locator('[data-open]').first().click(); await idle(p, 1500);
  await measure(p, 'open envelope', async () => { await p.locator('#sact button', { hasText: 'Open the envelope' }).click(); await p.locator('#sact button', { hasText: 'Tear up' }).waitFor({ timeout: 40000 }); });

  console.log(JSON.stringify({ label, engine, rate: engine === 'webkit' ? 'quota' : +rate, results }, null, 1));
  await browser.close();
})();
