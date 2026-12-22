#!/usr/bin/env node
/* My promises · performance measurement harness (not part of `npm test`).
 *
 *   node tests/perf/measure.js [--base http://localhost:4173] [--browser chromium|webkit] [--rate 4] [--runs 3] [--json out.json]
 *
 * For each animation it records, inside the page, every requestAnimationFrame interval and every long task:
 *   fps         frames / wall time of the window
 *   jank        frames whose rAF interval is > 20 ms (missed at least one 60 Hz vsync; 20 ms not 16.7 ms because
 *               rAF timestamps jitter by ±1–2 ms even on an idle machine)
 *   dropped     sum over frames of round(interval / 16.67) - 1  (vsyncs with no new frame)
 *   maxFrame    longest rAF interval (ms)
 *   longTasks   count and longest PerformanceObserver "longtask" (> 50 ms, Chromium only)
 * Chromium runs with CDP Emulation.setCPUThrottlingRate {rate} (default 4, ≈ iPhone 12-class main thread vs a desktop core).
 * WebKit has no CPU throttling and no longtask entries in Playwright: it reports frames only, unthrottled.
 * Each scenario runs --runs times (default 3); the median run (by maxFrame) is reported.
 */
'use strict';
const path = require('path');
const pw = require('@playwright/test');
const H = require(path.join(__dirname, '..', 'e2e', 'helpers.js'));

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg('base', 'http://localhost:4173'), BROWSER = arg('browser', 'chromium'), RATE = +arg('rate', 4), RUNS = +arg('runs', 3), OUT = arg('json', '');
const only = arg('only', '');

