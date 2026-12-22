const { expect } = require('@playwright/test');
const path = require('path');
const SHOTS = path.join(__dirname, '..', 'screenshots');

/** A 1x1 PNG, like the data-URL signatures old app versions stored. */
const LEGACY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const rA = { p: 11111, s: 22222, dx: 40, dy: 10, t: 'ARAV' }, rB = { p: 33333, s: 44444, dx: -40, dy: 12, t: 'JAN' };
const sealedPromise = (id, text, extra = {}) => ({ id, created: 1700000000000, sealedAt: 1700000100000, text, note: '', who: 'both', kept: false, mA: rA, mB: rB, ...extra });

/** Open the app with a clean (or seeded) phone. Collects console errors in page.errors. */
async function boot(page, { data, splash = false, hash = '', share = true, extraInit, onboarding = false } = {}) {
  page.errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g|ERR_(FAILED|NAME|INTERNET|CONNECTION|BLOCKED)/.test(m.text() + m.location().url)) page.errors.push(m.text()); });
  page.on('pageerror', (e) => page.errors.push('pageerror: ' + e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.addInitScript(({ data, splash, share, onboarding }) => {
    if (!onboarding) localStorage.setItem('mpOnboarded', '1');
    if (!splash) sessionStorage.setItem('mpSplash', '1');
    if (data && !localStorage.getItem('__seeded')) { localStorage.setItem('ourPromises.v1', typeof data === 'string' ? data : JSON.stringify(data)); localStorage.setItem('__seeded', '1'); }
    window.__shared = [];
    if (share) navigator.share = async (d) => { window.__shared.push(d); };
  }, { data, splash, share, onboarding });
  if (extraInit) await page.addInitScript(extraInit);
  await page.goto('/index.html' + hash);
  await page.waitForFunction(() => window.MP);
}
const shot = (page, name, info) => page.screenshot({ path: path.join(SHOTS, `${name}-${info.project.name}.png`) });

async function expectClean(page, msg = '') {
  const s = await page.evaluate(() => ({
    lock: document.documentElement.classList.contains('lock'),
    veil: document.getElementById('veil').classList.contains('open'),
    stack: MP.stack(),
    open: [...document.querySelectorAll('.sheet.open')].map((e) => e.id),
    stage: getComputedStyle(document.getElementById('stage')).display,
    scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  }));
  expect(s, 'overlay state ' + msg).toEqual({ lock: false, veil: false, stack: [], open: [], stage: 'none', scroll: true });
}

/** Ink pad → press thumb → stamp seal for K = 'A' | 'B'. */
async function stamp(page, K) {
  const wrap = `#wrap${K}`, cv = `#c${K}`;
  await expect(page.locator(wrap)).toBeVisible();
  await page.waitForFunction((c) => document.querySelector(c).getBoundingClientRect().width > 50, cv);
  await page.waitForFunction(() => { const t = getComputedStyle(document.getElementById('ed')).transform; return t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)'; }); // sheet finished sliding in
  await page.click(`#ink${K}`, { force: true });
  await expect(page.locator(wrap)).toHaveAttribute('data-p', 'print');
  const box = await page.locator(cv).boundingBox();
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await expect(page.locator(wrap)).toHaveAttribute('data-p', 'seal');
  await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.6);
  await expect(page.locator(wrap)).toHaveAttribute('data-p', 'done');
}
async function writePromise(page, text) {
  await page.click('#addBtn');
  await expect(page.locator('#ed')).toHaveClass(/open/);
  await page.fill('#ptext', text);
}
/** Hand the half-sealed promise to the other person (as if on their phone), stamp, confirm. */
async function sealOtherSide(page) {
  await page.click('#sact button:has-text("Later")');
  await page.evaluate(() => { MP.state.me = 'b'; MP.save(); MP.render(); });
  await page.click('#list [data-edit]');
  await stamp(page, 'B');
  await page.click('#s3Next');
  await page.click('#scYes');
  await page.evaluate(() => { MP.state.me = 'a'; MP.save(); });
}
const stageVisible = (page) => expect(page.locator('#stage')).toBeVisible();
const actionBtn = (page, name) => page.locator('#sact button', { hasText: name }).first();
/** Wait until the ceremony has finished (the "Done" button appears). */
async function ceremonyDone(page) {
  await expect(page.locator('#stH')).toHaveText('Sealed forever', { timeout: 20000 });
  await expect(actionBtn(page, 'Done')).toBeVisible();
}
async function openEnvelope(page) {
  await actionBtn(page, 'Open the envelope').click();
  await expect(actionBtn(page, 'Tear up').or(actionBtn(page, 'Add my seal')).or(actionBtn(page, 'Done'))).toBeVisible({ timeout: 20000 });
}
const state = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('ourPromises.v1')));
const overflowOf = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return { sw: e.scrollWidth, cw: e.clientWidth }; }, sel);

module.exports = { sealOtherSide, boot, shot, expectClean, stamp, writePromise, stageVisible, actionBtn, ceremonyDone, openEnvelope, state, overflowOf, sealedPromise, LEGACY_PNG, rA, rB };
