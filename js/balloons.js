/* My promises · balloons: floating heart balloons drawn on ONE <canvas>
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules").
 * Uses the core globals $, reduce, sfx, burst, stack, MP.on. Exposes MP.balloons (no new top-level names).
 *  - canvas sized to devicePixelRatio (cap 2), resize-aware
 *  - each colour is pre-rendered once into a sprite; a frame is only drawImage calls (no gradients, no DOM writes)
 *  - one rAF loop, fixed 60 Hz simulation step with an accumulator + interpolation
 *  - the loop stops while the page is hidden or an overlay is open, and when MP.balloons.pause() is called
 *  - fewer balloons on low-power devices or when frames are measured slow
 *  - pop: a tap (pointerdown) on a balloon that is not on a button/card pops it: sfx('pop') + burst() */
'use strict';
(()=>{
 const api={count:0,lowPower:false,list:()=>[],popAt:()=>false,pause(){},resume(){},running:()=>false,frames:0,dpr:1};
 MP.balloons=api;
 const host=$('balloons');
 if(reduce||!host)return;
 let cv,ctx;
 try{cv=document.createElement('canvas');ctx=cv.getContext('2d');}catch(e){}
 if(!ctx)return;
 cv.setAttribute('aria-hidden','true');host.appendChild(cv);

 /* ---------- sprites: one per colour, drawn once ---------- */
 const COLS=[['#ff8fab','#e8456b'],['#ff5c8a','#b3123f'],['#f7c9d4','#e79aac'],['#f7e4c2','#d9a48f'],['#ff7aa2','#d6245e'],['#ffc2d1','#ff6f96']];
 const SW=100,SH=150,SMAX=64;            // sprite viewBox (as the old SVG) and the biggest balloon width in CSS px
 const HEART='M50 92 C20 72 2 54 4 32 C6 12 24 2 38 6 C45 8 49 14 50 18 C51 14 55 8 62 6 C76 2 94 12 96 32 C98 54 80 72 50 92Z';
 let sprites=[],spriteScale=0;
 function makeSprites(dpr){
  const k=SMAX/SW*dpr;if(k===spriteScale)return;spriteScale=k;
  let P;try{P=[new Path2D(HEART),new Path2D('M50 96 C44 110 58 122 50 136 C45 144 52 148 50 150'),new Path2D('M46 92 L54 92 L50 99 Z')]}catch(e){P=null}
  sprites=COLS.map(c=>{
   const s=document.createElement('canvas');s.width=Math.ceil(SW*k)+2;s.height=Math.ceil(SH*k)+2;
   const g=s.getContext('2d');g.setTransform(k,0,0,k,1,1);
   if(P){
    g.strokeStyle='rgba(245,227,195,.55)';g.lineWidth=1.4;g.stroke(P[1]);
    g.fillStyle=c[1];g.fill(P[2]);
    const rg=g.createRadialGradient(35.6,29,0,35.6,29,79); // = the old SVG's objectBoundingBox gradient (cx .35, cy .3, r .85)
    rg.addColorStop(0,'rgba(255,255,255,.9)');rg.addColorStop(.18,c[0]);rg.addColorStop(1,c[1]);
    g.fillStyle=rg;g.fill(P[0]);
   }else{g.fillStyle=c[1];g.beginPath();g.arc(50,46,44,0,7);g.fill()}
   g.save();g.translate(28,26);g.rotate(-35*Math.PI/180);g.scale(1,.6);g.beginPath();g.arc(0,0,10,0,7);g.fillStyle='rgba(255,255,255,.45)';g.fill();g.restore();
   return s});
 }

 /* ---------- size: DPR capped at 2 ---------- */
 let W=0,H=0,dpr=1;
 function resize(){
  W=document.documentElement.clientWidth||innerWidth;H=innerHeight;dpr=Math.min(2,Math.max(1,window.devicePixelRatio||1));
  const pw=Math.round(W*dpr),ph=Math.round(H*dpr);
  if(cv.width!==pw||cv.height!==ph){cv.width=pw;cv.height=ph}
  api.dpr=dpr;makeSprites(dpr);draw(1,true);
 }

 /* ---------- simulation ---------- */
 const R=Math.random;
 const nav=navigator,lowPower=(nav.deviceMemory&&nav.deviceMemory<=2)||(nav.hardwareConcurrency&&nav.hardwareConcurrency<=2)||!!(nav.connection&&nav.connection.saveData);
 let N=Math.max(5,Math.min(7,Math.round((document.documentElement.clientWidth||innerWidth)/56)));
 if(lowPower)N=Math.max(3,N-3);
 api.lowPower=!!lowPower;
 const bs=[];let simT=0;
 function spawn(b,initial){
  b.size=30+R()*34;b.depth=(b.size-30)/34;b.alpha=.45+.45*b.depth;b.col=(R()*COLS.length)|0;
  b.x=R()*Math.max(1,W-b.size);b.y=initial?R()*H:H+20+R()*160;
  b.vy=16+b.depth*22+R()*10;                       // bigger = closer = faster
  b.a1=8+R()*18;b.w1=.4+R()*.6;b.p1=R()*6.3;        // two layered sine waves = organic wander
  b.a2=3+R()*7;b.w2=1.1+R()*1.3;b.p2=R()*6.3;
  b.drift=(R()-.5)*8;b.popped=false;b.popAt=0;b.back=0;
  place(b);b.px=b.dx;b.py=b.dy;b.pr=b.rot;
 }
 function place(b){ // derived draw position at simT
  const t=simT,sx=b.a1*Math.sin(b.w1*t+b.p1)+b.a2*Math.sin(b.w2*t+b.p2),vx=b.a1*b.w1*Math.cos(b.w1*t+b.p1)+b.a2*b.w2*Math.cos(b.w2*t+b.p2);
  b.dx=b.x+sx;b.dy=b.y;b.rot=Math.max(-14,Math.min(14,vx*.35))*Math.PI/180;
 }
 const STEP=1/60,POP=.14;
 function step(){
  simT+=STEP;
  for(const b of bs){
   b.px=b.dx;b.py=b.dy;b.pr=b.rot;
   if(b.popped){if(b.back&&simT>=b.back)spawn(b,false);continue}
   b.y-=b.vy*STEP;b.x+=b.drift*STEP;place(b);
   if(b.y<-b.size*1.8||b.x<-b.size*2||b.x>W+b.size)spawn(b,false);
  }
 }

 /* ---------- drawing ---------- */
 let dirty=[]; // device-px rects drawn last frame: only those are cleared (less fill than clearing the whole screen)
 function draw(a,full){
  if(!W)return;
  ctx.setTransform(1,0,0,1,0,0);
  if(full)ctx.clearRect(0,0,cv.width,cv.height);else for(const d of dirty)ctx.clearRect(d[0],d[1],d[2],d[2]);
  dirty=[];
  for(const b of bs){
   let sc=1,al=b.alpha;
   if(b.popped){const p=(simT-b.popAt)/POP;if(p>=1)continue;sc=1+.45*p;al*=1-p}
   const x=b.px+(b.dx-b.px)*a,y=b.py+(b.dy-b.py)*a,r=b.pr+(b.rot-b.pr)*a,k=b.size/SW,sp=sprites[b.col];
   // the old SVG balloon rotated around its box centre (50,75 in sprite units)
   const cx=(x+b.size/2)*dpr,cy=(y+b.size*.75)*dpr,cs=Math.cos(r)*sc*k*dpr,sn=Math.sin(r)*sc*k*dpr;
   const rad=Math.ceil(91*sc*k*dpr)+2; // half-diagonal of the 100×150 sprite, any rotation
   if(cx+rad<0||cy+rad<0||cx-rad>cv.width||cy-rad>cv.height)continue;
   ctx.globalAlpha=al;
   ctx.setTransform(cs,sn,-sn,cs,cx,cy);
   ctx.drawImage(sp,-50-1/spriteScale,-75-1/spriteScale,sp.width/spriteScale,sp.height/spriteScale);
   dirty.push([Math.floor(cx-rad),Math.floor(cy-rad),rad*2]);
  }
  ctx.globalAlpha=1;ctx.setTransform(1,0,0,1,0,0);api.frames++;
 }

 /* ---------- loop: fixed step, paused when hidden / overlay open / paused by hand ---------- */
 let raf=0,last=0,acc=0,manual=false,slow=0,seen=0;
 const blocked=()=>manual||document.hidden||(typeof stack!=='undefined'&&stack.length>0);
 function frame(now){
  raf=0;if(blocked())return;
  let dt=(now-last)/1000;last=now;if(dt>.1)dt=.1;if(dt<0)dt=0;
  // adaptive: if frames are consistently slow (< ~45 fps), drop balloons down to 3
  seen++;if(dt>.022)slow++;
  if(seen>=120){if(slow>seen*.5&&bs.length>3)bs.pop();slow=seen=0}
  acc+=dt;let n=0;while(acc>=STEP&&n<6){step();acc-=STEP;n++}if(n===6)acc=0;
  draw(acc/STEP);
  raf=requestAnimationFrame(frame);
 }
 function start(){if(raf||blocked())return;last=performance.now();raf=requestAnimationFrame(frame)}
 function stop(){if(raf){cancelAnimationFrame(raf);raf=0}}

 /* ---------- pop ---------- */
 function hit(b,x,y){ // point → sprite units (undo the rotation about the box centre), then test the heart as two circles + a triangle
  const k=b.size/SW,cx=b.dx+b.size/2,cy=b.dy+b.size*.75,c=Math.cos(-b.rot),s=Math.sin(-b.rot);
  const lx=((x-cx)*c-(y-cy)*s)/k+50,ly=((x-cx)*s+(y-cy)*c)/k+75;
  const pad=Math.max(4,10/k); // at least ~10 CSS px of forgiveness for a finger
  const d1=Math.hypot(lx-30,ly-30),d2=Math.hypot(lx-70,ly-30);
  if(d1<28+pad||d2<28+pad)return true;
  return ly>=30&&ly<=92+pad&&Math.abs(lx-50)<=(92-ly)*.75+pad;
 }
 function pop(b){
  if(b.popped)return false;b.popped=true;b.popAt=simT;b.back=simT+1.2+R()*2.6;
  sfx('pop'); // first, inside the gesture, so iOS lets the sound play
  burst(b.dx+b.size/2,b.dy+b.size*.4,10,true);
  start();if(!raf){b.popAt=simT-POP;draw(1)} // loop paused: no pop animation, just remove it
  return true;
 }
 function popAt(x,y){for(let i=bs.length-1;i>=0;i--){const b=bs[i];if(!b.popped&&hit(b,x,y))return pop(b)}return false}
 const NOPOP='button,a,input,textarea,select,label,summary,[role=button],[role=link],[contenteditable],[tabindex],[data-nopop],.item,.stat,.reminder,.banner,.sheet,#stage,#splash,.fab';
 document.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.button>0||(typeof stack!=='undefined'&&stack.length))return; // an overlay covers the balloons
  const t=e.target;if(t&&t.closest&&t.closest(NOPOP))return;
  popAt(e.clientX,e.clientY);
 },{passive:true});

 /* ---------- wiring ---------- */
 resize();
 for(let i=0;i<N;i++){const b={};spawn(b,true);bs.push(b)}
 draw(1);
 let rz=0;addEventListener('resize',()=>{if(!rz)rz=requestAnimationFrame(()=>{rz=0;resize()})});
 document.addEventListener('visibilitychange',()=>{document.hidden?stop():start()});
 MP.on('overlay:open',()=>stop());
 MP.on('overlay:close',()=>start());

 Object.defineProperty(api,'count',{get:()=>bs.length,configurable:true});
 api.list=()=>bs.map(b=>({x:b.dx,y:b.dy,size:b.size,cx:b.dx+b.size/2,cy:b.dy+b.size*.4,popped:b.popped,color:b.col}));
 api.popAt=popAt;
 api.pause=()=>{manual=true;stop()};
 api.resume=()=>{manual=false;start()};
 api.running=()=>!!raf;
 api.canvas=cv;
 start();
})();
