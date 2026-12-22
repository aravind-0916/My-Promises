/* My promises · moments: a note and a photo kept with a promise when it is marked kept.
 * The note and a `photo` flag live in state (p.moment = {note, at, photo}); the photo bytes live only in
 * IndexedDB `mp-photos` (store `photos`, key = promise id). Photos never go into links, push payloads or localStorage.
 * API: MP.moments = {get, set, remove, exportAll, importAll, downscale, show, offer, open}. */
'use strict';
(()=>{
 const DB='mp-photos',ST='photos',MAX=1280,Q=.8,NOTE_MAX=140;
 let dbp=null;
 const db=()=>dbp||(dbp=new Promise((res,rej)=>{
  let r;try{r=indexedDB.open(DB,1)}catch(e){dbp=null;rej(e);return}
  r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(ST))r.result.createObjectStore(ST)};
  r.onsuccess=()=>{const d=r.result;d.onversionchange=()=>{d.close();dbp=null};res(d)};
  r.onerror=()=>{dbp=null;rej(r.error)};r.onblocked=()=>{dbp=null;rej(new Error('blocked'))};
 }));
 /* one request in its own transaction; resolves when the transaction commits */
 const req=async(mode,fn)=>{const d=await db();return new Promise((res,rej)=>{
  const t=d.transaction(ST,mode),r=fn(t.objectStore(ST));let out;if(r)r.onsuccess=()=>{out=r.result};
  t.oncomplete=()=>res(out);t.onerror=t.onabort=()=>rej(t.error||new Error('idb'))})};
 const getRec=id=>req('readonly',s=>s.get(id));
 const putRec=(id,v)=>req('readwrite',s=>s.put(v,id));
 const delRec=id=>req('readwrite',s=>s.delete(id));
 const allRecs=async()=>{const keys=await req('readonly',s=>s.getAllKeys()),vals=await req('readonly',s=>s.getAll());return(keys||[]).map((k,i)=>[k,vals[i]])};
 const toBlob=r=>r&&r.buf?new Blob([r.buf],{type:r.type||'image/jpeg'}):null;
 const find=id=>state.list.find(q=>q.id===id);

 /* downscale on the device: long edge ≤ 1280 px, JPEG ~0.8. createImageBitmap applies the EXIF orientation
  * (imageOrientation:'from-image'); where it is missing or refuses, an <img> does (browsers draw images upright). */
 const prepared=new WeakSet();
 async function decode(file){
  if(window.createImageBitmap){try{const b=await createImageBitmap(file,{imageOrientation:'from-image'});return{src:b,w:b.width,h:b.height,done:()=>{try{b.close()}catch(e){}}}}catch(e){}}
  const url=URL.createObjectURL(file),img=new Image();img.decoding='async';img.src=url;
  try{await img.decode()}catch(e){URL.revokeObjectURL(url);throw new Error('That file is not a photo')}
  return{src:img,w:img.naturalWidth,h:img.naturalHeight,done:()=>URL.revokeObjectURL(url)};
 }
 async function downscale(file,max=MAX,q=Q){
  const d=await decode(file);
  try{
   const k=Math.min(1,max/Math.max(d.w,d.h)),w=Math.max(1,Math.round(d.w*k)),h=Math.max(1,Math.round(d.h*k));
   const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');
   x.fillStyle='#fff';x.fillRect(0,0,w,h);x.imageSmoothingEnabled=true;x.imageSmoothingQuality='high';x.drawImage(d.src,0,0,w,h);
   const blob=await new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error('encode')),'image/jpeg',q));
   c.width=c.height=0;prepared.add(blob);return blob;
  }finally{d.done()}
 }

 const M=MP.moments={downscale};
 M.get=async id=>{
  const p=find(id);let r=null;try{r=await getRec(id)}catch(e){}
  const photo=toBlob(r);if(!p?.moment&&!photo)return null;
  return{note:p?.moment?.note||'',at:p?.moment?.at||r?.at||0,photo};
 };
 /* set(id,{note, blob}): blob undefined keeps the photo, null removes it, a Blob/File replaces it (downscaled) */
 M.set=async(id,{note,blob}={})=>{
  const p=find(id),old=p?.moment||{};
  const n=String(note??old.note??'').trim().slice(0,NOTE_MAX);let photo=!!old.photo;
  if(blob){const b=prepared.has(blob)?blob:await downscale(blob);await putRec(id,{buf:await b.arrayBuffer(),type:b.type||'image/jpeg',at:Date.now()});photo=true}
  else if(blob===null){try{await delRec(id)}catch(e){}photo=false}
  const m={note:n,at:old.at||Date.now(),photo};
  if(p){if(n||photo)p.moment=m;else delete p.moment;save()}
  return m;
 };
 M.remove=async id=>{try{await delRec(id)}catch(e){}const p=find(id);if(p&&p.moment){delete p.moment;save()}};
 M.exportAll=async()=>{
  const out={};let recs=[];try{recs=await allRecs()}catch(e){return out}
  for(const[k,r]of recs){const b=toBlob(r);if(b)out[k]=await new Promise(res=>{const fr=new FileReader();fr.onload=()=>res(fr.result);fr.onerror=()=>res('');fr.readAsDataURL(b)});if(!out[k])delete out[k]}
  return out;
 };
 M.importAll=async obj=>{
  let n=0;if(!obj||typeof obj!=='object')return n;
  for(const[id,url]of Object.entries(obj)){
   const m=/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(String(url||''));if(!m)continue;
   try{const bin=atob(m[2]),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);
    await putRec(id,{buf:u.buffer,type:m[1],at:Date.now()});n++;
    const p=find(id);if(p){p.moment={note:p.moment?.note||'',at:p.moment?.at||Date.now(),photo:true}}}catch(e){}
  }
  if(n)save();return n;
 };
 /* a final tear-up removes the photo (the promise itself is already gone) */
 MP.on('promise:deleted',({id}={})=>{if(id)delRec(id).catch(()=>{})});

 /* ---------- the card in the viewer ---------- */
 let cardUrl=null,cardTok=0;
 const revoke=()=>{if(cardUrl){URL.revokeObjectURL(cardUrl);cardUrl=null}};
 const short=t=>new Date(t).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
 M.show=async p=>{
  const c=$('moCard');if(!c)return;const tk=++cardTok;revoke();
  if(!p||!p.kept||!stack.includes($('stage'))||!find(p.id)){c.hidden=true;c.innerHTML='';return}
  const m=p.moment;c.hidden=false;
  if(!m||(!m.note&&!m.photo)){c.innerHTML='<button type="button" class="moAdd">＋ Add a note or photo of this moment</button>';c.firstChild.onclick=()=>M.open(p,false);return}
  c.innerHTML=`<button type="button" aria-label="Your kept moment${m.photo?', with a photo':''}. Tap to edit"><span class="moPh">${m.photo?'<img alt="">':'♥'}</span><span class="moTx"><small>Kept ${esc(short(m.at||Date.now()))}</small><span>${esc(m.note||'A photo to remember it by')}</span></span></button>`;
  c.firstChild.onclick=()=>M.open(p,false);
  if(m.photo){let r=null;try{r=await getRec(p.id)}catch(e){}if(tk!==cardTok)return;const b=toBlob(r),img=c.querySelector('img');
   if(b&&img){cardUrl=URL.createObjectURL(b);img.src=cardUrl}else if(img)img.parentElement.textContent='♥'}
 };
 MP.on('overlay:close',({el}={})=>{if(el&&el.id==='stage'){cardTok++;revoke()}});

 /* ---------- the sheet ---------- */
 let cur=null,pendBlob,sheetUrl=null,busy=null;
 const setPreview=b=>{if(sheetUrl){URL.revokeObjectURL(sheetUrl);sheetUrl=null}const img=$('moImg');
  if(b){sheetUrl=URL.createObjectURL(b);img.src=sheetUrl;img.hidden=false;$('moDel').hidden=false;$('moPickT').textContent='Change photo'}
  else{img.removeAttribute('src');img.hidden=true;$('moDel').hidden=true;$('moPickT').textContent='Add a photo'}};
 const count=()=>{$('moCount').textContent=`${$('moNote').value.length}/${NOTE_MAX}`};
 M.open=async(p,fresh)=>{
  if(!p)return;cur=p;pendBlob=undefined;busy=null;$('moBusy').hidden=true;$('moSave').disabled=false;
  $('moTitle').textContent=fresh?'Kept ♥':'Your kept moment';$('moSkip').textContent=fresh?'Not now':'Cancel';
  $('moNote').value=p.moment?.note||'';count();setPreview(null);$('moFile').value='';
  show($('mo'));
  if(p.moment?.photo){let r=null;try{r=await getRec(p.id)}catch(e){}if(cur===p&&pendBlob===undefined)setPreview(toBlob(r))}
 };
 M.offer=p=>M.open(p,true);
 $('moNote').addEventListener('input',count);
 $('moFile').addEventListener('change',e=>{
  const f=e.target.files&&e.target.files[0];if(!f)return;
  $('moBusy').hidden=false;$('moSave').disabled=true;
  const job=busy=downscale(f).then(b=>{if(busy!==job)return;pendBlob=b;setPreview(b)},()=>{if(busy===job)toast('That photo could not be read')}).finally(()=>{if(busy===job){busy=null;$('moBusy').hidden=true;$('moSave').disabled=false}});
  e.target.value='';
 });
 $('moDel').onclick=()=>{pendBlob=null;setPreview(null)};
 $('moSkip').onclick=()=>closeOverlay($('mo'));
 $('mo').addEventListener('submit',async e=>{
  e.preventDefault();if(!cur)return;if(busy)await busy;
  const p=cur;$('moSave').disabled=true;
  try{await M.set(p.id,{note:$('moNote').value,blob:pendBlob});closeOverlay($('mo'));toast('Moment kept ♥');M.show(p)}
  catch(err){toast('Could not save the moment. Is the phone storage full?')}
  finally{$('moSave').disabled=false}
 });
 MP.on('overlay:close',({el}={})=>{if(el&&el.id==='mo'){cur=null;busy=null;pendBlob=undefined;setPreview(null)}});
})();
