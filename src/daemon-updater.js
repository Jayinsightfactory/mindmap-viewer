'use strict';
/**
 * daemon-updater.js - daemon auto-update + remote commands
 *
 * Features:
 *  1. Server version check -> git pull + auto-restart if different
 *  2. Fetch pending commands from server (restart, update, config, etc.)
 *  3. Report update status to server
 *  4. Idle-aware updates with toast notifications (Part 2)
 *  5. Multi-fallback update chain (Part 2)
 */

const { execSync, spawn } = require('child_process');
const path = require('path');
const fs   = require('fs');
const os   = require('os');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');

// 비대화식 git 강제: 저장소가 비공개거나 인증이 없을 때 GUI GitHub 로그인 팝업이 뜨지 않게 한다.
// 팝업 대신 즉시 실패 → 자가업데이트만 스킵하고 데몬은 현재 코드로 계속 동작(직원 PC 팝업 사고 방지).
process.env.GIT_TERMINAL_PROMPT = '0';
process.env.GCM_INTERACTIVE = 'Never';
if (!process.env.GIT_ASKPASS) process.env.GIT_ASKPASS = 'echo';

// -- Canonical values (embedded in code -> auto-updated via git pull)
const CANONICAL_SERVER_URL = 'https://mindmap-viewer-production-adb2.up.railway.app';
const CANONICAL_GIT_REPO   = 'https://github.com/Jayinsightfactory/mindmap-viewer.git';

// -- Settings
const CHECK_POLL_INTERVAL = 60 * 1000; // 1min command poll
const GIT_CHECK_INTERVAL  = 60 * 60 * 1000; // 1hr version check
const IDLE_THRESHOLD_MS   = 5 * 60 * 1000; // 5min idle
const MAX_IDLE_WAIT_MS    = 30 * 60 * 1000; // 30min max wait then force

// Lifecycle commands handled by Guardian (watchdog.ps1) — Worker must not kill itself via install.ps1
// [2026-06-17] restart/update를 위임 목록에서 제외 — 워커·watchdog이 같은 큐를 폴링하는데
// 서버가 GET 때 큐를 비워서, 자주 폴링하는 워커(60s)가 먼저 명령을 소비→"guardian한테 넘김"만
// 보고하고 끝 → watchdog(30min)은 빈 큐를 받아 영영 재시작 못함(블랙홀). 워커가 직접 처리하면
// 'restart'=process.exit→start-daemon.ps1 루프가 즉시 재respawn(gitpull-worker와 동일 경로),
// 'update'=_pendingUpdate→pullAndRestart. reinstall만 무거워서 guardian에 남김.
const GUARDIAN_ONLY_ACTIONS = new Set(['reinstall']);

let _timer = null;
let _gitCheckTimer = null;
let _running = false;
let _serverUrl = null;
let _token = null;
let _lastCheckDate = '';
let _pendingUpdate = null; // { reason, since } - queued update waiting for idle

function _loadConfig() {
  try {
    let _raw = fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8');
    if (_raw.charCodeAt(0) === 0xFEFF) _raw = _raw.slice(1);
    const cfg = JSON.parse(_raw.trim());
    _serverUrl = cfg.serverUrl || process.env.ORBIT_SERVER_URL || null;
    _token = cfg.token || process.env.ORBIT_TOKEN || '';
  } catch {
    _serverUrl = process.env.ORBIT_SERVER_URL || null;
    _token = process.env.ORBIT_TOKEN || '';
  }
}

// -- Self-repair #1: Git remote URL
function _repairGitRemote() {
  try {
    const currentUrl = execSync('git remote get-url origin', { cwd: ROOT, timeout: 5000, windowsHide: true, stdio: 'pipe' }).toString().trim();
    if (currentUrl !== CANONICAL_GIT_REPO) {
      console.log(`[daemon-updater] git remote repair: ${currentUrl} -> ${CANONICAL_GIT_REPO}`);
      execSync(`git remote set-url origin "${CANONICAL_GIT_REPO}"`, { cwd: ROOT, timeout: 5000, windowsHide: true, stdio: 'pipe' });
      return true;
    }
  } catch (e) {
    console.warn('[daemon-updater] git remote repair failed:', e.message);
  }
  return false;
}

// -- Self-repair #2: config serverUrl
function _repairConfigServerUrl() {
  try {
    const cfgPath = path.join(os.homedir(), '.orbit-config.json');
    let raw = '';
    try { raw = fs.readFileSync(cfgPath, 'utf8'); } catch { return false; }
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    let cfg = {};
    try { cfg = JSON.parse(raw.trim()); } catch { return false; }

    if (cfg.serverUrl !== CANONICAL_SERVER_URL) {
      const oldUrl = cfg.serverUrl || '(none)';
      cfg.serverUrl = CANONICAL_SERVER_URL;
      fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
      _serverUrl = CANONICAL_SERVER_URL;
      console.log(`[daemon-updater] config serverUrl repair: ${oldUrl} -> ${CANONICAL_SERVER_URL}`);
      return true;
    }
  } catch (e) {
    console.warn('[daemon-updater] config repair failed:', e.message);
  }
  return false;
}

const RELEASE_VERSION_FILE = path.join(ROOT, '.orbit-release-version');

function _getGitHeadRaw(rootDir = ROOT) {
  try {
    return execSync('git rev-parse HEAD', { cwd: rootDir, timeout: 5000, windowsHide: true, stdio: 'pipe' }).toString().trim().slice(0, 8);
  } catch { return null; }
}

function _readBundleVersionMeta(rootDir = ROOT) {
  try {
    const p = path.join(rootDir, '.orbit-release-version');
    if (!fs.existsSync(p)) return null;
    const meta = JSON.parse(fs.readFileSync(p, 'utf8'));
    return (meta && typeof meta.version === 'string' && meta.version.trim()) ? meta : null;
  } catch { return null; }
}

function getLocalVersion(rootDir = ROOT) {
  const gitHead = _getGitHeadRaw(rootDir);
  const bundleMeta = _readBundleVersionMeta(rootDir);
  // 서버 번들로 업데이트된 경우(GitHub Private 환경): git HEAD가 수동으로 바뀌지 않았으면 번들 버전을 정본으로 사용
  if (bundleMeta && _isRealVersion(bundleMeta.version)) {
    if (!gitHead || !bundleMeta.gitHeadAtInstall || gitHead === bundleMeta.gitHeadAtInstall) {
      return bundleMeta.version.slice(0, 8);
    }
  }
  return gitHead || 'unknown';
}

function _isRealVersion(v) {
  return !!(v && typeof v === 'string' && /^[0-9a-f]{7,40}$/i.test(v));
}

function checkServerVersion() {
  return new Promise((resolve) => {
    if (!_serverUrl) return resolve(null);
    try {
      const url = new URL('/api/daemon/version', _serverUrl);
      const mod = url.protocol === 'https:' ? https : http;
      const headers = {};
      if (_token) headers['Authorization'] = 'Bearer ' + _token;
      const req = mod.get({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname, headers, timeout: 10000 }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve(null); } });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
    } catch { resolve(null); }
  });
}

function fetchCommands() {
  return new Promise((resolve) => {
    if (!_serverUrl) return resolve([]);
    try {
      const hostname = encodeURIComponent(os.hostname());
      const url = new URL(`/api/daemon/commands?hostname=${hostname}`, _serverUrl);
      const mod = url.protocol === 'https:' ? https : http;
      const headers = {};
      if (_token) headers['Authorization'] = 'Bearer ' + _token;
      const req = mod.get({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname + url.search, headers, timeout: 10000 }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => { try { resolve(JSON.parse(data).commands || []); } catch { resolve([]); } });
      });
      req.on('error', () => resolve([]));
      req.on('timeout', () => { req.destroy(); resolve([]); });
    } catch { resolve([]); }
  });
}

function reportStatus(status, detail) {
  if (!_serverUrl) return;
  // 노이즈 제거 (2026-04-22) — update_start/update_skip은 전송 제외, 로그만.
  // 사유: no-op 상태가 분당 11건씩 쌓여 daemon.update가 전체 60% 점유 (15K/24h).
  //       실제 변경(update_success/update_fail/command_*)만 서버 기록.
  const SKIP_STATUSES = new Set(['update_start', 'update_skip']);
  if (SKIP_STATUSES.has(status)) {
    try { console.log(`[daemon-updater] (no-report) ${status}: ${detail || ''}`); } catch {}
    return;
  }
  try {
    const payload = JSON.stringify({
      events: [{
        id: 'updater-' + Date.now(),
        type: 'daemon.update',
        source: 'daemon-updater',
        sessionId: 'daemon-' + os.hostname(),
        timestamp: new Date().toISOString(),
        data: { status, detail, hostname: os.hostname(), platform: os.platform(), version: getLocalVersion() },
      }],
    });
    const url = new URL('/api/hook', _serverUrl);
    const mod = url.protocol === 'https:' ? https : http;
    const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload),
      'X-Device-Id': encodeURIComponent(os.hostname()) };
    if (_token) headers['Authorization'] = 'Bearer ' + _token;
    const req = mod.request({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname, method: 'POST', headers, timeout: 10000 }, r => r.resume());
    req.on('error', () => {});
    req.write(payload);
    req.end();
  } catch {}
}

