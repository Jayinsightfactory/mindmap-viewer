#!/usr/bin/env node
'use strict';
/**
 * vision-worker.js — Google Drive 캡처 Vision 분석 워커
 *
 * Google Drive "Orbit AI Captures" 폴더의 스크린샷을
 * Claude로 분석하여 서버에 결과 전송.
 *
 * 모드 1 (CLI — Claude Max 구독자): node bin/vision-worker.js
 * 모드 2 (API):                    ANTHROPIC_API_KEY=sk-xxx node bin/vision-worker.js
 *
 * CLI 모드는 API 키 없이 claude 명령어로 분석 (구독 포함)
 */

const https = require('https');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

const { execFile, execSync, spawn } = require('child_process');
const _ocrTriage = require('../src/ocr-triage');   // OCR/Vision 분류기(기본 off)
const _prefilter = require('../src/vision-prefilter'); // 해독 전 싼 신호 선별(저정보 컷·전환 우선, Claude $0)
// [2026-11-04 no-flash] _makeThumb/_perceptualHash 의 execSync('powershell …')가 캡처당 콘솔창(conhost) 깜빡임을 유발.
// windowsHide:true 를 줘도 콘솔없는 부모(node)가 콘솔앱(powershell)을 스폰하면 Windows가 새 conhost를 강제 할당 → 깜빡임.
// 유일한 무창 경로 = 상주 PowerShell 1개(src/win-shell.js). Windows가 아니거나 상주셸 초기화 실패 시에만 기존 execSync 폴백.
let _winShell = null, _winShellFailed = false;
function _loadWinShell() {
  if (_winShell || _winShellFailed) return _winShell;
  try { _winShell = require('../src/win-shell'); }
  catch { _winShellFailed = true; }
  return _winShell;
}

const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY || (() => {
  try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8')).anthropicApiKey || ''; }
  catch { return ''; }
})();
const ORBIT_SERVER = process.env.ORBIT_SERVER_URL || 'https://mindmap-viewer-production-adb2.up.railway.app';

function _getArgVal(flag) {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === flag && i + 1 < argv.length && !argv[i + 1].startsWith('--')) return argv[i + 1];
    if (argv[i].startsWith(flag + '=')) return argv[i].slice(flag.length + 1);
  }
  return '';
}

const VISION_CLI_PROVIDER = String(_getArgVal('--provider') || process.env.VISION_CLI_PROVIDER || 'claude').trim().toLowerCase() || 'claude';
const IS_CODEX_PROVIDER = VISION_CLI_PROVIDER === 'codex';
const CODEX_VISION_MODEL = process.env.ORBIT_CODEX_VISION_MODEL || 'gpt-6-luna';
const CODEX_HOLD_FILE = path.join(os.homedir(), '.orbit', 'codex-hold');
const VISION_LIMIT = (() => {
  const raw = _getArgVal('--limit') || process.env.ORBIT_VISION_LIMIT || '';
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
})();

function _isCodexHold() {
  try { return fs.existsSync(CODEX_HOLD_FILE); } catch { return false; }
}
function _codexParallelLimit() {
  const n = parseInt(process.env.ORBIT_CODEX_PARALLEL || '1', 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(4, n);
}

// Codex CLI 경로 감지 (VISION_CLI_PROVIDER=codex 전용)
const CODEX_CLI = (() => {
  try {
    return execSync(process.platform === 'win32' ? 'where codex' : 'which codex', { timeout: 15000, windowsHide: true })
      .toString().trim().split('\n')[0].trim();
  } catch {
    if (process.platform === 'win32') {
      const cands = [
        path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
        path.join(os.homedir(), 'AppData', 'Roaming', 'npm', 'codex.cmd'),
      ];
      for (const p of cands) if (fs.existsSync(p)) return p;
    }
    return null;
  }
})();

// Claude CLI 경로 감지 (기본 경로 — IS_CODEX_PROVIDER일 때는 호출하지 않음)
const CLAUDE_CLI = IS_CODEX_PROVIDER ? null : (() => {
  try {
    return execSync(process.platform === 'win32' ? 'where claude' : 'which claude', { timeout: 15000, windowsHide: true })
      .toString().trim().split('\n')[0].trim();
  } catch {
    // 11/04: CPU 포화 시 'where' 3초 타임아웃 → CLI 없음 판정으로 워커·백필 기동 실패(0x1). 기본 설치 경로 폴백.
    const p = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
    return fs.existsSync(p) ? p : null;
  }
})();
const USE_CLI = IS_CODEX_PROVIDER ? !!CODEX_CLI : (!ANTHROPIC_KEY && !!CLAUDE_CLI);
const TEMP_DIR = path.join(os.tmpdir(), 'orbit-vision');
try { fs.mkdirSync(TEMP_DIR, { recursive: true }); } catch {}

async function _checkProviderQuota(tag, reservePct) {
  if (IS_CODEX_PROVIDER) {
    if (_isCodexHold()) {
      const reason = `수동 홀드(codex-hold 파일) — Codex 분석 대기. 파일 삭제로 해제`;
      console.log(`[${tag}][codex-hold]`, reason);
      return { pause: true, reason };
    }
    return { pause: false, reason: 'codex-provider' };
  }
  try {
    const q = await require('../src/quota-guard').checkQuota(reservePct || 30);
    if (q.pause) console.log(`[${tag}][quota]`, q.reason);
    return q;
  } catch {
    return { pause: false };
  }
}

// [해독 병렬화] claude -p 호출 동시성은 src/cli-gate.js 가 관리(평상시 ORBIT_CLI_PARALLEL까지
// 동시, 토큰 만료 임박 구간만 직렬 리프레시로 회전 토큰 보존). 과거의 전 구간 파일락
// (~/.orbit/claude-cli.lock)은 이 게이트로 대체됨.

// [화면 타임라인] 썸네일을 base64 자르기(→화면 상단만 보임) 대신 전체 화면을 축소해 저장.
// owner PC(Windows)의 System.Drawing으로 폭 900px JPEG로 리사이즈 → 전체 화면이 다 보이면서 작음.
// 실패 시 기존 방식(substring) 폴백. execSync는 무겁지만 캡처당 1회라 감당 가능.
async function _makeThumb(base64) {
  try {
    if (!base64 || base64.length < 2000) return (base64 || '').substring(0, 100000);
    const inP = path.join(TEMP_DIR, `thin-${Date.now()}-${Math.floor(Math.random()*1e6)}.png`);
    const outP = inP.replace('.png', '.jpg');
    fs.writeFileSync(inP, Buffer.from(base64, 'base64'));
    const ps = `Add-Type -AssemblyName System.Drawing; `
      + `$img=[System.Drawing.Image]::FromFile('${inP}'); `
      + `$w=900; $h=[int]($img.Height*$w/$img.Width); `
      + `$bmp=New-Object System.Drawing.Bitmap($w,$h); $g=[System.Drawing.Graphics]::FromImage($bmp); `
      + `$g.InterpolationMode='HighQualityBicubic'; $g.DrawImage($img,0,0,$w,$h); `
      + `$eps=New-Object System.Drawing.Imaging.EncoderParameters(1); `
      + `$q=[System.Drawing.Imaging.Encoder]::Quality; $eps.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter($q,[long]62); `
      + `$codec=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|?{$_.MimeType -eq 'image/jpeg'}; `
      + `$bmp.Save('${outP}',$codec,$eps); $img.Dispose(); $bmp.Dispose()`;
    const ws = _loadWinShell();
    if (ws && ws.isAvailable()) {
      await ws.exec(ps, 15000);                 // 상주 PS → conhost 깜빡임 0
    } else {
      // 폴백: 비Windows/상주셸 실패 시에만(비Windows라 콘솔창 문제 없음). Windows 실패 시에도 기능 보존 우선.
      execSync(`powershell -NoProfile -NonInteractive -Command "${ps.replace(/"/g,'\\"')}"`, { timeout: 15000, windowsHide: true, stdio: 'pipe' });
    }
    const out = fs.readFileSync(outP).toString('base64');
    try { fs.unlinkSync(inP); fs.unlinkSync(outP); } catch {}
    return out.length ? out : base64.substring(0, 100000);
  } catch { return (base64 || '').substring(0, 100000); }
}

// [2026-07-17 E1] 지각해시 중복컷 — 시각적으로 같은 프레임은 CLI 부르기 전에 걸러 사용량 절감.
// 8x8 그레이스케일 average hash(64bit). System.Drawing(=_makeThumb 동일 경로). 실패 시 null(중복판정 안 함=안전).
async function _perceptualHash(base64) {
  try {
    if (!base64 || base64.length < 2000) return null;
    const inP = path.join(TEMP_DIR, `ph-${Date.now()}-${Math.floor(Math.random() * 1e6)}.png`);
    fs.writeFileSync(inP, Buffer.from(base64, 'base64'));
    const ps = `Add-Type -AssemblyName System.Drawing; `
      + `$img=[System.Drawing.Image]::FromFile('${inP}'); `
      + `$bmp=New-Object System.Drawing.Bitmap(8,8); $g=[System.Drawing.Graphics]::FromImage($bmp); `
      + `$g.InterpolationMode='HighQualityBicubic'; $g.DrawImage($img,0,0,8,8); `
      + `$v=@(); for($y=0;$y -lt 8;$y++){for($x=0;$x -lt 8;$x++){$p=$bmp.GetPixel($x,$y); $v+=[int](($p.R*30+$p.G*59+$p.B*11)/100)}}; `
      + `$img.Dispose(); $bmp.Dispose(); $a=($v|Measure-Object -Average).Average; `
      + `Write-Output (-join ($v|ForEach-Object{ if($_ -gt $a){'1'}else{'0'} }))`;
    const ws = _loadWinShell();
    let out;
    if (ws && ws.isAvailable()) {
      out = (await ws.exec(ps, 10000) || '').trim();   // 상주 PS → conhost 깜빡임 0
    } else {
      out = execSync(`powershell -NoProfile -NonInteractive -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 10000, windowsHide: true, stdio: 'pipe' }).toString().trim();
    }
    try { fs.unlinkSync(inP); } catch {}
    return /^[01]{64}$/.test(out) ? out : null;
  } catch { return null; }
}
const _dupCache = new Map(); // key(userId|app) → 최근 N개 지각해시(ring)
// [맥락 융합] userId → 앞선 분석 요약들. 다음 분석 프롬프트에 [직전 화면들]로 제공.
// [2026-12-01 사장님 지시 "모든 컷을 순서대로, 앞 화면에서 바뀐 것으로"] 기준을 "분석한 시각"이 아니라 "캡처 시각"으로 바꿨다.
//   스풀은 최신순으로 처리되므로 예전에는 더 나중 화면이 "직전 화면"으로 들어가는 일이 있었다(순서 뒤집힘).
//   이제 지금 캡처보다 앞선 캡처 중 15분 안의 것만, 오래된→최근 순으로 최대 3개 넣는다.
const _histByUser = new Map(); // userId → [{t(캡처 ms), screen, activity, next, wf, caseKey}]
const _PREV_SUMMARY_WINDOW_MS = 15 * 60 * 1000;
const _HIST_KEEP = 40;
function _getPrevSummary(userId, captureTs) {
  if (!userId) return null;
  const t = Number.isFinite(captureTs) ? captureTs : Date.now();
  const prev = (_histByUser.get(userId) || []).filter((h) => h.t < t && t - h.t <= _PREV_SUMMARY_WINDOW_MS).slice(-3);
  if (!prev.length) return null;
  const hm = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(11, 16);
  return prev.map((h) => hm(h.t) + ' ' + (h.screen || '') + ' / ' + (h.activity || '') + (h.wf ? ' [업무: ' + h.wf + (h.caseKey ? ', ' + h.caseKey : '') + ']' : '') + (h.next ? ' → 다음 예상: ' + h.next : '')).join('\n');
}
function _notePrevSummary(userId, screen, activity, captureTs, result) {
  if (!userId) return;
  const t = Number.isFinite(captureTs) ? captureTs : Date.now();
  const list = _histByUser.get(userId) || [];
  const wf = result && result.workflow && typeof result.workflow === 'object' ? result.workflow : {};
  list.push({ t, screen, activity, next: result && result.nextLikely, wf: wf.name, caseKey: wf.caseKey });
  list.sort((a, b) => a.t - b.t);
  _histByUser.set(userId, list.slice(-_HIST_KEEP));
}
// [순서 분석 사용자] VISION_SEQ_USERS=번호,번호 — 이 사람들 화면은 캡처 순서대로 한 장씩(병렬 없이) 전부 분석한다.
//   같은 창·무조작 / 같은 화면(E1) 건너뛰기를 하지 않는다(모든 컷). 비업무·잠금 같은 저정보 화면 선별은 그대로.
const SEQ_USERS = String(process.env.VISION_SEQ_USERS || '').split(',').map((s) => s.trim()).filter(Boolean);
const SEQ_BATCH_N = parseInt(process.env.VISION_SEQ_BATCH) || 40;
const DEDUP_ON = process.env.VISION_DEDUP !== 'off';
const DEDUP_MAXDIST = parseInt(process.env.VISION_DEDUP_DIST) || 5; // 해밍거리 ≤5 = 사실상 동일화면
const DEDUP_RECENT = parseInt(process.env.VISION_DEDUP_RECENT) || 12; // [B] 직전 1개 대신 최근 N개와 비교(비연속 중복도 컷)
let _skipStats = { dup: 0, blank: 0 };
function _hamming(a, b) { let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++; return d; }
// [A] 빈/단색 프레임(잠금·로딩·검은/흰 화면): average-hash 1비트 수가 극단 = 시각 무정보 → 분석 불필요
function _isBlankHash(h) { const ones = (h.match(/1/g) || []).length; return ones <= 3 || ones >= 61; }
// [2026-11-03] 시간창 dedup — 이전엔 ring에 시간 개념이 없고 스킵한 프레임까지 ring에 넣어서, 화면 배치가 고정된 앱
// (nenova.exe 그리드, 앱명이 '15' 같은 숫자로 뭉친 PC)은 ring이 한 번 차면 몇 시간이고 전부 '중복'으로 버려졌다
// (11/3 실측: 강현우·강명훈·박성수 해독 11:31~12:09 정지, 스풀 로그 E1 스킵 27/42·28/31). 이제는
//  ① 캡처 시각 기준 DEDUP_WINDOW_MS(기본 10분) 안의 해시와만 비교, ② 실제로 분석한(중복 아닌) 프레임만 ring에 넣음
// → 같은 화면이 계속돼도 키당 최소 10분에 1장은 해독된다.
const DEDUP_WINDOW_MS = parseInt(process.env.VISION_DEDUP_WINDOW_MS) || 10 * 60 * 1000;
function _isDupHash(h, key, atMs) {
  if (!h) return false;
  if (_isBlankHash(h)) { _skipStats.blank++; return true; }   // [A] 빈/단색 컷
  const at = Number.isFinite(atMs) ? atMs : Date.now();
  let recent = (_dupCache.get(key) || []).filter(p => Math.abs(at - p.at) < DEDUP_WINDOW_MS);
  const dup = recent.some(p => _hamming(p.h, h) <= DEDUP_MAXDIST);
  if (!dup) { recent.push({ h, at }); if (recent.length > DEDUP_RECENT) recent.shift(); }
  _dupCache.set(key, recent);
  if (_dupCache.size > 500) { const k = _dupCache.keys().next().value; _dupCache.delete(k); }
  if (dup) _skipStats.dup++;
  return dup;
}
// [2026-11-03] 앱명이 숫자/빈값(구데몬 win-shell 응답 밀림)이면 창제목 기반 키 — 크롬·카톡·엑셀이 한 묶음으로 비교되던 것 방지
function _dedupKey(userId, app, windowTitle) {
  const a = String(app || '').trim();
  if (a && !/^\d+$/.test(a)) return `${userId}|${a}`;
  const t = String(windowTitle || '');
  const byTitle = /kakaotalk|카카오톡/i.test(t) ? 'kakaotalk' : /chrome/i.test(t) ? 'chrome' : /excel|\.xls/i.test(t) ? 'excel' : /nenova|네노바/i.test(t) ? 'nenova' : '';
  return `${userId}|${byTitle || 't:' + t.replace(/^\s*\d+\s+/, '').slice(0, 40)}`;
}
async function _isDupFrame(base64, key, atMs) {
  if (!DEDUP_ON) return false;
  const h = await _perceptualHash(base64);
  if (!h) return false;                 // 해시 실패 → 분석 진행(안전측)
  return _isDupHash(h, key, atMs);
}

// [2026-06-15] 야간 배치 모드(--night): 낮엔 큐 이미지를 디스크에 보관만(CLI 비용 0),
// 19:00~08:00에만 CLI 분석. owner PC를 켜두고 퇴근 → 구독한도/업무시간 충돌 없이 야간 처리.
const NIGHT_MODE = process.argv.includes('--night');
const FLUSH = process.argv.includes('--flush'); // 주간에도 vision-pending 백로그 즉시 소진
const NIGHT_START = 19, NIGHT_END = 8; // 19시~다음날 8시
const PENDING_DIR = path.join(os.homedir(), '.orbit', 'vision-pending');
try { fs.mkdirSync(PENDING_DIR, { recursive: true }); } catch {}
function _isNight() { const h = new Date().getHours(); return (h >= NIGHT_START || h < NIGHT_END); }
function _savePending(item) { try { fs.writeFileSync(path.join(PENDING_DIR, `${(item.id||Date.now())}.json`), JSON.stringify(item)); } catch {} }
// [2026-11-04] 같은 창 반복 컷은 vision-prefilter.selectByOperation(조작 기반)으로 통일 — 옛 _triageSeen(3분 시간컷) 제거
function _pendingCount() { try { return fs.readdirSync(PENDING_DIR).filter(f=>f.endsWith('.json')).length; } catch { return 0; } }
let _pqBusy = false; // 재진입 방지 (야간 CLI는 분당 수십초 소요 → setInterval 겹침 방지)
const ORBIT_TOKEN = process.env.ORBIT_TOKEN || (() => {
  try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8')).token || ''; }
  catch { return ''; }
})();
const LOCAL_USER = process.env.ORBIT_USER_ID || (() => {
  try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8')).userId || ''; }
  catch { return ''; }
})();
const POLL_INTERVAL = 3 * 60 * 1000; // 3분

// ── Google 서비스 계정 ────────────────────────────────────────────────────────
let _gCred = null, _gFolder = null, _gToken = null, _gTokenExp = 0;

async function loadGoogleConfig() {
  return new Promise((resolve) => {
    const url = new URL('/api/daemon/drive-config', ORBIT_SERVER);
    const mod = url.protocol === 'https:' ? https : http;
    const h = {}; if (ORBIT_TOKEN) h['Authorization'] = 'Bearer ' + ORBIT_TOKEN;
    const req = mod.get({ hostname: url.hostname, port: url.port || 443, path: url.pathname, headers: h, timeout: 10000 }, (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const cfg = JSON.parse(d);
          if (cfg.enabled) {
            // credentialsJson 파싱 — DB 저장 시 이중 이스케이프 처리
            // private_key PEM의 \\n (chars 92,92,110) vs 구조적 \n (chars 92,110) 구분
            let credStr = cfg.credentialsJson || '';
            try {
              _gCred = JSON.parse(credStr); // 우선 직접 시도
            } catch {
              // Step 1: private_key 내부 \\n (이중 이스케이프) 보호
              credStr = credStr.replace(/\\\\n/g, '__ORBIT_NL__');
              // Step 2: 구조적 \n → 실제 줄바꿈
              credStr = credStr.replace(/\\n/g, '\n');
              // Step 3: 보호된 \\n → JSON string escape \n 복원
              credStr = credStr.replace(/__ORBIT_NL__/g, '\\n');
              _gCred = JSON.parse(credStr);
            }
            _gFolder = cfg.folderId;
          }
          resolve(cfg.enabled);
        } catch (e) { console.error('[vision] loadGoogleConfig 실패:', e.message); resolve(false); }
      });
    });
    req.on('error', () => resolve(false));
    req.end();
  });
}

async function gToken() {
  if (_gToken && Date.now() < _gTokenExp) return _gToken;
  const now = Math.floor(Date.now() / 1000);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg:'RS256', typ:'JWT' })}.${b64({ iss:_gCred.client_email, scope:'https://www.googleapis.com/auth/drive', aud:'https://oauth2.googleapis.com/token', iat:now, exp:now+3600 })}`;
  const sign = crypto.createSign('RSA-SHA256'); sign.update(unsigned);
  const jwt = `${unsigned}.${sign.sign(_gCred.private_key, 'base64url')}`;
  const body = `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`;
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname:'oauth2.googleapis.com', path:'/token', method:'POST',
      headers:{ 'Content-Type':'application/x-www-form-urlencoded', 'Content-Length':Buffer.byteLength(body) } }, res => {
      let d=''; res.on('data', c=>d+=c); res.on('end', ()=>{ const p=JSON.parse(d); _gToken=p.access_token; _gTokenExp=Date.now()+3500000; resolve(_gToken); });
    }); req.on('error', reject); req.write(body); req.end();
  });
}

