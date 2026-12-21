const { test, expect } = require('@playwright/test');
const H = require('./helpers');
const { boot, shot, expectClean, stamp, writePromise, actionBtn, ceremonyDone, openEnvelope, state, sealedPromise } = H;

const seeded = (list = [sealedPromise('s1', 'to always share the last bite')]) => ({ names: { a: 'Stupid man', b: 'Amazing Jan' }, seals: { a: 'ARAV', b: 'JAN' }, since: '2024-02-14', me: 'a', code: '', list });

test.describe('first launch', () => {
  test('splash, then home with an empty state', async ({ page }, info) => {
    await boot(page, { splash: true });
    await expect(page.locator('#splash')).toBeVisible();
    await shot(page, '01-splash', info);
    await page.click('#splash');
    await expect(page.locator('#splash')).toHaveCount(0, { timeout: 5000 });
    await expect(page.locator('h1')).toHaveText('My promises');
    await expect(page.locator('#list .empty h3')).toHaveText('Your promise book is empty');
    await expect(page.locator('#nA')).toHaveText('Stupid man');
    await expect(page.locator('#nB')).toHaveText('Amazing Jan');
    await expectClean(page);
    await shot(page, '02-home-empty', info);
    expect(page.errors).toEqual([]);
  });
});

test.describe('create and seal', () => {
  test('write, ink/print/stamp for both, ceremony, envelope card, survives reload', async ({ page }, info) => {
    await boot(page);
    await writePromise(page, 'to always share the last bite of dessert 🍰', 'made on our walk');
    await shot(page, '03-editor-step1', info);
    await page.click('#s1Next');
    await expect(page.locator('#edTitle')).toHaveText('Stupid man seals');
    await expect(page.locator('#q2')).toContainText('last bite of dessert');
    await stamp(page, 'A');
    await shot(page, '04-editor-stamped', info);
    await page.click('#s2Next');
    await expect(page.locator('#edTitle')).toHaveText('Amazing Jan seals');
    await stamp(page, 'B');
    await page.click('#s3Next');
    await expect(page.locator('#stage')).toBeVisible();
    await shot(page, '05-ceremony-start', info);
    await ceremonyDone(page);
    await shot(page, '06-ceremony-done', info);
    await actionBtn(page, 'Done').click();
    await expectClean(page);
    await expect(page.locator('#list .sealedCard')).toHaveCount(1);
    await expect(page.locator('#list .sealedCard .thumb > *')).toHaveCount(1);
    await expect(page.locator('#list .sc-meta p')).toContainText('last bite of dessert');
    await shot(page, '07-home-sealed', info);
    const st = await state(page);
    expect(st.list).toHaveLength(1);
    expect(st.list[0]).toMatchObject({ who: 'both', note: 'made on our walk', kept: false });
    expect(st.list[0].mA.t).toBe('ARAV'); expect(st.list[0].mB.t).toBe('JAN'); expect(st.list[0].sealedAt).toBeGreaterThan(0);
    await page.reload(); await page.waitForFunction(() => window.MP);
    await expect(page.locator('#list .sealedCard')).toHaveCount(1);
    expect(page.errors).toEqual([]);
  });
});

