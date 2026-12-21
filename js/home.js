/* My promises · home: home screen: header, reminder, list
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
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


/* list actions */
$('list').addEventListener('click',e=>{
 if(stack.length)return;
 const b=e.target.closest('[data-open],[data-edit]');if(!b)return;
 const p=state.list.find(q=>q.id===(b.dataset.open||b.dataset.edit));if(!p)return;
 if(b.dataset.open)viewSealed(p);else openEditor(p);
});
$('today').addEventListener('click',e=>{if(!e.target.closest('#waitBtn'))return;const me=state.me||'a',p=state.list.find(q=>!hasMark(q,me)&&hasMark(q,other(me)));if(p)openEditor(p)});
