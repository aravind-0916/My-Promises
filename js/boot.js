/* My promises · boot: start-up wiring and the window.MP test surface
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
/* boot */
drawSound();
render();
{const h=location.hash;if(/#(letter|pair)=/.test(h)){history.replaceState(history.state,'',location.pathname+location.search);handleUrl(h)}} // consumed once: a reload never replays it
addEventListener('hashchange',()=>{const h=location.hash;if(/#(letter|pair)=/.test(h)){history.replaceState(history.state,'',location.pathname+location.search);handleUrl(h)}});
/* messages from the service worker: a tapped notification, or a push that arrived while the app is open */
if('serviceWorker' in navigator){
 navigator.serviceWorker.addEventListener('message',e=>{const d=e.data||{};
  const u=String(d.letter||d.url||'');if(!u)return;
  if(d.type==='push'&&stack.length){toast('💌 A new message arrived. Tap the notification');return} // never interrupt someone mid-stamp
  handleUrl(u)});
 navigator.serviceWorker.register('sw.js').catch(()=>{});
}
pushStatus();
Object.defineProperties(MP,Object.getOwnPropertyDescriptors({get state(){return state},set state(v){state=migrate(v)},migrate,pack,unpack,b64u,mergeLetter,readLetter,readPair,handleUrl,receive,markImage,genPrint,genSeal,newSeed,sealed,hasMark,openOverlay,closeOverlay,closeTop,closeAll,stack:()=>stack.map(e=>e.id),linkFor,pairLink,applyPair,pushTo,render,save,openEditor,fitEnv,closeStage}));
