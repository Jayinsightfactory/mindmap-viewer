'use strict';
/**
 * excel-signal-extractor.js — 엑셀 수식(`=`) AST/템플릿 추출기 + 시트 전후 셀 diff 계산기
 *
 * 해결하는 근본 원인:
 *   1) 기존 XLSX 파서가 표시값(rows)만 남기고 cell.f(수식)를 100% 폐기해 수식 수집률이 0.0%였음
 *   2) 캐시된 표시값(cell.v)이 없는 수식 셀은 빈 셀로 취급되어 통째로 스킵되었음
 *   3) 동일 파일 저장 시 직전 스냅샷 대비 어떤 시트·셀 값/수식이 바뀌었는지(sheetDiff)가 없었음
 *
 * 하위 호환:
 *   - 기존 rows(2차원 표시값 배열)와 cells([{ addr, value }]) 구조를 100% 유지하면서
 *     formulas, formulaMap, formulaTemplates, formulaStats, sheetDiff 를 추가한다.
 */

const fs = require('fs');
const XLSX = require('xlsx');
const { redactCellValue, redactText, REDACTION_TOKEN } = require('./secret-redactor');

const DEFAULT_MAX_SHEETS = 20;
const DEFAULT_MAX_CELLS = 3000;
const DEFAULT_MAX_ROWS = 200;
const DEFAULT_MAX_DIFF_CHANGES = 120;
const MAX_SNAPSHOT_CACHE = 80;
const MAX_DIAG_LOGS = 200;

// ── W 기본값: 최근 200줄 마스킹 진단 로그 + 단계/진행률 + 멈춤/재개 상태 ──
const _diagLogs = [];
let _progressState = {
  currentStep: 0,
  totalSteps: 4,
  stageName: 'idle',
  percent: 0,
  stopReason: null,
  resumeFrom: null,
  updatedAt: null,
};

function _pushLog(status, stage, message) {
  try {
    const safeMsg = redactText(String(message || '')).maskedText.slice(0, 240);
    _diagLogs.push({
      ts: new Date().toISOString(),
      status, // 'ok' | 'skip' | 'error' | 'redacted'
      stage,
      message: safeMsg,
    });
    if (_diagLogs.length > MAX_DIAG_LOGS) {
      _diagLogs.splice(0, _diagLogs.length - MAX_DIAG_LOGS);
    }
  } catch {
    // 로그 기록 실패가 본 수집을 멈추지 않게 무시(W-1 원칙)
  }
}

function _setStage(step, total, stageName, stopReason = null, resumeFrom = null) {
  try {
    const pct = total > 0 ? Math.min(100, Math.round((step / total) * 100)) : 0;
    _progressState = {
      currentStep: step,
      totalSteps: total,
      stageName,
      percent: pct,
      label: `${step}/${total} ${stageName} (${pct}%)`,
      stopReason,
      resumeFrom,
      updatedAt: new Date().toISOString(),
    };
  } catch {}
}

// ── 셀 주소 변환 유틸 ────────────────────────────────────────────────────────
function lettersToColIndex(letters) {
  const s = String(letters || '').toUpperCase();
  let col = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    col = col * 26 + (code - 64);
  }
  return col - 1; // 0-based
}

function colIndexToLetters(colIndex) {
  let n = Number(colIndex) + 1;
  if (!Number.isFinite(n) || n < 1) return 'A';
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function parseCellAddress(addr) {
  const m = String(addr || '').trim().match(/^(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6})$/);
  if (!m) return null;
  const col = lettersToColIndex(m[2]);
  const row = parseInt(m[4], 10) - 1;
  if (col < 0 || row < 0) return null;
  return {
    absCol: m[1] === '$',
    colLetters: m[2].toUpperCase(),
    col,
    absRow: m[3] === '$',
    rowNumber: parseInt(m[4], 10),
    row,
  };
}

/**
 * SheetJS cell.f("ROUND(F12/1.1,0)") → 항상 '=' 접두 정규 수식 문자열("=ROUND(F12/1.1,0)")
 * 수식 내 문자열 리터럴("...")에 비밀값이 있으면 즉시 '[REDACTED_SECRET]' 으로 마스킹한다.
 */
