'use strict';

// [2026-12-03] 카톡 인텔 차수(주차) 만료 판정.
//
// 왜 이 파일이 있나
//   GET /api/admin/kakao-intel 안에서 seq("46-2" 같은 차수·대번호)에서 주차를 뽑아
//   "지난 차수" 이슈를 만료(expired)로 분리하던 코드가 server.js 안에만 있었다.
//   그런데 정규식이 /^(d{1,2})-/ 로 백슬래시가 빠져 있어 숫자 주차를 한 건도 읽지 못했고,
//   그 결과 만료가 항상 0건이 되어 45~47주차처럼 이미 지난 차수 이슈가 미해결로 계속 쌓였다.
//   판정 규칙을 여기로 옮겨 단위 테스트로 고정한다(규칙 자체는 기존과 같다).

// 차수 표기 "주차-대번호"에서 주차만 뽑는다. 예: "46-2" → 46
const WEEK_PATTERN = /^(\d{1,2})-/;

function parseWeek(seq) {
  const m = WEEK_PATTERN.exec(String(seq == null ? '' : seq));
  return m ? Number(m[1]) : null;
}

// 한국시간(KST) 기준 ISO 주차(1~53)
function currentIsoWeek(nowMs) {
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();
  const kst = new Date(t + 9 * 3600e3);
  const jan4 = new Date(Date.UTC(kst.getUTCFullYear(), 0, 4));
  return Math.ceil(((kst - jan4) / 864e5 + ((jan4.getUTCDay() + 6) % 7) + 1) / 7);
}

// 2주 이상 지난 차수이거나 10주 넘게 앞선 차수(오입력)면 만료로 본다.
function isExpiredWeek(wk, curWk) {
  return wk != null && (wk > curWk + 10 || curWk - wk >= 2);
}

// 이슈 목록에 만료 표시를 붙인다 — 해결(resolved)된 건은 건드리지 않는다.
function markExpired(issues, nowMs) {
  const curWk = currentIsoWeek(nowMs);
  for (const it of issues || []) {
    if (!it) continue;
    const wk = parseWeek(it.seq);
    it.expired = !it.resolved && isExpiredWeek(wk, curWk);
  }
  return issues;
}

module.exports = { WEEK_PATTERN, parseWeek, currentIsoWeek, isExpiredWeek, markExpired };
