'use strict';
/**
 * excel-collector.js — 업무 xlsx/xlsm/xls 선별 수집 + 로컬 수식 AST·전후 시트 diff 추출기 (데몬 측)
 *
 * 동작:
 *   1) file-change-watcher가 감지한 file.change 이벤트를 받아
 *   2) 업무 엑셀만 선별(개인/민감 파일명 DENY 우선 차단 + 임시파일 제외)
 *   3) mtime+size 로 dedup (바뀐 것만)
 *   4) 로컬에서 excel-signal-extractor 로 수식(`=`) AST/템플릿 + 직전 저장 대비 sheetDiff 추출
 *   5) 원본(≤1.2MB) + sheetDiff/formulaSummary 를 POST /api/daemon/excel-ingest 로 전송
 *      (1.2MB~6MB 대용량 파일은 원본 base64 생략 후 경량 excel.sheet.diff 이벤트로 수식·diff 만 보존)
 */

const fs    = require('fs');
const path  = require('path');
const os    = require('os');
const http  = require('http');
const https = require('https');
const skiplist = require('./file-skiplist');
const excelExtractor = require('./excel-signal-extractor');

const PO_KEYWORDS = ['발주', '라움', '주광', '초이문'];
const DENY_PATTERN = /이력서|급여|연봉|주민|가족|개인|사진|청첩|진단서|보험|의료|카드명세|통장|비밀번호|password|resume|salary|personal|private/i;
const DOCTYPE_KEYWORDS = ['발주', '견적', '거래명세', '손익', '정산', '출고', '입고', '재고', '수량표',
  '단가', '매입', '매출', '선발주', '원가', '물량', '명세서', '원장', '판매내역', '주문',
  'pedido', 'invoice', 'packing', 'orden', 'claim', 'preorder'];
const PARTNER_KEYWORDS = ['라움', '주광', '초이문', '일신', '늘봄', '미카엘', '홀렉스', 'holex',
  '콜롬비아', '콜카장', 'colombia', '에콰도르', 'ecuador', '네노바', 'nenova', '미우', '센스앤센서',
  '신라', '태림'];
const CYCLE_PATTERNS = [
  /(^|[^0-9])\d{1,3}\s*차([^0-9]|$)/,
  /(^|[_\-\s])\d{2,4}[-_]\d{1,2}(?![0-9])/,
  /(^|[_\-\s])\d{4}[_\-][^\d]/,
  /^\d{2,3}(?![년월일.\s])[가-힣A-Za-z]/,
];
const EXCEL_EXT = /\.(xlsx|xlsm|xls)$/i;
const MAX_RAW_BYTES = 1.2 * 1024 * 1024;    // 서버 2MB JSON 한도 방어(base64 ~1.37x → <1.7MB)
const MAX_LOCAL_PARSE_BYTES = 6 * 1024 * 1024; // 로컬 수식·diff 추출 안전 상한(6MB)

// ── 상태 ──────────────────────────────────────────────────────────────────────
let _serverUrl = null;
let _token     = '';
let _enabled   = false;
let _onDiff    = null;
const _inflight = new Set();
const STATE_FILE = path.join(os.homedir(), '.orbit', 'excel-collect-state.json');
let _state = {}; // { fullPath: { mtimeMs, size } }
let _lastStopReason = null;

function _loadState() {
  try { _state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || {}; } catch { _state = {}; }
}
function _saveState() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(_state), 'utf8');
  } catch {}
}

// ── 초기화 ────────────────────────────────────────────────────────────────────
function init(opts = {}) {
  _serverUrl = opts.serverUrl || null;
  _token     = opts.token || '';
  _onDiff    = typeof opts.onDiff === 'function' ? opts.onDiff : null;
  _enabled   = !!(_serverUrl || _onDiff);
  _loadState();
  if (_enabled) console.log('[excel-collector] 발주서·수식·시트diff 수집 활성화');
  return _enabled;
}

