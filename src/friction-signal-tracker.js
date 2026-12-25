'use strict';
/**
 * friction-signal-tracker.js — 저장 직후 재수정 · 60초 내 동일 셀/필드 덮어쓰기 · Ctrl+Z 되돌리기 마찰 감지기
 *
 * 해결하는 근본 원인:
 *   1) keyboard-watcher 에서 Ctrl+Z(keycode 44) 분기가 누락되어 'z' 일반 타이핑으로 버퍼에 섞이고 undo 집계가 0%였음
 *   2) 동일 컨트롤/엑셀 셀을 60초 내 다시 덮어쓰는 오입력 교정(rapidReEdit) 신호가 0%였음
 *   3) Ctrl+S 또는 파일 저장 직후 3분(180초) 내 재열람·재수정·재저장·되돌리기(postSaveReEdit) 신호가 0%였음
 *
 * 프라이버시 보호:
 *   - 셀/필드 원문 값은 메모리에 남기지 않고 secret-redactor 마스킹 후 SHA-256 지문만 비교에 사용한다.
 */

const path = require('path');
const { redactText, computeContentFingerprint, isSensitiveContext } = require('./secret-redactor');

const RAPID_REEDIT_WINDOW_MS = 60 * 1000;      // 60초 내 동일 필드/셀 값 덮어쓰기
const POST_SAVE_WINDOW_MS = 3 * 60 * 1000;     // 저장 직후 3분(180초) 내 재열람·재수정
const POST_SAVE_DEBOUNCE_MS = 1200;            // 단일 저장 시 Ctrl+S 와 file.change 동시 발생 중복 제외
const UNDO_BURST_WINDOW_MS = 10 * 1000;        // 10초 내 연속 Ctrl+Z 버스트 판정
const MAX_FIELD_CACHE = 400;
const MAX_SAVE_CACHE = 120;
const MAX_RECENT_EVENTS = 40;
const MAX_DIAG_LOGS = 200;

function _normalizeDocKey(input = {}) {
  const rawFile = String(input.filename || input.workbook || (input.fullPath ? path.basename(input.fullPath) : '') || '').trim();
  if (rawFile) {
    return rawFile.toLowerCase().replace(/\s*\[\s*호환\s*모드\s*\]|\s*\[[^\]]*\]/gi, '').trim();
  }
  const win = String(input.windowTitle || '').trim();
  if (!win) return String(input.app || 'unknown').toLowerCase();
  const m = win.match(/([^\\/]+?\.(?:xlsx|xlsm|xlsb|xls|csv|docx?|hwp|hwpx|pptx?))/i);
  if (m) return m[1].toLowerCase().trim();
  return `${String(input.app || 'unknown').toLowerCase()}::${win.toLowerCase().slice(0, 80)}`;
}

function _normalizeTargetKey(input = {}) {
  const docKey = _normalizeDocKey(input);
  const sheet = String(input.sheet || '').trim().toLowerCase();
  const cell = String(input.cell || '').trim().toUpperCase();
  const control = String(input.targetKey || input.controlId || input.controlName || '').trim().toLowerCase();
  if (cell) return `${docKey}!${sheet || '_'}!${cell}`;
  if (control) return `${docKey}#${control}`;
  return docKey;
}

