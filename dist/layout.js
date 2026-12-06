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
 function applyZoom(){const css=getComputedStyle(panel),available=Math.max(1,panel.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight));if(panel.clientWidth>0){const w=available*zoom/100,ml=Math.round((available-w)/2)+'px';for(const paper of panel.querySelectorAll('.paper')){paper.style.width=w+'px';paper.style.marginLeft=ml}}panel.scrollLeft=0;value.textContent=zoom+'%';minus.disabled=zoom<=50;plus.disabled=zoom>=300}
 function change(next){const old=zoom;zoom=clamp(50,300,next);const top=panel.scrollTop;applyZoom();panel.scrollTop=top*zoom/old;panel.scrollLeft=0;persist()}
 const minus=button('−',()=>change(zoom-25)),plus=button('+',()=>change(zoom+25)),fit=button('Sığdır',()=>change(100));minus.setAttribute('aria-label','PDF küçült');plus.setAttribute('aria-label','PDF büyüt');minus.title='PDF küçült';plus.title='PDF büyüt';controls.append(minus,value,plus,fit);document.querySelector('[aria-label="Fosforlu kalem rengi"]').after(controls);
 let zoomRaf=0;const scheduleZoom=()=>{cancelAnimationFrame(zoomRaf);zoomRaf=requestAnimationFrame(applyZoom)};
 new ResizeObserver(scheduleZoom).observe(panel);new MutationObserver(scheduleZoom).observe(panel,{childList:true});applyZoom();
})();
