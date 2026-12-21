const { test, expect } = require('@playwright/test');
const { boot } = require('./helpers');

test.beforeEach(async ({ page }) => { await boot(page); });

test('letter pack/unpack round-trips, unicode included', async ({ page }) => {
  const r = await page.evaluate(() => {
    const p = { id: 'u1', text: 'tu es ma vie ♥ — 日本語 😘 "quotes" <b>', note: 'n’ote é', who: 'both', created: 1700000000000, mA: { p: 1, s: 2, dx: 3, dy: 4, t: 'ARAV' } };
    const link = MP.linkFor(p), L = MP.readLetter(link);
    return { link, L, p };
  });
  expect(r.link).toMatch(/#letter=[A-Za-z0-9_-]+$/);
  expect(r.L.p).toMatchObject({ id: 'u1', text: r.p.text, note: r.p.note, who: 'both', created: r.p.created, mA: r.p.mA });
  expect(r.L.p.mB).toBeUndefined();
  expect(await page.evaluate(() => MP.readLetter('#letter=!!!'))).toBeNull();
  expect(await page.evaluate(() => MP.readLetter('#letter=' + MP.b64u.enc('{"x":1}')))).toBeNull();
});

test('mergeLetter: new, partial, completed, duplicate', async ({ page }) => {
  const r = await page.evaluate(() => {
    const mk = (A, B, z) => ({ p: { id: 'm1', text: 't', note: '', who: 'both', created: 5, sealedAt: z, kept: false, mA: A, mB: B }, from: 'a', names: { a: 'x', b: 'y' }, seals: { a: 'X', b: 'Y' } });
    const mA = { p: 1, s: 2, dx: 0, dy: 0, t: 'ARAV' }, mB = { p: 3, s: 4, dx: 0, dy: 0, t: 'JAN' };
    const out = {};
    MP.mergeLetter(mk(mA, undefined, undefined)); let p = MP.state.list.find((q) => q.id === 'm1');
    out.partial = { a: !!p.mA, b: !!p.mB, sealed: MP.sealed(p), n: MP.state.list.length };
    MP.mergeLetter(mk(mA, mB, 99)); p = MP.state.list.find((q) => q.id === 'm1');
    out.completed = { b: !!p.mB, sealed: MP.sealed(p), at: p.sealedAt, n: MP.state.list.length };
    MP.mergeLetter(mk(mA, { ...mB, p: 777 }, 5)); p = MP.state.list.find((q) => q.id === 'm1');
    out.duplicate = { n: MP.state.list.length, keepsFirstB: p.mB.p === 3, at: p.sealedAt };
    MP.mergeLetter({ ...mk(mA, mB, 7), p: { ...mk(mA, mB, 7).p, id: 'm2' } });
    out.newSealed = { n: MP.state.list.length, sealed: MP.sealed(MP.state.list.find((q) => q.id === 'm2')) };
    return out;
  });
  expect(r.partial).toEqual({ a: true, b: false, sealed: false, n: 1 });
  expect(r.completed).toEqual({ b: true, sealed: true, at: 99, n: 1 });
  expect(r.duplicate).toEqual({ n: 1, keepsFirstB: true, at: 99 });
  expect(r.newSealed).toEqual({ n: 2, sealed: true });
});

test('mark recipes are deterministic: same seeds give identical pixels, different seeds differ', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = { p: 424242, s: 777, dx: 30, dy: 8, t: 'ARAV' };
    const a = MP.markImage('a', m), b = MP.markImage('a', { ...m }), c = MP.markImage('a', { ...m, p: 424243 });
    const px = (c) => { const x = c.getContext('2d'); return x.getImageData(0, 0, c.width, c.height).data.join(','); };
    const d1 = MP.genPrint([31, 79, 191], 2, 99), d2 = MP.genPrint([31, 79, 191], 2, 99), d3 = MP.genPrint([31, 79, 191], 2, 100);
    return { same: a === b && a.startsWith('data:image/png'), diff: a !== c, print: px(d1.c) === px(d2.c), printDiff: px(d1.c) !== px(d3.c) };
  });
  expect(r).toEqual({ same: true, diff: true, print: true, printDiff: true });
});

test('migration keeps legacy fields and fills in new ones', async ({ page }) => {
  const m = await page.evaluate(() => MP.migrate({ list: [{ id: 'o', text: 'old', sigA: 'data:x', sigB: 'data:y' }, null, { text: 'no id' }], me: 'zzz', since: '2020-01-01', code: 'KEEP' }));
  expect(m.list).toHaveLength(1);
  expect(m.list[0]).toMatchObject({ id: 'o', sigA: 'data:x', sigB: 'data:y', kept: false, who: 'both', note: '' });
  expect(m).toMatchObject({ me: 'a', since: '2020-01-01', code: 'KEEP', push: {}, seals: { a: 'ARAV', b: 'JAN' } });
  expect(await page.evaluate(() => MP.migrate(null).list)).toEqual([]);
  expect(await page.evaluate(() => MP.migrate('garbage').names.a)).toBe('Stupid man');
});
