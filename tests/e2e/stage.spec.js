// Stage: tear-up undo, askTearUp from home, pending deletion across a relaunch, the stage's events, focus.
const { test, expect } = require('@playwright/test');
const H = require('./helpers');
const { boot, shot, expectClean, actionBtn, openEnvelope, state, sealedPromise } = H;

const seeded = (list) => ({ v: 2, names: { a: 'Stupid man', b: 'Amazing Jan' }, seals: { a: 'ARAV', b: 'JAN' }, since: '2024-02-14', me: 'a', code: 'KEEP', list, prefs: { onboarded: true } });
const three = () => seeded([
  sealedPromise('s1', 'to always share the last bite', { sealedAt: 1700000100000 }),
  sealedPromise('s2', 'to dance in the kitchen', { sealedAt: 1700000200000, kept: true, note: 'every sunday', extra: { x: 1 } }),
  sealedPromise('s3', 'to watch every sunset', { sealedAt: 1700000300000 }),
]);
/* records every MP.emit (event name + promise id) from the first line of core.js, so boot-time events are seen too */
const recorder = () => {
  window.__ev = [];
  const mp = (window.MP = window.MP || {});
  let real;
  Object.defineProperty(mp, 'emit', {
    configurable: true,
    set(f) { real = f; },
    get() { return (e, d) => { if (!/^overlay:|^render$/.test(e)) window.__ev.push({ e, id: d && (d.id || (d.p && d.p.id) || (d.L && d.L.p && d.L.p.id)), kept: d && d.kept, fromLetter: d && d.fromLetter }); return real && real(e, d); }; },
  });
};
const events = (page, name) => page.evaluate((n) => window.__ev.filter((x) => x.e === n), name);
const PKEY = 'ourPromises.pendingDel';

async function tearUpFromViewer(page, id) {
  await page.click(`#list [data-open="${id}"]`);
  await openEnvelope(page);
  await actionBtn(page, 'Tear up').click();
  await expect(page.locator('#dl')).toHaveClass(/open/);
  await page.waitForTimeout(320);
  await page.click('#dlYes');
}

