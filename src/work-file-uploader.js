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
// 시험에서 시계·대기·난수를 바꿔 끼우기 위한 얇은 층(운영에서는 실제 함수).
const _t = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), random: () => Math.random() };

let _timers = new Map();      // fullPath → setTimeout (저장 연타 흡수)
// heartbeat로 서버에 보고(PC별 원격 진단). 기존 필드명 유지 + 사유별 세분화 추가.
// 이전엔 considered 만 세고 ext/temp/junk/크기초과는 어떤 버킷에도 안 들어가 "considered 큰데 uploaded 0"의 원인을 서버에서 볼 수 없었다.
let _stats = {
  considered: 0, uploaded: 0, skippedPersonal: 0, skippedNoSignal: 0, skippedDup: 0, failed: 0, lastError: '', lastBackfill: null,
  skippedExt: 0, skippedTemp: 0, skippedJunk: 0, skippedTooSmall: 0, skippedTooBig: 0, server507: 0, serverRetry: 0,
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
const _retry = new Map();     // fullPath → { tries, evt, since } — 잠긴 파일은 5분 뒤 최대 3회, 서버 429·5xx·네트워크는 만료(72시간)까지 재시도
const RETRY_MS = 5 * 60 * 1000, RETRY_MAX = 3;
const RETRY_EXPIRE_MS = 72 * 3600 * 1000, RETRY_QUEUE_MAX = 500; // 서버가 바쁠 때 실시간 파일을 버리지 않되, 대기열이 끝없이 커지지 않게
const BACKFILL_MARK = path.join(os.homedir(), '.orbit', 'drive-backfill-done.json'); // 기존 파일 일괄 업로드 1회 완료 표식
const BACKFILL_VERSION = 3;
let _markPath = BACKFILL_MARK;

// ── 보낼 속도 ──────────────────────────────────────────────────────────────
// 2026-12-02: #167 백필이 PC마다 1,000개를 1.2초 간격(분당 50건)으로 보내 네노바웹이 CPU 100%·반복 재시작.
// 실시간(방금 저장한 파일)은 PC당 2초 간격, 백필은 기본 20초(+0~50% 무작위) 간격이고 실시간이 기다리면 양보한다.
const REALTIME_GAP_MS = 2000;
const BACKFILL_GAP_DEFAULT_SEC = 20, BACKFILL_GAP_MIN_SEC = 5, BACKFILL_GAP_MAX_SEC = 600; // 서버 설정 backfillIntervalSec 로 조절 가능
const BACKFILL_BACKOFF_MAX_MS = 30 * 60 * 1000; // 429·503 연속 시 백필만 최대 30분까지 지수적으로 뒤로 민다
const BACKFILL_FILE_TRIES = 8;                  // 한 파일이 서버 혼잡으로 계속 밀리면 이번 회차에서는 넘기고 다음 회차에
const AUTO_BACKFILL_DELAY_MS = 2 * 60 * 1000, AUTO_BACKFILL_JITTER_MS = 30 * 60 * 1000; // PC마다 시작 시각을 흩뜨린다
const COMMAND_BACKFILL_JITTER_SEC = 300;
let _pauseUntil = 0, _backfillPauseUntil = 0, _backfillBackoffMs = 0, _lastSendAt = 0, _lastBackfillSendAt = 0, _realtimeWaiting = 0, _lastBusyAt = 0;
// 큰 파일(#171로 상한 제거): 서버 수신 상한(429)은 본문을 받기 전에 판정하지만 앞단 프록시(Nginx 기본 request buffering)는 본문을 다 받은 뒤 넘기므로
// 429여도 본문 전체가 이미 전송된다. 백필에서는 큰 파일을 맨 뒤로 미루고, 최근 10분 안에 429·5xx 가 없을 때만 보낸다.
const BACKFILL_BIG_BYTES = 20 * 1024 * 1024, BACKFILL_BIG_QUIET_MS = 10 * 60 * 1000;

// ── 올린 파일 기억(디스크) ─────────────────────────────────────────────────
// 예전엔 메모리(_seenSha)에만 있어 프로그램이 재시작될 때마다 백필이 같은 파일 본문을 다시 보냈다.
// 경로+크기+수정시각이 같으면 파일을 열지도 않고 건너뛰고, 내용 해시가 이미 확인된 것도 다시 보내지 않는다.
const LEDGER_PATH = path.join(os.homedir(), '.orbit', 'drive-upload-ledger.json');
const LEDGER_MAX_FILES = 30000, LEDGER_MAX_SHAS = 30000, LEDGER_SAVE_DELAY_MS = 3000;
let _ledgerPath = LEDGER_PATH, _ledger = null, _ledgerDirty = false, _ledgerTimer = null, _ledgerExitHook = false;

function _pathKey(p) { const r = path.resolve(String(p || '')); return process.platform === 'win32' ? r.toLowerCase() : r; }

function _loadLedger() {
  if (_ledger) return _ledger;
  _ledger = { files: new Map(), shas: new Map() };
  try {
    const j = JSON.parse(fs.readFileSync(_ledgerPath, 'utf8'));
    if (j && j.v === 1) {
      for (const [k, e] of Object.entries(j.files || {})) if (e && typeof e === 'object' && Number.isFinite(e.s) && Number.isFinite(e.m)) _ledger.files.set(k, e);
      for (const [s, at] of Object.entries(j.shas || {})) if (/^[0-9a-f]{64}$/.test(s)) _ledger.shas.set(s, Number(at) || 0);
    }
  } catch { /* 없음·깨짐 → 빈 상태로 시작(최악의 경우 서버가 duplicate 로 걸러 준다) */ }
  if (!_ledgerExitHook) { _ledgerExitHook = true; try { process.on('exit', () => _saveLedgerNow()); } catch {} }
  return _ledger;
}

function _prune(map, max) {
  if (map.size <= max) return;
  const at = (v) => (typeof v === 'number' ? v : Number(v && v.at) || 0);
  const sorted = [...map].sort((a, b) => at(a[1]) - at(b[1]));
  for (let i = 0; i < sorted.length - max; i++) map.delete(sorted[i][0]);
}

function _saveLedgerNow() {
  if (_ledgerTimer) { clearTimeout(_ledgerTimer); _ledgerTimer = null; }
  if (!_ledger || !_ledgerDirty) return;
  _prune(_ledger.files, LEDGER_MAX_FILES); _prune(_ledger.shas, LEDGER_MAX_SHAS);
  const tmp = `${_ledgerPath}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(_ledgerPath), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, files: Object.fromEntries(_ledger.files), shas: Object.fromEntries(_ledger.shas) }));
    fs.renameSync(tmp, _ledgerPath); // 원자적 교체 — 쓰다 끊겨도 이전 파일은 온전
    _ledgerDirty = false;
  } catch (e) {
    _stats.lastError = 'ledger: ' + (e.code || e.message);
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function _markLedger(fullPath, st, sha, result) {
  const L = _loadLedger(); const at = _t.now();
  if (st) L.files.set(_pathKey(fullPath), { s: st.size, m: Math.floor(st.mtimeMs), sha: sha || '', r: result, at });
  if (sha && result !== 'rejected') L.shas.set(sha, at);
  _ledgerDirty = true;
  if (!_ledgerTimer) { _ledgerTimer = setTimeout(_saveLedgerNow, LEDGER_SAVE_DELAY_MS); _ledgerTimer.unref?.(); }
}

function _ledgerKnows(fullPath, st) {
  const e = _loadLedger().files.get(_pathKey(fullPath));
  return !!(e && e.s === st.size && e.m === Math.floor(st.mtimeMs));
}

function _retryAfterMs(r, fallbackSec) {
  const h = r && r.headers && typeof r.headers.get === 'function' ? r.headers.get('retry-after') : null;
  let ms = fallbackSec * 1000;
  if (h) {
    const n = Number(h);
    if (Number.isFinite(n)) ms = n * 1000;
    else { const d = Date.parse(h); if (Number.isFinite(d)) ms = d - Date.now(); }
  }
  return Math.min(Math.max(ms, 1000), 60 * 60 * 1000);
}

// 보내기 직전 대기. 실시간: 서버가 멈추라 한 시각 + PC당 2초 간격. 백필: 거기에 백필 간격·백오프, 실시간이 기다리면 양보.
async function _gate(kind, gapMs = 0, big = false) {
  if (kind !== 'backfill') _realtimeWaiting++;
  try {
    for (;;) {
      const now = _t.now();
      let until = Math.max(_pauseUntil, _lastSendAt + REALTIME_GAP_MS);
      if (kind === 'backfill') {
        until = Math.max(until, _backfillPauseUntil, _lastBackfillSendAt + gapMs);
        if (_realtimeWaiting > 0) until = Math.max(until, now + 1000);
        if (big && _lastBusyAt) until = Math.max(until, _lastBusyAt + BACKFILL_BIG_QUIET_MS);
      }
      if (until <= now) break;
      await _t.sleep(Math.min(until - now, 60 * 1000));
    }
    _lastSendAt = _t.now();
    if (kind === 'backfill') _lastBackfillSendAt = _lastSendAt;
  } finally {
    if (kind !== 'backfill') _realtimeWaiting--;
  }
}

function _onServerBusy(r) {
  _lastBusyAt = _t.now();
  const ra = _retryAfterMs(r, r.status === 429 || r.status === 503 ? 5 : 30);
  const now = _t.now();
  _pauseUntil = Math.max(_pauseUntil, now + ra);
  const base = BACKFILL_GAP_DEFAULT_SEC * 1000;
  _backfillBackoffMs = Math.min(BACKFILL_BACKOFF_MAX_MS, Math.max(base, _backfillBackoffMs * 2));
  _backfillPauseUntil = Math.max(_backfillPauseUntil, now + Math.max(ra, _backfillBackoffMs));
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

function isBackfillDone(markPath = _markPath) {
  try {
    if (!fs.existsSync(markPath)) return false;
    const data = JSON.parse(fs.readFileSync(markPath, 'utf8'));
    return Number(data && data.version) >= BACKFILL_VERSION;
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
  // 설정 받기가 한 번 실패하면 enabled:false 가 캐시에 굳어, 파일 이벤트·유출이력이 없는 PC는 다시 시도할 계기가 없었다(김원빈 PC 50분+ 꺼진 채 유지).
  // 꺼진 상태면 1분마다 재조회(_config 가 TTL 로 스스로 간격 조절 — 실패 시 1분, 성공 시 10분).
  setInterval(() => { if (!_cfg || !_cfg.enabled) _config().catch(() => {}); }, 60 * 1000).unref?.();
  setInterval(drainRetries, RETRY_MS).unref?.();
  // 기존 파일 일괄 업로드는 PC당 1회 자동(서버에서 기능이 켜져 있을 때만). 완료 표식이 있으면 건너뛴다. 재실행은 서버 명령 drive-backfill.
  // 시작 시각은 2분 + 0~30분 무작위(여러 PC가 동시에 재시작돼도 한꺼번에 몰리지 않게).
  setTimeout(() => { autoBackfill().catch(() => {}); }, AUTO_BACKFILL_DELAY_MS + Math.floor(_t.random() * AUTO_BACKFILL_JITTER_MS)).unref?.();
}

async function autoBackfill() {
  try { const cfg = await _config(); if (isBackfillDone()) return null; if (!cfg || !cfg.enabled) return null; // 설정은 마커와 무관하게 먼저 받는다(health 통계가 'not-fetched'로 진단을 가리지 않게)
    const r = await backfill({ startJitterSec: 0 }); _stats.lastBackfill = { at: new Date().toISOString(), auto: true, version: BACKFILL_VERSION, ...r, stats: undefined };
    if (r && r.ok) { fs.mkdirSync(path.dirname(_markPath), { recursive: true }); fs.writeFileSync(_markPath, JSON.stringify(_stats.lastBackfill)); }
    return r;
  } catch (e) { _stats.lastError = 'auto-backfill: ' + e.message; console.warn('[work-file-uploader] 자동 backfill 실패:', e.message); return null; }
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
    _timers.set(evt.fullPath, setTimeout(() => { _timers.delete(evt.fullPath); _upload(evt, 0, { kind: 'realtime' }).catch(() => {}); }, 8000));
  } catch {}
}

// transient=true(서버 429·5xx·네트워크): 횟수로 버리지 않고 72시간 만료까지 대기열에 둔다. 잠긴 파일은 예전대로 3회.
const _queueRetry = (evt, tries, why, transient = false, since = _t.now()) => {
  const give = (reason) => { _stats.failed++; _stats.lastError = '포기: ' + reason; _sample('failed', evt.filename); console.warn(`[work-file-uploader] 포기(${reason}) ${evt.filename}`); };
  if (!transient && tries >= RETRY_MAX) return give(why);
  if (transient && _t.now() - since > RETRY_EXPIRE_MS) return give(why + ' 만료');
  if (!_retry.has(evt.fullPath) && _retry.size >= RETRY_QUEUE_MAX) { // 가장 오래된 것부터 내보낸다
    const [oldKey, old] = _retry.entries().next().value; _retry.delete(oldKey); give('대기열 초과 ' + (old && old.evt ? old.evt.filename : ''));
  }
  _retry.set(evt.fullPath, { tries: tries + 1, evt, since });
};
let retryDrainActive = false;
async function drainRetries() {
  if (retryDrainActive) return;
  retryDrainActive = true;
  try {
    // Snapshot so a failed retry waits for the next round.
    for (const [file, entry] of [..._retry]) {
      if (_retry.get(file) !== entry) continue;
      _retry.delete(file);
      try { await _upload(entry.evt, entry.tries, { kind: 'retry', since: entry.since }); }
      catch { _queueRetry(entry.evt, entry.tries, 'upload', true, entry.since); }
      if (_pauseUntil > _t.now()) break; // 서버가 혼잡하다고 했으면 남은 것은 다음 회차(5분 뒤)로
    }
  } finally {
    retryDrainActive = false;
  }
}
// 결과: 'sent'(새로 저장) | 'dup'(서버에 이미 있음) | 'known'(이 PC 기억으로 건너뜀) | 'rejected'(4xx, 다시 보내도 같음)
//       | 'retry'(서버 혼잡·네트워크 — 다시 보낼 것) | 'locked' | 'skip'(없음·크기 미달 등) | 'off'(설정 꺼짐)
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

async function _upload(evt, tries = 0, opts = {}) {
  const kind = opts.kind || 'realtime';
  const since = opts.since || _t.now();
  const backfillMode = kind === 'backfill';
  const cfg = await _config(); if (!cfg || !cfg.enabled || (backfillMode && cfg.backfillPaused)) return 'off';

  let st; try { st = fs.statSync(evt.fullPath); } catch { return 'skip'; } // 삭제/이동됨
  if (!st.isFile()) return 'skip';
  if (st.size < MIN_BYTES) { if (tries === 0) { _stats.skippedTooSmall++; _sample('too-small', evt.filename); } return 'skip'; }
  if (Number.isFinite(MAX_BYTES) && st.size > MAX_BYTES) { if (tries === 0) { _stats.skippedTooBig++; _sample('too-big', evt.filename); } return 'skip'; }
  if (_ledgerKnows(evt.fullPath, st)) { _stats.skippedDup++; return 'known'; } // 같은 경로·크기·수정시각 → 파일을 열지도 않는다
  const onLocked = () => { if (!backfillMode) _queueRetry(evt, tries, 'locked'); return 'locked'; }; // 엑셀이 잠근 중 → 5분 뒤 재시도
  let sha; try { sha = await hashFileStream(evt.fullPath); } catch { return onLocked(); }
  if (_loadLedger().shas.has(sha)) { _stats.skippedDup++; _markLedger(evt.fullPath, st, sha, 'dup'); return 'known'; }

  let fileBlob; try { fileBlob = await openFileBlob(evt.fullPath); } catch { return onLocked(); }
  await _gate(backfillMode ? 'backfill' : 'realtime', opts.gapMs || 0, backfillMode && st.size >= BACKFILL_BIG_BYTES);
  let result = 'retry';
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
      _stats.uploaded++; _sample('uploaded', evt.filename);
      result = j.duplicate ? 'dup' : 'sent';
      _markLedger(evt.fullPath, st, sha, result);
      _backfillBackoffMs = 0;
      const c = j.classification || {};
      console.log(`[work-file-uploader] ${j.duplicate ? '중복' : '업로드'} ${evt.filename} → ${c.cycle || '-'} / ${c.stage || '-'}${c.sensitive ? ' 🔒' : ''}`);
    } else if (r.status >= 500 || r.status === 429) {
      if (r.status === 507) { _stats.server507++; _stats.lastError = '507 업무드라이브 저장공간 부족(서버)'; _sample('server-507', evt.filename); }
      if (r.status === 429) _stats.server429 = (_stats.server429 || 0) + 1;
      _stats.serverRetry++; _onServerBusy(r);
      if (!backfillMode) _queueRetry(evt, tries, 'server ' + r.status, true, since);
    } else { // 4xx는 재시도해도 같음 — 같은 내용(경로·크기·수정시각)은 다시 보내지 않는다. 파일이 바뀌면 다시 시도.
      result = 'rejected';
      _markLedger(evt.fullPath, st, sha, 'rejected');
      _stats.failed++; _stats.lastError = `${r.status} ${j.error || ''}`.trim(); _sample('failed', evt.filename); console.warn(`[work-file-uploader] 실패 ${r.status} ${evt.filename}: ${j.error || ''}`);
    }
  } catch (e) {
    _stats.lastError = 'network: ' + e.message;
    if (backfillMode) _backfillPauseUntil = Math.max(_backfillPauseUntil, _t.now() + 60 * 1000);
    else _queueRetry(evt, tries, 'network', true, since);
  }
  return result;
}
const SETTLED = new Set(['sent', 'dup', 'known', 'rejected', 'skip']);

function getStats() { const now = _t.now(); return { ..._stats, enabled: !!(_cfg && _cfg.enabled), cfgUser: _cfg ? (_cfg.userName || '') : '', cfgReason: _cfg ? (_cfg.reason || '') : 'not-fetched', retryQueue: _retry.size, ledgerFiles: _ledger ? _ledger.files.size : null, pauseSec: Math.max(0, Math.round((_pauseUntil - now) / 1000)), backfillPauseSec: Math.max(0, Math.round((_backfillPauseUntil - now) / 1000)), samples: _samples }; } // samples: 사유별 최근 파일명(개인 제외) — 서버에서 바로 누락 원인 확인

// 기존 파일 일괄 업로드(backfill) — PC당 1회 자동 또는 서버 명령 'drive-backfill'. 감시 폴더를 하위 depth 단계까지 훑어
// 같은 게이트(decide)를 통과하는 파일만, 최근 maxAgeDays 내 수정본만 올린다.
// 간격: 기본 20초(+0~50% 무작위, 서버 설정 backfillIntervalSec 또는 명령 intervalSec), 이 PC가 이미 올린 파일은 보내지 않는다.
let _backfillRunning = false, _rootsOverride = null;
function _clampNum(v, lo, hi, dflt) { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; }
async function backfill({ depth = 4, maxFiles = 1000, maxAgeDays = 548, dryRun = false, intervalSec, startJitterSec = COMMAND_BACKFILL_JITTER_SEC } = {}) {
  const cfg = await _config(); if (!cfg || !cfg.enabled) { _stats.lastBackfill = { at: new Date().toISOString(), ok: false, reason: 'not-enabled' }; return { ok: false, reason: 'not-enabled' }; }
  if (cfg.backfillPaused && !dryRun) return { ok: false, reason: 'paused' }; // 서버 DRIVE_BACKFILL_PAUSED=1 (실시간 업로드는 계속)
  if (_backfillRunning) return { ok: false, reason: 'already-running' };
  _backfillRunning = true;
  try {
    const gapSec = _clampNum(intervalSec ?? cfg.backfillIntervalSec, BACKFILL_GAP_MIN_SEC, BACKFILL_GAP_MAX_SEC, BACKFILL_GAP_DEFAULT_SEC);
    const jitterSec = _clampNum(startJitterSec, 0, 3600, COMMAND_BACKFILL_JITTER_SEC);
    if (!dryRun && jitterSec > 0) await _t.sleep(Math.floor(_t.random() * jitterSec * 1000)); // 여러 PC에 명령이 동시에 가도 흩어서 시작
    return await runBackfill({ depth, maxFiles, maxAgeDays, dryRun, gapSec });
  } finally {
    _backfillRunning = false;
  }
}

async function runBackfill({ depth, maxFiles, maxAgeDays, dryRun, gapSec = BACKFILL_GAP_DEFAULT_SEC }) {
  const home = os.homedir(); const roots = _rootsOverride || getWatchRoots().map((r) => r.root);
  const cut = Date.now() - maxAgeDays * 86400e3; const found = [];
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
      found.push({ full, name: e.name, mtime: st.mtimeMs, size: st.size });
    }
  };
  for (const r of roots) walk(r, 1);
  found.sort((a, b) => b.mtime - a.mtime); // 최신부터
  // 큰 파일(20MB 이상)은 작은 파일을 다 보낸 뒤로(같은 1,000개 안에서 순서만 바꾼다)
  const list0 = found.slice(0, maxFiles);
  const listOrdered = [...list0.filter((x) => x.size < BACKFILL_BIG_BYTES), ...list0.filter((x) => x.size >= BACKFILL_BIG_BYTES)];
  const list = listOrdered;
  console.log(`[work-file-uploader] backfill 시작: 후보 ${found.length}건, 올릴 것 ${list.length}건${dryRun ? ' (dryRun — 목록만)' : ''}`);
  if (dryRun) { return { ok: true, dryRun: true, candidates: found.length, sample: list.slice(0, 60).map((f) => path.relative(home, f.full)) }; }
  let n = 0, confirmed = 0, sent = 0, known = 0;
  for (const f of list) {
    const evt = { eventType: 'backfill', filename: f.name, fullPath: f.full };
    let r = 'retry';
    for (let tryNo = 0; tryNo < BACKFILL_FILE_TRIES && r === 'retry'; tryNo++) {
      const gapMs = Math.round(gapSec * 1000 * (1 + _t.random() * 0.5));
      r = await _upload(evt, tryNo, { kind: 'backfill', gapMs });
    }
    if (r === 'off') break; // 설정이 꺼졌으면 멈춘다(다음 회차에 기억된 파일은 건너뛰므로 처음부터 다시 보내지 않음)
    n++;
    if (r === 'sent' || r === 'dup') sent++;
    if (r === 'known') known++;
    if (SETTLED.has(r)) confirmed++;
  }
  _saveLedgerNow();
  const s = getStats();
  _stats.lastBackfill = { at: new Date().toISOString(), version: BACKFILL_VERSION, ok: confirmed === list.length, candidates: found.length, attempted: n, confirmed, sent, known, gapSec };
  console.log(`[work-file-uploader] backfill 완료: 시도 ${n}, 전송 ${sent}, 기억으로 건너뜀 ${known}, 누적 업로드 ${s.uploaded}, 실패 ${s.failed}`);
  return { ok: confirmed === list.length, candidates: found.length, attempted: n, confirmed, sent, known, stats: s };
}

// 시험 전용(운영 코드에서 쓰지 않음): 서버 주소·기억 파일 경로·시계를 바꿔 끼운다.
const __test = {
  configure({ serverUrl, token, ledgerPath, markPath, roots, now, sleep, random } = {}) {
    if (serverUrl !== undefined) _serverUrl = serverUrl;
    if (token !== undefined) _token = token;
    if (ledgerPath !== undefined) { _ledgerPath = ledgerPath; _ledger = null; _ledgerDirty = false; }
    if (markPath !== undefined) _markPath = markPath;
    if (roots !== undefined) _rootsOverride = roots;
    if (now) _t.now = now;
    if (sleep) _t.sleep = sleep;
    if (random) _t.random = random;
  },
  reset() {
    if (_ledgerTimer) { clearTimeout(_ledgerTimer); _ledgerTimer = null; }
    _cfg = null; _cfgAt = 0; _ledger = null; _ledgerDirty = false; _retry.clear(); _timers.forEach(clearTimeout); _timers.clear();
    _pauseUntil = _backfillPauseUntil = _backfillBackoffMs = _lastSendAt = _lastBackfillSendAt = _realtimeWaiting = _lastBusyAt = 0;
    for (const k of Object.keys(_stats)) if (typeof _stats[k] === 'number') _stats[k] = 0;
  },
  upload: (evt, tries, opts) => _upload(evt, tries, opts),
  drainRetries, autoBackfill, saveLedger: () => _saveLedgerNow(), retryQueue: () => _retry,
  state: () => ({ pauseUntil: _pauseUntil, backfillPauseUntil: _backfillPauseUntil, backfillBackoffMs: _backfillBackoffMs }),
};

module.exports = { init, onFileChange, decide, getStats, backfill, getConfig: _config, getWatchRoots, isBackfillDone, BACKFILL_VERSION, MAX_BYTES, hashFileStream, openFileBlob, uploadTimeoutMs, __test };
