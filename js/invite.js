/* invite.js (window.Invite): pairs the other phone with a code instead of a long link.
 * The invitation link carries a long random code (…/?for=jan&c=CODE); Settings can show a short one to read out.
 * This phone's pairing details are encrypted with a key made from the code and kept by the Worker (routes /invite…).
 * The code itself never goes to the Worker, only a hash of it, so what is stored there cannot be opened there.
 * Only the Home Screen app collects an invitation: Safari keeps separate storage, so pairing Safari would waste it.
 * js/sync.js starts it and owns pairing itself (applyPair). */
(function () {
  'use strict';
  const KEY = 'mpInvite.v1', LETTERS = '23456789ABCDEFGHJKMNPQRSTVWXYZ', SHORT = 8; // no 0/O, 1/I/L, U
  const MP = () => window.MP;
  const $ = (id) => document.getElementById(id);
  const te = new TextEncoder();
  const toast = (t) => MP().toast(t);
  let T = null; // from sync.js: {api, call, ready, notify, details, applyPair, paired, standalone, partner, base}

  /* ---------- codes ---------- */
  const longCode = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)))).replace(/\+/g, '-').replace(/\//g, '_'); // 16 characters, 96 bits
  function shortCode() { let s = ''; while (s.length < SHORT) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 240 && s.length < SHORT) s += LETTERS[b % 30]; return s; } // about 39 bits
  const LONG = /[?&]c=([A-Za-z0-9_-]{16})(?:[&#\s]|$)/;
  const normal = (v) => { const s = String(v || '').toUpperCase().replace(/[\s-]/g, ''); return s.length === SHORT && [...s].every((c) => LETTERS.includes(c)) ? s : ''; };
  const pretty = (c) => c.slice(0, 4) + '-' + c.slice(4);
  /* A long code cannot be guessed, so hashing is enough. A short one is stretched, to make trying them all against a stored copy very slow. */
  async function open(code) {
    const { sha, hex } = Mailbox.crypt;
    let seed = code;
    if (code.length === SHORT) seed = hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('mp-code-v1'), iterations: 1000000 }, await crypto.subtle.importKey('raw', te.encode(code), 'PBKDF2', false, ['deriveBits']), 256)));
    return { id: hex(await sha('mp-inv-id:' + seed)), key: await crypto.subtle.importKey('raw', await sha('mp-inv-key:' + seed), 'AES-GCM', false, ['encrypt', 'decrypt']) };
  }

  /* ---------- bookkeeping: what this phone sent out, and which invitation it already answered ---------- */
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const write = (o) => { try { localStorage.setItem(KEY, JSON.stringify({ ...read(), ...o })); } catch (e) {} };

  /* ---------- giving a code ---------- */
  async function create(short) { // -> {code, exp} or {why}
    for (let i = 0; i < 3; i++) {
      const code = short ? shortCode() : longCode(), k = await open(code);
      const r = await T.api('/invite', { id: k.id, data: await Mailbox.crypt.seal(k, k.id, JSON.stringify(T.details())), once: !!short });
      if (r.status === 409) continue; // someone has this one: take another
      if (!r.ok) return { why: r.status === 401 ? 'key' : r.status === 429 ? 'busy' : 'offline' };
      write({ sent: [...(read().sent || []).filter((x) => x.exp > Date.now()), { id: k.id, exp: r.j.exp }].slice(-20) });
      return { code, exp: r.j.exp };
    }
    return { why: 'offline' };
  }
  /* unpaired: invitations still on their way must not lead back here */
  function withdraw() {
    const o = read();
    cancelSent();
    write({ answered: o.answered ? { ...o.answered, state: 'over' } : undefined, closed: LONG.test(location.search) });
  }
  function cancelSent() {
    const o = read();
    write({ sent: [], cancel: [...(o.cancel || []), ...(o.sent || [])].slice(-20) });
    show = null; ready = ''; drawCode(); label();
    cleanup();
  }
  async function cleanup() { // tell the Worker to delete them, again and again until it heard
    for (const x of read().cancel || []) if (x.exp < Date.now() || (await T.call('/invite/done', { id: x.id })).ok) write({ cancel: read().cancel.filter((y) => y.id !== x.id) });
  }

  /* ---------- using a code ---------- */
  async function collect(code) { // -> 'ok' | 'wrong' | 'used' | 'expired' | 'busy' | 'offline'
    const k = await open(code);
    if ((read().sent || []).some((x) => x.id === k.id)) return 'mine'; // never use up my own
    const r = await T.call('/invite/open', { id: k.id });
    if (!r.ok) return r.status === 429 ? 'busy' : r.status === 404 && r.j.error === 'no such code' ? 'wrong' : r.status === 410 ? (r.j.error === 'expired' ? 'expired' : 'used') : 'offline';
    let o; try { o = await Mailbox.crypt.open(k, k.id, r.j.data); } catch (e) { return 'wrong'; }
    if (!T.applyPair(o)) return 'wrong';
    if (code.length !== SHORT) { write({ answered: { id: k.id, state: 'paired' } }); await tell(); }
    T.notify();
    return 'ok';
  }
  async function tell() { // paired: the details are not needed any more. Repeated on the next opening if there was no connection.
    const a = read().answered;
    if (a && a.state === 'paired' && (await T.call('/invite/done', { id: a.id })).ok) write({ answered: { ...a, state: 'over' } });
  }
  /* the invitation in this app's own address (the Home Screen icon keeps it) */
  let arriving = false;
  async function arrive() {
    if (navigator.onLine !== false) cleanup();
    const m = LONG.exec(location.search);
    if (!m || !T.standalone() || arriving || navigator.onLine === false) return;
    arriving = true;
    try {
      const o = read();
      if (o.answered) { await tell(); return; }
      if (o.closed || T.paired()) return; // never touch a pairing that exists
      const r = await collect(m[1]);
      if (r === 'wrong' || r === 'used' || r === 'expired') { write({ answered: { state: 'over' } }); toast('This invitation has run its course, love. I’ll send you another ♥'); }
    } catch (e) { /* next opening */ } finally { arriving = false; }
  }
  const SAY = {
    wrong: 'That isn’t our code, love ♥',
    expired: 'That code has faded, love. I’ll read you a new one ♥',
    used: 'That code already did its work, love ♥',
    offline: 'No connection just now, love. I’ll wait ♥',
    busy: 'So many tries, love. Let’s breathe for ten minutes ♥',
    mine: 'That one comes from this very phone, love ♥',
  };
  /* typed or pasted into Settings: a short code, an invitation link, or (from sync.js) an old pairing link */
  async function use(text) { // -> true when paired, false when refused, null when this is no code at all
    const m = LONG.exec(text), code = m ? m[1] : normal(text);
    if (!code) return null;
    const r = await collect(code).catch(() => 'offline');
    if (r !== 'ok') toast(SAY[r]);
    return r === 'ok';
  }

  /* ---------- Settings: the short code ---------- */
  let show = null, tick = 0; // {code, exp}
  function drawCode() {
    const el = $('codeOut'); if (!el) return;
    const left = show ? Math.ceil((show.exp - Date.now()) / 60000) : 0;
    clearInterval(tick);
    if (!show || left <= 0) { show = null; el.hidden = true; return; }
    el.hidden = false;
    el.querySelector('b').textContent = pretty(show.code);
    el.querySelector('b').setAttribute('aria-label', [...show.code].join(' '));
    el.querySelector('small').textContent = left > 1 ? `Ours for ${left} minutes ♥` : 'Ours for one more minute ♥';
    tick = setInterval(drawCode, 15000);
  }
  async function showCode(btn) {
    btn.disabled = true;
    const r = await create(true).catch(() => ({ why: 'offline' }));
    btn.disabled = false;
    if (r.why) { toast(r.why === 'key' ? 'The relay key isn’t accepted any more' : SAY[r.why]); return; }
    show = r; drawCode();
  }

  /* ---------- Settings: the invitation ---------- */
  let ready = '', offered = 0; // a link that was stored, but not shared yet
  const label = () => { const b = $('inviteBtn'); if (b) b.textContent = ready ? 'It’s ready. Send it 💌' : `Send ${T.partner()} the invitation 💌`; };
  function note(t) { const n = $('inviteNote'); n.textContent = t || ''; n.hidden = !t; }
  async function invite() {
    const why = T.ready(), btn = $('inviteBtn');
    if (why === 'relay') return note('Nothing sent yet: the relay key is missing on this phone, so our phones couldn’t find each other. Its place is just below.');
    if (why === 'push') return note(`Nothing sent yet: notifications are off on this phone, so ${T.partner()} couldn’t reach me. The button is just below.`);
    note('');
    if (ready && Date.now() - offered > 864e5) ready = '';
    if (!ready) {
      btn.disabled = true; btn.textContent = 'Sealing the invitation…';
      const r = await create(false).catch(() => ({ why: 'offline' }));
      btn.disabled = false;
      if (r.why) { label(); return note(r.why === 'key' ? 'Nothing sent: the relay key isn’t accepted any more.' : r.why === 'busy' ? 'Nothing sent: that was a lot of invitations. A minute’s pause, then again.' : 'Nothing sent: there’s no connection right now.'); }
      ready = T.base() + '?for=jan&c=' + r.code; offered = Date.now();
    }
    const url = ready, text = `💌 My Promises\nAn invitation, just for you, ${T.partner()} ♥`;
    if (navigator.share) {
      try { await navigator.share({ title: 'My Promises 💌', text, url }); ready = ''; label(); return; } catch (e) {
        if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) { label(); return; } // closed, or iOS wants a fresh tap: the same link is offered again
      }
    }
    try { await navigator.clipboard.writeText(text + '\n' + url); toast('Invitation copied. Paste it to ' + T.partner()); ready = ''; } catch (e) { prompt('Copy this link', url); ready = ''; }
    label();
  }

  function start(hooks) {
    T = hooks;
    $('inviteBtn').onclick = invite;
    MP().on('settings', () => { note(''); label(); drawCode(); });
    addEventListener('online', arrive);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) arrive(); });
    return arrive();
  }
  window.Invite = { start, use, showCode, withdraw, cancelSent, create, arrive };
})();