test.describe('tear up with undo', () => {
  test('Undo within the window restores the promise exactly (order and every field)', async ({ page }, info) => {
    await boot(page, { data: three(), extraInit: recorder });
    const before = (await state(page)).list;
    await tearUpFromViewer(page, 's2');
    await expectClean(page, 'after tear up');
    await expect(page.locator('#list [data-open="s2"]')).toHaveCount(0);
    await expect(page.locator('#list [data-open]')).toHaveCount(2);
    const bar = page.locator('#undoBar');
    await expect(bar).toHaveClass(/on/);
    await expect(page.locator('#undoMsg')).toHaveText('Promise torn up');
    await expect(page.locator('#undoMsg')).toHaveAttribute('aria-live', 'polite');
    await page.waitForTimeout(300);
    await shot(page, 'stage-undo-bar', info);
    const geo = await page.evaluate(() => {
      const u = document.getElementById('undoBtn').getBoundingClientRect(), b = document.getElementById('undoBar').getBoundingClientRect(), f = document.getElementById('addBtn').getBoundingClientRect();
      const mid = document.elementFromPoint(b.left + 6, b.top + b.height / 2); // the text part of the bar lets taps through
      return { h: u.height, w: u.width, barBottom: b.bottom, fabTop: f.top, left: b.left, right: b.right, vw: innerWidth, through: !document.getElementById('undoBar').contains(mid) };
    });
    expect(geo.h).toBeGreaterThanOrEqual(44); expect(geo.w).toBeGreaterThanOrEqual(44);
    expect(geo.barBottom).toBeLessThanOrEqual(geo.fabTop);
    expect(geo.left).toBeGreaterThanOrEqual(0); expect(geo.right).toBeLessThanOrEqual(geo.vw);
    expect(geo.through).toBe(true);
    // not final yet: saved data still holds it, a pending record exists
    expect((await state(page)).list.map((p) => p.id)).toEqual(['s1', 's2', 's3']);
    expect(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).id, PKEY)).toBe('s2');
    await page.click('#undoBtn');
    await expect(bar).not.toHaveClass(/on/);
    await expect(page.locator('#list [data-open="s2"]')).toHaveCount(1);
    expect(await page.evaluate(() => MP.state.list)).toEqual(before);
    expect((await state(page)).list).toEqual(before);
    expect(await page.evaluate((k) => localStorage.getItem(k), PKEY)).toBeNull();
    await page.waitForTimeout(5400); // the old timer must not fire after an undo
    expect((await state(page)).list).toEqual(before);
    expect(await events(page, 'promise:deleted')).toEqual([]);
    await expectClean(page);
    expect(page.errors).toEqual([]);
  });

  test('after 5 s the deletion is final, saved, and promise:deleted is emitted once', async ({ page }) => {
    await boot(page, { data: three(), extraInit: recorder });
    await tearUpFromViewer(page, 's1');
    await expect(page.locator('#undoBar')).toHaveClass(/on/);
    await page.waitForTimeout(4000);
    expect((await state(page)).list.map((p) => p.id)).toContain('s1'); // still undoable at 4 s
    await expect(page.locator('#undoBar')).not.toHaveClass(/on/, { timeout: 3000 });
    expect((await state(page)).list.map((p) => p.id)).toEqual(['s2', 's3']);
    expect(await events(page, 'promise:deleted')).toEqual([{ e: 'promise:deleted', id: 's1' }]);
    expect(await page.evaluate((k) => localStorage.getItem(k), PKEY)).toBeNull();
    expect(await page.evaluate(() => MP.stage.undo())).toBe(false);
    await page.reload(); await page.waitForFunction(() => window.MP);
    await expect(page.locator('#list [data-open]')).toHaveCount(2);
    expect(page.errors).toEqual([]);
  });

  test('a second tear-up finalizes the first one', async ({ page }) => {
    await boot(page, { data: three(), extraInit: recorder });
    await page.evaluate(() => { MP.stage.tearUp('s1'); MP.stage.tearUp('s3'); });
    expect((await state(page)).list.map((p) => p.id)).toEqual(['s2', 's3']);
    expect((await events(page, 'promise:deleted')).map((x) => x.id)).toEqual(['s1']);
    await page.click('#undoBtn');
    expect((await state(page)).list.map((p) => p.id)).toEqual(['s2', 's3']);
    await expect(page.locator('#list [data-open]')).toHaveCount(2);
  });

  test('askTearUp works from home (no stage open): Keep it, then Tear it up', async ({ page }) => {
    await boot(page, { data: three(), extraInit: recorder });
    await page.evaluate(() => askTearUp(MP.state.list[2]));
    await expect(page.locator('#dl')).toHaveClass(/open/);
    expect(await page.evaluate(() => MP.stack())).toEqual(['dl']);
    await expect(page.locator('#dlText')).toContainText('every sunset');
    await page.waitForTimeout(320);
    await page.click('#dl [data-close]');
    await expectClean(page, 'keep it');
    await expect(page.locator('#list [data-open]')).toHaveCount(3);
    await page.evaluate(() => askTearUp(MP.state.list[2]));
    await page.waitForTimeout(320);
    await page.click('#dlYes');
    await expectClean(page, 'tear it up');
    await expect(page.locator('#list [data-open="s3"]')).toHaveCount(0);
    await expect(page.locator('#undoBar')).toHaveClass(/on/);
    await page.click('#undoBtn');
    await expect(page.locator('#list [data-open="s3"]')).toHaveCount(1);
    expect(page.errors).toEqual([]);
  });

  test('closing the app during the undo window: the tear-up stands and is finalized on next launch', async ({ page }) => {
    await boot(page, { data: three(), extraInit: recorder });
    await tearUpFromViewer(page, 's3');
    await expect(page.locator('#undoBar')).toHaveClass(/on/);
    expect((await state(page)).list.map((p) => p.id)).toEqual(['s1', 's2', 's3']); // not saved yet
    await page.reload(); await page.waitForFunction(() => window.MP);
    await expect(page.locator('#list [data-open]')).toHaveCount(2);
    await expect(page.locator('#list [data-open="s3"]')).toHaveCount(0);
    expect((await state(page)).list.map((p) => p.id)).toEqual(['s1', 's2']);
    expect(await page.evaluate((k) => localStorage.getItem(k), PKEY)).toBeNull();
    expect((await events(page, 'promise:deleted')).map((x) => x.id)).toEqual(['s3']);
    await expect(page.locator('#undoBar')).not.toHaveClass(/on/);
    // other data untouched
    const st = await state(page);
    expect(st.code).toBe('KEEP'); expect(st.list[1].extra).toEqual({ x: 1 });
    await page.reload(); await page.waitForFunction(() => window.MP);
    expect(await events(page, 'promise:deleted')).toEqual([]); // finalized once only
    expect(page.errors).toEqual([]);
  });
});