function normalizeFormulaString(rawFormula) {
  if (typeof rawFormula !== 'string') return '';
  let f = rawFormula.trim();
  if (!f) return '';
  if (!f.startsWith('=')) f = '=' + f;
  // 큰따옴표 리터럴 안의 비밀값만 마스킹해 셀 주소/함수명은 훼손하지 않는다
  f = f.replace(/"((?:[^"]|"")*)"/g, (_full, inner) => {
    if (!inner) return '""';
    const r = redactText(inner);
    return r.redacted ? `"${REDACTION_TOKEN}"` : `"${inner}"`;
  });
  return f;
}

function _formatRelativeRef(target, base) {
  if (!base) {
    return `${target.absCol ? '$' : ''}${target.colLetters}${target.absRow ? '$' : ''}${target.rowNumber}`;
  }
  if (target.absCol && target.absRow) {
    return `$${target.colLetters}$${target.rowNumber}`;
  }
  const dCol = target.col - base.col;
  const dRow = target.row - base.row;

  if (target.absCol && !target.absRow) {
    const rToken = dRow === 0 ? 'ROW[0]' : `ROW[${dRow > 0 ? '+' + dRow : dRow}]`;
    return `$${target.colLetters}${rToken}`;
  }
  if (!target.absCol && target.absRow) {
    const cToken = dCol === 0 ? 'COL[0]' : `COL[${dCol > 0 ? '+' + dCol : dCol}]`;
    return `${cToken}$${target.rowNumber}`;
  }

  // 둘 다 상대 참조인 경우: 같은 행이면 COL[offset], 같은 열이면 ROW[offset]
  if (dRow === 0 && dCol !== 0) {
    return `COL[${dCol > 0 ? '+' + dCol : dCol}]`;
  }
  if (dCol === 0 && dRow !== 0) {
    return `ROW[${dRow > 0 ? '+' + dRow : dRow}]`;
  }
  if (dCol === 0 && dRow === 0) {
    return 'SELF';
  }
  return `CELL[${dRow > 0 ? '+' + dRow : dRow},${dCol > 0 ? '+' + dCol : dCol}]`;
}

/**
 * 수식 패턴 템플릿화
 * 예: baseCell="G12", formula="=ROUND(F12/1.1,0)" → "=ROUND(COL[-1]/1.1,0)"
 *     baseCell="I2",  formula="=B2+C2-SUM(D2:H2)" → "=COL[-7]+COL[-6]-SUM(COL[-5]:COL[-1])"
 */
function normalizeFormulaTemplate(rawFormula, baseCellAddr) {
  const formula = normalizeFormulaString(rawFormula);
  if (!formula) return '';
  const base = parseCellAddress(baseCellAddr);

  // 문자열 리터럴("...")은 토큰으로 분리해 내부 텍스트를 셀 참조로 오인하지 않게 보호
  const literals = [];
  const masked = formula.replace(/"(?:[^"]|"")*"/g, (lit) => {
    const idx = literals.length;
    literals.push(lit);
    return `__STR_LIT_${idx}__`;
  });

  // 시트 접두사(선택) + 셀 주소(뒤에 '(' 나 영숫자가 오지 않을 때만 → LOG10( 등은 함수로 보존)
  const refRe = /((?:'(?:[^']|'')+'|[A-Za-z0-9_가-힣.]+)!)?(\$?[A-Za-z]{1,3})(\$?[1-9]\d{0,6})(?![A-Za-z0-9_(])/g;
  const templated = masked.replace(refRe, (full, sheetPrefix, colPart, rowPart, offset, src) => {
    if (!sheetPrefix && offset > 0) {
      const prevCh = src[offset - 1];
      if (/[A-Za-z0-9_.]/.test(prevCh)) return full;
    }
    const parsed = parseCellAddress(`${colPart}${rowPart}`);
    if (!parsed || parsed.col > 16383) return full; // XLSX 최대 열 XFD(16383) 초과 영단어 방어
    const rel = _formatRelativeRef(parsed, base);
    return `${sheetPrefix || ''}${rel}`;
  });

  return templated.replace(/__STR_LIT_(\d+)__/g, (_m, i) => literals[Number(i)] || '""');
}

/**
 * 수식 경량 AST 추출 (함수·연산자·참조 범위·상수·업무 공식 분류)
 */