function gApi(method, url, token, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = body ? JSON.stringify(body) : null;
    const h = { 'Authorization': `Bearer ${token}` };
    if (payload) { h['Content-Type']='application/json'; h['Content-Length']=Buffer.byteLength(payload); }
    const req = https.request({ hostname:u.hostname, path:u.pathname+u.search, method, headers:h, timeout:30000 }, res => {
      let d=''; res.on('data', c=>d+=c); res.on('end', ()=>{ try { resolve(JSON.parse(d)); } catch { resolve({ raw:d }); } });
    }); req.on('error', reject); if(payload) req.write(payload); req.end();
  });
}

function gDownload(fileId, token) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname:'www.googleapis.com', path:`/drive/v3/files/${fileId}?alt=media`, method:'GET',
      headers:{ 'Authorization':`Bearer ${token}` }, timeout:30000 }, res => {
      const chunks=[]; res.on('data', c=>chunks.push(c)); res.on('end', ()=>resolve(Buffer.concat(chunks).toString('base64')));
    }); req.on('error', reject); req.end();
  });
}

// ── 미분석 캡처 찾기 ──────────────────────────────────────────────────────────
async function findCaptures() {
  const token = await gToken();
  const caps = [];

  // 1차: 설정 폴더 내 hostname 서브폴더 → PNG
  if (_gFolder) {
    try {
      const folders = await gApi('GET', `https://www.googleapis.com/drive/v3/files?q='${_gFolder}'+in+parents+and+mimeType='application/vnd.google-apps.folder'+and+trashed=false&fields=files(id,name)`, token);
      for (const f of (folders.files || [])) {
        const files = await gApi('GET', `https://www.googleapis.com/drive/v3/files?q='${f.id}'+in+parents+and+mimeType='image/png'+and+trashed=false&fields=files(id,name,description,createdTime)&orderBy=createdTime+desc&pageSize=10`, token);
        for (const img of (files.files || [])) {
          if (img.description?.includes('analyzed')) continue;
          caps.push({ id:img.id, name:img.name, hostname:f.name, ts:img.createdTime });
        }
      }
    } catch (e) { console.warn('[vision] 설정 폴더 스캔 실패:', e.message); }
  }

  // 2차 폴백: 서비스 계정 Drive 루트에서 직접 PNG 검색 (hostname=파일명에서 추출)
  if (!caps.length) {
    console.log('[vision] 폴백: 루트 Drive PNG 검색');
    const rootPngs = await gApi('GET', `https://www.googleapis.com/drive/v3/files?q=mimeType='image/png'+and+trashed=false&fields=files(id,name,description,createdTime,parents)&orderBy=createdTime+desc&pageSize=30`, token);
    for (const img of (rootPngs.files || [])) {
      if (img.description?.includes('analyzed')) continue;
      // hostname을 파일명에서 추론 (screen-{ts}-{trigger}-{hostname}.png 형식 시도)
      const hostnameMatch = img.name.match(/[-_]([A-Z][A-Z0-9\-]{4,})\.png$/i);
      const hostname = hostnameMatch?.[1] || 'unknown-host';
      caps.push({ id:img.id, name:img.name, hostname, ts:img.createdTime });
    }
  }

  return caps;
}

// [2026-09-28 업무 흐름 태깅] 사람별 업무 흐름 카탈로그(orbit_ops_report kind=workflow-catalog, 1시간 캐시).
// 캡처마다 "그 사람의 어느 업무·몇 번째 단계"인지 고르게 해서, 행동 묘사가 아닌 업무 단위 근거를 쌓는다.
let _wfCatalog = { at: 0, byUid: {}, byName: {} };
let _uidName = { at: 0, map: {} }; // 한 사람이 여러 ID로 등록된 경우(중복가입) ID→이름 — 카탈로그를 이름으로도 찾게
async function _refreshWfCatalog() {
  if (Date.now() - _wfCatalog.at < 60 * 60 * 1000) return;
  _wfCatalog.at = Date.now();
  try {
    const r = await fetch(new URL('/api/flow/ops-report?kind=workflow-catalog', ORBIT_SERVER), { headers: { Authorization: 'Bearer ' + ORBIT_TOKEN } });
    const j = await r.json();
    if (j?.latest?.report?.byUid) _wfCatalog.byUid = j.latest.report.byUid;
    if (j?.latest?.report?.byName) _wfCatalog.byName = j.latest.report.byName;
  } catch {}
}
// ID→이름 지도(1시간 캐시). 활성 ID가 카탈로그에 없을 때 이름으로 같은 업무목록을 쓰기 위함(중복가입 ID 대응).
async function _refreshUidName() {
  if (Date.now() - _uidName.at < 60 * 60 * 1000) return;
  _uidName.at = Date.now();
  try {
    const r = await fetch(new URL('/api/flow/people', ORBIT_SERVER), { headers: { Authorization: 'Bearer ' + ORBIT_TOKEN } });
    const j = await r.json();
    if (Array.isArray(j?.people)) { const m = {}; for (const p of j.people) if (p.userId && p.label) m[p.userId] = p.label; _uidName.map = m; }
  } catch {}
}
function _workflowBlock(userId) {
  // 1순위 ID 직접, 2순위 이름(중복가입으로 ID가 달라도 같은 사람 업무목록을 쓴다)
  let c = userId && _wfCatalog.byUid[userId];
  if ((!c || !(c.workflows || []).length) && userId) { const nm = _uidName.map[userId]; if (nm && _wfCatalog.byName[nm]) c = _wfCatalog.byName[nm]; }
  if (!c || !(c.workflows || []).length) return '';
  const list = c.workflows.map((w, i) => `${i + 1}. ${w.name} (계기: ${w.trigger}) 단계: ${w.steps.map((s, k) => `${k + 1})${s}`).join(' ')}`).join('\n');
  return `\n[이 사용자의 알려진 업무 흐름] ${c.name}(${c.dept || ''})이 하는 업무 목록이다. 이 화면이 어느 업무의 몇 번째 단계인지 workflow 항목에 골라라. 회사 업무인데 어디에도 안 맞으면 name을 새 업무 이름으로 짓고 known=false. 개인 용무(쇼핑·검색·사적 대화 등)나 업무와 무관한 화면이면 workflow 는 null.\n${list}\n`;
}

