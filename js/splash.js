/* My promises · splash (owner: startup): the animated ASCII launch splash and its Settings section.
 *
 * Whether the splash shows is decided before first paint by the inline script in <head>: it adds `html.splash`
 * (first launch of the session, no app link in the URL, no reduced motion). This file is a deferred script: it
 * waits for DOMContentLoaded (all app scripts have run and home is rendered underneath), then draws the ASCII art
 * into ONE <canvas> from a pre-rendered glyph atlas (no text layout, no background-clip:text). Tap/Escape skips.
 *
 * Photo splash: Settings ▸ Launch splash ▸ "Choose a photo of us". The photo is downscaled on this phone to a
 * 64-column luminance grid (a few KB) stored in localStorage['ourPromises.splash'] = {v:1, cols, rows, g:base64, at}.
 * The photo itself is never stored or uploaded. "Use the heart" deletes the grid.
 *
 * API: MP.splash = {active, mode, skip(), grid(), encode(fileOrBlob) → Promise<grid>, setPhoto(file) → Promise,
 *                   clear(), drawStatic(canvas, grid|null, cellW)}.  Event: MP.emit('splash:end') when it starts to fade.
 */
(function () {
  'use strict';
  var MP = (window.MP = window.MP || {});
  var d = document.documentElement, KEY = 'ourPromises.splash', RAMP = ' .:-=+*#%@', NAME = 'My promises';
  var CW = 6.6, CH = 11, GRID_COLS = 64; // splash cell in CSS px (the look of an 11px monospace <pre>)
  var api = (MP.splash = { active: false, mode: 'heart' });

  /* ---------- stored luminance grid ---------- */
  function readGrid() {
    try {
      var o = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!o || o.v !== 1 || !(o.cols > 0) || !(o.rows > 0) || typeof o.g !== 'string') return null;
      var b = atob(o.g); if (b.length !== o.cols * o.rows) return null;
      var lum = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) lum[i] = b.charCodeAt(i);
      return { cols: o.cols, rows: o.rows, lum: lum, at: o.at || 0 };
    } catch (e) { return null; }
  }
  function writeGrid(g) {
    var s = ''; for (var i = 0; i < g.lum.length; i++) s += String.fromCharCode(g.lum[i]);
    localStorage.setItem(KEY, JSON.stringify({ v: 1, cols: g.cols, rows: g.rows, g: btoa(s), at: Date.now() }));
  }
  api.grid = readGrid;
  api.clear = function () { try { localStorage.removeItem(KEY); } catch (e) {} };

  /* ---------- photo → grid (on this phone only) ---------- */
  function decode(blob) {
    var viaImg = function () {
      return new Promise(function (ok, no) {
        var u = URL.createObjectURL(blob), im = new Image();
        im.onload = function () { ok({ src: im, w: im.naturalWidth, h: im.naturalHeight, done: function () { URL.revokeObjectURL(u); } }); };
        im.onerror = function () { URL.revokeObjectURL(u); no(new Error('not an image')); };
        im.src = u;
      });
    };
    if (!window.createImageBitmap) return viaImg();
    return createImageBitmap(blob).then(function (b) { return { src: b, w: b.width, h: b.height, done: function () { try { b.close(); } catch (e) {} } }; }, viaImg);
  }
  api.encode = function (blob) {
    return decode(blob).then(function (im) {
      try {
        var w = im.w, h = im.h; if (!w || !h) throw new Error('empty image');
        var sx = 0, sy = 0, sw = w, sh = h, ar = h / w; // centre-crop very tall / very wide photos
        if (ar > 1.6) { sh = w * 1.6; sy = (h - sh) / 2; } else if (ar < 0.5) { sw = h / 0.5; sx = (w - sw) / 2; }
        var cols = GRID_COLS, rows = Math.max(8, Math.round(cols * (sh / sw) * (CW / CH)));
        var mid = document.createElement('canvas'); mid.width = cols * 6; mid.height = rows * 6; // two steps: less aliasing
        var mx = mid.getContext('2d'); mx.imageSmoothingQuality = 'high'; mx.drawImage(im.src, sx, sy, sw, sh, 0, 0, mid.width, mid.height);
        var sm = document.createElement('canvas'); sm.width = cols; sm.height = rows;
        var sx2 = sm.getContext('2d', { willReadFrequently: true }); sx2.imageSmoothingQuality = 'high'; sx2.drawImage(mid, 0, 0, cols, rows);
        var px = sx2.getImageData(0, 0, cols, rows).data, n = cols * rows, L = new Float32Array(n), hist = new Uint32Array(256);
        for (var i = 0; i < n; i++) { var v = 0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]; L[i] = v; hist[v | 0]++; }
        var pct = function (p) { var k = 0, t = n * p; for (var j = 0; j < 256; j++) { k += hist[j]; if (k >= t) return j; } return 255; };
        var lo = pct(0.02), hi = Math.max(lo + 16, pct(0.98)), lum = new Uint8Array(n);
        for (i = 0; i < n; i++) lum[i] = Math.round(255 * Math.pow(Math.max(0, Math.min(1, (L[i] - lo) / (hi - lo))), 0.9));
        return { cols: cols, rows: rows, lum: lum };
      } finally { im.done(); }
    });
  };
  api.setPhoto = function (blob) { return api.encode(blob).then(function (g) { writeGrid(g); return readGrid(); }); };

  /* ---------- drawing: one canvas, glyphs blitted from a pre-rendered atlas, then one gradient fill ---------- */
  function painter(cv, cols, rows, cw, ch) {
    var dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(cw * dpr), Hh = Math.round(ch * dpr);
    cv.width = cols * W; cv.height = rows * Hh; cv.style.width = cv.width / dpr + 'px'; // height: auto (CSS) keeps the aspect under max-width
    var atlas = document.createElement('canvas'); atlas.width = W * RAMP.length; atlas.height = Hh;
    var a = atlas.getContext('2d'); a.fillStyle = '#fff'; a.textAlign = 'center'; a.textBaseline = 'middle';
    a.font = Math.round(ch * dpr) + 'px ui-monospace,Menlo,Consolas,monospace';
    for (var i = 1; i < RAMP.length; i++) a.fillText(RAMP[i], i * W + W / 2, Hh / 2 + dpr * 0.5);
    var x = cv.getContext('2d'), g = x.createLinearGradient(0, 0, 0, cv.height);
    g.addColorStop(0, '#f7e4c2'); g.addColorStop(0.6, '#e7a99a'); g.addColorStop(1, '#c0606e');
    return function (val) { // val(r, c) → brightness 0..1
      x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, cv.width, cv.height);
      for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) {
        var gi = (val(r, c) * 9.99) | 0; if (gi > 0) x.drawImage(atlas, gi * W, 0, W, Hh, c * W, r * Hh, W, Hh);
      }
      x.globalCompositeOperation = 'source-in'; x.fillStyle = g; x.fillRect(0, 0, cv.width, cv.height);
      x.globalCompositeOperation = 'source-over';
    };
  }
  function heartVal(cols, rows, beat) {
    return function (r, c) {
      var y = (1.45 - (r + 0.5) / rows * 3) / beat, x = ((c + 0.5) / cols * 3.2 - 1.6) / beat, a = x * x + y * y - 1, f = a * a * a - x * x * y * y * y;
      return f < 0 ? Math.min(1, Math.sqrt(-f) * 2.2 + 0.15) : 0;
    };
  }
  function fit(grid) { // display geometry for this screen
    var cols = Math.max(28, Math.min(64, Math.floor(Math.min(innerWidth, 520) * 0.9 / CW)));
    if (!grid) return { cols: cols, rows: Math.round(cols * 0.52) };
    var rows = Math.round(grid.rows * cols / grid.cols), max = Math.max(12, Math.floor(innerHeight * 0.58 / CH));
    if (rows > max) { cols = Math.max(16, Math.round(cols * max / rows)); rows = max; }
    return { cols: cols, rows: rows };
  }
  function photoVal(grid, cols, rows) {
    return function (r, c) { return grid.lum[((r * grid.rows / rows) | 0) * grid.cols + ((c * grid.cols / cols) | 0)] / 255; };
  }
  /** Static preview (Settings): the stored photo grid, or the heart when grid is null. */
  api.drawStatic = function (cv, grid, cw) {
    cw = cw || 3.3; var ch = cw * CH / CW;
    if (grid) { var cols = Math.min(grid.cols, 64), rows = Math.round(grid.rows * cols / grid.cols); painter(cv, cols, rows, cw, ch)(photoVal(grid, cols, rows)); }
    else painter(cv, 44, 23, cw, ch)(heartVal(44, 23, 1));
  };

  /* ---------- the launch splash ---------- */
  var sp = document.getElementById('splash');
  function finish() { d.classList.remove('splash'); if (sp && sp.parentNode) sp.parentNode.removeChild(sp); }
  api.skip = function () {};
  if (!sp || !d.classList.contains('splash')) { finish(); }
  else {
    api.active = true;
    var started = false, done = false;
    var end = function () {
      if (done) return; done = true; api.active = false;
      var ttl = document.getElementById('stitle'); if (ttl) ttl.textContent = NAME;
      sp.classList.add('out');
      try { MP.emit && MP.emit('splash:end'); } catch (e) {}
      setTimeout(finish, 650);
    };
    api.skip = end;
    sp.addEventListener('click', end);
    document.addEventListener('keydown', function k(e) { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { document.removeEventListener('keydown', k); end(); } });
    var run = function () {
      if (started || done) return; started = true;
      var cv = document.getElementById('ascii'), ttl = document.getElementById('stitle');
      var grid = readGrid(); api.mode = grid ? 'photo' : 'heart'; sp.setAttribute('data-mode', api.mode);
      var g = fit(grid), cols = g.cols, rows = g.rows, paint = painter(cv, cols, rows, CW, CH);
      var seed = new Float32Array(cols * rows); for (var i = 0; i < seed.length; i++) seed[i] = Math.random();
      var DUR = grid ? 2600 : 2200, t0 = 0, last = -1e9, shown = -1, pv = grid && photoVal(grid, cols, rows);
      var frame = function (now) {
        if (done) return;
        if (!t0) t0 = now;
        if (now - last >= 32) { // the ASCII look steps at ~30 fps; the canvas redraw costs ~1 ms
          last = now;
          var t = (now - t0) / 1000, build = Math.min(1, t / (grid ? 1.2 : 0.9)), val;
          if (grid) {
            val = function (r, c) {
              if (seed[r * cols + c] > build * 1.15) return 0;
              var b = pv(r, c); return b * (0.9 + 0.1 * Math.sin(t * 5 - (r + c) * 0.35)); // a slow shimmer once built
            };
          } else {
            var hv = heartVal(cols, rows, 1 + 0.09 * Math.pow(Math.max(0, Math.sin(t * 7.5)), 8) + 0.035 * Math.sin(t * 3.2));
            val = function (r, c) { return seed[r * cols + c] > build * 1.15 ? 0 : hv(r, c); };
          }
          paint(val);
          var n = Math.max(0, Math.min(NAME.length, Math.floor((t - 0.7) * 14)));
          if (n !== shown) { shown = n; ttl.textContent = NAME.slice(0, n); }
        }
        if (t0 && now - t0 > DUR) end(); else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    };
    // start once every app script has run (home is rendered underneath), so the animation gets an idle main thread
    if (document.readyState === 'complete') run(); else document.addEventListener('DOMContentLoaded', run);
    setTimeout(run, 1500); // safety net
  }

  /* ---------- Settings ▸ Launch splash ---------- */
  function mountSettings() {
    var host = document.getElementById('stMount'); if (!host || document.getElementById('spSet')) return;
    var s = document.createElement('section'); s.id = 'spSet'; s.className = 'spSet'; s.setAttribute('aria-labelledby', 'spLab');
    s.innerHTML = '<h3 class="lab" id="spLab">Launch splash</h3>' +
      '<div class="spPrev"><canvas id="spPrev" aria-hidden="true"></canvas></div><p class="hint" id="spState" role="status"></p>' +
      '<div class="grid2"><label class="ghost spPick" id="spPick">Choose a photo of us<input type="file" id="spFile" accept="image/*" class="spFile"></label>' +
      '<button type="button" class="ghost" id="spHeart">Use the heart</button></div>' +
      '<p class="hint">The photo becomes ASCII art on this phone. Only a tiny grid of light and dark is kept; the photo never leaves the phone.</p>';
    host.appendChild(s);
    var file = s.querySelector('#spFile'), state = s.querySelector('#spState'), prev = s.querySelector('#spPrev'), pick = s.querySelector('#spPick');
    var refresh = function () {
      var g = readGrid();
      state.textContent = g ? 'Your photo, in ASCII ♥' : 'The ASCII heart';
      s.querySelector('#spHeart').disabled = !g;
      try { api.drawStatic(prev, g, 3.3); } catch (e) {}
    };
    file.addEventListener('change', function () {
      var f = file.files && file.files[0]; if (!f) return;
      state.textContent = 'Turning your photo into ASCII…'; pick.setAttribute('aria-busy', 'true');
      api.setPhoto(f).then(function () { refresh(); try { if (typeof toast === 'function') toast('Next launch shows your photo ♥'); } catch (e) {} },
        function () { state.textContent = 'That photo could not be read. Try another one.'; })
        .then(function () { pick.removeAttribute('aria-busy'); file.value = ''; });
    });
    s.querySelector('#spHeart').addEventListener('click', function () { api.clear(); refresh(); });
    if (MP.on) MP.on('settings:open', refresh);
    refresh();
  }
  if (document.readyState === 'complete') mountSettings(); else document.addEventListener('DOMContentLoaded', mountSettings);
})();
