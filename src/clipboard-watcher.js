'use strict';
/**
 * clipboard-watcher.js — 클립보드 변경 감지 + 발주서 자동 파싱 + 프라이버시 안전 복사→붙여넣기 흐름(clipboardFlow)
 *
 * 100% 하위 호환:
 *   - 기존 clipboard.change 이벤트 필드(text, length, sourceApp, windowTitle, privacy, orderFormat, parsedItems...) 유지
 *   - W-2 비밀값 가드: 업무 앱 내 복사라도 토큰(sk-, ghp_, eyJ, Bearer)·주민번호·전화번호·계좌번호·카드번호·비밀번호 입력칸은
 *     즉시 '[REDACTED_SECRET]' 마스킹 후 형태·길이·SHA256 구조 해시만 전송
 *   - 신규: Ctrl+C 시점 출처 고정(notifyCopyTrigger) + Ctrl+V 시점 대상 결합(notifyPasteTrigger) → clipboard.flow 이벤트 생성
 */

const { execSync } = require('child_process');
const os = require('os');
const { isClipboardNoise, normalizeAppName, sanitizeWindowTitle } = require('./data-quality');
const { defaultTracker: flowTracker, analyzeClipboardContent } = require('./clipboard-flow-tracker');
const { REDACTION_TOKEN } = require('./secret-redactor');

let _lastClipboard = '';
let _seeded = false;
let _timer = null;
let _quickCheckTimer = null;
let _paused = false;
let _callback = null;
let _flowCallback = null;
let _clipboardFreqByApp = {};
let _lastCopyApp = '';
let _lastCopyTime = 0;
let _lastFingerprint = '';
let _lastEmitAt = 0;
let _cachedApp = '';
let _cachedWindow = '';
let _cacheAt = 0;
let _hasExplicitCopyTrigger = false;

const CTX_TTL_MS = 15000;
const DEDUPE_MS = 30000;

function _fingerprint(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 400);
}

function _getCachedContext() {
  const now = Date.now();
  if (now - _cacheAt < CTX_TTL_MS && _cachedApp) {
    return { sourceApp: _cachedApp, sourceWindow: _cachedWindow };
  }
  _cachedApp = normalizeAppName(_getActiveApp(), '');
  _cachedWindow = sanitizeWindowTitle(_getActiveWindowTitle());
  _cacheAt = now;
  return { sourceApp: _cachedApp, sourceWindow: _cachedWindow };
}

function _getActiveApp() {
  try {
    if (process.platform === 'win32') {
      return normalizeAppName(execSync(
        'powershell.exe -NoProfile -WindowStyle Hidden -Command "(Get-Process | Where-Object {$_.MainWindowHandle -ne 0} | Sort-Object CPU -Descending | Select-Object -First 1).ProcessName"',
        { timeout: 1000, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }
      ));
    }
    if (process.platform === 'darwin') {
      const script = 'tell application "System Events" to get name of first process where frontmost is true';
      return normalizeAppName(execSync(`osascript -e '${script}'`, { timeout: 1000, encoding: 'utf8', windowsHide: true }));
    }
  } catch {}
  return '';
}

function _getActiveWindowTitle() {
  try {
    if (process.platform === 'win32') {
      return sanitizeWindowTitle(execSync(
        'powershell.exe -NoProfile -WindowStyle Hidden -Command "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Add-Type -TypeDefinition \'using System; using System.Runtime.InteropServices; public class WinAPI { [DllImport(\\\"user32.dll\\\")] public static extern IntPtr GetForegroundWindow(); [DllImport(\\\"user32.dll\\\", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder text, int count); }\'; $h=[WinAPI]::GetForegroundWindow(); $b=New-Object System.Text.StringBuilder 512; [void][WinAPI]::GetWindowText($h,$b,512); $b.ToString()"',
        { timeout: 3000, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }
      ));
    }
    if (process.platform === 'darwin') {
      const script = 'tell application "System Events" to tell (first process where frontmost is true) to get name of front window';
      return sanitizeWindowTitle(execSync(`osascript -e '${script}'`, { timeout: 1000, encoding: 'utf8', windowsHide: true }));
    }
  } catch {}
  return '';
}

