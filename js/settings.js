/* My promises · settings: settings sheet, wax seal + monogram, backup/restore, focus management
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules").
 * Existing globals kept: meSel, drawMe, openSettings. Everything new lives in the IIFE below as MP.settings.*. */
'use strict';
/* settings */
let meSel='a';
const drawMe=()=>{$('meSeg').innerHTML=[['a',state.names.a],['b',state.names.b]].map(([v,t])=>`<button type="button" data-me="${v}" aria-pressed="${meSel===v}">${esc(t)}</button>`).join('')};
$('meSeg').onclick=e=>{const b=e.target.closest('button');if(b){meSel=b.dataset.me;drawMe();b.parentNode.querySelector(`[data-me="${meSel}"]`)?.focus({preventScroll:true})}};
/* open the sheet once (a double tap never refills the fields under your fingers); settings:open fires once per open, after the fields are filled */
const openSettings=()=>{const st=$('st');if(stack.includes(st))return;MP.settings.fill();if(show(st))MP.emit('settings:open')};
$('setBtn').onclick=openSettings;$('nA').onclick=openSettings;$('nB').onclick=openSettings;

(()=>{
const S=MP.settings=MP.settings||{};
const st=$('st');
const WAXES=['crimson','rosegold','navy','emerald'],WAX_NAME={crimson:'Crimson',rosegold:'Rose gold',navy:'Navy',emerald:'Emerald'};
const BACKUP_VERSION=1; // backup file envelope: {...state (schema v), backupVersion, exportedAt, moments:{id:dataURL}}

/* ---------- monogram helpers ---------- */
const letters=v=>Array.from(String(v||'').toUpperCase().replace(/[^\p{L}\p{N}]/gu,'')).slice(0,2).join('');
const initial=k=>Array.from(sealName(k))[0]||(k==='a'?'A':'J');
/* stored form "A ♥ J" → ['A','J']; '' → the seal initials */
const monoParts=()=>{const m=String(state.prefs?.monogram||'').split('♥').map(letters);return m.length===2&&m[0]&&m[1]?m:[initial('a'),initial('b')]};
S.monogramFrom=(a,b,seals=state.seals)=>{a=letters(a);b=letters(b);const da=Array.from(String(seals?.a||'A').toUpperCase())[0],db=Array.from(String(seals?.b||'J').toUpperCase())[0];
 if(!a)a=da;if(!b)b=db;return a===da&&b===db?'':`${a} ♥ ${b}`};
let monoDirty=false;
const pickedWax=()=>st.querySelector('input[name=wax]:checked')?.value||'crimson';
const previewMono=()=>`${letters($('monoA').value)||initial('a')} ♥ ${letters($('monoB').value)||initial('b')}`;
let prevRaf=0;
S.preview=()=>{cancelAnimationFrame(prevRaf);prevRaf=requestAnimationFrame(()=>{
 const host=$('waxPrev'),wax=pickedWax(),mono=previewMono();
 host.dataset.wax=wax;host.setAttribute('aria-label',`Seal preview: ${WAX_NAME[wax]} wax, monogram ${mono.replace('♥','and')}`);
 let el=null;try{if(window.Envelope?.thumb)el=Envelope.thumb({monogram:mono,wax,width:120})}catch(e){}
 if(!el){el=document.createElement('div');el.className='waxFallback';el.textContent=mono}
 host.replaceChildren(el);
})};

/* ---------- fill the sheet from state ---------- */
S.fill=()=>{
 $('na').value=state.names.a;$('nb').value=state.names.b;$('sa').value=sealName('a');$('sb').value=sealName('b');$('since').value=state.since||'';
 meSel=state.me||'a';drawMe();
 try{$('relayIn').value=typeof hasRelay==='function'&&hasRelay()?state.push.relay.url+' '+state.push.relay.key:''}catch(e){}
 try{typeof pushStatus==='function'&&pushStatus()}catch(e){}
 const w=MP.wax?MP.wax():'crimson';st.querySelectorAll('input[name=wax]').forEach(r=>{r.checked=r.value===w});
 const [a,b]=monoParts();$('monoA').value=a;$('monoB').value=b;monoDirty=false;
 S.preview();
};
st.querySelectorAll('input[name=wax]').forEach(r=>r.addEventListener('change',S.preview));
for(const id of['monoA','monoB'])$(id).addEventListener('input',e=>{const v=letters(e.target.value);if(v!==e.target.value)e.target.value=v;monoDirty=true;S.preview()});
/* until the monogram is customised it follows the seal names as you type them */
for(const [id,k] of[['sa','monoA'],['sb','monoB']])$(id).addEventListener('input',()=>{if(monoDirty||state.prefs?.monogram)return;$(k).value=Array.from($(id).value.trim().toUpperCase())[0]||'';S.preview()});

st.addEventListener('submit',e=>{e.preventDefault();
 state.names={a:$('na').value.trim()||DEF.a,b:$('nb').value.trim()||DEF.b};
 state.seals={a:$('sa').value.trim().toUpperCase()||'ARAV',b:$('sb').value.trim().toUpperCase()||'JAN'};
 state.since=$('since').value||'';state.me=meSel;
 state.prefs=state.prefs||{};
 state.prefs.wax=WAXES.includes(pickedWax())?pickedWax():'crimson';
 state.prefs.monogram=S.monogramFrom($('monoA').value,$('monoB').value,state.seals);
 save();closeOverlay(st);render();toast('Saved ♥');
});

/* ---------- focus: first field on open, Tab trapped, focus back to the opener ---------- */
const FOCUSABLE='a[href],button,input,select,textarea,[tabindex]';
const focusables=root=>[...root.querySelectorAll(FOCUSABLE)].filter(el=>!el.disabled&&el.tabIndex>=0&&!el.closest('[inert],[hidden]')&&(el.getClientRects().length||el.classList.contains('st-sr'))&&getComputedStyle(el).visibility!=='hidden');
S.focusables=focusables;
/* Tab / Shift+Tab never leave the top overlay (settings, onboarding, or any other overlay that opts in with data-trap) */
document.addEventListener('keydown',e=>{
 if(e.key!=='Tab'||!stack.length)return;
 const top=stack[stack.length-1];if(top!==st&&!top.hasAttribute('data-trap'))return;
 const f=focusables(top);if(!f.length){e.preventDefault();return}
 const i=f.indexOf(document.activeElement);
 if(e.shiftKey&&(i<=0)){e.preventDefault();f[f.length-1].focus()}
 else if(!e.shiftKey&&(i<0||i===f.length-1)){e.preventDefault();f[0].focus()}
});
/* Safari does not focus a tapped button, so remember the last tapped control as the opener */
let lastTap=null;
document.addEventListener('pointerdown',e=>{lastTap=e.target.closest?.('button,a,[role=button],label')||null},true);
const finePointer=()=>matchMedia('(hover:hover) and (pointer:fine)').matches;
let opener=null,openedAt=-1e9;
/* a double tap on ⚙️ must not land its second tap on the veil and close the sheet it just opened */
document.addEventListener('click',e=>{if(e.target.id==='veil'&&stack[stack.length-1]===st&&performance.now()-openedAt<450){e.stopPropagation();e.preventDefault()}},true);
MP.on('overlay:open',({el})=>{if(el!==st)return;openedAt=performance.now();
 const a=document.activeElement;opener=a&&a!==document.body&&!st.contains(a)?a:lastTap&&!st.contains(lastTap)?lastTap:null;
 st.scrollTop=0;
 /* a keyboard/mouse user lands in the first field; on a phone we focus the title so the iOS keyboard does not pop up */
 const target=finePointer()?$('na'):$('stTitle');try{target.focus({preventScroll:true})}catch(e){}
});
MP.on('overlay:close',({el})=>{if(el!==st)return;const o=opener;opener=null;
 setTimeout(()=>{if(stack.length||!o||!o.isConnected||document.activeElement&&document.activeElement!==document.body)return;try{o.focus({preventScroll:true})}catch(e){}},0)});

/* ---------- backup ---------- */
let photosP=null; // photos are read when the sheet opens, so the Save backup tap can download right away (iOS needs the tap)
const exportPhotos=()=>{try{return typeof MP.moments?.exportAll==='function'?Promise.resolve(MP.moments.exportAll()).catch(()=>({})):Promise.resolve({})}catch(e){return Promise.resolve({})}};
MP.on('settings:open',()=>{photosP=exportPhotos();photosP.then(p=>{photosP.v=p||{}})});
S.backupData=async()=>{const moments=photosP?.v||await(photosP||exportPhotos())||{};
 return{...JSON.parse(JSON.stringify(state)),backupVersion:BACKUP_VERSION,exportedAt:new Date().toISOString(),moments}};
const download=(obj)=>{const b=new Blob([JSON.stringify(obj)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(b);const d=new Date();a.download=`my-promises-backup-${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}.json`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),5000)};
$('bkBtn').onclick=async()=>{
 try{const data=photosP&&photosP.v?{...JSON.parse(JSON.stringify(state)),backupVersion:BACKUP_VERSION,exportedAt:new Date().toISOString(),moments:photosP.v}:await S.backupData();
  download(data);const n=Object.keys(data.moments||{}).length;
  $('bkNote').textContent=`Backup created${n?` with ${n} photo${n===1?'':'s'}`:''}. Save it to iCloud Drive.`}
 catch(e){$('bkNote').textContent='Could not create the backup. Try again.'}
};

/* ---------- restore ----------
 * Accepts: v1 saves (no v, sigA/sigB images, code, no prefs), v2 saves, and backup files ({...state, backupVersion, moments}).
 * Everything goes through migrate(). Rules:
 *  - promises: add the ones this phone does not have; for ones it has, fill in missing marks (mA/mB/sigA/sigB) and sealedAt.
 *  - names, seals, since: taken from the backup only while this phone still has the defaults (a fresh install).
 *  - prefs (wax, monogram, reminders): taken from the backup only while this phone still has the default prefs. onboarded is never changed.
 *  - me, code and push stay as they are on this phone (the file may come from the partner's phone).
 *  - photos (moments) go to MP.moments.importAll when that module exists. */
const DEF_PREFS={wax:'crimson',monogram:'',reminders:{daily:false,time:'08:00',anniversary:false}};
const isDefPrefs=p=>!p||((p.wax||'crimson')==='crimson'&&!p.monogram&&!p.reminders?.daily&&!p.reminders?.anniversary&&(p.reminders?.time||'08:00')==='08:00');
S.isDefaultPrefs=isDefPrefs;
S.parseBackup=text=>{let d;try{d=JSON.parse(text)}catch(e){return null}
 if(!d||typeof d!=='object'||Array.isArray(d))return null;
 const src=d.state&&typeof d.state==='object'&&Array.isArray(d.state.list)?d.state:d;
 if(!Array.isArray(src.list))return null;
 const {backupVersion,exportedAt,moments,...rest}=src===d?d:src;
 const photos=(src===d?moments:d.moments)||null;
 return{state:migrate(rest),photos:photos&&typeof photos==='object'&&!Array.isArray(photos)?photos:null,backupVersion:+(d.backupVersion||0),from:+(src.v||1)};
};
const MARKS=['mA','mB','sigA','sigB'];
S.mergeBackup=b=>{
 const r={added:0,updated:0,names:false,prefs:false};const byId=new Map(state.list.map(p=>[p.id,p]));
 for(const p of b.state.list){if(!p||!p.id||typeof p.text!=='string'||!p.text)continue;
  const mine=byId.get(p.id);
  if(!mine){state.list.push(p);byId.set(p.id,p);r.added++;continue}
  let ch=false;for(const k of MARKS)if(!mine[k]&&p[k]){mine[k]=p[k];ch=true}
  if(!mine.moment&&p.moment&&typeof p.moment==='object'){mine.moment=p.moment;ch=true}
  if(ch){if(!mine.sealedAt&&p.sealedAt)mine.sealedAt=p.sealedAt;else if(!mine.sealedAt&&typeof sealed==='function'&&sealed(mine))mine.sealedAt=Date.now();r.updated++}
 }
 if(state.names.a===DEF.a&&state.names.b===DEF.b&&(b.state.names.a!==DEF.a||b.state.names.b!==DEF.b)){state.names={...b.state.names};r.names=true}
 if(sealName('a')==='ARAV'&&sealName('b')==='JAN'&&(b.state.seals.a!=='ARAV'||b.state.seals.b!=='JAN')){state.seals={...b.state.seals};r.names=true}
 if(!state.since&&b.state.since){state.since=b.state.since;r.names=true}
 if(isDefPrefs(state.prefs)&&!isDefPrefs(b.state.prefs)){const on=!!state.prefs?.onboarded;
  state.prefs={...state.prefs,...b.state.prefs,reminders:{...DEF_PREFS.reminders,...(b.state.prefs.reminders||{})},onboarded:on};r.prefs=true}
 return r;
};
S.restoreText=async text=>{
 const b=S.parseBackup(text);if(!b)throw new Error('format');
 const r=S.mergeBackup(b);r.photos=0;
 if(b.photos&&Object.keys(b.photos).length&&typeof MP.moments?.importAll==='function'){
  try{const n=await MP.moments.importAll(b.photos);r.photos=typeof n==='number'?n:Object.keys(b.photos).length}catch(e){r.photosFailed=true}}
 save();render();
 if(stack.includes(st))S.fill();
 MP.emit('state:replaced',{restored:r,from:b.from,backupVersion:b.backupVersion});
 return r;
};
S.restoreMessage=r=>{let t=`Restored ${r.added} promise${r.added===1?'':'s'}.`;
 if(r.updated)t+=` Updated ${r.updated}.`;if(r.photos)t+=` ${r.photos} photo${r.photos===1?'':'s'}.`;
 if(r.photosFailed)t+=' The photos could not be restored.';return t};
$('rsIn').onchange=async e=>{const f=e.target.files[0];if(!f)return;
 try{
  if(f.size>40*1024*1024)throw new Error('size');
  const r=await S.restoreText(await f.text());$('bkNote').textContent=S.restoreMessage(r);if(r.added||r.updated)toast('Restored ♥');
 }catch(err){$('bkNote').textContent=err&&err.message==='size'?'That file is too big to be a My promises backup.':'That file is not a My promises backup. Choose the .json file you saved with “Save backup”.'}
 e.target.value=''};

/* replay the welcome tour */
$('obAgain').onclick=()=>{closeOverlay(st);setTimeout(()=>MP.onboarding?.open?.({replay:true}),MP.T?.med||200)};
})();