// ── 발주서/업무 엑셀 판별 ────────────────────────────────────────────────────
function isPurchaseOrderFile(filename) {
  if (!filename) return false;
  if (filename.startsWith('~$') || filename.startsWith('.')) return false;
  if (!EXCEL_EXT.test(filename)) return false;
  if (DENY_PATTERN.test(filename)) return false;
  if (PO_KEYWORDS.some(k => filename.includes(k))) return true;
  const low = filename.toLowerCase();
  if (DOCTYPE_KEYWORDS.some(k => low.includes(k.toLowerCase()))) return true;
  if (PARTNER_KEYWORDS.some(k => low.includes(k.toLowerCase()))) return true;
  if (CYCLE_PATTERNS.some(re => re.test(filename))) return true;
  return false;
}

/**
 * 로컬에서 엑셀 수식 AST 및 직전 스냅샷 대비 sheetDiff 추출 (네트워크 무관, 순수 로컬 실측 가능)
 */
function analyzeLocalWorkbook(fullPath, opts = {}) {
  return excelExtractor.extractAndDiffWorkbook(fullPath, fullPath, {
    maxSheets: opts.maxSheets || 20,
    maxCells: opts.maxCells || 3000,
    maxRows: opts.maxRows || 200,
    maxChangesPerSheet: opts.maxChangesPerSheet || 80,
    store: opts.store,
  });
}

// ── file-change-watcher 콜백 진입점 ────────────────────────────────────────────
function onFileChange(evt) {
  if (!_enabled || !evt || !evt.fullPath) return;
  try {
    if (!isPurchaseOrderFile(evt.filename)) return;
    if (_inflight.has(evt.fullPath)) return;
    if (skiplist.isSkipped(evt.fullPath)) {
      _lastStopReason = 'skiplist_poison';
      return;
    }

    let stat;
    try { stat = fs.statSync(evt.fullPath); } catch { return; }
    if (!stat.isFile()) return;

    // dedup(멱등 재개): 이미 처리한 mtime+size 동일 파일은 재처리 금지
    const prev = _state[evt.fullPath];
    if (prev && prev.mtimeMs === stat.mtimeMs && prev.size === stat.size) {
      _lastStopReason = 'already_processed';
      return;
    }

    if (stat.size > MAX_LOCAL_PARSE_BYTES) {
      console.warn(`[excel-collector] 스킵(용량 ${(stat.size / 1024 / 1024).toFixed(1)}MB > 6MB): ${evt.filename}`);
      _lastStopReason = 'file_too_large';
      _state[evt.fullPath] = { mtimeMs: stat.mtimeMs, size: stat.size };
      _saveState();
      return;
    }

    _inflight.add(evt.fullPath);
    if (!skiplist.beginFile(evt.fullPath)) { _inflight.delete(evt.fullPath); return; }

    let extracted = null;
    try {
      extracted = analyzeLocalWorkbook(evt.fullPath, { maxChangesPerSheet: 50 });
    } catch (pe) {
      console.warn(`[excel-collector] 로컬 수식 추출 실패(${evt.filename}):`, pe.message);
    }

    // 전후 시트 diff 또는 1.2MB 초과 워크북의 수식 요약은 경량 이벤트로도 즉시 보고
    if (extracted && _onDiff) {
      const hasChanges = extracted.sheetDiff && extracted.sheetDiff.hasPrevSnapshot && extracted.sheetDiff.summary.totalChangedCells > 0;
      const oversizeRaw = stat.size > MAX_RAW_BYTES;
      if (hasChanges || oversizeRaw) {
        try {
          _onDiff({
            file: evt.filename,
            dir: evt.dir,
            summary: extracted.summary,
            sheetDiff: {
              hasPrevSnapshot: extracted.sheetDiff.hasPrevSnapshot,
              addedSheets: extracted.sheetDiff.addedSheets,
              removedSheets: extracted.sheetDiff.removedSheets,
              summary: extracted.sheetDiff.summary,
              changedSheets: extracted.sheetDiff.changedSheets.slice(0, 10),
            },
            formulaTemplatesBySheet: extracted.sheets.slice(0, 10).map((s) => ({
              sheet: s.sheet,
              formulaStats: s.formulaStats,
              formulaTemplates: s.formulaTemplates.slice(0, 15),
            })),
            oversizeRawSkipped: oversizeRaw,
            mtime: new Date(stat.mtimeMs).toISOString(),
            sizeBytes: stat.size,
          });
        } catch {}
      }
    }

    if (stat.size > MAX_RAW_BYTES || !_serverUrl) {
      skiplist.endFileOk(evt.fullPath);
      _inflight.delete(evt.fullPath);
      if (stat.size > MAX_RAW_BYTES) {
        _lastStopReason = 'raw_upload_skipped_oversize_diff_only';
        _state[evt.fullPath] = { mtimeMs: stat.mtimeMs, size: stat.size };
        _saveState();
      }
      return;
    }

    const compactDiff = extracted && extracted.sheetDiff
      ? {
          hasPrevSnapshot: extracted.sheetDiff.hasPrevSnapshot,
          previousCapturedAt: extracted.sheetDiff.previousCapturedAt || null,
          addedSheets: extracted.sheetDiff.addedSheets,
          removedSheets: extracted.sheetDiff.removedSheets,
          summary: extracted.sheetDiff.summary,
          bySheet: extracted.sheetDiff.bySheet,
        }
      : undefined;

    _upload(evt.fullPath, evt.filename, stat, compactDiff, extracted ? extracted.summary : undefined)
      .then((ok) => {
        skiplist.endFileOk(evt.fullPath);
        if (ok) {
          _lastStopReason = null;
          _state[evt.fullPath] = { mtimeMs: stat.mtimeMs, size: stat.size };
          _saveState();
          console.log(`[excel-collector] 업로드 완료: ${evt.filename} (수식 ${extracted ? extracted.summary.totalFormulas : 0}개)`);
        } else {
          _lastStopReason = 'upload_no_response';
        }
      })
      .catch(() => {
        _lastStopReason = 'upload_error';
        skiplist.endFileErr(evt.fullPath);
      })
      .finally(() => { _inflight.delete(evt.fullPath); });
  } catch (e) {
    console.warn('[excel-collector] onFileChange 오류:', e.message);
  }
}

