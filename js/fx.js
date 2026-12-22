/* fx.js: heart balloons + background dust on one canvas (#fx-bg), bursts on another (#fx-top). window.Fx. */
(function () {
  'use strict';
  if (window.Fx) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const R = Math.random, DPR = () => Math.min(window.devicePixelRatio || 1, 2);
  const PINKS = ['#ff7aa2', '#f7e4c2', '#eec3aa', '#ff4d7d', '#ffd1dc'];
  const COLS = [['#ff8fab', '#e8456b'], ['#ff5c8a', '#b3123f'], ['#f7c9d4', '#e79aac'], ['#f7e4c2', '#d9a48f'], ['#ff7aa2', '#d6245e'], ['#ffc2d1', '#ff6f96']];
  const low = (navigator.hardwareConcurrency || 4) <= 2 || (navigator.deviceMemory || 4) <= 2 || !!(navigator.connection && navigator.connection.saveData);
  const sfx = n => { try { window.SFX && typeof SFX[n] === 'function' && SFX[n](); } catch (e) {} };

  const style = document.createElement('style');
  style.textContent = '#fx-bg,#fx-top{position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;display:block}#fx-bg{z-index:0}#fx-top{z-index:200;visibility:hidden}';
  document.head.appendChild(style);
  const make = id => { const c = document.createElement('canvas'); c.id = id; c.setAttribute('aria-hidden', 'true'); return c; };
  const bg = make('fx-bg'), top = make('fx-top');
  const main = document.querySelector('body > main');
  main ? document.body.insertBefore(bg, main) : document.body.prepend(bg);
  document.body.appendChild(top);
  const bx = bg.getContext('2d'), tx = top.getContext('2d');
  let W = 0, H = 0, D = 1;
  function size() {
    D = DPR(); W = innerWidth; H = innerHeight; // no clientWidth: it forced a full layout during boot
    for (const c of [bg, top]) { const w = Math.round(W * D), h = Math.round(H * D); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } }
  }
  size();

  const sprite = (w, h, draw) => { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); draw(c.getContext('2d')); return c; };

  /* ---------- balloons ---------- */
  const STEP = 1 / 60, MAX = 64; // MAX = largest balloon width in CSS px
  let balloonSprites = null, dustSprite = null;
  function balloonSprite(cols) {
    const k = MAX * DPR() / 100; // viewBox is 100 x 150
    return sprite(100 * k, 150 * k, x => {
      x.scale(k, k);
      x.strokeStyle = 'rgba(245,227,195,.55)'; x.lineWidth = 1.4; x.stroke(new Path2D('M50 96 C44 110 58 122 50 136 C45 144 52 148 50 150'));
      x.fillStyle = cols[1]; x.fill(new Path2D('M46 92 L54 92 L50 99 Z'));
      const heart = new Path2D('M50 92 C20 72 2 54 4 32 C6 12 24 2 38 6 C45 8 49 14 50 18 C51 14 55 8 62 6 C76 2 94 12 96 32 C98 54 80 72 50 92Z');
      x.save(); x.clip(heart); x.translate(4, 2); x.scale(92, 90);
      const g = x.createRadialGradient(.35, .3, 0, .35, .3, .85);
      g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.18, cols[0]); g.addColorStop(1, cols[1]);
      x.fillStyle = g; x.fillRect(-.1, -.1, 1.2, 1.2); x.restore();
      x.fillStyle = 'rgba(255,255,255,.45)'; x.beginPath(); x.ellipse(28, 26, 10, 6, -35 * Math.PI / 180, 0, 6.29); x.fill();
    });
  }
  const balls = [], dust = [];
  let order = [], sim = 0;
  function spawn(b, initial) {
    b.size = 30 + R() * 34; b.depth = (b.size - 30) / 34; b.alpha = .45 + .45 * b.depth; b.col = (R() * COLS.length) | 0;
    b.x = R() * Math.max(1, W - b.size); b.y = initial ? R() * H : H + 20 + R() * 160;
    b.vy = 16 + b.depth * 22 + R() * 10;
    b.a1 = 8 + R() * 18; b.w1 = .4 + R() * .6; b.p1 = R() * 6.3;
    b.a2 = 3 + R() * 7; b.w2 = 1.1 + R() * 1.3; b.p2 = R() * 6.3;
    b.drift = (R() - .5) * 8; b.popped = false; b.popT = 0;
    place(b); b.ox = b.X; b.oy = b.Y; b.orot = b.rot;
    order = balls.slice().sort((p, q) => p.size - q.size); // nearer (bigger) on top
  }
  function place(b) {
    const s = b.a1 * Math.sin(b.w1 * sim + b.p1) + b.a2 * Math.sin(b.w2 * sim + b.p2);
    const v = b.a1 * b.w1 * Math.cos(b.w1 * sim + b.p1) + b.a2 * b.w2 * Math.cos(b.w2 * sim + b.p2);
    b.X = b.x + s; b.Y = b.y; b.rot = Math.max(-14, Math.min(14, v * .35)) * Math.PI / 180;
  }
  /* centre of the heart, CSS px */
  const heartAt = b => ({ x: b.X + b.size / 2 + .3 * b.size * Math.sin(b.rot), y: b.Y + b.size * .75 - .3 * b.size * Math.cos(b.rot) });
  function step() {
    sim += STEP;
    for (const b of balls) {
      if (b.popped) { if ((b.popT += STEP) > .14 + b.wait) spawn(b, false); continue; }
      b.ox = b.X; b.oy = b.Y; b.orot = b.rot;
      b.y -= b.vy * STEP; b.x += b.drift * STEP; place(b);
      if (b.y < -b.size * 1.8 || b.x < -b.size * 2 || b.x > W + b.size) spawn(b, false);
    }
  }
  function draw(f) {
    bx.setTransform(1, 0, 0, 1, 0, 0); bx.clearRect(0, 0, bg.width, bg.height);
    for (const d of dust) {
      const t = ((sim + d.delay) % d.dur) / d.dur;
      const o = t < .15 ? t / .15 * .7 : t < .85 ? .7 - (t - .15) / .7 * .2 : (1 - t) / .15 * .5;
      bx.globalAlpha = o; bx.drawImage(dustSprite, (d.x * W + d.dx * t - 8) * D, (d.y * H - 60 * t - 8) * D, 16 * D, 16 * D);
    }
    for (const b of order) {
      let scale = 1, alpha = b.alpha;
      if (b.popped) { const k = b.popT / .14; if (k >= 1) continue; const e = 1 - (1 - k) * (1 - k); scale = 1 + .45 * e; alpha *= 1 - e; }
      const x = b.popped ? b.X : b.ox + (b.X - b.ox) * f, y = b.popped ? b.Y : b.oy + (b.Y - b.oy) * f, r = b.popped ? b.rot : b.orot + (b.rot - b.orot) * f;
      const c = Math.cos(r) * scale * D, s = Math.sin(r) * scale * D;
      bx.setTransform(c, s, -s, c, (x + b.size / 2) * D, (y + b.size * .75) * D);
      bx.globalAlpha = alpha * .7; bx.drawImage(balloonSprites[b.col], -b.size / 2, -b.size * .75, b.size, b.size * 1.5);
    }
    bx.globalAlpha = 1;
  }

  let raf = 0, last = 0, acc = 0, slow = 0, frames = 0;
  const paused = () => document.hidden || document.documentElement.classList.contains('lock');
  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = last ? (now - last) / 1000 : STEP; last = now;
    if (document.getElementById('splash')) return; // completely covered
    acc = Math.min(acc + dt, .1);
    while (acc >= STEP - 1e-4) { step(); acc -= STEP; }
    draw(Math.max(0, Math.min(1, acc / STEP)));
    // a phone that cannot keep up (old, hot, Low Power Mode) gets fewer balloons
    slow += dt; if (++frames === 120) { if (slow / frames > .024 && balls.length > 3) { balls.pop(); order = balls.slice().sort((p, q) => p.size - q.size); } slow = frames = 0; }
  }
  function sync() {
    if (reduce) return;
    if (paused()) { if (raf) cancelAnimationFrame(raf); raf = 0; }
    else if (!raf) { last = acc = slow = frames = 0; raf = requestAnimationFrame(loop); }
  }

  if (!reduce) {
    balloonSprites = COLS.map(balloonSprite);
    dustSprite = sprite(32, 32, x => {
      const g = x.createRadialGradient(16, 16, 0, 16, 16, 15);
      g.addColorStop(0, 'rgba(243,217,176,1)'); g.addColorStop(.18, 'rgba(243,217,176,.95)'); g.addColorStop(.3, 'rgba(243,217,176,.4)'); g.addColorStop(1, 'rgba(243,217,176,0)');
      x.fillStyle = g; x.fillRect(0, 0, 32, 32);
    });
    for (let i = 0; i < (low ? 8 : 14); i++) { const dur = 6 + (R() * 8 | 0); dust.push({ x: R(), y: .2 + R() * .8, dur, delay: R() * dur, dx: R() * 40 - 20 }); }
    const n = low ? 3 : Math.max(5, Math.min(7, Math.round(innerWidth / 56)));
    for (let i = 0; i < n; i++) { const b = {}; balls.push(b); spawn(b, true); }
    new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', sync);
    sync();
  }
  addEventListener('resize', () => { size(); if (!reduce) draw(1); });

  /* taps fall through the empty parts of the page: pop whatever balloon is under the finger */
  const INTERACTIVE = 'a,button,input,textarea,select,label,summary,[role=button],[role=dialog],[role=menu],[contenteditable],[data-nopop],.sheet,.veil,.stat,.reminder,.item,.banner,.toast,#splash,.mp-splash,#stage';
  document.addEventListener('pointerdown', e => {
    if (!balls.length || e.button > 0 || paused() || (e.target.closest && e.target.closest(INTERACTIVE))) return;
    for (let i = order.length - 1; i >= 0; i--) {
      const b = order[i]; if (b.popped) continue;
      const h = heartAt(b), r = Math.max(24, b.size * .55);
      if ((e.clientX - h.x) ** 2 + (e.clientY - h.y) ** 2 > r * r) continue;
      b.popped = true; b.popT = 0; b.wait = 1.2 + R() * 2.6;
      e.preventDefault(); sfx('pop'); burst(h.x, h.y, 10, { quiet: true });
      return;
    }
  }, true);

  /* ---------- bursts ---------- */
  const glyphs = new Map(), parts = [];
  function glyph(ch, color, base) { // pre-rendered at the largest size it is drawn
    const key = ch + color + base;
    let g = glyphs.get(key);
    if (!g) {
      const px = base * 1.7 * DPR(), box = px * 1.5;
      g = sprite(box, box, x => {
        x.fillStyle = color;
        if (ch === '♥') { // a path, not the glyph: an emoji font would ignore the colour
          const k = px * .9 / 24; x.translate(box / 2, box / 2); x.scale(k, k);
          x.fill(new Path2D('M0 11C-4 6-12 2-12-4C-12-11-3-12 0-6C3-12 12-11 12-4C12 2 4 6 0 11Z'));
          return;
        }
        x.font = `${px}px -apple-system,system-ui,${ch === '✦' ? '' : '"Apple Color Emoji","Noto Color Emoji",'}sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(ch, box / 2, box / 2);
      });
      g.css = base * 1.7 * 1.5; glyphs.set(key, g);
      if (glyphs.size > 40) glyphs.delete(glyphs.keys().next().value);
    }
    return g;
  }
  /* cubic-bezier(.15,.8,.3,1) as a lookup table */
  const EASE = (() => {
    const at = (t, a, b) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t, out = [];
    for (let i = 0; i <= 64; i++) { const x = i / 64; let lo = 0, hi = 1; for (let j = 0; j < 20; j++) { const m = (lo + hi) / 2; at(m, .15, .3) < x ? lo = m : hi = m; } out.push(at(lo, .8, 1)); }
    return out;
  })();
  const ease = t => { const i = Math.min(63, t * 64 | 0); return EASE[i] + (EASE[i + 1] - EASE[i]) * (t * 64 - i); };
  let topRaf = 0;
  function drawTop(now) {
    topRaf = 0;
    tx.setTransform(1, 0, 0, 1, 0, 0); tx.clearRect(0, 0, top.width, top.height);
    for (let i = parts.length - 1; i >= 0; i--) if (now - parts[i].t0 >= parts[i].dur) parts.splice(i, 1);
    for (const p of parts) {
      const t = Math.max(0, (now - p.t0) / p.dur), q = p.still ? 0 : ease(t), s = p.still ? 1 : .3 + (p.s - .3) * q;
      const a = p.still ? Math.sin(Math.PI * t) : p.hold ? Math.min(1, (1 - t) / .4) : 1 - q;
      const c = Math.cos(p.rot * q) * s * D, n = Math.sin(p.rot * q) * s * D, w = p.img.css;
      tx.setTransform(c, n, -n, c, (p.x + p.dx * q) * D, (p.y + p.dy * q) * D);
      tx.globalAlpha = a; tx.drawImage(p.img, -w / 2, -w / 2, w, w);
    }
    tx.globalAlpha = 1;
    if (parts.length) topRaf = requestAnimationFrame(drawTop); else top.style.visibility = 'hidden';
  }
  function burst(x, y, n = 18, opts) {
    const emoji = opts && opts.emoji && [].concat(opts.emoji), quiet = opts === true || !!(opts && opts.quiet);
    if (reduce && !emoji) return;
    if (!quiet) sfx('heart');
    if (x == null) { x = innerWidth / 2; y = innerHeight / 2; }
    if (!W) size();
    const now = performance.now();
    if (reduce) n = Math.min(n, 3);
    for (let i = 0; i < n; i++) {
      const a = R() * 6.283;
      if (reduce) parts.push({ img: glyph(emoji[i % emoji.length], '#fff', 30), x: x + (i - (n - 1) / 2) * 46, y, dx: 0, dy: 0, s: 1, rot: 0, dur: 1100, t0: now, still: true });
      else if (emoji) parts.push({ img: glyph(emoji[i % emoji.length], '#fff', 30), x, y, dx: Math.cos(a) * (30 + R() * 110), dy: -80 - R() * 180 + Math.sin(a) * 40, s: .7 + R() * .7, rot: (R() - .5) * .9, dur: 1100 + R() * 500, t0: now, hold: true });
      else { const d = 60 + R() * 120; parts.push({ img: glyph(i % 4 === 3 ? '✦' : '♥', PINKS[i % 5], 20), x, y, dx: Math.cos(a) * d, dy: Math.sin(a) * d - 50, s: .6 + R() * 1.1, rot: (R() - .5) * 1.57, dur: 650 + R() * 350, t0: now }); }
    }
    if (parts.length > 200) parts.splice(0, parts.length - 200);
    if (!topRaf && parts.length) { top.style.visibility = 'visible'; topRaf = requestAnimationFrame(drawTop); }
  }

  window.Fx = {
    burst,
    balloons: () => balls.map(b => { const h = heartAt(b); return { x: h.x, y: h.y, size: b.size, popped: b.popped }; }),
    stats: () => ({ running: !!raf, balloons: balls.length, particles: parts.length }),
  };
})();