test.describe('viewer', () => {
  test('open the envelope, mark kept, share', async ({ page }, info) => {
    await boot(page, { data: seeded() });
    await page.click('#list .item');
    await expect(page.locator('#stH')).toHaveText('A sealed promise');
    await shot(page, '08-viewer-closed', info);
    await openEnvelope(page);
    await shot(page, '09-viewer-open', info);
    await actionBtn(page, 'Mark as kept').click();
    await expect(actionBtn(page, '✓ Kept')).toBeVisible();
    await actionBtn(page, 'Share').click();
    await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(1);
    const shared = await page.evaluate(() => window.__shared[0]);
    expect(shared.url).toContain('#letter='); expect(shared.text).toContain('sealed promise');
    await page.click('#stBack');
    await expectClean(page);
    await expect(page.locator('#list .chip.kept')).toBeVisible();
    expect((await state(page)).list[0].kept).toBe(true);
    expect(page.errors).toEqual([]);
  });

  test('tapping Open twice or tapping mid-animation does not break anything', async ({ page }) => {
    await boot(page, { data: seeded() });
    await page.click('#list .item');
    const btn = actionBtn(page, 'Open the envelope');
    await btn.dblclick(); await page.click('#ehost', { force: true }).catch(() => {});
    await expect(actionBtn(page, 'Tear up')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('#sact button', { hasText: 'Tear up' })).toHaveCount(1);
    await page.click('#stBack');
    await expectClean(page);
    expect(page.errors).toEqual([]);
  });

  test('closing the stage mid-ceremony leaves nothing stuck', async ({ page }) => {
    await boot(page, { data: seeded() });
    await page.click('#list .item');
    await actionBtn(page, 'Open the envelope').click();
    await page.click('#stBack');
    await page.waitForTimeout(1500);
    await expectClean(page);
    await expect(page.locator('#sact button')).toHaveCount(0);
    expect(page.errors).toEqual([]);
  });
});

test.describe('tear up from the viewer', () => {
  test('confirm is visible and on top; Keep it returns; Tear it up deletes and goes home', async ({ page }, info) => {
    await boot(page, { data: seeded() });
    await page.click('#list .item');
    await openEnvelope(page);
    await actionBtn(page, 'Tear up').click();
    const dl = page.locator('#dl');
    await expect(dl).toHaveClass(/open/);
    await expect(page.locator('#dlYes')).toBeInViewport();
    await page.waitForTimeout(400);
    const top = await page.evaluate(() => {
      const b = document.getElementById('dlYes').getBoundingClientRect(), el = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      return { onTop: el === document.getElementById('dlYes'), zDl: +getComputedStyle(document.getElementById('dl')).zIndex, zStage: +getComputedStyle(document.getElementById('stage')).zIndex, stack: MP.stack() };
    });
    expect(top.onTop).toBe(true); expect(top.zDl).toBeGreaterThan(top.zStage); expect(top.stack).toEqual(['stage', 'dl']);
    await shot(page, '10-tearup-confirm', info);
    // Keep it: back to the viewer
    await page.click('#dl [data-close]');
    await expect(dl).not.toHaveClass(/open/);
    await expect(page.locator('#stage')).toBeVisible();
    expect(await page.evaluate(() => MP.stack())).toEqual(['stage']);
    // Tear it up
    await actionBtn(page, 'Tear up').click();
    await page.waitForTimeout(350);
    await page.click('#dlYes');
    await expectClean(page);
    await expect(page.locator('#list .empty')).toBeVisible();
    await expect(page.locator('#toast')).toHaveText('Promise torn up');
    expect((await state(page)).list).toHaveLength(0);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe('hidden');
    expect(page.errors).toEqual([]);
  });

  test('tapping the veil dismisses only the confirm; back gesture closes one overlay at a time', async ({ page }) => {
    await boot(page, { data: seeded() });
    await page.click('#list .item'); await openEnvelope(page);
    await actionBtn(page, 'Tear up').click(); await page.waitForTimeout(350);
    await page.mouse.click(195, 40); // veil area above the sheet
    expect(await page.evaluate(() => MP.stack())).toEqual(['stage']);
    await actionBtn(page, 'Tear up').click(); await page.waitForTimeout(350);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => MP.stack())).toEqual(['stage']);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => MP.stack())).toEqual([]);
    await expectClean(page);
  });
});