// ── 분석 프롬프트 ─────────────────────────────────────────────────────────────
function _buildPrompt(ctx) {
  // [골:실행좌표 융합] 이 화면에서 실제 클릭된 좌표들(같은 payload에 첨부됨)을 필드에 매핑시킨다.
  // 캡처는 primary 모니터만 담으므로, 이미지 밖(멀티모니터) 좌표는 무시하라고 명시.
  let clickBlock = '';
  const clicks = (ctx.recentClicks || []).filter(c => c && typeof c.x === 'number' && typeof c.y === 'number').slice(-8);
  if (clicks.length) {
    clickBlock = `\n[실제 클릭 좌표] 이 스크린샷 직전 사용자가 클릭한 픽셀 좌표들이다(시간순). 이미지는 주 모니터(primary)만 담으므로 이미지 경계 밖 좌표는 다른 모니터라 무시하라. 이미지 안쪽 좌표는 그 위치의 필드/버튼을 특정하는 근거로 써라:\n${clicks.map((c,i)=>`  ${i+1}. (${c.x}, ${c.y})`).join('\n')}\n각 field가 위 클릭 중 하나와 겹치면 그 field에 "clickXY":[x,y] 를 넣어라(겹치는 게 확실할 때만, 아니면 생략).\n`;
  }
  // [맥락 블록] 창 제목·직전 화면·타이핑 내용 — 캡처를 고립시키지 않고 예측 재료로 제공.
  // 셋 다 없으면 아무것도 추가하지 않는다(빈 캡처 안전).
  let contextBlock = '';
  if (ctx.windowTitle) contextBlock += `\n[창 제목] ${ctx.windowTitle}\n`;
  if (ctx.prevSummary) contextBlock += `\n[직전 화면들] 이 사용자가 바로 앞에 보던 화면(오래된→최근):\n${ctx.prevSummary}\n지금 화면이 가장 최근 화면에서 무엇이 바뀌었는지 changeFromPrev에 적어라. 같은 업무·차수가 이어지면 workflow.name·caseKey를 이어서 적고, 앞 화면의 "다음 예상"이 맞았는지 보고 다음 할 일(nextLikely)을 정하라.\n`;
  if (ctx.typedContext) contextBlock += `\n[이 무렵 타이핑한 내용] ${ctx.typedContext}\n`;
  contextBlock += _workflowBlock(ctx.userId);
  // [2026-09-29 말투] 직원이 읽는 문장은 네노바 업무 말투로(nenova-work-features/STYLE.md 요약)
  contextBlock += '\n[문장 쓰는 법] activity·purpose·outputArtifact·nextLikely·changeFromPrev·workflow.decision·automationHint·autoAreas 는 직원이 동료에게 말하듯 쉬운 한국어로, 한 문장 60자 안쪽. "누가 무엇을 한다" 순서로 쓰고 명사 나열("~ 및 ~ 수행", "검토 및 확인 중")은 쓰지 마라. 개발 용어(파싱·트리거·산출물·좌표·필드·테이블·API·OCR·Vision·세션·프로세스)는 금지. 회사 말(차수·분배·출고·견적서·거래처·농장·입고·송금·불량·단/박스/송이)을 쓰고, 프로그램은 전산(nenova)·네노바웹·카톡·엑셀로 불러라.\n';
  return `스크린샷을 정밀 분석해주세요. 호스트: ${ctx.hostname}${clickBlock}${contextBlock}
다음 JSON 형식으로만 응답 (마크다운 없이 순수 JSON):
{
  "app": "실제 프로그램명",
  "screen": "현재 화면/메뉴명 (예: 신규주문등록, 카카오톡 호남소재 단톡방)",
  "screenKey": "같은 화면이면 항상 똑같이 나오는 식별자 — 아래 규칙을 반드시 지켜라",
  "activity": "사용자가 지금 하는 작업 1줄 (구체적으로)",
  "workCategory": "전산처리|문서작업|커뮤니케이션|파일관리|웹검색|기타",

  "businessStage": "발주|입고|분배|현장출고|견적서|거래처전달|입금|해외송금|이익|기타 — 네노바 사업 흐름(영업 발주→입고→영업지원 분배→현장 출고→출고값 기준 견적서→거래처 전달→입금→해외농장 송금→영업이익) 중 이 화면이 속한 단계. 화면 근거가 없으면 '기타'",
  "purpose": "이 작업을 왜 하는가 1줄 — 어떤 업무 필요 때문인지(예: '37-1차 콜롬비아 장미 입고 물량을 거래처별로 나누기 위해'). 화면에서 읽히는 근거로만, 모르면 null",
  "outputArtifact": "이 작업이 끝나면 남는 결과물 1줄(예: '출고분배 저장 → 견적서 금액의 기준', '발주취합 엑셀 9월3주차 시트', '거래처 단톡방 회신'). 모르면 null",
  "farmCountry": {"farm": "화면에 보이는 해외 농장·공급업체명(없으면 null)", "country": "콜롬비아|중국|네덜란드|에콰도르|태국|호주|베트남|국내|null"},
  "receivedFrom": "이 작업의 입력이 어디서 왔는가(카톡방 이름·파일명·전산 화면·사람, 보이는 것만, 없으면 null)",
  "handedTo": "결과가 어디로 가는가(카톡방·전산 테이블·파일·사람, 보이는 것만, 없으면 null)",
  "workflow": {"name": "이 화면이 속한 업무 흐름 이름([이 사용자의 알려진 업무 흐름]이 있으면 그 이름 그대로, 업무와 무관하면 null)", "known": true, "step": "그 업무의 몇 번째 단계인지 숫자(모르면 null)", "caseKey": "이 업무 건을 구분하는 값(예: '40-01차 라움', '9월 카드매입', 없으면 null)", "decision": "이 화면에서 사람이 내린 판단 1줄(예: '부족분을 라움 대신 초이문에 우선 배정', 없으면 null)"},

  "entities": {
    "customers": ["화면에 실제로 보이는 거래처명"],
    "products": ["화면에 실제로 보이는 품목명"],
    "quantities": [{"item": "품목", "qty": 숫자, "unit": "박스|단|송이 등"}],
    "orderCycle": "차수(예: 37-2차, 없으면 null)",
    "amounts": [화면에 보이는 금액 숫자들]
  },
  "actionDone": "이 화면에서 방금 완료된 동작 (예: 저장, 전송, 조회, 없으면 null)",
  "changeFromPrev": "직전 화면 대비 바뀐 점 1줄 ([직전 화면]이 주어졌을 때만, 없으면 null)",
  "nextLikely": "이 작업 흐름상 사용자가 다음에 할 가능성이 높은 동작 1줄",

  "fields": [
    {
      "name": "필드/항목명",
      "type": "input|button|dropdown|table|text|checkbox",
      "currentValue": "현재 입력된 값 (보이는 경우)",
      "position": "화면 위치 (상단/중앙/하단 + 좌/우)",
      "clickXY": "[x,y] — 위 실제 클릭 좌표 중 이 필드에 떨어진 것(있을 때만, pyautogui 실행 좌표로 씀)",
      "box": "[x0,y0,x1,y1] — 이 이미지에서 이 필드가 차지하는 영역, 이미지 전체를 가로·세로 0~1000 으로 본 정수 좌표(화면에 보일 때만)",
      "order": "사용자가 이 화면에서 이 필드를 다룬 순서 1,2,3…(클릭 좌표 순서·입력 값·직전 화면으로 판단, 다루지 않은 필드는 생략)",
      "dataSource": "kakao|manual|erp|clipboard|unknown",
      "humanRequired": true/false,
      "humanReason": "사람 판단 필요한 이유 (humanRequired가 true일 때만)"
    }
  ],

  "autoAreas": ["자동화 가능한 작업 목록 — 데이터 출처가 명확한 것"],
  "humanAreas": ["반드시 사람이 판단해야 하는 영역 — 의사결정/확인/예외처리"],

  "nenovaAction": "nenova ERP에서 해당하는 화면명 (해당없으면 null)",
  "nenovaInputMap": [
    {
      "field": "nenova 입력 필드명",
      "value": "입력할 값 또는 데이터 출처",
      "source": "kakao_parse|clipboard|manual|formula",
      "automatable": true/false
    }
  ],

  "automationScore": 0.0~1.0,
  "automatable": true/false,
  "automationHint": "자동화 구현 방법 (PAD UI셀렉터 or pyautogui 좌표 or 클립보드)",
  "padPossible": true/false,
  "scriptType": "PAD|pyautogui|clipboard|none"
}

[fields 규칙 — 반드시 지켜라] (2026-10-22: 기록당 칸이 4개 안팎에서 4주째 정체 → 값 있는 칸을 더 받기 위함)
1) 저장/취소/확인/닫기/Don't Save 같은 버튼·대화상자 버튼은 fields 에 넣지 마라. fields 는 값이 적힌 칸(입력칸·셀·선택값·표의 값)만 적는다. 화면 틀(검색창·주소창·파일 목록·리본 메뉴)도 값이 없으면 빼라.
2) 엑셀·전산·웹 표 화면: 보이는 거래처·품목·단가·수량(그리고 차수·금액) 칸을 각각 field 로, currentValue 에 실제 셀 값을 적어라. 보이면 최소 3개 이상. 표가 길면 지금 다루는 행(선택·클릭된 행) 기준.
3) 카톡·WhatsApp·WeChat 대화 화면: 아래 5개 field 를 반드시 이 이름 그대로 넣어라(안 보이면 currentValue null). "방 이름" / "보낸 사람"(마지막 업무 요청을 보낸 사람·업체) / "요청 내용"(품목·수량·차수를 그대로 옮겨 적기) / "첨부 파일명"(보이는 파일·사진 이름) / "내가 보낸 답"(이 사용자가 보낸 마지막 메시지 요지).
4) 값은 화면에 보이는 그대로만 적는다. 추측 금지.

[entities 규칙 — 반드시 지켜라]
entities(거래처·품목·수량·차수·금액)는 화면에 실제로 보이는 것만 적어라. 안 보이면 빈 배열/null로 둬라. **추측·창작 금지** — 이 4개는 nenova 업무의 핵심 키라 허위 값이 들어가면 잘못된 업무 프로파일링으로 이어진다.

[screenKey 규칙 — 반드시 지켜라]
목적: 같은 화면을 다시 보면 반드시 같은 문자열이 나와야 한다. 이게 흔들리면 "이 사람이 어떤 화면을 반복하는가"를 영영 알 수 없다.
형식: 소문자 영문/숫자와 밑줄만. "앱_화면" 두 토막. 예: kakaotalk_chatroom, nenova_order_new, ecount_sales_status, excel_sheet, chrome_page
지켜야 할 것:
- 개별 이름(대화방 이름, 거래처명, 파일명, 차수, 날짜, 사람 이름)은 **screenKey에 절대 넣지 마라**. 그건 screen 필드에만 적어라.
  틀린 예: kakaotalk_honam_group / excel_36choimun_xlsx / nenova_order_20260911
  맞는 예: kakaotalk_chatroom / excel_sheet / nenova_order_new
- 목록/상세/입력/조회처럼 화면 종류가 다르면 뒤 토막으로 구분해라: nenova_order_list vs nenova_order_new
- 판단이 안 서면 뒤 토막을 생략하고 앱 이름만 써라(kakaotalk). 지어내서 세분화하지 마라.

[표(table) 처리 — 숫자를 반드시 꺼내라]
화면에 금액·수량이 담긴 표가 있으면 요약만 하지 말고 아래를 채워라.
표를 "무슨 표인지"만 적으면 나중에 검산이 불가능하다. 실제로 ECOUNT·손익 화면이 이 이유로 전부 검증 불가 상태다.
  "tables": [
    {
      "name": "표 이름(예: 판매현황, 채권잔액)",
      "columns": ["열 이름들"],
      "rows": [["각 칸의 값 — 숫자는 쉼표 없이 숫자로"]],
      "totals": {"열이름": 숫자},
      "truncated": true/false
    }
  ]
- 행이 많으면 **위에서 20행까지만** 담고 truncated를 true로 해라.
- 합계·소계 행이 보이면 rows에 섞지 말고 totals에 따로 적어라(합계를 항목과 같이 더하면 값이 두 배가 된다).
- 숫자는 "1,234원"이 아니라 1234 로 적어라. 읽을 수 없으면 그 칸은 null.
- 표가 없으면 "tables": [] 로 둬라.`;
}

function _parseResult(text) {
  if (!text) return { raw: '' };

  let jsonStr = null;

  // Strategy 1: ```json ... ``` 코드블록에서 추출
  const codeBlock = text.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
  if (codeBlock) jsonStr = codeBlock[1].trim();

  // Strategy 2: 가장 바깥 { ... } 추출
  if (!jsonStr) {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) jsonStr = m[0];
  }

  if (jsonStr) {
    // Claude가 프롬프트 템플릿 힌트를 그대로 넣는 문제 수정
    const cleaned = jsonStr
      .replace(/:\s*true\/false/g, ': true')              // "true/false" → true
      .replace(/:\s*(\d+\.?\d*)~(\d+\.?\d*)/g, ': $1')   // "0.0~1.0" → 0.0
      .replace(/,\s*([}\]])/g, '$1')                       // trailing comma
      .replace(/\/\/[^\n]*/g, '')                           // line comment
      .replace(/\/\*[\s\S]*?\*\//g, '');                    // block comment

    try { return JSON.parse(cleaned); } catch {}
    try { return JSON.parse(jsonStr); } catch {}
  }

  // Strategy 3: 전체 텍스트를 JSON으로 시도
  try { return JSON.parse(text.trim()); } catch {}

  // 실패 — 디버깅용 원본 2000자 보존
  return { raw: text.substring(0, 2000) };
}