// ── 서버 업로드 ────────────────────────────────────────────────────────────────
function _upload(fullPath, filename, stat, clientSheetDiff, formulaSummary) {
  return new Promise((resolve) => {
    let base64;
    try { base64 = fs.readFileSync(fullPath).toString('base64'); }
    catch { return resolve(false); }

    let bodyObj = {
      filename,
      fileBase64: base64,
      hostname: os.hostname(),
      mtime: new Date(stat.mtimeMs).toISOString(),
      sizeBytes: stat.size,
      clientSheetDiff,
      formulaSummary,
    };
    let payload = JSON.stringify(bodyObj);
    // 2MB 전역 한도 방어: diff 가 커서 1.9MB 를 넘으면 원본만 전송(서버가 직접 파싱·diff 수행)
    if (Buffer.byteLength(payload) > 1.9 * 1024 * 1024) {
      bodyObj = {
        filename,
        fileBase64: base64,
        hostname: os.hostname(),
        mtime: new Date(stat.mtimeMs).toISOString(),
        sizeBytes: stat.size,
      };
      payload = JSON.stringify(bodyObj);
    }

    let url;
    try { url = new URL('/api/daemon/excel-ingest', _serverUrl); } catch { return resolve(false); }
    const mod = url.protocol === 'https:' ? https : http;
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
      'X-Device-Id': encodeURIComponent(os.hostname()),
    };
    if (_token) headers['Authorization'] = 'Bearer ' + _token;

    const req = mod.request({
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname,
      method: 'POST',
      headers,
      timeout: 20000,
    }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 300);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { try { req.destroy(); } catch {} resolve(false); });
    req.write(payload);
    req.end();
  });
}

function getDiagnostics() {
  return {
    enabled: _enabled,
    stopReason: _lastStopReason,
    processedFileCount: Object.keys(_state || {}).length,
    ...excelExtractor.getDiagnostics(),
  };
}

module.exports = { init, onFileChange, isPurchaseOrderFile, analyzeLocalWorkbook, getDiagnostics };