test.describe('draft', () => {
  test('save draft, card says "Tap to seal", continue later to a sealed promise', async ({ page }, info) => {
    await boot(page);
    await writePromise(page, 'to plan one surprise a month');
    await page.click('#s1Save');
    await expectClean(page);
    const card = page.locator('#list .draftCard');
    await expect(card).toHaveCount(1);
    await expect(card).toContainText('Tap to seal');
    await expect(card).toContainText('Waiting for Amazing Jan');
    await shot(page, '11-home-draft', info);
    await page.click('#list .item');
    await expect(page.locator('#edTitle')).toHaveText('Stupid man seals');
    await stamp(page, 'A');
    await page.click('#s2Next');
    await stamp(page, 'B');
    await page.click('#s3Next');
    await ceremonyDone(page);
    await actionBtn(page, 'Done').click();
    await expect(page.locator('#list .sealedCard')).toHaveCount(1);
    await expect(page.locator('#list .draftCard')).toHaveCount(0);
    expect(page.errors).toEqual([]);
  });
});

test.describe('send for seal (two phones)', () => {
  test('A seals and sends; partner opens in a fresh context, seals, sends back; A merges it', async ({ browser, page }, info) => {
    await boot(page);
    await writePromise(page, 'to never go to bed angry — ♥ émoji 😘');
    await page.click('#s1Next');
    await stamp(page, 'A');
    await page.click('#s2Next');
    await expect(page.locator('#edTitle')).toHaveText('Amazing Jan seals');
    await page.click('#s3Send'); // "Send to Jan"
    await expect(page.locator('#stH')).toHaveText('Send it to Amazing Jan');
    await shot(page, '12-send-for-seal', info);
    await actionBtn(page, 'Send to Amazing Jan').click();
    await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(1);
    const linkA = await page.evaluate(() => window.__shared[0].url);
    expect(linkA).toContain('#letter=');
    await page.click('#stBack'); await expectClean(page);
    await expect(page.locator('#list .draftCard')).toHaveCount(1);

    // partner's phone: fresh context
    const ctx = await browser.newContext({ ...info.project.use, serviceWorkers: 'block' });
    const jan = await ctx.newPage();
    await boot(jan, { hash: linkA.slice(linkA.indexOf('#')) });
    await expect(jan.locator('#stH')).toContainText('a promise awaits your seal');
    expect(new URL(jan.url()).hash).toBe(''); // consumed, a reload never replays it
    await shot(jan, '13-receive-closed', info);
    await openEnvelope(jan);
    await shot(jan, '14-receive-open', info);
    await actionBtn(jan, 'Add my seal').click();
    await expect(jan.locator('#edTitle')).toHaveText('Amazing Jan seals');
    expect((await state(jan)).me).toBe('b');
    await stamp(jan, 'B');
    await expect(jan.locator('#s3Next')).toHaveText('Seal forever ♥');
    await jan.click('#s3Next');
    await ceremonyDone(jan);
    await actionBtn(jan, 'Send to Stupid man').click();
    await expect.poll(() => jan.evaluate(() => window.__shared.length)).toBe(1);
    const linkB = await jan.evaluate(() => window.__shared[0].url);
    await jan.click('#sact .ghost'); await expectClean(jan);
    await expect(jan.locator('#list .sealedCard')).toHaveCount(1);
    await jan.reload(); await jan.waitForFunction(() => window.MP);
    await expect(jan.locator('#stage')).toBeHidden(); // reload did not replay the letter
    expect(jan.errors).toEqual([]);
    await ctx.close();

    // back on A's phone: the returned link merges as sealed
    await page.evaluate((u) => MP.handleUrl(u), linkB);
    await expect(page.locator('#stH')).toHaveText('Sealed forever ♥');
    await expect(page.locator('#toast')).toContainText('Saved to your promises');
    await page.click('#stBack');
    await expectClean(page);
    await expect(page.locator('#list .sealedCard')).toHaveCount(1);
    await expect(page.locator('#list .draftCard')).toHaveCount(0);
    const st = await state(page);
    expect(st.list).toHaveLength(1); expect(st.list[0].text).toContain('émoji 😘'); expect(st.list[0].mB.t).toBe('JAN'); expect(st.list[0].sealedAt).toBeGreaterThan(0);
    expect(page.errors).toEqual([]);
  });
});

