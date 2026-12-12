'use strict';
const { learnUserMap, summarize } = require('../../src/erp-change-link');

describe('erp-change-link', () => {
  test('동시 작업자는 1/k 로 세어 오귀속 방지, 계정은 한 사람에게만', () => {
    const r = (id) => ({ changeId: id });
    const cands = [
      { user: 'A', rows: [r('SD7')] }, { user: 'A', rows: [r('SD7')] }, { user: 'A', rows: [r('SD7'), r('SS1')] },
      { user: 'B', rows: [r('SS1')] }, { user: 'B', rows: [r('SS1')] }, { user: 'B', rows: [r('SS1'), r('SD7')] },
      { user: 'C', rows: [r('SS1')] }, { user: 'C', rows: [r('SS1')] },
    ];
    const m = learnUserMap(cands);
    expect(m.A).toBe('SD7');
    expect(m.B).toBe('SS1');
    expect(m.C).toBeUndefined(); // SS1 은 점수 높은 B 것
  });
  test('기존 확정 매핑 유지', () => {
    expect(learnUserMap([], { A: 'X' })).toEqual({ A: 'X' });
  });
  test('요약', () => {
    const s = summarize([{ kind: 'order', week: '46-01', cust: '주광농원', prod: 'P', changeType: '수정', column: '주문수량' }]);
    expect(s).toMatchObject({ rows: 1, kinds: ['order'], weeks: ['46-01'], customers: ['주광농원'] });
  });
});

describe('erp-change-link typedHits', () => {
  const { typedHits } = require('../../src/erp-change-link');
  test('영문자판 입력을 한글로 바꿔 거래처 검색어(앞부분)·품목 이름 확인', () => {
    const { smartQwertyToHangul } = require('../../src/hangul');
    const raw = 'smfqha dkstlfldna';
    const h = typedHits([{ cust: '늘봄플라워', prod: 'ANTHURIUM / 안시리움 Red' }, { cust: '대한꽃집', prod: 'Ruscus Green' }], raw + ' ' + smartQwertyToHangul(raw));
    expect(h.customers).toEqual(['늘봄플라워']);
    expect(h.items).toEqual(['ANTHURIUM / 안시리움 Red']);
  });
  test('입력 없으면 빈 결과', () => {
    expect(typedHits([{ cust: 'A', prod: 'B' }], '')).toEqual({ customers: [], items: [] });
  });
});

describe('erp-change-link isNoLogScreen', () => {
  const { isNoLogScreen } = require('../../src/erp-change-link');
  test('품목 기준정보·엑셀 내보내기는 대조 원천 밖', () => {
    for (const s of ['엑셀 저장', '품목관리', '신규 제품 등록', '불량/검역 등록']) expect(isNoLogScreen(s)).toBe(true);
  });
  test('주문·출고·입고 화면은 대조 대상 유지', () => {
    for (const s of ['발주 관리', '입고 목록 업로드', '출고 관리', '', undefined]) expect(isNoLogScreen(s)).toBe(false);
  });
});

describe('erp-change-link isPrintScreen', () => {
  const { isPrintScreen } = require('../../src/erp-change-link');
  test('인쇄·견적서 출력만 해당', () => {
    for (const s of ['인쇄', '견적서 출력']) expect(isPrintScreen(s)).toBe(true);
    for (const s of ['출고 관리', '', undefined]) expect(isPrintScreen(s)).toBe(false);
  });
});

describe('erp-change-link isLedgerDelete', () => {
  const { isLedgerDelete } = require('../../src/erp-change-link');
  test('원장삭제 단계가 있으면 해당', () => {
    expect(isLedgerDelete({ steps: ['수정', '원장삭제', 'Cancel', '원장삭제'] })).toBe(true);
    expect(isLedgerDelete({ steps: ['저장'] })).toBe(false);
    expect(isLedgerDelete(undefined)).toBe(false);
  });
});

describe('erp-change-link hasRealSave', () => {
  const { hasRealSave } = require('../../src/erp-change-link');
  test('신규→조회만은 저장 아님(헛수고 오인 방지)', () => {
    expect(hasRealSave({ saved: 0, steps: ['신규', '조회'] })).toBe(false);
    expect(hasRealSave({ saved: 0, steps: ['신규', '조회', '신규', '조회'] })).toBe(false);
  });
  test('저장 단계나 saved>0 은 저장', () => {
    expect(hasRealSave({ saved: 0, steps: ['신규', '저장'] })).toBe(true);
    expect(hasRealSave({ saved: 1, steps: [] })).toBe(true);
  });
});

