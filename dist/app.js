pdfjsLib.GlobalWorkerOptions.workerSrc='pdf.worker.min.js';
const $=id=>document.getElementById(id);let state={notes:[],cards:[],strokes:{}},db,currentFile='',loadVersion=0,pdfPageCount=0,highlightColor='yellow',resetBackupAvailable=false;
const pageLayers=new Map();
const pageResizeObserver=new ResizeObserver(entries=>{for(const {target} of entries){const layer=target.querySelector('.textLayer'),canvas=target.querySelector('canvas');if(layer&&canvas)layer.style.transform=`scale(${canvas.getBoundingClientRect().width/canvas.width})`}});
const inkColors={yellow:'#ffe34d',green:'#65dc83',red:'#ff737b',blue:'#69adff'};
document.querySelectorAll('[data-color]').forEach(b=>b.onclick=()=>{highlightColor=b.dataset.color;document.documentElement.style.setProperty('--selection-color',inkColors[highlightColor]+'80');document.querySelectorAll('[data-color]').forEach(x=>x.setAttribute('aria-pressed',x===b))});

const status=t=>$('status').textContent=t;
const ready=new Promise((resolve,reject)=>{const r=indexedDB.open('feynman-notes-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('data');r.onsuccess=()=>{db=r.result;resolve()};r.onerror=()=>reject(r.error)});
async function read(key){await ready;return new Promise((resolve,reject)=>{const r=db.transaction('data').objectStore('data').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function write(key,value){await ready;return new Promise((resolve,reject)=>{const t=db.transaction('data','readwrite');t.objectStore('data').put(value,key);t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error)})}
function save(){return write('state',state).then(()=>status('Kaydedildi · Bu tarayıcıda saklanır.')).catch(()=>status('Kayıt başarısız: tarayıcı depolama alanını kontrol et.'))}
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e}
function button(text,fn,cls=''){const b=el('button',cls,text);b.onclick=fn;return b}
function picture(src){const img=el('img');img.src=src;img.alt='PDF üzerinde işaretlenen bölüm';return img}
const generating=new Set();let activeGeneration=false;
async function createCard(id){
 const n=state.notes.find(n=>n.id===id);if(window.Exams?.busy){status('Önce devam eden sınav hazırlığının bitmesini bekle.');return}if(!n||activeGeneration||state.cards.some(c=>c.noteId===id))return;
 activeGeneration=true;generating.add(id);render();let message='';
 try{
  const result=await LocalCards.generate(n.text,t=>{$('localStatus').textContent=t;status(t)},n.image);
  if(!state.notes.includes(n)){message='Not silindiği için kart oluşturulmadı.';return}
  if(!result.length){message='Bu seçim tek başına bir soru için yeterli bilgi içermiyor. Daha açıklayıcı bir bölüm seç.';return}
  const cards=result.map((qa,i)=>({id:crypto.randomUUID(),noteId:id,q:qa.q,a:qa.a,image:'',format:'qa',number:i+1}));
  state.cards.unshift(...cards);await save();message=cards.length+' soru–cevap kartı oluşturuldu. Notun yerinde kaldı.';
 }catch(e){message=e.message}
 finally{activeGeneration=false;generating.delete(id);render();$('localStatus').textContent=message;status(message)}
}
$('checkLocal').onclick=async()=>{const b=$('checkLocal');b.disabled=true;$('localStatus').textContent='Yerel bağlantı kontrol ediliyor…';try{await LocalCards.check();$('localStatus').textContent='Yerel model hazır · API ücreti yok.'}catch(e){$('localStatus').textContent=e.message}finally{b.disabled=false}};
function refreshMarkControls(){$('restoreReset').hidden=!resetBackupAvailable||!!currentFile||state.notes.length>0||state.cards.length>0;$('undoMarks').hidden=!(state.linkedDeletion||state.markBackup?.length);$('clearMarks').disabled=!currentFile}
async function deleteLinked(noteIds,keys=[],cardIds=[]){
 const ids=new Set(noteIds),allKeys=new Set(keys),explicitCards=new Set(cardIds);
 const notes=state.notes.filter(n=>ids.has(n.id)),cards=state.cards.filter(c=>ids.has(c.noteId)||explicitCards.has(c.id)),strokes=[];
 const refs=new Map();for(const n of notes)for(const r of n.sources||[]){if(!refs.has(r.key))refs.set(r.key,new Set());refs.get(r.key).add(r.strokeId)}
 for(const key of new Set([...allKeys,...refs.keys()])){const removed=(state.strokes[key]||[]).filter(s=>allKeys.has(key)||refs.get(key)?.has(s.id));if(removed.length){strokes.push({key,strokes:removed});state.strokes[key]=(state.strokes[key]||[]).filter(s=>!removed.includes(s))}}
 if(!notes.length&&!cards.length&&!strokes.length){status('Silinecek bağlı kayıt yok.');return}
 state.linkedDeletion={notes,cards,strokes};delete state.markBackup;
 state.notes=state.notes.filter(n=>!ids.has(n.id));state.cards=state.cards.filter(c=>!cards.includes(c));
 for(const p of pageLayers.values())p.redraw();getSelection().removeAllRanges();render();await save();status(`${notes.length} not, ${cards.length} kart ve bağlı PDF işaretleri silindi. “Silmeyi geri al” ile geri getirebilirsin.`);
}
$('clearMarks').onclick=async()=>{if(!currentFile)return;const file=[...pageLayers.values()][0]?.file;const ids=state.notes.filter(n=>n.sources?.length?n.sources.some(r=>r.key.startsWith(currentFile+':')):n.file===file).map(n=>n.id);await deleteLinked(ids,Object.keys(state.strokes).filter(k=>k.startsWith(currentFile+':')))};
$('undoMarks').onclick=async()=>{
 const b=state.linkedDeletion;
 if(b){for(const n of b.notes)if(!state.notes.some(x=>x.id===n.id))state.notes.push(n);for(const c of b.cards)if(!state.cards.some(x=>x.id===c.id))state.cards.push(c)}
 for(const {key,strokes} of b?.strokes||state.markBackup||[]){const current=state.strokes[key]||[];state.strokes[key]=[...strokes.filter(s=>!s.id||!current.some(x=>x.id===s.id)),...current]}
 delete state.linkedDeletion;delete state.markBackup;for(const p of pageLayers.values())p.redraw();render();await save();status('Silinen notlar, kartlar ve PDF işaretleri geri yüklendi.');
};
function deleteNote(n){return deleteLinked([n.id])}
function deleteCard(c){return deleteLinked(c.noteId?[c.noteId]:[],[],[c.id])}
function jumpToNote(n){
 const source=n.sources?.[0];const p=source?[...pageLayers.values()].find(p=>p.key===source.key):null;
 if(!p){status(source?'Bu notun PDF’ini yeniden yükle.':'Bu eski notun PDF bağlantısı henüz bulunamadı.');return}
 const panel=$('pages'),r=p.canvas.getBoundingClientRect(),scale=r.height/p.canvas.height;
 panel.scrollTo({top:panel.scrollTop+r.top-panel.getBoundingClientRect().top+source.top*scale-40,behavior:'smooth'});
 p.canvas.parentElement.animate([{outline:'3px solid #2855dc'},{outline:'3px solid transparent'}],{duration:900});
}
function clippedPage(p,stroke){
 const rects=stroke.rects;if(!rects?.length)return null;
 const left=Math.max(0,Math.min(...rects.map(r=>r.x))-3),top=Math.max(0,Math.min(...rects.map(r=>r.y))-3),right=Math.min(p.canvas.width,Math.max(...rects.map(r=>r.x+r.w))+3),bottom=Math.min(p.canvas.height,Math.max(...rects.map(r=>r.y+r.h))+3);
 const crop=document.createElement('canvas');crop.width=Math.ceil(right-left);crop.height=Math.ceil(bottom-top);const c=crop.getContext('2d');c.drawImage(p.canvas,left,top,right-left,bottom-top,0,0,crop.width,crop.height);c.drawImage(p.ink,left,top,right-left,bottom-top,0,0,crop.width,crop.height);return {crop,top};
}
function recoverNoteLinks(){
 let changed=false;
 for(const p of pageLayers.values()){
  const strokes=state.strokes[p.key]||[],used=new Set(state.notes.flatMap(n=>n.sources||[]).map(s=>s.strokeId));
  for(let i=strokes.length-1;i>=0;i--){const stroke=strokes[i];if(stroke.id&&used.has(stroke.id)||!stroke.rects)continue;
   p.redraw(strokes.slice(0,i+1));const clip=clippedPage(p,stroke);if(!clip)continue;
   const image=clip.crop.toDataURL('image/png');const n=state.notes.find(n=>!n.sources&&n.file===p.file&&String(n.page)===String(p.page)&&n.image===image);
   if(n){stroke.id=crypto.randomUUID();n.sources=[{key:p.key,strokeId:stroke.id,page:p.page,top:clip.top}];changed=true}
  }p.redraw();
 }if(changed){save();render()}
}
function render(){ refreshMarkControls();$('noteCount').textContent=state.notes.length;$('cardCount').textContent=state.cards.length;$('notes').replaceChildren();$('cards').replaceChildren();if(!state.notes.length)$('notes').append(el('div','empty','PDF’te çizdiğin bölümler burada birikir.'));if(!state.cards.length)$('cards').append(el('div','empty','Bir notun yanındaki “Karta dönüştür” düğmesine bas.'));
state.notes.forEach(n=>{const box=el('article','note');box.append(el('div','meta',n.file+' · Sayfa '+n.page),picture(n.image));box.onclick=e=>{if(!e.target.closest('button,textarea'))jumpToNote(n)};const go=box.querySelector('img');go.tabIndex=0;go.setAttribute('role','button');go.setAttribute('aria-label','PDF’te bu bölüme git');go.style.cursor='pointer';go.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();jumpToNote(n)}};const t=el('textarea');t.value=n.text;t.disabled=generating.has(n.id);t.placeholder='İstersen bu görsele bir not ekle.';t.setAttribute('aria-label','Not metni');t.onchange=()=>{n.text=t.value;save()};box.append(t);const actions=el('div','actions');const made=state.cards.filter(c=>c.noteId===n.id).length;const b=button(generating.has(n.id)?'Kartlar hazırlanıyor…':made?made+' kart oluşturuldu':'Karta dönüştür',()=>createCard(n.id),'primary');b.disabled=!!made||activeGeneration;actions.append(b,button('Sil',()=>deleteNote(n),'danger'));box.append(actions);$('notes').append(box)});
state.cards.forEach(c=>{const box=el('article','card');box.append(el('div','meta','SORU–CEVAP'));const q=el('textarea');q.value=c.q;q.setAttribute('aria-label','Kart sorusu');q.onchange=()=>{c.q=q.value;save()};box.append(q);if(c.image)box.append(picture(c.image));const answer=el('div','answer');answer.hidden=true;const a=el('textarea');a.value=c.a;a.setAttribute('aria-label','Kart cevabı');a.onchange=()=>{c.a=a.value;save()};answer.append(a);const actions=el('div','actions');const show=button('Cevabı göster',()=>{answer.hidden=!answer.hidden;show.textContent=answer.hidden?'Cevabı göster':'Cevabı gizle'});actions.append(show,button('Sil',()=>deleteCard(c),'danger'));box.append(actions,answer);$('cards').append(box)})}
async function openPDF(bytes,name){const version=++loadVersion;status('PDF açılıyor…');const pdf=await pdfjsLib.getDocument({data:bytes.slice(0)}).promise;if(version!==loadVersion)return;pdfPageCount=pdf.numPages;currentFile=pdf.fingerprints[0];pageResizeObserver.disconnect();$('pages').replaceChildren();pageLayers.clear();for(let number=1;number<=pdf.numPages;number++){if(version!==loadVersion)return;const page=await pdf.getPage(number),vp=page.getViewport({scale:1.5}),paper=el('div','paper'),canvas=el('canvas'),ink=el('canvas','ink');canvas.width=ink.width=Math.ceil(vp.width);canvas.height=ink.height=Math.ceil(vp.height);paper.style.width=vp.width+'px';paper.append(canvas,ink,el('div','pdf-page-number','PDF sayfa '+number));$('pages').append(paper);await page.render({canvasContext:canvas.getContext('2d'),viewport:vp}).promise;const content=await page.getTextContent();const items=content.items.filter(i=>i.str?.trim()).map(i=>{const t=pdfjsLib.Util.transform(vp.transform,i.transform);return {text:i.str,x:t[4],y:t[5],w:i.width*vp.scale,h:Math.hypot(t[2],t[3])}});await attachDrawing(ink,canvas,items,number,name,currentFile,content,vp)}recoverNoteLinks();refreshMarkControls();status(name+' · '+pdf.numPages+' sayfa · Fosforlu kalemle boyayarak not ekleyebilirsin.')}
function extractLines(items){
 const rows=[];
 for(const item of [...items].sort((a,b)=>a.y-b.y||a.x-b.x)){
  let row=rows.find(r=>Math.abs(r.y-item.y)<Math.max(3,item.h*.3));
  if(!row){row={y:item.y,items:[]};rows.push(row)}row.items.push(item);
 }
 return rows.map(r=>r.items.sort((a,b)=>a.x-b.x).map(i=>i.text).join(' ')).join('\n');
}
async function attachDrawing(ink,canvas,items,page,file,fingerprint,content,viewport){
 const key=fingerprint+':'+page,ctx=ink.getContext('2d');
 function draw(stroke){ctx.save();ctx.globalAlpha=.4;if(stroke.rects){ctx.fillStyle=inkColors[stroke.color];stroke.rects.forEach(r=>ctx.fillRect(r.x,r.y,r.w,r.h))}else{const legacy=Array.isArray(stroke),line=legacy?stroke:stroke.points;if(line?.length){ctx.globalAlpha=legacy?1:.4;ctx.strokeStyle=legacy?'#edaa16':inkColors[stroke.color];ctx.lineWidth=legacy?3:stroke.width;ctx.lineCap='round';ctx.beginPath();line.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.stroke()}}ctx.restore()}
 const redraw=(strokes=state.strokes[key]||[])=>{ctx.clearRect(0,0,ink.width,ink.height);strokes.forEach(draw);ink.dataset.markCount=String(strokes.length)};
 redraw();const layer=el('div','textLayer');layer.style.setProperty('--scale-factor',viewport.scale);ink.parentElement.append(layer);
 await pdfjsLib.renderTextLayer({textContentSource:content,container:layer,viewport}).promise;
 layer.style.width=canvas.width+'px';layer.style.height=canvas.height+'px';layer.style.transform=`scale(${canvas.getBoundingClientRect().width/canvas.width})`;pageResizeObserver.observe(ink.parentElement);
 pageLayers.set(page,{key,layer,canvas,ink,redraw,file,page});
}
let selecting=false,selectionColor='yellow',scrollFrame=0,pointerY=0,pointerX=0,selectionAnchor=null;
function textPosition(x,y){
 let best=null,score=Infinity;
 for(const p of pageLayers.values())for(const span of p.layer.querySelectorAll('span')){
  const node=span.firstChild;if(!node||node.nodeType!==3||!node.length)continue;
  const r=span.getBoundingClientRect(),dy=y<r.top?r.top-y:y>r.bottom?y-r.bottom:0,dx=x<r.left?r.left-x:x>r.right?x-r.right:0;
  const rank=dy*10000+dx;if(rank<score){score=rank;best={node,r}}
 }
 if(!best)return null;const {node,r}=best;
 if(x<=r.left)return {node,offset:0};if(x>=r.right)return {node,offset:node.length};
 const range=document.createRange();let lo=0,hi=node.length;
 const caret=n=>{if(!n)return r.left;range.setStart(node,0);range.setEnd(node,n);return range.getBoundingClientRect().right};
 while(lo<hi){const mid=Math.floor((lo+hi)/2);if(caret(mid)<x)lo=mid+1;else hi=mid}
 return {node,offset:lo>0&&x-caret(lo-1)<caret(lo)-x?lo-1:lo};
}
function extendSelection(){if(!selectionAnchor)return;const p=textPosition(pointerX,pointerY);if(p)getSelection().setBaseAndExtent(selectionAnchor.node,selectionAnchor.offset,p.node,p.offset)}
function autoScroll(){if(!selecting)return;const panel=$('pages'),r=panel.getBoundingClientRect(),margin=32;let speed=0;if(pointerY>r.bottom-margin)speed=Math.min(16,(pointerY-r.bottom+margin)*.4);else if(pointerY<r.top+margin)speed=-Math.min(16,(r.top+margin-pointerY)*.4);if(speed){panel.scrollTop+=speed;extendSelection()}scrollFrame=requestAnimationFrame(autoScroll)}
$('pages').addEventListener('mousedown',e=>{if(e.button!==0||!e.target.closest('.textLayer'))return;selectionAnchor=textPosition(e.clientX,e.clientY);if(!selectionAnchor)return;e.preventDefault();selecting=true;selectionColor=highlightColor;pointerY=e.clientY;pointerX=e.clientX;extendSelection();scrollFrame=requestAnimationFrame(autoScroll)});
document.addEventListener('mousemove',e=>{pointerY=e.clientY;pointerX=e.clientX;if(selecting){e.preventDefault();extendSelection()}});
window.addEventListener('blur',()=>{selecting=false;cancelAnimationFrame(scrollFrame)});
document.addEventListener('mouseup',()=>{
 if(!selecting)return;selecting=false;cancelAnimationFrame(scrollFrame);
 const selection=getSelection();if(!selection.rangeCount||selection.isCollapsed)return;
 const range=selection.getRangeAt(0),segments=[];
 for(const p of pageLayers.values()){
  const bounds=p.layer.getBoundingClientRect(),sx=p.canvas.width/bounds.width,sy=p.canvas.height/bounds.height,rects=[],texts=[];
  for(const span of p.layer.querySelectorAll('span')){
   const node=span.firstChild;if(!node||node.nodeType!==Node.TEXT_NODE||!range.intersectsNode(node))continue;
   const part=document.createRange();part.selectNodeContents(node);
   if(range.startContainer===node)part.setStart(node,range.startOffset);
   if(range.endContainer===node)part.setEnd(node,range.endOffset);
   if(part.collapsed)continue;texts.push(part.toString());
   for(const r of part.getClientRects()){if(r.width<.1||r.height<.1)continue;rects.push({x:Math.max(0,(r.left-bounds.left)*sx),y:Math.max(0,(r.top-bounds.top)*sy),w:r.width*sx,h:r.height*sy})}
  }
  if(!rects.length)continue;
  const stroke={id:crypto.randomUUID(),rects,color:selectionColor};(state.strokes[p.key]??=[]).push(stroke);p.redraw();
  const left=Math.max(0,Math.min(...rects.map(r=>r.x))-3),top=Math.max(0,Math.min(...rects.map(r=>r.y))-3),right=Math.min(p.canvas.width,Math.max(...rects.map(r=>r.x+r.w))+3),bottom=Math.min(p.canvas.height,Math.max(...rects.map(r=>r.y+r.h))+3);
  const crop=document.createElement('canvas');crop.width=Math.ceil(right-left);crop.height=Math.ceil(bottom-top);const c=crop.getContext('2d');c.drawImage(p.canvas,left,top,right-left,bottom-top,0,0,crop.width,crop.height);c.drawImage(p.ink,left,top,right-left,bottom-top,0,0,crop.width,crop.height);segments.push({crop,p,strokeId:stroke.id,top,text:texts.join('\n')});
 }
 if(!segments.length)return;
 const combined=document.createElement('canvas');combined.width=Math.max(...segments.map(s=>s.crop.width));combined.height=segments.reduce((h,s)=>h+s.crop.height+12,0)-12;const ctx=combined.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,combined.width,combined.height);let y=0;segments.forEach(s=>{ctx.drawImage(s.crop,0,y);y+=s.crop.height+12});
 state.notes.unshift({id:crypto.randomUUID(),sources:segments.map(s=>({key:s.p.key,strokeId:s.strokeId,page:s.p.page,top:s.top})),file:segments[0].p.file,page:segments.length===1?segments[0].p.page:segments[0].p.page+'–'+segments.at(-1).p.page,text:segments.map(s=>s.text).join('\n\n'),kind:'highlight',color:selectionColor,image:combined.toDataURL('image/png')});selection.removeAllRanges();render();save();
});
$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const bytes=await f.arrayBuffer();await openPDF(bytes,f.name);await write('pdf',{bytes,name:f.name})}catch(err){status('PDF açılamadı: '+err.message)}finally{e.target.value=''}};
async function initializeVersion(){
 await ready;
 return new Promise((resolve,reject)=>{const t=db.transaction('data','readwrite'),s=t.objectStore('data');const version=s.get('workspaceVersion');let reset=false;
 version.onsuccess=()=>{if(version.result==='v10')return;const oldState=s.get('state'),oldPDF=s.get('pdf');oldPDF.onsuccess=()=>{if(oldState.result||oldPDF.result)s.put({state:oldState.result,pdf:oldPDF.result},'resetBackup');s.put({notes:[],cards:[],strokes:{}},'state');s.delete('pdf');s.put('v10','workspaceVersion');reset=true}};
 t.oncomplete=()=>resolve(reset);t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);
 });
}
$('restoreReset').onclick=async()=>{try{const backup=await read('resetBackup');if(!backup)return;await new Promise((resolve,reject)=>{const t=db.transaction('data','readwrite'),s=t.objectStore('data');s.put(backup.state||{notes:[],cards:[],strokes:{}},'state');if(backup.pdf)s.put(backup.pdf,'pdf');s.delete('resetBackup');t.oncomplete=resolve;t.onerror=()=>reject(t.error)});location.reload()}catch(e){status('Geri yükleme başarısız: '+e.message)}};
(async()=>{try{const reset=await initializeVersion();resetBackupAvailable=!!await read('resetBackup');state=await read('state')||state;render();const pdf=await read('pdf');if(pdf)await openPDF(pdf.bytes,pdf.name);else if(reset)status('v10 · PDF, notlar, kartlar ve işaretler sıfırlandı.')}catch(e){render();status('Kayıtlı veriler açılamadı: '+e.message)}})();
try{document.modelContext?.registerTool({name:'list_notes',description:'Read saved study notes and card counts.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,untrustedContentHint:true},execute:()=>({notes:state.notes.map(({id,text,page,file})=>({id,text,page,file})),cards:state.cards.length})})}catch{}
