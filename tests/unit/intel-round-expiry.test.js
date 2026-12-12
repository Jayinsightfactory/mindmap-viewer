'use strict';
/**
 * 차수 만료 판정 시험 (2026-12-04)
 *
 * 지켜야 하는 것:
 *   1) «46-2 콜카장수국»·«44-1» 같은 차수 문자열에서 앞자리 주차를 읽는다 — `\d` 정규식.
 *   2) 지금 주차보다 2주 이상 지난 미해결 차수는 만료다(44~47차 옛 이슈가 미해결로 남지 않게).
 *   3) 10주 넘게 앞선 차수는 오기로 보고 만료로 둔다.
 *   4) 차수가 아닌 문자열('', '기타', undefined)은 만료로 만들지 않는다(오탐 금지).
 *   5) 해결 여부는 부르는 쪽에서 본다 — 이 함수는 «차수»만 판정한다.
 *
 * 배경: server.js 가 `/^(d{1,2})-/` 로 백슬래시를 빠뜨려 44~47차 옛 이슈가 만료되지 않았다.
 */
const {
  isoWeekKst,
  weekOfSeq,
  isExpiredRound,
} = require('../../src/intel-round-expiry');

describe('차수에서 주차 읽기', () => {
  test('«46-2 콜카장수국» → 46', () => {
    expect(weekOfSeq('46-2 콜카장수국')).toBe(46);
  });

  test('«44-1»·«44-1차» → 44 (옛 차수도 잡는다)', () => {
    expect(weekOfSeq('44-1')).toBe(44);
    expect(weekOfSeq('44-1차')).toBe(44);
  });

  test('숫자가 아닌 차수는 null', () => {
    expect(weekOfSeq('')).toBeNull();
    expect(weekOfSeq('기타')).toBeNull();
    expect(weekOfSeq(undefined)).toBeNull();
    expect(weekOfSeq('0-1')).toBeNull();
    expect(weekOfSeq('54-1')).toBeNull();
  });
});

describe('만료 판정', () => {
  test('2주 지난 미해결은 만료', () => {
    expect(isExpiredRound('44-1', 49)).toBe(true);
    expect(isExpiredRound('47-2', 49)).toBe(true);
  });

  test('지난주·이번 주 차수는 만료가 아니다', () => {
    expect(isExpiredRound('48-1', 49)).toBe(false);
    expect(isExpiredRound('49-2', 49)).toBe(false);
    expect(isExpiredRound('50-1', 49)).toBe(false);
  });

  test('10주 넘게 앞선 차수는 오기로 보고 만료', () => {
    expect(isExpiredRound('50-1', 30)).toBe(true);
    expect(isExpiredRound('40-1', 30)).toBe(false);
  });

  test('훨씬 지난 차수도 만료', () => {
    expect(isExpiredRound('10-1', 49)).toBe(true);
  });

  test('차수가 없으면 만료가 아니다', () => {
    expect(isExpiredRound('', 49)).toBe(false);
    expect(isExpiredRound('기타', 49)).toBe(false);
  });
});

describe('KST ISO 주차', () => {
  test('2026-12-04 는 49주차', () => {
    expect(isoWeekKst(Date.parse('2026-12-04T03:00:00.000Z'))).toBe(49);
  });

  test('월요일 00:00 KST 와 일요일 23:59 KST 는 같은 주차', () => {
    expect(isoWeekKst(Date.parse('2026-11-29T15:00:00.000Z'))).toBe(isoWeekKst(Date.parse('2026-12-05T14:59:00.000Z')));
  });
});