// ── [모델 라우터] 화면 가치별 모델 선택 — 사용량 절감 ─────────────────────────
// 핵심 업무화면(nenova·ECOUNT·주문/출고·엑셀 등)=고급(Sonnet), 나머지=경량(Haiku).
// VISION_MODEL_ROUTER=off 로 끄면 단일 모델(VISION_CLI_MODEL/기본).
const MODEL_HIGH = process.env.VISION_MODEL_HIGH || 'sonnet';
const MODEL_BULK = process.env.VISION_MODEL_BULK || 'haiku';
const ROUTER_ON  = process.env.VISION_MODEL_ROUTER !== 'off';
// [2026-07-17 A1] 카톡(kakao)도 고가치 승격 — 회사 주문·발주·배송·거래처 정보가 카톡에 실려 옴.
// 라우터는 앱명만 보므로 카톡은 앱명(kakao/카카오/카톡)으로 잡아 Sonnet 처리(정확도↑).
// [2026-07-30 1A] 커버리지 확대 — 화훼·무역 업무화면(구글시트/문서·송장/배송·매출입·꽃상품 등)도
// Sonnet으로 → fields+clickXY 커버리지↑(골모드 좌표). 카톡(A1)에 이어 업무 콘텐츠 키워드 추가.
const HIGH_VALUE_RE = new RegExp(process.env.VISION_HIGH_VALUE_RE || 'nenova|ecount|이카운트|화훼|주문|출고|발주|견적|재고|erp|excel|엑셀|정산|채권|채무|무역|통관|검수|분배|kakao|카카오|카톡|sheets|docs|스프레드시트|구글시트|송장|배송|운송|택배|invoice|인보이스|명세|청구|입금|출금|송금|결제|매출|매입|카네이션|carnation|화환|장미|거래처|납품|수주', 'i');
const API_MODEL_ID = { sonnet: 'claude-sonnet-4-20250514', haiku: 'claude-haiku-4-5-20251001' };
function pickModel(ctx) {
  if (ctx && ctx.forceModel) return ctx.forceModel; // 로컬 폴더 모드: 메타데이터 없어 라우팅 불가 → 명시 모델
  if (!ROUTER_ON) return process.env.VISION_CLI_MODEL || null;
  const hay = ((ctx && ctx.name) || '') + ' ' + ((ctx && ctx.windowTitle) || '');
  return HIGH_VALUE_RE.test(hay) ? MODEL_HIGH : MODEL_BULK;
}

// ── Claude CLI 분석 (Max 구독 — API 키 불필요) ───────────────────────────────
async function visionCli(base64, ctx, model) {
  const tmpFile = path.join(TEMP_DIR, `cap-${Date.now()}.${String(base64).startsWith('/9j/') ? 'jpg' : 'png'}`); // 백필 썸네일=JPEG
  fs.writeFileSync(tmpFile, Buffer.from(base64, 'base64'));
  // CLI는 프롬프트에 파일 경로를 포함하면 Read 도구로 이미지 인식
  const prompt = `${tmpFile} ${_buildPrompt(ctx)}`;

  // [해독 병렬화] 전 구간 직렬락 → cli-gate 로 교체: 평상시 ORBIT_CLI_PARALLEL까지 동시,
  // 토큰 만료 임박 구간만 직렬 리프레시(회전 토큰 보존). 401/invalid_grant 감지 시 자동 병렬 1 강등.
  const _gate = require('../src/cli-gate');
  await _gate.acquire();
  return new Promise((resolve) => {
    // [2026-11-19] 끝나지 않는 호출 방지: execFile 의 timeout 은 claude.exe 본체만 죽이고, 손자 프로세스가
    // 출력 파이프를 쥐고 있으면 콜백이 영영 안 와서 게이트 자리·_spoolBusy 가 풀리지 않아 워커가 무기한 멈춘다
    // (스풀 워커 11/18 23:52 이후 로그 정지, 코드 갱신 재기동도 막힘). 콜백과 무관한 하드 타이머로 PID 트리를 끊고 결과 null 로 마감.
    let _settled = false;
    let _child = null;
    let _hard = null;
    const _finish = (val) => {
      if (_settled) return;
      _settled = true;
      if (_hard) clearTimeout(_hard);
      try { fs.unlinkSync(tmpFile); } catch {}
      _gate.release();
      resolve(val);
    };
    try {
      // VISION_CLI_MODEL로 모델 지정(예: sonnet / haiku). 미설정 시 CLI 계정 기본모델.
      const _args = ['-p', prompt, '--allowedTools', 'Read', '--add-dir', TEMP_DIR];
      const _m = model || process.env.VISION_CLI_MODEL;
      if (_m) _args.push('--model', _m);
      _child = execFile(CLAUDE_CLI, _args,
        { timeout: 120000, maxBuffer: 2 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
        if (err) {
          _gate.detectAuthFailure((err.message || '') + ' ' + String(stdout || '')); // 자격증명 이상이면 전 워커 병렬 1 강등
          console.warn(`  CLI 분석 실패: ${String(err.message || '').slice(0, 200)}`); _finish(null); return;
        }
        _finish(_parseResult(String(stdout)));
      });
      _hard = setTimeout(() => {
        console.warn('  CLI 분석 강제 마감: 150초 무응답 — 해당 호출의 프로세스 트리만 종료');
        try {
          if (_child && _child.pid) {
            if (process.platform === 'win32') execFile('taskkill', ['/PID', String(_child.pid), '/T', '/F'], { windowsHide: true }, () => {});
            else _child.kill('SIGKILL');
          }
        } catch {}
        _finish(null);
      }, 150000);
    } catch (e) {
      console.warn(`  CLI 호출 시작 실패: ${e.message}`); _finish(null); // 동기 예외여도 게이트 자리 반납
    }
  });
}

// ── Claude API 분석 (API 키 사용) ─────────────────────────────────────────────
async function visionApi(base64, ctx, model) {
  const prompt = _buildPrompt(ctx);
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: (model && (API_MODEL_ID[model] || model)) || process.env.VISION_API_MODEL || 'claude-sonnet-4-20250514', max_tokens: 1536,
      messages: [{ role:'user', content:[
        { type:'image', source:{ type:'base64', media_type:'image/png', data:base64 } },
        { type:'text', text:prompt },
      ]}],
    });
    const req = https.request({ hostname:'api.anthropic.com', path:'/v1/messages', method:'POST', timeout:60000,
      headers:{ 'Content-Type':'application/json', 'x-api-key':ANTHROPIC_KEY, 'anthropic-version':'2023-06-01', 'Content-Length':Buffer.byteLength(body) },
    }, res => {
      let d=''; res.on('data', c=>d+=c);
      res.on('end', ()=>{
        try { resolve(_parseResult(JSON.parse(d).content?.[0]?.text)); }
        catch(e) { reject(e); }
      });
    }); req.on('error', reject); req.write(body); req.end();
  });
}

// [2026-11-05] 스킵 사유 이벤트 — 왜 안 읽었는지가 콘솔에만 남아 사람별 분포 집계가 불가했던 문제.
// 이미지 없이 메타만 보내는 초경량 이벤트(screen.skipped). 그래프 NOISE_TYPES 라 화면 오염 없음.
function _emitSkipEvent(reason, it) {
  try {
    it = it || {};
    const payload = JSON.stringify({ events: [{
      id: `vskip-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      type: 'screen.skipped', source: 'vision-worker',
      sessionId: `daemon-${it.hostname || ''}`,
      userId: it.userId || undefined,
      timestamp: it.ts || new Date().toISOString(),
      data: { hostname: it.hostname || '', app: it.app || '', windowTitle: String(it.windowTitle || '').slice(0, 60), trigger: it.trigger || '', reason: String(reason || '') },
    }] });
    const u = new URL('/api/hook', ORBIT_SERVER);
    const mod = u.protocol === 'https:' ? https : http;
    const h = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
    if (ORBIT_TOKEN) h['Authorization'] = 'Bearer ' + ORBIT_TOKEN;
    const r = mod.request({ hostname: u.hostname, port: u.port || 443, path: u.pathname, method: 'POST', headers: h, timeout: 10000 }, res => res.resume());
    r.on('error', () => {}); r.write(payload); r.end();
  } catch {}
}

// ── 결과 유효성 검사 ─────────────────────────────────────────────────────────
function _isValidResult(result) {
  if (!result) return false;
  if (result.raw !== undefined && !result.app) return false; // 파싱 실패
  return !!(result.app || result.activity || result.screen);
}

// OCR-only 판정건: 텍스트를 screen.ocr 이벤트로 보존(Claude 미호출). enforce(on) 모드에서만 호출.
function _emitOcrEvent(ctx, ocrText) {
  try {
    ctx = ctx || {};
    const payload = JSON.stringify({ events: [{
      id: `ocr-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      type: 'screen.ocr', source: 'vision-worker-ocr',
      sessionId: ctx.sessionId || `daemon-${ctx.hostname || ''}`,
      userId: ctx.userId || undefined,
      timestamp: ctx.ts || new Date().toISOString(),
      data: {
        hostname: ctx.hostname || '', app: ctx.name || '', windowTitle: ctx.windowTitle || '',
        originalCaptureId: ctx.captureId || undefined,
        ocrText: (ocrText || '').slice(0, 8000), route: 'ocr',
      },
    }] });
    const u = new URL('/api/hook', ORBIT_SERVER);
    const mod = u.protocol === 'https:' ? https : http;
    const h = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
    if (ORBIT_TOKEN) h['Authorization'] = 'Bearer ' + ORBIT_TOKEN;
    const r = mod.request({ hostname: u.hostname, port: u.port || 443, path: u.pathname, method: 'POST', headers: h, timeout: 10000 }, res => res.resume());
    r.on('error', () => {}); r.write(payload); r.end();
  } catch {}
}

// ── Codex CLI 분석 (VISION_CLI_PROVIDER=codex) ───────────────────────────────
const _CODEX_RATE_LIMIT_RE = /\b429\b|rate[_\s-]?limit|too many requests|quota exceeded|usage_limit_reached/i;
const _codexRunStats = {
  target: 0,
  attempted: 0,
  succeeded: 0,
  failed: 0,
  rateLimited: 0,
  jsonParsed: 0,
  screenKeyCount: 0,
  activityCount: 0,
  extractedCount: 0,
  durationsSec: [],
  errors: {},
  lastStopReason: null,
  startedAt: 0,
};
function _resetCodexRunStats(target) {
  _codexRunStats.target = target || 0;
  _codexRunStats.attempted = 0;
  _codexRunStats.succeeded = 0;
  _codexRunStats.failed = 0;
  _codexRunStats.rateLimited = 0;
  _codexRunStats.jsonParsed = 0;
  _codexRunStats.screenKeyCount = 0;
  _codexRunStats.activityCount = 0;
  _codexRunStats.extractedCount = 0;
  _codexRunStats.durationsSec = [];
  _codexRunStats.errors = {};
  _codexRunStats.lastStopReason = null;
  _codexRunStats.startedAt = Date.now();
}
function _recordCodexError(errType) {
  const k = String(errType || 'unknown');
  _codexRunStats.errors[k] = (_codexRunStats.errors[k] || 0) + 1;
}
function _printCodexSummary() {
  const s = _codexRunStats;
  const ds = s.durationsSec;
  const minS = ds.length ? Math.min(...ds).toFixed(1) : '0.0';
  const maxS = ds.length ? Math.max(...ds).toFixed(1) : '0.0';
  const avgS = ds.length ? (ds.reduce((a, b) => a + b, 0) / ds.length).toFixed(1) : '0.0';
  const totalS = s.startedAt ? ((Date.now() - s.startedAt) / 1000).toFixed(1) : '0.0';
  const errSummary = Object.keys(s.errors).length ? ` · 오류=${JSON.stringify(s.errors)}` : '';
  const stopInfo = s.lastStopReason ? ` · 멈춤사유=${s.lastStopReason}` : '';
  console.log(
    `[codex-vision] 요약: 시도 ${s.attempted}건 · 성공 ${s.succeeded} · 실패 ${s.failed} · 429 ${s.rateLimited}` +
    ` · JSON파싱 ${s.jsonParsed}/${s.attempted} · screenKey ${s.screenKeyCount}/${s.attempted}` +
    ` · activity ${s.activityCount}/${s.attempted} · 추출항목 ${s.extractedCount}/${s.attempted}` +
    ` · 소요 min=${minS}s avg=${avgS}s max=${maxS}s total=${totalS}s${errSummary}${stopInfo}`
  );
}

