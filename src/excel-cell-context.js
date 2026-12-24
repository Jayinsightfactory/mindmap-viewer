'use strict';
/**
 * excel-cell-context.js — 엑셀 활성 워크북·시트·셀 좌표·수식 및 전후 셀 편집 diff 기록기
 *
 * 해결하는 근본 원인:
 *   - 기존 probe()는 무거운 신규 PowerShell 프로세스에서 XLMAIN 전체 Descendants UIA 탐색을 수행해
 *     타임아웃/누락되고 screen-capture 비동기 경합으로 observed.excel 에 {"workbook":"파일명"} 만 남았음.
 *   - 개선:
 *     1) excel-monitor(10초 주기 GetActiveObject) 및 상주 win-shell 과 상태를 즉시 공유(getSnapshot 동기 조회 0ms)
 *     2) 동일 셀(workbook!sheet!cell) 변경 시 prevValue→value, prevFormula→formula, formulaTemplate, cellDiff 기록
 *     3) secret-redactor 로 셀 값·수식 상수의 비밀값/개인정보 원천 마스킹
 *     4) COM New-Object 절대 미사용(GetActiveObject 읽기 전용 + UIA 폴백만 사용)
 */

const { execFile } = require('child_process');
const { redactCellValue } = require('./secret-redactor');
const { normalizeFormulaString, normalizeFormulaTemplate } = require('./excel-signal-extractor');

// win-shell(상주 PowerShell 1개) 우선 조회용 단문 스크립트 — COM New-Object 금지 준수(GetActiveObject만)
const FAST_COM_PS = "try { $xl = [Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application'); if ($xl -and $xl.ActiveWorkbook) { $wb = $xl.ActiveWorkbook.Name; $ws = if($xl.ActiveSheet){$xl.ActiveSheet.Name}else{''}; $sel = $xl.Selection; $ca = ''; $cv = ''; $cf = ''; if($sel){ try{$ca=$sel.Address($false,$false)}catch{}; if($sel.Count -eq 1){ try{if($sel.Value2 -ne $null){$cv=[string]$sel.Value2}}catch{}; try{if($sel.HasFormula){$cf=[string]$sel.Formula}}catch{} } }; @{workbook=$wb;sheet=$ws;cell=$ca;value=$cv;formula=$cf} | ConvertTo-Json -Compress } else { '{}' } } catch { '{}' }";

// UIA 폴백 스크립트 (win-shell 미사용 환경 대비)
const UIA_FALLBACK_PS = [
  "$ErrorActionPreference='Stop'",
  'Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes',
  '$A=[System.Windows.Automation.AutomationElement]; $CT=[System.Windows.Automation.ControlType]',
  '$wk=[System.Windows.Automation.TreeWalker]::ControlViewWalker',
  '$e=$A::FocusedElement; $win=$null; $n=0',
  "while($e -ne $null -and $n -lt 60){ if($e.Current.ClassName -eq 'XLMAIN'){ $win=$e; break }; $e=$wk.GetParent($e); $n++ }",
  'if(-not $win){ exit 0 }',
  '$o=[ordered]@{}',
  '$sc=[System.Windows.Automation.TreeScope]::Descendants',
  '$ed=$win.FindAll($sc,[System.Windows.Automation.PropertyCondition]::new($A::ControlTypeProperty,$CT::Edit))',
  'foreach($x in $ed){ $nm=$x.Current.Name; $aid=$x.Current.AutomationId; $p=$null',
  '  if(-not $x.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$p)){ continue }',
  "  if($nm -match 'Name Box|이름 상자' -or $aid -eq '1001'){ $o.cell=$p.Current.Value }",
  "  elseif($nm -match 'Formula Bar|수식 입력줄'){ $o.formula=$p.Current.Value } }",
  '$tb=$win.FindAll($sc,[System.Windows.Automation.PropertyCondition]::new($A::ControlTypeProperty,$CT::TabItem))',
  'foreach($t in $tb){ $p=$null',
  '  if($t.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern,[ref]$p) -and $p.Current.IsSelected){',
  "    $pn=''; try{ $pn=$wk.GetParent($t).Current.Name }catch{}",
  "    if($pn -match 'Sheet|시트|Tab' -or -not $o.sheet){ $o.sheet=$t.Current.Name } } }",
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
  '$o | ConvertTo-Json -Compress',
].join('\n');
const ENCODED_UIA = Buffer.from(UIA_FALLBACK_PS, 'utf16le').toString('base64');

const MAX_CELL_HISTORY = 500;
const MAX_EDITED_CELLS_PER_WB = 12;
const SNAPSHOT_FRESH_MS = 60 * 1000;

