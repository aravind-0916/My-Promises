/* My promises · motion: spring physics, drag-to-dismiss for every bottom sheet, swipe-down on the stage,
 * and the tap sound on pointerdown. Classic script sharing the page's global scope (see ARCHITECTURE.md "Module contract").
 * No new top-level names: everything lives in the IIFE below and is exposed as MP.motion.*.
 * Uses the core globals $, reduce, sfx, stack, closeOverlay, MP.on, MP.T, and closeStage (stage.js, only at run time).
 *
 *  - MP.motion.spring(opts)          rAF-driven damped spring → {stop()}
 *  - MP.motion.springKeyframes(opts) the same spring precomputed for el.animate(): linear() easing where supported,
 *                                    sampled keyframes otherwise. transform/opacity only.
 *  - MP.motion.animate(el, opts)     el.animate(...springKeyframes(opts)) → Animation
 *  - sheets (.sheet, delegated, so sheets created later work too) follow the finger and dismiss/spring back
 *  - #stage swipes down to close
 *  - prefers-reduced-motion: no springs; everything is immediate (the CSS already turns transitions off) */
'use strict';
(()=>{
 const M=MP.motion=MP.motion||{};
 const reduced=()=>{try{return reduce||matchMedia('(prefers-reduced-motion: reduce)').matches}catch(e){return !!reduce}};
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 /* default springs. press release (CSS --spring) is the same curve as SPRING. */
 const SPRING={stiffness:420,damping:30,mass:1};   // a little overshoot: settle-back of sheets/stage, button release
 const SOFT={stiffness:260,damping:30,mass:1};     // gentler, for larger moves
 M.SPRING=SPRING;M.SOFT=SOFT;

 /* ---------- spring physics ----------
  * Damped harmonic oscillator x'' = (-k(x-to) - c·v)/m, integrated with semi-implicit Euler at a fixed 1/240 s step,
  * so the curve is the same whatever the frame rate. velocity is in units per second. */
 const STEP=1/240;
 function makeSim(o){
  const k=o.stiffness??SPRING.stiffness,c=o.damping??SPRING.damping,m=o.mass??SPRING.mass,to=+o.to;
  let x=+o.from,v=+(o.velocity||0);
  const span=Math.abs(to-x)||1,restDelta=o.restDelta??Math.max(span*1e-3,1e-3),restSpeed=o.restSpeed??restDelta*20;
  return{
   step(dt){let n=Math.max(1,Math.round(dt/STEP));const h=dt/n;while(n--){const a=(-k*(x-to)-c*v)/m;v+=a*h;x+=v*h}return x},
   get x(){return x},get v(){return v},
   done(){return Math.abs(x-to)<restDelta&&Math.abs(v)<restSpeed}
  };
 }
 /* MP.motion.spring({from,to,stiffness,damping,mass,velocity,onUpdate(x,v),onDone()}) → {stop()} */
 M.spring=(o={})=>{
  const to=+o.to;let stopped=false,raf=0;
  const finish=()=>{if(stopped)return;stopped=true;try{o.onUpdate?.(to,0)}catch(e){console.error(e)}try{o.onDone?.()}catch(e){console.error(e)}};
  const handle={stop(){stopped=true;cancelAnimationFrame(raf)},get running(){return !stopped}};
  if(reduced()||(o.from===o.to&&!o.velocity)){finish();return handle}
  const s=makeSim(o);let last=performance.now();
  const frame=now=>{if(stopped)return;const dt=clamp((now-last)/1000,0,1/15);last=now;s.step(dt||STEP);
   if(s.done())finish();else{try{o.onUpdate?.(s.x,s.v)}catch(e){console.error(e)}raf=requestAnimationFrame(frame)}};
  raf=requestAnimationFrame(frame);
  return handle;
 };
 /* sample a spring (normalised 0 → 1) at a fixed rate until it settles: the points of a linear() easing */
 function samples(o){
  const span=o.to-o.from,nv=span?(o.velocity||0)/span:0;
  const s=makeSim({...o,from:0,to:1,velocity:nv,restDelta:o.restDelta?o.restDelta/Math.abs(span||1):5e-4});
  const fps=o.fps||60,dt=1/fps,pts=[0];let t=0;
  while(t<4){s.step(dt);t+=dt;pts.push(s.x);if(s.done())break}
  pts[pts.length-1]=1;
  return{pts,duration:Math.round(t*1000)};
 }
 let linearOK=null;
 const supportsLinear=()=>linearOK??(linearOK=!!(window.CSS&&CSS.supports&&CSS.supports('animation-timing-function','linear(0, 0.5, 1)')));
 Object.defineProperty(M,'supportsLinear',{get:supportsLinear});
 const r4=v=>Math.round(v*1e4)/1e4;
 /* the linear() easing string for a spring (normalised progress; overshoot allowed), or null when unsupported */
 M.springEasing=(o={})=>{const {pts,duration}=samples({from:0,to:1,...o});return{easing:supportsLinear()?`linear(${pts.map(r4).join(', ')})`:null,duration}};
 /* MP.motion.springKeyframes({from,to,stiffness,damping,mass,velocity,frame:v=>keyframe})
  *  → {keyframes, options:{duration,easing,fill}, duration, values}
  * frame(v) builds one keyframe from a value (default: translateY in px). Only use transform/opacity in frames. */
 M.springKeyframes=(o={})=>{
  const from=+(o.from??0),to=+(o.to??1),frame=o.frame||(v=>({transform:`translate3d(0,${v}px,0)`}));
  if(reduced()||(from===to&&!o.velocity)){const f=frame(to);return{keyframes:[f,f],options:{duration:0,easing:'linear',fill:o.fill||'none'},duration:0,values:[to]}}
  const {pts,duration}=samples({...o,from,to}),values=pts.map(p=>from+(to-from)*p);
  if(supportsLinear())return{keyframes:[frame(from),frame(to)],options:{duration,easing:`linear(${pts.map(r4).join(', ')})`,fill:o.fill||'none'},duration,values};
  return{keyframes:values.map(frame),options:{duration,easing:'linear',fill:o.fill||'none'},duration,values};
 };
 /* MP.motion.animate(el, springKeyframes options [, extra WAAPI options]) → Animation (or null without WAAPI) */
 M.animate=(el,o={},extra={})=>{const s=M.springKeyframes(o);if(!el?.animate){const f=s.keyframes[s.keyframes.length-1];Object.assign(el.style,f);return null}return el.animate(s.keyframes,{...s.options,...extra})};
 /* rubber band (iOS-like): d px past the edge shows as less, never more than dim */
 const rubber=(d,dim)=>(1-1/(d*.55/Math.max(dim,1)+1))*dim;
 M.rubber=rubber;
 const ty=el=>{try{const t=getComputedStyle(el).transform;return !t||t==='none'?0:new DOMMatrixReadOnly(t).m42}catch(e){return 0}};

 /* ---------- tap sound on pointerdown (no click delay) ----------
  * one sound per press: pointerdown for pointer input, click only for keyboard/programmatic activation (detail 0). */
 const tapBtn=e=>{const b=e.target?.closest?.('button');return b&&!b.dataset.quiet&&!b.disabled?b:null};
 document.addEventListener('pointerdown',e=>{if(!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0))return;if(tapBtn(e))sfx('tap')},true);
 document.addEventListener('click',e=>{if(e.detail===0&&tapBtn(e))sfx('tap')},true);
 /* iOS only applies :active (the press-in state in css/motion.css) when a touch listener exists */
 document.addEventListener('touchstart',()=>{},{passive:true});

 /* ---------- drag to dismiss (sheets) and swipe down (stage) ---------- */
 const SLOP=8;                 // px before a press becomes a drag
 const NODRAG='.paper,canvas,input,textarea,select,[contenteditable]:not([contenteditable=false]),[data-nodrag]';
 const HANDLE='.grab,.shead,[data-drag-handle]';
 const veil=()=>$('veil');
 let g=null;                   // the gesture in progress
 const settling=new Map();     // el → [Animation] while springing back
 const timers=new WeakMap();
 const topOverlay=()=>stack[stack.length-1];
 const isSheet=el=>el?.classList?.contains('sheet');
 const isStageEl=el=>el?.id==='stage';
 /* something between the target and the overlay scrolls sideways (carousels, chips…), or scrolls up/down and is not at its top */
 function scrollBlock(t,root){
  for(let n=t;n&&n!==root&&n.nodeType===1;n=n.parentElement){
   const cs=getComputedStyle(n);
   if(n.scrollWidth>n.clientWidth+1&&/(auto|scroll)/.test(cs.overflowX))return 'x';
   if(n.scrollHeight>n.clientHeight+1&&/(auto|scroll)/.test(cs.overflowY)&&n.scrollTop>0)return 'y';
  }
  return '';
 }
 function stopSettle(el){const a=settling.get(el);if(!a)return null;const y=ty(el),o=+getComputedStyle(el).opacity;a.forEach(x=>{try{x.cancel()}catch(e){}});settling.delete(el);return{y,o}}
 /* the click that some browsers send right after a drag (mouse, or a short touch drag) must not press what was under the finger */
 let swallowFor=null;
 const kill=e=>{if(swallowFor&&swallowFor.contains(e.target)){e.stopPropagation();e.preventDefault()}swallowFor=null;removeEventListener('click',kill,true)};
 function swallowClick(el){swallowFor=el;addEventListener('click',kill,true);setTimeout(()=>{if(swallowFor===el){swallowFor=null;removeEventListener('click',kill,true)}},60)}

 function onDown(e){
  if(g||!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0))return;
  const el=topOverlay(),t=e.target;if(!el||!t||!el.contains(t))return;
  let kind,zone='body';
  if(isSheet(el)){
   if(t.closest(NODRAG))return;
   zone=t.closest(HANDLE)||(e.clientY-el.getBoundingClientRect().top<44)?'handle':'body';
   const sb=scrollBlock(t,el);if(sb==='x'||(zone==='body'&&(sb==='y'||el.scrollTop>0)))return;
   kind='sheet';
  }else if(isStageEl(el)){
   if(el.dataset.mpOut||t.closest('button,a,input,textarea,select,[data-nodrag]')||scrollBlock(t,el))return;
   kind='stage';
  }else return;
  const was=stopSettle(el);
  const base=was?was.y:0;
  if(was){el.style.transition='none';el.style.transform=`translate3d(0,${base}px,0)`;if(kind==='sheet')veil().style.transition='none'}
  const h=Math.max(1,kind==='sheet'?el.getBoundingClientRect().height:innerHeight);
  g={el,kind,zone,id:e.pointerId,x0:e.clientX,y0:e.clientY,base,y:base,h,dy:0,phase:'pending',samples:[[performance.now(),base]]};
 }
 /* pending → drag, or let the browser have it */
 function decide(dx,dy){
  if(g.phase!=='pending')return g.phase==='drag';
  if(Math.hypot(dx,dy)<SLOP)return false;
  if(Math.abs(dx)>Math.abs(dy)||(g.base<=0&&dy<0&&(g.kind==='stage'||g.zone==='body'))){g=null;return false}
  g.phase='drag';
  g.el.style.transition='none';if(g.kind==='sheet')veil().style.transition='none';
  document.documentElement.classList.add('mp-drag');
  return true;
 }
 function paint(){
  const {el,kind,h}=g;let y=g.base+g.dy;
  if(y<0)y=-rubber(-y,kind==='sheet'?h:innerHeight*.5);
  g.y=y;el.style.transform=`translate3d(0,${y}px,0)`;
  if(kind==='sheet')veil().style.opacity=String(clamp(1-y/h,0,1));
  else el.style.opacity=String(clamp(1-y/(h*.8),0,1));
 }
 function onMove(e){
  if(!g||e.pointerId!==g.id)return;
  const dx=e.clientX-g.x0,dy=e.clientY-g.y0;
  if(!decide(dx,dy))return;
  g.dy=dy;paint();
  const now=performance.now();g.samples.push([now,g.y]);while(g.samples.length>2&&now-g.samples[0][0]>100)g.samples.shift();
 }
 /* px/ms over the last ~100 ms; a finger that stopped has no velocity */
 function velocity(G){const s=G.samples,n=performance.now(),a=s[0],b=s[s.length-1];if(!a||a===b||n-b[0]>90)return 0;return (b[1]-a[1])/Math.max(1,b[0]-a[0])}
 function onUp(e){
  if(!g||e.pointerId!==g.id)return;
  const cur=g;g=null;
  if(cur.phase!=='drag')return;
  document.documentElement.classList.remove('mp-drag');swallowClick(cur.el);
  const v=e.type==='pointercancel'?0:velocity(cur),{el,kind,y,h}=cur;
  const thr=kind==='sheet'?Math.min(h*.3,200):Math.min(h*.22,180);
  const out=e.type!=='pointercancel'&&y>0&&(v>.5||(v>-.1&&y+v*160>thr));
  if(kind==='sheet')out?dismissSheet(el,y,v,h):settleBack(el,y,v,h,'sheet');
  else out?dismissStage(el,y,v,h):settleBack(el,y,v,h,'stage');
 }
 /* the sheet leaves from where the finger let go, with the CSS close transition re-timed to the release speed.
  * closeOverlay runs right away, so the stack, the veil and html.lock are updated by the overlay manager as usual. */
 function dismissSheet(el,y,v,h){
  const dur=reduced()?0:Math.round(clamp((h-y)/Math.max(v,1.6),120,MP.T.slow));
  el.style.transition=dur?`transform ${dur}ms cubic-bezier(.2,.75,.35,1),visibility 0s ${dur}ms`:'none';
  el.style.transform='';
  const vl=veil();vl.style.transition=dur?`opacity ${Math.min(dur,MP.T.med)}ms linear`:'none';vl.style.opacity='';
  closeOverlay(el);
  clearTimeout(timers.get(el));
  timers.set(el,setTimeout(()=>{if(!el.classList.contains('open'))el.style.transition='';if(!g)vl.style.transition=''},dur+60));
 }
 function settleBack(el,y,v,h,kind){
  const done=()=>{settling.delete(el);el.style.transform='';el.style.transition='';if(kind==='stage')el.style.opacity='';else{veil().style.opacity='';veil().style.transition=''}};
  if(reduced()||!el.animate){done();return}
  const o={from:y,to:0,velocity:v*1000,...SPRING};
  const a=[M.animate(el,{...o,frame:k=>kind==='stage'?{transform:`translate3d(0,${k}px,0)`,opacity:clamp(1-k/(h*.8),0,1)}:{transform:`translate3d(0,${k}px,0)`}})];
  if(kind==='sheet')a.push(M.animate(veil(),{...o,frame:k=>({opacity:clamp(1-k/h,0,1)})}));
  // the animations run over the final (cleared) inline state, so cancelling or finishing never jumps
  el.style.transform='';if(kind==='stage')el.style.opacity='';else veil().style.opacity='';
  settling.set(el,a);
  a[0].onfinish=()=>{if(settling.get(el)===a){a.forEach(x=>x.cancel());done()}};
 }
 function dismissStage(el,y,v,h){
  const fin=()=>{delete el.dataset.mpOut;el.style.transform='';el.style.opacity='';el.style.transition=''};
  if(reduced()||!el.animate){closeStage();fin();return}
  const end=Math.max(y+40,h*.6),dur=Math.round(clamp((end-y)/Math.max(v,1.4),120,MP.T.slow));
  el.dataset.mpOut='1';
  const a=el.animate([{transform:`translate3d(0,${y}px,0)`,opacity:el.style.opacity||1},{transform:`translate3d(0,${end}px,0)`,opacity:0}],{duration:dur,easing:'cubic-bezier(.2,.75,.35,1)',fill:'forwards'});
  settling.set(el,[a]);
  a.onfinish=()=>{if(settling.get(el)?.[0]!==a)return;settling.delete(el);if(stack.includes(el))closeStage();a.cancel();fin()};
 }
 /* a closed or newly opened overlay ends any gesture or spring on it */
 function abort(){if(!g)return;const {el,kind,phase}=g;g=null;document.documentElement.classList.remove('mp-drag');
  if(phase==='drag'){el.style.transform='';el.style.transition='';if(kind==='stage')el.style.opacity='';else{veil().style.opacity='';veil().style.transition=''}}}
 MP.on('overlay:close',({el})=>{
  if(g&&g.el===el)abort();
  const a=settling.get(el);if(a){settling.delete(el);a.forEach(x=>{try{x.cancel()}catch(e){}});delete el.dataset.mpOut;
   if(isStageEl(el)){el.style.transform='';el.style.opacity='';el.style.transition=''}else{veil().style.opacity='';veil().style.transition=''}}
 });
 MP.on('overlay:open',({el})=>{
  if(g)abort();
  if(isSheet(el)){clearTimeout(timers.get(el));el.style.transition='';el.style.transform=''}
 });
 document.addEventListener('pointerdown',onDown,true);
 addEventListener('pointermove',onMove,true);
 addEventListener('pointerup',onUp,true);
 addEventListener('pointercancel',onUp,true);
 /* iOS: keep the browser from scrolling (and cancelling our pointers) once a drag is ours; decide early from touches */
 document.addEventListener('touchmove',e=>{
  if(!g)return;
  if(e.touches.length>1){abort();return}
  const t=e.touches[0];if(!t)return;
  const dx=t.clientX-g.x0,dy=t.clientY-g.y0;
  if(g.phase==='pending'&&Math.hypot(dx,dy)<SLOP){if(g.zone==='handle'||g.kind==='stage'||dy>=0){if(e.cancelable)e.preventDefault()}return}
  if(decide(dx,dy)&&e.cancelable)e.preventDefault();
 },{passive:false,capture:true});
 M.dragging=()=>!!(g&&g.phase==='drag');
 M.state=()=>g?{kind:g.kind,id:g.el.id,phase:g.phase,y:g.y}:null;
})();
