// Kept moments: note + photo when a promise is marked kept, downscaled on the device, stored in IndexedDB only.
const { test, expect } = require('@playwright/test');
const H = require('./helpers');
const { boot, shot, expectClean, actionBtn, openEnvelope, state, sealedPromise } = H;

const seeded = (list = [sealedPromise('s1', 'to always share the last bite')]) => ({ v: 2, names: { a: 'Stupid man', b: 'Amazing Jan' }, seals: { a: 'ARAV', b: 'JAN' }, since: '2024-02-14', me: 'a', code: '', list, prefs: { onboarded: true } });

/** A JPEG made in the page (w×h). With `orientation`, an EXIF APP1 segment (tag 0x0112) is spliced in after SOI. */
async function makeJpeg(page, w, h, orientation = 0) {
  const b64 = await page.evaluate(async ([w, h]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#ff3d7f'); g.addColorStop(1, '#3d9bff'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.fillStyle = '#fff'; x.fillRect(0, 0, w / 4, h / 4); // a marker in the top-left corner
    const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9)); const u = new Uint8Array(await b.arrayBuffer());
    let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s);
  }, [w, h]);
  let buf = Buffer.from(b64, 'base64');
  if (orientation) {
    const exif = Buffer.from([0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    buf = Buffer.concat([buf.subarray(0, 2), exif, buf.subarray(2)]);
  }
  return buf;
}
const photoSize = (page, id) => page.evaluate(async (id) => { const m = await MP.moments.get(id); if (!m || !m.photo) return null; const b = await createImageBitmap(m.photo); return { w: b.width, h: b.height, type: m.photo.type, bytes: m.photo.size }; }, id);
const idbKeys = (page) => page.evaluate(() => new Promise((res) => { const r = indexedDB.open('mp-photos', 1); r.onupgradeneeded = () => r.result.createObjectStore('photos'); r.onsuccess = () => { const q = r.result.transaction('photos').objectStore('photos').getAllKeys(); q.onsuccess = () => { res(q.result); r.result.close(); }; }; }));

test.describe('kept moments', () => {
  test('mark kept → note + photo, downscaled to 1280 px, shown in the viewer, survives reload, never in a share link', async ({ page }, info) => {
    await boot(page, { data: seeded() });
    await page.click('#list .item'); await openEnvelope(page);
    await actionBtn(page, 'Mark as kept').click();
    await expect(actionBtn(page, '✓ Kept')).toBeVisible();
    await expect(page.locator('#mo')).toHaveClass(/open/);
    await expect(page.locator('#moTitle')).toHaveText('Kept ♥');
    const NOTE = 'on the beach at sunset, finally 🌅';
    await page.fill('#moNote', NOTE);
    await expect(page.locator('#moCount')).toHaveText(`${NOTE.length}/140`);
    await page.locator('#moFile').setInputFiles({ name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page, 3000, 2000) });
    await expect(page.locator('#moImg')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#moDel')).toBeVisible();
    await page.waitForTimeout(300);
    await shot(page, 'stage-moment-sheet', info);
    const ov = await H.overflowOf(page, '#mo'); expect(ov.sw).toBeLessThanOrEqual(ov.cw);
    const fs = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('moNote')).fontSize)); expect(fs).toBeGreaterThanOrEqual(16);
    await page.click('#moSave');
    await expect(page.locator('#mo')).not.toHaveClass(/open/);
    await expect(page.locator('#toast')).toHaveText('Moment kept ♥');
    const card = page.locator('#moCard');
    await expect(card).toBeVisible(); await expect(card).toContainText(NOTE);
    await expect.poll(() => page.evaluate(() => document.querySelector('#moCard img')?.naturalWidth || 0)).toBeGreaterThan(0);
    await shot(page, 'stage-moment-viewer', info);
    // state holds only the note and a flag; the photo is in IndexedDB, downscaled
    const st = await state(page);
    expect(st.list[0].kept).toBe(true);
    expect(st.list[0].moment).toEqual({ note: NOTE, at: expect.any(Number), photo: true });
    const raw = await page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join(''));
    expect(raw).not.toContain('data:image/jpeg'); expect(raw).not.toContain('/9j/');
    const sz = await photoSize(page, 's1');
    expect(sz).toMatchObject({ w: 1280, h: 853, type: 'image/jpeg' });
    expect(sz.bytes).toBeLessThan(400000);
    // the share link carries neither the note nor the photo
    const packed = await page.evaluate(() => { const l = MP.linkFor(MP.state.list[0]); return MP.b64u.dec(l.slice(l.indexOf('#letter=') + 8)); });
    expect(packed).not.toContain('beach'); expect(packed).not.toContain('moment'); expect(packed).not.toContain('photo');
    await page.click('#stBack'); await expectClean(page);
    // survives a reload
    await page.reload(); await page.waitForFunction(() => window.MP);
    await page.click('#list .item'); await openEnvelope(page);
    await expect(card).toContainText(NOTE);
    await expect.poll(() => page.evaluate(() => document.querySelector('#moCard img')?.naturalWidth || 0)).toBeGreaterThan(0);
    // the card opens the sheet with the stored photo; removing the photo keeps the note
    await card.locator('button').click();
    await expect(page.locator('#mo')).toHaveClass(/open/);
    await expect(page.locator('#moTitle')).toHaveText('Your kept moment');
    await expect(page.locator('#moNote')).toHaveValue(NOTE);
    await expect(page.locator('#moImg')).toBeVisible();
    await page.click('#moDel'); await page.click('#moSave');
    await expect(page.locator('#mo')).not.toHaveClass(/open/);
    expect((await state(page)).list[0].moment).toMatchObject({ note: NOTE, photo: false });
    expect(await idbKeys(page)).toEqual([]);
    await page.click('#stBack'); await expectClean(page);
    expect(page.errors).toEqual([]);
  });

  test('EXIF orientation is applied (a rotated phone photo comes out upright)', async ({ page }) => {
    await boot(page, { data: seeded() });
    const buf = await makeJpeg(page, 2000, 1000, 6); // stored landscape, EXIF says rotate 90°
    await page.evaluate(async (b64) => { const u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); await MP.moments.set('s1', { note: '', blob: new Blob([u], { type: 'image/jpeg' }) }); }, buf.toString('base64'));
    expect(await photoSize(page, 's1')).toMatchObject({ w: 640, h: 1280 });
  });

  test('"Not now" keeps no moment; the viewer offers to add one later; small photos are not upscaled', async ({ page }) => {
    await boot(page, { data: seeded() });
    await page.click('#list .item'); await openEnvelope(page);
    await actionBtn(page, 'Mark as kept').click();
    await expect(page.locator('#mo')).toHaveClass(/open/);
    await page.click('#moSkip');
    await expect(page.locator('#mo')).not.toHaveClass(/open/);
    expect((await state(page)).list[0].moment).toBeUndefined();
    await expect(page.locator('#moCard .moAdd')).toBeVisible();
    await page.click('#moCard .moAdd');
    await expect(page.locator('#mo')).toHaveClass(/open/);
    await page.locator('#moFile').setInputFiles({ name: 'small.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page, 400, 300) });
    await expect(page.locator('#moImg')).toBeVisible({ timeout: 10000 });
    await page.click('#moSave');
    await expect(page.locator('#moCard img')).toHaveCount(1);
    expect(await photoSize(page, 's1')).toMatchObject({ w: 400, h: 300 });
    // un-keeping hides the card (the moment itself is kept)
    await actionBtn(page, '✓ Kept').click();
    await expect(page.locator('#moCard')).toBeHidden();
    expect((await state(page)).list[0].moment.photo).toBe(true);
    await page.click('#stBack'); await expectClean(page);
    expect(page.errors).toEqual([]);
  });

  test('a final tear-up removes the photo; undo keeps it', async ({ page }) => {
    await boot(page, { data: seeded([sealedPromise('s1', 'one'), sealedPromise('s2', 'two')]) });
    const b64 = (await makeJpeg(page, 600, 400)).toString('base64');
    await page.evaluate(async (b64) => { const u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); for (const id of ['s1', 's2']) await MP.moments.set(id, { note: 'n ' + id, blob: new Blob([u], { type: 'image/jpeg' }) }); }, b64);
    expect((await idbKeys(page)).sort()).toEqual(['s1', 's2']);
    await page.evaluate(() => { MP.stage.undoMs = 400; MP.stage.tearUp('s1'); });
    await page.click('#undoBtn');
    await page.waitForTimeout(700);
    expect((await idbKeys(page)).sort()).toEqual(['s1', 's2']);
    await page.evaluate(() => MP.stage.tearUp('s1'));
    await expect.poll(() => idbKeys(page)).toEqual(['s2']);
    expect((await state(page)).list.map((p) => p.id)).toEqual(['s2']);
    expect(await page.evaluate(() => MP.moments.get('s1'))).toBeNull();
    expect(page.errors).toEqual([]);
  });

  test('exportAll / importAll round trip (what backup and restore use)', async ({ page }) => {
    await boot(page, { data: seeded([sealedPromise('s1', 'one'), sealedPromise('s2', 'two')]) });
    const b64 = (await makeJpeg(page, 1600, 1200)).toString('base64');
    await page.evaluate(async (b64) => { const u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); await MP.moments.set('s1', { note: 'first', blob: new Blob([u], { type: 'image/jpeg' }) }); }, b64);
    const before = await photoSize(page, 's1');
    const out = await page.evaluate(() => MP.moments.exportAll());
    expect(Object.keys(out)).toEqual(['s1']);
    expect(out.s1).toMatch(/^data:image\/jpeg;base64,/);
    // a fresh phone: wipe the photo, then import
    await page.evaluate(() => MP.moments.remove('s1'));
    expect(await idbKeys(page)).toEqual([]);
    expect((await state(page)).list[0].moment).toBeUndefined();
    const n = await page.evaluate((o) => MP.moments.importAll({ ...o, nope: 'javascript:alert(1)', s9: 'data:text/html;base64,PGI+' }), out);
    expect(n).toBe(1);
    expect(await photoSize(page, 's1')).toEqual(before);
    expect((await state(page)).list[0].moment).toMatchObject({ photo: true });
    expect(page.errors).toEqual([]);
  });
});
