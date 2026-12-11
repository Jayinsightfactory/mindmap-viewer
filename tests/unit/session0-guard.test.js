'use strict';
// 세션 0 / SYSTEM 실행 재발 방지 (DESKTOP-L0C2IOT 12-02~) — 판정 함수·유휴값 무효·감시기 분기 단위 시험
process.env.ORBIT_PRIVACY_NOIO = '1';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const sg = require('../../src/session-guard');

const H = 60 * 60 * 1000;
const MIN = 60 * 1000;

describe('session-guard: 세션 0 판정', () => {
  test('tasklist CSV 한 줄에서 세션 번호를 읽는다(한글 Windows·쉼표 든 메모리 열 포함)', () => {
    expect(sg.parseTasklistSession('"node.exe","1234","Services","0","50,000 K"')).toBe(0);
    expect(sg.parseTasklistSession('"node.exe","1234","Console","20","120,312 K"')).toBe(20);
    expect(sg.parseTasklistSession('"node.exe","1234","콘솔","1","9,000 K"')).toBe(1);
    expect(sg.parseTasklistSession('정보: 지정된 조건에 맞는 작업이 실행되고 있지 않습니다.')).toBeNull();
    expect(sg.parseTasklistSession('')).toBeNull();
  });

  test('SYSTEM 계정 판정 — 이름은 결과에 남기지 않는다', () => {
    expect(sg.isSystemAccount('SYSTEM')).toBe(true);
    expect(sg.isSystemAccount('NT AUTHORITY\\SYSTEM')).toBe(true);
    expect(sg.isSystemAccount('DESKTOP-L0C2IOT$')).toBe(true);
    expect(sg.isSystemAccount('kmh')).toBe(false);
    expect(sg.isSystemAccount('')).toBe(false);
    const rc = sg.classifyRunContext({ platform: 'win32', sessionId: 0, username: 'SYSTEM' });
    expect(JSON.stringify(rc)).not.toMatch(/SYSTEM"|username/);
  });

  test('세션 0 · SYSTEM · 사용자 세션 분류', () => {
    expect(sg.classifyRunContext({ platform: 'win32', sessionId: 0, username: 'SYSTEM' }))
      .toEqual({ sessionId: 0, isSystem: true, session0: true, inputCapable: false, reason: 'session0-system' });
    expect(sg.classifyRunContext({ platform: 'win32', sessionId: 0, username: 'staff' }).reason).toBe('session0');
    expect(sg.classifyRunContext({ platform: 'win32', sessionId: 3, username: 'SYSTEM' }).inputCapable).toBe(false);
    expect(sg.classifyRunContext({ platform: 'win32', sessionId: 20, username: 'staff' }))
      .toEqual({ sessionId: 20, isSystem: false, session0: false, inputCapable: true, reason: 'user-session' });
    expect(sg.classifyRunContext({ platform: 'win32', sessionId: null, username: 'staff' }).inputCapable).toBeNull();
    expect(sg.classifyRunContext({ platform: 'linux', sessionId: 0, username: 'root' }).session0).toBe(false);
  });
});

describe('session-guard: 유휴값 무효 판정', () => {
  test('부팅 경과와 같은 값(세션 0 신호)·24시간 초과는 무효', () => {
    const up28d = 28 * 24 * H;
    expect(sg.judgeIdleValue(up28d - 5000, up28d)).toEqual({ valid: false, reason: 'over-24h' });
    expect(sg.judgeIdleValue(5 * H, 5 * H + 30000)).toEqual({ valid: false, reason: 'equals-uptime' });
    expect(sg.judgeIdleValue(25 * H, 40 * 24 * H)).toEqual({ valid: false, reason: 'over-24h' });
  });
  test('정상 유휴·부팅 직후(30분 안)는 유효', () => {
    expect(sg.judgeIdleValue(10 * MIN, 5 * H).valid).toBe(true);
    expect(sg.judgeIdleValue(0, 28 * 24 * H).valid).toBe(true);
    expect(sg.judgeIdleValue(9 * MIN, 10 * MIN).valid).toBe(true); // 막 켜고 아직 손 안 댄 PC
  });
});

describe('screen-capture: 무효 유휴값이면 user-idle 로 건너뛰지 않는다', () => {
  const sc = require('../../src/screen-capture');
  const T = sc._fallbackTestHooks();
  let calls; let fg;
  beforeEach(() => {
    T.reset(); T.setRunning(true); calls = [];
    T.setCapture((t) => { calls.push(t); return 'fake.png'; });
    fg = { app: 'nenova', title: '출고관리' };
    sc.setForegroundProvider(() => fg);
    if (sc.isPaused()) sc.resume();
  });
  afterAll(() => { T.setRunning(false); T.setCapture(null); });

  test('유휴 = 부팅 경과(28일) → 무효 기록 + 75초 주기 캡처 계속', () => {
    const now = Date.now();
    T.setHookAt(now - 11 * MIN);
    const up = 28 * 24 * H;
    T.applyIdleSample(up - 1000, up);
    expect(T.getIdleInvalid()).toMatchObject({ reason: 'over-24h', rawIdleMs: up - 1000 });
    expect(T.tick(now)).toBe('fallback-appchange');
    expect(T.tick(now + 80000)).toBe('fallback-timer');       // 예전엔 'user-idle' 로 null
    expect(sc.getFallbackStatus().idleInvalid).toMatchObject({ reason: 'over-24h' });
    expect(sc.getFallbackStatus().idleMs).toBeNull();
  });

  test('정상 유휴값(10분)이면 기존대로 user-idle 로 건너뛴다', () => {
    const now = Date.now();
    T.setHookAt(now - 11 * MIN);
    T.applyIdleSample(0, 5 * H);
    expect(T.tick(now)).toBe('fallback-appchange');
    T.applyIdleSample(10 * MIN, 5 * H);
    expect(T.getIdleInvalid()).toBeNull();
    expect(T.tick(now + 5 * MIN)).toBeNull();
    expect(sc.getFallbackStatus().last).toBe('user-idle');
  });
});

describe('guardian-watchdog.ps1: 세션 0 분기', () => {
  const ps1Path = path.join(__dirname, '..', '..', 'setup', 'guardian-watchdog.ps1');
  const src = fs.readFileSync(ps1Path);
  const text = src.toString('utf8');

  test('UTF-8 BOM 유지', () => {
    expect(src.slice(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(true);
  });

  test('task-only 경로(감시기 SYSTEM + 로그인 사용자)에는 Start-Process 가 없다', () => {
    const fn = text.slice(text.indexOf('function Guardian-EnsureStartDaemon'), text.indexOf('function Guardian-RestartWorker'));
    const afterTaskOnly = fn.slice(fn.indexOf("if ($plan.Action -eq 'task-only')"));
    const taskOnlyBlock = afterTaskOnly.slice(0, afterTaskOnly.indexOf('return $false'));
    expect(taskOnlyBlock).not.toMatch(/Start-Process/);
    expect(fn).not.toMatch(/Stop-Process -Name|taskkill/i); // 광역 종료 금지(PID 로만)
  });

  const runPs = process.platform === 'win32' ? test : test.skip;
  runPs('Get-GuardianStartPlan 판정표 (PowerShell 5.1 실행)', () => {
    const m = text.match(/# >>> guardian-start-plan[\s\S]*?# <<< guardian-start-plan/);
    expect(m).not.toBeNull();
    const cases = [
      // [이름, 감시기세션0, 로그인, 반복기세션들, 워커세션들, 기대 Action, 기대 StopSession0]
      ['L0C2IOT: SYSTEM 감시기 + 로그인 + 세션0 사본', true, true, [0, 0], [0], 'task-only', true],
      ['정상 PC: 사용자 세션 반복기', true, true, [1], [1], 'none', false],
      ['사용자 반복기 + 세션0 워커 혼재', true, true, [1], [0, 1], 'none', true],
      ['로그인 전 부팅: 반복기 없음 -> 세션 0 으로 띄우지 않고 기다림(12-11)', true, false, [], [], 'wait', false],
      ['로그인 전 부팅: 세션0 사본 유지', true, false, [0], [0], 'none', false],
      ['SYSTEM 감시기 + 로그인 + 아무것도 없음', true, true, [], [], 'task-only', false],
      ['사용자 세션 감시기 + 없음', false, true, [], [], 'task-then-spawn', false],
      ['사용자 세션 감시기는 세션0 사본을 못 내림', false, true, [0], [0], 'none', false],
    ];
    const arr = (a) => (a.length ? '@(' + a.join(',') + ')' : '@()');
    const body = cases.map(c =>
      `$r = Get-GuardianStartPlan -GuardianIsSession0 $${c[1]} -UserLoggedOn $${c[2]} -LoopSessions ${arr(c[3])} -WorkerSessions ${arr(c[4])}; "$($r.Action)|$($r.StopSession0)"`
    ).join('\n');
    const tmp = path.join(os.tmpdir(), `orbit-plan-test-${process.pid}.ps1`);
    fs.writeFileSync(tmp, '﻿' + m[0] + '\n' + body + '\n', 'utf8');
    try {
      const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmp], { windowsHide: true, timeout: 60000 })
        .toString().trim().split(/\r?\n/).map(s => s.trim());
      expect(out).toEqual(cases.map(c => `${c[5]}|${c[6] ? 'True' : 'False'}`));
    } finally { try { fs.unlinkSync(tmp); } catch {} }
  }, 90000);
});
