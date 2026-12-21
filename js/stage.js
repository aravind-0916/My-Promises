/* My promises · stage: full-screen stage: ceremony, viewer, received letter, tear up
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
let delId=null;
function askTearUp(p){ // opens on top of the stage: the overlay manager stacks it above
 delId=p.id;$('dlText').textContent='“'+p.text+'”';$('dlHint').textContent='This removes it for good.';show($('dl'));
}
$('dlYes').onclick=()=>{if(!delId)return;const id=delId;delId=null;state.list=state.list.filter(p=>p.id!==id);save();closeOverlay($('dl'));closeStage();toast('Promise torn up')};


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
