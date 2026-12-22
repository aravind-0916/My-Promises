/* My promises · marks: seeded thumbprint and ink-seal art
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
/* seeded thumbprint + seal art */
const rng=s=>()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const newSeed=()=>crypto.getRandomValues(new Uint32Array(1))[0];
const INK={a:[31,79,191],b:[214,36,94]};
/* Realistic thumbprint: orientation field from cores/deltas (Sherlock–Monro) + iterative oriented Gabor filtering of noise. */
const FP_KERNELS=(()=>{const K=4,nA=16,per=5,f=1/per,sig=per*.55,ks=[];
 for(let i=0;i<nA;i++){const a=i*Math.PI/nA,sa=Math.sin(a),ca=Math.cos(a),k=new Float32Array(81);let m=0,s=0;
  for(let dy=-K;dy<=K;dy++)for(let dx=-K;dx<=K;dx++){const xp=-dx*sa+dy*ca,v=Math.exp(-(dx*dx+dy*dy)/(2*sig*sig))*Math.cos(2*Math.PI*f*xp);k[(dy+K)*9+dx+K]=v;m+=v}
  m/=81;for(let j=0;j<81;j++){k[j]-=m;s+=Math.abs(k[j])}for(let j=0;j<81;j++)k[j]/=s;ks.push(k)}return ks})();
