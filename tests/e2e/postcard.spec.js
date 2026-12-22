// Postcard PNG (share sheet or download) and the PDF promise book.
const { test, expect } = require('@playwright/test');
const H = require('./helpers');
const { boot, shot, expectClean, actionBtn, openEnvelope, sealedPromise } = H;
const fs = require('fs');
const path = require('path');

const seeded = (list) => ({ v: 2, names: { a: 'Stupid man', b: 'Amazing Jan' }, seals: { a: 'ARAV', b: 'JAN' }, since: '2024-02-14', me: 'a', code: '', list, prefs: { onboarded: true } });
const one = () => seeded([sealedPromise('s1', 'to always share the last bite of dessert, even the cherry on top', { note: 'made on our walk', kept: true })]);
const canShare = (v) => () => { navigator.canShare = () => v; };

test.describe('postcard', () => {
  test('renders a 1200×1800 PNG with real content (paper, ink, wax)', async ({ page }) => {
    await boot(page, { data: one() });
    const r = await page.evaluate(async () => {
      const blob = await MP.postcard.png(MP.state.list[0]);
      const bm = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height;
      const x = c.getContext('2d'); x.drawImage(bm, 0, 0);
      const px = (X, Y) => [...x.getImageData(X, Y, 1, 1).data];
      const colors = new Set(); let dark = 0, n = 0;
      for (let y = 20; y < c.height; y += 37) for (let X = 20; X < c.width; X += 37) { const d = x.getImageData(X, y, 1, 1).data; colors.add(d[0] >> 4 << 8 | d[1] >> 4 << 4 | d[2] >> 4); n++; if (d[0] + d[1] + d[2] < 200) dark++; }
      const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
      return { type: blob.type, w: bm.width, h: bm.height, size: blob.size, sig: [...head], paper: px(150, 700), bg: px(20, 20), colors: colors.size, dark, n, b64: c.toDataURL('image/png').slice(22) };
    });
    expect(r.type).toBe('image/png');
    expect([r.w, r.h]).toEqual([1200, 1800]);
    expect(r.sig).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(r.paper[0]).toBeGreaterThan(230); expect(r.paper[1]).toBeGreaterThan(220); // light paper
    expect(r.bg[0] + r.bg[1] + r.bg[2]).toBeLessThan(150); // dark luxe frame
    expect(r.colors).toBeGreaterThan(20); // text, marks, wax: not a blank card
    expect(r.dark).toBeGreaterThan(10);
    fs.mkdirSync(path.join(__dirname, '..', 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(__dirname, '..', 'screenshots', `stage-postcard-${test.info().project.name}.png`), Buffer.from(r.b64, 'base64'));
    expect(page.errors).toEqual([]);
  });

  test('"Postcard" in the viewer shares a PNG File when the share sheet accepts files', async ({ page }) => {
    await boot(page, { data: one(), extraInit: canShare(true) });
    await page.click('#list .item'); await openEnvelope(page);
    await actionBtn(page, 'Postcard').click();
    await expect.poll(() => page.evaluate(() => window.__shared.length), { timeout: 15000 }).toBe(1);
    const f = await page.evaluate(() => { const d = window.__shared[0], f = d.files && d.files[0]; return { isFile: f instanceof File, n: d.files.length, name: f.name, type: f.type, size: f.size, url: d.url || null }; });
    expect(f).toEqual({ isFile: true, n: 1, name: 'our-promise.png', type: 'image/png', size: expect.any(Number), url: null });
    expect(f.size).toBeGreaterThan(20000);
    await expect(actionBtn(page, 'Postcard')).toBeEnabled();
    await page.click('#stBack'); await expectClean(page);
    expect(page.errors).toEqual([]);
  });

  test('falls back to a download when files cannot be shared', async ({ page }) => {
    await boot(page, { data: one(), extraInit: canShare(false) });
    await page.click('#list .item'); await openEnvelope(page);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), actionBtn(page, 'Postcard').click()]);
    expect(dl.suggestedFilename()).toBe('our-promise.png');
    await expect(page.locator('#toast')).toHaveText('Postcard saved ♥');
    expect(await page.evaluate(() => window.__shared.length)).toBe(0);
    expect(page.errors).toEqual([]);
  });

  test('when the tap permission runs out (NotAllowedError) the next tap shares the ready postcard', async ({ page }) => {
    await boot(page, { data: one(), extraInit: () => { navigator.canShare = () => true; let first = true; navigator.share = async (d) => { if (first) { first = false; throw new DOMException('no gesture', 'NotAllowedError'); } window.__shared.push(d); }; } });
    await page.click('#list .item'); await openEnvelope(page);
    await actionBtn(page, 'Postcard').click();
    await expect(page.locator('#toast')).toContainText('Tap Postcard again', { timeout: 15000 });
    await actionBtn(page, 'Postcard').click();
    await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(1);
    expect(page.errors).toEqual([]);
  });
});

