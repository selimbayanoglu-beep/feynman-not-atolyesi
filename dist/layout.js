(() => {
 const main=document.querySelector('main'),sections=[...main.children],panel=$('pages');let widths=[46,28,26],zoom=100;
 try{const p=JSON.parse(localStorage.getItem('not-atolyesi-layout'));if(p?.widths?.length===3&&p.widths.every(n=>Number.isFinite(n)&&n>=8)&&Math.abs(p.widths.reduce((a,b)=>a+b,0)-100)<.1)widths=p.widths;if(Number.isFinite(p?.zoom))zoom=Math.max(50,Math.min(300,p.zoom))}catch{}
 function persist(){try{localStorage.setItem('not-atolyesi-layout',JSON.stringify({widths,zoom}))}catch{}}
 const handles=[];
 function layout(){main.style.gridTemplateColumns=`minmax(0,${widths[0]}fr) 10px minmax(0,${widths[1]}fr) 10px minmax(0,${widths[2]}fr)`;handles.forEach((h,i)=>h.setAttribute('aria-valuenow',Math.round(widths[i])))}
 for(let i=0;i<2;i++){
  const h=el('div','column-handle');h.tabIndex=0;h.setAttribute('role','separator');h.setAttribute('aria-orientation','vertical');h.setAttribute('aria-label',i===0?'PDF ve notlar genişliği':'Notlar ve kartlar genişliği');h.setAttribute('aria-valuemin','8');h.setAttribute('aria-valuemax','84');main.insertBefore(h,sections[i+1]);handles.push(h);
  const adjust=(start,delta)=>{const total=start[i]+start[i+1];widths=[...start];widths[i]=Math.max(8,Math.min(total-8,start[i]+delta));widths[i+1]=total-widths[i];layout()};
  h.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();const start=[...widths],x=e.clientX,w=main.getBoundingClientRect().width-20;h.setPointerCapture(e.pointerId);document.body.classList.add('resizing-columns');h.onpointermove=e=>adjust(start,(e.clientX-x)/w*100)};
  const stop=()=>{h.onpointermove=null;document.body.classList.remove('resizing-columns');persist()};h.onpointerup=stop;h.onpointercancel=stop;h.onlostpointercapture=stop;
  h.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();adjust([...widths],e.key==='ArrowLeft'?-2:2);persist()};
 }layout();
 const controls=el('div','tools pdf-zoom'),value=el('output');value.setAttribute('aria-label','PDF yakınlaştırma oranı');
 function applyZoom(){const css=getComputedStyle(panel),available=Math.max(1,panel.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight));for(const paper of panel.querySelectorAll('.paper'))paper.style.width=available*zoom/100+'px';value.textContent=zoom+'%';minus.disabled=zoom<=50;plus.disabled=zoom>=300}
 function change(next){const old=zoom;zoom=Math.max(50,Math.min(300,next));const top=panel.scrollTop,left=panel.scrollLeft;applyZoom();panel.scrollTop=top*zoom/old;panel.scrollLeft=left*zoom/old;persist()}
 const minus=button('−',()=>change(zoom-25)),plus=button('+',()=>change(zoom+25)),fit=button('Sığdır',()=>change(100));minus.setAttribute('aria-label','PDF küçült');plus.setAttribute('aria-label','PDF büyüt');minus.title='PDF küçült';plus.title='PDF büyüt';controls.append(minus,value,plus,fit);document.querySelector('[aria-label="Fosforlu kalem rengi"]').after(controls);
 new ResizeObserver(applyZoom).observe(panel);new MutationObserver(applyZoom).observe(panel,{childList:true});applyZoom();
})();