describe('erp-change-link isWarehouseEditScreen', () => {
  const { isWarehouseEditScreen } = require('../../src/erp-change-link');
  test('입고 관리 화면은 수정 이력이 원천에 없어 미대조 처리, 업로드 화면은 아님', () => {
    expect(isWarehouseEditScreen('입고 관리')).toBe(true);
    expect(isWarehouseEditScreen('입고 목록 업로드')).toBe(false);
    expect(isWarehouseEditScreen(undefined)).toBe(false);
  });
});

describe('erp-change-link isEstimateEditScreen', () => {
  const { isEstimateEditScreen } = require('../../src/erp-change-link');
  test('견적서 관리 저장은 Estimate 에 작성자 컬럼이 없어 미대조 처리, 견적서 출력은 아님', () => {
    expect(isEstimateEditScreen('견적서 관리')).toBe(true);
    expect(isEstimateEditScreen('견적서 출력')).toBe(false);
    expect(isEstimateEditScreen(undefined)).toBe(false);
  });
});

describe('erp-change-link isDistributeScreen', () => {
  const { isDistributeScreen } = require('../../src/erp-change-link');
  test('출고 분배 저장은 작성자 컬럼이 없어 미대조 처리, 다른 화면은 아님', () => {
    expect(isDistributeScreen('출고 분배')).toBe(true);
    expect(isDistributeScreen('출고 분배 내역 조회')).toBe(false);
    expect(isDistributeScreen(undefined)).toBe(false);
  });
});

describe('erp-change-link isStockAdjust', () => {
  const { isStockAdjust } = require('../../src/erp-change-link');
  test('재고 조정 등록 화면 또는 조정등록 단계는 이력이 없어 미대조 처리, 다른 화면은 아님', () => {
    expect(isStockAdjust({ screen: '재고 조정 등록', steps: ['저장'] })).toBe(true);
    expect(isStockAdjust({ screen: '신규 주문 등록', steps: ['새로고침', '조정등록', '저장'] })).toBe(true);
    expect(isStockAdjust({ screen: '신규 주문 등록', steps: ['저장'] })).toBe(false);
    expect(isStockAdjust(undefined)).toBe(false);
  });
});

describe('erp-change-link isExcelFileSave', () => {
  const { isExcelFileSave } = require('../../src/erp-change-link');
  test('화면 이름 빈 엑셀 파일 저장만 해당', () => {
    expect(isExcelFileSave({ uia: { screen: '' }, ctx: '49-1 중국 원가자료.xlsx | 49-1 해상 HUB' })).toBe(true);
    expect(isExcelFileSave({ uia: { screen: '' }, ctx: '49-1 중국 원가자료 - Excel' })).toBe(true);
  });
  test('전산 화면 이름이 있거나 엑셀 창이 아니면 대조 대상 유지', () => {
    expect(isExcelFileSave({ uia: { screen: '확정' }, ctx: 'a.xlsx' })).toBe(false);
    expect(isExcelFileSave({ uia: { screen: '' }, ctx: '화훼 관리 프로그램 v1.0.15' })).toBe(false);
    expect(isExcelFileSave({ uia: {} })).toBe(false);
  });
});

describe('erp-change-link isConfirmScreen', () => {
  const { isConfirmScreen } = require('../../src/erp-change-link');
  test('확정·확정 취소·종료는 대조 원천에 이력이 없어 not_covered 대상', () => {
    for (const s of ['확정', '확정 취소', '확정취소', '종료']) expect(isConfirmScreen(s)).toBe(true);
  });
  test('다른 화면은 제외', () => {
    for (const s of ['신규 주문 등록', '출고 분배', '', null]) expect(isConfirmScreen(s)).toBe(false);
  });
});

describe('erp-change-link isNoLogScreen 사용자 화면', () => {
  const { isNoLogScreen } = require('../../src/erp-change-link');
  test('사용자 관리·사용자 등록은 대조 원천 없음 → not_covered', () => {
    for (const s of ['사용자 관리', '사용자 등록']) expect(isNoLogScreen(s)).toBe(true);
  });
});
