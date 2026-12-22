/* My promises · postcard: a sealed promise as a high-resolution PNG postcard, and every sealed promise as a
 * PDF "promise book" (one JPEG postcard per page, PDF written by hand: no libraries).
 * API: MP.postcard = {draw(p) → canvas, png(p) → Blob, save(p, btn), prewarm(p, alive), book(list?, onProgress) → Blob, saveBook(), deliver(blob, name, type)} */
'use strict';
(()=>{
 const W=1200,H=1800;
 const WAXES={ // light, mid, dark, deep text, highlight
  crimson:['#d8345f','#a3123a','#5e0820','#2a000c','#ffb3c6'],
  rosegold:['#f2bfa6','#c98572','#7e4a3e','#3e1c14','#ffe6d8'],
  navy:['#5a7fc4','#1f3a73','#0b1838','#040a1a','#c3d4f7'],
  emerald:['#46b58b','#17694c','#073524','#021710','#bff2da']};
 const SERIF="'Playfair Display',Georgia,'Times New Roman',serif",HAND="Caveat,'Bradley Hand','Segoe Script',cursive",
  UI="-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,system-ui,sans-serif",MONO="'Snell Roundhand','Apple Chancery',Palatino,Georgia,serif";
 const yieldNow=()=>new Promise(r=>setTimeout(r,0)); // between drawing phases, so no single task runs long
 const toBlob=(c,type,q)=>new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error('encode')),type,q));
 let fontsP=null;
 const fonts=()=>fontsP||(fontsP=Promise.race([Promise.all([`700 110px Caveat`,`italic 700 104px "Playfair Display"`,`600 40px "Playfair Display"`].map(f=>document.fonts?.load?.(f).catch(()=>{})))
  .then(()=>document.fonts?.ready),wait(2500)]).catch(()=>{}));
 const loadImg=src=>new Promise(res=>{if(!src)return res(null);const i=new Image();i.onload=()=>res(i);i.onerror=()=>res(null);i.src=src});
 const rnd=seed=>()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
 const hash=s=>{let h=2166136261;for(const c of String(s))h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0};

 /* letter-spaced text (ctx.letterSpacing is missing on Safari 16) */
 function spaced(x,t,cx,y,sp){t=String(t);
  if('letterSpacing' in x){x.letterSpacing=sp+'px';x.textAlign='center';x.fillText(t,cx+sp/2,y);x.letterSpacing='0px';return}
  const ws=[...t].map(c=>x.measureText(c).width),tw=ws.reduce((a,b)=>a+b,0)+sp*(ws.length-1);let px=cx-tw/2;x.textAlign='left';
  [...t].forEach((c,i)=>{x.fillText(c,px,y);px+=ws[i]+sp});x.textAlign='center';
 }
 function wrap(x,text,maxW){
  const out=[];for(const para of String(text).split(/\n/)){let line='';
   for(const w of para.split(/\s+/).filter(Boolean)){const t=line?line+' '+w:w;
    if(x.measureText(t).width<=maxW){line=t;continue}
    if(line)out.push(line);line=w;
    while(x.measureText(line).width>maxW&&line.length>1){let k=line.length-1;while(k>1&&x.measureText(line.slice(0,k)).width>maxW)k--;out.push(line.slice(0,k));line=line.slice(k)}}
   out.push(line)}
  return out;
 }
 function rrect(x,a,b,w,h,r){x.beginPath();x.moveTo(a+r,b);x.arcTo(a+w,b,a+w,b+h,r);x.arcTo(a+w,b+h,a,b+h,r);x.arcTo(a,b+h,a,b,r);x.arcTo(a,b,a+w,b,r);x.closePath()}
 function heart(x,cx,cy,s){x.save();x.translate(cx,cy);x.scale(s/24,s/24);x.beginPath();x.moveTo(0,-6);x.bezierCurveTo(-3,-12,-12,-11,-12,-4);x.bezierCurveTo(-12,2,-4,6,0,11);x.bezierCurveTo(4,6,12,2,12,-4);x.bezierCurveTo(12,-11,3,-12,0,-6);x.fill();x.restore()}

 function wax(x,cx,cy,R,mono,colors,seed){
  const[li,mid,dk,deep,hl]=colors,r=rnd(seed),N=60,ph1=r()*6.28,ph2=r()*6.28,pts=[];
  for(let i=0;i<N;i++){const a=i/N*Math.PI*2,rr=R*(1+.035*Math.sin(5*a+ph1)+.022*Math.sin(9*a+ph2)+(r()-.5)*.03);pts.push([cx+rr*Math.cos(a),cy+rr*Math.sin(a)])}
  const blob=()=>{x.beginPath();pts.forEach((p,j)=>{const q=pts[(j+1)%N],mx=(p[0]+q[0])/2,my=(p[1]+q[1])/2;if(!j){const l=pts[N-1];x.moveTo((l[0]+p[0])/2,(l[1]+p[1])/2)}x.quadraticCurveTo(p[0],p[1],mx,my)});x.closePath()};
  x.save();x.shadowColor='rgba(20,0,6,.45)';x.shadowBlur=26;x.shadowOffsetY=10;
  let g=x.createRadialGradient(cx-R*.25,cy-R*.32,R*.05,cx,cy,R*1.15);g.addColorStop(0,li);g.addColorStop(.45,mid);g.addColorStop(1,dk);x.fillStyle=g;blob();x.fill();x.restore();
  g=x.createRadialGradient(cx+R*.2,cy+R*.25,R*.05,cx,cy,R*.75);g.addColorStop(0,mid);g.addColorStop(1,dk);x.fillStyle=g;x.beginPath();x.arc(cx,cy,R*.69,0,7);x.fill();
  x.lineWidth=R*.05;x.strokeStyle='rgba(0,0,0,.28)';x.beginPath();x.arc(cx,cy,R*.69,0,7);x.stroke();
  x.lineWidth=R*.02;x.strokeStyle=hl;x.globalAlpha=.35;x.setLineDash([R*.015,R*.05]);x.lineCap='round';x.beginPath();x.arc(cx,cy,R*.6,0,7);x.stroke();x.setLineDash([]);x.globalAlpha=1;
  const len=String(mono).replace(/\s/g,'').length,fs=R*(len<=1?.7:len<=3?.48:len<=5?.37:.28);
  x.font=`italic 600 ${fs}px ${MONO}`;x.textAlign='center';x.textBaseline='middle';
  x.globalAlpha=.75;x.fillStyle=deep;x.fillText(mono,cx+R*.02,cy+R*.03);x.globalAlpha=.85;x.fillStyle=hl;x.fillText(mono,cx-R*.012,cy-R*.014);x.globalAlpha=1;x.fillStyle=mid;x.fillText(mono,cx,cy);
  x.save();x.translate(cx-R*.32,cy-R*.44);x.rotate(-.56);g=x.createRadialGradient(0,0,0,0,0,R*.33);g.addColorStop(0,'rgba(255,255,255,.6)');g.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=g;x.scale(1,.56);x.beginPath();x.arc(0,0,R*.33,0,7);x.fill();x.restore();
 }
 function keptStamp(x,cx,cy,date){
  x.save();x.translate(cx,cy);x.rotate(-.24);x.globalAlpha=.88;x.strokeStyle=x.fillStyle='#b8893d';
  x.lineWidth=5;x.beginPath();x.arc(0,0,86,0,7);x.stroke();x.lineWidth=2;x.beginPath();x.arc(0,0,74,0,7);x.stroke();
  x.textAlign='center';x.textBaseline='middle';x.font=`800 44px ${UI}`;spaced(x,'KEPT',0,-6,6);
  heart(x,0,-50,22);x.font=`700 16px ${UI}`;spaced(x,date.toUpperCase(),0,36,2);x.restore();
 }

 /* draw the postcard; drawing is split into phases with a yield between them */
 async function draw(p){
  await fonts();
  const N=state.names,colors=WAXES[MP.wax()]||WAXES.crimson,c=document.createElement('canvas');c.width=W;c.height=H;
  const x=c.getContext('2d'),R=rnd(hash(p.id));x.textBaseline='alphabetic';
  // 1. the luxe background
  let g=x.createRadialGradient(W/2,H*.42,40,W/2,H*.45,H*.8);g.addColorStop(0,'#4a1f2a');g.addColorStop(.55,'#22111a');g.addColorStop(1,'#0f0b0d');x.fillStyle=g;x.fillRect(0,0,W,H);
  x.fillStyle='#f3d9b0';for(let i=0;i<90;i++){x.globalAlpha=.08+R()*.35;x.beginPath();x.arc(R()*W,R()*H,.8+R()*2.2,0,7);x.fill()}x.globalAlpha=1;
  // 2. the paper
  const cx0=84,cy0=110,cw=W-168,ch=1500;
  x.save();x.shadowColor='rgba(0,0,0,.55)';x.shadowBlur=50;x.shadowOffsetY=18;x.fillStyle='#fbf4ea';rrect(x,cx0,cy0,cw,ch,18);x.fill();x.restore();
  g=x.createRadialGradient(W/2,cy0,10,W/2,cy0+200,cw*.9);g.addColorStop(0,'#fffaf2');g.addColorStop(1,'rgba(251,244,234,0)');x.fillStyle=g;rrect(x,cx0,cy0,cw,ch,18);x.fill();
  x.strokeStyle='#d9b48a';x.lineWidth=2.5;rrect(x,cx0+26,cy0+26,cw-52,ch-52,10);x.stroke();
  x.strokeStyle='#e8cfae';x.lineWidth=1.2;rrect(x,cx0+38,cy0+38,cw-76,ch-76,6);x.stroke();
  x.fillStyle='#d9b48a';for(const[a,b]of[[cx0+26,cy0+26],[cx0+cw-26,cy0+26],[cx0+26,cy0+ch-26],[cx0+cw-26,cy0+ch-26]])heart(x,a,b,18);
  await yieldNow();
  // 3. heading, ornament, who
  x.textAlign='center';x.fillStyle='#7a2a35';x.font=`italic 700 104px ${SERIF}`;x.fillText('Our Promise',W/2,290);
  x.strokeStyle='#e2c6b3';x.lineWidth=2;x.beginPath();x.moveTo(380,350);x.lineTo(565,350);x.moveTo(635,350);x.lineTo(820,350);x.stroke();
  x.fillStyle='#c58a7c';heart(x,W/2,350,34);
  x.fillStyle='#a0614f';x.font=`700 30px ${UI}`;spaced(x,whoLabel(p.who,N).toUpperCase(),W/2,430,5);
  // 4. the promise, in the handwriting font, as large as fits
  const top=480,bot=p.note?1000:1050,maxW=860;let fs=124,lines=[];
  for(;fs>=54;fs-=4){x.font=`700 ${fs}px ${HAND}`;lines=wrap(x,p.text,maxW);if(lines.length*fs*1.06<=bot-top)break}
  if(fs<54){fs=54;x.font=`700 ${fs}px ${HAND}`;const max=Math.floor((bot-top)/(fs*1.06));if(lines.length>max){lines=lines.slice(0,max);lines[max-1]=lines[max-1].replace(/\s*\S{0,3}$/,'')+'…'}}
  x.fillStyle='#3a1c22';const lh=fs*1.06,y0=top+(bot-top-lines.length*lh)/2+fs*.8;lines.forEach((l,i)=>x.fillText(l,W/2,y0+i*lh));
  if(p.note){x.fillStyle='#8a6a64';x.font=`italic 34px ${UI}`;wrap(x,p.note,maxW).slice(0,2).forEach((l,i)=>x.fillText(l,W/2,1040+i*44))}
  await yieldNow();
  // 5. both marks (thumbprint + ink seal), names, date
  const imgs=await Promise.all(['a','b'].map(k=>{let s='';try{s=markOf(p,k)}catch(e){}return loadImg(s)}));
  ['a','b'].forEach((k,i)=>{const mx=i?840:360,top2=1120,bw=400,bh=190,im=imgs[i];
   if(im){const s=Math.min(bw/im.naturalWidth,bh/im.naturalHeight),w=im.naturalWidth*s,h=im.naturalHeight*s;x.drawImage(im,mx-w/2,top2+(bh-h)/2,w,h)}
   x.strokeStyle='#e2c6b3';x.lineWidth=2;x.beginPath();x.moveTo(mx-190,1325);x.lineTo(mx+190,1325);x.stroke();
   x.fillStyle='#8a6a64';x.font=`500 28px ${UI}`;x.textAlign='center';x.fillText(N[k],mx,1365)});
  x.fillStyle='#b0938a';x.font=`700 24px ${UI}`;spaced(x,(p.sealedAt?'Sealed ':'Written ')+fmt(p.sealedAt||p.created),W/2,1430,4);
  await yieldNow();
  // 6. the wax seal with the monogram, the kept stamp, the footer
  wax(x,W/2,cy0+ch-40,100,monogram(),colors,hash(p.id+'w'));
  if(p.kept)keptStamp(x,cx0+cw-150,cy0+150,new Date(p.moment?.at||Date.now()).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}));
  x.fillStyle='#a8938c';x.font=`600 22px ${UI}`;spaced(x,`${N.a} ♥ ${N.b}`.toUpperCase(),W/2,1705,4);
  x.fillStyle='#6f5c57';x.font=`600 18px ${UI}`;spaced(x,'ONE RELATIONSHIP. ONE PROMISE.',W/2,1745,5);
  return c;
 }

 const P=MP.postcard={W,H,draw};
 /* one cached PNG (memory stays bounded); prewarmed while the viewer is open so the share sheet opens at once
  * (iOS only allows navigator.share right after a tap) */
 let cache=null;
 const keyOf=p=>JSON.stringify([p.id,p.text,p.note,p.who,p.sealedAt,p.created,!!p.kept,p.moment?.at,state.names,sealName('a'),sealName('b'),MP.wax(),monogram(),!!(p.mA||p.sigA),!!(p.mB||p.sigB)]);
 P.png=async p=>{const k=keyOf(p);if(cache&&cache.k===k)return cache.blob;const c=await draw(p),blob=await toBlob(c,'image/png');c.width=c.height=0;cache={k,blob};return blob};
 P.prewarm=(p,alive=()=>true)=>{setTimeout(()=>{if(alive()&&!(cache&&cache.k===keyOf(p)))P.png(p).catch(()=>{})},reduce?300:900)};
 const download=(blob,name)=>{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.rel='noopener';a.style.display='none';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000)};
 /* share sheet when it accepts files (iOS: Save Image / Save to Files), otherwise a download.
  * → 'shared' | 'cancelled' | 'retry' (the tap's permission ran out while rendering) | 'downloaded' */
 P.deliver=async(blob,name,type,title='Our promise')=>{
  const file=new File([blob],name,{type});let can=false;
  try{can=!!(navigator.share&&navigator.canShare&&navigator.canShare({files:[file]}))}catch(e){}
  if(can){try{await navigator.share({files:[file],title});return'shared'}catch(e){if(e&&e.name==='AbortError')return'cancelled';if(e&&e.name==='NotAllowedError')return'retry'}}
  download(blob,name);return'downloaded';
 };
 let saving=false;
 P.save=async(p,btn)=>{
  if(saving||!p)return;saving=true;const lab=btn&&btn.textContent;if(btn){btn.textContent='Making…';btn.disabled=true}
  try{const r=await P.deliver(await P.png(p),'our-promise.png','image/png');
   if(r==='retry')toast('Your postcard is ready. Tap Postcard again');else if(r==='downloaded')toast('Postcard saved ♥')}
  catch(e){console.warn('[postcard]',e);toast('Could not make the postcard')}
  finally{saving=false;if(btn){btn.textContent=lab;btn.disabled=false}}
 };

 /* ---------- the PDF promise book ---------- */
 const PW=432,PH=648; // points: 6 × 9 in, the postcard's 2:3
 P.book=async(list,onProgress)=>{
  list=(list||state.list.filter(sealed)).slice().sort((a,b)=>(a.sealedAt||a.created)-(b.sealedAt||b.created));
  if(!list.length)throw new Error('No sealed promises yet');
  const enc=new TextEncoder(),parts=[],offs=[];let off=0;
  const add=v=>{const u=typeof v==='string'?enc.encode(v):v;parts.push(u);off+=u.length};
  const obj=(n,body)=>{offs[n]=off;add(`${n} 0 obj\n${body}\nendobj\n`)};
  const n=list.length,info=3+n*3;
  add('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
  obj(2,`<< /Type /Pages /Kids [${list.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] /Count ${n} >>`);
  for(let i=0;i<n;i++){
   onProgress?.(i,n);
   const c=await draw(list[i]),w=c.width,h=c.height,jpg=await toBlob(c,'image/jpeg',.85);c.width=c.height=0;
   const bytes=new Uint8Array(await jpg.arrayBuffer()),pg=3+i*3,im=pg+1,cs=pg+2,ops=`q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
   obj(pg,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${cs} 0 R >>`);
   offs[im]=off;add(`${im} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);add(bytes);add('\nendstream\nendobj\n');
   obj(cs,`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`);
   await yieldNow();
  }
  const d=new Date(),z=v=>String(v).padStart(2,'0');
  obj(info,`<< /Title (Our promise book) /Producer (My promises) /CreationDate (D:${d.getFullYear()}${z(d.getMonth()+1)}${z(d.getDate())}${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}) >>`);
  const xref=off;let t=`xref\n0 ${info+1}\n0000000000 65535 f \n`;for(let k=1;k<=info;k++)t+=`${String(offs[k]).padStart(10,'0')} 00000 n \n`;
  add(t+`trailer\n<< /Size ${info+1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  onProgress?.(n,n);
  return new Blob(parts,{type:'application/pdf'});
 };

 /* settings section: "Download all as a PDF promise book" */
 const sec=document.createElement('section');sec.className='pcSec';sec.id='pcSec';
 sec.innerHTML='<span class="lab" style="margin-top:26px">Keepsakes</span><p class="pushState" id="pcCount"></p><button type="button" class="ghost pcBook" id="pcBook">Download all as a PDF promise book</button><p class="hint" id="pcProg" role="status" aria-live="polite"></p>';
 $('stMount')?.appendChild(sec);
 const LABEL='Download all as a PDF promise book';let ready=null,making=false;
 const listKey=()=>state.list.filter(sealed).map(keyOf).join('|');
 const refresh=(clear)=>{const n=state.list.filter(sealed).length,b=$('pcBook');if(!b)return;
  $('pcCount').textContent=n?`${n} sealed promise${n===1?'':'s'}, one postcard per page.`:'Seal a promise first, then make your book.';
  if(ready&&ready.k!==listKey())ready=null;
  if(!making){b.disabled=!n;b.textContent=ready?'Share the promise book ♥':LABEL;if(clear===true&&!ready)$('pcProg').textContent=''}};
 P.refresh=refresh;refresh(true);
 MP.on('settings:open',()=>refresh(true));MP.on('overlay:open',({el}={})=>{if(el&&el.id==='st')refresh(true)});
 P.saveBook=async()=>{
  if(making)return;const b=$('pcBook'),prog=$('pcProg');
  try{
   if(!ready){making=true;b.disabled=true;
    const blob=await P.book(null,(i,n)=>{prog.textContent=i<n?`Making page ${i+1} of ${n}…`:'Your book is ready ♥';b.textContent=i<n?`Making page ${i+1} of ${n}…`:LABEL});
    ready={k:listKey(),blob};making=false;}
   const r=await P.deliver(ready.blob,'our-promise-book.pdf','application/pdf','Our promise book');
   if(r==='retry'){prog.textContent='Your book is ready. Tap the button again to save it.'}
   else{ready=null;prog.textContent=r==='downloaded'?'Saved our-promise-book.pdf ♥':r==='shared'?'Shared ♥':''}
  }catch(e){console.warn('[book]',e);prog.textContent='Could not make the book. Try again.';ready=null}
  finally{making=false;refresh()}
 };
 $('pcBook').onclick=()=>P.saveBook();
})();
