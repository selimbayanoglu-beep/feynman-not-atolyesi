'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

function runCmd(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: opts.timeout || 60000, maxBuffer: 10 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || 'Komut başarısız').toString().trim();
        reject(new Error(msg));
      } else {
        resolve({ stdout: stdout.toString(), stderr: stderr.toString() });
      }
    });
  });
}

function hashDir(rootDir, dirs) {
  const hash = crypto.createHash('sha256');
  const walk = rel => {
    const abs = path.join(rootDir, rel);
    let entries;
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of entries) {
      const childRel = path.join(rel, entry.name);
      if (entry.isDirectory()) walk(childRel);
      else if (entry.isFile()) {
        hash.update(childRel + '\0');
        hash.update(fs.readFileSync(path.join(rootDir, childRel)));
      }
    }
  };
  for (const d of dirs) walk(d);
  return hash.digest('hex');
}

function createMirror({ rootDir, dataDir, jsonKeys, atomicWrite }) {
  const statePath = path.join(dataDir, '.mirror-state.json');
  let mirrorState = {
    pendingKeys: [],
    lastDistHash: '',
    lastMirrorAt: 0,
    remoteOnline: null,
    lastError: '',
  };
  try {
    const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (saved && typeof saved === 'object') {
      mirrorState = {
        pendingKeys: Array.isArray(saved.pendingKeys) ? saved.pendingKeys : [],
        lastDistHash: typeof saved.lastDistHash === 'string' ? saved.lastDistHash : '',
        lastMirrorAt: Number(saved.lastMirrorAt) || 0,
        remoteOnline: typeof saved.remoteOnline === 'boolean' ? saved.remoteOnline : null,
        lastError: typeof saved.lastError === 'string' ? saved.lastError : '',
      };
    }
  } catch {}

  let timer = 0;
  let running = false;
  let rerunRequested = false;
  let remoteCookie = '';

  const getConfig = () => ({
    url: (process.env.REMOTE_BACKUP_URL || '').replace(/\/+$/, ''),
    user: process.env.REMOTE_BACKUP_USER || process.env.APP_USER || 'selim',
    pass: process.env.REMOTE_BACKUP_PASSWORD || process.env.APP_PASSWORD || '',
    ssh: (process.env.REMOTE_BACKUP_SSH || '').trim(),
    sshDir: (process.env.REMOTE_BACKUP_DIR || '/root/feynman-not-atolyesi').trim(),
  });

  function isConfigured() {
    const cfg = getConfig();
    if (cfg.url && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(cfg.url)) return Boolean(cfg.ssh);
    return Boolean((cfg.url && cfg.pass) || cfg.ssh);
  }

  async function saveState() {
    try {
      await atomicWrite(statePath, JSON.stringify(mirrorState));
    } catch {}
  }

  function hasProgramChanges() {
    const cfg = getConfig();
    if (!cfg.ssh) return false;
    return hashDir(rootDir, ['dist', 'server']) !== mirrorState.lastDistHash;
  }

  async function syncProgramViaSsh(cfg) {
    const currentHash = hashDir(rootDir, ['dist', 'server']);
    await runCmd('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=4', cfg.ssh, 'echo ok'], { timeout: 6000 });
    if (currentHash === mirrorState.lastDistHash) return false;
    const cmd = `COPYFILE_DISABLE=1 tar -C ${JSON.stringify(rootDir)} -czf - dist server | ssh -o BatchMode=yes -o ConnectTimeout=8 ${cfg.ssh} "cd ${cfg.sshDir} && tar -xzf - && docker compose up -d --build"`;
    await new Promise((resolve, reject) => {
      execFile('/bin/zsh', ['-c', cmd], { timeout: 120000, maxBuffer: 10 * 1024 * 1024 }, (err, _out, stderr) => {
        if (err) reject(new Error((stderr || err.message || 'SSH program yedekleme hatası').toString().trim()));
        else resolve();
      });
    });
    mirrorState.lastDistHash = currentHash;
    return true;
  }

  async function loginRemoteHttp(cfg) {
    const r = await fetch(`${cfg.url}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: cfg.user, password: cfg.pass }),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(d.error || `Uzak giriş hatası (${r.status})`);
    }
    const setCookie = r.headers.get('set-cookie') || '';
    const m = setCookie.match(/feynman_session=([^;]+)/);
    if (!m) throw new Error('Uzak sunucu oturum çerezi alınamadı.');
    remoteCookie = `feynman_session=${m[1]}`;
  }

  async function syncKeyOverHttp(cfg, key) {
    const attempt = async () => {
      if (!remoteCookie) await loginRemoteHttp(cfg);
      if (key === 'pdf') {
        const pdfBin = path.join(dataDir, 'pdf.bin');
        const pdfMeta = path.join(dataDir, 'pdf-meta.json');
        let exists = true;
        try { await fsp.access(pdfBin); } catch { exists = false; }
        if (!exists) {
          return fetch(`${cfg.url}/api/data/pdf`, {
            method: 'DELETE',
            headers: { Cookie: remoteCookie },
            signal: AbortSignal.timeout(10000),
          });
        }
        const [bytes, metaRaw] = await Promise.all([fsp.readFile(pdfBin), fsp.readFile(pdfMeta, 'utf8').catch(() => '{}')]);
        const info = JSON.parse(metaRaw || '{}');
        return fetch(`${cfg.url}/api/data/pdf`, {
          method: 'PUT',
          headers: {
            Cookie: remoteCookie,
            'Content-Type': 'application/octet-stream',
            'X-PDF-Name': encodeURIComponent(info.name || 'belge.pdf'),
          },
          body: bytes,
          signal: AbortSignal.timeout(60000),
        });
      }
      const fileName = jsonKeys[key];
      if (!fileName) return { ok: true, status: 200 };
      const filePath = path.join(dataDir, fileName);
      let raw = null;
      try { raw = await fsp.readFile(filePath); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (raw === null) {
        return fetch(`${cfg.url}/api/data/${encodeURIComponent(key)}`, {
          method: 'DELETE',
          headers: { Cookie: remoteCookie },
          signal: AbortSignal.timeout(10000),
        });
      }
      return fetch(`${cfg.url}/api/data/${encodeURIComponent(key)}`, {
        method: 'PUT',
        headers: { Cookie: remoteCookie, 'Content-Type': 'application/json' },
        body: raw,
        signal: AbortSignal.timeout(30000),
      });
    };

    let res = await attempt();
    if (res.status === 401) {
      remoteCookie = '';
      res = await attempt();
    }
    if (!res.ok && res.status !== 404) {
      throw new Error(`Uzak sunucu kayıt hatası (${res.status})`);
    }
  }

  async function syncDataViaSsh(cfg, keys) {
    const files = [];
    for (const k of keys) {
      if (k === 'pdf') files.push('pdf.bin', 'pdf-meta.json');
      else if (jsonKeys[k]) files.push(jsonKeys[k]);
    }
    if (!files.length) return;
    const existing = files.filter(f => fs.existsSync(path.join(dataDir, f)));
    if (!existing.length) return;
    const quoted = existing.map(f => JSON.stringify(f)).join(' ');
    const cmd = `COPYFILE_DISABLE=1 tar -C ${JSON.stringify(dataDir)} -czf - ${quoted} | ssh -o BatchMode=yes -o ConnectTimeout=8 ${cfg.ssh} "mkdir -p ${cfg.sshDir}/data && tar -xzf - -C ${cfg.sshDir}/data"`;
    await new Promise((resolve, reject) => {
      execFile('/bin/zsh', ['-c', cmd], { timeout: 60000 }, (err, _out, stderr) => {
        if (err) reject(new Error((stderr || err.message || 'SSH veri yedekleme hatası').toString().trim()));
        else resolve();
      });
    });
  }

  async function runMirror() {
    if (!isConfigured()) return getStatus();
    if (running) { rerunRequested = true; return getStatus(); }
    running = true;
    const cfg = getConfig();
    try {
      let didWork = false;
      if (cfg.ssh) {
        try {
          const updatedApp = await syncProgramViaSsh(cfg);
          if (updatedApp) {
            didWork = true;
            await new Promise(r => setTimeout(r, 1500));
          }
        } catch (e) {
          mirrorState.remoteOnline = false;
          mirrorState.lastError = e.message;
          await saveState();
          // SSH kapalıysa HTTP URL'yi yine de dene (belki sadece 22 kapalı 443 açıktır)
        }
      }

      if (mirrorState.pendingKeys.length) {
        if (cfg.url && cfg.pass && !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(cfg.url)) {
          const probe = await fetch(`${cfg.url}/api/me`, { signal: AbortSignal.timeout(4000) });
          if (!probe.ok) throw new Error(`Uzak sunucu yanıtı: ${probe.status}`);
          for (const key of [...mirrorState.pendingKeys]) {
            await syncKeyOverHttp(cfg, key);
            mirrorState.pendingKeys = mirrorState.pendingKeys.filter(k => k !== key);
          }
          didWork = true;
        } else if (cfg.ssh) {
          await syncDataViaSsh(cfg, mirrorState.pendingKeys);
          mirrorState.pendingKeys = [];
          didWork = true;
        }
      } else if (cfg.url && !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(cfg.url)) {
        const probe = await fetch(`${cfg.url}/api/me`, { signal: AbortSignal.timeout(3500) });
        if (!probe.ok) throw new Error(`Uzak sunucu yanıtı: ${probe.status}`);
      }

      mirrorState.remoteOnline = true;
      mirrorState.lastError = '';
      if (didWork || !mirrorState.lastMirrorAt) mirrorState.lastMirrorAt = Date.now();
      await saveState();
    } catch (e) {
      mirrorState.remoteOnline = false;
      mirrorState.lastError = e.message || 'Uzak sunucuya ulaşılamadı.';
      await saveState();
    } finally {
      running = false;
      if (rerunRequested) {
        rerunRequested = false;
        scheduleMirror(300);
      }
    }
    return getStatus();
  }

  function scheduleMirror(delayMs = 600) {
    if (!isConfigured()) return;
    clearTimeout(timer);
    timer = setTimeout(() => { runMirror().catch(() => {}); }, delayMs);
  }

  async function queueKey(key) {
    if (!isConfigured()) return;
    if (key && !mirrorState.pendingKeys.includes(key)) {
      mirrorState.pendingKeys.push(key);
    }
    await saveState();
    scheduleMirror(600);
  }

  function getStatus() {
    const cfg = getConfig();
    return {
      configured: isConfigured(),
      remoteUrl: cfg.url || cfg.ssh || '',
      pendingKeys: [...mirrorState.pendingKeys],
      syncDistPending: hasProgramChanges(),
      lastMirrorAt: mirrorState.lastMirrorAt,
      remoteOnline: mirrorState.remoteOnline,
      lastError: mirrorState.lastError,
      running,
    };
  }

  const interval = setInterval(() => {
    if (!isConfigured()) return;
    if (mirrorState.pendingKeys.length > 0 || hasProgramChanges() || mirrorState.remoteOnline === false) {
      runMirror().catch(() => {});
    }
  }, 30000);
  interval.unref?.();

  // Başlangıçta mevcut veri/program değişikliği varsa arkaplanda kontrol et
  if (isConfigured() && (mirrorState.pendingKeys.length > 0 || hasProgramChanges())) {
    scheduleMirror(3000);
  }

  return { queueKey, runMirror, getStatus, scheduleMirror };
}

module.exports = { createMirror };
