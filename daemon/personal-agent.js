#!/usr/bin/env node
// WScript 가드: Windows Script Host로 실행 방지
if (typeof WScript !== 'undefined') { WScript.Echo('오류: 이 파일은 Node.js로 실행해야 합니다.\n\n해결방법:\n1. 시작 메뉴 > orbit-daemon.bat 확인\n2. 또는 PowerShell에서: node daemon\\personal-agent.js\n\n설치코드를 다시 실행하면 자동 해결됩니다.'); WScript.Quit(1); }
'use strict';

// ── boot-diag: 급사(native crash/startup abort) 순간 보존 + 다음 기동 때 업로드 ──
// 가장 먼저 로드해 이번 런의 boot-stage.log 를 연다(이전 런 흔적은 .prev 로 보존).
// stage() 호출이 '죽은 모듈'을 동기 flush 로 남긴다 — try/catch 가 못 잡는 네이티브 abort 대비.
let _bootDiag = null;
try {
  _bootDiag = require('../src/boot-diag');
  _bootDiag.beginRun();
} catch (e) {
  try { console.error('[orbit] boot-diag 로드 실패(계속 진행):', e && e.message); } catch {}
}
function _stage(name) { try { _bootDiag && _bootDiag.stage(name); } catch {} }

/**
 * daemon/personal-agent.js
 * 개인 학습 에이전트 데몬
 *
 * 실행: node daemon/personal-agent.js [--port 4747]
 * 종료: SIGTERM / SIGINT
 *
 * 기능:
 *  - keyboard-watcher (글로벌 키보드 캡처)
 *  - file-learner (파일 저장 내용 학습)
 *  - 30분마다 suggestion-engine 실행
 */

const path    = require('path');
const fs      = require('fs');
const os      = require('os');
const http    = require('http');
const https   = require('https');

// ── 단일 인스턴스 락 (중복 실행 방지) ──────────────────────────────────────
// 여러 OrbitDaemon 트리거(schtasks + Startup lnk + Registry Run + start-daemon.ps1)가
// 동시에 kick 했을 때 node 프로세스 중복 방지. 먼저 뜬 게 승자, 뒤에 뜬 건 즉시 exit.
(function _singleInstanceLock() {
  const _fs = require('fs');
  const _path = require('path');
  const _os = require('os');
  const LOCK = _path.join(_os.homedir(), '.orbit', 'personal-agent.pid');
  try {
    if (_fs.existsSync(LOCK)) {
      const oldPid = parseInt(_fs.readFileSync(LOCK, 'utf8'), 10);
      if (oldPid && oldPid !== process.pid) {
        let isOrbitProcess = false;
        try {
          process.kill(oldPid, 0); // alive 체크
          // Windows에서 PID 재사용 오탐 방지: 실제로 node personal-agent인지 확인
          if (process.platform === 'win32') {
            try {
              const { execSync: _es } = require('child_process');
              const cmdline = _es(`wmic process where ProcessId=${oldPid} get CommandLine /value 2>nul`, { encoding: 'utf8', windowsHide: true, timeout: 3000 });
              isOrbitProcess = cmdline.includes('personal-agent');
            } catch { isOrbitProcess = false; }
          } else {
            isOrbitProcess = true; // unix: signal 0 성공이면 같은 사용자 프로세스
          }
        } catch { isOrbitProcess = false; }

        if (isOrbitProcess) {
          console.log(`[orbit] 이미 실행 중 (PID ${oldPid}) — 중복 방지 exit`);
          process.exit(0);
        } else {
          console.log(`[orbit] 스테일 PID ${oldPid} (다른 프로세스가 재사용) — 무시하고 시작`);
        }
      }
    }
    _fs.mkdirSync(_path.dirname(LOCK), { recursive: true });
    _fs.writeFileSync(LOCK, String(process.pid));
    const _cleanup = () => { try { _fs.unlinkSync(LOCK); } catch {} };
    process.on('exit', _cleanup);
    process.on('SIGINT', () => { _cleanup(); process.exit(0); });
    process.on('SIGTERM', () => { _cleanup(); process.exit(0); });
  } catch (e) {
    console.warn('[orbit] PID 락 설정 실패 (계속 진행):', e.message);
  }
})();

// ── stdout/stderr EPIPE 무시 ─────────────────────────────────────────────
// start-daemon.ps1의 Add-Content 파이프가 끊기면 node의 console.log가 EPIPE throw.
// 이게 uncaughtException → crash-reporter 집계로 들어가 100건 이상 폭주한 원인.
// 파이프 에러는 로깅만 실패한 것이지 기능엔 문제 없으므로 silently ignore.
(function _ignorePipeErrors() {
  const swallow = (stream, name) => {
    stream.on('error', (e) => {
      if (e && (e.code === 'EPIPE' || e.code === 'ERR_STREAM_DESTROYED')) return;
      // 다른 에러는 기록만 (throw하지 않음)
      try { console.error(`[${name}] non-pipe error:`, e.message); } catch {}
    });
  };
  try { swallow(process.stdout, 'stdout'); } catch {}
  try { swallow(process.stderr, 'stderr'); } catch {}
})();

// ── 프로세스 keep-alive (최상위 레벨, main() 밖) ──────────────────────────
// Node.js가 이벤트 루프 빈 상태로 종료하지 않도록 방어
process.stdin.resume();
const _topKeepAlive = setInterval(() => {}, 30_000);
process.on('exit', (code) => {
  console.log(`[orbit] 프로세스 종료 (exit code: ${code}, ${new Date().toISOString()})`);
});

_stage('single-instance-ok');

// ── 크래시 리포터 설치 (크래시 추적 + 서버 전송 + 3회/1h → safe-mode 자동 진입) ──
// 대체: 기존 inline 핸들러 → src/crash-reporter.js (Claude 분석 파이프라인 연동)
_stage('crash-reporter');
try {
  require('../src/crash-reporter').installHandlers();
} catch (e) {
  console.error('[orbit] crash-reporter 로드 실패 — 기본 핸들러로 폴백:', e.message);
  process.on('uncaughtException', (err) => console.error(`[orbit] 미처리 예외: ${err?.message || err}`));
  process.on('unhandledRejection', (r) => console.error(`[orbit] 미처리 rejection: ${r}`));
}

// Windows native crash 방지 (uiohook-napi SIGABRT 등)
try { process.on('SIGABRT', () => { console.error('[orbit] SIGABRT 수신 — 무시하고 계속'); }); } catch {}
try { process.on('SIGFPE',  () => { console.error('[orbit] SIGFPE 수신 — 무시하고 계속');  }); } catch {}

// ── 원격 서버 설정 (~/.orbit-config.json) ──────────────────────────────────
const _orbitConfig = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8'));
  } catch { return {}; }
})();
const REMOTE_URL   = _orbitConfig.serverUrl || process.env.ORBIT_SERVER_URL || null;
const REMOTE_TOKEN = _orbitConfig.token     || process.env.ORBIT_TOKEN      || '';

// ── 에러 리포트 서버 전송 ──────────────────────────────────────────────────
function _reportError(component, error, detail) {
  if (!REMOTE_URL) return;
  try {
    const payload = JSON.stringify({
      events: [{
        id: 'daemon-err-' + Date.now(),
        type: 'daemon.error',
        source: 'personal-agent',
        sessionId: 'daemon-' + os.hostname(),
        timestamp: new Date().toISOString(),
        data: {
          component,
          error: String(error),
          detail: detail || '',
          hostname: os.hostname(),
          platform: os.platform(),
          nodeVersion: process.version,
        },
      }],
    });
    const url = new URL('/api/hook', REMOTE_URL);
    const mod = url.protocol === 'https:' ? https : http;
    const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
    if (REMOTE_TOKEN) headers['Authorization'] = 'Bearer ' + REMOTE_TOKEN;
    const req = mod.request({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname, method: 'POST', headers, timeout: 10000 }, res => res.resume());
    req.on('error', () => {});
    req.write(payload);
    req.end();
  } catch {}
}

// ── self-healer + local-buffer (Phase 0) ─────────────────────────────────────
let _selfHealer = null;
let _localBuffer = null;
try { _selfHealer = require(path.join(__dirname, '..', 'src', 'self-healer')); } catch {}
try { _localBuffer = require(path.join(__dirname, 'local-buffer')); } catch {}

function _clearTokenCache() {
  // ⚠️ 토큰을 디스크에서 지우면 재등록 실패 시 영구 무토큰 루프에 빠진다(실사고 2026-06).
  // 전송 에러(send_errors_50)는 대부분 네트워크/서버 일시 문제 → 토큰을 보존한다.
  // 진짜 무효 토큰은 self-healer C-4 경로(401>10)가 /api/daemon/register로 교체한다.
  console.log('[orbit] token cache clear skipped — preserving token (self-healer fix)');
}

function _sendHookPayload(payload, eventType) {
  return new Promise((resolve) => {
    if (!REMOTE_URL) return resolve(false);
    try {
      const url = new URL('/api/hook', REMOTE_URL);
      const mod = url.protocol === 'https:' ? https : http;
      const headers = {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        'X-Device-Id': encodeURIComponent(os.hostname()),
      };
      if (REMOTE_TOKEN) headers['Authorization'] = 'Bearer ' + REMOTE_TOKEN;
      const req = mod.request({
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname,
        method: 'POST',
        headers,
        timeout: 10000,
      }, (res) => {
        let resData = '';
        res.on('data', c => resData += c);
        res.on('end', () => {
          if (res.statusCode >= 300) {
            _selfHealer?.recordSendError?.();
            return resolve(false);
          }
          _selfHealer?.recordEvent?.();
          try {
            const resJson = JSON.parse(resData);
            if (resJson._commands && Array.isArray(resJson._commands)) {
              for (const cmd of resJson._commands) {
                if (cmd.action === 'update') {
                  console.log('[orbit] 서버 update 명령 수신 (hook) — daemon-updater에 위임');
                }
              }
            }
          } catch {}
          resolve(true);
        });
      });
      req.on('error', () => {
        _selfHealer?.recordSendError?.();
        resolve(false);
      });
      req.on('timeout', () => { try { req.destroy(); } catch {} resolve(false); });
      req.write(payload);
      req.end();
    } catch {
      _selfHealer?.recordSendError?.();
      resolve(false);
    }
  });
}

