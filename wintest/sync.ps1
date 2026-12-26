# 공통 스위치를 끈 커밋이 올라오면 OrbitCodeSync 가 받아 데몬을 끄는지 (설치 스크립트의 실제 줄을 그대로 실행)
$repo=(Get-Location).Path; $t="$env:TEMP\synct"; New-Item -ItemType Directory -Force $t | Out-Null
git clone -q --bare $repo "$t\origin.git"; git --git-dir "$t\origin.git" branch -f main HEAD; git clone -q -b main "$t\origin.git" "$t\pc"; git clone -q -b main "$t\origin.git" "$t\dev"
$DIR="$t\pc"; $codeSyncPs1="$t\sync.ps1"
$line=(Get-Content "$repo\setup\install.ps1" -Encoding UTF8 | Select-String -SimpleMatch '$codeSyncBody = ').Line; Invoke-Expression $line
[System.IO.File]::WriteAllText($codeSyncPs1, $codeSyncBody, [System.Text.UTF8Encoding]::new($true))
$read='const r=require(process.argv[1]).read();console.log(JSON.stringify([r.detail,r.pair]))'
Write-Output "@@ before $(node -e $read "$DIR\src\input-capture-config.js")"
"setInterval(()=>{},1e3)" | Set-Content "$t\personal-agent-dummy.js"; $p=Start-Process node "$t\personal-agent-dummy.js" -PassThru -WindowStyle Hidden
powershell -NoProfile -ExecutionPolicy Bypass -File $codeSyncPs1; Write-Output "@@ no change: daemon alive $(-not $p.HasExited)"
Set-Location "$t\dev"; (Get-Content config\input-capture.json -Raw -Encoding UTF8).Replace('"inputDetail": true','"inputDetail": false').Replace('"pairCapture": true','"pairCapture": false') | Set-Content config\input-capture.json -Encoding UTF8
git -c user.name=t -c user.email=t@t commit -qam off; git push -q origin main; Set-Location $repo
$sw=[Diagnostics.Stopwatch]::StartNew(); powershell -NoProfile -ExecutionPolicy Bypass -File $codeSyncPs1; Start-Sleep 1
Write-Output "@@ after $(node -e $read "$DIR\src\input-capture-config.js") daemon stopped $($p.HasExited) in $($sw.ElapsedMilliseconds)ms"
