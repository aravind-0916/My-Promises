/* features.js: postcard PNG, PDF promise book, kept moments, memories timeline, wax colour + monogram, photo splash.
   Classic script (window.Features). Talks to the app only through window.MP; uses window.Store, Art, Envelope, Splash when present. */
(function () {
  'use strict';
  if (window.Features || !window.MP || typeof window.MP.on !== 'function') return;
  const MP = window.MP;
  const PHOTO_MAX = 1280, PHOTO_Q = 0.82;
  const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
  const WAX_FALLBACK = {
    crimson: { name: 'Crimson', light: '#d8345f', mid: '#a3123a', dark: '#5e0820' },
    rose: { name: 'Rose gold', light: '#f2b8a8', mid: '#c97f72', dark: '#80463f' },
    navy: { name: 'Navy', light: '#4563b4', mid: '#22346f', dark: '#0e1738' },
    emerald: { name: 'Emerald', light: '#2f9c74', mid: '#12684b', dark: '#063526' },
  };
  const SERIF = "'Playfair Display', Georgia, 'Times New Roman', serif";
  const HAND = "Caveat, 'Bradley Hand', 'Segoe Script', cursive";
  const UI = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

  /* ------------------------------------------------ small helpers */
  const h = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    e.append(...kids.filter(Boolean));
    return e;
  };
  const btn = (cls, text, attrs) => h('button', { type: 'button', class: cls, text, ...attrs });
  const yieldTask = () => new Promise((r) => setTimeout(r, 0));
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const toast = (t) => { try { MP.toast(t); } catch (e) {} };
  const byId = (id) => (MP.state.list || []).find((p) => p.id === id);
  const names = () => (MP.names ? MP.names() : MP.state.names);
  const fmt = (ts) => (MP.fmt ? MP.fmt(ts) : new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }));
  const sealedP = (p) => !!MP.sealed(p);
  const waxTable = () => (window.Envelope && window.Envelope.WAX) || WAX_FALLBACK;
  const waxName = () => {
    const w = MP.wax ? MP.wax() : MP.state.style && MP.state.style.wax;
    return typeof w === 'string' && waxTable()[w] ? w : 'crimson';
  };
  const monogram = () => (MP.monogram ? MP.monogram() : 'A \u2665 J');
  const textHeart = (s) => String(s).replace(/([\u2665\u2764])\uFE0F?(?!\uFE0E)/g, '$1\uFE0E');
  const sheetOpen = (id) => MP.stack().includes(id);
  const day = () => new Date().toISOString().slice(0, 10);
  const loadImage = (src) => new Promise((res) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => res(null);
    i.src = src;
  });
  const photoOf = async (id) => {
    try { const v = await window.Store.get('photo:' + id); return typeof v === 'string' && PHOTO_RE.test(v) ? v : ''; } catch (e) { return ''; }
  };

  /* Share a ready File (must be called straight from a tap: iOS drops the gesture after any await); else download it. */
  function download(file) {
    const a = h('a', { download: file.name });
    a.href = URL.createObjectURL(file);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
    toast('Saved to your downloads \u2665');
  }
  function offer(file, title) {
    let can = false;
    try { can = !!(navigator.share && navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) {}
    if (!can) { download(file); return Promise.resolve('download'); }
    return navigator.share({ files: [file], title }).then(() => 'share', (e) => {
      if (e && e.name === 'AbortError') return 'abort';
      download(file);
      return 'download';
    });
  }

  /* ------------------------------------------------ canvas rendering (design space 1500 x 2100) */
  const PW = 1500, PH = 2100;
  let fontsReady = null;
  const loadFonts = () => fontsReady || (fontsReady = Promise.race([
    Promise.all(['italic 700 90px "Playfair Display"', '700 90px "Playfair Display"', '600 90px Caveat']
      .map((f) => (document.fonts ? document.fonts.load(f).catch(() => null) : null))),
    new Promise((r) => setTimeout(r, 1500)),
  ]));

  function wrapLines(x, text, max) {
    const out = [];
    for (const para of String(text).split(/\n/)) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const next = line ? line + ' ' + word : word;
        if (x.measureText(next).width <= max) { line = next; continue; }
        if (line) out.push(line);
        line = '';
        for (const ch of Array.from(word)) { // a single word wider than the card is broken by letters
          if (line && x.measureText(line + ch).width > max) { out.push(line); line = ''; }
          line += ch;
        }
      }
      out.push(line);
    }
    return out;
  }
  /* draw text centred on cx inside a box, shrinking until it fits; returns the y below the last line */
  function fitText(x, text, o) {
    let size = o.size, lines;
    for (;;) {
      x.font = o.font(size);
      lines = wrapLines(x, textHeart(text), o.width);
      if (lines.length * size * o.leading <= o.height || size <= o.min) break;
      size -= 4;
    }
    const most = Math.max(1, Math.floor(o.height / (size * o.leading)));
    if (lines.length > most) { lines = lines.slice(0, most); lines[most - 1] += '\u2026'; }
    const lh = size * o.leading;
    let y = o.y + (o.middle ? (o.height - lines.length * lh) / 2 : 0);
    x.textBaseline = 'middle';
    for (const l of lines) { x.fillText(l, o.cx, y + lh / 2); y += lh; }
    return y;
  }
  const line = (x, x1, x2, y, color, w) => { x.strokeStyle = color; x.lineWidth = w || 2; x.beginPath(); x.moveTo(x1, y); x.lineTo(x2, y); x.stroke(); };
  function ornament(x, y, half) {
    line(x, PW / 2 - half, PW / 2 - 50, y, '#d9b8a3', 3);
    line(x, PW / 2 + 50, PW / 2 + half, y, '#d9b8a3', 3);
    x.fillStyle = '#c58a7c'; x.font = '44px ' + UI; x.textBaseline = 'middle'; x.fillText('\u2665\uFE0E', PW / 2, y + 2);
  }
  function paper(x) {
    let g = x.createRadialGradient(PW / 2, 250, 100, PW / 2, 700, 1700);
    g.addColorStop(0, '#4a1f2c'); g.addColorStop(1, '#120b0e');
    x.fillStyle = g; x.fillRect(0, 0, PW, PH);
    x.fillStyle = 'rgba(0,0,0,.09)'; // soft drop shadow without shadowBlur, which is very slow on large shapes
    for (let i = 1; i <= 6; i++) x.fillRect(80 - i * 5, 92 - i * 5, PW - 160 + i * 10, PH - 160 + i * 10);
    x.fillStyle = '#fbf4ea'; x.fillRect(80, 80, PW - 160, PH - 160);
    g = x.createRadialGradient(PW / 2, 80, 50, PW / 2, 80, 1100);
    g.addColorStop(0, '#fffcf6'); g.addColorStop(1, 'rgba(255,252,246,0)');
    x.fillStyle = g; x.fillRect(80, 80, PW - 160, PH - 160);
    x.strokeStyle = '#c9a06a'; x.lineWidth = 4; x.strokeRect(118, 118, PW - 236, PH - 236);
    x.lineWidth = 1.5; x.strokeRect(134, 134, PW - 268, PH - 268);
  }
  async function sealArt(px) {
    try {
      if (window.Envelope && window.Envelope.sealBitmap) return await window.Envelope.sealBitmap(monogram(), waxName(), px);
    } catch (e) {}
    const c = h('canvas'), w = waxTable()[waxName()] || WAX_FALLBACK.crimson;
    c.width = c.height = px;
    const x = c.getContext('2d'), g = x.createRadialGradient(px * 0.36, px * 0.3, px * 0.04, px / 2, px / 2, px / 2);
    g.addColorStop(0, w.light); g.addColorStop(0.5, w.mid); g.addColorStop(1, w.dark);
    x.fillStyle = g; x.beginPath(); x.arc(px / 2, px / 2, px * 0.47, 0, 7); x.fill();
    x.fillStyle = '#ffe3ea'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = 'italic 600 ' + px * 0.18 + 'px ' + SERIF; x.fillText(textHeart(monogram()), px / 2, px / 2, px * 0.7);
    return c;
  }
  async function markSrc(p, k) {
    const K = k.toUpperCase();
    if (p['sig' + K]) return p['sig' + K];
    const m = p['m' + K];
    if (!m) return '';
    const text = m.t || String((MP.state.seals || {})[k] || (k === 'a' ? 'ARAV' : 'JAN')).toUpperCase();
    try { return window.Art ? await window.Art.mark(k, m, text) : MP.markImage(k, m); } catch (e) { return ''; }
  }
  const contain = (x, img, bx, by, bw, bh) => {
    const s = Math.min(bw / img.width, bh / img.height), w = img.width * s, ht = img.height * s;
    x.drawImage(img, bx + (bw - w) / 2, by + (bh - ht) / 2, w, ht);
  };

  /* The sealed letter. opts.kept adds the private kept moment (book only, never the postcard). */
  async function drawLetter(canvas, p, opts) {
    opts = opts || {};
    await loadFonts();
    const N = names();
    const srcs = [await markSrc(p, 'a'), await markSrc(p, 'b')];
    const marks = await Promise.all(srcs.map((s) => (s ? loadImage(s) : null)));
    const note = opts.kept && p.kept ? p.keptNote || '' : '';
    const photoURL = opts.kept && p.kept && p.keptPhoto ? await photoOf(p.id) : '';
    const photo = photoURL ? await loadImage(photoURL) : null;
    await yieldTask(); // the steps are split into separate tasks so no single one is long
    const seal = await sealArt(360);
    const extra = !!(photo || note);
    await yieldTask();

    const x = canvas.getContext('2d');
    x.setTransform(canvas.width / PW, 0, 0, canvas.height / PH, 0, 0);
    paper(x);
    await yieldTask();
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = '#7a2a35'; x.font = 'italic 700 120px ' + SERIF; x.fillText('Our Promise', PW / 2, 280);
    ornament(x, 395, 440);
    const who = p.who === 'a' ? N.a + ' promises' : p.who === 'b' ? N.b + ' promises' : 'We both promise';
    x.fillStyle = '#9a543f'; x.font = '700 40px ' + UI; x.fillText(textHeart(who.toUpperCase()), PW / 2, 480, 1140);
    x.fillStyle = '#3a1c22';
    const textH = extra ? 370 : p.note ? 560 : 660;
    let y = fitText(x, p.text, { cx: PW / 2, y: 540, width: 1130, height: textH, size: extra ? 120 : 150, min: 52, leading: 1.08, middle: true, font: (s) => '600 ' + s + 'px ' + HAND });
    if (p.note) {
      x.fillStyle = '#80605a';
      y = fitText(x, p.note, { cx: PW / 2, y: 540 + textH + 10, width: 1100, height: 110, size: 46, min: 34, leading: 1.25, font: (s) => 'italic 600 ' + s + 'px ' + SERIF });
    }
    const my = extra ? 1045 : 1250, mh = extra ? 190 : 260;
    [0, 1].forEach((i) => {
      const bx = 180 + i * 600;
      if (marks[i]) contain(x, marks[i], bx, my, 540, mh);
      line(x, bx, bx + 540, my + mh + 18, '#d9b8a3', 3);
      x.fillStyle = '#80605a'; x.font = '600 40px ' + UI; x.textBaseline = 'middle';
      x.fillText(textHeart(i ? N.b : N.a), bx + 270, my + mh + 58, 540);
    });
    if (extra) {
      x.fillStyle = '#8a6420'; x.font = '700 36px ' + UI;
      x.fillText('\u2713  KEPT' + (p.keptAt ? '  \u00B7  ' + fmt(p.keptAt).toUpperCase() : ''), PW / 2, 1360, 1100);
      if (photo) {
        const s = Math.min(760 / photo.width, (note ? 250 : 340) / photo.height), w = photo.width * s, ht = photo.height * s;
        x.fillStyle = '#fff'; x.fillRect((PW - w) / 2 - 12, 1400 - 12, w + 24, ht + 24);
        x.drawImage(photo, (PW - w) / 2, 1400, w, ht);
      }
      if (note) {
        x.fillStyle = '#3a1c22';
        fitText(x, note, { cx: PW / 2, y: photo ? 1668 : 1420, width: 1100, height: photo ? 90 : 320, size: 56, min: 34, leading: 1.1, middle: !photo, font: (s) => '600 ' + s + 'px ' + HAND });
      }
    }
    const sz = extra ? 190 : 300;
    x.drawImage(seal, (PW - sz) / 2, extra ? 1762 : 1600, sz, sz);
    x.fillStyle = '#8c6a5e'; x.font = '700 34px ' + UI; x.textBaseline = 'middle';
    const dateText = (p.sealedAt ? 'Sealed ' + fmt(p.sealedAt) : 'Written ' + fmt(p.created)).toUpperCase();
    if (extra) { x.fillText(dateText, 400, 1895, 440); x.fillText('MY PROMISES', 1100, 1895, 440); }
    else { x.fillText(dateText, PW / 2, 1935, 1100); }
  }

  async function drawCover(canvas, count) {
    await loadFonts();
    const N = names(), seal = await sealArt(520);
    const x = canvas.getContext('2d');
    x.setTransform(canvas.width / PW, 0, 0, canvas.height / PH, 0, 0);
    paper(x);
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = '#7a2a35'; x.font = 'italic 700 160px ' + SERIF; x.fillText('My promises', PW / 2, 520, 1150);
    ornament(x, 660, 460);
    x.fillStyle = '#3a1c22';
    fitText(x, N.a + ' \u2665 ' + N.b, { cx: PW / 2, y: 720, width: 1150, height: 260, size: 120, min: 60, leading: 1.1, middle: true, font: (s) => '600 ' + s + 'px ' + HAND });
    x.drawImage(seal, (PW - 520) / 2, 1070, 520, 520);
    x.fillStyle = '#80605a'; x.font = '600 48px ' + UI; x.textBaseline = 'middle';
    x.fillText(count + (count === 1 ? ' sealed promise' : ' sealed promises'), PW / 2, 1740);
    if (MP.state.since) x.fillText('Together since ' + fmt(new Date(MP.state.since + 'T12:00:00').getTime()), PW / 2, 1825, 1100);
  }

  const newCanvas = (w, ht) => { const c = h('canvas'); c.width = w; c.height = ht; return c; };
  const toBlob = (c, type, q) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), type, q));
  const freeCanvas = (c) => { c.width = c.height = 0; }; // iOS keeps canvas memory until the backing store is resized

  async function postcard(p) {
    const c = newCanvas(PW, PH);
    try {
      await drawLetter(c, p);
      await yieldTask();
      const blob = await toBlob(c, 'image/png');
      return new File([blob], 'our-promise-' + new Date(p.sealedAt || p.created || Date.now()).toISOString().slice(0, 10) + '.png', { type: 'image/png' });
    } finally { freeCanvas(c); }
  }

  /* ------------------------------------------------ minimal PDF writer: one full-page JPEG per page */
  function buildPdf(pages, opts) {
    const W = (opts && opts.width) || 360, H = (opts && opts.height) || 504; // 5 x 7 inches, in points
    const enc = new TextEncoder(), parts = [], offsets = [];
    let len = 0;
    const put = (d) => { const u = typeof d === 'string' ? enc.encode(d) : d; parts.push(u); len += u.length; };
    const obj = (n, head, stream) => {
      offsets[n] = len;
      put(n + ' 0 obj\n' + head + '\n');
      if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); }
      put('endobj\n');
    };
    put('%PDF-1.4\n');
    put(new Uint8Array([37, 226, 227, 207, 211, 10])); // binary marker comment
    const count = pages.length;
    const kids = pages.map((_, i) => (4 + i * 3) + ' 0 R').join(' ');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Count ' + count + ' /Kids [' + kids + '] >>');
    obj(3, '<< /Title (My promises) /Producer (My promises) >>');
    pages.forEach((pg, i) => {
      const n = 4 + i * 3, content = enc.encode('q ' + W + ' 0 0 ' + H + ' 0 0 cm /Im0 Do Q');
      obj(n, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /XObject << /Im0 ' + (n + 2) + ' 0 R >> >> /Contents ' + (n + 1) + ' 0 R >>');
      obj(n + 1, '<< /Length ' + content.length + ' >>', content);
      obj(n + 2, '<< /Type /XObject /Subtype /Image /Width ' + pg.w + ' /Height ' + pg.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + pg.jpeg.length + ' >>', pg.jpeg);
    });
    const size = 4 + count * 3, xref = len;
    put('xref\n0 ' + size + '\n0000000000 65535 f \n');
    for (let n = 1; n < size; n++) put(String(offsets[n]).padStart(10, '0') + ' 00000 n \n');
    put('trailer\n<< /Size ' + size + ' /Root 1 0 R /Info 3 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    return new Blob(parts, { type: 'application/pdf' });
  }

  const BW = 1200, BH = 1680;
  async function book(onProgress) {
    const list = (MP.state.list || []).filter(sealedP).sort((a, b) => (a.sealedAt || a.created) - (b.sealedAt || b.created));
    if (!list.length) return null;
    const c = newCanvas(BW, BH), pages = [];
    const add = async () => {
      const blob = await toBlob(c, 'image/jpeg', 0.86);
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), w: BW, h: BH });
      await yieldTask();
    };
    try {
      await drawCover(c, list.length);
      await add();
      for (let i = 0; i < list.length; i++) {
        if (onProgress) onProgress(i + 1, list.length);
        await drawLetter(c, list[i], { kept: true });
        await add();
      }
    } finally { freeCanvas(c); }
    const file = new File([buildPdf(pages)], 'my-promise-book-' + day() + '.pdf', { type: 'application/pdf' });
    return { file, pages: pages.length };
  }

  /* ------------------------------------------------ CSS */
  document.head.appendChild(h('style', { id: 'features-css', text: [
    '.ft-view{display:grid;gap:8px;min-width:0}',
    '.ft-view .ft-row{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}',
    '.ft-view .ghost{font-size:14px;padding:0 16px}',
    '.ft-view .ghost:disabled{opacity:.7}',
    '.ft-kept{display:flex;gap:10px;align-items:center;justify-content:center;min-width:0}',
    '.ft-kept img{width:52px;height:52px;object-fit:cover;border-radius:10px;border:1px solid var(--line,#443);flex:0 0 auto}',
    '.ft-kept p{margin:0;font-family:var(--hand,cursive);font-size:21px;line-height:1.08;color:var(--champ,#f5e3c3);overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-width:0}',
    '.ft-preview{display:block;max-width:100%;max-height:200px;margin:0 auto 10px;border-radius:14px}',
    '.ft-preview[hidden]{display:none}',
    '#ftKept textarea.field{min-height:88px}',
    '.ft-home{display:flex;justify-content:center;margin:-12px 0 16px}',
    '.ft-home button{pointer-events:auto;font-size:14px}',
    '.ft-month{font-family:var(--serif,serif);font-style:italic;font-size:20px;color:var(--champ,#f5e3c3);margin:18px 0 8px}',
    '.mrow{display:grid;grid-template-columns:84px minmax(0,1fr);gap:12px;align-items:center;width:100%;min-height:84px;text-align:left;padding:10px;margin-bottom:8px;border-radius:18px;border:1px solid var(--line,#443);background:rgba(255,255,255,.04);font-weight:400;content-visibility:auto;contain-intrinsic-size:auto 90px}',
    '.mrow .mthumb{width:84px;height:58px}',
    '.mrow .mthumb>*{width:100%!important}',
    '.mrow .mtext{display:block;font-family:var(--hand,cursive);font-size:22px;line-height:1.08;color:var(--ink,#f7ede8);overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
    '.mrow .mmeta{display:block;font-size:12px;color:var(--muted,#b9a39c);margin-top:4px}',
    '.ft-empty{text-align:center;color:var(--muted,#b9a39c);padding:24px 10px}',
    '.ft-swatches{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}',
    '.ft-swatches button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;min-height:68px;border-radius:16px;padding:6px 2px;background:rgba(255,255,255,.04);border:1px solid var(--line,#443);font-size:12px;font-weight:600;color:var(--muted,#b9a39c)}',
    '.ft-swatches button[aria-pressed=true]{border-color:var(--champ,#f5e3c3);color:var(--champ,#f5e3c3);background:rgba(245,227,195,.14)}',
    '.ft-swatches i{width:28px;height:28px;border-radius:50%}',
    '.ft-mono{display:grid;grid-template-columns:minmax(0,1fr) 56px;gap:10px;align-items:center}',
    '.ft-mono canvas{width:56px;height:56px}',
    '.ft-stack{display:grid;gap:8px}',
  ].join('\n') }));

  /* ------------------------------------------------ viewer: postcard + kept moment */
  let view = null; // {id, extra, root, file}
  function onView(d) {
    const p = d && d.promise, extra = d && d.extra;
    if (!p || !extra) return;
    extra.querySelectorAll('.ft-view').forEach((n) => n.remove());
    const root = h('div', { class: 'ft-view' }), kept = h('div', { class: 'ft-keptwrap' }), row = h('div', { class: 'ft-row' });
    root.append(kept, row);
    extra.appendChild(root);
    const v = view = { id: p.id, root, kept, row, file: null };
    if (sealedP(p)) {
      const save = btn('ghost ft-postcard', 'Preparing postcard\u2026', { 'aria-label': 'Save postcard picture' });
      save.disabled = true;
      row.appendChild(save);
      const prepare = () => {
        if (!root.isConnected) return;
        postcard(byId(p.id) || p).then((file) => {
          v.file = file;
          save.disabled = false;
          save.textContent = 'Save postcard';
        }).catch(() => {
          save.disabled = false;
          save.textContent = 'Try postcard again';
        });
      };
      save.addEventListener('click', () => {
        if (v.file) { offer(v.file, 'Our promise'); return; }
        save.disabled = true; save.textContent = 'Preparing postcard\u2026'; prepare();
      });
      setTimeout(prepare, 250); // let the opening animation finish first
    }
    drawKept(v);
  }
  async function drawKept(v) {
    const p = byId(v.id);
    const old = v.row.querySelector('.ft-moment');
    if (old) old.remove();
    v.kept.textContent = '';
    if (!p || !p.kept) return;
    const has = !!(p.keptNote || p.keptPhoto);
    const edit = btn('ghost ft-moment', has ? 'Edit kept moment' : 'Add a note or photo');
    edit.addEventListener('click', () => openKept(p.id));
    v.row.appendChild(edit);
    if (!has) return;
    const url = p.keptPhoto ? await photoOf(p.id) : '';
    if (view !== v) return;
    v.kept.textContent = '';
    const box = h('div', { class: 'ft-kept' });
    if (url) { const img = h('img', { alt: 'Photo of the kept moment' }); img.src = url; box.appendChild(img); }
    if (p.keptNote) box.appendChild(h('p', { text: p.keptNote }));
    v.kept.appendChild(box);
  }

  /* ------------------------------------------------ kept moment sheet */
  async function downscale(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImage(url);
      if (!img || !img.width) throw new Error('not an image');
      const s = Math.min(1, PHOTO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
      const c = newCanvas(Math.max(1, Math.round(img.naturalWidth * s)), Math.max(1, Math.round(img.naturalHeight * s)));
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.drawImage(img, 0, 0, c.width, c.height);
      const out = c.toDataURL('image/jpeg', PHOTO_Q);
      freeCanvas(c);
      return out;
    } finally { URL.revokeObjectURL(url); }
  }

  let keptUI = null, draft = null; // draft: {id, photo: dataURL|'' , changed}
  function keptSheet() {
    if (keptUI) return keptUI;
    const el = MP.makeSheet('ftKept', 'A kept promise', '');
    const body = el.querySelector('.sbody');
    body.textContent = '';
    const quote = h('p', { class: 'quote' });
    const note = h('textarea', { class: 'field', id: 'ftNote', maxlength: '280', placeholder: 'What happened?' });
    const preview = h('img', { class: 'ft-preview', alt: 'Chosen photo' });
    const input = h('input', { type: 'file', accept: 'image/*', id: 'ftPhoto', hidden: '' });
    const pick = btn('ghost', 'Add a photo', { id: 'ftPick' });
    const remove = btn('ghost', 'Remove photo', { id: 'ftRemove' });
    const save = btn('gold', 'Save', { id: 'ftSave' });
    const skip = btn('ghost', 'Not now', { id: 'ftSkip' });
    body.append(quote, h('label', { class: 'lab', for: 'ftNote', text: 'A little note (optional)' }), note,
      h('span', { class: 'lab', text: 'A photo (optional)' }), preview, input,
      h('div', { class: 'ft-stack' }, pick, remove),
      h('div', { class: 'row' }, skip, save),
      h('p', { class: 'hint', text: 'Stays on this phone and in your backups. Never sent in a link.' }));
    const showPhoto = () => {
      preview.hidden = !draft.photo;
      if (draft.photo) preview.src = draft.photo; else preview.removeAttribute('src');
      remove.hidden = !draft.photo;
      pick.textContent = draft.photo ? 'Change photo' : 'Add a photo';
    };
    pick.addEventListener('click', () => input.click());
    remove.addEventListener('click', () => { draft.photo = ''; draft.changed = true; showPhoto(); });
    input.addEventListener('change', async () => {
      const f = input.files[0], d = draft;
      input.value = '';
      if (!f) return;
      save.disabled = true;
      try {
        const out = await downscale(f);
        if (draft === d) { d.photo = out; d.changed = true; showPhoto(); }
      } catch (e) { toast('That photo could not be opened'); }
      save.disabled = false;
    });
    const commit = async () => {
      const d = draft, p = d && byId(d.id);
      if (!p) { MP.closeOverlay(el); return; }
      save.disabled = true;
      const text = note.value.trim();
      if (text) p.keptNote = text; else delete p.keptNote;
      if (d.changed) {
        if (d.photo) {
          const ok = await window.Store.set('photo:' + p.id, d.photo);
          p.keptPhoto = true;
          if (ok === false) toast('This phone would not keep the photo after closing the app');
        } else {
          await window.Store.del('photo:' + p.id);
          delete p.keptPhoto;
        }
      }
      if (p.kept && !p.keptAt) p.keptAt = Date.now();
      MP.save();
      MP.closeOverlay(el);
      MP.render();
      save.disabled = false;
      if (view && view.id === p.id) drawKept(view);
    };
    save.addEventListener('click', commit);
    skip.addEventListener('click', () => MP.closeOverlay(el));
    el.addEventListener('submit', (e) => e.preventDefault());
    keptUI = { el, quote, note, save, showPhoto };
    return keptUI;
  }
  async function openKept(id) {
    const p = byId(id);
    if (!p) return;
    const ui = keptSheet(), d = draft = { id, photo: '', changed: false };
    ui.quote.textContent = '\u201C' + p.text + '\u201D';
    ui.note.value = p.keptNote || '';
    ui.save.disabled = !!p.keptPhoto; // until the saved photo is loaded
    ui.showPhoto();
    MP.openOverlay(ui.el);
    if (p.keptPhoto) {
      const url = await photoOf(id);
      if (draft !== d) return;
      if (!d.changed) { d.photo = url; ui.showPhoto(); }
      ui.save.disabled = false;
    }
  }
  function onKept(d) {
    const p = d && d.promise;
    if (!p) return;
    const kept = d.kept !== undefined ? !!d.kept : !!p.kept;
    if (kept && !p.keptAt) p.keptAt = Date.now();
    if (!kept) delete p.keptAt;
    MP.save();
    if (view && view.id === p.id) drawKept(view);
    if (!kept || p.keptNote || p.keptPhoto) return;
    const id = p.id;
    let moved = false; // they already tapped something else: do not interrupt
    const tapped = () => { moved = true; };
    setTimeout(() => document.addEventListener('pointerdown', tapped, { once: true, capture: true }), 0);
    setTimeout(() => {
      document.removeEventListener('pointerdown', tapped, true);
      if (moved) return;
      const q = byId(id);
      if (q && q.kept && !sheetOpen('ftKept')) openKept(id);
    }, reduced() ? 0 : 450); // the hearts get their moment first
  }

  /* ------------------------------------------------ backup / restore */
  function onBackup(d) {
    if (!d || !d.data || !d.pending) return;
    d.pending.push((async () => {
      const photos = {};
      for (const p of d.data.list || []) {
        if (!p.keptPhoto) continue;
        const url = await photoOf(p.id);
        if (url) photos[p.id] = url;
      }
      if (Object.keys(photos).length) d.data.photos = photos;
    })());
  }
  async function onRestored(d) {
    const data = d && d.data;
    if (!data) return;
    for (const q of Array.isArray(data.list) ? data.list : []) { // promises already on this phone get their missing kept moment back
      const p = q && byId(q.id);
      if (!p || p === q || p.keptNote || p.keptPhoto || !(q.keptNote || q.keptPhoto)) continue;
      p.kept = true;
      if (typeof q.keptNote === 'string') p.keptNote = q.keptNote.slice(0, 280);
      if (q.keptPhoto) p.keptPhoto = true;
      if (q.keptAt) p.keptAt = q.keptAt;
    }
    const photos = data.photos && typeof data.photos === 'object' ? data.photos : {};
    for (const id of Object.keys(photos)) {
      const url = photos[id];
      if (!byId(id) || typeof url !== 'string' || !PHOTO_RE.test(url)) continue;
      if (await photoOf(id)) continue; // never overwrite a newer photo with an old backup
      await window.Store.set('photo:' + id, url);
      byId(id).keptPhoto = true;
    }
    MP.save();
    MP.render();
  }

  /* ------------------------------------------------ memories timeline */
  let mem = null, memSig = '', memIO = null;
  const memItems = () => (MP.state.list || []).filter((p) => sealedP(p) || p.kept)
    .map((p) => ({ p, at: (p.kept && p.keptAt) || p.sealedAt || p.created || 0 }))
    .sort((a, b) => b.at - a.at);
  const fillThumb = (slot) => {
    if (slot.firstChild) return;
    const p = byId(slot.dataset.id);
    try { slot.appendChild(window.Envelope.thumb({ monogram: monogram(), wax: waxName(), fast: true, kept: !!(p && p.kept) })); }
    catch (e) { slot.textContent = '\uD83D\uDC8C'; }
  };
  function drawMemories() {
    const items = memItems();
    const sig = JSON.stringify([monogram(), waxName(), items.map((i) => [i.p.id, i.at, !!i.p.kept, i.p.text, !!i.p.keptPhoto])]);
    if (sig === memSig) return;
    memSig = sig;
    const body = mem.querySelector('.sbody');
    const top = mem.scrollTop, inner = body.scrollTop;
    body.textContent = '';
    if (memIO) memIO.disconnect();
    memIO = window.IntersectionObserver ? new IntersectionObserver((es) => es.forEach((en) => {
      if (en.isIntersecting) { fillThumb(en.target); memIO.unobserve(en.target); }
    }), { rootMargin: '300px' }) : null;
    if (!items.length) {
      body.appendChild(h('p', { class: 'ft-empty', text: 'Your sealed promises will gather here, month by month.' }));
      return;
    }
    // one formatter each: toLocaleDateString per row is very slow in WebKit
    const monthFmt = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }), dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
    let month = '', group = null, next = 0;
    const addRows = (count) => {
      const made = [];
      for (const { p, at } of items.slice(next, next + count)) {
        const m = monthFmt.format(at);
        if (m !== month) {
          month = m;
          group = h('section', { 'aria-label': m }, h('h3', { class: 'ft-month', text: m }));
          body.appendChild(group);
        }
        const slot = h('span', { class: 'mthumb', 'data-id': p.id, 'aria-hidden': 'true' });
        const when = (p.kept ? '\u2713 Kept ' : 'Sealed ') + dayFmt.format(at) + (p.kept && p.keptPhoto ? ' \u00B7 photo' : '');
        const row = btn('mrow', undefined, { 'data-mem': p.id });
        row.append(slot, h('span', {}, h('span', { class: 'mtext', text: p.text }), h('span', { class: 'mmeta', text: when })));
        group.appendChild(row);
        made.push(slot);
      }
      for (const s of made) { if (!memIO || next < 8) fillThumb(s); else memIO.observe(s); next++; }
    };
    // a screenful at once, the rest in small tasks; a redraw of a scrolled list is made whole so the position holds
    addRows(top || inner ? items.length : 30);
    const more = () => {
      if (sig !== memSig || next >= items.length) return;
      addRows(40);
      setTimeout(more, 0);
    };
    setTimeout(more, 0);
    mem.scrollTop = top; body.scrollTop = inner;
  }
  function openMemories() {
    if (!mem) {
      mem = MP.makeSheet('ftMem', 'Memories', '');
      mem.addEventListener('submit', (e) => e.preventDefault());
      mem.addEventListener('click', (e) => {
        const row = e.target.closest('[data-mem]'), p = row && byId(row.dataset.mem);
        if (p && !sheetOpen('stage')) MP.viewSealed(p); // the timeline stays underneath the envelope
      });
      memSig = '';
    }
    drawMemories();
    MP.openOverlay(mem);
  }
  function homeButton() {
    if (document.getElementById('memBtn')) return;
    const hero = document.querySelector('#home .hero');
    if (!hero) return;
    const b = btn('ghost', 'Memories', { id: 'memBtn' });
    b.addEventListener('click', () => { if (!MP.stack().length) openMemories(); });
    hero.after(h('div', { class: 'ft-home' }, b));
  }

  /* ------------------------------------------------ settings: wax + monogram */
  const slotFor = (sheet, id, cls) => {
    const slot = (sheet && sheet.querySelector('#' + id)) || document.getElementById(id);
    if (!slot) return null;
    const old = slot.querySelector(':scope > .' + cls);
    if (old) old.remove();
    const own = h('div', { class: cls });
    slot.appendChild(own);
    return own;
  };
  function styleState() {
    const s = MP.state;
    if (!s.style || typeof s.style !== 'object') s.style = { wax: 'crimson', mono: '' };
    return s.style;
  }
  function styleSettings(sheet) {
    const root = slotFor(sheet, 'stSlotStyle', 'ft-style');
    if (!root) return;
    const table = waxTable(), swatches = h('div', { class: 'ft-swatches', role: 'group', 'aria-label': 'Wax colour' });
    const mono = h('input', { class: 'field', id: 'ftMono', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'e.g. A\u2665J' });
    const prev = h('canvas', { role: 'img', 'aria-label': 'Seal preview' });
    let paintId = 0;
    const paint = async () => {
      const id = ++paintId, art = await sealArt(168);
      if (id !== paintId || !art) return;
      prev.width = prev.height = 168;
      prev.getContext('2d').drawImage(art, 0, 0, 168, 168);
    };
    const apply = () => { MP.save(); MP.render(); paint(); };
    const press = () => swatches.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.wax === waxName())));
    for (const key of Object.keys(table)) {
      const w = table[key], dot = h('i', { 'aria-hidden': 'true' });
      dot.style.background = 'radial-gradient(circle at 36% 30%,' + w.light + ',' + w.mid + ' 55%,' + w.dark + ')';
      const b = btn('', undefined, { 'data-wax': key, 'aria-label': w.name + ' wax' });
      b.append(dot, h('span', { text: w.name }));
      b.addEventListener('click', () => { styleState().wax = key; press(); apply(); });
      swatches.appendChild(b);
    }
    mono.value = styleState().mono || '';
    let t = 0;
    const commit = () => {
      clearTimeout(t);
      const chars = Array.from(mono.value.replace(/^\s+/, ''));
      if (chars.length > 5) mono.value = chars.slice(0, 5).join('');
      const v = chars.slice(0, 5).join('').trim();
      if (v === (styleState().mono || '')) return;
      styleState().mono = v;
      apply();
    };
    mono.addEventListener('input', (e) => { if (e.isComposing) return; clearTimeout(t); t = setTimeout(commit, 200); });
    mono.addEventListener('change', commit);
    mono.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); mono.blur(); } });
    root.append(h('span', { class: 'lab', text: 'Wax colour' }), swatches,
      h('label', { class: 'lab', for: 'ftMono', text: 'Seal letters (up to 5)' }),
      h('div', { class: 'ft-mono' }, mono, prev));
    press();
    paint();
  }

  /* ------------------------------------------------ settings: photo splash */
  function splashSettings(sheet) {
    const root = slotFor(sheet, 'stSlotSplash', 'ft-splash');
    const S = window.Splash;
    if (!root || !S || !S.fromImage) return;
    const input = h('input', { type: 'file', accept: 'image/*', id: 'ftSplashFile', hidden: '' });
    const pick = btn('ghost', 'Choose a photo of us', { id: 'ftSplashPick' });
    const preview = btn('ghost', 'Preview', { id: 'ftSplashPreview' });
    const remove = btn('ghost', 'Use the heart again', { id: 'ftSplashClear' });
    const hint = h('p', { class: 'hint', role: 'status' });
    const current = () => { try { return S.load(); } catch (e) { return null; } };
    const draw = () => {
      const art = current();
      preview.hidden = remove.hidden = !art;
      pick.textContent = art ? 'Choose another photo' : 'Choose a photo of us';
      hint.textContent = art ? 'Your photo appears in little letters when the app opens. It never leaves this phone.' : 'The app can draw a photo of you two in little letters at launch. It never leaves this phone.';
    };
    pick.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const f = input.files[0];
      input.value = '';
      if (!f) return;
      pick.disabled = true; pick.textContent = 'Drawing\u2026';
      try {
        const art = await S.fromImage(f);
        if (S.save(art) === false) throw new Error('not saved');
        draw();
        S.preview(art);
      } catch (e) { draw(); toast('That photo could not be used'); }
      pick.disabled = false;
    });
    preview.addEventListener('click', () => { const art = current(); if (art) S.preview(art); });
    remove.addEventListener('click', () => { S.clear(); draw(); toast('The heart is back \u2665'); });
    root.append(h('span', { class: 'lab', text: 'Launch splash' }), input, h('div', { class: 'ft-stack' }, pick, preview, remove), hint);
    draw();
  }

  /* ------------------------------------------------ settings: PDF promise book */
  const bookState = { busy: false, result: null, progress: '', button: null };
  function drawBookButton() {
    const b = bookState.button;
    if (!b) return;
    b.disabled = bookState.busy;
    b.textContent = bookState.busy ? bookState.progress || 'Making your book\u2026'
      : bookState.result ? 'Save your promise book (' + bookState.result.pages + ' pages)' : 'Download all as a PDF promise book';
  }
  async function makeBook() {
    bookState.busy = true; bookState.progress = ''; drawBookButton();
    try {
      bookState.result = await book((i, n) => { bookState.progress = 'Making page ' + i + ' of ' + n + '\u2026'; drawBookButton(); });
      if (!bookState.result) toast('Seal a promise first, then make your book');
      else toast('Your book is ready. Tap again to save it');
    } catch (e) { toast('The book could not be made'); }
    bookState.busy = false;
    drawBookButton();
  }
  function dataSettings(sheet) {
    const root = slotFor(sheet, 'stSlotData', 'ft-data');
    if (!root) return;
    if (!bookState.busy) bookState.result = null; // promises may have changed since it was made
    const b = btn('ghost', '', { id: 'ftBook' });
    b.style.width = '100%';
    b.style.marginTop = '10px';
    b.addEventListener('click', () => {
      if (bookState.result) offer(bookState.result.file, 'Our promise book');
      else if (!bookState.busy) makeBook();
    });
    bookState.button = b;
    root.appendChild(b);
    drawBookButton();
  }

  /* ------------------------------------------------ wiring */
  MP.on('view', onView);
  MP.on('kept', onKept);
  MP.on('backup', onBackup);
  MP.on('restored', onRestored);
  MP.on('settings', (d) => {
    const sheet = d && d.sheet;
    styleSettings(sheet);
    splashSettings(sheet);
    dataSettings(sheet);
  });
  MP.on('render', () => { homeButton(); if (mem && sheetOpen('ftMem')) drawMemories(); });
  MP.on('ready', homeButton);
  homeButton();

  /* photos of promises that were torn up in an earlier session are removed (not at once: Undo and restore still work) */
  async function prune() {
    const list = MP.state.list || [];
    if (!list.length || !window.Store) return 0; // an empty book may just be a save that failed to load: keep everything
    const ids = new Set(list.map((p) => p.id));
    if (MP.state.trash && MP.state.trash.p) ids.add(MP.state.trash.p.id); // Undo is still possible
    let n = 0;
    for (const key of await window.Store.keys('photo:')) {
      if (!ids.has(String(key).slice(6))) { await window.Store.del(key); n++; }
    }
    return n;
  }
  setTimeout(prune, 5000);

  window.Features = { buildPdf, postcard, book, drawLetter, openMemories, openKept, prune };
})();
