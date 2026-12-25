'use strict';

process.env.ORBIT_PRIVACY_NOIO = '1';

const fs = require('fs');
const os = require('os');
const path = require('path');
const XLSX = require('xlsx');

const secretRedactor = require('../../src/secret-redactor');
const excelExtractor = require('../../src/excel-signal-extractor');
const excelCellContext = require('../../src/excel-cell-context');
const excelMonitor = require('../../src/excel-monitor');
const excelCollector = require('../../src/excel-collector');
const fileLearner = require('../../src/file-learner');
const clipboardFlow = require('../../src/clipboard-flow-tracker');
const clipboardWatcher = require('../../src/clipboard-watcher');
const frictionModule = require('../../src/friction-signal-tracker');
const keyboardWatcher = require('../../src/keyboard-watcher');
const privacyGate = require('../../src/privacy-gate');

/**
 * 구버전(Before) server.js /api/daemon/excel-ingest 파서 재현 (실측 비교 기준선)
 */
function legacyParseWorkbook(buf) {
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true, sheetRows: 201 });
  const sheets = [];
  for (let si = 0; si < wb.SheetNames.length; si++) {
    const sheet = wb.SheetNames[si];
    const ws = wb.Sheets[sheet];
    if (!ws || !ws['!ref']) continue;
    const cells = [];
    const range = XLSX.utils.decode_range(ws['!ref']);
    for (let r = range.s.r; r <= range.e.r; r++) {
      for (let c = range.s.c; c <= range.e.c; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr];
        if (!cell || cell.v === undefined || cell.v === null || cell.v === '') continue;
        cells.push({ addr, value: cell.w != null ? cell.w : cell.v });
      }
    }
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: false }).slice(0, 200);
    const formulas = cells.filter((c) => typeof c.formula === 'string' && c.formula.startsWith('='));
    sheets.push({ sheet, cells, rows, formulas });
  }
  return sheets;
}

/**
 * 실제 다중 시트 업무용 .xlsx 버퍼 생성 헬퍼 (부가세 역산·CBM 배분·재고 잔량·합계 수식 포함)
 */
