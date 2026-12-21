/* My promises · editor: the 3-step editor and the stamping pads
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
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

