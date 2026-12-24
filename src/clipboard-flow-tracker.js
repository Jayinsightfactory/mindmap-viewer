'use strict';
/**
 * clipboard-flow-tracker.js — 프라이버시 안전 클립보드 복사→붙여넣기 전이 기록기 (clipboardFlow)
 *
 * 해결하는 근본 원인:
 *   - 기존 clipboard.change 는 5초 폴링 시점의 앱 이름 1개만 남기고,
 *     ① Ctrl+C 출처(sourceApp/window/class) → Ctrl+V 대상(targetApp/control/elapsedMs) 짝짓기 없음
 *     ② 엑셀/시트 탭 구분 표 형태(isTabularTsv, rowCount × colCount) 판정 없음
 *     ③ 단건 N회 반복 복붙(카톡/엑셀 ↔ ERP 핑퐁 → /orders/paste 대량 붙여넣기 수요) 감지 없음
 *     ④ 업무 앱 내 비밀값(sk-, ghp_, eyJ, Bearer, 주민·전화·계좌·카드번호, 비밀번호 칸) 마스킹 가드 부재
 */

const { redactText, inspectTabularShape, isSensitiveContext, REDACTION_TOKEN } = require('./secret-redactor');

const REPEAT_WINDOW_MS = 3 * 60 * 1000; // 3분 내 단건 반복 복붙 집계 창
const COPY_EXPIRY_MS = 15 * 60 * 1000;  // 복사 후 15분 지나면 만료
const MAX_RECENT_PASTES = 60;
const MAX_DIAG_LOGS = 200;

/**
 * 클립보드 텍스트 구조 분석 + 민감정보 원문 0건 마스킹
 */
function analyzeClipboardContent(rawText, context = {}) {
  const s = String(rawText == null ? '' : rawText);
  const redactedRes = redactText(s, context);
  const shape = redactedRes.shape || inspectTabularShape(s);

  return {
    maskedText: redactedRes.maskedText,
    redacted: redactedRes.redacted,
    redactedCount: redactedRes.redactedCount,
    redactedTypes: redactedRes.redactedTypes,
    blockedByContext: redactedRes.blockedByContext,
    blockReason: redactedRes.blockReason,
    blockKind: redactedRes.blockKind,
    privacyVerdict: redactedRes.privacyVerdict,
    isTabularTsv: shape.isTabularTsv,
    isMultiRowTable: shape.isMultiRowTable,
    rowCount: shape.rowCount,
    colCount: shape.colCount,
    tsvRows: shape.tsvRows,
    tsvCols: shape.tsvCols,
    charLength: shape.charLength,
    lengthBucket: redactedRes.lengthBucket,
    contentFingerprint: redactedRes.contentFingerprint,
    structureHash: redactedRes.structureHash,
  };
}

