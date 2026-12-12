'use strict';
/**
 * worker-alive.js — 수집 프로그램 "살아 있음" 신호 파일 (2026-12-11)
 *
 * 배경: 직원 권한에서는 SYSTEM(세션 0) node 의 명령줄이 비어 보여, start-daemon·감시기·설치의
 *   "personal-agent 가 떠 있나" 검사 세 곳이 세션 0 사본을 없는 것으로 봤다(12-11 아침 DESKTOP-L0C2IOT).
 *   그 결과 직원 세션 반복기가 공용 로그 잠금으로 0초 실패를 26분 반복 → 감시기 dead 15번 → 자가 재설치.
 * 해결: 워커가 ~/.orbit/worker-alive.json 에 { pid, ts } 를 20초마다 쓴다. PowerShell 쪽 공용 함수
 *   Get-OrbitWorkerState 가 이 파일 + Get-Process(세션 번호는 권한과 무관하게 보임)로 판정한다.
 * 사용자 이름·화면 내용은 넣지 않는다(pid, 시각, 세션 번호만).
 */
const fs = require('fs');

const ALIVE_WRITE_EVERY_MS = 20 * 1000;
const ALIVE_FRESH_SEC = 90; // PowerShell Get-OrbitWorkerVerdict 의 FreshSec 기본값과 같아야 한다

function aliveRecord({ pid, sessionId, startedAt, now } = {}) {
  return {
    v: 1,
    pid: Number.isInteger(pid) ? pid : null,
    ts: Number.isFinite(now) ? now : Date.now(),
    sessionId: Number.isInteger(sessionId) ? sessionId : null,
    startedAt: Number.isFinite(startedAt) ? startedAt : null,
  };
}

/** 임시 파일에 쓰고 바꿔치기(읽는 쪽이 반쯤 쓴 JSON 을 보지 않게). 실패하면 바로 쓰기. 예외를 던지지 않는다. */
function writeAliveFile(file, rec, now = Date.now()) {
  const body = JSON.stringify(aliveRecord({ ...rec, now }));
  const tmp = file + '.tmp';
  try {
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, file);
    return true;
  } catch {
    try { fs.writeFileSync(file, body); return true; } catch { return false; }
  }
}

module.exports = { aliveRecord, writeAliveFile, ALIVE_WRITE_EVERY_MS, ALIVE_FRESH_SEC };
