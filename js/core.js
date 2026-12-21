/* My promises · core: shared helpers, state + migrations, overlay manager, bursts, sound toggle
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
window.MP=window.MP||{}; // namespaces for new code: MP.<area>.*
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
const sfx=n=>{try{window.SFX&&typeof SFX[n]==='function'&&SFX[n]()}catch(e){}};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
/* tiny event bus: MP.on(evt, fn) → off(); MP.emit(evt, data). Event names are listed in ARCHITECTURE.md. */
const _bus={};MP.on=(e,f)=>{(_bus[e]=_bus[e]||[]).push(f);return()=>{_bus[e]=_bus[e].filter(x=>x!==f)}};
MP.emit=(e,d)=>{for(const f of(_bus[e]||[]).slice()){try{f(d)}catch(err){console.error('[MP '+e+']',err)}}};
/* motion timing tokens (ms); the same values exist as CSS vars --t-fast/--t-med/--t-slow */
MP.T={fast:120,med:200,slow:320};
let toastT;const toast=t=>{const e=$('toast');e.textContent=t;e.classList.add('on');clearTimeout(toastT);toastT=setTimeout(()=>e.classList.remove('on'),2400)};

/* Web Push relay (Cloudflare Worker). The public VAPID key is public by design; the private key lives only in the Worker. */
const VAPID_PUBLIC='BB3_LACMCnddVmyxqp0dwpaTwKaJIPYvhbVlyu0-eCiCefHKXmModYSQthve0y1deJVv--BQ4Q5uaFSCnaCLt3o';
const RELAY_URL='https://promises-push.aravind-promises.workers.dev'; // public; the app key is typed in once in Settings and never committed
const KEY='ourPromises.v1',DEF={a:'Stupid man',b:'Amazing Jan'};
/* migrate: fill in every field an older save may lack, never drop anything (sigA/sigB, code and unknown keys survive) */
const SCHEMA=2;
const PREFS={wax:'crimson',monogram:'',onboarded:false,reminders:{daily:false,time:'08:00',anniversary:false}};
function migrate(s){
 const o={v:SCHEMA,names:{...DEF},seals:{a:'ARAV',b:'JAN'},since:'',me:'a',code:'',list:[],push:{},prefs:structuredClone(PREFS)};
 if(!s||typeof s!=='object'||!Array.isArray(s.list))return o;
 const from=+s.v||1,r={...o,...s,v:SCHEMA};
 /* v1 → v2: prefs added. Anyone upgrading from v1 already uses the app, so they skip onboarding. */
 const pr=s.prefs&&typeof s.prefs==='object'?s.prefs:{};
 r.prefs={...structuredClone(PREFS),...pr,reminders:{...PREFS.reminders,...(pr.reminders||{})}};
 if(from<2)r.prefs.onboarded=true;
 r.names={...DEF,...(s.names||{})};r.seals={...o.seals,...(s.seals||{})};
 if(r.me!=='a'&&r.me!=='b')r.me='a';
 if(!r.push||typeof r.push!=='object')r.push={};
 r.list=s.list.filter(p=>p&&typeof p==='object'&&p.id).map(p=>({kept:false,who:'both',note:'',...p}));
 return r;
}
let state=migrate(null);
try{state=migrate(JSON.parse(localStorage.getItem(KEY)||'null'))}catch(e){}
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){toast('Phone storage is full. Save a backup.')}};
const sync={put(){},del(){},meta(){}}; // live sync was removed; call sites kept as no-ops
const other=k=>k==='a'?'b':'a';
const sealName=k=>(state.seals?.[k]||(k==='a'?'ARAV':'JAN')).toUpperCase();
const monogram=()=>{const m=String(state.prefs?.monogram||'').trim().toUpperCase();if(/^\S{1,2}\s*♥\s*\S{1,2}$/.test(m))return m.replace(/\s*♥\s*/,' ♥ ');const mm=m.replace(/[^A-Z0-9]/g,'');return mm.length>=2?`${mm[0]} ♥ ${mm[1]}`:`${sealName('a')[0]} ♥ ${sealName('b')[0]}`};
const WAX=['crimson','rosegold','navy','emerald'];
MP.wax=()=>WAX.includes(state.prefs?.wax)?state.prefs.wax:'crimson';

/* dust */
if(!reduce){let h='';for(let i=0;i<14;i++)h+=`<i style="left:${Math.random()*100|0}%;top:${20+Math.random()*80|0}%;animation-duration:${6+Math.random()*8|0}s;animation-delay:-${Math.random()*10|0}s;--dx:${(Math.random()*40-20)|0}px"></i>`;$('dust').innerHTML=h}


