/* motion.js: window.Motion. Spring animations, drag-to-dismiss sheets, swipe-down stage, press feedback.
 * Only transform and opacity are ever animated. Classic script, no dependencies (uses window.MP if present).
 *
 * Motion.T            {fast:120, mid:200, slow:320}   (ms)
 * Motion.reduced()    true when the user asked for reduced motion
 * Motion.spring(el, from, to, opts) -> Animation
 *     from, to : {x, y (px), scale, scaleX, scaleY, rotate (deg), opacity (only if given in from or to)}
 *     opts     : {stiffness=420, damping=34, mass=1, velocity=0 (share of the from->to distance per second,
 *                positive = towards `to`), delay=0, composite, commit:false (write `to` as inline style at the end)}
 *     The element's own style should already equal `to` unless commit is true. Await anim.finished.
 * Motion.sheet(el, {onDismiss, canDismiss}) -> {destroy}
 *     Interactive drag-to-dismiss for a bottom sheet (.sheet, open = class "open"). onDismiss() must close it
 *     (default MP.closeOverlay(el)). canDismiss() returning false makes it spring back instead. Idempotent.
 * Motion.swipeDown(el, {onDismiss, canDismiss}) -> {destroy}   the same for the full-screen #stage
 *     (default onDismiss clicks #stBack).
 * Motion.shake(el)    a paper "thud"        Motion.squash(el)   a quick squash and stretch
 * Elements with [data-nodrag], canvases and form fields never start a drag.
 */