test.describe('PDF promise book', () => {
  const list = () => seeded([
    sealedPromise('s1', 'to always share the last bite', { sealedAt: 1700000100000 }),
    sealedPromise('s2', 'to dance in the kitchen', { sealedAt: 1700000200000, kept: true }),
    sealedPromise('s3', 'to watch every sunset', { sealedAt: 1700000300000 }),
    { id: 'd1', created: 1700000400000, text: 'unsealed draft', note: '', who: 'a', kept: false, mA: H.rA },
  ]);

  test('one page per sealed promise, a valid PDF structure (%PDF-, xref offsets, %%EOF)', async ({ page }) => {
    await boot(page, { data: list() });
    const r = await page.evaluate(async () => {
      const prog = []; const blob = await MP.postcard.book(null, (i, n) => prog.push([i, n]));
      const u = new Uint8Array(await blob.arrayBuffer()); let t = ''; for (let i = 0; i < u.length; i += 0x8000) t += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
      const sx = +/startxref\n(\d+)\n%%EOF\n?$/.exec(t)[1], xr = t.slice(sx, t.indexOf('trailer', sx)).trim().split('\n'), size = +xr[1].split(' ')[1];
      const bad = []; for (let k = 1; k < size; k++) { const off = +xr[2 + k].slice(0, 10); if (!t.startsWith(`${k} 0 obj`, off)) bad.push(k); }
      const imgs = [...t.matchAll(/\/Filter \/DCTDecode \/Length (\d+) >>\nstream\n/g)].map((m) => ({ len: +m[1], soi: t.charCodeAt(m.index + m[0].length) === 0xff && t.charCodeAt(m.index + m[0].length + 1) === 0xd8, end: t.slice(m.index + m[0].length + +m[1], m.index + m[0].length + +m[1] + 10) }));
      return { type: blob.type, head: t.slice(0, 5), tail: t.slice(-6), pages: (t.match(/\/Type \/Page(?!s)/g) || []).length, count: +/\/Count (\d+)/.exec(t)[1], xrefAt: t.startsWith('xref', sx), bad, imgs, prog, size: u.length };
    });
    expect(r.type).toBe('application/pdf');
    expect(r.head).toBe('%PDF-');
    expect(r.tail.trim()).toBe('%%EOF');
    expect(r.pages).toBe(3); expect(r.count).toBe(3);
    expect(r.xrefAt).toBe(true); expect(r.bad).toEqual([]);
    expect(r.imgs).toHaveLength(3);
    for (const im of r.imgs) { expect(im.soi).toBe(true); expect(im.end).toBe('\nendstream'); }
    expect(r.prog).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
    expect(page.errors).toEqual([]);
  });

  test('Settings ▸ Keepsakes: the button makes and downloads our-promise-book.pdf (disabled with nothing sealed)', async ({ page }, info) => {
    await boot(page, { data: list(), extraInit: canShare(false) });
    await page.click('#setBtn');
    await expect(page.locator('#st')).toHaveClass(/open/);
    const btn = page.locator('#pcBook');
    await btn.scrollIntoViewIfNeeded();
    await expect(btn).toHaveText('Download all as a PDF promise book');
    await expect(page.locator('#pcCount')).toContainText('3 sealed promises');
    await page.waitForTimeout(300);
    await shot(page, 'stage-settings-book', info);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), btn.click()]);
    expect(dl.suggestedFilename()).toBe('our-promise-book.pdf');
    const p = await dl.path(); const head = fs.readFileSync(p).subarray(0, 5).toString('latin1');
    expect(head).toBe('%PDF-');
    await expect(page.locator('#pcProg')).toContainText('our-promise-book.pdf');
    const ov = await H.overflowOf(page, '#st'); expect(ov.sw).toBeLessThanOrEqual(ov.cw);
    await page.keyboard.press('Escape'); await expectClean(page);
    // nothing sealed: disabled
    await page.evaluate(() => { MP.state.list = []; });
    await page.click('#setBtn'); await expect(page.locator('#st')).toHaveClass(/open/);
    await expect(btn).toBeDisabled();
    await expect(page.locator('#pcCount')).toContainText('Seal a promise first');
    expect(page.errors).toEqual([]);
  });
});