/* bursts */
const PINKS=['#ff7aa2','#f7e4c2','#eec3aa','#ff4d7d','#ffd1dc'];
function burst(x,y,n=18,quiet,glyphs){if(reduce)return;if(!quiet)sfx('heart');
 for(let i=0;i<n;i++){const e=document.createElement('span');e.className='burst';e.textContent=glyphs?glyphs[i%glyphs.length]:i%4===3?'✦':'♥';e.style.color=PINKS[i%5];e.style.left=x-10+'px';e.style.top=y-10+'px';document.body.appendChild(e);
  const a=Math.random()*6.283,d=60+Math.random()*120,s=.6+Math.random()*1.1;
  e.animate([{transform:'translate3d(0,0,0) scale(.3)',opacity:1},{transform:`translate3d(${Math.cos(a)*d}px,${Math.sin(a)*d-50}px,0) scale(${s}) rotate(${Math.random()*90-45}deg)`,opacity:0}],{duration:650+Math.random()*350,easing:'cubic-bezier(.15,.8,.3,1)'}).onfinish=()=>e.remove()}}

/* floating emoji burst from the middle of the screen (reactions) */
MP.burstEmoji=(ch,n=14)=>{sfx('heart');burst(innerWidth/2,innerHeight*.55,n,true,[ch])};

/* sound toggle */
const SOUND_ON='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>';
const SOUND_OFF='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="m22 9-6 6M16 9l6 6"/></svg>';
const drawSound=()=>{const m=!!window.SFX?.muted;for(const id of['soundBtn','stSound']){$(id).innerHTML=m?SOUND_OFF:SOUND_ON;$(id).setAttribute('aria-label',m?'Sound off':'Sound on')}};
const toggleSound=()=>{if(window.SFX){SFX.setMuted(!SFX.muted);drawSound();if(!SFX.muted)sfx('chime')}};
$('soundBtn').onclick=toggleSound;$('stSound').onclick=toggleSound;
document.addEventListener('click',e=>{const b=e.target.closest('button');if(b&&!b.dataset.quiet)sfx('tap')},true);


/* ---------- overlay manager ----------
 * One stack for every sheet and the full-screen stage. Whatever opens last is on top (z-index = 30 + 10*depth),
 * the dimming veil always sits right under the top sheet, scroll lock = "stack not empty", and one history
 * sentinel lets the browser/iOS back gesture close the top overlay instead of leaving the app. */
const stack=[];let sentinel=false,suppressPop=0;
const isStage=el=>el.id==='stage';
function layout(){
 stack.forEach((el,i)=>{el.style.zIndex=30+i*10});
 const top=stack[stack.length-1],veil=$('veil');
 if(top&&!isStage(top)){veil.style.zIndex=30+(stack.length-1)*10-1;veil.classList.add('open')}else veil.classList.remove('open');
 document.documentElement.classList.toggle('lock',stack.length>0);
 document.body.classList.toggle('ovl',stack.length>0);
}
function openOverlay(el){
 if(stack.includes(el))return false;
 stack.push(el);el.classList.add(isStage(el)?'on':'open');layout();MP.emit('overlay:open',{el});
 if(!sentinel){try{history.pushState({mp:1},'');sentinel=true}catch(e){}}
 return true;
}
function closeOverlay(el){
 const i=stack.indexOf(el);if(i<0)return false;
 stack.splice(i,1);el.classList.remove('on','open');layout();MP.emit('overlay:close',{el});
 try{document.activeElement?.blur?.()}catch(e){}
 return true;
}
const closeTop=()=>{const t=stack[stack.length-1];return t?(t.id==='ed'?(closeOverlay(t)):closeOverlay(t)):false};
const closeAll=()=>{while(stack.length)closeOverlay(stack[stack.length-1])};
addEventListener('popstate',()=>{ // back gesture / hardware back: one overlay per press
 sentinel=false;if(!stack.length)return;
 const t=stack[stack.length-1];t.id==='stage'?closeStage():closeOverlay(t);
 if(stack.length){try{history.pushState({mp:1},'');sentinel=true}catch(e){}}
});
const show=el=>openOverlay(el),hide=()=>{const t=[...stack].reverse().find(e=>!isStage(e));if(t)closeOverlay(t)};
$('veil').onclick=()=>{const t=stack[stack.length-1];if(t&&!isStage(t)&&t.id!=='ed')closeOverlay(t)}; // the editor only closes with its ✕, so a stray tap never loses a draft
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{const sh=b.closest('.sheet');closeOverlay(sh)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&stack.length){const t=stack[stack.length-1];isStage(t)?closeStage():closeOverlay(t)}});
/* keyboard: keep the open sheet above the iOS keyboard and the field in view */
if(window.visualViewport){const vv=visualViewport,fit=()=>{const kb=Math.max(0,innerHeight-vv.height-vv.offsetTop);document.documentElement.style.setProperty('--kb',kb+'px');document.documentElement.style.setProperty('--vh',vv.height+'px')};vv.addEventListener('resize',fit);vv.addEventListener('scroll',fit);fit()}
document.addEventListener('focusin',e=>{if(e.target.matches?.('.sheet input,.sheet textarea'))setTimeout(()=>e.target.scrollIntoView?.({block:'center',behavior:'smooth'}),320)});