// -- Toast notification (Windows system tray)
function _showToast(title, message) {
  if (os.platform() !== 'win32') return;
  try {
    const ps = `Add-Type -AssemblyName System.Windows.Forms;` +
      `$n=New-Object System.Windows.Forms.NotifyIcon;` +
      `$n.Icon=[System.Drawing.SystemIcons]::Information;` +
      `$n.BalloonTipTitle='${title.replace(/'/g, "''")}';` +
      `$n.BalloonTipText='${message.replace(/'/g, "''")}';` +
      `$n.Visible=$true;$n.ShowBalloonTip(5000);` +
      `Start-Sleep -Seconds 6;$n.Dispose()`;
    spawn('powershell.exe', ['-WindowStyle', 'Hidden', '-Command', ps], {
      detached: true, stdio: 'ignore', windowsHide: true,
    }).unref();
  } catch {}
}

// -- Idle check (uses personal-agent's isIdle or fallback)
function _isIdle() {
  try {
    const pa = require(path.join(ROOT, 'daemon', 'personal-agent.js'));
    if (typeof pa.isIdle === 'function') return pa.isIdle(IDLE_THRESHOLD_MS);
  } catch {}
  // Fallback: always consider idle (for update purposes)
  return true;
}

// -- [2026-12-10] PC 에 쓰는 .ps1 은 반드시 UTF-8 BOM 으로 쓴다.
//   한글 Windows 의 PowerShell 5.1 은 BOM 없는 파일을 코드페이지 949 로 읽어, 한글 주석 끝 바이트가 줄바꿈을 삼키고
//   start-daemon.ps1 이 첫 줄도 실행 못 한 채 구문 오류(exit 1)로 죽었다(템플릿 b587070, 10-05 부터). 옛 루프가 내려가면 새 루프가 영영 못 뜬다.
function _ps1BomBytes(text) {
  const body = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body, 'utf8')]);
}
function _writePs1Bom(filePath, text) {
  fs.writeFileSync(filePath, _ps1BomBytes(text));
}
// 템플릿(setup/guardian-*.ps1) -> PC 용 바이트. _postUpdate 와 시험이 같은 함수를 쓴다.
function _renderGuardianScript(templateName, vars = {}) {
  let text = fs.readFileSync(path.join(ROOT, 'setup', templateName), 'utf8');
  for (const [k, v] of Object.entries(vars)) text = text.split(k).join(String(v));
  return _ps1BomBytes(text);
}

// -- [2026-12-11] 감시기·반복기·감시 루프 파일을 템플릿과 맞춘다(내용이 다를 때만, BOM).
//   예전에는 _postUpdate(update_success 경로)에서만 다시 써서, gitpull·서버 번들·OrbitCodeSync 로 코드만 바뀐 PC 는
//   새 감시기가 깔리지 않았다(12-11 아침 DESKTOP-L0C2IOT: 코드 874523a4 인데 ~/.orbit/watchdog.ps1 은 #189 이전 내용).
//   모든 코드 동기화 경로는 끝에 워커를 다시 띄우므로 워커 시작 때 이 함수를 부르면 경로와 무관하게 맞춰진다.
//   이미 있는 파일만 고친다(설치 안 된 개발 PC 에 새로 만들지 않음). 돌고 있는 루프는 건드리지 않는다.
const GUARDIAN_SCRIPT_TARGETS = [
  { template: 'guardian-watchdog.ps1', file: 'watchdog.ps1' },
  { template: 'guardian-start-daemon.ps1', file: 'start-daemon.ps1' },
  { template: 'guardian-watchdog-loop.ps1', file: 'watchdog-loop.ps1' },
];
function _guardianScriptVars() {
  return { __ORBIT_REMOTE__: _serverUrl || CANONICAL_SERVER_URL, __ORBIT_DIR__: ROOT, __NODE_EXE__: process.execPath };
}
function _syncGuardianScripts(orbitDir = path.join(os.homedir(), '.orbit'), { onlyExisting = true } = {}) {
  const changed = [];
  for (const t of GUARDIAN_SCRIPT_TARGETS) {
    try {
      if (!fs.existsSync(path.join(ROOT, 'setup', t.template))) continue;
      const dest = path.join(orbitDir, t.file);
      if (onlyExisting && !fs.existsSync(dest)) continue;
      const want = _renderGuardianScript(t.template, _guardianScriptVars()); // BOM 포함 바이트
      let have = null;
      try { have = fs.readFileSync(dest); } catch {}
      if (have && Buffer.compare(have, want) === 0) continue;
      fs.writeFileSync(dest, want); // want = _ps1BomBytes 결과(UTF-8 BOM)
      changed.push(t.file);
    } catch (e) {
      console.warn(`[daemon-updater] ${t.file} sync failed:`, e.message);
    }
  }
  return changed;
}

// -- Regenerate bat/ps1 files
function _regenerateBatFile() {
  if (process.platform !== 'win32') return;
  try {
    const orbitDir = path.join(os.homedir(), '.orbit');
    const serverUrl = _serverUrl || process.env.ORBIT_SERVER_URL || '';
    const nodeExe = process.execPath;
    const hardToken = _token || process.env.ORBIT_TOKEN || '';

    const repoDir = path.join(os.homedir(), 'mindmap-viewer').replace(/\\/g, '\\\\');
    const ps1Content = `$ErrorActionPreference = 'SilentlyContinue'
$env:ORBIT_SKIP_REINSTALL = '1'
Set-Location "$env:USERPROFILE\\.orbit"
$env:ORBIT_SERVER_URL = '${serverUrl}'
$repoDir = '${repoDir}'
$dlogPath = "$env:USERPROFILE\\.orbit\\daemon.log"
$nodeExe = $null
$found = Get-Command node -ErrorAction SilentlyContinue
if ($found) { $nodeExe = $found.Source }
if (-not $nodeExe -and (Test-Path '${nodeExe.replace(/\\/g, '\\\\')}')) { $nodeExe = '${nodeExe.replace(/\\/g, '\\\\')}' }
if (-not $nodeExe -and (Test-Path 'C:\\Program Files\\nodejs\\node.exe')) { $nodeExe = 'C:\\Program Files\\nodejs\\node.exe' }
if (-not $nodeExe) { exit 1 }
try { $cfg = Get-Content "$env:USERPROFILE\\.orbit-config.json" -Raw | ConvertFrom-Json; if ($cfg.token) { $env:ORBIT_TOKEN = $cfg.token } } catch {}
$me = $PID
$siblings = Get-WmiObject Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.ProcessId -ne $me -and $_.CommandLine -like '*start-daemon.ps1*' }
if ($siblings) { exit 0 }
while ($true) {
  $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  if ((Get-Item $dlogPath -ErrorAction SilentlyContinue).Length -gt 5MB) {
    try { Move-Item $dlogPath "$dlogPath.bak" -Force -ErrorAction SilentlyContinue } catch {}
  }
  $alive = Get-WmiObject Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*personal-agent*' }
  if ($alive) { Start-Sleep -Seconds 10; continue }
  "[$ts] worker start" | Out-File -Append -Encoding utf8 -FilePath $dlogPath
  & $nodeExe "$repoDir\\daemon\\personal-agent.js" 2>&1 | Out-File -Append -Encoding utf8 -FilePath $dlogPath
  "[$ts] worker exit (10s)" | Out-File -Append -Encoding utf8 -FilePath $dlogPath
  Start-Sleep -Seconds 10
}`;
    const orbitPs1 = path.join(orbitDir, 'start-daemon.ps1');
    _writePs1Bom(orbitPs1, ps1Content);

    // Update Task Scheduler
    try {
      const ps1Escaped = orbitPs1.replace(/'/g, "''");
      execSync(`schtasks /create /tn OrbitDaemon /tr "powershell.exe -WindowStyle Hidden -NonInteractive -ExecutionPolicy Bypass -File '${ps1Escaped}'" /sc onlogon /rl limited /f`,
        { timeout: 15000, windowsHide: true, stdio: 'pipe' });
    } catch {}

    // Clean old startup files
    const startupDir = path.join(os.homedir(), 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    ['orbit-daemon.vbs', 'orbit-daemon.bat'].forEach(f => {
      try { const fp = path.join(startupDir, f); if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch {}
    });
  } catch (e) {
    console.warn('[daemon-updater] ps1 regen failed:', e.message);
  }
}

function fetchReleaseMeta(serverUrl = _serverUrl, token = _token) {
  return new Promise((resolve) => {
    if (!serverUrl) return resolve(null);
    try {
      const url = new URL('/api/daemon/release-meta', serverUrl);
      const mod = url.protocol === 'https:' ? https : http;
      const headers = { 'X-Device-Id': encodeURIComponent(os.hostname()) };
      if (token) headers['Authorization'] = 'Bearer ' + token;
      const req = mod.get({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname, headers, timeout: 15000 }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve(null);
          try { resolve(JSON.parse(data)); } catch { resolve(null); }
        });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
    } catch { resolve(null); }
  });
}

function _downloadBundleToFile(bundleUrl, token, destPath) {
  return new Promise((resolve, reject) => {
    const url = new URL(bundleUrl);
    const mod = url.protocol === 'https:' ? https : http;
    const headers = { 'X-Device-Id': encodeURIComponent(os.hostname()) };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const req = mod.get({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search, headers, timeout: 60000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`release-bundle HTTP ${res.statusCode}`));
      }
      const hash = crypto.createHash('sha256');
      const ws = fs.createWriteStream(destPath);
      res.on('data', (chunk) => hash.update(chunk));
      res.pipe(ws);
      ws.on('finish', () => resolve({ sha256: hash.digest('hex') }));
      ws.on('error', reject);
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('release-bundle download timeout')); });
  });
}