const fpCache=new Map();
/* The field is computed in 9 filtering passes (~7 ms each). fpStep runs one pass so the work can be spread across tasks. */
function fpInit(seed){
 const W=104,H=132,R=rng(seed),F=new Float32Array(W*H),T=new Uint8Array(W*H),hw=W/2,hh=H/2;
 const t=R(),jx=()=>(R()-.5)*.12,jy=()=>(R()-.5)*.12;let cores=[],deltas=[],arch=false;
 if(t<.36){cores=[[.02+jx(),-.02+jy()]];deltas=[[-.6+jx(),.62+jy()]]}
 else if(t<.66){cores=[[-.02+jx(),-.02+jy()]];deltas=[[.6+jx(),.62+jy()]]}
 else if(t<.9){const c=.05+R()*.05;cores=[[-c+jx()*.4,-.06+jy()*.5],[c+jx()*.4,.05+jy()*.5]];deltas=[[-.64+jx(),.62+jy()],[.64+jx(),.6+jy()]]}
 else if(t<.96){cores=[[0,.05]];deltas=[[0,.45]]}else arch=true;
 const rot=(R()-.5)*.35;
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){const X=x-hw,Y=y-hh;let th=0;
  if(arch)th=-Math.atan(1.0*(X/hw)*Math.exp(-Math.pow(Y/hh+.1,2)*1.6));
  else{for(const[a,b]of cores)th+=Math.atan2(Y-b*hw,X-a*hw);for(const[a,b]of deltas)th-=Math.atan2(Y-b*hw,X-a*hw);th/=2}
  th+=rot;let q=Math.round(((th%Math.PI)+Math.PI)%Math.PI/Math.PI*16)%16;T[y*W+x]=q;F[y*W+x]=R()*2-1}
 return{seed,W,H,F,T,G:new Float32Array(W*H),it:0};
}
function fpStep(s){
 const{W,H,F,T,G}=s;
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){const k=FP_KERNELS[T[y*W+x]];let acc=0,j=0;
  for(let dy=-4;dy<=4;dy++){let yy=y+dy;yy=yy<0?-yy:yy>=H?2*H-yy-2:yy;const row=yy*W;
   for(let dx=-4;dx<=4;dx++,j++){let xx=x+dx;xx=xx<0?-xx:xx>=W?2*W-xx-2:xx;acc+=k[j]*F[row+xx]}}
  G[y*W+x]=Math.tanh(acc*6)}
 F.set(G);s.it++;
}
const fpPending=new Map();
function fpField(seed){
 if(fpCache.has(seed))return fpCache.get(seed);
 const s=fpPending.get(seed)||fpInit(seed);fpPending.delete(seed);
 while(s.it<9)fpStep(s);
 return fpField.keep(seed,{F:s.F,W:s.W,H:s.H});
}
fpField.keep=(seed,f)=>{fpCache.delete(seed);fpCache.set(seed,f);if(fpCache.size>48)fpCache.delete(fpCache.keys().next().value);return f}; // ~55 KB per field: bounded
function fpPrefetch(seed){ // one pass per task: the UI stays responsive while the user is still reaching for the paper
 if(fpCache.has(seed)||fpPending.has(seed))return;
 if(fpPrefetch.hook&&fpPrefetch.hook(seed))return; // MP.marks: computed in the worker instead
 const s=fpInit(seed);fpPending.set(seed,s);
 const run=()=>{if(fpPending.get(seed)!==s)return;if(s.it<9){fpStep(s);setTimeout(run,0)}};setTimeout(run,0);
}
function genPrint(rgb,dpr,seed){
 const W=100,H=128,w=Math.round(W*dpr),h=Math.round(H*dpr),c=document.createElement('canvas');c.width=w;c.height=h;
 const x=c.getContext('2d'),im=x.createImageData(w,h);genPrint.px(im.data,w,h,rgb,seed,fpField(seed));
 x.putImageData(im,0,0);return{c,w:W,h:H};
}
/* The pixel loop, shared verbatim with js/marks-worker.js: writes the RGBA print into d (w×h, zero-filled). */
genPrint.px=(d,w,h,rgb,seed,fp)=>{
 const R=rng(seed^0x9e3779b9),FW=fp.W,FH=fp.H,F=fp.F;
 const press=.85+R()*.15,tiltX=(R()-.5)*.3;
 for(let py=0;py<h;py++){const v=(py/h-.5)*2;
  for(let px=0;px<w;px++){const u=(px/w-.5)*2,e=u*u+v*v*(v>0?1.1:1);if(e>1)continue;
   const fx=(px/w)*(FW-1),fy=(py/h)*(FH-1),x0=fx|0,y0=fy|0,x1=Math.min(FW-1,x0+1),y1=Math.min(FH-1,y0+1),ax=fx-x0,ay=fy-y0;
   const val=(F[y0*FW+x0]*(1-ax)+F[y0*FW+x1]*ax)*(1-ay)+(F[y1*FW+x0]*(1-ax)+F[y1*FW+x1]*ax)*ay;
   let ink=Math.min(1,Math.max(0,(val+.15)*2.2));if(!ink)continue;
   if(R()<.025)ink*=.25;
   const edge=Math.min(1,(1-e)*2.6)*press*(1-.18*Math.max(0,u*tiltX))*(.8+.2*R())*(v>.6?1-(v-.6)*1.6:1);
   const i=(py*w+px)*4;d[i]=rgb[0];d[i+1]=rgb[1];d[i+2]=rgb[2];d[i+3]=Math.max(0,ink*edge*225)}}
 return d;
};
function genSeal(text,rgb,dpr,seed){
 const S=124,c=document.createElement('canvas');c.width=c.height=Math.round(S*dpr);const R=rng(seed);
 const x=c.getContext('2d'),col=`rgb(${rgb})`;x.scale(dpr,dpr);x.translate(S/2,S/2);x.rotate((R()-.5)*.5);
 x.strokeStyle=x.fillStyle=col;
 x.lineWidth=4.5;x.beginPath();x.arc(0,0,57,0,7);x.stroke();
 x.lineWidth=1.6;x.beginPath();x.arc(0,0,50,0,7);x.stroke();
 x.lineWidth=2;x.beginPath();x.arc(0,0,36,0,7);x.stroke();
 const ring=` ${text} ♥ SEALED WITH LOVE ♥`.toUpperCase(),n=ring.length,st=6.283/n;
 x.font='800 10px -apple-system,system-ui,sans-serif';x.textAlign='center';x.textBaseline='middle';
 for(let i=0;i<n;i++){x.save();x.rotate(i*st);x.fillText(ring[i],0,-43);x.restore()}
 x.setTransform(dpr,0,0,dpr,S/2*dpr,S/2*dpr);x.save();x.translate(0,-14);x.scale(.62,.62);x.beginPath();x.moveTo(0,-6);x.bezierCurveTo(-3,-12,-12,-11,-12,-4);x.bezierCurveTo(-12,2,-4,6,0,11);x.bezierCurveTo(4,6,12,2,12,-4);x.bezierCurveTo(12,-11,3,-12,0,-6);x.fill();x.restore();
 let fs=24;x.font=`900 ${fs}px -apple-system,system-ui,sans-serif`;const m=x.measureText(text.toUpperCase()).width;if(m>58){fs=fs*58/m;x.font=`900 ${fs}px -apple-system,system-ui,sans-serif`}
 x.fillText(text.toUpperCase(),0,14);
 x.setTransform(1,0,0,1,0,0);x.globalCompositeOperation='destination-out';
 for(let i=0;i<260;i++){x.globalAlpha=.4+R()*.6;x.beginPath();x.arc(R()*c.width,R()*c.height,(.3+R()*1.3)*dpr,0,7);x.fill()}
 for(let i=0;i<5;i++){x.globalAlpha=.25;x.beginPath();x.arc(R()*c.width,R()*c.height,(6+R()*10)*dpr,0,7);x.fill()}
 return{c,w:S,h:S};
}
const markCache=new Map(); // composed mark PNG data URLs, keyed by markImage.key; bounded LRU
function markImage(k,m){
 if(!m)return'';const t=m.t||sealName(k),key=markImage.key(k,m,t);if(markCache.has(key))return markImage.keep(key,markCache.get(key));
 return markImage.keep(key,markImage.compose(k,m,t,genPrint(INK[k],2,m.p)));
}
markImage.key=(k,m,t)=>[k,m.p,m.s,m.dx,m.dy,t].join('|');
markImage.keep=(key,url)=>{markCache.delete(key);markCache.set(key,url);if(markCache.size>240)markCache.delete(markCache.keys().next().value);return url};
/* Layout of a composed mark (print at 0,0 + seal at dx,dy); W×H is the PNG's pixel size. Needs no pixels. */
markImage.size=m=>{
 const items=[{w:100,h:128,x:0,y:0},{w:124,h:124,x:m.dx,y:m.dy}];
 let a=1e9,b=1e9,c=-1e9,d=-1e9;for(const it of items){a=Math.min(a,it.x-it.w/2);b=Math.min(b,it.y-it.h/2);c=Math.max(c,it.x+it.w/2);d=Math.max(d,it.y+it.h/2)}
 const w=c-a,h=d-b,kk=Math.min(2,600/w,220/h);return{a,b,kk,W:Math.round(w*kk),H:Math.round(h*kk)};
};
/* P = a 2× print ({c,w:100,h:128}, from genPrint or the worker's pixels); the seal is drawn here (it needs the page's fonts). */
markImage.canvas=(k,m,t,P)=>{
 const dpr=2,S=genSeal(t,INK[k],dpr,m.s),{a,b,kk,W,H}=markImage.size(m);
 const items=[{...P,x:0,y:0},{...S,x:m.dx,y:m.dy}],o=document.createElement('canvas');o.width=W;o.height=H;
 const ox=o.getContext('2d');ox.scale(kk,kk);for(const it of items)ox.drawImage(it.c,it.x-it.w/2-a,it.y-it.h/2-b,it.w,it.h);
 return o;
};
markImage.compose=(k,m,t,P)=>markImage.canvas(k,m,t,P).toDataURL('image/png');
const U=k=>k.toUpperCase();
/* Synchronous for callers: a cached image, or a same-size placeholder that MP.marks swaps for the real one when ready. */
const markOf=(p,k)=>p['sig'+U(k)]||(p['m'+U(k)]?(window.MP&&MP.marks?MP.marks.src(k,p['m'+U(k)]):markImage(k,p['m'+U(k)])):'');
const hasMark=(p,k)=>!!(p['sig'+U(k)]||p['m'+U(k)]);
const sealed=p=>hasMark(p,'a')&&hasMark(p,'b');


