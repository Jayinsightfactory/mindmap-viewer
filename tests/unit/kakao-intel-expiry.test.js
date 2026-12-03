'use strict';

const { WEEK_PATTERN, parseWeek, currentIsoWeek, isExpiredWeek, markExpired } = require('../../src/kakao-intel-expiry');

describe('kakao-intel-expiry — 카톡 인텔 차수 만료 판정', () => {
  test('정규식이 숫자 주차를 읽는다 (d → \\d 오타 회귀 방지)', () => {
    // 고치기 전 정규식 /^(d{1,2})-/ 은 숫자 대신 문자 "d"를 찾아 어떤 차수도 읽지 못했다.
    expect(WEEK_PATTERN.source).toBe('^(\\d{1,2})-');
    expect('46-2').toMatch(WEEK_PATTERN);
    expect('4-1').toMatch(WEEK_PATTERN);
  });

  test('seq 에서 주차를 뽑는다', () => {
    expect(parseWeek('45-1')).toBe(45);
    expect(parseWeek('46-2')).toBe(46);
    expect(parseWeek('47-3')).toBe(47);
    expect(parseWeek('4-1')).toBe(4);
  });

  test('주차가 없거나 형식이 다르면 null', () => {
    for (const v of ['', '-', null, undefined, '45', '4주차', 'abc-1', '123-1']) {
      expect(parseWeek(v)).toBeNull();
    }
  });

  test('두 주 이상 지난 차수만 만료 — 경계값', () => {
    expect(isExpiredWeek(45, 47)).toBe(true);   // 2주 지남 → 만료
    expect(isExpiredWeek(46, 47)).toBe(false);  // 1주 지남 → 유지
    expect(isExpiredWeek(47, 47)).toBe(false);  // 이번 주 → 유지
    expect(isExpiredWeek(48, 47)).toBe(false);  // 다음 주 → 유지
    expect(isExpiredWeek(57, 47)).toBe(false);  // 10주 앞 → 유지
    expect(isExpiredWeek(58, 47)).toBe(true);   // 11주 앞(오입력) → 만료
    expect(isExpiredWeek(null, 47)).toBe(false);
  });

  test('markExpired — 지난 차수만 만료, 해결된 건·차수 없는 건은 그대로', () => {
    const issues = [
      { id: 'a', seq: '44-1', resolved: false }, // 5주 지남 → 만료
      { id: 'b', seq: '44-1', resolved: true },  // 해결됨 → 유지
      { id: 'c', seq: '47-2', resolved: false }, // 2주 지남 → 만료
      { id: 'd', seq: '48-1', resolved: false }, // 1주 지남 → 유지
      { id: 'e', seq: '-', resolved: false },    // 차수 없음 → 유지
    ];
    // 2026-12-03 09:00 KST → ISO 49주차
    markExpired(issues, Date.UTC(2026, 11, 3, 0, 0, 0));
    expect(issues.map((x) => x.expired)).toEqual([true, false, true, false, false]);
  });

  test('currentIsoWeek 은 KST 기준 ISO 주차', () => {
    expect(currentIsoWeek(Date.UTC(2026, 11, 3, 0, 0, 0))).toBe(49); // 2026-12-03(목)
    expect(currentIsoWeek(Date.UTC(2026, 0, 5, 0, 0, 0))).toBe(2);   // 2026-01-05(월)
  });
});
