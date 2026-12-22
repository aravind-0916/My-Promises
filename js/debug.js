/* My promises · debug overlay (only loaded with ?debug=1, see the loader in index.html <head>).
 * Shows FPS (last second), dropped frames (vsyncs without a new frame), long tasks (count + longest) and the
 * longest frame. Fixed, pointer-events:none, contain:strict, text updated twice a second: no layout cost for the app.
 * Safari has no PerformanceObserver "longtask": there a frame > 50 ms is counted as a long task (marked "≈").
 * MP.debug.stats() → numbers; MP.debug.reset() zeroes the counters. */
(function () {
  'use strict';
  var MP = (window.MP = window.MP || {});
  if (MP.debug) return;
  var VSYNC = 1000 / 60, s = { frames: 0, dropped: 0, longTasks: 0, maxLong: 0, maxFrame: 0, fps: 0 }, approx = true;
  try {
    new PerformanceObserver(function (l) {
      l.getEntries().forEach(function (e) { s.longTasks++; s.maxLong = Math.max(s.maxLong, Math.round(e.duration)); });
    }).observe({ type: 'longtask', buffered: true });
    approx = !(window.PerformanceObserver && PerformanceObserver.supportedEntryTypes && PerformanceObserver.supportedEntryTypes.indexOf('longtask') >= 0);
  } catch (e) { approx = true; }

  var box = document.createElement('div');
  box.id = 'mpDebug';
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:fixed;z-index:2147483647;top:calc(env(safe-area-inset-top) + 4px);right:calc(env(safe-area-inset-right) + 4px);' +
    'width:132px;height:62px;contain:strict;pointer-events:none;padding:4px 6px;border-radius:8px;background:rgba(0,0,0,.72);color:#9f9;' +
    'font:10px/1.35 ui-monospace,Menlo,monospace;white-space:pre;transform:translateZ(0)';
  var mount = function () { (document.body || document.documentElement).appendChild(box); };
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);

  var last = 0, secStart = 0, secFrames = 0, lastPaint = 0;
  function loop(t) {
    if (last) {
      var d = t - last;
      if (!document.hidden && d < 1000) { // ignore the gap after the app was in the background
        s.frames++; s.maxFrame = Math.max(s.maxFrame, Math.round(d));
        s.dropped += Math.max(0, Math.round(d / VSYNC) - 1);
        if (approx && d > 50) { s.longTasks++; s.maxLong = Math.max(s.maxLong, Math.round(d)); }
      }
    }
    last = t; secFrames++;
    if (!secStart) secStart = t;
    if (t - secStart >= 1000) { s.fps = Math.round(secFrames * 1000 / (t - secStart)); secFrames = 0; secStart = t; }
    if (t - lastPaint >= 500) {
      lastPaint = t;
      box.textContent = 'FPS ' + s.fps + '\ndropped ' + s.dropped + '\nlong ' + (approx ? '≈' : '') + s.longTasks + ' max ' + s.maxLong + 'ms\nframe max ' + s.maxFrame + 'ms';
      box.style.color = s.fps >= 55 ? '#9f9' : s.fps >= 40 ? '#fd6' : '#f88';
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  MP.debug = {
    stats: function () { var o = {}; for (var k in s) o[k] = s[k]; o.longTaskApprox = approx; return o; },
    reset: function () { s.frames = s.dropped = s.longTasks = s.maxLong = s.maxFrame = 0; },
    el: box,
  };
})();