test.describe('settings and data', () => {
  test('edit names/seals/since, no horizontal overflow, backup and restore round trip', async ({ page }, info) => {
    await boot(page, { data: seeded() });
    await page.click('#setBtn');
    await expect(page.locator('#st')).toHaveClass(/open/);
    await page.waitForTimeout(350);
    await shot(page, '15-settings', info);
    for (const sel of ['html', 'body', '#st']) { const o = await H.overflowOf(page, sel); expect(o.sw, sel + ' overflows').toBeLessThanOrEqual(o.cw); }
    await page.fill('#na', 'Arav'); await page.fill('#nb', 'Jan'); await page.fill('#sa', 'arv'); await page.fill('#sb', 'jn');
    await page.fill('#since', '2023-05-01');
    for (const sel of ['html', '#st']) { const o = await H.overflowOf(page, sel); expect(o.sw).toBeLessThanOrEqual(o.cw); }
    await page.locator('#st button[type=submit]').click();
    await expectClean(page);
    await expect(page.locator('#nA')).toHaveText('Arav');
    await expect(page.locator('#days b')).toBeVisible();
    const st = await state(page);
    expect(st.names).toEqual({ a: 'Arav', b: 'Jan' }); expect(st.seals).toEqual({ a: 'ARV', b: 'JN' }); expect(st.since).toBe('2023-05-01');
    // backup
    await page.click('#setBtn'); await page.waitForTimeout(350);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bkBtn')]);
    expect(dl.suggestedFilename()).toMatch(/^my-promises-backup-\d{4}-\d\d-\d\d\.json$/);
    const file = info.outputPath('backup.json'); await dl.saveAs(file);
    await page.click('#st [data-close]');
    // wipe, restore
    await page.evaluate(() => { MP.state.list.length = 0; MP.save(); MP.render(); });
    await expect(page.locator('#list .empty')).toBeVisible();
    await page.click('#setBtn'); await page.waitForTimeout(350);
    await page.setInputFiles('#rsIn', file);
    await expect(page.locator('#bkNote')).toHaveText('Restored 1 promise.');
    await page.click('#st [data-close]');
    await expect(page.locator('#list .sealedCard')).toHaveCount(1);
    // a bad file is refused
    await page.click('#setBtn'); await page.waitForTimeout(350);
    await page.setInputFiles('#rsIn', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('nope') });
    await expect(page.locator('#bkNote')).toContainText('not a My promises backup');
    expect(page.errors).toEqual([]);
  });

  test('no horizontal overflow on any sheet or page', async ({ page }, info) => {
    await boot(page, { data: seeded([sealedPromise('s1', 'x'.repeat(200)), { id: 'd1', created: 1700000000000, text: 'a draft with a looooooooooooooooooooooooooooooooooooooooooooong word', note: '', who: 'a', kept: false }]) });
    const check = async (label) => { for (const sel of ['html', 'body']) { const o = await H.overflowOf(page, sel); expect(o.sw, label + ' ' + sel).toBeLessThanOrEqual(o.cw); } };
    await check('home');
    for (const [open, id] of [['#addBtn', '#ed'], ['#setBtn', '#st']]) {
      await page.click(open); await page.waitForTimeout(350); await check(id);
      const o = await H.overflowOf(page, id); expect(o.sw, id).toBeLessThanOrEqual(o.cw);
      await page.evaluate((i) => MP.closeOverlay(document.querySelector(i)), id); await page.waitForTimeout(300);
    }
    await page.click('#list .sealedCard'); await page.waitForTimeout(300); await check('stage');
    const o = await H.overflowOf(page, '#stage'); expect(o.sw).toBeLessThanOrEqual(o.cw);
  });
});

