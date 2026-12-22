/* art.js: seeded thumbprints and seals (window.Art).
   One source for both sides: the page loads it as a classic script, art-worker.js importScripts() it.
   The pixel maths is a faithful copy of the original app.js: saved promises must look the same for ever. */
(function (g) {
  'use strict';
  const inPage = typeof document !== 'undefined';
  const INK = { a: [31, 79, 191], b: [214, 36, 94] };
  const rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
  const newCanvas = (w, h) => {
    if (inPage) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
    return new OffscreenCanvas(w, h);
  };

  /* ---------- thumbprint: orientation field (Sherlock-Monro) + iterative oriented Gabor filtering of noise ---------- */
  let kernels = null;
  function fpKernels() {
    if (kernels) return kernels;
    const K = 4, nA = 16, per = 5, f = 1 / per, sig = per * .55, ks = [];
    for (let i = 0; i < nA; i++) {
      const a = i * Math.PI / nA, sa = Math.sin(a), ca = Math.cos(a), k = new Float32Array(81); let m = 0, s = 0;
      for (let dy = -K; dy <= K; dy++) for (let dx = -K; dx <= K; dx++) { const xp = -dx * sa + dy * ca, v = Math.exp(-(dx * dx + dy * dy) / (2 * sig * sig)) * Math.cos(2 * Math.PI * f * xp); k[(dy + K) * 9 + dx + K] = v; m += v; }
      m /= 81; for (let j = 0; j < 81; j++) { k[j] -= m; s += Math.abs(k[j]); } for (let j = 0; j < 81; j++) k[j] /= s; ks.push(k);
    }
    return (kernels = ks);
  }
  function fpInit(seed) {
    const W = 104, H = 132, R = rng(seed), F = new Float32Array(W * H), T = new Uint8Array(W * H), hw = W / 2, hh = H / 2;
    const t = R(), jx = () => (R() - .5) * .12, jy = () => (R() - .5) * .12; let cores = [], deltas = [], arch = false;
    if (t < .36) { cores = [[.02 + jx(), -.02 + jy()]]; deltas = [[-.6 + jx(), .62 + jy()]]; }
    else if (t < .66) { cores = [[-.02 + jx(), -.02 + jy()]]; deltas = [[.6 + jx(), .62 + jy()]]; }
    else if (t < .9) { const c = .05 + R() * .05; cores = [[-c + jx() * .4, -.06 + jy() * .5], [c + jx() * .4, .05 + jy() * .5]]; deltas = [[-.64 + jx(), .62 + jy()], [.64 + jx(), .6 + jy()]]; }
    else if (t < .96) { cores = [[0, .05]]; deltas = [[0, .45]]; } else arch = true;
    const rot = (R() - .5) * .35;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const X = x - hw, Y = y - hh; let th = 0;
      if (arch) th = -Math.atan(1.0 * (X / hw) * Math.exp(-Math.pow(Y / hh + .1, 2) * 1.6));
      else { for (const [a, b] of cores) th += Math.atan2(Y - b * hw, X - a * hw); for (const [a, b] of deltas) th -= Math.atan2(Y - b * hw, X - a * hw); th /= 2; }
      th += rot; const q = Math.round(((th % Math.PI) + Math.PI) % Math.PI / Math.PI * 16) % 16; T[y * W + x] = q; F[y * W + x] = R() * 2 - 1;
    }
    return { seed, W, H, F, T, G: new Float32Array(W * H), it: 0 };
  }
  function fpStep(s) {
    const { W, H, F, T, G } = s, KS = fpKernels();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = KS[T[y * W + x]]; let acc = 0, j = 0;
      for (let dy = -4; dy <= 4; dy++) {
        let yy = y + dy; yy = yy < 0 ? -yy : yy >= H ? 2 * H - yy - 2 : yy; const row = yy * W;
        for (let dx = -4; dx <= 4; dx++, j++) { let xx = x + dx; xx = xx < 0 ? -xx : xx >= W ? 2 * W - xx - 2 : xx; acc += k[j] * F[row + xx]; }
      }
      G[y * W + x] = Math.tanh(acc * 6);
    }
    F.set(G); s.it++;
  }
  const fields = new Map();
  function remember(map, key, val, max) { map.delete(key); map.set(key, val); while (map.size > max) map.delete(map.keys().next().value); return val; }
  const doneField = s => remember(fields, s.seed, { F: s.F, W: s.W, H: s.H }, 24);
  function fpField(seed) {
    if (fields.has(seed)) return fields.get(seed);
    const s = fpInit(seed); while (s.it < 9) fpStep(s); return doneField(s);
  }
  /* main-thread fallback only: one pass per task so there is never a long task */
  const tick = () => new Promise(r => setTimeout(r, 0));
  async function fpFieldChunked(seed) {
    if (fields.has(seed)) return fields.get(seed);
    await tick(); const s = fpInit(seed);
    while (s.it < 9) { await tick(); fpStep(s); }
    await tick(); return doneField(s);
  }

  /* RGBA pixels of a print: pure maths, identical on any thread */
  function printPixels(rgb, dpr, seed) {
    const W = 100, H = 128, w = Math.round(W * dpr), h = Math.round(H * dpr), d = new Uint8ClampedArray(w * h * 4);
    const R = rng(seed ^ 0x9e3779b9), fp = fpField(seed), FW = fp.W, FH = fp.H, F = fp.F;
    const press = .85 + R() * .15, tiltX = (R() - .5) * .3;
    for (let py = 0; py < h; py++) {
      const v = (py / h - .5) * 2;
      for (let px = 0; px < w; px++) {
        const u = (px / w - .5) * 2, e = u * u + v * v * (v > 0 ? 1.1 : 1); if (e > 1) continue;
        const fx = (px / w) * (FW - 1), fy = (py / h) * (FH - 1), x0 = fx | 0, y0 = fy | 0, x1 = Math.min(FW - 1, x0 + 1), y1 = Math.min(FH - 1, y0 + 1), ax = fx - x0, ay = fy - y0;
        const val = (F[y0 * FW + x0] * (1 - ax) + F[y0 * FW + x1] * ax) * (1 - ay) + (F[y1 * FW + x0] * (1 - ax) + F[y1 * FW + x1] * ax) * ay;
        let ink = Math.min(1, Math.max(0, (val + .15) * 2.2)); if (!ink) continue;
        if (R() < .025) ink *= .25;
        const edge = Math.min(1, (1 - e) * 2.6) * press * (1 - .18 * Math.max(0, u * tiltX)) * (.8 + .2 * R()) * (v > .6 ? 1 - (v - .6) * 1.6 : 1);
        const i = (py * w + px) * 4; d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = Math.max(0, ink * edge * 225);
      }
    }
    return { data: d, w, h };
  }
  function printCanvas(px) {
    const c = newCanvas(px.w, px.h), x = c.getContext('2d'), im = x.createImageData(px.w, px.h);
    im.data.set(px.data); x.putImageData(im, 0, 0); return { c, w: 100, h: 128 };
  }
  const genPrint = (rgb, dpr, seed) => printCanvas(printPixels(rgb, dpr, seed));

  function genSeal(text, rgb, dpr, seed) {
    const S = 124, c = newCanvas(Math.round(S * dpr), Math.round(S * dpr)); const R = rng(seed);
    const x = c.getContext('2d'), col = `rgb(${rgb})`; x.scale(dpr, dpr); x.translate(S / 2, S / 2); x.rotate((R() - .5) * .5);
    x.strokeStyle = x.fillStyle = col;
    x.lineWidth = 4.5; x.beginPath(); x.arc(0, 0, 57, 0, 7); x.stroke();
    x.lineWidth = 1.6; x.beginPath(); x.arc(0, 0, 50, 0, 7); x.stroke();
    x.lineWidth = 2; x.beginPath(); x.arc(0, 0, 36, 0, 7); x.stroke();
    const ring = ` ${text} ♥ SEALED WITH LOVE ♥`.toUpperCase(), n = ring.length, st = 6.283 / n;
    x.font = '800 10px -apple-system,system-ui,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    for (let i = 0; i < n; i++) { x.save(); x.rotate(i * st); x.fillText(ring[i], 0, -43); x.restore(); }
    x.setTransform(dpr, 0, 0, dpr, S / 2 * dpr, S / 2 * dpr); x.save(); x.translate(0, -14); x.scale(.62, .62); x.beginPath(); x.moveTo(0, -6); x.bezierCurveTo(-3, -12, -12, -11, -12, -4); x.bezierCurveTo(-12, 2, -4, 6, 0, 11); x.bezierCurveTo(4, 6, 12, 2, 12, -4); x.bezierCurveTo(12, -11, 3, -12, 0, -6); x.fill(); x.restore();
    let fs = 24; x.font = `900 ${fs}px -apple-system,system-ui,sans-serif`; const m = x.measureText(text.toUpperCase()).width; if (m > 58) { fs = fs * 58 / m; x.font = `900 ${fs}px -apple-system,system-ui,sans-serif`; }
    x.fillText(text.toUpperCase(), 0, 14);
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 260; i++) { x.globalAlpha = .4 + R() * .6; x.beginPath(); x.arc(R() * c.width, R() * c.height, (.3 + R() * 1.3) * dpr, 0, 7); x.fill(); }
    for (let i = 0; i < 5; i++) { x.globalAlpha = .25; x.beginPath(); x.arc(R() * c.width, R() * c.height, (6 + R() * 10) * dpr, 0, 7); x.fill(); }
    return { c, w: S, h: S };
  }

  function compose(P, S, m) {
    const items = [{ ...P, x: 0, y: 0 }, { ...S, x: m.dx, y: m.dy }];
    let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const it of items) { a = Math.min(a, it.x - it.w / 2); b = Math.min(b, it.y - it.h / 2); c = Math.max(c, it.x + it.w / 2); d = Math.max(d, it.y + it.h / 2); }
    const w = c - a, h = d - b, kk = Math.min(2, 600 / w, 220 / h), o = newCanvas(Math.round(w * kk), Math.round(h * kk));
    const ox = o.getContext('2d'); ox.scale(kk, kk); for (const it of items) ox.drawImage(it.c, it.x - it.w / 2 - a, it.y - it.h / 2 - b, it.w, it.h);
    return o;
  }
  const core = { INK, printPixels, printCanvas, genSeal, compose, newCanvas };
  if (!inPage) { g.ArtCore = core; return; }
  if (g.Art) return;

  /* ====================================================== page side ====================================================== */
  const WORKER_URL = (document.currentScript && document.currentScript.src || 'js/art.js').replace(/art\.js(\?.*)?$/, 'art-worker.js');
  const V = 'art1:';
  const store = () => g.Store;

  /* ---- worker with a two-level queue: what the user is waiting for jumps ahead of background list marks ---- */
  let worker, dead = false, inflight = null, seq = 0, timer = 0;
  const hi = [], lo = [];
  function getWorker() {
    if (worker || dead) return worker;
    try {
      worker = new Worker(WORKER_URL);
      worker.onmessage = e => {
        const d = e.data; if (!inflight || d.id !== inflight.id) return;
        const job = inflight; inflight = null; clearTimeout(timer);
        d.error ? job.rej(new Error(d.error)) : job.res(d); pump();
      };
      worker.onerror = e => { e.preventDefault && e.preventDefault(); kill(); };
    } catch (e) { dead = true; worker = null; }
    return worker;
  }
  function kill() {
    dead = true; clearTimeout(timer); try { worker.terminate(); } catch (e) {} worker = null;
    const all = [inflight, ...hi, ...lo].filter(Boolean); inflight = null; hi.length = lo.length = 0;
    all.forEach(j => j.rej(new Error('worker unavailable')));
  }
  function pump() {
    if (inflight || !worker) return;
    const job = hi.shift() || lo.shift(); if (!job) return;
    inflight = job; timer = setTimeout(kill, 15000);
    worker.postMessage(Object.assign({ id: job.id }, job.msg));
  }
  function ask(msg, key, urgent) {
    if (!getWorker()) return Promise.reject(new Error('no worker'));
    return new Promise((res, rej) => { (urgent ? hi : lo).push({ id: ++seq, key, msg, res, rej }); pump(); });
  }
  function promote(key) { const i = lo.findIndex(j => j.key === key); if (i >= 0) hi.push(lo.splice(i, 1)[0]); }

  /* ---- IndexedDB (Store): bounded, never load-bearing ---- */
  let index = null, indexQ = Promise.resolve();
  async function dbGet(key) { try { return store() ? await store().get(key) : undefined; } catch (e) { return undefined; } }
  function dbSet(key, val) {
    if (!store()) return;
    indexQ = indexQ.then(async () => {
      if (!index) index = (await store().get('artIndex')) || [];
      await store().set(key, val);
      index = index.filter(k => k !== key); index.push(key);
      while (index.length > 240) await store().del(index.shift());
      await store().set('artIndex', index);
    }).catch(() => {});
  }

  /* ---- prints ---- only the alpha channel is stored: the colour is the ink of k */
  const prints = new Map(), printJobs = new Map(), unsaved = new Map(), urgentKeys = new Set();
  function pack(px) { const a = new Uint8Array(px.w * px.h); for (let i = 0; i < a.length; i++) a[i] = px.data[i * 4 + 3]; return { w: px.w, h: px.h, a }; }
  function unpackPrint(v, rgb) {
    const d = new Uint8ClampedArray(v.w * v.h * 4);
    for (let i = 0; i < v.a.length; i++) if (v.a[i]) { d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; d[i * 4 + 3] = v.a[i]; }
    return { w: v.w, h: v.h, data: d };
  }
  function persist(key) { // a prefetched print is written to disk only once it is actually used
    const px = unsaved.get(key); if (px) { unsaved.delete(key); dbSet(V + 'p:' + key, pack(px)); }
  }
  function getPrint(k, seed, dpr, urgent, keep) {
    const key = k + ':' + seed + ':' + dpr;
    const hit = prints.get(key);
    if (hit) { if (keep) persist(key); return Promise.resolve(hit); }
    let job = printJobs.get(key);
    if (job) { if (urgent) promote('p:' + key); }
    else {
      job = (async () => {
        const rgb = INK[k], stored = await dbGet(V + 'p:' + key);
        let px, fromDb = false;
        if (stored && stored.a && stored.a.length === stored.w * stored.h) { px = unpackPrint(stored, rgb); fromDb = true; }
        else {
          try { const d = await ask({ op: 'print', rgb, dpr, seed }, 'p:' + key, urgent || urgentKeys.has(key)); px = { data: new Uint8ClampedArray(d.buf), w: d.w, h: d.h }; }
          catch (e) { await fpFieldChunked(seed); px = printPixels(rgb, dpr, seed); }
        }
        const out = printCanvas(px);
        remember(prints, key, out, 40);
        if (!fromDb) remember(unsaved, key, px, 6);
        return out;
      })().finally(() => { printJobs.delete(key); urgentKeys.delete(key); });
      printJobs.set(key, job);
    }
    if (urgent) urgentKeys.add(key);
    return keep ? job.then(o => { persist(key); return o; }) : job;
  }

  /* ---- seals ----
     Text rendering can differ between a worker and the page (fonts, anti-aliasing). The worker is only used for
     seals after one probe seal came out byte-identical to the page's own rendering. */
  const seals = new Map(), sealJobs = new Map();
  let sealTrust = null;
  function toCanvas(bmp) { const c = newCanvas(bmp.width, bmp.height); c.getContext('2d').drawImage(bmp, 0, 0); return c; }
  function trustWorkerSeals() {
    return sealTrust || (sealTrust = (async () => {
      const memo = 'mpArtSeal1', ua = navigator.userAgent;
      try { const v = JSON.parse(localStorage.getItem(memo)); if (v && v.ua === ua) return v.ok; } catch (e) {}
      let ok = false;
      try {
        const d = await ask({ op: 'seal', text: 'Probe', rgb: INK.a, dpr: 2, seed: 7 }, 'probe', true);
        const read = c => c.getContext('2d').getImageData(0, 0, 248, 248).data;
        await tick(); const theirs = read(toCanvas(d.bmp));
        for (const w of [800, 900]) { await tick(); const x = newCanvas(8, 8).getContext('2d'); x.font = `${w} 10px -apple-system,system-ui,sans-serif`; x.fillText('A♥', 0, 8); } // first-use font loading gets its own task
        await tick(); const mine = genSeal('Probe', INK.a, 2, 7).c;
        await tick(); const ref = read(toCanvas(mine));
        ok = true; for (let i = 0; i < ref.length; i++) if (ref[i] !== theirs[i]) { ok = false; break; }
      } catch (e) { return false; } // no worker this time: do not remember that
      try { localStorage.setItem(memo, JSON.stringify({ ua, ok })); } catch (e) {}
      return ok;
    })());
  }
  function getSeal(k, text, seed, dpr, urgent) {
    const key = k + ':' + seed + ':' + dpr + ':' + text;
    const hit = seals.get(key); if (hit) return Promise.resolve(hit);
    let job = sealJobs.get(key);
    if (job) { if (urgent) promote('s:' + key); return job; }
    job = (async () => {
      let out;
      if (await trustWorkerSeals()) {
        try { const d = await ask({ op: 'seal', text, rgb: INK[k], dpr, seed }, 's:' + key, urgent); out = { c: d.bmp, w: 124, h: 124 }; } catch (e) {}
      }
      if (!out) { await tick(); out = genSeal(text, INK[k], dpr, seed); }
      return remember(seals, key, out, 40);
    })().finally(() => sealJobs.delete(key));
    sealJobs.set(key, job); return job;
  }

  /* ---- composed marks (print + seal) as data URLs ---- */
  const marks = new Map(), markJobs = new Map();
  const markKey = (k, m, text) => k + JSON.stringify([m.p, m.s, m.dx, m.dy, m.t || text]);
  const readUrl = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
  const dataUrl = canvas => new Promise(res => {
    const sync = () => res(canvas.toDataURL('image/png'));
    if (!canvas.toBlob) return sync();
    canvas.toBlob(blob => blob ? readUrl(blob).then(res, sync) : sync(), 'image/png');
  });
  function mark(k, recipe, text) {
    if (!recipe) return Promise.resolve('');
    const key = markKey(k, recipe, text);
    if (marks.has(key)) return Promise.resolve(marks.get(key));
    let job = markJobs.get(key);
    if (!job) {
      job = (async () => {
        const stored = await dbGet(V + 'm:' + key);
        if (typeof stored === 'string' && stored.startsWith('data:image/png')) { marks.set(key, stored); return stored; }
        let url;
        if (await trustWorkerSeals()) { // print, seal, composition and PNG encoding all off the main thread
          try { const d = await ask({ op: 'mark', rgb: INK[k], text: recipe.t || text, m: recipe }, 'm:' + key, false); url = await readUrl(d.blob); } catch (e) {}
        }
        if (!url) {
          const P = await getPrint(k, recipe.p, 2, false, false);
          const S = await getSeal(k, recipe.t || text, recipe.s, 2, false);
          await tick(); url = await dataUrl(compose(P, S, recipe));
        }
        marks.set(key, url); dbSet(V + 'm:' + key, url); return url;
      })().finally(() => markJobs.delete(key));
      markJobs.set(key, job);
    }
    return job;
  }
  const peek = (k, recipe, text) => (recipe && marks.get(markKey(k, recipe, text))) || '';
  function markSync(k, recipe, text) {
    if (!recipe) return '';
    const key = markKey(k, recipe, text);
    if (!marks.has(key)) marks.set(key, compose(genPrint(INK[k], 2, recipe.p), genSeal(recipe.t || text, INK[k], 2, recipe.s), recipe).toDataURL('image/png'));
    return marks.get(key);
  }

  setTimeout(() => (g.requestIdleCallback || (f => f()))(() => { trustWorkerSeals(); }), 2500); // once per browser version, while nothing is happening

  g.Art = {
    INK, newSeed,
    print: (k, seed, dpr) => getPrint(k, seed, dpr, true, true),
    seal: (k, text, seed, dpr) => getSeal(k, text, seed, dpr, true),
    prefetch(k, seed, dpr) { getPrint(k, seed, dpr, false, false).catch(() => {}); },
    mark, peek, markSync, genPrint, genSeal,
    /* for tests */
    info: async () => ({ worker: !!getWorker(), workerSeals: await trustWorkerSeals() }),
  };
})(typeof window !== 'undefined' ? window : self);
