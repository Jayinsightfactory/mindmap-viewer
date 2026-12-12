# Orbit Guardian Watchdog — generated to %USERPROFILE%\.orbit\watchdog.ps1
# Placeholder __ORBIT_REMOTE__ replaced at install time.
# Role: immortal supervisor — polls server commands, restarts Worker (personal-agent) only.
# NEVER spawns install.ps1 / install-open.ps1 (kills Guardian + Worker together).

$ErrorActionPreference = 'SilentlyContinue'
$dir = "$env:USERPROFILE\mindmap-viewer"
$logFile = "$env:USERPROFILE\.orbit\watchdog.log"
$server = '__ORBIT_REMOTE__'
$hn = [Uri]::EscapeDataString($env:COMPUTERNAME)
$startDaemon = "$env:USERPROFILE\.orbit\start-daemon.ps1"
$gitRepo = 'https://github.com/Jayinsightfactory/mindmap-viewer.git'

function Log-Wd([string]$msg) {
  $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  "[$ts] $msg" | Out-File -Append -Encoding utf8 -FilePath $logFile
}

function Guardian-ServerBundleSync {
  # [2026-11-20] GitHub Private 전환 대비 1차 동기화: Orbit Bearer 토큰으로 서버 릴리즈 번들(SHA-256 검증) 적용
  try {
    $cfgPath = "$env:USERPROFILE\.orbit-config.json"
    if (-not (Test-Path $cfgPath)) { return $false }
    $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
    $tok = "$($cfg.token)".Trim()
    $svr = if ($cfg.serverUrl) { "$($cfg.serverUrl)".TrimEnd('/') } else { $server.TrimEnd('/') }
    if (-not $tok -or -not $svr) { return $false }
    $hdrs = @{ 'Authorization' = "Bearer $tok"; 'X-Device-Id' = $hn }
    $meta = Invoke-RestMethod -Uri "$svr/api/daemon/release-meta" -Headers $hdrs -TimeoutSec 15
    if (-not $meta -or -not $meta.ok -or -not $meta.version -or -not $meta.sha256) { return $false }
    $ver = "$($meta.version)".Substring(0, [Math]::Min(8, "$($meta.version)".Length))
    $pinPath = "$env:USERPROFILE\.orbit\.code-pin"
    if (Test-Path $pinPath) {
      try {
        $pin = Get-Content $pinPath -Raw | ConvertFrom-Json
        if ($pin.bad -and "$($pin.bad)".StartsWith($ver)) { Log-Wd "bundle sync skipped (code-pin bad=$ver)"; return $true }
      } catch {}
    }
    $verFile = Join-Path $dir '.orbit-release-version'
    if (Test-Path $verFile) {
      try { if ((Get-Content $verFile -Raw | ConvertFrom-Json).version -eq $ver) { return $true } } catch {}
    }
    $tmpTgz = Join-Path $env:TEMP "orbit-wd-$ver-$(Get-Random).tar.gz"
    $tmpStage = Join-Path $env:TEMP "orbit-wd-stage-$ver-$(Get-Random)"
    try {
      $bUrl = if ($meta.bundlePath) { "$svr$($meta.bundlePath)" } else { "$svr/api/daemon/release-bundle" }
      Invoke-WebRequest -Uri $bUrl -Headers $hdrs -OutFile $tmpTgz -TimeoutSec 60 -UseBasicParsing
      $gotHash = (Get-FileHash -Path $tmpTgz -Algorithm SHA256).Hash.ToLower()
      if ($gotHash -ne "$($meta.sha256)".ToLower()) { Log-Wd "bundle sha256 mismatch"; return $false }
      New-Item -ItemType Directory -Path $tmpStage -Force | Out-Null
      & tar -xzf $tmpTgz -C $tmpStage 2>$null
      if (-not (Test-Path (Join-Path $tmpStage 'daemon\personal-agent.js'))) { Log-Wd "bundle missing personal-agent.js"; return $false }
      Copy-Item -Path "$tmpStage\*" -Destination $dir -Recurse -Force
      $gitHead = (git -C $dir rev-parse HEAD 2>$null); if ($gitHead) { $gitHead = "$gitHead".Trim().Substring(0, [Math]::Min(8, "$gitHead".Trim().Length)) }
      @{ version = $ver; sha256 = $meta.sha256; updatedAt = (Get-Date).ToString('o'); source = 'guardian-bundle'; gitHeadAtInstall = $gitHead } | ConvertTo-Json | Out-File -Encoding utf8 -FilePath $verFile
      Log-Wd "server bundle sync OK ($ver)"
      return $true
    } finally {
      Remove-Item $tmpTgz -Force -ErrorAction SilentlyContinue
      Remove-Item $tmpStage -Recurse -Force -ErrorAction SilentlyContinue
    }
  } catch {
    Log-Wd "server bundle sync fallback to git: $_"
    return $false
  }
}

