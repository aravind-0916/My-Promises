/* mailbox.js (window.Mailbox): keeps the two phones' books the same, whether or not a notification ever arrives.
 * Each phone uploads its own latest copy of every shared promise and collects what the other phone uploaded (Worker
 * route /sync). It sends state, not events, so anything missed earlier repairs itself on the next round.
 * Everything is encrypted here with a key made from the couple id, which only the pairing link carries.
 * js/sync.js starts it and owns the relay address, subscriptions and notifications. */
(function () {
  'use strict';
  const KEY = 'mpMailbox.v1', POLL = 8000, BACKOFF = 15000, OFF = 60000, REFRESH = 20 * 864e5, BATCH = 40, BATCH_BYTES = 60000;
  const MP = () => window.MP;
  const S = () => MP().state;
  const te = new TextEncoder(), td = new TextDecoder();
  const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
  const b64 = (u) => { let s = ''; for (const c of u) s += String.fromCharCode(c); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s)));
  /* short fingerprint of what was uploaded last (cyrb53), only used to notice changes */
  const print = (s) => { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909); return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36); };

  /* ---------- this install's own bookkeeping (kept out of backups: it must never be copied to another phone) ---------- */
  const fresh = (dev) => ({ dev: dev || hex(crypto.getRandomValues(new Uint8Array(12))), box: '', cur: 0, up: {}, full: 0, devs: [], peer: false });
  let m;
  try { const o = JSON.parse(localStorage.getItem(KEY)); if (o && /^[0-9a-f]{24}$/.test(o.dev)) m = { ...fresh(o.dev), ...o }; } catch (e) {}
  if (!m) m = fresh();
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch (e) {} };

  let T = null; // from sync.js: {ready, api, sub, onPeer, onOpened, onReact, onStatus}
  let keysFor = '', K = null, status = '', failedAt = 0;
  async function keys(couple) {
    if (keysFor === couple && K) return K;
    const k = { box: hex(await sha('mp-box:' + couple)), key: await crypto.subtle.importKey('raw', await sha('mp-key:' + couple), 'AES-GCM', false, ['encrypt', 'decrypt']), ids: new Map() };
    keysFor = couple; return (K = k);
  }
  async function idOf(k, couple, id) { let h = k.ids.get(id); if (!h) k.ids.set(id, (h = hex(await sha('mp-id:' + couple + ':' + id)).slice(0, 32))); return h; }
  async function seal(k, id, text) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(id) }, k.key, te.encode(text)));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return b64(out);
  }
  async function open(k, id, data) {
    const u = unb64(data);
    return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12), additionalData: te.encode(id) }, k.key, u.slice(12))));
  }

  /* ---------- what this phone has to tell ---------- */
  function mine() {
    const s = S(), me = MP().me(), out = new Map(), seen = new Set((s.push && s.push.receipts) || []);
    out.set('me', { v: 1, me: 1, dev: m.dev, f: me, s: T.sub() || null, d: Math.floor(Date.now() / 864e5), since: s.since || '' });
    for (const p of s.list) {
      if (!p.mA && !p.mB) continue; // an unsealed draft stays private
      const o = { v: 1, f: me, id: p.id, t: p.text, n: p.note || '', w: p.who, c: p.created, z: p.sealedAt || 0, A: p.mA || 0, B: p.mB || 0 };
      if (p.kept || p.keptT) { o.k = p.kept ? 1 : 0; o.kt = p.keptT || p.keptAt || 1; }
      if (p.openedOn || p.openedSent || seen.has(p.id)) o.o = p.openedOn || 1;
      const r = (Array.isArray(p.reactions) ? p.reactions : []).filter((x) => x.from === me).slice(-10).map((x) => [x.r, x.at]);
      if (r.length) o.r = r;
      out.set(p.id, o);
    }
    for (const id of s.gone || []) if (!out.has(id)) out.set(id, { v: 1, f: me, id, x: 1 });
    return out;
  }
  function changes() {
    const out = [], all = mine();
    for (const [id, o] of all) { const text = JSON.stringify(o), h = print(text); if (m.up[id] !== h) out.push({ id, text, h }); }
    for (const id of Object.keys(m.up)) if (!all.has(id)) delete m.up[id];
    return out;
  }

  /* ---------- what the other phone told ---------- */
  function apply(items, first) {
    const me = MP().me(), other = MP().other(me), news = { waiting: [], sealed: [], gone: [] };
    let changed = false;
    for (const o of items) {
      if (!o || o.v !== 1 || (o.f !== 'a' && o.f !== 'b')) continue;
      if (o.me) {
        if (typeof o.dev === 'string' && !m.devs.includes(o.dev)) { m.devs = [...m.devs, o.dev].slice(-20); m.up = {}; } // a phone we have not met: give it the whole book
        if (o.f !== me) { const met = !m.peer; m.peer = true; T.onPeer(o, met); }
        continue;
      }
      if (typeof o.id !== 'string') continue;
      const list = S().list, had = list.find((p) => p.id === o.id);
      if (o.x) { // torn up over there: a promise I have not sealed goes too, one I sealed is mine to keep
        if (had && !MP().hasMark(had, me)) { list.splice(list.indexOf(had), 1); news.gone.push(had); changed = true; }
        continue;
      }
      if (typeof o.t !== 'string' || (S().gone || []).includes(o.id)) continue;
      const before = had && JSON.stringify(had), was = !!had && MP().sealed(had);
      const p = MP().mergeLetter({ p: { id: o.id, text: o.t, note: o.n || '', who: o.w, created: o.c, sealedAt: o.z || undefined, kept: false, mA: o.A || undefined, mB: o.B || undefined } }, true);
      if (o.kt > (p.keptT || (p.kept && p.keptAt) || 0)) { p.kept = !!o.k; p.keptT = o.kt; if (p.kept) p.keptAt = p.keptAt || (o.kt > 1 ? o.kt : Date.now()); else delete p.keptAt; }
      if (o.f !== me) {
        if (o.o) T.onOpened({ id: o.id, at: o.o > 1 ? o.o : Date.now() }, first);
        for (const [r, at] of Array.isArray(o.r) ? o.r : []) T.onReact({ id: o.id, r, at, from: o.f }, first);
      }
      if (before === JSON.stringify(p)) continue;
      changed = true;
      if (!was && MP().sealed(p)) news.sealed.push(p);
      else if (!had && !MP().hasMark(p, me)) news.waiting.push(p);
    }
    if (!changed) return;
    MP().save();
    MP().render((news.sealed[0] || news.waiting[0] || {}).id);
    if (first) return;
    const name = S().names[other];
    if (news.sealed.length) MP().toast(`${name} sealed your promise ♥`);
    else if (news.waiting.length) MP().toast(`💌 ${name} sent you a promise to seal`);
    else if (news.gone.length) MP().toast(`${name} took back a promise`);
  }

  /* ---------- one round: send what changed, collect what is new ---------- */
  async function round() {
    if (!T || !T.ready() || S().trash) return false; // nothing moves while an Undo is still possible
    const couple = S().couple, k = await keys(couple);
    if (m.box !== k.box) {
      const old = m.box; m = { ...fresh(m.dev), box: k.box }; keep();
      if (old) T.api('/sync/leave', { box: old, dev: m.dev });
    }
    if (Date.now() - m.full > REFRESH) { m.up = {}; m.full = Date.now(); } // rows live 30 days: renew them, so a phone that stayed away longer still gets everything
    const first = m.cur === 0;
    let todo = changes(), more = true;
    while (more || todo.length) {
      const batch = []; let size = 0;
      while (todo.length && batch.length < BATCH && size < BATCH_BYTES) { const c = todo.shift(); c.data = await seal(k, (c.hid = await idOf(k, couple, c.id)), c.text); if (c.data.length <= 8000) { size += c.data.length; batch.push(c); } }
      const r = await T.api('/sync', { box: k.box, dev: m.dev, since: m.cur, items: batch.map((c) => ({ id: c.hid, data: c.data })) });
      if (S().couple !== couple) { again = true; return true; } // re-paired meanwhile: start over with the new mailbox
      if (!r.ok || !Array.isArray(r.j.items)) { failedAt = Date.now(); setStatus(r.status === 404 || r.status === 501 ? 'off' : r.status === 401 ? 'key' : 'error'); return false; }
      const got = [];
      for (const i of r.j.items) { try { got.push(await open(k, i.id, i.data)); } catch (e) { /* not for us, or damaged: skip it */ } }
      if (S().couple !== couple) { again = true; return true; }
      if (S().trash) return false; // torn up while this was on its way: collect it again once Undo is over
      for (const c of batch) m.up[c.id] = c.h;
      m.cur = Number(r.j.cursor) || m.cur; more = !!r.j.more;
      apply(got, first); keep();
      if (!todo.length && !more) todo = got.length ? changes() : [];
    }
    failedAt = 0; setStatus('ok');
    return true;
  }
  function setStatus(s) { if (s !== status) { status = s; T.onStatus(); } }

  let running = null, again = false;
  /* -> true when everything this phone has is stored and everything new was collected */
  function sync() {
    if (running) { again = true; return running; }
    return (running = (async () => { let ok; do { again = false; ok = await round().catch(() => false); } while (again && ok); running = null; return ok; })());
  }
  let soonT = 0;
  function soon() { // after every save: only goes out when something the other phone cares about changed
    clearTimeout(soonT);
    soonT = setTimeout(() => { if (T.ready() && !S().trash && Date.now() - failedAt > 3000 && (running || m.box === '' || changes().length)) sync(); }, 250);
  }
  function start(hooks) {
    T = hooks;
    MP().on('saved', soon);
    setInterval(() => { if (!document.hidden && navigator.onLine !== false && T.ready() && Date.now() - failedAt > (status === 'error' ? BACKOFF : OFF)) sync(); }, POLL);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
    addEventListener('online', () => sync());
    addEventListener('pageshow', (e) => { if (e.persisted) sync(); });
  }
  /* unpaired: forget the box and delete what this phone stored in it */
  function leave() { const old = m.box; m = fresh(m.dev); keep(); setStatus(''); return old && T ? T.api('/sync/leave', { box: old, dev: m.dev }) : Promise.resolve(); }
  window.Mailbox = { start, sync, leave, linked: () => !!(m.peer && T && T.ready()), get status() { return status; }, crypt: { sha, hex, seal, open } };
})();
