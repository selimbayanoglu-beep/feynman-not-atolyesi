window.ServerSync = (() => {
 let enabled = false, revision = 0, remoteHandler = null, busySave = 0;
 const encodeBytes = (_, v) => {
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
   const a = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
   let s = '';
   for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768));
   return { $bytes: btoa(s) };
  }
  return v;
 };
 const decodeBytes = (_, v) => (v && typeof v === 'object' && Object.keys(v).length === 1 && typeof v.$bytes === 'string'
  ? Uint8Array.from(atob(v.$bytes), c => c.charCodeAt(0)).buffer
  : v);
 const writeChains = new Map();

 function createLoginGate() {
  let gate = document.getElementById('loginGate');
  if (gate) return gate;
  gate = document.createElement('div');
  gate.id = 'loginGate';
  gate.className = 'login-gate';
  gate.innerHTML = `
   <form class="login-card" autocomplete="on">
    <div class="brand" style="margin-bottom:14px"><div class="logo">F</div><div><h2 style="margin:0">Not Atölyesi</h2><small>Sunucu girişi</small></div></div>
    <label>Kullanıcı adı<input name="username" type="text" autocomplete="username" required></label>
    <label>Şifre<input name="password" type="password" autocomplete="current-password" required></label>
    <p class="exam-error" id="loginError" role="alert" style="margin:8px 0 0;min-height:1.2em"></p>
    <button type="submit" class="primary" style="width:100%;margin-top:12px">Giriş yap</button>
   </form>`;
  document.body.append(gate);
  return gate;
 }

 function requireLogin() {
  return new Promise(resolve => {
   const gate = createLoginGate();
   const form = gate.querySelector('form');
   const err = gate.querySelector('#loginError');
   const btn = form.querySelector('button[type=submit]');
   gate.hidden = false;
   err.textContent = '';
   form.querySelector('input[name=username]').focus();
   form.onsubmit = async e => {
    e.preventDefault();
    btn.disabled = true;
    err.textContent = '';
    try {
     const r = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
       username: form.username.value.trim(),
       password: form.password.value,
      }),
     });
     const d = await r.json().catch(() => ({}));
     if (!r.ok) {
      err.textContent = d.error || 'Giriş yapılamadı.';
      return;
     }
     if (Number.isInteger(d.revision)) revision = d.revision;
     form.password.value = '';
     gate.hidden = true;
     resolve();
    } catch {
     err.textContent = 'Sunucuya ulaşılamadı.';
    } finally {
     btn.disabled = false;
    }
   };
  });
 }

 async function init() {
  try {
   const r = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
   if (!r.ok) return false;
   const ct = r.headers.get('content-type') || '';
   if (!ct.includes('application/json')) return false;
   const d = await r.json();
   if (!d?.serverMode) return false;
   enabled = true;
   if (Number.isInteger(d.revision)) revision = d.revision;
   if (!d.authenticated) await requireLogin();
   const logout = document.getElementById('logoutBtn');
   if (logout) {
    logout.hidden = false;
    logout.onclick = async () => {
     try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }); } catch {}
     location.reload();
    };
   }
   document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkRemote();
   });
   return true;
  } catch {
   enabled = false;
   return false;
  }
 }

 async function checkRemote() {
  if (!enabled || busySave > 0 || !remoteHandler) return;
  try {
   const r = await fetch('/api/data/meta', { credentials: 'same-origin', cache: 'no-store' });
   if (r.status === 401) { await requireLogin(); location.reload(); return; }
   if (!r.ok) return;
   const d = await r.json();
   if (Number.isInteger(d.revision) && d.revision > revision) {
    revision = d.revision;
    await remoteHandler();
   }
  } catch {}
 }

 async function read(key) {
  const r = await fetch('/api/data/' + encodeURIComponent(key), { credentials: 'same-origin', cache: 'no-store' });
  if (r.status === 404) return undefined;
  if (r.status === 401) { await requireLogin(); return read(key); }
  if (!r.ok) throw Error('Sunucu okuma hatası (' + r.status + ')');
  if (key === 'pdf') {
   const name = decodeURIComponent(r.headers.get('X-PDF-Name') || 'belge.pdf');
   return { bytes: await r.arrayBuffer(), name };
  }
  return JSON.parse(await r.text(), decodeBytes);
 }

 function write(key, value) {
  const prev = writeChains.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
   busySave++;
   try {
    let r;
    if (key === 'pdf') {
     r = await fetch('/api/data/pdf', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: {
       'Content-Type': 'application/octet-stream',
       'X-PDF-Name': encodeURIComponent(value.name || 'belge.pdf'),
      },
      body: value.bytes,
     });
    } else {
     r = await fetch('/api/data/' + encodeURIComponent(key), {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value, encodeBytes),
     });
    }
    if (r.status === 401) { await requireLogin(); return write(key, value); }
    if (!r.ok) {
     const d = await r.json().catch(() => ({}));
     throw Error(d.error || 'Sunucu kayıt hatası (' + r.status + ')');
    }
    const d = await r.json().catch(() => ({}));
    if (Number.isInteger(d.revision)) revision = Math.max(revision, d.revision);
   } finally {
    busySave--;
   }
  });
  writeChains.set(key, next);
  return next;
 }

 async function remove(key) {
  busySave++;
  try {
   const r = await fetch('/api/data/' + encodeURIComponent(key), { method: 'DELETE', credentials: 'same-origin' });
   if (r.status === 401) { await requireLogin(); return remove(key); }
   if (!r.ok && r.status !== 404) throw Error('Sunucu silme hatası (' + r.status + ')');
   const d = await r.json().catch(() => ({}));
   if (Number.isInteger(d.revision)) revision = Math.max(revision, d.revision);
  } finally {
   busySave--;
  }
 }

 return {
  init,
  read,
  write,
  remove,
  get enabled() { return enabled; },
  onRemoteUpdate(fn) { remoteHandler = fn; },
 };
})();