function Guardian-GitSync {
  # 1차: 서버 무토큰 번들 동기화 (GitHub Private 환경 지원) → 실패 시 2차 git fetch 폴백
  if (Guardian-ServerBundleSync) { return $true }
  try {
    Set-Location $dir
    git remote set-url origin $gitRepo 2>$null
    # git fetch 30초 타임아웃 — 네트워크 지연 시 watchdog 행 방지
    $j = Start-Job -ScriptBlock {
      param($d, $g); Set-Location $d; git remote set-url origin $g 2>$null; git fetch origin 2>$null
    } -ArgumentList $dir, $gitRepo
    $null = Wait-Job $j -Timeout 30
    Remove-Job $j -Force -ErrorAction SilentlyContinue
    # [2026-10-21] .code-pin 존중 — start-daemon 서킷브레이커가 bad 커밋을 good 으로 롤백했으면 .
    #   운영자가 수정(origin/main != bad)을 올리기 전까지 origin/main 으로 되감지 않는다(크래시 재발 방지).
    $pinPath = "$env:USERPROFILE\.orbit\.code-pin"
    $target = 'origin/main'
    if (Test-Path $pinPath) {
      try {
        $pin = Get-Content $pinPath -Raw | ConvertFrom-Json
        $originHead = (git rev-parse origin/main 2>$null); $originHead = "$originHead".Trim()
        if ($originHead -and $pin.bad -and ($originHead -ne $pin.bad)) {
          Remove-Item $pinPath -Force -ErrorAction SilentlyContinue   # 수정 배포됨 → 핀 해제, 앞으로 당김
          Log-Wd "code-pin released (origin advanced past bad) -> origin/main"
        } elseif ($pin.good) {
          $target = $pin.good
          Log-Wd "code-pin active -> hold at good $($pin.good.Substring(0,[Math]::Min(8,$pin.good.Length)))"
        }
      } catch {}
    }
    git reset --hard $target 2>$null
    Log-Wd "git sync OK ($target)"
    return $true
  } catch {
    Log-Wd "git sync fail: $_"
    return $false
  }
}

# >>> guardian-start-plan (순수 판정 함수 — tests/unit/session0-guard.test.js 가 이 구간만 떼어 시험한다)
# [2026-12-10] 세션 0 재발 방지. DESKTOP-L0C2IOT: 감시 서비스(NSSM LocalSystem, 세션 0)가 아래 예비 Start-Process 로 .
#   start-daemon 반복기를 세션 0 에 띄움 → 12-02 부터 키보드 0건·캡처 빈 화면·유휴=부팅경과(28일).
#   세션 0 반복기가 하나라도 있으면 (1) 예전 검사가 "이미 떠 있음"으로 끝내고 (2) OrbitDaemon 작업으로 띄운
#   사용자 세션 반복기도 start-daemon.ps1 중복 검사에 걸려 바로 exit 0 → 세션 0 사본이 영구히 남았다.
# 예비 Start-Process 는 06-09(6d35757 Guardian/Worker 분리) 부터 있던 "불사 감시기" 안전장치이고,
#   11-09(#47) 에 "로그인 중이면 작업 우선, 실패하면 기존 방식 폴백"으로 좁혔다. 그 폴백이 SYSTEM 에서 돌면 세션 0 이 된다.
# 규칙:
#   - 사용자 세션 반복기가 있으면 그대로(세션 0 사본이 같이 있고 감시기가 세션 0 이면 세션 0 사본만 PID 로 내림).
#   - 감시기가 세션 0(SYSTEM) + 로그인 사용자 있음 → 세션 0 사본을 PID 로 내리고 OrbitDaemon 작업으로만 띄운다.
#     작업이 실패해도 Start-Process 하지 않는다(사용자 세션의 OrbitWatchdog 작업·HKCU Run 이 사용자 세션에서 띄움, 2분 뒤 재시도).
#   - 감시기가 사용자 세션(OrbitWatchdog 작업)에서 돎 → 기존대로 작업 먼저, 실패 시 Start-Process(같은 사용자 세션).
# [2026-12-11] 'spawn'(로그인 전 SYSTEM 이 세션 0 으로 직접 띄우기)을 없애고 'wait' 로 바꿨다 .
#   12-11 08:59:26 DESKTOP-L0C2IOT: 절전 해제 같은 초에 SYSTEM 감시기가 로그인 사용자 없음으로 보고 세션 0 반복기를 띄움 .
#   1초 뒤 직원 로그온 → 직원 세션 반복기가 세션 0 사본을 못 보고(명령줄이 비어 보임) 공용 로그 잠금으로 0초 실패를 26분 반복 .
#   로그인 전에는 키보드 후크·화면 캡처·유휴 판정이 모두 비어(세션 0) 수집할 것이 없고, 명령 수신은 이 감시기가 직접 한다 .
#   - 감시기 세션 0 + 로그인 사용자 없음 → 'wait'(아무것도 안 띄움). 로그온 작업(AtLogOn)·HKCU Run 이 사용자 세션에서 띄운다 .
#   - 감시기 세션 0 + 로그온·절전 해제 뒤 GraceSec(300초) 안 → 'wait'. 로그온 작업에 먼저 기회를 주고 교체·정리도 미룬다 .
function Get-GuardianStartPlan {
  param(
    [bool]$GuardianIsSession0,
    [bool]$UserLoggedOn,
    [int[]]$LoopSessions = @(),
    [int[]]$WorkerSessions = @(),
    [int]$SinceWakeSec = 999999,
    [int]$SinceLogonSec = 999999,
    [int]$GraceSec = 300
  )
  $s0Loops   = @($LoopSessions   | Where-Object { $_ -eq 0 }).Count
  $userLoops = @($LoopSessions   | Where-Object { $_ -ne 0 }).Count
  $s0Workers = @($WorkerSessions | Where-Object { $_ -eq 0 }).Count
  $settling = [bool]($GuardianIsSession0 -and $UserLoggedOn -and (($SinceLogonSec -lt $GraceSec) -or ($SinceWakeSec -lt $GraceSec)))
  $stopS0 = [bool]($GuardianIsSession0 -and $UserLoggedOn -and (-not $settling) -and (($s0Loops + $s0Workers) -gt 0))
  $action = 'none'
  if ($userLoops -gt 0) {
    $action = 'none'
  } elseif (($s0Loops -gt 0) -and (-not $stopS0)) {
    $action = 'none'
  } elseif ($GuardianIsSession0 -and (-not $UserLoggedOn)) {
    $action = 'wait'
  } elseif ($settling) {
    $action = 'wait'
  } elseif ($GuardianIsSession0) {
    $action = 'task-only'
  } else {
    $action = 'task-then-spawn'
  }
  return [pscustomobject]@{ Action = $action; StopSession0 = $stopS0 }
}

