'use strict';
/**
 * excel-monitor.js — Excel COM 모니터 (GetActiveObject 읽기 전용, COM New-Object 미사용)
 *
 * Windows PowerShell COM을 통해 활성 Excel 정보 수집:
 * - 현재 열린 워크북 이름 · 활성 시트명 · 선택 셀 범위
 * - 최근 편집 셀 값/수식 + 패턴 템플릿화(=ROUND(COL[-1]/1.1,0))
 * - 직전 동일 셀/행 대비 변경 전→후 diff (cellDiff / rowDiffs)
 * - W-2 프라이버시 가드: 토큰/API키·주민·전화·계좌·카드·이메일·비밀번호 원천 마스킹
 *
 * 10초마다 체크, 변경 시에만 이벤트 전송
 */

const os = require('os');
const { redactCellValue } = require('./secret-redactor');
const { normalizeFormulaString, normalizeFormulaTemplate, colIndexToLetters } = require('./excel-signal-extractor');
const excelCellContext = require('./excel-cell-context');
const { defaultTracker: frictionTracker } = require('./friction-signal-tracker');

let _timer = null;
let _callback = null;
let _lastState = '';
let _paused = false;
const _rowSnapshots = new Map(); // "wb|sheet|row" → string[]

const CHECK_INTERVAL = 10000; // 10초

// [2026-09-10] 앵커 검증용 행 문맥 수집 설정
const MAX_COLS = 30;      // 행에서 담을 최대 열 수(발주/판매입력 양식이 22열이라 충분)
const MAX_CELL_LEN = 100; // 셀 하나의 최대 길이
const MAX_ROW_CACHE = 300;

/** 셀 값 개인정보·비밀값 마스킹 — 선택 셀과 이웃 셀에 동일한 W-2 가드를 적용한다. */
function _maskCell(v) {
  if (v === null || v === undefined || v === '') return '';
  return String(redactCellValue(String(v), { redactEmail: true, maxLen: MAX_CELL_LEN }) || '');
}

/** 행 배열 마스킹. 배열이 아니거나 비면 빈 배열. */
function _maskRow(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, MAX_COLS).map(_maskCell);
}

/**
 * 동일 워크북·시트·행의 이전 값 배열과 비교해 바뀐 열(예: Enter 치고 아래 행으로 내려가기 전 바뀐 셀)까지 잡아낸다.
 */
function _trackRowDiffs(workbook, sheet, rowNo, maskedRowValues) {
  if (!workbook || !rowNo || !Array.isArray(maskedRowValues) || maskedRowValues.length === 0) return [];
  const key = `${String(workbook).toLowerCase()}|${String(sheet || '_').toLowerCase()}|${rowNo}`;
  const prev = _rowSnapshots.get(key);
  const diffs = [];
  if (prev) {
    const len = Math.max(prev.length, maskedRowValues.length);
    for (let c = 0; c < len; c++) {
      const b = prev[c] ?? '';
      const a = maskedRowValues[c] ?? '';
      if (b !== a) {
        diffs.push({
          cell: `${colIndexToLetters(c)}${rowNo}`,
          beforeValue: b !== '' ? b : null,
          afterValue: a !== '' ? a : null,
        });
      }
    }
  }
  if (_rowSnapshots.size >= MAX_ROW_CACHE && !_rowSnapshots.has(key)) {
    _rowSnapshots.delete(_rowSnapshots.keys().next().value);
  }
  _rowSnapshots.set(key, [...maskedRowValues]);
  return diffs;
}