/* MP.marks: off-main-thread thumbprints + a two-level cache (memory, IndexedDB `mp-marks`).
 * The fingerprint field and print pixels are computed in js/marks-worker.js (which importScripts this file, so the
 * worker runs exactly the functions above). The main thread only does putImageData (<1 ms), the seal (needs the page's
 * fonts, ~1 ms) and the PNG encode. Without Worker support the same work runs on the main thread, one filter pass per task. */
(()=>{
if(typeof document==='undefined'||!window.MP)return; // loaded inside the worker
const MAXDB=150,DBV=1,PH="data:image/svg+xml,%3Csvg%20data-mk='";
const st={hits:0,idbHits:0,misses:0,generated:0,workerJobs:0,fallbackJobs:0,prewarmHits:0,swapped:0,errors:0,composeMs:0,composeMax:0};
const later=f=>setTimeout(f,0);
const workerURL=(()=>{try{return new URL('marks-worker.js',document.currentScript.src).href}catch(e){return'js/marks-worker.js'}})();

/* ---------- print jobs: worker pool with a main-thread fallback ---------- */
let canWork=typeof Worker==='function',pool=[],seq=0;
const jobs=[],jobBy=new Map(),inflight=new Map();
const poolSize=()=>Math.max(1,Math.min(2,(navigator.hardwareConcurrency||2)-1));
function printJob(seed,k,dpr,prio){ // → Promise<{seed,w,h,dpr,px:Uint8ClampedArray}>; also fills fpCache
 const id=seed+'|'+k+'|'+dpr;let j=jobBy.get(id);
 if(j){if(prio<j.prio){j.prio=prio}return j.p}
 j={id,seed,k,dpr,prio,n:seq++};j.p=new Promise((res,rej)=>{j.res=res;j.rej=rej});jobBy.set(id,j);jobs.push(j);pump();return j.p;
}
const takeJob=()=>{if(!jobs.length)return null;let b=0;for(let i=1;i<jobs.length;i++)if(jobs[i].prio<jobs[b].prio||(jobs[i].prio===jobs[b].prio&&jobs[i].n<jobs[b].n))b=i;return jobs.splice(b,1)[0]};
function finishJob(j,r){jobBy.delete(j.id);if(r.F&&j.prio===0)fpField.keep(j.seed,{F:r.F,W:104,H:132});j.res(r);checkIdle()} // fields only for the editor's prints: marks don't need them
function spawn(){
 let w;try{w=new Worker(workerURL)}catch(e){canWork=false;return null}
 w.onmessage=e=>{const r=e.data,j=inflight.get(w);if(!j||r.id!==j.n)return;clearTimeout(w.dog);inflight.delete(w);
  if(r.err){st.errors++;fallback(j)}else{st.workerJobs++;finishJob(j,r)}pump()};
 w.onerror=e=>{if(e&&e.preventDefault)e.preventDefault();kill()};
 return w;
}
function kill(){ // worker unusable (blocked, crashed, never answered): everything goes to the fallback
 canWork=false;for(const w of pool){clearTimeout(w.dog);try{w.terminate()}catch(e){}const j=inflight.get(w);inflight.delete(w);if(j)jobs.unshift(j)}pool=[];pump();
}
function pump(){
 if(canWork){
  while(pool.length<poolSize()&&jobs.length){const w=spawn();if(!w)break;pool.push(w)}
  for(const w of pool){if(inflight.has(w)||!jobs.length)continue;const j=takeJob();inflight.set(w,j);
   w.dog=setTimeout(kill,10000);
   try{w.postMessage({id:j.n,seed:j.seed,rgb:INK[j.k],dpr:j.dpr,field:j.prio===0})}catch(e){kill();return}}
  if(canWork)return;
 }
 if(!fbBusy&&jobs.length)fallback(takeJob());
}
let fbBusy=false;
function fallback(j){ // main thread, one 7 ms filter pass per task (the same as fpPrefetch)
 fbBusy=true;st.fallbackJobs++;
 const step=()=>{
  let fp=fpCache.get(j.seed);
  if(!fp){let s=fpPending.get(j.seed);if(!s){s=fpInit(j.seed);fpPending.set(j.seed,s)}
   if(s.it<9){fpStep(s);return setTimeout(step,0)}
   fpPending.delete(j.seed);fp={F:s.F,W:s.W,H:s.H};if(j.prio===0)fpField.keep(j.seed,fp)}
  later(()=>{try{const w=Math.round(100*j.dpr),h=Math.round(128*j.dpr);
   finishJob(j,{seed:j.seed,w,h,dpr:j.dpr,px:genPrint.px(new Uint8ClampedArray(w*h*4),w,h,INK[j.k],j.seed,fp)})}catch(e){st.errors++;jobBy.delete(j.id);j.rej(e)}
   fbBusy=false;pump()});
 };
 later(step);
}
const toCanvas=r=>{const c=document.createElement('canvas');c.width=r.w;c.height=r.h;c.getContext('2d').putImageData(new ImageData(r.px,r.w,r.h),0,0);return{c,w:100,h:128}};

/* ---------- IndexedDB: composed PNG data URLs, bounded to MAXDB (oldest out) ---------- */
let dbp=null,writes=0;
const idb=()=>dbp||(dbp=new Promise(res=>{
 try{const r=indexedDB.open('mp-marks',DBV);
  r.onupgradeneeded=()=>{const d=r.result;if(d.objectStoreNames.contains('png'))d.deleteObjectStore('png');d.createObjectStore('png').createIndex('at','at')}; // bump DBV if the art ever changes: the cache starts empty
  r.onsuccess=()=>{const d=r.result;d.onversionchange=()=>{d.close();dbp=null};res(d)};r.onerror=r.onblocked=()=>res(null);
 }catch(e){res(null)}}));
function dbGet(keys){return idb().then(d=>new Promise(res=>{const out=new Map();if(!d)return res(out);
 try{const tx=d.transaction('png','readonly'),s=tx.objectStore('png');
  for(const k of keys){const q=s.get(k);q.onsuccess=()=>{const v=q.result;if(v&&typeof v.url==='string'&&v.url.startsWith('data:image/png'))out.set(k,v)}}
  tx.oncomplete=tx.onerror=tx.onabort=()=>res(out)}catch(e){res(out)}}))}
const putQ=new Map();let putT=0;
function dbPut(key,url){putQ.set(key,url);if(!putT){writes++;putT=setTimeout(flushPut,60)}}
function flushPut(){
 const items=[...putQ];putQ.clear();putT=0;
 idb().then(d=>new Promise(res=>{if(!d)return res();
  try{const tx=d.transaction('png','readwrite'),s=tx.objectStore('png'),now=Date.now();
   for(const[k,url]of items)s.put({url,at:now},k);
   const c=s.count();c.onsuccess=()=>{let n=c.result-MAXDB;if(n<=0)return;const cur=s.index('at').openCursor();
    cur.onsuccess=()=>{const x=cur.result;if(x&&n-->0){x.delete();x.continue()}}};
   tx.oncomplete=tx.onerror=tx.onabort=()=>res()}catch(e){res()}})).then(()=>{writes--;checkIdle()});
}
const touch=(key,v)=>{if(Date.now()-v.at>864e5)dbPut(key,v.url)}; // keeps marks in use from ageing out

/* ---------- composed marks: memory → IndexedDB → worker print + main-thread seal/encode ---------- */
const ents=new Map(); // key → {k,m,t,prio,ph,waiters}
const idbQ=[];let idbT=0;
const compQ=[];let compT=0;
function want(k,m,prio){
 const t=m.t||sealName(k),key=markImage.key(k,m,t);
 let e=ents.get(key);
 if(e){if(prio<e.prio)e.prio=prio;return e}
 e={key,k,m,t,prio,ph:'',waiters:[]};ents.set(key,e);
 idbQ.push(e);if(!idbT)idbT=setTimeout(lookup,0);
 return e;
}
function lookup(){
 const batch=idbQ.splice(0);idbT=0;
 dbGet(batch.map(e=>e.key)).then(found=>{for(const e of batch){const v=found.get(e.key);
  if(v){st.idbHits++;touch(e.key,v);done(e,v.url)}
  else{st.misses++;printJob(e.m.p,e.k,2,e.prio).then(r=>{compQ.push([e,r]);compT=compT||setTimeout(compose,0)},err=>fail(e,err))}}});
}
function compose(){ // one mark per task: seal + draw ~2–4 ms, then the PNG encode (toBlob: same bytes as toDataURL, less main-thread time)
 compT=0;if(!compQ.length)return;
 let b=0;for(let i=1;i<compQ.length;i++)if(compQ[i][0].prio<compQ[b][0].prio)b=i;
 const[e,r]=compQ[b];
 if(e.prio>1&&busyUI()){compT=setTimeout(compose,400);return} // background warming waits while an overlay animates
 compQ.splice(b,1);
 const t0=performance.now(),ok=url=>{st.generated++;dbPut(e.key,url);done(e,url)};
 try{const o=markImage.canvas(e.k,e.m,e.t,toCanvas(r));encode(o).then(ok,()=>ok(o.toDataURL('image/png')))}catch(err){fail(e,err)}
 const dt=performance.now()-t0;st.composeMs+=dt;if(dt>st.composeMax)st.composeMax=dt; // main-thread time of this task
 if(compQ.length)compT=setTimeout(compose,0);
}
/* PNG encode: toBlob and toDataURL give the same bytes. Chromium encodes toBlob off the main thread; WebKit does both on
 * it and its toDataURL is cheaper. Time the main-thread part of each and keep using the cheaper one. */
const enc={blob:[0,0],url:[0,0]},avgEnc=k=>enc[k][0]/enc[k][1];
const pickEnc=o=>!o.toBlob?'url':enc.blob[1]<2?'blob':!enc.url[1]?'url':avgEnc('blob')<=avgEnc('url')?'blob':'url';
function encode(o){
 const use=pickEnc(o),t=performance.now(),rec=()=>{enc[use][0]+=performance.now()-t;enc[use][1]++};
 if(use==='url'){const u=o.toDataURL('image/png');rec();return Promise.resolve(u)}
 const p=new Promise((res,rej)=>o.toBlob(bl=>{if(!bl)return rej();const f=new FileReader();f.onload=()=>typeof f.result==='string'&&f.result.startsWith('data:image/png')?res(f.result):rej();f.onerror=rej;f.readAsDataURL(bl)},'image/png'));
 rec();return p;
}
const busyUI=()=>document.hidden||(typeof stack!=='undefined'&&stack.length>0);
function done(e,url){markImage.keep(e.key,url);ents.delete(e.key);for(const w of e.waiters)w.res(url);if(e.ph)swapSoon();checkIdle()}
function fail(e,err){st.errors++;ents.delete(e.key);
 let url='';try{url=markImage(e.k,e.m)}catch(x){} // last resort: the synchronous reference path
 for(const w of e.waiters)url?w.res(url):w.rej(err);if(e.ph&&url)swapSoon();checkIdle()}

/* ---------- placeholders: same pixel size as the final PNG; swapped in place when ready ---------- */
const phKey=new Map();let phN=0,swapT=0,mo=null;
function placeholder(e){
 if(!e.ph){const{W,H}=markImage.size(e.m);e.ph=`${PH}${++phN}'%20xmlns='http://www.w3.org/2000/svg'%20width='${W}'%20height='${H}'/%3E`;phKey.set(e.ph,e.key);watch()}
 return e.ph;
}
const SEL=`img[src^="${PH}"]`;
function swapIn(root){
 const list=root.matches&&root.matches(SEL)?[root]:root.querySelectorAll?root.querySelectorAll(SEL):[];
 for(const img of list){const key=phKey.get(img.getAttribute('src'));const url=key&&markCache.get(key);if(url){img.src=url;st.swapped++}}
}
function swapSoon(){if(swapT)return;const go=()=>{if(!swapT)return;swapT=0;swapIn(document)};swapT=1;requestAnimationFrame(go);setTimeout(go,120)}
function watch(){ // images built with a placeholder but inserted after their mark was ready
 if(mo||typeof MutationObserver!=='function')return;
 mo=new MutationObserver(rs=>{for(const r of rs){if(r.type==='attributes')swapIn(r.target);else for(const n of r.addedNodes)if(n.nodeType===1)swapIn(n)}});
 mo.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});
}