# [2026-12-11] 죽음 집계 판정. 예전에는 로그인 전·로그온 직후에도 2분마다 dead 를 세어 15번이면 자가 재설치까지 갔다 .
#   살아 있음 → reset, 로그인 사용자 없음 → hold(셀 것이 없음), 로그온·절전 해제 GraceSec 안 → hold, 그 밖 → count .
function Get-DeadCycleAction {
  param(
    [bool]$Alive,
    [bool]$UserLoggedOn,
    [int]$SinceWakeSec = 999999,
    [int]$SinceLogonSec = 999999,
    [int]$GraceSec = 300
  )
  if ($Alive) { return 'reset' }
  if (-not $UserLoggedOn) { return 'hold' }
  if (($SinceLogonSec -lt $GraceSec) -or ($SinceWakeSec -lt $GraceSec)) { return 'hold' }
  return 'count'
}

# [2026-12-11] 감시 서비스 루프 다시 읽기 판정 .
#   NSSM 서비스는 부팅 때 읽은 watchdog-loop.ps1 을 메모리에 들고 돈다(DESKTOP-L0C2IOT: 11-12 부팅 때 읽은 1800초, clean-install 이 덮어쓴 값) .
#   이 감시기는 그 루프 프로세스 안에서 매 주기 실행되므로, 루프 파일이 루프 시작 뒤에 바뀌었으면 루프만 끝낸다 .
#   NSSM(AppExit Restart, 5초)이 새 파일로 루프를 다시 띄운다. 서비스 자체는 멈추지 않고, 워커는 건드리지 않는다 .
#   NSSM 아래가 아닌 루프(HKCU Run 백업)는 다시 띄울 주체가 없어 건드리지 않는다 .
function Get-LoopReloadAction {
  param(
    [bool]$InLoop,
    [string]$ParentName = '',
    [datetime]$LoopStart = [datetime]::MinValue,
    [datetime]$LoopFileWrite = [datetime]::MinValue
  )
  if (-not $InLoop) { return 'none' }
  if ($ParentName -notmatch '^nssm(\.exe)?$') { return 'none' }
  if ($LoopFileWrite -gt $LoopStart.AddSeconds(5)) { return 'exit-for-nssm-restart' }
  return 'none'
}
# <<< guardian-start-plan

function Guardian-UserLoggedOn {
  # 콘솔 사용자(Win32_ComputerSystem.UserName) 또는 세션 1 이상의 explorer.exe(원격 접속 포함)
  try { if ((Get-CimInstance Win32_ComputerSystem -EA Stop).UserName) { return $true } } catch {}
  try {
    $ex = Get-WmiObject Win32_Process -Filter "Name='explorer.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -gt 0 }
    if ($ex) { return $true }
  } catch {}
  return $false
}

