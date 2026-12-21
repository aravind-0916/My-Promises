const C='my-promises-v11';
const FILES=['./','index.html','css/sheets.css','css/editor.css','css/settings.css','css/stage.css','js/core.js','js/marks.js','js/letters.js','js/balloons.js','js/home.js','js/editor.js','js/stage.js','js/push.js','js/settings.js','js/boot.js','sound.js','envelope.js','manifest.json','icon-180.png','icon-512.png'];
const CACHE_HOSTS=[location.host,'fonts.googleapis.com','fonts.gstatic.com'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=='GET'||!CACHE_HOSTS.includes(u.host))return; // relay calls go straight to the network
 e.respondWith(fetch(e.request).then(r=>{if(r.ok){const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||caches.match('index.html'))));
});

/* ---- Web Push ---- */
self.addEventListener('push',e=>{
 let d={};try{d=e.data?e.data.json():{}}catch(_){d={title:'My promises',body:e.data?e.data.text():''}}
 const title=d.title||'My promises',url=d.url||'./';
 e.waitUntil((async()=>{
  // tell an open app right away (it applies pairing / merges sealed letters), but always show a notification: iOS requires it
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
