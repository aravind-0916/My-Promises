/* My promises · editor: the 3-step editor and the stamping pads
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules").
 * New helpers live on MP.editor (no new top-level names). */
'use strict';
MP.editor=MP.editor||{};
/* stamping pad */
const MSG={ink:'1 · Tap the ink pad with your thumb',print:'2 · Press your thumb on the paper',seal:'3 · Tap beside it to stamp your seal',done:'Sealed with love ♥'};
function makePad(K){
 const k=K.toLowerCase(),canvas=$('c'+K),wrap=$('wrap'+K),inkBtn=$('ink'+K),x=canvas.getContext('2d');
 let items=[],phase='ink',dpr=1,busy=false,nextSeed=0,gen=0;
 const who=()=>state.names[k]||'';
 const LBL={ink:()=>`Paper for ${who()}. First tap the ink pad`,print:()=>`Paper. Press to place ${who()}'s thumbprint`,seal:()=>`Paper. Press beside the thumbprint to stamp ${who()}'s seal`,done:()=>`Paper with ${who()}'s thumbprint and seal`};
 const label=()=>{canvas.setAttribute('aria-label',LBL[phase]());inkBtn.setAttribute('aria-label',`Ink pad for ${who()}'s thumb`)};
 const setPhase=p=>{phase=p;wrap.dataset.p=p;$('ph'+K).textContent=MSG[p];label()};
 const regen=it=>it.kind==='p'?{...genPrint(INK[k],dpr,it.seed),kind:'p',seed:it.seed,x:it.x,y:it.y}:{...genSeal(sealName(k),INK[k],dpr,it.seed),kind:'s',seed:it.seed,x:it.x,y:it.y};
 const size=()=>{const r=canvas.getBoundingClientRect();if(!r.width)return;const nd=Math.min(devicePixelRatio||1,2),chg=nd!==dpr;dpr=nd;canvas.width=Math.round(r.width*dpr);canvas.height=Math.round(r.height*dpr);if(chg)items=items.map(regen);draw()};
 function draw(extra){x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,canvas.width,canvas.height);x.setTransform(dpr,0,0,dpr,0,0);x.globalAlpha=1;for(const it of items)x.drawImage(it.c,it.x-it.w/2,it.y-it.h/2,it.w,it.h);if(extra)extra()}
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 /* MP.marks (worker thumbprints) when present; the synchronous genPrint otherwise */
 const marks=()=>{const m=window.MP&&MP.marks;return m&&typeof m.takePrint==='function'?m:null};
 const warm=()=>{const m=marks();if(!m||typeof m.prewarm!=='function')return false;try{m.prewarm(k);return true}catch(e){return false}};
 const takePrint=()=>{ // → {seed, now:{c,w,h}|null, ready:Promise<{c,w,h}>}
  const m=marks();
  if(m){try{const t=m.takePrint(k,dpr);if(t&&t.seed!=null&&(t.now||t.ready))return t}catch(e){}}
  const seed=nextSeed||newSeed();nextSeed=0;const r=genPrint(INK[k],dpr,seed);return{seed,now:r,ready:Promise.resolve(r)};
 };
 inkBtn.dataset.quiet=1;
 inkBtn.addEventListener('click',()=>{if(busy)return;sfx('ink');if(!warm()&&!nextSeed){nextSeed=newSeed();if(typeof fpPrefetch==='function')fpPrefetch(nextSeed)}inkBtn.classList.remove('inked');void inkBtn.offsetWidth;inkBtn.classList.add('inked');if(phase==='ink'||phase==='print')setPhase('print')});
 /* one press on the paper at (px,py) in CSS px, from a pointer or the keyboard */
 function act(px,py){
  if(busy)return;
  const r=canvas.getBoundingClientRect();
  if(phase==='ink'){inkBtn.animate?.([{transform:'rotate(-7deg)'},{transform:'rotate(7deg)'},{transform:'none'}],{duration:MP.T.slow});return}
  if(phase==='print'){
   busy=true;sfx('press');const tok=++gen,t=takePrint();
   const show=P=>{
    if(tok!==gen)return;
    const it={...P,kind:'p',seed:t.seed};it.x=clamp(px,it.w/2+4,r.width-it.w/2-4);it.y=clamp(py,it.h/2+4,r.height-it.h/2-4);
    const t0=performance.now(),D=reduce?1:340,max=Math.hypot(it.w,it.h)/2;
    const frame=now=>{if(tok!==gen)return;const q0=Math.max(0,Math.min(1,(now-t0)/D)),q=1-(1-q0)**3;
     draw(()=>{x.save();x.beginPath();x.arc(it.x,it.y,max*q,0,7);x.clip();x.globalAlpha=.4+.6*q;x.drawImage(it.c,it.x-it.w/2,it.y-it.h/2,it.w,it.h);x.restore()});
     if(q0<1)requestAnimationFrame(frame);else{items.push(it);draw();busy=false;setPhase('seal')}};
    requestAnimationFrame(frame)};
   if(t.now){show(t.now);return}
   let done=false;const once=P=>{if(done)return;done=true;clearTimeout(dog);show(P)};
   const dog=setTimeout(()=>once(genPrint(INK[k],dpr,t.seed)),2500); // the worker never answered: draw it here (same seed, same print)
   t.ready.then(once,()=>once(genPrint(INK[k],dpr,t.seed)));
   return}
  if(phase==='seal'){
   const seed=newSeed(),it={...genSeal(sealName(k),INK[k],dpr,seed),kind:'s',seed};it.x=clamp(px,it.w/2+2,r.width-it.w/2-2);it.y=clamp(py,it.h/2+2,r.height-it.h/2-2);
   busy=true;const tok=++gen;
   const land=()=>{ // the seal hits the paper: sound, paper thud (transform only), hearts
    if(tok!==gen)return;sfx('stamp');
    if(!reduce)wrap.animate?.([{transform:'translate3d(0,0,0)'},{transform:'translate3d(0,4px,0) scale(.992)',offset:.25},{transform:'translate3d(-2px,-1px,0)',offset:.5},{transform:'translate3d(1.5px,0,0)',offset:.72},{transform:'translate3d(0,0,0)'}],{duration:MP.T.slow,easing:'ease-out'});
    const wr=wrap.getBoundingClientRect();burst(wr.left+it.x,wr.top+it.y,12)};
   const fin=()=>{if(tok!==gen)return;items.push(it);draw();busy=false;setPhase('done')};
   if(reduce||!canvas.animate){land();fin();return}
   const fx=document.createElement('canvas');fx.className='stampfx';fx.width=it.c.width;fx.height=it.c.height;fx.getContext('2d').drawImage(it.c,0,0);
   fx.style.transform=`translate3d(${it.x-it.w/2}px,${it.y-it.h/2}px,0)`;fx.style.left=fx.style.top='0';wrap.appendChild(fx);
   const base=`translate3d(${it.x-it.w/2}px,${it.y-it.h/2}px,0) `,D=380;
   /* drop, squash on contact, rebound, settle: transform + opacity only */
   const a=fx.animate([
    {transform:base+'scale(2.4) rotate(-14deg)',opacity:0,easing:'cubic-bezier(.5,0,.75,0)'},
    {transform:base+'scale(1) rotate(1deg)',opacity:1,offset:.55,easing:'ease-out'},
    {transform:base+'scale(1.1,.88)',offset:.68,easing:'ease-out'},
    {transform:base+'scale(.97,1.04)',offset:.84,easing:'ease-in-out'},
    {transform:base+'scale(1)',opacity:1}],{duration:D,fill:'forwards'});
   const lt=setTimeout(land,D*.55);
   a.onfinish=()=>{clearTimeout(lt);fin();fx.remove()};a.oncancel=()=>{clearTimeout(lt);fx.remove()};
   fx.dataset.tok=tok}
 }
 canvas.addEventListener('pointerdown',e=>{e.preventDefault();const r=canvas.getBoundingClientRect();act(e.clientX-r.left,e.clientY-r.top)});
 canvas.addEventListener('keydown',e=>{ // keyboard / switch control: Enter or Space presses at a sensible spot
  if(e.key!=='Enter'&&e.key!==' ')return;e.preventDefault();const r=canvas.getBoundingClientRect(),P=items.find(i=>i.kind==='p');
  if(phase==='seal'&&P)act(P.x+Math.min(110,r.width*.3),P.y+20);else act(r.width*.3,r.height*.45);
 });
 canvas.addEventListener('touchstart',e=>e.preventDefault(),{passive:false});
 new ResizeObserver(size).observe(canvas);
 return{size,warm,label,reset(){gen++;wrap.querySelectorAll('.stampfx').forEach(f=>f.remove());items=[];busy=false;nextSeed=0;setPhase('ink');draw()},has:()=>phase==='done',
  recipe(){const P=items.find(i=>i.kind==='p'),S=items.find(i=>i.kind==='s');return{p:P.seed,s:S.seed,dx:Math.round(S.x-P.x),dy:Math.round(S.y-P.y),t:sealName(k)}}};
}
const pads={A:makePad('A'),B:makePad('B')};
document.querySelectorAll('[data-redo]').forEach(b=>b.onclick=()=>pads[b.dataset.redo].reset());


