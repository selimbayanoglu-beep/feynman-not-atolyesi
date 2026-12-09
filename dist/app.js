pdfjsLib.GlobalWorkerOptions.workerSrc='pdf.worker.min.js';
const $=id=>document.getElementById(id);let state={notes:[],cards:[],strokes:{},takenNotes:[]},db,currentFile='',loadVersion=0,pdfPageCount=0,highlightColor='yellow',resetBackupAvailable=false,pdfDoc=null,pdfName='',pdfObserver=null,pdfLoading=false;
let renderQueue=Promise.resolve();
const pageLayers=new Map();
const pageResizeObserver=new ResizeObserver(entries=>{for(const {target} of entries){const layer=target.querySelector('.textLayer'),ink=target.querySelector('.ink')||target.querySelector('canvas');if(layer&&ink&&ink.width)layer.style.transform=`scale(${ink.getBoundingClientRect().width/ink.width})`}});
const inkColors={yellow:'#ffe34d',green:'#65dc83',red:'#ff737b',blue:'#69adff'};
document.querySelectorAll('[data-color]').forEach(b=>b.onclick=()=>{highlightColor=b.dataset.color;document.documentElement.style.setProperty('--selection-color',inkColors[highlightColor]+'80');document.querySelectorAll('[data-color]').forEach(x=>x.setAttribute('aria-pressed',x===b))});

