/* My promises — synthesized sound effects (Web Audio only, no files, no deps).
 * Classic script: exposes window.SFX. Every call is safe: never throws.
 *
 * Speed: every sound is a small Web Audio graph (the "recipe" below). Shortly after load, while the app is idle,
 * each recipe is rendered ONCE into an AudioBuffer with an OfflineAudioContext (off the main thread; no user
 * gesture needed; a few variants for the frequent ones so repeats are not identical). Playing a sound is then one
 * AudioBufferSourceNode → master gain → compressor, started synchronously inside the tap handler. Until a buffer
 * is ready (or where OfflineAudioContext is missing) the recipe is played live, exactly as before.
 * The live AudioContext is created and unlocked on the first touch (iOS rule), with navigator.audioSession 'playback'
 * so sounds play with the silent switch on, like a media app.
 *
 * API (unchanged): SFX.<name>() for pop tap ink press stamp wax crack flap chime kept heart; SFX.unlock();
 * SFX.setMuted(bool); SFX.muted; SFX.volume (0..1). Added: SFX.prerendered → names whose buffers are ready. */
(function () {
  'use strict';
  var AC = window.AudioContext || window.webkitAudioContext;
  var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  var ctx = null, master = null, comp = null;
  var muted = false, volume = 0.8;
  var E = 0.0001; // floor for exponential ramps
  var SR = 48000; // offline render rate (iPhone hardware rate); a different live rate is resampled by the source node

  try { muted = localStorage.getItem('mpMuted') === '1'; } catch (e) {}

  /* 1 s of white noise, shared by every context (copied into each context's own buffer) */
  var noiseData = null;
  function noiseFor(c) {
    if (!noiseData) { noiseData = new Float32Array(SR); for (var i = 0; i < SR; i++) noiseData[i] = Math.random() * 2 - 1; }
    var b = c.createBuffer(1, noiseData.length, SR);
    if (b.copyToChannel) b.copyToChannel(noiseData, 0); else b.getChannelData(0).set(noiseData);
    return b;
  }

  function init() {
    if (ctx || !AC) return ctx;
    // iOS 17+: play through the ringer/silent switch like a media app.
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
    try {
      ctx = new AC();
      comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 3;
      comp.attack.value = 0.003; comp.release.value = 0.2;
      master = ctx.createGain();
      master.gain.value = volume;
      master.connect(comp); comp.connect(ctx.destination);
      LIVE = { c: ctx, out: master, nz: noiseFor(ctx), rnd: Math.random };
    } catch (e) { ctx = null; }
    return ctx;
  }

  function unlock() {
    try {
      if (!init()) return;
      if (ctx.state !== 'running' && ctx.resume) ctx.resume();
      var b = ctx.createBufferSource();
      b.buffer = ctx.createBuffer(1, 1, 22050);
      b.connect(ctx.destination);
      b.start ? b.start(0) : b.noteOn(0);
      b.onended = function () { try { b.disconnect(); } catch (e) {} };
    } catch (e) {}
    prerender(); // no-op once started
  }

  // Ready-to-play context or null.
  function live() {
    if (muted || !ctx) return null;
    try { if (ctx.state !== 'running') ctx.resume(); } catch (e) {}
    return ctx;
  }

  /* ---------- graph building blocks; R is the render target: the live context or an offline one ---------- */
  var R = null, LIVE = null;

  function cleanup(src, nodes) {
    src.onended = function () {
      try { src.disconnect(); } catch (e) {}
      for (var i = 0; i < nodes.length; i++) { try { nodes[i].disconnect(); } catch (e) {} }
    };
  }

  // Envelope gain: attack to peak, exponential decay. Returns gain node.
  function env(t, peak, atk, dec, dest) {
    var g = R.c.createGain();
    g.gain.setValueAtTime(E, t);
    g.gain.linearRampToValueAtTime(peak, t + atk);
    g.gain.exponentialRampToValueAtTime(E, t + atk + dec);
    g.connect(dest || R.out);
    return g;
  }

  // Oscillator tone with pitch from f0 -> f1 (exp) over glide seconds.
  function tone(o) {
    var t = o.t, osc = R.c.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t + (o.glide || o.dec));
    var g = env(t, o.peak, o.atk || 0.004, o.dec, o.dest);
    osc.connect(g);
    osc.start(t); osc.stop(t + (o.atk || 0.004) + o.dec + 0.03);
    cleanup(osc, [g]);
  }

  // Filtered noise burst. o.ftype/o.f0/o.f1/o.q; optional o.mid for up-then-down sweep.
  function hiss(o) {
    var t = o.t, src = R.c.createBufferSource();
    src.buffer = R.nz;
    if (o.rate) src.playbackRate.value = o.rate;
    var f = R.c.createBiquadFilter();
    f.type = o.ftype || 'bandpass';
    f.Q.value = o.q || 1;
    f.frequency.setValueAtTime(o.f0, t);
    var total = (o.atk || 0.002) + o.dec;
    if (o.mid) {
      f.frequency.exponentialRampToValueAtTime(o.mid, t + total * (o.midAt || 0.5));
      f.frequency.exponentialRampToValueAtTime(o.f1 || o.f0, t + total);
    } else if (o.f1) {
      f.frequency.exponentialRampToValueAtTime(o.f1, t + total);
    }
    var g = env(t, o.peak, o.atk || 0.002, o.dec, o.dest);
    src.connect(f); f.connect(g);
    var off = R.rnd() * 0.5; // random start in buffer -> no identical repeats
    src.start(t, off); src.stop(t + total + 0.03);
    cleanup(src, [f, g]);
  }

  /* ---------- recipes: [length in seconds, variants to pre-render, build(t)] ---------- */
  var RECIPES = {
    // balloon pop: sharp rubbery snap + air burst + tiny squeak tail
    pop: [0.2, 4, function (t) {
      var p = 0.9 + R.rnd() * 0.25;
      hiss({ t: t, ftype: 'highpass', f0: 1800 * p, peak: 0.55, atk: 0.001, dec: 0.045 });
      hiss({ t: t, ftype: 'bandpass', f0: 900 * p, f1: 400, q: 1.2, peak: 0.4, atk: 0.001, dec: 0.12 });
      tone({ t: t, f0: 220 * p, f1: 70, peak: 0.35, atk: 0.001, dec: 0.08 });
      tone({ t: t + 0.02, type: 'triangle', f0: 1600 * p, f1: 2600 * p, peak: 0.05, atk: 0.003, dec: 0.06 });
    }],

    tap: [0.08, 2, function (t) {
      tone({ t: t, f0: 1400, f1: 700, peak: 0.12, atk: 0.002, dec: 0.035, glide: 0.03 });
      hiss({ t: t, ftype: 'highpass', f0: 3500, peak: 0.03, dec: 0.015 });
    }],

    ink: [0.25, 2, function (t) {
      hiss({ t: t, ftype: 'lowpass', f0: 2200, f1: 260, q: 4, peak: 0.35, atk: 0.012, dec: 0.17 });
      hiss({ t: t + 0.03, ftype: 'bandpass', f0: 600, f1: 1100, q: 6, peak: 0.08, atk: 0.01, dec: 0.08 });
      tone({ t: t, f0: 120, f1: 60, peak: 0.25, atk: 0.006, dec: 0.12 });
    }],

    press: [0.3, 2, function (t) {
      hiss({ t: t, ftype: 'lowpass', f0: 1400, f1: 400, q: 0.7, peak: 0.3, atk: 0.03, dec: 0.22 });
      hiss({ t: t + 0.01, ftype: 'bandpass', f0: 2600, f1: 1800, q: 1.2, peak: 0.05, atk: 0.02, dec: 0.12 });
      tone({ t: t, f0: 140, f1: 80, peak: 0.15, atk: 0.02, dec: 0.15 });
    }],

    stamp: [0.4, 2, function (t) {
      // heavy low thud with fast pitch drop
      tone({ t: t, f0: 150, f1: 48, glide: 0.09, peak: 0.95, atk: 0.002, dec: 0.32 });
      tone({ t: t, f0: 85, f1: 55, glide: 0.12, peak: 0.6, atk: 0.002, dec: 0.28 });
      // wooden body knock
      tone({ t: t, type: 'triangle', f0: 210, f1: 170, glide: 0.04, peak: 0.35, atk: 0.001, dec: 0.09 });
      tone({ t: t, f0: 410, f1: 360, peak: 0.08, atk: 0.001, dec: 0.05 });
      // paper slap
      hiss({ t: t, ftype: 'bandpass', f0: 2400, f1: 900, q: 0.9, peak: 0.55, atk: 0.001, dec: 0.06 });
      hiss({ t: t, ftype: 'lowpass', f0: 900, f1: 200, q: 1, peak: 0.4, atk: 0.001, dec: 0.12 });
      // tiny rattle tail (stamp handle settling)
      hiss({ t: t + 0.07, ftype: 'bandpass', f0: 3200, q: 8, peak: 0.05, dec: 0.02 });
      hiss({ t: t + 0.105, ftype: 'bandpass', f0: 2700, q: 8, peak: 0.035, dec: 0.02 });
      hiss({ t: t + 0.135, ftype: 'bandpass', f0: 3000, q: 8, peak: 0.02, dec: 0.02 });
    }],

    wax: [0.75, 1, function (t) {
      hiss({ t: t, ftype: 'lowpass', f0: 1600, f1: 300, q: 3, peak: 0.3, atk: 0.02, dec: 0.2 });
      tone({ t: t, f0: 110, f1: 60, peak: 0.35, atk: 0.008, dec: 0.18 });
      hiss({ t: t + 0.04, ftype: 'highpass', f0: 5000, f1: 7000, q: 0.5, peak: 0.045, atk: 0.06, dec: 0.55 });
      hiss({ t: t + 0.08, ftype: 'bandpass', f0: 4200, q: 3, peak: 0.02, atk: 0.04, dec: 0.45, rate: 1.3 });
    }],

    crack: [0.18, 1, function (t) {
      hiss({ t: t, ftype: 'bandpass', f0: 3200, q: 5, peak: 0.6, atk: 0.0008, dec: 0.012 });
      hiss({ t: t + 0.018, ftype: 'bandpass', f0: 1800, q: 4, peak: 0.45, atk: 0.0008, dec: 0.016 });
      hiss({ t: t + 0.041, ftype: 'bandpass', f0: 4600, q: 6, peak: 0.3, atk: 0.0008, dec: 0.01 });
      hiss({ t: t + 0.05, ftype: 'lowpass', f0: 1200, f1: 300, q: 1, peak: 0.12, atk: 0.003, dec: 0.09 });
      tone({ t: t, type: 'triangle', f0: 900, f1: 500, peak: 0.06, atk: 0.001, dec: 0.03 });
    }],

    flap: [0.45, 1, function (t) {
      hiss({ t: t, ftype: 'bandpass', f0: 400, mid: 2400, f1: 600, midAt: 0.45, q: 0.8, peak: 0.28, atk: 0.12, dec: 0.28 });
      hiss({ t: t + 0.05, ftype: 'highpass', f0: 3000, f1: 5000, q: 0.5, peak: 0.04, atk: 0.1, dec: 0.2 });
      tone({ t: t + 0.28, f0: 160, f1: 90, peak: 0.08, atk: 0.005, dec: 0.08 });
    }],

    chime: [1.4, 1, function (t) {
      // C major pentatonic, ascending: C6 D6 E6 G6 A6 C7
      var notes = [1046.5, 1174.7, 1318.5, 1568.0, 1760.0, 2093.0];
      for (var i = 0; i < notes.length; i++) {
        var st = t + i * 0.085, dec = 0.9 - i * 0.06, pk = 0.11 - i * 0.008;
        tone({ t: st, f0: notes[i], peak: pk, atk: 0.008, dec: dec });
        tone({ t: st, type: 'triangle', f0: notes[i] * 2.01, peak: pk * 0.25, atk: 0.004, dec: dec * 0.4 });
      }
      hiss({ t: t, ftype: 'highpass', f0: 6000, f1: 9000, q: 0.5, peak: 0.015, atk: 0.2, dec: 0.6 });
    }],

    kept: [0.45, 1, function (t) {
      var n = [[1318.5, 0], [1975.5, 0.11]]; // E6 -> B6
      for (var i = 0; i < n.length; i++) {
        tone({ t: t + n[i][1], f0: n[i][0], peak: 0.18, atk: 0.005, dec: 0.28 });
        tone({ t: t + n[i][1], type: 'triangle', f0: n[i][0] * 3, peak: 0.03, atk: 0.003, dec: 0.08 });
      }
    }],

    heart: [0.16, 1, function (t) {
      tone({ t: t, f0: 380, f1: 900, glide: 0.07, peak: 0.2, atk: 0.006, dec: 0.11 });
      tone({ t: t, type: 'triangle', f0: 760, f1: 1800, glide: 0.07, peak: 0.04, atk: 0.006, dec: 0.06 });
    }]
  };
  // heaviest first: they matter most and are the ones that cost the most to build live
  var ORDER = ['stamp', 'chime', 'pop', 'wax', 'tap', 'ink', 'press', 'flap', 'crack', 'kept', 'heart'];
  var BUF = {}, started = false;

  /* Render every recipe once, one after another, into AudioBuffers. Rendering runs on the audio thread. */
  function prerender() {
    if (started || !OAC) return; started = true;
    var jobs = [];
    ORDER.forEach(function (name) { for (var v = 0; v < RECIPES[name][1]; v++) jobs.push(name); });
    var next = function () {
      var name = jobs.shift(); if (!name) return;
      var done = function (buf) { if (buf) (BUF[name] = BUF[name] || []).push(buf); setTimeout(next, 0); };
      try {
        var oc = new OAC(1, Math.ceil(RECIPES[name][0] * SR), SR), prev = R;
        R = { c: oc, out: oc.destination, nz: noiseFor(oc), rnd: Math.random };
        try { RECIPES[name][2](0.002); } finally { R = prev; }
        var p = oc.startRendering(function () {}); // old WebKit: callback form + oncomplete
        if (p && p.then) p.then(done, function () { done(null); });
        else oc.oncomplete = function (e) { done(e.renderedBuffer); };
      } catch (e) { done(null); }
    };
    next();
  }

  function play(name) {
    try {
      if (!live()) return;
      var v = BUF[name];
      if (v && v.length) { // fast path: one buffer source, started now
        var s = ctx.createBufferSource();
        s.buffer = v[(Math.random() * v.length) | 0];
        s.connect(master);
        s.start(0);
        s.onended = function () { try { s.disconnect(); } catch (e) {} };
        return;
      }
      R = LIVE; // not rendered yet: build the graph live (the original behaviour)
      try { RECIPES[name][2](ctx.currentTime + 0.005); } finally { R = null; }
    } catch (e) {}
  }

  var SFX = { unlock: unlock };
  Object.keys(RECIPES).forEach(function (name) { SFX[name] = function () { play(name); }; });
  SFX.setMuted = function (m) {
    muted = !!m;
    try { localStorage.setItem('mpMuted', muted ? '1' : '0'); } catch (e) {}
  };

  Object.defineProperty(SFX, 'muted', { get: function () { return muted; }, enumerable: true });
  Object.defineProperty(SFX, 'volume', {
    get: function () { return volume; },
    set: function (v) {
      v = Number(v); if (!isFinite(v)) return;
      volume = Math.max(0, Math.min(1, v));
      try { if (master) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.02); } catch (e) {}
    },
    enumerable: true
  });
  Object.defineProperty(SFX, 'prerendered', { get: function () { return Object.keys(BUF); }, enumerable: false });

  window.SFX = SFX;

  // Self-install one-time unlock on first user gesture.
  try {
    var opts = { capture: true, passive: true };
    var once = function () {
      unlock();
      if (ctx && ctx.state === 'running') {
        ['pointerdown', 'touchend', 'click', 'keydown'].forEach(function (t) { document.removeEventListener(t, once, opts); });
      }
    };
    ['pointerdown', 'touchend', 'click', 'keydown'].forEach(function (t) { document.addEventListener(t, once, opts); });
    // Resume after the app returns from background (iOS suspends/interrupts audio).
    document.addEventListener('visibilitychange', function () { if (!document.hidden && ctx && ctx.state !== 'running') { try { ctx.resume(); } catch (e) {} } });
    // Pre-render once the app has loaded and the splash has had its frames (the first touch starts it sooner).
    var idle = function () { setTimeout(function () { (window.requestIdleCallback || function (f) { f(); })(prerender); }, 2500); };
    if (document.readyState === 'complete') idle(); else window.addEventListener('load', idle);
  } catch (e) {}
})();
