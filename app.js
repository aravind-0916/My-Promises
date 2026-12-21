(()=>{
'use strict';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
const sfx=n=>{try{window.SFX&&typeof SFX[n]==='function'&&SFX[n]()}catch(e){}};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let toastT;const toast=t=>{const e=$('toast');e.textContent=t;e.classList.add('on');clearTimeout(toastT);toastT=setTimeout(()=>e.classList.remove('on'),2400)};

/* Web Push relay (Cloudflare Worker). The public VAPID key is public by design; the private key lives only in the Worker. */
const VAPID_PUBLIC='BB3_LACMCnddVmyxqp0dwpaTwKaJIPYvhbVlyu0-eCiCefHKXmModYSQthve0y1deJVv--BQ4Q5uaFSCnaCLt3o';
const RELAY_URL='https://promises-push.aravind-promises.workers.dev'; // public; the app key is typed in once in Settings and never committed
const KEY='ourPromises.v1',DEF={a:'Stupid man',b:'Amazing Jan'};
/* migrate: fill in every field an older save may lack, never drop anything (sigA/sigB, code and unknown keys survive) */
function migrate(s){
 const o={names:{...DEF},seals:{a:'ARAV',b:'JAN'},since:'',me:'a',code:'',list:[],push:{}};
 if(!s||typeof s!=='object'||!Array.isArray(s.list))return o;
 const r={...o,...s};
 r.names={...DEF,...(s.names||{})};r.seals={...o.seals,...(s.seals||{})};
 if(r.me!=='a'&&r.me!=='b')r.me='a';
 if(!r.push||typeof r.push!=='object')r.push={};
 r.list=s.list.filter(p=>p&&typeof p==='object'&&p.id).map(p=>({kept:false,who:'both',note:'',...p}));
 return r;
}
let state=migrate(null);
try{state=migrate(JSON.parse(localStorage.getItem(KEY)||'null'))}catch(e){}
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){toast('Phone storage is full. Save a backup.')}};
const sync={put(){},del(){},meta(){}}; // live sync was removed; call sites kept as no-ops
const other=k=>k==='a'?'b':'a';
const sealName=k=>(state.seals?.[k]||(k==='a'?'ARAV':'JAN')).toUpperCase();
const monogram=()=>`${sealName('a')[0]} ♥ ${sealName('b')[0]}`;

/* dust */
if(!reduce){let h='';for(let i=0;i<14;i++)h+=`<i style="left:${Math.random()*100|0}%;top:${20+Math.random()*80|0}%;animation-duration:${6+Math.random()*8|0}s;animation-delay:-${Math.random()*10|0}s;--dx:${(Math.random()*40-20)|0}px"></i>`;$('dust').innerHTML=h}

/* ---------- heart balloons: random drifting, tap to pop ---------- */
(()=>{
 if(reduce)return;
 const layer=$('balloons'),COLS=[['#ff8fab','#e8456b'],['#ff5c8a','#b3123f'],['#f7c9d4','#e79aac'],['#f7e4c2','#d9a48f'],['#ff7aa2','#d6245e'],['#ffc2d1','#ff6f96']];
 const svg=(c,id)=>`<svg viewBox="0 0 100 150"><defs><radialGradient id="g${id}" cx=".35" cy=".3" r=".85"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".18" stop-color="${c[0]}"/><stop offset="1" stop-color="${c[1]}"/></radialGradient></defs>
  <path class="str" d="M50 96 C44 110 58 122 50 136 C45 144 52 148 50 150" fill="none" stroke="rgba(245,227,195,.55)" stroke-width="1.4"/>
  <path d="M46 92 L54 92 L50 99 Z" fill="${c[1]}"/>
  <path d="M50 92 C20 72 2 54 4 32 C6 12 24 2 38 6 C45 8 49 14 50 18 C51 14 55 8 62 6 C76 2 94 12 96 32 C98 54 80 72 50 92Z" fill="url(#g${id})"/>
  <ellipse cx="28" cy="26" rx="10" ry="6" fill="#fff" opacity=".45" transform="rotate(-35 28 26)"/></svg>`;
 const N=Math.max(5,Math.min(7,Math.round(innerWidth/56)));const bs=[];let uid=0;
 const R=Math.random;
 function spawn(b,initial){
  b.size=30+R()*34;b.depth=(b.size-30)/34;
  b.el.style.width=b.size+'px';b.el.style.opacity=(.45+.45*b.depth).toFixed(2);
  b.el.innerHTML=svg(COLS[(R()*COLS.length)|0],++uid);
  b.x=R()*(innerWidth-b.size);b.y=initial?R()*innerHeight:innerHeight+20+R()*160;
  b.vy=16+b.depth*22+R()*10;                       // bigger = closer = faster
  b.a1=8+R()*18;b.w1=.4+R()*.6;b.p1=R()*6.3;        // two layered sine waves = organic wander
  b.a2=3+R()*7;b.w2=1.1+R()*1.3;b.p2=R()*6.3;
  b.drift=(R()-.5)*8;b.popped=false;b.el.style.visibility='';
 }
 for(let i=0;i<N;i++){const el=document.createElement('div');el.className='bal';layer.appendChild(el);const b={el};spawn(b,true);bs.push(b);
  el.addEventListener('pointerdown',e=>{e.preventDefault();e.stopPropagation();pop(b)})}
 function pop(b){if(b.popped)return;b.popped=true;sfx('pop');
  const r=b.el.getBoundingClientRect();burst(r.left+r.width/2,r.top+r.width*.4,10,true);
  const a=b.el.animate([{transform:b.el.style.transform+' scale(1)',opacity:b.el.style.opacity},{transform:b.el.style.transform+' scale(1.45)',opacity:0}],{duration:140,easing:'ease-out'});
  a.onfinish=()=>{b.el.style.visibility='hidden';setTimeout(()=>spawn(b,false),1200+R()*2600)}}
 let last=performance.now();
 function tick(now){
  const dt=Math.min(.05,(now-last)/1000);last=now;
  if(!document.hidden&&!stack.length){const t=now/1000;
   for(const b of bs){if(b.popped)continue;
    b.y-=b.vy*dt;b.x+=b.drift*dt;
    const sx=b.a1*Math.sin(b.w1*t+b.p1)+b.a2*Math.sin(b.w2*t+b.p2),vx=b.a1*b.w1*Math.cos(b.w1*t+b.p1)+b.a2*b.w2*Math.cos(b.w2*t+b.p2);
    const rot=Math.max(-14,Math.min(14,vx*.35));
    b.el.style.transform=`translate3d(${(b.x+sx).toFixed(1)}px,${b.y.toFixed(1)}px,0) rotate(${rot.toFixed(1)}deg)`;
    if(b.y<-b.size*1.8||b.x<-b.size*2||b.x>innerWidth+b.size)spawn(b,false)}}
  requestAnimationFrame(tick)}
 requestAnimationFrame(tick);
})();

