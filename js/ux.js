/* ux.js: first-launch onboarding, long-press card menu, service-worker registration with an update prompt,
 * and the offline banner. Needs window.MP (app.js); uses window.Sync and window.Motion when present.
 * window.UX = { showOnboarding(), openMenu(promiseId), showUpdate(registration) }
 */
(function () {
  'use strict';
  const MP = window.MP;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduced = () => (window.Motion ? Motion.reduced() : matchMedia('(prefers-reduced-motion: reduce)').matches);
  const on = (name, fn) => { if (MP && MP.on) MP.on(name, fn); };
  const names = () => (MP && MP.names ? MP.names() : (MP && MP.state && MP.state.names) || { a: 'Him', b: 'Her' });
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };

  const style = document.createElement('style');
  style.textContent = `
.onb{position:fixed;inset:0;display:none;flex-direction:column;background:radial-gradient(90% 55% at 50% 35%,#3a1a22 0%,#0f0b0d 70%);color:var(--ink,#f7ede8);padding:calc(env(safe-area-inset-top) + 8px) 0 calc(18px + env(safe-area-inset-bottom));outline:none}
.onb.open{display:flex;animation:onbIn .2s ease}
@keyframes onbIn{from{opacity:0}}
.onb-top{display:flex;justify-content:flex-end;padding:0 14px}
.onb-skip{background:none;color:var(--muted,#b9a39c);font-weight:600;font-size:15px;min-width:64px}
.onb-track{flex:1;min-height:0;display:flex;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;touch-action:pan-x;overscroll-behavior:contain;scrollbar-width:none}
.onb-track::-webkit-scrollbar{display:none}
.onb-card{flex:0 0 100%;width:100%;scroll-snap-align:start;scroll-snap-stop:always;overflow-y:auto;display:flex;flex-direction:column;align-items:center;text-align:center;padding:0 28px}
.onb-card>:first-child{margin-top:auto}.onb-card>:last-child{margin-bottom:auto}
.onb-art{font-size:72px;line-height:1.2}
.onb-card h2{font-size:30px;color:var(--champ,#f5e3c3);margin:14px 0 12px;font-family:var(--serif,Georgia,serif)}
.onb-card p{color:var(--muted,#b9a39c);margin:0 0 12px;max-width:340px}
.onb-card ol{color:var(--muted,#b9a39c);text-align:left;margin:0 0 12px;padding-left:22px;max-width:340px}
.onb-me{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;width:100%;max-width:340px;margin:0 0 14px}
.onb-me button{border-radius:16px;min-height:52px;padding:6px 10px;overflow-wrap:anywhere;background:rgba(245,227,195,.08);border:1px solid var(--line,rgba(245,227,195,.13));color:var(--champ,#f5e3c3)}
.onb-me button[aria-pressed=true]{background:var(--gold,#eec3aa);color:var(--goldInk,#2a1712)}
.onb-foot{width:100%;max-width:420px;margin:0 auto;padding:12px 24px 0;display:grid;gap:12px}
.onb-dots{display:flex;justify-content:center;gap:6px}
.onb-dots i{width:8px;height:8px;border-radius:9px;background:rgba(245,227,195,.22);transition:transform .2s,opacity .2s;opacity:.7}
.onb-dots i.on{background:#eec3aa;transform:scale(1.35);opacity:1}
.onb-next{min-height:56px;font-size:17px}
.item,.item *{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
.mo-more{position:absolute;width:1px;height:1px;min-height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
.mo-more:focus-visible{position:static;width:100%;height:auto;min-height:44px;clip-path:none;margin:-6px 0 14px;background:rgba(245,227,195,.14);color:var(--champ,#f5e3c3)}
.mo-menu{display:grid;gap:10px;margin-top:6px}
.mo-menu button{min-height:52px}
.mo-menu .danger{background:rgba(214,36,94,.18);border:1px solid rgba(255,122,162,.45);color:#ffb3c6}
.mo-menu-q{font-family:var(--hand,cursive);font-size:24px;line-height:1.15;text-align:center;color:var(--champ,#f5e3c3);margin:0 0 6px;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.mo-net{position:fixed;z-index:88;left:50%;top:calc(env(safe-area-inset-top) + 10px);width:max-content;max-width:calc(100% - 136px);transform:translate3d(-50%,-12px,0);opacity:0;visibility:hidden;pointer-events:none;background:#2a1f23;border:1px solid rgba(245,227,195,.25);color:var(--champ,#f5e3c3);border-radius:22px;padding:6px 14px;font-size:13px;line-height:1.3;font-weight:600;text-align:center;transition:transform .2s,opacity .2s,visibility 0s .2s}
.mo-net.show{transform:translate3d(-50%,0,0);opacity:1;visibility:visible;transition:transform .2s,opacity .2s}
.mo-update{position:fixed;z-index:89;left:12px;right:12px;top:calc(env(safe-area-inset-top) + 62px);max-width:420px;margin:0 auto;display:flex;align-items:center;gap:8px;background:#2a1f23;border:1px solid rgba(245,227,195,.3);border-radius:18px;padding:8px 8px 8px 14px;color:var(--ink,#f7ede8);font-size:14px;font-weight:600;animation:updIn .32s cubic-bezier(.2,.9,.25,1)}
.mo-update span{flex:1}
.mo-update button{flex:0 0 auto}
.mo-update .x{width:44px;padding:0;background:none;color:var(--muted,#b9a39c)}
html.lock .mo-update{display:none}
@keyframes updIn{from{opacity:0;transform:translate3d(0,-14px,0)}}`;
  document.head.appendChild(style);

  /* ================= onboarding ================= */
  let onb = null;
  function showOnboarding() {
    if (onb && onb.classList.contains('open')) return;
    if (onb) onb.remove(); // closed by the back gesture or Escape
    const N = names();
    const canNotify = !!(window.Sync && Sync.enable && (!Sync.supported || Sync.supported()));
    const el = onb = document.createElement('div');
    el.id = 'onb'; el.className = 'onb'; el.tabIndex = -1;
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Welcome to My promises');
    el.innerHTML = `
<div class="onb-top"><button type="button" class="onb-skip" aria-label="Skip the introduction">Skip</button></div>
<div class="onb-track">
 <section class="onb-card" role="group" aria-label="1 of 3"><div class="onb-art" aria-hidden="true">💌</div><h2>Our promise book</h2><p>I made this little book for you and me. Let’s write down the promises we make to each other and keep them somewhere lovely.</p><p>Everything stays on our phones.</p></section>
 <section class="onb-card" role="group" aria-label="2 of 3"><div class="onb-art" aria-hidden="true">🔏</div><h2>How we seal one</h2><ol><li>We write the promise.</li><li>You and I each press a thumbprint and stamp a seal.</li><li>It goes into an envelope, sealed for good.</li></ol><p>Not together right now? We send it as a link and the other one of us adds their seal.</p></section>
 <section class="onb-card" role="group" aria-label="3 of 3"><div class="onb-art" aria-hidden="true">📱</div><h2>Is this my phone or&nbsp;yours?</h2>
  <div class="onb-me">${['a', 'b'].map(k => `<button type="button" data-me="${k}" aria-pressed="${((MP.state && MP.state.me) || 'a') === k}">${esc(N[k])}</button>`).join('')}</div>
  ${canNotify ? '<p>Turn on notifications so you know when I send you a promise.</p><button type="button" class="ghost onb-notify">Enable notifications</button>'
    : '<p>To hear from me, add this app to your Home Screen (Share, then Add to Home Screen) and turn notifications on in Settings.</p>'}
 </section>
</div>
<div class="onb-foot"><div class="onb-dots" aria-hidden="true"><i class="on"></i><i></i><i></i></div><button type="button" class="gold onb-next">Next</button></div>`;
    document.body.appendChild(el);
    const track = el.querySelector('.onb-track'), cards = [...el.querySelectorAll('.onb-card')], dots = [...el.querySelectorAll('.onb-dots i')], next = el.querySelector('.onb-next');
    let cur = -1, raf = 0;
    const update = () => {
      raf = 0;
      const i = Math.max(0, Math.min(2, Math.round(track.scrollLeft / (track.clientWidth || 1))));
      if (i === cur) return;
      cur = i;
      dots.forEach((d, j) => d.classList.toggle('on', j === i));
      cards.forEach((c, j) => { c.inert = j !== i; c.setAttribute('aria-hidden', j === i ? 'false' : 'true'); });
      next.textContent = i === 2 ? 'Start our book ♥' : 'Next';
    };
    track.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(update); }, { passive: true });
    const close = () => {
      if (MP.closeOverlay) MP.closeOverlay(el);
      el.remove(); onb = null;
    };
    el.querySelector('.onb-skip').onclick = close;
    next.onclick = () => {
      update();
      if (cur >= 2) return close();
      track.scrollTo({ left: (cur + 1) * track.clientWidth, behavior: reduced() ? 'auto' : 'smooth' });
    };
    el.querySelector('.onb-me').onclick = e => {
      const b = e.target.closest('[data-me]'); if (!b) return;
      MP.state.me = b.dataset.me; MP.save && MP.save(); MP.render && MP.render();
      el.querySelectorAll('[data-me]').forEach(x => x.setAttribute('aria-pressed', x === b));
    };
    const nb = el.querySelector('.onb-notify');
    if (nb) nb.onclick = () => { try { Promise.resolve(Sync.enable()).catch(() => {}); } catch (e) {} }; // stays inside the tap: iOS needs the gesture
    store.set('mpOnboarded', '1');
    if (MP.openOverlay) MP.openOverlay(el); else el.classList.add('open');
    update();
    el.focus({ preventScroll: true });
  }
  function maybeOnboard() {
    if (onb || !MP || MP.firstRun !== true || store.get('mpOnboarded')) return;
    if (MP.stack && MP.stack().length) return;
    showOnboarding();
  }

  /* ================= long-press card menu ================= */
  const HOLD = 480;
  const promiseOf = item => {
    const id = item.dataset.open || item.dataset.edit;
    return ((MP && MP.state && MP.state.list) || []).find(p => p.id === id);
  };
  function openMenu(id) {
    const p = ((MP && MP.state && MP.state.list) || []).find(q => q.id === id);
    if (!p || !MP.makeSheet || (MP.stack && MP.stack().length)) return;
    const el = MP.makeSheet('cardMenu', 'Promise', '');
    const body = el.querySelector('.sbody') || el;
    const isSealed = MP.sealed ? MP.sealed(p) : !!p.sealedAt;
    body.innerHTML = `<p class="mo-menu-q">“${esc(p.text)}”</p><div class="mo-menu">${isSealed ? '' : '<button type="button" class="ghost" data-act="edit">Edit draft</button>'}${isSealed || (MP.hasMark && MP.hasMark(p, MP.me())) ? '<button type="button" class="gold" data-act="share">Share</button>' : ''}<button type="button" class="ghost danger" data-act="tear">Tear up</button><button type="button" class="ghost" data-act="cancel">Cancel</button></div>`;
    body.querySelector('.mo-menu').onclick = e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      MP.closeOverlay(el);
      if (b.dataset.act === 'edit') MP.openEditor(p);
      else if (b.dataset.act === 'share') MP.shareLetter(p, isSealed ? 'sealed' : 'sign'); // synchronous: navigator.share needs the tap
      else if (b.dataset.act === 'tear') MP.askTearUp(p);
    };
    MP.openOverlay(el);
  }

  let press = null;          // {timer, x, y, id}
  let held = false;          // a long press fired and the finger is still down
  const cancelPress = () => { if (press) { clearTimeout(press.timer); press = null; } };
  function swallowNextClick() {
    const stop = e => { e.preventDefault(); e.stopImmediatePropagation(); off(); };
    const off = () => { window.removeEventListener('click', stop, true); window.removeEventListener('pointerdown', off, true); clearTimeout(t); };
    const t = setTimeout(off, 700);
    window.addEventListener('click', stop, true);
    window.addEventListener('pointerdown', off, true); // a fresh touch is a new intention
  }
  document.addEventListener('pointerdown', e => {
    cancelPress(); held = false;
    const item = e.target.closest && e.target.closest('#list .item');
    if (!item || e.button !== 0 || e.isPrimary === false) return;
    const p = promiseOf(item); if (!p) return;
    press = { x: e.clientX, y: e.clientY, id: p.id, timer: setTimeout(() => {
      press = null; held = true;
      try { window.SFX && SFX.tap && SFX.tap(); } catch (err) {}
      openMenu(p.id);
    }, HOLD) };
  }, { passive: true });
  document.addEventListener('pointermove', e => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress(); }, { passive: true });
  const release = () => {
    cancelPress();
    if (held) { held = false; swallowNextClick(); }
  };
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', () => { cancelPress(); held = false; }, true);
  document.addEventListener('scroll', cancelPress, { capture: true, passive: true });
  document.addEventListener('touchend', e => { if (held && e.cancelable) e.preventDefault(); }, { passive: false }); // no synthetic click on iOS
  document.addEventListener('contextmenu', e => {
    const item = e.target.closest && e.target.closest('#list .item');
    if (!item) { if (held) e.preventDefault(); return; }
    e.preventDefault();
    cancelPress();
    const p = promiseOf(item); if (p) openMenu(p.id);
  });

  /* VoiceOver and keyboard users get the same menu from a visually hidden button after each card */
  function addMoreButtons() {
    document.querySelectorAll('#list .item').forEach(item => {
      const n = item.nextElementSibling;
      if (n && n.classList.contains('mo-more')) return;
      const p = promiseOf(item); if (!p) return;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'mo-more'; b.dataset.more = p.id;
      b.textContent = 'More actions';
      b.setAttribute('aria-label', 'More actions for “' + String(p.text).slice(0, 60) + '”');
      item.after(b);
    });
  }
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-more]'); if (b) openMenu(b.dataset.more); });

  /* ================= offline banner ================= */
  let net = null, netT = 0;
  function netBanner(online, announce) {
    if (!net) {
      net = document.createElement('div');
      net.className = 'mo-net'; net.setAttribute('role', 'status');
      document.body.appendChild(net);
    }
    clearTimeout(netT);
    if (!online) { net.textContent = 'You’re offline. Our promises are safe here\u00a0♥'; net.classList.add('show'); }
    else if (announce && net.classList.contains('show')) { net.textContent = 'Back online ♥'; netT = setTimeout(() => net.classList.remove('show'), 2200); }
    else net.classList.remove('show');
  }
  window.addEventListener('offline', () => netBanner(false, true));
  window.addEventListener('online', () => netBanner(true, true));

  /* ================= service worker + update prompt ================= */
  let asked = false, reloaded = false, bar = null;
  const reload = () => { if (!reloaded) { reloaded = true; (window.UX.reload || (() => location.reload()))(); } };
  function showUpdate(reg) {
    if (bar) return;
    bar = document.createElement('div');
    bar.className = 'mo-update'; bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>A new version is ready&nbsp;♥</span><button type="button" class="gold" data-upd="go">Refresh</button><button type="button" class="x" data-upd="no" aria-label="Dismiss update message">✕</button>';
    bar.onclick = e => {
      const b = e.target.closest('[data-upd]'); if (!b) return;
      if (b.dataset.upd === 'no') { bar.remove(); bar = null; return; }
      asked = true; b.disabled = true; b.textContent = 'Updating…';
      if (reg.waiting) { reg.waiting.postMessage({ type: 'skip' }); setTimeout(reload, 4000); }
      else reload();
    };
    document.body.appendChild(bar);
  }
  function registerSW() {
    const sw = navigator.serviceWorker;
    if (!sw || !sw.register) return;
    sw.addEventListener('controllerchange', () => { if (asked) reload(); }); // never reload unless the user asked
    Promise.resolve(sw.register('sw.js', { updateViaCache: 'none' })).then(reg => {
      if (!reg) return;
      const waiting = () => { if (reg.waiting && sw.controller) showUpdate(reg); };
      const watch = w => w && w.addEventListener('statechange', () => { if (w.state === 'installed' && sw.controller) showUpdate(reg); });
      waiting(); watch(reg.installing);
      reg.addEventListener('updatefound', () => watch(reg.installing));
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        waiting();
        Promise.resolve(reg.update && reg.update()).catch(() => {});
      });
    }).catch(() => {});
  }

  /* ================= boot ================= */
  window.UX = { showOnboarding, openMenu, showUpdate, reload: null };
  on('render', addMoreButtons);
  on('ready', () => { addMoreButtons(); maybeOnboard(); });
  const start = () => {
    addMoreButtons();
    if (navigator.onLine === false) netBanner(false);
    maybeOnboard(); // covers a 'ready' emitted before this file subscribed
  };
  if (document.readyState === 'complete') start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
  registerSW();
})();
