/* My promises · letters: the letter element, share links, merge, URL handling
 * Classic script sharing the page's global scope with the other js/*.js files (see ARCHITECTURE.md "Modules"). */
'use strict';
/* the agreement letter */
const fmt=t=>new Date(t).toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'});
const whoLabel=(w,N)=>w==='a'?`${N.a} promises`:w==='b'?`${N.b} promises`:'We both promise';
function letterEl(p,N=state.names){
 const el=document.createElement('div');el.className='ltr';
 const mk=k=>{const src=markOf(p,k);return`<div class="lmark">${src?`<img src="${esc(src)}" alt="Seal of ${esc(N[k])}">`:`<div class="blank">awaiting seal</div>`}<span>${esc(N[k])}</span></div>`};
 el.innerHTML=`<div class="lh">Our Promise</div><div class="lorn">♥</div><div class="lwho">${esc(whoLabel(p.who,N))}</div><div class="ltxt">${esc(p.text)}</div>${p.note?`<p class="lnote">${esc(p.note)}</p>`:''}<div class="lmarks">${mk('a')}${mk('b')}</div><div class="ldate">${p.sealedAt?'Sealed '+fmt(p.sealedAt):'Written '+fmt(p.created)}</div>`;
 return el;
}


/* share links: the whole letter travels inside the link (thumbprints/seals are rebuilt from tiny seeds) */
const b64u={
 enc:s=>{const u=new TextEncoder().encode(s);let b='';for(const c of u)b+=String.fromCharCode(c);return btoa(b).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')},
 dec:s=>{const b=atob(s.replace(/-/g,'+').replace(/_/g,'/'));return new TextDecoder().decode(Uint8Array.from(b,c=>c.charCodeAt(0)))}};
const pack=(p,from)=>({v:1,id:p.id,t:p.text,n:p.note||'',w:p.who,c:p.created,z:p.sealedAt||0,f:from,na:state.names.a,nb:state.names.b,sa:sealName('a'),sb:sealName('b'),A:p.mA||0,B:p.mB||0});
const unpack=o=>({p:{id:o.id,text:o.t,note:o.n,who:o.w,created:o.c,sealedAt:o.z||undefined,kept:false,mA:o.A||undefined,mB:o.B||undefined},from:o.f,names:{a:o.na,b:o.nb},seals:{a:o.sa,b:o.sb}});
const base=()=>location.origin+location.pathname;
const linkFor=p=>base()+'#letter='+b64u.enc(JSON.stringify(pack(p,state.me||'a')));
async function shareLetter(p,why){
 const me=state.me||'a',to=state.names[other(me)],url=linkFor(p);
 const text=why==='sign'?`💌 ${state.names[me]} sent you a promise to seal`:`💌 A sealed promise for you, ${to}`;
 try{if(navigator.share){await navigator.share({title:'A promise for you 💌',text,url});return}}catch(e){if(e&&e.name==='AbortError')return}
 try{await navigator.clipboard.writeText(text+'\n'+url);toast('Link copied. Paste it to '+to)}catch(e){prompt('Copy this link',url)}
}


function readLetter(str){const m=/#letter=([A-Za-z0-9_-]+)/.exec(str||'');if(!m)return null;try{const o=JSON.parse(b64u.dec(m[1]));if(!o||!o.id||typeof o.t!=='string')return null;return unpack(o)}catch(e){return null}}
function mergeLetter(L){
 let p=state.list.find(q=>q.id===L.p.id);
 if(!p){p={...L.p};for(const k of['mA','mB','sealedAt'])if(!p[k])delete p[k];state.list.push(p)}
 else{for(const k of['mA','mB'])if(L.p[k]&&!hasMark(p,k[1].toLowerCase()))p[k]=L.p[k]}
 if(sealed(p)&&!p.sealedAt)p.sealedAt=L.p.sealedAt||Date.now();
 save();return p;
}


/* every way a link can arrive goes through here */
/* other modules register more link kinds: MP.links.<kind> = str => boolean (handled). Kinds are the name before "=" in "#kind=…". */
MP.links=MP.links||{};
const LINK_RE=/#([a-z]+)=[A-Za-z0-9_-]/;
const isAppLink=str=>{const m=LINK_RE.exec(str||'');return!!m&&(m[1]==='letter'||m[1]==='pair'||typeof MP.links[m[1]]==='function')};
function handleUrl(str){
 const P=readPair(str);if(P){const ok=applyPair(P);if(!ok)toast('That pairing link is not valid');return ok}
 const L=readLetter(str);if(L){receive(L);return true}
 const m=LINK_RE.exec(str||'');if(m&&typeof MP.links[m[1]]==='function'){try{return!!MP.links[m[1]](str)}catch(e){console.error(e);return false}}
 return false;
}
$('letterGo').onclick=()=>{const v=$('letterIn').value;if(!/#(letter|pair)=/.test(v)){toast('That is not a letter link');return}closeOverlay($('st'));$('letterIn').value='';if(!handleUrl(v))toast('That is not a letter link')};
$('pairGo').onclick=()=>{const v=$('pairIn').value;if(!readPair(v)){toast('That is not a pairing link');return}$('pairIn').value='';handleUrl(v)};