# [2026-12-11] 절전 해제(또는 부팅) 뒤 경과 초, 마지막 로그온 뒤 경과 초 .
#   절전 해제 = System 로그 Power-Troubleshooter 1, 로그온 = 세션별 첫 explorer.exe 시작 시각(가장 최근 세션) .
#   로그인 사용자는 있는데 explorer 가 아직 없으면 지금 막 로그온하는 중으로 보고 0 .
function Guardian-SettleAges {
  $now = Get-Date
  $wake = $null
  try { $wake = (Get-CimInstance Win32_OperatingSystem -ErrorAction Stop).LastBootUpTime } catch {}
  try {
    $ev = Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Power-Troubleshooter'; Id = 1 } -MaxEvents 1 -ErrorAction Stop
    if ($ev -and ((-not $wake) -or ($ev.TimeCreated -gt $wake))) { $wake = $ev.TimeCreated }
  } catch {}
  $logon = $null
  try {
    $ex = @(Get-CimInstance Win32_Process -Filter "Name='explorer.exe'" -ErrorAction Stop | Where-Object { $_.SessionId -gt 0 })
    $firsts = @($ex | Group-Object SessionId | ForEach-Object { ($_.Group | Sort-Object CreationDate | Select-Object -First 1).CreationDate })
    if ($firsts.Count -gt 0) { $logon = ($firsts | Sort-Object | Select-Object -Last 1) }
  } catch {}
  $sw = 999999; if ($wake) { $sw = [int][Math]::Max(0, ($now - $wake).TotalSeconds) }
  $sl = 999999; if ($logon) { $sl = [int][Math]::Max(0, ($now - $logon).TotalSeconds) }
  return [pscustomobject]@{ SinceWake = $sw; SinceLogon = $sl; HasExplorer = [bool]$logon }
}

function Guardian-FindLoops {
  $me = $PID
  @(Get-WmiObject Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object {
    $_.ProcessId -ne $me -and $_.CommandLine -like '*start-daemon.ps1*'
  })
}

function Guardian-FindWorkers {
  @(Get-WmiObject Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object {
    $_.CommandLine -like '*personal-agent*'
  })
}

function Guardian-EnsureStartDaemon {
  if (-not (Test-Path $startDaemon)) {
    Log-Wd 'start-daemon.ps1 missing'
    return $false
  }
  $guardS0 = $false
  try { $guardS0 = ([System.Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) } catch {}
  $loggedOn = Guardian-UserLoggedOn
  $ages = Guardian-SettleAges
  $sinceLogon = $ages.SinceLogon
  if ($loggedOn -and (-not $ages.HasExplorer)) { $sinceLogon = 0 }
  $loops = Guardian-FindLoops
  $workers = Guardian-FindWorkers
  $plan = Get-GuardianStartPlan -GuardianIsSession0 $guardS0 -UserLoggedOn $loggedOn `
    -LoopSessions @($loops | ForEach-Object { [int]$_.SessionId }) `
    -WorkerSessions @($workers | ForEach-Object { [int]$_.SessionId }) `
    -SinceWakeSec $ages.SinceWake -SinceLogonSec $sinceLogon

  if ($plan.StopSession0) {
    # 광역 종료 금지 — 세션 0 의 start-daemon 반복기 먼저(재기동 막기), 그 다음 세션 0 personal-agent 만 PID 로 .
    $stopped = @()
    foreach ($p in @($loops | Where-Object { $_.SessionId -eq 0 })) { Stop-Process -Id $p.ProcessId -Force -EA 0; $stopped += "loop:$($p.ProcessId)" }
    foreach ($p in @($workers | Where-Object { $_.SessionId -eq 0 })) { Stop-Process -Id $p.ProcessId -Force -EA 0; $stopped += "node:$($p.ProcessId)" }
    Log-Wd "session0 copy stopped (user logged on): $($stopped -join ',')"
    Guardian-Report 'guardian-session0-replaced' ("stopped " + ($stopped -join ','))
  }

  switch ($plan.Action) {
    'none' { return $true }
    'wait' {
      # [2026-12-11] 세션 0 으로는 띄우지 않는다. 로그온 작업(AtLogOn)·HKCU Run·사용자 세션 OrbitWatchdog 가 사용자 세션에서 띄운다 .
      if (-not $loggedOn) { Log-Wd 'no user logged on - waiting for logon (no session0 start)' }
      else { Log-Wd "logon/wake settling (logon ${sinceLogon}s, wake $($ages.SinceWake)s) - waiting for logon task" }
      return $false
    }
    default {
      # 'task-only'(감시기=SYSTEM, 사용자 로그인) / 'task-then-spawn'(감시기=사용자 세션)
      schtasks /run /tn OrbitDaemon 2>$null | Out-Null
      $taskRc = $LASTEXITCODE
      if ($taskRc -eq 0) {
        Start-Sleep 20  # 작업이 실제로 사용자 세션에 start-daemon 을 띄웠는지 확인
        $up = @(Guardian-FindLoops | Where-Object { $_.SessionId -ne 0 })
        if ($up.Count -gt 0) { Log-Wd 'start-daemon via OrbitDaemon task (user session)'; return $true }
      }
      if ($plan.Action -eq 'task-only') {
        # 여기서 직접 띄우면 세션 0 으로 뜬다 — 하지 않고 다음 주기(2분)·사용자 세션 OrbitWatchdog 작업에 맡긴다 .
        Log-Wd "OrbitDaemon task did not start daemon (rc=$taskRc) - no session0 fallback, retry next cycle"
        Guardian-Report 'guardian-session0-task-fail' "OrbitDaemon task rc=$taskRc; session0 fallback skipped"
        return $false
      }
      if ($guardS0) { return $false }  # 세션 0 감시기는 어떤 경로로도 Start-Process 하지 않는다(이중 방어) .
      Log-Wd 'OrbitDaemon task did not start daemon - fallback (user-session guardian)'
      Start-Process powershell.exe -ArgumentList @(
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-WindowStyle', 'Hidden', '-File', "`"$startDaemon`""
      ) -WindowStyle Hidden
      Log-Wd 'start-daemon.ps1 spawned'
      return $true
    }
  }
}