/* bursts */
const PINKS=['#ff7aa2','#f7e4c2','#eec3aa','#ff4d7d','#ffd1dc'];
function burst(x,y,n=18,quiet){if(reduce)return;if(!quiet)sfx('heart');
 for(let i=0;i<n;i++){const e=document.createElement('span');e.className='burst';e.textContent=i%4===3?'✦':'♥';e.style.color=PINKS[i%5];e.style.left=x-10+'px';e.style.top=y-10+'px';document.body.appendChild(e);
  const a=Math.random()*6.283,d=60+Math.random()*120,s=.6+Math.random()*1.1;
  e.animate([{transform:'translate3d(0,0,0) scale(.3)',opacity:1},{transform:`translate3d(${Math.cos(a)*d}px,${Math.sin(a)*d-50}px,0) scale(${s}) rotate(${Math.random()*90-45}deg)`,opacity:0}],{duration:650+Math.random()*350,easing:'cubic-bezier(.15,.8,.3,1)'}).onfinish=()=>e.remove()}}

/* sound toggle */
const SOUND_ON='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>';
const SOUND_OFF='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="m22 9-6 6M16 9l6 6"/></svg>';
const drawSound=()=>{const m=!!window.SFX?.muted;for(const id of['soundBtn','stSound']){$(id).innerHTML=m?SOUND_OFF:SOUND_ON;$(id).setAttribute('aria-label',m?'Sound off':'Sound on')}};
const toggleSound=()=>{if(window.SFX){SFX.setMuted(!SFX.muted);drawSound();if(!SFX.muted)sfx('chime')}};
$('soundBtn').onclick=toggleSound;$('stSound').onclick=toggleSound;
document.addEventListener('click',e=>{const b=e.target.closest('button');if(b&&!b.dataset.quiet)sfx('tap')},true);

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
 const out={F:s.F,W:s.W,H:s.H};fpCache.set(seed,out);return out;
}
function fpPrefetch(seed){ // one pass per task: the UI stays responsive while the user is still reaching for the paper
 if(fpCache.has(seed)||fpPending.has(seed))return;
 const s=fpInit(seed);fpPending.set(seed,s);
 const run=()=>{if(fpPending.get(seed)!==s)return;if(s.it<9){fpStep(s);setTimeout(run,0)}};setTimeout(run,0);
}
function genPrint(rgb,dpr,seed){
 const W=100,H=128,w=Math.round(W*dpr),h=Math.round(H*dpr),c=document.createElement('canvas');c.width=w;c.height=h;
 const x=c.getContext('2d'),im=x.createImageData(w,h),d=im.data,R=rng(seed^0x9e3779b9),fp=fpField(seed),FW=fp.W,FH=fp.H,F=fp.F;
 const press=.85+R()*.15,tiltX=(R()-.5)*.3;
 for(let py=0;py<h;py++){const v=(py/h-.5)*2;
  for(let px=0;px<w;px++){const u=(px/w-.5)*2,e=u*u+v*v*(v>0?1.1:1);if(e>1)continue;
   const fx=(px/w)*(FW-1),fy=(py/h)*(FH-1),x0=fx|0,y0=fy|0,x1=Math.min(FW-1,x0+1),y1=Math.min(FH-1,y0+1),ax=fx-x0,ay=fy-y0;
   const val=(F[y0*FW+x0]*(1-ax)+F[y0*FW+x1]*ax)*(1-ay)+(F[y1*FW+x0]*(1-ax)+F[y1*FW+x1]*ax)*ay;
   let ink=Math.min(1,Math.max(0,(val+.15)*2.2));if(!ink)continue;
   if(R()<.025)ink*=.25;
   const edge=Math.min(1,(1-e)*2.6)*press*(1-.18*Math.max(0,u*tiltX))*(.8+.2*R())*(v>.6?1-(v-.6)*1.6:1);
   const i=(py*w+px)*4;d[i]=rgb[0];d[i+1]=rgb[1];d[i+2]=rgb[2];d[i+3]=Math.max(0,ink*edge*225)}}
 x.putImageData(im,0,0);return{c,w:W,h:H};
}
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
const markCache=new Map();
function markImage(k,m){
 if(!m)return'';const key=k+JSON.stringify(m);if(markCache.has(key))return markCache.get(key);
 const dpr=2,P=genPrint(INK[k],dpr,m.p),S=genSeal(m.t||sealName(k),INK[k],dpr,m.s);
 const items=[{...P,x:0,y:0},{...S,x:m.dx,y:m.dy}];
 let a=1e9,b=1e9,c=-1e9,d=-1e9;for(const it of items){a=Math.min(a,it.x-it.w/2);b=Math.min(b,it.y-it.h/2);c=Math.max(c,it.x+it.w/2);d=Math.max(d,it.y+it.h/2)}
 const w=c-a,h=d-b,kk=Math.min(2,600/w,220/h),o=document.createElement('canvas');o.width=Math.round(w*kk);o.height=Math.round(h*kk);
 const ox=o.getContext('2d');ox.scale(kk,kk);for(const it of items)ox.drawImage(it.c,it.x-it.w/2-a,it.y-it.h/2-b,it.w,it.h);
 const url=o.toDataURL('image/png');markCache.set(key,url);return url;
}
const U=k=>k.toUpperCase();
const markOf=(p,k)=>p['sig'+U(k)]||(p['m'+U(k)]?markImage(k,p['m'+U(k)]):'');
const hasMark=(p,k)=>!!(p['sig'+U(k)]||p['m'+U(k)]);
const sealed=p=>hasMark(p,'a')&&hasMark(p,'b');

