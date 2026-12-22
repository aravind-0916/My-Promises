/* sync.js (window.Sync): the whole Web Push client. Subscribe / re-subscribe, pairing, retry queue,
 * delivery receipts, reactions, and the daily + anniversary reminder settings.
 * Talks to the app only through window.MP (see ARCHITECTURE.md). The relay is worker/worker.js. */
(function () {
  'use strict';
  /* The public VAPID key is public by design; the private key lives only in the Worker. The app key is typed in once. */
  const VAPID_PUBLIC = 'BB3_LACMCnddVmyxqp0dwpaTwKaJIPYvhbVlyu0-eCiCefHKXmModYSQthve0y1deJVv--BQ4Q5uaFSCnaCLt3o';
  const RELAY_URL = 'https://promises-push.aravind-promises.workers.dev';
  const Q_CAP = 20, Q_TTL = 3 * 864e5;
  const REACT = { heart: { e: '❤️', label: 'Send a heart', noun: 'a heart' }, hug: { e: '🤗', label: 'Send a hug', noun: 'a hug' }, kiss: { e: '😘', label: 'Send a kiss', noun: 'a kiss' } };

  if (window.Sync) return;
  const MP = () => window.MP;
  const S = () => MP().state;
  const P = () => S().push || (S().push = {});
  const me = () => (S().me === 'b' ? 'b' : 'a');
  const other = (k) => (k === 'a' ? 'b' : 'a');
  const nameOf = (k) => (S().names && S().names[k]) || (k === 'a' ? 'Your love' : 'your love');
  const daily = () => { const d = S().daily || (S().daily = {}); if (!/^\d\d:\d\d$/.test(d.time || '')) d.time = '08:00'; return d; };
  const save = () => MP().save();
  const toast = (t) => MP().toast && MP().toast(t);
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const enc = (o) => MP().b64u.enc(JSON.stringify(o));
  const dec = (s) => { try { return JSON.parse(MP().b64u.dec(s)); } catch (e) { return null; } };
  const base = () => (MP().base ? MP().base() : location.origin + location.pathname);

  /* ---------- capability ---------- */
  const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const hasRelay = () => !!(P().relay && P().relay.url && P().relay.key);
  const paired = () => !!(P().partnerSub && !P().partnerGone && hasRelay());
  const swReady = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('no service worker')), 8000))]);

  /* ---------- relay calls ---------- */
  async function api(path, body) {
    if (!hasRelay()) return { ok: false, status: 0, j: {} };
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl && setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(P().relay.url + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-app-key': P().relay.key }, body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined });
      const j = await r.json().catch(() => ({}));
      return { ok: r.ok && j.ok !== false, status: r.status, j };
    } catch (e) { return { ok: false, status: 0, j: {} }; } finally { if (t) clearTimeout(t); }
  }
  const transient = (st) => st === 0 || st === 429 || st >= 500;
  async function post(sub, msg) { // one attempt -> {ok,status,gone,retry}
    const r = await api('/send', { subscription: sub, title: msg.title, body: msg.body, url: msg.url, tag: msg.tag });
    const upstream = r.status === 200 ? Number(r.j.status) || 0 : 0; // the push service's own answer
    return { ok: r.ok, status: upstream || r.status, gone: !!r.j.gone, retry: !r.ok && !r.j.gone && (transient(r.status) || upstream === 429 || upstream >= 500) };
  }

  /* ---------- partner gone ---------- */
  function markGone() {
    if (P().partnerGone) return;
    P().partnerGone = true; save(); drawStatus();
    toast(`${nameOf(other(me()))}'s phone stopped receiving. Open Settings and tap Re-pair`);
  }

  /* ---------- retry queue (state.outbox) ---------- */
  const outbox = () => (Array.isArray(S().outbox) ? S().outbox : (S().outbox = []));
  const prune = () => { const now = Date.now(); S().outbox = outbox().filter((x) => x && x.msg && now - x.at < Q_TTL); };
  function enqueue(msg) {
    prune();
    const q = outbox().filter((x) => x.msg.tag !== msg.tag);
    q.push({ msg, at: Date.now() });
    S().outbox = q.slice(-Q_CAP); save();
  }
  const dequeue = (tag) => { const n = outbox().length; S().outbox = outbox().filter((x) => x.msg.tag !== tag); if (S().outbox.length !== n) save(); };
  function delivered(msg) { if (msg.tag === 'pair') { P().announced = true; save(); } }

  async function send(msg) {
    const m = { title: String(msg.title || 'My promises'), body: String(msg.body || ''), url: String(msg.url || ''), tag: String(msg.tag || 'mp') };
    if (!P().partnerSub || !hasRelay()) return { ok: false, queued: false, status: 0, gone: false };
    if (P().partnerGone) return { ok: false, queued: false, status: 410, gone: true };
    let r = await post(P().partnerSub, m);
    if (r.gone) { // the partner may have a newer subscription on the relay: try it once, never loop
      const old = P().partnerSub.endpoint;
      await syncCouple(true);
      if (P().partnerSub && P().partnerSub.endpoint !== old) r = await post(P().partnerSub, m);
    }
    if (r.ok) { dequeue(m.tag); delivered(m); }
    else if (r.gone) markGone();
    else if (r.retry) enqueue(m);
    return { ok: r.ok, queued: !r.ok && r.retry, status: r.status, gone: r.gone };
  }

  let flushing = null;
  function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      prune();
      for (const item of outbox().slice()) {
        if (!paired() || navigator.onLine === false) break;
        if (!outbox().includes(item)) continue; // replaced or removed while we were busy
        const r = await post(P().partnerSub, item.msg);
        if (r.gone) { markGone(); break; }
        if (r.retry || r.status === 401 || r.status === 403) break; // keep for later (until it expires)
        S().outbox = outbox().filter((x) => x !== item); save();
        if (r.ok) delivered(item.msg);
      }
    })().catch(() => {}).then(() => { flushing = null; });
    return flushing;
  }

  /* ---------- couple record on the relay (reminders + self-healing subscriptions) ---------- */
  let relayOld = false, coupleState = ''; // '' | 'ok' | 'error'
  const newCouple = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''); // 128 bits
  const ensureCouple = () => { if (!S().couple) { S().couple = newCouple(); save(); } return S().couple; };
  const validSub = (s) => !!(s && typeof s.endpoint === 'string' && /^https:\/\//.test(s.endpoint));
  async function syncCouple(partnerDead) {
    if (!hasRelay() || !S().couple || !P().mySub) return false;
    const d = daily();
    const r = await api('/couple', { couple: S().couple, who: me(), subscription: P().mySub, prefs: { daily: !!d.on, time: d.time, anniv: !!d.anniv, since: S().since || '' } });
    relayOld = r.status === 404 || r.status === 501;
    coupleState = r.ok ? 'ok' : relayOld ? '' : 'error';
    if (r.ok && validSub(r.j.partner)) adoptFromRelay(r.j.partner, partnerDead);
    drawDaily();
    return r.ok;
  }
  /* Only adopt the relay's copy when it CHANGED since we last saw it, so a newer pairing link is never undone by a stale record. */
  function adoptFromRelay(sub, partnerDead) {
    const p = P(), seen = p.relayPartner, mine = p.mySub && p.mySub.endpoint;
    if (sub.endpoint === mine) return;
    const cur = p.partnerSub && p.partnerSub.endpoint;
    const changed = partnerDead || (seen ? seen !== sub.endpoint : !cur || p.partnerGone);
    p.relayPartner = sub.endpoint;
    if (changed && cur !== sub.endpoint) { p.partnerSub = sub; delete p.partnerGone; drawStatus(); }
    save();
  }
  const leaveCouple = (couple, who) => (couple && hasRelay() ? api('/couple/leave', { couple, who }) : Promise.resolve());

  /* ---------- subscribe ---------- */
  const appKey = () => Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  function setMySub(sub) {
    const json = sub.toJSON ? sub.toJSON() : sub;
    if (!P().mySub || P().mySub.endpoint !== json.endpoint) P().announced = false; // the partner must hear about the new one
    P().mySub = json; save();
  }
  async function enable() {
    if (!supported() || (!standalone() && !P().mySub)) { drawStatus(); toast('Open the Home Screen app first'); return false; }
    try {
      const perm = await Notification.requestPermission(); // first await: iOS needs the tap
      if (perm !== 'granted') { drawStatus(); toast('Notifications were not allowed'); return false; }
      const reg = await swReady();
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey() }));
      setMySub(sub); toast('Notifications on ♥');
    } catch (e) { toast('Could not turn on notifications'); drawStatus(); return false; }
    drawStatus();
    if (daily().on || daily().anniv || P().partnerSub) ensureCouple();
    await announce(); await syncCouple(); flush();
    return true;
  }
  /* launch / restore / pushsubscriptionchange: repair a missing or changed subscription and tell the partner */
  async function refresh() {
    if (supported() && Notification.permission === 'granted' && P().mySub) {
      try {
        const reg = await swReady();
        const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey() }));
        setMySub(sub);
      } catch (e) { /* iOS may want a tap: the Enable button still works */ }
    }
    if (P().partnerSub && P().mySub) ensureCouple();
    drawStatus();
    await announce();
    await syncCouple();
    await flush();
  }

  /* ---------- pairing ---------- */
  const tail = (s) => (s && s.endpoint ? s.endpoint.slice(-24) : '');
  function pairLink(reply) {
    if (!P().mySub) return '';
    const o = { w: me(), s: P().mySub, r: P().relay || undefined, b: reply ? 1 : undefined, c: ensureCouple(), k: tail(P().partnerSub) || undefined };
    return base() + '#pair=' + enc(o);
  }
  let announcing = null;
  function announce() { // send our subscription to the partner so their phone pairs (or re-pairs) too
    if (announcing) return announcing;
    if (!P().mySub || !paired() || P().announced) return Promise.resolve();
    announcing = send({ title: '💞 Paired', body: `${nameOf(me())} is connected. Tap to finish pairing.`, url: pairLink(true), tag: 'pair' })
      .catch(() => {}).then(() => { announcing = null; });
    return announcing;
  }
  const trimUrl = (u) => String(u || '').replace(/\/+$/, '');
  const replied = new Map();
  function applyPair(o, { silent } = {}) {
    if (!o || !validSub(o.s) || (o.w !== 'a' && o.w !== 'b')) return false;
    const p = P();
    if (p.mySub && p.mySub.endpoint === o.s.endpoint) { if (!silent) toast('That link is for the other phone, not this one'); return true; }
    const same = !!(p.partnerSub && p.partnerSub.endpoint === o.s.endpoint) && !p.partnerGone && S().me === other(o.w);
    p.partnerSub = o.s; delete p.partnerGone;
    S().me = other(o.w);

    // relay: learn it once; afterwards a link may only replace the key for the SAME url (key rotation)
    const r = o.r && typeof o.r.url === 'string' && typeof o.r.key === 'string' && /^https:\/\//.test(o.r.url) && o.r.key ? { url: trimUrl(o.r.url), key: o.r.key } : null;
    let rotated = false;
    if (r && !hasRelay()) p.relay = r;
    else if (r && trimUrl(p.relay.url) === r.url && p.relay.key !== r.key) { p.relay = r; rotated = true; }

    // couple id: an invitation replaces ours; two crossing replies both settle on the smaller one
    const c = typeof o.c === 'string' && /^[A-Za-z0-9_-]{22,64}$/.test(o.c) ? o.c : '';
    if (c && c !== S().couple && (!S().couple || !o.b || c < S().couple)) { if (S().couple) leaveCouple(S().couple, me()); S().couple = c; delete p.relayPartner; }

    // do they already hold our current subscription?
    const theyHaveUs = !!(o.k && p.mySub && tail(p.mySub) === o.k);
    if (theyHaveUs) p.announced = true;
    else if (o.k || !o.b) {
      const last = replied.get(o.s.endpoint) || 0;
      if (Date.now() - last > 60000) p.announced = false;
    } else p.announced = true; // old-style reply
    save(); MP().render(); drawStatus();
    if (!silent) toast(same && !rotated ? `Already paired with ${nameOf(o.w)} ✓` : `Paired with ${nameOf(o.w)} ✓`);
    if (p.mySub && !p.announced) { replied.set(o.s.endpoint, Date.now()); announce(); }
    else if (!p.mySub && !silent) setTimeout(() => toast('Now enable notifications in Settings'), 2500);
    syncCouple(); flush();
    return true;
  }
  const readPair = (str) => { const m = /#pair=([A-Za-z0-9_-]+)/.exec(str || ''); return m ? dec(m[1]) : null; };

  function unpair() {
    const couple = S().couple, who = me(), p = P();
    delete p.partnerSub; delete p.partnerGone; delete p.announced; delete p.relayPartner;
    S().couple = ''; S().outbox = [];
    save(); drawStatus(); MP().render();
    const done = leaveCouple(couple, who);
    if (p.mySub && (daily().on || daily().anniv)) { ensureCouple(); done.then(syncCouple); }
    return done;
  }

  async function shareMine() {
    const url = pairLink();
    if (!url) { toast('Turn on notifications first'); return; }
    try { if (navigator.share) { await navigator.share({ title: 'Pair with me 💞', text: `💞 ${nameOf(me())} wants to pair notifications`, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); toast('Pairing link copied. Paste it in our chat'); } catch (e) { prompt('Copy this link', url); }
  }

  /* ---------- delivery receipts ---------- */
  const find = (id) => (S().list || []).find((q) => q.id === id);
  const when = (t) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  async function sendReceipt(promise) {
    if (!promise || !promise.id || !paired() || promise.from === me()) return;
    const sent = P().receipts || (P().receipts = []);
    const q = find(promise.id);
    if (sent.includes(promise.id) || (q && q.openedSent)) return;
    sent.push(promise.id); if (sent.length > 200) sent.shift(); // claimed before sending: a double event sends once
    if (q) q.openedSent = true;
    save();
    const r = await send({ title: `💌 ${nameOf(me())} opened your promise`, body: String(promise.text || '').slice(0, 90), url: base() + '#opened=' + enc({ id: promise.id, at: Date.now() }), tag: 'o-' + promise.id });
    if (!r.ok && !r.queued) { P().receipts = P().receipts.filter((x) => x !== promise.id); const z = find(promise.id); if (z) delete z.openedSent; save(); } // try again next time
  }
  function onOpened(o) {
    if (!o || typeof o.id !== 'string') return;
    const p = find(o.id);
    if (!p || p.openedAt) return;
    p.openedAt = Number(o.at) || Date.now(); save(); MP().render();
    toast(`${nameOf(other(me()))} opened your promise 💌`);
    drawExtra();
  }

  /* ---------- reactions ---------- */
  let current = null; // {id, el, sealed}
  function burst(x, y, r) { try { window.Fx && Fx.burst(x, y, 14, { emoji: [REACT[r].e], quiet: false }); } catch (e) {} }
  let pending = null;
  function celebrate(r) {
    if (document.visibilityState === 'hidden') { pending = r; return; }
    burst(innerWidth / 2, innerHeight * 0.55, r);
  }
  function onReact(o) {
    if (!o || typeof o.id !== 'string' || !Object.prototype.hasOwnProperty.call(REACT, o.r) || !Number.isFinite(o.at)) return;
    const p = find(o.id);
    if (!p) return;
    const from = o.from === 'a' || o.from === 'b' ? o.from : other(me());
    if (from === me()) return;
    const list = Array.isArray(p.reactions) ? p.reactions : [];
    if (list.some((x) => x.at === o.at && x.from === from)) return; // a push can arrive as a message AND a click
    p.reactions = [...list, { r: o.r, from, at: o.at }].slice(-30);
    save(); MP().render();
    toast(`${nameOf(from)} sent you ${REACT[o.r].noun} ${REACT[o.r].e}`);
    drawExtra(); celebrate(o.r);
  }
  async function react(id, r, btn) {
    const box = btn.getBoundingClientRect();
    burst(box.left + box.width / 2, box.top, r);
    btn.disabled = true; setTimeout(() => { btn.disabled = false; }, 1500);
    const p = find(id);
    const res = await send({ title: `${REACT[r].e} ${nameOf(me())} sent you ${REACT[r].noun}`, body: p ? String(p.text).slice(0, 90) : '', url: base() + '#react=' + enc({ id, r, at: Date.now(), from: me() }), tag: `r-${id}-${r}` });
    toast(res.ok ? `Sent ${REACT[r].e}` : res.queued ? "Will send when you're back online" : res.gone ? 'The other phone needs re-pairing (Settings)' : 'Could not send. Check the relay key in Settings');
  }
  function drawExtra() {
    if (!current || !current.el.isConnected) return;
    const el = current.el, p = find(current.id);
    const mine = me(), got = ((p && p.reactions) || []).filter((x) => x.from !== mine && REACT[x.r]);
    const info = [];
    if (p && p.openedAt) info.push(`Opened by ${esc(nameOf(other(mine)))} · ${esc(when(p.openedAt))}`);
    if (got.length) info.push(`${esc(nameOf(got[got.length - 1].from))} sent ${got.slice(-6).map((x) => REACT[x.r].e).join(' ')}`);
    el.querySelector('.sy-info').innerHTML = info.join('<br>');
    el.querySelector('.sy-react').hidden = !(current.sealed && paired());
  }
  function mountExtra(promise, extra) {
    if (!promise || !extra) return;
    extra.querySelectorAll('.sy-extra').forEach((n) => n.remove());
    const el = document.createElement('div');
    el.className = 'sy-extra';
    el.innerHTML = `<p class="sy-info" role="status"></p><div class="sy-react" role="group" aria-label="Send a reaction">${Object.entries(REACT).map(([k, v]) => `<button type="button" class="ghost" data-react="${k}" aria-label="${v.label}">${v.e}</button>`).join('')}</div>`;
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-react]'); if (b) { e.stopPropagation(); react(promise.id, b.dataset.react, b); } });
    extra.appendChild(el);
    const s = MP().sealed ? MP().sealed(find(promise.id) || promise) : true;
    current = { id: promise.id, el, sealed: s };
    drawExtra();
  }

  /* ---------- settings UI ---------- */
  function buildPush() {
    const slot = $('stSlotPush');
    if (!slot || slot.querySelector('#pushState')) return;
    slot.innerHTML = `<span class="lab sy-h">Notifications</span>
<p class="pushState" id="pushState" role="status"></p>
<div class="grid2"><button type="button" class="ghost" id="pushOn">Enable notifications</button><button type="button" class="gold" id="pairBtn">Pair our phones</button></div>
<div class="row sy-row"><input class="field" id="pairIn" aria-label="Paste a pairing link" placeholder="Paste a pairing link" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="button" class="ghost" id="pairGo">Pair</button></div>
<div class="row sy-row"><input class="field" id="relayIn" aria-label="Relay key" placeholder="Relay key (from the Cloudflare setup)" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="button" class="ghost" id="relaySave">Save</button></div>
<div class="row sy-row"><button type="button" class="ghost" id="unpairBtn" hidden>Unpair</button></div>`;
    $('pushOn').onclick = () => enable();
    $('pairBtn').onclick = shareMine;
    $('pairGo').onclick = () => {
      const o = readPair($('pairIn').value);
      if (!o || !applyPair(o)) { toast('That is not a pairing link'); return; }
      $('pairIn').value = '';
    };
    $('relaySave').onclick = () => {
      const r = parseRelay($('relayIn').value);
      if (!r) { toast('Relay code looks like: https://… KEY'); return; }
      const changed = !P().relay || P().relay.key !== r.key || P().relay.url !== r.url;
      P().relay = r; if (changed) P().announced = false; // carries a rotated key to the partner
      save(); drawStatus(); toast('Relay saved ♥');
      announce(); syncCouple(); flush();
    };
    let armed = 0;
    $('unpairBtn').onclick = (e) => {
      const b = e.currentTarget;
      if (!armed) { b.textContent = 'Tap again to unpair'; armed = setTimeout(() => { armed = 0; b.textContent = 'Unpair'; }, 4000); return; }
      clearTimeout(armed); armed = 0; b.textContent = 'Unpair'; unpair(); toast('Unpaired');
    };
    for (const [input, btn] of [['pairIn', 'pairGo'], ['relayIn', 'relaySave']]) { // Enter must not submit the settings form
      $(input).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $(btn).click(); } });
    }
  }
  function parseRelay(v) {
    v = String(v || '').trim();
    let m = /^(https:\/\/\S+?)\/?[\s|#]+(\S{8,})$/.exec(v);
    if (m) return { url: m[1], key: m[2] };
    m = /^(\S{8,})$/.exec(v);
    return m && !/^https?:/.test(v) ? { url: (P().relay && P().relay.url) || RELAY_URL, key: m[1] } : null;
  }
  function drawStatus() {
    const el = $('pushState');
    if (!el || !MP()) return;
    const p = P(), partner = esc(nameOf(other(me())));
    let t;
    if (!supported() || !(standalone() || p.mySub)) t = /iPhone|iPad/.test(navigator.userAgent) && !standalone() ? 'Add this app to your Home Screen first (Share ▸ Add to Home Screen), then open it from there to turn on notifications.' : 'Notifications are not supported here. They need the Home Screen app on iOS 16.4 or newer.';
    else if (Notification.permission === 'denied') t = 'Notifications are blocked. Allow them in iPhone Settings ▸ Notifications ▸ My promises.';
    else if (!p.mySub) t = 'Notifications are off on this phone.';
    else t = 'Notifications are on ✓ ';
    if (p.partnerSub && p.partnerGone) t += `<br><b>${partner}'s phone stopped receiving.</b> Tap Re-pair and send the link again.`;
    else if (p.mySub) t += p.partnerSub ? `<b>Paired with ${partner} ✓</b>` : 'Not paired yet: tap “Pair our phones” and send the link to the other phone.';
    if (!hasRelay()) t += ' <br>Relay not set up: paste the relay code below.';
    el.innerHTML = t;
    if ($('pushOn')) $('pushOn').disabled = !supported();
    if ($('pairBtn')) { $('pairBtn').disabled = !p.mySub; $('pairBtn').textContent = p.partnerSub ? 'Re-pair' : 'Pair our phones'; }
    if ($('unpairBtn')) $('unpairBtn').hidden = !p.partnerSub;
    drawDaily();
  }

  const round5 = (v) => {
    const m = /^(\d{1,2}):(\d\d)/.exec(v || '');
    if (!m) return '08:00';
    const t = Math.min(1435, Math.round((+m[1] * 60 + +m[2]) / 5) * 5);
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  };
  function buildDaily() {
    const slot = $('stSlotDaily');
    if (!slot || slot.querySelector('#dailyOn')) return;
    slot.innerHTML = `<span class="lab sy-h">Reminders</span>
<label class="sy-opt"><input type="checkbox" id="dailyOn"><span>“Today's promise ♥” every day</span></label>
<label class="sy-opt"><span>Time (India, IST)</span><input type="time" class="field" id="dailyTime" step="300"></label>
<label class="sy-opt"><input type="checkbox" id="annivOn"><span>Anniversary reminder on our “Together since” date</span></label>
<p class="hint" id="dailyNote" role="status"></p>`;
    const change = () => {
      const d = daily();
      d.on = $('dailyOn').checked; d.anniv = $('annivOn').checked; d.time = round5($('dailyTime').value);
      $('dailyTime').value = d.time;
      save();
      if ((d.on || d.anniv) && P().mySub && hasRelay()) ensureCouple();
      drawDaily(); syncCouple();
    };
    for (const id of ['dailyOn', 'dailyTime', 'annivOn']) $(id).addEventListener('change', change);
  }
  function drawDaily() {
    if (!$('dailyOn') || !MP()) return;
    const d = daily(), on = d.on || d.anniv;
    $('dailyOn').checked = !!d.on; $('annivOn').checked = !!d.anniv;
    if (document.activeElement !== $('dailyTime')) $('dailyTime').value = d.time;
    let n = '';
    if (on && !P().mySub) n = 'Turn on notifications above to receive reminders.';
    else if (on && !hasRelay()) n = 'Paste the relay key above to schedule reminders.';
    else if (on && relayOld) n = 'Your relay is an older version. Update the Cloudflare Worker (see worker/README.md) to get reminders.';
    else if (on && coupleState === 'error') n = 'Could not reach the relay. It will try again next time.';
    else if (d.anniv && !S().since) n = 'Set “Together since” for the anniversary reminder.';
    else if (on && coupleState === 'ok') n = 'Scheduled ✓';
    $('dailyNote').textContent = n;
  }

  const CSS = `.sy-h{margin-top:26px}
.sy-row{margin-top:8px}.sy-row>button{flex:0 0 auto}.sy-row>#unpairBtn{flex:1}
.sy-opt{display:flex;align-items:center;gap:12px;min-height:44px;font-size:15px;cursor:pointer}
.sy-opt input[type=checkbox]{width:22px;height:22px;flex:0 0 auto;margin:0;accent-color:#eec3aa}
.sy-opt input[type=time]{width:auto;min-height:44px;margin-left:auto}
.sy-info{margin:0;text-align:center;font-size:13px;line-height:1.5;color:var(--champ,#f5e3c3)}.sy-info:empty{display:none}
.sy-react{display:flex;justify-content:center;gap:12px;margin-top:6px}.sy-react[hidden]{display:none}
.sy-react button{width:52px;height:44px;padding:0;font-size:22px;line-height:1}`;

  /* ---------- wiring ---------- */
  let started = false;
  function init() {
    if (started || !MP() || !MP().on) return;
    started = true;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    buildPush(); buildDaily(); drawStatus();
    MP().on('settings', () => {
      buildPush(); buildDaily();
      if ($('relayIn')) $('relayIn').value = hasRelay() ? P().relay.url + ' ' + P().relay.key : '';
      drawStatus();
    });
    MP().on('save-settings', () => { drawStatus(); syncCouple(); });
    MP().on('view', (e) => mountExtra(e.promise, e.extra));
    MP().on('received', (e) => { mountExtra(e.promise, e.extra); if (e.from !== me()) sendReceipt(e.promise); });
    MP().on('restored', () => { refresh().catch(() => {}); }); // MP.restore brings back the pairing; a fresh subscription is announced
    if (MP().addLinkHandler) {
      MP().addLinkHandler('pair', (o) => { if (!applyPair(o)) toast('That pairing link is not valid'); });
      MP().addLinkHandler('react', onReact);
      MP().addLinkHandler('opened', onOpened);
    }
    addEventListener('online', () => { flush(); syncCouple(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      flush();
      if (P().partnerGone) syncCouple();
      if (pending) { const r = pending; pending = null; celebrate(r); }
    });
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'subscription') refresh(); });
    const boot = () => setTimeout(() => refresh().catch(() => {}), 0); // after the app has consumed any link in the address bar
    if (document.readyState === 'complete') boot(); else document.addEventListener('DOMContentLoaded', boot, { once: true });
  }
  window.Sync = { supported, enable, paired, hasRelay, send, flush, pairLink, applyPair, unpair, drawStatus, refresh };
  if (MP()) init(); else document.addEventListener('DOMContentLoaded', init, { once: true });
})();