function start(onExcelChange) {
  if (process.platform !== 'win32') {
    console.log('[excel-monitor] Windows 전용 — 건너뜀');
    return;
  }
  _callback = onExcelChange;
  _timer = setInterval(_check, CHECK_INTERVAL);
  console.log('[excel-monitor] Excel COM 모니터 시작 (10초 간격)');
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
 * 수집된 원시 Excel COM JSON 객체를 정제·diff 계산·컨텍스트 공유 후 이벤트 페이로드로 변환 (단위 테스트 공용)
 */
function processExcelRawState(data, now = Date.now()) {
  if (!data || !data.workbook) return null;

  const safeValue = data.value ? _maskCell(data.value) : '';
  const normFormula = data.formula ? normalizeFormulaString(String(data.formula)) : '';
  const formulaTemplate = (normFormula && data.cell) ? normalizeFormulaTemplate(normFormula, data.cell) : '';
  const rowValues = _maskRow(data.rowValues);
  const headerValues = _maskRow(data.headerValues);

  const enrichedCtx = excelCellContext.updateFromMonitor({
    workbook: data.workbook,
    sheet: data.sheet,
    cell: data.cell,
    value: safeValue,
    formula: normFormula,
    ts: now,
  });

  const rowDiffs = _trackRowDiffs(data.workbook, data.sheet, data.row, rowValues);

  // 셀 편집이 일어났으면 마찰 감지기(60초 내 동일 셀 재수정 / 저장 후 3분 내 재수정)에 전달
  if (enrichedCtx && enrichedCtx.cellDiff) {
    try {
      frictionTracker.recordFieldEdit({
        app: 'excel',
        workbook: data.workbook,
        sheet: data.sheet,
        cell: data.cell,
        value: safeValue,
        formula: normFormula,
        ts: now,
      });
    } catch {}
  } else if (rowDiffs.length > 0) {
    for (const rd of rowDiffs) {
      try {
        frictionTracker.recordFieldEdit({
          app: 'excel',
          workbook: data.workbook,
          sheet: data.sheet,
          cell: rd.cell,
          value: rd.afterValue || '',
          ts: now,
        });
      } catch {}
    }
  }

  return {
    type: 'excel.activity',
    workbook: data.workbook,
    sheet: data.sheet || '',
    cell: data.cell || '',
    value: safeValue,
    formula: normFormula,
    formulaTemplate: formulaTemplate || undefined,
    prevValue: enrichedCtx && enrichedCtx.prevValue !== undefined ? enrichedCtx.prevValue : undefined,
    prevFormula: enrichedCtx && enrichedCtx.prevFormula !== undefined ? enrichedCtx.prevFormula : undefined,
    cellDiff: (enrichedCtx && enrichedCtx.cellDiff) || undefined,
    rowDiffs: rowDiffs.length > 0 ? rowDiffs : undefined,
    editedCells: (enrichedCtx && enrichedCtx.editedCells) || undefined,
    sheetCount: data.sheetCount || 0,
    rowCount: data.rowCount || 0,
    row: data.row || 0,
    rowValues,
    headerValues,
    hostname: os.hostname(),
    timestamp: new Date(now).toISOString(),
  };
}

async function _check() {
  if (_paused || !_callback) return;
  try {
    const ws = _loadWinShell();
    if (!ws || !ws.isAvailable()) return; // win-shell 없으면 skip (cmd창 폴백 금지)

    // PowerShell COM으로 Excel 상태 읽기 (GetActiveObject만 사용, New-Object 금지)
    const ps = `try { $xl = [Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application'); if ($xl) { $wb = $xl.ActiveWorkbook; $ws = $xl.ActiveSheet; $sel = $xl.Selection; $wbn = ''; if($wb){$wbn=$wb.Name}; $wsn = ''; if($ws){$wsn=$ws.Name}; $caddr = ''; if($sel){$caddr=$sel.Address($false,$false)}; $cval = ''; if($sel -and $sel.Count -eq 1 -and $sel.Value2 -ne $null){$cval=[string]$sel.Value2}; $cfor = ''; if($sel -and $sel.Count -eq 1 -and $sel.HasFormula){$cfor=$sel.Formula}; $sc = 0; if($wb){$sc=$wb.Sheets.Count}; $rc = 0; if($ws){$rc=$ws.UsedRange.Rows.Count}; $rowNo = 0; $rowv = @(); $hdrv = @(); if($ws -and $sel -and $sel.Count -eq 1){ try { $rowNo = $sel.Row; $maxc = ${MAX_COLS}; $uc = $ws.UsedRange.Columns.Count; if($uc -gt 0 -and $uc -lt $maxc){ $maxc = $uc }; if($maxc -ge 1){ $rr = $ws.Range($ws.Cells($rowNo,1), $ws.Cells($rowNo,$maxc)).Value2; $hr = $ws.Range($ws.Cells(1,1), $ws.Cells(1,$maxc)).Value2; if($maxc -eq 1){ $rowv = @([string]$rr); $hdrv = @([string]$hr) } else { for($c=1; $c -le $maxc; $c++){ $a = $rr[1,$c]; if($a -eq $null){$a=''}; $rowv += [string]$a; $b = $hr[1,$c]; if($b -eq $null){$b=''}; $hdrv += [string]$b } } } } catch { $rowv = @(); $hdrv = @() } }; $info = @{workbook=$wbn;sheet=$wsn;cell=$caddr;value=$cval;formula=$cfor;sheetCount=$sc;rowCount=$rc;row=$rowNo;rowValues=$rowv;headerValues=$hdrv}; $info | ConvertTo-Json -Compress } else { Write-Output '{}' } } catch { Write-Output '{}' }`;

    let result = '';
    try { result = (await ws.exec(ps, 5000) || '').trim(); }
    catch { return; }

    if (!result || result === '{}') return;

    const state = JSON.stringify(result);
    if (state === _lastState) return; // 변경 없음
    _lastState = state;

    try {
      const data = JSON.parse(result);
      const evt = processExcelRawState(data);
      if (evt) _callback(evt);
    } catch {}
  } catch {} // Excel 미실행 시 무시
}

function stop() { if (_timer) { clearInterval(_timer); _timer = null; } }
function pause() { _paused = true; }
function resume() { _paused = false; }
function isRunning() { return !!_timer; }
function _resetForTest() { _lastState = ''; _rowSnapshots.clear(); excelCellContext._resetForTest(); }

module.exports = { start, stop, pause, resume, isRunning, _maskCell, _maskRow, processExcelRawState, _resetForTest };