// ── 범용 이벤트 리포트 헬퍼 ──────────────────────────────────────────────────
function _reportEvent(type, data) {
  if (!REMOTE_URL) return;
  try {
    const body = {
      events: [{
        id: type.replace('.', '-') + '-' + Date.now(),
        type,
        source: 'personal-agent',
        sessionId: 'daemon-' + os.hostname(),
        timestamp: new Date().toISOString(),
        data: { ...data, hostname: os.hostname() },
      }],
    };
    const payload = JSON.stringify(body);
    _sendHookPayload(payload, type).then((ok) => {
      if (!ok) _localBuffer?.enqueue?.(type, body);
    });
  } catch {}
}

// ── 배치 이벤트 리포트 헬퍼 (여러 이벤트를 한 /api/hook 로) ───────────────────
// work-action-recorder 가 tail 한 다수 행동 이벤트를 1건씩 보내면 HTTP 폭주 → 배치 전송.
// 전송 실패 시 기존 local-buffer 로 폴백(기존 파이프라인 재사용).
function _reportBatch(type, dataArray) {
  if (!REMOTE_URL || !Array.isArray(dataArray) || dataArray.length === 0) return;
  try {
    const base = type.replace(/\./g, '-');
    const now = Date.now();
    const body = {
      events: dataArray.map((d, i) => ({
        id: base + '-' + now + '-' + i,
        type,
        source: 'personal-agent',
        sessionId: 'daemon-' + os.hostname(),
        timestamp: (d && d.t) || new Date().toISOString(),
        data: { ...d, hostname: os.hostname() },
      })),
    };
    const payload = JSON.stringify(body);
    _sendHookPayload(payload, type).then((ok) => {
      if (!ok) _localBuffer?.enqueue?.(type, body);
    });
  } catch {}
}

// ── 은행 보안프로그램 감지 (Windows 전용) ────────────────────────────────────
const { execSync } = require('child_process');

// 은행 보안프로그램 프로세스명 패턴 (Windows)
// 업데이트 기준: 실제 은행 설치 페이지 확인 (2026-03-29)
const BANK_SECURITY_PATTERNS = [
  // ── 키보드 보안 ──────────────────────────────────────────────
  /^TouchEn(Nx)?Key(Hook)?.*\.exe$/i,   // TouchEnNxKey.exe / TouchEnKey.exe / TouchEnNxKeyHook.exe
  /^nProtect(KeyCrypt|Browser)?.*\.exe$/i, // nProtect.exe / nProtectKeyCrypt.exe / npkcrypt.exe
  /^npkcrypt.*\.exe$/i,
  /^ASTx.*\.exe$/i,                     // ASTx.exe / astx64.exe (AhnLab 키보드보안)
  /^astx.*\.exe$/i,
  /^KeySharp.*\.exe$/i,
  /^KDefense.*\.exe$/i,

  // ── AhnLab Safe Transaction (필수 설치 — 해킹방지) ──────────
  /^ASDSvc.*\.exe$/i,                   // ASDSvc.exe ← 주 서비스 프로세스 (핵심)
  /^ast\.exe$/i,                        // ast.exe
  /^V3LTray.*\.exe$/i,                  // V3LTray.exe (AhnLab 트레이)
  /^V3Lite.*\.exe$/i,

  // ── INISAFE CrossWeb EX (공동인증서 보안) ────────────────────
  /^INISAFE(CrossWeb|Web).*\.exe$/i,    // INISAFECrossWebEX.exe / INISAFEWeb.exe
  /^CrossWeb.*\.exe$/i,
  /^crosswebex.*\.exe$/i,

  // ── 인증/전자서명 ────────────────────────────────────────────
  /^Delfino.*\.exe$/i,
  /^MagicLine.*\.exe$/i,
  /^VeraPort.*\.exe$/i,
  /^veraport.*\.exe$/i,
  /^UniSign.*\.exe$/i,
  /^XecureWeb.*\.exe$/i,
  /^XecureCK.*\.exe$/i,
  /^xecure.*\.exe$/i,

  // ── 기타 ────────────────────────────────────────────────────
  /^IBK.*\.exe$/i,
  /^ClientKeeper.*\.exe$/i,
  /^IPInsideAgent.*\.exe$/i,
  /^IPInsideLWS.*\.exe$/i,
  /^nProtect Netizen.*\.exe$/i,
  /^npupdate.*\.exe$/i,
  /^NPAgent.*\.exe$/i,
];

let _bankMode = false;
let _bankCheckTimer = null;

/**
 * 은행 보안프로그램 실행 여부 체크 (Windows만)
 * @returns {boolean}
 */
