/* My promises · boot: start-up wiring and the window.MP test surface
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
/* boot */
drawSound();
render();
/* a link in the URL is consumed once (removed before handling) so a reload never replays it */
const takeHash=()=>{const h=location.hash;if(isAppLink(h)){history.replaceState(history.state,'',location.pathname+location.search);handleUrl(h)}};
addEventListener('hashchange',takeHash);
MP.emit('boot');
takeHash();
pushStatus();
Object.defineProperties(MP,Object.getOwnPropertyDescriptors({get state(){return state},set state(v){state=migrate(v)},migrate,pack,unpack,b64u,mergeLetter,readLetter,readPair,handleUrl,receive,markImage,genPrint,genSeal,newSeed,sealed,hasMark,openOverlay,closeOverlay,closeTop,closeAll,stack:()=>stack.map(e=>e.id),linkFor,pairLink,applyPair,pushTo,render,save,openEditor,fitEnv,closeStage}));
