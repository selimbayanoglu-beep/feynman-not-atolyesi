window.StudyProgress = (() => {
 const btnGo = $('btnGoToLastRead');
 const panel = $('pages');
 const stage = $('pagesStage') || panel;

 let lastReadPos = null;
 let scrollDebounce = 0;
 let navigating = false;
 let navTimer = 0;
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

 function notePosFallback(targetPage) {
  const bookNotes = (state.notes || []).filter(n =>
   (n.sources?.some(s => s.key.startsWith(currentFile + ':')) || n.file === pdfName) && (n.text || '').trim()
  );
  const candidates = targetPage
   ? bookNotes.filter(n => parseInt(n.sources?.[n.sources.length - 1]?.page || n.page, 10) === targetPage)
   : bookNotes;
  const lastNote = candidates[candidates.length - 1];
  if (!lastNote) return null;
  const pNum = parseInt(lastNote.sources?.[lastNote.sources.length - 1]?.page || lastNote.page, 10) || 1;
  const txt = cleanText(lastNote.text);
  const words = txt.split(/\s+/).filter(Boolean);
  const rawLast = words[words.length - 1] || '';
  return {
   page: pNum,
   topPercent: 50,
   lastWord: stripPunct(rawLast) || rawLast,
   lastSnippet: words.slice(-4).join(' '),
   textSnippet: txt.slice(-120),
   source: 'selection',
   file: pdfName || lastNote.file || '',
   timestamp: 0,
  };
 }

 function loadPosFromState() {
  if (!currentFile) return null;
  const store = ensureStore();
  let pos = store[currentFile]?.page ? store[currentFile] : null;
  if (!pos && pdfName) {
   pos = Object.values(store).find(x => x?.file === pdfName && x.page) || null;
  }
  if (!pos) {
   try {
    const local = JSON.parse(localStorage.getItem(`anki_last_pos_${currentFile}`) || 'null');
    if (local?.page) pos = local;
   } catch {}
  }
  if (pos) {
   // Önceki sürümden kelime bilgisi olmayan bir kaydırma kaydıysa aynı sayfadaki son notun kelimesini kurtar
   if (!pos.lastWord) {
    const noteMatch = notePosFallback(parseInt(pos.page, 10));
    if (noteMatch) return noteMatch;
   }
   return pos;
  }
  return notePosFallback(0);
 }

 function updateBtn() {
  if (!btnGo) return;
  if (pdfDoc && lastReadPos?.page) {
   btnGo.hidden = false;
   btnGo.title = `Son kaldığınız yere git (Sayfa ${lastReadPos.page}${lastReadPos.lastWord ? ' · “' + lastReadPos.lastWord + '”' : ''})`;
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

   // Seçimin gerçekten kesiştiği son görünür metin parçasının alt kenarını ölç
   let lastBottom = 0;
   const layer = paper.querySelector('.textLayer');
   if (layer) {
    for (const span of layer.querySelectorAll('span')) {
     const tn = span.firstChild;
     if (!tn || tn.nodeType !== Node.TEXT_NODE || !tn.textContent.trim()) continue;
     try {
      if (!range.intersectsNode(tn)) continue;
      const part = document.createRange();
      part.selectNodeContents(tn);
      if (range.startContainer === tn) part.setStart(tn, range.startOffset);
      if (range.endContainer === tn) part.setEnd(tn, range.endOffset);
      if (part.collapsed || !part.toString().trim()) continue;
      const rect = part.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > lastBottom) lastBottom = rect.bottom;
     } catch {}
    }
   }
   if (!lastBottom) {
    const rects = Array.from(range.getClientRects()).filter(r => r.width > 0.5 && r.height > 0.5);
    lastBottom = rects.length ? rects[rects.length - 1].bottom : 0;
   }

   let topPercent = 20;
   if (lastBottom) {
    topPercent = Math.max(0, Math.min(100, ((lastBottom - paperRect.top) / paperRect.height) * 100));
   }

   const rawLastWord = words[words.length - 1];
   lastReadPos = {
    page: pageNum,
    topPercent: Number(topPercent.toFixed(2)),
    lastWord: stripPunct(rawLastWord) || rawLastWord,
    lastSnippet: words.slice(-4).join(' '),
    textSnippet: clean.slice(-120),
    source: 'selection',
    timestamp: Date.now(),
   };
   savePosToState(lastReadPos);

   // İşaret zaten ekranda görünüyorsa yeni seçimle anında güncelle
   if (document.getElementById('lastReadMarker')) {
    activeMarkerPos = { ...lastReadPos };
    renderMarkerOnPaper(paper, pageNum, lastReadPos.topPercent, lastReadPos.lastWord);
   }
  } catch {}
 }

 function isPageInViewport(pageNum) {
  const paper = stage.querySelector(`[data-page="${pageNum}"]`);
  if (!paper) return false;
  const pr = panel.getBoundingClientRect();
  const r = paper.getBoundingClientRect();
  const overlap = Math.min(r.bottom, pr.bottom) - Math.max(r.top, pr.top);
  return overlap > Math.min(120, r.height * 0.2);
 }

 function visibleReadingAnchor() {
  const papers = [...stage.querySelectorAll('.paper')];
  if (!papers.length) return { page: 1, topPercent: 10, lastWord: '', lastSnippet: '', textSnippet: '' };
  const pr = panel.getBoundingClientRect();
  const focalY = pr.top + Math.min(220, pr.height * 0.28);
  let target = papers[0];
  let best = Infinity;
  for (const p of papers) {
   const r = p.getBoundingClientRect();
   if (r.top <= focalY && r.bottom >= focalY) { target = p; break; }
   const d = Math.min(Math.abs(r.top - focalY), Math.abs(r.bottom - focalY));
   if (d < best) { best = d; target = p; }
  }
  const r = target.getBoundingClientRect();
  const page = Number(target.dataset.page) || 1;
  const rawRel = r.height > 0 ? ((focalY - r.top) / r.height) * 100 : 18;
  const fallbackPct = Number(Math.max(8, Math.min(88, rawRel)).toFixed(2));

  // Sayfadaki gerçek metin katmanından odak çizgisine en yakın okunabilir satıra kilitle
  const layer = target.querySelector('.textLayer');
  const spans = layer ? Array.from(layer.querySelectorAll('span')) : [];
  if (spans.length && r.height > 0) {
   let bestIdx = -1;
   let bestDist = Infinity;
   for (let i = 0; i < spans.length; i++) {
    const txt = cleanText(spans[i].textContent);
    if (!txt || txt.length < 2) continue;
    const sr = spans[i].getBoundingClientRect();
    if (sr.height <= 0 || sr.width <= 0) continue;
    const pct = ((sr.bottom - r.top) / r.height) * 100;
    // Üst başlık (%5) ve alt sayfa numarası (%92+) alanlarını atla
    if (pct < 5 || pct > 92) continue;
    const midY = (sr.top + sr.bottom) / 2;
    const dist = Math.abs(midY - focalY);
    if (dist < bestDist) { bestDist = dist; bestIdx = i; }
   }
   if (bestIdx >= 0) {
    const picked = spans[bestIdx];
    const sr = picked.getBoundingClientRect();
    const snappedPct = Number(Math.max(5, Math.min(92, ((sr.bottom - r.top) / r.height) * 100)).toFixed(2));
    const windowTxt = cleanText(spans.slice(Math.max(0, bestIdx - 2), bestIdx + 1).map(s => s.textContent).join(' '));
    const words = windowTxt.split(/\s+/).filter(Boolean);
    const rawLast = words[words.length - 1] || '';
    return {
     page,
     topPercent: snappedPct,
     lastWord: stripPunct(rawLast) || rawLast,
     lastSnippet: words.slice(-4).join(' '),
     textSnippet: windowTxt.slice(-120),
    };
   }
  }
  return { page, topPercent: fallbackPct, lastWord: '', lastSnippet: '', textSnippet: '' };
 }

 function commitScrollPosition() {
  if (navigating || !pdfDoc || pdfLoading) return false;
  const anchor = visibleReadingAnchor();

  // Metin vurgulama/seçim konumu varsa aynı sayfa (veya hâlâ ekranda görünen sayfa) için kaydırma ile ezme
  if (lastReadPos?.source === 'selection' && lastReadPos.lastWord) {
   const age = Date.now() - (lastReadPos.timestamp || 0);
   if (anchor.page === lastReadPos.page) return false;
   if (age < 25000 || isPageInViewport(lastReadPos.page)) return false;
  }

  const samePage = lastReadPos && lastReadPos.page === anchor.page;
  if (samePage && Math.abs((lastReadPos.topPercent || 0) - anchor.topPercent) < 2) return false;

  lastReadPos = {
   page: anchor.page,
   topPercent: anchor.topPercent,
   lastWord: anchor.lastWord || (samePage ? lastReadPos.lastWord || '' : ''),
   lastSnippet: anchor.lastSnippet || (samePage ? lastReadPos.lastSnippet || '' : ''),
   textSnippet: anchor.textSnippet || (samePage ? lastReadPos.textSnippet || '' : ''),
   source: 'scroll',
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

 function spanPct(span, paperRect) {
  if (!paperRect || !paperRect.height) return 50;
  const sr = span.getBoundingClientRect();
  return ((sr.bottom - paperRect.top) / paperRect.height) * 100;
 }

 function pickClosestCandidate(cands, paperRect, preferredTopPercent) {
  if (!cands.length) return null;
  if (cands.length === 1 || typeof preferredTopPercent !== 'number' || !paperRect?.height) {
   return cands[cands.length - 1];
  }
  let best = cands[0], bestDist = Infinity;
  for (const el of cands) {
   const d = Math.abs(spanPct(el, paperRect) - preferredTopPercent);
   if (d < bestDist) { bestDist = d; best = el; }
  }
  return best;
 }

 function searchSpanInList(spans, cleanLastSnippet, cleanLastWord, textSnippet, paperRect, preferredTopPercent) {
  if (!spans?.length) return null;
  // Çok span'e bölünmüş ifadeleri yakalamak için kayan pencere (1..3 ardışık span) kullan
  if (cleanLastSnippet && cleanLastSnippet.length >= 4) {
   const matches = [];
   for (let i = 0; i < spans.length; i++) {
    const w1 = cleanText(spans[i].textContent).toLowerCase();
    const w2 = i > 0 ? cleanText(spans[i - 1].textContent + ' ' + spans[i].textContent).toLowerCase() : w1;
    const w3 = i > 1 ? cleanText(spans[i - 2].textContent + ' ' + spans[i - 1].textContent + ' ' + spans[i].textContent).toLowerCase() : w2;
    if (w1.includes(cleanLastSnippet) || w2.endsWith(cleanLastSnippet) || w3.endsWith(cleanLastSnippet) || w3.includes(cleanLastSnippet)) {
     matches.push(spans[i]);
    }
   }
   const picked = pickClosestCandidate(matches, paperRect, preferredTopPercent);
   if (picked) return picked;
  }
  if (cleanLastWord && cleanLastWord.length >= 2) {
   const exactMatches = spans.filter(el => {
    const words = cleanText(el.textContent).toLowerCase().split(/\s+/);
    return words.some(w => stripPunct(w) === cleanLastWord);
   });
   const pickedExact = pickClosestCandidate(exactMatches, paperRect, preferredTopPercent);
   if (pickedExact) return pickedExact;

   const subMatches = spans.filter(el => cleanText(el.textContent).toLowerCase().includes(cleanLastWord));
   const pickedSub = pickClosestCandidate(subMatches, paperRect, preferredTopPercent);
   if (pickedSub) return pickedSub;
  }
  if (textSnippet) {
   const tail = cleanText(textSnippet).slice(-24).toLowerCase().trim();
   if (tail.length >= 4) {
    const tailMatches = [];
    for (let i = 0; i < spans.length; i++) {
     const w2 = i > 0 ? cleanText(spans[i - 1].textContent + ' ' + spans[i].textContent).toLowerCase() : cleanText(spans[i].textContent).toLowerCase();
     if (w2.includes(tail)) tailMatches.push(spans[i]);
    }
    const pickedTail = pickClosestCandidate(tailMatches, paperRect, preferredTopPercent);
    if (pickedTail) return pickedTail;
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
  clearTimeout(navTimer);
  navigating = true;

  let paper = stage.querySelector(`[data-page="${pageNum}"]`);
  if (!paper) { navigating = false; return; }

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

  let matchedSpan = searchSpanInList(spans, cleanLastSnippet, cleanLastWord, pos.textSnippet, paper.getBoundingClientRect(), topPercent);

  if (!matchedSpan && pageNum < pdfPageCount && cleanLastWord) {
   const nextLayer = await ensurePage(pageNum + 1);
   const nextPaper = stage.querySelector(`[data-page="${pageNum + 1}"]`);
   const nextSpans = nextLayer?.layer ? Array.from(nextLayer.layer.querySelectorAll('span')) : [];
   const nextMatch = searchSpanInList(nextSpans, cleanLastSnippet, cleanLastWord, pos.textSnippet, nextPaper?.getBoundingClientRect(), 15);
   if (nextMatch) {
    pageNum += 1;
    paper = nextPaper || paper;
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

  renderMarkerOnPaper(paper, pageNum, topPercent, pos.lastWord);
  activeMarkerPos = {
   page: pageNum,
   topPercent,
   lastWord: pos.lastWord || '',
   lastSnippet: pos.lastSnippet || '',
   textSnippet: pos.textSnippet || '',
   source: pos.source || 'selection',
  };

  const paperRect = paper.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const cardTop = panel.scrollTop + paperRect.top - panelRect.top;
  const lineYInPage = (paper.offsetHeight * topPercent) / 100;
  const targetScroll = cardTop + lineYInPage - (panel.clientHeight * 0.35);

  panel.scrollTo({ top: Math.max(0, targetScroll), behavior: isAutoOpen ? 'auto' : 'smooth' });
  navTimer = setTimeout(() => { navigating = false; }, 750);

  updateBtn();
  if (isAutoOpen) {
   status(`📍 Kaldığınız son yerden devam ediyorsunuz (Sayfa ${pageNum}${pos.lastWord ? ' · “' + pos.lastWord + '”' : ''})`);
  } else {
   status(`📍 Kaldığınız yer gösteriliyor (Sayfa ${pageNum}${pos.lastWord ? ' · “' + pos.lastWord + '”' : ''})`);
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
  const matched = searchSpanInList(
   spans,
   cleanText(activeMarkerPos.lastSnippet).toLowerCase(),
   stripPunct((activeMarkerPos.lastWord || '').toLowerCase()),
   activeMarkerPos.textSnippet,
   paper.getBoundingClientRect(),
   activeMarkerPos.topPercent
  );
  if (matched) matched.classList.add('last-read-word-highlight');
  renderMarkerOnPaper(paper, number, activeMarkerPos.topPercent, activeMarkerPos.lastWord);
 }

 return { onOpenPDF, refreshControls, recordFromSelection, showLastReadIndicator, removeLastReadMarker, flush, decoratePage };
})();