function _timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(na) || !/^[0-9a-f]{64}$/.test(nb)) return false;
  const bufA = Buffer.from(na, 'hex');
  const bufB = Buffer.from(nb, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function _sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('data', (chunk) => hash.update(chunk));
    rs.on('error', reject);
    rs.on('end', () => resolve(hash.digest('hex')));
  });
}

function _readOrbitConfigFile(homeDir = os.homedir()) {
  try {
    let raw = fs.readFileSync(path.join(homeDir, '.orbit-config.json'), 'utf8');
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    const parsed = JSON.parse(raw.trim());
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function _safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

function fetchRustCollectorMeta(serverUrl = _serverUrl, token = _token) {
  return new Promise((resolve) => {
    if (!serverUrl) return resolve(null);
    try {
      const url = new URL('/api/daemon/rust-collector-meta', serverUrl);
      const mod = url.protocol === 'https:' ? https : http;
      const headers = { 'X-Device-Id': encodeURIComponent(os.hostname()) };
      if (token) headers['Authorization'] = 'Bearer ' + token;
      const req = mod.get({
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname + url.search,
        headers,
        timeout: 15000,
      }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve(null);
          try { resolve(JSON.parse(data)); } catch { resolve(null); }
        });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
    } catch { resolve(null); }
  });
}

function _downloadFileWithRedirects(downloadUrl, destPath, {
  token = null,
  authOrigin = null,
  maxRedirects = 5,
  timeoutMs = 60000,
} = {}) {
  return new Promise((resolve, reject) => {
    const _attempt = (currentUrl, remaining) => {
      let url;
      try {
        url = new URL(currentUrl);
      } catch (e) {
        return reject(new Error(`invalid download url: ${e.message}`));
      }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        return reject(new Error(`unsupported protocol: ${url.protocol}`));
      }
      const mod = url.protocol === 'https:' ? https : http;
      const headers = { 'User-Agent': 'orbit-daemon-updater' };
      if (token && authOrigin && url.origin === authOrigin) {
        headers['Authorization'] = 'Bearer ' + token;
        headers['X-Device-Id'] = encodeURIComponent(os.hostname());
      }
      const req = mod.get({
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname + url.search,
        headers,
        timeout: timeoutMs,
      }, (res) => {
        const code = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
          res.resume();
          if (remaining <= 0) {
            return reject(new Error('too many redirects'));
          }
          const nextUrl = new URL(res.headers.location, url).toString();
          return _attempt(nextUrl, remaining - 1);
        }
        if (code !== 200) {
          res.resume();
          return reject(new Error(`rust-collector download HTTP ${code}`));
        }
        const hash = crypto.createHash('sha256');
        let bytesWritten = 0;
        let finished = false;
        let settled = false;
        const ws = fs.createWriteStream(destPath);
        const fail = (err) => {
          if (settled) return;
          settled = true;
          try { res.destroy(); } catch {}
          try { ws.destroy(); } catch {}
          reject(err);
        };
        res.on('data', (chunk) => {
          hash.update(chunk);
          bytesWritten += chunk.length;
        });
        res.on('error', fail);
        ws.on('error', fail);
        ws.on('finish', () => { finished = true; });
        ws.on('close', () => {
          if (settled) return;
          if (!finished) return fail(new Error('write stream closed prematurely'));
          settled = true;
          resolve({ sha256: hash.digest('hex'), bytesWritten });
        });
        res.pipe(ws);
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(new Error('rust-collector download timeout')); });
    };
    _attempt(downloadUrl, maxRedirects);
  });
}

/**
 * Rust 수집기 바이너리(.exe) 원격 동기화 (100% DEFAULT OFF, 예외 미전파 → 실패 시 Node 폴백).
 * - rustCollector === true 또는 ORBIT_RUST_COLLECTOR === '1' (또는 force: true)일 때만 실행.
 * - 기존 바이너리 SHA-256 일치 시 skip.
 * - 불일치 시 .tmp.<pid>로 다운로드 → crypto.timingSafeEqual SHA-256 검증 → 실행 중 sidecar 일시 중지 → atomic renameSync.
 * - 불일치/오류 시 .tmp 즉시 삭제 후 Node 폴백 반환.
 */
async function syncRustCollectorBinary({
  serverUrl = _serverUrl,
  token = _token,
  force = false,
  config = null,
  env = process.env,
  binaryPath = null,
  homeDir = null,
  sidecar = null,
  fetchMetaFn = null,
  downloadFn = null,
  restartDelayMs = 200,
} = {}) {
  let tmpPath = null;
  try {
    const resolvedHome = homeDir || os.homedir();
    const cfg = config && typeof config === 'object' ? config : _readOrbitConfigFile(resolvedHome);
    const optedIn = (cfg && cfg.rustCollector === true) || (env && env.ORBIT_RUST_COLLECTOR === '1');
    if (!force && !optedIn) {
      return { ok: true, skipped: true, reason: 'opt_in_disabled' };
    }

    const effectiveServerUrl = serverUrl || cfg.serverUrl || (env && env.ORBIT_SERVER_URL) || null;
    const effectiveToken = token || cfg.token || (env && env.ORBIT_TOKEN) || '';
    const destPath = binaryPath
      || (env && env.ORBIT_RUST_COLLECTOR_BIN)
      || path.join(resolvedHome, '.orbit', 'bin', 'orbit-collector-rs.exe');

    if (!effectiveServerUrl) {
      return { ok: false, reason: 'missing_server_url', fallback: 'node' };
    }

    const meta = fetchMetaFn
      ? await fetchMetaFn(effectiveServerUrl, effectiveToken)
      : await fetchRustCollectorMeta(effectiveServerUrl, effectiveToken);

    if (!meta || typeof meta.url !== 'string' || !/^https?:\/\//i.test(meta.url) || !/^[0-9a-f]{64}$/i.test(meta.sha256 || '')) {
      return { ok: false, reason: 'invalid_meta', fallback: 'node' };
    }

    if (fs.existsSync(destPath)) {
      try {
        const existingSha = await _sha256File(destPath);
        if (_timingSafeHexEqual(existingSha, meta.sha256)) {
          return {
            ok: true,
            skipped: true,
            upToDate: true,
            version: meta.version || null,
            sha256: existingSha,
            binaryPath: destPath,
          };
        }
      } catch {}
    }

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    tmpPath = `${destPath}.tmp.${process.pid}`;
    _safeUnlink(tmpPath);

    let authOrigin = null;
    try { authOrigin = new URL(effectiveServerUrl).origin; } catch {}

    const dlRes = downloadFn
      ? await downloadFn(meta.url, tmpPath, { token: effectiveToken, authOrigin })
      : await _downloadFileWithRedirects(meta.url, tmpPath, { token: effectiveToken, authOrigin });

    const actualSha = (dlRes && dlRes.sha256) ? dlRes.sha256 : await _sha256File(tmpPath);
    if (!_timingSafeHexEqual(actualSha, meta.sha256)) {
      _safeUnlink(tmpPath);
      console.warn(`[daemon-updater] rust-collector SHA-256 mismatch (got=${String(actualSha).slice(0, 12)} exp=${String(meta.sha256).slice(0, 12)}) — Node fallback`);
      return {
        ok: false,
        reason: 'sha256_mismatch',
        expected: meta.sha256.toLowerCase(),
        actual: String(actualSha || '').toLowerCase(),
        fallback: 'node',
      };
    }

    const expectedSize = Number(meta.sizeBytes);
    if (Number.isFinite(expectedSize) && expectedSize > 0) {
      const actualSize = fs.statSync(tmpPath).size;
      if (actualSize !== expectedSize) {
        _safeUnlink(tmpPath);
        console.warn(`[daemon-updater] rust-collector size mismatch (got=${actualSize} exp=${expectedSize}) — Node fallback`);
        return {
          ok: false,
          reason: 'size_mismatch',
          expected: expectedSize,
          actual: actualSize,
          fallback: 'node',
        };
      }
    }

    let sc = sidecar;
    if (!sc) {
      try { sc = require(path.join(ROOT, 'src', 'rust-collector-sidecar')); } catch { sc = null; }
    }
    let sidecarWasRunning = false;
    try {
      if (sc && typeof sc.getStatus === 'function' && sc.getStatus()?.active) {
        sidecarWasRunning = true;
        if (typeof sc.stop === 'function') sc.stop();
        if (restartDelayMs > 0) await new Promise((r) => setTimeout(r, restartDelayMs));
      }
    } catch {}

    fs.renameSync(tmpPath, destPath);
    tmpPath = null;
    console.log(`[daemon-updater] rust-collector synced: v${meta.version || 'unknown'} (${destPath})`);
    reportStatus('rust_collector_synced', `v${meta.version || 'unknown'} sha=${actualSha.slice(0, 12)}`);
    return {
      ok: true,
      updated: true,
      upToDate: false,
      version: meta.version || null,
      sha256: actualSha.toLowerCase(),
      binaryPath: destPath,
      sidecarWasRunning,
    };
  } catch (err) {
    _safeUnlink(tmpPath);
    console.warn('[daemon-updater] syncRustCollectorBinary failed (Node fallback):', err && err.message ? err.message : String(err));
    return {
      ok: false,
      reason: 'sync_error',
      error: err && err.message ? err.message : String(err),
      fallback: 'node',
    };
  }
}

