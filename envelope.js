/* envelope.js — luxury wax-sealed envelope for "My promises".
   Classic script. Exposes window.Envelope = { create(container, opts), thumb(opts), prepare(opts), WAX, SPEED }.
   Animates only transform + opacity (Web Animations API). No external assets.

   Performance model (see PERF.md):
   - Every paper layer, the wax seal and the "kept" stamp are drawn ONCE into a bitmap (SVG -> Image -> <canvas>),
     cached per (part, wax, monogram, pixel width) and copied into each envelope. The paper grain is a pre-generated
     noise tile applied in that bitmap (no feTurbulence), and the back's drop shadow is baked in (no live box-shadow).
     Until a bitmap is ready (first envelope of a session only) the same art is shown as inline SVG.
   - Thumbnails with {fast:true} are one shared <img> per (wax, kept, monogram, width): a PNG blob once rasterized,
     the SVG data URL before that.
   - will-change is only set while an animation runs (.env-busy). */
(function () {
  'use strict';
  if (window.Envelope) return;

  var VB_W = 290, VB_H = 200;          // envelope viewBox (aspect 1.45)
  var FLAP_H = 112;                     // flap height in viewBox units (0.56 H)
  var uidN = 0;
  function uid(p) { uidN += 1; return 'env' + p + uidN; }

  function reducedMotion() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // force text (not emoji) presentation for hearts on iOS
  function textHeart(s) { return String(s).replace(/\u2665(?!\uFE0E)/g, '\u2665\uFE0E').replace(/\u2764(?!\uFE0E)/g, '\u2764\uFE0E'); }
  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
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

  /* ------------------------------------------------------------ wax palettes */
  // w: wax body (light, mid, dark) · d: pressed disc · r/k/kl: rim light/dark · t0/t1/t2: monogram shadow/highlight/face
  var WAX = {
    crimson: { w: ['#d8345f', '#a3123a', '#5e0820'], d: ['#b4194a', '#8e0e31', '#6d0a25'], r: '#ff9ab4', k: '#1e0008', kl: '#ffb0c4', sh: '#3c0414', dot: '#5a0620', dotl: '#ff9db6', t0: '#2a000c', t1: '#ffb3c6', t2: '#b8194a', hl: '#ffc2d2', sd: '40,0,10' },
    rosegold: { w: ['#f3c9b0', '#c98a72', '#7f4636'], d: ['#d79c84', '#b97b66', '#94594a'], r: '#fff0e4', k: '#4a1f15', kl: '#ffe6d6', sh: '#5a2a1e', dot: '#7a3f30', dotl: '#ffe1cf', t0: '#5a2a1e', t1: '#ffeadd', t2: '#bd7f69', hl: '#fff3ea', sd: '70,30,20' },
    navy: { w: ['#4d6db0', '#213a72', '#0b1737'], d: ['#2c4985', '#1b3062', '#101e44'], r: '#a9c2f5', k: '#030817', kl: '#b9cdf7', sh: '#060d24', dot: '#0b1533', dotl: '#9fb7ea', t0: '#040a1c', t1: '#c2d3f7', t2: '#2a4683', hl: '#cfdcf8', sd: '5,10,30' },
    emerald: { w: ['#35a97b', '#11704d', '#053822'], d: ['#1d875e', '#146445', '#0b422c'], r: '#9cebc6', k: '#011a0f', kl: '#aef0d0', sh: '#03241a', dot: '#063322', dotl: '#93e2bd', t0: '#021a10', t1: '#b4f2d4', t2: '#187c56', hl: '#c4f5dc', sd: '0,30,15' }
  };
  function waxOf(w) { return WAX[w] ? w : 'crimson'; }

  /* ---------------------------------------------------------------- CSS */
  var CSS = [
    '.env-stage{position:relative;width:100%;box-sizing:border-box;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;contain:layout style;}',
    '.env-stage *{box-sizing:border-box;}',
    '.env-shake{position:relative;width:100%;}',
    '.env-body{position:relative;width:100%;padding-top:' + (VB_H / VB_W * 100).toFixed(4) + '%;-webkit-perspective:1100px;perspective:1100px;-webkit-perspective-origin:50% 20%;perspective-origin:50% 20%;}',
    '.env-layer{position:absolute;left:0;top:0;width:100%;height:100%;}',
    '.env-layer>svg,.env-face>svg{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;display:block;}',
    '.env-bmp{position:absolute;display:block;max-width:none;pointer-events:none;}',
    '.env-back{z-index:0;border-radius:3px;box-shadow:0 28px 46px -18px rgba(0,0,0,.75),0 10px 18px -6px rgba(40,5,15,.55),0 0 0 .5px rgba(255,220,210,.25);}',
    '.env-back.env-baked{box-shadow:none;}',
    '.env-ground{position:absolute;left:4%;right:4%;bottom:-9%;height:20%;background:radial-gradient(50% 50% at 50% 50%,rgba(0,0,0,.6),rgba(0,0,0,0) 72%);pointer-events:none;}',
    '.env-clip{position:absolute;left:0;right:0;bottom:3%;overflow:hidden;z-index:2;pointer-events:none;}',
    '.env-clip.env-front{z-index:8;pointer-events:auto;}',
    '.env-letter-wrap{position:absolute;left:6%;width:88%;-webkit-transform-origin:50% 100%;transform-origin:50% 100%;}',
    '.env-letter{position:relative;background:#fffaf1;background-image:radial-gradient(120% 80% at 20% 0%,#fffdf8 0%,rgba(255,253,248,0) 60%),linear-gradient(180deg,#fffaf2,#f9efdf);border-radius:10px;padding:22px 20px 20px;color:#3a2328;box-shadow:inset 0 1px 0 rgba(255,255,255,.9),inset 0 0 0 1px rgba(190,150,110,.18),0 14px 30px -12px rgba(40,6,16,.55),0 2px 6px rgba(40,6,16,.18);}',
    '.env-letter:before{content:"";position:absolute;left:10px;right:10px;top:8px;height:1px;background:linear-gradient(90deg,rgba(185,113,107,0),rgba(185,113,107,.35),rgba(185,113,107,0));}',
    '.env-pocket{z-index:4;pointer-events:none;}',
    '.env-kept{position:absolute;z-index:6;left:71%;top:61%;width:21%;pointer-events:none;}',
    '.env-kept:after{content:"";display:block;padding-top:100%;}',
    '.env-kept>svg{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;display:block;}',
    /* the flap turns in 3D: both faces are hidden from behind, on their own plane, with an anti-aliased edge */
    '.env-flap{z-index:5;height:' + (FLAP_H / VB_H * 100).toFixed(4) + '%;-webkit-transform-origin:50% 0;transform-origin:50% 0;-webkit-transform-style:preserve-3d;transform-style:preserve-3d;pointer-events:none;}',
    '.env-face{position:absolute;left:0;top:0;width:100%;height:100%;-webkit-backface-visibility:hidden;backface-visibility:hidden;-webkit-transform:translateZ(0);transform:translateZ(0);outline:1px solid transparent;}',
    '.env-face-in{-webkit-transform:rotateX(180deg) translateZ(0);transform:rotateX(180deg) translateZ(0);}',
    '.env-seal{position:absolute;z-index:7;left:36.5%;top:29.4%;width:27%;-webkit-transform-origin:50% 70%;transform-origin:50% 70%;cursor:pointer;}',
    '.env-seal:after{content:"";display:block;padding-top:100%;}',
    '.env-seal-shadow{position:absolute;left:-6%;top:6%;width:112%;height:112%;background:radial-gradient(50% 50% at 50% 50%,rgba(40,0,10,.55),rgba(40,0,10,0) 70%);}',
    '.env-half{position:absolute;left:0;top:0;width:100%;height:100%;-webkit-backface-visibility:hidden;backface-visibility:hidden;}',
    '.env-half svg{width:100%;height:100%;display:block;overflow:visible;}',
    '.env-half-l{-webkit-clip-path:polygon(-20% -20%,52% -20%,52% 0,47% 18%,55% 33%,46% 50%,54% 66%,47% 82%,52% 100%,52% 120%,-20% 120%);clip-path:polygon(-20% -20%,52% -20%,52% 0,47% 18%,55% 33%,46% 50%,54% 66%,47% 82%,52% 100%,52% 120%,-20% 120%);-webkit-transform-origin:30% 60%;transform-origin:30% 60%;}',
    '.env-half-r{-webkit-clip-path:polygon(50.6% -20%,120% -20%,120% 120%,50.6% 120%,50.6% 100%,45.6% 82%,52.6% 66%,44.6% 50%,53.6% 33%,45.6% 18%,50.6% 0);clip-path:polygon(50.6% -20%,120% -20%,120% 120%,50.6% 120%,50.6% 100%,45.6% 82%,52.6% 66%,44.6% 50%,53.6% 33%,45.6% 18%,50.6% 0);-webkit-transform-origin:70% 60%;transform-origin:70% 60%;}',
    '.env-seal.env-intact .env-half-l{-webkit-clip-path:none;clip-path:none;}.env-seal.env-intact .env-half-r{visibility:hidden;}',
    '.env-crack{position:absolute;left:0;top:0;width:100%;height:100%;opacity:0;overflow:visible;}',
    '.env-hint{position:absolute;left:-14%;top:-14%;width:128%;height:128%;border-radius:50%;border:1.5px solid rgba(255,214,170,.75);opacity:0;pointer-events:none;}',
    '.env-stage.env-closed:not(.env-busy) .env-hint{-webkit-animation:env-pulse 2.4s cubic-bezier(.2,.6,.3,1) infinite;animation:env-pulse 2.4s cubic-bezier(.2,.6,.3,1) infinite;}',
    '@-webkit-keyframes env-pulse{0%{opacity:0;-webkit-transform:scale(.82)}25%{opacity:.85}70%,100%{opacity:0;-webkit-transform:scale(1.25)}}',
    '@keyframes env-pulse{0%{opacity:0;transform:scale(.82)}25%{opacity:.85}70%,100%{opacity:0;transform:scale(1.25)}}',
    '.env-glow{position:absolute;z-index:6;left:15%;top:-8%;width:70%;padding-top:70%;border-radius:50%;background:radial-gradient(50% 50% at 50% 50%,rgba(255,226,170,.75),rgba(255,190,150,.28) 45%,rgba(255,180,150,0) 70%);opacity:0;pointer-events:none;}',
    '.env-sparks{position:absolute;z-index:9;left:50%;top:49%;width:0;height:0;pointer-events:none;}',
    '.env-spark{position:absolute;left:-7px;top:-7px;width:14px;height:14px;opacity:0;}',
    '.env-spark svg{width:100%;height:100%;display:block;}',
    '.env-dust{position:absolute;left:-4%;right:-4%;top:0;bottom:-6%;pointer-events:none;overflow:hidden;}',
    '.env-mote{position:absolute;width:4px;height:4px;border-radius:50%;background:radial-gradient(circle,#fff6dc 0%,#f2cf8c 45%,rgba(242,207,140,0) 72%);opacity:0;-webkit-animation:env-float linear infinite;animation:env-float linear infinite;}',
    '@-webkit-keyframes env-float{0%{opacity:0;-webkit-transform:translate3d(0,0,0) scale(.6)}15%{opacity:.9}55%{opacity:.35}80%{opacity:.8}100%{opacity:0;-webkit-transform:translate3d(var(--dx,10px),-120px,0) scale(1.1)}}',
    '@keyframes env-float{0%{opacity:0;transform:translate3d(0,0,0) scale(.6)}15%{opacity:.9}55%{opacity:.35}80%{opacity:.8}100%{opacity:0;transform:translate3d(var(--dx,10px),-120px,0) scale(1.1)}}',
    /* layers are promoted only while something moves; .env-busy is removed when the sequence ends */
    '.env-busy .env-letter-wrap,.env-busy .env-seal,.env-busy .env-half,.env-busy .env-shake,.env-busy .env-glow,.env-busy .env-seal-shadow{will-change:transform,opacity;}',
    '.env-busy .env-flap{will-change:transform;}',
    '@media (prefers-reduced-motion:reduce){.env-mote,.env-hint{-webkit-animation:none!important;animation:none!important;opacity:0!important;}}',
    /* thumbnail */
    '.env-thumb{display:inline-block;position:relative;width:120px;line-height:0;border-radius:4px;box-shadow:0 8px 16px -8px rgba(0,0,0,.7),0 2px 4px rgba(30,4,12,.45);transition:transform .25s cubic-bezier(.2,.8,.3,1);}',
    '.env-thumb svg{width:100%;height:auto;display:block;overflow:visible;}',
    '.env-thumb-fast{contain:layout paint;}',
    '.env-thumb-fast img{display:block;width:100%;height:auto;-webkit-user-drag:none;-webkit-touch-callout:none;}',
    '@media (hover:hover){.env-thumb:hover{transform:translateY(-2px) rotate(-1deg);}}'
  ].join('\n');

  function injectCSS() {
    if (document.getElementById('envelope-css')) return;
    var s = document.createElement('style');
    s.id = 'envelope-css';
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  /* ---------------------------------------------------- SVG builders */
  // Builders return the INNER markup of an <svg>; svgTag() wraps it for inline use, rasterSVG() for a bitmap.
  function svgTag(vw, vh, inner, par) {
    return '<svg viewBox="0 0 ' + vw + ' ' + vh + '"' + (par ? ' preserveAspectRatio="' + par + '"' : '') + ' aria-hidden="true">' + inner + '</svg>';
  }
  function paperDefs(id) {
    return '' +
      '<linearGradient id="' + id + 'pv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f9e0d8"/><stop offset="1" stop-color="#eab3a6"/></linearGradient>' +
      '<linearGradient id="' + id + 'pl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#efc0b3"/><stop offset="1" stop-color="#f6d3c9"/></linearGradient>' +
      '<linearGradient id="' + id + 'pr" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#e9b1a4"/><stop offset="1" stop-color="#f3cbc0"/></linearGradient>' +
      '<linearGradient id="' + id + 'pb" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#eeb9ac"/><stop offset=".75" stop-color="#f8dbd2"/><stop offset="1" stop-color="#fbe5de"/></linearGradient>' +
      '<filter id="' + id + 'bl" x="-10%" y="-20%" width="120%" height="140%"><feGaussianBlur stdDeviation="2.2"/></filter>';
  }

  // the pocket: side flaps + bottom flap
  var P_LEFT = 'M0,1.5 L131,94 Q138,100 131,106 L0,198.5 Z';
  var P_RIGHT = 'M290,1.5 L159,94 Q152,100 159,106 L290,198.5 Z';
  var P_BOTTOM = 'M0,200 L136,93 Q145,86 154,93 L290,200 Z';
  var P_FLAP = 'M0,0 L290,0 L156,103.5 Q145,112 134,103.5 Z';
  var P_FLAP_IN = 'M10,0 L280,0 L154,96.5 Q145,103 136,96.5 Z';

  function pocketInner(id) {
    return '<defs>' + paperDefs(id) + '</defs>' +
      // soft shadow the pocket edges cast onto the letter / lining
      '<g opacity=".26" filter="url(#' + id + 'bl)"><path d="M0,-2 L134,92 L145,86 L156,92 L290,-2" fill="none" stroke="#3a0a14" stroke-width="3.5" transform="translate(0,-2)"/></g>' +
      '<path d="' + P_LEFT + '" fill="url(#' + id + 'pl)"/>' +
      '<path d="' + P_RIGHT + '" fill="url(#' + id + 'pr)"/>' +
      // shadow of bottom flap on side flaps
      '<g opacity=".3" filter="url(#' + id + 'bl)"><path d="M0,200 L136,91 Q145,84 154,91 L290,200" fill="none" stroke="#5a1420" stroke-width="3" transform="translate(0,-2)"/></g>' +
      '<path d="' + P_BOTTOM + '" fill="url(#' + id + 'pb)"/>' +
      // crisp edge highlights
      '<path d="M0,1.5 L131,94 Q138,100 131,106 L0,198.5" fill="none" stroke="rgba(255,240,234,.55)" stroke-width=".9" vector-effect="non-scaling-stroke"/>' +
      '<path d="M290,1.5 L159,94 Q152,100 159,106 L290,198.5" fill="none" stroke="rgba(255,240,234,.45)" stroke-width=".9" vector-effect="non-scaling-stroke"/>' +
      '<path d="M0,200 L136,93 Q145,86 154,93 L290,200" fill="none" stroke="rgba(255,246,240,.85)" stroke-width="1" vector-effect="non-scaling-stroke"/>' +
      '<path d="M1,199.5 L136,93.8 Q145,87 154,93.8 L289,199.5" fill="none" stroke="rgba(150,60,55,.22)" stroke-width="1" vector-effect="non-scaling-stroke" transform="translate(0,1.2)"/>' +
      // gold foil hairline along the bottom border
      '<rect x="0" y="198.6" width="290" height="1.4" fill="rgba(184,120,96,.35)"/>';
  }

  function liningDefs(id) {
    return '' +
      '<linearGradient id="' + id + 'gd" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fbeed3"/><stop offset=".35" stop-color="#ecd09e"/><stop offset=".55" stop-color="#f8e6c2"/><stop offset=".8" stop-color="#d7b277"/><stop offset="1" stop-color="#f0d8a8"/></linearGradient>' +
      '<pattern id="' + id + 'dg" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(40)"><rect width="5" height="5" fill="none"/><line x1="0" y1="0" x2="0" y2="5" stroke="rgba(140,96,40,.22)" stroke-width=".8"/></pattern>' +
      '<pattern id="' + id + 'ht" width="26" height="22" patternUnits="userSpaceOnUse"><path d="M13,14 C9,10.5 7,9 7,7.2 C7,5.8 8.2,4.8 9.5,4.8 C10.6,4.8 12.2,5.6 13,6.9 C13.8,5.6 15.4,4.8 16.5,4.8 C17.8,4.8 19,5.8 19,7.2 C19,9 17,10.5 13,14 Z" fill="rgba(176,120,60,.16)"/></pattern>';
  }

  // baked: also draw the drop shadow the CSS box-shadow gives the inline version (bitmap only)
  function backInner(id, baked) {
    return '<defs>' + paperDefs(id) + liningDefs(id) +
      '<linearGradient id="' + id + 'in" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d99383"/><stop offset="1" stop-color="#c77a6c"/></linearGradient>' +
      '<linearGradient id="' + id + 'ts" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgba(60,10,20,.28)"/><stop offset="1" stop-color="rgba(60,10,20,0)"/></linearGradient>' +
      (baked ? '<filter id="' + id + 'sa" x="-30%" y="-30%" width="160%" height="170%"><feGaussianBlur stdDeviation="17"/></filter><filter id="' + id + 'sb" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur stdDeviation="7"/></filter>' : '') +
      '</defs>' +
      (baked ? '<rect x="14" y="38" width="262" height="168" rx="8" fill="rgba(0,0,0,.72)" filter="url(#' + id + 'sa)"/>' +
        '<rect x="5" y="13" width="280" height="190" rx="4" fill="rgba(40,5,15,.5)" filter="url(#' + id + 'sb)"/>' +
        '<rect x="-.4" y="-.4" width="290.8" height="200.8" rx="2.4" fill="rgba(255,220,210,.25)"/>' : '') +
      '<rect width="290" height="200" rx="2" fill="url(#' + id + 'in)"/>' +
      '<rect x="9" y="7" width="272" height="186" rx="2" fill="url(#' + id + 'gd)"/>' +
      '<rect x="9" y="7" width="272" height="186" fill="url(#' + id + 'dg)"/>' +
      '<rect x="9" y="7" width="272" height="186" fill="url(#' + id + 'ht)"/>' +
      '<rect x="9" y="7" width="272" height="186" fill="none" stroke="rgba(150,100,40,.35)" stroke-width=".8" vector-effect="non-scaling-stroke"/>' +
      '<rect width="290" height="34" fill="url(#' + id + 'ts)"/>';
  }

  function flapOutInner(id) {
    return '<defs>' + paperDefs(id) +
      '<linearGradient id="' + id + 'fv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f2c6ba"/><stop offset=".55" stop-color="#f8dcd3"/><stop offset="1" stop-color="#fbe6df"/></linearGradient></defs>' +
      '<g opacity=".42" filter="url(#' + id + 'bl)"><path d="' + P_FLAP + '" fill="#3a0a14" transform="translate(0,3.5)"/></g>' +
      '<path d="' + P_FLAP + '" fill="url(#' + id + 'fv)"/>' +
      '<path d="M0,0.4 L134,103.5 Q145,112 156,103.5 L290,0.4" fill="none" stroke="rgba(255,248,244,.9)" stroke-width="1" vector-effect="non-scaling-stroke"/>' +
      '<rect width="290" height="1.2" fill="rgba(140,60,55,.25)"/>';
  }

  function flapInInner(id) {
    return '<defs>' + paperDefs(id) + liningDefs(id) + '</defs>' +
      '<path d="' + P_FLAP + '" fill="#e3a596"/>' +
      '<path d="' + P_FLAP_IN + '" fill="url(#' + id + 'gd)"/>' +
      '<path d="' + P_FLAP_IN + '" fill="url(#' + id + 'dg)"/>' +
      '<path d="' + P_FLAP_IN + '" fill="url(#' + id + 'ht)"/>' +
      '<path d="' + P_FLAP_IN + '" fill="none" stroke="rgba(150,100,40,.4)" stroke-width=".8" vector-effect="non-scaling-stroke"/>';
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

  var MONO_FONT = "'Snell Roundhand','Apple Chancery','Palatino','Georgia',serif";

  // returns inner markup of a 200x200 seal (so it can be embedded); ids unique
  function sealInner(id, monogram, seedStr, wax) {
    var c = WAX[waxOf(wax)];
    var rand = seeded(seedStr || monogram || 'seal');
    var outer = blobPath(rand, 92);
    var rim = blobPath(rand, 80);
    var m = esc(textHeart(monogram || '\u2665'));
    var len = (monogram || '').replace(/\s/g, '').length;
    var fs = len <= 1 ? 64 : len <= 3 ? 44 : len <= 5 ? 34 : 26;
    var txt = function (fill, dx, dy, extra) {
      return '<text x="' + (100 + dx) + '" y="' + (100 + dy) + '" text-anchor="middle" dominant-baseline="central" font-family="' + MONO_FONT.replace(/"/g, '') + '" font-style="italic" font-weight="600" font-size="' + fs + '" fill="' + fill + '"' + (extra || '') + '>' + m + '</text>';
    };
    return '<defs>' +
      '<radialGradient id="' + id + 'w" cx="38%" cy="30%" r="75%"><stop offset="0" stop-color="' + c.w[0] + '"/><stop offset=".42" stop-color="' + c.w[1] + '"/><stop offset="1" stop-color="' + c.w[2] + '"/></radialGradient>' +
      '<radialGradient id="' + id + 'd" cx="62%" cy="68%" r="70%"><stop offset="0" stop-color="' + c.d[0] + '"/><stop offset=".6" stop-color="' + c.d[1] + '"/><stop offset="1" stop-color="' + c.d[2] + '"/></radialGradient>' +
      '<radialGradient id="' + id + 's" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>' +
      '<linearGradient id="' + id + 'r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + c.r + '" stop-opacity=".55"/><stop offset=".5" stop-color="' + c.r + '" stop-opacity="0"/><stop offset="1" stop-color="' + c.k + '" stop-opacity=".55"/></linearGradient>' +
      '<linearGradient id="' + id + 'k" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + c.k + '" stop-opacity=".6"/><stop offset=".5" stop-color="' + c.k + '" stop-opacity="0"/><stop offset="1" stop-color="' + c.kl + '" stop-opacity=".55"/></linearGradient>' +
      '</defs>' +
      '<path d="' + outer + '" fill="' + c.sh + '" opacity=".55" transform="translate(2.5,4)"/>' +
      '<path d="' + outer + '" fill="url(#' + id + 'w)"/>' +
      '<path d="' + outer + '" fill="none" stroke="url(#' + id + 'r)" stroke-width="2.2"/>' +
      '<path d="' + rim + '" fill="none" stroke="url(#' + id + 'k)" stroke-width="3" opacity=".8"/>' +
      '<circle cx="100" cy="100" r="64" fill="url(#' + id + 'd)"/>' +
      '<circle cx="100" cy="100" r="64" fill="none" stroke="url(#' + id + 'k)" stroke-width="4.5"/>' +
      '<circle cx="100" cy="100" r="55" fill="none" stroke="' + c.dot + '" stroke-opacity=".55" stroke-width="1.2" stroke-dasharray="1.2 3.6" stroke-linecap="round"/>' +
      '<circle cx="100" cy="100" r="55.8" fill="none" stroke="' + c.dotl + '" stroke-opacity=".25" stroke-width=".8" stroke-dasharray="1.2 3.6" stroke-linecap="round"/>' +
      txt(c.t0, 1.8, 2.4, ' opacity=".75"') +
      txt(c.t1, -1.1, -1.3, ' opacity=".85"') +
      txt(c.t2, 0, 0) +
      '<ellipse cx="70" cy="58" rx="30" ry="17" fill="url(#' + id + 's)" transform="rotate(-32 70 58)" opacity=".7"/>' +
      '<ellipse cx="62" cy="52" rx="7" ry="3.2" fill="#fff" opacity=".55" transform="rotate(-35 62 52)"/>' +
      '<path d="M150,150 Q165,132 168,110" fill="none" stroke="' + c.hl + '" stroke-opacity=".35" stroke-width="2.5" stroke-linecap="round"/>';
  }

  function sealSVG(monogram, wax) {
    return svgTag(200, 200, sealInner(uid('s'), monogram, monogram, wax));
  }

  // small round gold-foil "kept" stamp, 100x100
  function keptInner(id) {
    return '<defs><linearGradient id="' + id + 'g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fbeccb"/><stop offset=".4" stop-color="#d9a868"/><stop offset=".62" stop-color="#f7dfa9"/><stop offset="1" stop-color="#a4702f"/></linearGradient></defs>' +
      '<g transform="rotate(-14 50 50)">' +
      '<circle cx="51" cy="52.5" r="45" fill="rgba(70,30,10,.22)"/>' +
      '<circle cx="50" cy="50" r="45" fill="rgba(255,244,222,.28)" stroke="url(#' + id + 'g)" stroke-width="5"/>' +
      '<circle cx="50" cy="50" r="36.5" fill="none" stroke="url(#' + id + 'g)" stroke-width="1.3" stroke-dasharray="2.2 2.8"/>' +
      '<text x="50" y="49" text-anchor="middle" font-family="Didot,Georgia,serif" font-weight="700" font-size="18" letter-spacing="1.5" fill="#8e5a22" stroke="#fff3da" stroke-opacity=".35" stroke-width=".6">KEPT</text>' +
      '<path d="M50,72 C44,67.5 40.5,64.5 40.5,60.8 C40.5,58.3 42.4,56.6 44.6,56.6 C46.6,56.6 48.4,57.8 50,60 C51.6,57.8 53.4,56.6 55.4,56.6 C57.6,56.6 59.5,58.3 59.5,60.8 C59.5,64.5 56,67.5 50,72 Z" fill="url(#' + id + 'g)"/>' +
      '</g>';
  }

  function starSVG() {
    return '<svg viewBox="0 0 20 20"><path d="M10,0 C10.8,6.5 13.5,9.2 20,10 C13.5,10.8 10.8,13.5 10,20 C9.2,13.5 6.5,10.8 0,10 C6.5,9.2 9.2,6.5 10,0 Z" fill="#ffe9b8"/><circle cx="10" cy="10" r="2.2" fill="#fff"/></svg>';
  }

  function thumbInner(p, s, k, monogram, wax, kept) {
    // seal centred at (145, 98), size 0.27W = 78.3
    var sz = 0.27 * VB_W, sx = 145 - sz / 2, sy = 98 - sz / 2;
    return '<defs>' + paperDefs(p) +
      '<linearGradient id="' + p + 'fv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f2c6ba"/><stop offset=".55" stop-color="#f8dcd3"/><stop offset="1" stop-color="#fbe6df"/></linearGradient></defs>' +
      '<rect width="290" height="200" rx="3" fill="#e6a99b"/>' +
      '<path d="' + P_LEFT + '" fill="url(#' + p + 'pl)"/><path d="' + P_RIGHT + '" fill="url(#' + p + 'pr)"/>' +
      '<path d="' + P_BOTTOM + '" fill="url(#' + p + 'pb)"/>' +
      '<path d="M0,200 L136,93 Q145,86 154,93 L290,200" fill="none" stroke="rgba(255,246,240,.9)" stroke-width="1.4"/>' +
      '<g opacity=".4" filter="url(#' + p + 'bl)"><path d="' + P_FLAP + '" fill="#3a0a14" transform="translate(0,3.5)"/></g>' +
      '<path d="' + P_FLAP + '" fill="url(#' + p + 'fv)"/>' +
      '<path d="M0,0.6 L134,103.5 Q145,112 156,103.5 L290,0.6" fill="none" stroke="rgba(255,248,244,.95)" stroke-width="1.4"/>' +
      '<svg x="' + sx + '" y="' + sy + '" width="' + sz + '" height="' + sz + '" viewBox="0 0 200 200" overflow="visible">' + sealInner(s, monogram, monogram, wax) + '</svg>' +
      (kept ? '<svg x="203" y="120" width="68" height="68" viewBox="0 0 100 100" overflow="visible">' + keptInner(k) + '</svg>' : '');
  }

  /* ------------------------------------------------- bitmap cache */
  // SVG -> Image -> <canvas>, once per key. Every step is its own task (image load), so no long task.
  var canRaster = (function () { try { var c = document.createElement('canvas'); return !!(c.getContext && c.getContext('2d') && window.Image); } catch (e) { return false; } })();
  var masters = {}, pend = {};
  function pxScale() { return Math.min(3, Math.max(1, window.devicePixelRatio || 1)); }
  function bucket(px) { return Math.max(128, Math.ceil(px / 128) * 128); }

  // a fine paper-grain tile, generated once (replaces the live feTurbulence filter)
  var grainTile = null;
  function grain(g, w, h, k) {
    try {
      if (!grainTile) {
        var n = 96, t = document.createElement('canvas'); t.width = t.height = n;
        var tg = t.getContext('2d'), d = tg.createImageData(n, n), r = seeded('paper-grain');
        for (var i = 0; i < n * n; i++) {
          var v = r() * 0.55 + r() * 0.45;                          // two octaves of value noise
          var a = Math.max(0, Math.min(1, 1.05 - 1.4 * v)) * 0.14;  // the old feColorMatrix alpha row, at the old .14 opacity
          d.data[i * 4] = 115; d.data[i * 4 + 1] = 46; d.data[i * 4 + 2] = 41; d.data[i * 4 + 3] = Math.round(a * 255);
        }
        tg.putImageData(d, 0, 0); grainTile = t;
      }
      g.save();
      g.globalCompositeOperation = 'source-atop';      // only on the paper already drawn
      var sc = Math.max(1, k * 0.75);                  // ~1 grain per viewBox unit, like baseFrequency 1.1
      g.scale(sc, sc);
      g.fillStyle = g.createPattern(grainTile, 'repeat');
      g.fillRect(0, 0, w / sc, h / sc);
      g.restore();
    } catch (e) {}
  }

  // spec: {inner, vw, vh, pad, k (device px per viewBox unit), cssW (css px of the whole viewBox width), grain, par}
  function rasterSVG(sp) {
    var unitsPerCss = sp.vw / sp.cssW;
    var inner = sp.inner.replace(/stroke-width="([\d.]+)" vector-effect="non-scaling-stroke"/g, function (m, w) { return 'stroke-width="' + (+w * unitsPerCss).toFixed(3) + '"'; });
    var W = Math.round((sp.vw + 2 * sp.pad) * sp.k), H = Math.round((sp.vh + 2 * sp.pad) * sp.k);
    return { w: W, h: H, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="' + (-sp.pad) + ' ' + (-sp.pad) + ' ' + (sp.vw + 2 * sp.pad) + ' ' + (sp.vh + 2 * sp.pad) + '" preserveAspectRatio="none">' + inner + '</svg>' };
  }
  function svgURL(svg) { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); }

  function master(key, make) {
    if (masters[key]) return Promise.resolve(masters[key]);
    if (pend[key]) return pend[key];
    if (!canRaster) return Promise.resolve(null);
    pend[key] = new Promise(function (res) {
      var sp = make(), r = rasterSVG(sp), img = new Image();
      img.onload = function () {
        try {
          var c = document.createElement('canvas'); c.width = r.w; c.height = r.h;
          var g = c.getContext('2d');
          g.drawImage(img, 0, 0, r.w, r.h);
          if (sp.grain) grain(g, r.w, r.h, sp.k);
          c._pad = sp.pad; c._vw = sp.vw; c._vh = sp.vh;
          masters[key] = c; res(c);
        } catch (e) { res(null); }
      };
      img.onerror = function () { res(null); };
      img.src = svgURL(r.svg);
    });
    return pend[key];
  }
  // a copy of a master, placed so its viewBox matches the layer box (the padding hangs outside)
  function bitmapOf(m) {
    var c = document.createElement('canvas');
    c.width = m.width; c.height = m.height;
    try { c.getContext('2d').drawImage(m, 0, 0); } catch (e) { return null; }
    c.className = 'env-bmp';
    c.setAttribute('aria-hidden', 'true');
    var s = c.style, p = m._pad;
    s.left = (-p / m._vw * 100).toFixed(4) + '%'; s.top = (-p / m._vh * 100).toFixed(4) + '%';
    s.width = ((m._vw + 2 * p) / m._vw * 100).toFixed(4) + '%'; s.height = ((m._vh + 2 * p) / m._vh * 100).toFixed(4) + '%';
    return c;
  }

  // the bitmap parts of a full envelope at a pixel width
  function partsFor(pxW, cssW, wax, monogram, kept) {
    var k = pxW / VB_W, sealPx = pxW * 0.27, keptPx = pxW * 0.21;
    var list = [
      { name: 'back', key: 'back|' + pxW, make: function () { return { inner: backInner('rb', true), vw: VB_W, vh: VB_H, pad: 44, k: k, cssW: cssW }; } },
      { name: 'pocket', key: 'pocket|' + pxW, make: function () { return { inner: pocketInner('rp'), vw: VB_W, vh: VB_H, pad: 6, k: k, cssW: cssW, grain: true }; } },
      { name: 'fo', key: 'fo|' + pxW, make: function () { return { inner: flapOutInner('ro'), vw: VB_W, vh: FLAP_H, pad: 10, k: k, cssW: cssW, grain: true }; } },
      { name: 'fi', key: 'fi|' + pxW, make: function () { return { inner: flapInInner('ri'), vw: VB_W, vh: FLAP_H, pad: 2, k: k, cssW: cssW }; } },
      { name: 'seal', key: 'seal|' + wax + '|' + monogram + '|' + pxW, make: function () { return { inner: sealInner('rs', monogram, monogram, wax), vw: 200, vh: 200, pad: 10, k: sealPx / 200, cssW: cssW * 0.27 }; } }
    ];
    if (kept) list.push({ name: 'kept', key: 'kept|' + pxW, make: function () { return { inner: keptInner('rk'), vw: 100, vh: 100, pad: 6, k: keptPx / 100, cssW: cssW * 0.21 }; } });
    return list;
  }

  /* Warm the bitmap cache for an envelope that will be shown soon (e.g. at boot). Returns a promise. */
  function prepare(opts) {
    opts = opts || {};
    var cssW = opts.width || Math.min(420, (window.innerWidth || 390) * 0.86);
    var pxW = bucket(cssW * pxScale());
    var parts = partsFor(pxW, cssW, waxOf(opts.wax), opts.monogram || 'A \u2665 J', opts.kept !== false);
    // one part per task: keeps every task short
    return parts.reduce(function (p, part) { return p.then(function () { return master(part.key, part.make); }); }, Promise.resolve()).then(function () { return true; });
  }

  /* ---------------------------------------------- animation helpers */
  var SPEED = 0.62; // <1 = faster
  function play(node, frames, o, list) {
    if (!node.animate) {
      var lf = frames[frames.length - 1];
      if (lf.transform != null) node.style.transform = lf.transform;
      if (lf.opacity != null) node.style.opacity = lf.opacity;
      return Promise.resolve();
    }
    var opts = { duration: 400, easing: 'linear', fill: 'both' };
    for (var k in o) opts[k] = o[k];
    opts.duration *= SPEED; if (opts.delay) opts.delay *= SPEED;
    var a = node.animate(frames, opts);
    if (list) list.push(a);
    return new Promise(function (res) {
      var done = function () {
        var last = frames[frames.length - 1];
        if (last.transform != null) node.style.transform = last.transform;
        if (last.opacity != null) node.style.opacity = String(last.opacity);
        try { a.cancel(); } catch (e) {}
        if (list) { var i = list.indexOf(a); if (i >= 0) list.splice(i, 1); }
        res();
      };
      a.onfinish = done;
      a.oncancel = function () { if (list) { var i = list.indexOf(a); if (i >= 0) list.splice(i, 1); } res(); };
    });
  }

  /* Precomputed damped spring (mass 1): returns {frames, duration} where map(x) builds a keyframe for progress x
     (0 → 1, overshooting). Keyframes are sampled at ~60 Hz and played with linear easing between them. */
  var springCache = {};
  function spring(map, stiffness, damping) {
    var ck = stiffness + '/' + damping, pts = springCache[ck];
    if (!pts) {
      var x = 0, v = 0, t = 0, dt = 1 / 240; pts = [[0, 0]];
      while (t < 3) {
        for (var i = 0; i < 4; i++) { var a = -stiffness * (x - 1) - damping * v; v += a * dt; x += v * dt; t += dt; }
        pts.push([t, x]);
        if (Math.abs(x - 1) < 0.002 && Math.abs(v) < 0.02) break;
      }
      pts[pts.length - 1][1] = 1;
      springCache[ck] = pts;
    }
    var dur = pts[pts.length - 1][0], frames = [];
    for (var j = 0; j < pts.length; j++) {
      var f = map(pts[j][1]); f.offset = j === pts.length - 1 ? 1 : +(pts[j][0] / dur).toFixed(4);
      frames.push(f);
    }
    return { frames: frames, duration: dur * 1000 };
  }

  /* ------------------------------------------------------- create */
  function create(container, opts) {
    injectCSS();
    opts = opts || {};
    var monogram = opts.monogram || 'A \u2665 J';
    var wax = waxOf(opts.wax);
    var kept = !!opts.kept;
    var sfx = opts.sfx || {};
    var state = opts.state === 'closed' ? 'closed' : 'open';
    var anims = [], timers = [], busy = null, destroyed = false;
    var letterFront = false; // letter in front of pocket (readable)

    function fx(name) { try { if (sfx && typeof sfx[name] === 'function') sfx[name](); } catch (e) {} }
    function wait(ms) { return new Promise(function (r) { timers.push(setTimeout(r, ms * SPEED)); }); }

    var stage = el('div', 'env-stage');
    stage.setAttribute('data-wax', wax);
    var dust = el('div', 'env-dust');
    var shake = el('div', 'env-shake');
    var ground = el('div', 'env-ground');
    var body = el('div', 'env-body');

    var back = el('div', 'env-layer env-back');
    var clip = el('div', 'env-clip');
    var wrap = el('div', 'env-letter-wrap');
    var sheet = el('div', 'env-letter');
    if (opts.letter) sheet.appendChild(opts.letter);
    wrap.appendChild(sheet);
    clip.appendChild(wrap);
    var pocket = el('div', 'env-layer env-pocket');
    var flap = el('div', 'env-layer env-flap');
    var faceOut = el('div', 'env-face env-face-out');
    var faceIn = el('div', 'env-face env-face-in');
    flap.appendChild(faceOut); flap.appendChild(faceIn);
    var keptEl = null;

    var C = WAX[wax];
    var seal = el('div', 'env-seal');
    seal.setAttribute('role', 'button');
    seal.setAttribute('aria-label', 'Break the wax seal');
    var sealShadow = el('div', 'env-seal-shadow');
    if (wax !== 'crimson') sealShadow.style.background = 'radial-gradient(50% 50% at 50% 50%,rgba(' + C.sd + ',.55),rgba(' + C.sd + ',0) 70%)';
    var halfL = el('div', 'env-half env-half-l');
    var halfR = el('div', 'env-half env-half-r');
    var crack = el('div', 'env-crack', '<svg viewBox="0 0 200 200" width="100%" height="100%" style="overflow:visible"><path d="M103,6 L93,36 L109,66 L91,100 L107,132 L93,164 L103,194" fill="none" stroke="' + C.t0 + '" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/><path d="M104.5,6 L94.5,36 L110.5,66 L92.5,100 L108.5,132 L94.5,164 L104.5,194" fill="none" stroke="' + C.dotl + '" stroke-opacity=".5" stroke-width="1" stroke-linejoin="round"/></svg>');
    var hint = el('div', 'env-hint');
    seal.appendChild(hint); seal.appendChild(sealShadow); seal.appendChild(halfL); seal.appendChild(halfR); seal.appendChild(crack);

    var glow = el('div', 'env-glow');
    var sparks = el('div', 'env-sparks');

    body.appendChild(back); body.appendChild(clip); body.appendChild(pocket); body.appendChild(flap);
    body.appendChild(glow); body.appendChild(seal); body.appendChild(sparks);
    shake.appendChild(ground); shake.appendChild(body);
    stage.appendChild(dust); stage.appendChild(shake);

    function setKept(on) {
      kept = !!on;
      if (kept && !keptEl) {
        keptEl = el('div', 'env-kept', svgTag(100, 100, keptInner(uid('k'))));
        keptEl.setAttribute('aria-label', 'Kept'); keptEl.setAttribute('role', 'img');
        body.insertBefore(keptEl, glow);
        bmpW = 0; wantBitmaps();
      } else if (!kept && keptEl) { if (keptEl.parentNode) keptEl.parentNode.removeChild(keptEl); keptEl = null; }
      stage.classList.toggle('env-is-kept', kept);
    }

    // ambient gold dust
    var dr = seeded('dust' + monogram);
    for (var i = 0; i < 12; i++) {
      var m = el('span', 'env-mote');
      var sz = 2 + dr() * 4;
      m.style.left = (4 + dr() * 92).toFixed(1) + '%';
      m.style.top = (30 + dr() * 68).toFixed(1) + '%';
      m.style.width = m.style.height = sz.toFixed(1) + 'px';
      m.style.setProperty('--dx', ((dr() - 0.5) * 60).toFixed(0) + 'px');
      m.style.animationDuration = m.style.webkitAnimationDuration = (6 + dr() * 7).toFixed(1) + 's';
      m.style.animationDelay = m.style.webkitAnimationDelay = (-dr() * 12).toFixed(1) + 's';
      dust.appendChild(m);
    }

    container.appendChild(stage);

    /* ---- art: cached bitmaps when ready, the same art as inline SVG until then ---- */
    var bmpW = 0, bmpTok = 0, pendingSwap = null;
    var slots = { back: back, pocket: pocket, fo: faceOut, fi: faceIn };
    function inlineArt() {
      back.innerHTML = svgTag(VB_W, VB_H, backInner(uid('b')), 'none');
      pocket.innerHTML = svgTag(VB_W, VB_H, pocketInner(uid('p')), 'none');
      faceOut.innerHTML = svgTag(VB_W, FLAP_H, flapOutInner(uid('fo')), 'none');
      faceIn.innerHTML = svgTag(VB_W, FLAP_H, flapInInner(uid('fi')), 'none');
      halfL.innerHTML = sealSVG(monogram, wax);
      halfR.innerHTML = sealSVG(monogram, wax);
    }
    function applyBitmaps(cs, parts, pxW) {
      var made = {};
      for (var j = 0; j < parts.length; j++) {
        var b = cs[j] && bitmapOf(cs[j]);
        if (!b && parts[j].name !== 'kept') return false;   // any failure: keep the inline SVG
        made[parts[j].name] = b;
      }
      for (var n in slots) { slots[n].innerHTML = ''; slots[n].appendChild(made[n]); }
      halfL.innerHTML = ''; halfL.appendChild(made.seal);
      var b2 = bitmapOf(cs[4]); halfR.innerHTML = ''; if (b2) halfR.appendChild(b2); else halfR.innerHTML = sealSVG(monogram, wax);
      if (keptEl && made.kept) { keptEl.innerHTML = ''; keptEl.appendChild(made.kept); }
      back.classList.add('env-baked');
      bmpW = pxW;
      return true;
    }
    function wantBitmaps(sync) {
      if (!canRaster || destroyed || !G.W) return false;
      var pxW = bucket(G.W * pxScale());
      if (pxW <= bmpW) return true;                      // a bigger bitmap scales down fine
      var parts = partsFor(pxW, G.W, wax, monogram, kept);
      var have = parts.map(function (p) { return masters[p.key]; });
      if (have.every(Boolean)) { if (busy) { pendingSwap = function () { applyBitmaps(have, parts, pxW); }; return false; } return applyBitmaps(have, parts, pxW); }
      if (sync) return false;
      var tok = ++bmpTok;
      parts.reduce(function (p, part) { return p.then(function () { return master(part.key, part.make); }); }, Promise.resolve()).then(function () {
        if (destroyed || tok !== bmpTok) return;
        var cs = parts.map(function (p) { return masters[p.key]; });
        if (!cs.slice(0, 5).every(Boolean)) return;
        var go = function () { if (!destroyed && pxW > bmpW) applyBitmaps(cs, parts, pxW); };
        if (busy) pendingSwap = go; else go();
      });
      return false;
    }

    /* ---- geometry ---- */
    var G = { W: 0, H: 0, LH: 0, insideTop: 0, outY: 0, pad: 0 };
    function T(y, s) { return 'translate3d(0,' + y.toFixed(1) + 'px,0)' + (s != null && s !== 1 ? ' scale(' + s + ')' : ''); }

    function layout() {
      if (destroyed) return;
      var W = body.clientWidth || container.clientWidth || 360;
      var H = W * VB_H / VB_W;
      var LH = sheet.offsetHeight || H;
      var insideTop = 0.08 * H;                          // letter top while in pocket
      var outTop = Math.min(0.6 * H - LH, -0.42 * H);    // letter top when out (bottom tucked at 0.6H)
      var pad = Math.max(-outTop, FLAP_H / VB_H * H) + 18;
      G = { W: W, H: H, LH: LH, insideTop: insideTop, outY: outTop - insideTop, pad: pad };
      stage.style.paddingTop = pad.toFixed(1) + 'px';
      // clip box: from top of stage down to 97% of envelope height
      var clipTop = -(pad + 30);
      clip.style.top = clipTop.toFixed(1) + 'px';
      wrap.style.top = (insideTop - clipTop).toFixed(1) + 'px';
      if (!busy) applyRest();
      wantBitmaps();
    }

    function applyRest() {
      var closed = state === 'closed';
      stage.classList.toggle('env-closed', closed);
      stage.classList.toggle('env-open', !closed);
      wrap.style.transform = closed ? T(0) : T(G.outY);
      clip.classList.toggle('env-front', !closed && letterFront);
      flap.style.transform = closed ? 'rotateX(0deg)' : 'rotateX(180deg)';
      flap.style.zIndex = closed ? 5 : 1;
      seal.style.opacity = closed ? 1 : 0;
      seal.style.transform = 'none';
      seal.style.pointerEvents = closed ? 'auto' : 'none';
      seal.classList.add('env-intact');
      halfL.style.transform = halfR.style.transform = 'none';
      halfL.style.opacity = halfR.style.opacity = 1;
      crack.style.opacity = 0;
      sealShadow.style.opacity = 1;
      glow.style.opacity = 0;
    }

    // first paint: bitmaps straight away when this size is cached (no SVG parse at all), else inline SVG
    G.W = container.clientWidth || 0;
    if (!wantBitmaps(true)) inlineArt();
    setKept(kept);

    var ro = null;
    if (window.ResizeObserver) {
      // never resize inside a ResizeObserver callback (WebKit reports a loop error): defer to the next frame
      var roRaf = 0; ro = new ResizeObserver(function () { if (!roRaf) roRaf = requestAnimationFrame(function () { roRaf = 0; layout(); }); });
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
      var ps = [];
      for (var k = 0; k < n; k++) {
        var s = el('div', 'env-spark', starSVG());
        sparks.appendChild(s);
        var ang = (k / n) * Math.PI * 2 + r() * 0.5;
        var dist = spread * (0.55 + r() * 0.6);
        var x = Math.cos(ang) * dist, y = Math.sin(ang) * dist * 0.8 - spread * 0.1;
        var sc = 0.5 + r() * 0.9, rot = (r() - 0.5) * 180;
        ps.push(play(s, [
          { transform: 'translate3d(0,0,0) scale(.2) rotate(0deg)', opacity: 0 },
          { transform: 'translate3d(' + (x * 0.55).toFixed(1) + 'px,' + (y * 0.55).toFixed(1) + 'px,0) scale(' + sc.toFixed(2) + ') rotate(' + (rot / 2).toFixed(0) + 'deg)', opacity: 1, offset: 0.35 },
          { transform: 'translate3d(' + x.toFixed(1) + 'px,' + (y + 14).toFixed(1) + 'px,0) scale(0) rotate(' + rot.toFixed(0) + 'deg)', opacity: 0 }
        ], { duration: 900 + r() * 400, delay: (delay || 0) + r() * 120, easing: 'cubic-bezier(.15,.7,.3,1)' }, anims).then((function (node) { return function () { if (node.parentNode) node.parentNode.removeChild(node); }; })(s)));
      }
      return Promise.all(ps);
    }

    function glowPulse() {
      return play(glow, [
        { transform: 'scale(.5)', opacity: 0 },
        { transform: 'scale(1.05)', opacity: 1, offset: 0.3 },
        { transform: 'scale(1.5)', opacity: 0 }
      ], { duration: 1100, easing: 'cubic-bezier(.2,.7,.3,1)' }, anims);
    }

    /* ---- sequences ---- */
    function begin() { stage.classList.add('env-busy'); }
    function end() {
      stage.classList.remove('env-busy'); busy = null;
      if (pendingSwap) { var f = pendingSwap; pendingSwap = null; f(); }
    }

    function doSeal() {
      var H = G.H, outY = G.outY;
      begin();
      seal.style.pointerEvents = 'none';
      var lifted = outY - 0.07 * H;
      // 1. lift (anticipation) while still in front / behind
      return play(wrap, [{ transform: T(outY) }, { transform: T(lifted) }], { duration: 260, easing: 'cubic-bezier(.3,.7,.4,1)' }, anims)
        .then(function () {
          letterFront = false;
          clip.classList.remove('env-front');
          // 2. slide into pocket
          var slide = play(wrap, [{ transform: T(lifted) }, { transform: T(0) }], { duration: 640, easing: 'cubic-bezier(.55,0,.25,1)' }, anims);
          return wait(470).then(function () {
            // 3. flap closes: 180 -> 90 behind, then swap above and 90 -> 0
            return play(flap, [{ transform: 'rotateX(180deg)' }, { transform: 'rotateX(90deg)' }], { duration: 250, easing: 'cubic-bezier(.55,0,.9,.55)' }, anims);
          }).then(function () {
            flap.style.zIndex = 5;
            timers.push(setTimeout(function () { fx('flap'); }, 170 * SPEED));
            // spring settle: the flap lands, overshoots a few degrees and comes back
            var sp = spring(function (x) { return { transform: 'rotateX(' + (90 - 90 * x).toFixed(2) + 'deg)' }; }, 260, 17);
            return Promise.all([slide, play(flap, sp.frames, { duration: sp.duration }, anims)]);
          });
        })
        .then(function () {
          state = 'closed';
          stage.classList.remove('env-open');
          // 4. wax seal drops, squashes, settles
          seal.style.opacity = 1;
          seal.classList.add('env-intact');
          halfL.style.transform = halfR.style.transform = 'none';
          halfL.style.opacity = halfR.style.opacity = 1;
          crack.style.opacity = 0;
          var D = 720, impact = 0.5;
          timers.push(setTimeout(function () {
            fx('wax');
            glowPulse();
            burst(12, G.W * 0.26, 0);
            play(shake, [
              { transform: 'translate3d(0,0,0)' },
              { transform: 'translate3d(0,3px,0) scale(.994)', offset: 0.35 },
              { transform: 'translate3d(0,0,0)' }
            ], { duration: 260, easing: 'cubic-bezier(.3,.6,.4,1)' }, anims);
          }, D * impact * SPEED));
          play(sealShadow, [{ opacity: 0, transform: 'scale(.6)' }, { opacity: 0, transform: 'scale(.6)', offset: 0.3 }, { opacity: 1, transform: 'scale(1)', offset: impact }, { opacity: 1, transform: 'scale(1)' }], { duration: D }, anims);
          return play(seal, [
            { transform: 'translate3d(0,-150%,0) scale(1.6)', opacity: 0, easing: 'cubic-bezier(.4,0,1,1)' },
            { transform: 'translate3d(0,-45%,0) scale(1.28)', opacity: 1, offset: 0.25, easing: 'cubic-bezier(.5,0,1,.6)' },
            { transform: 'translate3d(0,0,0) scale(1)', opacity: 1, offset: impact, easing: 'cubic-bezier(.2,.8,.4,1)' },
            { transform: 'translate3d(0,0,0) scale(1.16,.84)', opacity: 1, offset: 0.64, easing: 'cubic-bezier(.3,.7,.4,1)' },
            { transform: 'translate3d(0,0,0) scale(.95,1.05)', opacity: 1, offset: 0.8, easing: 'cubic-bezier(.3,.7,.4,1)' },
            { transform: 'translate3d(0,0,0) scale(1)', opacity: 1 }
          ], { duration: D }, anims);
        })
        .then(function () { return wait(260); })
        .then(function () {
          fx('chime');
          seal.style.pointerEvents = 'auto';
          stage.classList.add('env-closed');
          end();
        });
    }

    function doOpen() {
      var H = G.H, outY = G.outY;
      begin();
      seal.style.pointerEvents = 'none';
      // 1. wobble
      return play(seal, [
        { transform: 'rotate(0deg) scale(1)' },
        { transform: 'rotate(-6deg) scale(1.04)', offset: 0.2 },
        { transform: 'rotate(5deg) scale(1.05)', offset: 0.45 },
        { transform: 'rotate(-3deg) scale(1.03)', offset: 0.7 },
        { transform: 'rotate(0deg) scale(1.06)' }
      ], { duration: 440, easing: 'ease-in-out' }, anims)
        .then(function () {
          // 2. crack + halves fall
          fx('crack');
          seal.classList.remove('env-intact');
          crack.style.opacity = 1;
          burst(8, G.W * 0.2, 40);
          var fall = { duration: 720, easing: 'cubic-bezier(.45,0,.85,.55)' };
          var pL = play(halfL, [
            { transform: 'translate3d(0,0,0) rotate(0deg)', opacity: 1 },
            { transform: 'translate3d(-10%,-6%,0) rotate(-8deg)', opacity: 1, offset: 0.18 },
            { transform: 'translate3d(-46%,105%,0) rotate(-40deg)', opacity: 0 }
          ], fall, anims);
          var pR = play(halfR, [
            { transform: 'translate3d(0,0,0) rotate(0deg)', opacity: 1 },
            { transform: 'translate3d(10%,-6%,0) rotate(8deg)', opacity: 1, offset: 0.18 },
            { transform: 'translate3d(50%,98%,0) rotate(34deg)', opacity: 0 }
          ], fall, anims);
          play(crack, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out' }, anims);
          play(sealShadow, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: 'ease-out' }, anims);
          play(seal, [{ transform: 'rotate(0deg) scale(1.06)' }, { transform: 'scale(1)' }], { duration: 200 }, anims);
          // 3. flap opens
          var flapP = wait(150).then(function () {
            fx('flap');
            return play(flap, [{ transform: 'rotateX(0deg)' }, { transform: 'rotateX(90deg)' }], { duration: 280, easing: 'cubic-bezier(.45,0,.8,.5)' }, anims);
          }).then(function () {
            flap.style.zIndex = 1;
            var rest = play(flap, [{ transform: 'rotateX(90deg)' }, { transform: 'rotateX(180deg)' }], { duration: 380, easing: 'cubic-bezier(.2,.6,.3,1)' }, anims);
            // 4. letter rises out of the pocket (behind the front pocket)
            var risen = outY - 0.14 * H;
            var riseP = play(wrap, [{ transform: T(0) }, { transform: T(risen, 0.97) }], { duration: 640, easing: 'cubic-bezier(.3,0,.2,1)' }, anims)
              .then(function () {
                // 5. comes forward, on top of everything, and settles on a spring
                letterFront = true;
                clip.classList.add('env-front');
                var sp = spring(function (x) { return { transform: T(risen + (outY - risen) * x, +(0.97 + 0.03 * x).toFixed(4)) }; }, 120, 14);
                return play(wrap, sp.frames, { duration: sp.duration }, anims);
              });
            return Promise.all([rest, riseP]);
          });
          return Promise.all([pL, pR, flapP]);
        })
        .then(function () {
          state = 'open';
          seal.style.opacity = 0;
          halfL.style.transform = halfR.style.transform = 'none';
          halfL.style.opacity = halfR.style.opacity = 1;
          crack.style.opacity = 0;
          stage.classList.remove('env-closed');
          stage.classList.add('env-open');
          fx('chime');
          end();
        });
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
      busy = fn().catch(function () { end(); }).then(function () { if (!destroyed) applyRest(); });
      return busy;
    }

    seal.addEventListener('click', function () {
      if (opts.tapToOpen === false || state !== 'closed' || busy) return;
      if (typeof opts.onSealTap === 'function') opts.onSealTap(api); else api.open();
    });

    var api = {
      el: stage,
      letter: sheet,
      get state() { return state; },
      get wax() { return wax; },
      get kept() { return kept; },
      get bitmaps() { return bmpW > 0; },
      seal: function () { return run('closed', doSeal); },
      open: function () { return run('open', doOpen); },
      setKept: setKept,
      relayout: layout,
      destroy: function () {
        destroyed = true;
        anims.slice().forEach(function (a) { try { a.cancel(); } catch (e) {} });
        timers.forEach(clearTimeout);
        if (ro) ro.disconnect(); else window.removeEventListener('resize', layout);
        if (stage.parentNode) stage.parentNode.removeChild(stage);
      }
    };
    return api;
  }

  /* -------------------------------------------------------- thumb */
  var thumbSvg = {}, thumbPng = {}, thumbWait = {};
  function thumbKey(o) { return o.wax + '|' + (o.kept ? 1 : 0) + '|' + o.monogram; }
  // the cheapest static render: one shared image per (wax, kept, monogram, width)
  function fastThumb(o, wrapEl) {
    var base = thumbKey(o), cssW = typeof o.width === 'number' ? o.width : 120;
    var px = bucket(cssW * pxScale()) / 2, key = base + '|' + px;   // thumbs are small: 64 px steps
    var img = document.createElement('img');
    img.alt = ''; img.width = VB_W; img.height = VB_H; img.draggable = false;
    img.setAttribute('aria-hidden', 'true');
    if (thumbPng[key]) { img.src = thumbPng[key]; wrapEl.appendChild(img); return; }
    if (!thumbSvg[base]) thumbSvg[base] = svgURL('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + VB_W + ' ' + VB_H + '">' + thumbInner('ft', 'fs', 'fk', o.monogram, o.wax, o.kept) + '</svg>');
    img.src = thumbSvg[base];
    wrapEl.appendChild(img);
    if (!canRaster || thumbPng[key] === null) return;
    (thumbWait[key] = thumbWait[key] || []).push(img);
    if (thumbWait[key].length > 1) return;
    master('thumb|' + key, function () { return { inner: thumbInner('ft', 'fs', 'fk', o.monogram, o.wax, o.kept), vw: VB_W, vh: VB_H, pad: 0, k: px / VB_W, cssW: cssW }; })
      .then(function (c) {
        return new Promise(function (res) {
          if (!c || !c.toBlob) return res(null);
          try { c.toBlob(function (b) { res(b ? URL.createObjectURL(b) : null); }, 'image/png'); } catch (e) { res(null); } // a tainted canvas throws: keep the SVG
        });
      })
      .then(function (url) {
        thumbPng[key] = url;
        var list = thumbWait[key] || []; delete thumbWait[key];
        if (!url) return;
        var pre = new Image(); pre.src = url;
        var swap = function () { list.forEach(function (im) { im.src = url; }); };
        if (pre.decode) pre.decode().then(swap, swap); else pre.onload = swap;   // swap only once decoded: no flash
      });
  }

  var prepared = false;
  function thumb(opts) {
    injectCSS();
    opts = opts || {};
    var o = { monogram: opts.monogram || 'A \u2665 J', wax: waxOf(opts.wax), kept: !!opts.kept, width: opts.width };
    var wrap = el('div', 'env-thumb' + (opts.fast ? ' env-thumb-fast' : ''));
    wrap.setAttribute('data-wax', o.wax);
    if (o.kept) wrap.setAttribute('data-kept', '1');
    if (opts.width) wrap.style.width = typeof opts.width === 'number' ? opts.width + 'px' : opts.width;
    if (opts.fast) {
      fastThumb(o, wrap);
      // the home list is on screen: warm the big envelope's bitmaps in the background for the first open
      if (!prepared) { prepared = true; setTimeout(function () { prepare({ wax: o.wax, monogram: o.monogram, kept: false }); }, 1200); }
    } else {
      wrap.innerHTML = '<svg viewBox="0 0 ' + VB_W + ' ' + VB_H + '" aria-hidden="true">' + thumbInner(uid('t'), uid('ts'), uid('tk'), o.monogram, o.wax, o.kept) + '</svg>';
    }
    if (opts.title) wrap.setAttribute('title', opts.title);
    return wrap;
  }

  window.Envelope = { create: create, thumb: thumb, prepare: prepare, WAX: Object.keys(WAX), SPEED: SPEED, version: '1.1' };
})();
