/* My promises · settings: settings sheet, backup/restore
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
/* settings */
let meSel='a';
const drawMe=()=>{$('meSeg').innerHTML=[['a',state.names.a],['b',state.names.b]].map(([v,t])=>`<button type="button" data-me="${v}" aria-pressed="${meSel===v}">${esc(t)}</button>`).join('')};
$('meSeg').onclick=e=>{const b=e.target.closest('button');if(b){meSel=b.dataset.me;drawMe()}};
const openSettings=()=>{$('na').value=state.names.a;$('nb').value=state.names.b;$('sa').value=sealName('a');$('sb').value=sealName('b');$('since').value=state.since||'';meSel=state.me||'a';drawMe();$('relayIn').value=hasRelay()?state.push.relay.url+' '+state.push.relay.key:'';pushStatus();show($('st'))};
$('setBtn').onclick=openSettings;$('nA').onclick=openSettings;$('nB').onclick=openSettings;
$('st').addEventListener('submit',e=>{e.preventDefault();state.names={a:$('na').value.trim()||DEF.a,b:$('nb').value.trim()||DEF.b};state.seals={a:$('sa').value.trim().toUpperCase()||'ARAV',b:$('sb').value.trim().toUpperCase()||'JAN'};state.since=$('since').value||'';state.me=meSel;save();closeOverlay($('st'));render();toast('Saved ♥')});
$('bkBtn').onclick=()=>{const b=new Blob([JSON.stringify(state)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(b);const d=new Date();a.download=`my-promises-backup-${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}.json`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),5000);$('bkNote').textContent='Backup created. Save it to iCloud Drive.'};
$('rsIn').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const d=JSON.parse(await f.text());if(!Array.isArray(d.list))throw 0;const ids=new Set(state.list.map(p=>p.id));let n=0;d.list.forEach(p=>{if(p&&p.id&&p.text&&!ids.has(p.id)){state.list.push({kept:false,who:'both',note:'',...p});n++}});save();render();$('bkNote').textContent=`Restored ${n} promise${n===1?'':'s'}.`}catch(_){$('bkNote').textContent='That file is not a My promises backup.'}e.target.value=''};