function _copyDirOverlay(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.env') continue;
    const sp = path.join(srcDir, entry.name);
    const dp = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      _copyDirOverlay(sp, dp);
    } else if (entry.isFile()) {
      fs.copyFileSync(sp, dp);
    }
  }
}

function _isPinnedBadVersion(ver) {
  try {
    const pinPath = path.join(os.homedir(), '.orbit', '.code-pin');
    if (!fs.existsSync(pinPath)) return false;
    const pin = JSON.parse(fs.readFileSync(pinPath, 'utf8'));
    if (pin?.bad && ver && (String(pin.bad).startsWith(ver.slice(0, 8)) || String(ver).startsWith(String(pin.bad).slice(0, 8)))) {
      return true;
    }
  } catch {}
  return false;
}

/**
 * 1차 업데이트 경로 (GitHub Private 무토큰): Railway 서버에서 인증된 tar.gz 번들을 받아 SHA-256 검증 후 적용.
 * 실패 시 호출자가 2차 git pull 폴백으로 넘어간다.
 */
async function updateFromServerBundle({ serverUrl = _serverUrl, token = _token, rootDir = ROOT } = {}) {
  if (!serverUrl || !token) return { ok: false, reason: 'missing_server_or_token' };
  const meta = await fetchReleaseMeta(serverUrl, token);
  if (!meta || !meta.ok || !_isRealVersion(meta.version) || !/^[0-9a-f]{64}$/i.test(meta.sha256 || '')) {
    return { ok: false, reason: 'invalid_release_meta' };
  }
  const targetVer = meta.version.slice(0, 8);
  if (_isPinnedBadVersion(targetVer)) {
    return { ok: true, upToDate: true, reason: 'pinned_bad_version' };
  }
  const localVer = getLocalVersion(rootDir);
  if (localVer === targetVer) {
    return { ok: true, upToDate: true, version: targetVer };
  }
  const tmpBundle = path.join(os.tmpdir(), `orbit-dl-${targetVer}-${Date.now()}.tar.gz`);
  const stageDir = path.join(os.tmpdir(), `orbit-stage-${targetVer}-${Date.now()}`);
  try {
    const bundleUrl = new URL(meta.bundlePath || '/api/daemon/release-bundle', serverUrl).toString();
    const { sha256 } = await _downloadBundleToFile(bundleUrl, token, tmpBundle);
    if (sha256.toLowerCase() !== meta.sha256.toLowerCase()) {
      throw new Error(`SHA-256 불일치 (got=${sha256.slice(0, 12)} exp=${meta.sha256.slice(0, 12)})`);
    }
    fs.mkdirSync(stageDir, { recursive: true });
    execSync(`tar -xzf "${tmpBundle}" -C "${stageDir}"`, { timeout: 60000, windowsHide: true, stdio: 'pipe' });
    // 핵심 파일 존재 검증(깨진 아카이브 덮어쓰기 차단)
    for (const reqFile of ['daemon/personal-agent.js', 'src/daemon-updater.js', 'package.json']) {
      if (!fs.existsSync(path.join(stageDir, reqFile))) {
        throw new Error(`번들 필수 파일 누락: ${reqFile}`);
      }
    }
    const pkgPath = path.join(rootDir, 'package.json');
    const pkgBefore = fs.existsSync(pkgPath) ? fs.readFileSync(pkgPath, 'utf8') : '';
    _copyDirOverlay(stageDir, rootDir);
    const pkgAfter = fs.existsSync(pkgPath) ? fs.readFileSync(pkgPath, 'utf8') : '';
    const verPath = path.join(rootDir, '.orbit-release-version');
    const tmpVer = verPath + '.tmp-' + Date.now();
    fs.writeFileSync(tmpVer, JSON.stringify({
      version: targetVer,
      sha256: meta.sha256,
      updatedAt: new Date().toISOString(),
      source: 'server-bundle',
      gitHeadAtInstall: _getGitHeadRaw(rootDir),
    }, null, 2), 'utf8');
    fs.renameSync(tmpVer, verPath);
    return { ok: true, upToDate: false, version: targetVer, pkgChanged: pkgBefore !== pkgAfter };
  } finally {
    try { if (fs.existsSync(tmpBundle)) fs.unlinkSync(tmpBundle); } catch {}
    try { if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
  }
}

let _updatingNow = false;
// == PART 2: Multi-fallback update chain ==
// Step 0 (1차): Railway 서버 무토큰 번들 스트리밍 (GitHub Private 환경 지원)
// Step 1 (2차 폴백): git fetch + reset --hard
// Step 2: repair remote + retry
// Step 3: rm + clone (full re-download)
async function pullAndRestart(reason) {
  if (_updatingNow) return false;
  _updatingNow = true;
  try {
    console.log(`[daemon-updater] update start: ${reason}`);
    reportStatus('update_start', reason);
    _showToast('Orbit AI', 'Updating...');

    // Step 0 (1차): Railway 서버 번들 업데이트 (직원 PC에 GitHub 토큰 불필요)
    try {
      const bRes = await updateFromServerBundle();
      if (bRes.ok && bRes.upToDate) {
        console.log(`[daemon-updater] server-bundle already up to date (${bRes.version || bRes.reason})`);
        reportStatus('update_skip', 'Already up to date (server-bundle)');
        return false;
      }
      if (bRes.ok && !bRes.upToDate) {
        return _postUpdate(`step0: server-bundle ${bRes.version}`, { pkgChanged: bRes.pkgChanged });
      }
      console.warn('[daemon-updater] step0 server-bundle skipped/fallback:', bRes.reason);
    } catch (e0) {
      console.warn('[daemon-updater] step0 server-bundle failed (git fallback):', e0.message);
    }

    // Step 1 (2차 폴백): normal git fetch + reset
    try {
      execSync('git fetch origin', { cwd: ROOT, timeout: 30000, windowsHide: true, stdio: 'pipe' });
      const localVer = getLocalVersion();
      const remoteVer = (() => {
        try { return execSync('git rev-parse origin/main', { cwd: ROOT, timeout: 5000, windowsHide: true, stdio: 'pipe' }).toString().trim().slice(0, 8); } catch { return null; }
      })();
      if (remoteVer && localVer === remoteVer) {
        console.log('[daemon-updater] already up to date');
        reportStatus('update_skip', 'Already up to date');
        return false;
      }
      execSync('git reset --hard origin/main', { cwd: ROOT, timeout: 15000, windowsHide: true, stdio: 'pipe' });
      try { if (fs.existsSync(RELEASE_VERSION_FILE)) fs.unlinkSync(RELEASE_VERSION_FILE); } catch {}
      return _postUpdate('step1: git reset');
    } catch (e1) {
      console.warn('[daemon-updater] step1 failed:', e1.message);
    }

    // Step 2: repair remote + retry
    try {
      _repairGitRemote();
      execSync('git fetch origin', { cwd: ROOT, timeout: 30000, windowsHide: true, stdio: 'pipe' });
      execSync('git reset --hard origin/main', { cwd: ROOT, timeout: 15000, windowsHide: true, stdio: 'pipe' });
      try { if (fs.existsSync(RELEASE_VERSION_FILE)) fs.unlinkSync(RELEASE_VERSION_FILE); } catch {}
      return _postUpdate('step2: remote repair + reset');
    } catch (e2) {
      console.warn('[daemon-updater] step2 failed:', e2.message);
    }

    // Step 3: full re-clone
    try {
      const backupDir = ROOT + '-backup-' + Date.now();
      fs.renameSync(ROOT, backupDir);
      execSync(`git clone "${CANONICAL_GIT_REPO}" "${ROOT}"`, { timeout: 60000, windowsHide: true, stdio: 'pipe' });
      // Copy node_modules from backup
      const nmSrc = path.join(backupDir, 'node_modules');
      if (fs.existsSync(nmSrc)) {
        try { fs.renameSync(nmSrc, path.join(ROOT, 'node_modules')); } catch {}
      }
      // Clean backup after success
      try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch {}
      return _postUpdate('step3: full re-clone');
    } catch (e3) {
      console.warn('[daemon-updater] step3 failed:', e3.message);
      reportStatus('update_fail', `all steps failed: ${e3.message}`);
      return false;
    }
  } finally {
    _updatingNow = false;
  }
}

// ── [2026-11-04] 콘솔창 깜빡임 제거 마이그레이션 (로컬 워커 런처) ──────────────
// 사장/분석 PC 의 ~/.orbit/*-start.ps1 이 `& cmd /c "node ... > log 2>&1"` 로 워커를 띄우면
// cmd 가 conhost 창을 만들어 직원 포커스를 뺏고 화면이 깜빡인다(사장 PC 실측 conhost 86/45s).
// cmd 리디렉션(UTF-8 로그 바이트 보존)은 그대로 두고, .NET ProcessStartInfo
// (UseShellExecute=$false, CreateNoWindow=$true)로 띄워 창만 안 뜨게 한다(peer 실측 conhost 증가 0).
// 백업 후 치환, 이미 CreateNoWindow 있으면 skip(멱등). 생성 템플릿은 저장소에 없음(로컬 수작업 파일).
// start-daemon.ps1 은 cmd 미경유라 제외. 매칭 실패 파일은 건드리지 않고 skip 기록.
function _migrateLauncherNoWindow(orbitDirArg) {
  const results = { scanned: 0, migrated: [], skipped: [], failed: [], backupDir: null };
  try {
    const orbitDir = orbitDirArg || path.join(os.homedir(), '.orbit');
    if (!fs.existsSync(orbitDir)) return results;
    const files = fs.readdirSync(orbitDir)
      .filter(f => /-start\.ps1$/i.test(f) && f.toLowerCase() !== 'start-daemon.ps1');
    // 한 줄: [indent] [&] cmd[.exe] /c "<inner>"  — inner 는 원본 PS 문자열(백틱이스케이프 포함) 그대로 보존
    const re = /^([ \t]*)&?[ \t]*cmd(?:\.exe)?[ \t]+\/c[ \t]+"(.+)"[ \t]*$/im;
    let backupDir = null;
    for (const f of files) {
      const fp = path.join(orbitDir, f);
      let text;
      try { text = fs.readFileSync(fp, 'utf8'); } catch (e) { results.failed.push(f + ':read:' + e.message); continue; }
      results.scanned++;
      if (/CreateNoWindow/i.test(text)) { results.skipped.push(f + ':already-nowindow'); continue; }
      const m = text.match(re);
      if (!m) { results.skipped.push(f + ':no-cmd-pattern'); continue; }
      const indent = m[1] || '';
      const inner = m[2]; // 원본 inner PS 문자열 — verbatim 재삽입(평가 시 올바른 cmd 명령 생성)
      const block = [
        indent + '# 2026-11-04 no-flash: keep cmd redirect (UTF-8 logs) + CreateNoWindow suppresses console window',
        indent + '$__psi = New-Object System.Diagnostics.ProcessStartInfo',
        indent + '$__psi.FileName = "cmd.exe"',
        indent + "$__psi.Arguments = '/c ' + \"" + inner + "\"",
        indent + '$__psi.UseShellExecute = $false',
        indent + '$__psi.CreateNoWindow = $true',
        indent + '$__psi.WorkingDirectory = (Get-Location).Path',
        indent + '([System.Diagnostics.Process]::Start($__psi)).WaitForExit()',
      ].join('\r\n');
      const next = text.replace(re, () => block); // 함수형 replace: $ 치환패턴 해석 방지
      if (next === text) { results.skipped.push(f + ':noop'); continue; }
      try {
        if (!backupDir) { backupDir = path.join(orbitDir, 'launcher-backup-auto-' + Date.now()); fs.mkdirSync(backupDir, { recursive: true }); results.backupDir = backupDir; }
        fs.writeFileSync(path.join(backupDir, f), text, 'utf8');
        fs.writeFileSync(fp, next, 'utf8');
        results.migrated.push(f);
      } catch (e) { results.failed.push(f + ':write:' + e.message); }
    }
  } catch (e) { results.failed.push('scan:' + e.message); }
  return results;
}

function _postUpdate(step, { pkgChanged } = {}) {
  // npm install if package.json changed
  try {
    const needNpm = typeof pkgChanged === 'boolean'
      ? pkgChanged
      : execSync('git diff HEAD~1 --name-only', { cwd: ROOT, timeout: 5000, windowsHide: true, stdio: 'pipe' }).toString().includes('package.json');
    if (needNpm) {
      if (process.platform === 'win32') {
        spawn('powershell.exe', ['-WindowStyle', 'Hidden', '-Command', `cd '${ROOT}'; npm install --production 2>&1 | Out-Null`], {
          detached: true, stdio: 'ignore', windowsHide: true,
        }).unref();
      } else {
        execSync('npm install --production', { cwd: ROOT, timeout: 60000, windowsHide: true, stdio: 'pipe' });
      }
    }
  } catch {}

  _repairConfigServerUrl();
  _loadConfig();
  reportStatus('update_success', step);
  _regenerateBatFile();
  // 콘솔창 깜빡임 제거: 로컬 워커 런처의 cmd 직접기동 → CreateNoWindow 치환(멱등, 백업 후)
  try {
    const mig = _migrateLauncherNoWindow();
    if (mig.migrated.length || mig.failed.length) {
      console.log('[daemon-updater] launcher no-flash 마이그레이션: migrated=' + JSON.stringify(mig.migrated) + ' skipped=' + mig.skipped.length + ' failed=' + JSON.stringify(mig.failed));
      reportStatus('launcher_migrate', 'migrated=' + mig.migrated.join(',') + ' failed=' + mig.failed.join(','));
    }
  } catch (e) { console.warn('[daemon-updater] launcher 마이그레이션 실패(계속):', e.message); }
  // watchdog.ps1 · start-daemon.ps1(2026-10-21) · watchdog-loop.ps1(2026-12-11) 템플릿 재생성 — 다음 실행·루프 재시작 때 적용.
  //   _postUpdate 는 예전처럼 파일이 없어도 만든다(onlyExisting=false). 워커 시작 때는 있는 파일만 맞춘다(start()).
  try {
    const synced = _syncGuardianScripts(path.join(os.homedir(), '.orbit'), { onlyExisting: false });
    if (synced.length) console.log('[daemon-updater] guardian scripts updated from template: ' + synced.join(','));
  } catch (e) { console.warn('[daemon-updater] guardian scripts update failed:', e.message); }
  try {
    Promise.resolve(syncRustCollectorBinary({ serverUrl: _serverUrl, token: _token })).catch((e) => {
      console.warn('[daemon-updater] postUpdate rustCollector sync failed (Node fallback):', e && e.message);
    });
  } catch {}
  _showToast('Orbit AI', 'Update complete. Restarting...');

  setTimeout(() => {
    if (os.platform() === 'win32') {
      process.exit(0); // ps1 loop restarts
    } else {
      const child = spawn(process.execPath, [path.join(ROOT, 'daemon', 'personal-agent.js')], {
        cwd: ROOT, detached: true, stdio: 'ignore',
      });
      child.unref();
      process.exit(0);
    }
  }, 3000);
  return true;
}

function _isGuardianDelegated(action) {
  if (!GUARDIAN_ONLY_ACTIONS.has(action)) return false;
  if (process.env.ORBIT_WORKER_HANDLE_LIFECYCLE === '1') return false;
  if (process.env.ORBIT_SKIP_COMMANDS === '1') return true;
  return process.platform === 'win32';
}

// -- Command execution (Worker: safe commands only; lifecycle → Guardian)
async function executeCommand(cmd) {
  if (_isGuardianDelegated(cmd.action)) {
    console.log(`[daemon-updater] ${cmd.action} delegated to guardian (watchdog)`);
    reportStatus('command_delegated', `${cmd.action} → guardian`);
    return;
  }

  switch (cmd.action) {
    case 'update':
      _pendingUpdate = { reason: 'server command: update', since: Date.now() };
      console.log('[daemon-updater] update queued, waiting for idle...');
      break;

    case 'restart':
    case 'restart-worker':
      reportStatus('command_executed', cmd.action);
      setTimeout(() => process.exit(0), 1000);
      break;

    case 'gitpull-worker':
      await pullAndRestart(cmd.data?.reason || 'safe-cmd: gitpull-worker');
      reportStatus('command_executed', 'gitpull-worker');
      break;

    // [2026-09-21] 업무 드라이브 기존 파일 일괄 업로드 — 게이트 통과분만, 초당 1건. 여러 번 보내도 sha 중복은 서버가 거른다.
    case 'drive-inventory': {
      const run = cmd.data?.run;
      if (!/^[a-f0-9]{24}$/.test(run || '')) break;
      const { inventory } = require(path.join(ROOT, 'src/work-drive-inventory'));
      const report = async (page) => {
        const event = { id: 'drive-inventory-' + run + '-' + (page.done ? 'end' : page.page),
          type: 'work.drive-inventory', source: 'work-drive-inventory', timestamp: new Date().toISOString(),
          data: { run, ...page } };
        const response = await fetch(new URL('/api/hook', _serverUrl), { method: 'POST',
          headers: { Authorization: 'Bearer ' + _token, 'Content-Type': 'application/json',
            'X-Device-Id': encodeURIComponent(os.hostname()) },
          body: JSON.stringify({ events: [event] }), signal: AbortSignal.timeout(30000) });
        const result = await response.json();
        if (!response.ok || !result.success || result._dbErrors?.length) throw new Error('inventory page rejected');
      };
      inventory(report)
        .then(() => reportStatus('command_executed', 'drive-inventory ' + run))
        .catch(() => reportStatus('command_fail', 'drive-inventory ' + run));
      break;
    }
    case 'drive-backfill': {
      try {
        const up = require(path.join(ROOT, 'src/work-file-uploader'));
        up.backfill(cmd.data || {}).then((r) => reportStatus('command_executed', 'drive-backfill ' + JSON.stringify(r).slice(0, 200)))
          .catch((e) => reportStatus('command_failed', 'drive-backfill ' + e.message));
      } catch (e) { reportStatus('command_failed', 'drive-backfill ' + e.message); }
      break;
    }

    case 'reclone-worker': {
      try {
        const backupDir = ROOT + '-backup-' + Date.now();
        if (fs.existsSync(ROOT)) fs.renameSync(ROOT, backupDir);
        execSync(`git clone "${CANONICAL_GIT_REPO}" "${ROOT}"`, { timeout: 90000, windowsHide: true, stdio: 'pipe' });
        const nmSrc = path.join(backupDir, 'node_modules');
        if (fs.existsSync(nmSrc)) {
          try { fs.renameSync(nmSrc, path.join(ROOT, 'node_modules')); } catch {}
        }
        try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch {}
        reportStatus('command_executed', 'reclone-worker');
        setTimeout(() => process.exit(0), 2000);
      } catch (e) {
        reportStatus('command_fail', `reclone-worker: ${e.message.slice(0, 200)}`);
      }
      break;
    }

    case 'clear-token-cache': {
      try {
        const cfgPath = path.join(os.homedir(), '.orbit-config.json');
        let cfg = {};
        try {
          let raw = fs.readFileSync(cfgPath, 'utf8');
          if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
          cfg = JSON.parse(raw.trim());
        } catch {}
        delete cfg.token;
        fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
        _token = '';
        reportStatus('command_executed', 'clear-token-cache');
      } catch (e) {
        reportStatus('command_fail', `clear-token-cache: ${e.message}`);
      }
      break;
    }

    case 'capture-diag': {
      try {
        const diag = {
          hostname: os.hostname(),
          version: getLocalVersion(),
          buffer: (() => { try { return require(path.join(ROOT, 'daemon', 'local-buffer')).getStats(); } catch { return null; } })(),
          keyboard: (() => { try { return require(path.join(ROOT, 'src', 'keyboard-watcher')).getStatus(); } catch { return null; } })(),
          screen: (() => { try { return require(path.join(ROOT, 'src', 'screen-capture')).getStatus(); } catch { return null; } })(),
          mouse: (() => { try { return require(path.join(ROOT, 'src', 'mouse-watcher')).getStatus(); } catch { return null; } })(),
        };
        reportStatus('command_executed', `capture-diag: ${JSON.stringify(diag).slice(0, 500)}`);
      } catch (e) {
        reportStatus('command_fail', `capture-diag: ${e.message}`);
      }
      break;
    }

    case 'set-config':
      // alias for config
      cmd.action = 'config';
      return executeCommand(cmd);

    case 'rotate-logs': {
      try {
        const logPath = path.join(os.homedir(), '.orbit', 'daemon.log');
        const stat = fs.statSync(logPath);
        if (stat.size > 5 * 1024 * 1024) {
          fs.renameSync(logPath, logPath + '.old');
          reportStatus('command_executed', 'rotate-logs');
        }
      } catch (e) {
        reportStatus('command_fail', `rotate-logs: ${e.message}`);
      }
      break;
    }

    case 'cleanup-captures': {
      try {
        const capDir = path.join(os.homedir(), '.orbit', 'captures');
        if (!fs.existsSync(capDir)) break;
        const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
        let n = 0;
        for (const f of fs.readdirSync(capDir)) {
          const full = path.join(capDir, f);
          try {
            if (fs.statSync(full).mtimeMs < cutoff) { fs.unlinkSync(full); n++; }
          } catch {}
        }
        reportStatus('command_executed', `cleanup-captures: ${n} deleted`);
      } catch (e) {
        reportStatus('command_fail', `cleanup-captures: ${e.message}`);
      }
      break;
    }

    case 'config':
      if (cmd.data) {
        try {
          const cfgPath = path.join(os.homedir(), '.orbit-config.json');
          let existing = {};
          try {
            let raw = fs.readFileSync(cfgPath, 'utf8');
            if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
            existing = JSON.parse(raw.trim());
          } catch {}
          const merged = { ...existing, ...cmd.data };
          fs.writeFileSync(cfgPath, JSON.stringify(merged, null, 2), 'utf8');
          if (merged.token) _token = merged.token;
          if (merged.serverUrl) _serverUrl = merged.serverUrl;
          if (merged.rustCollector === true) {
            try {
              const syncRes = await syncRustCollectorBinary({
                serverUrl: _serverUrl,
                token: _token,
                config: merged,
              });
              if (!syncRes.ok) {
                console.warn('[daemon-updater] config rustCollector sync failed (Node fallback):', syncRes.reason);
              }
            } catch (syncErr) {
              console.warn('[daemon-updater] config rustCollector sync error (Node fallback):', syncErr.message);
            }
          }
          reportStatus('command_executed', `config: ${Object.keys(cmd.data).join(', ')}`);
        } catch (e) {
          reportStatus('command_fail', `config: ${e.message}`);
        }
      }
      break;

    case 'exec':
      if (cmd.command) {
        try {
          let execCmd = cmd.command;
          if (process.platform === 'win32' && /\$env:|Test-Path|Get-Command/i.test(execCmd)) {
            execCmd = `powershell -NoProfile -ExecutionPolicy Bypass -Command "${execCmd.replace(/"/g, '\\"')}"`;
          }
          const out = execSync(execCmd, { cwd: ROOT, timeout: 60000, windowsHide: true, stdio: 'pipe' }).toString().trim();
          reportStatus('command_executed', `exec: ${out.slice(0, 200)}`);
        } catch (e) {
          reportStatus('command_fail', `exec: ${e.message.slice(0, 200)}`);
        }
      }
      break;

    case 'reinstall': {
      // Phase 0: reinstall 영구 금지 — reclone-worker로 대체
      console.log('[daemon-updater] reinstall blocked — using reclone-worker');
      reportStatus('command_delegated', 'reinstall → reclone-worker');
      return executeCommand({ action: 'reclone-worker', data: cmd.data });
    }

    case 'capture-config':
      if (cmd.data) {
        try {
          const orbitDir = path.join(os.homedir(), '.orbit');
          fs.mkdirSync(orbitDir, { recursive: true });
          const cfgPath = path.join(orbitDir, 'capture-config.json');
          let existing = {};
          try { existing = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch {}
          fs.writeFileSync(cfgPath, JSON.stringify({
            ...existing,
            ...cmd.data,
            byApp: { ...(existing.byApp || {}), ...(cmd.data.byApp || {}) },
            triggerAdjustments: { ...(existing.triggerAdjustments || {}), ...(cmd.data.triggerAdjustments || {}) },
            default: cmd.data.default || existing.default || 60000,
            sampleCount: cmd.data.sampleCount || 0, suggestedBy: 'capture-timing-learner',
            updatedAt: new Date().toISOString(),
          }, null, 2), 'utf8');
          reportStatus('command_executed', `capture-config updated`);
        } catch (e) {
          reportStatus('command_fail', `capture-config: ${e.message}`);
        }
      }
      break;

    case 'drive-upload':
      try {
        const driveUploader = require(path.join(ROOT, 'src/drive-uploader'));
        if (driveUploader.isEnabled && driveUploader.isEnabled()) {
          driveUploader.uploadPending().then(() => reportStatus('command_executed', 'drive-upload done'))
            .catch(e => reportStatus('command_fail', `drive-upload: ${e.message}`));
        }
      } catch (e) {
        reportStatus('command_fail', `drive-upload: ${e.message}`);
      }
      break;

    case 'run-script':
    case 'rpa-run':
    case 'rpa-dry-run':
      try {
        const rpa = require(path.join(ROOT, 'src/rpa-runner'));
        const data = {
          ...(cmd.data || {}),
          dryRun: cmd.action === 'rpa-dry-run' ? true : cmd.data?.dryRun,
        };
        const result = await rpa.run(data);
        const mode = result.mode || 'unknown';
        const label = result.ok ? 'command_executed' : 'command_fail';
        const detail = `rpa ${mode}: ${result.actionType || result.scriptId || ''} ${result.error || (result.executed ? 'executed' : 'validated')}`;
        reportStatus(label, detail.slice(0, 220));
      } catch (e) {
        reportStatus('command_fail', `rpa: ${e.message.slice(0, 200)}`);
      }
      break;

    default:
      console.warn(`[daemon-updater] unknown command: ${cmd.action}`);
  }
}

// -- Git direct check (server-independent)
let _serverFailCount = 0;
const SERVER_FAIL_THRESHOLD = 5;

function _gitDirectCheck() {
  try {
    try {
      execSync('git fetch origin', { cwd: ROOT, timeout: 30000, windowsHide: true, stdio: 'pipe' });
    } catch {
      _repairGitRemote();
      execSync('git fetch origin', { cwd: ROOT, timeout: 30000, windowsHide: true, stdio: 'pipe' });
    }
    const local = execSync('git rev-parse HEAD', { cwd: ROOT, timeout: 5000, windowsHide: true, stdio: 'pipe' }).toString().trim().slice(0, 8);
    const remote = execSync('git rev-parse origin/main', { cwd: ROOT, timeout: 5000, windowsHide: true, stdio: 'pipe' }).toString().trim().slice(0, 8);
    if (local !== remote) {
      console.log(`[daemon-updater] git mismatch: local=${local} remote=${remote}`);
      return true;
    }
    return false;
  } catch (e) {
    console.warn('[daemon-updater] git check failed:', e.message);
    return false;
  }
}

// -- Main check cycle (1min interval)
async function _checkCycle() {
  // 1) Fetch + execute pending commands
  try {
    const commands = await fetchCommands();
    if (commands.length > 0) _serverFailCount = 0;
    for (const cmd of commands) {
      await executeCommand(cmd);
    }
  } catch {
    _serverFailCount++;
  }

  // 2) Process pending update (idle-aware)
  if (_pendingUpdate) {
    const elapsed = Date.now() - _pendingUpdate.since;
    if (_isIdle() || elapsed > MAX_IDLE_WAIT_MS) {
      const reason = _pendingUpdate.reason + (elapsed > MAX_IDLE_WAIT_MS ? ' (forced after 30min)' : ' (idle)');
      _pendingUpdate = null;
      await pullAndRestart(reason);
      return;
    }
  }
}

// -- Periodic version check (1hr interval: 1차 서버 release-meta, 2차 git direct 폴백)
async function _periodicGitCheck() {
  try {
    const meta = await fetchReleaseMeta();
    if (meta && meta.ok && _isRealVersion(meta.version)) {
      const local = getLocalVersion();
      const remote = meta.version.slice(0, 8);
      if (_isRealVersion(local) && local !== remote && !_isPinnedBadVersion(remote)) {
        _pendingUpdate = { reason: `periodic release-meta mismatch: ${local} -> ${remote}`, since: Date.now() };
        console.log(`[daemon-updater] release-meta mismatch (${local} -> ${remote}), update queued`);
      }
      return;
    }
    if (_gitDirectCheck()) {
      // Queue update, wait for idle
      _pendingUpdate = { reason: 'periodic git check: version mismatch', since: Date.now() };
      console.log('[daemon-updater] version mismatch detected, update queued');
    }
  } catch {}
}

// -- start-daemon.ps1 / watchdog.ps1 의 Add-Content 를 Out-File -Append 로 자동 교체
// + schtasks를 VBS 래퍼로 변경 (cmd창 깜빡임 제거)
// (구버전 install.ps1로 설치된 PC 원격 fix)
// [2026-12-10] 이미 BOM 없이 써진 .ps1 자가 치유 — 내용은 그대로 두고 앞에 BOM 만 붙인다(돌고 있는 루프는 건드리지 않음).
//   업데이트(_postUpdate) 없이 워커만 다시 뜬 PC 도, 다음 워커 시작 때 고쳐져 다음 루프 기동부터 정상 구문으로 읽힌다.
function _ensurePs1Bom(filePath) {
  try {
    if (!fs.existsSync(filePath)) return 'missing';
    const b = fs.readFileSync(filePath);
    if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return 'ok';
    fs.writeFileSync(filePath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), b]));
    return 'added';
  } catch { return 'error'; }
}