function _runCodexExecOnce(imgPath, prompt, opts) {
  const model = (opts && opts.model) || CODEX_VISION_MODEL;
  const timeoutMs = (opts && opts.timeoutMs) || 150000;
  const codexBin = (opts && opts.codexCli) || CODEX_CLI;
  const outFile = (opts && opts.outFile) || path.join(TEMP_DIR, `codex-out-${Date.now()}-${Math.floor(Math.random() * 1e6)}.txt`);

  return new Promise((resolve) => {
    if (!codexBin) {
      resolve({ ok: false, rateLimited: false, errorType: 'no_cli', error: 'Codex CLI를 찾을 수 없음', text: '' });
      return;
    }
    const args = [
      'exec',
      '--ephemeral',
      '--skip-git-repo-check',
      '--ignore-user-config',
      '--ignore-rules',
      '-s', 'read-only',
      '-m', model,
      '-c', 'model_reasoning_effort="low"',
      '-i', imgPath,
      '-o', outFile,
      '-',
    ];
    let settled = false;
    let child = null;
    let hard = null;
    let stdout = '';
    let stderr = '';

    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (hard) clearTimeout(hard);
      try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch {}
      resolve(res);
    };

    try {
      child = spawn(codexBin, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      child.stdout.on('data', (c) => { if (stdout.length < 2 * 1024 * 1024) stdout += c.toString('utf8'); });
      child.stderr.on('data', (c) => { if (stderr.length < 512 * 1024) stderr += c.toString('utf8'); });
      child.stdin.on('error', () => {});
      child.stdin.end(String(prompt || ''), 'utf8');

      child.on('error', (err) => {
        finish({ ok: false, rateLimited: false, errorType: 'spawn_error', error: String(err.message || '').slice(0, 200), text: '' });
      });

      child.on('close', (code) => {
        let outText = '';
        try {
          if (fs.existsSync(outFile)) outText = fs.readFileSync(outFile, 'utf8').trim();
        } catch {}
        if (!outText && stdout.trim()) outText = stdout.trim();

        const combinedErr = `${stderr}\n${stdout}`;
        const rateLimited = _CODEX_RATE_LIMIT_RE.test(combinedErr);
        if (code !== 0 && !outText) {
          finish({
            ok: false,
            rateLimited,
            errorType: rateLimited ? 'rate_limit_429' : `exit_${code}`,
            error: (stderr || stdout || `exit ${code}`).trim().slice(0, 240),
            text: '',
          });
          return;
        }
        if (rateLimited && !outText) {
          finish({ ok: false, rateLimited: true, errorType: 'rate_limit_429', error: '429/rate-limit 응답', text: '' });
          return;
        }
        finish({ ok: true, rateLimited: false, errorType: null, error: null, text: outText });
      });

      hard = setTimeout(() => {
        console.warn(`  [codex-vision] 강제 마감: ${Math.round(timeoutMs / 1000)}초 무응답 — 프로세스 트리 종료`);
        try {
          if (child && child.pid) {
            if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
            else child.kill('SIGKILL');
          }
        } catch {}
        finish({ ok: false, rateLimited: false, errorType: 'timeout', error: `${Math.round(timeoutMs / 1000)}초 타임아웃`, text: '' });
      }, timeoutMs);
    } catch (e) {
      finish({ ok: false, rateLimited: false, errorType: 'spawn_exception', error: String(e.message || '').slice(0, 200), text: '' });
    }
  });
}

async function visionCodexCli(imgPath, prompt, opts = {}) {
  const maxRetries = Number.isFinite(opts.maxRetries) ? opts.maxRetries : 2;
  const baseBackoffMs = Number.isFinite(opts.baseBackoffMs) ? opts.baseBackoffMs : 5000;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (_isCodexHold()) {
      _codexRunStats.lastStopReason = 'codex-hold';
      console.warn('  [codex-vision] 멈춤 사유: 수동 홀드(codex-hold 파일)');
      return null;
    }
    const r = await _runCodexExecOnce(imgPath, prompt, opts);
    if (r.ok && r.text) {
      return _parseResult(r.text);
    }
    if (r.rateLimited) {
      _codexRunStats.rateLimited++;
      _recordCodexError('rate_limit_429');
      _codexRunStats.lastStopReason = '429/rate-limit';
      if (attempt < maxRetries) {
        const waitMs = baseBackoffMs * Math.pow(3, attempt);
        console.warn(`  [codex-vision] 429/한도 감지 — ${Math.round(waitMs / 1000)}초 지수 백오프 후 재시도 (${attempt + 1}/${maxRetries})`);
        await new Promise((res) => setTimeout(res, waitMs));
        continue;
      }
      console.warn('  [codex-vision] 멈춤 사유: 429/rate-limit 재시도 한도 초과');
      return null;
    }
    _recordCodexError(r.errorType || 'exec_failed');
    console.warn(`  [codex-vision] CLI 실패(${r.errorType}): ${String(r.error || '').slice(0, 180)}`);
    return null;
  }
  return null;
}

async function visionCodexAnalyze(base64, ctx, model) {
  const ext = String(base64).startsWith('/9j/') ? 'jpg' : 'png';
  const tmpFile = path.join(TEMP_DIR, `cap-codex-${Date.now()}-${Math.floor(Math.random() * 1e6)}.${ext}`);
  try {
    fs.writeFileSync(tmpFile, Buffer.from(base64, 'base64'));
    const prompt = _buildPrompt(ctx);
    return await visionCodexCli(tmpFile, prompt, { model: model || CODEX_VISION_MODEL });
  } finally {
    try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch {}
  }
}

// ── 통합 분석 함수 (1회 재시도 포함) ─────────────────────────────────────────
async function visionAnalyze(base64, ctx) {
  await _refreshWfCatalog(); await _refreshUidName();
  if (IS_CODEX_PROVIDER) {
    if (!CODEX_CLI) throw new Error('Codex CLI 필요 (VISION_CLI_PROVIDER=codex)');
    if (_isCodexHold()) { _codexRunStats.lastStopReason = 'codex-hold'; return null; }
  }
  const analyze = IS_CODEX_PROVIDER ? visionCodexAnalyze : (USE_CLI ? visionCli : ANTHROPIC_KEY ? visionApi : null);
  if (!analyze) throw new Error('Claude CLI 또는 ANTHROPIC_API_KEY 필요');

  // ── OCR 트리아지 (env VISION_OCR_TRIAGE=shadow|on, 기본 off) ─────────────────
  // shadow: 분류·집계만(Claude는 그대로 호출 → 손실0 실측). on: OCR판정건은 Claude 스킵.
  const _tmode = _ocrTriage.mode();
  let _triageText = null; // Vision 결과가 나오면 그걸 라벨로 되먹임(judge kNN 학습) — 규칙만으론 0.8%만 OCR로 가는 실측(9/17~) 때문
  if (_tmode !== 'off') {
    try {
      const _ocr = await _ocrTriage.ocrExtract(base64);
      const _dec = await _ocrTriage.classifyJudged(ctx, _ocr); // judge 계층(캐시→규칙→로컬 kNN), 결정 로그 ~/.orbit/judge-log.jsonl
      _triageText = _ocrTriage.triageText(ctx, _ocr);
      _ocrTriage.tally(_dec, ctx);
      if (_dec.route === 'ocr') {
        console.log(`  [ocr-triage:${_tmode}] OCR-only ← ${((ctx && ctx.name) || '').slice(0, 24)} (${_dec.reason}, ${_dec.by} ${_dec.confidence}, ${_ocr.wordCount}단어)`);
        if (_tmode === 'on') {
          _emitOcrEvent(ctx, _ocr.text);   // 텍스트 보존(screen.ocr), Claude 미호출
          return null;                     // 호출측은 null=스킵으로 처리
        }
      }
    } catch (e) { console.warn(`  [ocr-triage] 실패(무시, Vision 진행): ${e.message}`); }
  }

  const model = IS_CODEX_PROVIDER ? CODEX_VISION_MODEL : pickModel(ctx);
  if (!IS_CODEX_PROVIDER && ROUTER_ON) console.log(`  [모델] ${model || '기본'} ← ${((ctx && ctx.name) || '').slice(0, 24)}`);

  const t0 = Date.now();
  let result = await analyze(base64, ctx, model);
  if (_isValidResult(result)) {
    if (IS_CODEX_PROVIDER) _noteCodexAttempt(result, (Date.now() - t0) / 1000);
    _ocrTriage.feedback(_triageText, result);
    return result;
  }

  // 1회 재시도 (Codex 홀드/429 중단 시 재시도 생략)
  if (!IS_CODEX_PROVIDER || (!_isCodexHold() && _codexRunStats.lastStopReason !== '429/rate-limit')) {
    console.log('  ⟳ 빈 결과 — 1회 재시도');
    await new Promise(r => setTimeout(r, 3000));
    result = await analyze(base64, ctx, model);
    if (_isValidResult(result)) {
      if (IS_CODEX_PROVIDER) _noteCodexAttempt(result, (Date.now() - t0) / 1000);
      _ocrTriage.feedback(_triageText, result);
      return result;
    }
  }

  if (IS_CODEX_PROVIDER) {
    if (result && result.raw !== undefined) _recordCodexError('json_parse_fail');
    _noteCodexAttempt(null, (Date.now() - t0) / 1000);
  }
  console.warn(`  ✗ 재시도 후에도 빈 결과 (${ctx.hostname}/${ctx.name})`);
  return null;
}

function _noteCodexAttempt(result, elapsedSec) {
  const s = _codexRunStats;
  s.attempted++;
  s.durationsSec.push(elapsedSec);
  const ok = !!result;
  if (ok) {
    s.succeeded++;
    if (result.raw === undefined) s.jsonParsed++;
    if (result.screenKey && typeof result.screenKey === 'string') s.screenKeyCount++;
    if (result.activity && typeof result.activity === 'string') s.activityCount++;
    const hasFields = Array.isArray(result.fields) && result.fields.length > 0;
    const ent = result.entities || {};
    const hasEntities = (Array.isArray(ent.customers) && ent.customers.length > 0)
      || (Array.isArray(ent.products) && ent.products.length > 0)
      || (Array.isArray(ent.quantities) && ent.quantities.length > 0)
      || (Array.isArray(ent.amounts) && ent.amounts.length > 0)
      || !!ent.orderCycle;
    const hasTables = Array.isArray(result.tables) && result.tables.length > 0;
    if (hasFields || hasEntities || hasTables) s.extractedCount++;
  } else {
    s.failed++;
  }
  const denom = s.target || s.attempted;
  const pct = denom ? Math.min(100, Math.round((s.attempted / denom) * 100)) : 0;
  console.log(`[codex-vision] ${s.attempted}/${denom} (${pct}%) ${ok ? '완료' : '실패'} (${elapsedSec.toFixed(1)}s)`);
}

// ── 결과 서버 전송 ────────────────────────────────────────────────────────────
async function sendToServer(cap, analysis, base64Thumbnail) {
  const eventData = { fileId:cap.id, filename:cap.name, hostname:cap.hostname, ...analysis };
  // 썸네일 포함 (100KB 이하로 리사이즈 — 원본의 처음 부분)
  if (base64Thumbnail) {
    // base64 이미지의 앞 100KB만 전송 (썸네일 용도)
    eventData.thumbnail = await _makeThumb(base64Thumbnail);  // 전체 화면 축소(잘라내기 아님)
  }
  const payload = JSON.stringify({ events:[{
    id:`vision-${Date.now()}-${cap.id.substring(0,6)}`, type:'screen.analyzed', source:'vision-worker',
    sessionId:`daemon-${cap.hostname}`, timestamp:cap.ts || new Date().toISOString(),
    data: eventData,
  }] });
  return new Promise(resolve => {
    const url = new URL('/api/hook', ORBIT_SERVER);
    const mod = url.protocol === 'https:' ? https : http;
    const h = { 'Content-Type':'application/json', 'Content-Length':Buffer.byteLength(payload) };
    if (ORBIT_TOKEN) h['Authorization'] = 'Bearer ' + ORBIT_TOKEN;
    const req = mod.request({ hostname:url.hostname, port:url.port||443, path:url.pathname, method:'POST', headers:h, timeout:10000 }, res => {
      res.resume(); resolve(res.statusCode < 300);
    }); req.on('error', ()=>resolve(false)); req.write(payload); req.end();
  });
}

// ── Google Sheets 저장 ──────────────────────────────────────────────────────
let _sheetsId = null;

async function _ensureVisionSheet(token) {
  if (_sheetsId) return _sheetsId;

  // 기존 "Vision 분석" 시트 검색
  try {
    const q = encodeURIComponent("name='Orbit AI Vision 분석' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false");
    const search = await gApi('GET', `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&orderBy=modifiedTime+desc&pageSize=1`, token);
    if (search.files && search.files.length > 0) {
      _sheetsId = search.files[0].id;
      console.log(`[vision] 기존 Sheets 발견: ${_sheetsId}`);
      return _sheetsId;
    }
  } catch {}

  // 새 스프레드시트 생성 (Sheets API 스코프 토큰 필요)
  const sheetsToken = await _getSheetsToken();
  const result = await gApi('POST', 'https://sheets.googleapis.com/v4/spreadsheets', sheetsToken, {
    properties: { title: 'Orbit AI Vision 분석' },
    sheets: [{ properties: { title: 'Vision 분석', index: 0 } }],
  });
  _sheetsId = result.spreadsheetId;
  console.log(`[vision] 새 Sheets 생성: ${_sheetsId}`);

  // 폴더로 이동
  if (_gFolder) {
    try { await gApi('PATCH', `https://www.googleapis.com/drive/v3/files/${_sheetsId}?addParents=${_gFolder}&fields=id`, token); } catch {}
  }

  // dlaww584@gmail.com에 공유
  try {
    await gApi('POST', `https://www.googleapis.com/drive/v3/files/${_sheetsId}/permissions`, sheetsToken, {
      type: 'user', role: 'writer', emailAddress: 'dlaww584@gmail.com',
    });
    console.log('[vision] Sheets 공유 완료: dlaww584@gmail.com');
  } catch (e) { console.warn('[vision] Sheets 공유 실패:', e.message); }

  // 헤더 행 추가
  try {
    const hUrl = `https://sheets.googleapis.com/v4/spreadsheets/${_sheetsId}/values/${encodeURIComponent('Vision 분석!A1')}?valueInputOption=RAW`;
    await gApi('PUT', hUrl, sheetsToken, {
      range: 'Vision 분석!A1', majorDimension: 'ROWS',
      values: [['시간', '호스트', '파일명', '앱', '화면', '활동', '자동화가능', '자동화힌트', '카테고리']],
    });
  } catch (e) { console.warn('[vision] 헤더 기록 실패:', e.message); }

  return _sheetsId;
}