test.describe('overlays', () => {
  test('every open/close path leaves no veil and no scroll lock; double taps open once', async ({ page }) => {
    await boot(page, { data: seeded() });
    // editor: X
    await page.click('#addBtn'); await page.click('#edClose'); await expectClean(page, 'editor X');
    // editor: tapping the veil must not drop a draft
    await page.click('#addBtn'); await page.fill('#ptext', 'keep me'); await page.mouse.click(195, 20);
    expect(await page.evaluate(() => MP.stack())).toEqual(['ed']);
    await page.goBack(); await expectClean(page, 'editor back');
    // double tap on the FAB opens one editor
    await page.dblclick('#addBtn'); expect(await page.evaluate(() => MP.stack())).toEqual(['ed']);
    await page.keyboard.press('Escape'); await expectClean(page, 'editor esc');
    // settings: X, veil, back, esc
    for (const how of ['x', 'veil', 'back', 'esc']) {
      await page.click('#setBtn'); await expect(page.locator('#st')).toHaveClass(/open/); await page.waitForTimeout(300);
      if (how === 'x') await page.click('#st [data-close]'); if (how === 'veil') await page.mouse.click(195, 30);
      if (how === 'back') await page.goBack(); if (how === 'esc') await page.keyboard.press('Escape');
      await expect.poll(() => page.evaluate(() => MP.stack().length), { message: how }).toBe(0);
      await expectClean(page, 'settings ' + how);
    }
    // settings -> paste a bad link keeps things sane
    await page.click('#setBtn'); await page.fill('#letterIn', 'https://x.test/#letter=@@@'); await page.click('#letterGo');
    await expect(page.locator('#toast')).toContainText('not a letter link'); await page.keyboard.press('Escape'); await expectClean(page);
    // stage via the list, double-tapped
    await page.dblclick('#list .item'); expect(await page.evaluate(() => MP.stack())).toEqual(['stage']);
    await page.keyboard.press('Escape'); await expectClean(page, 'stage esc');
    // 20 rapid open/close cycles
    for (let i = 0; i < 20; i++) await page.evaluate(() => { const s = document.getElementById('st'); MP.openOverlay(s); MP.closeOverlay(s); });
    await expectClean(page, 'rapid');
    expect(page.errors).toEqual([]);
  });

  test('#letter= is consumed once and not re-triggered on reload', async ({ page }) => {
    await boot(page);
    const link = await page.evaluate(() => { const p = { id: 'x1', created: 1, text: 'hello', note: '', who: 'both', mA: { p: 1, s: 2, dx: 30, dy: 5, t: 'ARAV' } }; return MP.linkFor(p); });
    await page.goto('/index.html' + link.slice(link.indexOf('#'))); await page.waitForFunction(() => window.MP);
    await expect(page.locator('#stage')).toBeVisible();
    expect(await page.evaluate(() => location.hash)).toBe('');
    await page.reload(); await page.waitForFunction(() => window.MP);
    await expect(page.locator('#stage')).toBeHidden(); await expectClean(page);
  });
});

test.describe('balloons', () => {
  test('tapping a balloon pops it, buttons behind stay clickable', async ({ page }) => {
    await boot(page, { data: seeded() });
    await page.waitForSelector('.bal');
    let popped = false;
    for (let i = 0; i < 40 && !popped; i++) {
      const hit = await page.evaluate(() => {
        for (const b of document.querySelectorAll('.bal')) {
          const r = b.getBoundingClientRect(); if (r.width < 5 || b.style.visibility === 'hidden') continue;
          const x = r.left + r.width / 2, y = r.top + r.width * 0.35;
          if (x < 4 || y < 4 || x > innerWidth - 4 || y > innerHeight - 4) continue;
          const el = document.elementFromPoint(x, y); if (el && b.contains(el)) return { x, y, i: [...document.querySelectorAll('.bal')].indexOf(b) };
        } return null;
      });
      if (hit) { await page.mouse.click(hit.x, hit.y); popped = await page.waitForFunction((i) => document.querySelectorAll('.bal')[i].style.visibility === 'hidden', hit.i, { timeout: 1500 }).then(() => true, () => false); }
      else await page.waitForTimeout(250);
    }
    expect(popped, 'a balloon was popped').toBe(true);
    await page.click('#setBtn'); await expect(page.locator('#st')).toHaveClass(/open/);
    await page.keyboard.press('Escape'); await page.click('#addBtn'); await expect(page.locator('#ed')).toHaveClass(/open/);
    expect(page.errors).toEqual([]);
  });
});