function createFrictionSignalTracker(opts = {}) {
  const rapidWindowMs = opts.rapidWindowMs || RAPID_REEDIT_WINDOW_MS;
  const postSaveWindowMs = opts.postSaveWindowMs || POST_SAVE_WINDOW_MS;
  const postSaveDebounceMs = opts.postSaveDebounceMs ?? POST_SAVE_DEBOUNCE_MS;
  const undoBurstWindowMs = opts.undoBurstWindowMs || UNDO_BURST_WINDOW_MS;

  const _fieldStates = new Map(); // targetKey → { firstEditAt, lastEditAt, editCountInWindow, valueHash, formulaHash, app, docKey }
  const _saveStates = new Map();  // docKey → { savedAt, app, filename, source, switchedAway, postSaveTriggeredCount }
  const _recentEvents = [];
  const _diagLogs = [];

  let _lastUndoAt = 0;
  let _currentUndoStreak = 0;

  const _makeEmptyCounters = () => ({
    undoCount: 0,
    redoCount: 0,
    undoBurstCount: 0,
    maxUndoStreak: 0,
    rapidReEditCount: 0,
    postSaveReEditCount: 0,
    reOpenAfterSaveCount: 0,
    byApp: {},
  });

  let _listener = typeof opts.onFriction === 'function' ? opts.onFriction : null;
  let _windowCounters = _makeEmptyCounters();
  let _lifetimeCounters = _makeEmptyCounters();

  function _incApp(counters, app, field) {
    const a = String(app || 'unknown').toLowerCase() || 'unknown';
    if (!counters.byApp[a]) {
      counters.byApp[a] = { undoCount: 0, redoCount: 0, rapidReEditCount: 0, postSaveReEditCount: 0, reOpenAfterSaveCount: 0 };
    }
    counters.byApp[a][field] = (counters.byApp[a][field] || 0) + 1;
  }

  function _pushEvent(evt) {
    _recentEvents.push(evt);
    if (_recentEvents.length > MAX_RECENT_EVENTS) {
      _recentEvents.splice(0, _recentEvents.length - MAX_RECENT_EVENTS);
    }
    try {
      const safeMsg = redactText(`${evt.kind} ${evt.app || ''} ${evt.targetKey || evt.docKey || ''}`).maskedText.slice(0, 200);
      _diagLogs.push({ ts: evt.timestamp, status: 'ok', stage: evt.kind, message: safeMsg });
      if (_diagLogs.length > MAX_DIAG_LOGS) _diagLogs.splice(0, _diagLogs.length - MAX_DIAG_LOGS);
    } catch {}
    if (typeof _listener === 'function') {
      try { _listener(evt); } catch {}
    }
  }

  function setListener(fn) {
    _listener = typeof fn === 'function' ? fn : null;
  }

  function _checkPostSaveInteraction(ctx, trigger, now) {
    const docKey = _normalizeDocKey(ctx);
    const saveInfo = _saveStates.get(docKey);
    if (!saveInfo) return null;
    const elapsed = now - saveInfo.savedAt;
    if (elapsed > postSaveWindowMs) {
      _saveStates.delete(docKey);
      return null;
    }
    if (elapsed < postSaveDebounceMs) return null;

    saveInfo.postSaveTriggeredCount = (saveInfo.postSaveTriggeredCount || 0) + 1;
    _windowCounters.postSaveReEditCount++;
    _lifetimeCounters.postSaveReEditCount++;
    _incApp(_windowCounters, ctx.app || saveInfo.app, 'postSaveReEditCount');
    _incApp(_lifetimeCounters, ctx.app || saveInfo.app, 'postSaveReEditCount');

    const evt = {
      kind: 'post_save_reedit',
      trigger, // 're_edit' | 're_save' | 'undo_after_save'
      app: String(ctx.app || saveInfo.app || 'unknown'),
      docKey,
      filename: saveInfo.filename || ctx.filename || ctx.workbook || undefined,
      targetKey: _normalizeTargetKey(ctx),
      elapsedAfterSaveMs: elapsed,
      reopenedBeforeEdit: Boolean(saveInfo.reopened),
      sequenceAfterSave: saveInfo.postSaveTriggeredCount,
      timestamp: new Date(now).toISOString(),
    };
    _pushEvent(evt);
    return evt;
  }

  /**
   * Ctrl+Z(실행 취소) 및 Ctrl+Y / Ctrl+Shift+Z(다시 실행) 기록
   */
  function recordUndo(ctx = {}) {
    const sens = isSensitiveContext(ctx);
    if (sens.sensitive && sens.kind === 'personal_web') return null;

    const now = Number(ctx.ts) || Date.now();
    const isRedo = ctx.isRedo === true;
    const app = String(ctx.app || 'unknown');

    if (isRedo) {
      _windowCounters.redoCount++;
      _lifetimeCounters.redoCount++;
      _incApp(_windowCounters, app, 'redoCount');
      _incApp(_lifetimeCounters, app, 'redoCount');
      const evt = {
        kind: 'redo',
        app,
        docKey: _normalizeDocKey(ctx),
        targetKey: _normalizeTargetKey(ctx),
        timestamp: new Date(now).toISOString(),
      };
      _pushEvent(evt);
      return evt;
    }

    _windowCounters.undoCount++;
    _lifetimeCounters.undoCount++;
    _incApp(_windowCounters, app, 'undoCount');
    _incApp(_lifetimeCounters, app, 'undoCount');

    if (_lastUndoAt && now - _lastUndoAt <= undoBurstWindowMs) {
      _currentUndoStreak++;
      if (_currentUndoStreak === 2) {
        _windowCounters.undoBurstCount++;
        _lifetimeCounters.undoBurstCount++;
      }
    } else {
      _currentUndoStreak = 1;
    }
    _lastUndoAt = now;
    if (_currentUndoStreak > _windowCounters.maxUndoStreak) _windowCounters.maxUndoStreak = _currentUndoStreak;
    if (_currentUndoStreak > _lifetimeCounters.maxUndoStreak) _lifetimeCounters.maxUndoStreak = _currentUndoStreak;

    const postSaveEvt = _checkPostSaveInteraction(ctx, 'undo_after_save', now);
    const evt = {
      kind: 'ctrl_z_undo',
      app,
      docKey: _normalizeDocKey(ctx),
      targetKey: _normalizeTargetKey(ctx),
      cell: ctx.cell || undefined,
      sheet: ctx.sheet || undefined,
      undoStreak: _currentUndoStreak,
      afterSave: Boolean(postSaveEvt),
      elapsedAfterSaveMs: postSaveEvt ? postSaveEvt.elapsedAfterSaveMs : undefined,
      timestamp: new Date(now).toISOString(),
    };
    _pushEvent(evt);
    return evt;
  }

  /**
   * 동일 컨트롤/엑셀 셀 편집 기록 → 60초 내 값 덮어쓰기(rapidReEdit) 및 저장 후 3분 내 재수정 감지
   */
  function recordFieldEdit(ctx = {}) {
    const sens = isSensitiveContext(ctx);
    if (sens.sensitive && sens.kind === 'personal_web') return null;

    const now = Number(ctx.ts) || Date.now();
    const app = String(ctx.app || 'unknown');
    const targetKey = _normalizeTargetKey(ctx);
    const docKey = _normalizeDocKey(ctx);

    const safeVal = redactText(String(ctx.value == null ? '' : ctx.value), ctx);
    const safeFormula = ctx.formula ? redactText(String(ctx.formula), ctx) : null;
    const valueHash = safeVal.contentFingerprint;
    const formulaHash = safeFormula ? safeFormula.contentFingerprint : '';

    const prev = _fieldStates.get(targetKey);
    let rapidEvt = null;

    if (prev) {
      const elapsed = now - prev.lastEditAt;
      const changed = prev.valueHash !== valueHash || prev.formulaHash !== formulaHash;
      if (changed && elapsed >= 0 && elapsed <= rapidWindowMs) {
        prev.editCountInWindow = (prev.editCountInWindow || 1) + 1;
        prev.lastEditAt = now;
        const formulaChanged = prev.formulaHash !== formulaHash;
        prev.valueHash = valueHash;
        prev.formulaHash = formulaHash;

        _windowCounters.rapidReEditCount++;
        _lifetimeCounters.rapidReEditCount++;
        _incApp(_windowCounters, app, 'rapidReEditCount');
        _incApp(_lifetimeCounters, app, 'rapidReEditCount');

        rapidEvt = {
          kind: 'rapid_reedit',
          app,
          docKey,
          targetKey,
          workbook: ctx.workbook || undefined,
          sheet: ctx.sheet || undefined,
          cell: ctx.cell || undefined,
          controlName: sens.sensitive ? undefined : (ctx.controlName || undefined),
          elapsedMs: elapsed,
          editCountIn60s: prev.editCountInWindow,
          formulaChanged,
          redacted: safeVal.redacted || Boolean(safeFormula && safeFormula.redacted),
          timestamp: new Date(now).toISOString(),
        };
        _pushEvent(rapidEvt);
      } else if (changed) {
        prev.firstEditAt = now;
        prev.lastEditAt = now;
        prev.editCountInWindow = 1;
        prev.valueHash = valueHash;
        prev.formulaHash = formulaHash;
      }
    } else {
      if (_fieldStates.size >= MAX_FIELD_CACHE) {
        _fieldStates.delete(_fieldStates.keys().next().value);
      }
      _fieldStates.set(targetKey, {
        firstEditAt: now,
        lastEditAt: now,
        editCountInWindow: 1,
        valueHash,
        formulaHash,
        app,
        docKey,
      });
    }

    const postSaveEvt = _checkPostSaveInteraction(ctx, 're_edit', now);
    return { rapidReEdit: rapidEvt, postSaveReEdit: postSaveEvt };
  }

  /**
   * Ctrl+S 또는 파일 저장(file.change) 기록 → 3분 내 연속 재저장(postSaveReEdit) 및 이후 재수정 기준점 등록
   */
  function recordSave(ctx = {}) {
    const sens = isSensitiveContext(ctx);
    if (sens.sensitive && sens.kind === 'personal_web') return null;

    const now = Number(ctx.ts) || Date.now();
    const docKey = _normalizeDocKey(ctx);
    const app = String(ctx.app || (/\.(xlsx|xlsm|xls|csv)$/i.test(docKey) ? 'excel' : 'unknown'));

    const postSaveEvt = _checkPostSaveInteraction({ ...ctx, app }, 're_save', now);

    const existing = _saveStates.get(docKey);
    if (existing && (now - existing.savedAt < postSaveDebounceMs)) {
      // Ctrl+S 직후 1.2초 내 file.change 이벤트는 같은 저장으로 병합
      if (ctx.filename && !existing.filename) existing.filename = ctx.filename;
      return { merged: true, postSaveReEdit: null };
    }

    if (_saveStates.size >= MAX_SAVE_CACHE && !_saveStates.has(docKey)) {
      _saveStates.delete(_saveStates.keys().next().value);
    }
    _saveStates.set(docKey, {
      savedAt: now,
      app,
      filename: ctx.filename || ctx.workbook || (ctx.fullPath ? path.basename(ctx.fullPath) : ''),
      source: ctx.source || 'save',
      switchedAway: false,
      reopened: false,
      postSaveTriggeredCount: existing ? (existing.postSaveTriggeredCount || 0) : 0,
    });

    return { merged: false, postSaveReEdit: postSaveEvt };
  }

  /**
   * 앱/창 전환 기록 → 저장한 파일에서 이탈했다가 3분 내 다시 열어 보는(reOpenAfterSave) 마찰 감지
   */
  function recordWindowFocus(ctx = {}) {
    const now = Number(ctx.ts) || Date.now();
    const focusedDocKey = _normalizeDocKey(ctx);

    for (const [docKey, saveInfo] of _saveStates.entries()) {
      const elapsed = now - saveInfo.savedAt;
      if (elapsed > postSaveWindowMs) {
        _saveStates.delete(docKey);
        continue;
      }
      if (docKey !== focusedDocKey) {
        if (elapsed >= postSaveDebounceMs) saveInfo.switchedAway = true;
      } else if (saveInfo.switchedAway && !saveInfo.reopened && elapsed >= postSaveDebounceMs) {
        saveInfo.reopened = true;
        _windowCounters.reOpenAfterSaveCount++;
        _lifetimeCounters.reOpenAfterSaveCount++;
        _incApp(_windowCounters, ctx.app || saveInfo.app, 'reOpenAfterSaveCount');
        _incApp(_lifetimeCounters, ctx.app || saveInfo.app, 'reOpenAfterSaveCount');

        const evt = {
          kind: 'post_save_reopen',
          app: String(ctx.app || saveInfo.app || 'unknown'),
          docKey,
          filename: saveInfo.filename || undefined,
          elapsedAfterSaveMs: elapsed,
          timestamp: new Date(now).toISOString(),
        };
        _pushEvent(evt);
        return evt;
      }
    }
    return null;
  }

  /**
   * 주기적 flush (예: keyboard.chunk 1분 분석 주기) — 현재 구간 집계를 반환하고 구간 카운터만 리셋
   */
  function flushWindow() {
    const snap = {
      ..._windowCounters,
      byApp: JSON.parse(JSON.stringify(_windowCounters.byApp)),
      recentEvents: _recentEvents.slice(-15),
      hasFriction:
        _windowCounters.undoCount > 0 ||
        _windowCounters.rapidReEditCount > 0 ||
        _windowCounters.postSaveReEditCount > 0 ||
        _windowCounters.reOpenAfterSaveCount > 0,
    };
    _windowCounters = _makeEmptyCounters();
    return snap;
  }

  function getStats() {
    return {
      currentWindow: { ..._windowCounters },
      lifetime: { ..._lifetimeCounters },
      recentEvents: _recentEvents.slice(-25),
      recentLogs: _diagLogs.slice(-MAX_DIAG_LOGS),
    };
  }

  function reset() {
    _fieldStates.clear();
    _saveStates.clear();
    _recentEvents.length = 0;
    _diagLogs.length = 0;
    _lastUndoAt = 0;
    _currentUndoStreak = 0;
    _windowCounters = _makeEmptyCounters();
    _lifetimeCounters = _makeEmptyCounters();
  }

  return {
    recordUndo,
    recordFieldEdit,
    recordSave,
    recordWindowFocus,
    setListener,
    flushWindow,
    getStats,
    reset,
  };
}

const _defaultTracker = createFrictionSignalTracker();

module.exports = {
  RAPID_REEDIT_WINDOW_MS,
  POST_SAVE_WINDOW_MS,
  createFrictionSignalTracker,
  defaultTracker: _defaultTracker,
  _normalizeDocKey,
  _normalizeTargetKey,
};
