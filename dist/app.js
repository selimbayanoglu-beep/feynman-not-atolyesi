pdfjsLib.GlobalWorkerOptions.workerSrc='pdf.worker.min.js';
const $=id=>document.getElementById(id);let state={notes:[],cards:[],strokes:{}},db,currentFile='',loadVersion=0,selectionMode='area';
$('areaMode').onclick=()=>setMode('area');$('lineMode').onclick=()=>setMode('line');
function setMode(mode){selectionMode=mode;$('areaMode').setAttribute('aria-pressed',mode==='area');$('lineMode').setAttribute('aria-pressed',mode==='line')}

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
async function openPDF(bytes,name){const version=++loadVersion;status('PDF açılıyor…');const pdf=await pdfjsLib.getDocument({data:bytes.slice(0)}).promise;if(version!==loadVersion)return;currentFile=pdf.fingerprints[0];$('pages').replaceChildren();for(let number=1;number<=pdf.numPages;number++){if(version!==loadVersion)return;const page=await pdf.getPage(number),vp=page.getViewport({scale:1.5}),paper=el('div','paper'),canvas=el('canvas'),ink=el('canvas','ink');canvas.width=ink.width=Math.ceil(vp.width);canvas.height=ink.height=Math.ceil(vp.height);paper.style.width=vp.width+'px';paper.append(canvas,ink);$('pages').append(paper);await page.render({canvasContext:canvas.getContext('2d'),viewport:vp}).promise;const content=await page.getTextContent();const items=content.items.filter(i=>i.str?.trim()).map(i=>{const t=pdfjsLib.Util.transform(vp.transform,i.transform);return {text:i.str,x:t[4],y:t[5],w:i.width*vp.scale,h:Math.hypot(t[2],t[3])}});attachDrawing(ink,canvas,items,number,name,currentFile)}status(name+' · '+pdf.numPages+' sayfa · Alan seçerek veya altını çizerek not ekleyebilirsin.')}
function extractLines(items){
 const rows=[];
 for(const item of [...items].sort((a,b)=>a.y-b.y||a.x-b.x)){
  let row=rows.find(r=>Math.abs(r.y-item.y)<Math.max(3,item.h*.3));
  if(!row){row={y:item.y,items:[]};rows.push(row)}row.items.push(item);
 }
 return rows.map(r=>r.items.sort((a,b)=>a.x-b.x).map(i=>i.text).join(' ')).join('\n');
}
function attachDrawing(ink,canvas,items,page,file,fingerprint){
 const key=fingerprint+':'+page,ctx=ink.getContext('2d');let points=[],mode;
 function draw(line){if(!line.length)return;ctx.strokeStyle='#edaa16';ctx.lineWidth=3;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();line.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.stroke()}
 function redraw(){ctx.clearRect(0,0,ink.width,ink.height);(state.strokes[key]||[]).forEach(draw)}
 redraw();
 const position=e=>{const r=ink.getBoundingClientRect();return {x:Math.max(0,Math.min(ink.width,(e.clientX-r.left)*ink.width/r.width)),y:Math.max(0,Math.min(ink.height,(e.clientY-r.top)*ink.height/r.height))}};
 ink.onpointerdown=e=>{if(e.button!==0)return;mode=selectionMode;points=[position(e)];ink.setPointerCapture(e.pointerId)};
 ink.onpointermove=e=>{if(!points.length)return;const p=position(e);if(mode==='line'){points.push(p);draw(points.slice(-2))}else{redraw();ctx.fillStyle='#2855dc20';ctx.strokeStyle='#2855dc';ctx.lineWidth=2;ctx.fillRect(points[0].x,points[0].y,p.x-points[0].x,p.y-points[0].y);ctx.strokeRect(points[0].x,points[0].y,p.x-points[0].x,p.y-points[0].y)}};
 ink.onpointercancel=()=>{points=[];redraw()};
 ink.onpointerup=e=>{
  if(!points.length)return;points.push(position(e));const line=points;points=[];
  const xs=line.map(p=>p.x),ys=line.map(p=>p.y),minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  if(mode==='area'?(maxX-minX<5||maxY-minY<5):(maxX-minX<5&&maxY-minY<5)){redraw();return}
  const selected=items.filter(i=>mode==='area'?i.x<maxX&&i.x+i.w>minX&&i.y>minY&&i.y-i.h<maxY:line.some(p=>p.x>=i.x-8&&p.x<=i.x+i.w+8&&p.y>=i.y-i.h-3&&p.y<=i.y+Math.max(15,i.h*.65)));
  const text=extractLines(selected);
  const top=mode==='area'?minY:Math.max(0,Math.min(minY-30,...selected.map(i=>i.y-i.h-5))),bottom=mode==='area'?maxY:Math.min(canvas.height,Math.max(maxY+12,...selected.map(i=>i.y+12))),left=mode==='area'?minX:Math.max(0,Math.min(minX-10,...selected.map(i=>i.x-5))),right=mode==='area'?maxX:Math.min(canvas.width,Math.max(maxX+10,...selected.map(i=>i.x+i.w+5)));
  if(mode==='line')(state.strokes[key]??=[]).push(line);redraw();
  const crop=document.createElement('canvas');crop.width=Math.max(1,Math.ceil(right-left));crop.height=Math.max(1,Math.ceil(bottom-top));crop.getContext('2d').drawImage(canvas,left,top,right-left,bottom-top,0,0,crop.width,crop.height);
  if(mode==='line')crop.getContext('2d').drawImage(ink,left,top,right-left,bottom-top,0,0,crop.width,crop.height);
  state.notes.unshift({id:crypto.randomUUID(),file,page,text,kind:mode,image:crop.toDataURL('image/png')});render();save();
 };
}
$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const bytes=await f.arrayBuffer();await openPDF(bytes,f.name);await write('pdf',{bytes,name:f.name})}catch(err){status('PDF açılamadı: '+err.message)}finally{e.target.value=''}};
(async()=>{try{state=await read('state')||state;render();const pdf=await read('pdf');if(pdf)await openPDF(pdf.bytes,pdf.name)}catch(e){render();status('Kayıtlı veriler açılamadı: '+e.message)}})();
try{document.modelContext?.registerTool({name:'list_notes',description:'Read saved study notes and card counts.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,untrustedContentHint:true},execute:()=>({notes:state.notes.map(({id,text,page,file})=>({id,text,page,file})),cards:state.cards.length})})}catch{}