let _sheetsToken = null, _sheetsTokenExp = 0;

async function _getSheetsToken() {
  if (_sheetsToken && Date.now() < _sheetsTokenExp) return _sheetsToken;
  const now = Math.floor(Date.now() / 1000);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg:'RS256', typ:'JWT' })}.${b64({
    iss: _gCred.client_email,
    scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.file',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600,
  })}`;
  const sign = crypto.createSign('RSA-SHA256'); sign.update(unsigned);
  const jwt = `${unsigned}.${sign.sign(_gCred.private_key, 'base64url')}`;
  const body = `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`;
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname:'oauth2.googleapis.com', path:'/token', method:'POST',
      headers:{ 'Content-Type':'application/x-www-form-urlencoded', 'Content-Length':Buffer.byteLength(body) } }, res => {
      let d=''; res.on('data', c=>d+=c); res.on('end', ()=>{
        const p = JSON.parse(d); _sheetsToken = p.access_token; _sheetsTokenExp = Date.now() + 3500000; resolve(_sheetsToken);
      });
    }); req.on('error', reject); req.write(body); req.end();
  });
}

async function saveToSheets(cap, analysis) {
  try {
    const driveToken = await gToken();
    const sheetId = await _ensureVisionSheet(driveToken);
    const sheetsToken = await _getSheetsToken();

    const ts = cap.ts ? new Date(cap.ts).toLocaleString('ko-KR') : new Date().toLocaleString('ko-KR');
    const row = [
      ts,
      cap.hostname || '',
      cap.name || '',
      analysis.app || '',
      analysis.screen || '',
      analysis.activity || '',
      analysis.automatable ? '가능' : '불가',
      analysis.automationHint || '',
      analysis.workCategory || '',
    ];

    const appendUrl = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent('Vision 분석!A:I')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
    await gApi('POST', appendUrl, sheetsToken, {
      range: 'Vision 분석!A:I', majorDimension: 'ROWS', values: [row],
    });
    console.log(`  → Sheets 저장 완료`);
    return true;
  } catch (e) {
    console.warn(`  → Sheets 저장 실패: ${e.message}`);
    return false;
  }
}

// ── 메인 루프 ─────────────────────────────────────────────────────────────────
async function processBatch() {
  try {
    const caps = await findCaptures();
    if (!caps.length) return 0;
    console.log(`[vision] 미분석: ${caps.length}건`);
    const token = await gToken();
    let done = 0;
    for (const cap of caps.slice(0, 5)) {
      try {
        console.log(`[vision] ${cap.hostname}/${cap.name}`);
        const b64 = await gDownload(cap.id, token);
        // 빈 파일(0바이트) 감지 → Drive에서 삭제 후 스킵
        if (!b64 || b64.length < 100) {
          console.warn(`  ✗ 빈 파일(${b64?.length || 0}바이트) — Drive 삭제: ${cap.name}`);
          try { await gApi('DELETE', `https://www.googleapis.com/drive/v3/files/${cap.id}`, token, null); } catch {}
          continue;
        }
        // [E1+] Drive 모드에도 중복/빈화면 컷(기존 누락) — Claude 호출 전 스킵해 사용량 절감
        if (await _isDupFrame(b64, `drive|${cap.hostname || ''}`)) {
          console.log(`  ⇢ 중복/빈화면 스킵(Drive): ${cap.name}`);
          try { await gApi('DELETE', `https://www.googleapis.com/drive/v3/files/${cap.id}`, token, null); } catch {}
          continue;
        }
        const result = await visionAnalyze(b64, cap);
        if (!result) { console.warn(`  ✗ 분석 실패 — 스킵: ${cap.name}`); continue; }
        console.log(`  → ${result.app}: ${result.activity?.substring(0,50)}`);
        await sendToServer(cap, result, b64);
        await saveToSheets(cap, result);
        // 분석 완료 마킹 후 Drive에서 파일 삭제
        await gApi('DELETE', `https://www.googleapis.com/drive/v3/files/${cap.id}`, token, null);
        console.log(`  → Drive 파일 삭제 완료: ${cap.name}`);
        done++;
        await new Promise(r => setTimeout(r, 2000));
      } catch (e) { console.warn(`  실패: ${e.message}`); }
    }
    return done;
  } catch (e) { console.error('[vision] 에러:', e.message); return 0; }
}

// ── 서버 큐 모드: /api/vision/queue에서 이미지 가져와 CLI 분석 ───────────────
async function processServerQueue() {
  if (_pqBusy) return 0;
  const q = await _checkProviderQuota('vision-queue', 30);
  if (q.pause) return 0;
  _pqBusy = true;
  try {
    const url = new URL('/api/vision/queue', ORBIT_SERVER);
    url.searchParams.set('n', String(QUEUE_BATCH_N)); // 사용자별 라운드로빈 배치 크기(서버측 상한 40)
    const mod = url.protocol === 'https:' ? https : http;
    const h = {}; if (ORBIT_TOKEN) h['Authorization'] = 'Bearer ' + ORBIT_TOKEN;

    const queueData = await new Promise((resolve) => {
      const req = mod.get({ hostname: url.hostname, port: url.port || 443, path: url.pathname + url.search, headers: h, timeout: 15000 }, (res) => {
        let d = ''; res.on('data', c => d += c);
        res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve({ batch: [] }); } });
      });
      req.on('error', () => resolve({ batch: [] }));
      req.end();
    });

    const batch = queueData.batch || [];
    // 주간(--night) — 큐 이미지를 디스크에 보관만 (CLI 비용 0). 큐는 비워 서버 메모리 보호. 분석은 야간.
    if (NIGHT_MODE && !_isNight() && !FLUSH) {
      for (const item of batch) if (item.imageBase64) _savePending(item);
      if (batch.length) console.log(`[vision-collect] 주간 보관 ${batch.length}건 (분석 ${NIGHT_START}시~, 누적 ${_pendingCount()}건)`);
      return batch.length;
    }
    // 야간(또는 일반 모드) — 디스크 누적분을 큐와 합쳐 처리
    let pending = [];
    if (NIGHT_MODE || FLUSH) {
      try {
        pending = fs.readdirSync(PENDING_DIR).filter(f => f.endsWith('.json')).slice(0, 15)
          .map(f => { try { const it = JSON.parse(fs.readFileSync(path.join(PENDING_DIR, f), 'utf8')); it.__pf = path.join(PENDING_DIR, f); return it; } catch { try { fs.unlinkSync(path.join(PENDING_DIR, f)); } catch {} return null; } })
          .filter(Boolean);
      } catch {}
    }
    let work = [...batch, ...pending];
    if (!work.length) return 0;
    // ── 트리아지: 분석 가치 없는 캡처 선별 컷 (같은 사람·앱·창을 3분 내 재분석 금지 — 화면 안 바뀜) ──
    // 목적: CLI 처리량을 "새 정보가 있는 화면"에만 쓴다. 백로그의 대부분이 동일화면 반복 캡처.
    // [2026-07-13] 10분→3분 완화: 작업세션 판정(/api/vision/task-sessions)이 "10분 내 분석 3장+"를
    // 요구하는데, 큐 항목의 app·windowTitle이 빈 값이 많아 유저당 키 1개로 뭉개짐 → 10분 컷이면
    // 유저당 최대 1장/10분이라 세션이 구조적으로 형성 불가. 3분 컷 = 유저·키당 최대 3~4장/10분.
    // [선별] 전환/입력 트리거 상위 → 동순위면 최신 우선(루틴 파악 가치 최대)
    work.sort((a, b) => (_prefilter.triggerRank(a.trigger) - _prefilter.triggerRank(b.trigger)) || (new Date(b.ts || 0) - new Date(a.ts || 0)));
    const before = work.length;
    work = work.filter(item => {
      // [선별] 메타만으로 비업무/저정보 화면 컷(Claude $0). 업무 키워드 있으면 통과.
      const _pf = _prefilter.evaluate(item.app, item.windowTitle, item.trigger);
      if (_pf.skip) { _emitSkipEvent(_pf.reason, item); if (item.__pf) { try { fs.unlinkSync(item.__pf); } catch {} } return false; }
      // [조작 기반 선별] 같은 창 반복은 그 사이 조작(클릭·타이핑·스크롤)이 있어야 유지, 무조작이면 누락.
      // 제목이 바뀌면 새 키 → 1장 해독. (기존 3분 시간컷을 조작 기준으로 통일)
      // [2026-11-05] 제목 정규화(normTitle): 시각·알림숫자만 달라진 제목이 새 키로 전부 통과하던 누수 차단
      const key = `${item.userId || item.hostname}|${item.app || ''}|${_prefilter.normTitle(item.windowTitle)}`;
      const itemMs = new Date(item.ts || Date.now()).getTime();
      const _op = _prefilter.selectByOperation(key, item.trigger, item, itemMs);
      if (_op.skip) { _emitSkipEvent(_op.reason, item); if (item.__pf) { try { fs.unlinkSync(item.__pf); } catch {} } return false; }
      return true;
    });
    const cut = before - work.length;
    console.log(`[vision-queue] 처리 ${work.length}건 (트리아지 컷 ${cut}, 큐:${batch.length} 누적:${pending.length}, 대기:${queueData.pending || 0}) · ${_prefilter.logLine()}`);

    let done = 0;
    let attempted = 0;
    for (const item of work) {
      if (VISION_LIMIT > 0 && attempted >= VISION_LIMIT) break;
      try {
        if (!item.imageBase64) { console.warn('  이미지 없음, 스킵'); continue; }
        attempted++;
        console.log(`[vision-queue] ${item.hostname}/${item.app}: ${item.windowTitle || ''}`);

        const result = await visionAnalyze(item.imageBase64, {
          hostname: item.hostname, name: item.app || 'capture', windowTitle: item.windowTitle || '',
          recentClicks: item.recentClicks,  // [골:실행좌표 융합] 서버 큐가 첨부한 직전 클릭들
          userId: item.userId, prevSummary: _getPrevSummary(item.userId || item.hostname, new Date(item.ts || Date.now()).getTime()),
        });
        if (!result) continue;

        console.log(`  → ${result.app}: ${(result.activity || '').substring(0, 50)}`);
        _notePrevSummary(item.userId || item.hostname, result.screen, result.activity, new Date(item.ts || Date.now()).getTime(), result);

        // screen.analyzed 이벤트로 서버에 전송 (분석 결과 전체 포함)
        const payload = JSON.stringify({ events: [{
          id: `vision-cli-${Date.now()}-${done}`, type: 'screen.analyzed', source: 'vision-cli-worker',
          sessionId: item.sessionId, userId: item.userId,
          timestamp: item.ts || new Date().toISOString(),
          data: {
            hostname: item.hostname,
            originalCaptureId: item.id,
            ...result,
            ..._whereCtx(item),
            app: result.app || item.app || '',
            // 썸네일 (100KB 이하 — 관리자 대시보드 표시용)
            thumbnail: item.imageBase64 ? await _makeThumb(item.imageBase64) : undefined,  // 전체 화면 축소
          },
        }] });

        await new Promise(resolve => {
          const sUrl = new URL('/api/hook', ORBIT_SERVER);
          const sMod = sUrl.protocol === 'https:' ? https : http;
          const sh = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
          if (ORBIT_TOKEN) sh['Authorization'] = 'Bearer ' + ORBIT_TOKEN;
          const sr = sMod.request({ hostname: sUrl.hostname, port: sUrl.port || 443, path: sUrl.pathname, method: 'POST', headers: sh, timeout: 10000 },
            r => { r.resume(); resolve(r.statusCode < 300); });
          sr.on('error', () => resolve(false)); sr.write(payload); sr.end();
        });

        done++;
        if (item.__pf) { try { fs.unlinkSync(item.__pf); } catch {} } // 누적분 처리완료 → 삭제
        await new Promise(r => setTimeout(r, 2000)); // CLI 쿨다운
      } catch (e) { console.warn(`  분석 실패: ${e.message}`); }
    }
    return done;
  } catch (e) { console.error('[vision-queue] 에러:', e.message); return 0; }
  finally { _pqBusy = false; }
}

// ── 로컬 폴더 모드: ~/.orbit/captures/*.png 백로그 소급 분석 ──────────────────
// 서버 큐 경로는 인라인 이미지가 실린 캡처만 담겨 백로그를 못 잡는다(구조적). 이 모드는
// 각 PC가 링버퍼로 쌓아둔 실제 PNG를 직접 소스로 삼아 무과금 CLI로 소급 분석한다.
// PNG는 데몬 소유물이라 삭제하지 않고, 처리분은 상태파일에 기록해 재실행 시 건너뛴다.
const LOCAL_DIR = (() => {
  const i = process.argv.indexOf('--local');
  const p = i >= 0 ? process.argv[i + 1] : null;
  return (p && !p.startsWith('--')) ? p : path.join(os.homedir(), '.orbit', 'captures');
})();
const LOCAL_STATE_FILE = path.join(os.homedir(), '.orbit', 'vision-local-state.json');
const LOCAL_BATCH = parseInt(process.env.VISION_LOCAL_BATCH) || 30;      // 틱당 분석 상한
const LOCAL_MIN_GAP_MS = parseInt(process.env.VISION_LOCAL_GAP_MS) || 40000; // 유지 프레임 간 최소 간격(중복 컷)
const LOCAL_FORCE_MODEL = process.env.VISION_LOCAL_MODEL || null;         // 미지정=라우터(메타없어 Haiku), 'sonnet'=강제
let _localDone = (() => { try { return new Set(JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, 'utf8')).done || []); } catch { return new Set(); } })();
function _saveLocalState() { try { fs.writeFileSync(LOCAL_STATE_FILE, JSON.stringify({ done: [..._localDone].slice(-5000) })); } catch {} }
let _localBusy = false;

