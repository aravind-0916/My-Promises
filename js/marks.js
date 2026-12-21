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

