(() => {
 const colorNames = { yellow: 'Sarı', green: 'Yeşil', red: 'Kırmızı', blue: 'Mavi' };
 const colorBg = { yellow: '#fff7c2', green: '#d7f7df', red: '#ffdce0', blue: '#dcecff' };
 const colorBar = { yellow: '#e6c200', green: '#2fb858', red: '#e04f58', blue: '#3b82f6' };

 // 02 Notlarım başlığına "Oku / PDF" düğmesi ekle
 const heading = $('noteCount')?.closest('.heading');
 const h2 = heading?.querySelector('h2');
 if (!h2) return;

 const openBtn = button('Oku / PDF', openReader, 'primary');
 openBtn.id = 'openNotesPdf';
 openBtn.style.cssText = 'padding:3px 9px;font-size:12px;margin-left:6px';
 h2.append(openBtn);

 let filterColor = 'all';

 const dialog = el('dialog', 'reader-dialog');
 const top = el('div', 'exam-top');
 const titleWrap = el('div');
 const titleEl = el('h2', '', 'Notlarım · Toplu Okuma');
 titleEl.style.fontSize = '17px';
 titleWrap.append(titleEl);

 const topActions = el('div', 'actions');
 topActions.style.marginTop = '0';
 const pdfBtn = button('PDF indir', exportPdf, 'primary');
 const printBtn = button('Yazdır', printNotes);
 const closeBtn = button('Kapat', () => dialog.close());
 topActions.append(pdfBtn, printBtn, closeBtn);
 top.append(titleWrap, topActions);

 const filterBar = el('div', 'reader-filters');
 const filterButtons = new Map();
 for (const [key, label] of [['all', 'Tümü'], ['starred', '★ Seçilenler'], ['yellow', 'Sarı'], ['green', 'Yeşil'], ['red', 'Kırmızı'], ['blue', 'Mavi']]) {
  const b = button(label, () => { filterColor = key; renderList(); });
  if (key !== 'all') {
   const dot = el('span', 'reader-dot');
   dot.style.background = inkColors[key] || '#f2c200';
   if (key !== 'starred') b.prepend(dot);
  }
  filterButtons.set(key, b);
  filterBar.append(b);
 }

 const body = el('div', 'exam-body reader-body');
 const msg = el('p', 'hint');
 msg.setAttribute('role', 'status');
 msg.style.margin = '0 0 10px';
 const listEl = el('div', 'reader-list');
 body.append(filterBar, msg, listEl);
 dialog.append(top, body);
 document.body.append(dialog);

 function filteredItems() {
  const items = state.notes || [];
  if (filterColor === 'all') return items;
  if (filterColor === 'starred') return items.filter(t => t.starred);
  return items.filter(t => (t.color || 'yellow') === filterColor);
 }

 function renderList() {
  for (const [k, b] of filterButtons) b.setAttribute('aria-pressed', String(k === filterColor));
  const items = filteredItems();
  pdfBtn.disabled = !items.length;
  printBtn.disabled = !items.length;
  const suffix = filterColor === 'all' ? '' : filterColor === 'starred' ? ' (★ Seçilenler)' : ' (' + colorNames[filterColor] + ')';
  msg.textContent = items.length
   ? `${items.length} not listeleniyor${suffix}.`
   : 'Bu filtrede henüz not yok. PDF’te çizerek veya “☆ Seç” düğmesiyle ekleyebilirsin.';
  listEl.replaceChildren();
  items.forEach(t => {
   const c = inkColors[t.color] ? t.color : 'yellow';
   const card = el('article', 'reader-card');
   card.style.setProperty('--bar', colorBar[c]);
   card.style.setProperty('--bg', colorBg[c]);
   const meta = [t.file, t.page ? 'Sayfa ' + t.page : ''].filter(Boolean).join(' · ');
   if (meta) card.append(el('div', 'meta', meta));
   if (!(t.text || '').trim() && t.image) card.append(picture(t.image));
   if (t.text) card.append(el('div', 'reader-text', t.text));
   listEl.append(card);
  });
 }

 function openReader() {
  renderList();
  dialog.showModal();
 }

 function printNotes() {
  const items = filteredItems();
  if (!items.length) return;
  const w = window.open('', '_blank');
  if (!w) { msg.textContent = 'Açılır pencere engellendi; bunun yerine "PDF indir" düğmesini kullanabilirsin.'; return; }
  const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cardsHtml = items.map(t => {
   const c = inkColors[t.color] ? t.color : 'yellow';
   const meta = [t.file, t.page ? 'Sayfa ' + t.page : ''].filter(Boolean).join(' · ');
   return `<article class="c" style="border-left-color:${colorBar[c]};background:${colorBg[c]}">${meta ? `<div class="m">${esc(meta)}</div>` : ''}${!(t.text || '').trim() && t.image ? `<img src="${t.image}">` : ''}${t.text ? `<div class="t">${esc(t.text)}</div>` : ''}</article>`;
  }).join('');
  w.document.write(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>Notlarım</title><style>body{font:15px/1.6 -apple-system,system-ui,sans-serif;color:#18233b;max-width:740px;margin:24px auto;padding:0 16px}h1{font-size:20px;margin:0 0 14px}.c{border:1px solid #d5deec;border-left:6px solid;border-radius:8px;padding:10px 14px;margin-bottom:10px;break-inside:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact}.m{font-size:12px;color:#52627d;margin-bottom:4px}.t{white-space:pre-wrap;word-break:normal;overflow-wrap:break-word;text-align:justify}img{max-width:100%;border-radius:4px;margin:4px 0}</style></head><body><h1>Notlarım (${items.length})</h1>${cardsHtml}<script>onload=()=>{print()}<\/script></body></html>`);
  w.document.close();
 }

 // Metni piksel genişliğine göre satırlara böl (Türkçe karakter ve uzun kelime güvenli)
 function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of String(text || '').split('\n')) {
   if (!para.trim()) { out.push({ text: '', justify: false }); continue; }
   const words = para.split(/\s+/);
   const wrapped = [];
   let line = '';
   for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width <= maxW) {
     line = test;
    } else {
     if (line) wrapped.push(line);
     if (ctx.measureText(word).width <= maxW) {
      line = word;
     } else {
      // Çok uzun tek kelimeyi taşmadan kır
      let chunk = '';
      for (const ch of word) {
       if (ctx.measureText(chunk + ch).width > maxW && chunk) { wrapped.push(chunk); chunk = ch; }
       else chunk += ch;
      }
      line = chunk;
     }
    }
   }
   if (line) wrapped.push(line);
   for (let i = 0; i < wrapped.length; i++) {
    out.push({ text: wrapped[i], justify: i < wrapped.length - 1 });
   }
  }
  return out;
 }
 function drawPdfLine(ctx, item, x, y, maxW) {
  const ln = item.text;
  if (!item.justify || !ln.includes(' ')) { ctx.fillText(ln, x, y); return; }
  const words = ln.split(' ').filter(Boolean);
  if (words.length < 2) { ctx.fillText(ln, x, y); return; }
  const rawW = words.reduce((s, w) => s + ctx.measureText(w).width, 0);
  const gap = (maxW - rawW) / (words.length - 1);
  if (gap <= 0 || gap > ctx.measureText(' ').width * 5) { ctx.fillText(ln, x, y); return; }
  let cx = x;
  for (let i = 0; i < words.length; i++) {
   ctx.fillText(words[i], cx, y);
   cx += ctx.measureText(words[i]).width + gap;
  }
 }

 function loadImage(src) {
  return new Promise((resolve, reject) => {
   const img = new Image();
   img.onload = () => resolve(img);
   img.onerror = reject;
   img.src = src;
  });
 }

 // JPEG sayfalarını standart çok sayfalı PDF 1.4 ikilisine paketle (sıfır dış kütüphane)
 function buildPdfFromJpegs(pages) {
  const enc = new TextEncoder();
  const chunks = [];
  let offset = 0;
  const offsets = [0];
  const pushStr = s => { const b = enc.encode(s); chunks.push(b); offset += b.length; };
  const pushBytes = b => { chunks.push(b); offset += b.length; };

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const pageCount = pages.length;
  // Nesne ID düzeni: 1=Catalog, 2=Pages, her sayfa i için: page=3+i*3, img=4+i*3, content=5+i*3
  const kids = [];
  for (let i = 0; i < pageCount; i++) kids.push(`${3 + i * 3} 0 R`);

  offsets.push(offset);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets.push(offset);
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pageCount} >>\nendobj\n`);

  for (let i = 0; i < pageCount; i++) {
   const p = pages[i];
   const pageId = 3 + i * 3;
   const imgId = 4 + i * 3;
   const contentId = 5 + i * 3;
   const streamStr = `q\n${p.ptW.toFixed(2)} 0 0 ${p.ptH.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
   const streamBytes = enc.encode(streamStr);

   offsets.push(offset);
   pushStr(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.ptW.toFixed(2)} ${p.ptH.toFixed(2)}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`);

   offsets.push(offset);
   pushStr(`${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.pxW} /Height ${p.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
   pushBytes(p.jpeg);
   pushStr('\nendstream\nendobj\n');

   offsets.push(offset);
   pushStr(`${contentId} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
   pushBytes(streamBytes);
   pushStr('endstream\nendobj\n');
  }

  const xrefOffset = offset;
  pushStr(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < offsets.length; i++) {
   pushStr(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  }
  pushStr(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
 }

 function dataUrlToBytes(url) {
  const bin = atob(url.split(',')[1]);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
 }

 async function exportPdf() {
  const items = filteredItems();
  if (!items.length) return;
  pdfBtn.disabled = true;
  msg.textContent = 'PDF hazırlanıyor…';
  try {
   const ptW = 595.28, ptH = 841.89, scale = 2;
   const pxW = Math.round(ptW * scale), pxH = Math.round(ptH * scale);
   const marginX = 44 * scale, marginTop = 44 * scale, marginBottom = 46 * scale;
   const contentW = pxW - marginX * 2;
   const fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
   const padX = 14 * scale, padY = 10 * scale, barW = 5 * scale;
   const textMaxW = contentW - padX * 2 - barW;
   const bodyFont = `${12.5 * scale}px ${fontFamily}`;
   const metaFont = `600 ${9.5 * scale}px ${fontFamily}`;
   const lineH = 18 * scale;

   const canvases = [];
   let canvas, ctx, y;
   function newPage(isFirst) {
    canvas = document.createElement('canvas');
    canvas.width = pxW; canvas.height = pxH;
    ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pxW, pxH);
    canvases.push(canvas);
    y = marginTop;
    if (isFirst) {
     ctx.fillStyle = '#18233b';
     ctx.font = `700 ${18 * scale}px ${fontFamily}`;
     const label = filterColor === 'all' ? 'Notlarım' : filterColor === 'starred' ? 'Notlarım (★ Seçilenler)' : `Notlarım (${colorNames[filterColor]})`;
     ctx.fillText(label, marginX, y + 16 * scale);
     ctx.fillStyle = '#63708a';
     ctx.font = `${10 * scale}px ${fontFamily}`;
     const sub = `${items.length} not · ${new Date().toLocaleDateString('tr-TR')}`;
     ctx.fillText(sub, marginX, y + 32 * scale);
     ctx.strokeStyle = '#dce2ed';
     ctx.lineWidth = scale;
     ctx.beginPath(); ctx.moveTo(marginX, y + 40 * scale); ctx.lineTo(pxW - marginX, y + 40 * scale); ctx.stroke();
     y += 52 * scale;
    }
   }

   newPage(true);

   for (const t of items) {
    const c = inkColors[t.color] ? t.color : 'yellow';
    const meta = [t.file, t.page ? 'Sayfa ' + t.page : ''].filter(Boolean).join(' · ');
    ctx.font = bodyFont;
    const allLines = t.text ? wrapLines(ctx, t.text, textMaxW) : [];
    let img = null, imgW = 0, imgH = 0;
    if (!(t.text || '').trim() && t.image) {
     try {
      img = await loadImage(t.image);
      const ratio = Math.min(1, textMaxW / img.width, (260 * scale) / img.height);
      imgW = Math.round(img.width * ratio);
      imgH = Math.round(img.height * ratio);
     } catch {}
    }

    const metaH = meta ? 15 * scale : 0;
    const imgBlockH = img ? imgH + 8 * scale : 0;
    let lineStart = 0;

    // Çok uzun notları bile sayfa dışına taşmadan temiz biçimde böl
    do {
     const firstSlice = lineStart === 0;
     const topExtra = (firstSlice ? metaH + imgBlockH : 0) + padY * 2;
     const availH = (pxH - marginBottom) - y;
     const minNeeded = topExtra + (allLines.length ? lineH : 0);
     if (availH < minNeeded && y > marginTop + 20 * scale) {
      newPage(false);
     }
     const maxLinesHere = Math.max(1, Math.floor(((pxH - marginBottom) - y - topExtra) / lineH));
     const slice = allLines.slice(lineStart, lineStart + maxLinesHere);
     const cardH = topExtra + slice.length * lineH;

     // Kart arka planı, sol renk şeridi ve çerçeve
     ctx.fillStyle = colorBg[c];
     ctx.fillRect(marginX, y, contentW, cardH);
     ctx.fillStyle = colorBar[c];
     ctx.fillRect(marginX, y, barW, cardH);
     ctx.strokeStyle = '#d5deec';
     ctx.lineWidth = scale * 0.75;
     ctx.strokeRect(marginX, y, contentW, cardH);

     let cy = y + padY;
     const tx = marginX + barW + padX;
     if (firstSlice && meta) {
      ctx.fillStyle = '#52627d';
      ctx.font = metaFont;
      ctx.fillText(meta, tx, cy + 9 * scale);
      cy += metaH;
     }
     if (firstSlice && img) {
      ctx.drawImage(img, tx, cy, imgW, imgH);
      cy += imgBlockH;
     }
     if (slice.length) {
      ctx.fillStyle = '#18233b';
      ctx.font = bodyFont;
      for (const ln of slice) {
       drawPdfLine(ctx, ln, tx, cy + 12.5 * scale, textMaxW);
       cy += lineH;
      }
     }
     y += cardH + 10 * scale;
     lineStart += slice.length;
    } while (lineStart < allLines.length);
   }

   // Her sayfaya sayfa numarası ekle ve JPEG üret
   const totalPages = canvases.length;
   const pages = canvases.map((cv, idx) => {
    const c2 = cv.getContext('2d');
    c2.fillStyle = '#63708a';
    c2.font = `${9.5 * scale}px ${fontFamily}`;
    const label = `Sayfa ${idx + 1} / ${totalPages}`;
    c2.fillText(label, pxW - marginX - c2.measureText(label).width, pxH - 22 * scale);
    return { ptW, ptH, pxW, pxH, jpeg: dataUrlToBytes(cv.toDataURL('image/jpeg', 0.92)) };
   });

   const blob = buildPdfFromJpegs(pages);
   const url = URL.createObjectURL(blob);
   const a = document.createElement('a');
   const stamp = new Date().toISOString().slice(0, 10);
   a.href = url;
   a.download = `notlarim-${stamp}.pdf`;
   document.body.append(a);
   a.click();
   a.remove();
   setTimeout(() => URL.revokeObjectURL(url), 60000);
   msg.textContent = `PDF indirildi (${totalPages} sayfa, ${items.length} not).`;
  } catch (e) {
   msg.textContent = 'PDF oluşturulamadı: ' + e.message;
  } finally {
   pdfBtn.disabled = !filteredItems().length;
  }
 }
})();