// ── 발주서/주문 포맷 자동 감지 (confidence 포함) ──
function _detectOrderFormat(text) {
  if (/\[MEL\]/.test(text)) return { format: 'mel_order', confidence: 0.95 };
  if (/^ROSE\s*\//.test(text)) return { format: 'rose_order', confidence: 0.95 };
  if (/(취소|추가)/.test(text) && /\d+\s*(단|박스)/.test(text)) return { format: 'change_order', confidence: 0.9 };
  if (/창고보관/.test(text)) return { format: 'inventory', confidence: 0.85 };
  if (/출고일자|출고\s/.test(text) && /\t/.test(text)) return { format: 'shipping', confidence: 0.9 };
  if (/발주서/.test(text)) return { format: 'purchase_memo', confidence: 0.85 };
  if (/파손/.test(text) && /\d+/.test(text)) return { format: 'damage_report', confidence: 0.8 };
  if (/\t/.test(text) && /[\d,]+원|₩[\d,]+|\$[\d,.]+/.test(text)) return { format: 'price_table', confidence: 0.8 };
  if (/\d{2,3}-\d{3,4}-\d{4}/.test(text) && text.split('\n').length >= 2) return { format: 'contact_info', confidence: 0.75 };
  if (/\t/.test(text) && /\d+/.test(text) && text.split('\n').length >= 3) return { format: 'table_data', confidence: 0.7 };
  return null;
}

function _getOrderFormatString(detected) {
  return detected ? detected.format : null;
}

// ── 간이 파서: 마스킹된 클립보드 텍스트 → 주문 아이템 추출 ──
function _quickParse(safeText, format) {
  const items = [];
  try {
    if (format === 'mel_order') {
      const m = safeText.match(/\[MEL\]\s*(.*?)\s*\/\s*(.*)/s);
      if (m) {
        const segments = m[2].split(/\s*\+\s*/);
        for (const seg of segments) {
          for (const item of seg.split(/,\s*/)) {
            const im = item.trim().match(/(.+?)\s*:\s*([\d.]+)/);
            if (im && !im[1].includes(REDACTION_TOKEN)) items.push({ product: im[1].trim(), qty: parseFloat(im[2]) });
          }
        }
      }
    } else if (format === 'shipping' || format === 'inventory' || format === 'table_data') {
      for (const line of safeText.split('\n')) {
        const m = line.match(/\t([^\t]+)\t(\d+)/);
        if (m && !/합\s*계|색상|수량/.test(m[1]) && !m[1].includes(REDACTION_TOKEN)) {
          items.push({ product: m[1].trim(), qty: parseInt(m[2], 10) });
        }
      }
    } else if (format === 'change_order') {
      for (const line of safeText.split('\n')) {
        const m = line.trim().match(/(\S+)\s+(\S+)\s+(\d+)\s*(단|박스)?\s*(취소|추가)?/);
        if (m && !m[1].includes(REDACTION_TOKEN) && !m[2].includes(REDACTION_TOKEN)) {
          items.push({ customer: m[1], product: m[2], qty: parseInt(m[3], 10), action: /취소/.test(line) ? 'cancel' : 'add' });
        }
      }
    }
  } catch {}
  return items;
}

/**
 * start(onClipboardChange, opts)
 *   - opts.onFlow: (flowEvent) => void  (Ctrl+C → Ctrl+V 짝지어진 전이 이벤트 콜백)
 */
function start(onClipboardChange, opts = {}) {
  _callback = onClipboardChange;
  _flowCallback = typeof opts.onFlow === 'function' ? opts.onFlow : null;
  _timer = setInterval(_check, 5000);
  console.log('[clipboard-watcher] 시작 (5초 간격 + Ctrl+C/V 전이·비밀값 마스킹 ON)');
}

function setFlowCallback(fn) {
  _flowCallback = typeof fn === 'function' ? fn : null;
}

/**
 * keyboard-watcher 에서 Ctrl+C / Ctrl+X 감지 즉시 호출:
 * 복사 출처 앱/창을 고정하고 150ms 뒤 클립보드 내용을 빠르게 읽어 Alt+Tab 출처 오인을 막는다.
 */
function notifyCopyTrigger(ctx = {}) {
  if (_paused) return null;
  const sourceApp = normalizeAppName(ctx.app || ctx.sourceApp || '', _cachedApp);
  const sourceWindow = sanitizeWindowTitle(ctx.windowTitle || ctx.sourceWindow || '', _cachedWindow);
  if (sourceApp) { _cachedApp = sourceApp; _cachedWindow = sourceWindow; _cacheAt = Date.now(); }
  _hasExplicitCopyTrigger = true;
  const res = flowTracker.onCopyTrigger({
    ...ctx,
    sourceApp,
    sourceWindow,
  });
  if (_timer && !_quickCheckTimer) {
    _quickCheckTimer = setTimeout(() => {
      _quickCheckTimer = null;
      _check().catch(() => {});
    }, 150);
    if (_quickCheckTimer.unref) _quickCheckTimer.unref();
  }
  return res;
}

/**
 * keyboard-watcher 에서 Ctrl+V 감지 즉시 호출:
 * 복사 슬롯과 붙여넣기 대상 앱/창/컨트롤을 결합해 clipboard.flow 이벤트를 발생시킨다.
 */
function notifyPasteTrigger(ctx = {}) {
  if (_paused) return null;
  const targetApp = normalizeAppName(ctx.targetApp || ctx.app || '', _cachedApp) || 'unknown';
  const targetWindow = sanitizeWindowTitle(ctx.targetWindow || ctx.windowTitle || '', _cachedWindow);
  const flowEvt = flowTracker.onPasteTrigger({
    ...ctx,
    targetApp,
    targetWindow,
  });
  if (flowEvt && _flowCallback) {
    try { _flowCallback(flowEvt); } catch {}
  }
  return flowEvt;
}

// Windows: long-running PowerShell으로 cmd창 깜빡임 방지
let _winShell = null, _winShellFailed = false;
function _loadWinShell() {
  if (_winShell || _winShellFailed) return _winShell;
  try { _winShell = require('./win-shell'); }
  catch (e) { _winShellFailed = true; }
  return _winShell;
}

/**
 * 수집된 클립보드 원문 문자열을 처리해 안전한 clipboard.change 이벤트를 생성 (단위 테스트에서도 직접 호출 가능)
 */
function processRawClipboardText(rawText, explicitCtx = null) {
  const text = String(rawText == null ? '' : rawText);
  if (!text || text.length === 0 || text.length >= 25000) return null;
  if (isClipboardNoise(text)) return null;

  const { sourceApp, sourceWindow: _rawSourceWindow } = explicitCtx
    ? {
        sourceApp: normalizeAppName(explicitCtx.sourceApp || explicitCtx.app || '', ''),
        sourceWindow: sanitizeWindowTitle(explicitCtx.sourceWindow || explicitCtx.windowTitle || '', ''),
      }
    : _getCachedContext();

  // [2026-09-29] 송신 전 개인정보 게이트 + [2026-12-24] W-2 비밀값 원천 마스킹 통합
  let _pv = null;
  try { _pv = require('./privacy-gate').classify({ app: sourceApp, windowTitle: _rawSourceWindow }); } catch {}
  const _blocked = !!(_pv && !_pv.allow);
  if (_blocked && _pv.kind === 'personal_web') {
    return null; // 개인 웹: 이벤트 자체를 남기지 않음
  }
  if (_blocked) {
    try { require('./privacy-gate').record('clipboard', _pv); } catch {}
  }

  const { copyMeta, analyzed } = flowTracker.onClipboardContent(text, {
    ...(explicitCtx || {}),
    sourceApp,
    sourceWindow: _rawSourceWindow,
  });

  const safeText = (_blocked || analyzed.blockedByContext) ? '' : analyzed.maskedText;
  let orderDetected = (!_blocked && !analyzed.blockedByContext) ? _detectOrderFormat(safeText) : null;
  let orderFormat = _getOrderFormatString(orderDetected);
  const parsed = orderFormat ? _quickParse(safeText, orderFormat) : [];
  if (orderFormat === 'change_order' && parsed.length === 0) {
    orderDetected = null;
    orderFormat = null;
  }

  const sourceWindow = _blocked
    ? require('./privacy-gate').maskedTitle(_pv.kind)
    : (analyzed.blockedByContext ? REDACTION_TOKEN : _rawSourceWindow);

  if (sourceApp) {
    _clipboardFreqByApp[sourceApp] = (_clipboardFreqByApp[sourceApp] || 0) + 1;
  }

  const now = Date.now();
  const copyPasteGap = _lastCopyTime > 0 ? now - _lastCopyTime : null;
  const copySourceApp = _lastCopyApp;
  _lastCopyApp = copyMeta.sourceApp || sourceApp;
  _lastCopyTime = now;

  const privacyMeta = _blocked
    ? { redacted: true, kind: _pv.kind, reason: _pv.reason, charCount: text.length }
    : (analyzed.redacted
      ? {
          redacted: true,
          kind: analyzed.blockedByContext ? analyzed.blockKind : 'secret_masked',
          reason: analyzed.blockReason || (analyzed.redactedTypes || []).join(','),
          redactedTypes: analyzed.redactedTypes,
          charCount: text.length,
        }
      : undefined);

  const evt = {
    type: 'clipboard.change',
    text: safeText.substring(0, 2000),
    privacy: privacyMeta,
    length: text.length,
    sourceApp: copyMeta.sourceApp || sourceApp,
    windowTitle: sourceWindow,
    isTabularTsv: analyzed.isTabularTsv,
    isMultiRowTable: analyzed.isMultiRowTable,
    rowCount: analyzed.rowCount,
    colCount: analyzed.colCount,
    tsvRows: analyzed.tsvRows,
    tsvCols: analyzed.tsvCols,
    contentFingerprint: analyzed.contentFingerprint,
    structureHash: analyzed.structureHash,
    redacted: analyzed.redacted || _blocked,
    redactedTypes: analyzed.redactedTypes && analyzed.redactedTypes.length > 0 ? analyzed.redactedTypes : undefined,
    copySequence: copySourceApp && copySourceApp !== (copyMeta.sourceApp || sourceApp) ? {
      fromApp: copySourceApp,
      toApp: copyMeta.sourceApp || sourceApp,
      gapMs: copyPasteGap,
    } : undefined,
    clipboardFreqByApp: { ..._clipboardFreqByApp },
    orderFormat: orderFormat,
    orderConfidence: orderDetected ? orderDetected.confidence : undefined,
    parsedItems: !_blocked && !analyzed.blockedByContext && parsed.length > 0 ? parsed : undefined,
    parsedCount: (!_blocked && !analyzed.blockedByContext && parsed.length) || undefined,
    timestamp: new Date(now).toISOString(),
  };

  if (_callback) _callback(evt);
  if (orderFormat) {
    console.log(`[clipboard-watcher] 발주서 감지: ${orderFormat} (신뢰도: ${orderDetected.confidence}), ${parsed.length}건 파싱, 앱: ${evt.sourceApp}/${sourceWindow}`);
  }
  return evt;
}

async function _check() {
  if (_paused) return;
  try {
    try {
      if (Math.round((1 - os.freemem() / os.totalmem()) * 100) >= 94) return;
    } catch {}
    let text = '';
    if (process.platform === 'win32') {
      const ws = _loadWinShell();
      if (ws && ws.isAvailable()) {
        try {
          // Trim() 대신 끝 줄바꿈(\r\n) 1개만 제거해 엑셀 TSV 탭(\t) 구조를 보존
          const rawOut = await ws.exec('[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Clipboard -Raw', 2000) || '';
          text = rawOut.replace(/\r?\n$/, '');
        } catch { return; }
      } else {
        return;
      }
    } else if (process.platform === 'darwin') {
      text = execSync('pbpaste', { timeout: 1000, encoding: 'utf8', windowsHide: true }).replace(/\r?\n$/, '');
    }

    if (text && text !== _lastClipboard && text.length > 0 && text.length < 25000) {
      if (isClipboardNoise(text)) return;

      const fp = _fingerprint(text);
      if (fp && fp === _lastFingerprint && Date.now() - _lastEmitAt < DEDUPE_MS) {
        _lastClipboard = text;
        return;
      }

      const isFirstBootSeed = !_seeded && !_hasExplicitCopyTrigger;
      _seeded = true;
      _hasExplicitCopyTrigger = false;
      _lastClipboard = text;
      _lastFingerprint = fp;
      _lastEmitAt = Date.now();

      if (isFirstBootSeed) return;
      processRawClipboardText(text);
    }
  } catch {}
}

function stop() {
  if (_timer) { clearInterval(_timer); _timer = null; }
  if (_quickCheckTimer) { clearTimeout(_quickCheckTimer); _quickCheckTimer = null; }
}
function pause() { _paused = true; }
function resume() { _paused = false; }
function isRunning() { return !!_timer; }
function getFlowStats() { return flowTracker.getStats(); }

module.exports = {
  start,
  stop,
  pause,
  resume,
  isRunning,
  setFlowCallback,
  notifyCopyTrigger,
  notifyPasteTrigger,
  processRawClipboardText,
  analyzeClipboardContent,
  getFlowStats,
};