let _busy = false;
let _lastAt = 0;
let _lastActiveContext = null;
const _cellStates = new Map();     // "wb|sheet|cell" → { value, formula, ts }
const _workbookStates = new Map(); // "wbLower" → { workbook, sheet, cell, value, formula, formulaTemplate, cellDiff, editedCells, updatedAt }

let _winShell = null, _winShellFailed = false;
function _loadWinShell() {
  if (_winShell || _winShellFailed) return _winShell;
  try { _winShell = require('./win-shell'); } catch { _winShellFailed = true; }
  return _winShell;
}

function _clean(s, max) {
  if (s === null || s === undefined) return undefined;
  const v = String(s).replace(/[\r\n\t]+/g, ' ').trim();
  return v ? v.slice(0, max) : undefined;
}

function _wbKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s*\[[^\]]*\]\s*$/, '');
}

// 창제목 파싱 — "매출현황.xlsx - Excel" → { workbook: '매출현황.xlsx' } (UIA 실패해도 파일명은 남김)
function parseExcelTitle(title) {
  const t = String(title || '');
  const m = t.match(/^(.*?\.(?:xlsx|xlsm|xlsb|xls|csv))\b/i) || t.match(/^(.+?)\s+-\s+(?:Microsoft\s+)?Excel\b/i);
  return m ? { workbook: _clean(m[1].replace(/\s*\[[^\]]*\]\s*$/, ''), 160) } : null;
}

function isExcel(app, title) {
  return /excel/i.test(String(app || '')) || /\s-\s(?:Microsoft\s+)?Excel\b/i.test(String(title || ''));
}

/**
 * 관찰된 엑셀 활성 셀 상태를 기록하고 동일 셀의 직전 값/수식 대비 diff 를 계산한다.
 */
function recordObservation(rawObs = {}) {
  const workbook = _clean(rawObs.workbook, 160);
  if (!workbook) return null;

  const now = Number(rawObs.ts) || Date.now();
  const sheet = _clean(rawObs.sheet, 80);
  const cell = _clean(rawObs.cell, 40);

  const rawFormulaCandidate = typeof rawObs.formula === 'string' && rawObs.formula.trim().startsWith('=')
    ? rawObs.formula.trim()
    : '';
  const normFormula = rawFormulaCandidate ? normalizeFormulaString(rawFormulaCandidate).slice(0, 180) : undefined;
  const formulaTemplate = (normFormula && cell) ? normalizeFormulaTemplate(normFormula, cell).slice(0, 180) : undefined;

  const rawValSource = rawObs.value !== undefined && rawObs.value !== null && rawObs.value !== ''
    ? rawObs.value
    : (!normFormula && rawObs.formula ? rawObs.formula : undefined);
  const safeVal = rawValSource !== undefined
    ? redactCellValue(String(rawValSource), { redactEmail: true, maxLen: 120 })
    : undefined;

  const wbK = _wbKey(workbook);
  const prevWb = _workbookStates.get(wbK);
  const editedCells = prevWb && Array.isArray(prevWb.editedCells) ? [...prevWb.editedCells] : [];

  let prevValue;
  let prevFormula;
  let cellDiff;

  if (cell) {
    const cellKey = `${wbK}|${(sheet || '_').toLowerCase()}|${cell.toUpperCase()}`;
    const prevCell = _cellStates.get(cellKey);
    const currValStr = safeVal !== undefined ? String(safeVal) : '';
    const currForStr = normFormula || '';

    if (prevCell) {
      const valChanged = prevCell.value !== currValStr;
      const forChanged = prevCell.formula !== currForStr;
      if (valChanged || forChanged) {
        prevValue = prevCell.value !== '' ? prevCell.value : null;
        prevFormula = prevCell.formula !== '' ? prevCell.formula : null;
        cellDiff = {
          sheet: sheet || undefined,
          cell,
          beforeValue: prevValue,
          afterValue: currValStr !== '' ? currValStr : null,
          beforeFormula: prevFormula,
          afterFormula: currForStr !== '' ? currForStr : null,
          formulaTemplate: formulaTemplate || undefined,
          formulaChanged: forChanged,
          elapsedMs: Math.max(0, now - prevCell.ts),
        };
        editedCells.push({
          ...cellDiff,
          ts: new Date(now).toISOString(),
        });
        while (editedCells.length > MAX_EDITED_CELLS_PER_WB) editedCells.shift();
      }
    }

    if (currValStr !== '' || currForStr !== '' || prevCell) {
      if (_cellStates.size >= MAX_CELL_HISTORY && !_cellStates.has(cellKey)) {
        _cellStates.delete(_cellStates.keys().next().value);
      }
      _cellStates.set(cellKey, {
        value: currValStr,
        formula: currForStr,
        ts: now,
      });
    }
  }

  const snapshot = {
    workbook,
    ...(sheet ? { sheet } : {}),
    ...(cell ? { cell } : {}),
    ...(safeVal !== undefined && safeVal !== '' ? { value: safeVal } : {}),
    ...(normFormula ? { formula: normFormula } : (!normFormula && safeVal !== undefined && safeVal !== '' ? {} : {})),
    ...(formulaTemplate ? { formulaTemplate } : {}),
    ...(prevValue !== undefined ? { prevValue } : {}),
    ...(prevFormula !== undefined ? { prevFormula } : {}),
    ...(cellDiff ? { cellDiff } : (prevWb && prevWb.cellDiff && (now - prevWb.updatedAt <= 30000) ? { lastCellDiff: prevWb.cellDiff } : {})),
    ...(editedCells.length > 0 ? { editedCells: editedCells.slice(-5) } : {}),
  };

  _workbookStates.set(wbK, { ...snapshot, editedCells, updatedAt: now });
  while (_workbookStates.size > 40) {
    _workbookStates.delete(_workbookStates.keys().next().value);
  }
  _lastActiveContext = { ...snapshot, updatedAt: now };
  return snapshot;
}

