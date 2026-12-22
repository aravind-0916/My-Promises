const C='my-promises-v19'; // bump on every release
const FILES=['./','index.html','app.js','sound.js','envelope.js',
 'js/splash.js','js/motion.js','js/store.js','js/art.js','js/art-worker.js','js/fx.js','js/mailbox.js','js/invite.js','js/sync.js','js/ux.js','js/features.js','js/debug.js',
 'fonts/caveat-latin.woff2','fonts/caveat-latin-ext.woff2','fonts/playfair-latin.woff2','fonts/playfair-latin-ext.woff2','fonts/playfair-italic-latin.woff2','fonts/playfair-italic-latin-ext.woff2',
 'manifest.json','icon-180.png','icon-512.png'];
const abs=f=>new URL(f,self.location.href).href;
const V='?v='+C.split('-v')[1]; // index.html loads its scripts with this release's number

/* A release is one unit: every file is fetched fresh at install and served from this version's cache, so it is never
 * half old and half new. A new version waits until the user taps "Refresh" (message {type:'skip'}). */
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES.map(f=>new Request(abs(f),{cache:'reload'})))))});
self.addEventListener('activate',e=>{e.waitUntil((async()=>{
 const keys=await caches.keys();
 await Promise.all(keys.filter(k=>k.startsWith('my-promises-')&&k!==C).map(k=>caches.delete(k)));
 await self.clients.claim();
})())});
self.addEventListener('message',e=>{if(e.data&&e.data.type==='skip')self.skipWaiting()});
self.addEventListener('fetch',e=>{
 const req=e.request,u=new URL(req.url);
 if(req.method!=='GET'||u.origin!==new URL(self.location.href).origin)return; // the relay (and anything else) goes to the network
 u.hash='';u.search='';
 let key=u.href;
 if(!FILES.some(f=>abs(f)===key))return;
 if(req.mode==='navigate'){if(key===abs('./'))key=abs('index.html')}
 else{const q=new URL(req.url).search;if(q&&q!==V)return} // navigations ignore the query; files only answer to this release's ?v=
 e.respondWith(caches.open(C).then(c=>c.match(key)).then(r=>r||fetch(req)));
});

/* ---- Web Push ---- */
self.addEventListener('push',e=>{
 let d={};try{d=e.data?e.data.json():{}}catch(_){d={title:'My promises',body:e.data?e.data.text():''}}
 const title=d.title||'My promises',url=d.url||'./';
 e.waitUntil((async()=>{
  // tell an open app right away (it applies pairing / merges sealed letters), but always show a notification: iOS requires it
  // keep what arrived: the app applies it when next opened, even if the notification is never tapped
  if(d.url)try{const box=await caches.open('mp-inbox');await box.put(new URL('inbox/'+Date.now()+'-'+Math.random().toString(36).slice(2),self.location.href).href,new Response(d.url))}catch(_){}
  const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  await self.registration.showNotification(title,{body:d.body||'',icon:'icon-180.png',badge:'icon-180.png',tag:d.tag||'mp',renotify:true,data:{url}});
  for(const c of cs)c.postMessage({type:'push',url,title,body:d.body||''});
 })());
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 const url=(e.notification.data&&e.notification.data.url)||'./';
 e.waitUntil((async()=>{
  const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const c of cs){ // an app window is already open: hand it the link and bring it forward
   if(c.url.startsWith(self.registration.scope)){c.postMessage({type:'open',letter:url});try{await c.focus()}catch(_){}return}
  }
  if(self.clients.openWindow)await self.clients.openWindow(url);
 })());
});
/* the push service replaced the subscription: subscribe again and let an open app tell the partner (else it does on next launch) */
self.addEventListener('pushsubscriptionchange',e=>{
 e.waitUntil((async()=>{
  try{const o=e.oldSubscription&&e.oldSubscription.options;if(!e.newSubscription&&o&&o.applicationServerKey)await self.registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:o.applicationServerKey})}catch(_){}
  for(const c of await self.clients.matchAll({type:'window',includeUncontrolled:true}))c.postMessage({type:'subscription'});
 })());
});
