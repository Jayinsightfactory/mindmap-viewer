'use strict';

// 차수 만료 판정 — 카톡 인텔의 «차수 지난 미해결»을 만료(사실상 종결)로 분리한다.
//
// 규칙(2026-11-02 사장님 지시, server.js 안에 있던 것을 그대로 옮김)
//   차수 대번호 ≈ ISO 주차. 지금 주차보다 2주 이상 지난 미해결은 «만료»로 본다.
//   반대로 10주 넘게 앞선 차수는 오기(誤記)로 보고 만료로 둔다.
//
// 2026-12-04 고침
//   server.js 에서 쓰던 정규식이 `/^(d{1,2})-/` 로 백슬래시가 빠져 있었다(`\d` 여야 한다).
//   그래서 «44-1»·«46-2a» 같은 차수 문자열이 하나도 잡히지 않아, 44~47차 옛 이슈가
//   만료되지 않고 미해결 목록에 그대로 남았다(미해결 건수 부풀림).
//   정규식을 여기 한 곳에 두고 시험으로 고정한다.

const SEQ_WEEK_RE = /^(\d{1,2})-/;
const DAY_MS = 86400000;

// 지금 시각(ms) 기준 KST ISO 주차.
function isoWeekKst(ms) {
  const now = Number.isFinite(Number(ms)) ? Number(ms) : Date.now();
  const kst = new Date(now + 9 * 3600e3);
  const jan4 = new Date(Date.UTC(kst.getUTCFullYear(), 0, 4));
  return Math.ceil((((kst - jan4) / DAY_MS) + ((jan4.getUTCDay() + 6) % 7) + 1) / 7);
}

// «46-2 콜카장수국»·«44-1» → 46 / 44. 차수가 아니면 null.
function weekOfSeq(seq) {
  const m = SEQ_WEEK_RE.exec(String(seq == null ? '' : seq).trim());
  if (!m) return null;
  const wk = Number(m[1]);
  return Number.isFinite(wk) && wk >= 1 && wk <= 53 ? wk : null;
}

// 그 차수가 지금 주차 기준으로 만료인가. (해결 여부는 부르는 쪽에서 본다)
function isExpiredRound(seq, curWeek) {
  const wk = weekOfSeq(seq);
  const cur = Number(curWeek);
  if (wk == null || !Number.isFinite(cur)) return false;
  return wk > cur + 10 || cur - wk >= 2;
}

module.exports = { SEQ_WEEK_RE, isoWeekKst, weekOfSeq, isExpiredRound };
