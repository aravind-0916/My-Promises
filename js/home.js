/* My promises · home: home screen: header, reminder, list, card menu (long-press), dialog focus management
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
/* home */
const localDay=(d=new Date())=>Math.floor(new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime()/864e5);
let filter='all',fresh=null;
function renderHead(){
 const N=state.names;
 $('nA').textContent=N.a;$('nB').textContent=N.b;
 $('nA').setAttribute('aria-label',N.a+'. Edit names');$('nB').setAttribute('aria-label',N.b+'. Edit names');
 let d='';if(state.since){const [y,m,dd]=state.since.split('-').map(Number);const n=localDay()-localDay(new Date(y,m-1,dd));if(n>=0)d=`<b>${n}</b> days together`}
 $('days').innerHTML=d;
 const L=state.list;

 const me=state.me||'a',W=L.filter(p=>!hasMark(p,me)&&hasMark(p,other(me))).length,S=L.filter(p=>sealed(p)&&!p.kept);
 $('today').innerHTML=(W?`<button type="button" class="banner" id="waitBtn"><span class="ico" aria-hidden="true">💌</span>${W} promise${W>1?'s are':' is'} waiting for your seal</button>`:'')+(S.length?`<div class="reminder"><small>Today's reminder</small><p>${esc(S[localDay()%S.length].text)}</p></div>`:'');
}
function render(){
 renderHead();
 const L=state.list,me=state.me||'a',H=MP.home;
 const shown=L.slice().sort((a,b)=>(b.sealedAt||b.created)-(a.sealedAt||a.created));
 if(!shown.length){$('list').innerHTML=L.length?'<div class="empty">Nothing here right now.</div>':'<div class="empty"><div style="font-size:42px" aria-hidden="true">💌</div><h3>Your promise book is empty</h3><p>Write your first promise together, press your thumbprints and seal it in an envelope.</p></div>';fresh=null;MP.emit('render');return}
 $('list').innerHTML=shown.map(p=>{
  const lab=`aria-label="${esc(H.label(p))}" aria-describedby="cardHint" aria-keyshortcuts="Shift+F10"`;
  if(sealed(p))return`<button type="button" class="item${p.id===fresh?' pop':''}" data-open="${esc(p.id)}" ${lab}><div class="sealedCard"><div class="thumb" data-thumb="${esc(p.id)}"></div><div class="sc-meta"><small>${esc(whoLabel(p.who,state.names))}</small><p>${esc(p.text)}</p><div class="chips"><span class="chip">Sealed ${H.day(p.sealedAt||p.created)}</span>${p.kept?'<span class="chip kept">✓ Kept</span>':''}</div></div></div></button>`;
  const slot=k=>{const src=markOf(p,k);return src?`<div class="slot"><img src="${esc(src)}" alt=""></div>`:`<div class="slot${k===me?' me':''}">${k===me?'Tap to seal ♥':'Waiting for '+esc(state.names[k])}</div>`};
  return`<button type="button" class="item d${p.id===fresh?' pop':''}" data-edit="${esc(p.id)}" ${lab}><div class="draftCard"><small>${esc(whoLabel(p.who,state.names))} · unsealed</small><p>${esc(p.text)}</p><div class="slots">${slot('a')}${slot('b')}</div></div></button>`}).join('');
 document.querySelectorAll('#list [data-thumb]').forEach(h=>{const p=state.list.find(q=>q.id===h.dataset.thumb);h.appendChild(H.thumb(p))});
 fresh=null;
 MP.emit('render');
}


/* list actions */
$('list').addEventListener('click',e=>{
 if(stack.length)return;
 const b=e.target.closest('[data-open],[data-edit]');if(!b)return;
 const p=state.list.find(q=>q.id===(b.dataset.open||b.dataset.edit));if(!p)return;
 if(b.dataset.open)viewSealed(p);else openEditor(p);
});
$('today').addEventListener('click',e=>{if(!e.target.closest('#waitBtn'))return;const me=state.me||'a',p=state.list.find(q=>!hasMark(q,me)&&hasMark(q,other(me)));if(p)openEditor(p)});

