// 2026-12-01 순서 분석: 직전 화면 맥락은 "캡처 시각" 기준(최신순 처리 때 뒤 화면이 직전 화면으로 들어가던 문제 방지)
const { _getPrevSummary, _notePrevSummary, _histByUser, _buildPrompt } = require('../../bin/vision-worker.js');
const T0 = Date.parse('2026-12-01T07:00:00Z');
beforeEach(() => _histByUser.clear());

test('나중 캡처를 먼저 분석해도, 앞선 캡처의 직전 화면에 들어가지 않는다', () => {
  _notePrevSummary('u', '나중 화면', '나중 일', T0 + 5 * 60000, { nextLikely: 'x' });
  expect(_getPrevSummary('u', T0)).toBeNull();
});

test('앞선 캡처 최대 3개를 오래된→최근 순으로, 15분 안만', () => {
  _notePrevSummary('u', 'A', 'a', T0 - 20 * 60000, {});
  _notePrevSummary('u', 'B', 'b', T0 - 10 * 60000, { workflow: { name: '입고 서류 대조', caseKey: '49-1' }, nextLikely: '패킹리스트 열기' });
  _notePrevSummary('u', 'C', 'c', T0 - 5 * 60000, {});
  _notePrevSummary('u', 'D', 'd', T0 - 1 * 60000, {});
  _notePrevSummary('u', 'E', 'e', T0 - 30000, {});
  const s = _getPrevSummary('u', T0);
  const lines = s.split('\n');
  expect(lines.length).toBe(3);
  expect(lines[0]).toContain('C / c');
  expect(lines[2]).toContain('E / e');
  expect(s).not.toContain('A / a');
});

test('업무·차수·다음 예상이 맥락에 실린다', () => {
  _notePrevSummary('u', 'B', 'b', T0 - 60000, { workflow: { name: '입고 서류 대조', caseKey: '49-1' }, nextLikely: '패킹리스트 열기' });
  const s = _getPrevSummary('u', T0);
  expect(s).toContain('[업무: 입고 서류 대조, 49-1]');
  expect(s).toContain('다음 예상: 패킹리스트 열기');
});

test('프롬프트에 [직전 화면들] 블록이 들어간다', () => {
  const p = _buildPrompt({ hostname: 'h', prevSummary: '16:10 화면 / 일' });
  expect(p).toContain('[직전 화면들]');
});
