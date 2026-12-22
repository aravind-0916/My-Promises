/* art-worker.js: thumbprints (plain pixel buffers) and seals (OffscreenCanvas) off the main thread. */
'use strict';
importScripts('art.js'); // same code as the page, so the pixels cannot drift apart
onmessage = async e => {
  const m = e.data, A = self.ArtCore;
  try {
    if (m.op === 'mark') {
      const P = A.printCanvas(A.printPixels(m.rgb, 2, m.m.p)), S = A.genSeal(m.text, m.rgb, 2, m.m.s);
      postMessage({ id: m.id, blob: await A.compose(P, S, m.m).convertToBlob({ type: 'image/png' }) });
    } else if (m.op === 'print') {
      const p = A.printPixels(m.rgb, m.dpr, m.seed);
      postMessage({ id: m.id, buf: p.data.buffer, w: p.w, h: p.h }, [p.data.buffer]);
    } else {
      const bmp = A.genSeal(m.text, m.rgb, m.dpr, m.seed).c.transferToImageBitmap(); // throws without OffscreenCanvas: the page then draws seals itself
      postMessage({ id: m.id, bmp }, [bmp]);
    }
  } catch (err) { postMessage({ id: m.id, error: String(err) }); }
};