function _repairStartDaemonPs1() {
  if (process.platform !== 'win32') return;
  try {
    const orbitDir = path.join(os.homedir(), '.orbit');
    const targets = ['start-daemon.ps1', 'watchdog.ps1'];
    let repaired = 0;
    for (const t of [...targets, 'watchdog-loop.ps1', 'orbit-code-sync.ps1']) {
      if (_ensurePs1Bom(path.join(orbitDir, t)) === 'added') { repaired++; console.log(`[daemon-updater] ${t}: UTF-8 BOM 추가(한글 Windows 구문 오류 방지)`); }
    }
    for (const t of targets) {
      const p = path.join(orbitDir, t);
      if (!fs.existsSync(p)) continue;
      const raw = fs.readFileSync(p, 'utf8');
      if (!raw.includes('Add-Content')) continue;
      const fixed = raw.replace(/Add-Content/g, 'Out-File -Append -Encoding utf8 -FilePath');
      _writePs1Bom(p, fixed);
      repaired++;
    }

    // VBS 래퍼 파일 생성
    const vbsPath = path.join(orbitDir, 'orbit-hidden.vbs');
    const vbsBody = `Set sh = CreateObject("WScript.Shell")
Set args = WScript.Arguments
If args.Count > 0 Then
  sh.Run "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File """ & args(0) & """", 0, False
End If
`;
    try { fs.writeFileSync(vbsPath, vbsBody, 'utf8'); } catch {}

    // OrbitWatchdog 미등록 PC 자동 등록 (구버전 설치 PC 원격 fix)
    try {
      execSync('schtasks /query /tn OrbitWatchdog', { timeout: 5000, windowsHide: true, stdio: 'pipe' });
    } catch {
      // OrbitWatchdog 없음 → 등록
      const wdPath = path.join(orbitDir, 'watchdog.ps1');
      if (fs.existsSync(wdPath) && fs.existsSync(vbsPath)) {
        try {
          execSync(
            `schtasks /create /tn "OrbitWatchdog" /tr "wscript.exe \\"${vbsPath}\\" \\"${wdPath}\\"" /sc minute /mo 30 /rl limited /f`,
            { timeout: 10000, windowsHide: true, stdio: 'pipe' }
          );
          console.log('[daemon-updater] OrbitWatchdog registered (was missing on this PC)');
        } catch (e2) {
          console.warn('[daemon-updater] OrbitWatchdog register failed:', e2.message);
        }
      }
    }

    // start-daemon.ps1에서 ORBIT_SAFE_MODE=1 제거 (하드코딩 버그 수정 2026-04-27)
    const sdPath = path.join(orbitDir, 'start-daemon.ps1');
    if (fs.existsSync(sdPath)) {
      const sdRaw = fs.readFileSync(sdPath, 'utf8');
      if (sdRaw.includes("ORBIT_SAFE_MODE = '1'") || sdRaw.includes('ORBIT_SAFE_MODE = "1"')) {
        const sdFixed = sdRaw
          .replace(/^\s*\$env:ORBIT_SAFE_MODE\s*=\s*['"]1['"]\s*\r?\n/gm, '')
          .replace(/\n\s*\$env:ORBIT_SAFE_MODE\s*=\s*['"]1['"]/g, '');
        _writePs1Bom(sdPath, sdFixed);
        repaired++;
        console.log('[daemon-updater] start-daemon.ps1: ORBIT_SAFE_MODE=1 제거 완료');
      }
    }

    // watchdog.ps1에서 .safe-mode 파일 생성 블록 제거 (keyboard-watcher 영구 차단 버그 수정)
    const wdRepairPath = path.join(orbitDir, 'watchdog.ps1');
    if (fs.existsSync(wdRepairPath)) {
      let wdRaw = fs.readFileSync(wdRepairPath, 'utf8');
      // .safe-mode 생성 패턴: 주석 + if 블록 통째로 제거
      const wdBefore = wdRaw;
      wdRaw = wdRaw.replace(/\r?\n?\s*#\s*\.safe-mode[^\n]*\n[\s\S]*?\$smFlag[^\n]*\n[\s\S]*?if[^\n]*Test-Path[^\n]*\n[\s\S]*?New-Item[^\n]*\n[\s\S]*?\}\s*\r?\n/g, '\n');
      // 단순 패턴도 처리
      wdRaw = wdRaw.replace(/\$smFlag\s*=\s*"[^"]*\.safe-mode"[\s\S]*?catch\s*\{\s*\}\s*\}/g, '');
      if (wdRaw !== wdBefore) {
        _writePs1Bom(wdRepairPath, wdRaw);
        repaired++;
        console.log('[daemon-updater] watchdog.ps1: .safe-mode 생성 블록 제거 완료');
      }
    }

    // 구버전 .safe-mode 파일 삭제 (watchdog/install.ps1이 생성한 빈 파일만)
    // crash-reporter.js가 생성한 JSON 파일({"reason":"crash",...})은 유지 — crash loop 방지용
    const safeModeFile = path.join(orbitDir, '.safe-mode');
    if (fs.existsSync(safeModeFile)) {
      try {
        const smContent = fs.readFileSync(safeModeFile, 'utf8').trim();
        const isLegacy = smContent.length === 0 || !smContent.startsWith('{');
        if (isLegacy) {
          fs.unlinkSync(safeModeFile);
          console.log('[daemon-updater] 구버전 .safe-mode(빈 파일) 삭제 → keyboard-watcher 활성화');
          repaired++;
        } else {
          console.log('[daemon-updater] crash-reporter .safe-mode 유지 (crash loop 방지)');
        }
      } catch (e2) {
        console.warn('[daemon-updater] .safe-mode 처리 실패:', e2.message);
      }
    }

    if (repaired > 0) {
      console.log(`[daemon-updater] repaired ${repaired} item(s) — guardian processes left running`);
    }
  } catch (e) {
    console.warn('[daemon-updater] _repairStartDaemonPs1 warn:', e.message);
  }
}

// -- Start/Stop
function start() {
  if (_running) return;
  _running = true;
  _loadConfig();

  // NOTE: .safe-mode 즉시 생성 제거 (2026-04-22). crash-reporter로 대체.
  // 실제 crash 발생 시에만 조건부로 safe-mode 진입. 긴급시 env ORBIT_SAFE_MODE=1 사용.

  _repairGitRemote();
  _repairConfigServerUrl();
  _loadConfig();

  // ── 동기 버전 체크 + 즉시 git pull (keyboard-watcher 로드 전 실행 — crash 중단 불가) ─
  // 문제: 비동기 pullAndRestart()는 uiohook SIGSEGV(~22s)에 의해 중단될 수 있음
  // 해결: start() 내 동기 실행 → keyboardWatcher.start() 전에 완료 보장
  if (process.platform === 'win32') {
    try {
      // PowerShell로 서버 버전 동기 조회 (15s timeout)
      const _svrUrl = (_serverUrl || CANONICAL_SERVER_URL) + '/api/daemon/version';
      const _svHash = (() => {
        try {
          const _out = execSync(
            `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "(Invoke-WebRequest -Uri '${_svrUrl}' -TimeoutSec 10 -UseBasicParsing -ErrorAction Stop).Content"`,
            { timeout: 15000, windowsHide: true, stdio: 'pipe' }
          ).toString().trim();
          return JSON.parse(_out).version || null;
        } catch { return null; }
      })();
      const _lcHash = getLocalVersion();
      if (_isRealVersion(_svHash) && _isRealVersion(_lcHash) && _svHash !== _lcHash) {
        console.log(`[daemon-updater] 동기 버전 불일치: ${_lcHash} -> ${_svHash} → 즉시 git pull (crash 전)`);
        try {
          execSync('git fetch origin', { cwd: ROOT, timeout: 30000, windowsHide: true, stdio: 'pipe' });
          execSync('git reset --hard origin/main', { cwd: ROOT, timeout: 15000, windowsHide: true, stdio: 'pipe' });
          // ★ GUARD (2026-06-03 무한루프 사고 재발 방지)
          // git pull 후 HEAD 재확인 — 여전히 mismatch면 서버 보고값이 stale
          // (Railway 배포가 안 됐거나 /api/daemon/version이 옛 buildtime 해시 반환 등).
          // 이런 경우 재시작하면 또 같은 mismatch → 무한 루프이므로 재시작 skip하고 polling 진행.
          const _lcHash2 = (() => {
            try { return execSync('git rev-parse HEAD', { cwd: ROOT, timeout: 5000, windowsHide: true, stdio: 'pipe' }).toString().trim().slice(0, 8); }
            catch { return _lcHash; }
          })();
          if (_lcHash2 === _svHash) {
            console.log('[daemon-updater] ✅ 동기 git pull 완료 → 재시작');
            setTimeout(() => process.exit(0), 1000);
            return; // start() 종료 — 재시작 대기 중
          } else {
            console.warn(`[daemon-updater] ⚠️ pull 후에도 mismatch (local=${_lcHash2}, server=${_svHash}) — 서버 stale 추정, 재시작 skip 후 polling 진행`);
            try { reportStatus('server_stale', `local=${_lcHash2} server=${_svHash}`); } catch {}
          }
        } catch (_gitE) {
          console.warn('[daemon-updater] 동기 git pull 실패 (비동기 fallback 사용):', _gitE.message);
        }
      } else if (_svHash && !_isRealVersion(_svHash)) {
        console.log(`[daemon-updater] 서버 버전 ${_svHash} — git pull skip`);
      } else if (_svHash && _lcHash) {
        console.log(`[daemon-updater] 동기 버전 체크: 최신 (${_lcHash})`);
      }
    } catch (_syncE) {
      console.warn('[daemon-updater] 동기 버전 체크 오류:', _syncE.message);
    }
  }

  // ── v8 install 버전 마커 확인 — 기본 비활성화 (ORBIT_AUTO_REINSTALL=1 환경에서만) ──
  //
  // ⚠️ 2026-04-20 사고: v8 install 자동 spawn 로직이 install.ps1 Step 0의 schtasks /delete와
  // 결합해 전 PC 10초 루프 + schtasks 소멸로 이어짐. 원격 복구 불가능한 영구 침묵 상태 유발.
  //
  // 새 원칙: 수집 연속성이 최우선. install.ps1 재실행은 자동화하지 않는다.
  //   1. 자동 git pull만 수행 (이 함수 아래의 setTimeout). 코드 최신화는 이걸로 충분.
  //   2. install.ps1 재실행은 ORBIT_AUTO_REINSTALL=1 환경변수 있을 때만.
  //   3. 쿨다운(install-last-run.txt)은 유지 — 혹시 활성화됐을 때 10초 루프 방지.
  if (process.platform === 'win32' && process.env.ORBIT_AUTO_REINSTALL === '1') {
    try {
      const _verFile = path.join(os.homedir(), '.orbit', 'install-version.txt');
      const _lastRunFile = path.join(os.homedir(), '.orbit', 'install-last-run.txt');
      let _currVer = '';
      try { _currVer = fs.readFileSync(_verFile, 'utf8').trim(); } catch {}
      const _needsInstall = (_currVer !== 'v8');

      let _coolingDown = false;
      try {
        const _lastRun = parseInt(fs.readFileSync(_lastRunFile, 'utf8').trim(), 10);
        if (_lastRun && Number.isFinite(_lastRun)) {
          const _elapsedMs = Date.now() - _lastRun;
          if (_elapsedMs >= 0 && _elapsedMs < 15 * 60 * 1000) {
            _coolingDown = true;
            console.log(`[daemon-updater] install.ps1 쿨다운 중 (${Math.round(_elapsedMs / 60000)}분 전 실행) — 스킵`);
          }
        }
      } catch {}

      const _installPs1 = path.join(ROOT, 'setup', 'install.ps1');
      if (_needsInstall && !_coolingDown && fs.existsSync(_installPs1)) {
        console.log(`[daemon-updater] ORBIT_AUTO_REINSTALL=1 + v8 마커 없음 → install.ps1 spawn`);
        try {
          try {
            fs.mkdirSync(path.dirname(_lastRunFile), { recursive: true });
            fs.writeFileSync(_lastRunFile, String(Date.now()), 'utf8');
          } catch {}
          const _child = spawn('powershell.exe', [
            '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
            '-WindowStyle', 'Hidden', '-File', _installPs1
          ], { detached: true, stdio: 'ignore', windowsHide: true });
          _child.unref();
          console.log('[daemon-updater] install.ps1 detach 완료 → 0.5초 후 self-exit');
          setTimeout(() => process.exit(0), 500);
          return;
        } catch (_eI) {
          console.warn('[daemon-updater] install.ps1 spawn 실패:', _eI.message);
        }
      }
    } catch (_ev) {
      console.warn('[daemon-updater] install-version 체크 오류:', _ev.message);
    }
  }

  // [2026-12-11] 코드 동기화 경로(gitpull·서버 번들·OrbitCodeSync·위 동기 pull)와 무관하게 감시기·반복기·루프 파일을 템플릿과 맞춘다.
  if (process.platform === 'win32') {
    try {
      const synced = _syncGuardianScripts();
      if (synced.length) {
        console.log('[daemon-updater] guardian scripts synced on start: ' + synced.join(','));
        reportStatus('guardian_scripts_synced', synced.join(','));
      }
    } catch (e) { console.warn('[daemon-updater] guardian scripts sync on start failed:', e.message); }
  }
  _repairStartDaemonPs1();  // start-daemon.ps1/watchdog.ps1 Add-Content lock 자동 복구

  // First check after 3s — waitForServer(18s) 이전에 실행 (daemon-updater가 main()에서 최우선 시작됨)
  // 크래시 루프 탈출: 버전 체크 → git pull → exit 0 이 크래시(~20s) 전에 완료됨
  setTimeout(async () => {
    // Startup: check server + git
    const serverInfo = await checkServerVersion();
    if (!serverInfo || !serverInfo.version) {
      console.log('[daemon-updater] server unreachable at startup -> git direct check');
      if (_gitDirectCheck()) {
        await pullAndRestart('startup: server unreachable + git update found');
        return;
      }
    } else {
      const local = getLocalVersion();
      if (_isRealVersion(local) && _isRealVersion(serverInfo.version) && serverInfo.version !== local) {
        // 크래시 루프 탈출 최우선: idle 대기 없이 즉시 업데이트
        // 이유: 크래시 루프(~22s 주기)에서는 30분 타임아웃이 영원히 도달하지 못함
        // (매 32s 재시작 시 _pendingUpdate 메모리 초기화됨)
        console.log(`[daemon-updater] startup version mismatch: ${local} -> ${serverInfo.version} → 즉시 업데이트`);
        await pullAndRestart(`startup version mismatch: ${local} -> ${serverInfo.version}`);
        return;
      }
      if (serverInfo.version && !_isRealVersion(serverInfo.version)) {
        console.log(`[daemon-updater] 서버 버전 ${serverInfo.version} — startup pull skip`);
      }
    }

    _checkCycle();
    _timer = setInterval(_checkCycle, CHECK_POLL_INTERVAL);
    _gitCheckTimer = setInterval(_periodicGitCheck, GIT_CHECK_INTERVAL);
  }, 3000);
}

function stop() {
  _running = false;
  if (_timer) { clearInterval(_timer); _timer = null; }
  if (_gitCheckTimer) { clearInterval(_gitCheckTimer); _gitCheckTimer = null; }
}

module.exports = {
  start,
  stop,
  getLocalVersion,
  pullAndRestart,
  checkServerVersion,
  fetchReleaseMeta,
  fetchRustCollectorMeta,
  syncRustCollectorBinary,
  updateFromServerBundle,
  executeCommand,
  reportStatus,
  _migrateLauncherNoWindow,
  _timingSafeHexEqual,
  _downloadFileWithRedirects,
  _sha256File,
  _ps1BomBytes,
  _ensurePs1Bom,
  _renderGuardianScript,
  _syncGuardianScripts,
};
