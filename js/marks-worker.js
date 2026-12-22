/* My promises · marks worker: thumbprint fields + print pixels off the main thread.
 * Runs the very same functions as the page (fpInit/fpStep/genPrint.px from js/marks.js), so the pixels are identical.
 * The result is a plain RGBA buffer (the page does putImageData, <1 ms): identical bytes in every engine, with or
 * without OffscreenCanvas. Message in: {id, seed, rgb, dpr, field}. Out: {id, seed, w, h, dpr, px, F?} (buffers transferred). */
'use strict';
importScripts('marks.js');
self.onmessage=e=>{
 const{id,seed,rgb,dpr,field}=e.data||{};
 try{
  const s=fpInit(seed);while(s.it<9)fpStep(s);
  const w=Math.round(100*dpr),h=Math.round(128*dpr),px=genPrint.px(new Uint8ClampedArray(w*h*4),w,h,rgb,seed,{F:s.F,W:s.W,H:s.H});
  if(field)self.postMessage({id,seed,w,h,dpr,px,F:s.F},[px.buffer,s.F.buffer]); // the editor's prints: the page keeps the field
  else self.postMessage({id,seed,w,h,dpr,px},[px.buffer]);
 }catch(err){self.postMessage({id,err:String(err&&err.message||err)})}
};
