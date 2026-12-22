/* envelope.js — luxury wax-sealed envelope for "My promises".
   Classic script. Exposes window.Envelope:
     create(container, {monogram, wax, kept, letter, state, sfx, tapToOpen, onSealTap})
       -> {el, letter, state, seal(), open(), relayout(), setKept(bool), destroy()}
     thumb({monogram, wax, kept, fast, width, title}) -> element
     sealBitmap(monogram, wax, px) -> Promise<canvas>
     WAX, prewarm()
   All art is rasterized once to bitmaps; animation is transform + opacity only (Web Animations API),
   each sequence computed up front on one timeline so nothing hands over on the main thread. */
(function () {
  'use strict';
  if (window.Envelope) return;

  var VB_W = 290, VB_H = 200;          // envelope viewBox (aspect 1.45)
  var FLAP_H = 120;                     // flap bitmap height in viewBox units (apex ~108 + its shadow)
  var BP = { x: 30, t: 14, b: 58 };     // padding around the back bitmap for its baked drop shadow
  var SERIF = "'Snell Roundhand','Apple Chancery','Palatino','Georgia',serif";

  var WAX = {
    crimson: { name: 'Crimson', light: '#d8345f', mid: '#a3123a', dark: '#5e0820' },
    rose: { name: 'Rose gold', light: '#e8b4a2', mid: '#b9766a', dark: '#70403a' },
    navy: { name: 'Navy', light: '#46629f', mid: '#223866', dark: '#0d1733' },
    emerald: { name: 'Emerald', light: '#2b9a72', mid: '#0f664a', dark: '#053524' }
  };
  function waxOf(w) {
    if (w && typeof w === 'object' && w.mid) return w;
    return WAX[w] || WAX.crimson;
  }
  function waxKey(w) { return w.light + w.mid + w.dark; }

  function reducedMotion() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }
  function el(tag, cls) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    return e;
  }
  function seeded(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return function () {
      h += 0x6D2B79F5; var t = h;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // mix two #rrggbb colours, p = share of the second; a = optional alpha
  function mix(c1, c2, p, a) {
    var x = parseInt(c1.slice(1), 16), y = parseInt(c2.slice(1), 16), o = [];
    [16, 8, 0].forEach(function (sh) { o.push(Math.round((x >> sh & 255) * (1 - p) + (y >> sh & 255) * p)); });
    return 'rgba(' + o.join(',') + ',' + (a == null ? 1 : a) + ')';
  }

  /* ---------------------------------------------------------------- CSS */
  var CSS = [
    '.env-stage{position:relative;width:100%;box-sizing:border-box;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;}',
    '.env-stage *{box-sizing:border-box;}',
    '.env-shake{position:relative;width:100%;}',
    '.env-body{position:relative;width:100%;padding-top:' + (VB_H / VB_W * 100).toFixed(4) + '%;}',
    '.env-layer{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;}',
    '.env-layer>canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block;}',
    '.env-back{z-index:0;}',
    '.env-back>canvas{left:' + pct(-BP.x, VB_W) + ';top:' + pct(-BP.t, VB_H) + ';width:' + pct(VB_W + 2 * BP.x, VB_W) + ';height:' + pct(VB_H + BP.t + BP.b, VB_H) + ';}',
    '.env-ground{position:absolute;left:4%;right:4%;bottom:-9%;height:20%;background:radial-gradient(50% 50% at 50% 50%,rgba(0,0,0,.6),rgba(0,0,0,0) 72%);pointer-events:none;}',
    '.env-clip{position:absolute;left:0;right:0;bottom:3%;overflow:hidden;z-index:2;pointer-events:none;}',
    '.env-clip.env-front{z-index:8;pointer-events:auto;}',
    '.env-letter-wrap{position:absolute;left:6%;width:88%;-webkit-transform-origin:50% 100%;transform-origin:50% 100%;}',
    '.env-letter{position:relative;background:#fffaf1;background-image:radial-gradient(120% 80% at 20% 0%,#fffdf8 0%,rgba(255,253,248,0) 60%),linear-gradient(180deg,#fffaf2,#f9efdf);border-radius:10px;padding:22px 20px 20px;color:#3a2328;box-shadow:inset 0 1px 0 rgba(255,255,255,.9),inset 0 0 0 1px rgba(190,150,110,.18),0 14px 30px -12px rgba(40,6,16,.55),0 2px 6px rgba(40,6,16,.18);}',
    '.env-letter:before{content:"";position:absolute;left:10px;right:10px;top:8px;height:1px;background:linear-gradient(90deg,rgba(185,113,107,0),rgba(185,113,107,.35),rgba(185,113,107,0));}',
    '.env-pocket{z-index:4;}',
    /* The flap is two flat boxes, each with its own perspective and a fixed z-index: no preserve-3d,
       no backface-visibility and no z swap, which is what flickered and showed the lining on Safari. */
    '.env-flap{position:absolute;left:0;top:0;width:100%;height:' + pct(FLAP_H, VB_H) + ';pointer-events:none;-webkit-perspective:1100px;perspective:1100px;-webkit-perspective-origin:50% ' + pct(0.2 * VB_H, FLAP_H) + ';perspective-origin:50% ' + pct(0.2 * VB_H, FLAP_H) + ';}',
    '.env-flap-out{z-index:5;}',
    '.env-flap-in{z-index:1;}',
    '.env-face{position:absolute;left:0;top:0;width:100%;height:100%;display:block;-webkit-transform-origin:50% 0;transform-origin:50% 0;}',
    '.env-seal{position:absolute;z-index:7;left:36.5%;top:29.4%;width:27%;-webkit-transform-origin:50% 70%;transform-origin:50% 70%;cursor:pointer;border-radius:50%;outline-offset:4px;}',
    '.env-seal:after{content:"";display:block;padding-top:100%;}',
    '.env-seal canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block;pointer-events:none;}',
    '.env-seal-shadow{position:absolute;left:-6%;top:6%;width:112%;height:112%;background:radial-gradient(50% 50% at 50% 50%,rgba(40,0,10,.55),rgba(40,0,10,0) 70%);}',
    '.env-half-l{-webkit-transform-origin:30% 60%;transform-origin:30% 60%;}',
    '.env-half-r{-webkit-transform-origin:70% 60%;transform-origin:70% 60%;}',
    '.env-hint{position:absolute;left:-14%;top:-14%;width:128%;height:128%;border-radius:50%;border:1.5px solid rgba(255,214,170,.75);opacity:0;pointer-events:none;}',
    '.env-stage.env-closed:not(.env-busy) .env-hint{-webkit-animation:env-pulse 2.4s cubic-bezier(.2,.6,.3,1) infinite;animation:env-pulse 2.4s cubic-bezier(.2,.6,.3,1) infinite;}',
    '@-webkit-keyframes env-pulse{0%{opacity:0;-webkit-transform:scale(.82)}25%{opacity:.85}70%,100%{opacity:0;-webkit-transform:scale(1.25)}}',
    '@keyframes env-pulse{0%{opacity:0;transform:scale(.82)}25%{opacity:.85}70%,100%{opacity:0;transform:scale(1.25)}}',
    '.env-glow{position:absolute;z-index:6;left:15%;top:-8%;width:70%;padding-top:70%;border-radius:50%;background:radial-gradient(50% 50% at 50% 50%,rgba(255,226,170,.75),rgba(255,190,150,.28) 45%,rgba(255,180,150,0) 70%);opacity:0;pointer-events:none;}',
    '.env-stamp{position:absolute;z-index:6;right:3%;bottom:5%;width:23%;pointer-events:none;}',
    '.env-stamp canvas{display:block;width:100%;height:auto;}',
    '.env-sparks{position:absolute;z-index:9;left:50%;top:49%;width:0;height:0;pointer-events:none;}',
    '.env-spark{position:absolute;left:-7px;top:-7px;width:14px;height:14px;opacity:0;}',
    '.env-dust{position:absolute;left:-4%;right:-4%;top:0;bottom:-6%;pointer-events:none;overflow:hidden;}',
    '.env-mote{position:absolute;border-radius:50%;background:radial-gradient(circle,#fff6dc 0%,#f2cf8c 45%,rgba(242,207,140,0) 72%);opacity:0;}',
    '.env-busy .env-letter-wrap,.env-busy .env-seal,.env-busy .env-seal canvas,.env-busy .env-shake,.env-busy .env-glow{will-change:transform,opacity;}',
    '.env-busy .env-face{will-change:transform,opacity;}',
    '@media (prefers-reduced-motion:reduce){.env-mote,.env-hint{-webkit-animation:none!important;animation:none!important;opacity:0!important;}}',
    /* thumbnail: one cached bitmap */
    '.env-thumb{display:inline-block;position:relative;width:120px;line-height:0;border-radius:4px;box-shadow:0 8px 16px -8px rgba(0,0,0,.7),0 2px 4px rgba(30,4,12,.45);}',
    '.env-thumb img{width:100%;height:auto;display:block;border-radius:4px;aspect-ratio:290/200;}'
  ].join('\n');
  function pct(v, of) { return (v / of * 100).toFixed(4) + '%'; }

  function injectCSS() {
    if (document.getElementById('envelope-css')) return;
    var s = document.createElement('style');
    s.id = 'envelope-css';
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  // the pocket: side flaps + bottom flap
  var P_LEFT = 'M0,1.5 L131,94 Q138,100 131,106 L0,198.5 Z';
  var P_RIGHT = 'M290,1.5 L159,94 Q152,100 159,106 L290,198.5 Z';
  var P_BOTTOM = 'M0,200 L136,93 Q145,86 154,93 L290,200 Z';
  var P_FLAP = 'M0,0 L290,0 L156,103.5 Q145,112 134,103.5 Z';
  var P_FLAP_IN = 'M10,0 L280,0 L154,96.5 Q145,103 136,96.5 Z';

  /* ------------------------------------------------- canvas painting */
  function canvas(w, h) { var c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h); return c; }
  function copy(src) { var c = canvas(src.width, src.height); c.getContext('2d').drawImage(src, 0, 0); return c; }
  var P = {};
  function path(d) { return P[d] || (P[d] = new Path2D(d)); }
  function linear(g, x0, y0, x1, y1, stops) {
    var gr = g.createLinearGradient(x0, y0, x1, y1);
    for (var i = 0; i < stops.length; i += 2) gr.addColorStop(stops[i], stops[i + 1]);
    return gr;
  }
  function radial(g, fx, fy, cx, cy, r, stops) {
    var gr = g.createRadialGradient(fx, fy, 0, cx, cy, r);
    for (var i = 0; i < stops.length; i += 2) gr.addColorStop(stops[i], stops[i + 1]);
    return gr;
  }
  // Only the blurred shadow of a path (the shape itself is drawn far off-canvas). Works where ctx.filter does not (Safari).
  function softShadow(g, k, d, dy, blur, color, width) {
    var far = 6000;
    g.save();
    g.shadowColor = color; g.shadowBlur = blur * 2 * k; g.shadowOffsetX = far; g.shadowOffsetY = 0;
    g.translate(-far / k, dy);
    if (width) { g.lineWidth = width; g.strokeStyle = '#000'; g.stroke(path(d)); }
    else { g.fillStyle = '#000'; g.fill(path(d)); }
    g.restore();
  }
  function stroke(g, d, color, width) { g.strokeStyle = color; g.lineWidth = width; g.stroke(path(d)); }
  function fill(g, d, style) { g.fillStyle = style; g.fill(path(d)); }

  var noiseTile = null;
  function noise() { // paper grain (replaces the live feTurbulence filter)
    if (noiseTile) return noiseTile;
    var N = 128, c = canvas(N, N), g = c.getContext('2d'), img = g.createImageData(N, N), d = img.data, r = seeded('paper');
    var coarse = [];
    for (var j = 0; j < 64 * 64; j++) coarse.push(r());
    for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) {
      var n = coarse[(y >> 1) * 64 + (x >> 1)] * 0.55 + r() * 0.45, o = (y * N + x) * 4;
      d[o] = 115; d[o + 1] = 46; d[o + 2] = 41;
      d[o + 3] = Math.max(0, Math.min(255, (1.05 - 1.4 * n) * 255));
    }
    g.putImageData(img, 0, 0);
    return (noiseTile = c);
  }
  function grain(g, clip, w, h) {
    g.save();
    g.clip(clip);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 0.09;
    g.fillStyle = g.createPattern(noise(), 'repeat');
    g.fillRect(0, 0, w, h);
    g.restore();
  }
  function heartPath(g, cx, cy, s) { // heart of width ~s centred on (cx, cy)
    var k = s / 12;
    g.moveTo(cx, cy + 5 * k);
    g.bezierCurveTo(cx - 4 * k, cy + 1.6 * k, cx - 6 * k, cy - 0.4 * k, cx - 6 * k, cy - 2.4 * k);
    g.bezierCurveTo(cx - 6 * k, cy - 6 * k, cx - 1.6 * k, cy - 6 * k, cx, cy - 2.6 * k);
    g.bezierCurveTo(cx + 1.6 * k, cy - 6 * k, cx + 6 * k, cy - 6 * k, cx + 6 * k, cy - 2.4 * k);
    g.bezierCurveTo(cx + 6 * k, cy - 0.4 * k, cx + 4 * k, cy + 1.6 * k, cx, cy + 5 * k);
  }
  var liningMaster = null;
  function lining() { // foil gradient + diagonal hairlines + tiny hearts, painted once and shared
    if (liningMaster) return liningMaster;
    var c = canvas(VB_W * 2, VB_H * 2), g = c.getContext('2d');
    g.scale(2, 2);
    g.fillStyle = linear(g, 9, 7, 281, 193, [0, '#fbeed3', 0.35, '#ecd09e', 0.55, '#f8e6c2', 0.8, '#d7b277', 1, '#f0d8a8']);
    g.fillRect(0, 0, VB_W, VB_H);
    g.strokeStyle = 'rgba(140,96,40,.22)'; g.lineWidth = 0.8;
    g.beginPath();
    var co = Math.cos(40 * Math.PI / 180), si = Math.sin(40 * Math.PI / 180);
    for (var u = -40; u < 360; u += 5) { g.moveTo(u * co + 260 * si, u * si - 260 * co); g.lineTo(u * co - 320 * si, u * si + 320 * co); }
    g.stroke();
    g.fillStyle = 'rgba(176,120,60,.16)';
    g.beginPath();
    for (var y = 9; y < 200; y += 22) for (var x = 13; x < 300; x += 26) heartPath(g, x, y, 12);
    g.fill();
    return (liningMaster = c);
  }
  function goldLining(g, clip) {
    g.save();
    g.clip(clip);
    g.drawImage(lining(), 0, 0, VB_W, VB_H);
    g.restore();
  }

  var shadowMaster = null;
  function dropShadow() {
    if (shadowMaster) return shadowMaster;
    var k = 0.5, c = canvas((VB_W + 2 * BP.x) * k, (VB_H + BP.t + BP.b) * k), g = c.getContext('2d');
    g.scale(k, k); g.translate(BP.x, BP.t);
    softShadow(g, k, 'M14,20 L276,20 L276,210 L14,210 Z', 20, 20, 'rgba(0,0,0,.72)');
    softShadow(g, k, 'M5,8 L285,8 L285,204 L5,204 Z', 7, 7, 'rgba(40,5,15,.55)');
    return (shadowMaster = c);
  }

  var PAINT = {
    back: function (g, k) {
      g.scale(k, k); g.translate(BP.x, BP.t);
      var R = 'M0,0 L290,0 L290,200 L0,200 Z';
      g.drawImage(dropShadow(), -BP.x, -BP.t, VB_W + 2 * BP.x, VB_H + BP.t + BP.b);
      fill(g, R, linear(g, 0, 0, 0, 200, [0, '#d99383', 1, '#c77a6c']));
      var inner = new Path2D(); inner.rect(9, 7, 272, 186);
      goldLining(g, inner);
      g.strokeStyle = 'rgba(150,100,40,.35)'; g.lineWidth = 0.8; g.strokeRect(9, 7, 272, 186);
      g.fillStyle = linear(g, 0, 0, 0, 34, [0, 'rgba(60,10,20,.28)', 1, 'rgba(60,10,20,0)']);
      g.fillRect(0, 0, 290, 34);
      stroke(g, R, 'rgba(255,220,210,.25)', 0.8);
    },
    pocket: function (g, k, w, h) {
      g.scale(k, k);
      g.save(); g.beginPath(); g.rect(0, 0, VB_W, VB_H); g.clip();
      softShadow(g, k, 'M0,-2 L134,92 L145,86 L156,92 L290,-2', -2, 2.2, 'rgba(58,10,20,.3)', 3.5);
      fill(g, P_LEFT, linear(g, 0, 0, 145, 0, [0, '#efc0b3', 1, '#f6d3c9']));
      fill(g, P_RIGHT, linear(g, 290, 0, 145, 0, [0, '#e9b1a4', 1, '#f3cbc0']));
      softShadow(g, k, 'M0,200 L136,91 Q145,84 154,91 L290,200', -2, 2.2, 'rgba(90,20,32,.34)', 3);
      fill(g, P_BOTTOM, linear(g, 0, 200, 0, 86, [0, '#eeb9ac', 0.75, '#f8dbd2', 1, '#fbe5de']));
      var clip = new Path2D(); clip.addPath(path(P_LEFT)); clip.addPath(path(P_RIGHT)); clip.addPath(path(P_BOTTOM));
      grain(g, clip, w, h);
      var u = 2 / k; // one CSS px at 2x
      stroke(g, 'M0,1.5 L131,94 Q138,100 131,106 L0,198.5', 'rgba(255,240,234,.55)', 0.9 * u);
      stroke(g, 'M290,1.5 L159,94 Q152,100 159,106 L290,198.5', 'rgba(255,240,234,.45)', 0.9 * u);
      stroke(g, 'M0,200 L136,93 Q145,86 154,93 L290,200', 'rgba(255,246,240,.85)', u);
      stroke(g, 'M1,201 L136,95 Q145,88.2 154,95 L289,201', 'rgba(150,60,55,.22)', u);
      g.fillStyle = 'rgba(184,120,96,.35)'; g.fillRect(0, 198.6, 290, 1.4);
      g.restore();
    },
    flapOut: function (g, k, w, h) {
      g.scale(k, k);
      softShadow(g, k, P_FLAP, 3.5, 2.6, 'rgba(58,10,20,.42)');
      fill(g, P_FLAP, linear(g, 0, 0, 0, 108, [0, '#f2c6ba', 0.55, '#f8dcd3', 1, '#fbe6df']));
      grain(g, path(P_FLAP), w, h);
      stroke(g, 'M0,0.4 L134,103.5 Q145,112 156,103.5 L290,0.4', 'rgba(255,248,244,.9)', 2 / k);
      g.fillStyle = 'rgba(140,60,55,.25)'; g.fillRect(0, 0, 290, 1.2);
    },
    // drawn apex-down; the element is rotated 180deg about its top edge when open, so it points up
    flapIn: function (g, k) {
      g.scale(k, k);
      fill(g, P_FLAP, '#e3a596');
      goldLining(g, path(P_FLAP_IN));
      stroke(g, P_FLAP_IN, 'rgba(150,100,40,.4)', 0.8);
    }
  };

  /* -------- layer bitmaps: painted once per resolution, then copied -------- */
  var layerCache = {};
  function layer(name, W) {
    var key = name + W;
    if (!layerCache[key]) {
      var k = W / VB_W;
      var w = name === 'back' ? (VB_W + 2 * BP.x) * k : W;
      var h = name === 'back' ? (VB_H + BP.t + BP.b) * k : name.indexOf('flap') === 0 ? FLAP_H * k : VB_H * k;
      var c = canvas(w, h);
      PAINT[name](c.getContext('2d'), k, c.width, c.height);
      layerCache[key] = c;
    }
    return layerCache[key];
  }
  function bitmapWidth(cssW) {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    return Math.min(1040, Math.max(260, Math.ceil((cssW || 360) * dpr / 130) * 130));
  }
  // Paint the layers ahead of time, one per task, so the first envelope costs almost nothing.
  var warmed = false;
  function prewarm(opts) {
    var W = bitmapWidth(Math.min((window.innerWidth || 390) - 40, 520)), jobs = [];
    if (opts && opts.monogram) jobs.push(function () { sealMaster(opts.monogram, waxOf(opts.wax)); }, function () { halves(opts.monogram, waxOf(opts.wax)); });
    if (!warmed) {
      warmed = true;
      jobs = jobs.concat([noise, lining, dropShadow],
        ['back', 'pocket', 'flapOut', 'flapIn'].map(function (n) { return function () { layer(n, W); }; }),
        [keptStamp, star, crackCanvas]);
    }
    (function next() {
      var j = jobs.shift();
      if (!j) return;
      try { j(); } catch (e) {}
      setTimeout(next, 30);
    })();
  }

  // wax blob path around (100,100)
  function blobPath(rand, R) {
    var N = 56, pts = [], ph1 = rand() * 6.28, ph2 = rand() * 6.28;
    for (var i = 0; i < N; i++) {
      var a = i / N * Math.PI * 2;
      var r = R * (1 + 0.035 * Math.sin(5 * a + ph1) + 0.022 * Math.sin(9 * a + ph2) + (rand() - 0.5) * 0.03);
      pts.push([100 + r * Math.cos(a), 100 + r * Math.sin(a)]);
    }
    var d = '';
    for (var j = 0; j < N; j++) {
      var p = pts[j], q = pts[(j + 1) % N];
      var mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
      if (j === 0) {
        var l = pts[N - 1];
        d += 'M' + ((l[0] + p[0]) / 2).toFixed(2) + ',' + ((l[1] + p[1]) / 2).toFixed(2);
      }
      d += ' Q' + p[0].toFixed(2) + ',' + p[1].toFixed(2) + ' ' + mx.toFixed(2) + ',' + my.toFixed(2);
    }
    return d + 'Z';
  }

  /* ---------------------------------------------------- wax seal */
  var sealCache = {};
  var SEAL_PX = 400;
  function drawMonogram(g, text, fs, x, y, color) { // text with vector hearts (never emoji)
    var parts = String(text).split(/([\u2665\u2764]\uFE0E?\uFE0F?)/).filter(Boolean);
    var hw = fs * 0.62;
    var widths = parts.map(function (p) { return /^[\u2665\u2764]/.test(p) ? hw : g.measureText(p).width; });
    var total = widths.reduce(function (a, b) { return a + b; }, 0);
    var sc = Math.min(1, 108 / (total || 1));
    g.save();
    g.translate(x, y); g.scale(sc, sc);
    g.fillStyle = color;
    var at = -total / 2;
    for (var i = 0; i < parts.length; i++) {
      if (/^[\u2665\u2764]/.test(parts[i])) { g.beginPath(); heartPath(g, at + hw / 2, fs * 0.02, hw * 0.82); g.fill(); }
      else g.fillText(parts[i], at, 0);
      at += widths[i];
    }
    g.restore();
  }
  function paintSeal(g, k, monogram, w) {
    g.scale(k, k);
    var rand = seeded(monogram || 'seal');
    var outer = blobPath(rand, 92), rim = blobPath(rand, 80);
    var O = new Path2D(outer), R = new Path2D(rim);
    g.save(); g.translate(2.5, 4); g.fillStyle = mix(w.dark, '#000000', 0.35, 0.55); g.fill(O); g.restore();
    g.fillStyle = radial(g, 76, 60, 100, 100, 135, [0, w.light, 0.42, w.mid, 1, w.dark]); g.fill(O);
    var lo = mix(w.light, '#ffffff', 0.42, 0.55), hi = mix(w.dark, '#000000', 0.6, 0.55);
    g.strokeStyle = linear(g, 10, 10, 190, 190, [0, lo, 0.5, mix(w.light, '#ffffff', 0.4, 0), 1, hi]); g.lineWidth = 2.2; g.stroke(O);
    var groove = linear(g, 30, 30, 170, 170, [0, mix(w.dark, '#000000', 0.68, 0.6), 0.5, mix(w.dark, '#000000', 0.68, 0), 1, mix(w.light, '#ffffff', 0.55, 0.55)]);
    g.globalAlpha = 0.8; g.strokeStyle = groove; g.lineWidth = 3; g.stroke(R); g.globalAlpha = 1;
    g.beginPath(); g.arc(100, 100, 64, 0, 6.2832);
    g.fillStyle = radial(g, 116, 123, 100, 100, 92, [0, mix(w.mid, w.light, 0.3), 0.6, mix(w.mid, w.dark, 0.3), 1, mix(w.dark, w.mid, 0.25)]); g.fill();
    g.strokeStyle = groove; g.lineWidth = 4.5; g.stroke();
    g.lineCap = 'round'; g.setLineDash([1.2, 3.6]);
    g.beginPath(); g.arc(100, 100, 55, 0, 6.2832); g.strokeStyle = mix(w.dark, '#000000', 0.1, 0.6); g.lineWidth = 1.2; g.stroke();
    g.beginPath(); g.arc(100, 100, 55.8, 0, 6.2832); g.strokeStyle = mix(w.light, '#ffffff', 0.5, 0.3); g.lineWidth = 0.8; g.stroke();
    g.setLineDash([]);
    var len = String(monogram).replace(/[\s\uFE0E\uFE0F]/g, '').length;
    var fs = len <= 1 ? 64 : len <= 3 ? 44 : len <= 5 ? 36 : 28;
    g.font = 'italic 600 ' + fs + 'px ' + SERIF;
    g.textAlign = 'left'; g.textBaseline = 'middle';
    drawMonogram(g, monogram, fs, 101.8, 102.4, mix(w.dark, '#000000', 0.65, 0.8));
    drawMonogram(g, monogram, fs, 98.9, 98.7, mix(w.light, '#ffffff', 0.7, 0.9));
    drawMonogram(g, monogram, fs, 100, 100, mix(w.light, '#ffffff', 0.3)); // light face over a dark edge: legible on every wax
    // glossy highlights
    g.save(); g.translate(70, 58); g.rotate(-32 * Math.PI / 180); g.scale(30, 17);
    g.globalAlpha = 0.7; g.fillStyle = radial(g, 0, 0, 0, 0, 1, [0, 'rgba(255,255,255,.75)', 1, 'rgba(255,255,255,0)']);
    g.beginPath(); g.arc(0, 0, 1, 0, 6.2832); g.fill(); g.restore();
    g.fillStyle = 'rgba(255,255,255,.55)';
    g.beginPath(); g.ellipse(62, 52, 7, 3.2, -35 * Math.PI / 180, 0, 6.2832); g.fill();
    stroke(g, 'M150,150 Q165,132 168,110', mix(w.light, '#ffffff', 0.65, 0.35), 2.5);
  }
  function sealMaster(monogram, w) {
    var key = monogram + '|' + waxKey(w);
    if (!sealCache[key]) {
      var c = canvas(SEAL_PX, SEAL_PX);
      paintSeal(c.getContext('2d'), SEAL_PX / 200, monogram, w);
      sealCache[key] = c;
    }
    return sealCache[key];
  }
  var CRACK_L = [[-20, -20], [52, -20], [52, 0], [47, 18], [55, 33], [46, 50], [54, 66], [47, 82], [52, 100], [52, 120], [-20, 120]];
  var CRACK_R = [[50.6, -20], [120, -20], [120, 120], [50.6, 120], [50.6, 100], [45.6, 82], [52.6, 66], [44.6, 50], [53.6, 33], [45.6, 18], [50.6, 0]];
  function half(master, poly) {
    var c = canvas(master.width, master.height), g = c.getContext('2d'), k = master.width / 100;
    g.beginPath();
    poly.forEach(function (p, i) { if (i) g.lineTo(p[0] * k, p[1] * k); else g.moveTo(p[0] * k, p[1] * k); });
    g.closePath(); g.clip();
    g.drawImage(master, 0, 0);
    return c;
  }
  var halfCache = {};
  function halves(monogram, w) {
    var key = monogram + '|' + waxKey(w), m = sealMaster(monogram, w);
    return halfCache[key] || (halfCache[key] = [half(m, CRACK_L), half(m, CRACK_R)]);
  }
  var crackMaster = null;
  function crackCanvas() {
    if (crackMaster) return crackMaster;
    var c = canvas(SEAL_PX, SEAL_PX), g = c.getContext('2d');
    g.scale(2, 2); g.lineJoin = 'round'; g.lineCap = 'round';
    stroke(g, 'M103,6 L93,36 L109,66 L91,100 L107,132 L93,164 L103,194', '#2a000c', 3.2);
    stroke(g, 'M104.5,6 L94.5,36 L110.5,66 L92.5,100 L108.5,132 L94.5,164 L104.5,194', 'rgba(255,190,205,.5)', 1);
    return (crackMaster = c);
  }

  /* ------------------------------------------------ gold "kept" stamp */
  var keptMaster = null;
  function keptStamp() {
    if (keptMaster) return keptMaster;
    var c = canvas(200, 200), g = c.getContext('2d');
    g.translate(100, 100); g.rotate(-12 * Math.PI / 180);
    var gold = linear(g, -80, -80, 80, 80, [0, '#fff0c4', 0.35, '#e9c46f', 0.55, '#fbe3a0', 1, '#b9852f']);
    g.beginPath();
    for (var i = 0; i <= 72; i++) { var a = i / 72 * Math.PI * 2, r = i % 2 ? 86 : 93; g[i ? 'lineTo' : 'moveTo'](r * Math.cos(a), r * Math.sin(a)); }
    g.closePath();
    g.save(); g.shadowColor = 'rgba(40,10,0,.45)'; g.shadowBlur = 8; g.shadowOffsetY = 4; g.fillStyle = gold; g.fill(); g.restore();
    g.strokeStyle = '#7a4f12'; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 74, 0, 6.2832); g.stroke();
    g.lineWidth = 1.5; g.beginPath(); g.arc(0, 0, 67, 0, 6.2832); g.stroke();
    g.fillStyle = '#4a2c05';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 40px Georgia,serif';
    g.fillText('KEPT', 0, 3, 118);
    g.beginPath(); heartPath(g, 0, -36, 22); heartPath(g, 0, 40, 16); g.fill();
    return (keptMaster = c);
  }
  var starMaster = null;
  function star() {
    if (starMaster) return starMaster;
    var c = canvas(40, 40), g = c.getContext('2d');
    g.scale(2, 2);
    fill(g, 'M10,0 C10.8,6.5 13.5,9.2 20,10 C13.5,10.8 10.8,13.5 10,20 C9.2,13.5 6.5,10.8 0,10 C6.5,9.2 9.2,6.5 10,0 Z', '#ffe9b8');
    g.fillStyle = '#fff'; g.beginPath(); g.arc(10, 10, 2.2, 0, 6.2832); g.fill();
    return (starMaster = c);
  }

  function sealBitmap(monogram, wax, px) {
    return new Promise(function (res, rej) {
      try {
        var n = Math.max(1, Math.round(px || SEAL_PX));
        var c = canvas(n, n), g = c.getContext('2d');
        if (n > SEAL_PX) paintSeal(g, n / 200, monogram || 'A \u2665 J', waxOf(wax)); // print-size: paint at full resolution
        else { g.imageSmoothingQuality = 'high'; g.drawImage(sealMaster(monogram || 'A \u2665 J', waxOf(wax)), 0, 0, n, n); }
        res(c);
      } catch (e) { rej(e); }
    });
  }

  /* ---------------------------------------------- animation helpers */
  // Damped spring 0 -> 1 over normalised time u (settles by u = 1). Lower damping = more bounce.
  function spring(u, damping, freq) {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    var d = damping || 6.5, w = freq || 8;
    return 1 - Math.exp(-d * u) * (Math.cos(w * u) + d / w * Math.sin(w * u));
  }
  function clamp01(u) { return u < 0 ? 0 : u > 1 ? 1 : u; }
  function easeIn(u) { u = clamp01(u); return u * u * (0.4 + 0.6 * u); }
  function easeInOut(u) { u = clamp01(u); return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
  function easeOut(u) { u = clamp01(u); return 1 - Math.pow(1 - u, 3); }
  function lerp(a, b, p) { return a + (b - a) * p; }
  // piecewise-linear track: [[t0,v0],[t1,v1],...]
  function track(t, pts) {
    if (t <= pts[0][0]) return pts[0][1];
    for (var i = 1; i < pts.length; i++) {
      if (t <= pts[i][0]) return lerp(pts[i - 1][1], pts[i][1], (t - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]));
    }
    return pts[pts.length - 1][1];
  }

  // Sample fn(ms) -> {transform?, opacity?} into keyframes and run it on the compositor.
  function timeline(node, total, fn, list, delay) {
    if (!node.animate) return null;
    var n = Math.max(2, Math.ceil(total / 30)), frames = []; // the compositor interpolates between samples
    for (var i = 0; i <= n; i++) { var f = fn(total * i / n); f.offset = i / n; frames.push(f); }
    var a = node.animate(frames, { duration: total, delay: delay || 0, easing: 'linear', fill: 'both' });
    list.push(a);
    return a;
  }

  /* ------------------------------------------------------- create */
  function create(container, opts) {
    injectCSS();
    opts = opts || {};
    var monogram = opts.monogram || 'A \u2665 J';
    var wax = waxOf(opts.wax);
    var sfx = opts.sfx || {};
    var state = opts.state === 'closed' ? 'closed' : 'open';
    var anims = [], timers = [], canvases = [], loops = [], busy = null, destroyed = false, settle = null;
    var letterFront = state === 'open';

    // Schedule a sound on the gesture: effects that take a delay (seconds) are scheduled on the audio clock.
    function fx(name, ms) {
      try {
        var f = sfx && sfx[name];
        if (typeof f !== 'function') return;
        if (!ms) f.call(sfx);
        else if (f.length) f.call(sfx, ms / 1000);
        else later(function () { f.call(sfx); }, ms);
      } catch (e) {}
    }
    function later(fn, ms) { timers.push(setTimeout(function () { if (!destroyed) fn(); }, ms)); }

    var stage = el('div', 'env-stage');
    var dust = el('div', 'env-dust');
    var shake = el('div', 'env-shake');
    var ground = el('div', 'env-ground');
    var body = el('div', 'env-body');
    var cssW = container.clientWidth || 360;
    var W = bitmapWidth(cssW);
    function own(c, cls) { if (cls) c.className = cls; c.setAttribute('aria-hidden', 'true'); canvases.push(c); return c; }
    function art(cls, name) { var d = el('div', cls); d.appendChild(own(copy(layer(name, W)))); return d; }

    var back = art('env-layer env-back', 'back');
    var clip = el('div', 'env-clip');
    var wrap = el('div', 'env-letter-wrap');
    var sheet = el('div', 'env-letter');
    if (opts.letter) sheet.appendChild(opts.letter);
    wrap.appendChild(sheet);
    clip.appendChild(wrap);
    var pocket = art('env-layer env-pocket', 'pocket');
    var flapOut = el('div', 'env-flap env-flap-out'), flapIn = el('div', 'env-flap env-flap-in');
    var faceOut = own(copy(layer('flapOut', W)), 'env-face env-face-out');
    var faceIn = own(copy(layer('flapIn', W)), 'env-face env-face-in');
    flapOut.appendChild(faceOut); flapIn.appendChild(faceIn);

    var seal = el('div', 'env-seal');
    seal.setAttribute('role', 'button');
    seal.setAttribute('aria-label', 'Break the wax seal');
    var sealShadow = el('div', 'env-seal-shadow');
    var master = sealMaster(monogram, wax);
    var whole = own(copy(master), 'env-whole');
    var hv = halves(monogram, wax);
    var halfL = own(copy(hv[0]), 'env-half-l');
    var halfR = own(copy(hv[1]), 'env-half-r');
    var crack = own(copy(crackCanvas()), 'env-crack');
    var hint = el('div', 'env-hint');
    [hint, sealShadow, whole, halfL, halfR, crack].forEach(function (n) { seal.appendChild(n); });

    var glow = el('div', 'env-glow');
    var sparks = el('div', 'env-sparks');
    var sparkPool = [];
    for (var s = 0; s < 12; s++) { var sc = own(copy(star()), 'env-spark'); sparks.appendChild(sc); sparkPool.push(sc); }
    var stamp = null;

    [back, clip, pocket, flapIn, flapOut, glow, seal, sparks].forEach(function (n) { body.appendChild(n); });
    shake.appendChild(ground); shake.appendChild(body);
    stage.appendChild(dust); stage.appendChild(shake);

    function setStamp(on, animate) {
      if (!on) { if (stamp) { body.removeChild(stamp); stamp = null; } return; }
      if (stamp) return;
      stamp = el('div', 'env-stamp');
      stamp.setAttribute('role', 'img');
      stamp.setAttribute('aria-label', 'Kept');
      stamp.appendChild(own(copy(keptStamp())));
      body.appendChild(stamp);
      if (animate && !reducedMotion()) {
        timeline(stamp, 420, function (t) {
          var p = spring(t / 420, 6, 11);
          return { transform: 'scale(' + lerp(2.1, 1, p).toFixed(3) + ')', opacity: clamp01(t / 90) };
        }, []);
      }
    }
    setStamp(!!opts.kept);

    // ambient gold dust (compositor-only, literal values so WebKit can accelerate it)
    var dr = seeded('dust' + monogram);
    var still = reducedMotion();
    for (var i = 0; i < 12; i++) {
      var m = el('span', 'env-mote');
      var sz = (2 + dr() * 4).toFixed(1) + 'px';
      m.style.left = (4 + dr() * 92).toFixed(1) + '%';
      m.style.top = (30 + dr() * 68).toFixed(1) + '%';
      m.style.width = m.style.height = sz;
      var dx = ((dr() - 0.5) * 60).toFixed(0), dur = (6 + dr() * 7) * 1000, at = dr() * 12000;
      dust.appendChild(m);
      if (!still && m.animate) {
        var a = m.animate([
          { opacity: 0, transform: 'translate3d(0,0,0) scale(.6)' },
          { opacity: 0.9, offset: 0.15 }, { opacity: 0.35, offset: 0.55 }, { opacity: 0.8, offset: 0.8 },
          { opacity: 0, transform: 'translate3d(' + dx + 'px,-120px,0) scale(1.1)' }
        ], { duration: dur, iterations: Infinity });
        a.currentTime = at;
        loops.push(a);
      }
    }

    container.appendChild(stage);

    /* ---- geometry ---- */
    var G = { W: 0, H: 0, LH: 0, insideTop: 0, outY: 0, pad: 0 };
    function T(y, s) { return 'translate3d(0,' + y.toFixed(1) + 'px,0)' + (s != null && s !== 1 ? ' scale(' + s.toFixed(4) + ')' : ''); }

    function layout() {
      if (destroyed) return;
      var w = body.clientWidth || container.clientWidth || 360;
      var H = w * VB_H / VB_W;
      var LH = sheet.offsetHeight || H;
      var insideTop = 0.08 * H;                          // letter top while in pocket
      var outTop = Math.min(0.6 * H - LH, -0.42 * H);    // letter top when out (bottom tucked at 0.6H)
      var pad = Math.max(-outTop, 112 / VB_H * H) + 18;
      G = { W: w, H: H, LH: LH, insideTop: insideTop, outY: outTop - insideTop, pad: pad };
      stage.style.paddingTop = pad.toFixed(1) + 'px';
      // clip box: from top of stage down to 97% of envelope height
      var clipTop = -(pad + 30);
      clip.style.top = clipTop.toFixed(1) + 'px';
      wrap.style.top = (insideTop - clipTop).toFixed(1) + 'px';
      if (!busy) applyRest();
    }

    function applyRest() {
      var closed = state === 'closed';
      stage.classList.toggle('env-closed', closed);
      stage.classList.toggle('env-open', !closed);
      wrap.style.transform = closed ? T(0) : T(G.outY);
      clip.classList.toggle('env-front', !closed && letterFront);
      faceOut.style.transform = closed ? 'rotateX(0deg)' : 'rotateX(90deg)';
      faceOut.style.opacity = closed ? 1 : 0;
      faceIn.style.transform = closed ? 'rotateX(90deg)' : 'rotateX(180deg)';
      faceIn.style.opacity = closed ? 0 : 1;
      seal.style.opacity = closed ? 1 : 0;
      seal.style.transform = 'none';
      seal.style.pointerEvents = closed ? 'auto' : 'none';
      seal.tabIndex = closed ? 0 : -1;
      seal.setAttribute('aria-hidden', closed ? 'false' : 'true');
      seal.style.visibility = closed ? 'visible' : 'hidden';
      whole.style.opacity = 1;
      halfL.style.opacity = halfR.style.opacity = crack.style.opacity = 0;
      halfL.style.transform = halfR.style.transform = 'none';
      sealShadow.style.opacity = 1;
      glow.style.opacity = 0;
    }

    var ro = null;
    if (window.ResizeObserver) {
      ro = new ResizeObserver(function () { layout(); });
      ro.observe(body); ro.observe(sheet);
    } else {
      window.addEventListener('resize', layout);
    }
    layout();
    // fonts may change the letter height later
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);

    /* ---- effects ---- */
    function burst(n, spread, delay) {
      var r = seeded('b' + Date.now());
      for (var k = 0; k < n && k < sparkPool.length; k++) {
        var ang = (k / n) * Math.PI * 2 + r() * 0.5;
        var dist = spread * (0.55 + r() * 0.6);
        var x = Math.cos(ang) * dist, y = Math.sin(ang) * dist * 0.8 - spread * 0.1;
        var sc = 0.5 + r() * 0.9, rot = (r() - 0.5) * 180, dur = 560 + r() * 250;
        timeline(sparkPool[k], dur, (function (x, y, sc, rot, dur) {
          return function (t) {
            var u = t / dur, p = easeOut(u);
            return {
              transform: 'translate3d(' + (x * p).toFixed(1) + 'px,' + (y * p + 14 * u * u).toFixed(1) + 'px,0) scale(' + track(u, [[0, 0.2], [0.35, sc], [1, 0]]).toFixed(3) + ') rotate(' + (rot * p).toFixed(0) + 'deg)',
              opacity: track(u, [[0, 0], [0.2, 1], [0.7, 0.85], [1, 0]])
            };
          };
        })(x, y, sc, rot, dur), anims, delay + r() * 70);
      }
    }

    /* ---- sequences (one timeline each; all times in ms from the gesture) ---- */
    function begin() { stage.classList.add('env-busy'); seal.style.pointerEvents = 'none'; }
    function cancelAll() {
      var list = anims; anims = [];
      list.forEach(function (a) { try { a.cancel(); } catch (e) {} });
    }
    // Resolve when the sequence has run; a timer backs up onfinish (hidden tabs can stall it).
    function after(ms) {
      return new Promise(function (res) {
        settle = res;
        var probe = timeline(body, ms, function () { return { opacity: 1 }; }, anims);
        if (probe) probe.onfinish = res;
        later(res, ms + 250);
      });
    }

    function doSeal() {
      var H = G.H, outY = G.outY, lifted = outY - 0.07 * H;
      var TOTAL = 1430, DROP = 800, IMPACT = DROP + 230;
      begin();
      seal.style.visibility = 'visible';
      // 1. lift (anticipation), 2. slide into the pocket
      timeline(wrap, TOTAL, function (t) {
        var y = t < 160 ? lerp(outY, lifted, easeInOut(t / 160)) : lerp(lifted, 0, easeInOut((t - 160) / 420));
        return { transform: T(y) };
      }, anims);
      later(function () { letterFront = false; clip.classList.remove('env-front'); }, 160);
      // 3. flap closes: the lining turns down to edge-on, the outside continues and springs shut
      var SWAP = 600;
      timeline(faceIn, TOTAL, function (t) {
        return { transform: 'rotateX(' + lerp(180, 90, easeIn((t - 440) / (SWAP - 440))).toFixed(2) + 'deg)', opacity: t < SWAP ? 1 : 0 };
      }, anims);
      timeline(faceOut, TOTAL, function (t) {
        var p = spring((t - SWAP) / 330, 5.5, 7.5);
        return { transform: 'rotateX(' + lerp(90, 0, p).toFixed(2) + 'deg)', opacity: t < SWAP ? 0 : 1 };
      }, anims);
      // 4. wax drops, squashes and settles on a spring
      timeline(seal, TOTAL, function (t) {
        var u = t - DROP;
        if (u < 0) return { transform: 'translate3d(0,-150%,0) scale(1.6)', opacity: 0 };
        if (t < IMPACT) {
          var p = easeIn(u / (IMPACT - DROP));
          return { transform: 'translate3d(0,' + (-150 * (1 - p)).toFixed(1) + '%,0) scale(' + lerp(1.6, 1, p).toFixed(3) + ')', opacity: clamp01(u / 70) };
        }
        var v = (t - IMPACT) / 380, q = v >= 1 ? 0 : Math.exp(-4.2 * v) * Math.sin(v * 3 * Math.PI) * 0.22;
        return { transform: 'scale(' + (1 + q).toFixed(4) + ',' + (1 - q).toFixed(4) + ')', opacity: 1 };
      }, anims);
      timeline(sealShadow, TOTAL, function (t) {
        var p = easeIn((t - DROP) / (IMPACT - DROP));
        return { opacity: p, transform: 'scale(' + lerp(0.6, 1, p).toFixed(3) + ')' };
      }, anims);
      timeline(whole, TOTAL, function () { return { opacity: 1 }; }, anims);
      // impact: thud through the envelope, warm glow, gold sparks
      timeline(shake, 280, function (t) {
        var u = t / 280, k = u >= 1 ? 0 : Math.exp(-3.5 * u) * Math.sin(u * 2.5 * Math.PI);
        return { transform: 'translate3d(0,' + (5 * k).toFixed(2) + 'px,0) scale(' + (1 - 0.009 * k).toFixed(4) + ')' };
      }, anims, IMPACT);
      timeline(glow, 800, function (t) {
        var u = t / 800;
        return { transform: 'scale(' + lerp(0.5, 1.5, easeOut(u)).toFixed(3) + ')', opacity: track(u, [[0, 0], [0.25, 1], [1, 0]]) };
      }, anims, IMPACT);
      burst(12, G.W * 0.26, IMPACT);
      fx('flap', 690);
      fx('wax', IMPACT);
      fx('chime', TOTAL - 40);
      later(function () { stage.classList.remove('env-open'); }, SWAP);
      return after(TOTAL).then(function () { state = 'closed'; });
    }

    function doOpen() {
      var H = G.H, outY = G.outY, risen = outY - 0.14 * H;
      var TOTAL = 1280, CRACK = 260, FLAP = 350, SWAP = 520, RISE = 500, FRONT = 880;
      begin();
      // 1. wobble, then the wax gives way
      timeline(seal, TOTAL, function (t) {
        if (t < CRACK) {
          var u = t / CRACK;
          return { transform: 'rotate(' + (-6.5 * Math.sin(u * 3 * Math.PI) * (1 - u * 0.4)).toFixed(2) + 'deg) scale(' + (1 + 0.06 * u).toFixed(3) + ')', opacity: 1 };
        }
        return { transform: 'scale(' + lerp(1.06, 1, easeOut((t - CRACK) / 200)).toFixed(3) + ')', opacity: 1 };
      }, anims);
      timeline(whole, TOTAL, function (t) { return { opacity: t < CRACK ? 1 : 0 }; }, anims);
      // 2. the halves tip apart and fall
      function fall(node, dir, x, y, rot) {
        timeline(node, TOTAL, function (t) {
          var u = clamp01((t - CRACK) / 470), a = easeOut(u / 0.2), g = easeIn(u);
          return {
            transform: 'translate3d(' + (dir * (8 * a + (x - 8) * g)).toFixed(2) + '%,' + (-6 * a * (1 - g) + y * g).toFixed(2) + '%,0) rotate(' + (dir * (7 * a + (rot - 7) * g)).toFixed(2) + 'deg)',
            opacity: t < CRACK ? 0 : track(u, [[0, 1], [0.55, 1], [1, 0]])
          };
        }, anims);
      }
      fall(halfL, -1, 48, 106, 40);
      fall(halfR, 1, 52, 98, 34);
      timeline(crack, TOTAL, function (t) { return { opacity: t < CRACK ? 0 : 1 - clamp01((t - CRACK) / 110) }; }, anims);
      timeline(sealShadow, TOTAL, function (t) { return { opacity: 1 - easeOut((t - CRACK) / 200) }; }, anims);
      burst(8, G.W * 0.2, CRACK + 20);
      // 3. flap opens: outside tips up to edge-on, lining carries on and springs open
      timeline(faceOut, TOTAL, function (t) {
        return { transform: 'rotateX(' + lerp(0, 90, easeIn((t - FLAP) / (SWAP - FLAP))).toFixed(2) + 'deg)', opacity: t < SWAP ? 1 : 0 };
      }, anims);
      timeline(faceIn, TOTAL, function (t) {
        var p = spring((t - SWAP) / 380, 5.5, 7.5);
        return { transform: 'rotateX(' + lerp(90, 180, p).toFixed(2) + 'deg)', opacity: t < SWAP ? 0 : 1 };
      }, anims);
      // 4. the letter rises out of the pocket, 5. then comes forward and settles
      timeline(wrap, TOTAL, function (t) {
        if (t < FRONT) {
          var p = easeInOut((t - RISE) / (FRONT - RISE));
          return { transform: T(lerp(0, risen, p), lerp(1, 0.97, p)) };
        }
        var q = spring((t - FRONT) / (TOTAL - FRONT), 6, 8.5);
        return { transform: T(lerp(risen, outY, q), lerp(0.97, 1, q)) };
      }, anims);
      later(function () { letterFront = true; clip.classList.add('env-front'); }, FRONT);
      later(function () { stage.classList.remove('env-closed'); }, CRACK);
      fx('crack', CRACK);
      fx('flap', FLAP);
      fx('chime', TOTAL - 120);
      return after(TOTAL).then(function () { state = 'open'; letterFront = true; });
    }

    function run(target, fn) {
      if (destroyed) return Promise.resolve();
      if (busy) return busy.then(function () { return run(target, fn); });
      if (state === target) return Promise.resolve();
      if (reducedMotion() || !body.animate) {
        state = target;
        letterFront = target === 'open';
        applyRest();
        if (target === 'closed') fx('wax'); else fx('crack');
        return Promise.resolve();
      }
      layout();
      var done = function () {
        busy = null; settle = null;
        if (destroyed) return;
        stage.classList.remove('env-busy');
        applyRest();
        cancelAll(); // inline rest styles are in place, so dropping the fills does not flash
      };
      try { busy = fn().then(done, done); }
      catch (e) { state = target; done(); return Promise.resolve(); }
      return busy;
    }

    function tap() {
      if (opts.tapToOpen === false || state !== 'closed' || busy) return;
      if (typeof opts.onSealTap === 'function') opts.onSealTap(api); else api.open();
    }
    seal.addEventListener('click', tap);
    seal.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      seal.click(); // bubbles, so a host that listens on a wrapper gets it too
    });

    var api = {
      el: stage,
      letter: sheet,
      get state() { return state; },
      seal: function () { return run('closed', doSeal); },
      open: function () { return run('open', doOpen); },
      relayout: layout,
      setKept: function (on) { if (!destroyed) setStamp(!!on, true); },
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        cancelAll();
        loops.forEach(function (a) { try { a.cancel(); } catch (e) {} });
        timers.forEach(clearTimeout);
        if (settle) settle(); // never leave an awaiting caller hanging
        if (ro) ro.disconnect(); else window.removeEventListener('resize', layout);
        if (stage.parentNode) stage.parentNode.removeChild(stage);
        canvases.forEach(function (c) { c.width = c.height = 0; }); // iOS caps total canvas memory
      }
    };
    return api;
  }

  /* -------------------------------------------------------- thumb */
  var thumbCache = {};
  function thumbURL(monogram, w, kept) {
    var key = monogram + '|' + waxKey(w) + (kept ? '|k' : '');
    if (thumbCache[key]) return thumbCache[key];
    var c = canvas(VB_W, VB_H), g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.fillStyle = '#e6a99b'; g.fillRect(0, 0, VB_W, VB_H);
    fill(g, P_LEFT, linear(g, 0, 0, 145, 0, [0, '#efc0b3', 1, '#f6d3c9']));
    fill(g, P_RIGHT, linear(g, 290, 0, 145, 0, [0, '#e9b1a4', 1, '#f3cbc0']));
    fill(g, P_BOTTOM, linear(g, 0, 200, 0, 86, [0, '#eeb9ac', 0.75, '#f8dbd2', 1, '#fbe5de']));
    stroke(g, 'M0,200 L136,93 Q145,86 154,93 L290,200', 'rgba(255,246,240,.9)', 1.4);
    softShadow(g, 1, P_FLAP, 3.5, 2.6, 'rgba(58,10,20,.4)');
    fill(g, P_FLAP, linear(g, 0, 0, 0, 108, [0, '#f2c6ba', 0.55, '#f8dcd3', 1, '#fbe6df']));
    stroke(g, 'M0,0.6 L134,103.5 Q145,112 156,103.5 L290,0.6', 'rgba(255,248,244,.95)', 1.4);
    var sz = 0.27 * VB_W;
    g.drawImage(sealMaster(monogram, w), 145 - sz / 2, 98 - sz / 2, sz, sz);
    if (kept) g.drawImage(keptStamp(), 290 - 96, 200 - 92, 90, 90);
    return (thumbCache[key] = c.toDataURL('image/png'));
  }
  // `fast` is accepted for callers; every thumbnail is now a single cached bitmap.
  function thumb(opts) {
    injectCSS();
    opts = opts || {};
    var wrap = el('div', 'env-thumb');
    if (opts.width) wrap.style.width = typeof opts.width === 'number' ? opts.width + 'px' : opts.width;
    var img = el('img');
    img.alt = opts.kept ? 'Kept' : '';
    img.width = VB_W; img.height = VB_H;
    img.draggable = false;
    img.src = thumbURL(opts.monogram || 'A \u2665 J', waxOf(opts.wax), !!opts.kept);
    wrap.appendChild(img);
    if (opts.title) wrap.setAttribute('title', opts.title);
    return wrap;
  }

  window.Envelope = { create: create, thumb: thumb, sealBitmap: sealBitmap, WAX: WAX, prewarm: prewarm, version: '2.0' };

  // Paint the paper shortly after load, off the critical path.
  try {
    var warmSoon = function () { setTimeout(prewarm, 900); };
    if (document.readyState === 'complete') warmSoon(); else window.addEventListener('load', warmSoon);
  } catch (e) {}
})();
