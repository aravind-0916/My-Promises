/* My promises · onboarding: three-card welcome tour on the very first launch (owner: settings)
 * Shown when this phone has no promises, prefs.onboarded is false and the app was not opened from a link
 * (#letter=, #pair= or any MP.links kind). Upgraded v1 saves have prefs.onboarded=true (see migrate), so they never see it.
 * Override: localStorage['ourPromises.onboarded']==='1' also counts as onboarded (used by the test helper).
 * API: MP.onboarding.open({replay}), .close(), .shouldShow(), .markDone(), .isOpen(). Emits 'onboarding:done' {how, replay}. */
'use strict';
(()=>{
const O=MP.onboarding=MP.onboarding||{};
const FLAG='ourPromises.onboarded',N=3;
let ob=null,track=null,cards=[],idx=0,navLock=0,settleT=0,raf=0,done=true,replay=false,dirty=false;
const q=s=>ob.querySelector(s);
const flagged=()=>{try{return localStorage.getItem(FLAG)==='1'}catch(e){return false}};
O.shouldShow=()=>!state.prefs?.onboarded&&!(state.list&&state.list.length)&&!flagged();
O.markDone=()=>{state.prefs=state.prefs||{};if(!state.prefs.onboarded){state.prefs.onboarded=true;save()}};
O.isOpen=()=>!!ob&&stack.includes(ob);

/* little drawings, no images to download */
const INK='<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="7" y="19" width="50" height="32" rx="9" fill="#2a1d21" stroke="rgba(245,227,195,.4)" stroke-width="1.5"/><rect x="13" y="25" width="38" height="20" rx="6" fill="#1f4fbf"/><ellipse cx="25" cy="30" rx="8" ry="2.6" fill="#fff" opacity=".22"/></svg>';
const THUMB='<svg viewBox="0 0 64 64" fill="none" stroke="#7da0ff" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M20 50c-4-5-7-11-7-19 0-11 8-19 19-19s19 8 19 19c0 6-1 11-3 15"/><path d="M26 50c-3-5-6-11-6-19 0-7 5-12 12-12s12 5 12 12c0 6-1 10-3 14"/><path d="M32 52c-3-6-5-13-5-21 0-3 2-6 5-6s5 3 5 6c0 6-1 11-3 15"/><path d="M32 31v12"/></svg>';
const WAXC={crimson:['#e0486e','#9b1236','#5e0a20'],rosegold:['#f7cfc0','#c98b7b','#8a5148'],navy:['#5a7cc8','#1f3366','#0d1838'],emerald:['#46c995','#13704d','#063a27']};
const seal=(w,id)=>{const c=WAXC[w]||WAXC.crimson;return`<svg viewBox="0 0 64 64" aria-hidden="true"><defs><radialGradient id="${id}" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="${c[0]}"/><stop offset=".6" stop-color="${c[1]}"/><stop offset="1" stop-color="${c[2]}"/></radialGradient></defs><path d="M32 6c4 0 5 3 8 4s6-2 9 1 0 6 3 8 6 3 6 7-3 5-3 8 3 5 2 8-5 3-7 6 0 6-4 8-6-1-9 0-4 4-8 4-5-3-8-4-6 2-9-1 0-6-3-8-6-3-6-7 3-5 3-8-3-5-2-8 5-3 7-6 0-6 4-8 6 1 9 0 4-4 8-4z" fill="url(#${id})"/><circle cx="32" cy="32" r="15" fill="none" stroke="rgba(255,220,230,.45)" stroke-width="1.2"/><path d="M32 41c-7-5-10-9-8-13 2-3 6-3 8 0 2-3 6-3 8 0 2 4-1 8-8 13z" fill="#f7e4c2" opacity=".9"/></svg>`};
const ENV=w=>`<svg viewBox="0 0 54 38" aria-hidden="true"><rect x="1" y="1" width="52" height="36" rx="3" fill="#f2c6ba"/><path d="M1 2l26 19L53 2" fill="none" stroke="#c98b7b" stroke-width="1.6"/><circle cx="27" cy="21" r="7" fill="${(WAXC[w]||WAXC.crimson)[1]}"/></svg>`;

function build(){
 ob=document.createElement('div');ob.id='ob';ob.setAttribute('role','dialog');ob.setAttribute('aria-modal','true');ob.setAttribute('aria-labelledby','obH1');ob.dataset.trap='';
 const card=(n,inner)=>`<section class="ob-card" aria-roledescription="slide" aria-label="${n} of ${N}"><div class="ob-in">${inner}</div></section>`;
 ob.innerHTML=`<div class="ob-top"><button type="button" class="ob-skip" id="obSkip">Skip</button></div>
<div class="ob-track" id="obTrack">${
 card(1,`<div class="ob-art" id="obArt" aria-hidden="true"></div><p class="ob-kick">Welcome</p><h2 id="obH1" tabindex="-1">Your promise book, sealed with your thumbprints</h2><p>Write down the promises you make each other, press your thumbprints, stamp your seals and keep every one in a wax‑sealed envelope.</p>`)}${
 card(2,`<p class="ob-kick">How sealing works</p><h2 id="obH2" tabindex="-1">Ink, thumb, seal</h2><ol class="ob-steps"><li>${INK}<span>Tap the ink pad</span></li><li>${THUMB}<span>Press your thumb</span></li><li id="obSealIco"></li></ol><div class="ob-both" id="obBoth"></div><p>Apart? Send it, and your love adds their seal on their own phone.</p>`)}${
 card(3,`<p class="ob-kick">Make it yours</p><h2 id="obH3" tabindex="-1">This phone belongs to…</h2>
<fieldset class="ob-who"><legend class="st-sr">This phone belongs to</legend>
<div class="ob-person"><label class="ob-pick"><input type="radio" name="obMe" value="a"><span class="ob-tick" aria-hidden="true"></span>His phone</label><input class="field" id="obNa" maxlength="24" autocomplete="off" aria-label="His name"></div>
<div class="ob-person"><label class="ob-pick"><input type="radio" name="obMe" value="b"><span class="ob-tick" aria-hidden="true"></span>Her phone</label><input class="field" id="obNb" maxlength="24" autocomplete="off" aria-label="Her name"></div>
</fieldset>
<div class="ob-push"><button type="button" class="ghost" id="obPush">Turn on notifications</button><p class="hint" id="obPushNote" aria-live="polite"></p></div>`)}
</div>
<div class="ob-foot"><button type="button" class="ghost ob-back" id="obBack">Back</button><div class="ob-dots" aria-hidden="true"><i></i><i></i><i></i></div><button type="button" class="gold ob-next" id="obNext">Next</button></div>
<p class="st-sr" aria-live="polite" id="obLive"></p>`;
 document.body.appendChild(ob);
 track=q('#obTrack');cards=[...ob.querySelectorAll('.ob-card')];
 q('#obSkip').onclick=()=>finish('skip');
 q('#obBack').onclick=()=>go(idx-1);
 q('#obNext').onclick=()=>idx>=N-1?finish('start'):go(idx+1);
 q('#obPush').onclick=turnOnPush;
 ob.addEventListener('input',e=>{if(e.target.matches('#obNa,#obNb'))dirty=true});
 ob.addEventListener('change',e=>{if(e.target.name==='obMe')dirty=true});
 ob.addEventListener('keydown',e=>{if(e.target.matches('input[type=text],input:not([type]),textarea'))return;
  if(e.key==='ArrowRight'){e.preventDefault();go(idx+1)}else if(e.key==='ArrowLeft'){e.preventDefault();go(idx-1)}});
 /* the current card follows the swipe (scroll-snap); Next/Back lock it briefly so a smooth scroll does not flicker the index */
 track.addEventListener('scroll',()=>{
  clearTimeout(settleT);settleT=setTimeout(()=>{navLock=0;sync()},140);
  if(raf||performance.now()<navLock)return;raf=requestAnimationFrame(()=>{raf=0;if(performance.now()>=navLock)sync()});
 },{passive:true});
 addEventListener('resize',()=>{if(O.isOpen())track.scrollLeft=idx*track.clientWidth});
 MP.on('overlay:close',({el})=>{if(el===ob&&!done)finish('dismiss')}); // Escape, back gesture
}
const sync=()=>{const i=Math.round(track.scrollLeft/Math.max(1,track.clientWidth));if(i!==idx)setIdx(i)};
function setIdx(i){
 i=Math.max(0,Math.min(N-1,i));const changed=i!==idx;idx=i;
 cards.forEach((c,k)=>{const on=k===i;c.setAttribute('aria-hidden',String(!on));c.inert=!on});
 ob.querySelectorAll('.ob-dots i').forEach((d,k)=>d.classList.toggle('on',k===i));
 const back=q('#obBack'),next=q('#obNext');
 if(i===0&&document.activeElement===back)next.focus({preventScroll:true});
 back.hidden=i===0;next.textContent=i===N-1?'Start ♥':'Next';
 ob.setAttribute('aria-labelledby','obH'+(i+1));
 if(changed)q('#obLive').textContent=`Step ${i+1} of ${N}: ${q('#obH'+(i+1)).textContent}`;
 if(i===N-1)pushNote();
}
function go(i){
 i=Math.max(0,Math.min(N-1,i));if(i===idx)return;
 navLock=performance.now()+700;setIdx(i);
 const left=i*track.clientWidth;
 try{track.scrollTo({left,behavior:reduce?'auto':'smooth'})}catch(e){track.scrollLeft=left}
}
O.go=i=>ob&&go(i);
O.index=()=>idx;

function pushNote(){
 const el=q('#obPushNote'),btn=q('#obPush');if(!el)return;
 const P=state.push||{};
 const sup=typeof pushSupported==='function'?pushSupported():('PushManager' in window&&'Notification' in window);
 const home=typeof standalone==='function'?standalone():navigator.standalone===true;
 if(P.mySub){el.innerHTML='<b>Notifications are on ✓</b> You will hear when your love sends a promise.';btn.textContent='Notifications are on ✓'}
 else if(!sup||!home)el.textContent='Notifications need the Home Screen app (iOS 16.4 or newer): tap Share ▸ Add to Home Screen, then open My promises from your Home Screen. You can turn them on later in ⚙️ Settings.';
 else if(typeof Notification!=='undefined'&&Notification.permission==='denied')el.textContent='Notifications are blocked. Allow them in iPhone Settings ▸ Notifications ▸ My promises.';
 else el.textContent='Get a gentle nudge when your love sends you a promise to seal.';
}
async function turnOnPush(){
 const btn=q('#obPush'),fn=window.enablePush;
 if(typeof fn!=='function'){pushNote();return}
 btn.disabled=true;btn.setAttribute('aria-busy','true');
 try{await fn()}catch(e){}
 btn.disabled=false;btn.removeAttribute('aria-busy');pushNote();
}

function finish(how){
 if(done)return;done=true;
 if(how==='start'||dirty){
  const a=q('#obNa').value.trim(),b=q('#obNb').value.trim();state.names={a:a||DEF.a,b:b||DEF.b};
  const me=q('input[name=obMe]:checked')?.value;if(me==='a'||me==='b')state.me=me;
 }
 state.prefs=state.prefs||{};state.prefs.onboarded=true;save();
 if(stack.includes(ob))closeOverlay(ob);
 render();
 MP.emit('onboarding:done',{how,replay});
 if(how==='start'&&!replay)setTimeout(()=>toast(`Welcome, ${state.names[state.me||'a']} ♥`),MP.T?.slow||320);
 setTimeout(()=>{if(!stack.length)try{$('addBtn').focus({preventScroll:true})}catch(e){}},0);
}
O.close=()=>finish('skip');

O.open=({replay:r=false}={})=>{
 if(O.isOpen())return false;
 if(!ob)build();
 replay=!!r;done=false;dirty=false;
 q('#obNa').value=state.names.a;q('#obNb').value=state.names.b;
 ob.querySelectorAll('input[name=obMe]').forEach(x=>{x.checked=x.value===(state.me||'a')});
 const w=MP.wax?MP.wax():'crimson',art=q('#obArt');
 let env=null;try{if(window.Envelope?.thumb)env=Envelope.thumb({monogram:monogram(),wax:w,width:190})}catch(e){}
 if(!env){env=document.createElement('div');env.innerHTML=seal(w,'obwA');env.firstChild.style.width='120px'}
 const fl=document.createElement('div');fl.className='ob-float';fl.appendChild(env);art.replaceChildren(fl);
 q('#obSealIco').innerHTML=`${seal(w,'obwS')}<span>Stamp your seal</span>`;
 q('#obBoth').innerHTML=`${ENV(w)}<span>When you have <b>both</b> sealed, your promise closes in a wax envelope, forever ♥</span>`;
 q('#obPush').textContent='Turn on notifications';
 idx=-1;setIdx(0);track.scrollLeft=0;q('#obLive').textContent='';
 openOverlay(ob);
 try{q('#obH1').focus({preventScroll:true})}catch(e){}
 return true;
};

/* first launch: decide once at boot (before the URL hash is handled) */
MP.on('boot',()=>{
 let link=false;try{link=typeof isAppLink==='function'?isAppLink(location.hash):/^#[a-z]+=/i.test(location.hash)}catch(e){}
 if(state.prefs?.onboarded)return;
 if(link||(state.list&&state.list.length)){setTimeout(O.markDone,0);return} // opened from a link, or an existing user: never show it
 if(O.shouldShow())O.open();
});
})();
