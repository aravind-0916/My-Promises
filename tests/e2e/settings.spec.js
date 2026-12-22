const { test, expect } = require('@playwright/test');
const H = require('./helpers');
const { boot, shot, expectClean, state, sealedPromise } = H;

const seeded = (extra = {}) => ({ names: { a: 'Stupid man', b: 'Amazing Jan' }, seals: { a: 'ARAV', b: 'JAN' }, since: '2024-02-14', me: 'a', code: '', list: [sealedPromise('s1', 'to always share the last bite')], ...extra });
async function openSt(page) {
  await page.click('#setBtn');
  await expect(page.locator('#st')).toHaveClass(/open/);
  await page.waitForFunction(() => { const t = getComputedStyle(document.getElementById('st')).transform; return t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)'; });
}
const thumbHTML = (page) => page.evaluate(() => document.querySelector('#list .thumb')?.innerHTML.replace(/\b(id|href|fill|filter|clip-path|mask)="[^"]*"/g, '').replace(/url\(#[^)]*\)/g, ''));

test.describe('settings', () => {
  test('wax colour + monogram: live preview, saved to prefs, home thumbnails use them', async ({ page }, info) => {
    await boot(page, { data: seeded() });
    const before = await thumbHTML(page);
    await openSt(page);
    await expect(page.locator('#st input[name=wax][value=crimson]')).toBeChecked();
    await expect(page.locator('#monoA')).toHaveValue('A');
    await expect(page.locator('#monoB')).toHaveValue('J');
    await expect(page.locator('#waxPrev > *')).toHaveCount(1);
    // every swatch is a labelled radio
    for (const n of ['Crimson', 'Rose gold', 'Navy', 'Emerald']) await expect(page.getByRole('radio', { name: n })).toHaveCount(1);
    await page.locator('#waxSw label', { hasText: 'Navy' }).click();
    await expect(page.getByRole('radio', { name: 'Navy' })).toBeChecked();
    await expect(page.locator('#waxPrev')).toHaveAttribute('data-wax', 'navy');
    await page.locator('#monoA').scrollIntoViewIfNeeded();
    await page.fill('#monoA', 'q!');
    await expect(page.locator('#monoA')).toHaveValue('Q'); // letters and digits only, upper case
    await page.fill('#monoA', 'xy');
    await expect(page.locator('#monoA')).toHaveValue('XY');
    await page.fill('#monoB', 'k');
    await expect(page.locator('#waxPrev')).toHaveAttribute('aria-label', /Navy wax, monogram XY and K/);
    await expect(page.locator('#waxPrev')).toContainText('XY');
    await page.locator('#waxPrev').scrollIntoViewIfNeeded();
    await shot(page, 'settings-wax', info);
    await page.locator('#st button[type=submit]').click();
    await expectClean(page);
    const st = await state(page);
    expect(st.prefs.wax).toBe('navy');
    expect(st.prefs.monogram).toBe('XY ♥ K');
    expect(await page.evaluate(() => [MP.wax(), monogram()])).toEqual(['navy', 'XY ♥ K']);
    // the home envelope thumbnails are drawn with the new monogram and wax
    await expect(page.locator('#list .thumb')).toContainText('XY');
    expect(await thumbHTML(page), 'home thumbnail changed').not.toBe(before);
    // back to the seal initials = no custom monogram (it follows the seal names again)
    await openSt(page);
    await expect(page.locator('#monoA')).toHaveValue('XY');
    await page.fill('#monoA', 'a'); await page.fill('#monoB', 'j');
    await page.locator('#waxSw label', { hasText: 'Emerald' }).click();
    await page.locator('#st button[type=submit]').click();
    expect((await state(page)).prefs).toMatchObject({ monogram: '', wax: 'emerald' });
    // while not customised, the monogram follows the seal names as you type
    await openSt(page);
    await page.fill('#sa', 'Romeo'); await page.fill('#sb', 'Juliet');
    await expect(page.locator('#monoA')).toHaveValue('R');
    await expect(page.locator('#monoB')).toHaveValue('J');
    await page.locator('#st button[type=submit]').click();
    expect((await state(page)).prefs.monogram).toBe('');
    expect(await page.evaluate(() => monogram())).toBe('R ♥ J');
    expect(page.errors).toEqual([]);
  });

  test('focus: lands in the sheet, Tab is trapped, focus returns to the opener', async ({ page }) => {
    await boot(page, { data: seeded() });
    await page.focus('#setBtn');
    await page.keyboard.press('Enter');
    await expect(page.locator('#st')).toHaveClass(/open/);
    expect(await page.evaluate(() => ['na', 'stTitle'].includes(document.activeElement.id))).toBe(true);
    const seen = new Set();
    for (let i = 0; i < 45; i++) {
      await page.keyboard.press('Tab');
      const r = await page.evaluate(() => ({ inside: !!document.activeElement.closest('#st'), id: document.activeElement.id || document.activeElement.textContent.trim().slice(0, 20) }));
      expect(r.inside, 'tab ' + i + ' ' + r.id).toBe(true);
      seen.add(r.id);
    }
    for (const id of ['na', 'nb', 'sa', 'sb', 'since', 'monoA', 'monoB', 'bkBtn', 'rsIn', 'obAgain']) expect(seen.has(id), id + ' reachable by Tab').toBe(true);
    for (let i = 0; i < 5; i++) { await page.keyboard.press('Shift+Tab'); expect(await page.evaluate(() => !!document.activeElement.closest('#st'))).toBe(true); }
    await page.keyboard.press('Escape');
    await expectClean(page);
    await expect.poll(() => page.evaluate(() => document.activeElement.id)).toBe('setBtn');
    // opened by tapping a name: focus returns there
    await page.click('#nB'); await expect(page.locator('#st')).toHaveClass(/open/);
    await page.click('#st [data-close]');
    await expect.poll(() => page.evaluate(() => document.activeElement.id)).toBe('nB');
    expect(page.errors).toEqual([]);
  });

  test('every control has a name for VoiceOver; the restore button is keyboard reachable', async ({ page }) => {
    await boot(page, { data: seeded() });
    await openSt(page);
    const unnamed = await page.evaluate(() => [...document.querySelectorAll('#st button, #st input, #st select, #st textarea')].filter((el) => !el.closest('[aria-hidden=true]') && el.type !== 'hidden').filter((el) => {
      const by = el.getAttribute('aria-labelledby'); const t = (s) => (s || '').trim();
      return !(t(el.getAttribute('aria-label')) || (by && t(by.split(' ').map((i) => document.getElementById(i)?.textContent).join(' '))) || t([...(el.labels || [])].map((l) => l.textContent).join(' ')) || t(el.textContent) || t(el.placeholder) || t(el.title));
    }).map((el) => el.outerHTML.slice(0, 80)));
    expect(unnamed).toEqual([]);
    expect(await page.evaluate(() => document.getElementById('rsIn').tabIndex)).toBeGreaterThanOrEqual(0);
    expect(await page.evaluate(() => document.getElementById('rsIn').hidden)).toBe(false);
    expect(page.errors).toEqual([]);
  });

  for (const vp of [{ width: 375, height: 667 }, { width: 390, height: 844 }]) {
    test(`no horizontal overflow at ${vp.width}×${vp.height} (date input included)`, async ({ page }, info) => {
      await page.setViewportSize(vp);
      await boot(page, { data: seeded() });
      await openSt(page);
      await page.fill('#since', '2023-12-28');
      const check = async (label) => {
        for (const sel of ['html', 'body', '#st']) { const o = await H.overflowOf(page, sel); expect(o.sw, `${label} ${sel}`).toBeLessThanOrEqual(o.cw); }
        const r = await page.evaluate(() => { const s = document.getElementById('st').getBoundingClientRect(), d = document.getElementById('since').getBoundingClientRect(); return { dr: d.right, sr: s.right, dl: d.left, sl: s.left }; });
        expect(r.dr, label + ' date input right edge').toBeLessThanOrEqual(r.sr + 0.5); expect(r.dl).toBeGreaterThanOrEqual(r.sl - 0.5);
      };
      await check('top');
      await shot(page, `settings-top-${vp.width}`, info);
      await page.locator('#waxPrev').scrollIntoViewIfNeeded(); await check('wax');
      await shot(page, `settings-wax-${vp.width}`, info);
      await page.locator('#obAgain').scrollIntoViewIfNeeded(); await check('bottom');
      await shot(page, `settings-bottom-${vp.width}`, info);
      // tap targets: every visible control of ours is at least 44px tall
      const small = await page.evaluate(() => [...document.querySelectorAll('#st .sw, #st .rsLab, #st #bkBtn, #st #obAgain, #st button[type=submit], #monoA, #monoB, #since, #meSeg button')].filter((e) => e.getBoundingClientRect().height < 42).map((e) => e.id || e.className));
      expect(small).toEqual([]);
      expect(page.errors).toEqual([]);
    });
  }

  test('settings:open fires once per open (double taps included) after the fields are filled', async ({ page }) => {
    await boot(page, { data: seeded() });
    await page.evaluate(() => { window.__so = []; MP.on('settings:open', () => window.__so.push(document.getElementById('na').value)); });
    await page.dblclick('#setBtn');
    await expect(page.locator('#st')).toHaveClass(/open/);
    expect(await page.evaluate(() => window.__so)).toEqual(['Stupid man']);
    // a second open request while it is open neither refires nor refills what you typed
    await page.fill('#na', 'typing…');
    await page.evaluate(() => document.getElementById('setBtn').click());
    expect(await page.evaluate(() => window.__so.length)).toBe(1);
    await expect(page.locator('#na')).toHaveValue('typing…');
    await page.keyboard.press('Escape');
    await expectClean(page);
    await page.click('#nA');
    await expect(page.locator('#st')).toHaveClass(/open/);
    expect(await page.evaluate(() => window.__so)).toEqual(['Stupid man', 'Stupid man']);
    // modules can append their own section into #stMount
    await page.evaluate(() => { const s = document.createElement('section'); s.className = 'st-sec'; s.id = 'xsec'; s.innerHTML = '<h3 class="lab">Extra</h3><p>hi</p>'; document.getElementById('stMount').appendChild(s); });
    const gap = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('xsec')).marginTop));
    expect(gap).toBeGreaterThanOrEqual(16);
    expect(page.errors).toEqual([]);
  });
});