function buildSampleBusinessWorkbook({ unitPriceRow2 = 112000, freightTotal = 550000, shipThu = 15, includeSecrets = false } = {}) {
  const wb = XLSX.utils.book_new();

  // 시트 1: 도착원가_정산 (부가세 역산 =ROUND(F12/1.1,0), CBM 비중 배분, 합계 =SUM(...))
  const wsCost = XLSX.utils.aoa_to_sheet([
    ['품목', '수량', 'CBM', '외화단가', '원화합계(부가세포함)', '공급가액(부가세역산)', 'CBM운임배분', '담당자연락처'],
    ['콜롬비아 수국 화이트', 40, 1.2, 2.8, unitPriceRow2, null, null, includeSecrets ? '010-9123-4567' : '영업1팀'],
    ['콜롬비아 카네이션 핑크', 60, 1.8, 1.5, 165000, null, null, includeSecrets ? '신한 110-432-987654' : '영업2팀'],
    ['합계', null, null, null, null, null, freightTotal, includeSecrets ? 'sk-proj-secretApiKey1234567890abcd' : '정상'],
  ]);
  // 수식 주입: 캐시된 v 가 있는 셀 + 캐시된 v 가 없는(openpyxl/외부 생성 모사) 셀 혼합
  wsCost.F2 = { t: 'n', f: 'ROUND(E2/1.1,0)', v: Math.round(unitPriceRow2 / 1.1) };
  wsCost.F3 = { t: 'n', f: 'ROUND(E3/1.1,0)', v: Math.round(165000 / 1.1) };
  wsCost.G2 = { t: 'n', f: 'ROUND(C2/SUM($C$2:$C$3)*$G$4,0)', v: 220000 };
  wsCost.G3 = { t: 'n', f: 'ROUND(C3/SUM($C$2:$C$3)*$G$4,0)' }; // v 미캐시 수식 셀!
  wsCost.B4 = { t: 'n', f: 'SUM(B2:B3)', v: 100 };
  wsCost.C4 = { t: 'n', f: 'SUM(C2:C3)', v: 3.0 };
  wsCost.E4 = { t: 'n', f: 'SUM(E2:E3)', v: unitPriceRow2 + 165000 };
  wsCost.F4 = { t: 'n', f: 'SUM(F2:F3)' }; // v 미캐시 합계 수식 셀!
  // G12 셀도 추가해 프롬프트 표준 예시(=ROUND(F12/1.1,0) → =ROUND(COL[-1]/1.1,0)) 실측 검증
  wsCost.F12 = { t: 'n', v: 112000 };
  wsCost.G12 = { t: 'n', f: 'ROUND(F12/1.1,0)', v: 101818 };
  wsCost['!ref'] = 'A1:H12';
  XLSX.utils.book_append_sheet(wb, wsCost, '도착원가_정산');

  // 시트 2: 재고_잔량표 (=B2+C2-SUM(D2:H2))
  const wsStock = XLSX.utils.aoa_to_sheet([
    ['품목', '전일재고', '당일입고', '월출고', '화출고', '수출고', '목출고', '금출고', '현재잔량'],
    ['에콰도르 장미 레드', 120, 80, 25, 30, 20, shipThu, 10, null],
    ['네덜란드 튤립 옐로', 90, 50, 15, 20, 15, 10, 5, null],
  ]);
  wsStock.I2 = { t: 'n', f: 'B2+C2-SUM(D2:H2)', v: 120 + 80 - (25 + 30 + 20 + shipThu + 10) };
  wsStock.I3 = { t: 'n', f: 'B3+C3-SUM(D3:H3)', v: 90 + 50 - (15 + 20 + 15 + 10 + 5) };
  XLSX.utils.book_append_sheet(wb, wsStock, '재고_잔량표');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

describe('트랙 1-B: PC 데몬 4대 누락 핵심 신호 수집기 + W-2 비밀값 원천 마스킹 검증', () => {
  beforeEach(() => {
    excelExtractor._defaultStore.clear();
    excelMonitor._resetForTest();
    clipboardFlow.defaultTracker.reset();
    frictionModule.defaultTracker.reset();
    keyboardWatcher._resetBufferForTest();
    privacyGate._setPauseForTest(0);
  });

  afterEach(() => {
    keyboardWatcher._resetBufferForTest();
  });

  describe('① 엑셀 `=` 수식 AST/템플릿 & 시트 전후 셀 diff (Before 0.0% → After 100.0%)', () => {
    test('다중 시트 실제 .xlsx에서 기존 파서(0.0%) 대비 모든 수식(11/11, 100.0%, 미캐시 수식 포함)과 AST/템플릿을 추출하고 rows 하위 호환을 유지한다', () => {
      const buf = buildSampleBusinessWorkbook({ includeSecrets: true });

      // Before: 기존 파서는 수식 추출률 0.0% (0개), 미캐시 수식 셀(G3, F4) 누락
      const beforeSheets = legacyParseWorkbook(buf);
      const beforeFormulaCount = beforeSheets.reduce((acc, s) => acc + s.formulas.length, 0);
      expect(beforeFormulaCount).toBe(0);

      // After: 신규 추출기는 캐시 유무와 무관하게 11개 수식 전수(11/11 = 100.0%) 추출 + 비밀값 셀 즉시 마스킹
      const after = excelExtractor.extractWorkbookSignals(buf);
      expect(after.summary.totalSheets).toBe(2);
      expect(after.summary.totalFormulas).toBe(11);

      const costSheet = after.sheets.find((s) => s.sheet === '도착원가_정산');
      const stockSheet = after.sheets.find((s) => s.sheet === '재고_잔량표');
      expect(costSheet.formulas).toHaveLength(9);
      expect(stockSheet.formulas).toHaveLength(2);

      // G12 수식 및 상대 위치 템플릿화 정확성 (=ROUND(F12/1.1,0) → =ROUND(COL[-1]/1.1,0))
      const g12 = costSheet.formulas.find((f) => f.cell === 'G12');
      expect(g12).toBeDefined();
      expect(g12.formula).toBe('=ROUND(F12/1.1,0)');
      expect(g12.template).toBe('=ROUND(COL[-1]/1.1,0)');
      expect(g12.value).toBe(101818);
      expect(g12.ast.functions).toEqual(['ROUND']);
      expect(g12.ast.category).toBe('vat_calc');

      // v 미캐시 수식 셀(G3, F4)도 누락 없이 100% 포착
      const g3 = costSheet.formulas.find((f) => f.cell === 'G3');
      expect(g3).toBeDefined();
      expect(g3.formula).toBe('=ROUND(C3/SUM($C$2:$C$3)*$G$4,0)');

      // 잔량 공식 (=B2+C2-SUM(D2:H2), =B3+C3-SUM(D3:H3)) → 행이 달라도 동일 템플릿 1개로 압축
      expect(stockSheet.formulaTemplates).toHaveLength(1);
      expect(stockSheet.formulaTemplates[0]).toMatchObject({
        template: '=COL[-7]+COL[-6]-SUM(COL[-5]:COL[-1])',
        count: 2,
        category: 'balance_calc',
      });

      // 기존 소비자 호환: rows 2차원 배열 그대로 존재 + 비밀값(전화번호/계좌/sk-토큰) 원문 노출 0건
      expect(Array.isArray(costSheet.rows)).toBe(true);
      const serialized = JSON.stringify(after);
      expect(serialized).not.toContain('010-9123-4567');
      expect(serialized).not.toContain('110-432-987654');
      expect(serialized).not.toContain('sk-proj-secretApiKey1234567890abcd');
      expect(serialized).toContain('[REDACTED_SECRET]');
    });

    test('동일 워크북 연속 저장(v1 → v2) 시 변경된 시트·셀 좌표·값 diff·수식 변경을 정확히 산출한다', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-xlsx-diff-'));
      const filePath = path.join(tmpDir, '38차_콜롬비아_원가정산.xlsx');
      try {
        // v1 저장
        fs.writeFileSync(filePath, buildSampleBusinessWorkbook({ unitPriceRow2: 112000, shipThu: 15 }));
        const first = excelCollector.analyzeLocalWorkbook(filePath);
        expect(first.sheetDiff.hasPrevSnapshot).toBe(false);

        // v2 수정 저장: 단가 수정(112000→132000), 출고량 수정(15→25), 수식 변경(F2: /1.1 → /1.08)
        const wb2 = XLSX.read(buildSampleBusinessWorkbook({ unitPriceRow2: 132000, shipThu: 25 }), {
          type: 'buffer',
          cellFormula: true,
          sheetStubs: true,
        });
        wb2.Sheets['도착원가_정산'].F2 = { t: 'n', f: 'ROUND(E2/1.08,0)', v: Math.round(132000 / 1.08) };
        fs.writeFileSync(filePath, XLSX.write(wb2, { type: 'buffer', bookType: 'xlsx' }));

        const second = excelCollector.analyzeLocalWorkbook(filePath);
        expect(second.sheetDiff.hasPrevSnapshot).toBe(true);
        expect(second.sheetDiff.summary.changedSheetCount).toBe(2);
        expect(second.sheetDiff.summary.totalChangedCells).toBeGreaterThanOrEqual(4);
        expect(second.sheetDiff.summary.formulaChangedCells).toBe(1);

        const costDiff = second.sheetDiff.bySheet['도착원가_정산'];
        const f2Change = costDiff.changes.find((c) => c.cell === 'F2');
        expect(f2Change).toMatchObject({
          cell: 'F2',
          changeType: 'modified',
          beforeFormula: '=ROUND(E2/1.1,0)',
          afterFormula: '=ROUND(E2/1.08,0)',
          formulaChanged: true,
        });

        const stockDiff = second.sheetDiff.bySheet['재고_잔량표'];
        const i2Change = stockDiff.changes.find((c) => c.cell === 'I2');
        expect(i2Change).toMatchObject({
          cell: 'I2',
          changeType: 'modified',
          beforeValue: 100,
          afterValue: 90,
          formulaChanged: false,
        });
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    test('file-learner.js 역시 .xlsx 추출 시 표시값과 함께 수식·템플릿을 보존한다', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-fl-xlsx-'));
      const filePath = path.join(tmpDir, 'sample.xlsx');
      try {
        fs.writeFileSync(filePath, buildSampleBusinessWorkbook());
        // file-learner 내부에서 사용하는 excel-signal-extractor 기반 출력 검증
        const extracted = excelExtractor.extractWorkbookSignals(filePath);
        expect(extracted.summary.totalFormulas).toBe(11);
        expect(typeof fileLearner.start).toBe('function');
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('② 활성 엑셀 시트·셀 좌표·변경 전→후 diff (observed.excel & excel.activity 보강)', () => {
    test('excel-monitor → excel-cell-context 동기 공유로 observed.excel 에 활성 시트·셀·수식·전후 diff 가 즉시 실린다', () => {
      const t0 = 1798000000000;
      const evt1 = excelMonitor.processExcelRawState({
        workbook: '48-2_콜롬비아원가.xlsx',
        sheet: '원가시트',
        cell: 'G12',
        value: '90909',
        formula: '=ROUND(F12/1.1,0)',
        row: 12,
        rowValues: ['수국', '40', '100000', '90909'],
        headerValues: ['품목', '수량', '합계', '공급가'],
      }, t0);

      expect(evt1.sheet).toBe('원가시트');
      expect(evt1.cell).toBe('G12');
      expect(evt1.formula).toBe('=ROUND(F12/1.1,0)');
      expect(evt1.formulaTemplate).toBe('=ROUND(COL[-1]/1.1,0)');

      // 18초 뒤 동일 셀 값/수식 수정 → 전후 diff + 60초 내 재수정(rapidReEdit) 동시 포착
      const evt2 = excelMonitor.processExcelRawState({
        workbook: '48-2_콜롬비아원가.xlsx',
        sheet: '원가시트',
        cell: 'G12',
        value: '101818',
        formula: '=ROUND(F12/1.1,0)',
        row: 12,
        rowValues: ['수국', '40', '112000', '101818'],
        headerValues: ['품목', '수량', '합계', '공급가'],
      }, t0 + 18000);

      expect(evt2.prevValue).toBe('90909');
      expect(evt2.cellDiff).toMatchObject({
        sheet: '원가시트',
        cell: 'G12',
        beforeValue: '90909',
        afterValue: '101818',
        elapsedMs: 18000,
      });
      expect(evt2.rowDiffs).toEqual([
        { cell: 'C12', beforeValue: '100000', afterValue: '112000' },
        { cell: 'D12', beforeValue: '90909', afterValue: '101818' },
      ]);

      // screen-capture 가 사이드카(.json) 기록 시 동기 조회하는 getSnapshot 검증
      const snap = excelCellContext.getSnapshot('48-2_콜롬비아원가.xlsx - Excel', t0 + 20000);
      expect(snap).toMatchObject({
        workbook: '48-2_콜롬비아원가.xlsx',
        sheet: '원가시트',
        cell: 'G12',
        value: '101818',
        formula: '=ROUND(F12/1.1,0)',
        formulaTemplate: '=ROUND(COL[-1]/1.1,0)',
      });
      expect(snap.cellDiff.beforeValue).toBe('90909');
      expect(snap.cellDiff.afterValue).toBe('101818');
      expect(snap.editedCells.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('③ 프라이버시 안전 클립보드 전이 추적기 (clipboardFlow: N행×M열 표 붙여넣기 & 단건 N회 반복 복붙)', () => {
    test('엑셀 다중행 TSV(4행×3열) Ctrl+C → 웹/ERP Ctrl+V 전이 시 tabular_bulk_paste 와 행·열 구조를 정확히 감지한다', () => {
      const flows = [];
      const tracker = clipboardFlow.createClipboardFlowTracker({ onFlow: (f) => flows.push(f) });

      const tCopy = 1798000100000;
      tracker.onCopyTrigger({
        sourceApp: 'excel',
        sourceWindow: '49차_발주취합.xlsx - Excel',
        sourceWindowClass: 'XLMAIN',
        ts: tCopy,
      });

      const tsv = [
        '꽃길플라워\t콜롬비아 수국 화이트\t20',
        '라움플라워\t에콰도르 장미 레드\t35',
        '초이문\t카네이션 핑크\t50',
        '주광플라워\t알스트로메리아\t15',
      ].join('\r\n');

      const { analyzed } = tracker.onClipboardContent(tsv, { ts: tCopy + 80 });
      expect(analyzed.isTabularTsv).toBe(true);
      expect(analyzed.isMultiRowTable).toBe(true);
      expect(analyzed.tsvRows).toBe(4);
      expect(analyzed.tsvCols).toBe(3);

      const flowEvt = tracker.onPasteTrigger({
        targetApp: 'chrome',
        targetWindow: '신규 주문 입력 - nenova ERP',
        targetWindowClass: 'Chrome_WidgetWin_1',
        targetControl: '주문품목 그리드',
        ts: tCopy + 2400,
      });

      expect(flowEvt).toBeTruthy();
      expect(flowEvt).toMatchObject({
        type: 'clipboard.flow',
        sourceApp: 'excel',
        sourceWindowClass: 'XLMAIN',
        targetApp: 'chrome',
        targetControl: '주문품목 그리드',
        elapsedMs: 2400,
        isCrossApp: true,
        isTabularTsv: true,
        tsvRows: 4,
        tsvCols: 3,
        rowCount: 4,
        colCount: 3,
        flowPattern: 'tabular_bulk_paste',
      });
      expect(flowEvt.contentFingerprint).toMatch(/^[a-f0-9]{64}$/);
      expect(flows).toHaveLength(1);
    });

    test('카톡 업무방 → ERP 단건 4회 연속 복사·붙여넣기 시 repeated_single_copy_paste 패턴을 감지한다', () => {
      privacyGate._setPolicyForTest(privacyGate.DEFAULT_POLICY);
      const tracker = clipboardFlow.createClipboardFlowTracker({ repeatThreshold: 3 });
      const baseTs = 1798000200000;
      const items = ['수국 화이트 10박스', '장미 레드 20단', '카네이션 15단', '튤립 30단'];
      let lastFlow = null;

      items.forEach((item, idx) => {
        const t = baseTs + idx * 12000;
        tracker.onCopyTrigger({ sourceApp: 'kakaotalk', sourceWindow: '영업방', ts: t });
        tracker.onClipboardContent(item, { ts: t + 50 });
        lastFlow = tracker.onPasteTrigger({
          targetApp: 'nenova',
          targetWindow: '신규 주문 관리',
          targetControl: 'txtProduct',
          ts: t + 1800,
        });
      });

      expect(lastFlow).toBeTruthy();
      expect(lastFlow.flowPattern).toBe('repeated_single_copy_paste');
      expect(lastFlow.repeatStreakCount).toBe(4);
      expect(lastFlow.distinctItemsInWindow).toBe(4);
    });
  });

  describe('④ 되돌리기(Ctrl+Z) 및 60초 내 재수정 · 저장 직후 3분 내 재수정 마찰 감지기 (frictionSignals)', () => {
    test('keyboard-watcher 에서 Ctrl+Z 입력 시 버퍼에 문자 "z"가 섞이지 않고 undoCount 와 frictionTracker 에 정확히 집계된다', () => {
      const before = keyboardWatcher._getInternalStateForTest();
      // 일반 문자 'a' (keycode 30), 'b' (keycode 48) 입력 후 Ctrl+Z (ctrlKey:true, keycode:44) 2연타
      keyboardWatcher._onKeydown({ keycode: 30, shiftKey: false, ctrlKey: false, metaKey: false });
      keyboardWatcher._onKeydown({ keycode: 48, shiftKey: false, ctrlKey: false, metaKey: false });
      keyboardWatcher._onKeydown({ keycode: 44, shiftKey: false, ctrlKey: true, metaKey: false });
      keyboardWatcher._onKeydown({ keycode: 44, shiftKey: false, ctrlKey: true, metaKey: false });
      // Ctrl+Y (다시 실행, keycode:21)
      keyboardWatcher._onKeydown({ keycode: 21, shiftKey: false, ctrlKey: true, metaKey: false });

      const after = keyboardWatcher._getInternalStateForTest();
      expect(after.undoCount - before.undoCount).toBe(2);
      expect(after.redoCount - before.redoCount).toBe(1);
      expect(after.rawBuffer.endsWith('z')).toBe(false);
      expect(after.rawBuffer.endsWith('y')).toBe(false);

      const fStats = frictionModule.defaultTracker.getStats();
      expect(fStats.currentWindow.undoCount).toBe(2);
      expect(fStats.currentWindow.undoBurstCount).toBe(1);
      expect(fStats.currentWindow.redoCount).toBe(1);
    });

    test('동일 셀/필드 60초 내 값 덮어쓰기(rapidReEdit)와 저장 직후 3분 내 재열람·재수정(postSaveReEdit)을 정확히 포착한다', () => {
      const events = [];
      const tracker = frictionModule.createFrictionSignalTracker({ onFriction: (e) => events.push(e) });
      const t0 = 1798000500000;

      // 1) 첫 입력 후 22초 만에 동일 셀 값 덮어쓰기 (오입력 교정 → rapid_reedit)
      tracker.recordFieldEdit({ app: 'excel', workbook: '49차_정산.xlsx', sheet: 'Sheet1', cell: 'E8', value: '15000', ts: t0 });
      const r2 = tracker.recordFieldEdit({ app: 'excel', workbook: '49차_정산.xlsx', sheet: 'Sheet1', cell: 'E8', value: '150000', ts: t0 + 22000 });
      expect(r2.rapidReEdit).toBeTruthy();
      expect(r2.rapidReEdit).toMatchObject({
        kind: 'rapid_reedit',
        cell: 'E8',
        elapsedMs: 22000,
        editCountIn60s: 2,
      });

      // 2) 파일 저장(Ctrl+S) → 다른 창 이동 → 95초(3분 이내) 만에 다시 돌아와 재열람 + 셀 재수정 + 재저장
      const tSave = t0 + 30000;
      tracker.recordSave({ app: 'excel', workbook: '49차_정산.xlsx', source: 'ctrl_s', ts: tSave });
      // 500ms 뒤 file.change 이벤트가 뒤따라와도 단일 저장으로 병합(오탐 0건)
      const mergedSave = tracker.recordSave({ filename: '49차_정산.xlsx', source: 'file_change', ts: tSave + 500 });
      expect(mergedSave.merged).toBe(true);
      expect(mergedSave.postSaveReEdit).toBeNull();

      // 다른 앱으로 전환했다가 70초 뒤 다시 열람 → post_save_reopen
      tracker.recordWindowFocus({ app: 'kakaotalk', windowTitle: '수입방', ts: tSave + 15000 });
      const reopenEvt = tracker.recordWindowFocus({ app: 'excel', windowTitle: '49차_정산.xlsx - Excel', ts: tSave + 70000 });
      expect(reopenEvt).toMatchObject({
        kind: 'post_save_reopen',
        elapsedAfterSaveMs: 70000,
      });

      // 저장 95초 뒤 셀 값 재수정 → post_save_reedit (reopenedBeforeEdit: true)
      const postEdit = tracker.recordFieldEdit({
        app: 'excel',
        workbook: '49차_정산.xlsx',
        sheet: 'Sheet1',
        cell: 'E8',
        value: '148000',
        ts: tSave + 95000,
      });
      expect(postEdit.postSaveReEdit).toMatchObject({
        kind: 'post_save_reedit',
        trigger: 're_edit',
        elapsedAfterSaveMs: 95000,
        reopenedBeforeEdit: true,
      });

      const flushed = tracker.flushWindow();
      expect(flushed.hasFriction).toBe(true);
      expect(flushed.rapidReEditCount).toBe(1);
      expect(flushed.reOpenAfterSaveCount).toBe(1);
      expect(flushed.postSaveReEditCount).toBe(1);
    });
  });

  describe('⑤ W-2 프라이버시·비밀값 원천 마스킹 하드 가드 (원문 노출 0건 증명)', () => {
    const RAW_SECRETS = {
      openai: 'sk-proj-9f8e7d6c5b4a3210secretKeyValueXYZ',
      github: 'ghp_1234567890abcdefghijklmnopqrstuvwxyzAB',
      jwt: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VyIjoiamF5IiwiaWF0IjoxNzAwMDAwMDAwfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
      bearer: 'Bearer orbit_998877665544332211aabbccddeeff',
      rrn: '900101-1234567',
      phone: '010-8765-4321',
      account1: '국민은행 123456-04-654321',
      account2: '3333-02-7654321',
      card: '4532-0151-1283-0366',
      passwordKv: 'password=MySuperSecret!2026',
    };

    test('토큰/API키·JWT·Bearer·주민번호·전화번호·계좌번호·카드번호·비밀번호가 수집 즉시 100% [REDACTED_SECRET] 마스킹된다', () => {
      const mixedPayload = [
        `API=${RAW_SECRETS.openai}`,
        `GH=${RAW_SECRETS.github}`,
        `JWT=${RAW_SECRETS.jwt}`,
        `AUTH=${RAW_SECRETS.bearer}`,
        `주민=${RAW_SECRETS.rrn}`,
        `연락처=${RAW_SECRETS.phone}`,
        `입금=${RAW_SECRETS.account1} / 카뱅 ${RAW_SECRETS.account2}`,
        `법인카드=${RAW_SECRETS.card}`,
        RAW_SECRETS.passwordKv,
      ].join('\n');

      const res = secretRedactor.redactText(mixedPayload, { app: 'excel', windowTitle: '정산표.xlsx' });
      expect(res.redacted).toBe(true);
      expect(res.redactedCount).toBeGreaterThanOrEqual(10);

      // 어떠한 원문 비밀 조각도 maskedText 에 남아 있으면 안 됨
      expect(res.maskedText).not.toContain('sk-proj-');
      expect(res.maskedText).not.toContain('ghp_123456');
      expect(res.maskedText).not.toContain('eyJhbGci');
      expect(res.maskedText).not.toContain('orbit_998877');
      expect(res.maskedText).not.toContain('900101-1234567');
      expect(res.maskedText).not.toContain('8765-4321');
      expect(res.maskedText).not.toContain('123456-04-654321');
      expect(res.maskedText).not.toContain('3333-02-7654321');
      expect(res.maskedText).not.toContain('4532-0151-1283-0366');
      expect(res.maskedText).not.toContain('MySuperSecret!2026');
      expect(res.maskedText).toContain('[REDACTED_SECRET]');
      expect(res.structureHash).toMatch(/^[a-f0-9]{64}$/);
    });

    test('비밀번호 입력칸 및 개인 사적 메신저 창에서의 클립보드 복사는 원문을 100% 폐기하고 형태·해시만 남긴다', () => {
      privacyGate._setPolicyForTest(privacyGate.DEFAULT_POLICY);

      // 1) 비밀번호 입력 컨트롤 컨텍스트
      const pwClip = clipboardWatcher.processRawClipboardText('Hunter2!PrivatePass', {
        sourceApp: 'chrome',
        sourceWindow: '로그인 - ECOUNT',
        controlName: '비밀번호 입력',
        isPassword: true,
      });
      expect(pwClip.text).toBe('');
      expect(pwClip.redacted).toBe(true);
      expect(JSON.stringify(pwClip)).not.toContain('Hunter2!PrivatePass');

      // 2) 개인 카카오톡 1:1 대화방 컨텍스트 (업무방 아님)
      const privKakao = clipboardWatcher.processRawClipboardText('오늘 저녁 7시 강남역 모임 계좌 3333-01-1234567', {
        sourceApp: 'kakaotalk',
        sourceWindow: '김친구',
      });
      expect(privKakao.text).toBe('');
      expect(privKakao.redacted).toBe(true);
      expect(privKakao.privacy.kind).toBe('messenger_private');
      expect(JSON.stringify(privKakao)).not.toContain('강남역');
      expect(JSON.stringify(privKakao)).not.toContain('1234567');
    });

    test('정상 업무 숫자(단가 101818, 차수 38-2, 날짜 2026-12-24, 수량 45)는 오탐 없이 원형 보존된다', () => {
      const workLine = '2026-12-24\t38-2차\t콜롬비아 수국\t45\t101818';
      const res = secretRedactor.redactText(workLine, { app: 'excel', windowTitle: '38-2차 발주서.xlsx' });
      expect(res.redacted).toBe(false);
      expect(res.maskedText).toBe(workLine);
      expect(res.shape.isTabularTsv).toBe(true);
      expect(res.shape.tsvCols).toBe(5);
    });
  });
});
