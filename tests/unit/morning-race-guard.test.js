'use strict';
// 아침 경합 재발 방지 (DESKTOP-L0C2IOT 12-11 08:59) — 판정 함수·아침 순서 재현·코드 동기화 경로 재생성 시험
// 순서: 08:59:26 절전 해제 → 같은 초 SYSTEM 감시기 「로그인 사용자 없음」 → 세션 0 반복기 → 1초 뒤 직원 로그온
//   → 직원 세션 반복기가 세션 0 사본을 못 보고 공용 로그 잠금으로 0초 실패 반복 → 감시기 dead 15번 → 자가 재설치.
process.env.ORBIT_PRIVACY_NOIO = '1';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
const WD = read('setup/guardian-watchdog.ps1');
const SD = read('setup/guardian-start-daemon.ps1');
const INST = read('setup/install.ps1');
const block = (text, name) => {
  const m = text.match(new RegExp(`# >>> ${name}[\\s\\S]*?# <<< ${name}`));
  return m ? m[0] : null;
};

describe('공용 「살아 있나」 판정 블록', () => {
  test('start-daemon · watchdog · install.ps1 세 곳이 같은 블록을 쓴다(줄바꿈만 다를 수 있음)', () => {
    const a = block(SD, 'orbit-worker-alive');
    const b = block(WD, 'orbit-worker-alive');
    const c = block(INST, 'orbit-worker-alive');
    expect(a).not.toBeNull();
    expect(b).toBe(a);
    expect(c).toBe(a);
  });

  test('세 곳 모두 더 이상 명령줄 검사만으로 「죽음」을 정하지 않는다', () => {
    // start-daemon 루프 · 감시기 alive · install Test-DaemonAlive 가 공용 함수를 부른다
    const sdLoop = SD.slice(SD.indexOf('while ($true) {'));
    expect(sdLoop).toMatch(/\$wv = Get-OrbitWorkerState/);
    expect(sdLoop).not.toMatch(/\$alive = Get-WmiObject/);
    expect(WD.slice(WD.indexOf('# ── Worker alive check'))).toMatch(/\$wv = Get-OrbitWorkerState/);
    const tda = INST.slice(INST.indexOf('function Test-DaemonAlive'), INST.indexOf('function Test-StartDaemonLoopInMySession'));
    expect(tda).toMatch(/Get-OrbitWorkerState -OrbitDir \$OrbitDir/);
  });

  test('워커 신호 파일 신선도 기준이 JS·PowerShell 같다(90초)', () => {
    const wa = require('../../src/worker-alive');
    expect(block(SD, 'orbit-worker-alive')).toMatch(new RegExp(`\\[int\\]\\$FreshSec = ${wa.ALIVE_FRESH_SEC}\\b`));
    expect(wa.ALIVE_WRITE_EVERY_MS * 3).toBeLessThanOrEqual(wa.ALIVE_FRESH_SEC * 1000); // 두 번 놓쳐도 살아 있음
  });
});