/* ---------- MP.home: labels, thumbnails, card menu, focus management for dialogs ---------- */
(()=>{
 const H=MP.home=MP.home||{};
 H.day=t=>new Date(t).toLocaleDateString(undefined,{day:'numeric',month:'short'});
 H.longDay=t=>new Date(t).toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'});
 /* VoiceOver label for a card */
 H.label=p=>{
  if(sealed(p))return`Sealed promise: ${p.text}, sealed ${H.longDay(p.sealedAt||p.created)}${p.kept?', kept':''}`;
  const me=state.me||'a',mine=hasMark(p,me),theirs=hasMark(p,other(me));
  const st=!mine?'Tap to add your seal':!theirs?`Waiting for ${state.names[other(me)]}'s seal`:'';
  return`Unsealed promise: ${p.text}${st?'. '+st:''}`;
 };
 /* envelope thumbnail; new options are ignored by older envelope.js */
 H.thumb=(p,width)=>{
  try{if(window.Envelope?.thumb){const o={monogram:monogram(),wax:MP.wax(),kept:!!p?.kept,fast:true};if(width)o.width=width;return Envelope.thumb(o)}}catch(e){}
  return Object.assign(document.createElement('div'),{className:'fallbackEnv',textContent:'💌'});
 };
 const hint=Object.assign(document.createElement('span'),{id:'cardHint',hidden:true,textContent:'Press and hold for more options.'});
 document.body.appendChild(hint);

 /* ---- focus management: focus inside on open, trap Tab, return focus to the opener on close ---- */
 const FOC='button:not([disabled]),a[href],input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
 const managed=new Map(),openers=new Map();let lastAct=null,nextOpener=null;
 H.focusables=el=>[...el.querySelectorAll(FOC)].filter(e=>!e.hidden&&!e.closest('[hidden]')&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
 /* manage(id, initialFocus?) — initialFocus(el) runs when the overlay opens (omit to focus its first control) */
 H.manage=(id,initial)=>{managed.set(id,initial||null)};
 H.setOpener=el=>{nextOpener=el};
 const keyOf=el=>el&&(el.dataset?.open||el.dataset?.edit);
 document.addEventListener('pointerdown',e=>{lastAct=e.target.closest?.('button,[tabindex],a')||null},true);
 document.addEventListener('click',e=>{lastAct=e.target.closest?.('button,[tabindex],a')||lastAct},true);
 MP.on('overlay:open',({el})=>{
  if(!managed.has(el.id))return;
  const a=document.activeElement,o=nextOpener||(a&&a!==document.body&&!el.contains(a)?a:lastAct);nextOpener=null;
  openers.set(el,{el:o,key:keyOf(o)});
  const init=managed.get(el.id);
  if(init)init(el);else{const f=H.focusables(el)[0];f?.focus({preventScroll:true})}
 });
 MP.on('overlay:close',({el})=>{
  if(!openers.has(el))return;const o=openers.get(el);openers.delete(el);
  setTimeout(()=>{ // after core's blur
   let t=o.el;if((!t||!t.isConnected)&&o.key)t=document.querySelector(`[data-open="${CSS.escape(o.key)}"],[data-edit="${CSS.escape(o.key)}"]`);
   if(!t||!t.isConnected)t=null;
   const top=stack[stack.length-1];if(top&&(!t||!top.contains(t)))return; // something else is open now (e.g. the ceremony)
   if(!t)t=$('addBtn');
   try{t.focus({preventScroll:true})}catch(e){}
  },0);
 });
 document.addEventListener('keydown',e=>{
  if(e.key!=='Tab')return;const top=stack[stack.length-1];if(!top||!managed.has(top.id))return;
  const f=H.focusables(top);if(!f.length)return;const i=f.indexOf(document.activeElement);
  if(e.shiftKey&&i<=0){e.preventDefault();f[f.length-1].focus()}
  else if(!e.shiftKey&&(i<0||i===f.length-1)){e.preventDefault();f[0].focus()}
 },true);

 /* ---- card menu: long-press (~450 ms), right-click or Shift+F10 / ContextMenu key ---- */
 const cm=$('cm'),list=$('list'),LP=450,SLOP=8;let lp=null,swallow=0,firedFor=null;
 H.manage('cm');
 H.openMenu=(id,from)=>{
  const p=state.list.find(q=>q.id===id);if(!p)return false;
  if(stack.length)return false;
  cm.dataset.id=id;$('cmTitle').textContent='“'+p.text+'”';
  $('cmEdit').hidden=sealed(p);
  $('cmShare').textContent=sealed(p)?'Share 💌':`Send to ${state.names[other(state.me||'a')].split(' ').pop()} 💌`;
  $('cmShare').setAttribute('aria-label',sealed(p)?'Share':'Send for a seal');
  if(from)H.setOpener(from);
  sfx('tap');
  return openOverlay(cm);
 };
 H.closeMenu=()=>closeOverlay(cm);
 const act=fn=>()=>{const p=state.list.find(q=>q.id===cm.dataset.id);closeOverlay(cm);if(p)fn(p)};
 $('cmEdit').onclick=act(p=>openEditor(p,hasMark(p,'a')||hasMark(p,'b')?{}:{step:1}));
 $('cmShare').onclick=act(p=>shareLetter(p,sealed(p)?'sealed':'sign'));
 $('cmTear').onclick=act(p=>askTearUp(p));
 const cardOf=t=>t.closest?.('#list .item');
 const idOf=el=>el.dataset.open||el.dataset.edit;
 const cancel=()=>{if(!lp)return;clearTimeout(lp.t);lp.el.classList.remove('pressing');lp=null};
 list.addEventListener('pointerdown',e=>{
  if(stack.length||e.button>0||e.isPrimary===false)return;
  const el=cardOf(e.target);if(!el)return;cancel();
  el.classList.add('pressing');
  lp={el,x:e.clientX,y:e.clientY,pid:e.pointerId,t:setTimeout(()=>{
   const it=lp;if(!it)return;lp=null;it.el.classList.remove('pressing');
   firedFor=it.pid;try{navigator.vibrate?.(8)}catch(err){}
   H.openMenu(idOf(it.el),it.el);
  },LP)};
 });
 addEventListener('pointermove',e=>{if(lp&&e.pointerId===lp.pid&&Math.hypot(e.clientX-lp.x,e.clientY-lp.y)>SLOP)cancel()},{passive:true});
 addEventListener('pointerup',e=>{if(firedFor!==null&&e.pointerId===firedFor){firedFor=null;swallow=performance.now()+600}cancel()},true);
 addEventListener('pointercancel',()=>{firedFor=null;cancel()},true);
 addEventListener('scroll',cancel,{passive:true,capture:true});
 /* the click that ends a long press must not open the card or dismiss the menu through the veil */
 document.addEventListener('click',e=>{if(swallow&&performance.now()<swallow&&!e.target.closest?.('#cm .cm-acts')){e.preventDefault();e.stopPropagation();swallow=0}},true);
 list.addEventListener('contextmenu',e=>{
  const el=cardOf(e.target);if(!el)return;e.preventDefault();cancel();
  if(!stack.includes(cm))H.openMenu(idOf(el),el);
 });
 list.addEventListener('keydown',e=>{
  if(!((e.key==='F10'&&e.shiftKey)||e.key==='ContextMenu'))return;
  const el=cardOf(e.target);if(!el)return;e.preventDefault();H.openMenu(idOf(el),el);
 });
 /* the list changes when a promise is torn up from home */
 MP.on('promise:deleted',()=>{if(!stack.includes($('ed')))render()});
 MP.on('overlay:close',({el})=>{if(el.id==='dl'&&!stack.length)render()});
})();