function parseFormulaAst(rawFormula, baseCellAddr) {
  const formula = normalizeFormulaString(rawFormula);
  if (!formula) {
    return { functions: [], operators: [], references: [], sheetReferences: [], constants: [], category: 'none' };
  }
  const body = formula.slice(1);
  const stringLiterals = [];
  const stripped = body.replace(/"((?:[^"]|"")*)"/g, (_m, inner) => {
    stringLiterals.push(inner);
    return '__LIT__';
  });

  // 1) 함수명 추출 (예: ROUND, SUM, IFERROR, _xlfn.XLOOKUP → XLOOKUP)
  const fnSet = new Set();
  for (const m of stripped.matchAll(/\b(?:_xlfn\.)?([A-Za-z][A-Za-z0-9_.]*)\s*\(/g)) {
    fnSet.add(m[1].toUpperCase());
  }
  const functions = [...fnSet];

  // 2) 시트/범위/단일 셀 참조 추출
  const references = [];
  const sheetReferences = [];
  const rangeOrCellRe = /((?:'(?:[^']|'')+'|[A-Za-z0-9_가-힣.]+)!)?(\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}(?::\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6})?)(?![A-Za-z0-9_(])/g;
  for (const m of stripped.matchAll(rangeOrCellRe)) {
    if (!m[1] && m.index > 0 && /[A-Za-z0-9_.]/.test(stripped[m.index - 1])) continue;
    const firstPart = m[2].split(':')[0];
    const parsed = parseCellAddress(firstPart);
    if (!parsed || parsed.col > 16383) continue;
    const fullRef = `${m[1] || ''}${m[2].toUpperCase()}`;
    references.push(fullRef);
    if (m[1]) sheetReferences.push(fullRef);
  }

  // 3) 연산자 추출
  const opSet = new Set();
  const withoutRefs = stripped.replace(rangeOrCellRe, ' ');
  for (const m of withoutRefs.matchAll(/(<=|>=|<>|[+\-*/^&=<>])/g)) {
    opSet.add(m[1]);
  }
  const operators = [...opSet];

  // 4) 숫자 상수 추출 (예: 1.1, 0, 100)
  const constants = [];
  const withoutFnsAndRefs = stripped
    .replace(/\b(?:_xlfn\.)?[A-Za-z][A-Za-z0-9_.]*\s*\(/g, '(')
    .replace(rangeOrCellRe, ' ');
  for (const m of withoutFnsAndRefs.matchAll(/(?<![A-Za-z0-9_])\d+(?:\.\d+)?(?![A-Za-z0-9_])/g)) {
    const num = Number(m[0]);
    if (Number.isFinite(num) && constants.length < 16) constants.push(num);
  }

  // 5) 업무 수식 의도 분류 (부가세 역산 / CBM·비율 배분 / 잔량 가감 / 조회 / 집계 / 반올림 / 사칙연산)
  let category = 'arithmetic';
  if (/\/\s*1\.1\b|\*\s*10\s*\/\s*11\b|\*\s*0\.1\b|\*\s*1\.1\b/.test(stripped)) {
    category = 'vat_calc';
  } else if (functions.some((f) => ['VLOOKUP', 'HLOOKUP', 'XLOOKUP', 'INDEX', 'MATCH', 'LOOKUP'].includes(f))) {
    category = 'lookup';
  } else if (operators.includes('+') && operators.includes('-') && functions.includes('SUM')) {
    category = 'balance_calc';
  } else if (operators.includes('/') && (functions.includes('SUM') || /\$[A-Z]+\$\d+/i.test(stripped))) {
    category = 'ratio_or_cbm';
  } else if (functions.some((f) => ['IF', 'IFS', 'IFERROR', 'IFNA', 'SWITCH'].includes(f))) {
    category = 'conditional';
  } else if (functions.some((f) => ['SUM', 'SUMIF', 'SUMIFS', 'SUBTOTAL', 'AVERAGE', 'COUNT', 'COUNTA', 'COUNTIF'].includes(f))) {
    category = 'aggregation';
  } else if (functions.some((f) => ['ROUND', 'ROUNDUP', 'ROUNDDOWN', 'INT', 'TRUNC'].includes(f))) {
    category = 'rounding';
  }

  return {
    functions,
    operators,
    references,
    sheetReferences,
    constants,
    template: normalizeFormulaTemplate(formula, baseCellAddr),
    category,
  };
}

/**
 * 워크북(Buffer | 파일경로 | XLSX Workbook)에서 시트별 표시값·수식 AST·스냅샷을 한 번에 추출한다.
 */
function extractWorkbookSignals(input, opts = {}) {
  const maxSheets = opts.maxSheets || DEFAULT_MAX_SHEETS;
  const maxCells = opts.maxCells || DEFAULT_MAX_CELLS;
  const maxRows = opts.maxRows || DEFAULT_MAX_ROWS;
  const redactEmail = opts.redactEmail === true;

  _setStage(1, 4, '워크북 열기');
  let wb;
  if (Buffer.isBuffer(input)) {
    wb = XLSX.read(input, {
      type: 'buffer',
      cellDates: true,
      cellFormula: true,
      cellNF: true,
      sheetStubs: true,
      sheetRows: maxRows + 1,
    });
  } else if (typeof input === 'string') {
    const buf = fs.readFileSync(input);
    wb = XLSX.read(buf, {
      type: 'buffer',
      cellDates: true,
      cellFormula: true,
      cellNF: true,
      sheetStubs: true,
      sheetRows: maxRows + 1,
    });
  } else if (input && typeof input === 'object' && Array.isArray(input.SheetNames)) {
    wb = input;
  } else {
    _setStage(1, 4, '워크북 열기', 'invalid_input');
    throw new Error('extractWorkbookSignals: Buffer, filePath, 또는 Workbook 객체가 필요합니다');
  }

  _setStage(2, 4, '셀·수식 AST 추출');
  const sheetNames = (wb.SheetNames || []).slice(0, maxSheets);
  const sheets = [];
  const snapshotSheets = {};

  let totalCells = 0;
  let totalFormulas = 0;
  let redactedCellCount = 0;
  const globalTemplates = new Set();

  for (let si = 0; si < sheetNames.length; si++) {
    const sheetName = sheetNames[si];
    const ws = wb.Sheets[sheetName];
    if (!ws || !ws['!ref']) continue;

    const cells = [];
    const formulas = [];
    const formulaMap = {};
    const templateGroup = new Map();
    const sheetSnap = {};

    const range = XLSX.utils.decode_range(ws['!ref']);
    let truncated = false;
    const maxRowIdx = Math.min(range.e.r, range.s.r + maxRows);

    for (let r = range.s.r; r <= maxRowIdx && !truncated; r++) {
      for (let c = range.s.c; c <= range.e.c; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr];
        if (!cell) continue;

        const hasFormula = typeof cell.f === 'string' && cell.f.trim().length > 0;
        if (cell.t === 'z' && !hasFormula) continue;
        const isStubOnly = cell.t === 'z';
        const hasValue = !isStubOnly && !(cell.v === undefined || cell.v === null || cell.v === '');
        if (!hasFormula && !hasValue) continue;

        const rawDisplay = hasValue ? (cell.w != null ? cell.w : cell.v) : null;
        const safeValue = rawDisplay !== null ? redactCellValue(rawDisplay, { redactEmail }) : null;
        const safeTypedValue = hasValue ? redactCellValue(cell.v, { redactEmail }) : null;
        if (safeValue === REDACTION_TOKEN || (typeof safeValue === 'string' && safeValue.includes(REDACTION_TOKEN))) {
          redactedCellCount++;
        }

        const normFormula = hasFormula ? normalizeFormulaString(cell.f) : '';
        if (normFormula.includes(REDACTION_TOKEN)) redactedCellCount++;

        const cellEntry = { addr, value: safeValue !== null ? safeValue : '' };
        if (hasFormula) cellEntry.formula = normFormula;
        cells.push(cellEntry);

        sheetSnap[addr] = {
          v: safeTypedValue !== null ? safeTypedValue : null,
          f: normFormula || null,
        };

        if (hasFormula) {
          const ast = parseFormulaAst(normFormula, addr);
          const template = ast.template;
          globalTemplates.add(template);
          formulas.push({
            cell: addr,
            formula: normFormula,
            template,
            value: safeTypedValue,
            ast: {
              functions: ast.functions,
              operators: ast.operators,
              references: ast.references,
              sheetReferences: ast.sheetReferences,
              constants: ast.constants,
              category: ast.category,
            },
          });
          formulaMap[addr] = normFormula;

          const prevTpl = templateGroup.get(template);
          if (prevTpl) {
            prevTpl.count++;
          } else {
            templateGroup.set(template, {
              template,
              count: 1,
              sampleCell: addr,
              sampleFormula: normFormula,
              category: ast.category,
              functions: ast.functions,
            });
          }
        }

        if (cells.length >= maxCells) {
          truncated = true;
          break;
        }
      }
    }

    // 기존 소비자 100% 호환용 rows(2D 표시값 배열) + 비밀값 마스킹 적용
    const rawRows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: false }).slice(0, maxRows);
    const rows = rawRows.map((row) =>
      Array.isArray(row) ? row.map((cellVal) => redactCellValue(cellVal, { redactEmail })) : []
    );

    const formulaTemplates = [...templateGroup.values()].sort((a, b) => b.count - a.count);
    const formulaRatePct = cells.length > 0 ? Math.round((formulas.length / cells.length) * 1000) / 10 : 0;

    totalCells += cells.length;
    totalFormulas += formulas.length;
    snapshotSheets[sheetName] = sheetSnap;

    sheets.push({
      sheet: sheetName,
      sheetIndex: si,
      cells,
      rows,
      formulas,
      formulaMap,
      formulaTemplates,
      formulaStats: {
        totalCells: cells.length,
        formulaCount: formulas.length,
        formulaRatePct,
        uniqueTemplateCount: formulaTemplates.length,
      },
      rowCount: rows.length,
      cellCount: cells.length,
      truncated,
    });
  }

  const overallFormulaRatePct = totalCells > 0 ? Math.round((totalFormulas / totalCells) * 1000) / 10 : 0;
  _pushLog(
    redactedCellCount > 0 ? 'redacted' : 'ok',
    'extract',
    `시트 ${sheets.length}개 · 셀 ${totalCells}개 · 수식 ${totalFormulas}개(${overallFormulaRatePct}%) · 마스킹 ${redactedCellCount}건`
  );

  return {
    sheets,
    summary: {
      totalSheets: sheets.length,
      totalCells,
      totalFormulas,
      formulaRatePct: overallFormulaRatePct,
      uniqueTemplateCount: globalTemplates.size,
      redactedCellCount,
    },
    snapshot: {
      capturedAt: new Date().toISOString(),
      sheets: snapshotSheets,
    },
  };
}

