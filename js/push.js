/* My promises · push: relay client, pairing, retry queue, subscription health, reminders, reactions,
 * delivery receipts and the "new version" prompt.
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules").
 * The globals below existed before and are used by other files/tests (names and behaviour kept).
 * Everything new lives in the IIFE further down as MP.push.*. */
'use strict';
/* ---------- push: relay client (globals) ---------- */
const hasRelay=()=>!!(state.push?.relay?.url&&state.push?.relay?.key);
/* paired = we can reach the partner's phone right now (a subscription the relay reported gone does not count) */
const paired=()=>!!(state.push?.partnerSub&&hasRelay()&&!state.push.partnerStale);
const standalone=()=>navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
const pushSupported=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
const parseRelay=v=>{v=(v||'').trim();let m=/^(https:\/\/\S+?)\/?[\s|#]+(\S{8,})$/.exec(v);if(m)return{url:m[1],key:m[2]};m=/^(\S{8,})$/.exec(v);return m&&!/^https?:/.test(v)?{url:RELAY_URL,key:m[1]}:null};
/* one POST to the relay. Resolves {ok, status (relay HTTP status, 0 = no network), gone, push (push service status), error, offline, retryAfter} */
async function pushTo(sub,msg){
 if(!sub||!hasRelay())return{ok:false,status:0};
 return MP.push.post('/send',{subscription:sub,...msg});
}
/* send to the partner: dedupes double taps, queues it when offline, marks a gone subscription (see MP.push.send) */
const notifyPartner=(title,body,url,tag)=>MP.push.send({title,body,url,tag});
const pairPayload=reply=>({w:state.me||'a',s:state.push.mySub,r:state.push.relay||undefined,b:reply?1:undefined,c:MP.push.couple()}); // b: this is the reply, nobody needs to answer it; c: shared couple id (reminders)
const pairLink=reply=>base()+'#pair='+b64u.enc(JSON.stringify(pairPayload(reply)));
function pushStatus(){MP.push.draw()}
async function enablePush(){ // onboarding calls this too: always resolves
 if(!pushSupported()||!standalone()&&!state.push.mySub){pushStatus();toast('Open the Home Screen app first');return false}
 let on=false;
 try{
  const perm=await Notification.requestPermission();if(perm!=='granted'){pushStatus();toast('Notifications were not allowed');return false}
  const reg=await navigator.serviceWorker.ready;
  let sub=await reg.pushManager.getSubscription();if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:MP.push.vapidKey()});
  const j=sub.toJSON?sub.toJSON():sub,changed=state.push.mySub?.endpoint!==j.endpoint;
  state.push.mySub=j;if(changed&&state.push.partnerSub)state.push.announced=false;save();toast('Notifications on ♥');on=true;
  if(state.push.partnerSub&&!state.push.announced)announceSelf();
  MP.push.syncReminders();
 }catch(e){toast('Could not turn on notifications')}
 pushStatus();return on;
}
async function announceSelf(){ // send our subscription back so the partner's phone pairs too (queued if offline)
 if(!state.push.mySub||!state.push.partnerSub)return;
 const r=await MP.push.send({title:'💞 Paired',body:`${state.names[state.me||'a']} is connected. Tap to finish pairing.`,url:pairLink(true),tag:'pair'},{quiet:true});
 if(r.ok){state.push.announced=true;save()}
 return r;
}
function applyPair(o,opts){return MP.push.applyPair(o,opts)}
const readPair=str=>{const m=/#pair=([A-Za-z0-9_-]+)/.exec(str||'');if(!m)return null;try{return JSON.parse(b64u.dec(m[1]))}catch(e){return null}};


(()=>{
const X=MP.push=MP.push||{};
const P=()=>{if(!state.push||typeof state.push!=='object')state.push={};return state.push};
const meK=()=>state.me||'a',partnerName=()=>state.names[other(meK())],myName=()=>state.names[meK()];
X.paired=paired;
X.vapidKey=()=>Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));

/* ---------- friendly wording ---------- */
const MSG={
 offline:'You’re offline — we’ll send it when you’re back ♥',
 retry:'Couldn’t reach the relay — we’ll keep trying ♥',
 stale:'Your partner needs to reopen the app to reconnect notifications',
 key:'The relay key was not accepted. Check it in Settings ▸ Notifications',
 busy:'Too many messages at once. We’ll send it in a minute ♥',
 fail:'Could not send a notification. Share the link instead',
};
X.MSG=MSG;
X.explain=r=>!r?MSG.fail:r.ok?'':r.queued?(r.offline?MSG.offline:r.status===429?MSG.busy:MSG.retry):(r.gone||r.stale)?MSG.stale:r.status===401?MSG.key:MSG.fail;

/* ---------- relay HTTP ---------- */
X.post=async(path,body)=>{
 const R=P().relay;if(!R||!R.url||!R.key)return{ok:false,status:0,error:'no relay'};
 if(navigator.onLine===false)return{ok:false,status:0,offline:true};
 let r,j={};
 try{r=await fetch(R.url+path,{method:'POST',headers:{'content-type':'application/json','x-app-key':R.key},body:JSON.stringify(body)})}
 catch(e){return{ok:false,status:0,offline:navigator.onLine===false}}
 try{j=await r.json()}catch(e){}
 if(r.status===401&&!P().relayBad){P().relayBad=true;save();X.draw()}else if(r.ok&&P().relayBad){P().relayBad=false;save()}
 return{ok:r.ok&&j.ok!==false,status:r.status,gone:!!j.gone,push:j.status,error:j.error,retryAfter:+(r.headers.get('retry-after')||j.retryAfter||0)};
};
/* worth trying again later? network trouble, rate limit, relay/push-service hiccup. Never auth/validation errors or a gone subscription. */
const retryable=r=>!r.ok&&!r.gone&&(r.status===0||r.status===429||r.status>=500||r.status===200&&(r.push===429||r.push>=500||!r.push));

/* ---------- retry queue: state.push.queue = [{msg, at, tries, next}] (persisted, deduped by tag, dropped after 3 days) ---------- */
const MAX_AGE=3*864e5,BASE=30e3,CAP=36e5;
const Q=()=>{const p=P();if(!Array.isArray(p.queue))p.queue=[];return p.queue};
X.queue=()=>Q().slice();
X.enqueue=(msg,r={})=>{const now=Date.now(),wait=Math.max(BASE,(r.retryAfter||0)*1000);
 P().queue=Q().filter(x=>x.msg.tag!==msg.tag);P().queue.push({msg,at:now,tries:0,next:now+wait});save();arm();X.draw()};
const backoff=t=>Math.min(CAP,BASE*2**Math.max(0,t-1));
let flushing=null,timer=0;
function arm(){clearTimeout(timer);const q=Q();if(!q.length)return;const n=Math.min(...q.map(x=>x.next||0));timer=setTimeout(()=>X.flush(),Math.max(1000,Math.min(CAP,n-Date.now())))}
/* send what is due (force: everything, e.g. we just came back online). One flush at a time, so nothing goes out twice. */
X.flush=(force)=>{
 if(flushing)return flushing;
 const run=(async()=>{let sent=0;
  try{
   const now=Date.now(),p=P();
   p.queue=Q().filter(x=>x&&x.msg&&now-(x.at||0)<MAX_AGE);
   if(!p.partnerSub){if(p.queue.length){p.queue=[];save()}return 0}
   if(p.partnerStale||!hasRelay()||navigator.onLine===false)return 0;
   for(const it of p.queue.slice()){
    if(!force&&(it.next||0)>Date.now())continue;
    const r=await pushTo(p.partnerSub,it.msg);
    if(r.ok){p.queue=Q().filter(x=>x!==it);sent++;if(it.msg.tag==='pair')p.announced=true;continue}
    if(r.gone){markStale();break}
    if(retryable(r)){it.tries=(it.tries||0)+1;it.next=Date.now()+Math.max(backoff(it.tries),(r.retryAfter||0)*1000);if(r.status===0||r.status===429)break;continue}
    p.queue=Q().filter(x=>x!==it); // rejected for good (bad key, bad request): drop it, the person can share the link
   }
  }finally{save();arm();X.draw()}
  if(sent)toast(sent===1?`Sent to ${partnerName()} ♥`:`${sent} messages sent to ${partnerName()} ♥`);
  return sent})();
 flushing=run;run.finally(()=>{if(flushing===run)flushing=null}); // cleared after assignment (the body may finish synchronously)
 return run;
};
function markStale(){const p=P();if(p.partnerStale)return;p.partnerStale=true;save();X.draw();setTimeout(()=>toast(MSG.stale),0)} // after the caller's own toast

/* ---------- sending to the partner ---------- */
const recent=new Map(); // tag|title -> {t, promise}: a double tap (or a second caller) never sends twice
/* msg {title, body, url, tag}; opts {queue=true, quiet=false}. Resolves {ok, queued, offline, gone, stale, status, message}. */
X.send=(msg,{queue=true,quiet=false}={})=>{
 const p=P();
 if(!p.partnerSub||!hasRelay())return Promise.resolve({ok:false,status:0,unpaired:true});
 if(p.partnerStale)return Promise.resolve({ok:false,status:0,stale:true,message:MSG.stale});
 const k=(msg.tag||'')+'|'+msg.title,hit=recent.get(k);
 if(hit&&Date.now()-hit.t<8000)return hit.promise;
 const pr=(async()=>{
  const r=await pushTo(p.partnerSub,msg);
  if(r.ok){if(msg.tag&&Q().some(x=>x.msg.tag===msg.tag)){P().queue=Q().filter(x=>x.msg.tag!==msg.tag);save()}return r}
  if(r.gone){markStale();r.stale=true}
  else if(queue&&retryable(r)){X.enqueue(msg,r);r.queued=true}
  r.message=X.explain(r);
  if(r.queued&&!quiet)setTimeout(()=>toast(r.message),0); // after the caller's own toast: the honest status wins
  return r})();
 recent.set(k,{t:Date.now(),promise:pr});
 return pr;
};
X.notify=notifyPartner;

/* "Sealed forever ♥": the stage emits promise:sealed when the final seal lands */
MP.on('promise:sealed',({p,fromLetter}={})=>{
 if(!p||!fromLetter||!paired())return;
 const to=partnerName();
 X.send({title:'Sealed forever ♥',body:`${myName()} sealed your promise`,url:linkFor(p),tag:'p-'+p.id}).then(r=>{if(r.ok)toast(`${to} was notified ♥`)});
});

/* ---------- couple id (shared by both phones via the pair link; names the reminder records on the Worker) ---------- */
const COUPLE_RE=/^[A-Za-z0-9_-]{16,64}$/;
X.couple=()=>{const p=P();if(!COUPLE_RE.test(p.coupleId||'')){const b=crypto.getRandomValues(new Uint8Array(16));let s='';for(const x of b)s+=String.fromCharCode(x);p.coupleId=btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');save()}return p.coupleId};

/* ---------- pairing (idempotent) ---------- */
const sameSub=(a,b)=>!!a&&!!b&&a.endpoint===b.endpoint&&JSON.stringify(a.keys||{})===JSON.stringify(b.keys||{});
X.applyPair=(o,{silent}={})=>{
 if(!o||!o.s||!o.s.endpoint||!/^https:\/\//.test(o.s.endpoint)||(o.w!=='a'&&o.w!=='b'))return false;
 const p=P(),same=sameSub(p.partnerSub,o.s),meNow=other(o.w);
 const rl=o.r&&o.r.url&&o.r.key?{url:String(o.r.url).replace(/\/$/,''),key:String(o.r.key)}:null;
 // the relay travels with the link: learn it if we have none, if ours was rejected, or from a link the partner shared on purpose (key rotation)
 const takeRelay=!!rl&&(!hasRelay()||p.relayBad||!o.b&&(rl.url!==p.relay.url||rl.key!==p.relay.key));
 const c=COUPLE_RE.test(o.c||'')?o.c:null,takeCouple=!!c&&(!COUPLE_RE.test(p.coupleId||'')||c<p.coupleId); // smallest id wins: both phones converge whatever order links arrive in
 if(same&&state.me===meNow&&!takeRelay&&!takeCouple&&(!o.b||p.announced)){ // the same link again: nothing changes, nothing is sent twice
  if(!silent)toast(`Already paired with ${state.names[o.w]} ✓`);
  if(p.mySub&&!p.announced)announceSelf();
  return true;
 }
 p.partnerSub=o.s;
 if(!same){p.partnerStale=false;p.announced=!!o.b}else if(o.b)p.announced=true;
 state.me=meNow;
 if(takeRelay){p.relay=rl;p.relayBad=false}
 if(takeCouple)p.coupleId=c;
 save();render();X.draw();
 if(!silent)toast(`Paired with ${state.names[o.w]} ✓`);
 if(p.mySub&&!p.announced)announceSelf();else if(!p.mySub&&!silent)setTimeout(()=>toast('Now enable notifications in ⚙️'),2500);
 X.syncReminders();X.flush(true);
 return true;
};
/* share a fresh pairing link (first pairing and "Re-pair": e.g. after a reinstall or a new relay key) */
X.sharePair=async()=>{
 if(!P().mySub){toast('Turn on notifications first');return}
 const url=pairLink();
 try{if(navigator.share){await navigator.share({title:'Pair with me 💞',text:`💞 ${myName()} wants to pair notifications`,url});return}}catch(e){if(e&&e.name==='AbortError')return}
 try{await navigator.clipboard.writeText(url);toast('Pairing link copied. Send it to your love')}catch(e){prompt('Copy this link',url)}
};
/* forget the partner on this phone: subscription, couple id, queue, and our reminders on the Worker */
X.unpair=async()=>{
 const p=P(),c=p.coupleId,who=meK(),reg=p.reg;
 const name=partnerName();
 for(const k of['partnerSub','partnerStale','announced','coupleId','reg'])delete p[k];
 p.queue=[];
 if(reg&&reg.c)(p.unreg=p.unreg||[]).push({c:reg.c,w:reg.w});
 else if(c)(p.unreg=p.unreg||[]).push({c,w:who});
 save();render();X.draw();toast(`Unpaired from ${name}`);
 await X.syncReminders();
 return true;
};

/* ---------- subscription health: on launch and when the app comes back ---------- */
let healthBusy=null;
X.health=()=>{if(healthBusy)return healthBusy;const run=(async()=>{
 try{
  const p=P();
  if(!pushSupported()||!standalone()||!p.mySub||Notification.permission!=='granted')return'skip';
  const reg=await navigator.serviceWorker.ready;
  let sub=await reg.pushManager.getSubscription(),j=sub&&(sub.toJSON?sub.toJSON():sub);
  if(!j||!j.endpoint){sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:X.vapidKey()});j=sub.toJSON?sub.toJSON():sub}
  if(sameSub(p.mySub,j))return'ok';
  p.mySub=j;p.announced=false;save(); // a new subscription: tell the partner's phone automatically (queued if offline)
  if(p.partnerSub)await announceSelf();
  await X.syncReminders();X.draw();
  return'changed';
 }catch(e){return'error'}
})();healthBusy=run;run.finally(()=>{if(healthBusy===run)healthBusy=null});return run};

/* ---------- reminders (daily love reminder + anniversary), registered on the Worker ---------- */
const DEF_REM={daily:false,time:'08:00',anniversary:false};
const roundTime=t=>{const m=/^(\d{1,2}):(\d{2})/.exec(t||'');if(!m)return'08:00';let mins=(+m[1]*60+ +m[2]);mins=Math.round(mins/30)*30%1440;return String(mins/60|0).padStart(2,'0')+':'+String(mins%60).padStart(2,'0')};
X.reminders=()=>{const r={...DEF_REM,...(state.prefs?.reminders||{})};r.time=roundTime(r.time);return r};
X.setReminders=async(ch)=>{
 if(!state.prefs||typeof state.prefs!=='object')state.prefs={};
 state.prefs.reminders={...X.reminders(),...ch};state.prefs.reminders.time=roundTime(state.prefs.reminders.time);save();
 const r=await X.syncReminders();X.draw(r);return r;
};
const regBody=()=>{const R=X.reminders(),p=P();return{coupleId:X.couple(),who:meK(),subscription:p.mySub,
 prefs:{daily:!!R.daily,time:R.time,anniversary:!!R.anniversary&&!!state.since,since:state.since||'',names:{a:state.names.a,b:state.names.b}},app:base()}};
let syncing=null;
/* make the Worker match this phone: one /register when something changed, /unregister when both are off. Never writes when nothing changed. */
X.syncReminders=()=>{
 if(syncing)return syncing.then(()=>X.syncReminders());
 syncing=(async()=>{
  const p=P();
  if(!hasRelay())return{ok:false,reason:'relay'};
  if(Array.isArray(p.unreg)&&p.unreg.length){
   for(const u of p.unreg.slice()){const r=await X.post('/unregister',{coupleId:u.c,who:u.w});if(r.ok||r.status>=400&&r.status<500&&r.status!==429)p.unreg=p.unreg.filter(x=>x!==u);else break}
   save();
  }
  const R=X.reminders(),want=!!p.mySub&&!!p.partnerSub&&(R.daily||R.anniversary&&!!state.since); // a couple feature: needs pairing (the couple id)
  if(!want){
   if(!p.reg)return{ok:true,off:true};
   const r=await X.post('/unregister',{coupleId:p.reg.c,who:p.reg.w});
   if(r.ok){delete p.reg;save()}return r;
  }
  const body=regBody(),sig=JSON.stringify(body);
  if(p.reg&&p.reg.sig===sig)return{ok:true,unchanged:true};
  if(p.reg&&(p.reg.c!==body.coupleId||p.reg.w!==body.who)){const u=await X.post('/unregister',{coupleId:p.reg.c,who:p.reg.w});if(!u.ok)return u;delete p.reg;save()}
  const r=await X.post('/register',body);
  if(r.ok){p.reg={c:body.coupleId,w:body.who,sig};save()}
  return r;
 })().finally(()=>{syncing=null});
 return syncing;
};

/* ---------- reactions: ❤️ 🤗 💋 on a sealed promise ---------- */
const RX={heart:['❤️','a heart'],hug:['🤗','a hug'],kiss:['💋','a kiss']};
X.react=async(p,kind)=>{
 if(!p||!RX[kind])return{ok:false};
 if(!paired())return{ok:false,unpaired:true,message:P().partnerStale?MSG.stale:'Pair with your partner to send reactions'};
 const [ch,word]=RX[kind],at=Date.now();
 const url=base()+'#rx='+b64u.enc(JSON.stringify({id:p.id,k:kind,from:meK(),at}));
 return X.send({title:`${ch} ${myName()} sent you ${word}`,body:`“${String(p.text||'').slice(0,80)}”`,url,tag:`rx-${p.id}-${kind}`});
};
const readLink=(kind,str)=>{const m=new RegExp('#'+kind+'=([A-Za-z0-9_-]+)').exec(str||'');if(!m)return null;try{const o=JSON.parse(b64u.dec(m[1]));return o&&typeof o==='object'?o:null}catch(e){return null}};
MP.links=MP.links||{};
MP.links.rx=str=>{
 const o=readLink('rx',str);if(!o||!RX[o.k]||(o.from!=='a'&&o.from!=='b'))return false;
 const at=+o.at||Date.now(),p=state.list.find(q=>q.id===o.id);
 if(p){if(!Array.isArray(p.reactions))p.reactions=[];
  if(!p.reactions.some(x=>x.k===o.k&&x.from===o.from&&x.at===at)){p.reactions.push({k:o.k,from:o.from,at});save();try{render()}catch(e){}}}
 const [ch,word]=RX[o.k];
 try{MP.burstEmoji(ch)}catch(e){}
 toast(`${state.names[o.from]||'Your love'} sent you ${word} ${ch}`);
 return true;
};

/* ---------- delivery receipts: "💌 Amazing Jan opened your promise" (once per promise per direction) ---------- */
MP.on('letter:opened',({L}={})=>{
 if(!L||!L.p||!L.p.id||L.from===meK()||!paired())return;
 const p=P(),key=L.p.id+':'+meK();
 p.rcpt=Array.isArray(p.rcpt)?p.rcpt:[];
 if(p.rcpt.includes(key))return;
 p.rcpt.push(key);if(p.rcpt.length>300)p.rcpt=p.rcpt.slice(-300);save();
 const url=base()+'#rcpt='+b64u.enc(JSON.stringify({id:L.p.id,from:meK(),at:Date.now()}));
 X.send({title:`💌 ${myName()} opened your promise`,body:`“${String(L.p.text||'').slice(0,80)}”`,url,tag:'rcpt-'+L.p.id},{quiet:true});
});
MP.links.rcpt=str=>{
 const o=readLink('rcpt',str);if(!o||!o.id||(o.from!=='a'&&o.from!=='b'))return false;
 const p=state.list.find(q=>q.id===o.id);
 if(p&&!p.openedAt){p.openedAt=+o.at||Date.now();save();try{render()}catch(e){}}
 toast(`💌 ${state.names[o.from]||'Your love'} opened your promise`);
 return true;
};

/* ---------- Settings ▸ Notifications (AREA:push-settings) ---------- */
const css=document.createElement('style');css.id='mpPushCss';
css.textContent=`#st [hidden]{display:none!important}
.mpRow{display:flex;gap:10px;margin-top:8px}.mpRow>*{flex:1;min-width:0}
.mpConfirm{margin-top:8px;padding:12px;border:1px solid var(--line);border-radius:18px;background:rgba(255,255,255,.03)}
.mpConfirm p{margin:0 0 10px;font-size:14px;color:var(--ink)}
.mpDanger{color:#ffb3c4!important;border-color:rgba(255,122,162,.35)!important}
.mpTgl{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:48px;font-size:15px;font-weight:600;color:var(--ink);cursor:pointer}
.mpTgl input{appearance:none;-webkit-appearance:none;flex:0 0 auto;width:51px;height:31px;margin:0;border-radius:999px;background:rgba(245,227,195,.16);border:1px solid var(--line);position:relative;transition:background var(--t-med,.2s)}
.mpTgl input::after{content:"";position:absolute;top:2px;left:2px;width:25px;height:25px;border-radius:50%;background:#f7ede8;transition:transform var(--t-med,.2s) cubic-bezier(.3,1.3,.6,1)}
.mpTgl input:checked{background:#c9776f}.mpTgl input:checked::after{transform:translateX(20px)}
.mpTgl input:disabled{opacity:.45}.mpTgl input:focus-visible{outline:2px solid var(--champ);outline-offset:3px}
.mpTime{display:flex;align-items:center;gap:10px;margin:2px 0 6px}.mpTime label{flex:1;font-size:14px;color:var(--muted)}.mpTime select{flex:0 0 auto;width:auto;min-height:44px}
.mpUpd{position:fixed;z-index:95;left:50%;top:calc(10px + env(safe-area-inset-top));transform:translate3d(-50%,0,0);display:flex;align-items:center;gap:12px;max-width:calc(100vw - 24px);padding:6px 6px 6px 16px;border-radius:999px;background:#2a1f23;border:1px solid var(--line);color:var(--champ);font-size:14px;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,.35)}
.mpUpd span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mpUpd button{min-height:44px;padding:0 18px;flex:0 0 auto}`;
document.head.appendChild(css);
const fmtTime=v=>{const[h,m]=v.split(':').map(Number);return`${(h%12)||12}:${String(m).padStart(2,'0')} ${h<12?'am':'pm'}`};
{const sel=$('remTime');if(sel&&!sel.options.length){let h='';for(let i=0;i<48;i++){const v=String(i/2|0).padStart(2,'0')+':'+(i%2?'30':'00');h+=`<option value="${v}">${fmtTime(v)}</option>`}sel.innerHTML=h}}
let unpairAsk=false;
/* redraws the whole Notifications block; r = the last reminders sync result (for its note) */
X.draw=(r)=>{
 const p=P(),el=$('pushState');if(!el)return;
 const partner=esc(partnerName());
 let t;
 if(!pushSupported()||!(standalone()||p.mySub))t=(/iPhone|iPad/.test(navigator.userAgent)&&!standalone())?'Add this app to your Home Screen first (Share ▸ Add to Home Screen), then open it from there to turn on notifications.':'Notifications are not supported here. They need the Home Screen app on iOS 16.4 or newer.';
 else if(typeof Notification!=='undefined'&&Notification.permission==='denied')t='Notifications are blocked. Allow them in iPhone Settings ▸ Notifications ▸ My promises.';
 else if(!p.mySub)t='Notifications are off on this phone.';
 else t='Notifications are on ✓ ';
 if(p.mySub)t+=p.partnerSub?(p.partnerStale?`<br>${esc(MSG.stale)}.`:`<b>Paired with ${partner} ✓</b>`):'Not paired yet: tap “Pair with partner” and send them the link.';
 const n=Q().length;if(n&&p.partnerSub)t+=`<br>${n} message${n===1?'':'s'} waiting to send.`;
 if(!hasRelay())t+=' <br>Relay not set up: paste the relay code below.';
 else if(p.relayBad)t+=`<br>${esc(MSG.key)}.`;
 el.innerHTML=t;
 const on=$('pushOn'),pb=$('pairBtn');
 if(on)on.disabled=!pushSupported();
 if(pb){pb.disabled=!p.mySub;pb.textContent=p.partnerSub?'Re-pair':'Pair with partner'}
 const ub=$('unpairBox');if(ub){ub.hidden=!p.partnerSub;if(!p.partnerSub)unpairAsk=false;$('unpairAsk').hidden=!unpairAsk;$('unpairBtn').hidden=unpairAsk;$('unpairQ').textContent=`Unpair from ${partnerName()}? Notifications and reminders between your phones stop until you pair again.`}
 // reminders
 const R=X.reminders(),ready=!!p.mySub&&hasRelay()&&!!p.partnerSub,d=$('remDaily'),a=$('remAnniv');if(!d)return;
 d.checked=!!R.daily;a.checked=!!R.anniversary&&!!state.since;$('remTime').value=R.time;
 d.disabled=!ready;a.disabled=!ready||!state.since;$('remTime').disabled=!ready||!R.daily&&!R.anniversary;
 let note='';
 if(!ready)note=p.mySub&&hasRelay()?'Pair with your partner to get reminders.':'Turn on notifications (and the relay) to get reminders.';
 else if(!state.since)note='Set “Together since” above to get an anniversary reminder.';
 if(r&&!r.ok)note=r.offline?MSG.offline:r.status===501?'Reminders are not set up on the relay yet.':r.status===401?MSG.key:'Couldn’t reach the relay — we’ll try again when you reopen the app ♥';
 else if(r&&r.ok&&!r.unchanged)note=R.daily||R.anniversary?`Saved ♥ ${R.daily?`Every day at ${fmtTime(R.time)} (India time).`:''}${R.anniversary&&state.since?' On your anniversary too.':''}`:'Reminders are off.';
 $('remNote').textContent=note;
};
const on=(id,ev,f)=>{const e=$(id);if(e)e.addEventListener(ev,f)};
on('pushOn','click',enablePush);
on('pairBtn','click',()=>X.sharePair());
on('relaySave','click',()=>{const r=parseRelay($('relayIn').value);if(!r){toast('Relay code looks like: https://… KEY');return}P().relay=r;P().relayBad=false;save();X.draw();toast('Relay saved ♥');X.syncReminders();X.flush(true)});
on('unpairBtn','click',()=>{unpairAsk=true;X.draw();setTimeout(()=>$('unpairNo')?.focus({preventScroll:true}),30)});
on('unpairNo','click',()=>{unpairAsk=false;X.draw();$('unpairBtn')?.focus({preventScroll:true})});
on('unpairYes','click',()=>{unpairAsk=false;X.unpair()});
on('remDaily','change',e=>X.setReminders({daily:e.target.checked}));
on('remAnniv','change',e=>X.setReminders({anniversary:e.target.checked}));
on('remTime','change',e=>X.setReminders({time:e.target.value}));
MP.on('settings:open',()=>{unpairAsk=false;X.draw()});
/* names / "together since" / who-is-who may have changed: re-register only if the registration differs (no write otherwise) */
MP.on('overlay:close',({el}={})=>{if(el&&el.id==='st')X.syncReminders()});
MP.on('state:replaced',()=>{X.draw();X.syncReminders()});

/* ---------- launch / back online / back in front ---------- */
MP.on('boot',()=>setTimeout(()=>{X.flush(true);X.health();X.syncReminders()},1200)); // after the splash, off the critical path
addEventListener('online',()=>{X.flush(true);X.syncReminders()});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState!=='visible')return;X.flush();X.health();X.checkUpdate()});