/* ---------- prewarmed thumbprints for the editor ---------- */
const pre={};
const dprNow=()=>Math.min(window.devicePixelRatio||1,2);
const inkOf=k=>k==='b'?'b':'a';
function prewarm(k){
 k=inkOf(k);let e=pre[k];
 if(!e){const seed=newSeed(),dpr=dprNow();e=pre[k]={seed,dpr,res:null};
  e.p=printJob(seed,k,dpr,0).then(r=>(e.res=toCanvas(r)),()=>(e.res=genPrint(INK[k],dpr,seed)))}
 return e.seed;
}
function takePrint(k,dpr){
 k=inkOf(k);dpr=dpr||dprNow();if(!pre[k])prewarm(k);
 const e=pre[k];delete pre[k];setTimeout(()=>{if(!pre[k])prewarm(k)},300); // the next print starts while this one is shown
 const fit=r=>e.dpr===dpr?r:genPrint(INK[k],dpr,e.seed); // field is cached: only the 2–4 ms pixel loop
 if(e.res){st.prewarmHits++;const o=fit(e.res);return{seed:e.seed,ready:Promise.resolve(o),now:o}}
 return{seed:e.seed,ready:e.p.then(fit),now:null};
}
fpPrefetch.hook=seed=>{if(!canWork)return false;printJob(seed,'a',dprNow(),0);return true};

