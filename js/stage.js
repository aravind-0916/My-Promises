/* My promises · stage: full-screen stage: ceremony, viewer, received letter, tear up (with undo)
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules").
 * New code lives in the IIFEs at the bottom and is exposed as MP.stage.*; the existing globals keep their names. */
'use strict';
let delId=null;
function askTearUp(p){ // works over the stage (the overlay manager stacks it above) and from home (long-press menu)
 if(!p||!p.id)return;
 delId=p.id;$('dlText').textContent='“'+p.text+'”';$('dlHint').textContent='You can undo this for a few seconds.';show($('dl'));
}
$('dlYes').onclick=()=>{if(!delId)return;const id=delId;delId=null;closeOverlay($('dl'));if(stack.includes($('stage')))closeStage();MP.stage.tearUp(id)};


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

/* the stage */
let env=null,stageTok=0,stageFocus=null;
function openStage(h,pTxt){
 try{env?.destroy()}catch(e){}env=null;
 if(!stack.includes($('stage'))){const a=document.activeElement;stageFocus=a&&a!==document.body?{el:a,sel:a.dataset?.open?`[data-open="${CSS.escape(a.dataset.open)}"]`:a.id?'#'+CSS.escape(a.id):''}:null}
 $('stH').textContent=h;$('stP').textContent=pTxt;$('sact').innerHTML='';$('tapHint').textContent='';$('ehost').innerHTML='';$('ehost').onclick=null;
 const mc=$('moCard');if(mc){mc.hidden=true;mc.innerHTML=''}
 openOverlay($('stage'));drawSound();
 requestAnimationFrame(()=>{if(stack.includes($('stage'))&&!$('stage').contains(document.activeElement))try{$('stH').focus({preventScroll:true})}catch(e){}});
 return ++stageTok;
}
function closeStage(){
 stageTok++; // invalidates every pending async step of the previous stage
 try{env?.destroy()}catch(e){}env=null;$('sact').innerHTML='';
 const mc=$('moCard');if(mc){mc.hidden=true;mc.innerHTML=''}
 for(const id of['dl','mo','rx'])closeOverlay($(id));
 const was=closeOverlay($('stage'));
 if(/#(letter|pair)=/.test(location.hash))history.replaceState(history.state,'',location.pathname+location.search);
 render();
 if(was&&!stack.length){const f=stageFocus;stageFocus=null; // focus goes back to what opened the stage (the list item is re-rendered, so find it again)
  const t=f&&(f.el.isConnected?f.el:f.sel?document.querySelector(f.sel):null);try{t?.focus?.({preventScroll:true})}catch(e){}}
}
$('stBack').onclick=()=>{const t=stack[stack.length-1];if(t&&t.id!=='stage')closeOverlay(t);else closeStage()};
const envSfx={flap:()=>sfx('flap'),wax:()=>sfx('wax'),crack:()=>sfx('crack'),chime:()=>sfx('chime')};
/* keep the envelope (and the risen letter) inside the space between the title and the buttons */
let envRO=null,fitRaf=0;
const fitSoon=()=>{if(!fitRaf)fitRaf=requestAnimationFrame(()=>{fitRaf=0;fitEnv()})}; // never resize inside a ResizeObserver callback (WebKit reports a loop error)
function fitEnv(){ // proportional and convergent: height scales with width, so one step lands (the ResizeObserver below repeats it while the letter rises)
 const host=$('ehost'),st=host.parentElement;if(!env)return;
 const el=env.el||host.firstElementChild;if(!el)return;
 const avail=st.clientHeight-34,h=el.getBoundingClientRect().height;if(avail<=0||!h)return;
 const w=parseFloat(host.style.width)||100;let n=w*avail/h;
 if(h>avail)n=Math.max(40,Math.floor(n));else if(h<avail*.93&&w<100)n=Math.min(100,Math.ceil(n));else return;
 if(Math.abs(n-w)>=1){host.style.width=n+'%';try{env.relayout?.()}catch(e){}}
}
const stageRO=new ResizeObserver(fitSoon);stageRO.observe(document.querySelector('.estage'));
function watchEnv(){try{envRO?.disconnect()}catch(e){}const el=env&&env.el;if(el&&window.ResizeObserver){envRO=new ResizeObserver(fitSoon);envRO.observe(el)}}
function makeEnv(p,state0,names){
 const letter=letterEl(p,names);
 try{if(window.Envelope?.create){env=Envelope.create($('ehost'),{monogram:monogram(),letter,state:state0,sfx:envSfx,tapToOpen:false,wax:MP.wax(),kept:!!p.kept});$('ehost').style.width='100%';setTimeout(()=>{fitEnv();watchEnv()},0);return env}}catch(e){}
 $('ehost').appendChild(letter);env={seal:async()=>{},open:async()=>{},destroy(){}};return env;
}
function actions(btns){$('sact').innerHTML='';const duo=btns.length>2;let wrap=null;
 btns.forEach(([label,cls,fn],i)=>{const b=document.createElement('button');b.type='button';b.className=cls;b.textContent=label;b.onclick=fn;
  if(duo&&i>0){if(!wrap){wrap=document.createElement('div');wrap.className='duo';$('sact').appendChild(wrap)}wrap.appendChild(b)}else $('sact').appendChild(b)});
 if(wrap&&wrap.children.length>2)wrap.classList.add('n'+Math.min(4,wrap.children.length))}
async function ceremony(p,opts={}){
 const tk=openStage('Sealing your promise','Both seals are on. Into the envelope it goes.');
 MP.emit('promise:sealed',{p,fromLetter:!!opts.notify}); // push sends "Sealed forever ♥" from this event (never directly from here)
 makeEnv(p,'open');await wait(reduce?0:450);if(tk!==stageTok)return;
 try{await env.seal()}catch(e){}
 if(tk!==stageTok)return;fitEnv();
 burst(innerWidth/2,innerHeight*.5,26);
 $('stH').textContent='Sealed forever';$('stP').textContent=`${state.names.a} & ${state.names.b} · ${fmt(p.sealedAt||Date.now())}`;
 const to=state.names[other(state.me||'a')];
 actions([[`Send to ${to} 💌`,'gold',()=>shareLetter(p,'sealed')],['Done','ghost',closeStage]]);
}
function viewSealed(p){
 const tk=openStage('A sealed promise',`${state.names.a} ♥ ${state.names.b}`);
 makeEnv(p,'closed');$('tapHint').textContent='TAP THE SEAL TO OPEN';
 let opened=false;
 const doOpen=async()=>{if(opened)return;opened=true;$('ehost').onclick=null;$('tapHint').textContent='';try{await env.open()}catch(e){}fitEnv();
  if(tk!==stageTok)return;
  MP.stage.viewerActions(p);
  try{MP.moments?.show?.(p)}catch(e){}
  try{MP.postcard?.prewarm?.(p,()=>tk===stageTok)}catch(e){}};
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
 const doOpen=async()=>{if(opened)return;opened=true;$('ehost').onclick=null;$('tapHint').textContent='';
  MP.emit('letter:opened',{L}); // push sends the delivery receipt ("💌 X opened your promise")
  try{await env.open()}catch(e){}fitEnv();
  if(tk!==stageTok)return;
  if(missing)actions([['Add my seal ♥','gold',()=>{const p=mergeLetter(L);state.me=missing;save();closeStage();openEditor(p,{side:missing,onlyMine:true,fromLetter:true})}],['Save to my promises','ghost',()=>{mergeLetter(L);closeStage();toast('Saved to your promises ♥')}]]);
  else actions([['Done','gold',closeStage],['Copy link for my app','ghost',async()=>{try{await navigator.clipboard.writeText(linkFor(merged));toast('Copied. In the app: ⚙️ → Open a letter')}catch(e){prompt('Copy this link',linkFor(merged))}}]])};
 $('ehost').onclick=doOpen;
 actions([['Open the envelope','gold',doOpen]]);
}

/* ---------- MP.stage: viewer actions, kept, reactions, tear-up undo ---------- */
(()=>{
 const S=MP.stage=MP.stage||{};
 const partner=()=>state.names[other(state.me||'a')];

 /* viewer actions after the envelope is open: kept, share, postcard, (reaction), tear up */
 S.viewerActions=p=>{
  const kl=()=>p.kept?'✓ Kept':'Mark as kept ♥';
  const btns=[[kl(),'gold',e=>{S.toggleKept(p);e.currentTarget.textContent=kl();e.currentTarget.setAttribute('aria-pressed',String(!!p.kept))}],
   ['Share 💌','ghost',()=>shareLetter(p,'sealed')],
   ['Postcard','ghost',e=>{if(MP.postcard?.save)MP.postcard.save(p,e.currentTarget);else toast('Postcards are not available')}]];
  let canReact=false;try{canReact=!!MP.push?.paired?.()}catch(e){}
  if(canReact)btns.push(['Send a ♥','ghost',()=>S.pickReaction(p)]);
  btns.push(['Tear up','ghost',()=>askTearUp(p)]);
  actions(btns);
  const k=$('sact').querySelector('.gold');if(k)k.setAttribute('aria-pressed',String(!!p.kept));
  const pc=[...$('sact').querySelectorAll('button')].find(b=>b.textContent==='Postcard');if(pc)pc.setAttribute('aria-label','Save postcard');
 };
 S.toggleKept=p=>{
  p.kept=!p.kept;save();
  try{env?.setKept?.(p.kept)}catch(e){}
  MP.emit('promise:kept',{p,kept:p.kept});
  if(p.kept){sfx('kept');const b=$('sact').querySelector('.gold'),r=b?b.getBoundingClientRect():{left:innerWidth/2,top:innerHeight*.7,width:0};burst(r.left+r.width/2,r.top,16);
   const tk=stageTok;setTimeout(()=>{if(tk===stageTok&&p.kept&&stack[stack.length-1]===$('stage'))MP.moments?.offer?.(p)},reduce?0:420)}
  try{MP.moments?.show?.(p)}catch(e){}
 };

 /* reactions: a tiny picker; the push module sends it */
 const RX={heart:'❤️',hug:'🤗',kiss:'💋'};let rxFor=null;
 S.pickReaction=p=>{rxFor=p;$('rxTo').textContent=`to ${partner()}`;show($('rx'));setTimeout(()=>{try{$('rx').querySelector('[data-rx]').focus({preventScroll:true})}catch(e){}},60)};
 S.react=async(p,kind)=>{
  const ch=RX[kind];if(!ch||!p)return{ok:false};
  closeOverlay($('rx'));try{MP.burstEmoji?.(ch)}catch(e){}
  if(typeof MP.push?.react!=='function'){toast('Pair with your partner to send reactions');return{ok:false}}
  let r=null;try{r=await MP.push.react(p,kind)}catch(e){r={ok:false}}
  toast(r&&r.ok?`${ch} sent to ${partner()}`:'Could not send it. Try again in a moment');
  return r||{ok:false};
 };
 $('rx').addEventListener('click',e=>{const b=e.target.closest('[data-rx]');if(b&&rxFor)S.react(rxFor,b.dataset.rx)});

 /* tear up with undo.
  * Tapping "Tear it up" removes the promise from state.list in memory at once (every view hides it) and writes a
  * pending record to localStorage. The list itself is saved without it, the photo removed and `promise:deleted`
  * emitted only when the 5 s undo window ends. Rule if the app is closed or killed during the window: the tear-up
  * stands. The pending record is finalized on the next launch (before the first render, the event on `boot`), so a
  * deletion is never lost and never half-applied (finalizing is idempotent). */
 const PKEY='ourPromises.pendingDel';
 S.undoMs=5000;
 let pend=null,timer=0;
 const bar=$('undoBar'),msg=$('undoMsg');
 const hideBar=()=>{bar.classList.remove('on');bar.setAttribute('aria-hidden','true')};
 const showBar=()=>{msg.textContent='';bar.classList.add('on');bar.removeAttribute('aria-hidden');requestAnimationFrame(()=>{msg.textContent='Promise torn up'})}; // set after showing so screen readers announce it
 S.pending=()=>pend?pend.id:null;
 S.tearUp=id=>{
  if(pend)S.finalize();
  const i=state.list.findIndex(q=>q.id===id);if(i<0)return false;
  const p=state.list[i];
  try{localStorage.setItem(PKEY,JSON.stringify({id,at:Date.now()}))}catch(e){}
  state.list.splice(i,1);
  pend={id,p,i,at:Date.now(),ms:S.undoMs};
  render();showBar();
  clearTimeout(timer);timer=setTimeout(S.finalize,pend.ms);
  return true;
 };
 S.undo=()=>{
  if(!pend)return false;clearTimeout(timer);const{p,i}=pend;pend=null;
  if(!state.list.some(q=>q.id===p.id))state.list.splice(Math.min(i,state.list.length),0,p);
  save();try{localStorage.removeItem(PKEY)}catch(e){}
  hideBar();render();toast('Promise restored ♥');
  return true;
 };
 S.finalize=()=>{
  if(!pend)return false;clearTimeout(timer);const id=pend.id;pend=null;
  state.list=state.list.filter(q=>q.id!==id);save();try{localStorage.removeItem(PKEY)}catch(e){}
  hideBar();MP.emit('promise:deleted',{id});
  return true;
 };
 $('undoBtn').onclick=()=>S.undo();
 /* a backgrounded phone throttles timers: finish an expired window as soon as the app is visible again */
 document.addEventListener('visibilitychange',()=>{if(pend&&document.visibilityState==='visible'&&Date.now()-pend.at>=pend.ms)S.finalize()});
 /* a tear-up interrupted by closing the app: finalize now (before boot renders), announce it once modules are listening */
 let left=null;try{left=JSON.parse(localStorage.getItem(PKEY)||'null')}catch(e){}
 if(left&&left.id){
  state.list=state.list.filter(q=>q.id!==left.id);save();
  try{localStorage.removeItem(PKEY)}catch(e){}
  const off=MP.on('boot',()=>{off();MP.emit('promise:deleted',{id:left.id})});
 }
})();