(function () {
  'use strict';
  const T = Object.freeze({ fast: 120, mid: 200, slow: 320 });
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const reduced = () => !!(mq && mq.matches);
  const NODRAG = 'canvas,input,textarea,select,[contenteditable=""],[contenteditable=true],[data-nodrag]';
  const SLOP = 8;

  /* ---------- spring ---------- */
  function curve(k, c, m, v0) { // progress samples (0 -> 1) at 60 Hz
    const out = [0]; let x = 0, v = v0;
    for (let i = 0; i < 72; i++) {
      for (let j = 0; j < 4; j++) { const h = 1 / 240; v += (k * (1 - x) - c * v) / m * h; x += v * h; }
      out.push(x);
      if (Math.abs(1 - x) < 0.002 && Math.abs(v) < 0.05) break;
    }
    out[out.length - 1] = 1;
    return out;
  }
  const BASE = { x: 0, y: 0, scale: 1, rotate: 0, opacity: 1 };
  function frame(a, b, p) {
    const at = (key, dflt) => { const s = a[key] ?? dflt, e = b[key] ?? dflt; return s + (e - s) * p; };
    const s = at('scale', 1);
    const f = { transform: `translate3d(${at('x', 0).toFixed(2)}px,${at('y', 0).toFixed(2)}px,0) rotate(${at('rotate', 0).toFixed(3)}deg) scale(${(at('scaleX', 1) * s).toFixed(4)},${(at('scaleY', 1) * s).toFixed(4)})` };
    if ('opacity' in a || 'opacity' in b) f.opacity = Math.max(0, Math.min(1, at('opacity', 1)));
    return f;
  }
  function spring(el, from = {}, to = {}, o = {}) {
    const pts = reduced() ? [0, 1] : curve(o.stiffness || 420, o.damping || 34, o.mass || 1, o.velocity || 0);
    const opts = { duration: reduced() ? 1 : Math.round((pts.length - 1) * 1000 / 60), easing: 'linear', delay: reduced() ? 0 : o.delay || 0, fill: 'backwards' };
    if (o.composite) opts.composite = o.composite;
    const anim = el.animate(pts.map(p => frame(from, to, p)), opts);
    if (o.commit) anim.finished.then(() => { const f = frame(from, to, 1); el.style.transform = f.transform; if ('opacity' in f) el.style.opacity = f.opacity; }, () => {});
    return anim;
  }

  /* ---------- thud / squash ---------- */
  function play(el, frames, duration) {
    if (!el || !el.animate || reduced()) return null;
    return el.animate(frames.map(transform => ({ transform })), { duration, easing: 'cubic-bezier(.3,.7,.3,1)', composite: 'add' });
  }
  const shake = el => play(el, ['translate3d(0,0,0) scale(1)', 'translate3d(0,5px,0) scale(.992)', 'translate3d(0,-2px,0) scale(1.002)', 'translate3d(0,1px,0) scale(1)', 'translate3d(0,0,0) scale(1)'], T.slow);
  const squash = el => play(el, ['scale(1,1)', 'scale(1.06,.92)', 'scale(.97,1.04)', 'scale(1.01,.99)', 'scale(1,1)'], T.slow);

  /* ---------- drag engine (shared by sheet and stage) ---------- */
  const rubber = (d, max) => max * (1 - 1 / (d * 0.55 / max + 1));

  function canScrollUp(target, root) { // is anything between target and root scrolled away from its top?
    for (let n = target; n && n.nodeType === 1; n = n.parentElement) {
      if (n.scrollTop > 0) return true;
      if (n === root) break;
    }
    return false;
  }

  function draggable(el, cfg) {
    let g = null, settling = null;

    const isOpen = () => el.classList.contains(cfg.openClass);

    function begin(x, y, target, t, mouse) {
      g = null;
      if (!isOpen() || settling || !target || (target.closest && target.closest(NODRAG))) return;
      const handle = !!cfg.isHandle(target, y);
      if (mouse && !handle) return;
      if (!handle && canScrollUp(target, el)) return;
      g = { x0: x, y0: y, handle, target, drag: false, dy: 0, at: 0, samples: [{ y, t }] };
    }

    /* returns true when the gesture belongs to us (caller then preventDefaults) */
    function move(x, y, t, cancelable) {
      if (!g) return false;
      const dx = x - g.x0, dy = y - g.y0;
      if (!g.drag) {
        const adx = Math.abs(dx), ady = Math.abs(dy);
        if (!cancelable) { g = null; return false; }          // the browser is already scrolling
        if (adx > SLOP && adx > ady) { g = null; return false; }
        const wanted = dy > 0 || g.handle;
        if (!wanted) { if (ady > SLOP) g = null; return false; }
        if (ady < SLOP) return dy > 0 && ady >= adx;          // claim early so Safari does not start to scroll
        g.drag = true;
        g.y0 += dy > 0 ? SLOP : -SLOP;
        g.h = el.offsetHeight || innerHeight;
        cfg.start(g);
      }
      g.samples.push({ y, t });
      while (g.samples.length > 2 && t - g.samples[0].t > 100) g.samples.shift();
      const d = y - g.y0;
      g.dy = d >= 0 ? d : -rubber(-d, cfg.rubberMax);
      cfg.apply(g);
      return true;
    }

    function end(t, cancelled) {
      const s = g; g = null;
      if (!s || !s.drag) return false;
      const a = s.samples[0], b = s.samples[s.samples.length - 1];
      let v = b.t > a.t ? (b.y - a.y) / (b.t - a.t) : 0;     // px per ms, down is positive
      if (t - b.t > 90) v = 0;                               // finger rested before lifting
      const far = s.dy > Math.min(s.h * cfg.distance, cfg.maxDistance);
      let dismiss = !cancelled && s.dy > 0 && ((v > 0.5 && s.dy > 20) || (far && v > -0.2));
      if (dismiss && cfg.canDismiss && cfg.canDismiss() === false) dismiss = false;
      settling = (dismiss ? cfg.dismiss(s, v) : cfg.back(s, v)).finally(() => { settling = null; });
      return true;
    }

    const swallowClick = () => { // the click that may follow a drag must not press anything
      const stop = e => { e.stopPropagation(); e.preventDefault(); };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, true), 60);
    };

    const touchStart = e => {
      if (e.touches.length !== 1) { end(e.timeStamp, true); return; }
      const t = e.touches[0];
      begin(t.clientX, t.clientY, e.target, e.timeStamp, false);
    };
    const touchMove = e => {
      if (!g) return;
      if (e.touches.length !== 1) { end(e.timeStamp, true); return; }
      const t = e.touches[0];
      if (move(t.clientX, t.clientY, e.timeStamp, e.cancelable !== false) && e.cancelable) e.preventDefault();
    };
    const touchEnd = e => { if (end(e.timeStamp, false)) { if (e.cancelable) e.preventDefault(); swallowClick(); } };
    const touchCancel = e => { end(e.timeStamp, true); };

    /* mouse (desktop): handle only */
    const down = e => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      begin(e.clientX, e.clientY, e.target, e.timeStamp, true);
      if (!g) return;
      const mm = ev => { if (move(ev.clientX, ev.clientY, ev.timeStamp, true)) ev.preventDefault(); };
      const mu = ev => {
        window.removeEventListener('pointermove', mm); window.removeEventListener('pointerup', mu); window.removeEventListener('pointercancel', mu);
        if (end(ev.timeStamp, ev.type === 'pointercancel')) swallowClick();
      };
      window.addEventListener('pointermove', mm); window.addEventListener('pointerup', mu); window.addEventListener('pointercancel', mu);
    };

    el.addEventListener('touchstart', touchStart, { passive: true });
    el.addEventListener('touchmove', touchMove, { passive: false });
    el.addEventListener('touchend', touchEnd, { passive: false });
    el.addEventListener('touchcancel', touchCancel, { passive: true });
    el.addEventListener('pointerdown', down);
    return {
      destroy() {
        el.removeEventListener('touchstart', touchStart); el.removeEventListener('touchmove', touchMove);
        el.removeEventListener('touchend', touchEnd); el.removeEventListener('touchcancel', touchCancel);
        el.removeEventListener('pointerdown', down);
        attached.delete(el);
      }
    };
  }

  /* animate to the closed position, ask the app to close, then drop every inline style without a flash */
  async function leave(el, openClass, from, to, ms, onDismiss, extra) {
    const anim = el.animate([from, to], { duration: reduced() ? 1 : ms, easing: 'cubic-bezier(.3,.7,.4,1)', fill: 'forwards' });
    if (extra) extra.out(reduced() ? 1 : ms);
    try { await anim.finished; } catch (e) {}
    Object.assign(el.style, to);
    anim.cancel();
    try { onDismiss(); } catch (e) { console.error(e); }
    const stayed = el.classList.contains(openClass);
    el.style.transform = ''; el.style.opacity = '';
    void el.offsetWidth;                       // commit the closed state while transitions are still off
    el.style.transition = '';
    if (extra) extra.done();
    if (stayed) spring(el, from.y != null ? { y: from.y } : {}, {});
  }
  const durationFor = (rest, v) => Math.round(Math.max(T.fast, Math.min(T.slow, rest / Math.max(v, 1.4))));

  /* ---------- sheet ---------- */
  const attached = new WeakMap();
  function veilFor() { // fade the dimming only when this is the single overlay
    const v = document.getElementById('veil');
    const n = window.MP && MP.stack ? MP.stack().length : 1;
    if (!v || !v.classList.contains('open') || n > 1) return null;
    let cur = 1, anim = null;
    return {
      set(o) { cur = o; v.style.transition = 'none'; v.style.opacity = o.toFixed(3); },
      out(ms) { anim = v.animate([{ opacity: cur }, { opacity: 0 }], { duration: ms, fill: 'forwards' }); },
      back() { v.style.opacity = ''; v.style.transition = ''; },
      done() { v.style.opacity = '0'; if (anim) anim.cancel(); void v.offsetWidth; v.style.transition = ''; v.style.opacity = ''; }
    };
  }

  function sheet(el, opts = {}) {
    if (!el) return null;
    if (attached.has(el)) return attached.get(el);
    let veil = null;
    const onDismiss = opts.onDismiss || (() => window.MP && MP.closeOverlay(el));
    const h = draggable(el, {
      openClass: 'open', distance: 0.33, maxDistance: 260, rubberMax: 44, canDismiss: opts.canDismiss,
      isHandle: (t, y) => (t.closest && t.closest('.grab,.shead,[data-drag]')) || y - el.getBoundingClientRect().top < 32,
      start() {
        el.getAnimations?.().forEach(a => a.cancel());
        el.style.transition = 'none';
        el.classList.add('mo-drag');
        const a = document.activeElement;
        if (a && el.contains(a) && a.matches('input,textarea')) a.blur();
        veil = veilFor();
      },
      apply(g) {
        el.style.transform = `translate3d(0,${g.dy.toFixed(1)}px,0)`;
        if (veil) veil.set(1 - Math.max(0, Math.min(1, g.dy / g.h)));
      },
      back(g, v) {
        el.style.transform = '';
        if (veil) veil.back();
        const a = spring(el, { y: g.dy }, {}, { velocity: g.dy ? Math.max(-12, Math.min(12, -v * 1000 / g.dy)) : 0 });
        return a.finished.catch(() => {}).then(() => { el.style.transition = ''; el.classList.remove('mo-drag'); });
      },
      dismiss(g, v) {
        const end = g.h * 1.05;
        return leave(el, 'open', { transform: `translate3d(0,${g.dy}px,0)` }, { transform: `translate3d(0,${end}px,0)` }, durationFor(end - g.dy, v), onDismiss, veil)
          .then(() => el.classList.remove('mo-drag'));
      }
    });
    attached.set(el, h);
    return h;
  }

  /* ---------- full-screen stage ---------- */
  function swipeDown(el, opts = {}) {
    if (!el) return null;
    if (attached.has(el)) return attached.get(el);
    const openClass = opts.openClass || 'on';
    const onDismiss = opts.onDismiss || (() => document.getElementById('stBack')?.click());
    const look = dy => {
      const p = Math.max(0, Math.min(1, dy / innerHeight));
      return { transform: `translate3d(0,${dy.toFixed(1)}px,0) scale(${(1 - p * 0.08).toFixed(4)})`, opacity: (1 - p * 0.6).toFixed(3) };
    };
    const h = draggable(el, {
      openClass, distance: 0.22, maxDistance: 180, rubberMax: 36, canDismiss: opts.canDismiss,
      isHandle: t => t.closest && t.closest(el.scrollTop > 0 ? '.stop,[data-drag]' : '.stop,.stitle,[data-drag]'),
      start() { el.style.transition = 'none'; },
      apply(g) { Object.assign(el.style, look(Math.max(0, g.dy))); },
      back(g, v) {
        const from = Math.max(0, g.dy), p = from / innerHeight;
        el.style.transform = ''; el.style.opacity = '';
        const a = spring(el, { y: from, scale: 1 - p * 0.08, opacity: 1 - p * 0.6 }, { opacity: 1 }, { velocity: from ? Math.max(-12, Math.min(12, -v * 1000 / from)) : 0, damping: 38 });
        return a.finished.catch(() => {}).then(() => { el.style.transition = ''; });
      },
      dismiss(g, v) {
        const end = innerHeight * 0.7;
        return leave(el, openClass, look(g.dy), { transform: `translate3d(0,${end}px,0) scale(.92)`, opacity: '0' }, durationFor(end - g.dy, v), onDismiss);
      }
    });
    attached.set(el, h);
    return h;
  }

  /* ---------- press feedback ---------- */
  const style = document.createElement('style');
  style.textContent = `
button,label.ghost,label.gold{transition:transform ${T.fast}ms cubic-bezier(.3,1.6,.6,1)}
button:active:not(:disabled),label.ghost:active,label.gold:active{transform:scale(.96)}
button.item:active{transform:scale(.98)}
.fab:active:not(:disabled){transform:translateX(-50%) scale(.95)}
.sheet .grab,.sheet .shead{touch-action:none;cursor:grab}
.sheet.mo-drag{box-shadow:0 60px 0 0 #161012}
@media (prefers-reduced-motion:reduce){button:active:not(:disabled),button.item:active{transform:none}.fab:active:not(:disabled){transform:translateX(-50%)}}`;
  document.head.appendChild(style);
  document.addEventListener('touchstart', () => {}, { passive: true }); // lets iOS Safari apply :active on touch

  window.Motion = { T, reduced, spring, sheet, swipeDown, shake, squash };
})();
