(() => {
 const openBtn = $('openAnki');
 if (!openBtn) return;

 const dialog = el('dialog', 'reader-dialog');
 const top = el('div', 'exam-top');
 const title = el('h2', '', 'Notlarımı Anki’ye aktar (.apkg)');
 title.style.fontSize = '17px';
 const closeBtn = button('Kapat', () => dialog.close());
 top.append(title, closeBtn);

 const body = el('div', 'exam-body');
 const intro = el('p', 'hint', 'İndirilen .apkg dosyasını Mac, iPad (AnkiMobile) veya Android (AnkiDroid) üzerinde açtığında kartların doğrudan Anki destene eklenir.');
 intro.style.marginTop = '0';

 const fields = el('div', 'exam-fields');
 const deckLabel = el('label', '', 'Anki deste adı');
 const deckInput = el('input');
 deckInput.type = 'text';
 deckInput.value = localStorage.getItem('feynman-anki-deck') || 'Feynman Notları';
 deckInput.placeholder = 'Feynman Notları';
 deckLabel.append(deckInput);

 const srcLabel = el('label', '', 'Hangi notlar aktarılsın?');
 const srcSelect = el('select');
 const optTaken = el('option', '', '03 Notlarım'); optTaken.value = 'taken';
 const optNotes = el('option', '', '02 Notlarım'); optNotes.value = 'notes';
 srcSelect.append(optTaken, optNotes);
 srcLabel.append(srcSelect);

 const modeLabel = el('label', '', 'Kart oluşturma yöntemi');
 const modeSelect = el('select');
 const optFast = el('option', '', 'Hızlı kart (iPad / Android / Mac — anında)'); optFast.value = 'fast';
 const optAi = el('option', '', 'AI Soru–Cevap (Mac’te yerel Ollama ile)'); optAi.value = 'ai';
 modeSelect.append(optFast, optAi);
 modeLabel.append(modeSelect);

 fields.append(deckLabel, srcLabel, modeLabel);

 const msg = el('p', 'hint');
 msg.setAttribute('role', 'status');
 const prog = el('progress');
 prog.hidden = true;

 const actions = el('div', 'actions');
 const exportBtn = button('Anki (.apkg) indir', runExport, 'primary');
 const stopBtn = button('Durdur', () => controller?.abort(), 'danger');
 stopBtn.hidden = true;
 actions.append(exportBtn, stopBtn);

 body.append(intro, fields, prog, actions, msg);
 dialog.append(top, body);
 document.body.append(dialog);

 let busy = false, controller = null;

 function refreshCounts() {
  const takenCount = (state.takenNotes || []).length;
  const notesCount = (state.notes || []).length;
  optTaken.textContent = `03 Notlarım (${takenCount} not)`;
  optNotes.textContent = `02 Notlarım (${notesCount} not)`;
  if (!takenCount && notesCount) srcSelect.value = 'notes';
  else if (takenCount) srcSelect.value = 'taken';
  updateInfo();
 }

 function getSelectedNotes() {
  return srcSelect.value === 'taken' ? (state.takenNotes || []) : (state.notes || []);
 }

 function updateInfo() {
  const list = getSelectedNotes();
  exportBtn.disabled = busy || !list.length;
  if (!busy) {
   msg.textContent = list.length
    ? `${list.length} not aktarılmaya hazır.`
    : 'Seçili sütunda henüz not yok.';
  }
 }

 srcSelect.onchange = updateInfo;
 modeSelect.onchange = updateInfo;
 openBtn.onclick = () => { refreshCounts(); dialog.showModal(); };

 function makeFastCard(n, i) {
  const text = (n.text || '').trim();
  const source = [n.file, n.page ? 'Sayfa ' + n.page : ''].filter(Boolean).join(' · ');
  let front = '';
  if (text) {
   const lines = text.split(/\n+/).map(s => s.trim()).filter(Boolean);
   if (lines.length > 1 && lines[0].length <= 120) {
    front = lines[0];
   } else {
    const words = text.split(/\s+/);
    front = words.length > 10
     ? words.slice(0, 8).join(' ') + ' …' + (source ? `\n(${source})` : '')
     : (source ? `${source} · Not #${i + 1}` : `Not #${i + 1}`);
   }
  } else {
   front = source ? `${source} · Görsel Not #${i + 1}` : `Görsel Not #${i + 1}`;
  }
  return {
   id: n.id || ('fast_' + i),
   front,
   back: text || '(Görsel not)',
   source,
   color: n.color || 'yellow',
   image: n.image || '',
  };
 }

 async function downloadApkg(deckName, cards) {
  const r = await fetch('/api/export-apkg', {
   method: 'POST',
   credentials: 'same-origin',
   headers: { 'Content-Type': 'application/json' },
   body: JSON.stringify({ deckName, cards }),
  });
  if (r.status === 401) throw Error('Oturum süresi doldu; sayfayı yenileyip tekrar giriş yap.');
  if (!r.ok) {
   const d = await r.json().catch(() => ({}));
   throw Error(d.error || 'Sunucu .apkg oluşturamadı (' + r.status + ').');
  }
  const blob = await r.blob();
  const safe = deckName.replace(/[^a-zA-Z0-9çğıöşüÇĞİÖŞÜ _-]/g, '').trim().slice(0, 50) || 'feynman-notlarim';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safe + '.apkg';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
 }

 async function runExport() {
  if (busy) return;
  const list = getSelectedNotes();
  const deckName = deckInput.value.trim() || 'Feynman Notları';
  if (!list.length) { msg.textContent = 'Aktarılacak not yok.'; return; }
  try { localStorage.setItem('feynman-anki-deck', deckName); } catch {}

  busy = true;
  exportBtn.disabled = true;
  srcSelect.disabled = true;
  modeSelect.disabled = true;
  controller = new AbortController();

  try {
   let cards = [];
   if (modeSelect.value === 'fast') {
    msg.textContent = `${list.length} not .apkg dosyasına dönüştürülüyor…`;
    cards = list.map((n, i) => makeFastCard(n, i));
   } else {
    if (!window.LocalCards) throw Error('Yerel AI modülü bulunamadı.');
    stopBtn.hidden = false;
    prog.hidden = false;
    prog.max = list.length;
    prog.value = 0;
    msg.textContent = 'Mac’teki yerel Ollama bağlantısı kontrol ediliyor…';
    await LocalCards.check(controller.signal);
    for (let i = 0; i < list.length; i++) {
     const n = list[i];
     msg.textContent = `AI kart üretiliyor (${i + 1} / ${list.length})…`;
     prog.value = i;
     const qaList = await LocalCards.generate(n.text, t => { msg.textContent = `(${i + 1}/${list.length}) ${t}`; }, n.image, controller.signal);
     const source = [n.file, n.page ? 'Sayfa ' + n.page : ''].filter(Boolean).join(' · ');
     qaList.forEach((qa, k) => {
      cards.push({
       id: `${n.id}_${k}`,
       front: qa.q,
       back: qa.a,
       source: [source, ...(qa.sources || [])].filter(Boolean).join('\n'),
       color: n.color || 'yellow',
       image: n.image || '',
      });
     });
     prog.value = i + 1;
    }
    if (!cards.length) throw Error('Seçili notlardan uygun soru–cevap kartı üretilemedi.');
    msg.textContent = `${cards.length} AI soru–cevap kartı .apkg dosyasına paketleniyor…`;
   }

   await downloadApkg(deckName, cards);
   msg.textContent = `Tamam! ${cards.length} kart içeren "${deckName}.apkg" indirildi.`;
  } catch (e) {
   msg.textContent = 'Aktarılamadı: ' + e.message;
  } finally {
   busy = false;
   controller = null;
   stopBtn.hidden = true;
   prog.hidden = true;
   srcSelect.disabled = false;
   modeSelect.disabled = false;
   exportBtn.disabled = !getSelectedNotes().length;
  }
 }
})();