test.describe('layout', () => {
  for (const vp of [{ width: 375, height: 667 }, { width: 390, height: 664 }]) {
    test(`stage buttons never overlap the envelope at ${vp.width}x${vp.height}`, async ({ page }, info) => {
      await page.setViewportSize(vp);
      await boot(page, { data: seeded() });
      await page.click('#list .item');
      const measure = async (label) => {
        await page.waitForTimeout(900);
        const r = await page.evaluate(() => {
          const q = (s) => document.querySelector(s).getBoundingClientRect();
          const env = (document.querySelector('#ehost > *') || document.getElementById('ehost')).getBoundingClientRect();
          const btns = [...document.querySelectorAll('#sact button')].map((b) => b.getBoundingClientRect());
          return { env: { t: env.top, b: env.bottom, l: env.left, r: env.right }, title: q('.stitle').bottom, acts: btns.map((b) => ({ t: b.top, b: b.bottom, h: b.height })), vh: innerHeight, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
        });
        expect(r.acts.length, label).toBeGreaterThan(0);
        for (const a of r.acts) { expect(r.env.b, label + ' envelope overlaps buttons').toBeLessThanOrEqual(a.t + 1); expect(a.b, label + ' button offscreen').toBeLessThanOrEqual(r.vh); expect(a.h).toBeGreaterThanOrEqual(44); }
        expect(r.env.t, label + ' envelope under title').toBeGreaterThanOrEqual(r.title - 1);
        expect(r.sw).toBeLessThanOrEqual(r.cw);
      };
      await measure('closed'); await shot(page, `16-layout-closed-${vp.width}`, info);
      await actionBtn(page, 'Open the envelope').click(); await expect(actionBtn(page, 'Tear up')).toBeVisible({ timeout: 20000 });
      await measure('open'); await shot(page, `17-layout-open-${vp.width}`, info);
      expect(page.errors).toEqual([]);
    });
  }
});

test.describe('data compatibility', () => {
  test('old saves (sigA/sigB images, no push/seals fields) still load and render', async ({ page }, info) => {
    const old = { names: { a: 'Stupid man', b: 'Amazing Jan' }, since: '2022-01-01', me: 'b', code: 'ABCD-EFGH', list: [
      { id: 'old1', created: 1600000000000, text: 'legacy sealed promise', note: 'n', who: 'both', kept: true, sealedAt: 1600000100000, sigA: H.LEGACY_PNG, sigB: H.LEGACY_PNG },
      { id: 'old2', created: 1600000200000, text: 'legacy half-sealed', who: 'a', kept: false, sigA: H.LEGACY_PNG } ] };
    await boot(page, { data: old });
    await expect(page.locator('#list .sealedCard')).toHaveCount(1);
    await expect(page.locator('#list .draftCard img[src^="data:image/png"]')).toHaveCount(1);
    await expect(page.locator('#list .chip.kept')).toBeVisible();
    await expect(page.locator('#today .banner')).toContainText('waiting for your seal'); // me = b, only A sealed old2
    await page.click('#list .sealedCard'); await openEnvelope(page);
    await expect(page.locator('.ltr .lmark img[src^="data:image/png"]')).toHaveCount(2);
    await shot(page, '18-legacy-viewer', info);
    await page.click('#stBack');
    const m = await page.evaluate(() => MP.state);
    expect(m.push).toEqual({}); expect(m.seals).toEqual({ a: 'ARAV', b: 'JAN' }); expect(m.code).toBe('ABCD-EFGH'); expect(m.list[0].sigA).toBeTruthy();
    expect(page.errors).toEqual([]);
  });
});