function Guardian-RestartWorker {
  $killed = $false
  Get-WmiObject Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*personal-agent*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -EA 0; $killed = $true }
  # [2026-06-18 라이프라인] WMI CommandLine이 안 보일 때(권한/null) 폴백: orbit 경로의 node 종료
  if (-not $killed) {
    Get-Process node -ErrorAction SilentlyContinue | Where-Object {
      try { $_.Path -like '*mindmap-viewer*' } catch { $false }
    } | ForEach-Object { Stop-Process -Id $_.Id -Force -EA 0 }
  }
  Log-Wd 'worker (personal-agent) stopped - start-daemon will respawn'
  Guardian-EnsureStartDaemon | Out-Null
}

# [2026-06-18 라이프라인] AV 자가예외 — LocalSystem(NSSM)이라 admin 권한, Add-MpPreference 가능.
# AV가 데몬을 죽이는 문제(김빛나 사고) 예방: orbit 폴더·node/python을 매 사이클 예외 재등록(idempotent).
function Guardian-AVExclude {
  try {
    Add-MpPreference -ExclusionPath $dir -ErrorAction SilentlyContinue
    Add-MpPreference -ExclusionPath "$env:USERPROFILE\.orbit" -ErrorAction SilentlyContinue
    Add-MpPreference -ExclusionProcess 'node.exe' -ErrorAction SilentlyContinue
    Add-MpPreference -ExclusionProcess 'python.exe' -ErrorAction SilentlyContinue
  } catch {}
}

# [2026-12-10] 길이를 안전하게 자른다(빈 값·null 도 오류 없이). 예전에는 빈 exec 결과에서 Substring 오류로 보고가 통째로 빠졌다.
function Limit-WdText([string]$text, [int]$max) {
  if ($null -eq $text) { return '' }
  if ($text.Length -le $max) { return $text }
  return $text.Substring(0, $max)
}

function Guardian-Report([string]$status, [string]$detail) {
  if (-not $script:pollHdrs) { return }
  try {
    # [2026-12-10] 손으로 JSON 문자열을 만들면 exec 결과의 줄바꿈·탭에서 JSON 이 깨져 보고가 사라졌다 -> ConvertTo-Json + UTF-8 바이트로 보낸다(한글 깨짐 방지)
    $evt = @{
      id = "wd-$env:COMPUTERNAME-$([DateTimeOffset]::Now.ToUnixTimeMilliseconds())"
      type = 'daemon.update'; source = 'watchdog'; sessionId = 'watchdog'
      timestamp = (Get-Date).ToString('o')
      data = @{ hostname = $env:COMPUTERNAME; status = $status; detail = (Limit-WdText $detail 2000) }
    }
    $body = @{ events = @($evt) } | ConvertTo-Json -Depth 5 -Compress
    Invoke-RestMethod -Uri "$server/api/hook" -Method POST -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($body)) -Headers $script:pollHdrs -TimeoutSec 5 | Out-Null
  } catch {}
}

# Token for API polling
$cfgTok = ''
try { $cfgTok = (Get-Content "$env:USERPROFILE\.orbit-config.json" -Raw | ConvertFrom-Json).token } catch {}
$script:pollHdrs = @{'X-Device-Id' = $hn }
if ($cfgTok) { $script:pollHdrs['Authorization'] = "Bearer $cfgTok" }

# [2026-06-18 라이프라인] 매 사이클 AV 자가예외 (AV가 데몬 죽이는 것 예방)
Guardian-AVExclude

