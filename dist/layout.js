(() => {
 // Yerleşim modları: geniş ekran (4 sütun), bölünmüş (tablet dikey: PDF + seçili sütun), tek sütun (telefon).
 const main=document.querySelector('main'),sections=[...main.querySelectorAll(':scope>section')],panel=$('pages'),tabs=[...document.querySelectorAll('#tabs [data-tab]')];
 const count=sections.length,defaults=[66,34],clamp=(min,max,v)=>Math.max(min,Math.min(max,v)),STORAGE_KEY='not-atolyesi-layout-v4';
 let widths=[...defaults],zoom=100,split=68,tab=0,mode='wide',pdfExpanded=false;
 try{const p=JSON.parse(localStorage.getItem(STORAGE_KEY));
  if(p?.widths?.length===count&&p.widths.every(n=>Number.isFinite(n)&&n>=8)&&Math.abs(p.widths.reduce((a,b)=>a+b,0)-100)<.1)widths=p.widths;
  if(Number.isFinite(p?.zoom))zoom=clamp(50,300,p.zoom);
  if(Number.isFinite(p?.split))split=clamp(35,85,p.split);
  if(Number.isInteger(p?.tab)&&p.tab>=0&&p.tab<count)tab=p.tab;
 }catch{}
 function persist(){try{localStorage.setItem(STORAGE_KEY,JSON.stringify({widths,zoom,split,tab}))}catch{}}
 const currentMode=()=>innerWidth<=700?'single':innerWidth<=1200?'split':'wide';
 const handles=[];
 const expandBtn=$('expandPdf');
 function layout(){
  mode=currentMode();document.body.dataset.layout=mode;document.body.classList.toggle('pdf-expanded',pdfExpanded);
  if(expandBtn){expandBtn.setAttribute('aria-pressed',String(pdfExpanded));expandBtn.textContent=pdfExpanded?'✕':'⛶'}
  if(pdfExpanded){
   sections.forEach((s,i)=>s.classList.toggle('pane-hidden',i!==0));
   handles.forEach(h=>h.hidden=true);
   main.style.gridTemplateColumns='minmax(0,1fr)';
   return;
  }
  const active=clamp(0,count-1,tab);
  sections.forEach((s,i)=>s.classList.toggle('pane-hidden',mode==='single'?i!==active:false));
  handles.forEach((h,i)=>{h.hidden=mode==='single';h.setAttribute('aria-valuenow',Math.round(mode==='split'?split:widths[i]))});
  tabs.forEach(b=>{const i=Number(b.dataset.tab);b.setAttribute('aria-selected',String(i===active));b.tabIndex=i===active?0:-1});
  if(mode==='wide')main.style.gridTemplateColumns=widths.map(w=>`minmax(0,${w}fr)`).join(' 10px ');
  else if(mode==='split')main.style.gridTemplateColumns=`minmax(0,${split}fr) 12px minmax(0,${100-split}fr)`;
  else main.style.gridTemplateColumns='minmax(0,1fr)';
 }
 if(expandBtn)expandBtn.onclick=()=>{pdfExpanded=!pdfExpanded;layout()};
 const labels=['PDF ve notlar genişliği'];
 for(let i=0;i<count-1;i++){
  const h=el('div','column-handle');h.tabIndex=0;h.setAttribute('role','separator');h.setAttribute('aria-orientation','vertical');h.setAttribute('aria-label',labels[i]||'Sütun genişliği');h.setAttribute('aria-valuemin','8');h.setAttribute('aria-valuemax','84');main.insertBefore(h,sections[i+1]);handles.push(h);
  const adjust=(start,delta)=>{
   if(mode==='split'){split=clamp(35,85,start.split+delta)}
   else{const w=start.widths,total=w[i]+w[i+1];widths=[...w];widths[i]=clamp(8,total-8,w[i]+delta);widths[i+1]=total-widths[i]}
   layout();
  };
  h.onpointerdown=e=>{if(e.pointerType==='mouse'&&e.button!==0)return;e.preventDefault();const start={widths:[...widths],split},x=e.clientX,w=main.getBoundingClientRect().width-(mode==='split'?14:10*(count-1));h.setPointerCapture(e.pointerId);document.body.classList.add('resizing-columns');h.onpointermove=e=>adjust(start,(e.clientX-x)/w*100)};
  const stop=()=>{h.onpointermove=null;document.body.classList.remove('resizing-columns');persist()};h.onpointerup=stop;h.onpointercancel=stop;h.onlostpointercapture=stop;
  h.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();adjust({widths:[...widths],split},e.key==='ArrowLeft'?-2:2);persist()};
 }
 tabs.forEach(b=>{
  b.onclick=()=>{tab=Number(b.dataset.tab);layout();persist()};
  b.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const visible=tabs.filter(t=>!t.hidden),k=visible.indexOf(b),next=visible[(k+(e.key==='ArrowLeft'?-1:1)+visible.length)%visible.length];next.click();next.focus()};
 });
 window.Layout={show(i){if(mode==='wide')return;tab=i;layout();persist()},get mode(){return mode}};
 addEventListener('resize',layout);layout();
 const controls=el('div','tools pdf-zoom'),value=el('output');value.setAttribute('aria-label','PDF yakınlaştırma oranı');
 const wrap=panel.parentElement,stage=$('pagesStage')||panel,hScrub=$('pdfHScrubber'),hThumb=hScrub?.querySelector('.pdf-hthumb');
 let panRatio=0.5,hDragging=false,hDragOff=0,syncingH=false;
 function syncHThumb(maxX,offsetX){
  const totalW=panel.scrollWidth||stage.offsetWidth||panel.clientWidth;
  const hasH=maxX>2&&stage.querySelectorAll('.paper').length>0;
  wrap?.classList.toggle('has-hscroll',hasH);
  if(hScrub&&hThumb){
   hScrub.hidden=!hasH;
   if(hasH){
    const trackW=Math.max(1,hScrub.clientWidth-6),thumbW=Math.max(48,Math.min(trackW,Math.round((panel.clientWidth/totalW)*trackW))),maxLeft=Math.max(1,trackW-thumbW);
    const ratio=clamp(0,1,offsetX/maxX);
    hThumb.style.width=thumbW+'px';hThumb.style.left=(3+Math.round(ratio*maxLeft))+'px';
   }
  }
 }
 function setPanelScrollX(offsetX){
  syncingH=true;
  panel.scrollLeft=offsetX;
  requestAnimationFrame(()=>{syncingH=false});
 }
 function applyZoom(){
  const available=Math.max(1,panel.clientWidth-12),w=Math.round(available*zoom/100);
  if(panel.clientWidth>0){
   for(const paper of stage.querySelectorAll('.paper')){paper.style.width=w+'px';paper.style.marginLeft='auto';paper.style.marginRight='auto'}
  }
  if(stage.style.transform)stage.style.transform='';
  const maxX=Math.max(0,panel.scrollWidth-panel.clientWidth);
  let offsetX=0;
  if(zoom<=100||maxX<=2){panRatio=0.5;offsetX=0}
  else{offsetX=Math.round(panRatio*maxX)}
  setPanelScrollX(offsetX);
  syncHThumb(maxX,panel.scrollLeft);
  value.textContent=zoom+'%';minus.disabled=zoom<=50;plus.disabled=zoom>=300;
  scheduleSharpen();
 }
 let sharpTimer=0;
 function scheduleSharpen(){if(!stage.querySelector('.paper'))return;clearTimeout(sharpTimer);sharpTimer=setTimeout(()=>window.refreshPdfSharpness?.(),180)}
 function panFromPointer(clientX){
  const maxX=Math.max(0,panel.scrollWidth-panel.clientWidth);
  if(maxX<=0)return;
  const r=hScrub.getBoundingClientRect(),thumbW=hThumb.offsetWidth,trackW=Math.max(1,r.width-6),maxLeft=Math.max(1,trackW-thumbW);
  const x=clamp(0,maxLeft,clientX-r.left-3-hDragOff);
  panRatio=x/maxLeft;
  const offsetX=Math.round(panRatio*maxX);
  setPanelScrollX(offsetX);
  syncHThumb(maxX,panel.scrollLeft);
 }
 if(hScrub){
  hScrub.addEventListener('pointerdown',e=>{
   if(e.pointerType==='mouse'&&e.button!==0)return;
   e.preventDefault();hDragging=true;hScrub.classList.add('dragging');
   const tr=hThumb.getBoundingClientRect();
   hDragOff=(e.clientX>=tr.left&&e.clientX<=tr.right)?(e.clientX-tr.left):(tr.width/2);
   hScrub.setPointerCapture(e.pointerId);
   panFromPointer(e.clientX);
  });
  hScrub.addEventListener('pointermove',e=>{if(!hDragging)return;e.preventDefault();panFromPointer(e.clientX)});
  const stopH=()=>{if(!hDragging)return;hDragging=false;hScrub.classList.remove('dragging')};
  hScrub.addEventListener('pointerup',stopH);hScrub.addEventListener('pointercancel',stopH);hScrub.addEventListener('lostpointercapture',stopH);
  hScrub.addEventListener('dblclick',()=>{panRatio=0.5;applyZoom()});
 }
 panel.addEventListener('scroll',()=>{
  if(syncingH)return;
  const maxX=Math.max(0,panel.scrollWidth-panel.clientWidth);
  if(maxX<=2){panRatio=0.5;if(panel.scrollLeft!==0)panel.scrollLeft=0;return}
  panRatio=clamp(0,1,panel.scrollLeft/maxX);
  syncHThumb(maxX,panel.scrollLeft);
 },{passive:true});
 // iPadOS/iOS Safari'de + / - hızlı dokunuşlarında veya iki parmak hareketinde pencere bütününün yakınlaşmasını/kaymasını engelle
 const resetViewportScroll=()=>{if(window.scrollX||window.scrollY)window.scrollTo(0,0);if(document.documentElement.scrollLeft)document.documentElement.scrollLeft=0;if(document.body.scrollLeft)document.body.scrollLeft=0};
 ['gesturestart','gesturechange','gestureend'].forEach(ev=>document.addEventListener(ev,e=>e.preventDefault(),{passive:false}));
 window.addEventListener('scroll',resetViewportScroll,{passive:true});
 function change(next){const old=zoom;zoom=clamp(50,300,next);if(zoom<=100)panRatio=0.5;window.StudyProgress?.pauseScroll?.(600);const top=panel.scrollTop;applyZoom();panel.scrollTop=top*zoom/old;resetViewportScroll();persist()}
 const minus=button('−',()=>change(zoom-5)),plus=button('+',()=>change(zoom+5)),fit=button('Sığdır',()=>change(100));minus.setAttribute('aria-label','PDF küçült');plus.setAttribute('aria-label','PDF büyüt');minus.title='PDF küçült (-%5)';plus.title='PDF büyüt (+%5)';
 let lastZoomTap=0;
 controls.addEventListener('touchend',e=>{const btn=e.target?.closest?.('button'),now=Date.now();if(btn&&now-lastZoomTap<350){if(e.cancelable)e.preventDefault();btn.click()}lastZoomTap=now},{passive:false});
 controls.append(minus,value,plus,fit);document.querySelector('[aria-label="Fosforlu kalem rengi"]').after(controls);
 let zoomRaf=0;const scheduleZoom=()=>{cancelAnimationFrame(zoomRaf);zoomRaf=requestAnimationFrame(applyZoom)};
 new ResizeObserver(scheduleZoom).observe(panel);new MutationObserver(scheduleZoom).observe(stage,{childList:true});applyZoom();
})();
