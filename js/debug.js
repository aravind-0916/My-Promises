/* debug.js: frame-rate overlay, only with ?debug=1. Otherwise it does nothing at all.
 * window.Debug = { active, stats() -> null | {fps, frames, dropped, longTasks, longest, source}, reset() }
 */
(function () {
  'use strict';
  if (new URLSearchParams(location.search).get('debug') !== '1') {
    window.Debug = { active: false, stats: () => null, reset() {} };
    return;
  }
  const FRAME = 1000 / 60;
  let frames = 0, dropped = 0, longTasks = 0, longest = 0, fps = 0, last = 0, winStart = 0, winFrames = 0, source = 'frame-gap';

  const box = document.createElement('div');
  box.id = 'debugHud';
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:fixed;z-index:2147483647;left:6px;top:calc(env(safe-area-inset-top) + 2px);pointer-events:none;background:rgba(0,0,0,.82);color:#7dffa8;font:11px/1.35 ui-monospace,Menlo,monospace;padding:4px 7px;border-radius:6px;white-space:pre;contain:layout paint';
  box.textContent = 'fps …';

  const long = ms => { longTasks++; if (ms > longest) longest = ms; };
  try {
    if (window.PerformanceObserver && (PerformanceObserver.supportedEntryTypes || []).includes('longtask')) {
      new PerformanceObserver(list => list.getEntries().forEach(e => long(e.duration))).observe({ entryTypes: ['longtask'] });
      source = 'longtask';
    }
  } catch (e) {}

  function tick(now) {
    if (last) {
      const gap = now - last;
      frames++; winFrames++;
      if (gap > FRAME * 1.5) dropped += Math.round(gap / FRAME) - 1;
      if (source === 'frame-gap' && gap > 50) long(gap);
    }
    last = now;
    if (!winStart) winStart = now;
    if (now - winStart >= 500) {
      fps = Math.round(winFrames * 1000 / (now - winStart));
      winStart = now; winFrames = 0;
      box.textContent = `fps ${fps}\ndropped ${dropped}\nlong ${longTasks} (max ${Math.round(longest)} ms)`;
    }
    requestAnimationFrame(tick);
  }
  // time spent in the background is not jank
  document.addEventListener('visibilitychange', () => { last = 0; winStart = 0; winFrames = 0; });

  const start = () => { document.body.appendChild(box); requestAnimationFrame(tick); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });

  window.Debug = {
    active: true,
    stats: () => ({ fps, frames, dropped, longTasks, longest, source }),
    reset() { frames = dropped = longTasks = longest = 0; last = 0; }
  };
})();
