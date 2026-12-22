const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const FIXTURE = '/tests/e2e/fixtures/features.html';
const has = (cmd) => { try { execFileSync('which', [cmd], { stdio: 'ignore' }); return true; } catch (e) { return false; } };

test.beforeEach(async ({ page }) => {
  page.errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text() + m.location().url)) page.errors.push(m.text()); });
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(FIXTURE);
  await page.waitForFunction(() => window.Features);
});
test.afterEach(async ({ page }) => { expect(page.errors).toEqual([]); });

/** A real PNG of the given size, as an upload payload. */
async function png(page, w, h) {
  const b64 = await page.evaluate(([w, h]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, w, h); x.fillStyle = '#3c3'; x.fillRect(0, 0, w / 2, h / 2);
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h]);
  return { name: 'us.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') };
}

const addPromise = (page, id, extra) => page.evaluate(([id, extra]) => { MP.state.list.push(sample(id, extra)); MP.render(); }, [id, extra || {}]);
const view = (page, id) => page.evaluate((id) => {
  document.getElementById('stage').style.display = 'block';
  MP.emit('view', { promise: MP.state.list.find((p) => p.id === id), extra: document.getElementById('extra') });
}, id);
const openSettings = (page) => page.evaluate(() => { const s = document.getElementById('st'); MP.openOverlay(s); MP.emit('settings', { sheet: s }); });

function checkPdf(buf) {
  const s = buf.toString('latin1');
  expect(s.startsWith('%PDF-1.4\n')).toBe(true);
  expect(s.endsWith('%%EOF\n')).toBe(true);
  const xref = +/startxref\n(\d+)\n%%EOF\n$/.exec(s)[1];
  expect(s.slice(xref, xref + 5)).toBe('xref\n');
  const size = +/^xref\n0 (\d+)\n/.exec(s.slice(xref))[1];
  const entries = s.slice(xref).split('\n').slice(2, 2 + size);
  entries.forEach((e) => expect(e.length).toBe(19)); // 20 bytes with the newline
  entries.slice(1).forEach((e, i) => expect(s.slice(+e.slice(0, 10)).startsWith(`${i + 1} 0 obj\n`)).toBe(true));
  // every declared stream length lands exactly on endstream
  const re = /\/Length (\d+) >>\nstream\n/g;
  let m;
  while ((m = re.exec(s))) expect(s.slice(re.lastIndex + +m[1], re.lastIndex + +m[1] + 10)).toBe('\nendstream');
  return { pages: +/\/Type \/Pages \/Count (\d+)/.exec(s)[1], images: (s.match(/\/DCTDecode/g) || []).length };
}

test('postcard: pre-rendered when the view opens, shared as a 1500x2100 PNG inside the tap', async ({ page }) => {
  await page.evaluate(() => {
    window.__shared = [];
    navigator.canShare = () => true;
    navigator.share = async (d) => { window.__shared.push(d); };
  });
  await addPromise(page, 'p1', { note: 'made on our evening walk' });
  await view(page, 'p1');
  const b = page.getByRole('button', { name: 'Save postcard picture' });
  await expect(b).toHaveText('Save postcard');
  await b.click();
  const info = await page.evaluate(async () => {
    const f = window.__shared[0].files[0], bmp = await createImageBitmap(f);
    return { type: f.type, name: f.name, w: bmp.width, h: bmp.height, size: f.size };
  });
  expect(info).toMatchObject({ type: 'image/png', w: 1500, h: 2100 });
  expect(info.name).toBe('our-promise-2025-01-06.png');
  expect(info.size).toBeGreaterThan(30000);
});

test('postcard falls back to a download, and legacy image signatures work', async ({ page }, info) => {
  await page.evaluate(() => { navigator.canShare = () => false; });
  const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await addPromise(page, 'old', { mA: undefined, mB: undefined, sigA: px, sigB: px });
  await view(page, 'old');
  await expect(page.locator('.ft-postcard')).toHaveText('Save postcard');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.ft-postcard').click()]);
  expect(dl.suggestedFilename()).toMatch(/\.png$/);
  fs.copyFileSync(await dl.path(), info.outputPath('postcard.png'));
});