/* stamping pad */
const MSG={ink:'1 · Tap the ink pad with your thumb',print:'2 · Press your thumb on the paper',seal:'3 · Tap beside it to stamp your seal',done:'Sealed with love ♥'};
function makePad(K){
 const k=K.toLowerCase(),canvas=$('c'+K),wrap=$('wrap'+K),inkBtn=$('ink'+K),x=canvas.getContext('2d');
 let items=[],phase='ink',dpr=1,busy=false,nextSeed=0;
 const setPhase=p=>{phase=p;wrap.dataset.p=p;$('ph'+K).textContent=MSG[p]};
 const regen=it=>it.kind==='p'?{...genPrint(INK[k],dpr,it.seed),kind:'p',seed:it.seed,x:it.x,y:it.y}:{...genSeal(sealName(k),INK[k],dpr,it.seed),kind:'s',seed:it.seed,x:it.x,y:it.y};
 const size=()=>{const r=canvas.getBoundingClientRect();if(!r.width)return;const nd=Math.min(devicePixelRatio||1,2),chg=nd!==dpr;dpr=nd;canvas.width=Math.round(r.width*dpr);canvas.height=Math.round(r.height*dpr);if(chg)items=items.map(regen);draw()};
 function draw(extra){x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,canvas.width,canvas.height);x.setTransform(dpr,0,0,dpr,0,0);x.globalAlpha=1;for(const it of items)x.drawImage(it.c,it.x-it.w/2,it.y-it.h/2,it.w,it.h);if(extra)extra()}
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 inkBtn.dataset.quiet=1;
 inkBtn.addEventListener('click',()=>{if(busy)return;sfx('ink');if(!nextSeed){nextSeed=newSeed();fpPrefetch(nextSeed)}inkBtn.classList.remove('inked');void inkBtn.offsetWidth;inkBtn.classList.add('inked');if(phase==='ink'||phase==='print')setPhase('print')});
 canvas.addEventListener('pointerdown',e=>{
  e.preventDefault();if(busy)return;
  const r=canvas.getBoundingClientRect(),px=e.clientX-r.left,py=e.clientY-r.top;
  if(phase==='ink'){inkBtn.animate?.([{transform:'rotate(-7deg)'},{transform:'rotate(7deg)'},{transform:'none'}],{duration:320});return}
  if(phase==='print'){
   const seed=nextSeed||newSeed();nextSeed=0;const it={...genPrint(INK[k],dpr,seed),kind:'p',seed};it.x=clamp(px,it.w/2+4,r.width-it.w/2-4);it.y=clamp(py,it.h/2+4,r.height-it.h/2-4);
   busy=true;sfx('press');const t0=performance.now(),D=reduce?1:340,max=Math.hypot(it.w,it.h)/2;
   const step=now=>{const t=Math.max(0,Math.min(1,(now-t0)/D)),q=1-(1-t)**3;
    draw(()=>{x.save();x.beginPath();x.arc(it.x,it.y,max*q,0,7);x.clip();x.globalAlpha=.4+.6*q;x.drawImage(it.c,it.x-it.w/2,it.y-it.h/2,it.w,it.h);x.restore()});
    if(t<1)requestAnimationFrame(step);else{items.push(it);draw();busy=false;setPhase('seal')}};
   requestAnimationFrame(step);return}
  if(phase==='seal'){
   const seed=newSeed(),it={...genSeal(sealName(k),INK[k],dpr,seed),kind:'s',seed};it.x=clamp(px,it.w/2+2,r.width-it.w/2-2);it.y=clamp(py,it.h/2+2,r.height-it.h/2-2);
   busy=true;const fx=document.createElement('canvas');fx.className='stampfx';fx.width=it.c.width;fx.height=it.c.height;fx.getContext('2d').drawImage(it.c,0,0);
   fx.style.left=it.x-it.w/2+'px';fx.style.top=it.y-it.h/2+'px';wrap.appendChild(fx);
   const fin=()=>{fx.remove();items.push(it);draw();busy=false;setPhase('done');sfx('stamp');
    wrap.animate?.([{transform:'translateY(3px) scale(.995)'},{transform:'translateY(-1px)'},{transform:'none'}],{duration:220});
    const wr=wrap.getBoundingClientRect();burst(wr.left+it.x,wr.top+it.y,12)};
   if(reduce||!fx.animate){fin();return}
   fx.animate([{transform:'scale(2.4) rotate(-14deg)',opacity:0},{transform:'scale(1.15) rotate(2deg)',opacity:.85,offset:.7},{transform:'scale(.94)',opacity:1,offset:.85},{transform:'scale(1)',opacity:1}],{duration:290,easing:'cubic-bezier(.5,0,.75,0)'}).onfinish=fin}
 });
 canvas.addEventListener('touchstart',e=>e.preventDefault(),{passive:false});
 new ResizeObserver(size).observe(canvas);
 return{size,reset(){items=[];busy=false;nextSeed=0;setPhase('ink');draw()},has:()=>phase==='done',
  recipe(){const P=items.find(i=>i.kind==='p'),S=items.find(i=>i.kind==='s');return{p:P.seed,s:S.seed,dx:Math.round(S.x-P.x),dy:Math.round(S.y-P.y),t:sealName(k)}}};
}
const pads={A:makePad('A'),B:makePad('B')};
document.querySelectorAll('[data-redo]').forEach(b=>b.onclick=()=>pads[b.dataset.redo].reset());

/* the agreement letter */
const fmt=t=>new Date(t).toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'});
const whoLabel=(w,N)=>w==='a'?`${N.a} promises`:w==='b'?`${N.b} promises`:'We both promise';
function letterEl(p,N=state.names){
 const el=document.createElement('div');el.className='ltr';
 const mk=k=>{const src=markOf(p,k);return`<div class="lmark">${src?`<img src="${esc(src)}" alt="Seal of ${esc(N[k])}">`:`<div class="blank">awaiting seal</div>`}<span>${esc(N[k])}</span></div>`};
 el.innerHTML=`<div class="lh">Our Promise</div><div class="lorn">♥</div><div class="lwho">${esc(whoLabel(p.who,N))}</div><div class="ltxt">${esc(p.text)}</div>${p.note?`<p class="lnote">${esc(p.note)}</p>`:''}<div class="lmarks">${mk('a')}${mk('b')}</div><div class="ldate">${p.sealedAt?'Sealed '+fmt(p.sealedAt):'Written '+fmt(p.created)}</div>`;
 return el;
}

