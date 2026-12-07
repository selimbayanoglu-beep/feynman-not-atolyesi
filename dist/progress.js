window.StudyProgress = (() => {
 const openBtn = $('openProgress');
 const bmBtn = $('bookmarkBtn');
 const jumpBtn = $('jumpBookmarkBtn');
 const panel = $('pages');
 const stage = $('pagesStage') || panel;

 const STATUS_LABELS = {
  reading: 'Okunuyor',
  notes_done: 'Notlar tamamlandı',
  anki_done: 'Anki’ye aktarıldı',
  completed: 'Tamamlandı',
 };

 let saveTimer = 0;
 let restoring = false;

 function ensureState() {
  state.progress ??= { activeBookKey: '', books: {} };
  state.progress.books ??= {};
  return state.progress;
 }

 function getBook(create = false) {
  if (!currentFile) return null;
  const p = ensureState();
  let b = p.books[currentFile];
  if (!b && pdfName) {
   const byName = Object.values(p.books).find(x => x.file === pdfName);
   if (byName) {
    delete p.books[byName.key];
    byName.key = currentFile;
    p.books[currentFile] = byName;
    b = byName;
   }
  }
  if (!b && create) {
   b = {
    key: currentFile,
    file: pdfName || 'Belge.pdf',
    totalPages: pdfPageCount || 1,
    lastPage: 1,
    lastRatio: 0,
    bookmarkPage: 0,
    bookmarkRatio: 0,
    unit: '',
    status: 'reading',
    note: '',
    completedUnits: [],
    updatedAt: Date.now(),
   };
   p.books[currentFile] = b;
  }
  if (b) {
   if (pdfName) b.file = pdfName;
   if (pdfPageCount) b.totalPages = pdfPageCount;
  }
  return b || null;
 }

 function getCurrentPageAndRatio() {
  const papers = [...stage.querySelectorAll('.paper')];
  if (!papers.length) return { page: 1, ratio: 0 };
  const pr = panel.getBoundingClientRect();
  const targetY = pr.top + Math.min(80, pr.height * 0.25);
  let best = papers[0];
  let bestDist = Infinity;
  for (const paper of papers) {
   const r = paper.getBoundingClientRect();
   if (r.top <= targetY && r.bottom >= targetY) {
    best = paper;
    break;
   }
   const dist = Math.min(Math.abs(r.top - targetY), Math.abs(r.bottom - targetY));
   if (dist < bestDist) {
    bestDist = dist;
    best = paper;
   }
  }
  const page = Number(best.dataset.page) || 1;
  const maxScroll = Math.max(1, panel.scrollHeight - panel.clientHeight);
  const ratio = Math.max(0, Math.min(1, panel.scrollTop / maxScroll));
  return { page, ratio };
 }

 function decorateBookmarks() {
  const b = getBook(false);
  const bmPage = b?.bookmarkPage || 0;
  for (const paper of stage.querySelectorAll('.paper')) {
   const old = paper.querySelector('.pdf-bookmark-tag');
   if (Number(paper.dataset.page) === bmPage && bmPage > 0) {
    if (!old) paper.append(el('div', 'pdf-bookmark-tag', '🔖 Kaldığım yer'));
   } else if (old) {
    old.remove();
   }
  }
 }

 function refreshControls() {
  const b = getBook(false);
  if (bmBtn) bmBtn.disabled = !pdfDoc;
  if (jumpBtn) {
   const hasBm = Boolean(pdfDoc && b && b.bookmarkPage > 0);
   jumpBtn.hidden = !hasBm;
   if (hasBm) {
    jumpBtn.textContent = `🔖 s.${b.bookmarkPage}`;
    jumpBtn.title = `Yer imine git (Sayfa ${b.bookmarkPage})`;
   }
  }
  decorateBookmarks();
  renderEmptyResumeHint();
 }

 function renderEmptyResumeHint() {
  const empty = stage.querySelector('.empty');
  if (!empty) return;
  let hint = empty.querySelector('.resume-hint');
  const p = ensureState();
  const last = p.books[p.activeBookKey] || Object.values(p.books).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  if (!last) {
   hint?.remove();
   return;
  }
  if (!hint) {
   hint = el('div', 'resume-hint');
   empty.append(hint);
  }
  const page = last.bookmarkPage || last.lastPage || 1;
  const parts = [`Son çalışılan: ${last.file}`, `Sayfa ${page}${last.totalPages ? ' / ' + last.totalPages : ''}`];
  if (last.unit) parts.push(last.unit);
  hint.textContent = parts.join(' · ');
 }

 async function jumpTo(pageNum, ratio = null) {
  if (!pdfDoc || !pdfPageCount) {
   status('Önce bir PDF yükle.');
   return;
  }
  const n = Math.max(1, Math.min(pdfPageCount, Math.round(Number(pageNum) || 1)));
  const paper = stage.querySelector(`[data-page="${n}"]`);
  if (!paper) return;
  restoring = true;
  if (typeof ratio === 'number' && ratio > 0) {
   const maxScroll = Math.max(0, panel.scrollHeight - panel.clientHeight);
   const targetTop = Math.round(ratio * maxScroll);
   const r = paper.getBoundingClientRect();
   const pr = panel.getBoundingClientRect();
   const paperTop = panel.scrollTop + r.top - pr.top - 6;
   const paperBottom = paperTop + r.height;
   // Kayıtlı oran bu sayfa aralığındaysa tam satırına git; değilse sayfa başına git
   panel.scrollTop = (targetTop >= paperTop - 40 && targetTop <= paperBottom) ? targetTop : Math.max(0, paperTop);
  } else {
   panel.scrollTo({
    top: Math.max(0, panel.scrollTop + paper.getBoundingClientRect().top - panel.getBoundingClientRect().top - 6),
    behavior: 'auto',
   });
  }
  await ensurePage(n);
  decorateBookmarks();
  paper.animate([{ outline: '3px solid #2855dc' }, { outline: '3px solid transparent' }], { duration: 900 });
  setTimeout(() => { restoring = false; }, 350);
  status(`PDF Sayfa ${n} / ${pdfPageCount}`);
 }

 async function setBookmarkNow() {
  if (!pdfDoc) {
   status('Önce bir PDF yükle.');
   return;
  }
  const b = getBook(true);
  const { page, ratio } = getCurrentPageAndRatio();
  b.bookmarkPage = page;
  b.bookmarkRatio = ratio;
  b.lastPage = page;
  b.lastRatio = ratio;
  b.updatedAt = Date.now();
  ensureState().activeBookKey = b.key;
  refreshControls();
  await save();
  status(`Yer imi kaydedildi: Sayfa ${page} / ${pdfPageCount}`);
 }

 if (bmBtn) bmBtn.onclick = setBookmarkNow;
 if (jumpBtn) jumpBtn.onclick = () => {
  const b = getBook(false);
  if (b?.bookmarkPage) {
   b.lastPage = b.bookmarkPage;
   b.lastRatio = b.bookmarkRatio;
   save().catch(() => {});
   jumpTo(b.bookmarkPage, b.bookmarkRatio);
  }
 };

 // Okurken son sayfayı sessizce hatırla (Mac ↔ iPad)
 panel.addEventListener('scroll', () => {
  if (restoring || !pdfDoc || pdfLoading) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
   if (restoring || !pdfDoc || pdfLoading) return;
   const b = getBook(true);
   if (!b) return;
   const { page, ratio } = getCurrentPageAndRatio();
   if (b.lastPage === page && Math.abs((b.lastRatio || 0) - ratio) < 0.015) return;
   b.lastPage = page;
   b.lastRatio = ratio;
   b.updatedAt = Date.now();
   ensureState().activeBookKey = b.key;
   refreshControls();
   save().catch(() => {});
  }, 1200);
 }, { passive: true });

 async function onOpenPDF() {
  restoring = true;
  const hadRecord = Boolean(ensureState().books[currentFile] || (pdfName && Object.values(ensureState().books).some(x => x.file === pdfName)));
  const b = getBook(true);
  ensureState().activeBookKey = b.key;
  b.updatedAt = Date.now();
  refreshControls();
  if (hadRecord && (b.lastPage > 1 || b.bookmarkPage > 1 || (b.lastRatio || 0) > 0.02)) {
   const targetPage = b.lastPage > 1 ? b.lastPage : b.bookmarkPage;
   const targetRatio = b.lastPage > 1 ? b.lastRatio : b.bookmarkRatio;
   // layout.js sayfa genişliklerini uyguladıktan sonra tam konuma kaydır
   await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
   await jumpTo(targetPage, targetRatio);
   status(`${pdfName} · Sayfa ${targetPage} konumundan devam edildi.`);
  } else {
   setTimeout(() => { restoring = false; }, 350);
  }
 }

 // İlerleme ve Kitap Takip Penceresi
 const dialog = el('dialog', 'reader-dialog');
 const top = el('div', 'exam-top');
 const dTitle = el('h2', '', 'Kaldığım Yer & İlerleme');
 dTitle.style.fontSize = '17px';
 top.append(dTitle, button('Kapat', () => dialog.close()));
 const body = el('div', 'exam-body');
 dialog.append(top, body);
 document.body.append(dialog);

 function noteCountFor(file) {
  return (state.notes || []).filter(n => n.file === file).length;
 }

 function renderModal() {
  body.replaceChildren();
  const p = ensureState();
  const current = getBook(false);
  const allBooks = Object.values(p.books).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const active = current || p.books[p.activeBookKey] || allBooks[0];

  if (!active) {
   body.append(el('p', 'hint', 'Henüz kayıtlı çalışma ilerlemesi yok. Bir PDF yükleyip okumaya başladığında kaldığın sayfa, yer imleri ve ünite ilerlemen burada tutulur.'));
   return;
  }

  const card = el('div', 'progress-active');
  const page = active.bookmarkPage || active.lastPage || 1;
  const total = active.totalPages || 1;
  const pct = Math.min(100, Math.max(0, Math.round((page / total) * 100)));

  const head = el('div', 'progress-head');
  const nameEl = el('strong', '', active.file);
  const pctEl = el('span', 'pill', `%${pct}`);
  pctEl.style.float = 'none';
  head.append(nameEl, pctEl);

  const metaLine = el('div', 'hint', `Son sayfa: ${active.lastPage || 1} / ${total}` + (active.bookmarkPage ? ` · Yer imi: Sayfa ${active.bookmarkPage}` : '') + ` · ${noteCountFor(active.file)} not`);
  const bar = el('progress');
  bar.max = total;
  bar.value = page;
  bar.style.margin = '8px 0 12px';

  const fields = el('div', 'exam-fields');
  fields.style.margin = '8px 0';

  const unitLabel = el('label', '', 'Aktif ünite / konu');
  const unitInput = el('input');
  unitInput.type = 'text';
  unitInput.value = active.unit || '';
  unitInput.placeholder = 'Örn: Ünite 5 · Aydın Sayılı';
  unitInput.onchange = () => { active.unit = unitInput.value.trim(); active.updatedAt = Date.now(); save().catch(() => {}); };
  unitLabel.append(unitInput);

  const statusLabel = el('label', '', 'Çalışma durumu');
  const statusSelect = el('select');
  for (const [val, txt] of Object.entries(STATUS_LABELS)) {
   const o = el('option', '', txt);
   o.value = val;
   statusSelect.append(o);
  }
  statusSelect.value = active.status || 'reading';
  statusSelect.onchange = () => { active.status = statusSelect.value; active.updatedAt = Date.now(); save().catch(() => {}); renderModal(); };
  statusLabel.append(statusSelect);

  const noteLabel = el('label', '', 'Kaldığım yer hatırlatması');
  noteLabel.style.gridColumn = '1 / -1';
  const noteInput = el('input');
  noteInput.type = 'text';
  noteInput.value = active.note || '';
  noteInput.placeholder = 'Örn: Sayfa 109 Aydın Sayılı paragrafı bitti, rasathaneler başlıyor';
  noteInput.onchange = () => { active.note = noteInput.value.trim(); active.updatedAt = Date.now(); save().catch(() => {}); };
  noteLabel.append(noteInput);

  fields.append(unitLabel, statusLabel, noteLabel);

  const unitWrap = el('div', 'unit-chips');
  unitWrap.append(el('span', 'hint', 'Tamamlanan üniteler: '));
  const doneSet = new Set(active.completedUnits || []);
  for (let u = 1; u <= 8; u++) {
   const chip = button(`Ü${u}`, () => {
    if (doneSet.has(u)) doneSet.delete(u);
    else doneSet.add(u);
    active.completedUnits = [...doneSet].sort((a, b) => a - b);
    active.updatedAt = Date.now();
    save().catch(() => {});
    renderModal();
   });
   chip.setAttribute('aria-pressed', String(doneSet.has(u)));
   unitWrap.append(chip);
  }

  const actions = el('div', 'actions');
  if (current && current.key === active.key) {
   actions.append(button(`Kaldığım yere git (s.${page})`, async () => {
    dialog.close();
    await jumpTo(active.bookmarkPage || active.lastPage || 1, active.bookmarkPage ? active.bookmarkRatio : active.lastRatio);
   }, 'primary'));
   actions.append(button('Şimdi yer imi koy', async () => {
    await setBookmarkNow();
    renderModal();
   }));
  }

  card.append(head, metaLine, bar, fields, unitWrap, actions);
  body.append(card);

  if (allBooks.length > 0) {
   const h3 = el('h3', '', `Tüm Çalışmalar (${allBooks.length})`);
   h3.style.cssText = 'font-size:15px;margin:18px 0 8px';
   body.append(h3);
   const list = el('div', 'progress-list');
   allBooks.forEach(item => {
    const row = el('div', 'progress-item');
    const itemPage = item.bookmarkPage || item.lastPage || 1;
    const itemTotal = item.totalPages || 1;
    const itemPct = Math.min(100, Math.max(0, Math.round((itemPage / itemTotal) * 100)));
    const info = el('div', 'progress-info');
    info.append(el('strong', '', item.file));
    const sub = [
     `Sayfa ${itemPage}/${itemTotal} (%${itemPct})`,
     STATUS_LABELS[item.status] || 'Okunuyor',
     item.unit,
     item.note,
     `${noteCountFor(item.file)} not`,
    ].filter(Boolean).join(' · ');
    info.append(el('div', 'hint', sub));
    const rowActions = el('div', 'actions');
    rowActions.style.marginTop = '0';
    if (current && current.key === item.key) {
     rowActions.append(button('Git', async () => {
      dialog.close();
      await jumpTo(item.bookmarkPage || item.lastPage || 1, item.bookmarkPage ? item.bookmarkRatio : item.lastRatio);
     }, 'primary'));
    }
    rowActions.append(button('Sil', async () => {
     delete p.books[item.key];
     if (p.activeBookKey === item.key) p.activeBookKey = '';
     refreshControls();
     await save();
     renderModal();
    }, 'danger'));
    row.append(info, rowActions);
    list.append(row);
   });
   body.append(list);
  }
 }

 if (openBtn) openBtn.onclick = () => { renderModal(); dialog.showModal(); };

 return { onOpenPDF, refreshControls, decoratePage: decorateBookmarks, jumpTo };
})();