test('buildPdf writes a structurally correct file that real PDF tools parse', async ({ page }) => {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 100; c.height = 140;
    const x = c.getContext('2d'); x.fillStyle = '#804040'; x.fillRect(0, 0, 100, 140);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    const jpeg = new Uint8Array(await blob.arrayBuffer());
    const pdf = new Uint8Array(await Features.buildPdf([{ jpeg, w: 100, h: 140 }, { jpeg, w: 100, h: 140 }]).arrayBuffer());
    let s = ''; for (const b of pdf) s += String.fromCharCode(b);
    return btoa(s);
  });
  const buf = Buffer.from(b64, 'base64');
  expect(checkPdf(buf)).toEqual({ pages: 2, images: 2 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-'));
  const file = path.join(dir, 'a.pdf');
  fs.writeFileSync(file, buf);
  if (has('pdfinfo')) expect(execFileSync('pdfinfo', [file]).toString()).toMatch(/Pages:\s+2[\s\S]*Page size:\s+360 x 504 pts/);
  if (has('gs')) expect(execFileSync('gs', ['-o', path.join(dir, 'p%d.png'), '-sDEVICE=png16m', '-r36', '-dPDFSTOPONERROR', file]).toString()).not.toMatch(/error|warning/i);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('promise book: cover plus one page per sealed promise, two taps (make, then save)', async ({ page }, info) => {
  await page.evaluate(() => { navigator.canShare = () => false; });
  await addPromise(page, 'a', { note: 'a note' });
  await addPromise(page, 'b', { kept: true, keptAt: Date.UTC(2025, 2, 1), keptNote: 'We shared the tiramisu in Pondicherry', keptPhoto: true, sealedAt: Date.UTC(2025, 1, 1) });
  await addPromise(page, 'draft', { mB: undefined, sealedAt: undefined });
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 400; c.height = 300;
    const x = c.getContext('2d'); x.fillStyle = '#47a'; x.fillRect(0, 0, 400, 300);
    await Store.set('photo:b', c.toDataURL('image/jpeg'));
  });
  await openSettings(page);
  await page.getByRole('button', { name: 'Download all as a PDF promise book' }).click();
  const save = page.getByRole('button', { name: 'Save your promise book (3 pages)' });
  await expect(save).toBeEnabled({ timeout: 30000 });
  const [dl] = await Promise.all([page.waitForEvent('download'), save.click()]);
  expect(dl.suggestedFilename()).toMatch(/^my-promise-book-\d{4}-\d\d-\d\d\.pdf$/);
  const file = info.outputPath('book.pdf');
  await dl.saveAs(file);
  expect(checkPdf(fs.readFileSync(file))).toEqual({ pages: 3, images: 3 });
  if (has('pdfinfo')) expect(execFileSync('pdfinfo', [file]).toString()).toMatch(/Pages:\s+3/);
  if (has('pdftoppm')) execFileSync('pdftoppm', ['-r', '110', '-png', file, info.outputPath('page')]);
});

test('promise book with nothing sealed only explains', async ({ page }) => {
  await openSettings(page);
  await page.locator('#ftBook').click();
  await expect.poll(() => page.evaluate(() => __calls.toast.join())).toContain('Seal a promise first');
  await expect(page.locator('#ftBook')).toHaveText('Download all as a PDF promise book');
});