const status=t=>$('status').textContent=t;
const ready=new Promise((resolve,reject)=>{const r=indexedDB.open('feynman-notes-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('data');r.onsuccess=()=>{db=r.result;resolve()};r.onerror=()=>reject(r.error)});
async function read(key){if(window.ServerSync?.enabled)return ServerSync.read(key);await ready;return new Promise((resolve,reject)=>{const r=db.transaction('data').objectStore('data').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function write(key,value){if(window.ServerSync?.enabled)return ServerSync.write(key,value);await ready;return new Promise((resolve,reject)=>{const t=db.transaction('data','readwrite');t.objectStore('data').put(value,key);t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error)})}
async function removeKey(key){if(window.ServerSync?.enabled)return ServerSync.remove(key);await ready;return new Promise((resolve,reject)=>{const t=db.transaction('data','readwrite');t.objectStore('data').delete(key);t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error)})}
let dirty=false,savingCount=0,autoSaveTimer=0,retryTimer=0;
function setSaveBadge(mode){
 const b=$('saveNow');if(!b)return;
 b.classList.remove('saving','save-err');
 if(mode==='saving'){b.textContent='Kaydediliyor…';b.classList.add('saving')}
 else if(mode==='err'){b.textContent='⚠ Tekrar kaydet';b.classList.add('save-err')}
 else{b.textContent='✓ Otomatik kayıtlı'}
}
function save(){
 clearTimeout(autoSaveTimer);autoSaveTimer=0;
 dirty=false;savingCount++;setSaveBadge('saving');
 const where=window.ServerSync?.enabled?'Sunucuya kaydedildi':'Kaydedildi';
 const tail=window.ServerSync?.enabled?' · Otomatik eşitlendi.':' · Bu tarayıcıda saklanır.';
 if(window.ServerSync?.enabled){ready.then(()=>new Promise(res=>{const t=db.transaction('data','readwrite');t.objectStore('data').put(state,'state');t.oncomplete=res;t.onerror=res})).catch(()=>{})}
 return write('state',state).then(()=>{
  clearTimeout(retryTimer);retryTimer=0;
  const bk=window.ServerSync?.backup;
  let mirrorNote='';
  if(bk?.configured){
   mirrorNote=bk.remoteOnline===true&&!bk.pendingKeys?.length?' · Uzak sunucuya da yedeklendi.':' · Uzak sunucu kapalı (açılınca otomatik yedeklenecek).';
  }
  status(where+' · '+new Date().toLocaleTimeString('tr-TR',{hour:'2-digit',minute:'2-digit'})+tail+mirrorNote);
  if(--savingCount<=0){savingCount=0;if(!dirty)setSaveBadge('ok')}
 }).catch(e=>{
  dirty=true;
  if(--savingCount<=0){savingCount=0;setSaveBadge('err')}
  status('Kayıt bekleniyor: '+(window.ServerSync?.enabled?e.message:'depolama alanı dolu.'));
  clearTimeout(retryTimer);retryTimer=setTimeout(()=>{if(dirty)save().catch(()=>{})},6000);
  throw e;
 });
}
function scheduleAutoSave(delay=350){
 dirty=true;setSaveBadge('saving');
 clearTimeout(autoSaveTimer);
 autoSaveTimer=setTimeout(()=>{save().catch(()=>{})},delay);
}
function flushAutoSave(){
 const scrolled=window.StudyProgress?.flush?.();
 if(scrolled||autoSaveTimer||dirty){clearTimeout(autoSaveTimer);autoSaveTimer=0;save().catch(()=>{})}
}
window.addEventListener('online',()=>{if(dirty)save().catch(()=>{})});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flushAutoSave()});
window.addEventListener('pagehide',flushAutoSave);
window.addEventListener('beforeunload',e=>{flushAutoSave();if(dirty||savingCount>0){e.preventDefault();e.returnValue=''}});
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e}
function button(text,fn,cls=''){const b=el('button',cls,text);b.onclick=fn;return b}
function picture(src){const img=el('img');img.src=src;img.alt='PDF üzerinde işaretlenen bölüm';return img}
const generating=new Set();let activeGeneration=false,cardController=null;
async function createCard(id){
 const n=state.notes.find(n=>n.id===id);if(window.Exams?.busy){status('Önce devam eden sınav hazırlığının bitmesini bekle.');return}if(!n||activeGeneration||state.cards.some(c=>c.noteId===id))return;
 activeGeneration=true;cardController=new AbortController();generating.add(id);render();let message='';
 try{
  const result=await LocalCards.generate(n.text,t=>{$('localStatus').textContent=t;status(t)},n.image,cardController.signal);
  if(!state.notes.includes(n)){message='Not silindiği için kart oluşturulmadı.';return}
  if(!result.length){message='Bu seçim tek başına bir soru için yeterli bilgi içermiyor. Daha açıklayıcı bir bölüm seç.';return}
  const cards=result.map((qa,i)=>({id:crypto.randomUUID(),noteId:id,q:qa.q,a:qa.a,image:n.image||'',sources:qa.sources||[],file:n.file,page:n.page,format:'qa',number:i+1}));
  state.cards.unshift(...cards);await save();message=cards.length+' soru–cevap kartı oluşturuldu. Notun yerinde kaldı.';
 }catch(e){message=e.message}
 finally{activeGeneration=false;cardController=null;generating.delete(id);render();$('localStatus').textContent=message;status(message)}
}
if($('checkLocal'))$('checkLocal').onclick=async()=>{const b=$('checkLocal');b.disabled=true;$('localStatus').textContent='Yerel bağlantı kontrol ediliyor…';try{await LocalCards.check();$('localStatus').textContent='Yerel model hazır · API ücreti yok.'}catch(e){$('localStatus').textContent=e.message}finally{b.disabled=false}};
function refreshMarkControls(){$('restoreReset').hidden=!resetBackupAvailable;$('undoMarks').hidden=!(state.linkedDeletion||state.markBackup?.length);$('clearMarks').disabled=!currentFile;const ab=$('appendNoteBtn');if(ab){ab.hidden=!pdfDoc;ab.disabled=!state.notes.length;if(!state.notes.length&&appendNextNote)setAppendMode(false,true)}const sa=$('selAppendLast');if(sa&&pendingChoice){const last=state.notes[state.notes.length-1];sa.hidden=!last;if(last)sa.title='Son karta ekle (Sayfa '+(last.page||'?')+')'}}
async function deleteLinked(noteIds,keys=[],cardIds=[],takenIds=[]){
 const ids=new Set(noteIds),allKeys=new Set(keys),explicitCards=new Set(cardIds),explicitTaken=new Set(takenIds);
 const notes=state.notes.filter(n=>ids.has(n.id)),cards=state.cards.filter(c=>ids.has(c.noteId)||explicitCards.has(c.id)),taken=(state.takenNotes||[]).filter(t=>ids.has(t.noteId)||explicitTaken.has(t.id)),strokes=[];
 const refs=new Map();for(const n of notes)for(const r of n.sources||[]){if(!refs.has(r.key))refs.set(r.key,new Set());refs.get(r.key).add(r.strokeId)}
 for(const key of new Set([...allKeys,...refs.keys()])){const removed=(state.strokes[key]||[]).filter(s=>allKeys.has(key)||refs.get(key)?.has(s.id));if(removed.length){strokes.push({key,strokes:removed});state.strokes[key]=(state.strokes[key]||[]).filter(s=>!removed.includes(s))}}
 if(!notes.length&&!cards.length&&!strokes.length&&!taken.length){status('Silinecek bağlı kayıt yok.');return}
 state.linkedDeletion={notes,cards,strokes,taken};delete state.markBackup;
 state.notes=state.notes.filter(n=>!ids.has(n.id));state.cards=state.cards.filter(c=>!cards.includes(c));state.takenNotes=(state.takenNotes||[]).filter(t=>!taken.includes(t));
 window.StudyProgress?.onNotesRemoved?.(noteIds);
 for(const p of pageLayers.values())p.redraw();getSelection().removeAllRanges();render();await save();status(`${notes.length} not, ${taken.length} 03 Notlarım, ${cards.length} kart ve bağlı PDF işaretleri silindi. “Geri al” ile geri getirebilirsin.`);
}
$('clearMarks').onclick=async()=>{if(!currentFile)return;discardPendingChoice();const file=pdfName;const ids=state.notes.filter(n=>n.sources?.length?n.sources.some(r=>r.key.startsWith(currentFile+':')):n.file===file).map(n=>n.id);const takenIds=(state.takenNotes||[]).filter(t=>ids.includes(t.noteId)||t.file===file).map(t=>t.id);await deleteLinked(ids,Object.keys(state.strokes).filter(k=>k.startsWith(currentFile+':')),[],takenIds)};
$('undoMarks').onclick=async()=>{
 const b=state.linkedDeletion;state.takenNotes??=[];
 if(b){for(const n of b.notes)if(!state.notes.some(x=>x.id===n.id))state.notes.push(n);for(const t of b.taken||[])if(!state.takenNotes.some(x=>x.id===t.id))state.takenNotes.push(t);for(const c of b.cards)if(!state.cards.some(x=>x.id===c.id))state.cards.push(c)}
 for(const {key,strokes} of b?.strokes||state.markBackup||[]){const current=state.strokes[key]||[];state.strokes[key]=[...strokes.filter(s=>!s.id||!current.some(x=>x.id===s.id)),...current]}
 delete state.linkedDeletion;delete state.markBackup;for(const p of pageLayers.values())p.redraw();render();await save();status('Silinen notlar, 03 Notlarım, kartlar ve PDF işaretleri geri yüklendi.');
};
function deleteNote(n){return deleteLinked([n.id])}
function deleteCard(c){return deleteLinked([],[],[c.id])}
async function jumpToNote(n){
 const source=n.sources?.[0];if(window.Layout?.mode==='single')window.Layout.show(0);if(source&&source.key.startsWith(currentFile+':')){await ensurePage(source.page)}const p=source?[...pageLayers.values()].find(p=>p.key===source.key):null;
 if(!p){status(source?'Bu notun PDF’ini yeniden yükle.':'Bu eski notun PDF bağlantısı henüz bulunamadı.');return}
 const panel=$('pages'),r=p.ink.getBoundingClientRect(),scale=r.height/p.ink.height;
 panel.scrollTo({top:panel.scrollTop+r.top-panel.getBoundingClientRect().top+source.top*scale-40,behavior:'smooth'});
 p.canvas.parentElement.animate([{outline:'3px solid #2855dc'},{outline:'3px solid transparent'}],{duration:900});
}
function clippedPage(p,stroke){
 const rects=stroke.rects;if(!rects?.length)return null;
 const left=Math.max(0,Math.min(...rects.map(r=>r.x))-3),top=Math.max(0,Math.min(...rects.map(r=>r.y))-3),right=Math.min(p.ink.width,Math.max(...rects.map(r=>r.x+r.w))+3),bottom=Math.min(p.ink.height,Math.max(...rects.map(r=>r.y+r.h))+3);
 const crop=document.createElement('canvas');crop.width=Math.ceil(right-left);crop.height=Math.ceil(bottom-top);const c=crop.getContext('2d'),rx=p.canvas.width/p.ink.width,ry=p.canvas.height/p.ink.height;c.drawImage(p.canvas,left*rx,top*ry,(right-left)*rx,(bottom-top)*ry,0,0,crop.width,crop.height);c.drawImage(p.ink,left,top,right-left,bottom-top,0,0,crop.width,crop.height);return {crop,top};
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
 }if(changed){save().catch(()=>{});render()}
}
function mergeLegacyTakenNotes(){
 if(!Array.isArray(state.takenNotes)||!state.takenNotes.length)return false;
 for(const t of state.takenNotes){
  const match=t.noteId&&state.notes.find(n=>n.id===t.noteId);
  if(match){if(t.text)match.text=t.text;if(t.color)match.color=t.color;match.starred=true}
  else{state.notes.push({id:t.id||crypto.randomUUID(),sources:[],file:t.file||'',page:t.page||'',text:t.text||'',kind:'highlight',color:t.color||'yellow',image:t.image||'',starred:true})}
 }
 state.takenNotes=[];
 return true;
}
function render(){ refreshMarkControls();$('noteCount').textContent=state.notes.length;if($('cardCount'))$('cardCount').textContent=state.cards.length;$('notes').replaceChildren();if($('cards'))$('cards').replaceChildren();if(!state.notes.length)$('notes').append(el('div','empty','PDF’te çizdiğin bölümler burada renkli not olarak alt alta birikir.'));
state.notes.forEach(n=>{
 const box=el('article','taken-note');box.style.setProperty('--note-color',inkColors[n.color]||inkColors.yellow);
 box.append(el('div','meta',(n.file||'')+(n.page?' · Sayfa '+n.page:'')));
 if(!(n.text||'').trim()&&n.image)box.append(picture(n.image));
 const body=el('div','taken-text');try{body.contentEditable='plaintext-only'}catch{}if(body.contentEditable!=='plaintext-only')body.contentEditable='true';
 body.textContent=n.text||'';body.setAttribute('role','textbox');body.setAttribute('aria-multiline','true');body.setAttribute('aria-label','Not metni');body.dataset.placeholder='Not metni';
 body.oninput=()=>{n.text=body.innerText.replace(/\n$/,'');scheduleAutoSave(350)};box.append(body);
 const actions=el('div','actions');
 const star=button(n.starred?'★ Seçili':'☆ Seç',()=>{n.starred=!n.starred;render();save().catch(()=>{})},'star-btn');
 star.setAttribute('aria-pressed',String(!!n.starred));star.title='Oku / PDF veya Anki için seç';
 actions.append(star,button('PDF’te göster',()=>jumpToNote(n)),button('Sil',()=>deleteNote(n),'danger'));
 box.append(actions);$('notes').append(box);
});}
async function getPDFText(number){
 if(!pdfDoc)throw Error('Önce PDF yükle.');
 const page=await pdfDoc.getPage(number),content=await page.getTextContent();
 const height=page.getViewport({scale:1}).height,items=content.items.filter(i=>i.str?.trim()&&i.transform[5]>height*.04&&i.transform[5]<height*.94).map(i=>({text:i.str,x:i.transform[4],y:-i.transform[5],w:i.width,h:Math.abs(i.transform[3])}));
 const weights=new Map();for(const i of items){const h=Math.round(i.h);weights.set(h,(weights.get(h)||0)+i.text.length)}const bodySize=[...weights].sort((a,b)=>b[1]-a[1])[0]?.[0]||11;
 const body=items.filter(i=>i.h>=bodySize*.9),side=items.filter(i=>i.h<bodySize*.9);
 return [extractLines(body),extractLines(side)].filter(Boolean).join('\n\n');
}
const maxCanvasWidth=()=>window.matchMedia?.('(pointer:coarse)')?.matches?2048:3400;
function desiredRenderScale(paper,baseW){
 const dpr=Math.max(1,window.devicePixelRatio||1);
 const cssW=paper?.getBoundingClientRect?.().width||baseW;
 const cap=maxCanvasWidth();
 const targetW=Math.min(cap,Math.max(baseW*Math.max(2,dpr),Math.ceil(cssW*dpr)));
 return Math.min(5,Math.max(2.25,1.5*(targetW/baseW)));
}
async function ensurePage(number){
 if(pageLayers.has(number))return pageLayers.get(number);
 const version=loadVersion,doc=pdfDoc,paper=$('pages').querySelector('[data-page="'+number+'"]');if(!paper||!doc)return;
 const task=async()=>{
  if(version!==loadVersion||pageLayers.has(number))return pageLayers.get(number);
  const page=await doc.getPage(number);if(version!==loadVersion)return;
  const vp=page.getViewport({scale:1.5}),renderScale=desiredRenderScale(paper,vp.width),renderVp=page.getViewport({scale:renderScale});
  const canvas=el('canvas'),ink=el('canvas','ink');canvas.width=Math.ceil(renderVp.width);canvas.height=Math.ceil(renderVp.height);ink.width=Math.ceil(vp.width);ink.height=Math.ceil(vp.height);
  paper.replaceChildren(canvas,ink,el('div','pdf-page-number','PDF sayfa '+number));paper.style.aspectRatio=ink.width+'/'+ink.height;
  await page.render({canvasContext:canvas.getContext('2d'),viewport:renderVp}).promise;if(version!==loadVersion)return;
  const content=await page.getTextContent();await attachDrawing(ink,canvas,[],number,pdfName,currentFile,content,vp);recoverNoteLinks();window.StudyProgress?.decoratePage?.(paper,number);page.cleanup();if(!selecting){const bounds=$('pages').getBoundingClientRect();for(const [n,p] of pageLayers){const r=p.canvas.parentElement.getBoundingClientRect();if(n!==number&&(r.bottom<bounds.top-800||r.top>bounds.bottom+800))releasePage(n)}}return pageLayers.get(number);
 };
 const result=renderQueue.then(task);renderQueue=result.catch(e=>status('Sayfa açılamadı: '+e.message));return result;
}
window.refreshPdfSharpness=()=>{
 if(!pdfDoc||pdfLoading||selecting)return;
 const version=loadVersion,doc=pdfDoc,dpr=Math.max(1,window.devicePixelRatio||1),bounds=$('pages').getBoundingClientRect();
 for(const [num,p] of pageLayers){
  const paper=p.canvas?.parentElement;if(!paper)continue;
  const pr=paper.getBoundingClientRect();
  if(pr.bottom<bounds.top-300||pr.top>bounds.bottom+300)continue;
  const cap=maxCanvasWidth(),needW=Math.min(cap,Math.ceil(pr.width*dpr));
  if(p.canvas.width>=Math.min(cap,needW*0.92))continue;
  renderQueue=renderQueue.then(async()=>{
   if(version!==loadVersion||pageLayers.get(num)!==p)return;
   const page=await doc.getPage(num);if(version!==loadVersion)return;
   const vp=page.getViewport({scale:1.5}),renderScale=desiredRenderScale(paper,vp.width),renderVp=page.getViewport({scale:renderScale});
   if(Math.ceil(renderVp.width)<=p.canvas.width*1.08){page.cleanup();return}
   const nextCanvas=el('canvas');nextCanvas.width=Math.ceil(renderVp.width);nextCanvas.height=Math.ceil(renderVp.height);
   await page.render({canvasContext:nextCanvas.getContext('2d'),viewport:renderVp}).promise;
   if(version!==loadVersion||pageLayers.get(num)!==p){page.cleanup();return}
   p.canvas.replaceWith(nextCanvas);p.canvas=nextCanvas;page.cleanup();
  }).catch(()=>{});
 }
};
function releasePage(number){
 const p=pageLayers.get(number);if(!p||selecting)return;
 const paper=p.canvas.parentElement;pageResizeObserver.unobserve(paper);p.canvas.width=p.ink.width=0;paper.replaceChildren(el('div','pdf-page-number','PDF sayfa '+number));pageLayers.delete(number);
}
async function openPDF(bytes,name){
 commitPendingChoice('save');
 const version=++loadVersion;selecting=false;cancelAnimationFrame(scrollFrame);pdfLoading=true;status('PDF açılıyor…');
 try{
 const doc=await pdfjsLib.getDocument({data:bytes.slice(0)}).promise;if(version!==loadVersion){await doc.destroy();return false}
 const first=await doc.getPage(1),vp=first.getViewport({scale:1.5});pdfObserver?.disconnect();pageResizeObserver.disconnect();
 const old=pdfDoc;for(const n of [...pageLayers.keys()])releasePage(n);pageLayers.clear();const stage=$('pagesStage')||$('pages');stage.replaceChildren();pdfDoc=doc;pdfName=name;currentFile=doc.fingerprints[0];pdfPageCount=doc.numPages;if(old)await old.destroy();
 const fragment=document.createDocumentFragment();for(let n=1;n<=doc.numPages;n++){const paper=el('div','paper');paper.dataset.page=n;paper.style.width='100%';paper.style.aspectRatio=Math.ceil(vp.width)+'/'+Math.ceil(vp.height);paper.append(el('div','pdf-page-number','PDF sayfa '+n));fragment.append(paper)}stage.append(fragment);$('pages').scrollTop=0;$('pages').scrollLeft=0;
 pdfObserver=new IntersectionObserver(entries=>{for(const e of entries){const n=Number(e.target.dataset.page);if(e.isIntersecting)ensurePage(n).catch(()=>{});else releasePage(n)}},{root:$('pages'),rootMargin:'700px 0px'});for(const paper of stage.children)pdfObserver.observe(paper);
 await ensurePage(1);refreshMarkControls();window.PdfNav?.reset(doc.numPages);status(name+' · '+doc.numPages+' sayfa · Görünen sayfalar hazır.');await window.StudyProgress?.onOpenPDF?.();return true;
 }finally{if(version===loadVersion)pdfLoading=false}
}
function isAllCapsLine(s){
 return /[A-ZÇĞİÖŞÜ]/.test(s)&&!/[a-zçğıöşü]/.test(s)&&s.length<=90;
}
function isListLine(s){
 return /^(?:[-•●▪◦*]|\d+[.)]|[a-zA-ZçğıöşüÇĞİÖŞÜ][.)])\s+/.test(s);
}
function joinWrappedLines(prev,curr){
 const p=prev.trimEnd(),c=curr.trimStart();
 if(!p)return c;
 if(!c)return p;
 // Satır sonunda hece bölünmesi: "ta-" + "mamladı" -> "tamamladı"
 const pClean=p.replace(/\u00AD+$/,'');
 if(/[A-Za-zÇĞIİÖŞÜçğıöşü][-\u2010]$/.test(pClean)){
  const headLastWord=pClean.slice(0,-1).match(/([A-Za-zÇĞIİÖŞÜçğıöşü]+)$/)?.[1]||'';
  const tailFirstWord=c.match(/^([A-Za-zÇĞIİÖŞÜçğıöşü]+)/)?.[1]||'';
  if(/^[a-zçğıöşü]/.test(c)||(headLastWord.length>=2&&isAllCapsLine(headLastWord)&&isAllCapsLine(tailFirstWord))){
   return pClean.slice(0,-1)+c;
  }
  return pClean+c;
 }
 return p+' '+c;
}
function extractLines(items){
 const rows=[];
 for(const item of [...items].sort((a,b)=>a.y-b.y||a.x-b.x)){
  const h=Math.max(1,item.h||12);
  let row=rows.find(r=>Math.abs(r.y-item.y)<Math.max(3,h*.3));
  if(!row){row={y:item.y,items:[]};rows.push(row)}
  row.items.push(item);
 }
 const lines=[];
 for(const r of rows){
  const sorted=r.items.sort((a,b)=>a.x-b.x);
  let raw='';
  for(let k=0;k<sorted.length;k++){
   const i=sorted[k],prev=sorted[k-1];
   let s=i.text;
   if(k){
    const h=Math.max(1,i.h,prev.h||0),gap=i.x-(prev.x+prev.w),thresh=h*.14;
    const prevTrim=prev.text.replace(/\s+$/,''),nextTrim=s.replace(/^\s+/,'');
    const canJoinWord=nextTrim&&/^\s/.test(s)&&gap<=thresh&&!/\s$/.test(prev.text)&&/[A-Za-zÇĞIİÖŞÜçğıöşü]$/.test(prevTrim)&&(/^[a-zçğıöşü]/.test(nextTrim)||(isAllCapsLine(prevTrim)&&/^[A-ZÇĞIİÖŞÜ]/.test(nextTrim)));
    if(canJoinWord){
     s=nextTrim;
    }else if(gap>thresh&&!/\s$/.test(raw)&&!/^\s/.test(s)){
     raw+=' ';
    }
   }
   raw+=s;
  }
  const text=raw.replace(/\u00AD/g,'').replace(/[ \t]+/g,' ').trim();
  if(!text)continue;
  lines.push({
   text,
   y:r.y,
   h:Math.max(...sorted.map(i=>Math.max(1,i.h||12))),
   left:Math.min(...sorted.map(i=>i.x)),
   right:Math.max(...sorted.map(i=>i.x+(i.w||0)))
  });
 }
 if(lines.length<=1)return lines[0]?.text||'';
 const minLeft=Math.min(...lines.map(l=>l.left));
 const maxRight=Math.max(...lines.map(l=>l.right));
 const blockW=Math.max(0,maxRight-minLeft);
 const steps=[];
 for(let i=1;i<lines.length;i++){
  const d=lines[i].y-lines[i-1].y;
  const lh=Math.max(lines[i].h,lines[i-1].h);
  if(d>lh*.4&&d<lh*2.5)steps.push(d);
 }
 steps.sort((a,b)=>a-b);
 const typicalStep=steps.length?steps[Math.floor(steps.length/2)]:lines[0].h*1.3;
 const paras=[lines[0].text];
 for(let i=1;i<lines.length;i++){
  const prev=lines[i-1],curr=lines[i];
  const gap=curr.y-prev.y,lh=Math.max(prev.h,curr.h,10);
  let brk=false;
  if(gap>Math.max(typicalStep*1.38,lh*1.55))brk='\n\n';
  else if(gap<-lh*.8)brk='\n\n';
  else if(isListLine(curr.text))brk='\n';
  else if(isAllCapsLine(prev.text))brk='\n';
  else if(blockW>lh*8){
   const endsPunct=/[.!?…:»"')\]”’]$/.test(prev.text);
   const nextLower=/^[a-zçğıöşü]/.test(curr.text);
   const hasHyphen=/[A-Za-zÇĞIİÖŞÜçğıöşü][-\u2010]$/.test(prev.text);
   const shortPrev=prev.right<minLeft+blockW*.68;
   const paraEndPrev=prev.right<minLeft+blockW*.78&&endsPunct;
   const indentedCurr=(curr.left-minLeft)>lh*.9&&endsPunct;
   if(!hasHyphen&&!nextLower&&((shortPrev&&(endsPunct||prev.text.length<48))||paraEndPrev||indentedCurr))brk='\n';
  }
  if(brk==='\\n\\n'||brk==='\n\n'){paras.push('');paras[paras.length-1]=curr.text}
  else if(brk==='\n'){paras.push(curr.text)}
  else{paras[paras.length-1]=joinWrappedLines(paras[paras.length-1],curr.text)}
 }
 return paras.join('\n');
}
function cleanLegacyPdfText(text){
 const src=String(text||'').replace(/\r\n?/g,'\n').replace(/\u00AD/g,'');
 if(!src.includes('\n'))return src;
 const rawLines=src.split('\n');
 const lengths=rawLines.map(l=>l.trim().length).filter(n=>n>0);
 const maxLen=Math.max(0,...lengths);
 const out=[];
 for(const raw of rawLines){
  const curr=raw.trim().replace(/[ \t]+/g,' ');
  if(!curr){
   if(out.length&&out[out.length-1]!=='')out.push('');
   continue;
  }
  if(!out.length||out[out.length-1]===''){out.push(curr);continue}
  const prev=out[out.length-1];
  const hasHyphen=/[A-Za-zÇĞIİÖŞÜçğıöşü][-\u2010]$/.test(prev);
  const nextLower=/^[a-zçğıöşü]/.test(curr);
  const prevAllCaps=isAllCapsLine(prev);
  const currAllCaps=isAllCapsLine(curr);
  const endsPunct=/[.!?…:»"')\]”’]$/.test(prev);
  const seemsWrapped=prev.length>=35||(maxLen>=45&&prev.length>=maxLen*.52);
  if(hasHyphen&&nextLower){
   out[out.length-1]=joinWrappedLines(prev,curr);
  }else if(nextLower&&!isListLine(curr)&&!prevAllCaps){
   out[out.length-1]=joinWrappedLines(prev,curr);
  }else if(seemsWrapped&&!endsPunct&&!prevAllCaps&&!currAllCaps&&!isListLine(curr)){
   out[out.length-1]=joinWrappedLines(prev,curr);
  }else{
   out.push(curr);
  }
 }
 return out.join('\n');
}
function cleanWrappedNotes(){
 let changed=false;
 for(const n of state.notes||[]){
  if(typeof n?.text!=='string'||!n.text.includes('\n'))continue;
  const cleaned=cleanLegacyPdfText(n.text);
  if(cleaned!==n.text){n.text=cleaned;changed=true}
 }
 return changed;
}
async function attachDrawing(ink,canvas,items,page,file,fingerprint,content,viewport){
 const key=fingerprint+':'+page,ctx=ink.getContext('2d');
 function draw(stroke){ctx.save();ctx.globalAlpha=.4;if(stroke.rects){ctx.fillStyle=inkColors[stroke.color];stroke.rects.forEach(r=>ctx.fillRect(r.x,r.y,r.w,r.h))}else{const legacy=Array.isArray(stroke),line=legacy?stroke:stroke.points;if(line?.length){ctx.globalAlpha=legacy?1:.4;ctx.strokeStyle=legacy?'#edaa16':inkColors[stroke.color];ctx.lineWidth=legacy?3:stroke.width;ctx.lineCap='round';ctx.beginPath();line.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.stroke()}}ctx.restore()}
 const redraw=(strokes=state.strokes[key]||[])=>{ctx.clearRect(0,0,ink.width,ink.height);strokes.forEach(draw);ink.dataset.markCount=String(strokes.length)};
 redraw();const layer=el('div','textLayer');layer.style.setProperty('--scale-factor',viewport.scale);ink.parentElement.append(layer);
 await pdfjsLib.renderTextLayer({textContentSource:content,container:layer,viewport}).promise;
 layer.style.width=ink.width+'px';layer.style.height=ink.height+'px';layer.style.transform=`scale(${ink.getBoundingClientRect().width/ink.width})`;pageResizeObserver.observe(ink.parentElement);
 pageLayers.set(page,{key,layer,canvas,ink,redraw,file,page});
}
let selecting=false,selectionColor='yellow',scrollFrame=0,pointerY=0,pointerX=0,selectionAnchor=null;
function textPosition(x,y){
 let best=null,score=Infinity;
 for(const p of pageLayers.values())for(const span of p.layer.querySelectorAll('span')){
  const node=span.firstChild;if(!node||node.nodeType!==3||!node.length)continue;
  const r=span.getBoundingClientRect();if(r.bottom<0||r.top>innerHeight)continue;const dy=y<r.top?r.top-y:y>r.bottom?y-r.bottom:0,dx=x<r.left?r.left-x:x>r.right?x-r.right:0;
  const rank=dy*10000+dx;if(rank<score){score=rank;best={node,r}}
 }
 if(!best)return null;const {node,r}=best;
 if(x<=r.left)return {node,offset:0};if(x>=r.right)return {node,offset:node.length};
 const range=document.createRange();let lo=0,hi=node.length;
 const caret=n=>{if(!n)return r.left;range.setStart(node,0);range.setEnd(node,n);return range.getBoundingClientRect().right};
 while(lo<hi){const mid=Math.floor((lo+hi)/2);if(caret(mid)<x)lo=mid+1;else hi=mid}
 return {node,offset:lo>0&&x-caret(lo-1)<caret(lo)-x?lo-1:lo};
}
let dragRange=null,activePointer=null,fingerHighlight=localStorage.getItem('not-atolyesi-finger')==='1',appendNextNote=false,ctrlSolo=false,pendingChoice=null;
function hideSelectionChoice(){const box=$('selectionChoice');if(box)box.hidden=true}
function positionSelectionChoice(){
 const box=$('selectionChoice');if(!box||box.hidden||!pendingChoice)return;
 const wrap=$('pages')?.parentElement;if(!wrap)return;
 const wr=wrap.getBoundingClientRect();
 let ax=wr.left+wr.width/2,ay=wr.bottom-70;
 const lp=pageLayers.get(pendingChoice.lastPage),rect=pendingChoice.lastRect;
 if(lp?.ink&&rect){
  const ir=lp.ink.getBoundingClientRect(),sx=ir.width/lp.ink.width,sy=ir.height/lp.ink.height;
  ax=ir.left+(rect.x+rect.w/2)*sx;
  ay=ir.top+(rect.y+rect.h)*sy+10;
 }else{
  const paper=$('pages')?.querySelector?.('[data-page="'+pendingChoice.lastPage+'"]');
  if(paper){const pr=paper.getBoundingClientRect();ax=pr.left+pr.width/2;ay=Math.max(wr.top+16,Math.min(wr.bottom-70,pr.bottom-40))}
 }
 const bw=box.offsetWidth||240,bh=box.offsetHeight||46;
 const maxL=Math.max(8,wr.width-bw-38),maxT=Math.max(8,wr.height-bh-(wrap.classList.contains('has-hscroll')?38:10));
 const left=Math.round((ax-wr.left)-bw/2);
 let top=Math.round(ay-wr.top);
 if(top>maxT&&lp?.ink&&rect){
  const ir=lp.ink.getBoundingClientRect(),sy=ir.height/lp.ink.height;
  const above=Math.round((ir.top+rect.y*sy)-wr.top-bh-10);
  if(above>=8)top=above;
 }
 box.style.left=Math.max(8,Math.min(maxL,left))+'px';
 box.style.top=Math.max(8,Math.min(maxT,top))+'px';
}
function showSelectionChoice(item){
 pendingChoice=item;
 const box=$('selectionChoice'),appendBtn=$('selAppendLast');
 if(!box)return commitPendingChoice('save');
 if(appendBtn){
  const last=state.notes[state.notes.length-1];
  appendBtn.hidden=!last;
  if(last)appendBtn.title=`Son karta ekle (Sayfa ${last.page||'?'})`;
 }
 box.hidden=false;
 requestAnimationFrame(positionSelectionChoice);
 status(state.notes.length?'Seçim hazır: “Kaydet” veya “Karta ekle” seçin.':'Seçim hazır: “Kaydet”e dokunun.');
}
function discardPendingChoice(){
 if(!pendingChoice)return;
 const item=pendingChoice;pendingChoice=null;hideSelectionChoice();
 for(const src of item.newSources){
  if(Array.isArray(state.strokes[src.key])){
   state.strokes[src.key]=state.strokes[src.key].filter(s=>s.id!==src.strokeId);
   if(!state.strokes[src.key].length)delete state.strokes[src.key];
  }
 }
 for(const p of pageLayers.values())p.redraw();
 status('Seçim iptal edildi.');
}
function commitPendingChoice(mode='save'){
 if(!pendingChoice)return;
 const item=pendingChoice;pendingChoice=null;hideSelectionChoice();
 const shouldAppend=(mode==='append')&&state.notes.length>0;
 if(shouldAppend){
  const target=state.notes[state.notes.length-1];
  target.text=mergeNoteTexts(target.text,item.noteText);
  target.sources??=[];target.sources.push(...item.newSources);
  target.page=mergePageLabels(target.page,item.pages);
  setAppendMode(false,true);
  window.StudyProgress?.recordFromSelection?.(null,item.noteText,target.id,item.exactAnchor);
  render();const nList=$('notes');if(nList)nList.scrollTop=nList.scrollHeight;
  mergeNoteImages(target.image,item.combined).then(img=>{target.image=img;save().catch(()=>{})}).catch(()=>{save().catch(()=>{})});
  status(`🔗 Seçim son karta eklendi (Sayfa ${target.page}).`);
 }else{
  const noteId=crypto.randomUUID();
  state.notes.push({id:noteId,sources:item.newSources,file:item.file,page:item.pages.length===1?item.pages[0]:item.pages[0]+'–'+item.pages.at(-1),text:item.noteText,kind:'highlight',color:item.color,image:item.combined.toDataURL('image/png')});
  window.StudyProgress?.recordFromSelection?.(null,item.noteText,noteId,item.exactAnchor);
  render();const nList=$('notes');if(nList)nList.scrollTop=nList.scrollHeight;save().catch(()=>{});
  status(`✓ Yeni kart kaydedildi (Sayfa ${state.notes.at(-1).page}).`);
 }
}
if($('selSaveNew'))$('selSaveNew').onclick=()=>commitPendingChoice('save');
if($('selAppendLast'))$('selAppendLast').onclick=()=>commitPendingChoice('append');
if($('selCancel'))$('selCancel').onclick=()=>discardPendingChoice();
$('pages')?.addEventListener('scroll',positionSelectionChoice,{passive:true});
addEventListener('resize',positionSelectionChoice);
function setAppendMode(on,silent=false){
 if(on&&!state.notes.length){if(!silent)status('Önce ilk sayfadan bir bölüm seç.');return}
 appendNextNote=Boolean(on);
 const ab=$('appendNoteBtn');if(ab)ab.setAttribute('aria-pressed',String(appendNextNote));
 if(!silent)status(appendNextNote?'🔗 Birleştirme açık: Alt sayfadan seçeceğiniz parça son nota eklenecek (iptal: Esc veya Ctrl).':'🔗 Birleştirme kapatıldı.');
}
if($('appendNoteBtn'))$('appendNoteBtn').onclick=()=>setAppendMode(!appendNextNote);
document.addEventListener('keydown',e=>{
 const editing=document.activeElement?.matches?.('input,textarea,[contenteditable],select');
 if(e.key==='Control'&&!e.repeat&&!e.metaKey&&!e.altKey&&!e.shiftKey)ctrlSolo=true;
 else ctrlSolo=false;
 if(e.key==='Escape'){
  if(pendingChoice){e.preventDefault();discardPendingChoice();return}
  if(appendNextNote)setAppendMode(false);
 }
 if(e.key==='Enter'&&pendingChoice&&!editing){e.preventDefault();commitPendingChoice('save')}
});
document.addEventListener('keyup',e=>{
 if(e.key==='Control'){
  const wasSolo=ctrlSolo;ctrlSolo=false;
  const activeEl=document.activeElement;
  const editing=activeEl?.matches?.('input,textarea,[contenteditable],select');
  if(wasSolo&&!selecting&&pdfDoc&&!editing)setAppendMode(!appendNextNote);
 }
});
function mergeNoteTexts(a,b){
 const prev=String(a||'').trimEnd(),next=String(b||'').trimStart();
 if(!prev)return next;
 if(!next)return prev;
 const endsSentence=/[.!?…:»"')\]”’]$/.test(prev);
 const hasHyphen=/[A-Za-zÇĞIİÖŞÜçğıöşü][-\u2010]$/.test(prev);
 const nextLower=/^[a-zçğıöşü]/.test(next);
 if(hasHyphen||!endsSentence||nextLower)return joinWrappedLines(prev,next);
 return prev+'\n\n'+next;
}
function mergePageLabels(oldPage,pages){
 const nums=[...String(oldPage||'').matchAll(/\d+/g)].map(m=>Number(m[0])).concat(pages);
 if(!nums.length)return '';
 const min=Math.min(...nums),max=Math.max(...nums);
 return min===max?min:min+'–'+max;
}
function mergeNoteImages(prevUrl,nextCanvas){
 return new Promise(resolve=>{
  if(!prevUrl){resolve(nextCanvas.toDataURL('image/png'));return}
  const img=new Image();
  img.onload=()=>{
   const c=document.createElement('canvas');c.width=Math.max(img.width,nextCanvas.width);c.height=img.height+12+nextCanvas.height;
   const cx=c.getContext('2d');cx.fillStyle='white';cx.fillRect(0,0,c.width,c.height);cx.drawImage(img,0,0);cx.drawImage(nextCanvas,0,img.height+12);
   resolve(c.toDataURL('image/png'));
  };
  img.onerror=()=>resolve(prevUrl);
  img.src=prevUrl;
 });
}
function makeRange(a,b){const r=document.createRange();r.setStart(a.node,a.offset);r.collapse(true);if(r.comparePoint(b.node,b.offset)<0){r.setStart(b.node,b.offset);r.setEnd(a.node,a.offset)}else r.setEnd(b.node,b.offset);return r}
function extendSelection(){if(!selectionAnchor)return;const p=textPosition(pointerX,pointerY);if(!p)return;dragRange=makeRange(selectionAnchor,p);try{getSelection().setBaseAndExtent(selectionAnchor.node,selectionAnchor.offset,p.node,p.offset)}catch{}}
// Fare: sol tuş. Kalem (Apple Pencil / Android kalem): her zaman işaretler. Parmak: yalnızca "Parmakla işaretle" açıkken; kapalıyken sayfayı kaydırır.
function canHighlight(e){if(e.pointerType==='mouse')return e.button===0;if(e.pointerType==='pen')return true;return fingerHighlight}
function applyFingerMode(){document.body.classList.toggle('finger-highlight',fingerHighlight);const b=$('fingerMode');if(b){b.setAttribute('aria-pressed',fingerHighlight);b.textContent=fingerHighlight?'Parmak: Açık':'Parmak: Kapalı'}}
if($('fingerMode')){$('fingerMode').hidden=!matchMedia('(any-pointer:coarse)').matches;$('fingerMode').onclick=()=>{fingerHighlight=!fingerHighlight;try{localStorage.setItem('not-atolyesi-finger',fingerHighlight?'1':'0')}catch{}applyFingerMode();status(fingerHighlight?'Parmakla sürükleyince metin işaretlenir. Kaydırmak için kapat veya sayfa kenarından kaydır.':'Parmak sayfayı kaydırır. Kalemle her zaman işaretleyebilirsin.')}}applyFingerMode();
function autoScroll(){if(!selecting)return;const panel=$('pages'),r=panel.getBoundingClientRect(),margin=32;let speed=0;if(pointerY>r.bottom-margin)speed=Math.min(16,(pointerY-r.bottom+margin)*.4);else if(pointerY<r.top+margin)speed=-Math.min(16,(r.top+margin-pointerY)*.4);if(speed){panel.scrollTop+=speed;extendSelection()}scrollFrame=requestAnimationFrame(autoScroll)}
function cancelSelecting(){if(!selecting)return;selecting=false;activePointer=null;dragRange=null;cancelAnimationFrame(scrollFrame);getSelection().removeAllRanges()}
$('pages').addEventListener('pointerdown',e=>{if(selecting||!e.isPrimary||!canHighlight(e)||!e.target.closest('.textLayer'))return;selectionAnchor=textPosition(e.clientX,e.clientY);if(!selectionAnchor)return;if(pendingChoice)commitPendingChoice('save');e.preventDefault();selecting=true;activePointer=e.pointerId;dragRange=null;selectionColor=highlightColor;pointerY=e.clientY;pointerX=e.clientX;extendSelection();scrollFrame=requestAnimationFrame(autoScroll)});
// Dokunmatik ekranda işaretleme sürerken tarayıcının kaydırmasını, büyüteç ve seçim menüsünü engelle (pointerdown, touchstart'tan önce gelir).
$('pages').addEventListener('mousedown',e=>{if(selecting)e.preventDefault()});
for(const type of ['touchstart','touchmove'])$('pages').addEventListener(type,e=>{if(selecting)e.preventDefault()},{passive:false});
document.addEventListener('pointermove',e=>{if(activePointer!==null&&e.pointerId!==activePointer)return;pointerY=e.clientY;pointerX=e.clientX;if(selecting){e.preventDefault();extendSelection()}});
document.addEventListener('pointercancel',e=>{if(e.pointerId===activePointer)cancelSelecting()});
window.addEventListener('blur',cancelSelecting);
document.addEventListener('pointerup',e=>{
 if(!selecting||(activePointer!==null&&e.pointerId!==activePointer))return;selecting=false;activePointer=null;cancelAnimationFrame(scrollFrame);
 const selection=getSelection(),range=dragRange||(selection.rangeCount?selection.getRangeAt(0):null);dragRange=null;if(!range||range.collapsed){selection.removeAllRanges();return}
 const segments=[];
 for(const p of [...pageLayers.values()].sort((a,b)=>a.page-b.page)){
  const bounds=p.layer.getBoundingClientRect(),sx=p.ink.width/bounds.width,sy=p.ink.height/bounds.height,rects=[],texts=[];
  for(const span of p.layer.querySelectorAll('span')){
   const node=span.firstChild;if(!node||node.nodeType!==Node.TEXT_NODE||!range.intersectsNode(node))continue;
   const part=document.createRange();part.selectNodeContents(node);
   if(range.startContainer===node)part.setStart(node,range.startOffset);
   if(range.endContainer===node)part.setEnd(node,range.endOffset);
   if(part.collapsed)continue;const tr=part.getBoundingClientRect();texts.push({text:part.toString(),x:tr.x,y:tr.y,w:tr.width,h:tr.height});
   for(const r of part.getClientRects()){if(r.width<.1||r.height<.1)continue;rects.push({x:Math.max(0,(r.left-bounds.left)*sx),y:Math.max(0,(r.top-bounds.top)*sy),w:r.width*sx,h:r.height*sy})}
  }
  if(!rects.length)continue;
  const stroke={id:crypto.randomUUID(),rects,color:selectionColor};(state.strokes[p.key]??=[]).push(stroke);p.redraw();
  const left=Math.max(0,Math.min(...rects.map(r=>r.x))-3),top=Math.max(0,Math.min(...rects.map(r=>r.y))-3),right=Math.min(p.ink.width,Math.max(...rects.map(r=>r.x+r.w))+3),bottom=Math.min(p.ink.height,Math.max(...rects.map(r=>r.y+r.h))+3);
  const crop=document.createElement('canvas');crop.width=Math.ceil(right-left);crop.height=Math.ceil(bottom-top);const c=crop.getContext('2d'),rx=p.canvas.width/p.ink.width,ry=p.canvas.height/p.ink.height;c.drawImage(p.canvas,left*rx,top*ry,(right-left)*rx,(bottom-top)*ry,0,0,crop.width,crop.height);c.drawImage(p.ink,left,top,right-left,bottom-top,0,0,crop.width,crop.height);segments.push({crop,p,strokeId:stroke.id,top,text:extractLines(texts)});
 }
 if(!segments.length)return;
 const combined=document.createElement('canvas');combined.width=Math.max(...segments.map(s=>s.crop.width));combined.height=segments.reduce((h,s)=>h+s.crop.height+12,0)-12;const ctx=combined.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,combined.width,combined.height);let y=0;segments.forEach(s=>{ctx.drawImage(s.crop,0,y);y+=s.crop.height+12});
 const noteText=segments.reduce((acc,s)=>mergeNoteTexts(acc,s.text),'');
 const newSources=segments.map(s=>({key:s.p.key,strokeId:s.strokeId,page:s.p.page,top:s.top}));
 const lastSeg=segments[segments.length-1];
 const lastStroke=(state.strokes[lastSeg.p.key]||[]).find(s=>s.id===lastSeg.strokeId);
 let exactAnchor=null,lastRect=null;
 if(lastStroke?.rects?.length){
  lastRect=lastStroke.rects[0];
  for(const r of lastStroke.rects){
   if((r.y+r.h)>(lastRect.y+lastRect.h)+1||(Math.abs((r.y+r.h)-(lastRect.y+lastRect.h))<=1&&(r.x+r.w)>(lastRect.x+lastRect.w)))lastRect=r;
  }
  exactAnchor={page:lastSeg.p.page,strokeId:lastSeg.strokeId,bottomPx:lastRect.y+lastRect.h,pageHeight:lastSeg.p.ink.height};
 }
 selection.removeAllRanges();
 const pending={segments,combined,noteText,newSources,exactAnchor,lastPage:lastSeg.p.page,lastRect,pages:segments.map(s=>s.p.page),file:segments[0].p.file,color:selectionColor};
 pendingChoice=pending;
 const shouldAppend=(appendNextNote||e.ctrlKey)&&state.notes.length>0;
 if(shouldAppend){commitPendingChoice('append')}
 else{showSelectionChoice(pending)}
});
$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;if(activeGeneration||window.Exams?.busy||pdfLoading){status('Önce devam eden işlemi bitir veya durdur.');e.target.value='';return}try{const bytes=await f.arrayBuffer();if(await openPDF(bytes,f.name))await write('pdf',{bytes,name:f.name})}catch(err){status('PDF açılamadı: '+(err.name==='InvalidPDFException'?'Dosya geçerli bir PDF değil veya bozulmuş. Mevcut çalışma korundu.':err.message))}finally{e.target.value=''}};
let shouldCleanWrappedNotes=false,pendingVersionWrite=false;
async function initializeVersion(){if(!window.ServerSync?.enabled)await ready;const v=await read('workspaceVersion');if(v!=='v50'){pendingVersionWrite=true;if(!['v36','v37','v38','v39','v40','v41','v42','v43','v44','v45','v46','v47','v48','v49'].includes(v))shouldCleanWrappedNotes=true}}
async function saveNow(){
 const b=$('saveNow');if(!b||b.disabled)return;b.disabled=true;
 try{if(pendingChoice)commitPendingChoice('save');const focused=document.activeElement;if(focused?.matches?.('textarea,[contenteditable]')){const txt=focused.isContentEditable?focused.innerText.replace(/\n$/,''):focused.value;const card=focused.closest('.taken-note');if(!card||txt!==undefined)focused.dispatchEvent(new Event('input',{bubbles:true}))}await save()}
 catch{}finally{b.disabled=false}
}
if($('saveNow'))$('saveNow').onclick=saveNow;
document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='s'){e.preventDefault();saveNow()}});
$('restoreReset').onclick=async()=>{try{
 if(activeGeneration||window.Exams?.busy||pdfLoading)throw Error('Önce devam eden işlemin bitmesini bekle.');
 const backup=await read('resetBackup');if(!backup)return;
 if(!confirm('Önceki çalışma geri getirilecek. Şu anki çalışma da geri dönüş için saklanacak. Devam edilsin mi?'))return;
 const current={state:structuredClone(state),pdf:await read('pdf'),'exams-v1':await read('exams-v1')||[]};
 await write('state',backup.state||{notes:[],cards:[],strokes:{},takenNotes:[]});if(backup.pdf)await write('pdf',backup.pdf);else await removeKey('pdf');await write('exams-v1',backup['exams-v1']||[]);await write('resetBackup',current);location.reload();
 }catch(e){status('Geri yükleme başarısız: '+e.message)}};