/* ---------- warm the marks of the newest promises in the background (the stage then opens with real images) ---------- */
let warmT=0;
function warmList(){
 warmT=0;const L=(typeof state!=='undefined'&&state&&state.list)||[];let n=0;
 for(const p of L.slice().sort((a,b)=>(b.sealedAt||b.created||0)-(a.sealedAt||a.created||0))){
  if(n>=24)break;
  for(const k of['a','b']){const m=p['m'+U(k)];if(m&&!p['sig'+U(k)]){if(!markCache.has(markImage.key(k,m,m.t||sealName(k))))want(k,m,2);n++}}}
}
if(typeof MP.on==='function')MP.on('render',()=>{clearTimeout(warmT);warmT=setTimeout(warmList,1200)});

/* ---------- idle (tests) ---------- */
const idleW=[];
const isIdle=()=>!ents.size&&!jobBy.size&&!writes&&!putT;
function checkIdle(){if(isIdle())while(idleW.length)idleW.shift()()}

MP.marks={
 /** markOf's engine: a cached data URL, or a placeholder src that is replaced in the DOM when the mark is ready. */
 src(k,m){const t=m.t||sealName(k),key=markImage.key(k,m,t);
  if(markCache.has(key)){st.hits++;return markImage.keep(key,markCache.get(key))}
  return placeholder(want(k,m,1))},
 /** Promise<data URL> of a composed mark (same bytes as markImage). */
 url(k,m){if(!m)return Promise.resolve('');const t=m.t||sealName(k),key=markImage.key(k,m,t);
  if(markCache.has(key)){st.hits++;return Promise.resolve(markImage.keep(key,markCache.get(key)))}
  const e=want(k,m,1);return new Promise((res,rej)=>e.waiters.push({res,rej}))},
 prewarm,takePrint,
 /** Promise<{c,w:124,h:124}>: seals stay on the main thread (fonts), ~1 ms. */
 seal(k,text,dpr,seed){k=inkOf(k);return new Promise(res=>res(genSeal(text||sealName(k),INK[k],dpr||dprNow(),seed)))},
 stats:()=>({...st,encoder:enc.blob[1]<2||!enc.url[1]?'':avgEnc('blob')<=avgEnc('url')?'blob':'url',worker:canWork&&typeof Worker==='function',workers:pool.length,pending:ents.size,queued:jobs.length,memory:markCache.size,fields:fpCache.size}),
 /** Resolves when no mark is pending and every IndexedDB write has landed. */
 idle:()=>new Promise(res=>{idleW.push(res);checkIdle()}),
 /** Tests/debug: drop the in-memory caches (and the IndexedDB cache with {db:true}). */
 clear(o={}){markCache.clear();fpCache.clear();for(const k in pre)delete pre[k];
  return o.db?idb().then(d=>d&&new Promise(res=>{const tx=d.transaction('png','readwrite');tx.objectStore('png').clear();tx.oncomplete=tx.onerror=()=>res()})):Promise.resolve()},
};
idb(); // open early: the first lookups happen during the first render
})();
