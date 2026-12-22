/* splash.js: the ASCII launch splash, drawn on a canvas from a glyph atlas (heart, or the couple's photo). window.Splash. */
(function () {
  'use strict';
  if (window.Splash) return;
  const KEY = 'mpSplashArt', RAMP = ' .:-=+*#%@', BANDS = 8;
  const STOPS = [[0, [247, 228, 194]], [.6, [231, 169, 154]], [1, [192, 96, 110]]];
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  const style = document.createElement('style');
  style.textContent = `#splash,.mp-splash{position:fixed;inset:0;z-index:100;background:#0b0709;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;cursor:pointer;overflow:hidden;transition:opacity .2s ease;touch-action:manipulation;-webkit-user-select:none;user-select:none}
#splash.out,.mp-splash.out{opacity:0;pointer-events:none}
#splash canvas,.mp-splash canvas{display:block;max-width:100%;margin:0;background:none}
.mps-heart{animation:mpsIn 1.1s cubic-bezier(.2,.9,.25,1.12) both}
@keyframes mpsIn{from{transform:translate3d(100vw,0,0) rotate(14deg)}}
.mps-title{font-family:var(--serif,Georgia,serif);font-style:italic;font-size:34px;line-height:1.2;text-align:center;padding:0 20px;white-space:pre-line;color:var(--champ,#f5e3c3);min-height:46px;margin:0}
`;
  document.head.appendChild(style);

  const colorAt = t => {
    for (let i = 1; i < STOPS.length; i++) if (t <= STOPS[i][0]) {
      const [a, ca] = STOPS[i - 1], [b, cb] = STOPS[i], f = (t - a) / (b - a);
      return `rgb(${ca.map((v, j) => Math.round(v + (cb[j] - v) * f))})`;
    }
    return `rgb(${STOPS[STOPS.length - 1][1]})`;
  };

  /* ---------- stored photo art ---------- */
  function decode(art) {
    if (!art || !(art.w > 0 && art.w <= 128) || !(art.h > 0 && art.h <= 128) || typeof art.d !== 'string') return null;
    try { const s = atob(art.d); if (s.length !== art.w * art.h) return null; return Uint8Array.from(s, c => c.charCodeAt(0)); } catch (e) { return null; }
  }
  function load() { try { const a = JSON.parse(localStorage.getItem(KEY)); return decode(a) ? a : null; } catch (e) { return null; } }
  function save(art) { if (!decode(art)) return false; try { localStorage.setItem(KEY, JSON.stringify(art)); return true; } catch (e) { return false; } }
  function clear() { try { localStorage.removeItem(KEY); } catch (e) {} }

  function fromImage(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('That file is not a picture')); };
      img.onload = () => {
        try {
          const COLS = 64, ASPECT = .6; // a character cell is 0.6 as wide as it is tall
          let sw = img.naturalWidth, sh = img.naturalHeight, h = Math.round(COLS * sh / sw * ASPECT);
          if (h > 72) { h = 72; sh = sw * h / (COLS * ASPECT); } else if (h < 28) { h = 28; sw = sh * COLS * ASPECT / h; }
          const sx = (img.naturalWidth - sw) / 2, sy = (img.naturalHeight - sh) / 2;
          // halve until close to the target: a single huge downscale aliases badly
          let w = Math.min(COLS * 8, Math.round(sw)), hh = Math.max(1, Math.round(w * sh / sw));
          let c = document.createElement('canvas'); c.width = w; c.height = hh;
          c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, w, hh);
          for (;;) {
            const nw = Math.max(COLS, c.width >> 1), last = nw === COLS, nh = last ? h : Math.max(h, c.height >> 1);
            const n = document.createElement('canvas'); n.width = nw; n.height = nh;
            const x = n.getContext('2d', { willReadFrequently: last }); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, nw, nh); c = n;
            if (last) break;
          }
          const d = c.getContext('2d').getImageData(0, 0, COLS, h).data, lum = new Uint8Array(COLS * h);
          for (let i = 0; i < lum.length; i++) lum[i] = Math.round((.2126 * d[i * 4] + .7152 * d[i * 4 + 1] + .0722 * d[i * 4 + 2]) * d[i * 4 + 3] / 255);
          const sorted = lum.slice().sort(), lo = sorted[sorted.length * .02 | 0], hi = sorted[sorted.length * .98 | 0];
          if (hi - lo > 8) for (let i = 0; i < lum.length; i++) lum[i] = Math.max(0, Math.min(255, Math.round((lum[i] - lo) * 255 / (hi - lo))));
          let s = ''; for (const v of lum) s += String.fromCharCode(v);
          res({ w: COLS, h, d: btoa(s) });
        } catch (e) { rej(e); } finally { URL.revokeObjectURL(url); }
      };
      img.src = url;
    });
  }

  /* her name, for the greeting */
  function greeting() {
    try { const n = JSON.parse(localStorage.getItem('ourPromises.v1')).names.b; if (n) return 'For you,\n' + String(n).slice(0, 24); } catch (e) {}
    return 'For you,\nAmazing Jan';
  }

  /* ---------- player ---------- */
  function play(root, canvas, title, art, onEnd, skippable) {
    const NAME = greeting();
    canvas.classList.add('mps-heart');
    const lum = art && decode(art), still = reduced();
    const wmax = Math.min(innerWidth, 520), dpr = Math.min(window.devicePixelRatio || 1, 2);
    let cols, rows, cw, ch;
    if (lum) { cols = art.w; rows = art.h; cw = Math.min(wmax * .92 / cols, innerHeight * .62 / rows * .6); ch = cw / .6; }
    else { cols = Math.max(28, Math.min(64, Math.floor(wmax * .9 / 6.6))); rows = Math.round(cols * .52); cw = 6.6; ch = 11; }
    const gw = Math.ceil(cw * dpr), gh = Math.ceil(ch * dpr);
    canvas.width = Math.ceil(cols * cw * dpr); canvas.height = Math.ceil(rows * ch * dpr);
    canvas.style.width = canvas.width / dpr + 'px'; canvas.style.height = canvas.height / dpr + 'px';
    const atlas = document.createElement('canvas'); atlas.width = gw * RAMP.length; atlas.height = gh * BANDS;
    const a = atlas.getContext('2d'); a.font = `${ch * dpr}px ui-monospace,Menlo,monospace`; a.textAlign = 'center'; a.textBaseline = 'middle';
    for (let b = 0; b < BANDS; b++) { a.fillStyle = colorAt((b + .5) / BANDS); for (let i = 1; i < RAMP.length; i++) a.fillText(RAMP[i], i * gw + gw / 2, b * gh + gh / 2); }
    const x = canvas.getContext('2d');
    const seed = new Float32Array(cols * rows); for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    const DUR = 3600; // as long as the greeting melody
    let done = false, raf = 0, last = -1e9, t0 = 0, timer = 0;
    const put = (c, r, i) => { if (i > 0) x.drawImage(atlas, i * gw, (r * BANDS / rows | 0) * gh, gw, gh, Math.round(c * cw * dpr), Math.round(r * ch * dpr), gw, gh); };
    function render(t) {
      x.clearRect(0, 0, canvas.width, canvas.height);
      if (lum) {
        for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++) {
          const p = (t - (r / rows * .9 + seed[i] * .5)) / .35; if (p <= 0) continue;
          const l = lum[i] / 255;
          x.globalAlpha = p < 1 ? p * .8 : .35 + .65 * l;
          put(c, r, p < 1 ? 1 + (Math.random() * (RAMP.length - 1) | 0) : l * (RAMP.length - 1) + .5 | 0);
        }
        x.globalAlpha = 1;
      } else {
        const build = Math.min(1, t / .9), beat = 1 + .09 * Math.max(0, Math.sin(t * 7.5)) ** 8 + .035 * Math.sin(t * 3.2);
        for (let r = 0; r < rows; r++) {
          const y = (1.45 - (r + .5) / rows * 3) / beat, y3 = y * y * y;
          for (let c = 0; c < cols; c++) {
            const px = ((c + .5) / cols * 3.2 - 1.6) / beat, q = px * px + y * y - 1, f = q * q * q - px * px * y3;
            let b = f < 0 ? Math.min(1, Math.sqrt(-f) * 2.2 + .15) : 0;
            if (b && seed[r * cols + c] > build * 1.15) b = 0;
            put(c, r, b * 9.99 | 0);
          }
        }
      }
    }
    function end() {
      if (done) return;
      done = true; cancelAnimationFrame(raf); clearTimeout(timer);
      title.textContent = NAME; root.classList.add('out');
      setTimeout(() => { root.remove(); onEnd(); }, 220);
    }
    function frame(now) {
      if (done) return;
      if (!t0) t0 = now;
      if (now - last >= 32) {
        last = now; const t = (now - t0) / 1000; render(t);
        const s = NAME.slice(0, Math.max(0, Math.floor((t - .7) * 14))); if (title.textContent !== s) title.textContent = s;
      }
      if (now - t0 > DUR) end(); else raf = requestAnimationFrame(frame);
    }
    if (skippable) { // the preview in Settings closes on a tap; the launch greeting always plays through
      root.addEventListener('click', end);
      root.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); } });
    }
    if (still) { render(99); title.textContent = NAME; timer = setTimeout(end, 2500); }
    else { raf = requestAnimationFrame(frame); timer = setTimeout(end, DUR + 1500); } // never outlives a stalled rAF
    return end;
  }

  function preview(art) {
    return new Promise(res => {
      const root = document.createElement('div'), canvas = document.createElement('canvas'), title = document.createElement('p');
      root.className = 'mp-splash'; root.tabIndex = 0; root.setAttribute('role', 'button'); root.setAttribute('aria-label', 'Splash preview. Close');
      canvas.setAttribute('aria-hidden', 'true'); title.className = 'mps-title';
      root.append(canvas, title); document.body.appendChild(root);
      const before = document.activeElement;
      root.focus({ preventScroll: true });
      play(root, canvas, title, art === undefined ? load() : art, () => { try { before && before.focus({ preventScroll: true }); } catch (e) {} res(); }, true);
    });
  }

  let active = false;
  window.Splash = { fromImage, save, clear, load, preview, get active() { return active; } };

  /* ---------- launch ---------- */
  const sp = document.getElementById('splash');
  if (!sp) return;
  try {
    let seen = false;
    try { seen = sessionStorage.getItem('mpSplash') === '1' || location.hash.startsWith('#letter='); sessionStorage.setItem('mpSplash', '1'); } catch (e) {}
    if (seen || reduced()) { sp.remove(); return; }
    let canvas = sp.querySelector('#ascii');
    if (!canvas || canvas.tagName !== 'CANVAS') { const c = document.createElement('canvas'); c.id = 'ascii'; canvas ? canvas.replaceWith(c) : sp.prepend(c); canvas = c; }
    canvas.setAttribute('aria-hidden', 'true');
    let title = sp.querySelector('#stitle'); if (!title) { title = document.createElement('p'); title.id = 'stitle'; sp.appendChild(title); }
    title.classList.add('mps-title');
    sp.removeAttribute('aria-hidden'); sp.setAttribute('role', 'img'); sp.setAttribute('aria-label', greeting());
    active = true;
    play(sp, canvas, title, load(), () => { active = false; });
  } catch (e) { active = false; sp.remove(); }
})();