/**
 * excel-monitor.js 가 수집한 활성 엑셀 상태를 즉시 동기 반영한다.
 */
function updateFromMonitor(monitorData = {}) {
  return recordObservation(monitorData);
}

/**
 * screen-capture 등이 캡처 순간 블로킹 없이(0ms) 최신 엑셀 시트·셀·수식·diff 를 가져간다.
 */
function getSnapshot(title, now = Date.now()) {
  const base = parseExcelTitle(title);
  if (base && base.workbook) {
    const cached = _workbookStates.get(_wbKey(base.workbook));
    if (cached && (now - cached.updatedAt <= SNAPSHOT_FRESH_MS)) {
      const out = { ...cached };
      delete out.updatedAt;
      return out;
    }
  }
  if (_lastActiveContext && (now - _lastActiveContext.updatedAt <= 15000)) {
    const out = { ...(base || {}), ..._lastActiveContext };
    delete out.updatedAt;
    return out;
  }
  return base;
}

function _parseJsonOut(stdout) {
  try {
    const j = JSON.parse(String(stdout || '').trim() || 'null');
    return j && typeof j === 'object' ? j : null;
  } catch {
    return null;
  }
}

// cb(result|null). 결과: { workbook?, sheet?, cell?, value?, formula?, formulaTemplate?, cellDiff?, editedCells? }
function probe(title, cb) {
  const now = Date.now();
  const warm = getSnapshot(title, now);
  const done = (r) => { try { cb(r && Object.keys(r).length ? r : null); } catch {} };
  if (process.platform !== 'win32') return done(warm);

  if (_busy || (now - _lastAt < 4000 && warm && warm.sheet)) {
    return done(warm);
  }
  _busy = true;
  _lastAt = now;

  const base = parseExcelTitle(title) || {};
  const finishWithRaw = (raw) => {
    _busy = false;
    if (raw && (raw.workbook || base.workbook)) {
      const recorded = recordObservation({
        workbook: raw.workbook || base.workbook,
        sheet: raw.sheet,
        cell: raw.cell,
        value: raw.value,
        formula: raw.formula,
        ts: Date.now(),
      });
      if (recorded) return done(recorded);
    }
    return done(warm);
  };

  // 1순위: 이미 떠 있는 win-shell 로 GetActiveObject 즉시 조회 (~30ms, 새 프로세스 spawn 없음)
  const ws = _loadWinShell();
  if (ws && ws.isAvailable()) {
    ws.exec(FAST_COM_PS, 2500)
      .then((stdout) => {
        const j = _parseJsonOut(stdout);
        if (j && (j.sheet || j.cell || j.workbook)) {
          return finishWithRaw(j);
        }
        // COM 조회 빈값 시 UIA 폴백
        _probeViaUia(finishWithRaw);
      })
      .catch(() => _probeViaUia(finishWithRaw));
    return;
  }

  _probeViaUia(finishWithRaw);
}

function _probeViaUia(finishWithRaw) {
  try {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ENCODED_UIA],
      { timeout: 4000, windowsHide: true, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err) return finishWithRaw(null);
        const j = _parseJsonOut(stdout);
        finishWithRaw(j);
      }
    );
  } catch {
    finishWithRaw(null);
  }
}

function _resetForTest() {
  _busy = false;
  _lastAt = 0;
  _lastActiveContext = null;
  _cellStates.clear();
  _workbookStates.clear();
}

module.exports = {
  probe,
  parseExcelTitle,
  isExcel,
  recordObservation,
  updateFromMonitor,
  getSnapshot,
  _resetForTest,
};
