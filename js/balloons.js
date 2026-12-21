/* My promises · balloons: floating heart balloons
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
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

