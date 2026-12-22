const C='my-promises-v12';
importScripts('sw-files.js'); // self.PRECACHE: every file the app needs offline
const FILES=self.PRECACHE;
const FONT_HOSTS=['fonts.googleapis.com','fonts.gstatic.com'];
/* Updates: a new version installs in the background and then WAITS, so nobody loses a half-stamped promise.
 * The app shows "A new version is ready ♥ · Refresh"; tapping it posts {type:'SKIP_WAITING'}.
 * The very first install has nothing to replace, so it activates at once. */
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)).then(()=>{if(!self.registration.active)return self.skipWaiting()}))});
self.addEventListener('message',e=>{if(e.data&&e.data.type==='SKIP_WAITING')self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
/* Network-first for this site's own files (offline: the cache). Cross-origin requests (the push relay, anything else)
 * are never intercepted; only the Google Fonts files are cached so the handwriting still shows offline. */
self.addEventListener('fetch',e=>{
 const r=e.request;if(r.method!=='GET')return;
 const u=new URL(r.url),same=u.origin===self.location.origin;
 if(!same&&!FONT_HOSTS.includes(u.hostname))return;
 e.respondWith(fetch(r).then(res=>{if(res.ok){const cp=res.clone();caches.open(C).then(c=>c.put(r,cp))}return res}).catch(()=>caches.match(r,{ignoreSearch:same}).then(x=>x||(same&&r.mode==='navigate'?caches.match('index.html'):x)||Response.error())));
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
