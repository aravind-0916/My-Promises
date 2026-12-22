/* My promises — synthesized sound effects (Web Audio only, no files, no deps).
 * Effects are pre-rendered once into AudioBuffers; every SFX.name(delaySeconds) is scheduled on the audio clock.
 * Classic script: exposes window.SFX. Every call is safe: never throws. */
(function () {
  'use strict';
  var AC = window.AudioContext || window.webkitAudioContext;
  var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  var ctx = null, master = null, comp = null;
  var muted = false, volume = 0.8;
  var E = 0.0001; // floor for exponential ramps
  var RATE = 44100;
  var buffers = {};  // name -> AudioBuffer, rendered once
  var out = null;    // context + destination the synth helpers currently write to

  try { muted = localStorage.getItem('mpMuted') === '1'; } catch (e) {}

  // ~1 s mono white noise, built once per sample rate and shared.
  var noiseCache = null;
  function noiseFor(c) {
    if (noiseCache && noiseCache.sampleRate === c.sampleRate) return noiseCache;
    var len = Math.floor(c.sampleRate), b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return (noiseCache = b);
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
      master.gain.value = muted ? 0 : volume;
      master.connect(comp); comp.connect(ctx.destination);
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
  }

  // Ready-to-play context or null.
  function live() {
    if (muted || !ctx) return null;
    try { if (ctx.state !== 'running') ctx.resume(); } catch (e) {}
    return ctx;
  }

  function cleanup(src, nodes) {
    src.onended = function () {
      try { src.disconnect(); } catch (e) {}
      for (var i = 0; i < nodes.length; i++) { try { nodes[i].disconnect(); } catch (e) {} }
    };
  }

  // Envelope gain: attack to peak, exponential decay. Returns gain node.
  function env(t, peak, atk, dec, dest) {
    var g = out.ctx.createGain();
    g.gain.setValueAtTime(E, t);
    g.gain.linearRampToValueAtTime(peak, t + atk);
    g.gain.exponentialRampToValueAtTime(E, t + atk + dec);
    g.connect(dest || out.dest);
    return g;
  }

  // Oscillator tone with pitch from f0 -> f1 (exp) over glide seconds.
  function tone(o) {
    var t = o.t, osc = out.ctx.createOscillator();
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
    var t = o.t, src = out.ctx.createBufferSource();
    src.buffer = noiseFor(out.ctx);
    if (o.rate) src.playbackRate.value = o.rate;
    var f = out.ctx.createBiquadFilter();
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
    var off = Math.random() * 0.5; // random start in buffer -> no identical repeats
    src.start(t, off); src.stop(t + total + 0.03);
    cleanup(src, [f, g]);
  }

  // Each recipe synthesizes one effect starting at time t into the current `out`.
  var RECIPES = {
    // balloon pop: sharp rubbery snap + air burst + tiny squeak tail
    pop: function (t) {
      var p = 1; // pitch variation is applied at playback
      hiss({ t: t, ftype: 'highpass', f0: 1800 * p, peak: 0.55, atk: 0.001, dec: 0.045 });
      hiss({ t: t, ftype: 'bandpass', f0: 900 * p, f1: 400, q: 1.2, peak: 0.4, atk: 0.001, dec: 0.12 });
      tone({ t: t, f0: 220 * p, f1: 70, peak: 0.35, atk: 0.001, dec: 0.08 });
      tone({ t: t + 0.02, type: 'triangle', f0: 1600 * p, f1: 2600 * p, peak: 0.05, atk: 0.003, dec: 0.06 });
    },

    tap: function (t) {
      tone({ t: t, f0: 1400, f1: 700, peak: 0.22, atk: 0.002, dec: 0.035, glide: 0.03 });
      hiss({ t: t, ftype: 'highpass', f0: 3500, peak: 0.03, dec: 0.015 });
    },

    ink: function (t) {
      hiss({ t: t, ftype: 'lowpass', f0: 2200, f1: 260, q: 4, peak: 0.35, atk: 0.012, dec: 0.17 });
      hiss({ t: t + 0.03, ftype: 'bandpass', f0: 600, f1: 1100, q: 6, peak: 0.08, atk: 0.01, dec: 0.08 });
      tone({ t: t, f0: 120, f1: 60, peak: 0.25, atk: 0.006, dec: 0.12 });
    },

    press: function (t) {
      hiss({ t: t, ftype: 'lowpass', f0: 1400, f1: 400, q: 0.7, peak: 0.3, atk: 0.03, dec: 0.22 });
      hiss({ t: t + 0.01, ftype: 'bandpass', f0: 2600, f1: 1800, q: 1.2, peak: 0.05, atk: 0.02, dec: 0.12 });
      tone({ t: t, f0: 140, f1: 80, peak: 0.15, atk: 0.02, dec: 0.15 });
    },

    stamp: function (t) {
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
    },

    wax: function (t) {
      hiss({ t: t, ftype: 'lowpass', f0: 1600, f1: 300, q: 3, peak: 0.3, atk: 0.02, dec: 0.2 });
      tone({ t: t, f0: 110, f1: 60, peak: 0.35, atk: 0.008, dec: 0.18 });
      hiss({ t: t + 0.04, ftype: 'highpass', f0: 5000, f1: 7000, q: 0.5, peak: 0.045, atk: 0.06, dec: 0.55 });
      hiss({ t: t + 0.08, ftype: 'bandpass', f0: 4200, q: 3, peak: 0.02, atk: 0.04, dec: 0.45, rate: 1.3 });
    },

    crack: function (t) {
      hiss({ t: t, ftype: 'bandpass', f0: 3200, q: 5, peak: 0.6, atk: 0.0008, dec: 0.012 });
      hiss({ t: t + 0.018, ftype: 'bandpass', f0: 1800, q: 4, peak: 0.45, atk: 0.0008, dec: 0.016 });
      hiss({ t: t + 0.041, ftype: 'bandpass', f0: 4600, q: 6, peak: 0.3, atk: 0.0008, dec: 0.01 });
      hiss({ t: t + 0.05, ftype: 'lowpass', f0: 1200, f1: 300, q: 1, peak: 0.12, atk: 0.003, dec: 0.09 });
      tone({ t: t, type: 'triangle', f0: 900, f1: 500, peak: 0.06, atk: 0.001, dec: 0.03 });
    },

    flap: function (t) {
      hiss({ t: t, ftype: 'bandpass', f0: 400, mid: 2400, f1: 600, midAt: 0.45, q: 0.8, peak: 0.28, atk: 0.12, dec: 0.28 });
      hiss({ t: t + 0.05, ftype: 'highpass', f0: 3000, f1: 5000, q: 0.5, peak: 0.04, atk: 0.1, dec: 0.2 });
      tone({ t: t + 0.28, f0: 160, f1: 90, peak: 0.08, atk: 0.005, dec: 0.08 });
    },

    chime: function (t) {
      // C major pentatonic, ascending: C6 D6 E6 G6 A6 C7
      var notes = [1046.5, 1174.7, 1318.5, 1568.0, 1760.0, 2093.0];
      for (var i = 0; i < notes.length; i++) {
        var st = t + i * 0.085, dec = 0.9 - i * 0.06, pk = 0.17 - i * 0.012;
        tone({ t: st, f0: notes[i], peak: pk, atk: 0.008, dec: dec });
        tone({ t: st, type: 'triangle', f0: notes[i] * 2.01, peak: pk * 0.25, atk: 0.004, dec: dec * 0.4 });
      }
      hiss({ t: t, ftype: 'highpass', f0: 6000, f1: 9000, q: 0.5, peak: 0.015, atk: 0.2, dec: 0.6 });
    },

    kept: function (t) {
      var n = [[1318.5, 0], [1975.5, 0.11]]; // E6 -> B6
      for (var i = 0; i < n.length; i++) {
        tone({ t: t + n[i][1], f0: n[i][0], peak: 0.26, atk: 0.005, dec: 0.28 });
        tone({ t: t + n[i][1], type: 'triangle', f0: n[i][0] * 3, peak: 0.03, atk: 0.003, dec: 0.08 });
      }
    },

    // the greeting: a short music-box tune over a soft chord
    melody: function (t) {
      var tune = [[659.25, 0], [783.99, 0.3], [1046.5, 0.6], [987.77, 1.05], [783.99, 1.35], [880, 1.65], [783.99, 2.1]];
      for (var i = 0; i < tune.length; i++) {
        var st = t + tune[i][1], dec = i === tune.length - 1 ? 1.2 : 0.6;
        tone({ t: st, f0: tune[i][0], peak: 0.45, atk: 0.008, dec: dec });
        tone({ t: st, f0: tune[i][0] * 2, peak: 0.08, atk: 0.004, dec: dec * 0.45 });
      }
      [[261.63, 0], [329.63, 0], [392, 0], [261.63, 1.65], [349.23, 1.65]].forEach(function (n) {
        tone({ t: t + n[1], type: 'triangle', f0: n[0], peak: 0.09, atk: 0.09, dec: 1.5 });
      });
    },

    heart: function (t) {
      tone({ t: t, f0: 380, f1: 900, glide: 0.07, peak: 0.3, atk: 0.006, dec: 0.11 });
      tone({ t: t, type: 'triangle', f0: 760, f1: 1800, glide: 0.07, peak: 0.04, atk: 0.006, dec: 0.06 });
    }
  };

  // seconds each effect lasts (length of its pre-rendered buffer)
  var LEN = { pop: 0.16, tap: 0.08, ink: 0.22, press: 0.32, stamp: 0.42, wax: 0.68, crack: 0.18, flap: 0.46, melody: 3.4, chime: 1.45, kept: 0.45, heart: 0.16 };

  function render(name) {
    return new Promise(function (res) {
      try {
        var oc = new OAC(1, Math.ceil(RATE * LEN[name]), RATE);
        out = { ctx: oc, dest: oc.destination };
        RECIPES[name](0); // schedules synchronously, so `out` can be reused right after
        out = null;
        oc.oncomplete = function (e) { buffers[name] = e.renderedBuffer; res(); };
        var p = oc.startRendering();
        if (p && p.catch) p.catch(function () { res(); });
      } catch (e) { out = null; res(); }
    });
  }

  // Render every effect once, one at a time, so no single task is long.
  var readyP = null;
  function prerender() {
    if (readyP) return readyP;
    if (!OAC) return (readyP = Promise.resolve());
    readyP = ['melody', 'pop', 'stamp', 'chime', 'ink', 'press', 'wax', 'crack', 'flap', 'tap', 'kept', 'heart'].reduce(function (chain, name) {
      return chain.then(function () { return new Promise(function (r) { setTimeout(r, 0); }); }).then(function () { return render(name); });
    }, Promise.resolve());
    return readyP;
  }

  // play(name, delaySeconds): schedule on the audio clock, so callers can call it inside the gesture.
  function player(name) {
    return function (delay) {
      try {
        if (!live()) return;
        var d = Number(delay); if (!(d > 0)) d = 0;
        var t = ctx.currentTime + 0.005 + d;
        if (buffers[name]) {
          var src = ctx.createBufferSource();
          src.buffer = buffers[name];
          if (name === 'pop') src.playbackRate.value = 0.9 + Math.random() * 0.25;
          src.connect(master);
          src.start(t);
          cleanup(src, []);
        } else { // not rendered yet (or no OfflineAudioContext): synthesize live
          out = { ctx: ctx, dest: master };
          RECIPES[name](t);
          out = null;
        }
      } catch (e) { out = null; }
    };
  }

  var SFX = {
    unlock: unlock,
    prerender: prerender,
    ready: function () { return prerender(); },
    rendered: function () { return Object.keys(buffers); },

    setMuted: function (m) {
      muted = !!m;
      try { if (master) master.gain.value = muted ? 0 : volume; } catch (e) {} // also silences already-scheduled sounds
      try { localStorage.setItem('mpMuted', muted ? '1' : '0'); } catch (e) {}
    }
  };
  Object.keys(RECIPES).forEach(function (n) { SFX[n] = player(n); });

  Object.defineProperty(SFX, 'muted', { get: function () { return muted; }, enumerable: true });
  Object.defineProperty(SFX, 'volume', {
    get: function () { return volume; },
    set: function (v) {
      v = Number(v); if (!isFinite(v)) return;
      volume = Math.max(0, Math.min(1, v));
      try { if (master && !muted) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.02); } catch (e) {}
    },
    enumerable: true
  });

  window.SFX = SFX;

  // The greeting plays with the launch splash where the browser allows it, otherwise on the first touch (iOS).
  var greet = false;
  function playGreeting() { if (greet && ctx && ctx.state === 'running') { greet = false; SFX.melody(); } }
  try {
    greet = !!(window.Splash && window.Splash.active);
    if (greet) prerender().then(function () { if (init()) setTimeout(playGreeting, 120); });
  } catch (e) {}

  // Self-install one-time unlock on first user gesture.
  try {
    var opts = { capture: true, passive: true };
    var once = function () {
      unlock();
      if (greet && ctx) { greet = false; SFX.melody(); } // scheduled now, heard as soon as resume() lands
      if (ctx && ctx.state === 'running') {
        ['pointerdown', 'touchstart', 'touchend', 'click', 'keydown'].forEach(function (t) { document.removeEventListener(t, once, opts); });
      }
    };
    ['pointerdown', 'touchstart', 'touchend', 'click', 'keydown'].forEach(function (t) { document.addEventListener(t, once, opts); });
    // Resume after the app returns from background (iOS suspends/interrupts audio).
    document.addEventListener('visibilitychange', function () { if (!document.hidden && ctx && ctx.state !== 'running') { try { ctx.resume(); } catch (e) {} } });
  } catch (e) {}

  // Rendering needs no user gesture: do it shortly after load, away from first paint.
  setTimeout(prerender, 600);
})();
