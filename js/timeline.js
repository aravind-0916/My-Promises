/* My promises · timeline: the Memories sheet (#tl): sealed and kept promises grouped by month, newest first.
 * New code lives in an IIFE and is exposed as MP.timeline (see ARCHITECTURE.md module contract). */
'use strict';
/* timeline */
(()=>{
 const T=MP.timeline={},tl=$('tl'),box=$('tlList');
 const at=p=>p.sealedAt||p.created||0;
 /* promises that belong in the timeline: sealed (or kept), newest first */
 T.items=()=>state.list.filter(p=>sealed(p)||p.kept).sort((a,b)=>at(b)-at(a));
 /* [{key:'YYYY-MM', label:'December 2026', items:[p…]}] */
 T.groups=()=>{const g=[];let cur=null;
  for(const p of T.items()){const d=new Date(at(p)),key=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
   if(!cur||cur.key!==key){cur={key,label:d.toLocaleDateString(undefined,{month:'long',year:'numeric'}),items:[]};g.push(cur)}
   cur.items.push(p)}
  return g};
 let io=null;
 const lazyThumbs=()=>{ // envelope art is built only when a row comes near the viewport
  io?.disconnect();const hosts=box.querySelectorAll('[data-tthumb]');
  const fill=h=>{if(h.firstChild)return;const p=state.list.find(q=>q.id===h.dataset.tthumb);if(p)h.appendChild(MP.home.thumb(p,84))};
  if(!('IntersectionObserver'in window)){hosts.forEach(fill);return}
  io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){fill(e.target);io.unobserve(e.target)}},{root:tl,rootMargin:'240px 0px'});
  hosts.forEach(h=>io.observe(h));
 };
 T.render=()=>{
  const G=T.groups(),H=MP.home;
  if(!G.length){box.innerHTML='<div class="tl-empty"><div class="tl-eico" aria-hidden="true">🕰️</div><h3>No memories yet</h3><p>Every promise you seal together lands here, month by month.</p></div>';io?.disconnect();MP.emit('timeline:render');return}
  box.innerHTML=G.map(g=>`<section class="tl-month" aria-labelledby="tlm-${g.key}"><h3 class="tl-mh" id="tlm-${g.key}">${esc(g.label)}</h3><ol class="tl-items">${g.items.map(p=>{
   const kept=p.kept?`<span class="tl-kept">✓ Kept${p.moment?.at?' '+esc(H.day(p.moment.at)):''}</span>`:'';
   const note=p.moment?.note?`<span class="tl-note">${esc(p.moment.note)}</span>`:'';
   const lab=`${sealed(p)?'Sealed':'Kept'} promise: ${p.text}, sealed ${H.longDay(at(p))}${p.kept?', kept':''}`;
   return`<li><button type="button" class="tl-item${p.kept?' is-kept':''}" data-tid="${esc(p.id)}" aria-label="${esc(lab)}"><span class="tl-thumb" data-tthumb="${esc(p.id)}"></span><span class="tl-meta"><span class="tl-text">${esc(p.text)}</span><span class="tl-date">Sealed ${esc(H.day(at(p)))}</span>${kept}${note}</span></button></li>`}).join('')}</ol></section>`).join('');
  lazyThumbs();MP.emit('timeline:render');
 };
 T.open=()=>{if(stack.length)return false;T.render();tl.scrollTop=0;return openOverlay(tl)};
 T.close=()=>closeOverlay(tl);
 MP.home.manage('tl',el=>$('tlTitle').focus({preventScroll:true}));
 $('memBtn').addEventListener('click',()=>T.open());
 box.addEventListener('click',e=>{
  const b=e.target.closest('[data-tid]');if(!b||stack[stack.length-1]!==tl)return;
  const p=state.list.find(q=>q.id===b.dataset.tid);if(p)viewSealed(p);
 });
 /* the viewer may mark kept or tear up: refresh when it closes */
 MP.on('overlay:close',({el})=>{if(el.id!=='tl'&&stack.includes(tl))T.render()});
 MP.on('promise:kept',()=>{if(stack.includes(tl))T.render()});
})();
