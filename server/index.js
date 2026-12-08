'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { createMirror } = require('./mirror');

const ROOT_DIR = path.resolve(__dirname, '..');
function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const k = trimmed.slice(0, eq).trim();
      let v = trimmed.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (k && process.env[k] === undefined) process.env[k] = v;
    }
  } catch {}
}
loadDotEnv();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
let APP_USER = process.env.APP_USER || 'selim';
let APP_PASSWORD = process.env.APP_PASSWORD || '';
const COOKIE_NAME = 'feynman_session';
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 gün
const MAX_JSON_BYTES = 80 * 1024 * 1024; // 80 MB (gömülü görseller dahil)
const MAX_PDF_BYTES = 150 * 1024 * 1024; // 150 MB

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

fs.mkdirSync(DATA_DIR, { recursive: true });

function loadOrCreateSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  const secretPath = path.join(DATA_DIR, '.session-secret');
  try {
    const existing = fs.readFileSync(secretPath, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {}
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretPath, generated, { mode: 0o600 });
  return generated;
}

const SESSION_SECRET = loadOrCreateSecret();

if (!APP_PASSWORD) {
  console.log('Bilgi: APP_PASSWORD henüz ayarlanmamış; tarayıcıdan ilk kurulum bekleniyor.');
}

function isLoopbackReq(req) {
  const ip = req.socket.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

// Basit kaba kuvvet (brute-force) koruması
const loginAttempts = new Map();
function checkRateLimit(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) return { ok: true };
  if (rec.count >= 10) return { ok: false, retryAfter: Math.ceil((rec.resetAt - now) / 1000) };
  return { ok: true };
}
function recordFailure(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
  } else {
    rec.count += 1;
  }
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function signToken(payloadObj) {
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || Date.now() > data.exp) return null;
    if (data.u !== APP_USER) return null;
    return data;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isSecureRequest(req) {
  return req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
}

function isAuthenticated(req) {
  const cookies = parseCookies(req);
  return Boolean(verifyToken(cookies[COOKIE_NAME]));
}

function sendJson(res, statusCode, body, extraHeaders = {}) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(data);
}

async function readBody(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('İstek boyutu sınırı aşıldı.');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Atomik dosya yazma ve sürüm (revision) takibi
const metaPath = path.join(DATA_DIR, 'meta.json');
let meta = { revision: 0, updatedAt: 0 };
try {
  meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
} catch {}

async function atomicWrite(filePath, content) {
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, content);
  await fsp.rename(tmp, filePath);
}

async function bumpRevision() {
  meta = { revision: (meta.revision || 0) + 1, updatedAt: Date.now() };
  await atomicWrite(metaPath, JSON.stringify(meta));
  return meta;
}

const JSON_KEYS = {
  state: 'state.json',
  'exams-v1': 'exams.json',
  resetBackup: 'reset-backup.json',
  workspaceVersion: 'workspace-version.json',
};

const mirror = createMirror({
  rootDir: ROOT_DIR,
  dataDir: DATA_DIR,
  jsonKeys: JSON_KEYS,
  atomicWrite,
});