test('kept moment: sheet on "kept", photo downscaled into Store, shown on view, editable and removable', async ({ page }) => {
  await addPromise(page, 'p1');
  await view(page, 'p1');
  await page.evaluate(() => { const p = MP.state.list[0]; p.kept = true; MP.emit('kept', { promise: p, kept: true }); });
  const sheet = page.locator('#ftKept');
  await expect(sheet).toHaveClass(/open/);
  await page.locator('#ftNote').fill('We did it <b>together</b>');
  await page.locator('#ftPhoto').setInputFiles(await png(page, 3000, 2000));
  await expect(sheet.locator('.ft-preview')).toBeVisible();
  await page.locator('#ftSave').click();
  await expect(sheet).not.toHaveClass(/open/);
  const saved = await page.evaluate(async () => {
    const p = MP.state.list[0], url = await Store.get('photo:p1'), img = new Image();
    img.src = url; await img.decode();
    return { note: p.keptNote, photo: p.keptPhoto, at: typeof p.keptAt, head: url.slice(0, 23), w: img.width, h: img.height, inState: JSON.stringify(MP.state).includes('data:image') };
  });
  expect(saved).toEqual({ note: 'We did it <b>together</b>', photo: true, at: 'number', head: 'data:image/jpeg;base64,', w: 1280, h: 853, inState: false });
  await expect(page.locator('#extra .ft-kept p')).toHaveText('We did it <b>together</b>');
  await expect(page.locator('#extra .ft-kept img')).toBeVisible();

  await page.getByRole('button', { name: 'Edit kept moment' }).click();
  await expect(page.locator('#ftNote')).toHaveValue('We did it <b>together</b>');
  await page.locator('#ftRemove').click();
  await page.locator('#ftNote').fill('');
  await page.locator('#ftSave').click();
  await expect(sheet).not.toHaveClass(/open/);
  expect(await page.evaluate(async () => [MP.state.list[0].keptNote, MP.state.list[0].keptPhoto, await Store.get('photo:p1') || null])).toEqual([undefined, undefined, null]);
  await expect(page.locator('#extra .ft-kept')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add a note or photo' })).toBeVisible();
});

test('unmarking kept hides the moment and does not open the sheet', async ({ page }) => {
  await addPromise(page, 'p1', { kept: true, keptNote: 'x', keptAt: 5 });
  await view(page, 'p1');
  await expect(page.locator('.ft-kept')).toBeVisible();
  await page.evaluate(() => { const p = MP.state.list[0]; p.kept = false; MP.emit('kept', { promise: p, kept: false }); });
  await expect(page.locator('.ft-kept')).toHaveCount(0);
  expect(await page.evaluate(() => [MP.state.list[0].keptAt, MP.state.list[0].keptNote, MP.stack()])).toEqual([undefined, 'x', []]);
});

test('backup carries photos and restore brings them back, ignoring bad entries', async ({ page }) => {
  await addPromise(page, 'p1', { kept: true, keptPhoto: true, keptNote: 'hi', keptAt: 7 });
  const result = await page.evaluate(async () => {
    const url = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    await Store.set('photo:p1', url);
    const data = JSON.parse(JSON.stringify(MP.state)), pending = [];
    MP.emit('backup', { data, pending });
    await Promise.all(pending);
    const file = JSON.parse(JSON.stringify(data));
    // a fresh phone: the app restored the promise without its kept fields
    await Store.del('photo:p1');
    const p = MP.state.list[0];
    p.kept = false; delete p.keptPhoto; delete p.keptNote; delete p.keptAt;
    file.photos.ghost = url;
    file.photos.__proto__x = 'javascript:alert(1)';
    MP.emit('restored', { data: file });
    await new Promise((r) => setTimeout(r, 300));
    return { inBackup: Object.keys(data.photos), photo: await Store.get('photo:p1'), ghost: await Store.get('photo:ghost') || null, p: [p.kept, p.keptPhoto, p.keptNote, p.keptAt] };
  });
  expect(result).toEqual({ inBackup: ['p1'], photo: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', ghost: null, p: [true, true, 'hi', 7] });
});

test('a backup without photos gets no photos key; restoring an old backup is harmless', async ({ page }) => {
  await addPromise(page, 'p1');
  const data = await page.evaluate(async () => {
    const data = JSON.parse(JSON.stringify(MP.state)), pending = [];
    MP.emit('backup', { data, pending });
    await Promise.all(pending);
    MP.emit('restored', { data: { list: [{ id: 'p1', text: 'old' }] } });
    return data;
  });
  expect(data.photos).toBeUndefined();
});

test('orphaned photos are pruned, but never when the book is empty', async ({ page }) => {
  const r = await page.evaluate(async () => {
    await Store.set('photo:gone', 'data:image/jpeg;base64,AAAA');
    const emptyRun = await Features.prune();
    MP.state.list.push(sample('p1'));
    await Store.set('photo:p1', 'data:image/jpeg;base64,AAAA');
    await Store.set('photo:torn', 'data:image/jpeg;base64,AAAA');
    MP.state.trash = { p: sample('torn'), i: 0 }; // still behind the Undo toast
    const run = await Features.prune();
    return { emptyRun, run, keys: await Store.keys('photo:') };
  });
  expect(r).toEqual({ emptyRun: 0, run: 1, keys: ['photo:p1', 'photo:torn'] });
});

test('memories: grouped by month, newest first, tap opens the envelope', async ({ page }) => {
  await addPromise(page, 'jan', { text: 'January one' });
  await addPromise(page, 'mar', { text: 'March one', sealedAt: Date.UTC(2025, 2, 10, 12) });
  await addPromise(page, 'kept', { text: 'Kept in May', kept: true, keptAt: Date.UTC(2025, 4, 2, 12) });
  await addPromise(page, 'draft', { text: 'unsealed', mB: undefined });
  await page.getByRole('button', { name: 'Memories' }).click();
  const sheet = page.locator('#ftMem');
  await expect(sheet).toHaveClass(/open/);
  await expect(sheet.locator('.ft-month')).toHaveCount(3);
  expect(await sheet.locator('.mtext').allTextContents()).toEqual(['Kept in May', 'March one', 'January one']);
  await expect(sheet.locator('.mmeta').first()).toContainText('Kept');
  expect(await page.evaluate(() => __thumbs.map((t) => [t.fast, t.wax, t.kept]))).toContainEqual([true, 'crimson', true]);
  await sheet.locator('[data-mem="mar"]').click();
  expect(await page.evaluate(() => [__calls.viewed, MP.stack()])).toEqual([['mar'], ['ftMem']]);
  await expect(page.locator('#memBtn')).toHaveCount(1);
});

test('memories stays light with 400 promises', async ({ page }) => {
  await page.evaluate(() => {
    for (let i = 0; i < 400; i++) MP.state.list.push(sample('n' + i, { sealedAt: Date.UTC(2020, 0, 1) + i * 5 * 864e5 }));
    MP.render();
  });
  const ms = await page.evaluate(() => { const t = performance.now(); Features.openMemories(); document.getElementById('ftMem').scrollHeight; return performance.now() - t; });
  await expect(page.locator('#ftMem .mrow')).toHaveCount(400);
  expect(ms).toBeLessThan(250);
  expect(await page.evaluate(() => __thumbs.length)).toBeLessThan(60); // the rest are made as they scroll into view
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('wax colour and monogram apply at once, limited to five letters', async ({ page }) => {
  await openSettings(page);
  await openSettings(page); // reopening must not duplicate the controls
  await expect(page.locator('.ft-style')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Crimson wax' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Navy wax' }).click();
  await expect(page.getByRole('button', { name: 'Navy wax' })).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#ftMono').fill('A♥JXYZQ');
  await expect.poll(() => page.evaluate(() => MP.state.style)).toEqual({ wax: 'navy', mono: 'A♥JXY' });
  expect(await page.evaluate(() => [__calls.save > 1, __calls.render > 1])).toEqual([true, true]);
  expect(await page.locator('#ftMono').evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
});

test('photo splash: choose, preview, remove', async ({ page }) => {
  await openSettings(page);
  await expect(page.locator('#ftSplashPreview')).toBeHidden();
  await page.locator('#ftSplashFile').setInputFiles(await png(page, 20, 20));
  await expect(page.locator('#ftSplashPreview')).toBeVisible();
  await page.locator('#ftSplashPreview').click();
  expect(await page.evaluate(() => [!!__splash.art, __splash.previews])).toEqual([true, 2]);
  await page.locator('#ftSplashClear').click();
  await expect(page.locator('#ftSplashPreview')).toBeHidden();
  expect(await page.evaluate(() => __splash.art)).toBeNull();
});

/* App-level checks against the build contract. They skip (visibly) until index.html loads js/features.js. */
test.describe('in the app', () => {
  const { boot, sealedPromise } = require('./helpers');
  const data = { names: { a: 'Stupid man', b: 'Amazing Jan' }, seals: { a: 'ARAV', b: 'JAN' }, me: 'a', list: [sealedPromise('s1', 'to share dessert')] };

  test.beforeEach(async ({ page }) => {
    await boot(page, { data });
    test.skip(!(await page.evaluate(() => !!window.Features)), 'features.js is not wired into index.html yet');
  });

  test('view offers the postcard; mark as kept, add a note, and the backup keeps the photo', async ({ page }) => {
    await page.locator('[data-open="s1"]').click();
    await page.getByRole('button', { name: 'Open the envelope' }).click();
    await expect(page.locator('.ft-postcard')).toHaveText('Save postcard', { timeout: 20000 });
    await page.getByRole('button', { name: /Mark as kept/ }).click();
    await expect(page.locator('#ftKept')).toHaveClass(/open/);
    await page.locator('#ftNote').fill('done on Sunday');
    await page.locator('#ftSave').click();
    await expect(page.locator('#ftKept')).not.toHaveClass(/open/);
    await expect(page.locator('.ft-kept p')).toHaveText('done on Sunday');
    await page.evaluate(() => Store.set('photo:s1', 'data:image/jpeg;base64,AAAA').then(() => { MP.state.list[0].keptPhoto = true; MP.save(); }));
    await page.locator('#stBack').click();
    await page.locator('#setBtn').click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#bkBtn').click()]);
    const file = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    expect(file.photos).toEqual({ s1: 'data:image/jpeg;base64,AAAA' });
    expect(file.list[0].keptNote).toBe('done on Sunday');
    expect(await page.evaluate(() => MP.linkFor(MP.state.list[0]))).not.toContain(Buffer.from('done on Sunday').toString('base64').slice(0, 12));
    expect(page.errors).toEqual([]);
  });

  test('memories and settings: timeline opens the envelope, wax and letters are saved', async ({ page }) => {
    await page.getByRole('button', { name: 'Memories' }).click();
    await page.locator('#ftMem [data-mem="s1"]').click();
    await expect(page.locator('#stage')).toBeVisible();
    await page.locator('#stBack').click();
    await expect(page.locator('#ftMem')).toHaveClass(/open/);
    await page.keyboard.press('Escape');
    await page.locator('#setBtn').click();
    await page.getByRole('button', { name: 'Emerald wax' }).click();
    await page.locator('#ftMono').fill('AJ');
    await expect.poll(() => page.evaluate(() => [MP.state.style.wax, MP.state.style.mono, MP.monogram()])).toEqual(['emerald', 'AJ', 'AJ']);
    await expect(page.locator('#ftBook')).toBeVisible();
    expect(page.errors).toEqual([]);
  });
});