test.describe('stage events', () => {
  test('promise:sealed once from the ceremony, and the ceremony never notifies the partner directly', async ({ page }) => {
    const paired = three();
    paired.push = { mySub: { endpoint: 'https://web.push.apple.com/me' }, partnerSub: { endpoint: 'https://web.push.apple.com/her' }, relay: { url: 'https://relay.test', key: 'k'.repeat(16) } };
    await boot(page, { data: paired, extraInit: recorder });
    const sends = [];
    await page.route('https://relay.test/**', (r) => { sends.push(JSON.parse(r.request().postData() || '{}')); r.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }); });
    await page.evaluate(() => ceremony(MP.state.list[0], { notify: true }));
    await H.ceremonyDone(page);
    await page.waitForTimeout(500);
    expect(await events(page, 'promise:sealed')).toEqual([{ e: 'promise:sealed', id: 's1', fromLetter: true }]);
    const sealedPushes = sends.filter((s) => /Sealed forever/.test(s.title || ''));
    expect(sealedPushes.length).toBeLessThanOrEqual(1); // at most the push module's one (from the event)
    const src = await (await page.request.get('/js/stage.js')).text();
    const body = src.slice(src.indexOf('async function ceremony'), src.indexOf('function viewSealed'));
    expect(body).not.toContain('notifyPartner');
    await actionBtn(page, 'Done').click();
    await expectClean(page);
    expect(page.errors).toEqual([]);
  });

  test('promise:kept on each toggle; letter:opened once when a received envelope is opened', async ({ page }) => {
    await boot(page, { data: three(), extraInit: recorder });
    await page.click('#list [data-open="s1"]');
    await openEnvelope(page);
    await actionBtn(page, 'Mark as kept').click();
    await expect(page.locator('#mo')).toHaveClass(/open/); // the optional moment sheet
    await page.click('#moSkip');
    await expect(actionBtn(page, '✓ Kept')).toBeVisible();
    await actionBtn(page, '✓ Kept').click();
    await expect(actionBtn(page, 'Mark as kept')).toBeVisible();
    expect(await events(page, 'promise:kept')).toEqual([{ e: 'promise:kept', id: 's1', kept: true }, { e: 'promise:kept', id: 's1', kept: false }]);
    await page.click('#stBack');
    await expectClean(page);
    // a letter from her waiting for my seal
    const link = await page.evaluate(() => { const p = { id: 'L1', created: 1, text: 'to call every night', note: '', who: 'both', mB: { p: 5, s: 6, dx: 30, dy: 5, t: 'JAN' } }; const old = MP.state.me; MP.state.me = 'b'; const l = MP.linkFor(p); MP.state.me = old; return l; });
    await page.evaluate((l) => MP.handleUrl(l), link);
    await expect(page.locator('#stH')).toContainText('awaits your seal');
    expect(await events(page, 'letter:opened')).toEqual([]);
    const open = actionBtn(page, 'Open the envelope');
    await open.dblclick();
    await page.click('#ehost', { force: true }).catch(() => {});
    await expect(actionBtn(page, 'Add my seal')).toBeVisible({ timeout: 20000 });
    expect(await events(page, 'letter:opened')).toEqual([{ e: 'letter:opened', id: 'L1' }]);
    await page.click('#stBack');
    await expectClean(page);
    expect(page.errors).toEqual([]);
  });
});

test.describe('stage accessibility', () => {
  test('dialog is labelled, focus moves into the stage and back to the card', async ({ page }) => {
    await boot(page, { data: three() });
    const a = await page.evaluate(() => { const s = document.getElementById('stage'); return { role: s.getAttribute('role'), by: s.getAttribute('aria-labelledby') }; });
    expect(a).toEqual({ role: 'dialog', by: 'stH' });
    await page.focus('#list [data-open="s2"]');
    await page.keyboard.press('Enter');
    await expect(page.locator('#stage')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.getElementById('stage').contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expectClean(page);
    await expect.poll(() => page.evaluate(() => document.activeElement && document.activeElement.dataset.open)).toBe('s2');
    const unlabelled = await page.evaluate(() => [...document.querySelectorAll('#stage button, #dl button, #mo button, #rx button, #undoBar button')].filter((b) => !(b.getAttribute('aria-label') || b.textContent.trim())).length);
    expect(unlabelled).toBe(0);
    expect(page.errors).toEqual([]);
  });

  test('reaction picker appears only when paired and calls MP.push.react', async ({ page }, info) => {
    await boot(page, { data: three() });
    await page.click('#list [data-open="s1"]'); await openEnvelope(page);
    await expect(page.locator('#sact button', { hasText: 'Send a ♥' })).toHaveCount(0);
    await page.click('#stBack');
    await page.evaluate(() => { MP.push = MP.push || {}; MP.push.paired = () => true; MP.push.react = async (p, k) => { (window.__rx = window.__rx || []).push([p.id, k]); return { ok: true }; }; });
    await page.click('#list [data-open="s1"]'); await openEnvelope(page);
    await actionBtn(page, 'Send a ♥').click();
    await expect(page.locator('#rx')).toHaveClass(/open/);
    await page.waitForTimeout(320);
    await shot(page, 'stage-reaction-picker', info);
    await page.click('#rx [data-rx="hug"]');
    await expect(page.locator('#rx')).not.toHaveClass(/open/);
    expect(await page.evaluate(() => window.__rx)).toEqual([['s1', 'hug']]);
    await expect(page.locator('#toast')).toContainText('sent to Amazing Jan');
    await page.evaluate(() => { MP.push.react = async () => ({ ok: false }); });
    await actionBtn(page, 'Send a ♥').click(); await page.waitForTimeout(320);
    await page.click('#rx [data-rx="kiss"]');
    await expect(page.locator('#toast')).toContainText('Could not send');
    await shot(page, 'stage-viewer-paired', info);
    const geo = await page.evaluate(() => [...document.querySelectorAll('#sact button')].map((b) => ({ h: b.getBoundingClientRect().height, over: b.scrollWidth > b.clientWidth + 1 })));
    for (const g of geo) { expect(g.h).toBeGreaterThanOrEqual(44); expect(g.over).toBe(false); }
    await page.click('#stBack');
    await expectClean(page);
    expect(page.errors).toEqual([]);
  });
});