/**
 * 동일 파일의 직전 스냅샷 대비 시트·셀 값 및 수식 전후 diff 계산
 */
function computeWorkbookDiff(prevSnapshot, currSnapshot, opts = {}) {
  const maxChangesPerSheet = opts.maxChangesPerSheet || DEFAULT_MAX_DIFF_CHANGES;
  _setStage(3, 4, '시트 전후 diff 계산');

  const currSheets = (currSnapshot && currSnapshot.sheets) || {};
  if (!prevSnapshot || !prevSnapshot.sheets) {
    return {
      hasPrevSnapshot: false,
      addedSheets: [],
      removedSheets: [],
      changedSheets: [],
      bySheet: {},
      summary: {
        changedSheetCount: 0,
        totalChangedCells: 0,
        addedCells: 0,
        modifiedCells: 0,
        deletedCells: 0,
        formulaChangedCells: 0,
      },
    };
  }

  const prevSheets = prevSnapshot.sheets;
  const prevNames = new Set(Object.keys(prevSheets));
  const currNames = new Set(Object.keys(currSheets));

  const addedSheets = [...currNames].filter((n) => !prevNames.has(n));
  const removedSheets = [...prevNames].filter((n) => !currNames.has(n));
  const changedSheets = [];
  const bySheet = {};

  let totalAdded = 0;
  let totalModified = 0;
  let totalDeleted = 0;
  let totalFormulaChanged = 0;

  for (const sheetName of currNames) {
    const prevCells = prevSheets[sheetName] || {};
    const currCells = currSheets[sheetName] || {};
    const allAddrs = new Set([...Object.keys(prevCells), ...Object.keys(currCells)]);

    let addedCellCount = 0;
    let modifiedCellCount = 0;
    let deletedCellCount = 0;
    let formulaChangedCount = 0;
    const changes = [];

    for (const addr of allAddrs) {
      const before = prevCells[addr];
      const after = currCells[addr];
      if (!before && after) {
        addedCellCount++;
        const fChanged = !!after.f;
        if (fChanged) formulaChangedCount++;
        if (changes.length < maxChangesPerSheet) {
          changes.push({
            cell: addr,
            changeType: 'added',
            beforeValue: null,
            afterValue: after.v,
            beforeFormula: null,
            afterFormula: after.f || null,
            formulaChanged: fChanged,
          });
        }
      } else if (before && !after) {
        deletedCellCount++;
        const fChanged = !!before.f;
        if (fChanged) formulaChangedCount++;
        if (changes.length < maxChangesPerSheet) {
          changes.push({
            cell: addr,
            changeType: 'deleted',
            beforeValue: before.v,
            afterValue: null,
            beforeFormula: before.f || null,
            afterFormula: null,
            formulaChanged: fChanged,
          });
        }
      } else if (before && after) {
        const valChanged = String(before.v ?? '') !== String(after.v ?? '');
        const fChanged = String(before.f || '') !== String(after.f || '');
        if (valChanged || fChanged) {
          modifiedCellCount++;
          if (fChanged) formulaChangedCount++;
          if (changes.length < maxChangesPerSheet) {
            changes.push({
              cell: addr,
              changeType: 'modified',
              beforeValue: before.v,
              afterValue: after.v,
              beforeFormula: before.f || null,
              afterFormula: after.f || null,
              formulaChanged: fChanged,
            });
          }
        }
      }
    }

    const sheetEntry = {
      sheet: sheetName,
      isNewSheet: !prevNames.has(sheetName),
      addedCellCount,
      modifiedCellCount,
      deletedCellCount,
      formulaChangedCount,
      totalChangedCells: addedCellCount + modifiedCellCount + deletedCellCount,
      changes,
    };
    bySheet[sheetName] = sheetEntry;

    if (sheetEntry.totalChangedCells > 0 || sheetEntry.isNewSheet) {
      changedSheets.push(sheetEntry);
      totalAdded += addedCellCount;
      totalModified += modifiedCellCount;
      totalDeleted += deletedCellCount;
      totalFormulaChanged += formulaChangedCount;
    }
  }

  return {
    hasPrevSnapshot: true,
    previousCapturedAt: prevSnapshot.capturedAt || null,
    addedSheets,
    removedSheets,
    changedSheets,
    bySheet,
    summary: {
      changedSheetCount: changedSheets.length,
      totalChangedCells: totalAdded + totalModified + totalDeleted,
      addedCells: totalAdded,
      modifiedCells: totalModified,
      deletedCells: totalDeleted,
      formulaChangedCells: totalFormulaChanged,
    },
  };
}