/* editor */
let draft=null,step=1,onlyMine=false,fromLetter=false;
function go(n){
 step=n;const N=state.names,E=MP.editor;
 document.querySelectorAll('#ed .step').forEach(s=>s.classList.toggle('on',+s.dataset.s===n));
 [...$('dots').children].forEach((d,i)=>{d.classList.toggle('on',i===n-1);d.style.display=onlyMine&&i!==n-1?'none':''});
 $('dots').setAttribute('aria-label',onlyMine?'Your seal':`Step ${n} of 3`);
 $('edBack').style.visibility=n>1&&!fromLetter?'visible':'hidden';
 $('edTitle').textContent=n===1?(draft.isNew?'A new promise':'Edit promise'):`${n===2?N.a:N.b} seals`;
 $('edHint').textContent=n===1?'Next, each of you presses a thumbprint and stamps a seal.':n===2?'Ink your thumb, press the paper, then stamp.':'When both seals are on, it goes into an envelope.';
 E.btn($('s3Send'),`Send to ${N.b.split(' ').pop()} 💌`);
 $('s3Send').style.display=onlyMine?'none':'';
 E.btn($('s2Next'),onlyMine?(hasMark(draft,'b')?'Seal forever ♥':'Seal & send 💌'):hasMark(draft,'b')?'Seal forever ♥':'Next ♥');
 E.btn($('s3Next'),onlyMine&&!hasMark(draft,'a')?'Seal & send 💌':'Seal forever ♥');
 document.querySelectorAll('[data-redo]').forEach(b=>b.setAttribute('aria-label',`Redo ${N[b.dataset.redo.toLowerCase()]}'s thumbprint and seal`));
 if(n===1){pads.A.warm();pads.B.warm()} // prewarm both thumbprints while they are still writing
 if(n>1){const K=n===2?'A':'B';$('q'+n).textContent='“'+draft.text+'”';pads[K].reset();pads[K].warm();requestAnimationFrame(()=>pads[K].size())}
}
function setWho(w){draft.who=w;[...$('whoSeg').children].forEach(b=>b.setAttribute('aria-pressed',b.dataset.w===w));MP.editor.autosave?.()}
function openEditor(p,opts={}){
 const N=state.names,E=MP.editor;onlyMine=!!opts.onlyMine;fromLetter=!!opts.fromLetter;
 draft=p?{...p}:{id:'p'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),created:Date.now(),kept:false,who:'both',text:'',note:'',isNew:true};
 let restored=false;
 if(!p&&!opts.blank){const a=E.readAutosave();if(a&&(a.text||a.note)){draft.text=String(a.text||'');draft.note=String(a.note||'');draft.who=['both','a','b'].includes(a.who)?a.who:'both';if(typeof a.id==='string'&&a.id)draft.id=a.id;restored=true}}
 $('edRestored').hidden=!restored;
 $('whoSeg').innerHTML=[['both','Both of us'],['a',N.a],['b',N.b]].map(([v,t])=>`<button type="button" data-w="${v}">${esc(t)}</button>`).join('');
 setWho(draft.who||'both');$('ptext').value=draft.text;$('pnote').value=draft.note||'';E.count();
 $('ed').scrollTop=0;
 show($('ed'));
 if(opts.side)go(opts.side==='a'?2:3);
 else if(opts.step)go(opts.step);
 else go(p&&p.text?(!hasMark(p,'a')?2:!hasMark(p,'b')?3:1):1);
 E.focusFirst();
}
$('whoSeg').onclick=e=>{const b=e.target.closest('button');if(b)setWho(b.dataset.w)};
function readStep1(){const t=$('ptext').value.trim();if(!t){$('ptext').focus();$('ptext').animate?.([{transform:'translateX(-6px)'},{transform:'translateX(6px)'},{transform:'none'}],{duration:240});return false}draft.text=t;draft.note=$('pnote').value.trim();return true}
function upsert(d){
 d={...d};delete d.isNew;const was=state.list.find(q=>q.id===d.id);
 const nowSealed=sealed(d)&&!(was&&sealed(was));if(nowSealed&&!d.sealedAt)d.sealedAt=Date.now();
 if(was)Object.assign(was,d);else state.list.push(d);save();fresh=d.id;
 MP.editor.clearAutosave?.(d.id); // it is saved for real now
 return{p:was||d,nowSealed};
}
function finish(after){
 const {p,nowSealed}=upsert(draft);closeOverlay($('ed'));render();
 if(nowSealed)ceremony(p,{notify:fromLetter});else if(after==='send')sendForSeal(p);
}
$('edClose').onclick=()=>{MP.editor.flush?.();closeOverlay($('ed'))};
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