/* home */
const localDay=(d=new Date())=>Math.floor(new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime()/864e5);
let filter='all',fresh=null;
function renderHead(){
 $('nA').textContent=state.names.a;$('nB').textContent=state.names.b;
 let d='';if(state.since){const [y,m,dd]=state.since.split('-').map(Number);const n=localDay()-localDay(new Date(y,m-1,dd));if(n>=0)d=`<b>${n}</b> days together`}
 $('days').innerHTML=d;
 const L=state.list;
 
 const me=state.me||'a',W=L.filter(p=>!hasMark(p,me)&&hasMark(p,other(me))).length,S=L.filter(p=>sealed(p)&&!p.kept);
 $('today').innerHTML=(W?`<button type="button" class="banner" id="waitBtn"><span class="ico">💌</span>${W} promise${W>1?'s are':' is'} waiting for your seal</button>`:'')+(S.length?`<div class="reminder"><small>Today's reminder</small><p>${esc(S[localDay()%S.length].text)}</p></div>`:'');
}
function render(){
 renderHead();
 const L=state.list,me=state.me||'a';
 const shown=L.slice().sort((a,b)=>(b.sealedAt||b.created)-(a.sealedAt||a.created));
 if(!shown.length){$('list').innerHTML=L.length?'<div class="empty">Nothing here right now.</div>':'<div class="empty"><div style="font-size:42px">💌</div><h3>Your promise book is empty</h3><p>Write your first promise together, press your thumbprints and seal it in an envelope.</p></div>';return}
 $('list').innerHTML=shown.map(p=>{
  const cls=`item${p.id===fresh?' pop':''}`;
  if(sealed(p))return`<button type="button" class="${cls}" data-open="${esc(p.id)}"><div class="sealedCard"><div class="thumb" data-thumb="1"></div><div class="sc-meta"><small>${esc(whoLabel(p.who,state.names))}</small><p>${esc(p.text)}</p><div class="chips"><span class="chip">Sealed ${new Date(p.sealedAt||p.created).toLocaleDateString(undefined,{day:'numeric',month:'short'})}</span>${p.kept?'<span class="chip kept">✓ Kept</span>':''}</div></div></div></button>`;
  const slot=k=>{const src=markOf(p,k);return src?`<div class="slot"><img src="${esc(src)}" alt=""></div>`:`<div class="slot${k===me?' me':''}">${k===me?'Tap to seal ♥':'Waiting for '+esc(state.names[k])}</div>`};
  return`<button type="button" class="${cls}" data-edit="${esc(p.id)}"><div class="draftCard"><small>${esc(whoLabel(p.who,state.names))} · unsealed</small><p>${esc(p.text)}</p><div class="slots">${slot('a')}${slot('b')}</div></div></button>`}).join('');
 document.querySelectorAll('[data-thumb]').forEach(h=>{try{h.appendChild(window.Envelope?.thumb?Envelope.thumb({monogram:monogram()}):Object.assign(document.createElement('div'),{className:'fallbackEnv',textContent:'💌'}))}catch(e){}});
 fresh=null;
}

/* ---------- overlay manager ----------
 * One stack for every sheet and the full-screen stage. Whatever opens last is on top (z-index = 30 + 10*depth),
 * the dimming veil always sits right under the top sheet, scroll lock = "stack not empty", and one history
 * sentinel lets the browser/iOS back gesture close the top overlay instead of leaving the app. */
const stack=[];let sentinel=false,suppressPop=0;
const isStage=el=>el.id==='stage';
function layout(){
 stack.forEach((el,i)=>{el.style.zIndex=30+i*10});
 const top=stack[stack.length-1],veil=$('veil');
 if(top&&!isStage(top)){veil.style.zIndex=30+(stack.length-1)*10-1;veil.classList.add('open')}else veil.classList.remove('open');
 document.documentElement.classList.toggle('lock',stack.length>0);
 document.body.classList.toggle('ovl',stack.length>0);
}
function openOverlay(el){
 if(stack.includes(el))return false;
 stack.push(el);el.classList.add(isStage(el)?'on':'open');layout();
 if(!sentinel){try{history.pushState({mp:1},'');sentinel=true}catch(e){}}
 return true;
}
function closeOverlay(el){
 const i=stack.indexOf(el);if(i<0)return false;
 stack.splice(i,1);el.classList.remove('on','open');layout();
 try{document.activeElement?.blur?.()}catch(e){}
 return true;
}
const closeTop=()=>{const t=stack[stack.length-1];return t?(t.id==='ed'?(closeOverlay(t)):closeOverlay(t)):false};
const closeAll=()=>{while(stack.length)closeOverlay(stack[stack.length-1])};
addEventListener('popstate',()=>{ // back gesture / hardware back: one overlay per press
 sentinel=false;if(!stack.length)return;
 const t=stack[stack.length-1];t.id==='stage'?closeStage():closeOverlay(t);
 if(stack.length){try{history.pushState({mp:1},'');sentinel=true}catch(e){}}
});
const show=el=>openOverlay(el),hide=()=>{const t=[...stack].reverse().find(e=>!isStage(e));if(t)closeOverlay(t)};
$('veil').onclick=()=>{const t=stack[stack.length-1];if(t&&!isStage(t)&&t.id!=='ed')closeOverlay(t)}; // the editor only closes with its ✕, so a stray tap never loses a draft
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{const sh=b.closest('.sheet');closeOverlay(sh)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&stack.length){const t=stack[stack.length-1];isStage(t)?closeStage():closeOverlay(t)}});
/* keyboard: keep the open sheet above the iOS keyboard and the field in view */
if(window.visualViewport){const vv=visualViewport,fit=()=>{const kb=Math.max(0,innerHeight-vv.height-vv.offsetTop);document.documentElement.style.setProperty('--kb',kb+'px');document.documentElement.style.setProperty('--vh',vv.height+'px')};vv.addEventListener('resize',fit);vv.addEventListener('scroll',fit);fit()}
document.addEventListener('focusin',e=>{if(e.target.matches?.('.sheet input,.sheet textarea'))setTimeout(()=>e.target.scrollIntoView?.({block:'center',behavior:'smooth'}),320)});