function checkBankSecurity() {
  if (process.platform !== 'win32') return false;
  try {
    const output = execSync(
      'powershell -NoProfile -WindowStyle Hidden -NonInteractive -Command "Get-Process | Select-Object -ExpandProperty Name"',
      { timeout: 5000, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }
    );
    const processes = output.split(/\r?\n/).map(p => p.trim()).filter(Boolean);
    for (const proc of processes) {
      const procExe = proc.endsWith('.exe') ? proc : proc + '.exe';
      if (BANK_SECURITY_PATTERNS.some(pattern => pattern.test(procExe))) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 은행 보안 이벤트를 서버로 전송
 * @param {string} eventType - 'bank.security.active' 또는 'bank.security.inactive'
 */
function _sendBankSecurityEvent(eventType) {
  if (!REMOTE_URL) return;
  try {
    const payload = JSON.stringify({
      events: [{
        id: 'bank-' + Date.now(),
        type: eventType,
        source: 'personal-agent',
        sessionId: 'daemon-' + os.hostname(),
        timestamp: new Date().toISOString(),
        data: { hostname: os.hostname() },
      }],
    });
    const url = new URL('/api/hook', REMOTE_URL);
    const mod = url.protocol === 'https:' ? https : http;
    const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
    if (REMOTE_TOKEN) headers['Authorization'] = 'Bearer ' + REMOTE_TOKEN;
    const req = mod.request({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname, method: 'POST', headers, timeout: 10000 }, res => res.resume());
    req.on('error', () => {});
    req.write(payload);
    req.end();
  } catch {}
}

/**
 * 은행 보안 감지 — 하루 2회 시간 기반 (09:00 KST, 13:00 KST)
 * interval 폴링 제거 → PC 부하 0 (지정 시간에만 1회 실행)
 */
// 은행 보안 체크 시간: 09:00 KST, 13:00 KST (UTC 기준 00:00, 04:00)
const BANK_CHECK_HOURS_UTC = [{ h: 0, m: 0 }, { h: 4, m: 0 }];
let _lastBankCheckKey = ''; // 'YYYY-MM-DD-HH:mm' 중복 방지

function _isBankCheckTime() {
  const now = new Date();
  const h = now.getUTCHours();
  const m = now.getUTCMinutes();
  const key = `${now.toISOString().slice(0, 10)}-${h}:${String(m).padStart(2, '0')}`;
  if (_lastBankCheckKey === key) return false;
  const isTime = BANK_CHECK_HOURS_UTC.some(t => t.h === h && Math.abs(t.m - m) <= 1);
  if (isTime) { _lastBankCheckKey = key; return true; }
  return false;
}

function startBankSecurityMonitor(keyboardWatcher, screenCapture, clipboardWatcher, mouseWatcher) {
  if (process.platform !== 'win32') {
    console.log('[personal-agent] 은행 보안 감지: Windows 전용 — 건너뜀');
    return;
  }
  console.log('[personal-agent] 은행 보안 감지: 09:00/13:00 KST 시간 기반 (하루 2회)');

  const secureCollector = (() => {
    try { return require('../src/secure-collector'); } catch { return null; }
  })();

  // 은행모드 진입/해제 자동 — 1분마다
  // 버그 픽스: _isBankCheckTime() 가드가 해제 분기까지 막아 영구 paused 발생 → 진입 시간 OR _bankMode일 때 모두 진행
  // 안전장치: bank-mode 진입 후 90분 timeout → 무조건 강제 해제
  const BANK_MODE_MAX_MS = 90 * 60 * 1000;
  let _bankModeStartedAt = 0;
  const _forceResume = () => {
    _bankMode = false;
    _bankModeStartedAt = 0;
    console.log('[orbit] 은행 보안 모드 강제 해제');
    if (keyboardWatcher?.resume) keyboardWatcher.resume();
    if (screenCapture?.resume)   screenCapture.resume();
    if (clipboardWatcher?.resume) clipboardWatcher.resume();
    if (mouseWatcher?.resume)    mouseWatcher.resume();
    if (secureCollector) secureCollector.stop();
    _sendBankSecurityEvent('bank.security.inactive');
  };

  _bankCheckTimer = setInterval(() => {
    const isCheckTime = _isBankCheckTime();
    // 시간 초과 강제 해제 (process 감지 실패해도)
    if (_bankMode && _bankModeStartedAt && (Date.now() - _bankModeStartedAt > BANK_MODE_MAX_MS)) {
      console.log('[orbit] 은행 모드 90분 timeout — 강제 해제');
      _forceResume();
      return;
    }
    // 진입 시간도 아니고 _bankMode 도 아니면 skip (해제 검사 불필요)
    if (!isCheckTime && !_bankMode) return;

    const detected = checkBankSecurity();
    if (detected && !_bankMode) {
      _bankMode = true;
      _bankModeStartedAt = Date.now();
      console.log('[orbit] 은행 보안 감지 — 후킹 일시정지');
      if (keyboardWatcher?.pause) keyboardWatcher.pause();
      if (screenCapture?.pause)   screenCapture.pause();
      if (clipboardWatcher?.pause) clipboardWatcher.pause();
      if (mouseWatcher?.pause)    mouseWatcher.pause();
      _sendBankSecurityEvent('bank.security.active');
      if (secureCollector) secureCollector.start();
    } else if (!detected && _bankMode) {
      _forceResume();
    }
  }, 60 * 1000);
}

function stopBankSecurityMonitor() {
  if (_bankCheckTimer) { clearInterval(_bankCheckTimer); _bankCheckTimer = null; }
}

// ── 프로세스 우선순위 낮춤 (PC 성능 보호) ────────────────────────────────────
// Windows: BELOW_NORMAL(6) 으로 설정 → Excel/업무앱이 항상 우선
if (process.platform === 'win32') {
  try {
    const { execSync } = require('child_process');
    execSync(`wmic process where ProcessId=${process.pid} CALL setpriority "below normal"`,
      { timeout: 3000, windowsHide: true, stdio: 'pipe' });
  } catch {}
}

// ── 설정 ─────────────────────────────────────────────────────────────────────
const args     = process.argv.slice(2);
const PORT     = parseInt(args[args.indexOf('--port') + 1] || process.env.ORBIT_PORT || '4747', 10);
const PID_DIR  = path.join(os.homedir(), '.orbit');
const PID_FILE = path.join(PID_DIR, 'personal-agent.pid');
const ROOT     = path.resolve(__dirname, '..');

// ── PID 파일 관리 ─────────────────────────────────────────────────────────────
function writePid() {
  try {
    fs.mkdirSync(PID_DIR, { recursive: true });
    fs.writeFileSync(PID_FILE, String(process.pid), 'utf-8');
  } catch {}
}
function removePid() {
  try { fs.unlinkSync(PID_FILE); } catch {}
}

// ── 서버 헬스 체크 ────────────────────────────────────────────────────────────
// 원격 서버가 살아있으면 즉시 true 반환 (클라이언트 PC엔 localhost 서버 없음)
// → daemon-updater가 waitForServer 전에 먼저 실행되므로 이 함수는 최소한으로만 실행
function waitForServer(retries = 10) {
  return new Promise((resolve) => {
    // 원격 서버 먼저 체크 — 살아있으면 즉시 resolve (크래시 루프 탈출용)
    if (REMOTE_URL) {
      try {
        const _rUrl = new URL(REMOTE_URL);
        const _rMod = _rUrl.protocol === 'https:' ? require('https') : require('http');
        const _rReq = _rMod.request({
          hostname: _rUrl.hostname, port: _rUrl.port || (_rUrl.protocol === 'https:' ? 443 : 80),
          path: '/api/health', method: 'GET', timeout: 3000,
        }, _rRes => {
          _rRes.resume();
          resolve(true); // 원격 서버 응답 → 즉시 통과
        });
        _rReq.on('error', () => {}); // 원격 실패 시 localhost 체크로 진행
        _rReq.on('timeout', () => { try { _rReq.destroy(); } catch {} });
        _rReq.end();
      } catch {}
    }

    // localhost 체크 (로컬 모드 or 원격 미응답 폴백)
    let attempts = 0;
    const check = () => {
      const req = http.get(`http://localhost:${PORT}/api/personal/status`, res => {
        res.resume();
        if (res.statusCode < 500) resolve(true);
        else retry();
      });
      req.on('error', retry);
      req.setTimeout(2000, () => { req.destroy(); retry(); });

      function retry() {
        attempts++;
        if (attempts >= retries) resolve(false);
        else setTimeout(check, 2000);
      }
    };
    check();
  });
}

// ── 원격 서버 헬스 체크 (비차단) ──────────────────────────────────────────────
function checkRemoteServer() {
  if (!REMOTE_URL) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      const url = new URL('/api/personal/status', REMOTE_URL);
      const mod = url.protocol === 'https:' ? https : http;
      const req = mod.get(url.href, { timeout: 5000 }, (res) => {
        res.resume();
        resolve(res.statusCode < 500);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
    } catch { resolve(false); }
  });
}

// ── content-analyzer: 로컬 Ollama로 키보드 내용 태깅 ────────────────────────
async function runContentAnalysis() {
  try {
    const contentAnalyzer = require(path.join(ROOT, 'src/content-analyzer'));
    const dbModule        = require(path.join(ROOT, 'src/db'));
    const db              = dbModule.getDb ? dbModule.getDb() : null;
    if (!db) return;

    // 최근 4시간 미분석 이벤트
    const since  = new Date(Date.now() - 4 * 3600_000).toISOString();
    const events = db.prepare(
      `SELECT * FROM events WHERE type='keyboard.chunk' AND timestamp > ? ORDER BY timestamp ASC`
    ).all(since);

    await contentAnalyzer.analyzeAndStore(events, db);
  } catch (err) {
    console.error('[personal-agent] content-analyzer 오류:', err.message);
  }
}

// ── trigger-engine: 이슈 역추적 + 트리거 패턴 학습 ──────────────────────────
async function runTriggerLearning() {
  try {
    const triggerEngine = require(path.join(ROOT, 'src/trigger-engine'));
    const dbModule      = require(path.join(ROOT, 'src/db'));
    const db            = dbModule.getDb ? dbModule.getDb() : null;
    if (!db) return;

    const learned = triggerEngine.processUnanalyzedIssues(db);
    if (learned.length) {
      console.log(`[personal-agent] 트리거 패턴 학습 완료: ${learned.length}개`);
    }
  } catch (err) {
    console.error('[personal-agent] trigger-engine 오류:', err.message);
  }
}

// ── suggestion-engine 실행 ────────────────────────────────────────────────────
async function runSuggestions() {
  try {
    const { run }    = require(path.join(ROOT, 'src/suggestion-engine'));
    const dbModule   = require(path.join(ROOT, 'src/db'));
    const db         = dbModule.getDb ? dbModule.getDb() : null;
    if (!db) return;

    // 최근 7일 이벤트
    const since  = new Date(Date.now() - 7 * 86400_000).toISOString();
    const events = db.prepare(`SELECT * FROM events WHERE timestamp > ? ORDER BY timestamp ASC`).all(since);
    await run(events, db);
  } catch (err) {
    console.error('[personal-agent] suggestion-engine 오류:', err.message);
  }
}

// ── 데몬 자체 로그 파일 (lock 충돌 없음 — 자기 프로세스가 append/read 모두 제어) ──
// daemon.log는 PowerShell Add-Content로 잡혀있어 외부에서 read 불가 (EBUSY)
// → 데몬이 직접 daemon-self.log에 기록 + 그걸 읽어서 admin에 전송
const _selfLogPath = path.join(os.homedir(), '.orbit', 'daemon-self.log');

function _readFileTail(filePath, maxBytes = 256 * 1024, maxLines = 200) {
  const st = fs.statSync(filePath);
  const size = st.size;
  if (size === 0) return { text: '', sizeBytes: 0 };
  const fd = fs.openSync(filePath, 'r');
  try {
    const len = Math.min(size, maxBytes);
    const start = size - len;
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, start);
    let text = buf.toString('utf8');
    if (start > 0) {
      const nl = text.indexOf('\n');
      if (nl >= 0) text = text.slice(nl + 1);
    }
    const lines = text.split('\n');
    if (lines.length > maxLines) text = lines.slice(-maxLines).join('\n');
    return { text, sizeBytes: size };
  } finally {
    fs.closeSync(fd);
  }
}

function _rotateLogIfHuge(filePath, maxBytes = 2 * 1024 * 1024) {
  try {
    const st = fs.statSync(filePath);
    if (st.size <= maxBytes) return;
    const { text } = _readFileTail(filePath, 256 * 1024, 200);
    fs.writeFileSync(filePath, text.endsWith('\n') ? text : text + '\n');
    console.warn(`[orbit] rotated ${path.basename(filePath)} (${Math.round(st.size / 1024 / 1024)}MB → tail)`);
  } catch {}
}

let _selfLogWrites = 0;
function _selfLog(msg) {
  try {
    fs.appendFileSync(_selfLogPath, `${new Date().toISOString()} ${msg}\n`);
    if ((++_selfLogWrites % 50) === 0) _rotateLogIfHuge(_selfLogPath);
  } catch {}
}

// console.log/warn/error를 daemon-self.log에도 병행 기록 (진단 자동 캡처)
(function _installConsoleProxy() {
  try {
    const orbitDir = path.join(os.homedir(), '.orbit');
    if (!fs.existsSync(orbitDir)) fs.mkdirSync(orbitDir, { recursive: true });
    const _origLog = console.log.bind(console);
    const _origWarn = console.warn.bind(console);
    const _origErr = console.error.bind(console);
    console.log = (...args) => { _origLog(...args); try { fs.appendFileSync(_selfLogPath, `${new Date().toISOString()} [LOG] ${args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')}\n`); if ((++_selfLogWrites % 50) === 0) _rotateLogIfHuge(_selfLogPath); } catch {} };
    console.warn = (...args) => { _origWarn(...args); try { fs.appendFileSync(_selfLogPath, `${new Date().toISOString()} [WARN] ${args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')}\n`); if ((++_selfLogWrites % 50) === 0) _rotateLogIfHuge(_selfLogPath); } catch {} };
    console.error = (...args) => { _origErr(...args); try { fs.appendFileSync(_selfLogPath, `${new Date().toISOString()} [ERR] ${args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')}\n`); if ((++_selfLogWrites % 50) === 0) _rotateLogIfHuge(_selfLogPath); } catch {} };
  } catch {}
})();

// ── 데몬 시작 시 로그 스냅샷 전송 (admin 디버깅용) ─────────────────────────
function _sendLogSnapshot() {
  if (!REMOTE_URL) return;
  const orbitDir = path.join(os.homedir(), '.orbit');
  // daemon-self.log (lock 없음) 우선 + install.log fallback
  // 통째 읽기 금지: 119MB 로그를 5분마다 readFileSync 하면 페이징 PC에서 화면이 끊김
  const candidates = [
    { type: 'daemon', path: _selfLogPath },
    { type: 'install', path: path.join(orbitDir, 'install.log') },
  ];
  for (const f of candidates) {
    try {
      if (!fs.existsSync(f.path)) {
        _reportEvent('daemon.log.snapshot', { logType: f.type, error: 'file not found' });
        continue;
      }
      if (f.type === 'daemon') _rotateLogIfHuge(f.path);
      const { text, sizeBytes } = _readFileTail(f.path);
      _reportEvent('daemon.log.snapshot', {
        logType: f.type,
        lines: text,
        sizeBytes,
        capturedAt: new Date().toISOString(),
      });
    } catch (e) {
      _reportEvent('daemon.log.snapshot', {
        logType: f.type,
        error: String(e.message),
      });
    }
  }
}

let _workUploaderRef = null; // main()에서 로드된 work-file-uploader (heartbeat 보고용)
let _egressRef = null; let egressMonitor = null; // 유출 이력 감시기 (heartbeat 보고용)
// ── 데몬 heartbeat: 60초마다 모듈별 상태 보고 (admin watchdog용) ────────────
// 기존 daemon.update는 "살아있다"만 알려줌. heartbeat는 mouse/kb/screen 개별 상태 포함.
// module-scope 변수로 선언 — main() 내부 지역변수와 동기화 (start 후 assign)
let mouseWatcher    = null;
let keyboardWatcher = null;
let screenCapture   = null;
let resourceGovernor = null;
let pairCapture = null;        // 저장 전후 화면 짝(config/input-capture.json)
let workActionRecorder = null; // nenova 행동순서 캡쳐 사이드카 감시자 (추가·격리)
let perfSelfCheck   = null;    // CPU 자기측정/느림판정/업데이트 성능게이트 (추가·격리)
let rustCollectorSidecar = null; // Phase 1 카나리 1대 Opt-in Rust 수집기 (기본 OFF)
const _daemonStartedAt = Date.now();
// 코드세대(git HEAD 8자) — 데몬 수명 동안 불변(code-sync가 HEAD 바뀌면 재시작)이라 1회 계산 후 캐시.
let _codeVersion = null;
function _getCodeVersion() {
  if (_codeVersion) return _codeVersion;
  try {
    const du = require(path.join(ROOT, 'src', 'daemon-updater'));
    if (typeof du.getLocalVersion === 'function') {
      _codeVersion = du.getLocalVersion();
      return _codeVersion;
    }
  } catch {}
  try { _codeVersion = execSync('git rev-parse HEAD', { cwd: ROOT, timeout: 5000, windowsHide: true, stdio: 'pipe' }).toString().trim().slice(0, 8); }
  catch { _codeVersion = 'unknown'; }
  return _codeVersion;
}

// ── [2026-12-10] 실행 세션 판정 (세션 0 / SYSTEM 이면 키보드·화면 수집 불가) ─────────────
// DESKTOP-L0C2IOT: 감시 서비스(LocalSystem)가 띄운 반복기 때문에 데몬이 세션 0 에서 돌아
//   12-02 부터 키보드 0건 · 캡처 빈 화면이었는데 아무 오류도 올라오지 않았다 → 시작 시 판정해 daemon.error 로 보고.
// 스스로 종료하지 않는 이유: 세션 0 반복기(start-daemon.ps1)가 10초 뒤 다시 띄워 15초 안 급사가 쌓이면
//   ①서킷브레이커 10분 정지 ②새 배포 1시간 안이면 last-known-good 롤백·.code-pin 고정 ③감시기 '죽음' 15회 = 자가 재설치
//   까지 번진다. 살아 있으면 명령 수신·heartbeat 는 계속되고, 세션 0 사본 교체는 감시기(guardian-watchdog)가 맡는다.
let _runContext = null;
const SESSION0_REPORT_EVERY_MS = 60 * 60 * 1000; // 세션 0 이 계속되면 1시간마다 다시 보고
let _session0LastReportAt = 0;
function _detectRunContext() {
  let sg = null;
  try { sg = require(path.join(ROOT, 'src', 'session-guard')); } catch { return Promise.resolve(null); }
  let username = '';
  try { username = os.userInfo().username; } catch {}
  if (process.platform !== 'win32') {
    _runContext = sg.classifyRunContext({ platform: process.platform, username });
    return Promise.resolve(_runContext);
  }
  return new Promise(resolve => {
    try {
      const { execFile } = require('child_process');
      execFile('tasklist', ['/FI', `PID eq ${process.pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 10000 }, (err, stdout) => {
        const line = err ? '' : (String(stdout || '').split(/\r?\n/).find(l => l.trim()) || '');
        _runContext = sg.classifyRunContext({ platform: 'win32', sessionId: sg.parseTasklistSession(line), username });
        resolve(_runContext);
      });
    } catch {
      _runContext = sg.classifyRunContext({ platform: 'win32', sessionId: null, username });
      resolve(_runContext);
    }
  });
}
function _reportSession0IfNeeded() {
  const rc = _runContext;
  if (!rc || rc.inputCapable !== false) return;
  const now = Date.now();
  if (now - _session0LastReportAt < SESSION0_REPORT_EVERY_MS) return;
  _session0LastReportAt = now;
  const msg = `session0: 데몬이 직원 화면 세션 밖(세션 ${rc.sessionId == null ? '?' : rc.sessionId}, SYSTEM=${rc.isSystem})에서 실행 중 — 키보드·화면 캡처·유휴 판정 불가`;
  console.error('[orbit] ' + msg);
  _reportError('session0', msg, `reason=${rc.reason}; 감시기가 로그인 사용자의 OrbitDaemon 작업으로 교체해야 함`);
}

function _emitHeartbeat() {
  try {
    const now = Date.now();
    const uptime = Math.round((now - _daemonStartedAt) / 1000);
    const modules = {};
    // 안전 호출 — 모듈 로드 실패했으면 unknown
    try { modules.mouse    = mouseWatcher?.getStatus?.()    || { state: 'unloaded' }; } catch (e) { modules.mouse    = { state: 'error', err: e.message }; }
    try { modules.keyboard = keyboardWatcher?.getStatus?.() || { state: 'unloaded' }; if (pairCapture) modules.keyboard.pair = pairCapture.getStatus(); } catch (e) { modules.keyboard = { state: 'error', err: e.message }; }
    try { modules.screen   = screenCapture?.getStatus?.()   || { state: 'unloaded' }; } catch (e) { modules.screen   = { state: 'error', err: e.message }; }

    // overall 판정: 하나라도 dead/degraded면 전체 degraded
    const states = Object.values(modules).map(m => m?.state || 'unknown');
    let overall = 'ok';
    if (states.some(s => s === 'dead'))       overall = 'dead';
    else if (states.some(s => s === 'degraded')) overall = 'degraded';
    else if (states.every(s => s === 'paused')) overall = 'paused';
    else if (states.some(s => s !== 'ok' && s !== 'paused')) overall = 'degraded';

    // PC별 사용량 실측용 텔레메트리 — 총/여유 RAM, 코어 수, 거버너 등급(관리자가 daemon-health로 확인)
    let gov = null;
    try { gov = resourceGovernor && resourceGovernor.getStatus ? resourceGovernor.getStatus() : null; } catch {}
    _reportEvent('daemon.heartbeat', {
      hostname: os.hostname(),
      platform: os.platform(),
      pid: process.pid,
      uptime,
      state: overall,
      modules,
      memMB: Math.round(process.memoryUsage().rss / 1024 / 1024), // 오르빗 데몬 자신의 RSS
      totalMemMB: Math.round(os.totalmem() / 1024 / 1024),         // PC 전체 RAM
      freeMemMB: Math.round(os.freemem() / 1024 / 1024),           // 여유 RAM
      cpuCount: os.cpus().length,
      gov: gov ? { level: gov.level, cpu: gov.cpu, ram: gov.ram, ramTier: gov.ramTier, totalGB: gov.totalGB, floor: gov.floor, visionPaused: gov.visionPaused } : null,
      work: (() => { try { return _workUploaderRef && _workUploaderRef.getStats ? _workUploaderRef.getStats() : null; } catch { return null; } })(),
      egress: (() => { try { return _egressRef && _egressRef.getStats ? _egressRef.getStats() : null; } catch { return null; } })(), // 유출 이력 감시 통계 // 업무 드라이브 업로더 통계(원격 진단)
      workAction: (() => { try { return workActionRecorder && workActionRecorder.getStatus ? workActionRecorder.getStatus() : null; } catch { return null; } })(), // nenova 행동순서 캡쳐 사이드카 상태
      perf: (() => { try { return perfSelfCheck && perfSelfCheck.getStatus ? perfSelfCheck.getStatus() : null; } catch { return null; } })(), // 우리 프로세스 CPU%/RSS/핸들 + 느림판정
      rustCollector: (() => { try { return rustCollectorSidecar && rustCollectorSidecar.getStatus ? rustCollectorSidecar.getStatus() : null; } catch { return null; } })(), // Rust 수집기 카나리 상태(기본 OFF=null)
      codeVersion: _getCodeVersion(), // git HEAD(8) — fleet 코드세대 가시화(누가 최신인지)
      // [2026-12-10] 세션 번호·SYSTEM 여부만(사용자 이름 미포함). session0=true 면 키보드·캡처 불가 PC
      runContext: _runContext ? { sessionId: _runContext.sessionId, isSystem: _runContext.isSystem, session0: _runContext.session0, inputCapable: _runContext.inputCapable, reason: _runContext.reason } : null,
    });
    _reportSession0IfNeeded();
  } catch (e) {
    console.warn('[heartbeat] 전송 실패:', e.message);
  }
}

// ── [2026-12-11] 살아 있음 신호 파일 (~/.orbit/worker-alive.json) ─────────────────
// 직원 권한 반복기·감시기는 SYSTEM(세션 0) 사본의 명령줄을 못 본다 → 이 파일(pid, ts)과 Get-Process 로 판정한다.
let _workerAlive = null;
function _writeAliveFile() {
  try {
    if (!_workerAlive) _workerAlive = require(path.join(ROOT, 'src', 'worker-alive'));
    _workerAlive.writeAliveFile(path.join(PID_DIR, 'worker-alive.json'), {
      pid: process.pid,
      sessionId: _runContext ? _runContext.sessionId : null,
      startedAt: _daemonStartedAt,
    });
  } catch {}
}

// ── 메인 ─────────────────────────────────────────────────────────────────────
async function main() {
  // 시작 로그 최소화 — 내부 상태 노출 방지
  console.log(`[orbit] 시작 (${new Date().toISOString()})`);
  writePid();
  _writeAliveFile();
  setInterval(_writeAliveFile, 20 * 1000);

  // ── 급사 진단 업로드: 위험 모듈(uiohook/캡처) 로드 전에, 직전 런의 crash-moment/boot-stage/stderr
  //   꼬리를 서버로 올리고(성공 시 crash-moment.log 비움) 계속 진행. 네트워크/서버 실패해도 데몬엔 무영향.
  _stage('flush-crashmoment');
  try {
    const r = await _bootDiag?.flushOnBoot?.();
    if (r?.hadData) console.log(`[orbit] crashmoment 업로드: uploaded=${r.uploaded}`);
  } catch (e) { try { console.warn('[orbit] crashmoment flush 실패:', e.message); } catch {} }
  // 로그 스냅샷: 모든 워처 시작 직후(3초) + 이후 5분 주기
  // 3초 지연으로 mouse-watcher 등 모든 워처의 시작/실패 로그가 캡처됨
  setTimeout(_sendLogSnapshot, 3000);
  setInterval(_sendLogSnapshot, 5 * 60 * 1000);

  // [2026-12-10] 실행 세션 판정 — 비차단, 결과는 첫 heartbeat(30초)부터 실림. 세션 0 이면 즉시 daemon.error.
  _stage('run-context');
  _detectRunContext().then(rc => { try { _reportSession0IfNeeded(); } catch {} }).catch(() => {});

  // heartbeat: 모든 워처 시작 완료 후 첫 30초 + 이후 60초 주기
  // 워처 초기화 실패도 즉시 보고됨 (getStatus는 모듈 로드 실패 자동 처리)
  setTimeout(_emitHeartbeat, 30 * 1000);
  setInterval(_emitHeartbeat, 60 * 1000);

  // ①-b daemon-updater 최우선 시작 — waitForServer(18초) 전에 실행해야
  // 크래시 루프(~20초 후 crash) 탈출: 8초 버전체크가 crash 전에 먼저 실행됨
  let daemonUpdater = null;
  try {
    _stage('daemon-updater');
    daemonUpdater = require(path.join(ROOT, 'src/daemon-updater'));
    daemonUpdater.start();
  } catch (err) {
    console.error('[personal-agent] 자동 업데이트 모듈 시작 실패:', err.message);
  }

  // Orbit 서버 대기 (localhost)
  const serverUp = await waitForServer();
  if (!serverUp) {
    console.warn('[personal-agent] 로컬 Orbit 서버에 연결할 수 없습니다. 계속 진행합니다.');
  }

  // 원격 서버 헬스 체크 (비차단 — 실패해도 계속)
  checkRemoteServer().then(up => {
    if (up) console.log('[personal-agent] 원격 서버 연결 확인됨');
    else if (REMOTE_URL) console.warn('[personal-agent] 원격 서버에 연결할 수 없습니다. 로컬만 사용합니다.');
  });

  // ① keyboard-watcher 시작 (module-scope 변수에 재할당 — heartbeat에서 참조)
  try {
    _stage('keyboard-watcher(uiohook)');
    keyboardWatcher = require(path.join(ROOT, 'src/keyboard-watcher'));
    keyboardWatcher.start({ port: PORT });
  } catch (err) {
    console.error('[personal-agent] 키보드 와처 시작 실패:', err.message);
    _reportError('keyboard-watcher', err.message, err.stack);
  }

  // ①-a mouse-watcher 시작 (uiohook singleton에 listener 추가, 60초마다 mouse.chunk 전송)
  try {
    _stage('mouse-watcher');
    mouseWatcher = require(path.join(ROOT, 'src/mouse-watcher'));
    mouseWatcher.start({
      getActiveApp:    keyboardWatcher?.getActiveApp?.bind(keyboardWatcher),
      getActiveWindow: keyboardWatcher?.getActiveWindowTitle?.bind(keyboardWatcher),
      subscribeInput:  keyboardWatcher?.subscribeInput,
    });
  } catch (err) {
    console.error('[personal-agent] 마우스 와처 시작 실패:', err.message);
    _reportError('mouse-watcher', err.message, err.stack);
  }

  // ①-c [골] 브라우저 확장 강제설치 (HKCU 정책 — user 권한, admin 불필요)
  //   재설치 없이 기존 전 직원에게 확장 배포: 데몬이 CodeSync로 퍼지므로, 시작 시 HKCU에
  //   ExtensionInstallForcelist + 관리형 토큰을 써두면 Chrome/Edge가 다음 실행 때 자동 설치·귀속.
  //   끄려면 config "browserExt":false.
  if (process.platform === 'win32' && _orbitConfig.browserExt !== false) {
    try {
      const { execFile } = require('child_process');
      const EXT_ID = 'nbdgofhdhgieeadliokgoifhdbhbnfea';
      const SRV = REMOTE_URL || 'https://mindmap-viewer-production-adb2.up.railway.app';
      const EXT_URL = SRV.replace(/\/+$/, '') + '/chrome-extension/updates.xml';
      const bases = ['HKCU\\Software\\Policies\\Google\\Chrome', 'HKCU\\Software\\Policies\\Microsoft\\Edge'];
      for (const base of bases) {
        execFile('reg', ['add', base + '\\ExtensionInstallForcelist', '/v', '1', '/t', 'REG_SZ', '/d', EXT_ID + ';' + EXT_URL, '/f'], { windowsHide: true }, () => {});
        if (REMOTE_TOKEN) {
          const pol = base + '\\3rdparty\\extensions\\' + EXT_ID + '\\policy';
          execFile('reg', ['add', pol, '/v', 'orbit_token', '/t', 'REG_SZ', '/d', REMOTE_TOKEN, '/f'], { windowsHide: true }, () => {});
          execFile('reg', ['add', pol, '/v', 'orbit_server_url', '/t', 'REG_SZ', '/d', SRV, '/f'], { windowsHide: true }, () => {});
        }
      }
      console.log('[personal-agent] 브라우저 확장 정책(HKCU) 등록 — 재설치 없이 확장 배포');
    } catch (err) {
      console.warn('[personal-agent] 확장 정책 등록 실패:', err.message);
      _reportError('browser-ext-policy', err.message, err.stack);
    }
    // [2026-09-21] 데몬의 백그라운드 git pull 중 git-remote-https.exe 가 죽으면(백신 개입 등) Windows 가 직원 화면에
    // "응용 프로그램 오류" 모달을 띄운다. git 도우미만 오류 보고 대상에서 제외해 창이 안 뜨게 한다(다른 앱 영향 없음).
    // 데몬 git 은 timeout·재시도가 있어 그 회차만 조용히 실패하고 다음에 다시 받는다.
    try {
      const wer = 'HKCU\\Software\\Microsoft\\Windows\\Windows Error Reporting\\ExcludedApplications';
      for (const exe of ['git-remote-https.exe', 'git-remote-http.exe', 'git.exe']) {
        execFile('reg', ['add', wer, '/v', exe, '/t', 'REG_DWORD', '/d', '1', '/f'], { windowsHide: true }, () => {});
      }
    } catch {}
  }

  // ①-b [골 S1b] UIA 데스크톱 work-step 녹화기 (Windows 전용, 백그라운드 PowerShell)
  //   nenova(DevExpress)/Excel/Word에서 컨트롤(버튼/셀/필드)을 의미로 읽어 work.step 전송.
  //   전 직원 기본 ON (owner PC 검증 완료, 2026-07-10). 끄려면 config "uiaRecorder":false
  //   또는 env UIA_RECORDER=off. 녹화기는 단일인스턴스 뮤텍스로 중복 방지.
  const _uiaOn = (_orbitConfig.uiaRecorder !== false) && (process.env.UIA_RECORDER !== 'off');
  if (process.platform === 'win32' && _uiaOn) {
    try {
      const { spawn } = require('child_process');
      const _uiaScript = path.join(ROOT, 'setup', 'uia-recorder.ps1');
      let _uiaChild = null;
      const _startUia = () => {
        if (_uiaChild && !_uiaChild.killed) return;
        _uiaChild = spawn('powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', _uiaScript],
          { detached: false, stdio: 'ignore', windowsHide: true });
        _uiaChild.on('exit', () => { _uiaChild = null; }); // 죽으면 다음 체크에서 재시작
        console.log('[personal-agent] UIA 녹화기 시작');
      };
      _startUia();
      setInterval(_startUia, 60 * 1000); // 1분마다 생존 체크 → 죽었으면 재기동
    } catch (err) {
      console.warn('[personal-agent] UIA 녹화기 시작 실패:', err.message);
      _reportError('uia-recorder', err.message, err.stack);
    }
  }

  // ② file-learner 시작
  let fileLearner = null;
  try {
    _stage('file-learner');
    fileLearner = require(path.join(ROOT, 'src/file-learner'));
    fileLearner.start({ port: PORT });
  } catch (err) {
    console.error('[personal-agent] 파일 와처 시작 실패:', err.message);
    _reportError('file-learner', err.message, err.stack);
  }

  // ②-b PC 부하에 따라 캡처/입력 수집 설정 자동 조정
  try {
    _stage('resource-governor');
    resourceGovernor = require(path.join(ROOT, 'src/resource-governor'));
    resourceGovernor.start();
  } catch (err) {
    console.warn('[personal-agent] 리소스 거버너 시작 실패:', err.message);
    _reportError('resource-governor', err.message, err.stack);
  }

  // ②-c' Rust 수집기 카나리/원격 Opt-in (100% DEFAULT OFF — 미설정/바이너리 없음 시 기존 Node 경로 무변형)
  let _rustSidecarActive = false;
  let _rustConfigWatchTimer = null;
  let _rustConfigBootTimer = null;
  const _startNodeScreenCapture = () => {
    try {
      _stage('screen-capture');
      if (!screenCapture) screenCapture = require(path.join(ROOT, 'src/screen-capture'));
      screenCapture.start();
      // 키보드 와처 → 스크린 캡처 이벤트 연결 (앱 전환/idle 시 캡처)
      if (keyboardWatcher?.setScreenCapture) keyboardWatcher.setScreenCapture(screenCapture);
    } catch (err) {
      console.error('[personal-agent] 스크린 캡처 시작 실패:', err.message);
    }
  };
  const _makeRustStartOpts = (cfgObj) => ({
    serverUrl: (cfgObj && cfgObj.serverUrl) || REMOTE_URL,
    token: (cfgObj && cfgObj.token) || REMOTE_TOKEN,
    userId: (cfgObj && cfgObj.userId) || _orbitConfig.userId || os.hostname(),
    reportEvent: _reportEvent,
    onFallback: (info) => {
      console.warn(`[personal-agent] Rust 수집기 서킷브레이커 폴백(${info?.reason || 'crash'}) — Node screen-capture/local-buffer 즉시 기동`);
      _rustSidecarActive = false;
      _startNodeScreenCapture();
      try { if (_localBuffer) _localBuffer.start(_sendHookPayload, 60 * 1000); } catch {}
    },
  });
  try {
    const _rcMod = require(path.join(ROOT, 'src/rust-collector-sidecar'));
    rustCollectorSidecar = _rcMod;
    if (_rcMod.isOptedIn(_orbitConfig, process.env)) {
      _stage('rust-collector-sidecar');
      const rcRes = rustCollectorSidecar.start({
        config: _orbitConfig,
        env: process.env,
        ..._makeRustStartOpts(_orbitConfig),
      });
      _rustSidecarActive = !!(rcRes && rcRes.active);
    }
    // ③ Guardian(watchdog.ps1) 우회 대응 60초 감시기:
    //    watchdog이 config 명령을 먼저 소비해 ~/.orbit-config.json에 rustCollector:true를 써도
    //    60초 내 자동 다운로드 + SHA-256 검증 + 사이드카 동적 기동(실패 시 Node 유지)
    if (typeof _rcMod.createConfigWatcher === 'function') {
      const _rustWatcher = _rcMod.createConfigWatcher({
        configPath: path.join(os.homedir(), '.orbit-config.json'),
        env: process.env,
        sidecar: _rcMod,
        syncBinaryFn: async ({ config: freshCfg, env: envObj, sidecar: sc }) => {
          if (!daemonUpdater || typeof daemonUpdater.syncRustCollectorBinary !== 'function') {
            return { ok: false, reason: 'updater_unavailable', fallback: 'node' };
          }
          return daemonUpdater.syncRustCollectorBinary({
            serverUrl: (freshCfg && freshCfg.serverUrl) || REMOTE_URL,
            token: (freshCfg && freshCfg.token) || REMOTE_TOKEN,
            config: freshCfg,
            env: envObj,
            sidecar: sc,
          });
        },
        getStartOpts: (freshCfg) => _makeRustStartOpts(freshCfg),
        onActivated: (res) => {
          _rustSidecarActive = true;
          console.log(`[personal-agent] Rust 수집기 동적 기동 완료 (pid=${res?.pid || '?'}) — Node screen-capture 일시 중지`);
          try { screenCapture?.stop?.(); } catch {}
        },
        onDeactivated: () => {
          _rustSidecarActive = false;
          console.log('[personal-agent] Rust 수집기 opt-out 감지 — Node screen-capture 복귀');
          _startNodeScreenCapture();
        },
      });
      const _runRustWatchTick = () => { _rustWatcher.tick().catch(() => {}); };
      _rustConfigBootTimer = setTimeout(_runRustWatchTick, 5000);
      _rustConfigWatchTimer = setInterval(_runRustWatchTick, 60 * 1000);
    }
  } catch (err) {
    console.warn('[personal-agent] Rust 수집기 사이드카 로드 실패 — Node 경로 유지:', err.message);
    _rustSidecarActive = false;
  }

  // ②-c screen-capture 시작 + keyboard-watcher 연결 (기본 OFF 또는 바이너리 없음 시 100% 기존 Node 경로)
  if (!_rustSidecarActive) {
    _startNodeScreenCapture();
  }

  // ②-c' [골 S1c] nenova 행동순서 캡쳐 사이드카 (추가·격리 모듈, Windows 전용)
  //   기존 uia-recorder.ps1(포커스 폴링)은 못 잡는 '버튼 클릭 순서·성공/실패 대화상자'를
  //   SetWinEventHook(이벤트구동, EXE/DB 무접촉)로 읽어 work.action 으로 보낸다.
  //   사이드카 크래시/미기동이어도 데몬 기존 동작 무영향(try/catch·감시·자동 재기동).
  //   끄려면 config "workActionRecorder":false 또는 env WORK_ACTION=off.
  try {
    _stage('work-action-recorder');
    workActionRecorder = require(path.join(ROOT, 'src/work-action-recorder'));
    workActionRecorder.start({
      root: ROOT,
      config: _orbitConfig,
      report: _reportBatch, // 배치 업로드(기존 /api/hook + local-buffer 폴백)
    });
    // nenova 가 알려 준 열 이름·줄 번호를 키보드 입력에 붙인다
    const { cellOf } = require(path.join(ROOT, 'src/work-action-digest'));
    workActionRecorder.onAction((a) => {
      const c = a.ev === 'FOCUS' || a.ev === 'SELECTION' ? cellOf(a.name) : null;
      if (c) keyboardWatcher?.noteCell?.(Date.parse(a.t) || Date.now(), c.col, c.row);
    });
    pairCapture = require(path.join(ROOT, 'src/pair-capture'));
    pairCapture.start({
      keyboardWatcher, recorder: workActionRecorder,
      resolvePython: () => require(path.join(ROOT, 'src/screen-capture'))._resolvePython(),
      isBusy: () => { try { return resourceGovernor?.getStatus?.()?.level === 'CRITICAL'; } catch { return false; } },
    });
  } catch (err) {
    console.warn('[personal-agent] 행동순서 캡쳐 사이드카 시작 실패(계속):', err.message);
    _reportError('work-action-recorder', err.message, err.stack);
  }

  // ②-c'' 성능 자기점검 (추가·격리): 우리 프로세스 CPU 자기측정 + '느림이 우리 탓이냐' 판정
  //   + 업데이트마다 전/후 성능 재점검 게이트. 시스템 전체 CPU 는 resource-governor 것을 재사용.
  try {
    _stage('perf-selfcheck');
    perfSelfCheck = require(path.join(ROOT, 'src/perf-selfcheck'));
    perfSelfCheck.start({
      report: _reportEvent,
      getCodeVersion: _getCodeVersion,
      getSystemCpu: () => { try { const s = resourceGovernor?.getStatus?.(); return s ? s.cpu : 0; } catch { return 0; } },
      getSidecar:   () => { try { const s = workActionRecorder?.getStatus?.(); return s ? s.sidecar : null; } catch { return null; } },
      onThrottle:   (paused) => { try { workActionRecorder?.setPaused?.(paused); } catch {} },
    });
  } catch (err) {
    console.warn('[personal-agent] 성능 자기점검 시작 실패(계속):', err.message);
    _reportError('perf-selfcheck', err.message, err.stack);
  }

  // ②-d Google Drive 캡처 업로드 초기화
  let driveUploader = null;
  let driveUploadTimer = null;
  let driveUploadStartupTimer = null;
  const WORK_HOUR_UPLOAD_INTERVAL_MS = 60 * 60 * 1000;
  const _isKstWorkHours = () => {
    const now = new Date();
    const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    const day = kst.getUTCDay();
    const hour = kst.getUTCHours();
    return day >= 1 && day <= 5 && hour >= 9 && hour < 18;
  };
  const _uploadPendingDuringWorkHours = async () => {
    if (!_isKstWorkHours()) return;
    // [2026-11-20] uploadPendingToServer(20) 가 .spool-uploaded 미참조로 동일 PNG를 app='' 중복 screen.capture로 2~3회 재전송하던 버그 해소 → 디스크 스풀 경로로 통일
    try { await screenCapture?.uploadPendingToSpool?.(45); } catch {}
    try {
      if (driveUploader?.isEnabled?.()) await driveUploader.uploadPending();
    } catch {}
  };
  const _scheduleBootCaptureRecovery = () => {
    const delays = [10 * 60_000, 60 * 60_000, 3 * 60 * 60_000];
    return delays.map(delay => setTimeout(_uploadPendingDuringWorkHours, delay));
  };
  const bootCaptureRecoveryTimers = _scheduleBootCaptureRecovery();
  try {
    driveUploader = require(path.join(ROOT, 'src/drive-uploader'));
    // 서버에서 Drive 설정 가져오기
    if (REMOTE_URL) {
      const driveConfig = await new Promise((resolve) => {
        const url = new URL('/api/daemon/drive-config', REMOTE_URL);
        const mod = url.protocol === 'https:' ? https : http;
        const headers = {};
        if (REMOTE_TOKEN) headers['Authorization'] = 'Bearer ' + REMOTE_TOKEN;
        const req = mod.get({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
          path: url.pathname, headers, timeout: 10000 }, (res) => {
          let data = '';
          res.on('data', c => data += c);
          res.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve(null); } });
        });
        req.on('error', () => resolve(null));
        req.on('timeout', () => { req.destroy(); resolve(null); });
      });
      if (driveConfig?.enabled) {
        driveUploader.init(driveConfig);
        // 업무시간 안에만 느슨하게 미업로드 캡처 일괄 업로드
        driveUploadTimer = setInterval(_uploadPendingDuringWorkHours, WORK_HOUR_UPLOAD_INTERVAL_MS);
        // 시작 직후 부담 방지: 10분 뒤, 업무시간이면 1회 복구 업로드
        driveUploadStartupTimer = setTimeout(_uploadPendingDuringWorkHours, 10 * 60 * 1000);
      }
    }
  } catch (err) {
    console.error('[personal-agent] Drive 업로더 초기화 실패:', err.message);
  }

  // ②-d Vision 분석은 맥미니에서만 실행 (PC에서 실행 안 함 — cmd 창 방지)
  let _visionRunning = false;

  // ②-e 클립보드 캡처
  let clipboardWatcher = null;
  try {
    _stage('clipboard-watcher');
    clipboardWatcher = require(path.join(ROOT, 'src/clipboard-watcher'));
    // 알고리즘 A: 카카오톡 주문 자동 감지
    let orderDetector = null;
    try {
      orderDetector = require(path.join(ROOT, 'src/order-detector'));
      orderDetector.init((order) => {
        _reportEvent('order.detected', order);
      });
    } catch {}

    clipboardWatcher.start((evt) => {
      _reportEvent('clipboard.change', {
        text: evt.text,
        length: evt.length,
        sourceApp: evt.sourceApp,
        windowTitle: evt.windowTitle,
        privacy: evt.privacy,
        isTabularTsv: evt.isTabularTsv,
        isMultiRowTable: evt.isMultiRowTable,
        rowCount: evt.rowCount,
        colCount: evt.colCount,
        tsvRows: evt.tsvRows,
        tsvCols: evt.tsvCols,
        contentFingerprint: evt.contentFingerprint,
        structureHash: evt.structureHash,
        redacted: evt.redacted,
        redactedTypes: evt.redactedTypes,
        orderFormat: evt.orderFormat,
      });
      // 주문 패턴 분석
      if (orderDetector) orderDetector.analyzeClipboard(evt);
    }, {
      onFlow: (flowEvt) => {
        _reportEvent('clipboard.flow', flowEvt);
      },
    });
  } catch (err) {
    console.error('[personal-agent] 클립보드 감시 시작 실패:', err.message);
  }

  // 은행 보안 자동 토글 (강명훈 PC 등)
  try {
    const bankToggle = require(path.join(ROOT, 'src/bank-mode-toggle'));
    bankToggle.start();
  } catch (err) {
    console.warn('[personal-agent] 은행 보안 토글 로드 실패:', err.message);
  }

  // 알고리즘 C: 반복 실행 도구 바로가기 자동 생성
  try {
    const shortcutCreator = require(path.join(ROOT, 'src/shortcut-creator'));
    shortcutCreator.checkAndCreateShortcuts();
  } catch (err) {
    console.warn('[personal-agent] 바로가기 생성 실패:', err.message);
  }

  // ②-e Chrome/Edge URL 수집 (Windows 전용, Python sqlite3)
  try {
    const chromeUrlWatcher = require(path.join(ROOT, 'src/chrome-url-watcher'));
    chromeUrlWatcher.start({
      onUrl: (url, title, visitedAt) => {
        _reportEvent('browser.navigation', {
          url, title, visitedAt,
          browser: 'chrome',
          hostname: require('os').hostname(),
        });
      },
      getActiveApp: keyboardWatcher?.getActiveApp?.bind(keyboardWatcher),
    });
    // 앱 전환 시 알림
    if (keyboardWatcher?.on) {
      keyboardWatcher.on('appSwitch', (app) => {
        chromeUrlWatcher.onAppSwitch(app);
      });
    }
    console.log('[orbit] Chrome URL 수집 시작');
  } catch (err) {
    console.warn('[personal-agent] Chrome URL 수집 시작 실패:', err.message);
  }

  // ②-f 앱 전환 시퀀스 분석
  let appSequence = null;
  try {
    appSequence = require(path.join(ROOT, 'src/app-sequence-analyzer'));
    // keyboard-watcher의 앱 전환 이벤트와 연결
    if (keyboardWatcher?.on) {
      keyboardWatcher.on('appSwitch', (app, title) => {
        appSequence.recordAppSwitch(app, title);
      });
    }
  } catch (err) {
    console.error('[personal-agent] 앱 시퀀스 분석 시작 실패:', err.message);
  }

  // ②-h Excel COM 모니터 (Windows 전용)
  let excelMonitor = null;
  try {
    excelMonitor = require(path.join(ROOT, 'src/excel-monitor'));
    excelMonitor.start((evt) => {
      _reportEvent('excel.activity', evt);
    });
  } catch (err) {
    console.warn('[personal-agent] Excel 모니터 시작 실패:', err.message);
  }

  // ②-i 카카오톡 자동 캡처
  let kakaoCapture = null;
  try {
    _stage('kakao-capture');
    kakaoCapture = require(path.join(ROOT, 'src/kakao-capture'));
    kakaoCapture.start(screenCapture, keyboardWatcher?.getActiveApp?.bind(keyboardWatcher));
    // 앱 전환 시 카카오톡 캡처 트리거
    if (keyboardWatcher?.on) {
      keyboardWatcher.on('appSwitch', (app, title) => {
        try { egressMonitor?.onWindow({ app, title, typedText: keyboardWatcher.getRecentText?.() || '' }); } catch {}
        if (kakaoCapture) kakaoCapture.onAppSwitch(app, title);
      });
    }
    // uiohook 휠 이벤트 → 카카오톡 스크롤 캡처
    try {
      const uio = require('uiohook-napi');
      uio.uIOhook.on('wheel', () => { if (kakaoCapture) kakaoCapture.onWheel(); });
    } catch {}
    // 10초마다 활성 앱 체크 → 카카오톡이면 주기적 캡처
    setInterval(() => {
      if (kakaoCapture && keyboardWatcher?.getActiveApp) {
        kakaoCapture.onPeriodicCheck(keyboardWatcher.getActiveApp());
      }
    }, 10000);
  } catch (err) {
    console.warn('[personal-agent] 카카오톡 캡처 시작 실패:', err.message);
  }

  // ②-g 파일 변경 감시
  let fileChangeWatcher = null;
  // ②-g' 발주서 xlsx 셀값 수집기 (원본 파일 → 서버 파싱). 발주서만 선별 업로드.
  let excelCollector = null;
  let frictionTracker = null;
  let _frictionFlushTimer = null;
  const _frictionQueue = [];
  const _flushFrictionQueue = () => {
    if (_frictionQueue.length === 0) return;
    const batch = _frictionQueue.splice(0, 50);
    _reportBatch('work.friction', batch);
  };
  try {
    frictionTracker = require(path.join(ROOT, 'src/friction-signal-tracker')).defaultTracker;
    frictionTracker.setListener((evt) => {
      if (_frictionQueue.length < 200) _frictionQueue.push({ ...evt, t: evt.timestamp });
    });
    _frictionFlushTimer = setInterval(_flushFrictionQueue, 5000);
    if (_frictionFlushTimer.unref) _frictionFlushTimer.unref();
  } catch {}
  try {
    _stage('excel-collector');
    excelCollector = require(path.join(ROOT, 'src/excel-collector'));
    excelCollector.init({
      serverUrl: REMOTE_URL,
      token: REMOTE_TOKEN,
      onDiff: (diffEvt) => _reportEvent('excel.sheet.diff', diffEvt),
    });
  } catch (err) {
    console.warn('[personal-agent] 발주서 수집기 시작 실패:', err.message);
  }
  // ②-g'' 업무 파일 → 네노바웹 업무 드라이브 자동 업로드(개인 파일은 여기서 원천 차단). 서버 미설정이면 무동작.
  let workFileUploader = null;
  try {
    workFileUploader = require(path.join(ROOT, 'src/work-file-uploader'));
    workFileUploader.init({ serverUrl: REMOTE_URL, token: REMOTE_TOKEN });
    _workUploaderRef = workFileUploader;
  } catch (err) {
    console.warn('[personal-agent] 업무 드라이브 업로더 시작 실패:', err.message);
  }
  // ②-g''' 유출 이력(복사·인쇄·이메일·웹업로드·카톡) — 차단 없이 기록만. 드라이브 설정(url/token)을 그대로 쓰므로 드라이브가 꺼진 PC는 무동작.
  try {
    egressMonitor = require(path.join(ROOT, 'src/egress-monitor'));
    egressMonitor.start({ getConfig: () => workFileUploader?.getConfig?.() });
    _egressRef = egressMonitor;
  } catch (err) {
    console.warn('[personal-agent] 유출 이력 감시 시작 실패:', err.message);
  }
  try {
    fileChangeWatcher = require(path.join(ROOT, 'src/file-change-watcher'));
    fileChangeWatcher.start((evt) => {
      _reportEvent('file.change', { filename: evt.filename, dir: evt.dir, eventType: evt.eventType, isExcel: evt.isExcel });
      if (evt.eventType === 'change') {
        try {
          frictionTracker?.recordSave({
            filename: evt.filename,
            fullPath: evt.fullPath,
            source: 'file_change',
          });
        } catch {}
      }
      try { workFileUploader?.onFileChange(evt); } catch {}
      // 알고리즘 B: 발주서 엑셀 파일 감지 → 별도 이벤트
      if (evt.isPurchaseOrder) {
        _reportEvent('purchase.order.detected', {
          filename: evt.filename, dir: evt.dir, fullPath: evt.fullPath,
          hostname: os.hostname(), timestamp: evt.timestamp,
        });
        console.log(`[order-detect] 발주서 감지: ${evt.filename}`);
      }
      // 발주서 원본 파일 자체를 서버로 올려 셀값 구조화(발주검증 에이전트 소비용)
      try { excelCollector?.onFileChange(evt); } catch {}
    });
  } catch (err) {
    console.error('[personal-agent] 파일 변경 감시 시작 실패:', err.message);
  }

  // ②-c 은행 보안프로그램 감지 모니터 시작 (Windows 전용, 클립보드 포함)
  // 은행 보안 감지에 Excel 모니터도 포함
  const _origBankStart = startBankSecurityMonitor;
  startBankSecurityMonitor(keyboardWatcher, screenCapture, clipboardWatcher, mouseWatcher);
  // Excel 모니터도 은행 보안 시 일시정지
  if (excelMonitor) {
    const origCheck = setInterval(() => {
      if (_bankMode && excelMonitor.isRunning && !excelMonitor._bankPaused) {
        excelMonitor.pause(); excelMonitor._bankPaused = true;
      } else if (!_bankMode && excelMonitor._bankPaused) {
        excelMonitor.resume(); excelMonitor._bankPaused = false;
      }
    }, 11000);
  }

  // ②-k 전화통화 휴리스틱 감지 (KakaoTalk/Teams/Zoom + 키보드 idle 3분 이상)
  {
    const CALL_APPS = ['kakaotalk', 'kakaotalk.exe', 'teams', 'zoom', 'line', 'telegram', 'skype'];
    let _callStart = null; // 통화 시작 추정 시간
    setInterval(() => {
      try {
        const activeApp = (keyboardWatcher?.getActiveApp?.() || '').toLowerCase();
        const isCommApp = CALL_APPS.some(a => activeApp.includes(a));
        if (!isCommApp) { _callStart = null; return; }

        // screen-capture idle 상태 + 마지막 flush 기준으로 idle 추정
        const capStatus = screenCapture?.getCurrentActivity?.();
        const kbStatus = keyboardWatcher?.getStatus?.();
        const sinceFlushSec = kbStatus?.secondsSinceFlush ?? 0;
        // 마지막 키보드 flush가 5분 이상 전 = 키 입력 없음으로 추정
        const idleMs = sinceFlushSec * 1000;
        if (idleMs < 3 * 60 * 1000) {
          _callStart = null;
          return;
        }

        if (!_callStart) {
          // 3분 전부터 통화 시작으로 추정
          _callStart = new Date(Date.now() - idleMs);
          const durationMin = Math.round(idleMs / 60000);
          _reportEvent('phone.call.detected', {
            app: activeApp,
            estimatedStart: _callStart.toISOString(),
            estimatedDurationMin: durationMin,
            confidence: durationMin > 5 ? 'high' : 'medium',
          });
          console.log(`[orbit] 전화통화 추정 감지: ${activeApp} (${durationMin}분 idle)`);
        }
      } catch {}
    }, 5 * 60 * 1000); // 5분마다 체크
  }

  // ③ 10분마다 content-analyzer 실행 (Ollama 로컬 태깅)
  await runContentAnalysis();
  const contentTimer = setInterval(runContentAnalysis, 10 * 60 * 1000);

  // ④ 30분마다 suggestion-engine + trigger-engine 실행
  await runSuggestions();
  await runTriggerLearning();
  const suggestionTimer = setInterval(async () => {
    await runSuggestions();
    await runTriggerLearning();
  }, 30 * 60 * 1000);

  // ②-l self-healer + local-buffer (Phase 0)
  try {
    if (_localBuffer) {
      _localBuffer.start(_sendHookPayload, 60 * 1000);
    }
    if (_selfHealer) {
      const _scAdapter = screenCapture ? {
        start: () => screenCapture.start({ skipSelfTest: true }),
        stop: () => screenCapture.stop(),
        isRunning: () => {
          const s = screenCapture.getStatus?.();
          return s?.state !== 'dead' && s?.state !== 'unloaded';
        },
      } : null;
      _selfHealer.init({
        components: {
          'keyboard-watcher': { ref: keyboardWatcher, startArgs: { port: PORT } },
          'mouse-watcher':    { ref: mouseWatcher },
          'screen-capture':   { ref: _scAdapter },
          'clipboard-watcher':{ ref: clipboardWatcher },
        },
        reportEvent: _reportEvent,
        clearTokenCache: _clearTokenCache,
      });
      _selfHealer.start();
      // screen-capture 에러 카운트 → self-healer 연동
      let _prevScErr = 0;
      setInterval(() => {
        try {
          const st = screenCapture?.getStatus?.();
          if (!st) return;
          if (st.errorCount > _prevScErr) _selfHealer.recordCaptureError();
          else if (st.captureCount > 0 && st.errorCount === 0) _selfHealer.recordCaptureSuccess();
          _prevScErr = st.errorCount;
        } catch {}
      }, 60 * 1000);
    }
  } catch (err) {
    console.warn('[personal-agent] self-healer/local-buffer 시작 실패:', err.message);
  }

  // 상태 로그 — 내부 상태 노출 없이 최소 출력
  _stage('ready');
  console.log(`[orbit] 준비 완료`);

  // ── keep-alive: Node.js 이벤트 루프 유지 (이 타이머 없으면 프로세스 자동 종료) ──
  const _keepAlive = setInterval(() => {}, 60_000);

  // ── 종료 핸들러 ────────────────────────────────────────────────────────────
  let _shutdownStarted = false;
  async function shutdown(sig) {
    if (_shutdownStarted) return;
    _shutdownStarted = true;
    console.log(`\n[personal-agent] 종료 신호(${sig}) 수신`);
    clearInterval(_keepAlive);
    clearInterval(contentTimer);
    clearInterval(suggestionTimer);
    if (driveUploadTimer) clearInterval(driveUploadTimer);
    if (driveUploadStartupTimer) clearTimeout(driveUploadStartupTimer);
    bootCaptureRecoveryTimers.forEach(t => clearTimeout(t));
    stopBankSecurityMonitor();
    try { _selfHealer?.stop(); } catch {}
    try { _localBuffer?.stop(); } catch {}
    try { daemonUpdater?.stop(); } catch {}
    try { keyboardWatcher?.stop(); } catch {}
    try { mouseWatcher?.stop(); } catch {}
    try { fileLearner?.stop(); } catch {}
    try { screenCapture?.stop(); } catch {}
    try { clipboardWatcher?.stop(); } catch {}
    try { fileChangeWatcher?.stop(); } catch {}
    if (_frictionFlushTimer) { clearInterval(_frictionFlushTimer); _frictionFlushTimer = null; }
    try { _flushFrictionQueue(); } catch {}
    try { require(path.join(ROOT, 'src/chrome-url-watcher'))?.stop?.(); } catch {}
    try { resourceGovernor?.stop?.(); } catch {}
    try { pairCapture?.stop?.(); } catch {}
    try { workActionRecorder?.stop?.(); } catch {}
    try { perfSelfCheck?.stop?.(); } catch {}
    if (_rustConfigBootTimer) clearTimeout(_rustConfigBootTimer);
    if (_rustConfigWatchTimer) clearInterval(_rustConfigWatchTimer);
    try { rustCollectorSidecar?.stop?.(); } catch {}
    if (_isKstWorkHours()) {
      try {
        if (driveUploader?.isEnabled?.()) {
          await Promise.race([
            driveUploader.uploadPending(),
            new Promise(resolve => setTimeout(resolve, 8000)),
          ]);
        }
      } catch {}
    }
    removePid();
    process.exit(0);
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));
  process.on('uncaughtException', (err) => {
    console.error('[personal-agent] 예상치 못한 오류:', err.message);
    _reportError('uncaughtException', err.message, err.stack);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('[personal-agent] Promise 거부:', reason);
    _reportError('unhandledRejection', String(reason));
  });

  // 2026-06-09 added: 메모리 모니터링 + graceful restart (OOM kill 방지)
  // 2026-08-19: 한도를 600MB로 두면 RSS 1.3GB 안정 상태에서도 15분마다 재시작 → 화면 끊김.
  // 성장분(누수)만 재시작한다. 모듈 로드 후 높은 RSS 자체는 재시작 대상이 아님.
  // 2026-10-09 사장님 PC 실측: 재시작 후 13분 만에 RSS 2.1GB·Private 7GB·OS 핸들 82만(초당 +120) → 하루 18~52회 memory_limit 재시작, RAM 99%.
  //   5분 간격·3회 경고(최소 15분)로는 그 사이 RAM이 바닥남. 1분 간격으로 보고, 핸들·리소스 종류별 수를 로그에 남겨 누수 원인을 다음 재시작 로그에서 바로 읽게 한다.
  const MEM_LIMIT_MB = 2500, MEM_HARD_MB = 3000;
  let memWarnCount = 0;
  let memFloorMB = 0;
  const _resHist = () => { try { const h = {}; for (const t of process.getActiveResourcesInfo()) h[t] = (h[t] || 0) + 1; return Object.entries(h).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}:${v}`).join(' '); } catch { return '?'; } };
  setInterval(() => {
    try {
      const mu = process.memoryUsage();
      const rssMB = Math.round(mu.rss / 1024 / 1024), heapMB = Math.round(mu.heapUsed / 1024 / 1024), extMB = Math.round((mu.external + (mu.arrayBuffers || 0)) / 1024 / 1024);
      if (!memFloorMB || rssMB < memFloorMB) memFloorMB = rssMB;
      const growing = rssMB > memFloorMB + 300;
      if (rssMB > MEM_LIMIT_MB) {
        memWarnCount++;
        console.warn(`[orbit] 메모리 ${rssMB}MB(heap ${heapMB} ext ${extMB}) > ${MEM_LIMIT_MB}MB ${growing ? '+' + (rssMB - memFloorMB) + 'MB 성장' : ''} (warning ${memWarnCount}/3) 리소스: ${_resHist()}`);
        if (memWarnCount >= 3 || rssMB > MEM_HARD_MB) {
          console.warn(`[orbit] 메모리 누수 → graceful restart (ps1 loop가 재시작). 리소스: ${_resHist()}`);
          _reportError('memory_graceful_restart', `${rssMB}MB heap ${heapMB} ext ${extMB} res ${_resHist()}`);
          shutdown('memory_limit').catch(()=>{});
        }
      } else if (memWarnCount > 0) {
        memWarnCount = 0;
      }
    } catch {}
  }, 60 * 1000); // 1분마다 체크
  // 2026-10-23 모듈 정지(stall) 감시: 10/19~21 아드리아나 PC 실측 — 프로세스·heartbeat·마우스는 살아 있는데
  //   캡처(captureCount 24 고정)·키보드 flush 가 46시간 멈춤, 상태는 계속 'ok' 라 self-healer(dead 만 봄)가 못 잡음.
  //   마우스는 들어오는데(사람이 PC 사용 중) 캡처·키보드가 둘 다 60분 넘게 멈추면 2회 연속 확인 후 graceful restart(ps1 loop 재시작).
  //   재시작은 2시간에 1번까지(파일 기록) — 재시작 폭주 방지.
  let stallHits = 0;
  const STALL_FILE = path.join(os.homedir(), '.orbit', 'last-stall-restart');
  setInterval(() => {
    try {
      const sc = screenCapture?.getStatus?.(), kb = keyboardWatcher?.getStatus?.(), ms = mouseWatcher?.getStatus?.();
      if (!sc || !kb || !ms || sc.state === 'paused' || kb.state === 'paused') { stallHits = 0; return; }
      const age = (iso) => iso ? (Date.now() - Date.parse(iso)) / 1000 : Infinity;
      const userActive = age(ms.lastFlushAt) < 600;
      const stalled = age(sc.lastCaptureAt) > 3600 && age(kb.lastFlushAt) > 3600 && (Date.now() - _daemonStartedAt) > 3600e3;
      stallHits = userActive && stalled ? stallHits + 1 : 0;
      if (stallHits < 2) return;
      let last = 0; try { last = Number(fs.readFileSync(STALL_FILE, 'utf8')) || 0; } catch {}
      if (Date.now() - last < 2 * 3600e3) return;
      try { fs.writeFileSync(STALL_FILE, String(Date.now())); } catch {}
      console.warn('[orbit] 캡처·키보드 정지(마우스는 활동) → graceful restart');
      _reportError('module_stall_restart', `capture ${sc.lastCaptureAt} kb ${kb.lastFlushAt} mouse ${ms.lastFlushAt}`);
      shutdown('module_stall').catch(() => {});
    } catch {}
  }, 5 * 60 * 1000);
}

main().catch(err => {
  console.error('[personal-agent] 시작 실패:', err.message);
  removePid();
  process.exit(1);
});
