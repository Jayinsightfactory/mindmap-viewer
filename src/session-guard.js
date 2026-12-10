'use strict';
/**
 * session-guard.js — 수집 프로그램이 직원 화면 세션에서 도는지 판정 (2026-12-10)
 *
 * 배경: DESKTOP-L0C2IOT 에서 personal-agent 가 Windows 세션 0 / SYSTEM 계정으로 돌아
 *   키보드 0건 · 캡처 빈 화면(3KB) · 유휴시간 = 부팅 후 경과(약 28일) 로 12-02 부터 비어 있었다.
 *   세션 0 에서는 키보드 후크·화면 캡처·GetLastInputInfo 가 모두 직원 화면을 보지 못한다.
 *
 * 이 파일은 순수 판정 함수만 둔다(부작용 없음, 단위 시험 대상).
 *   - parseTasklistSession : `tasklist /FI "PID eq n" /FO CSV /NH` 한 줄 → 세션 번호
 *   - classifyRunContext   : 세션 번호 + 실행 계정 → { sessionId, isSystem, session0, inputCapable, reason }
 *   - judgeIdleValue       : GetLastInputInfo 유휴값이 믿을 만한지(부팅 경과와 같거나 24시간 초과면 무효)
 * 사용자 이름은 결과에 넣지 않는다(SYSTEM 여부 불리언만).
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const IDLE_UPTIME_SLACK_MS = 2 * 60 * 1000;     // 유휴 ≥ 부팅경과 - 2분 이면 "입력 기록 없음" 신호
const IDLE_UPTIME_MIN_MS = 30 * 60 * 1000;      // 부팅 30분 안쪽은 정말 손 안 댄 PC 일 수 있어 그 규칙을 적용하지 않음

/** tasklist CSV 한 줄("node.exe","1234","Services","0","50,000 K") → 세션 번호(정수) 또는 null */
function parseTasklistSession(line) {
  const s = String(line || '').trim();
  if (!s || !s.startsWith('"')) return null;
  const cols = s.split('","').map(c => c.replace(/^"|"$/g, ''));
  if (cols.length < 4) return null;
  const n = parseInt(cols[3], 10);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/** 실행 계정이 SYSTEM(LocalSystem) 인지 — 이름 자체는 밖으로 내보내지 않는다 */
function isSystemAccount(username) {
  const u = String(username || '').trim();
  if (!u) return false;
  if (/^(nt authority\\)?system$/i.test(u)) return true;
  return /\$$/.test(u); // 컴퓨터 계정(DESKTOP-XXXX$) = 서비스가 SYSTEM 으로 돌 때 보이는 이름
}

/**
 * @param {{platform?:string, sessionId?:number|null, username?:string}} ctx
 * @returns {{sessionId:number|null, isSystem:boolean, session0:boolean, inputCapable:boolean|null, reason:string}}
 */
function classifyRunContext(ctx = {}) {
  const platform = ctx.platform || process.platform;
  const sessionId = Number.isInteger(ctx.sessionId) ? ctx.sessionId : null;
  const isSystem = isSystemAccount(ctx.username);
  if (platform !== 'win32') return { sessionId, isSystem, session0: false, inputCapable: null, reason: 'not-windows' };
  const session0 = sessionId === 0;
  if (session0 && isSystem) return { sessionId, isSystem, session0, inputCapable: false, reason: 'session0-system' };
  if (session0) return { sessionId, isSystem, session0, inputCapable: false, reason: 'session0' };
  if (isSystem) return { sessionId, isSystem, session0, inputCapable: false, reason: 'system-account' };
  if (sessionId == null) return { sessionId, isSystem, session0, inputCapable: null, reason: 'session-unknown' };
  return { sessionId, isSystem, session0, inputCapable: true, reason: 'user-session' };
}

/**
 * GetLastInputInfo 유휴값 판정. 세션 0 에서는 마지막 입력 시각이 0 이라 `TickCount - 0` = 부팅 경과가 나온다.
 * @param {number|null} idleMs
 * @param {number} uptimeMs os.uptime()*1000
 * @returns {{valid:boolean, reason:string|null}}
 */
function judgeIdleValue(idleMs, uptimeMs) {
  if (idleMs == null || !Number.isFinite(idleMs)) return { valid: false, reason: 'missing' };
  if (idleMs > DAY_MS) return { valid: false, reason: 'over-24h' };
  const up = Number(uptimeMs);
  if (Number.isFinite(up) && up >= IDLE_UPTIME_MIN_MS && idleMs >= up - IDLE_UPTIME_SLACK_MS) {
    return { valid: false, reason: 'equals-uptime' };
  }
  return { valid: true, reason: null };
}

module.exports = {
  parseTasklistSession,
  isSystemAccount,
  classifyRunContext,
  judgeIdleValue,
  DAY_MS,
  IDLE_UPTIME_SLACK_MS,
  IDLE_UPTIME_MIN_MS,
};
