# Orbit watchdog loop - generated to %USERPROFILE%\.orbit\watchdog-loop.ps1 (no placeholders) .
# Run by the NSSM service OrbitWatchdogSvc (LocalSystem) and by HKCU Run OrbitWatchdog (user session) .
# [2026-12-11] 템플릿으로 뺐다. 워커가 코드 동기화 뒤 내용이 다르면 이 파일을 다시 쓰고(daemon-updater _syncGuardianScripts) .
#   감시기(watchdog.ps1)가 '루프 시작 뒤 파일이 바뀜'을 보면 NSSM 루프만 끝내 새 내용으로 다시 뜨게 한다 .
#   예전에는 clean-install 이 1800초 루프로 덮어써서 서비스가 부팅 뒤 30분 주기로 돌았다(DESKTOP-L0C2IOT 12-11 실측) .
$ErrorActionPreference = 'SilentlyContinue'
$wdPath = Join-Path $PSScriptRoot 'watchdog.ps1'
while ($true) {
  try { & $wdPath } catch {}
  Start-Sleep -Seconds 120
}
