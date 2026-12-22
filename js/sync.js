/* sync.js (window.Sync): the whole Web Push client. Subscribe / re-subscribe, pairing, retry queue,
 * delivery receipts and reactions. js/mailbox.js keeps the promises themselves in step; this file only nudges.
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
  const api = (path, body) => (hasRelay() ? call(path, body, P().relay) : Promise.resolve({ ok: false, status: 0, j: {} }));
  async function call(path, body, relay = { url: RELAY_URL }) { // without a key only for invitations: a new phone has none yet
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl && setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(relay.url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(relay.key ? { 'x-app-key': relay.key } : {}) }, body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined });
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
    toast(`${nameOf(other(me()))}'s phone stopped receiving. A new code in Settings brings us back ♥`);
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
      await Mailbox.sync();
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

  /* ---------- the couple and its mailbox ---------- */
  const newCouple = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''); // 128 bits
  const ensureCouple = () => { if (!S().couple) { S().couple = newCouple(); save(); } return S().couple; };
  const validSub = (s) => !!(s && typeof s.endpoint === 'string' && /^https:\/\//.test(s.endpoint));
  const linked = () => Mailbox.linked();
  /* the other phone's own row in the mailbox: always its current subscription */
  function onPeer(o, met) {
    const p = P(), cur = p.partnerSub && p.partnerSub.endpoint, mine = p.mySub && p.mySub.endpoint;
    if (!S().since && /^\d{4}-\d\d-\d\d$/.test(o.since || '')) S().since = o.since;
    if (validSub(o.s) && o.s.endpoint !== mine && (o.s.endpoint !== cur || p.partnerGone)) {
      if (p.partnerGone) met = true;
      p.partnerSub = o.s; delete p.partnerGone;
    }
    if (met) toast(`Paired with ${nameOf(o.f)} ✓`);
    p.announced = true; // they read our subscription from the mailbox too
    save(); MP().render(); drawStatus();
  }

  /* ---------- subscribe ---------- */
  const appKey = () => Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  function setMySub(sub) {
    const json = sub.toJSON ? sub.toJSON() : sub;
    if (!P().mySub || P().mySub.endpoint !== json.endpoint) P().announced = false; // the partner must hear about the new one
    P().mySub = json; save();
  }
  async function enable() {
    if (!supported() || (!standalone() && !P().mySub)) { drawStatus(); toast('Open me from your Home Screen first ♥'); return false; }
    try {
      const perm = await Notification.requestPermission(); // first await: iOS needs the tap
      if (perm !== 'granted') { drawStatus(); toast('Notifications were not allowed'); return false; }
      const reg = await swReady();
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey() }));
      setMySub(sub); toast('Notifications on ♥');
    } catch (e) { toast('Could not turn on notifications'); drawStatus(); return false; }
    drawStatus();
    if (P().partnerSub) ensureCouple();
    await meet(); flush();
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
    await meet();
    await flush();
  }
  /* mailbox first; a notification only when the other phone has not been seen there */
  async function meet() {
    const ok = await Mailbox.sync();
    if (ok && !linked() && paired() && !P().hello) { P().hello = true; P().announced = false; save(); } // paired before the mailbox existed: say hello once so both use the same one
    if (!linked()) await announce();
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
    const c = o && typeof o.c === 'string' && /^[A-Za-z0-9_-]{22,64}$/.test(o.c) ? o.c : '';
    if (!o || (o.w !== 'a' && o.w !== 'b') || !(validSub(o.s) || (!o.s && c))) return false; // no subscription: notifications are off there, the mailbox still pairs us
    const p = P();
    if (o.s ? p.mySub && p.mySub.endpoint === o.s.endpoint : c === S().couple && o.w === me() && !linked()) { if (!silent) toast('That link is for the other phone, not this one'); return true; }
    const same = (o.s ? !!(p.partnerSub && p.partnerSub.endpoint === o.s.endpoint) && !p.partnerGone : c === S().couple && linked()) && S().me === other(o.w);
    if (o.s) { p.partnerSub = o.s; delete p.partnerGone; }
    else if (c !== S().couple) { delete p.partnerSub; delete p.partnerGone; }
    S().me = other(o.w);

    // relay: learn it once; afterwards a link may only replace the key for the SAME url (key rotation)
    const r = o.r && typeof o.r.url === 'string' && typeof o.r.key === 'string' && /^https:\/\//.test(o.r.url) && o.r.key ? { url: trimUrl(o.r.url), key: o.r.key } : null;
    let rotated = false;
    if (r && !hasRelay()) p.relay = r;
    else if (r && trimUrl(p.relay.url) === r.url && p.relay.key !== r.key) { p.relay = r; rotated = true; }

    // couple id: an invitation replaces ours; two crossing replies both settle on the smaller one
    if (c && c !== S().couple && (!S().couple || !o.b || c < S().couple)) { S().couple = c; Invite.cancelSent(); } // codes I gave out would lead to the old mailbox
    const apart = !!c && c !== S().couple; // we kept ours: they have to hear it

    // do they already hold our current subscription?
    const theyHaveUs = !!(o.k && p.mySub && tail(p.mySub) === o.k);
    if (!o.s || (theyHaveUs && !apart)) p.announced = true;
    else if (o.k || !o.b || apart) {
      const last = replied.get(o.s.endpoint) || 0;
      if (Date.now() - last > 60000) p.announced = false;
    } else p.announced = true; // old-style reply
    save(); MP().render(); drawStatus();
    if (!silent) toast(same && !rotated ? `Already paired with ${nameOf(o.w)} ✓` : `Paired with ${nameOf(o.w)} ✓`);
    if (p.mySub && !p.announced) { replied.set(o.s.endpoint, Date.now()); announce(); } // now, not after the mailbox: they are waiting for this
    Mailbox.sync(); flush();
    return true;
  }
  const readPair = (str) => { const m = /#pair=([A-Za-z0-9_-]+)/.exec(str || ''); return m ? dec(m[1]) : null; };

  function unpair() {
    const p = P();
    delete p.partnerSub; delete p.partnerGone; delete p.announced; delete p.relayPartner; delete p.hello;
    S().couple = ''; S().outbox = [];
    save(); drawStatus(); MP().render();
    Invite.withdraw();
    return Mailbox.leave();
  }

  /* what the other phone needs to pair with this one; js/invite.js encrypts it before it leaves */
  const details = () => ({ v: 1, w: me(), s: P().mySub || undefined, r: { url: P().relay.url, key: P().relay.key }, c: ensureCouple() });
  const inviteReady = () => (!hasRelay() || trimUrl(P().relay.url) !== RELAY_URL ? 'relay' : !P().mySub || (supported() && Notification.permission !== 'granted') ? 'push' : '');

  /* ---------- delivery receipts ---------- */
  const find = (id) => (S().list || []).find((q) => q.id === id);
  const when = (t) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  async function sendReceipt(promise) {
    if (!promise || !promise.id || !(paired() || linked()) || promise.from === me()) return;
    const sent = P().receipts || (P().receipts = []);
    const q = find(promise.id);
    if (sent.includes(promise.id) || (q && q.openedSent)) return;
    sent.push(promise.id); if (sent.length > 200) sent.shift(); // claimed before sending: a double event sends once
    if (q) { q.openedSent = true; q.openedOn = Date.now(); }
    save();
    if (!paired()) return; // the mailbox carries it
    const r = await send({ title: `💌 ${nameOf(me())} opened your promise`, body: String(promise.text || '').slice(0, 90), url: base() + '#opened=' + enc({ id: promise.id, at: Date.now() }), tag: 'o-' + promise.id });
    if (!r.ok && !r.queued && !linked()) { P().receipts = P().receipts.filter((x) => x !== promise.id); const z = find(promise.id); if (z) delete z.openedSent; save(); } // try again next time
  }
  function onOpened(o, quiet) {
    if (!o || typeof o.id !== 'string') return;
    const p = find(o.id);
    if (!p || p.openedAt) return;
    p.openedAt = Number(o.at) || Date.now(); save();
    if (quiet === true) return;
    MP().render();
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
  function onReact(o, quiet) {
    if (!o || typeof o.id !== 'string' || !Object.prototype.hasOwnProperty.call(REACT, o.r) || !Number.isFinite(o.at)) return;
    const p = find(o.id);
    if (!p) return;
    const from = o.from === 'a' || o.from === 'b' ? o.from : other(me());
    if (from === me()) return;
    const list = Array.isArray(p.reactions) ? p.reactions : [];
    if (list.some((x) => x.at === o.at && x.from === from)) return; // a push can arrive as a message AND a click
    p.reactions = [...list, { r: o.r, from, at: o.at }].slice(-30);
    save();
    if (quiet === true) return;
    MP().render();
    toast(`${nameOf(from)} sent you ${REACT[o.r].noun} ${REACT[o.r].e}`);
    drawExtra(); celebrate(o.r);
  }
  async function react(id, r, btn) {
    const box = btn.getBoundingClientRect();
    burst(box.left + box.width / 2, box.top, r);
    btn.disabled = true; setTimeout(() => { btn.disabled = false; }, 1500);
    const p = find(id), at = Date.now();
    if (p) { p.reactions = [...(Array.isArray(p.reactions) ? p.reactions : []), { r, from: me(), at }].slice(-30); save(); } // the mailbox carries it too
    const res = !paired() && linked() ? { ok: await Mailbox.sync(), queued: true } : await send({ title: `${REACT[r].e} ${nameOf(me())} sent you ${REACT[r].noun}`, body: p ? String(p.text).slice(0, 90) : '', url: base() + '#react=' + enc({ id, r, at, from: me() }), tag: `r-${id}-${r}` });
    toast(res.ok ? `Sent ${REACT[r].e}` : res.queued || linked() ? "Will send when you're back online" : res.gone ? 'The other phone needs re-pairing (Settings)' : 'Could not send. Check the relay key in Settings');
  }
  function drawExtra() {
    if (!current || !current.el.isConnected) return;
    const el = current.el, p = find(current.id);
    const mine = me(), got = ((p && p.reactions) || []).filter((x) => x.from !== mine && REACT[x.r]);
    const info = [];
    if (p && p.openedAt) info.push(`Opened by ${esc(nameOf(other(mine)))} · ${esc(when(p.openedAt))}`);
    if (got.length) info.push(`${esc(nameOf(got[got.length - 1].from))} sent ${got.slice(-6).map((x) => REACT[x.r].e).join(' ')}`);
    el.querySelector('.sy-info').innerHTML = info.join('<br>');
    el.querySelector('.sy-react').hidden = !(current.sealed && (paired() || linked()));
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
<div class="grid2"><button type="button" class="ghost" id="pushOn">Enable notifications</button><button type="button" class="gold" id="pairBtn">Show our code</button></div>
<p class="sy-code" id="codeOut" role="status" hidden><b></b><small></small></p>
<div class="row sy-row"><input class="field" id="pairIn" aria-label="Our code" placeholder="Our code" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false"><button type="button" class="ghost" id="pairGo">Pair</button></div>
<div class="row sy-row"><input class="field" id="relayIn" aria-label="Relay key" placeholder="Relay key (from the Cloudflare setup)" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="button" class="ghost" id="relaySave">Save</button></div>
<div class="row sy-row"><button type="button" class="ghost" id="unpairBtn" hidden>Unpair</button></div>`;
    $('pushOn').onclick = () => enable();
    $('pairBtn').onclick = (e) => Invite.showCode(e.currentTarget);
    $('pairGo').onclick = async () => {
      const v = $('pairIn').value, old = readPair(v), go = $('pairGo');
      if (!v.trim()) return;
      go.disabled = true; go.textContent = '♥';
      const ok = old ? applyPair(old) : await Invite.use(v);
      go.disabled = false; go.textContent = 'Pair';
      if (ok) $('pairIn').value = ''; else if (ok === null || old) toast('That isn’t our code, love ♥');
    };
    $('relaySave').onclick = () => {
      const r = parseRelay($('relayIn').value);
      if (!r) { toast('Relay code looks like: https://… KEY'); return; }
      const changed = !P().relay || P().relay.key !== r.key || P().relay.url !== r.url;
      P().relay = r; if (changed) P().announced = false; // carries a rotated key to the partner
      save(); drawStatus(); toast('Relay saved ♥');
      announce(); Mailbox.sync(); flush();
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
    if (!supported() || !(standalone() || p.mySub)) t = /iPhone|iPad/.test(navigator.userAgent) && !standalone() ? 'Put me on your Home Screen first (Share ▸ Add to Home Screen), love, then I can send you notes.' : 'Notifications are not supported here. They need the Home Screen app on iOS 16.4 or newer.';
    else if (Notification.permission === 'denied') t = 'Notifications are blocked. Allow them in iPhone Settings ▸ Notifications ▸ My promises.';
    else if (!p.mySub) t = 'Notifications are off on this phone.';
    else t = 'Notifications are on ✓ ';
    if (p.partnerSub && p.partnerGone) t += `<br><b>${partner}'s phone stopped receiving.</b> A new code brings us back together ♥`;
    else if (p.partnerSub || linked()) t += ` <b>Paired with ${partner} ✓</b>`;
    else if (p.mySub || standalone()) t += ' Our phones aren’t paired yet ♥';
    if (linked()) t += '<br>Our two books stay the same, always ♥';
    else if (p.partnerSub && !p.partnerGone && Mailbox.status === 'ok') t += `<br>Once ${partner} opens the app, our two books become one ♥`;
    if (Mailbox.status === 'key') t += '<br><b>The relay key isn’t accepted.</b> Paste the current one below.';
    if (!hasRelay()) t += ' <br>Relay not set up: paste the relay code below.';
    el.innerHTML = t;
    if ($('pushOn')) $('pushOn').disabled = !supported();
    if ($('pairBtn')) $('pairBtn').disabled = !hasRelay();
    if ($('unpairBtn')) $('unpairBtn').hidden = !p.partnerSub && !linked();
  }


  const CSS = `.sy-h{margin-top:26px}
.sy-row{margin-top:8px}.sy-row>button{flex:0 0 auto}.sy-row>#unpairBtn{flex:1}
.sy-opt{display:flex;align-items:center;gap:12px;min-height:44px;font-size:15px;cursor:pointer}
.sy-opt input[type=checkbox]{width:22px;height:22px;flex:0 0 auto;margin:0;accent-color:#eec3aa}
.sy-opt input[type=time]{width:auto;min-height:44px;margin-left:auto}
.sy-info{margin:0;text-align:center;font-size:13px;line-height:1.5;color:var(--champ,#f5e3c3)}.sy-info:empty{display:none}
.sy-react{display:flex;justify-content:center;gap:12px;margin-top:6px}.sy-react[hidden]{display:none}
.sy-code{margin:12px 0 0;text-align:center}.sy-code[hidden]{display:none}.sy-code b{display:block;font:700 34px/1.2 ui-monospace,Menlo,monospace;letter-spacing:.08em;color:var(--champ,#f5e3c3);-webkit-user-select:all;user-select:all}.sy-code small{color:var(--muted,#b9a39c);font-size:13px}
.sy-react button{width:52px;height:44px;padding:0;font-size:22px;line-height:1}`;

  /* paired, but this phone has not said yes to notifications yet: one tap from home */
  function offerPush() {
    const box = $('today');
    if (!box || box.querySelector('#letMe') || !linked() || P().mySub || !supported() || !standalone() || Notification.permission !== 'default') return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'banner'; b.id = 'letMe';
    b.innerHTML = '<span class="ico">🔔</span>Let me reach you when I write, love';
    b.onclick = async () => { await enable(); MP().render(); };
    box.prepend(b);
  }

  /* ---------- wiring ---------- */
  let started = false;
  function init() {
    if (started || !MP() || !MP().on) return;
    started = true;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    buildPush(); drawStatus();
    MP().on('settings', () => {
      buildPush();
      if ($('relayIn')) $('relayIn').value = hasRelay() ? P().relay.url + ' ' + P().relay.key : '';
      drawStatus();
    });
    MP().on('save-settings', () => { drawStatus(); Mailbox.sync(); });
    MP().on('view', (e) => mountExtra(e.promise, e.extra));
    MP().on('received', (e) => { mountExtra(e.promise, e.extra); if (e.from !== me()) sendReceipt(e.promise); });
    MP().on('restored', () => { refresh().catch(() => {}); }); // MP.restore brings back the pairing; a fresh subscription is announced
    if (MP().addLinkHandler) {
      MP().addLinkHandler('pair', (o) => { if (!applyPair(o)) toast('That pairing link is not valid'); });
      MP().addLinkHandler('react', onReact);
      MP().addLinkHandler('opened', onOpened);
    }
    addEventListener('online', () => { flush(); });
    Mailbox.start({ ready: () => hasRelay() && !!S().couple, api, sub: () => P().mySub, onPeer, onOpened, onReact, onStatus: drawStatus });
    MP().on('render', offerPush);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      flush();
      if (pending) { const r = pending; pending = null; celebrate(r); }
    });
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'subscription') refresh(); });
    const arrived = () => send({ title: `💞 ${nameOf(me())} is here`, body: 'Our two books are one now ♥', url: base(), tag: 'here' });
    const boot = () => setTimeout(() => {
      Invite.start({ api, call, ready: inviteReady, notify: arrived, details, applyPair, paired: () => !!(P().partnerSub || linked()), standalone, partner: () => nameOf(other(me())), base }).then(refresh).catch(() => {});
    }, 0); // after the app has consumed any link in the address bar
    if (document.readyState === 'complete') boot(); else document.addEventListener('DOMContentLoaded', boot, { once: true });
  }
  window.Sync = { supported, enable, paired, linked, hasRelay, send, flush, pairLink, applyPair, unpair, drawStatus, refresh };
  if (MP()) init(); else document.addEventListener('DOMContentLoaded', init, { once: true });
})();