/* editor */
let draft=null,step=1,onlyMine=false,fromLetter=false;
function go(n){
 step=n;const N=state.names;
 document.querySelectorAll('#ed .step').forEach(s=>s.classList.toggle('on',+s.dataset.s===n));
 [...$('dots').children].forEach((d,i)=>{d.classList.toggle('on',i===n-1);d.style.display=onlyMine&&i!==n-1?'none':''});
 $('edBack').style.visibility=n>1&&!fromLetter?'visible':'hidden';
 $('edTitle').textContent=n===1?(draft.isNew?'A new promise':'Edit promise'):`${n===2?N.a:N.b} seals`;
 $('edHint').textContent=n===1?'Next, each of you presses a thumbprint and stamps a seal.':n===2?'Ink your thumb, press the paper, then stamp.':'When both seals are on, it goes into an envelope.';
 $('s3Send').textContent=`Send to ${N.b.split(' ').pop()} 💌`;
 $('s3Send').style.display=onlyMine?'none':'';
 $('s2Next').textContent=onlyMine?(hasMark(draft,'b')?'Seal forever ♥':'Seal & send 💌'):hasMark(draft,'b')?'Seal forever ♥':'Next ♥';
 $('s3Next').textContent=onlyMine&&!hasMark(draft,'a')?'Seal & send 💌':'Seal forever ♥';
 if(n>1){const K=n===2?'A':'B';$('q'+n).textContent='“'+draft.text+'”';pads[K].reset();requestAnimationFrame(()=>pads[K].size())}
}
function setWho(w){draft.who=w;[...$('whoSeg').children].forEach(b=>b.setAttribute('aria-pressed',b.dataset.w===w))}
function openEditor(p,opts={}){
 const N=state.names;onlyMine=!!opts.onlyMine;fromLetter=!!opts.fromLetter;
 draft=p?{...p}:{id:'p'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),created:Date.now(),kept:false,who:'both',text:'',note:'',isNew:true};
 $('whoSeg').innerHTML=[['both','Both of us'],['a',N.a],['b',N.b]].map(([v,t])=>`<button type="button" data-w="${v}">${esc(t)}</button>`).join('');
 setWho(draft.who||'both');$('ptext').value=draft.text;$('pnote').value=draft.note||'';
 show($('ed'));
 if(opts.side)go(opts.side==='a'?2:3);
 else go(p&&p.text?(!hasMark(p,'a')?2:!hasMark(p,'b')?3:1):1);
}
$('whoSeg').onclick=e=>{const b=e.target.closest('button');if(b)setWho(b.dataset.w)};
function readStep1(){const t=$('ptext').value.trim();if(!t){$('ptext').focus();$('ptext').animate?.([{transform:'translateX(-6px)'},{transform:'translateX(6px)'},{transform:'none'}],{duration:240});return false}draft.text=t;draft.note=$('pnote').value.trim();return true}
function upsert(d){
 d={...d};delete d.isNew;const was=state.list.find(q=>q.id===d.id);
 const nowSealed=sealed(d)&&!(was&&sealed(was));if(nowSealed&&!d.sealedAt)d.sealedAt=Date.now();
 if(was)Object.assign(was,d);else state.list.push(d);save();fresh=d.id;return{p:was||d,nowSealed};
}
function finish(after){
 const {p,nowSealed}=upsert(draft);closeOverlay($('ed'));render();
 if(nowSealed)ceremony(p,{notify:fromLetter});else if(after==='send')sendForSeal(p);
}
$('edClose').onclick=()=>closeOverlay($('ed'));
$('edBack').onclick=()=>go(step===3&&!hasMark(draft,'a')?2:1);
$('s1Save').onclick=()=>{if(readStep1())finish()};
$('s1Next').onclick=()=>{if(readStep1())go(!hasMark(draft,'a')?2:!hasMark(draft,'b')?3:2)};
$('s2Later').onclick=()=>finish();
const nudge=el=>el.animate?.([{transform:'scale(1.02)'},{transform:'none'}],{duration:220});
$('s2Next').onclick=()=>{if(!pads.A.has())return nudge($('wrapA'));draft.mA=pads.A.recipe();delete draft.sigA;
 if(hasMark(draft,'b'))finish();else if(onlyMine)finish('send');else go(3)};
$('s3Next').onclick=()=>{if(!pads.B.has())return nudge($('wrapB'));draft.mB=pads.B.recipe();delete draft.sigB;
 if(hasMark(draft,'a'))finish();else if(onlyMine)finish('send');else go(2)};
$('s3Send').onclick=()=>finish('send');
$('ed').addEventListener('submit',e=>e.preventDefault());
$('addBtn').onclick=()=>{if(!stack.length)openEditor(null)};

/* list actions */
$('list').addEventListener('click',e=>{
 if(stack.length)return;
 const b=e.target.closest('[data-open],[data-edit]');if(!b)return;
 const p=state.list.find(q=>q.id===(b.dataset.open||b.dataset.edit));if(!p)return;
 if(b.dataset.open)viewSealed(p);else openEditor(p);
});
$('today').addEventListener('click',e=>{if(!e.target.closest('#waitBtn'))return;const me=state.me||'a',p=state.list.find(q=>!hasMark(q,me)&&hasMark(q,other(me)));if(p)openEditor(p)});
let delId=null;
function askTearUp(p){ // opens on top of the stage: the overlay manager stacks it above
 delId=p.id;$('dlText').textContent='“'+p.text+'”';$('dlHint').textContent='This removes it for good.';show($('dl'));
}
$('dlYes').onclick=()=>{if(!delId)return;const id=delId;delId=null;state.list=state.list.filter(p=>p.id!==id);save();closeOverlay($('dl'));closeStage();toast('Promise torn up')};