/* in-page recorder, installed before any app script */
function recorder() {
  const P = (window.__perf = { lt: [], on: false, frames: [], t0: 0 });
  P.noLT = !(window.PerformanceObserver && (PerformanceObserver.supportedEntryTypes || []).includes('longtask'));
  if (!P.noLT) new PerformanceObserver((l) => l.getEntries().forEach((e) => P.lt.push([e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true });
  let last = 0;
  const loop = (t) => { if (!P.on) return; if (last) P.frames.push(t - last); last = t; requestAnimationFrame(loop); };
  P.start = () => { P.on = true; P.frames = []; P.t0 = performance.now(); last = 0; requestAnimationFrame(loop); };
  P.stop = () => {
    P.on = false; const t1 = performance.now(), f = P.frames, dur = t1 - P.t0;
    const lt = P.lt.filter(([s, d]) => s + d >= P.t0 && s <= t1).map(([, d]) => Math.round(d));
    return {
      ms: Math.round(dur), frames: f.length, fps: +(f.length / (dur / 1000)).toFixed(1),
      jank: f.filter((d) => d > 20).length, dropped: f.reduce((a, d) => a + Math.max(0, Math.round(d / 16.67) - 1), 0),
      maxFrame: Math.round(Math.max(0, ...f)), longTasks: P.noLT ? null : lt.length, maxLong: P.noLT ? null : Math.max(0, ...lt),
    };
  };
  if (window.__perfFromStart) P.start();
}

async function newPage(browser, extra) {
  const dev = pw.devices['iPhone 13'];
  const ctx = await browser.newContext(BROWSER === 'chromium'
    ? { baseURL: BASE, viewport: dev.viewport, userAgent: dev.userAgent, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' }
    : { ...dev, baseURL: BASE, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  if (extra) await page.addInitScript(extra);
  await page.addInitScript(recorder);
  if (BROWSER === 'chromium') {
    page.cdp = await ctx.newCDPSession(page);
    await page.cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  }
  return page;
}
const start = (page) => page.evaluate(() => window.__perf.start());
const stop = (page) => page.evaluate(() => window.__perf.stop());
const settle = (page, ms = 800) => page.waitForTimeout(ms);
const many = (n) => Array.from({ length: n }, (_, i) => H.sealedPromise('s' + i, 'promise number ' + i + ' to always hold your hand', { sealedAt: 1700000100000 + i * 1000 }));

const SCENARIOS = {
  async splash(browser) {
    const page = await newPage(browser, () => { window.__perfFromStart = true; });
    await H.boot(page, { splash: true });
    await page.waitForFunction(() => !document.getElementById('splash') || getComputedStyle(document.getElementById('splash')).opacity === '0', null, { timeout: 15000 });
    const r = await stop(page); await page.context().close(); return r;
  },
  async sheetOpen(browser) {
    const page = await newPage(browser);
    await H.boot(page); await settle(page, 1200);
    await start(page); await page.click('#addBtn'); await settle(page, 700);
    const r = await stop(page); await page.context().close(); return r;
  },
  async stamp(browser) {
    const page = await newPage(browser);
    await H.boot(page); await settle(page);
    await H.writePromise(page, 'to be kind'); await page.click('#s1Next');
    await settle(page, 700);
    await start(page); await H.stamp(page, 'A'); await settle(page, 500);
    const r = await stop(page); await page.context().close(); return r;
  },
  async ceremony(browser) {
    const page = await newPage(browser);
    await H.boot(page); await settle(page);
    await H.writePromise(page, 'to be kind'); await page.click('#s1Next'); await H.stamp(page, 'A'); await page.click('#s2Next'); await H.stamp(page, 'B');
    await settle(page, 500);
    await start(page); await page.click('#s3Next'); await H.ceremonyDone(page);
    const r = await stop(page); await page.context().close(); return r;
  },
  async openEnvelope(browser) {
    const page = await newPage(browser);
    await H.boot(page, { data: { list: [H.sealedPromise('o1', 'to dance in the kitchen')] } }); await settle(page);
    await page.click('[data-open="o1"]'); await H.stageVisible(page); await settle(page, 1000);
    await start(page); await H.openEnvelope(page); await settle(page, 600);
    const r = await stop(page); await page.context().close(); return r;
  },
  async balloons(browser) {
    const page = await newPage(browser);
    await H.boot(page); await settle(page, 1200);
    await start(page); await page.waitForTimeout(3000);
    const r = await stop(page); await page.context().close(); return r;
  },
  async listScroll(browser) {
    const page = await newPage(browser);
    await H.boot(page, { data: { list: many(30) } }); await settle(page, 1500);
    await start(page);
    if (page.cdp) {
      await page.cdp.send('Input.synthesizeScrollGesture', { x: 195, y: 600, yDistance: -2400, speed: 1600, gestureSourceType: 'touch' });
      await page.cdp.send('Input.synthesizeScrollGesture', { x: 195, y: 300, yDistance: 2400, speed: 1600, gestureSourceType: 'touch' });
    } else {
      // WebKit: no touch-gesture synthesis and no mouse wheel on mobile; scroll programmatically, one step per frame
      await page.evaluate(() => new Promise((done) => { let i = 0; const f = () => { window.scrollBy(0, i < 90 ? 27 : -27); if (++i < 180) requestAnimationFrame(f); else done(); }; requestAnimationFrame(f); }));
    }
    await settle(page, 300);
    const r = await stop(page); await page.context().close(); return r;
  },
};

(async () => {
  const browser = await pw[BROWSER].launch();
  const out = { base: BASE, browser: BROWSER, rate: BROWSER === 'chromium' ? RATE : 1, runs: RUNS, results: {} };
  for (const [name, fn] of Object.entries(SCENARIOS)) {
    if (only && !only.split(',').includes(name)) continue;
    const runs = [];
    for (let i = 0; i < RUNS; i++) { try { runs.push(await fn(browser)); } catch (e) { console.error(name, 'run', i, 'failed:', e.message.split('\n')[0]); } }
    runs.sort((a, b) => a.maxFrame - b.maxFrame);
    const med = runs[Math.floor(runs.length / 2)];
    out.results[name] = { median: med, worstLongTask: Math.max(0, ...runs.map((r) => r.maxLong || 0)), runs };
    console.log(name.padEnd(13), JSON.stringify(med), 'worst LT', out.results[name].worstLongTask);
  }
  await browser.close();
  if (OUT) require('fs').writeFileSync(OUT, JSON.stringify(out, null, 1));
})();