// [2026-11-20] 하이픈 트리거(fallback-appchange/fallback-timer) 누락 버그 해소: screen-capture._parseCaptureName 과 동일 규격
function _parseLocalCaptureName(f) {
  const m = String(f || '').match(/^screen-(\d+)-(fallback-appchange|fallback-timer|[^-]+)-?(.*)\.png$/i);
  return m ? { f, epoch: parseInt(m[1], 10), trigger: m[2], focus: m[3] || '' } : null;
}

async function processLocalDir() {
  if (_localBusy) return 0;
  const q = await _checkProviderQuota('vision-local', 30);
  if (q.pause) return 0;
  _localBusy = true;
  try {
    let files;
    try { files = fs.readdirSync(LOCAL_DIR).filter(f => f.endsWith('.png')); }
    catch { console.warn(`[vision-local] 폴더 없음: ${LOCAL_DIR}`); return 0; }
    const host = os.hostname();
    // 파일명에서 epoch·트리거 파싱(하이픈 트리거 포함), 미처리분만, 오래된→최신(세션 순서 보존)
    const cand = files.map(_parseLocalCaptureName).filter(x => x && !_localDone.has(x.f)).sort((a, b) => a.epoch - b.epoch);
    if (!cand.length) { console.log(`[vision-local] 신규 없음 (총 ${files.length}, 처리완료 ${_localDone.size})`); return 0; }
    // 중복 컷: 유지 프레임 간 최소 간격. mouse_click·fallback-appchange(의도적 클릭·전환)은 항상 유지.
    const work = []; let lastKept = 0;
    for (const c of cand) {
      if (c.trigger === 'mouse_click' || c.trigger === 'fallback-appchange' || c.epoch - lastKept >= LOCAL_MIN_GAP_MS) { work.push(c); lastKept = c.epoch; }
      else _localDone.add(c.f); // 컷도 처리완료로 기록(재스캔 방지)
    }
    const batch = work.slice(0, VISION_LIMIT > 0 ? Math.min(LOCAL_BATCH, VISION_LIMIT * 3) : LOCAL_BATCH);
    console.log(`[vision-local] 대상 ${batch.length}/${work.length}건 (신규후보 ${cand.length}, 폴더 ${LOCAL_DIR})`);

    let done = 0;
    let attempted = 0;
    for (const c of batch) {
      if (VISION_LIMIT > 0 && attempted >= VISION_LIMIT) break;
      try {
        const full = path.join(LOCAL_DIR, c.f);
        const stat = fs.statSync(full);
        if (stat.size > 6_000_000) { _localDone.add(c.f); continue; } // 6MB↑ 스킵
        const base64 = fs.readFileSync(full).toString('base64');
        const iso = new Date(c.epoch).toISOString();
        // 사이드카(.json) 메타 로드 — app/windowTitle/excel/lastClick 복원으로 라우터(Sonnet) 및 필드 정밀도 향상
        let side = {};
        try { side = JSON.parse(fs.readFileSync(full.replace(/\.png$/i, '.json'), 'utf8')) || {}; } catch {}
        // [E1] 직전과 시각적으로 같은 화면이면 분석 스킵(처리완료 기록해 재스캔 방지)
        if (await _isDupFrame(base64, _dedupKey(LOCAL_USER || host, side.app || 'local', side.windowTitle || ''), c.epoch)) { _localDone.add(c.f); continue; }
        attempted++;
        const result = await visionAnalyze(base64, {
          hostname: host, name: side.app || 'capture', windowTitle: side.windowTitle || '', trigger: c.trigger,
          forceModel: LOCAL_FORCE_MODEL,
          userId: LOCAL_USER, prevSummary: _getPrevSummary(LOCAL_USER || host, c.epoch),
        });
        if (!result) { console.warn(`  ✗ 분석 실패 — 다음 스캔 재시도: ${c.f}`); continue; }
        console.log(`  → ${result.app || '?'}: ${(result.activity || '').substring(0, 50)}`);
        _notePrevSummary(LOCAL_USER || host, result.screen, result.activity, c.epoch, result);
        const payload = JSON.stringify({ events: [{
          id: `vision-local-${c.epoch}`, type: 'screen.analyzed', source: 'vision-local-worker',
          sessionId: `local-${host}-${Math.floor(c.epoch / 1800000)}`, // 30분 버킷 = 세션 형성 도움
          userId: LOCAL_USER, timestamp: iso,
          data: { hostname: host, originalCaptureId: c.f, trigger: c.trigger, ...result,
            app: result.app || side.app || '', thumbnail: await _makeThumb(base64), ..._whereCtx(side) },
        }] });
        const ok = await new Promise(resolve => {
          const sUrl = new URL('/api/hook', ORBIT_SERVER);
          const sMod = sUrl.protocol === 'https:' ? https : http;
          const sh = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
          if (ORBIT_TOKEN) sh['Authorization'] = 'Bearer ' + ORBIT_TOKEN;
          const sr = sMod.request({ hostname: sUrl.hostname, port: sUrl.port || 443, path: sUrl.pathname, method: 'POST', headers: sh, timeout: 10000 },
            r => { r.resume(); resolve(r.statusCode < 300); });
          sr.on('error', () => resolve(false)); sr.write(payload); sr.end();
        });
        if (ok) { _localDone.add(c.f); done++; }        // 전송 성공분만 완료 기록
        if (done % 10 === 0) _saveLocalState();
        await new Promise(r => setTimeout(r, 2000));      // CLI 쿨다운
      } catch (e) { console.warn(`  분석 실패: ${e.message}`); }
    }
    _saveLocalState();
    console.log(`[vision-local] 처리 ${done}건 전송 (누적 완료 ${_localDone.size})`);
    return done;
  } catch (e) { console.error('[vision-local] 에러:', e.message); return 0; }
  finally { _localBusy = false; }
}

// ── 스풀 모드: 서버 볼륨에 모인 전 직원 백로그를 owner PC 무과금 CLI로 소진 ──────
// [2026-10-05 어디에넣음] 원문 창제목·엑셀(시트/셀/수식줄)·클릭 좌표를 레코드에 그대로 보존(LLM 요약 screen과 별도). 없으면 생략.
function _whereCtx(src) {
  const o = {};
  try {
    if (src && src.windowTitle) o.rawWindowTitle = String(src.windowTitle).slice(0, 200);
    if (src && src.excel && typeof src.excel === 'object') o.excel = src.excel;
    if (src && src.lastClick) o.lastClick = src.lastClick;
    if (src && src.inputSeq) o.inputSeq = src.inputSeq;
    const cl = (src && Array.isArray(src.recentClicks) ? src.recentClicks : []).filter(c => c && typeof c.x === 'number' && typeof c.y === 'number').slice(-8).map(c => ({ x: c.x, y: c.y, t: c.t || null }));
    if (cl.length) o.clicks = cl;
  } catch {}
  return o;
}
// 데몬이 /api/vision/spool에 올린 파일을 list→file→분석→screen.analyzed→delete 로 한 건씩 비운다.
// 스풀은 app/windowTitle 메타를 실어오므로 라우터(핵심=Sonnet)가 정상 작동한다(로컬 모드와 차이).
const _nightNow = () => { const h = new Date().getHours(); return h >= 19 || h < 8; };
const SPOOL_BATCH_N = parseInt(process.env.VISION_SPOOL_BATCH) || (_nightNow() ? 90 : 45); // [2026-11-20] 낮 30→45, 밤 80→90
const SPOOL_POLL_MS = parseInt(process.env.VISION_SPOOL_POLL_MS) || 3 * 60 * 1000; // [2026-11-20] 10분→3분 (대기 백로그 유휴 지연 단축)
let _spoolBusy = false;
function _spoolReq(method, pathQ, timeout) {
  return new Promise(resolve => {
    const url = new URL(pathQ, ORBIT_SERVER);
    const mod = url.protocol === 'https:' ? https : http;
    const h = {}; if (ORBIT_TOKEN) h['Authorization'] = 'Bearer ' + ORBIT_TOKEN;
    const req = mod.request({ hostname: url.hostname, port: url.port || 443, path: url.pathname + url.search, method, headers: h, timeout: timeout || 15000 },
      res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(null); } }); });
    req.on('error', () => resolve(null)); req.end();
  });
}
async function processSpool() {
  if (_spoolBusy) return 0;
  const q = await _checkProviderQuota('vision-spool', 30);
  if (q.pause) return 0;
  _spoolBusy = true;
  const limitCtx = VISION_LIMIT > 0 ? { max: VISION_LIMIT, attempted: 0 } : null;
  if (IS_CODEX_PROVIDER) _resetCodexRunStats(VISION_LIMIT || SPOOL_BATCH_N);
  try {
    // [순서 분석] 지정 사용자는 캡처 오래된 순으로, 병렬 없이 한 장씩 → 직전 화면 맥락이 이어진다.
    let seqDone = 0;
    for (const su of SEQ_USERS) {
      if (limitCtx && limitCtx.attempted >= limitCtx.max) break;
      const sl = await _spoolReq('GET', `/api/vision/spool/list?n=${SEQ_BATCH_N}&user=${encodeURIComponent(su)}&order=asc`);
      const items = ((sl && sl.batch) || []).filter((x) => x.userId === su).sort((a, b) => String(a.ts || a.file).localeCompare(String(b.ts || b.file)));
      if (items.length) console.log(`[vision-spool][순서] ${su.slice(0, 10)} ${items.length}건 시간순`);
      for (const it of items) {
        if (limitCtx && limitCtx.attempted >= limitCtx.max) break;
        if (IS_CODEX_PROVIDER && _isCodexHold()) break;
        if (await _processSpoolItem(it, true, limitCtx)) seqDone++;
      }
    }
    if (limitCtx && limitCtx.attempted >= limitCtx.max) {
      if (IS_CODEX_PROVIDER) _printCodexSummary();
      return seqDone;
    }
    const fetchN = VISION_LIMIT > 0 ? Math.max(SPOOL_BATCH_N, VISION_LIMIT * 4) : SPOOL_BATCH_N;
    const list = await _spoolReq('GET', `/api/vision/spool/list?n=${fetchN}`);
    const batch = ((list && list.batch) || []).filter((x) => !SEQ_USERS.includes(x.userId));
    if (!batch.length) {
      console.log(`[vision-spool] 신규 없음 (대기 ${list ? list.pending : '?'})`);
      if (IS_CODEX_PROVIDER) _printCodexSummary();
      return seqDone;
    }
    // [선별] 전환/입력 트리거를 상위로(루틴 파악 가치 최대), 주기·유휴성은 하위 → 배치 상한에서 먼저 밀림
    batch.sort((a, b) => _prefilter.triggerRank(a.trigger) - _prefilter.triggerRank(b.trigger));
    const parLimit = IS_CODEX_PROVIDER ? _codexParallelLimit() : require('../src/cli-gate').parallelLimit();
    console.log(`[vision-spool] 대상 ${batch.length}건 (전체 대기 ${list.pending}, 병렬 ${parLimit}${VISION_LIMIT > 0 ? `, 상한 ${VISION_LIMIT}건` : ''})`);
    // [해독 병렬화] 항목을 레인으로 동시 처리(레인=1이면 기존 직렬과 동일)
    const done = await _runPool(batch, (it) => {
      if (limitCtx && limitCtx.attempted >= limitCtx.max) return Promise.resolve(false);
      if (IS_CODEX_PROVIDER && _isCodexHold()) return Promise.resolve(false);
      return _processSpoolItem(it, false, limitCtx);
    }, parLimit);
    console.log(`[vision-spool] 처리 ${done}건 전송·삭제 · ${_prefilter.logLine()}`);
    if (IS_CODEX_PROVIDER) _printCodexSummary();
    return done + seqDone;
  } catch (e) { console.error('[vision-spool] 에러:', e.message); return 0; }
  finally { _spoolBusy = false; }
}
// [2026-12-01] 스풀 한 건 처리(예전 _runPool 콜백 본문). seq=true 면 같은 창·무조작/같은 화면 건너뛰기 없이 분석.
async function _processSpoolItem(it, seq, limitCtx) {
      if (limitCtx && limitCtx.attempted >= limitCtx.max) return false;
      const full = await _spoolReq('GET', `/api/vision/spool/file?user=${encodeURIComponent(it.userId)}&file=${encodeURIComponent(it.file)}`);
      if (!full || !full.imageBase64) { // 못 읽으면 삭제해 무한루프 방지
        await _spoolReq('DELETE', `/api/vision/spool/file?user=${encodeURIComponent(it.userId)}&file=${encodeURIComponent(it.file)}`); return false;
      }
      // [선별] 메타만으로 비업무/저정보 화면 컷(Claude $0). 업무 키워드 있으면 통과. 스풀에서 삭제(드레인).
      const _pf = _prefilter.evaluate(full.app, full.windowTitle, full.trigger);
      if (_pf.skip) {
        console.log(`  ⇢ 저정보 스킵(${_pf.reason}): ${full.app}/${(full.windowTitle || '').slice(0, 30)}`);
        _emitSkipEvent(_pf.reason, { ...full, userId: full.userId || it.userId });
        await _spoolReq('DELETE', `/api/vision/spool/file?user=${encodeURIComponent(it.userId)}&file=${encodeURIComponent(it.file)}`);
        return false;
      }
      // [조작 기반 선별] 같은 창이 반복돼도 그 사이 조작(클릭·타이핑·스크롤)이 있었으면 유지, 무조작이면 누락.
      // 제목이 바뀌면 키가 새로 생겨 1장은 해독. recentClicks/lastClick 로 조작 증거 보강.
      const _opKey = `${full.userId || it.userId || full.hostname}|${full.app || ''}|${_prefilter.normTitle(full.windowTitle)}`;
      const _op = seq ? { skip: false } : _prefilter.selectByOperation(_opKey, full.trigger, full, new Date(full.ts || Date.now()).getTime());
      if (_op.skip) {
        console.log(`  ⇢ 같은창·무조작 스킵: ${full.app}/${(full.windowTitle || '').slice(0, 30)}`);
        _emitSkipEvent(_op.reason, { ...full, userId: full.userId || it.userId });
        await _spoolReq('DELETE', `/api/vision/spool/file?user=${encodeURIComponent(it.userId)}&file=${encodeURIComponent(it.file)}`);
        return false;
      }
      console.log(`[vision-spool] ${full.hostname}/${full.app}: ${(full.windowTitle || '').slice(0, 40)}`);
      // [E1] 직전과 시각적으로 같은 화면이면 분석 스킵 + 스풀에서 삭제(드레인)
      if (!seq && await _isDupFrame(full.imageBase64, _dedupKey(it.userId, full.app, full.windowTitle), new Date(full.ts || Date.now()).getTime())) {
        console.log(`  ⇢ 중복화면 스킵(E1): ${it.file}`);
        _emitSkipEvent('pixel_dup', { ...full, userId: full.userId || it.userId });
        await _spoolReq('DELETE', `/api/vision/spool/file?user=${encodeURIComponent(it.userId)}&file=${encodeURIComponent(it.file)}`);
        return false;
      }
      if (limitCtx) {
        if (limitCtx.attempted >= limitCtx.max) return false;
        limitCtx.attempted++;
      }
      const result = await visionAnalyze(full.imageBase64, {
        hostname: full.hostname, name: full.app || 'capture', windowTitle: full.windowTitle || '', trigger: full.trigger,
        recentClicks: full.recentClicks,  // [골:실행좌표 융합/A3] 서버가 붙인 캡처 직전 클릭 → clickXY 특정
        userId: full.userId || it.userId, prevSummary: _getPrevSummary(full.userId || it.userId || full.hostname, new Date(full.ts || Date.now()).getTime()),
      });
      if (!result) { console.warn(`  ✗ 분석 실패 — 다음 폴 재시도: ${it.file}`); return false; } // 삭제 안 함(재시도)
      console.log(`  → ${result.app || '?'}: ${(result.activity || '').substring(0, 50)}`);
      _notePrevSummary(full.userId || it.userId || full.hostname, result.screen, result.activity, new Date(full.ts || Date.now()).getTime(), result);
      const payload = JSON.stringify({ events: [{
        id: `vision-spool-${it.userId}-${it.file.replace(/\.json$/, '')}`, type: 'screen.analyzed', source: 'vision-spool-worker',
        sessionId: `spool-${full.hostname || it.userId}-${Math.floor(new Date(full.ts || Date.now()).getTime() / 1800000)}`,
        userId: full.userId || it.userId, timestamp: full.ts || new Date().toISOString(),
        data: { hostname: full.hostname, originalCaptureId: it.file, trigger: full.trigger, ...result,
          app: result.app || full.app || '', thumbnail: await _makeThumb(full.imageBase64), ..._whereCtx(full) },
      }] });
      const ok = await new Promise(resolve => {
        const sUrl = new URL('/api/hook', ORBIT_SERVER); const sMod = sUrl.protocol === 'https:' ? https : http;
        const sh = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
        if (ORBIT_TOKEN) sh['Authorization'] = 'Bearer ' + ORBIT_TOKEN;
        const sr = sMod.request({ hostname: sUrl.hostname, port: sUrl.port || 443, path: sUrl.pathname, method: 'POST', headers: sh, timeout: 10000 },
          r => { r.resume(); resolve(r.statusCode < 300); });
        sr.on('error', () => resolve(false)); sr.write(payload); sr.end();
      });
      if (ok) await _spoolReq('DELETE', `/api/vision/spool/file?user=${encodeURIComponent(it.userId)}&file=${encodeURIComponent(it.file)}`); // 전송 성공분만 스풀에서 삭제
      await new Promise(r => setTimeout(r, 2000)); // CLI 쿨다운(레인별)
      return ok;
}