/* share links: the whole letter travels inside the link (thumbprints/seals are rebuilt from tiny seeds) */
const b64u={
 enc:s=>{const u=new TextEncoder().encode(s);let b='';for(const c of u)b+=String.fromCharCode(c);return btoa(b).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')},
 dec:s=>{const b=atob(s.replace(/-/g,'+').replace(/_/g,'/'));return new TextDecoder().decode(Uint8Array.from(b,c=>c.charCodeAt(0)))}};
const pack=(p,from)=>({v:1,id:p.id,t:p.text,n:p.note||'',w:p.who,c:p.created,z:p.sealedAt||0,f:from,na:state.names.a,nb:state.names.b,sa:sealName('a'),sb:sealName('b'),A:p.mA||0,B:p.mB||0});
const unpack=o=>({p:{id:o.id,text:o.t,note:o.n,who:o.w,created:o.c,sealedAt:o.z||undefined,kept:false,mA:o.A||undefined,mB:o.B||undefined},from:o.f,names:{a:o.na,b:o.nb},seals:{a:o.sa,b:o.sb}});
const base=()=>location.origin+location.pathname;
const linkFor=p=>base()+'#letter='+b64u.enc(JSON.stringify(pack(p,state.me||'a')));
async function shareLetter(p,why){
 const me=state.me||'a',to=state.names[other(me)],url=linkFor(p);
 const text=why==='sign'?`💌 ${state.names[me]} sent you a promise to seal`:`💌 A sealed promise for you, ${to}`;
 try{if(navigator.share){await navigator.share({title:'A promise for you 💌',text,url});return}}catch(e){if(e&&e.name==='AbortError')return}
 try{await navigator.clipboard.writeText(text+'\n'+url);toast('Link copied. Paste it to '+to)}catch(e){prompt('Copy this link',url)}
}

/* ---------- push: relay client ---------- */
const hasRelay=()=>!!(state.push?.relay?.url&&state.push?.relay?.key);
const paired=()=>!!(state.push?.partnerSub&&hasRelay());
const standalone=()=>navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
const pushSupported=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
const parseRelay=v=>{v=(v||'').trim();let m=/^(https:\/\/\S+?)\/?[\s|#]+(\S{8,})$/.exec(v);if(m)return{url:m[1],key:m[2]};m=/^(\S{8,})$/.exec(v);return m&&!/^https?:/.test(v)?{url:RELAY_URL,key:m[1]}:null};
async function pushTo(sub,msg){ // resolves {ok,status,gone}
 if(!sub||!hasRelay())return{ok:false,status:0};
 try{const r=await fetch(state.push.relay.url+'/send',{method:'POST',headers:{'content-type':'application/json','x-app-key':state.push.relay.key},body:JSON.stringify({subscription:sub,...msg})});
  const j=await r.json().catch(()=>({}));return{ok:r.ok&&j.ok!==false,status:r.status,gone:!!j.gone}}catch(e){return{ok:false,status:0}}
}
const notifyPartner=(title,body,url,tag)=>pushTo(state.push?.partnerSub,{title,body,url,tag});
const pairPayload=reply=>({w:state.me||'a',s:state.push.mySub,r:state.push.relay||undefined,b:reply?1:undefined}); // b: this is the reply, nobody needs to answer it
const pairLink=reply=>base()+'#pair='+b64u.enc(JSON.stringify(pairPayload(reply)));
function pushStatus(){
 const P=state.push||{},el=$('pushState');if(!el)return;
 let t;
 if(!pushSupported()||!(standalone()||P.mySub))t=(/iPhone|iPad/.test(navigator.userAgent)&&!standalone())?'Add this app to your Home Screen first (Share ▸ Add to Home Screen), then open it from there to turn on notifications.':'Notifications are not supported here. They need the Home Screen app on iOS 16.4 or newer.';
 else if(typeof Notification!=='undefined'&&Notification.permission==='denied')t='Notifications are blocked. Allow them in iPhone Settings ▸ Notifications ▸ My promises.';
 else if(!P.mySub)t='Notifications are off on this phone.';
 else t='Notifications are on ✓ ';
 if(P.mySub)t+=(P.partnerSub?`<b>Paired with ${esc(state.names[other(state.me||'a')])} ✓</b>`:'Not paired yet: tap “Pair with partner” and send them the link.');
 if(!hasRelay())t+=' <br>Relay not set up: paste the relay code below.';
 el.innerHTML=t;
 $('pushOn').disabled=!pushSupported();$('pairBtn').disabled=!P.mySub;
}
async function enablePush(){
 if(!pushSupported()||!standalone()&&!state.push.mySub){pushStatus();toast('Open the Home Screen app first');return}
 try{
  const perm=await Notification.requestPermission();if(perm!=='granted'){pushStatus();toast('Notifications were not allowed');return}
  const reg=await navigator.serviceWorker.ready;
  const key=Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  let sub=await reg.pushManager.getSubscription();if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  state.push.mySub=sub.toJSON?sub.toJSON():sub;save();toast('Notifications on ♥');
  if(state.push.partnerSub&&!state.push.announced)announceSelf();
 }catch(e){toast('Could not turn on notifications')}
 pushStatus();
}
async function announceSelf(){ // send our subscription back so the partner's phone pairs too
 if(!state.push.mySub||!state.push.partnerSub)return;
 const r=await pushTo(state.push.partnerSub,{title:'💞 Paired',body:`${state.names[state.me||'a']} is connected. Tap to finish pairing.`,url:pairLink(true),tag:'pair'});
 if(r.ok){state.push.announced=true;save()}
}
function applyPair(o,{silent}={}){
 if(!o||!o.s||!o.s.endpoint||!/^https:\/\//.test(o.s.endpoint)||(o.w!=='a'&&o.w!=='b'))return false;
 const P=state.push;P.partnerSub=o.s;P.announced=o.b?true:P.announced&&P.partnerSub?.endpoint===o.s.endpoint;
 state.me=other(o.w);
 const rl=o.r&&o.r.url&&o.r.key?{url:String(o.r.url).replace(/\/$/,''),key:String(o.r.key)}:null;if(rl&&!hasRelay())P.relay=rl;
 save();render();pushStatus();
 if(!silent)toast(`Paired with ${state.names[o.w]} ✓`);
 if(P.mySub&&!P.announced)announceSelf();else if(!P.mySub&&!silent)setTimeout(()=>toast('Now enable notifications in ⚙️'),2500);
 return true;
}
const readPair=str=>{const m=/#pair=([A-Za-z0-9_-]+)/.exec(str||'');if(!m)return null;try{return JSON.parse(b64u.dec(m[1]))}catch(e){return null}};

/* ---------- letters ---------- */
function sendForSeal(p){
 const me=state.me||'a',to=state.names[other(me)],tk=openStage(`Send it to ${to}`,`Your seal is on. ${to} adds hers and it seals forever.`);
 makeEnv(p,'closed');
 const fallback=[[`Send to ${to} 💌`,'gold',()=>shareLetter(p,'sign')],['Later','ghost',closeStage]];
 if(!paired()){actions(fallback);return}
 actions([['Sending…','gold',()=>{}],['Later','ghost',closeStage]]);
 notifyPartner(`💌 ${state.names[me]} sent you a promise to seal`,`“${p.text.slice(0,90)}”`,linkFor(p),'p-'+p.id).then(r=>{
  if(tk!==stageTok)return;
  if(r.ok){$('stH').textContent='Sent ♥';$('stP').textContent=`${to} got a notification and can add her seal.`;actions([['Done','gold',closeStage],['Share link too','ghost',()=>shareLetter(p,'sign')]])}
  else{toast('Could not send a notification. Share the link instead');actions(fallback)}});
}
function readLetter(str){const m=/#letter=([A-Za-z0-9_-]+)/.exec(str||'');if(!m)return null;try{const o=JSON.parse(b64u.dec(m[1]));if(!o||!o.id||typeof o.t!=='string')return null;return unpack(o)}catch(e){return null}}
function mergeLetter(L){
 let p=state.list.find(q=>q.id===L.p.id);
 if(!p){p={...L.p};for(const k of['mA','mB','sealedAt'])if(!p[k])delete p[k];state.list.push(p)}
 else{for(const k of['mA','mB'])if(L.p[k]&&!hasMark(p,k[1].toLowerCase()))p[k]=L.p[k]}
 if(sealed(p)&&!p.sealedAt)p.sealedAt=L.p.sealedAt||Date.now();
 save();return p;
}

/* the stage */
let env=null,stageTok=0;
function openStage(h,pTxt){
 try{env?.destroy()}catch(e){}env=null;
 $('stH').textContent=h;$('stP').textContent=pTxt;$('sact').innerHTML='';$('tapHint').textContent='';$('ehost').innerHTML='';$('ehost').onclick=null;
 openOverlay($('stage'));drawSound();return ++stageTok;
}
function closeStage(){
 stageTok++; // invalidates every pending async step of the previous stage
 try{env?.destroy()}catch(e){}env=null;$('sact').innerHTML='';
 closeOverlay($('dl'));closeOverlay($('stage'));
 if(/#(letter|pair)=/.test(location.hash))history.replaceState(history.state,'',location.pathname+location.search);
 render();
}
$('stBack').onclick=()=>{const t=stack[stack.length-1];if(t&&t.id==='dl')closeOverlay(t);else closeStage()};
const envSfx={flap:()=>sfx('flap'),wax:()=>sfx('wax'),crack:()=>sfx('crack'),chime:()=>sfx('chime')};
/* keep the envelope (and the risen letter) inside the space between the title and the buttons */
let envRO=null;
function fitEnv(){ // proportional and convergent: height scales with width, so one step lands (the ResizeObserver below repeats it while the letter rises)
 const host=$('ehost'),st=host.parentElement;if(!env)return;
 const el=env.el||host.firstElementChild;if(!el)return;
 const avail=st.clientHeight-34,h=el.getBoundingClientRect().height;if(avail<=0||!h)return;
 const w=parseFloat(host.style.width)||100;let n=w*avail/h;
 if(h>avail)n=Math.max(40,Math.floor(n));else if(h<avail*.93&&w<100)n=Math.min(100,Math.ceil(n));else return;
 if(Math.abs(n-w)>=1){host.style.width=n+'%';try{env.relayout?.()}catch(e){}}
}
const stageRO=new ResizeObserver(()=>fitEnv());stageRO.observe(document.querySelector('.estage'));
function watchEnv(){try{envRO?.disconnect()}catch(e){}const el=env&&env.el;if(el&&window.ResizeObserver){envRO=new ResizeObserver(()=>fitEnv());envRO.observe(el)}}
function makeEnv(p,state0,names){
 const letter=letterEl(p,names);
 try{if(window.Envelope?.create){env=Envelope.create($('ehost'),{monogram:monogram(),letter,state:state0,sfx:envSfx,tapToOpen:false});$('ehost').style.width='100%';setTimeout(()=>{fitEnv();watchEnv()},0);return env}}catch(e){}
 $('ehost').appendChild(letter);env={seal:async()=>{},open:async()=>{},destroy(){}};return env;
}
function actions(btns){$('sact').innerHTML='';const duo=btns.length>2;let wrap=null;
 btns.forEach(([label,cls,fn],i)=>{const b=document.createElement('button');b.type='button';b.className=cls;b.textContent=label;b.onclick=fn;
  if(duo&&i>0){if(!wrap){wrap=document.createElement('div');wrap.className='duo';$('sact').appendChild(wrap)}wrap.appendChild(b)}else $('sact').appendChild(b)})}
async function ceremony(p,opts={}){
 const tk=openStage('Sealing your promise','Both seals are on. Into the envelope it goes.');
 makeEnv(p,'open');await wait(reduce?0:450);if(tk!==stageTok)return;
 try{await env.seal()}catch(e){}
 if(tk!==stageTok)return;fitEnv();
 burst(innerWidth/2,innerHeight*.5,26);
 $('stH').textContent='Sealed forever';$('stP').textContent=`${state.names.a} & ${state.names.b} · ${fmt(p.sealedAt||Date.now())}`;
 const to=state.names[other(state.me||'a')];
 actions([[`Send to ${to} 💌`,'gold',()=>shareLetter(p,'sealed')],['Done','ghost',closeStage]]);
 if(opts.notify&&paired())notifyPartner('Sealed forever ♥',`${state.names[state.me||'a']} sealed your promise`,linkFor(p),'p-'+p.id).then(r=>{if(tk===stageTok&&r.ok)toast(`${to} was notified ♥`)});
}
function viewSealed(p){
 const tk=openStage('A sealed promise',`${state.names.a} ♥ ${state.names.b}`);
 makeEnv(p,'closed');$('tapHint').textContent='TAP THE SEAL TO OPEN';
 let opened=false;
 const doOpen=async()=>{if(opened)return;opened=true;$('ehost').onclick=null;$('tapHint').textContent='';try{await env.open()}catch(e){}fitEnv();
  if(tk!==stageTok)return;
  actions([[p.kept?'✓ Kept':'Mark as kept ♥','gold',e=>{p.kept=!p.kept;save();e.target.textContent=p.kept?'✓ Kept':'Mark as kept ♥';if(p.kept){sfx('kept');const r=e.target.getBoundingClientRect();burst(r.left+r.width/2,r.top,16)}}],
   ['Share 💌','ghost',()=>shareLetter(p,'sealed')],['Tear up','ghost',()=>askTearUp(p)]])};
 $('ehost').onclick=doOpen;
 actions([['Open the envelope','gold',doOpen]]);
}
function receive(L){
 if(!L)return;
 if(stack.includes($('stage'))){closeAll()} // a new letter replaces whatever was showing
 const N=L.names;if(!state.list.length){state.names={...DEF,...N};state.seals={...state.seals,...L.seals};save()}
 const from=N[L.from]||'Your love',to=N[other(L.from)]||'you',missing=!hasMark(L.p,'a')?'a':!hasMark(L.p,'b')?'b':'';
 let merged=null;
 if(!missing){merged=mergeLetter(L);render()} // a finished letter is always kept: it is the returning half of a promise
 const tk=openStage(missing?`${to}, a promise awaits your seal`:'Sealed forever ♥',missing?`From ${from}, with love`:`${N.a} & ${N.b}`);
 if(!missing)toast('Saved to your promises ♥');
 makeEnv(merged||L.p,'closed',N);$('tapHint').textContent='TAP THE SEAL TO OPEN';
 let opened=false;
 const doOpen=async()=>{if(opened)return;opened=true;$('ehost').onclick=null;$('tapHint').textContent='';try{await env.open()}catch(e){}fitEnv();
  if(tk!==stageTok)return;
  if(missing)actions([['Add my seal ♥','gold',()=>{const p=mergeLetter(L);state.me=missing;save();closeStage();openEditor(p,{side:missing,onlyMine:true,fromLetter:true})}],['Save to my promises','ghost',()=>{mergeLetter(L);closeStage();toast('Saved to your promises ♥')}]]);
  else actions([['Done','gold',closeStage],['Copy link for my app','ghost',async()=>{try{await navigator.clipboard.writeText(linkFor(merged));toast('Copied. In the app: ⚙️ → Open a letter')}catch(e){prompt('Copy this link',linkFor(merged))}}]])};
 $('ehost').onclick=doOpen;
 actions([['Open the envelope','gold',doOpen]]);
}
/* every way a link can arrive goes through here */
function handleUrl(str){
 const P=readPair(str);if(P){const ok=applyPair(P);if(!ok)toast('That pairing link is not valid');return ok}
 const L=readLetter(str);if(L){receive(L);return true}
 return false;
}
$('letterGo').onclick=()=>{const v=$('letterIn').value;if(!/#(letter|pair)=/.test(v)){toast('That is not a letter link');return}closeOverlay($('st'));$('letterIn').value='';if(!handleUrl(v))toast('That is not a letter link')};
$('pairGo').onclick=()=>{const v=$('pairIn').value;if(!readPair(v)){toast('That is not a pairing link');return}$('pairIn').value='';handleUrl(v)};
$('pushOn').onclick=enablePush;
$('pairBtn').onclick=async()=>{if(!state.push.mySub)return;const url=pairLink();
 try{if(navigator.share){await navigator.share({title:'Pair with me 💞',text:`💞 ${state.names[state.me||'a']} wants to pair notifications`,url});return}}catch(e){if(e&&e.name==='AbortError')return}
 try{await navigator.clipboard.writeText(url);toast('Pairing link copied. Send it to your love')}catch(e){prompt('Copy this link',url)}};
$('relaySave').onclick=()=>{const r=parseRelay($('relayIn').value);if(!r){toast('Relay code looks like: https://… KEY');return}state.push.relay=r;save();pushStatus();toast('Relay saved ♥')};

/* settings */
let meSel='a';
const drawMe=()=>{$('meSeg').innerHTML=[['a',state.names.a],['b',state.names.b]].map(([v,t])=>`<button type="button" data-me="${v}" aria-pressed="${meSel===v}">${esc(t)}</button>`).join('')};
$('meSeg').onclick=e=>{const b=e.target.closest('button');if(b){meSel=b.dataset.me;drawMe()}};
const openSettings=()=>{$('na').value=state.names.a;$('nb').value=state.names.b;$('sa').value=sealName('a');$('sb').value=sealName('b');$('since').value=state.since||'';meSel=state.me||'a';drawMe();$('relayIn').value=hasRelay()?state.push.relay.url+' '+state.push.relay.key:'';pushStatus();show($('st'))};
$('setBtn').onclick=openSettings;$('nA').onclick=openSettings;$('nB').onclick=openSettings;
$('st').addEventListener('submit',e=>{e.preventDefault();state.names={a:$('na').value.trim()||DEF.a,b:$('nb').value.trim()||DEF.b};state.seals={a:$('sa').value.trim().toUpperCase()||'ARAV',b:$('sb').value.trim().toUpperCase()||'JAN'};state.since=$('since').value||'';state.me=meSel;save();closeOverlay($('st'));render();toast('Saved ♥')});
$('bkBtn').onclick=()=>{const b=new Blob([JSON.stringify(state)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(b);const d=new Date();a.download=`my-promises-backup-${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}.json`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),5000);$('bkNote').textContent='Backup created. Save it to iCloud Drive.'};
$('rsIn').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const d=JSON.parse(await f.text());if(!Array.isArray(d.list))throw 0;const ids=new Set(state.list.map(p=>p.id));let n=0;d.list.forEach(p=>{if(p&&p.id&&p.text&&!ids.has(p.id)){state.list.push({kept:false,who:'both',note:'',...p});n++}});save();render();$('bkNote').textContent=`Restored ${n} promise${n===1?'':'s'}.`}catch(_){$('bkNote').textContent='That file is not a My promises backup.'}e.target.value=''};

/* boot */
drawSound();
render();
{const h=location.hash;if(/#(letter|pair)=/.test(h)){history.replaceState(history.state,'',location.pathname+location.search);handleUrl(h)}} // consumed once: a reload never replays it
addEventListener('hashchange',()=>{const h=location.hash;if(/#(letter|pair)=/.test(h)){history.replaceState(history.state,'',location.pathname+location.search);handleUrl(h)}});
/* messages from the service worker: a tapped notification, or a push that arrived while the app is open */
if('serviceWorker' in navigator){
 navigator.serviceWorker.addEventListener('message',e=>{const d=e.data||{};
  const u=String(d.letter||d.url||'');if(!u)return;
  if(d.type==='push'&&stack.length){toast('💌 A new message arrived. Tap the notification');return} // never interrupt someone mid-stamp
  handleUrl(u)});
 navigator.serviceWorker.register('sw.js').catch(()=>{});
}
pushStatus();
window.MP={get state(){return state},set state(v){state=migrate(v)},migrate,pack,unpack,b64u,mergeLetter,readLetter,readPair,handleUrl,receive,markImage,genPrint,genSeal,newSeed,sealed,hasMark,openOverlay,closeOverlay,closeTop,closeAll,stack:()=>stack.map(e=>e.id),linkFor,pairLink,applyPair,pushTo,render,save,openEditor,fitEnv,closeStage};
})();