describe('worker-alive.js (워커가 쓰는 신호 파일)', () => {
  const wa = require('../../src/worker-alive');
  test('pid·시각·세션만, 사용자 이름 없음', () => {
    const r = wa.aliveRecord({ pid: 4076, sessionId: 0, startedAt: 1, now: 1000, username: 'kmh' });
    expect(r).toEqual({ v: 1, pid: 4076, ts: 1000, sessionId: 0, startedAt: 1 });
    expect(wa.aliveRecord({ pid: 'x', sessionId: 'y' })).toMatchObject({ pid: null, sessionId: null });
  });
  test('파일 쓰기: 임시 파일 바꿔치기, JSON 그대로 읽힘, 임시 파일 안 남김', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-alive-'));
    try {
      const f = path.join(dir, 'worker-alive.json');
      expect(wa.writeAliveFile(f, { pid: 10, sessionId: 21 }, 5000)).toBe(true);
      expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toMatchObject({ pid: 10, ts: 5000, sessionId: 21 });
      expect(wa.writeAliveFile(f, { pid: 11 }, 6000)).toBe(true);
      expect(JSON.parse(fs.readFileSync(f, 'utf8')).pid).toBe(11);
      expect(fs.existsSync(f + '.tmp')).toBe(false);
      expect(wa.writeAliveFile(path.join(dir, 'no', 'such', 'x.json'), { pid: 1 })).toBe(false); // 예외 없이 false
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  test('personal-agent 가 시작 때 + 20초마다 쓴다', () => {
    const pa = read('daemon/personal-agent.js');
    const main = pa.slice(pa.indexOf('async function main()'));
    expect(main.slice(0, 400)).toMatch(/_writeAliveFile\(\);\s*\n\s*setInterval\(_writeAliveFile, 20 \* 1000\)/);
  });
});

describe('코드 동기화 경로에서도 감시기·반복기·루프 파일 재생성 (_syncGuardianScripts)', () => {
  const du = require('../../src/daemon-updater');
  const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
  test('내용이 다를 때만 BOM 으로 다시 쓰고, 없는 파일은 만들지 않는다(워커 시작 경로)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-gsync-'));
    try {
      // 12-11 아침 상태: 코드는 새것인데 ~/.orbit 의 감시기·루프는 옛 내용, start-daemon 은 없음
      fs.writeFileSync(path.join(dir, 'watchdog.ps1'), '# old watchdog\n');
      fs.writeFileSync(path.join(dir, 'watchdog-loop.ps1'), "while ($true) { Start-Sleep -Seconds 1800 }\n");
      const first = du._syncGuardianScripts(dir);
      expect(first.sort()).toEqual(['watchdog-loop.ps1', 'watchdog.ps1']);
      expect(fs.existsSync(path.join(dir, 'start-daemon.ps1'))).toBe(false);
      for (const f of first) {
        const b = fs.readFileSync(path.join(dir, f));
        expect(b.slice(0, 3).equals(BOM)).toBe(true);
        expect(b.slice(3, 6).equals(BOM)).toBe(false);
      }
      const loop = fs.readFileSync(path.join(dir, 'watchdog-loop.ps1'), 'utf8');
      expect(loop).toMatch(/Start-Sleep -Seconds 120/);
      expect(loop).not.toMatch(/1800\s*$/m);
      const mtime = fs.statSync(path.join(dir, 'watchdog.ps1')).mtimeMs;
      expect(du._syncGuardianScripts(dir)).toEqual([]); // 두 번째는 그대로(루프 재시작 연쇄 없음)
      expect(fs.statSync(path.join(dir, 'watchdog.ps1')).mtimeMs).toBe(mtime);
      expect(du._syncGuardianScripts(dir, { onlyExisting: false }).sort()).toEqual(['start-daemon.ps1']);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  test('워커 시작(start) 에서 부르고, _postUpdate 도 같은 함수를 쓴다', () => {
    const src = read('src/daemon-updater.js');
    const start = src.slice(src.indexOf('function start()'), src.indexOf('function stop()'));
    expect(start.indexOf('_syncGuardianScripts()')).toBeGreaterThan(0);
    expect(start.indexOf('_syncGuardianScripts()')).toBeLessThan(start.indexOf('_repairStartDaemonPs1();'));
    const post = src.slice(src.indexOf('function _postUpdate('), src.indexOf('function _isGuardianDelegated'));
    expect(post).toMatch(/_syncGuardianScripts\(path\.join\(os\.homedir\(\), '\.orbit'\), \{ onlyExisting: false \}\)/);
  });
});

describe('정적 점검: 세션 0 으로 띄우는 길이 없다', () => {
  test('감시기: spawn 분기 삭제, 세션 0 감시기는 Start-Process 전에 return', () => {
    const fn = WD.slice(WD.indexOf('function Guardian-EnsureStartDaemon'), WD.indexOf('function Guardian-RestartWorker'))
      .split('\n').map(l => l.replace(/#.*$/, '')).join('\n'); // 주석 제외
    expect(fn).not.toMatch(/'spawn'/);
    expect(fn).not.toMatch(/session0 until logon/);
    const sp = fn.indexOf('Start-Process');
    expect(sp).toBeGreaterThan(0);
    expect(fn.lastIndexOf('if ($guardS0) { return $false }', sp)).toBeGreaterThan(0);
    expect((fn.match(/Start-Process/g) || []).length).toBe(1);
  });
  test('설치: 세션 0 이면 반복기를 띄우지 않고, 직접 시작은 이 세션에 반복기가 없을 때만', () => {
    const s8 = INST.slice(INST.indexOf('[8/9]'), INST.indexOf('[9/9]'));
    expect(s8).toMatch(/if \(\$installSession -eq 0\)/);
    const direct = s8.indexOf('personal-agent.js`""');
    expect(direct).toBeGreaterThan(0);
    expect(s8.lastIndexOf('elseif (-not (Test-StartDaemonLoopInMySession))', direct)).toBeGreaterThan(0);
    expect(s8.lastIndexOf('schtasks /run /tn OrbitDaemon', direct)).toBeGreaterThan(0);
    expect(s8).toMatch(/if \(\(-not \$daemonOk\) -and \(\$installSession -ne 0\)\)/);
  });
  test('반복기: 워커 로그 잠금이면 PID 별 파일, 실패 문구는 daemon.log·crash-moment 에', () => {
    const loop = SD.slice(SD.indexOf('while ($true) {'));
    expect(loop).toMatch(/Out-File -Append -Encoding utf8 -FilePath \$logPick\.Path -ErrorAction Stop/);
    expect(loop).not.toMatch(/-FilePath \$stderrLog\s*\n\s*\$exitCode/);
    expect(loop).toMatch(/worker launch-fail: \$why/);
    expect(loop).toMatch(/\[cause\] code=launch-fail/);
    // launch-fail 은 급사 집계(서킷브레이커·롤백) 앞에서 continue
    expect(loop.indexOf("if ($exitClass -eq 'launch-fail')")).toBeLessThan(loop.indexOf('if ($ranSec -lt $FAST_EXIT_SEC)'));
  });
  test('clean-install 이 서비스 루프 파일을 1800초로 덮어쓰지 않는다', () => {
    const ci = read('setup/clean-install.ps1');
    expect(ci).not.toMatch(/Start-Sleep -Seconds 1800/);
    expect(ci).toMatch(/Write-GuardianScript 'guardian-watchdog-loop\.ps1' \$wdLoopPath/);
    expect(INST).toMatch(/Write-GuardianScript 'guardian-watchdog-loop\.ps1' \$wdLoopPath/);
  });
});

// ── PowerShell 5.1 실행 시험 (Windows 전용) ─────────────────────────────────
const winOnly = process.platform === 'win32' ? describe : describe.skip;
winOnly('PowerShell 5.1: 순수 판정 함수 + 12-11 아침 순서 재현', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-morning-'));
  afterAll(() => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} });
  const runPs = (body, args = []) => {
    const f = path.join(tmpDir, `t-${Math.random().toString(36).slice(2)}.ps1`);
    const src = [block(WD, 'orbit-worker-alive'), block(WD, 'guardian-start-plan'), block(SD, 'start-daemon-exit-class'), body].join('\n');
    fs.writeFileSync(f, '﻿' + src, 'utf8');
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', f, ...args], { windowsHide: true, timeout: 60000 })
      .toString().trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  };

  test('Get-OrbitWorkerVerdict 판정표', () => {
    const cases = [
      // [이름, 명령줄세션들, hbPid, hbAge, hbPid세션, 내세션, 기대 Alive|Source|Session|OtherSession]
      ['SYSTEM 감시기: 명령줄 보임(세션 0)', '@(0)', 0, -1, -1, 0, 'True|cmdline|0|False'],
      ['직원 반복기: 세션 0 사본 명령줄 안 보임 + 신호 파일 10초', '@()', 4076, 10, 0, 21, 'True|heartbeat|0|True'],
      ['직원 반복기: 신호 파일 오래됨(200초)', '@()', 4076, 200, 0, 21, 'False|none|-1|False'],
      ['직원 반복기: 신호 PID 가 node 아님/없음', '@()', 4076, 10, -1, 21, 'False|none|-1|False'],
      ['신호 파일 없음', '@()', 0, -1, -1, 21, 'False|none|-1|False'],
      ['같은 세션 워커', '@(21)', 0, -1, -1, 21, 'True|cmdline|21|False'],
      ['두 세션 모두 보임 -> 내 세션 우선', '@(0,21)', 0, -1, -1, 21, 'True|cmdline|21|False'],
      ['시계 약간 앞섬(-30초)도 신선', '@()', 9, -30, 21, 21, 'True|heartbeat|21|False'],
    ];
    const body = cases.map(c => `$v = Get-OrbitWorkerVerdict -CmdlineSessions ${c[1]} -HbPid ${c[2]} -HbAgeSec ${c[3]} -HbPidSession ${c[4]} -MySession ${c[5]}; "$($v.Alive)|$($v.Source)|$($v.Session)|$($v.OtherSession)"`).join('\n');
    expect(runPs(body)).toEqual(cases.map(c => c[6]));
  }, 90000);

  test('Get-OrbitWorkerState: 실제 파일 + 실제 node 프로세스(명령줄에 personal-agent 없음 = 안 보이는 사본 흉내)', async () => {
    const orbit = path.join(tmpDir, 'orbit-state');
    fs.mkdirSync(orbit, { recursive: true });
    const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)'], { stdio: 'ignore', windowsHide: true });
    try {
      const wa = require('../../src/worker-alive');
      const f = path.join(orbit, 'worker-alive.json');
      // 이 PC 에서 실제 수집 프로그램이 돌 수 있어 명령줄 패턴은 절대 안 맞는 값으로 둔다(= 명령줄이 안 보이는 직원 권한 흉내)
      const q = `$v = Get-OrbitWorkerState -OrbitDir '${orbit}' -CmdlinePattern '*never-match-orbit-test*'; "$($v.Alive)|$($v.Source)|$($v.Pid)"`;
      wa.writeAliveFile(f, { pid: child.pid }); // 방금 씀
      expect(runPs(q)).toEqual([`True|heartbeat|${child.pid}`]);
      wa.writeAliveFile(f, { pid: child.pid }, Date.now() - 300000); // 5분 전
      expect(runPs(q)[0]).toMatch(/^False\|none\|/);
      wa.writeAliveFile(f, { pid: 4 }); // node 가 아닌 PID(System=4)
      expect(runPs(q)[0]).toMatch(/^False\|none\|/);
      fs.writeFileSync(f, '{"pid":'); // 반쯤 쓴 JSON → 예외 없이 「없음」
      expect(runPs(q)[0]).toMatch(/^False\|none\|/);
    } finally { child.kill(); }
  }, 120000);

  test('Get-GuardianStartPlan · Get-DeadCycleAction · Get-LoopReloadAction 판정표', () => {
    const plan = [
      // [감시기s0, 로그인, 반복기, 워커, 절전해제뒤, 로그온뒤, 기대]
      [true, false, '@()', '@()', 0, 999999, 'wait|False'],            // 08:59:26 같은 초 (예전: spawn)
      [true, false, '@()', '@()', 999999, 999999, 'wait|False'],       // 로그인 화면에 오래 있어도 세션 0 으로 안 띄움
      [true, true, '@()', '@()', 1, 0, 'wait|False'],                  // 로그온 직후: 로그온 작업에 먼저 기회
      [true, true, '@(0)', '@(0)', 60, 60, 'none|False'],              // 옛 세션 0 사본 + 로그온 60초: 아직 안 내림
      [true, true, '@(0)', '@(0)', 400, 400, 'task-only|True'],        // 유예 끝: 세션 0 내리고 작업으로
      [true, true, '@(0,21)', '@(0)', 400, 400, 'none|True'],          // 사용자 반복기 있음: 세션 0 만 내림
      [false, true, '@()', '@()', 1, 1, 'task-then-spawn|False'],      // 사용자 세션 감시기는 예전 그대로(같은 세션)
    ].map(c => [`$r = Get-GuardianStartPlan -GuardianIsSession0 $${c[0]} -UserLoggedOn $${c[1]} -LoopSessions ${c[2]} -WorkerSessions ${c[3]} -SinceWakeSec ${c[4]} -SinceLogonSec ${c[5]}; "$($r.Action)|$($r.StopSession0)"`, c[6]]);
    const dead = [
      ['-Alive $true -UserLoggedOn $true', 'reset'],
      ['-Alive $false -UserLoggedOn $false', 'hold'],
      ['-Alive $false -UserLoggedOn $true -SinceLogonSec 30', 'hold'],
      ['-Alive $false -UserLoggedOn $true -SinceWakeSec 100 -SinceLogonSec 999999', 'hold'],
      ['-Alive $false -UserLoggedOn $true -SinceWakeSec 400 -SinceLogonSec 400', 'count'],
    ].map(([a, e]) => [`Get-DeadCycleAction ${a}`, e]);
    const t0 = "([datetime]'2026-11-12T09:48:00')";
    const reload = [
      [`Get-LoopReloadAction -InLoop $true -ParentName 'nssm.exe' -LoopStart ${t0} -LoopFileWrite ([datetime]'2026-12-11T13:33:07')`, 'exit-for-nssm-restart'],
      [`Get-LoopReloadAction -InLoop $true -ParentName 'nssm.exe' -LoopStart ([datetime]'2026-12-11T13:40:00') -LoopFileWrite ([datetime]'2026-12-11T13:33:07')`, 'none'],
      [`Get-LoopReloadAction -InLoop $true -ParentName 'explorer.exe' -LoopStart ${t0} -LoopFileWrite ([datetime]'2026-12-11T13:33:07')`, 'none'],
      [`Get-LoopReloadAction -InLoop $false -ParentName 'nssm.exe' -LoopStart ${t0} -LoopFileWrite ([datetime]'2026-12-11T13:33:07')`, 'none'],
    ];
    const exitc = [
      ["Get-WorkerExitClass -LaunchError '파일은 다른 프로세스에서 사용 중' -ExitCode $null -RanSec 0", 'launch-fail'],
      ['Get-WorkerExitClass -ExitCode $null -RanSec 0', 'launch-fail'],       // 12-11 「ran 0s, code=」
      ['Get-WorkerExitClass -ExitCode 0 -RanSec 0', 'fast'],                   // 진짜 0초 종료(node 가 돌았음)
      ['Get-WorkerExitClass -ExitCode 1 -RanSec 3', 'fast'],
      ['Get-WorkerExitClass -ExitCode 0 -RanSec 17', 'normal'],
    ];
    const all = [...plan, ...dead, ...reload, ...exitc];
    expect(runPs(all.map(x => x[0]).join('\n'))).toEqual(all.map(x => x[1]));
  }, 90000);

  test('12-11 아침 순서 재현: 절전 해제 → 같은 초 SYSTEM 판정 → 1초 뒤 로그온 → 세션 0 사본 없음·급사 0·재설치 0', () => {
    // 2분 주기 감시기 2개(SYSTEM 서비스, 직원 세션 작업) + 직원 세션 반복기를 초 단위로 굴린다. 프로세스 상태는 표로 흉내 낸다.
    const sim = `
$GRACE = 300
$s0Loops = 0; $s0Workers = 0; $userLoop = $false; $userWorker = $false; $logonAt = -1
$events = New-Object System.Collections.ArrayList
$deadSys = 0; $deadUser = 0
for ($t = 0; $t -le 1800; $t++) {
  if ($t -eq 1) { $logonAt = 1; $userLoop = $true; [void]$events.Add("t=1 logon -> OrbitDaemon task -> user loop s21") }
  $logged = ($logonAt -ge 0)
  $sinceLogon = 999999; if ($logged) { $sinceLogon = $t - $logonAt }
  # 직원 세션 반복기(10초마다): 세션 0 워커는 명령줄로 안 보이고 신호 파일로만 보임
  if ($userLoop -and ($t % 10 -eq 1)) {
    $cmd = @(); if ($userWorker) { $cmd = @(21) }
    $hbPid = 0; $hbSess = -1; if ($s0Workers -gt 0) { $hbPid = 4076; $hbSess = 0 }
    $v = Get-OrbitWorkerVerdict -CmdlineSessions $cmd -HbPid $hbPid -HbAgeSec 10 -HbPidSession $hbSess -MySession 21
    if (-not $v.Alive) { $userWorker = $true; [void]$events.Add("t=$t user loop starts worker s21") }
  }
  # SYSTEM 감시 서비스(2분마다, t=0 이 절전 해제 같은 초)
  if ($t % 120 -eq 0) {
    $loops = @(); for ($i = 0; $i -lt $s0Loops; $i++) { $loops += 0 }; if ($userLoop) { $loops += 21 }
    $wks = @(); for ($i = 0; $i -lt $s0Workers; $i++) { $wks += 0 }; if ($userWorker) { $wks += 21 }
    $p = Get-GuardianStartPlan -GuardianIsSession0 $true -UserLoggedOn $logged -LoopSessions $loops -WorkerSessions $wks -SinceWakeSec $t -SinceLogonSec $sinceLogon
    if ($p.Action -eq 'spawn') { $s0Loops++; $s0Workers++ }
    if ($p.StopSession0) { $s0Loops = 0; $s0Workers = 0 }
    $alive = ($userWorker -or $s0Workers -gt 0)
    $d = Get-DeadCycleAction -Alive $alive -UserLoggedOn $logged -SinceWakeSec $t -SinceLogonSec $sinceLogon
    if ($d -eq 'count') { $deadSys++ } elseif ($d -eq 'reset') { $deadSys = 0 }
    [void]$events.Add("t=$t SYSTEM plan=$($p.Action) dead=$d")
  }
  # 직원 세션 감시 작업(로그온 때 + 2분마다)
  if ($logged -and (($t -eq $logonAt) -or (($t - $logonAt) % 120 -eq 0))) {
    $cmd = @(); if ($userWorker) { $cmd = @(21) }
    $hbPid = 0; $hbSess = -1; if ($s0Workers -gt 0) { $hbPid = 4076; $hbSess = 0 }
    $v = Get-OrbitWorkerVerdict -CmdlineSessions $cmd -HbPid $hbPid -HbAgeSec 10 -HbPidSession $hbSess -MySession 21
    $d = Get-DeadCycleAction -Alive $v.Alive -UserLoggedOn $true -SinceWakeSec $t -SinceLogonSec $sinceLogon
    if ($d -eq 'count') { $deadUser++ } elseif ($d -eq 'reset') { $deadUser = 0 }
  }
}
"session0Spawned=$s0Loops userWorker=$userWorker deadSys=$deadSys deadUser=$deadUser"
$events | Select-Object -First 4
`;
    const out = runPs(sim);
    expect(out[0]).toBe('session0Spawned=0 userWorker=True deadSys=0 deadUser=0');
    expect(out[1]).toBe('t=0 SYSTEM plan=wait dead=hold'); // 예전 코드: spawn → 세션 0 반복기
    expect(out[2]).toBe('t=1 logon -> OrbitDaemon task -> user loop s21');
    expect(out[3]).toBe('t=1 user loop starts worker s21');
  }, 90000);

  test('이 PR 이전에 이미 떠 있던 세션 0 사본이 있는 PC: 직원 반복기는 기다리고, 유예 뒤 SYSTEM 이 내리면 직원 세션으로 넘어감', () => {
    const sim = `
$s0Workers = 1; $s0Loops = 1; $userWorker = $false; $launchTries = 0; $deadUser = 0; $log = @()
for ($t = 1; $t -le 900; $t++) {
  if ($t % 10 -eq 1) {
    $hbPid = 0; $hbSess = -1; if ($s0Workers -gt 0) { $hbPid = 4076; $hbSess = 0 }
    $cmd = @(); if ($userWorker) { $cmd = @(21) }
    $v = Get-OrbitWorkerVerdict -CmdlineSessions $cmd -HbPid $hbPid -HbAgeSec 10 -HbPidSession $hbSess -MySession 21
    if (-not $v.Alive) { $launchTries++; $userWorker = $true; $log += "t=$t user worker start" }
  }
  if ($t % 120 -eq 0) {
    $loops = @(); for ($i = 0; $i -lt $s0Loops; $i++) { $loops += 0 }
    $wks = @(); for ($i = 0; $i -lt $s0Workers; $i++) { $wks += 0 }; if ($userWorker) { $wks += 21 }
    $p = Get-GuardianStartPlan -GuardianIsSession0 $true -UserLoggedOn $true -LoopSessions $loops -WorkerSessions $wks -SinceWakeSec 999999 -SinceLogonSec ($t - 1)
    if ($p.StopSession0) { $s0Loops = 0; $s0Workers = 0; $log += "t=$t SYSTEM stops session0 copy" }
  }
  if ($t % 120 -eq 1) {
    $hbPid = 0; $hbSess = -1; if ($s0Workers -gt 0) { $hbPid = 4076; $hbSess = 0 }
    $cmd = @(); if ($userWorker) { $cmd = @(21) }
    $v = Get-OrbitWorkerVerdict -CmdlineSessions $cmd -HbPid $hbPid -HbAgeSec 10 -HbPidSession $hbSess -MySession 21
    if ((Get-DeadCycleAction -Alive $v.Alive -UserLoggedOn $true -SinceLogonSec ($t - 1)) -eq 'count') { $deadUser++ }
  }
}
"launchTries=$launchTries deadUser=$deadUser s0=$s0Workers"
$log
`;
    const out = runPs(sim);
    expect(out[0]).toBe('launchTries=1 deadUser=0 s0=0'); // 예전: 0초 실패 ×5 ×3 + dead 15 → 자가 재설치
    expect(out[1]).toBe('t=360 SYSTEM stops session0 copy'); // 로그온 300초 유예 뒤 첫 SYSTEM 주기
    expect(out[2]).toBe('t=361 user worker start');
  }, 90000);
});