// ── 메인 ─────────────────────────────────────────────────────────────────────
const LOCAL_MODE = process.argv.includes('--local');
const SPOOL_MODE = process.argv.includes('--spool');
const SERVER_QUEUE_MODE = process.argv.includes('--server-queue') || !process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
// 2026-07-08: 1시간/10건이 유입량(실측 331건/h)의 3%만 처리해 저활동 직원 캡처가 서버 큐에서
// 상시 밀려나던 병목의 절반 원인(나머지 절반은 서버측 사용자별 라운드로빈으로 해결) — 10분/24건으로 상향.
const SERVER_QUEUE_POLL_MS = parseInt(process.env.VISION_POLL_MS) || 10 * 60 * 1000;
const QUEUE_BATCH_N = parseInt(process.env.VISION_BATCH_N) || 24;

// [2026-10-07] 코드 갱신 자동 반영 — 상주 워커가 옛 코드로 계속 돌던 사고(9/29 기동 → 10/5 5f183eb의 _whereCtx 미적용,
// rawWindowTitle/excel/lastClick 0건) 재발 방지. 틱마다 git HEAD를 보고 바뀌었으면 같은 인자·환경으로
// 창 없이(detached, windowsHide) 자기 자신을 재기동하고 종료. 배치 처리 중이면 다음 틱으로 미룸.
function _codeRev() {
  try {
    const gitDir = path.join(__dirname, '..', '.git');
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref:')) return head;
    const ref = head.slice(4).trim();
    try { return fs.readFileSync(path.join(gitDir, ref), 'utf8').trim(); } catch {}
    const packed = fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8').split(String.fromCharCode(10)).map(l => l.trim()).find(l => l.endsWith(' ' + ref));
    return packed ? packed.split(' ')[0] : null;
  } catch { return null; }
}
const _BOOT_REV = _codeRev();
function _reloadIfCodeChanged() {
  if (process.env.VISION_NO_SELF_RELOAD === '1' || !_BOOT_REV) return false;
  if (_spoolBusy || _localBusy) return false;
  const now = _codeRev();
  if (!now || now === _BOOT_REV) return false;
  console.log(`[vision-worker] 코드 갱신 감지 ${_BOOT_REV.slice(0, 8)} → ${now.slice(0, 8)} — 새 코드로 재기동`);
  try {
    const { spawn } = require('child_process');
    const child = spawn(process.execPath, process.argv.slice(1), { cwd: process.cwd(), env: process.env, detached: true, windowsHide: true, stdio: 'inherit' });
    child.unref();
    setTimeout(() => process.exit(0), 500);
    return true;
  } catch (e) { console.error('[vision-worker] 재기동 실패(옛 코드로 계속):', e.message); return false; }
}
function _loop(fn, ms) { setInterval(() => { if (!_reloadIfCodeChanged()) fn(); }, ms); }

// [해독 병렬화] 배치 항목을 cli-gate.parallelLimit() 레인으로 동시에 처리한다. 레인 수가 1이면
// 기존 직렬 처리와 동일. fn(item) 이 truthy 를 반환하면 done 으로 센다. 호출 수는 cli-gate 의
// in-process 세마포어가 한 번 더 상한을 걸어 안전(토큰 만료 임박엔 자동 직렬 리프레시).
async function _runPool(items, fn, explicitLimit) {
  const limit = Number.isFinite(explicitLimit) && explicitLimit > 0
    ? explicitLimit
    : (IS_CODEX_PROVIDER ? _codexParallelLimit() : require('../src/cli-gate').parallelLimit());
  let idx = 0, done = 0;
  const lanes = Array.from({ length: Math.max(1, limit) }, async () => {
    while (idx < items.length) {
      const it = items[idx++];
      try { if (await fn(it)) done++; } catch (e) { console.warn(`  분석 실패: ${e.message}`); }
    }
  });
  await Promise.all(lanes);
  return done;
}

async function main() {
  console.log(`[vision-worker] ${IS_CODEX_PROVIDER ? 'Codex' : 'Claude'} Vision 분석 워커`);
  if (IS_CODEX_PROVIDER) {
    if (!CODEX_CLI) {
      console.error('Codex CLI 필요 (VISION_CLI_PROVIDER=codex) — codex 명령어를 찾을 수 없습니다.');
      process.exit(1);
    }
  } else if (!ANTHROPIC_KEY && !CLAUDE_CLI) {
    console.error('Claude CLI 또는 ANTHROPIC_API_KEY 필요');
    console.error('  방법 1: Claude Max 구독 → claude 명령어 설치');
    console.error('  방법 2: ANTHROPIC_API_KEY=sk-xxx node bin/vision-worker.js');
    process.exit(1);
  }
  console.log(`  모드: ${IS_CODEX_PROVIDER ? `Codex CLI (${CODEX_VISION_MODEL})` : (USE_CLI ? 'Claude CLI (Max 구독)' : 'API 키')}`);
  console.log(`  소스: ${SPOOL_MODE ? '스풀 (전 직원 백로그 /api/vision/spool)' : LOCAL_MODE ? '로컬 폴더 (' + LOCAL_DIR + ')' : SERVER_QUEUE_MODE ? '서버 큐 (/api/vision/queue)' : 'Google Drive'}`);
  if (IS_CODEX_PROVIDER && CODEX_CLI) console.log(`  CLI: ${CODEX_CLI}`);
  else if (CLAUDE_CLI) console.log(`  CLI: ${CLAUDE_CLI}`);
  if (VISION_LIMIT > 0) console.log(`  상한: ${VISION_LIMIT}건 (--limit)`);
  console.log(`  서버: ${ORBIT_SERVER}`);
  console.log(`  폴링: ${(SPOOL_MODE ? SPOOL_POLL_MS / 1000 : SERVER_QUEUE_MODE ? SERVER_QUEUE_POLL_MS / 1000 : POLL_INTERVAL / 1000)}초`);

  if (SPOOL_MODE) {
    // 스풀 모드: 서버 볼륨에 모인 전 직원 백로그를 무과금 CLI로 소진(라우터 정상 작동)
    console.log(`  스풀 배치 ${SPOOL_BATCH_N} · ${IS_CODEX_PROVIDER ? `Codex 모델 ${CODEX_VISION_MODEL}` : `라우터 ${ROUTER_ON ? 'ON(핵심=Sonnet)' : 'OFF'}`}`);
    const first = await processSpool();
    console.log(`[vision-spool] 첫 배치: ${first}건`);
    if (process.argv.includes('--once')) { process.exit(0); }
    _loop(processSpool, SPOOL_POLL_MS);
  } else if (LOCAL_MODE) {
    // 로컬 폴더 모드: PNG 백로그 소급 분석 (무과금 CLI). 사용자 ID 없으면 결과 귀속 불가.
    if (!LOCAL_USER) console.warn('  ⚠ userId 없음(.orbit-config.json) — 분석결과 귀속 안 됨');
    console.log(`  로컬유저: ${LOCAL_USER || '(없음)'} · 배치 ${LOCAL_BATCH} · 모델 ${LOCAL_FORCE_MODEL || '라우터(메타없어 Haiku)'}`);
    const first = await processLocalDir();
    console.log(`[vision-local] 첫 배치: ${first}건`);
    if (process.argv.includes('--once')) { process.exit(0); }
    _loop(processLocalDir, SERVER_QUEUE_POLL_MS);
  } else if (SERVER_QUEUE_MODE) {
    // 서버 큐 모드: SERVER_QUEUE_POLL_MS마다 서버에서 이미지 가져와 CLI 분석
    const first = await processServerQueue();
    console.log(`[vision] 첫 배치: ${first}건`);
    if (process.argv.includes('--once')) { process.exit(0); }
    _loop(processServerQueue, SERVER_QUEUE_POLL_MS);
  } else {
    // Google Drive 모드
    if (!(await loadGoogleConfig())) { console.error('Google Drive 설정 실패'); process.exit(1); }
    console.log(`  폴더: ${_gFolder}`);
    const first = await processBatch();
    console.log(`[vision] 첫 배치: ${first}건`);
    if (process.argv.includes('--once')) { process.exit(0); }
    setInterval(processBatch, POLL_INTERVAL);
  }
}

// [2026-09-29] require 시(bin/vision-backfill.js) 메인루프 미실행 — 직접 실행할 때만 동작(기존 동작 불변)
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { visionAnalyze, visionCli, visionCodexCli, _buildPrompt, _parseResult, _isValidResult, _refreshWfCatalog, _workflowBlock, pickModel, _isDupHash, _dupCache, _dedupKey, _getPrevSummary, _notePrevSummary, _histByUser, _parseLocalCaptureName, ORBIT_SERVER, ORBIT_TOKEN, USE_CLI, CLAUDE_CLI, CODEX_CLI, VISION_CLI_PROVIDER, CODEX_VISION_MODEL, VISION_LIMIT, _codexRunStats };