# ── Server command polling (Guardian handles dangerous commands) ─────────────
try {
  $cmdUrl = "$server/api/daemon/commands?hostname=$hn"
  $cmdResp = Invoke-RestMethod -Uri $cmdUrl -Headers $script:pollHdrs -TimeoutSec 10 -ErrorAction Stop
  $cmds = @()
  if ($cmdResp.commands) { $cmds = $cmdResp.commands }
  foreach ($cmd in $cmds) {
    try {
      $act = "$($cmd.action)"
      if ($act -eq 'exec' -and $cmd.command) {
        # Block install.ps1 / reinstall spawn from remote exec
        $c = $cmd.command
        if ($c -match 'install-open|setup\\install|orbit-reinstall') {
          Log-Wd "exec blocked (install pattern): $($c.Substring(0, [Math]::Min(80, $c.Length)))"
          Guardian-Report 'guardian-exec-blocked' 'install pattern blocked'
          continue
        }
        # exec 30초 timeout — 네트워크/WMI 행 방지
        $execJob = Start-Job -ScriptBlock {
          param($cmd)
          & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command $cmd 2>&1 | Out-String
        } -ArgumentList $c
        $null = Wait-Job $execJob -Timeout 30
        $out = ''
        try { $out = (Receive-Job $execJob -ErrorAction SilentlyContinue | Out-String) } catch {}
        $jobState = "$($execJob.State)"
        Remove-Job $execJob -Force -ErrorAction SilentlyContinue
        $out = "$out".Trim()
        if (-not $out) { $out = "(no output; job=$jobState)" }
        Log-Wd "exec: $(Limit-WdText $c 100)"
        Guardian-Report 'guardian-exec' (Limit-WdText $out 2000)
      } elseif ($act -eq 'restart') {
        Guardian-RestartWorker
        Guardian-Report 'guardian-restart' 'worker restarted via guardian'
      } elseif ($act -eq 'update') {
        Guardian-GitSync | Out-Null
        Guardian-RestartWorker
        Guardian-Report 'guardian-update' 'git pull + worker restart'
      } elseif ($act -eq 'reinstall') {
        # Safe reinstall = git sync only. NEVER spawn install.ps1.
        Guardian-GitSync | Out-Null
        Guardian-RestartWorker
        Guardian-Report 'guardian-reinstall' 'git pull + worker restart (no install.ps1)'
      } elseif ($act -eq 'config' -and $cmd.data) {
        try {
          $cfgPath = "$env:USERPROFILE\.orbit-config.json"
          $existing = @{}
          try { $existing = Get-Content $cfgPath -Raw | ConvertFrom-Json } catch {}
          $cmd.data.PSObject.Properties | ForEach-Object {
            $existing | Add-Member -MemberType NoteProperty -Name $_.Name -Value $_.Value -Force
          }
          [System.IO.File]::WriteAllText($cfgPath, ($existing | ConvertTo-Json), [System.Text.UTF8Encoding]::new($false))
          Log-Wd 'config updated'
          Guardian-Report 'guardian-config' 'config merged'
        } catch {
          Log-Wd "config error: $_"
        }
      }
    } catch {
      Log-Wd "command error: $_"
    }
  }
} catch {}

# >>> orbit-worker-alive (start-daemon / watchdog / install.ps1 share this block byte-for-byte; tests/unit/morning-race-guard.test.js) .
# [2026-12-11] 수집 프로그램이 살아 있나 판정 공용 함수 .
#   직원 권한에서는 SYSTEM(세션 0) node 의 CommandLine 이 비어 보여 personal-agent 이름 검사로는 못 찾는다 .
#   그래서 워커가 20초마다 쓰는 ~/.orbit/worker-alive.json(pid, ts) 과 Get-Process(세션 번호는 권한과 무관하게 보임)로 한 번 더 본다 .
#   CommandLine 이 보이면 그대로 쓰고, 안 보이면 신호 파일이 90초 안이고 그 PID 가 node 로 살아 있을 때만 살아 있음 .
function Get-OrbitWorkerVerdict {
  param(
    [int[]]$CmdlineSessions = @(),
    [int]$HbPid = 0,
    [double]$HbAgeSec = -1,
    [int]$HbPidSession = -1,
    [int]$MySession = -1,
    [int]$FreshSec = 90
  )
  $cs = @($CmdlineSessions)
  if ($cs.Count -gt 0) {
    $s = [int]$cs[0]
    if ($MySession -ge 0 -and ($cs -contains $MySession)) { $s = $MySession }
    return [pscustomobject]@{ Alive = $true; Source = 'cmdline'; Session = $s; OtherSession = [bool]($MySession -ge 0 -and $s -ne $MySession) }
  }
  if ($HbPid -gt 0 -and $HbAgeSec -ge -60 -and $HbAgeSec -le $FreshSec -and $HbPidSession -ge 0) {
    return [pscustomobject]@{ Alive = $true; Source = 'heartbeat'; Session = $HbPidSession; OtherSession = [bool]($MySession -ge 0 -and $HbPidSession -ne $MySession) }
  }
  return [pscustomobject]@{ Alive = $false; Source = 'none'; Session = -1; OtherSession = $false }
}

