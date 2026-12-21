/* My promises · push: push relay client and pairing
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
/* ---------- push: relay client ---------- */
const hasRelay=()=>!!(state.push?.relay?.url&&state.push?.relay?.key);
const paired=()=>!!(state.push?.partnerSub&&hasRelay());
const standalone=()=>navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
const pushSupported=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
const parseRelay=v=>{v=(v||'').trim();let m=/^(https:\/\/\S+?)\/?[\s|#]+(\S{8,})$/.exec(v);if(m)return{url:m[1],key:m[2]};m=/^(\S{8,})$/.exec(v);return m&&!/^https?:/.test(v)?{url:RELAY_URL,key:m[1]}:null};
async function pushTo(sub,msg){ // resolves {ok,status,gone}
 if(!sub||!hasRelay())return{ok:false,status:0};
 try{const r=await fetch(state.push.relay.url+'/send',{method:'POST',headers:{'content-type':'application/json','x-app-key':state.push.relay.key},body:JSON.stringify({subscription:sub,...msg})});
  const j=await r.json().catch(()=>({}));return{ok:r.ok&&j.ok!==false,status:r.status,gone:!!j.gone}}catch(e){return{ok:false,status:0}}
}
const notifyPartner=(title,body,url,tag)=>pushTo(state.push?.partnerSub,{title,body,url,tag});
const pairPayload=reply=>({w:state.me||'a',s:state.push.mySub,r:state.push.relay||undefined,b:reply?1:undefined}); // b: this is the reply, nobody needs to answer it
const pairLink=reply=>base()+'#pair='+b64u.enc(JSON.stringify(pairPayload(reply)));
function pushStatus(){
 const P=state.push||{},el=$('pushState');if(!el)return;
 let t;
 if(!pushSupported()||!(standalone()||P.mySub))t=(/iPhone|iPad/.test(navigator.userAgent)&&!standalone())?'Add this app to your Home Screen first (Share ▸ Add to Home Screen), then open it from there to turn on notifications.':'Notifications are not supported here. They need the Home Screen app on iOS 16.4 or newer.';
 else if(typeof Notification!=='undefined'&&Notification.permission==='denied')t='Notifications are blocked. Allow them in iPhone Settings ▸ Notifications ▸ My promises.';
 else if(!P.mySub)t='Notifications are off on this phone.';
 else t='Notifications are on ✓ ';
 if(P.mySub)t+=(P.partnerSub?`<b>Paired with ${esc(state.names[other(state.me||'a')])} ✓</b>`:'Not paired yet: tap “Pair with partner” and send them the link.');
 if(!hasRelay())t+=' <br>Relay not set up: paste the relay code below.';
 el.innerHTML=t;
 $('pushOn').disabled=!pushSupported();$('pairBtn').disabled=!P.mySub;
}
async function enablePush(){
 if(!pushSupported()||!standalone()&&!state.push.mySub){pushStatus();toast('Open the Home Screen app first');return}
 try{
  const perm=await Notification.requestPermission();if(perm!=='granted'){pushStatus();toast('Notifications were not allowed');return}
  const reg=await navigator.serviceWorker.ready;
  const key=Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  let sub=await reg.pushManager.getSubscription();if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  state.push.mySub=sub.toJSON?sub.toJSON():sub;save();toast('Notifications on ♥');
  if(state.push.partnerSub&&!state.push.announced)announceSelf();
 }catch(e){toast('Could not turn on notifications')}
 pushStatus();
}
async function announceSelf(){ // send our subscription back so the partner's phone pairs too
 if(!state.push.mySub||!state.push.partnerSub)return;
 const r=await pushTo(state.push.partnerSub,{title:'💞 Paired',body:`${state.names[state.me||'a']} is connected. Tap to finish pairing.`,url:pairLink(true),tag:'pair'});
 if(r.ok){state.push.announced=true;save()}
}
function applyPair(o,{silent}={}){
 if(!o||!o.s||!o.s.endpoint||!/^https:\/\//.test(o.s.endpoint)||(o.w!=='a'&&o.w!=='b'))return false;
 const P=state.push;P.partnerSub=o.s;P.announced=o.b?true:P.announced&&P.partnerSub?.endpoint===o.s.endpoint;
 state.me=other(o.w);
 const rl=o.r&&o.r.url&&o.r.key?{url:String(o.r.url).replace(/\/$/,''),key:String(o.r.key)}:null;if(rl&&!hasRelay())P.relay=rl;
 save();render();pushStatus();
 if(!silent)toast(`Paired with ${state.names[o.w]} ✓`);
 if(P.mySub&&!P.announced)announceSelf();else if(!P.mySub&&!silent)setTimeout(()=>toast('Now enable notifications in ⚙️'),2500);
 return true;
}
const readPair=str=>{const m=/#pair=([A-Za-z0-9_-]+)/.exec(str||'');if(!m)return null;try{return JSON.parse(b64u.dec(m[1]))}catch(e){return null}};


$('pushOn').onclick=enablePush;
$('pairBtn').onclick=async()=>{if(!state.push.mySub)return;const url=pairLink();
 try{if(navigator.share){await navigator.share({title:'Pair with me 💞',text:`💞 ${state.names[state.me||'a']} wants to pair notifications`,url});return}}catch(e){if(e&&e.name==='AbortError')return}
 try{await navigator.clipboard.writeText(url);toast('Pairing link copied. Send it to your love')}catch(e){prompt('Copy this link',url)}};
$('relaySave').onclick=()=>{const r=parseRelay($('relayIn').value);if(!r){toast('Relay code looks like: https://… KEY');return}state.push.relay=r;save();pushStatus();toast('Relay saved ♥')};


/* service worker: registration and messages (a tapped notification, or a push that arrived while the app is open) */
if('serviceWorker' in navigator){
 navigator.serviceWorker.addEventListener('message',e=>{const d=e.data||{};
  const u=String(d.letter||d.url||'');if(!u)return;
  if(d.type==='push'&&stack.length){toast('💌 A new message arrived. Tap the notification');return} // never interrupt someone mid-stamp
  handleUrl(u)});
 navigator.serviceWorker.register('sw.js').catch(()=>{});
}