/* ---------- service worker: registration, messages, "a new version is ready" ---------- */
let wantReload=false,reloading=false,swReg=null,lastCheck=0;
X.showUpdate=reg=>{
 if(!reg||!reg.waiting||document.getElementById('mpUpd'))return;
 const d=document.createElement('div');d.id='mpUpd';d.className='mpUpd';d.setAttribute('role','status');d.setAttribute('aria-live','polite');
 d.innerHTML='<span>A new version is ready ♥</span><button type="button" class="gold" id="mpUpdBtn">Refresh</button>';
 d.querySelector('button').onclick=e=>{
  const w=reg.waiting;e.currentTarget.disabled=true;e.currentTarget.textContent='Refreshing…';
  if(!w){location.reload();return}
  wantReload=true;w.postMessage({type:'SKIP_WAITING'});
  if(typeof ServiceWorker!=='undefined'&&w instanceof ServiceWorker)setTimeout(()=>{if(!reloading){reloading=true;location.reload()}},4000); // in case controllerchange never comes
 };
 document.body.appendChild(d);
};
/* watch a registration for a version that finished installing while another one controls the page */
X.watchUpdates=reg=>{
 const ctl=()=>!!navigator.serviceWorker?.controller;
 if(reg.waiting&&ctl())X.showUpdate(reg);
 const track=w=>{if(!w)return;w.addEventListener('statechange',()=>{if(w.state==='installed'&&ctl())X.showUpdate(reg)})};
 track(reg.installing);
 reg.addEventListener('updatefound',()=>track(reg.installing));
};
X.checkUpdate=()=>{if(swReg&&Date.now()-lastCheck>30*60e3){lastCheck=Date.now();swReg.update().catch(()=>{})}};
if('serviceWorker' in navigator){
 navigator.serviceWorker.addEventListener('message',e=>{const d=e.data||{};
  const u=String(d.letter||d.url||'');if(!u)return;
  if(d.type==='push'&&stack.length){toast('💌 A new message arrived. Tap the notification');return} // never interrupt someone mid-stamp
  handleUrl(u)});
 /* reload once, only after the person tapped Refresh (the first install's clients.claim() never reloads) */
 navigator.serviceWorker.addEventListener('controllerchange',()=>{if(!wantReload||reloading)return;reloading=true;location.reload()});
 navigator.serviceWorker.register('sw.js').then(reg=>{swReg=reg;lastCheck=Date.now();X.watchUpdates(reg)}).catch(()=>{});
}
})();
