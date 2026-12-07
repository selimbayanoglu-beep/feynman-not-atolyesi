window.StudyProgress = (() => {
 const btnGo = $('btnGoToLastRead');
 const panel = $('pages');
 const stage = $('pagesStage') || panel;

 let lastReadPos = null;
 let scrollDebounce = 0;
 let navigating = false;
 let activeMarkerPos = null;

 const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 const cleanText = s => String(s || '')
  .replace(/([a-zçğıöşü])\s*[-‐]\s*\n\s*([a-zçğıöşü])/giu, '$1$2')
  .replace(/\s+/g, ' ')
  .trim();
 const stripPunct = w => String(w || '').replace(/^[«"'(„\[\{]+|[.,;:!?)"'»\]\}]+$/g, '').trim();

 function ensureStore() {
  state.lastReadByBook ??= {};
  return state.lastReadByBook;
 }

 function savePosToState(pos) {
  if (!currentFile || !pos) return;
  const store = ensureStore();
  store[currentFile] = { ...pos, file: pdfName || pos.file || '' };
  if (pdfName) {
   for (const [k, v] of Object.entries(store)) {
    if (k !== currentFile && v?.file === pdfName) delete store[k];
   }
  }
  try { localStorage.setItem(`anki_last_pos_${currentFile}`, JSON.stringify(pos)); } catch {}
  updateBtn();
 }

 function loadPosFromState() {
  if (!currentFile) return null;
  const store = ensureStore();
  if (store[currentFile]?.page) return store[currentFile];
  if (pdfName) {
   const byName = Object.values(store).find(x => x?.file === pdfName && x.page);
   if (byName) return byName;
  }
  try {
   const local = JSON.parse(localStorage.getItem(`anki_last_pos_${currentFile}`) || 'null');
   if (local?.page) return local;
  } catch {}
  // İlk kez açılıyorsa ve bu kitap için alınmış notlar varsa en son notun son kelimesinden başlat
  const bookNotes = (state.notes || []).filter(n => (n.sources?.some(s => s.key.startsWith(currentFile + ':')) || n.file === pdfName) && (n.text || '').trim());
  const lastNote = bookNotes[bookNotes.length - 1];
  if (lastNote) {
   const pNum = parseInt(lastNote.sources?.[lastNote.sources.length - 1]?.page || lastNote.page) || 1;
   const txt = cleanText(lastNote.text);
   const words = txt.split(/\s+/).filter(Boolean);
   const rawLast = words[words.length - 1] || '';
   return {
    page: pNum,
    topPercent: 25,
    lastWord: stripPunct(rawLast) || rawLast,
    lastSnippet: words.slice(-3).join(' '),
    textSnippet: txt.slice(-100),
    file: pdfName || lastNote.file || '',
    timestamp: 0,
   };
  }
  return null;
 }

 function updateBtn() {
  if (!btnGo) return;
  if (pdfDoc && lastReadPos?.page) {
   btnGo.hidden = false;
   btnGo.title = `Son kaldığınız yere git (Sayfa ${lastReadPos.page})`;
   const label = btnGo.querySelector('.lr-btn-page');
   if (label) label.textContent = `s.${lastReadPos.page}`;
  } else {
   btnGo.hidden = true;
  }
 }

 function recordFromSelection(range, rawText) {
  try {
   if (!range || !rawText || !pdfDoc) return;
   const clean = cleanText(rawText);
   const words = clean.split(/\s+/).filter(Boolean);
   if (!words.length) return;

   const rects = Array.from(range.getClientRects()).filter(r => r.width > 0 && r.height > 0);
   let lastRect = rects.length ? rects[rects.length - 1] : null;
   if (!lastRect) {
    const endRange = range.cloneRange();
    endRange.collapse(false);
    const endRects = Array.from(endRange.getClientRects()).filter(r => r.width > 0 && r.height > 0);
    lastRect = endRects[0] || endRange.getBoundingClientRect();
   }

   let paper = null;
   const node = range.endContainer;
   let cur = node?.nodeType === 1 ? node : node?.parentElement;
   while (cur && !cur.classList?.contains('paper')) cur = cur.parentElement;
   paper = cur;
   if (!paper) return;

   const pageNum = parseInt(paper.dataset.page, 10);
   if (!pageNum || pageNum < 1) return;
   const paperRect = paper.getBoundingClientRect();
   if (!paperRect.height) return;

   let topPercent = 20;
   if (lastRect?.bottom) {
    const lineY = lastRect.bottom - paperRect.top;
    topPercent = Math.max(0, Math.min(100, (lineY / paperRect.height) * 100));
   }

   const rawLastWord = words[words.length - 1];
   lastReadPos = {
    page: pageNum,
    topPercent: Number(topPercent.toFixed(2)),
    lastWord: stripPunct(rawLastWord) || rawLastWord,
    lastSnippet: words.slice(-3).join(' '),
    textSnippet: clean.slice(-100),
    timestamp: Date.now(),
   };
   savePosToState(lastReadPos);
  } catch {}
 }

 function visiblePageAndPercent() {
  const papers = [...stage.querySelectorAll('.paper')];
  if (!papers.length) return { page: 1, topPercent: 0 };
  const pr = panel.getBoundingClientRect();
  const focalY = pr.top + Math.min(240, pr.height * 0.32);
  let target = papers[0];
  let best = Infinity;
  for (const p of papers) {
   const r = p.getBoundingClientRect();
   if (r.top <= focalY && r.bottom >= focalY) { target = p; break; }
   const d = Math.min(Math.abs(r.top - focalY), Math.abs(r.bottom - focalY));
   if (d < best) { best = d; target = p; }
  }
  const r = target.getBoundingClientRect();
  const relTop = Math.max(0, focalY - r.top);
  const topPercent = r.height > 0 ? Math.max(0, Math.min(100, (relTop / r.height) * 100)) : 20;
  return { page: Number(target.dataset.page) || 1, topPercent: Number(topPercent.toFixed(2)) };
 }

 function commitScrollPosition() {
  if (navigating || !pdfDoc || pdfLoading) return false;
  const { page, topPercent } = visiblePageAndPercent();
  // Son 45 saniye içinde metin çizildiyse kaydırma ile kaldığın yeri ezme
  const recentSelection = lastReadPos &&
   (lastReadPos.lastWord || lastReadPos.textSnippet) &&
   (Date.now() - (lastReadPos.timestamp || 0) < 45000);
  if (recentSelection) return false;

  const samePage = lastReadPos && lastReadPos.page === page;
  if (samePage && Math.abs((lastReadPos.topPercent || 0) - topPercent) < 3) return false;

  lastReadPos = {
   page,
   topPercent,
   lastWord: samePage ? (lastReadPos.lastWord || '') : '',
   lastSnippet: samePage ? (lastReadPos.lastSnippet || '') : '',
   textSnippet: samePage ? (lastReadPos.textSnippet || '') : '',
   timestamp: Date.now(),
  };
  savePosToState(lastReadPos);
  return true;
 }

 function recordFromScroll() {
  if (navigating || !pdfDoc || pdfLoading) return;
  clearTimeout(scrollDebounce);
  scrollDebounce = setTimeout(() => {
   if (commitScrollPosition()) save().catch(() => {});
  }, 500);
 }

 function flush() {
  clearTimeout(scrollDebounce);
  scrollDebounce = 0;
  return commitScrollPosition();
 }

 panel.addEventListener('scroll', recordFromScroll, { passive: true });

 function searchSpanInList(spans, cleanLastSnippet, cleanLastWord, textSnippet) {
  if (!spans?.length) return null;
  if (cleanLastSnippet) {
   const s = spans.slice().reverse().find(el => cleanText(el.textContent).toLowerCase().includes(cleanLastSnippet));
   if (s) return s;
  }
  if (cleanLastWord && cleanLastWord.length >= 2) {
   const wMatch = spans.slice().reverse().find(el => {
    const words = cleanText(el.textContent).toLowerCase().split(/\s+/);
    return words.some(w => stripPunct(w) === cleanLastWord);
   });
   if (wMatch) return wMatch;
   const subMatch = spans.slice().reverse().find(el => cleanText(el.textContent).toLowerCase().includes(cleanLastWord));
   if (subMatch) return subMatch;
  }
  if (textSnippet) {
   const tail = cleanText(textSnippet).slice(-20).toLowerCase().trim();
   if (tail.length >= 4) {
    const tMatch = spans.slice().reverse().find(el => cleanText(el.textContent).toLowerCase().includes(tail));
    if (tMatch) return tMatch;
   }
  }
  return null;
 }

 function clearMarkers() {
  activeMarkerPos = null;
  document.querySelectorAll('.last-read-marker-wrap').forEach(e => e.remove());
  document.querySelectorAll('.last-read-word-highlight').forEach(e => e.classList.remove('last-read-word-highlight'));
 }

 function removeLastReadMarker(event) {
  if (event) { event.stopPropagation(); event.preventDefault(); }
  activeMarkerPos = null;
  document.querySelectorAll('.last-read-marker-wrap').forEach(m => {
   m.classList.add('fade-out');
   setTimeout(() => m.remove(), 350);
  });
  document.querySelectorAll('.last-read-word-highlight').forEach(e => e.classList.remove('last-read-word-highlight'));
  status('📍 Kaldığınız yer işareti kaldırıldı.');
 }

 function renderMarkerOnPaper(paper, pageNum, topPercent, lastWord) {
  paper.querySelectorAll('.last-read-marker-wrap').forEach(e => e.remove());
  const wrap = el('div', 'last-read-marker-wrap');
  wrap.id = 'lastReadMarker';
  wrap.style.top = `${topPercent}%`;

  const line = el('div', 'last-read-line');
  const badge = el('div', 'last-read-arrow-badge');
  badge.innerHTML = `
   <div class="last-read-arrow-icon">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
     <path d="M5 12h14M12 5l7 7-7 7" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
   </div>
   <div class="last-read-text">
    <span>Kaldığınız Yer</span>
    ${lastWord ? `<span class="last-read-word-pill" title="Son sözcük: “${esc(lastWord)}”">“${esc(lastWord)}”</span>` : ''}
    <span class="last-read-page-pill">PDF s. ${pageNum}</span>
   </div>
   <button type="button" class="last-read-close-btn" title="İşareti Kaldır">✕ Kaldır</button>
  `;
  badge.querySelector('.last-read-close-btn').onclick = removeLastReadMarker;

  wrap.append(line, badge);
  paper.append(wrap);
 }

 async function showLastReadIndicator(pos, isAutoOpen = false) {
  if (!pos || !pos.page || !pdfDoc) return;
  let pageNum = Math.max(1, Math.min(pdfPageCount || 1, parseInt(pos.page, 10) || 1));

  clearMarkers();
  navigating = true;

  let paper = stage.querySelector(`[data-page="${pageNum}"]`);
  if (!paper) { navigating = false; return; }

  // Sayfayı görünür alana kaydır ve metin katmanıyla birlikte çizilmesini bekle
  const preTop = panel.scrollTop + paper.getBoundingClientRect().top - panel.getBoundingClientRect().top - 6;
  panel.scrollTop = Math.max(0, preTop);

  let layerObj = await ensurePage(pageNum);
  let spans = layerObj?.layer ? Array.from(layerObj.layer.querySelectorAll('span')) : [];
  if (!spans.length) {
   for (let i = 0; i < 8; i++) {
    await new Promise(r => setTimeout(r, 50));
    spans = layerObj?.layer ? Array.from(layerObj.layer.querySelectorAll('span')) : [];
    if (spans.length) break;
   }
  }

  let topPercent = typeof pos.topPercent === 'number' && !isNaN(pos.topPercent) ? pos.topPercent : 20;
  const cleanLastWord = stripPunct((pos.lastWord || '').toLowerCase());
  const cleanLastSnippet = cleanText(pos.lastSnippet || '').toLowerCase();

  let matchedSpan = searchSpanInList(spans, cleanLastSnippet, cleanLastWord, pos.textSnippet);

  // Sonraki sayfada da ara (iki sayfaya taşan seçimler için)
  if (!matchedSpan && pageNum < pdfPageCount && cleanLastWord) {
   const nextLayer = await ensurePage(pageNum + 1);
   const nextSpans = nextLayer?.layer ? Array.from(nextLayer.layer.querySelectorAll('span')) : [];
   const nextMatch = searchSpanInList(nextSpans, cleanLastSnippet, cleanLastWord, pos.textSnippet);
   if (nextMatch) {
    pageNum += 1;
    paper = stage.querySelector(`[data-page="${pageNum}"]`) || paper;
    layerObj = nextLayer;
    matchedSpan = nextMatch;
    pos.page = pageNum;
   }
  }

  if (matchedSpan && paper) {
   matchedSpan.classList.add('last-read-word-highlight');
   const sr = matchedSpan.getBoundingClientRect();
   const pr = paper.getBoundingClientRect();
   if (pr.height > 0) {
    topPercent = Math.max(0, Math.min(100, ((sr.bottom - pr.top) / pr.height) * 100));
   }
  }

  // Satır altı ışıklı çizgi + animasyonlu "Kaldığınız Yer" ok rozeti
  renderMarkerOnPaper(paper, pageNum, topPercent, pos.lastWord);
  activeMarkerPos = { page: pageNum, topPercent, lastWord: pos.lastWord || '', lastSnippet: pos.lastSnippet || '', textSnippet: pos.textSnippet || '' };

  // Satırın ekranın üst %35'inde rahat okunacak yüksekliğe kaydır
  const paperRect = paper.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const cardTop = panel.scrollTop + paperRect.top - panelRect.top;
  const lineYInPage = (paper.offsetHeight * topPercent) / 100;
  const targetScroll = cardTop + lineYInPage - (panel.clientHeight * 0.35);

  panel.scrollTo({ top: Math.max(0, targetScroll), behavior: isAutoOpen ? 'auto' : 'smooth' });
  setTimeout(() => { navigating = false; }, 550);

  updateBtn();
  if (isAutoOpen) {
   status(`📍 Kaldığınız son yerden devam ediyorsunuz (Sayfa ${pageNum}${pos.lastWord ? ' · “' + pos.lastWord + '”' : ''})`);
  } else {
   status(`📍 Kaldığınız yer gösteriliyor (Sayfa ${pageNum})`);
  }
 }

 if (btnGo) {
  btnGo.onclick = () => {
   if (lastReadPos?.page) showLastReadIndicator(lastReadPos, false);
  };
 }

 async function onOpenPDF() {
  lastReadPos = loadPosFromState();
  updateBtn();
  if (lastReadPos && (lastReadPos.page > 1 || lastReadPos.lastWord || (lastReadPos.topPercent || 0) > 5)) {
   await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
   await showLastReadIndicator(lastReadPos, true);
  }
 }

 function refreshControls() {
  if (currentFile) lastReadPos = loadPosFromState();
  updateBtn();
 }

 function decoratePage(paper, number) {
  if (!activeMarkerPos || activeMarkerPos.page !== number || !paper) return;
  const layer = paper.querySelector('.textLayer');
  const spans = layer ? Array.from(layer.querySelectorAll('span')) : [];
  const matched = searchSpanInList(spans, cleanText(activeMarkerPos.lastSnippet).toLowerCase(), stripPunct((activeMarkerPos.lastWord || '').toLowerCase()), activeMarkerPos.textSnippet);
  if (matched) matched.classList.add('last-read-word-highlight');
  renderMarkerOnPaper(paper, number, activeMarkerPos.topPercent, activeMarkerPos.lastWord);
 }

 return { onOpenPDF, refreshControls, recordFromSelection, showLastReadIndicator, removeLastReadMarker, flush, decoratePage };
})();
