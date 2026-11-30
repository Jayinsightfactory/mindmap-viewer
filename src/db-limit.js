'use strict';
/**
 * src/db-limit.js — DB 용량 '기준값(한도)'을 한 곳에서 정한다.
 *
 * 왜 필요한가 (2026-11-30 실측):
 *   - 코드에 `const limitMB = 1024; // Railway 1GB` 가 박혀 있었다. Railway 1GB 시절의 가정값이다.
 *   - 실제 볼륨은 7,464MB를 쓰고 있고 서비스는 정상 동작한다(강제 한도가 아니다).
 *     Railway 공식 한도는 Free·Trial 0.5GB · Hobby 5GB · Pro 50GB 이므로,
 *     7.4GB를 쓰는 이 프로젝트의 볼륨은 적어도 Pro(50GB)다.
 *   - 그 결과 /api/data/health 는 "729%"를 표시했고, 6시간마다 도는 자동 아카이브는
 *     항상 75% 초과로 판단해 계속 삭제했다. events 테이블에 남은 빈 공간 약 2.9GB가 그 흔적이다.
 *
 * 규칙:
 *   - 기준값은 환경변수 DB_LIMIT_MB 로 정한다(이전 이름 PG_SIZE_LIMIT_MB 도 인정).
 *   - 아무것도 없으면 Pro 50GB(51,200MB)를 쓴다. 이 값은 "측정된 사실"이 아니라
 *     "지금 쓰는 7.4GB > Hobby 5GB" 라는 관측에서 나온 추정이므로, 응답에 출처(limitSource)를 남긴다.
 *   - 대시보드에서 실제 볼륨을 확인하면 환경변수만 바꾸면 된다(코드 수정 불필요).
 */

const DEFAULT_LIMIT_MB = 51200; // Railway Pro 50GB

function parseLimit(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const n = parseInt(String(raw).trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function getDbLimit(env = process.env) {
  const fromDb = parseLimit(env.DB_LIMIT_MB);
  if (fromDb) return { limitMB: fromDb, source: 'DB_LIMIT_MB' };
  const fromPg = parseLimit(env.PG_SIZE_LIMIT_MB);
  if (fromPg) return { limitMB: fromPg, source: 'PG_SIZE_LIMIT_MB' };
  return { limitMB: DEFAULT_LIMIT_MB, source: 'default:railway-pro-50gb' };
}

/** 크기 비율(0~)과 상태를 만든다. 한도가 0 이하이면 비율은 null. */
function usageOf(sizeMB, limitMB) {
  if (!Number.isFinite(limitMB) || limitMB <= 0) return { usagePct: null, usage: null };
  const usage = sizeMB / limitMB;
  return { usage, usagePct: Math.round(usage * 100) };
}

module.exports = { getDbLimit, usageOf, DEFAULT_LIMIT_MB };
