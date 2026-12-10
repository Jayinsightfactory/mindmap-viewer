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
#   - 감시기가 세션 0 + 로그인 사용자 없음(부팅 직후) → 원래 안전장치대로 Start-Process(명령 수신·heartbeat 유지).
#     로그인하면 다음 주기(2분)에 위 규칙으로 사용자 세션 사본과 교체된다.
#   - 감시기가 사용자 세션(OrbitWatchdog 작업)에서 돎 → 기존대로 작업 먼저, 실패 시 Start-Process(같은 사용자 세션).
function Get-GuardianStartPlan {
  param(
    [bool]$GuardianIsSession0,
    [bool]$UserLoggedOn,
    [int[]]$LoopSessions = @(),
    [int[]]$WorkerSessions = @()
  )
  $s0Loops   = @($LoopSessions   | Where-Object { $_ -eq 0 }).Count
  $userLoops = @($LoopSessions   | Where-Object { $_ -ne 0 }).Count
  $s0Workers = @($WorkerSessions | Where-Object { $_ -eq 0 }).Count
  $stopS0 = [bool]($GuardianIsSession0 -and $UserLoggedOn -and (($s0Loops + $s0Workers) -gt 0))
  $action = 'none'
  if ($userLoops -gt 0) {
    $action = 'none'
  } elseif (($s0Loops -gt 0) -and (-not $stopS0)) {
    $action = 'none'
  } elseif ($GuardianIsSession0 -and $UserLoggedOn) {
    $action = 'task-only'
  } elseif ($GuardianIsSession0) {
    $action = 'spawn'
  } else {
    $action = 'task-then-spawn'
  }
  return [pscustomobject]@{ Action = $action; StopSession0 = $stopS0 }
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
  $loops = Guardian-FindLoops
  $workers = Guardian-FindWorkers
  $plan = Get-GuardianStartPlan -GuardianIsSession0 $guardS0 -UserLoggedOn $loggedOn `
    -LoopSessions @($loops | ForEach-Object { [int]$_.SessionId }) `
    -WorkerSessions @($workers | ForEach-Object { [int]$_.SessionId })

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
    'spawn' {
      # 로그인 전(부팅 직후) — 원래 안전장치. 로그인하면 다음 주기에 사용자 세션 사본으로 교체된다.
      Start-Process powershell.exe -ArgumentList @(
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-WindowStyle', 'Hidden', '-File', "`"$startDaemon`""
      ) -WindowStyle Hidden
      Log-Wd 'start-daemon.ps1 spawned (no user logged on; session0 until logon)'
      return $true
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

# ── Worker alive check ───────────────────────────────────────────────────────
$alive = $false
try {
  $nodeProcs = Get-WmiObject Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*personal-agent*' }
  if ($nodeProcs) { $alive = $true }
} catch {}

$deadFlag = "$env:USERPROFILE\.orbit\.dead-cycles"

if (-not $alive) {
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