// ── 경량 LRU 스냅샷 저장소 (데몬/서버 공용) ──────────────────────────────────
function createWorkbookSnapshotStore(maxEntries = MAX_SNAPSHOT_CACHE) {
  const map = new Map();
  return {
    get(key) {
      const k = String(key || '');
      if (!map.has(k)) return null;
      const val = map.get(k);
      map.delete(k);
      map.set(k, val);
      return val;
    },
    set(key, snapshot) {
      const k = String(key || '');
      if (!k || !snapshot) return;
      if (map.has(k)) map.delete(k);
      map.set(k, snapshot);
      while (map.size > maxEntries) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
      }
    },
    recordAndDiff(key, currSnapshot, opts = {}) {
      const prev = this.get(key);
      const diff = computeWorkbookDiff(prev, currSnapshot, opts);
      this.set(key, currSnapshot);
      return diff;
    },
    size() {
      return map.size;
    },
    clear() {
      map.clear();
    },
  };
}

const _defaultStore = createWorkbookSnapshotStore(MAX_SNAPSHOT_CACHE);

function extractAndDiffWorkbook(fileKey, input, opts = {}) {
  const store = opts.store || _defaultStore;
  const extracted = extractWorkbookSignals(input, opts);
  const sheetDiff = store.recordAndDiff(fileKey, extracted.snapshot, opts);
  _setStage(4, 4, '수식·시트 diff 추출 완료');
  if (sheetDiff.hasPrevSnapshot) {
    _pushLog(
      'ok',
      'diff',
      `${String(fileKey).split(/[\\/]/).pop()} 변경 시트 ${sheetDiff.summary.changedSheetCount}개 · 변경 셀 ${sheetDiff.summary.totalChangedCells}개 · 수식 변경 ${sheetDiff.summary.formulaChangedCells}개`
    );
  }
  return {
    ...extracted,
    sheetDiff,
  };
}

function getDiagnostics() {
  return {
    progress: { ..._progressState },
    recentLogs: _diagLogs.slice(-MAX_DIAG_LOGS),
    snapshotCacheSize: _defaultStore.size(),
  };
}

module.exports = {
  lettersToColIndex,
  colIndexToLetters,
  parseCellAddress,
  normalizeFormulaString,
  normalizeFormulaTemplate,
  parseFormulaAst,
  extractWorkbookSignals,
  computeWorkbookDiff,
  createWorkbookSnapshotStore,
  extractAndDiffWorkbook,
  getDiagnostics,
  _defaultStore,
};
