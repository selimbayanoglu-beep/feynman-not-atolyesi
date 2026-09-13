pdfjsLib.GlobalWorkerOptions.workerSrc='pdf.worker.min.js';
const $=id=>document.getElementById(id);let state={notes:[],cards:[],strokes:{}},db,currentFile='',loadVersion=0,highlightColor='yellow';
const inkColors={yellow:'#ffe34d',green:'#65dc83',red:'#ff737b',blue:'#69adff'};
document.querySelectorAll('[data-color]').forEach(b=>b.onclick=()=>{highlightColor=b.dataset.color;document.querySelectorAll('[data-color]').forEach(x=>x.setAttribute('aria-pressed',x===b))});

const status=t=>$('status').textContent=t;
const ready=new Promise((resolve,reject)=>{const r=indexedDB.open('feynman-notes-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('data');r.onsuccess=()=>{db=r.result;resolve()};r.onerror=()=>reject(r.error)});
async function read(key){await ready;return new Promise((resolve,reject)=>{const r=db.transaction('data').objectStore('data').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function write(key,value){await ready;return new Promise((resolve,reject)=>{const t=db.transaction('data','readwrite');t.objectStore('data').put(value,key);t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error)})}
function save(){return write('state',state).then(()=>status('Kaydedildi · Bu tarayıcıda saklanır.')).catch(()=>status('Kayıt başarısız: tarayıcı depolama alanını kontrol et.'))}
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e}
function button(text,fn,cls=''){const b=el('button',cls,text);b.onclick=fn;return b}
function picture(src){const img=el('img');img.src=src;img.alt='PDF üzerinde işaretlenen bölüm';return img}
function question(text){const words=text.trim().split(/\s+/);if(words.length<3)return 'Bu bölümdeki bilgiyi kendi cümlelerinle açıkla.';let best=0;words.forEach((w,i)=>{if(w.length>words[best].length)best=i});words[best]='[…]';return 'Boşluğu tamamla:\n'+words.join(' ')}
function createCard(id){const n=state.notes.find(n=>n.id===id);if(!n)throw Error('Not bulunamadı');if(state.cards.some(c=>c.noteId===id))return;state.cards.unshift({id:crypto.randomUUID(),noteId:id,q:question(n.text),a:n.text||'İşaretlediğin görseli açıklayarak yanıtla.',image:n.kind==='area'||!n.text?n.image:''});render();save()}
function render(){ $('noteCount').textContent=state.notes.length;$('cardCount').textContent=state.cards.length;$('notes').replaceChildren();$('cards').replaceChildren();if(!state.notes.length)$('notes').append(el('div','empty','PDF’te çizdiğin bölümler burada birikir.'));if(!state.cards.length)$('cards').append(el('div','empty','Bir notun yanındaki “Karta dönüştür” düğmesine bas.'));
state.notes.forEach(n=>{const box=el('article','note');box.append(el('div','meta',n.file+' · Sayfa '+n.page),picture(n.image));const t=el('textarea');t.value=n.text;t.placeholder='İstersen bu görsele bir not ekle.';t.setAttribute('aria-label','Not metni');t.onchange=()=>{n.text=t.value;save()};box.append(t);const actions=el('div','actions');const made=state.cards.some(c=>c.noteId===n.id);const b=button(made?'Kart oluşturuldu':'Karta dönüştür',()=>createCard(n.id),'primary');b.disabled=made;actions.append(b,button('Sil',()=>{state.notes=state.notes.filter(x=>x.id!==n.id);render();save()},'danger'));box.append(actions);$('notes').append(box)});
state.cards.forEach(c=>{const box=el('article','card');box.append(el('div','meta','BOŞLUK DOLDURMA / HATIRLAMA'));const q=el('textarea');q.value=c.q;q.setAttribute('aria-label','Kart sorusu');q.onchange=()=>{c.q=q.value;save()};box.append(q);if(c.image)box.append(picture(c.image));const answer=el('div','answer');answer.hidden=true;const a=el('textarea');a.value=c.a;a.setAttribute('aria-label','Kart cevabı');a.onchange=()=>{c.a=a.value;save()};answer.append(a);const actions=el('div','actions');const show=button('Cevabı göster',()=>{answer.hidden=!answer.hidden;show.textContent=answer.hidden?'Cevabı göster':'Cevabı gizle'});actions.append(show,button('Sil',()=>{state.cards=state.cards.filter(x=>x.id!==c.id);render();save()},'danger'));box.append(actions,answer);$('cards').append(box)})}
async function openPDF(bytes,name){const version=++loadVersion;status('PDF açılıyor…');const pdf=await pdfjsLib.getDocument({data:bytes.slice(0)}).promise;if(version!==loadVersion)return;currentFile=pdf.fingerprints[0];$('pages').replaceChildren();for(let number=1;number<=pdf.numPages;number++){if(version!==loadVersion)return;const page=await pdf.getPage(number),vp=page.getViewport({scale:1.5}),paper=el('div','paper'),canvas=el('canvas'),ink=el('canvas','ink');canvas.width=ink.width=Math.ceil(vp.width);canvas.height=ink.height=Math.ceil(vp.height);paper.style.width=vp.width+'px';paper.append(canvas,ink);$('pages').append(paper);await page.render({canvasContext:canvas.getContext('2d'),viewport:vp}).promise;const content=await page.getTextContent();const items=content.items.filter(i=>i.str?.trim()).map(i=>{const t=pdfjsLib.Util.transform(vp.transform,i.transform);return {text:i.str,x:t[4],y:t[5],w:i.width*vp.scale,h:Math.hypot(t[2],t[3])}});attachDrawing(ink,canvas,items,number,name,currentFile)}status(name+' · '+pdf.numPages+' sayfa · Fosforlu kalemle boyayarak not ekleyebilirsin.')}
function extractLines(items){
 const rows=[];
 for(const item of [...items].sort((a,b)=>a.y-b.y||a.x-b.x)){
  let row=rows.find(r=>Math.abs(r.y-item.y)<Math.max(3,item.h*.3));
  if(!row){row={y:item.y,items:[]};rows.push(row)}row.items.push(item);
 }
 return rows.map(r=>r.items.sort((a,b)=>a.x-b.x).map(i=>i.text).join(' ')).join('\n');
}
function attachDrawing(ink,canvas,items,page,file,fingerprint){
 const key=fingerprint+':'+page,ctx=ink.getContext('2d');let start=null,end=null,color,width,anchor=null;
 const rows=[];
 for(const item of [...items].sort((a,b)=>a.y-b.y||a.x-b.x)){
  let row=rows.find(r=>Math.abs(r.baseline-item.y)<Math.max(3,item.h*.3)&&item.x<=r.right+item.h*3&&item.x+item.w>=r.left-item.h*3);
  if(!row){row={baseline:item.y,left:item.x,right:item.x+item.w,top:item.y-item.h,bottom:item.y,items:[]};rows.push(row)}
  row.left=Math.min(row.left,item.x);row.right=Math.max(row.right,item.x+item.w);row.top=Math.min(row.top,item.y-item.h);row.bottom=Math.max(row.bottom,item.y);row.items.push(item);
 }
 rows.sort((a,b)=>a.top-b.top||a.left-b.left);
 function rowAt(p){return rows.filter(r=>p.x>=r.left-8&&p.x<=r.right+8&&p.y>=r.top-3&&p.y<=r.bottom+5).sort((a,b)=>Math.abs(p.y-(a.top+a.bottom)/2)-Math.abs(p.y-(b.top+b.bottom)/2))[0]}
 function selection(){
  if(anchor){
   const target=rowAt(end);const last=target&&Math.abs((target.top+target.bottom-anchor.top-anchor.bottom)/2)>(anchor.bottom-anchor.top)*.8?target:anchor;
   const top=Math.min(anchor.top,last.top),bottom=Math.max(anchor.bottom,last.bottom);
   const chosen=rows.filter(r=>r.top>=top-2&&r.bottom<=bottom+2&&r.right>=Math.max(anchor.left,last.left)&&r.left<=Math.min(anchor.right,last.right));
   return {rects:chosen.map(r=>({x:r.left,y:r.top,w:r.right-r.left,h:r.bottom-r.top})),selected:chosen.flatMap(r=>r.items),color};
  }
  return {rects:[{x:Math.min(start.x,end.x),y:Math.max(0,start.y-width/2),w:Math.abs(end.x-start.x),h:Math.min(width,ink.height-start.y+width/2)}],selected:[],color};
 }
 function draw(stroke){
  ctx.save();ctx.globalAlpha=.4;
  if(stroke.rects){ctx.fillStyle=inkColors[stroke.color];stroke.rects.forEach(r=>ctx.fillRect(r.x,r.y,r.w,r.h))}
  else{const legacy=Array.isArray(stroke),line=legacy?stroke:stroke.points;if(line?.length){ctx.globalAlpha=legacy?1:.4;ctx.strokeStyle=legacy?'#edaa16':inkColors[stroke.color];ctx.lineWidth=legacy?3:stroke.width;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();line.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.stroke()}}
  ctx.restore();
 }
 function redraw(){ctx.clearRect(0,0,ink.width,ink.height);(state.strokes[key]||[]).forEach(draw);if(start)draw(selection())}
 redraw();
 const position=e=>{const r=ink.getBoundingClientRect();return {x:Math.max(0,Math.min(ink.width,(e.clientX-r.left)*ink.width/r.width)),y:Math.max(0,Math.min(ink.height,(e.clientY-r.top)*ink.height/r.height))}};
 ink.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();color=highlightColor;width=18*ink.width/ink.getBoundingClientRect().width;start=end=position(e);anchor=rowAt(start);ink.setPointerCapture(e.pointerId);redraw()};
 ink.onpointermove=e=>{if(!start)return;end=position(e);redraw()};
 ink.onpointercancel=()=>{start=null;redraw()};
 ink.onpointerup=e=>{
  if(!start)return;end=position(e);if(Math.hypot(end.x-start.x,end.y-start.y)<5){start=null;redraw();return}
  const stroke=selection();start=null;
  if(!stroke.rects.length||stroke.rects.every(r=>r.w<1)){redraw();return}
  const text=extractLines(stroke.selected);delete stroke.selected;
  const top=Math.max(0,Math.min(...stroke.rects.map(r=>r.y))-3),bottom=Math.min(canvas.height,Math.max(...stroke.rects.map(r=>r.y+r.h))+3),left=Math.max(0,Math.min(...stroke.rects.map(r=>r.x))-3),right=Math.min(canvas.width,Math.max(...stroke.rects.map(r=>r.x+r.w))+3);
  (state.strokes[key]??=[]).push(stroke);redraw();
  const crop=document.createElement('canvas');crop.width=Math.max(1,Math.ceil(right-left));crop.height=Math.max(1,Math.ceil(bottom-top));crop.getContext('2d').drawImage(canvas,left,top,right-left,bottom-top,0,0,crop.width,crop.height);crop.getContext('2d').drawImage(ink,left,top,right-left,bottom-top,0,0,crop.width,crop.height);
  state.notes.unshift({id:crypto.randomUUID(),file,page,text,kind:'highlight',color,image:crop.toDataURL('image/png')});render();save();
 };
}
$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const bytes=await f.arrayBuffer();await openPDF(bytes,f.name);await write('pdf',{bytes,name:f.name})}catch(err){status('PDF açılamadı: '+err.message)}finally{e.target.value=''}};
(async()=>{try{state=await read('state')||state;render();const pdf=await read('pdf');if(pdf)await openPDF(pdf.bytes,pdf.name)}catch(e){render();status('Kayıtlı veriler açılamadı: '+e.message)}})();
try{document.modelContext?.registerTool({name:'list_notes',description:'Read saved study notes and card counts.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,untrustedContentHint:true},execute:()=>({notes:state.notes.map(({id,text,page,file})=>({id,text,page,file})),cards:state.cards.length})})}catch{}
