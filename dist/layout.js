(() => {
 // Yerleşim modları: geniş ekran (4 sütun), bölünmüş (tablet dikey: PDF + seçili sütun), tek sütun (telefon).
 const main=document.querySelector('main'),sections=[...main.querySelectorAll(':scope>section')],panel=$('pages'),tabs=[...document.querySelectorAll('#tabs [data-tab]')];
 const count=sections.length,defaults=[54,23,23],clamp=(min,max,v)=>Math.max(min,Math.min(max,v)),STORAGE_KEY='not-atolyesi-layout-v3';
 let widths=[...defaults],zoom=100,split=68,tab=1,mode='wide',pdfExpanded=false;
 try{const p=JSON.parse(localStorage.getItem(STORAGE_KEY));
  if(p?.widths?.length===count&&p.widths.every(n=>Number.isFinite(n)&&n>=8)&&Math.abs(p.widths.reduce((a,b)=>a+b,0)-100)<.1)widths=p.widths;
  if(Number.isFinite(p?.zoom))zoom=clamp(50,300,p.zoom);
  if(Number.isFinite(p?.split))split=clamp(35,85,p.split);
  if(Number.isInteger(p?.tab)&&p.tab>=0&&p.tab<count)tab=p.tab;
 }catch{}
 function persist(){try{localStorage.setItem(STORAGE_KEY,JSON.stringify({widths,zoom,split,tab}))}catch{}}
 const currentMode=()=>innerWidth<=700?'single':innerWidth<=1200?'split':'wide';
 const visibleTab=()=>mode==='split'&&tab===0?1:tab;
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
  const active=visibleTab();
  sections.forEach((s,i)=>s.classList.toggle('pane-hidden',mode==='single'?i!==active:mode==='split'?i!==0&&i!==active:false));
  handles.forEach((h,i)=>{h.hidden=mode==='single'||(mode==='split'&&i>0);h.setAttribute('aria-valuenow',Math.round(mode==='split'?split:widths[i]))});
  tabs.forEach(b=>{const i=Number(b.dataset.tab);b.hidden=mode==='split'&&i===0;b.setAttribute('aria-selected',String(i===active));b.tabIndex=i===active?0:-1});
  if(mode==='wide')main.style.gridTemplateColumns=widths.map(w=>`minmax(0,${w}fr)`).join(' 10px ');
  else if(mode==='split')main.style.gridTemplateColumns=`minmax(0,${split}fr) 12px minmax(0,${100-split}fr)`;
  else main.style.gridTemplateColumns='minmax(0,1fr)';
 }
 if(expandBtn)expandBtn.onclick=()=>{pdfExpanded=!pdfExpanded;layout()};
 const labels=['PDF ve notlar genişliği','Notlar ve Notlarım genişliği'];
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
 let panRatio=0.5,lockedX=0,hDragging=false,hDragOff=0,touchLock=false;
 function syncHThumb(){
  const maxX=Math.max(0,panel.scrollWidth-panel.clientWidth);
  const hasH=maxX>2&&stage.querySelectorAll('.paper').length>0;
  wrap?.classList.toggle('has-hscroll',hasH);
  if(hScrub&&hThumb){
   hScrub.hidden=!hasH;
   if(hasH){
    const trackW=Math.max(1,hScrub.clientWidth-6),thumbW=Math.max(48,Math.min(trackW,Math.round((panel.clientWidth/panel.scrollWidth)*trackW))),maxLeft=Math.max(1,trackW-thumbW);
    const ratio=clamp(0,1,panel.scrollLeft/maxX);
    hThumb.style.width=thumbW+'px';hThumb.style.left=(3+Math.round(ratio*maxLeft))+'px';
   }
  }
 }
 function applyZoom(){
  const available=Math.max(1,panel.clientWidth-12),w=Math.round(available*zoom/100);
  if(panel.clientWidth>0){
   for(const paper of stage.querySelectorAll('.paper')){paper.style.width=w+'px';paper.style.marginLeft='auto';paper.style.marginRight='auto'}
  }
  const maxX=Math.max(0,panel.scrollWidth-panel.clientWidth);
  if(zoom<=100||maxX<=2){panRatio=0.5;lockedX=0;panel.scrollLeft=0}
  else{lockedX=Math.round(panRatio*maxX);panel.scrollLeft=lockedX}
  syncHThumb();
  value.textContent=zoom+'%';minus.disabled=zoom<=50;plus.disabled=zoom>=300;
 }
 function panFromPointer(clientX){
  const maxX=Math.max(0,panel.scrollWidth-panel.clientWidth);
  if(maxX<=0)return;
  const r=hScrub.getBoundingClientRect(),thumbW=hThumb.offsetWidth,trackW=Math.max(1,r.width-6),maxLeft=Math.max(1,trackW-thumbW);
  const x=clamp(0,maxLeft,clientX-r.left-3-hDragOff);
  panRatio=x/maxLeft;lockedX=Math.round(panRatio*maxX);panel.scrollLeft=lockedX;
  syncHThumb();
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
 // Dokunmatik kaydırmada yatay sapmayı kilitle; yatay konum yalnızca alt çubuktan kontrol edilir
 panel.addEventListener('touchstart',()=>{touchLock=true;panel.scrollLeft=lockedX},{passive:true});
 panel.addEventListener('touchend',()=>{setTimeout(()=>{touchLock=false},150)},{passive:true});
 panel.addEventListener('scroll',()=>{
  if(touchLock&&!hDragging&&Math.abs(panel.scrollLeft-lockedX)>1){panel.scrollLeft=lockedX}
  else if(!hDragging){const maxX=Math.max(0,panel.scrollWidth-panel.clientWidth);if(maxX>2){lockedX=panel.scrollLeft;panRatio=lockedX/maxX;syncHThumb()}}
 },{passive:true});
 function change(next){const old=zoom;zoom=clamp(50,300,next);if(zoom<=100)panRatio=0.5;const top=panel.scrollTop;applyZoom();panel.scrollTop=top*zoom/old;persist()}
 const minus=button('−',()=>change(zoom-5)),plus=button('+',()=>change(zoom+5)),fit=button('Sığdır',()=>change(100));minus.setAttribute('aria-label','PDF küçült');plus.setAttribute('aria-label','PDF büyüt');minus.title='PDF küçült (-%5)';plus.title='PDF büyüt (+%5)';controls.append(minus,value,plus,fit);document.querySelector('[aria-label="Fosforlu kalem rengi"]').after(controls);
 let zoomRaf=0;const scheduleZoom=()=>{cancelAnimationFrame(zoomRaf);zoomRaf=requestAnimationFrame(applyZoom)};
 new ResizeObserver(scheduleZoom).observe(panel);new MutationObserver(scheduleZoom).observe(stage,{childList:true});applyZoom();
})();