async function handleApi(req, res, url) {
  const pathname = url.pathname;

  if (pathname === '/api/me' && req.method === 'GET') {
    const auth = Boolean(APP_PASSWORD) && isAuthenticated(req);
    return sendJson(res, 200, {
      serverMode: true,
      needsSetup: !APP_PASSWORD,
      authenticated: auth,
      user: auth ? APP_USER : null,
      revision: meta.revision,
      backup: auth ? mirror.getStatus() : undefined,
    });
  }

  if (pathname === '/api/setup' && req.method === 'POST') {
    if (APP_PASSWORD) {
      return sendJson(res, 403, { error: 'Sunucu kurulumu zaten tamamlanmış.' });
    }
    if (!isLoopbackReq(req)) {
      return sendJson(res, 403, { error: 'İlk kurulum yalnızca bu bilgisayardan (localhost) yapılabilir.' });
    }
    let body;
    try {
      body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: 'Geçersiz istek.' });
    }
    const username = String(body.username || '').trim() || 'selim';
    const password = String(body.password || '');
    if (password.length < 4) {
      return sendJson(res, 400, { error: 'Şifre en az 4 karakter olmalıdır.' });
    }
    const mirrorRemote = body.mirrorRemote !== false;
    const remoteUrl = String(body.remoteUrl || 'https://not.159.195.255.168.nip.io').trim().replace(/\/+$/, '');
    const remoteSsh = String(body.remoteSsh || 'root@159.195.255.168').trim();
    const lines = [
      `APP_USER=${username}`,
      `APP_PASSWORD=${JSON.stringify(password)}`,
      `PORT=${PORT}`,
      ...(mirrorRemote && remoteUrl ? [
        `REMOTE_BACKUP_URL=${remoteUrl}`,
        `REMOTE_BACKUP_USER=${username}`,
        `REMOTE_BACKUP_PASSWORD=${JSON.stringify(password)}`,
        `REMOTE_BACKUP_SSH=${remoteSsh}`,
        `REMOTE_BACKUP_DIR=/root/feynman-not-atolyesi`,
      ] : []),
    ];
    await fsp.writeFile(path.join(ROOT_DIR, '.env'), lines.join('\n') + '\n', { mode: 0o600 });
    APP_USER = username;
    APP_PASSWORD = password;
    process.env.APP_USER = username;
    process.env.APP_PASSWORD = password;
    if (mirrorRemote && remoteUrl) {
      process.env.REMOTE_BACKUP_URL = remoteUrl;
      process.env.REMOTE_BACKUP_USER = username;
      process.env.REMOTE_BACKUP_PASSWORD = password;
      process.env.REMOTE_BACKUP_SSH = remoteSsh;
      process.env.REMOTE_BACKUP_DIR = '/root/feynman-not-atolyesi';
      mirror.scheduleMirror(800);
    }
    const token = signToken({ u: APP_USER, exp: Date.now() + SESSION_MAX_AGE_SEC * 1000 });
    const cookieParts = [
      `${COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${SESSION_MAX_AGE_SEC}`,
    ];
    if (isSecureRequest(req)) cookieParts.push('Secure');
    return sendJson(
      res,
      200,
      { ok: true, user: APP_USER, revision: meta.revision, backup: mirror.getStatus() },
      { 'Set-Cookie': cookieParts.join('; ') }
    );
  }

  if (pathname === '/api/login' && req.method === 'POST') {
    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
    const rl = checkRateLimit(ip);
    if (!rl.ok) {
      return sendJson(res, 429, { error: `Çok fazla başarısız deneme. ${rl.retryAfter} saniye sonra tekrar dene.` });
    }
    let body;
    try {
      body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: 'Geçersiz istek.' });
    }
    if (!safeEqual(body.username || '', APP_USER) || !safeEqual(body.password || '', APP_PASSWORD)) {
      recordFailure(ip);
      return sendJson(res, 401, { error: 'Kullanıcı adı veya şifre hatalı.' });
    }
    loginAttempts.delete(ip);
    const token = signToken({ u: APP_USER, exp: Date.now() + SESSION_MAX_AGE_SEC * 1000 });
    const cookieParts = [
      `${COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${SESSION_MAX_AGE_SEC}`,
    ];
    if (isSecureRequest(req)) cookieParts.push('Secure');
    return sendJson(
      res,
      200,
      { ok: true, user: APP_USER, revision: meta.revision },
      { 'Set-Cookie': cookieParts.join('; ') }
    );
  }

  if (pathname === '/api/logout' && req.method === 'POST') {
    const cookieParts = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
    if (isSecureRequest(req)) cookieParts.push('Secure');
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookieParts.join('; ') });
  }

  // Bundan sonraki tüm /api/data/* uçları oturum gerektirir
  if (!APP_PASSWORD || !isAuthenticated(req)) {
    return sendJson(res, 401, { error: 'Oturum gerekli.' });
  }

  if (pathname === '/api/backup-status' && req.method === 'GET') {
    return sendJson(res, 200, mirror.getStatus());
  }

  if (pathname === '/api/backup-sync' && req.method === 'POST') {
    const st = await mirror.runMirror();
    return sendJson(res, 200, st);
  }

  if (pathname === '/api/data/meta' && req.method === 'GET') {
    return sendJson(res, 200, meta);
  }

  if (pathname === '/api/export-apkg' && req.method === 'POST') {
    const buf = await readBody(req, MAX_JSON_BYTES);
    let parsed;
    try {
      parsed = JSON.parse(buf.toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: 'Geçersiz JSON.' });
    }
    if (!Array.isArray(parsed?.cards) || !parsed.cards.length) {
      return sendJson(res, 400, { error: 'Aktarılacak kart bulunamadı.' });
    }
    const scriptPath = path.join(__dirname, 'make_apkg.py');
    const apkgBytes = await new Promise((resolve, reject) => {
      const py = spawn('python3', [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
      const out = [];
      const err = [];
      py.stdout.on('data', d => out.push(d));
      py.stderr.on('data', d => err.push(d));
      py.on('error', reject);
      py.on('close', code => {
        if (code !== 0) reject(new Error(Buffer.concat(err).toString('utf8').trim() || 'APKG oluşturulamadı.'));
        else resolve(Buffer.concat(out));
      });
      py.stdin.end(buf);
    });
    const safeName = String(parsed.deckName || 'feynman-notlarim')
      .replace(/[^a-zA-Z0-9çğıöşüÇĞİÖŞÜ _-]/g, '')
      .trim()
      .slice(0, 60) || 'feynman-notlarim';
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': apkgBytes.length,
      'Content-Disposition': `attachment; filename="feynman-notlarim.apkg"; filename*=UTF-8''${encodeURIComponent(safeName + '.apkg')}`,
      'Cache-Control': 'no-store',
    });
    return res.end(apkgBytes);
  }

  if (pathname === '/api/data/pdf') {
    const pdfBin = path.join(DATA_DIR, 'pdf.bin');
    const pdfMeta = path.join(DATA_DIR, 'pdf-meta.json');

    if (req.method === 'GET') {
      try {
        const [bytes, metaRaw] = await Promise.all([fsp.readFile(pdfBin), fsp.readFile(pdfMeta, 'utf8')]);
        const info = JSON.parse(metaRaw);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': bytes.length,
          'X-PDF-Name': encodeURIComponent(info.name || 'belge.pdf'),
          'Cache-Control': 'no-store',
        });
        return res.end(bytes);
      } catch (e) {
        if (e.code === 'ENOENT') return sendJson(res, 404, { error: 'PDF yok.' });
        throw e;
      }
    }

    if (req.method === 'PUT') {
      const bytes = await readBody(req, MAX_PDF_BYTES);
      const rawName = req.headers['x-pdf-name'] || 'belge.pdf';
      let name = 'belge.pdf';
      try {
        name = decodeURIComponent(String(rawName));
      } catch {
        name = String(rawName);
      }
      await atomicWrite(pdfBin, bytes);
      await atomicWrite(pdfMeta, JSON.stringify({ name, size: bytes.length, updatedAt: Date.now() }));
      const next = await bumpRevision();
      mirror.queueKey('pdf').catch(() => {});
      return sendJson(res, 200, { ok: true, ...next, backup: mirror.getStatus() });
    }

    if (req.method === 'DELETE') {
      await Promise.all([fsp.rm(pdfBin, { force: true }), fsp.rm(pdfMeta, { force: true })]);
      const next = await bumpRevision();
      mirror.queueKey('pdf').catch(() => {});
      return sendJson(res, 200, { ok: true, ...next, backup: mirror.getStatus() });
    }
  }

  const match = pathname.match(/^\/api\/data\/([a-zA-Z0-9_-]+)$/);
  if (match && JSON_KEYS[match[1]]) {
    const filePath = path.join(DATA_DIR, JSON_KEYS[match[1]]);

    if (req.method === 'GET') {
      try {
        const raw = await fsp.readFile(filePath);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': raw.length,
          'Cache-Control': 'no-store',
        });
        return res.end(raw);
      } catch (e) {
        if (e.code === 'ENOENT') return sendJson(res, 404, { error: 'Kayıt yok.' });
        throw e;
      }
    }

    if (req.method === 'PUT') {
      const buf = await readBody(req, MAX_JSON_BYTES);
      try {
        JSON.parse(buf.toString('utf8'));
      } catch {
        return sendJson(res, 400, { error: 'Geçersiz JSON.' });
      }
      await atomicWrite(filePath, buf);
      const next = await bumpRevision();
      mirror.queueKey(match[1]).catch(() => {});
      return sendJson(res, 200, { ok: true, ...next, backup: mirror.getStatus() });
    }

    if (req.method === 'DELETE') {
      await fsp.rm(filePath, { force: true });
      const next = await bumpRevision();
      mirror.queueKey(match[1]).catch(() => {});
      return sendJson(res, 200, { ok: true, ...next, backup: mirror.getStatus() });
    }
  }

  return sendJson(res, 404, { error: 'Uç nokta bulunamadı.' });
}

async function handleStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    return res.end();
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const resolved = path.resolve(DIST_DIR, '.' + rel);
  if (!resolved.startsWith(DIST_DIR + path.sep) && resolved !== DIST_DIR) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const stat = await fsp.stat(resolved);
    if (!stat.isFile()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(resolved).toLowerCase();
    const noStore = ext === '.html' || ext === '.js' || ext === '.css' || ext === '.webmanifest';
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': noStore ? 'no-store, no-cache, must-revalidate' : 'public, max-age=86400',
    };
    if (noStore) {
      headers['Pragma'] = 'no-cache';
      headers['Expires'] = '0';
    }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(resolved).pipe(res);
  } catch (e) {
    if (e.code === 'ENOENT') {
      res.writeHead(404);
      return res.end('Not found');
    }
    throw e;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      await handleStatic(req, res, url);
    }
  } catch (err) {
    console.error('Sunucu hatası:', err);
    if (!res.headersSent) {
      sendJson(res, err.statusCode || 500, { error: err.message || 'Sunucu hatası.' });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Feynman Not Atölyesi sunucusu hazır: http://${HOST}:${PORT} (veri klasörü: ${DATA_DIR})`);
});
