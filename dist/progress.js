window.StudyProgress = (() => {
 const btnGo = $('btnGoToLastRead');
 const btnMark = $('btnMarkHere');
 const panel = $('pages');
 const stage = $('pagesStage') || panel;

 let lastReadPos = null;
 let navigating = false;
 let navTimer = 0;
 let activeMarkerPos = null;

 const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 const cleanText = s => String(s || '')
  .replace(/([a-zçğıöşü])\s*[-‐]\s*\n\s*([a-zçğıöşü])/giu, '$1$2')
  .replace(/\s+/g, ' ')
  .trim();
 const stripPunct = w => String(w || '').replace(/^[«"'(„\[\{]+|[.,;:!?)"'»\]\}]+$/g, '').trim();

 // PDF.js bitişik span'ları yatay boşluğa göre birleştir
 function joinSpans(spanList) {
  let out = '', prevRight = null, prevH = 12;
  for (const el of spanList) {
   const t = (el?.textContent || '').replace(/\s+/g, ' ');
   if (!t) continue;
   const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
   const h = r && r.height > 0 ? r.height : prevH;
   if (out) {
    const gap = (r && prevRight !== null) ? (r.left - prevRight) : h * 0.3;
    if (gap > h * 0.14 && !/\s$/.test(out) && !/^\s/.test(t)) out += ' ';
   }
   out += t;
   if (r && r.width > 0) { prevRight = r.right; prevH = h; }
  }
  return cleanText(out);
 }

 function ensureStore() {
  state.lastReadByBook ??= {};
  return state.lastReadByBook;
 }

 function bookNotesList(targetPage = 0) {
  const all = (state.notes || []).filter(n =>
   (n.sources?.some(s => s.key.startsWith(currentFile + ':')) || n.file === pdfName) && (n.text || '').trim()
  );
  if (!targetPage) return all;
  return all.filter(n => parseInt(n.sources?.[n.sources.length - 1]?.page || n.page, 10) === targetPage);
 }

 // Notun son vurgusunun (stroke.rects) tam piksel koordinatlarını çıkar
 function resolveNoteAnchor(note) {
  if (!note?.sources?.length) return null;
  const lastSrc = note.sources[note.sources.length - 1];
  const pageNum = parseInt(lastSrc.page, 10) || parseInt(note.page, 10) || 1;
  const strokes = state.strokes?.[lastSrc.key] || [];
  const stroke = strokes.find(s => s.id === lastSrc.strokeId);
  const rects = stroke?.rects;
  if (rects?.length) {
   let lastRect = rects[0];
   for (const r of rects) {
    if ((r.y + r.h) > (lastRect.y + lastRect.h) + 1 || (Math.abs((r.y + r.h) - (lastRect.y + lastRect.h)) <= 1 && (r.x + r.w) > (lastRect.x + lastRect.w))) {
     lastRect = r;
    }
   }
   const pLayer = pageLayers.get(pageNum);
   const estH = pLayer?.ink?.height || 1212;
   return {
    page: pageNum,
    strokeKey: lastSrc.key,
    strokeId: lastSrc.strokeId,
    bottomPx: lastRect.y + lastRect.h,
    lastRect,
    topPercent: Number(Math.max(0, Math.min(100, ((lastRect.y + lastRect.h) / estH) * 100)).toFixed(2)),
   };
  }
  if (typeof lastSrc.top === 'number') {
   const pLayer = pageLayers.get(pageNum);
   const estH = pLayer?.ink?.height || 1212;
   return {
    page: pageNum,
    strokeKey: lastSrc.key,
    strokeId: lastSrc.strokeId,
    bottomPx: lastSrc.top + 18,
    lastRect: null,
    topPercent: Number(Math.max(0, Math.min(100, ((lastSrc.top + 18) / estH) * 100)).toFixed(2)),
   };
  }
  return null;
 }

 function notePosFallback(targetPage) {
  const candidates = bookNotesList(targetPage);
  const lastNote = candidates[candidates.length - 1];
  if (!lastNote) return null;
  const anchor = resolveNoteAnchor(lastNote);
  const pNum = anchor?.page || parseInt(lastNote.sources?.[lastNote.sources.length - 1]?.page || lastNote.page, 10) || 1;
  const txt = cleanText(lastNote.text);
  const words = txt.split(/\s+/).filter(Boolean);
  const rawLast = words[words.length - 1] || '';
  return {
   page: pNum,
   topPercent: anchor?.topPercent ?? 50,
   bottomPx: anchor?.bottomPx ?? null,
   strokeId: anchor?.strokeId || '',
   lastWord: stripPunct(rawLast) || rawLast,
   lastSnippet: words.slice(-4).join(' '),
   textSnippet: txt.slice(-120),
   noteId: lastNote.id || '',
   source: 'selection',
   file: pdfName || lastNote.file || '',
   timestamp: 0,
  };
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
   if (pos.source === 'scroll') {
    const recovered = notePosFallback(0);
    if (recovered) { savePosToState(recovered); return recovered; }
   }
   const pageNotes = bookNotesList(parseInt(pos.page, 10));
   const orphanedNote = pos.source === 'selection' && (
    (pos.noteId && !(state.notes || []).some(n => n.id === pos.noteId)) ||
    (!pos.noteId && !pageNotes.length && cleanText(pos.lastSnippet || '').length < 15)
   );
   if (orphanedNote) {
    const recovered = notePosFallback(0);
    if (recovered) { savePosToState(recovered); return recovered; }
   }
   // Seçim notunun gerçek sayfa/stroke konumu varsa sayfa kaymasını onar
   if (pos.source === 'selection' && pos.noteId) {
    const owner = (state.notes || []).find(n => n.id === pos.noteId);
    const anchor = owner ? resolveNoteAnchor(owner) : null;
    if (anchor) {
     pos = {
      ...pos,
      page: anchor.page,
      bottomPx: anchor.bottomPx,
      strokeId: anchor.strokeId,
      topPercent: anchor.topPercent,
     };
    }
   }
   if (!pos.lastWord) {
    const noteMatch = notePosFallback(parseInt(pos.page, 10));
    if (noteMatch) return noteMatch;
   }
   return pos;
  }
  return notePosFallback(0);
 }

 function updateBtn() {
  if (btnMark) btnMark.hidden = !pdfDoc;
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

 function recordFromSelection(range, rawText, noteId = '', exactAnchor = null) {
  try {
   if (!rawText || !pdfDoc) return;
   const clean = cleanText(rawText);
   const words = clean.split(/\s+/).filter(Boolean);
   if (!words.length || (clean.length < 10 && words.length < 2)) return;

   let pageNum = exactAnchor?.page || 0;
   let topPercent = 20;
   let bottomPx = exactAnchor?.bottomPx ?? null;
   let paper = pageNum ? stage.querySelector(`[data-page="${pageNum}"]`) : null;

   if (exactAnchor?.bottomPx && exactAnchor?.pageHeight) {
    topPercent = Math.max(0, Math.min(100, (exactAnchor.bottomPx / exactAnchor.pageHeight) * 100));
   } else if (range) {
    const node = range.endContainer;
    let cur = node?.nodeType === 1 ? node : node?.parentElement;
    while (cur && !cur.classList?.contains('paper')) cur = cur.parentElement;
    paper = cur;
    if (!paper) return;
    pageNum = parseInt(paper.dataset.page, 10);
    if (!pageNum || pageNum < 1) return;
    const paperRect = paper.getBoundingClientRect();
    if (!paperRect.height) return;
    const rects = Array.from(range.getClientRects()).filter(r => r.width > 0.5 && r.height > 0.5);
    const lastBottom = rects.length ? rects[rects.length - 1].bottom : 0;
    if (lastBottom) {
     topPercent = Math.max(0, Math.min(100, ((lastBottom - paperRect.top) / paperRect.height) * 100));
    }
   }
   if (!pageNum || pageNum < 1) return;

   const rawLastWord = words[words.length - 1];
   lastReadPos = {
    page: pageNum,
    topPercent: Number(topPercent.toFixed(2)),
    bottomPx: bottomPx !== null ? Number(bottomPx.toFixed(2)) : null,
    strokeId: exactAnchor?.strokeId || '',
    lastWord: stripPunct(rawLastWord) || rawLastWord,
    lastSnippet: words.slice(-4).join(' '),
    textSnippet: clean.slice(-120),
    noteId: noteId || '',
    source: 'selection',
    timestamp: Date.now(),
   };
   savePosToState(lastReadPos);

   if (paper && document.getElementById('lastReadMarker')) {
    activeMarkerPos = { ...lastReadPos };
    renderMarkerOnPaper(paper, pageNum, lastReadPos.topPercent, lastReadPos.lastWord);
   }
  } catch {}
 }

 function onNotesRemoved(removedIds) {
  if (!lastReadPos || !removedIds?.length) return;
  const set = new Set(removedIds);
  const hitById = lastReadPos.noteId && set.has(lastReadPos.noteId);
  const hitOrphan = lastReadPos.source === 'selection' && !bookNotesList(parseInt(lastReadPos.page, 10)).length;
  if (!hitById && !hitOrphan) return;
  const recovered = notePosFallback(0);
  if (recovered) {
   lastReadPos = recovered;
   savePosToState(lastReadPos);
  } else if (currentFile) {
   delete ensureStore()[currentFile];
   try { localStorage.removeItem(`anki_last_pos_${currentFile}`); } catch {}
   lastReadPos = null;
   clearMarkers();
   updateBtn();
  }
 }

 function visibleReadingAnchor() {
  const papers = [...stage.querySelectorAll('.paper')];
  if (!papers.length) return { page: 1, topPercent: 10, lastWord: '', lastSnippet: '', textSnippet: '' };
  const pr = panel.getBoundingClientRect();
  let target = papers[0], bestScore = -1;
  for (const p of papers) {
   const r = p.getBoundingClientRect();
   const overlap = Math.max(0, Math.min(r.bottom, pr.bottom) - Math.max(r.top, pr.top));
   if (overlap > bestScore) { bestScore = overlap; target = p; }
  }
  const focalY = pr.top + Math.min(220, pr.height * 0.28);
  const r = target.getBoundingClientRect();
  const page = Number(target.dataset.page) || 1;
  const rawRel = r.height > 0 ? ((focalY - r.top) / r.height) * 100 : 18;
  const fallbackPct = Number(Math.max(8, Math.min(88, rawRel)).toFixed(2));

  const layer = target.querySelector('.textLayer');
  const spans = layer ? Array.from(layer.querySelectorAll('span')) : [];
  if (spans.length && r.height > 0) {
   let bestIdx = -1;
   let bestDist = Infinity;
   for (let i = 0; i < spans.length; i++) {
    const txt = cleanText(spans[i].textContent);
    if (!txt || txt.length < 3 || /^\d+$/.test(txt)) continue;
    const sr = spans[i].getBoundingClientRect();
    if (sr.height <= 0 || sr.width <= 0) continue;
    const pct = ((sr.bottom - r.top) / r.height) * 100;
    if (pct < 6 || pct > 91) continue;
    const midY = (sr.top + sr.bottom) / 2;
    const dist = Math.abs(midY - focalY);
    if (dist < bestDist) { bestDist = dist; bestIdx = i; }
   }
   if (bestIdx >= 0) {
    const picked = spans[bestIdx];
    const sr = picked.getBoundingClientRect();
    const snappedPct = Number(Math.max(6, Math.min(91, ((sr.bottom - r.top) / r.height) * 100)).toFixed(2));
    let endIdx = bestIdx;
    while (endIdx + 1 < spans.length) {
     const curR = spans[endIdx].getBoundingClientRect();
     const nextR = spans[endIdx + 1].getBoundingClientRect();
     const nextTxt = spans[endIdx + 1].textContent || '';
     if (!nextTxt.trim()) break;
     const h = Math.max(curR.height, 10);
     if (Math.abs(nextR.top - curR.top) < h * 0.45 && (nextR.left - curR.right) <= h * 0.14) {
      endIdx++;
     } else break;
    }
    const windowTxt = joinSpans(spans.slice(Math.max(0, endIdx - 4), endIdx + 1));
    const words = windowTxt.split(/\s+/).filter(Boolean);
    const rawLast = words[words.length - 1] || '';
    const lastWord = stripPunct(rawLast) || rawLast;
    return {
     page,
     topPercent: snappedPct,
     lastWord: lastWord.length >= 3 ? lastWord : '',
     lastSnippet: words.slice(-4).join(' '),
     textSnippet: windowTxt.slice(-120),
    };
   }
  }
  return { page, topPercent: fallbackPct, lastWord: '', lastSnippet: '', textSnippet: '' };
 }

 function markCurrentSpot() {
  if (!pdfDoc || pdfLoading) { status('Önce bir PDF aç.'); return; }
  const anchor = visibleReadingAnchor();
  lastReadPos = {
   page: anchor.page,
   topPercent: anchor.topPercent,
   lastWord: anchor.lastWord,
   lastSnippet: anchor.lastSnippet,
   textSnippet: anchor.textSnippet,
   source: 'manual',
   timestamp: Date.now(),
  };
  savePosToState(lastReadPos);
  save().catch(() => {});
  showLastReadIndicator(lastReadPos, false);
  status(`📌 Sayfa ${lastReadPos.page}${lastReadPos.lastWord ? ' (“' + lastReadPos.lastWord + '”)' : ''} kaldığınız yer olarak sabitlendi.`);
 }

 function spanPct(span, paperRect) {
  if (!paperRect || !paperRect.height) return 50;
  const sr = span.getBoundingClientRect();
  return ((sr.bottom - paperRect.top) / paperRect.height) * 100;
 }

 function pickClosestCandidate(cands, paperRect, preferredTopPercent, maxDeltaPct = null) {
  if (!cands.length) return null;
  if (typeof preferredTopPercent !== 'number' || !paperRect?.height) {
   return cands[cands.length - 1];
  }
  let best = null, bestDist = Infinity;
  for (const el of cands) {
   const d = Math.abs(spanPct(el, paperRect) - preferredTopPercent);
   if (d < bestDist) { bestDist = d; best = el; }
  }
  if (maxDeltaPct !== null && bestDist > maxDeltaPct) return null;
  return best;
 }

 // Metin aramayı hedef dikey konum bandıyla sınırla; asla sayfanın alakasız bir yerine atlama
 function searchSpanInList(spans, cleanLastSnippet, cleanLastWord, textSnippet, paperRect, preferredTopPercent, maxDeltaPct = null) {
  if (!spans?.length) return null;
  if (cleanLastSnippet && cleanLastSnippet.length >= 4) {
   const matches = [];
   for (let i = 0; i < spans.length; i++) {
    const start = Math.max(0, i - 3);
    const joinedGap = joinSpans(spans.slice(start, i + 1)).toLowerCase();
    const joinedNoSpace = cleanText(spans.slice(start, i + 1).map(s => s.textContent).join('')).toLowerCase();
    if (joinedGap.includes(cleanLastSnippet) || joinedNoSpace.includes(cleanLastSnippet)) {
     matches.push(spans[i]);
    }
   }
   const picked = pickClosestCandidate(matches, paperRect, preferredTopPercent, maxDeltaPct);
   if (picked) return picked;
  }
  if (cleanLastWord && cleanLastWord.length >= 2) {
   const exactMatches = [];
   for (let i = 0; i < spans.length; i++) {
    const w1 = cleanText(spans[i].textContent).toLowerCase().split(/\s+/);
    const joined2 = i > 0 ? joinSpans([spans[i - 1], spans[i]]).toLowerCase() : '';
    if (w1.some(w => stripPunct(w) === cleanLastWord) || (joined2 && stripPunct(joined2.split(/\s+/).pop()) === cleanLastWord)) {
     exactMatches.push(spans[i]);
    }
   }
   const pickedExact = pickClosestCandidate(exactMatches, paperRect, preferredTopPercent, maxDeltaPct);
   if (pickedExact) return pickedExact;

   const subMatches = spans.filter(el => cleanText(el.textContent).toLowerCase().includes(cleanLastWord));
   const pickedSub = pickClosestCandidate(subMatches, paperRect, preferredTopPercent, maxDeltaPct);
   if (pickedSub) return pickedSub;
  }
  if (textSnippet) {
   const tail = cleanText(textSnippet).slice(-24).toLowerCase().trim();
   if (tail.length >= 4) {
    const tailMatches = [];
    for (let i = 0; i < spans.length; i++) {
     const w3 = joinSpans(spans.slice(Math.max(0, i - 2), i + 1)).toLowerCase();
     if (w3.includes(tail)) tailMatches.push(spans[i]);
    }
    const pickedTail = pickClosestCandidate(tailMatches, paperRect, preferredTopPercent, maxDeltaPct);
    if (pickedTail) return pickedTail;
   }
  }
  return null;
 }

 // Vurgu dikdörtgeni (stroke.lastRect) geometrisinden doğrudan son satırdaki span'i bul
 function findSpanByRect(spans, paperRect, inkW, inkH, rect) {
  if (!spans?.length || !paperRect?.height || !rect) return null;
  const targetBottomPx = paperRect.top + ((rect.y + rect.h) / inkH) * paperRect.height;
  const targetRightPx = paperRect.left + ((rect.x + rect.w) / inkW) * paperRect.width;
  let best = null, bestScore = Infinity;
  for (const el of spans) {
   if (!cleanText(el.textContent)) continue;
   const sr = el.getBoundingClientRect();
   if (!sr.height || !sr.width) continue;
   const dy = Math.abs(sr.bottom - targetBottomPx);
   if (dy > Math.max(24, sr.height * 1.4)) continue;
   const dx = Math.abs(sr.right - targetRightPx);
   const score = dy * 20 + dx;
   if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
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

  // Eğer kayıt bir nota bağlıysa gerçek stroke koordinatını daima öncelikle kullan
  let noteAnchor = null;
  if (pos.noteId) {
   const owner = (state.notes || []).find(n => n.id === pos.noteId);
   if (owner) noteAnchor = resolveNoteAnchor(owner);
  }
  let pageNum = Math.max(1, Math.min(pdfPageCount || 1, parseInt(noteAnchor?.page || pos.page, 10) || 1));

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
  let hasExactGeom = false;
  const inkH = layerObj?.ink?.height || 1212;
  const inkW = layerObj?.ink?.width || 851;
  const exactBottomPx = noteAnchor?.bottomPx ?? pos.bottomPx ?? null;
  if (typeof exactBottomPx === 'number' && inkH > 0) {
   topPercent = Math.max(0, Math.min(100, (exactBottomPx / inkH) * 100));
   hasExactGeom = true;
  }

  const cleanLastWord = stripPunct((pos.lastWord || '').toLowerCase());
  const cleanLastSnippet = cleanText(pos.lastSnippet || '').toLowerCase();
  const prNow = paper.getBoundingClientRect();

  // Kesin geometri biliniyorsa kelime aramasını ±4% dikey bant içinde tut; yoksa genel eşleşme yap
  let matchedSpan = searchSpanInList(
   spans,
   cleanLastSnippet,
   cleanLastWord,
   pos.textSnippet,
   prNow,
   topPercent,
   hasExactGeom ? 4 : (pos.source === 'manual' ? 6 : null)
  );
  if (!matchedSpan && noteAnchor?.lastRect) {
   matchedSpan = findSpanByRect(spans, prNow, inkW, inkH, noteAnchor.lastRect);
  }

  if (matchedSpan && paper) {
   matchedSpan.classList.add('last-read-word-highlight');
   const sr = matchedSpan.getBoundingClientRect();
   const pr = paper.getBoundingClientRect();
   if (pr.height > 0 && !hasExactGeom) {
    topPercent = Math.max(0, Math.min(100, ((sr.bottom - pr.top) / pr.height) * 100));
   }
  }

  renderMarkerOnPaper(paper, pageNum, topPercent, pos.lastWord);
  activeMarkerPos = {
   page: pageNum,
   topPercent,
   bottomPx: exactBottomPx,
   lastRect: noteAnchor?.lastRect || null,
   lastWord: pos.lastWord || '',
   lastSnippet: pos.lastSnippet || '',
   textSnippet: pos.textSnippet || '',
   noteId: pos.noteId || '',
   source: pos.source || 'selection',
  };

  const paperRect = paper.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const cardTop = panel.scrollTop + paperRect.top - panelRect.top;
  const lineYInPage = (paperRect.height * topPercent) / 100;
  const targetScroll = Math.max(0, cardTop + lineYInPage - (panel.clientHeight * 0.35));
  const farJump = isAutoOpen || Math.abs(panel.scrollTop - targetScroll) > panel.clientHeight * 1.5;

  panel.scrollTo({ top: targetScroll, behavior: farJump ? 'auto' : 'smooth' });
  navTimer = setTimeout(() => { navigating = false; }, 500);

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
 if (btnMark) {
  btnMark.onclick = markCurrentSpot;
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
  const ink = paper.querySelector('.ink');
  const spans = layer ? Array.from(layer.querySelectorAll('span')) : [];
  const pr = paper.getBoundingClientRect();
  const hasGeom = typeof activeMarkerPos.bottomPx === 'number';
  let matched = searchSpanInList(
   spans,
   cleanText(activeMarkerPos.lastSnippet).toLowerCase(),
   stripPunct((activeMarkerPos.lastWord || '').toLowerCase()),
   activeMarkerPos.textSnippet,
   pr,
   activeMarkerPos.topPercent,
   hasGeom ? 4 : null
  );
  if (!matched && activeMarkerPos.lastRect && ink) {
   matched = findSpanByRect(spans, pr, ink.width || 851, ink.height || 1212, activeMarkerPos.lastRect);
  }
  if (matched) matched.classList.add('last-read-word-highlight');
  renderMarkerOnPaper(paper, number, activeMarkerPos.topPercent, activeMarkerPos.lastWord);
 }

 return {
  onOpenPDF,
  refreshControls,
  recordFromSelection,
  onNotesRemoved,
  markCurrentSpot,
  showLastReadIndicator,
  removeLastReadMarker,
  pauseScroll: () => {},
  flush: () => false,
  decoratePage,
 };
})();