function Get-OrbitWorkerState {
  param([string]$OrbitDir = "$env:USERPROFILE\.orbit", [string]$CmdlinePattern = '*personal-agent*')
  $cmdSessions = @()
  try {
    $cmdSessions = @(Get-WmiObject Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -like $CmdlinePattern } | ForEach-Object { [int]$_.SessionId })
  } catch {}
  $hbPid = 0; $hbAge = -1; $hbSess = -1
  $hbFile = Join-Path $OrbitDir 'worker-alive.json'
  for ($try = 0; $try -lt 2; $try++) {
    try {
      if (-not (Test-Path $hbFile)) { break }
      $hb = Get-Content $hbFile -Raw -ErrorAction Stop | ConvertFrom-Json
      $hbPid = [int]$hb.pid
      $hbAge = ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [int64]$hb.ts) / 1000.0
      $p = Get-Process -Id $hbPid -ErrorAction SilentlyContinue
      if ($p -and $p.ProcessName -eq 'node') { $hbSess = [int]$p.SessionId }
      break
    } catch { Start-Sleep -Milliseconds 500 }
  }
  $my = -1
  try { $my = [System.Diagnostics.Process]::GetCurrentProcess().SessionId } catch {}
  $v = Get-OrbitWorkerVerdict -CmdlineSessions $cmdSessions -HbPid $hbPid -HbAgeSec $hbAge -HbPidSession $hbSess -MySession $my
  $v | Add-Member -NotePropertyName Pid -NotePropertyValue $hbPid -Force
  $v | Add-Member -NotePropertyName MySession -NotePropertyValue $my -Force
  return $v
}
# <<< orbit-worker-alive

# ── Worker alive check ───────────────────────────────────────────────────────
# [2026-12-11] 명령줄 검사만 하면 직원 권한 감시기가 세션 0 사본을 못 봐서 dead 를 세고 자가 재설치까지 갔다 -> 공용 판정 .
$alive = $false
$wv = $null
try {
  $wv = Get-OrbitWorkerState
  $alive = [bool]$wv.Alive
  if ($alive -and $wv.OtherSession) { Log-Wd "worker alive in another session (session $($wv.Session), via $($wv.Source)) - not counted dead" }
} catch {}

$deadFlag = "$env:USERPROFILE\.orbit\.dead-cycles"

$wdLoggedOn = Guardian-UserLoggedOn
$wdAges = Guardian-SettleAges
$wdSinceLogon = $wdAges.SinceLogon
if ($wdLoggedOn -and (-not $wdAges.HasExplorer)) { $wdSinceLogon = 0 }
$deadAction = Get-DeadCycleAction -Alive $alive -UserLoggedOn $wdLoggedOn -SinceWakeSec $wdAges.SinceWake -SinceLogonSec $wdSinceLogon