async function loadWorkspace(remote){
 const nextState=await read('state');
 if(nextState){
  state=nextState;state.takenNotes??=[];
  let changed=mergeLegacyTakenNotes();
  if(shouldCleanWrappedNotes){shouldCleanWrappedNotes=false;if(cleanWrappedNotes())changed=true}
  if(pendingVersionWrite){pendingVersionWrite=false;write('workspaceVersion','v50').catch(()=>{})}
  if(changed)save().catch(()=>{});
 }else if(pendingVersionWrite){
  shouldCleanWrappedNotes=false;pendingVersionWrite=false;write('workspaceVersion','v50').catch(()=>{});
 }
 resetBackupAvailable=!!await read('resetBackup');render();window.StudyProgress?.refreshControls?.();
 const pdf=await read('pdf');
 if(pdf&&(!remote||pdf.name!==pdfName)){await openPDF(pdf.bytes,pdf.name)}
 else if(remote){for(const p of pageLayers.values())p.redraw()}
 if(remote)status('Sunucudan güncel veriler yüklendi.');
}
(async()=>{try{
 const onServer=await window.ServerSync?.init?.();
 if(onServer){window.ServerSync.onRemoteUpdate(async()=>{if(activeGeneration||window.Exams?.busy||pdfLoading||selecting||pendingChoice)return;if(document.activeElement?.matches?.('textarea,[contenteditable]'))return;await loadWorkspace(true)})}
 await initializeVersion();await loadWorkspace(false);
 if(onServer&&!pdfDoc)status('Sunucu bağlantısı hazır · Tüm cihazlarda otomatik eşitlenir.');
}catch(e){render();status('Kayıtlı veriler açılamadı: '+e.message)}})();
try{document.modelContext?.registerTool({name:'list_notes',description:'Read saved study notes and card counts.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,untrustedContentHint:true},execute:()=>({notes:state.notes.map(({id,text,page,file})=>({id,text,page,file})),cards:state.cards.length})})}catch{}

// PDF arama (Bul), sayfaya git ve parmakla sürüklenecek kaydırma çubuğu
window.PdfNav=(()=>{
 const panel=$('pages'),bar=$('pdfFindBar'),toggle=$('toggleFind'),qInput=$('findQuery'),countEl=$('findCount'),prevBtn=$('findPrev'),nextBtn=$('findNext'),gotoInput=$('gotoPage'),gotoBtn=$('gotoBtn'),closeBtn=$('closeFind');
 const scrubber=$('pdfScrubber'),thumb=scrubber?.querySelector('.pdf-thumb'),tip=scrubber?.querySelector('.pdf-scrub-tip');
 const textCache=new Map();let matches=[],idx=-1,searchSeq=0,debounceId=0,dragging=false,dragOffset=0;
 const norm=s=>String(s||'').toLocaleLowerCase('tr-TR').replace(/\s+/g,' ');

 function clearHits(){panel.querySelectorAll('.textLayer span.find-hit').forEach(s=>s.classList.remove('find-hit'))}
 function setOpen(open){
  if(!bar)return;bar.hidden=!open;toggle?.setAttribute('aria-pressed',String(open));
  if(open){qInput?.focus();qInput?.select()}else clearHits();
 }
 if(toggle)toggle.onclick=()=>setOpen(bar.hidden);
 if(closeBtn)closeBtn.onclick=()=>setOpen(false);

 async function goToPage(num){
  if(!pdfDoc||!pdfPageCount){status('Önce bir PDF yükle.');return}
  const n=Math.max(1,Math.min(pdfPageCount,Math.round(Number(num)||1)));
  const paper=panel.querySelector('[data-page="'+n+'"]');if(!paper)return;
  panel.scrollTo({top:panel.scrollTop+paper.getBoundingClientRect().top-panel.getBoundingClientRect().top-6,behavior:'auto'});
  await ensurePage(n);
  paper.animate([{outline:'3px solid #2855dc'},{outline:'3px solid transparent'}],{duration:900});
  status('PDF sayfa '+n+' / '+pdfPageCount);
 }
 if(gotoBtn)gotoBtn.onclick=()=>goToPage(gotoInput.value);
 if(gotoInput)gotoInput.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();goToPage(gotoInput.value)}};

 async function getPageNormText(n){
  if(textCache.has(n))return textCache.get(n);
  const page=await pdfDoc.getPage(n),content=await page.getTextContent();
  const txt=norm(content.items.map(i=>i.str||'').join(' '));
  textCache.set(n,txt);return txt;
 }

 async function showMatch(i){
  if(!matches.length){countEl.textContent='0/0';clearHits();return}
  idx=((i%matches.length)+matches.length)%matches.length;
  countEl.textContent=(idx+1)+'/'+matches.length;
  const hit=matches[idx],paper=panel.querySelector('[data-page="'+hit.page+'"]');if(!paper)return;
  panel.scrollTo({top:panel.scrollTop+paper.getBoundingClientRect().top-panel.getBoundingClientRect().top-6,behavior:'auto'});
  const layerObj=await ensurePage(hit.page);clearHits();
  if(!layerObj)return;
  const needle=norm(qInput.value.trim()),tokens=needle.split(' ').filter(Boolean);
  const spans=[...layerObj.layer.querySelectorAll('span')];
  let firstSpan=null,acc='';
  const hitSpans=[];
  for(const sp of spans){
   const st=norm(sp.textContent);if(!st)continue;
   if(st.includes(needle)||(tokens.length>1&&tokens.some(t=>t.length>=2&&st.includes(t)))){hitSpans.push(sp)}
   acc+=st+' ';
  }
  hitSpans.forEach(sp=>sp.classList.add('find-hit'));
  firstSpan=hitSpans[hit.occ%hitSpans.length]||hitSpans[0];
  if(firstSpan){
   const sr=firstSpan.getBoundingClientRect(),pr=panel.getBoundingClientRect();
   panel.scrollTo({top:panel.scrollTop+sr.top-pr.top-pr.height*0.35,behavior:'smooth'});
  }
  status(`"${qInput.value.trim()}" · Sayfa ${hit.page} (${idx+1}/${matches.length})`);
 }

 async function runSearch(jumpFirst=true){
  const q=norm(qInput.value.trim());clearHits();matches=[];idx=-1;
  if(!q){countEl.textContent='';return}
  if(!pdfDoc){countEl.textContent='PDF yok';return}
  const seq=++searchSeq;countEl.textContent='…';
  for(let n=1;n<=pdfPageCount;n++){
   if(seq!==searchSeq)return;
   const txt=await getPageNormText(n);
   let pos=0,occ=0;
   while((pos=txt.indexOf(q,pos))!==-1){matches.push({page:n,occ:occ++});pos+=q.length}
  }
  if(seq!==searchSeq)return;
  if(!matches.length){countEl.textContent='0/0';status('PDF içinde eşleşme bulunamadı.');return}
  countEl.textContent='1/'+matches.length;
  if(jumpFirst)await showMatch(0);
 }

 if(qInput){
  qInput.oninput=()=>{clearTimeout(debounceId);debounceId=setTimeout(()=>runSearch(true),220)};
  qInput.onkeydown=e=>{
   if(e.key==='Enter'){e.preventDefault();if(matches.length)showMatch(idx+(e.shiftKey?-1:1));else runSearch(true)}
   else if(e.key==='Escape'){setOpen(false)}
  };
 }
 if(prevBtn)prevBtn.onclick=()=>{if(matches.length)showMatch(idx-1);else runSearch(true)};
 if(nextBtn)nextBtn.onclick=()=>{if(matches.length)showMatch(idx+1);else runSearch(true)};

 // Dokunmatik/fare ile sürüklenebilir belirgin PDF kaydırma çubuğu
 function currentPageNumber(){
  if(!pdfPageCount)return 1;
  const max=Math.max(1,panel.scrollHeight-panel.clientHeight);
  return Math.max(1,Math.min(pdfPageCount,Math.round(panel.scrollTop/max*(pdfPageCount-1))+1));
 }
 function updateScrubber(){
  if(!scrubber||!thumb)return;
  const sh=panel.scrollHeight,ch=panel.clientHeight;
  const show=pdfPageCount>0&&sh>ch+8;
  scrubber.hidden=!show;
  if(!show)return;
  const trackH=Math.max(1,scrubber.clientHeight-6);
  const thumbH=Math.max(48,Math.min(trackH,Math.round(ch/sh*trackH)));
  const maxTop=Math.max(1,trackH-thumbH);
  const ratio=panel.scrollTop/Math.max(1,sh-ch);
  const top=3+Math.round(ratio*maxTop);
  thumb.style.height=thumbH+'px';thumb.style.top=top+'px';
  if(tip&&dragging){tip.textContent='Sayfa '+currentPageNumber()+' / '+pdfPageCount;tip.style.top=Math.max(4,Math.min(scrubber.clientHeight-30,top+thumbH/2-14))+'px'}
 }
 function scrollFromPointer(clientY){
  const r=scrubber.getBoundingClientRect(),thumbH=thumb.offsetHeight,trackH=Math.max(1,r.height-6),maxTop=Math.max(1,trackH-thumbH);
  const y=Math.max(0,Math.min(maxTop,clientY-r.top-3-dragOffset));
  panel.scrollTop=(y/maxTop)*Math.max(0,panel.scrollHeight-panel.clientHeight);
  updateScrubber();
 }
 if(scrubber){
  scrubber.addEventListener('pointerdown',e=>{
   if(e.pointerType==='mouse'&&e.button!==0)return;
   e.preventDefault();dragging=true;scrubber.classList.add('dragging');
   const tr=thumb.getBoundingClientRect();
   dragOffset=(e.clientY>=tr.top&&e.clientY<=tr.bottom)?(e.clientY-tr.top):(tr.height/2);
   scrubber.setPointerCapture(e.pointerId);
   if(tip)tip.hidden=false;
   scrollFromPointer(e.clientY);
  });
  scrubber.addEventListener('pointermove',e=>{if(!dragging)return;e.preventDefault();scrollFromPointer(e.clientY)});
  const stopDrag=()=>{if(!dragging)return;dragging=false;scrubber.classList.remove('dragging');if(tip)tip.hidden=true};
  scrubber.addEventListener('pointerup',stopDrag);scrubber.addEventListener('pointercancel',stopDrag);scrubber.addEventListener('lostpointercapture',stopDrag);
  panel.addEventListener('scroll',updateScrubber,{passive:true});
  let sRaf=0;const sched=()=>{cancelAnimationFrame(sRaf);sRaf=requestAnimationFrame(updateScrubber)};
  new ResizeObserver(sched).observe(panel);new MutationObserver(sched).observe($('pagesStage')||panel,{childList:true});
 }
 return {reset(pages){textCache.clear();matches=[];idx=-1;if(countEl)countEl.textContent='';if(gotoInput){gotoInput.max=String(pages||1);gotoInput.placeholder='1–'+(pages||1)}updateScrubber()}};
})();