function createClipboardFlowTracker(opts = {}) {
  const repeatThreshold = opts.repeatThreshold || 3;
  const repeatWindowMs = opts.repeatWindowMs || REPEAT_WINDOW_MS;
  const copyExpiryMs = opts.copyExpiryMs || COPY_EXPIRY_MS;

  let _activeCopy = null;
  let _pendingCopyTrigger = null;
  const _recentPastes = []; // [{ ts, pairKey, isTabularTsv, rowCount, colCount, fingerprint }]
  const _diagLogs = [];
  let _stats = {
    copyCount: 0,
    pasteCount: 0,
    pairedFlowCount: 0,
    tabularPasteCount: 0,
    repeatedSingleBurstCount: 0,
    redactedCount: 0,
  };

  function _log(status, stage, msg) {
    try {
      const safe = redactText(String(msg || '')).maskedText.slice(0, 220);
      _diagLogs.push({ ts: new Date().toISOString(), status, stage, message: safe });
      if (_diagLogs.length > MAX_DIAG_LOGS) _diagLogs.splice(0, _diagLogs.length - MAX_DIAG_LOGS);
    } catch {}
  }

  /**
   * Ctrl+C / Ctrl+X 키 입력 시점에 복사 출처 컨텍스트를 즉시 고정한다.
   * (5초 폴링 전에 사용자가 Alt+Tab 으로 창을 바꿔도 출처 앱이 뒤바뀌지 않도록 보장)
   */
  function onCopyTrigger(ctx = {}) {
    const now = Number(ctx.ts) || Date.now();
    _stats.copyCount++;
    _pendingCopyTrigger = {
      sourceApp: String(ctx.sourceApp || ctx.app || '').trim(),
      sourceWindow: String(ctx.sourceWindow || ctx.windowTitle || '').trim(),
      sourceWindowClass: String(ctx.sourceWindowClass || ctx.windowClass || '').trim(),
      sourceControl: String(ctx.sourceControl || ctx.controlName || '').trim(),
      controlId: String(ctx.controlId || '').trim(),
      controlType: String(ctx.controlType || '').trim(),
      isPassword: ctx.isPassword === true,
      privacyGate: ctx.privacyGate,
      copiedAt: now,
    };
    return _pendingCopyTrigger;
  }

  /**
   * 실제 클립보드 텍스트가 읽혔을 때 출처 컨텍스트와 결합해 안전 메타데이터만 슬롯에 보관한다.
   */
  function onClipboardContent(rawText, fallbackCtx = {}) {
    const now = Number(fallbackCtx.ts) || Date.now();
    // 최근 6초 이내 Ctrl+C 트리거가 있으면 그 출처 앱/창을 우선 사용
    const trig = (_pendingCopyTrigger && (now - _pendingCopyTrigger.copiedAt <= 6000))
      ? _pendingCopyTrigger
      : null;

    const mergedCtx = {
      app: (trig && trig.sourceApp) || fallbackCtx.sourceApp || fallbackCtx.app || '',
      windowTitle: (trig && trig.sourceWindow) || fallbackCtx.sourceWindow || fallbackCtx.windowTitle || '',
      windowClass: (trig && trig.sourceWindowClass) || fallbackCtx.sourceWindowClass || fallbackCtx.windowClass || '',
      controlName: (trig && trig.sourceControl) || fallbackCtx.sourceControl || fallbackCtx.controlName || '',
      controlId: (trig && trig.controlId) || fallbackCtx.controlId || '',
      controlType: (trig && trig.controlType) || fallbackCtx.controlType || '',
      isPassword: Boolean((trig && trig.isPassword) || fallbackCtx.isPassword),
      privacyGate: (trig && trig.privacyGate !== undefined) ? trig.privacyGate : fallbackCtx.privacyGate,
    };

    const analyzed = analyzeClipboardContent(rawText, mergedCtx);
    if (analyzed.redacted) _stats.redactedCount++;

    const safeSourceWindow = analyzed.blockedByContext
      ? REDACTION_TOKEN
      : redactText(mergedCtx.windowTitle).maskedText.slice(0, 160);

    _activeCopy = {
      copiedAt: trig ? trig.copiedAt : now,
      observedAt: now,
      sourceApp: mergedCtx.app || 'unknown',
      sourceWindow: safeSourceWindow,
      sourceWindowClass: mergedCtx.windowClass || '',
      sourceControl: analyzed.blockedByContext ? '' : mergedCtx.controlName.slice(0, 80),
      isTabularTsv: analyzed.isTabularTsv,
      isMultiRowTable: analyzed.isMultiRowTable,
      rowCount: analyzed.rowCount,
      colCount: analyzed.colCount,
      tsvRows: analyzed.tsvRows,
      tsvCols: analyzed.tsvCols,
      charLength: analyzed.charLength,
      lengthBucket: analyzed.lengthBucket,
      contentFingerprint: analyzed.contentFingerprint,
      structureHash: analyzed.structureHash,
      redacted: analyzed.redacted,
      redactedTypes: analyzed.redactedTypes,
      blockedByContext: analyzed.blockedByContext,
      blockKind: analyzed.blockKind,
      blockReason: analyzed.blockReason,
      pasteSeq: 0,
    };
    _pendingCopyTrigger = null;

    _log(
      analyzed.redacted ? 'redacted' : 'ok',
      'copy',
      `${_activeCopy.sourceApp} 복사 (${_activeCopy.rowCount}행×${_activeCopy.colCount}열, TSV=${_activeCopy.isTabularTsv})`
    );

    return {
      copyMeta: { ..._activeCopy },
      analyzed,
    };
  }

  /**
   * Ctrl+V 붙여넣기 시점에 현재 보관된 복사 슬롯과 붙여넣기 대상(targetApp/targetControl)을 짝짓는다.
   */
  function onPasteTrigger(targetCtx = {}) {
    const now = Number(targetCtx.ts) || Date.now();
    _stats.pasteCount++;

    const targetSens = isSensitiveContext(targetCtx);
    const targetApp = String(targetCtx.targetApp || targetCtx.app || 'unknown').trim() || 'unknown';
    const rawTargetWin = String(targetCtx.targetWindow || targetCtx.windowTitle || '').trim();
    const targetWindow = targetSens.sensitive
      ? REDACTION_TOKEN
      : redactText(rawTargetWin).maskedText.slice(0, 160);
    const targetWindowClass = String(targetCtx.targetWindowClass || targetCtx.windowClass || '').trim();
    const targetControl = targetSens.sensitive
      ? '[PASSWORD_OR_SENSITIVE_CONTROL]'
      : redactText(String(targetCtx.targetControl || targetCtx.controlName || '').trim()).maskedText.slice(0, 80);

    // 개인 웹으로의 붙여넣기는 수집 제외 (privacy-gate 정책 준수)
    if (targetSens.sensitive && targetSens.kind === 'personal_web') {
      return null;
    }

    const copy = (_activeCopy && (now - _activeCopy.copiedAt <= copyExpiryMs))
      ? _activeCopy
      : (_pendingCopyTrigger && (now - _pendingCopyTrigger.copiedAt <= 10000)
        ? {
            copiedAt: _pendingCopyTrigger.copiedAt,
            sourceApp: _pendingCopyTrigger.sourceApp || 'unknown',
            sourceWindow: redactText(_pendingCopyTrigger.sourceWindow || '').maskedText.slice(0, 160),
            sourceWindowClass: _pendingCopyTrigger.sourceWindowClass || '',
            sourceControl: _pendingCopyTrigger.sourceControl || '',
            isTabularTsv: false,
            isMultiRowTable: false,
            rowCount: 1,
            colCount: 1,
            tsvRows: 1,
            tsvCols: 1,
            charLength: 0,
            lengthBucket: '0',
            contentFingerprint: null,
            structureHash: null,
            redacted: false,
            redactedTypes: [],
            blockedByContext: false,
            pasteSeq: 0,
          }
        : null);

    if (!copy) return null;

    copy.pasteSeq = (copy.pasteSeq || 0) + 1;
    const elapsedMs = Math.max(0, now - copy.copiedAt);
    const isCrossApp = Boolean(copy.sourceApp && targetApp && copy.sourceApp !== targetApp);

    // 만료된 최근 붙여넣기 이력 정리
    while (_recentPastes.length > 0 && now - _recentPastes[0].ts > repeatWindowMs) {
      _recentPastes.shift();
    }

    const pairKey = `${copy.sourceApp}->${targetApp}`;
    _recentPastes.push({
      ts: now,
      pairKey,
      isTabularTsv: copy.isTabularTsv,
      rowCount: copy.rowCount,
      colCount: copy.colCount,
      fingerprint: copy.contentFingerprint,
    });
    if (_recentPastes.length > MAX_RECENT_PASTES) _recentPastes.shift();

    // 동일 출처→대상 앱 구간의 단건 반복 복붙 횟수 집계
    const singleItemPastesInWindow = _recentPastes.filter(
      (p) => p.pairKey === pairKey && !p.isTabularTsv && p.rowCount <= 2
    );
    const repeatStreakCount = singleItemPastesInWindow.length;
    const distinctSingleItems = new Set(singleItemPastesInWindow.map((p) => p.fingerprint).filter(Boolean)).size;

    let flowPattern = isCrossApp ? 'cross_app_paste' : 'same_app_paste';
    if (copy.isMultiRowTable) {
      flowPattern = 'tabular_bulk_paste';
      _stats.tabularPasteCount++;
    } else if (copy.isTabularTsv) {
      flowPattern = 'single_row_tsv_paste';
      _stats.tabularPasteCount++;
    } else if (repeatStreakCount >= repeatThreshold) {
      flowPattern = 'repeated_single_copy_paste';
      _stats.repeatedSingleBurstCount++;
    }

    _stats.pairedFlowCount++;
    const combinedRedactedTypes = [...new Set([
      ...(copy.redactedTypes || []),
      ...(targetSens.sensitive ? [targetSens.kind] : []),
    ])];
    const redacted = Boolean(copy.redacted || targetSens.sensitive);

    const summaryLabel = copy.isTabularTsv
      ? `${copy.sourceApp} ${copy.tsvRows}행×${copy.tsvCols}열 표 복사 → ${targetApp} 붙여넣기`
      : (flowPattern === 'repeated_single_copy_paste'
        ? `${copy.sourceApp} → ${targetApp} 단건 ${repeatStreakCount}회 반복 복붙`
        : `${copy.sourceApp} (${copy.rowCount}줄) 복사 → ${targetApp} 붙여넣기`);

    const flowEvent = {
      type: 'clipboard.flow',
      sourceApp: copy.sourceApp,
      sourceWindow: copy.sourceWindow,
      sourceWindowClass: copy.sourceWindowClass || undefined,
      sourceControl: copy.sourceControl || undefined,
      targetApp,
      targetWindow,
      targetWindowClass: targetWindowClass || undefined,
      targetControl: targetControl || undefined,
      elapsedMs,
      isCrossApp,
      isTabularTsv: copy.isTabularTsv,
      isMultiRowTable: copy.isMultiRowTable,
      rowCount: copy.rowCount,
      colCount: copy.colCount,
      tsvRows: copy.tsvRows,
      tsvCols: copy.tsvCols,
      charLength: copy.charLength,
      lengthBucket: copy.lengthBucket,
      contentFingerprint: copy.contentFingerprint,
      structureHash: copy.structureHash,
      pasteSeqForCopy: copy.pasteSeq,
      flowPattern,
      repeatStreakCount,
      distinctItemsInWindow: distinctSingleItems || 1,
      redacted,
      redactedTypes: combinedRedactedTypes.length > 0 ? combinedRedactedTypes : undefined,
      blockedByContext: copy.blockedByContext || targetSens.sensitive || false,
      summaryLabel,
      timestamp: new Date(now).toISOString(),
    };

    _log(
      redacted ? 'redacted' : 'ok',
      'paste_flow',
      `${summaryLabel} (${elapsedMs}ms, pattern=${flowPattern})`
    );

    if (typeof opts.onFlow === 'function') {
      try { opts.onFlow(flowEvent); } catch {}
    }

    return flowEvent;
  }

  function getActiveCopy() {
    return _activeCopy ? { ..._activeCopy } : null;
  }

  function getStats() {
    return {
      ..._stats,
      recentLogs: _diagLogs.slice(-MAX_DIAG_LOGS),
    };
  }

  function reset() {
    _activeCopy = null;
    _pendingCopyTrigger = null;
    _recentPastes.length = 0;
    _diagLogs.length = 0;
    _stats = {
      copyCount: 0,
      pasteCount: 0,
      pairedFlowCount: 0,
      tabularPasteCount: 0,
      repeatedSingleBurstCount: 0,
      redactedCount: 0,
    };
  }

  return {
    onCopyTrigger,
    onClipboardContent,
    onPasteTrigger,
    getActiveCopy,
    getStats,
    reset,
  };
}

const _defaultTracker = createClipboardFlowTracker();

module.exports = {
  analyzeClipboardContent,
  createClipboardFlowTracker,
  defaultTracker: _defaultTracker,
};