if ((-not $alive) -and ($deadAction -eq 'hold')) {
  # [2026-12-11] 로그인 전·로그온/절전 해제 직후: 죽음으로 세지 않고(자가 재설치 방지) 세션 0 으로 띄우지도 않는다 .
  #   사용자 세션 감시기라면 여기서도 작업·반복기를 깨운다(같은 사용자 세션이라 안전) .
  Guardian-EnsureStartDaemon | Out-Null
} elseif (-not $alive) {
  Log-Wd 'worker dead - recovering'

  $crashInfo = ''
  try {
    $dlog = "$env:USERPROFILE\.orbit\daemon.log"
    if (Test-Path $dlog) {
      $crashInfo = (Get-Content $dlog -Tail 5 -ErrorAction SilentlyContinue) -join ' | '
    }
  } catch {}

  try {
    $body = "{`"events`":[{`"id`":`"crash-$env:COMPUTERNAME-$([DateTimeOffset]::Now.ToUnixTimeSeconds())`",`"type`":`"daemon.crash`",`"source`":`"watchdog`",`"sessionId`":`"watchdog`",`"timestamp`":`"$((Get-Date).ToString('o'))`",`"data`":{`"hostname`":`"$env:COMPUTERNAME`",`"crashLog`":`"$($crashInfo -replace '[\x22\\]',' ')`"}}]}"
    Invoke-RestMethod -Uri "$server/api/hook" -Method POST -ContentType 'application/json' -Body $body -Headers $script:pollHdrs -TimeoutSec 5 | Out-Null
  } catch {}

  Guardian-AVExclude          # 죽었으면 AV예외 재확인 후 .
  # start-daemon.ps1 루프가 데몬 사망 시 이미 git pull 담당 — 중복 제거 (hang 방지)
  Guardian-EnsureStartDaemon | Out-Null

  # [2026-06-18 라이프라인] 자가재설치 — 일반 재시작이 계속 실패하면 최후수단.
  # 연속 dead 카운트(파일). 15사이클(약 30분) 연속이면 install.ps1 자동 재실행(비대화식).
  $dc = 0; try { $dc = [int](Get-Content $deadFlag -ErrorAction SilentlyContinue) } catch {}
  $dc++
  try { Set-Content -Path $deadFlag -Value $dc -ErrorAction SilentlyContinue } catch {}
  if ($dc -ge 15) {
    Log-Wd "self-heal reinstall trigger (dead $dc cycles)"
    Guardian-Report 'guardian-selfheal-reinstall' "dead $dc cycles -> auto reinstall"
    try { Set-Content -Path $deadFlag -Value 0 -ErrorAction SilentlyContinue } catch {}
    # [2026-12-11] 세션 0 사본 정리는 SYSTEM 감시기만 할 수 있다(직원 권한 재설치는 못 끈다) -> 재설치 전에 여기서 PID 로 내린다 .
    try {
      if ([System.Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) {
        $s0Left = @()
        foreach ($p in @(Guardian-FindLoops | Where-Object { $_.SessionId -eq 0 })) { Stop-Process -Id $p.ProcessId -Force -EA 0; $s0Left += "loop:$($p.ProcessId)" }
        foreach ($p in @(Guardian-FindWorkers | Where-Object { $_.SessionId -eq 0 })) { Stop-Process -Id $p.ProcessId -Force -EA 0; $s0Left += "node:$($p.ProcessId)" }
        if ($s0Left.Count -gt 0) { Log-Wd "session0 copy stopped before reinstall: $($s0Left -join ',')" }
      }
    } catch {}
    try {
      # [2026-06-18] iex는 AMSI가 긴 스크립트를 차단 + BOM 깨짐 → install-open과 동일하게
      # -OutFile로 받아 -File 실행. ORBIT_AUTO_REINSTALL는 env 상속으로 전달(Pause 안 멈춤).
      $tmpInst = "$env:TEMP\orbit-selfheal-install.ps1"
      Invoke-WebRequest -Uri "$server/setup/install.ps1" -OutFile $tmpInst -UseBasicParsing -TimeoutSec 30 -ErrorAction Stop
      $ps51 = "$env:windir\System32\WindowsPowerShell\v1.0\powershell.exe"
      $psExe2 = if (Test-Path $ps51) { $ps51 } else { 'powershell.exe' }
      $env:ORBIT_AUTO_REINSTALL = '1'
      Start-Process $psExe2 -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',"$tmpInst") -WindowStyle Hidden
    } catch { Log-Wd "self-heal reinstall spawn fail: $_" }
  }
} else {
  # 살아있음 — 카운터 리셋 + 라이프라인 생존신호
  try { Set-Content -Path $deadFlag -Value 0 -ErrorAction SilentlyContinue } catch {}
  # [2026-12-10] 살아 있어도 세션 0 사본이면 직원 화면을 못 본다(DESKTOP-L0C2IOT). 감시기가 SYSTEM(세션 0)이고
  #   세션 0 반복기·워커가 있으며 사용자가 로그인해 있을 때만 교체를 시도한다(정상 PC 는 세션 0 사본이 없어 아무 동작 없음).
  try {
    $wdS0 = ([System.Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0)
    if ($wdS0) {
      $s0Copies = @(Guardian-FindLoops | Where-Object { $_.SessionId -eq 0 }) + @(Guardian-FindWorkers | Where-Object { $_.SessionId -eq 0 })
      if ($s0Copies.Count -gt 0 -and (Guardian-UserLoggedOn)) { Guardian-EnsureStartDaemon | Out-Null }
    }
  } catch { Log-Wd "session0 sweep error: $_" }
  Guardian-Report 'guardian-alive' 'lifeline ok'
}

# ── [2026-12-11] 감시 서비스 루프가 옛 내용(예: 1800초)으로 돌고 있으면 루프만 끝내 NSSM 이 새 파일로 다시 띄우게 한다 .
try {
  $loopFile = "$env:USERPROFILE\.orbit\watchdog-loop.ps1"
  $me = Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction Stop
  $inLoop = [bool]("$($me.CommandLine)" -like '*watchdog-loop.ps1*')
  if ($inLoop -and (Test-Path $loopFile)) {
    $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($me.ParentProcessId)" -ErrorAction SilentlyContinue
    $reload = Get-LoopReloadAction -InLoop $inLoop -ParentName "$($parent.Name)" -LoopStart $me.CreationDate -LoopFileWrite (Get-Item $loopFile).LastWriteTime
    if ($reload -eq 'exit-for-nssm-restart') {
      Log-Wd "watchdog-loop.ps1 changed after loop start ($($me.CreationDate.ToString('s'))) - loop exits, NSSM restarts it with the new file"
      Guardian-Report 'guardian-loop-reload' ("loop started " + $me.CreationDate.ToString('s') + ", file " + (Get-Item $loopFile).LastWriteTime.ToString('s'))
      [Environment]::Exit(0)
    }
  }
} catch {}