/* ---------- MP.editor: autosave, counter, focus, keyboard ---------- */
(()=>{
 const E=MP.editor,AK='ourPromises.draft',MAX=280,NEAR=250,ed=$('ed'),ta=$('ptext'),note=$('pnote');
 E.autosaveKey=AK;
 /* accessible name without the decorative ♥/💌 */
 E.btn=(el,text)=>{el.textContent=text;el.setAttribute('aria-label',text.replace(/[♥💌✎]/gu,'').replace(/\s+/g,' ').trim())};
 E.btn($('s1Next'),$('s1Next').textContent);
 /* ---- autosave of a NEW promise's text/note/who: survives an app kill; restored next time "Write a promise" opens ---- */
 E.readAutosave=()=>{try{const o=JSON.parse(localStorage.getItem(AK)||'null');return o&&typeof o==='object'?o:null}catch(e){return null}};
 E.clearAutosave=id=>{try{const a=E.readAutosave();if(id===undefined||!a||a.id===id)localStorage.removeItem(AK)}catch(e){}clearTimeout(t)};
 let t=0;
 E.flush=()=>{clearTimeout(t);t=0;
  if(!draft||!draft.isNew||!stack.includes(ed))return;
  const text=ta.value,nt=note.value;
  if(!text.trim()&&!nt.trim()){E.clearAutosave();return}
  try{localStorage.setItem(AK,JSON.stringify({v:1,id:draft.id,text,note:nt,who:draft.who||'both',at:Date.now()}))}catch(e){}
 };
 E.autosave=()=>{clearTimeout(t);t=setTimeout(E.flush,350)};
 ta.addEventListener('input',()=>{E.count();E.autosave()});
 note.addEventListener('input',E.autosave);
 addEventListener('pagehide',E.flush);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')E.flush()});
 $('edDiscard').onclick=()=>{ta.value='';note.value='';if(draft){draft.text='';draft.note='';setWho('both')}E.clearAutosave();$('edRestored').hidden=true;E.count();ta.focus({preventScroll:true})};
 /* ---- character counter ---- */
 E.count=()=>{const n=ta.value.length,c=$('pcount');c.textContent=`${n} / ${MAX}`;c.classList.toggle('near',n>=NEAR)};
 /* ---- focus: first field on open (keyboard / mouse), the title on touch so the iOS keyboard does not jump up ---- */
 let modality='pointer';
 document.addEventListener('keydown',e=>{if(!e.metaKey&&!e.ctrlKey)modality='key'},true);
 document.addEventListener('pointerdown',()=>{modality='pointer'},true);
 E.modality=()=>modality;
 E.focusFirst=()=>{
  const fine=matchMedia('(pointer:fine)').matches,kbd=modality==='key'||fine;
  let el=$('edTitle');
  if(step===1&&kbd)el=ta;else if(step>1&&kbd)el=$(step===2?'inkA':'inkB');
  try{el.focus({preventScroll:true})}catch(e){}
 };
 MP.home?.manage?.('ed',()=>{}); // trap Tab + return focus to the opener; openEditor sets the initial focus itself
 /* ---- keyboard: keep the focused field inside the visual viewport (the sheet rides on --kb/--vh from core) ---- */
 E.reveal=el=>{
  el=el||document.activeElement;if(!el||!ed.contains(el))return false;
  const vv=window.visualViewport,top=vv?vv.offsetTop:0,bot=top+(vv?vv.height:innerHeight),r=el.getBoundingClientRect(),sr=ed.getBoundingClientRect();
  const lo=Math.max(top,sr.top)+8,hi=Math.min(bot,sr.bottom)-8;let d=0;
  if(r.bottom>hi)d=r.bottom-hi;if(r.top-d<lo)d=r.top-lo;
  if(d)ed.scrollTop+=d;return!!d;
 };
 let kt=0;const onVV=()=>{const a=document.activeElement;if(a&&ed.contains(a)&&a.matches('textarea,input')){clearTimeout(kt);kt=setTimeout(()=>E.reveal(a),50)}};
 if(window.visualViewport){visualViewport.addEventListener('resize',onVV);visualViewport.addEventListener('scroll',onVV)}
 addEventListener('resize',onVV);
})();
