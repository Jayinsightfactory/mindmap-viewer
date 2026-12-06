'use strict';
/**
 * work-file-uploader.js — 직원 PC의 "업무 파일"을 네노바웹 업무 드라이브로 자동 업로드.
 *
 * 흐름: file-change-watcher(Desktop/Documents/Downloads 5초 폴링) → 이 모듈 → POST {nenovaweb}/api/work/drive-ingest
 * 설정: Orbit 서버 GET /api/daemon/nenova-ingest-config (url·token·내 이름). 서버에 미설정이면 조용히 무동작.
 *
 * 개인 파일은 여기서 원천 차단한다(서버에 도달하지 않음). 올리는 조건은 전부 AND:
 *   ① 확장자 화이트리스트(xlsx/xls/xlsm/csv/pdf/docx/doc/hwp/pptx/zip/html/htm) — 사진·영상은 올리지 않는다
 *   ② 1KB ≤ 크기 ≤ 25MB, 임시파일(~$·.tmp·.) 아님, 실제 존재(삭제 이벤트 제외)
 *   ③ 업무 신호가 있다: 승인된 업무 도구 파일명 또는 차수(38-2/3802/38차…) 또는 업무 키워드(발주·입고·출고·원가·운임·견적·명세·결의·송금·인보이스·proforma·order·packing·불량…)
 *   ④ 개인 신호가 없다: 계약·contrato·이력서·급여·연봉·개인·사진·가족·병원·보험·여권·주민·통장·카드명세·연말정산·KakaoTalk_ 이미지·스크린샷…
 * 분류(차수·단계·부서·민감)는 네노바웹이 최종 판단. 같은 파일은 sha256 로 한 번만, 연속 저장은 8초 디바운스.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// xlsb·hwpx 추가: file-change-watcher._DOC_EXT 는 이미 둘을 감시하는데 여기서 'ext'로 버려 불일치였다(엑셀 바이너리·한글 신버전 누락).
// txt 추가: 단, 비승인 파일은 아래 no-signal 게이트에서 업무 신호(WORK_RE/CYCLE_RE)가 있어야만 통과하므로 메모성 txt는 걸러진다.
const EXT_OK = /\.(xlsx|xlsm|xlsb|xls|csv|pdf|docx|doc|hwp|hwpx|pptx|zip|html|htm|txt)$/i;
// 승인된 업무 도구 파일명은 파일명 업무 신호가 없어도 허용한다.
const APPROVED_BUSINESS_TOOLS = new Set([
  'generador_pedidos.zip',
  'nenova.html',
  'nenova_app.zip',
  'import_team_checklist_diario_2.html',
]);
const MIN_BYTES = 1024, MAX_BYTES = Infinity;
// 차수 표기: 기존 '38-2'/'3802'/'38차' 에 더해 '38주차'/'38W'/'제38차'/'2026-38-2'(연-주차-서브) 를 인정.
const CYCLE_RE = /(?:^|[^\d])\d{2}\s*[-_]\s*0?\d(?!\d)|(?:^|[^\dA-Za-z])\d{2}0?\d(?=차|_|\s|\.)|(?:^|[^\d])\d{2}\s*차(?!수)|(?:^|[^\d])\d{1,2}\s*주\s*차|(?:^|[^\dA-Za-z])\d{2}\s*[Ww](?![A-Za-z])|제\s*\d{1,3}\s*차|(?:^|[^\d])20\d{2}\s*[-_]\s*\d{1,2}\s*[-_]\s*\d/; // 영문 뒤 숫자(무작위 ID 'G547')는 차수 아님
// 업무 신호(한/영/스페인어). 스페인어 거래처(가브리엘 등) 파일명 대응: factura/cotización/remesa/remision/guia/pedido/envio…
const WORK_RE = /발주|입고|출고|분배|원가|운임|견적|명세|결의|송금|외화|정산|매출|재고|물량|취합|인보이스|invoice|proforma|packing|list|order|pedido|awb|phyto|불량|quality|claim|클레임|holex|farm|농장|수국|장미|카네이션|알스트로|출고내역|거래명세|세금계산|면장|통관|도착원가|freight|arrival|shipment|factura|cotizaci[oó]n|cotizacion|remesa|remisi[oó]n|remision|gu[ií]a|envio|env[ií]o|hub\b|수입수량|수입|단가|가격표|청구|잔량|품목|출하|입항|검역|세관|관세|선적|물류비|판매현황|판매|주문|물량표|차감|배송|납품|손익|예산|결산|보고서|사업자등록|입금내역|사용내역|위임장|콜카장|콜롬비아|에콰도르|네노바|라움|카탈로그|패킹|컨펌|계산서|하자|품질|이슈|snenova|nenova|raum|catalog|catalogue|estimate|quotation|customs|shipping|confirm|defect|reclamo|credito|credit|settle|colombia|ecua|rosas?\b|clavel|alstro|hortensia|hydrangea|\bci\b|\bco\b|\bbl\b|b\/l|\bpl\b|tiba|베트남|vietnam|royal\s*base|royalbase|\brb-\d{6}|hawb|mawb|(?:^|[^a-z0-9])coo(?=$|[^a-z0-9])|\bpi\b|\bpayment\b|\bvt\b|(?<!\d)(?!010-)\d{3}-\d{4}-?\d{4}(?!\d)/i;
const PERSONAL_RE = /계약|contrato|contract|이력서|resume|cv\b|급여|연봉|월급|개인|사진|photo|가족|병원|진단|처방|보험|여권|passport|주민|신분증|통장|카드명세|카드내역|대출|연말정산|세금신고|KakaoTalk_\d|screenshot|스크린샷|캡처|capture|메모\b|note\b|일기|편지/i;
const JUNK_RE = /^[a-z]{6,}(\.\w+)?$|^[A-Za-z0-9]{12,}\.\w+$|^new\s|^제목 없음|^무제|^untitled/i; // aaaaaa… / 무작위 ID(FL68KFM75D8G547) / 새 파일

let _cfg = null, _cfgAt = 0, _cfgTtl = 10 * 60 * 1000, _serverUrl = null, _token = null;
// 시험에서 시계·대기를 바꿔 끼우기 위한 얇은 층(운영에서는 실제 함수).
const _t = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), random: () => Math.random() };
const _seenSha = new Map();   // sha → at (30일 디스크 영구 보관)
const SEEN_SHA_PATH = path.join(os.homedir(), '.orbit', 'drive-seen-sha.json');
let _seenShaPath = SEEN_SHA_PATH;
const SEEN_SHA_TTL_MS = 30 * 86400e3;
const SEEN_SHA_MAX = 10000;
let _seenShaLoaded = false;
let _saveShaTimer = null;

function _pruneSeenSha(map, now = Date.now()) {
  const cut = now - SEEN_SHA_TTL_MS;
  for (const [k, at] of map) {
    if (!Number.isFinite(at) || at < cut) map.delete(k);
  }
  if (map.size > SEEN_SHA_MAX) {
    const entries = [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, SEEN_SHA_MAX);
    map.clear();
    for (const [k, at] of entries) map.set(k, at);
  }
}

function loadSeenSha(filePath = SEEN_SHA_PATH, target = _seenSha) {
  try {
    if (!fs.existsSync(filePath)) return 0;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!raw || typeof raw !== 'object') return 0;
    const entries = Array.isArray(raw) ? raw : Object.entries(raw);
    for (const [sha, at] of entries) {
      if (typeof sha === 'string' && Number.isFinite(Number(at))) {
        target.set(sha, Number(at));
      }
    }
    _pruneSeenSha(target);
    return target.size;
  } catch {
    return 0;
  }
}

function saveSeenSha(filePath = SEEN_SHA_PATH, source = _seenSha) {
  try {
    _pruneSeenSha(source);
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const obj = {};
    for (const [k, at] of source) obj[k] = at;
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
    fs.renameSync(tmp, filePath);
    return true;
  } catch {
    return false;
  }
}

function _ensureSeenShaLoaded() {
  if (_seenShaLoaded) return;
  _seenShaLoaded = true;
  loadSeenSha(_seenShaPath, _seenSha);
}

function _scheduleSaveSeenSha() {
  if (_saveShaTimer) return;
  _saveShaTimer = setTimeout(() => {
    _saveShaTimer = null;
    saveSeenSha(_seenShaPath, _seenSha);
  }, 2000);
  _saveShaTimer.unref?.();
}

let _consecutiveErrors = 0;
let _cooldownUntil = 0;

function _parseRetryAfterSec(val) {
  if (val == null || val === '') return 0;
  const num = Number(val);
  if (Number.isFinite(num) && num >= 0) return num;
  const ms = Date.parse(String(val));
  if (Number.isFinite(ms)) return Math.max(0, Math.ceil((ms - _t.now()) / 1000));
  return 0;
}

function computeBackoffMs(consecutiveErrors, retryAfterSec = 0) {
  const retryMs = Math.max(0, Number(retryAfterSec) || 0) * 1000;
  const expMs = 30000 * Math.pow(2, Math.min(Math.max(0, Number(consecutiveErrors || 1) - 1), 4));
  return Math.min(5 * 60 * 1000, Math.max(retryMs, expMs));
}

let _lastBusyAt = 0;
function _recordTransientFailure(retryAfterSec = 0) {
  _consecutiveErrors++;
  const baseMs = computeBackoffMs(_consecutiveErrors, retryAfterSec);
  const jitterMs = Math.floor(_t.random() * Math.min(10000, Math.max(1000, baseMs * 0.2)));
  const retryFloorMs = Math.max(0, Number(retryAfterSec) || 0) * 1000;
  const waitMs = Math.max(retryFloorMs, Math.min(5 * 60 * 1000 + 10000, baseMs + jitterMs));
  _lastBusyAt = _t.now();
  _cooldownUntil = Math.max(_cooldownUntil, _t.now() + waitMs);
  return waitMs;
}

function _recordSuccess() {
  _consecutiveErrors = 0;
  _cooldownUntil = 0;
}

async function waitForCooldown() {
  const rem = _cooldownUntil - _t.now();
  if (rem > 0) await _t.sleep(rem);
}

let _timers = new Map();      // fullPath → setTimeout (저장 연타 흡수)
// heartbeat로 서버에 보고(PC별 원격 진단). 기존 필드명 유지 + 사유별 세분화 추가.
// 이전엔 considered 만 세고 ext/temp/junk/크기초과는 어떤 버킷에도 안 들어가 "considered 큰데 uploaded 0"의 원인을 서버에서 볼 수 없었다.
let _stats = {
  considered: 0, uploaded: 0, skippedPersonal: 0, skippedNoSignal: 0, skippedDup: 0, failed: 0, lastError: '', lastBackfill: null,
  skippedExt: 0, skippedTemp: 0, skippedJunk: 0, skippedTooSmall: 0, skippedTooBig: 0, server507: 0, serverRetry: 0,
  shaPrecheckSkipped: 0,
};
// 사유별 최근 파일명 표본(각 20개). 개인(personal)은 파일명 대신 건수만 — 프라이버시.
const SAMPLE_MAX = 20;
const _samples = {}; // reason → [name,...]
function _sample(reason, name) {
  if (reason === 'personal' || !name) return; // 개인 파일명은 서버로 보내지 않는다
  const a = _samples[reason] || (_samples[reason] = []);
  if (a[a.length - 1] === name) return;
  a.push(name); if (a.length > SAMPLE_MAX) a.shift();
}
const _retry = new Map();     // fullPath → { tries, evt } — 잠긴 파일·네트워크 실패는 5분 뒤 최대 8회 재시도
const RETRY_MS = 5 * 60 * 1000, RETRY_MAX = 8, RETRY_BATCH_MAX = 10, RETRY_QUEUE_MAX = 150, RETRY_PACING_MS = 4000;
const RETRY_EXPIRE_MS = 72 * 3600 * 1000; // 실시간(방금 저장한) 파일이 서버 혼잡(429·5xx·네트워크)으로 밀리면 횟수로 버리지 않고 72시간까지 대기열에 둔다
const BACKFILL_MARK = path.join(os.homedir(), '.orbit', 'drive-backfill-done.json'); // 기존 파일 일괄 업로드 1회 완료 표식
let _markPath = BACKFILL_MARK;
// 큰 파일: 앞단 프록시가 본문을 다 받은 뒤 넘기면 429여도 본문 전체가 전송된다(로컬 실측 200MB).
// 백필에서는 20MB 이상을 맨 뒤로 미루고, 최근 10분 안에 429·5xx·네트워크 실패가 없을 때만 보낸다.
const BACKFILL_BIG_BYTES = 20 * 1024 * 1024, BACKFILL_BIG_QUIET_MS = 10 * 60 * 1000;
const BACKFILL_GAP_MIN_SEC = 5, BACKFILL_GAP_MAX_SEC = 600; // 서버 설정 backfillIntervalSec 허용 범위
const BACKFILL_VERSION = 3;
const UPLOAD_MIN_INTERVAL_MS = 5000; // 전역 단일 레인 업로드 최소 간격(5초 = PC당 최대 12 req/min)
const BACKFILL_STARTUP_MIN_MS = 2 * 60 * 1000; // 부팅 후 백필 시작 최소 대기(2분)
const BACKFILL_STARTUP_JITTER_MS = 8 * 60 * 1000; // 분산 지터 0~8분 → 총 2~10분
const BACKFILL_SAVE_EVERY = 20; // 백필 진행 상태 중간 저장 주기(20건마다)
const BACKFILL_FAIL_MAX = 3; // 잠금/읽기실패 영구 건너뛰기 한도(최대 3회)
const PERMANENT_4XX = new Set([400, 401, 403, 404, 413, 415, 422]);
let _debounceMs = 8000;

// 전역 단일 레인(concurrency = 1) 업로드 큐: backfill() · onFileChange() · drainRetries() 공용
let _uploadQueue = [];
let _uploadActive = false;
let _lastPostAt = 0;

function _enqueueUpload(fn) {
  return new Promise((resolve, reject) => {
    _uploadQueue.push({ fn, resolve, reject });
    _drainUploadQueue();
  });
}

async function _drainUploadQueue() {
  if (_uploadActive) return;
  _uploadActive = true;
  try {
    while (_uploadQueue.length > 0) {
      const job = _uploadQueue.shift();
      try {
        job.resolve(await job.fn());
      } catch (err) {
        job.reject(err);
      }
    }
  } finally {
    _uploadActive = false;
  }
}

function _realPathKey(dir) {
  try { return fs.realpathSync(dir).toLowerCase(); }
  catch { return path.resolve(dir).toLowerCase(); }
}

function getWatchRoots(home = os.homedir(), env = process.env) {
  const out = [];
  const seen = new Set();
  const pushRoot = (dir, isBaseLocal) => {
    if (!dir) return;
    try {
      if (!fs.statSync(dir).isDirectory()) return;
    } catch { return; }
    const key = _realPathKey(dir);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ root: dir, isBaseLocal });
  };

  for (const folder of ['Desktop', 'Documents', 'Downloads']) {
    pushRoot(path.join(home, folder), true);
  }

  const oneDriveBases = [
    env && env.OneDrive,
    env && env.OneDriveCommercial,
    env && env.OneDriveConsumer,
    path.join(home, 'OneDrive'),
  ];
  try {
    for (const entry of fs.readdirSync(home, { withFileTypes: true })) {
      if (entry.isDirectory() && /^OneDrive - /i.test(entry.name)) {
        oneDriveBases.push(path.join(home, entry.name));
      }
    }
  } catch {}

  const baseSeen = new Set();
  for (const base of oneDriveBases) {
    if (!base) continue;
    let ok = false;
    try { ok = fs.statSync(base).isDirectory(); } catch {}
    if (!ok) continue;
    const bKey = _realPathKey(base);
    if (baseSeen.has(bKey)) continue;
    baseSeen.add(bKey);
    for (const known of ['Desktop', '바탕 화면', 'Documents', '문서']) {
      pushRoot(path.join(base, known), false);
    }
  }

  return out;
}

function _backfillFileKey(fullPath, mtimeMs, size) {
  return `${path.resolve(String(fullPath || '')).toLowerCase()}|${Math.trunc(Number(mtimeMs) || 0)}|${Number(size) || 0}`;
}

function loadBackfillMark(markPath = _markPath) {
  const empty = { version: 0, completed: false, ok: false, confirmedKeys: {}, skippedKeys: {}, failCounts: {} };
  try {
    if (!fs.existsSync(markPath)) return empty;
    const data = JSON.parse(fs.readFileSync(markPath, 'utf8'));
    if (!data || typeof data !== 'object') return empty;
    const ver = Number(data.version) || 0;
    const completed = ver >= BACKFILL_VERSION && data.completed !== false && data.ok !== false;
    return {
      ...data,
      version: ver,
      completed,
      ok: data.ok !== false,
      confirmedKeys: data.confirmedKeys && typeof data.confirmedKeys === 'object' && !Array.isArray(data.confirmedKeys) ? { ...data.confirmedKeys } : {},
      skippedKeys: data.skippedKeys && typeof data.skippedKeys === 'object' && !Array.isArray(data.skippedKeys) ? { ...data.skippedKeys } : {},
      failCounts: data.failCounts && typeof data.failCounts === 'object' && !Array.isArray(data.failCounts) ? { ...data.failCounts } : {},
    };
  } catch {
    return empty;
  }
}

function saveBackfillMark(markPath = _markPath, state = {}) {
  try {
    fs.mkdirSync(path.dirname(markPath), { recursive: true });
    const tmp = `${markPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), 'utf8');
    fs.renameSync(tmp, markPath);
    return true;
  } catch {
    return false;
  }
}

function isBackfillDone(markPath = _markPath) {
  try {
    if (!fs.existsSync(markPath)) return false;
    const data = JSON.parse(fs.readFileSync(markPath, 'utf8'));
    if (!data || !(Number(data.version) >= BACKFILL_VERSION)) return false;
    if (data.completed === false || data.ok === false) return false;
    return true;
  } catch {
    return false;
  }
}

function init({ serverUrl, token }) {
  // Nested saves do not reach the shallow polling watcher. Send only eligible
  // change events to the drive uploader; never enumerate existing files here.
  if (process.platform === 'win32') {
    for (const { root, isBaseLocal } of getWatchRoots()) {
      try {
        const watcher = fs.watch(root, { recursive: true, persistent: false }, (eventType, relative) => {
          if (typeof relative !== 'string') return;
          const parts = relative.split(/[\\/]/);
          const minParts = isBaseLocal ? 2 : 1;
          if (parts.length < minParts || parts.some(part => !part || part.startsWith('.') || /^(node_modules|AppData)$/i.test(part))) return;
          const filename = parts.at(-1);
          const fullPath = path.join(root, relative);
          if (decide({ filename, fullPath }) !== 'ok') return;
          // Skip junctions and symlinks leaving the watched business folders.
          fs.realpath(fullPath, (error, real) => {
            if (error || path.relative(root, real).split(path.sep)[0] === '..' || path.isAbsolute(path.relative(root, real))) return;
            onFileChange({ eventType, filename, fullPath: real });
          });
        });
        watcher.on('error', error => { _stats.lastError = 'folder-watch: ' + error.code; });
      } catch (error) { if (error.code !== 'ENOENT') _stats.lastError = 'folder-watch: ' + error.code; }
    }
  }
  _serverUrl = serverUrl; _token = token;
  _ensureSeenShaLoaded();
  // 설정 받기가 한 번 실패하면 enabled:false 가 캐시에 굳어, 파일 이벤트·유출이력이 없는 PC는 다시 시도할 계기가 없었다(김원빈 PC 50분+ 꺼진 채 유지).
  // 꺼진 상태면 1분마다 재조회(_config 가 TTL 로 스스로 간격 조절 — 실패 시 1분, 성공 시 10분).
  setInterval(() => { if (!_cfg || !_cfg.enabled) _config().catch(() => {}); }, 60 * 1000).unref?.();
  setInterval(drainRetries, RETRY_MS).unref?.();
  // 기존 파일 일괄 업로드는 PC당 1회 자동(서버에서 기능이 켜져 있을 때만). 전 직원 PC 동시 기동 폭주 방지를 위해 2~10분 분산 시작.
  const backfillDelayMs = BACKFILL_STARTUP_MIN_MS + Math.floor(_t.random() * BACKFILL_STARTUP_JITTER_MS);
  setTimeout(async () => {
    try { const cfg = await _config(); if (isBackfillDone()) return; if (!cfg || !cfg.enabled) return; // 설정은 마커와 무관하게 먼저 받는다(health 통계가 'not-fetched'로 진단을 가리지 않게)
      const r = await backfill({}); _stats.lastBackfill = { at: new Date().toISOString(), auto: true, version: BACKFILL_VERSION, ...r, stats: undefined };
    } catch (e) { _stats.lastError = 'auto-backfill: ' + e.message; console.warn('[work-file-uploader] 자동 backfill 실패:', e.message); }
  }, backfillDelayMs).unref?.();
}

async function _config() {
  if (!_serverUrl || !_token) return null;
  if (_cfg && Date.now() - _cfgAt < _cfgTtl) return _cfg;
  try {
    const r = await fetch(`${_serverUrl}/api/daemon/nenova-ingest-config`, { headers: { Authorization: 'Bearer ' + _token, 'X-Device-Id': os.hostname() }, signal: AbortSignal.timeout(8000) });
    const j = await r.json().catch(() => ({}));
    _cfg = j && j.enabled ? j : { enabled: false, reason: (j && j.reason) || ('http ' + r.status) };
    _cfgTtl = 10 * 60 * 1000;
  } catch (e) {
    // 실패 원인을 heartbeat(cfgReason)로 보고 — 예전엔 빈 문자열이라 PC별 원인 구분이 불가능했다. 이전에 받은 정상 설정은 유지.
    const why = 'fetch: ' + ((e && e.cause && (e.cause.code || e.cause.message)) || (e && e.name) || '') + ' ' + ((e && e.message) || '');
    _cfg = (_cfg && _cfg.enabled) ? _cfg : { enabled: false, reason: why.trim().slice(0, 120) };
    _cfgTtl = 60 * 1000; // 실패는 1분 뒤 재시도(성공 시 10분 캐시)
  }
  _cfgAt = Date.now();
  return _cfg;
}

// 올릴지 결정 — 이유를 돌려준다(로그·통계용). 내용은 읽지 않고 이름·크기만 본다.
function decide(evt) {
  const name = String(evt.filename || '');
  const isApprovedTool = APPROVED_BUSINESS_TOOLS.has(name.toLowerCase());
  if (!isApprovedTool && !EXT_OK.test(name)) return 'ext';
  if (name.startsWith('~$') || name.startsWith('.') || /\.tmp$/i.test(name)) return 'temp';
  if (PERSONAL_RE.test(name)) return 'personal';
  if (isApprovedTool) return 'ok';
  // 업무 신호는 파일명뿐 아니라 '상위 폴더 경로'에서도 인정한다(예: ...\45차 발주\sheet1.xlsx — 파일명엔 신호 없지만 폴더엔 있음).
  // 개인 폴더 오탐 방지: 폴더 경로에 개인 신호가 있으면 폴더 신호를 쓰지 않는다.
  const dirPath = String(evt.fullPath || '').slice(0, -name.length);
  const dirSignal = dirPath && !PERSONAL_RE.test(dirPath) && (CYCLE_RE.test(dirPath) || WORK_RE.test(dirPath));
  if (CYCLE_RE.test(name) || WORK_RE.test(name) || dirSignal) return 'ok'; // 업무 신호가 있으면 junk 판정보다 우선
  // 신호가 없을 때만 junk(무작위 ID·무제·aaaaaa) 를 가려낸다. 과거엔 junk 를 먼저 봐서 remesa/factura/invoice 같은 소문자 단어 업무 파일이 junk 로 버려졌다.
  if (!isApprovedTool && JUNK_RE.test(name)) return 'junk';
  return 'no-signal';
}

function onFileChange(evt) {
  try {
    if (!evt || !evt.fullPath || !evt.filename) return;
    if (evt.eventType !== 'change' && evt.eventType !== 'rename') return;
    _stats.considered++;
    const why = decide(evt);
    if (why !== 'ok') {
      if (why === 'personal') _stats.skippedPersonal++;
      else if (why === 'no-signal') { _stats.skippedNoSignal++; _sample('no-signal', evt.filename); }
      else if (why === 'ext') { _stats.skippedExt++; _sample('ext', evt.filename); }
      else if (why === 'temp') { _stats.skippedTemp++; }
      else if (why === 'junk') { _stats.skippedJunk++; _sample('junk', evt.filename); }
      return;
    }
    // 저장 연타(엑셀 자동저장·복사 중) 흡수: 마지막 변경 후 8초 조용하면 올린다.
    const prev = _timers.get(evt.fullPath); if (prev) clearTimeout(prev);
    const t = setTimeout(() => { _timers.delete(evt.fullPath); _upload(evt).catch(() => {}); }, _debounceMs);
    t.unref?.();
    _timers.set(evt.fullPath, t);
  } catch {}
}

const _queueRetry = (evt, tries, why, transient = false) => {
  const realtimeTransient = transient && evt.eventType !== 'backfill';
  const since = evt._queuedSince || (evt._queuedSince = _t.now());
  if (realtimeTransient && _t.now() - since > RETRY_EXPIRE_MS) {
    _stats.failed++;
    _stats.lastError = '포기(72시간 만료): ' + why;
    _sample('failed', evt.filename);
    return;
  }
  if (!realtimeTransient && tries >= RETRY_MAX) {
    _stats.failed++;
    _stats.lastError = '포기: ' + why;
    _sample('failed', evt.filename);
    console.warn(`[work-file-uploader] 포기(${why}) ${evt.filename}`);
    return;
  }
  if (_retry.size >= RETRY_QUEUE_MAX && !_retry.has(evt.fullPath)) {
    const oldestKey = _retry.keys().next().value;
    if (oldestKey !== undefined) { _retry.delete(oldestKey); _stats.failed++; _stats.lastError = '대기열 초과로 밀려남'; }
  }
  _retry.set(evt.fullPath, { tries: tries + 1, evt });
};
let retryDrainActive = false;
async function drainRetries() {
  if (retryDrainActive || _backfillRunning || _t.now() < _cooldownUntil) return;
  retryDrainActive = true;
  try {
    let processed = 0;
    // Snapshot so a failed retry waits for the next round.
    for (const [file, entry] of [..._retry]) {
      if (processed >= RETRY_BATCH_MAX || _backfillRunning || _t.now() < _cooldownUntil) break;
      if (_retry.get(file) !== entry) continue;
      _retry.delete(file);
      try { await _upload(entry.evt, entry.tries); }
      catch { _queueRetry(entry.evt, entry.tries, 'upload'); }
      processed++;
      if (_t.now() < _cooldownUntil) break;
      if (processed < RETRY_BATCH_MAX && _retry.size > 0) {
        await _t.sleep(RETRY_PACING_MS);
      }
    }
  } finally {
    retryDrainActive = false;
  }
}
function hashFileStream(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function openFileBlob(filePath) {
  if (typeof fs.openAsBlob === 'function') {
    return fs.openAsBlob(filePath);
  }
  return fs.promises.readFile(filePath).then(buf => new Blob([buf]));
}

function uploadTimeoutMs(sizeBytes) {
  return Math.min(10 * 60 * 1000, Math.max(120000, Math.ceil(Number(sizeBytes || 0) / (512 * 1024)) * 1000 + 60000));
}

let _policy = null, _policyAt = 0;
const POLICY_TTL_MS = 10 * 60 * 1000;

async function _fetchIngestPolicy(cfg) {
  if (!cfg || !cfg.url || !cfg.token) return { ratePerSecond: 0.5, shaPrecheckPath: '' };
  if (_policy && Date.now() - _policyAt < POLICY_TTL_MS) return _policy;
  try {
    const r = await fetch(`${String(cfg.url).replace(/\/+$/, '')}/api/work/drive-ingest`, {
      method: 'OPTIONS',
      headers: { Authorization: 'Bearer ' + cfg.token },
      signal: AbortSignal.timeout(8000),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j) {
      const rate = Number(j.uploadAdmission && j.uploadAdmission.ratePerSecond);
      _policy = {
        ratePerSecond: Number.isFinite(rate) && rate > 0 ? rate : 0.5,
        shaPrecheckPath: typeof j.shaPrecheckPath === 'string' ? j.shaPrecheckPath : '',
      };
      _policyAt = Date.now();
      return _policy;
    }
  } catch {}
  return _policy || { ratePerSecond: 0.5, shaPrecheckPath: '' };
}

function computeBackfillPacingMs(ratePerSecond, fileSizeBytes = 0) {
  const rate = Math.max(0.1, Number(ratePerSecond) || 0.5);
  const base = Math.min(25000, Math.max(4000, Math.ceil((12 / rate) * 1000)));
  return Math.min(30000, base + (Number(fileSizeBytes || 0) > 5 * 1024 * 1024 ? 4000 : 0));
}

async function precheckShas(cfg, shas, precheckPath) {
  const found = new Set();
  if (!cfg || !cfg.url || !cfg.token || !precheckPath || !Array.isArray(shas) || !shas.length) return found;
  const cleanPath = precheckPath.startsWith('/') ? precheckPath : `/${precheckPath}`;
  const url = `${String(cfg.url).replace(/\/+$/, '')}${cleanPath}`;
  for (let i = 0; i < shas.length; i += 200) {
    const batch = shas.slice(i, i + 200);
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + cfg.token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ shas: batch }),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) continue;
      const j = await r.json().catch(() => ({}));
      if (j && j.success && Array.isArray(j.existing)) {
        for (const s of j.existing) {
          if (typeof s === 'string' && s) found.add(s.toLowerCase());
        }
      }
    } catch {}
  }
  return found;
}

function _upload(evt, tries = 0) {
  return _enqueueUpload(() => _uploadCore(evt, tries));
}

async function _uploadCore(evt, tries = 0) {
  const cfg = await _config(); if (!cfg || !cfg.enabled) { if (evt) evt._result = 'disabled'; return false; }

  let st; try { st = fs.statSync(evt.fullPath); } catch { if (evt) evt._result = 'missing'; return false; } // 삭제/이동됨
  if (!st.isFile()) { if (evt) evt._result = 'missing'; return false; }
  if (st.size < MIN_BYTES) { if (tries === 0) { _stats.skippedTooSmall++; _sample('too-small', evt.filename); } if (evt) evt._result = 'skipped'; return false; }
  if (Number.isFinite(MAX_BYTES) && st.size > MAX_BYTES) { if (tries === 0) { _stats.skippedTooBig++; _sample('too-big', evt.filename); } if (evt) evt._result = 'skipped'; return false; }
  let sha; try { sha = await hashFileStream(evt.fullPath); } catch { _queueRetry(evt, tries, 'locked'); if (evt) evt._result = 'locked'; return false; } // 엑셀이 잠근 중 → 5분 뒤 재시도
  _ensureSeenShaLoaded();
  if (_seenSha.has(sha)) { _stats.skippedDup++; if (evt) evt._result = 'confirmed'; return true; }
  if (st.size >= 1024 * 1024) {
    const policy = await _fetchIngestPolicy(cfg);
    if (policy && policy.shaPrecheckPath) {
      const hit = await precheckShas(cfg, [sha], policy.shaPrecheckPath);
      if (hit.has(sha)) {
        _seenSha.set(sha, Date.now());
        _scheduleSaveSeenSha();
        _stats.skippedDup++;
        _stats.shaPrecheckSkipped++;
        if (evt) evt._result = 'confirmed';
        return true;
      }
    }
  }
  let fileBlob; try { fileBlob = await openFileBlob(evt.fullPath); } catch { _queueRetry(evt, tries, 'locked'); if (evt) evt._result = 'locked'; return false; }

  await waitForCooldown();
  if (_lastPostAt > 0) {
    const sinceLast = _t.now() - _lastPostAt;
    if (sinceLast < UPLOAD_MIN_INTERVAL_MS) {
      await _t.sleep(UPLOAD_MIN_INTERVAL_MS - sinceLast);
    }
  }
  await waitForCooldown();

  let confirmed = false;
  const form = new FormData();
  form.append('file', fileBlob, evt.filename);
  form.append('filename', evt.filename);
  form.append('orbitUserId', cfg.userId || '');
  form.append('userName', cfg.userName || '');
  form.append('hostname', os.hostname());
  form.append('dir', path.basename(path.dirname(evt.fullPath)));
  form.append('mtime', new Date(st.mtimeMs).toISOString());
  form.append('eventType', evt.eventType);
  try {
    const r = await fetch(`${cfg.url}/api/work/drive-ingest`, { method: 'POST', headers: { Authorization: 'Bearer ' + cfg.token }, body: form, signal: AbortSignal.timeout(uploadTimeoutMs(st.size)) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.success) {
      _recordSuccess();
      _seenSha.set(sha, Date.now()); _scheduleSaveSeenSha(); _stats.uploaded++; _sample('uploaded', evt.filename);
      confirmed = true;
      if (evt) evt._result = 'confirmed';
      const c = j.classification || {};
      console.log(`[work-file-uploader] ${j.duplicate ? '중복' : '업로드'} ${evt.filename} → ${c.cycle || '-'} / ${c.stage || '-'}${c.sensitive ? ' 🔒' : ''}`);
    } else if (r.status >= 500 || r.status === 429 || r.status === 408) {
      if (r.status === 507) { _stats.server507++; _stats.lastError = '507 업무드라이브 저장공간 부족(서버)'; _sample('server-507', evt.filename); }
      const retryAfterSec = _parseRetryAfterSec(r.headers && r.headers.get && r.headers.get('retry-after'));
      _recordTransientFailure(retryAfterSec);
      _stats.serverRetry++; _queueRetry(evt, tries, 'server ' + r.status, true);
      if (evt) evt._result = 'transient';
    } else if (PERMANENT_4XX.has(r.status) || (r.status >= 400 && r.status < 500)) {
      // 영구 4xx(400/401/403/404/413/415/422)는 절대 재시도하지 않는다.
      _stats.failed++; _stats.lastError = `${r.status} ${j.error || ''}`.trim(); _sample('failed', evt.filename);
      if (evt) evt._result = 'permanent_4xx';
      console.warn(`[work-file-uploader] 영구 실패(재시도 안 함) ${r.status} ${evt.filename}: ${j.error || ''}`);
    } else {
      _stats.failed++; _stats.lastError = `${r.status} ${j.error || ''}`.trim(); _sample('failed', evt.filename);
      if (evt) evt._result = 'permanent_4xx';
      console.warn(`[work-file-uploader] 실패 ${r.status} ${evt.filename}: ${j.error || ''}`);
    }
  } catch (e) {
    _recordTransientFailure(0);
    _stats.lastError = 'network: ' + e.message;
    _queueRetry(evt, tries, 'network', true);
    if (evt) evt._result = 'transient';
  } finally {
    _lastPostAt = _t.now();
  }
  // sha 캐시 30일 정리
  _pruneSeenSha(_seenSha);
  return confirmed;
}

function getStats() {
  return {
    ..._stats,
    enabled: !!(_cfg && _cfg.enabled),
    cfgUser: _cfg ? (_cfg.userName || '') : '',
    cfgReason: _cfg ? (_cfg.reason || '') : 'not-fetched',
    retryQueue: _retry.size,
    seenShaCount: _seenSha.size,
    cooldownSec: Math.max(0, Math.ceil((_cooldownUntil - Date.now()) / 1000)),
    serverRatePerSec: _policy ? _policy.ratePerSecond : null,
    samples: _samples,
  };
} // samples: 사유별 최근 파일명(개인 제외) — 서버에서 바로 누락 원인 확인

// 기존 파일 일괄 업로드(backfill) — 서버 명령 'drive-backfill' 로 1회 실행. 감시 폴더 3곳을 하위 depth 단계까지 훑어
// 같은 게이트(decide)를 통과하는 파일만, 최근 maxAgeDays 내 수정본만, 초당 1건 간격으로 올린다(서버·PC 부하 방지).
// 중복(sha)은 서버가 걸러 주므로 여러 번 실행해도 안전하다.
let _backfillRunning = false, _rootsOverride = null;
async function backfill({ depth = 4, maxFiles = 1000, maxAgeDays = 548, dryRun = false } = {}) {
  const cfg = await _config(); if (!cfg || !cfg.enabled) { _stats.lastBackfill = { at: new Date().toISOString(), ok: false, reason: 'not-enabled' }; return { ok: false, reason: 'not-enabled' }; }
  if (cfg.backfillPaused && !dryRun) return { ok: false, reason: 'paused' }; // 서버 DRIVE_BACKFILL_PAUSED=1 (실시간 업로드는 계속)
  if (_backfillRunning) return { ok: false, reason: 'already-running' };
  _backfillRunning = true;
  try {
    return await runBackfill({ depth, maxFiles, maxAgeDays, dryRun });
  } finally {
    _backfillRunning = false;
  }
}

async function runBackfill({ depth, maxFiles, maxAgeDays, dryRun }) {
  const home = os.homedir(); const roots = _rootsOverride || getWatchRoots().map((r) => r.root);
  const cut = Date.now() - maxAgeDays * 86400e3;
  const markState = dryRun ? { confirmedKeys: {}, skippedKeys: {}, failCounts: {} } : loadBackfillMark(_markPath);
  const found = [];
  let alreadyConfirmed = 0, alreadySkipped = 0;
  const walk = (dir, d) => {
    if (d > depth || found.length >= maxFiles * 3) return;
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.') || e.name.startsWith('~$') || /^(node_modules|\.git|AppData)$/i.test(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full, d + 1); continue; }
      if (!e.isFile() || decide({ filename: e.name, fullPath: full }) !== 'ok') continue;
      let st; try { st = fs.statSync(full); } catch { continue; }
      if (st.size < MIN_BYTES || (Number.isFinite(MAX_BYTES) && st.size > MAX_BYTES) || st.mtimeMs < cut) continue;
      const key = _backfillFileKey(full, st.mtimeMs, st.size);
      if (markState.confirmedKeys[key]) { alreadyConfirmed++; continue; }
      if (markState.skippedKeys[key]) { alreadySkipped++; continue; }
      found.push({ full, name: e.name, mtime: st.mtimeMs, size: st.size, key });
    }
  };
  for (const r of roots) walk(r, 1);
  found.sort((a, b) => b.mtime - a.mtime); // 최신부터
  // 큰 파일(20MB 이상)은 작은 파일을 다 보낸 뒤로(같은 maxFiles 안에서 순서만 바꾼다)
  const list0 = found.slice(0, maxFiles);
  const hasMore = found.length > list0.length;
  const list = [...list0.filter((x) => x.size < BACKFILL_BIG_BYTES), ...list0.filter((x) => x.size >= BACKFILL_BIG_BYTES)];
  const totalCandidates = found.length + alreadyConfirmed + alreadySkipped;
  console.log(`[work-file-uploader] backfill 시작: 미처리 ${found.length}건(기완료 ${alreadyConfirmed}건, 영구제외 ${alreadySkipped}건), 이번 대상 ${list.length}건${dryRun ? ' (dryRun — 목록만)' : ''}`);
  if (dryRun) { return { ok: true, dryRun: true, candidates: totalCandidates, sample: list.slice(0, 60).map((f) => path.relative(home, f.full)) }; }

  if (list.length === 0) {
    const s = getStats();
    markState.version = BACKFILL_VERSION;
    markState.completed = true;
    markState.ok = true;
    markState.updatedAt = new Date().toISOString();
    saveBackfillMark(_markPath, markState);
    _stats.lastBackfill = { at: markState.updatedAt, version: BACKFILL_VERSION, ok: true, candidates: totalCandidates, attempted: alreadyConfirmed + alreadySkipped, confirmed: alreadyConfirmed, skippedPermanent: alreadySkipped };
    return { ok: true, candidates: totalCandidates, attempted: alreadyConfirmed + alreadySkipped, confirmed: alreadyConfirmed, skippedPermanent: alreadySkipped, stats: s };
  }

  let n = 0, confirmed = 0, skippedPermanent = 0;
  _ensureSeenShaLoaded();
  const cfg = await _config();
  const policy = await _fetchIngestPolicy(cfg);
  if (policy && policy.shaPrecheckPath && list.length) {
    const toCheck = [];
    for (const f of list) {
      try {
        const sha = await hashFileStream(f.full);
        if (!_seenSha.has(sha)) toCheck.push(sha);
      } catch {}
    }
    if (toCheck.length) {
      const existing = await precheckShas(cfg, [...new Set(toCheck)], policy.shaPrecheckPath);
      if (existing.size) {
        const now = Date.now();
        for (const sha of toCheck) {
          if (existing.has(sha)) {
            _seenSha.set(sha, now);
            _stats.shaPrecheckSkipped++;
          }
        }
        _scheduleSaveSeenSha();
      }
    }
  }
  const persistProgress = (completed, okFlag) => {
    markState.version = BACKFILL_VERSION;
    markState.completed = Boolean(completed);
    markState.ok = Boolean(okFlag);
    markState.updatedAt = new Date().toISOString();
    saveBackfillMark(_markPath, markState);
  };
  let paused = false;
  try {
    for (const f of list) {
      const cfgNow = await _config();
      if (cfgNow && cfgNow.backfillPaused) { paused = true; break; } // 진행 중에도 서버 설정(최대 10분 캐시)으로 멈춤
      await waitForCooldown();
      if (f.size >= BACKFILL_BIG_BYTES && _lastBusyAt) {
        const quietAt = _lastBusyAt + BACKFILL_BIG_QUIET_MS;
        if (quietAt > _t.now()) await _t.sleep(quietAt - _t.now());
      }
      const dupBefore = _stats.skippedDup;
      const evt = { eventType: 'backfill', filename: f.name, fullPath: f.full };
      const uploaded = await _upload(evt);
      if (uploaded) {
        confirmed++;
        markState.confirmedKeys[f.key] = _t.now();
        delete markState.failCounts[f.key];
      } else if (evt._result === 'permanent_4xx' || evt._result === 'skipped') {
        markState.skippedKeys[f.key] = { reason: evt._result, at: _t.now() };
        delete markState.failCounts[f.key];
        skippedPermanent++;
      } else if (evt._result === 'locked' || evt._result === 'missing') {
        const nextFails = (Number(markState.failCounts[f.key]) || 0) + 1;
        markState.failCounts[f.key] = nextFails;
        if (nextFails >= BACKFILL_FAIL_MAX) {
          markState.skippedKeys[f.key] = { reason: evt._result, at: _t.now(), tries: nextFails };
          delete markState.failCounts[f.key];
          skippedPermanent++;
        }
      }
      n++;
      if (n % BACKFILL_SAVE_EVERY === 0) persistProgress(false, false);
      if (_stats.skippedDup > dupBefore) {
        await _t.sleep(50);
      } else if (evt._result !== 'locked' && evt._result !== 'missing' && evt._result !== 'permanent_4xx') {
        await waitForCooldown();
        const knobMs = Number(cfgNow && cfgNow.backfillIntervalSec) > 0
          ? Math.min(BACKFILL_GAP_MAX_SEC, Math.max(BACKFILL_GAP_MIN_SEC, Number(cfgNow.backfillIntervalSec))) * 1000 : 0;
        await _t.sleep(Math.max(knobMs, computeBackfillPacingMs(policy && policy.ratePerSecond, f.size)));
      }
    }
  } finally {
    const resolved = confirmed + skippedPermanent;
    const allDone = !paused && !hasMore && (n === list.length && resolved >= Math.ceil(list.length * 0.8));
    persistProgress(allDone, allDone);
  }
  const s = getStats();
  const resolved = confirmed + skippedPermanent;
  const ok = !paused && !hasMore && (list.length === 0 || (n === list.length && resolved >= Math.ceil(list.length * 0.8)));
  _stats.lastBackfill = { at: new Date().toISOString(), version: BACKFILL_VERSION, ok, candidates: totalCandidates, attempted: n, confirmed, skippedPermanent, hasMore };
  console.log(`[work-file-uploader] backfill 완료: 시도 ${n}, 누적 업로드 ${s.uploaded}, 중복 ${s.skippedDup}, 실패 ${s.failed}`);
  return { ok, candidates: totalCandidates, attempted: n, confirmed, skippedPermanent, hasMore, ...(paused ? { reason: 'paused' } : {}), stats: s };
}

// 시험 전용(운영 코드에서 쓰지 않음): 서버 주소·기억 파일 경로·시계를 바꿔 끼운다.
const __test = {
  configure({ serverUrl, token, seenShaPath, markPath, roots, now, sleep, random, debounceMs } = {}) {
    if (serverUrl !== undefined) _serverUrl = serverUrl;
    if (token !== undefined) _token = token;
    if (seenShaPath !== undefined) { _seenShaPath = seenShaPath; _seenSha.clear(); _seenShaLoaded = false; }
    if (markPath !== undefined) _markPath = markPath;
    if (roots !== undefined) _rootsOverride = roots;
    if (now) _t.now = now;
    if (sleep) _t.sleep = sleep;
    if (random) _t.random = random;
    if (debounceMs !== undefined) _debounceMs = debounceMs;
  },
  reset() {
    if (_saveShaTimer) { clearTimeout(_saveShaTimer); _saveShaTimer = null; }
    _cfg = null; _cfgAt = 0; _policy = null; _policyAt = 0; _seenSha.clear(); _seenShaLoaded = false;
    _retry.clear(); _timers.forEach(clearTimeout); _timers.clear();
    while (_uploadQueue.length) { const j = _uploadQueue.shift(); try { j.resolve(false); } catch {} }
    _uploadActive = false; _lastPostAt = 0; _debounceMs = 8000;
    _consecutiveErrors = 0; _cooldownUntil = 0; _lastBusyAt = 0;
    for (const k of Object.keys(_stats)) if (typeof _stats[k] === 'number') _stats[k] = 0;
  },
  upload: (evt, tries) => _upload(evt, tries),
  drainRetries, saveSeenShaNow: () => saveSeenSha(_seenShaPath, _seenSha), retryQueue: () => _retry,
  state: () => ({ cooldownUntil: _cooldownUntil, consecutiveErrors: _consecutiveErrors, lastBusyAt: _lastBusyAt, lastPostAt: _lastPostAt, uploadQueueSize: _uploadQueue.length }),
};

module.exports = { __test, init, onFileChange, decide, getStats, backfill, getConfig: _config, getWatchRoots, isBackfillDone, loadBackfillMark, saveBackfillMark, BACKFILL_VERSION, BACKFILL_STARTUP_MIN_MS, BACKFILL_STARTUP_JITTER_MS, BACKFILL_SAVE_EVERY, BACKFILL_FAIL_MAX, UPLOAD_MIN_INTERVAL_MS, PERMANENT_4XX, MAX_BYTES, hashFileStream, openFileBlob, uploadTimeoutMs, computeBackoffMs, computeBackfillPacingMs, precheckShas, _fetchIngestPolicy, loadSeenSha, saveSeenSha, RETRY_MAX, RETRY_BATCH_MAX, RETRY_QUEUE_MAX };
