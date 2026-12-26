# DAEMON_STRUCTURE.md — Orbit 데몬 전체 구조 (작업 전 필독)

> **규칙**: 데몬/설치/복구/모니터링 관련 질문·지시를 받으면 **이 문서를 먼저 읽고** 시작한다.
> 추측으로 새로 만들지 말고, 아래 기존 구조/모듈/채널을 먼저 활용한다. (2026-06-18 작성)
> 데이터가 "안 들어온다"류 디버깅은 [DATA_CHECK.md](DATA_CHECK.md)를 함께 본다.

---

## 1. 프로세스 모델
- **`daemon/personal-agent.js`** = 메인 데몬 프로세스. 부팅/로그인 시 기동, 모든 모듈을 로드·`.start()`.
- **`daemon/local-buffer.js`** = 로컬 이벤트 버퍼.
- 데이터는 각 모듈 → **`POST /api/hook`** (서버 Railway)로 전송.

## 2. 수집 모듈 (src/) — 무엇을 보내나
| 모듈 | 이벤트 type | 핵심 |
|---|---|---|
| `keyboard-watcher.js` | **keyboard.chunk** | 키 입력 → `_rawBuffer`(로컬) → 분석. **payload `analyzed` 객체의 `inputText`로 원본 전송**(옵션2). 앱컨텍스트·통계(rawStats/typingPatterns) 포함 |
| `foreground-probe.js`, `input-timeline.js` | keyboard.chunk 의 `inputEvents`·`inputWindows` | 입력마다 번호·시각·창·줄 번호. 글자는 담지 않고 `inputText` 안의 자리만 가리킴. 캡처의 `inputSeq` 와 이어짐. 숫자패드 기록과 진짜 맨 앞 창·비밀번호 칸 읽기는 **`config/input-capture.json` 의 `inputDetail`** 로 전 PC 를 한꺼번에 켜고 끈다(2026-12-27 켬). 비밀번호 칸인지 모르면 숫자패드는 기록하지 않음. 상태=heartbeat `modules.keyboard.foreground`(detail·pad) |
| `screen-capture.js` | **screen.capture** | 이벤트 기반 캡처. 캡처 방식: ①PIL(python) ②pyautogui ③PowerShell CopyFromScreen 폴백(검은화면 가능). `_shouldSendImage`로 이미지 전송 throttle. **[2026-07-30] `uploadPendingToSpool`**(3분·최신순·트리거선별71%컷·사이드카.json으로 app/창제목 보존) → `POST /api/vision/spool`(볼륨 디스크) → owner CLI 워커가 소진. owner PC는 `~/.orbit/.no-spool-upload` 마커로 스킵 |
| `pair-capture.js` + `pair-cam.py` | (전송 없음) | 저장 한 번의 전·후 창 화면을 짝으로 `~/.orbit/pairs/<날짜>/` 에 PC 안에만 보관(500쌍·30일, 디스크 5GB 미만이면 50쌍). 켜고 끄기=`config/input-capture.json` 의 `pairCapture`(2026-12-27 켬). **전 PC 끄기**: 두 값을 false 로 바꿔 main 에 합치면 OrbitCodeSync(10분)가 받아 재시작. PC 한 대만 끄기: 그 PC `~/.orbit/capture-config.json` 에 `{"inputDetail":{"enabled":false}}` 후 데몬 재시작. 상태=heartbeat `modules.keyboard.pair` |
| `mouse-watcher.js` | **mouse.chunk** | 마우스 좌표 → 60초마다 전송 |
| `tool-profiler.js` | — | 앱별 사용패턴 학습 + 수집전략 |
| `workflow-learner.js` | — | 업무 워크플로우 자동 학습 |
| `data-quality.js` | (유틸) | `normalizeAppName`, `sanitizeWindowTitle` |
| secureCollector / bankToggle | secure.activity / bank.* | 은행/보안 앱 감지·최소수집 |

## 3. 운영/복구 모듈
| 모듈/스크립트 | 역할 |
|---|---|
| `src/daemon-updater.js` (=**워커**) | **60초마다** `/api/daemon/commands` 폴링 + 자동업데이트(평일 09:30/13:00/15:00). 명령 직접실행: gitpull-worker·reclone-worker·exec·config·capture-config. `GUARDIAN_ONLY_ACTIONS=['reinstall']`(restart/update는 워커 직접). `pullAndRestart`=git reset+process.exit("최신"이면 skip) |
| `src/self-healer.js` | 모듈 에러시 자동 재시작. 60min 캡처없으면 screen-capture 재시작. 토큰은 보존(자기파괴 금지, 4e8aa0a) |
| `src/drive-uploader.js` | Google Drive 업로드 — **현재 OFF**(서비스계정 quota 403). 분석=서버큐+CLI워커 |
| `setup/guardian-watchdog.ps1` (=**라이프라인**) | NSSM LocalSystem 서비스가 `watchdog-loop.ps1` 루프 안에서 실행(설계 2분). ⚠️ **실측: 루프는 시작할 때 읽은 파일대로 돈다** — clean-install 이 1800초 루프로 덮어쓴 PC 는 부팅 뒤 내내 30분 주기였다(DESKTOP-L0C2IOT 12-11, guardian-alive :29·:59 간격). 2026-12-11 부터 템플릿 `setup/guardian-watchdog-loop.ps1`(120초) + 감시기가 「루프 시작 뒤 루프 파일이 바뀜」을 보면 NSSM 루프만 끝내 새 내용으로 다시 뜸. ①AV자가예외 ②worker 死검사(**공용 판정 `Get-OrbitWorkerState`: 명령줄 + `~/.orbit/worker-alive.json`**)+재시작 ③guardian-alive heartbeat ④자가재설치(사용자 로그인 + 로그온·절전 해제 5분 뒤부터 센 死 15회). 명령처리: exec/restart/update/reinstall/config. **세션 0(SYSTEM)에서는 수집 프로그램을 띄우지 않는다**(로그인 전엔 기다림, 로그인 뒤엔 OrbitDaemon 작업으로만) |
| `setup/guardian-start-daemon.ps1` | start-daemon.ps1 — ps1 루프로 personal-agent 재respawn. 다른 세션 사본이 살아 있으면(신호 파일) 띄우지 않고 1번 보고(`start-daemon-other-session`) 후 기다림. 워커 로그가 잠겨 있으면 `worker-stderr-p<PID>.log` 로 바꾸고, node 가 못 뜨면 `worker launch-fail: <오류>` 를 daemon.log 에 남기며 급사·서킷브레이커·롤백 집계에서 뺀다(2026-12-11) |

## 4. 자동시작·복구 5중 (install.ps1이 등록)
1. **OrbitDaemon** schtasks (AtLogOn) — 데몬 기동
2. **OrbitWatchdog** (2분 주기) — worker 死검사+명령폴링 *(30분→2분, 2026-06-18)*
3. **OrbitWatchdogSvc** NSSM 서비스 (LocalSystem=admin, `watchdog-loop.ps1` 120초 loop — 단 루프 파일이 1800초였던 PC 는 실측 30분, 12-11 수정으로 루프 자동 다시 읽기) — 라이프라인 본체. 로그인 전 세션 0 에서는 수집 프로그램을 띄우지 않음
4. **OrbitCodeSync** (10분) — `git reset --hard origin/main` + HEAD 변경시 데몬 재시작
5. **HKCU\Run** + **Startup 바로가기** — 로그인시 백업 기동
- **[2026-12-11] 아침 경합 정리**: 절전 해제 같은 초에 SYSTEM 감시기가 「로그인 사용자 없음」으로 세션 0 반복기를 띄우고 1초 뒤 직원이 로그온 → 직원 세션 반복기가 세션 0 사본을 못 보고(직원 권한에선 SYSTEM 프로세스 명령줄이 빈칸) 공용 `worker-stderr.log` 잠금으로 0초 실패 반복 → 감시기 死 15번 → 자가 재설치. 고친 뒤: 세션 0 은 기다림, 살아 있나는 `worker-alive.json`(워커 20초마다, 90초 신선) 공용 판정, 잠금 시 PID별 로그, 감시기·반복기·루프 파일은 **워커 시작 때마다** 템플릿과 비교해 다를 때만 BOM 으로 다시 씀(예전엔 `_postUpdate` 경로에서만 → gitpull·번들·OrbitCodeSync 로 코드만 바뀐 PC 는 옛 감시기 그대로였다).

## 5. 명령 채널 (원격 제어)
- 큐: `POST /api/daemon/command {hostname, action}` (admin=config 토큰 dlaww584. 마스터 orbit_은 403). PG `orbit_daemon_commands` 영속(TTL 없음).
- **워커(60s)와 watchdog(2분)이 같은 큐를 폴링** → 서버가 GET때 큐 비움 → 먼저 폴링한 쪽이 가져감.
- 액션: `gitpull-worker`(워커전용, "최신"이면 skip) / `restart`·`update`(워커직접/watchdog) / `reclone-worker`(⚠️Windows EBUSY 실패) / `exec`(워커=execSync 블로킹·비대화식이어야, watchdog=install패턴 차단) / `config`·`capture-config`.
- **워커 죽으면**: gitpull-worker 등 워커전용 명령은 영영 안 먹음 → **watchdog이 처리하는 update/restart/exec**를 써라.

## 6. 설치 흐름
- 직원: **`install-open.ps1`**(irm|iex) → 이름 입력 → `auto-register` → **`install.ps1`을 -OutFile로 받아 -File 실행**(iex 금지: AMSI/BOM 깨짐). UI는 "업무 학습 도구"로 reframe(추적용어 제거).
- `install.ps1` [4.5/9] **Defender 자가예외**(Add-MpPreference, admin 필요). 끝에 **install.diag** 이벤트(av/uiohook/screenCap/자동시작/부하) → `GET /api/admin/install-diag?hostname=`.
- 자가재설치/비대화식: `$env:ORBIT_AUTO_REINSTALL='1'` (Pause-Exit 스킵).
- **[2026-07-30] fresh 재설치 = 완전 새 신원**: `install-open.ps1`이 `auto-register`에 `fresh:true` 전송 + 설치 前 로컬 초기화(captures/vision-pending/vision-local-state/옛 config 삭제). 서버가 이름/hostname 매칭 건너뛰고 새 userId 발급+pc_links 덮어씀 → 재설치가 옛 데이터/신원 안 물어옴(사용자 결정). owner 토큰경로(install.ps1)는 신원 유지. `.no-spool-upload` 마커는 보존.
- **[2026-07-30] codeVersion 텔레메트리**: `daemon.heartbeat`에 git HEAD(8) 실림 → `GET /api/admin/daemon-health`의 `codeVersion`으로 PC별 코드세대(최신 여부) 확인. 뒤처진 PC는 원격 `update` 명령으로 갱신.

## 7. 데이터 흐름 요약
```
PC 모듈 → POST /api/hook → 서버(PG events)
  → work-learner(세션/분류/자동화점수) → /api/learning/* → 대시보드(/work-logs, /admin-analysis)
  → screen.capture 이미지 → CLI 비전워커(owner PC, --night 19~08시, 무과금) → screen.analyzed
```

## 8. 핵심 함정 (전부 실사고)
1. **워커 死 + watchdog만 생존** = gitpull-worker 안 먹음 → update/exec 써라. 명령 백로그 폭주(auto-doctor)가 워커 죽이는 악순환 → 가드(39923a3)·purge.
2. **reclone-worker는 Windows에서 실패**(in-use 디렉터리 rename EBUSY).
3. **install은 iex 금지** — AMSI/BOM. -OutFile+-File.
4. **AV(알약/Defender)가 데몬 죽임** — 라이프라인 AV자가예외(admin=NSSM)로 예방. 새 설치는 Defender 예외 자동.
5. **코드 push ≠ 데몬 반영** — 재시작/CodeSync 전까지 구코드. owner repo는 CodeSync가 git reset(편집→commit→push 한 호흡).
6. **잦은 push = 재배포 502** — 설치/명령 중 register 실패. 모아서 push.
7. **키보드 내용은 통계 아니라 inputText**(payload). 한글은 QWERTY 물리키라 work-logs 두벌식 역변환 토글로 봄.
8. **[2026-10-05] 훅 차단 PC = 캡처가 startup만** (은행보안이 키보드/마우스 후킹을 막음, 박성수 DESKTOP-HGNEA1S): `screen-capture.js` 폴백이 자동 동작. 조건=입력훅 트리거(keyboard_*/mouse_click/burst) 10분 0건 **또는** bank-safe-collector 실행 중. 30초 틱에 상주 win-shell PS로 **실제 GetForegroundWindow+GetLastInputInfo**(훅 아님, COM 없음) → 창/앱 바뀌면 `fallback-appchange`, 같은 창이라도 입력 3분 이내면 75초마다 `fallback-timer`. 은행 창(은행/뱅킹/인증서/nProtect 등) 메타도 없이 스킵, 은행보안 pause 중 정지, 개인정보 게이트·쿨타임·이미지선별은 capture() 그대로. 상태=heartbeat `modules.screen.fallback`. 정상 PC는 훅 트리거가 계속 있어 무변화.

## 9. nenova 행동순서 캡쳐 사이드카 + 성능 자기점검 (2026-11-04 추가·격리)
> 기존 `uia-recorder.ps1`(UIA FocusedElement 250ms 폴링 → `work.step`)은 **버튼 클릭 순서**와
> **성공/실패 대화상자 메시지**를 놓친다. 이 사이드카는 그 공백만 메우는 **추가** 모듈이다.
> uia-recorder 및 기존 screen/keyboard 수집·업로드 코드는 **미수정**.

- **네이티브 사이드카** `src/win-action-spy.cs` → 첫 데몬 기동 때 `src/work-action-recorder.js`가
  `csc`로 **x86** 컴파일해 `~/.orbit/bin/win-action-spy.exe` 생성(없거나 소스가 더 최신일 때만).
  반드시 **x86 + [STAThread] + 수동 메시지펌프 + SetWinEventHook(OUTOFCONTEXT 전역훅)**. (anycpu/`Application.Run`/late-bound는 콜백 0건 — 2026-11-04 검증.)
  빌드는 **`/target:winexe`**(콘솔 없는 서브시스템) → 실행해도 conhost 창 0(직원 포커스 뺏김/깜빡임 차단). 실증: 콘솔빌드 conhost=1 vs winexe=0, PE Subsystem=2.
- **읽기전용 관찰만**: `get_accName`/`get_accRole`만 호출, **`get_accValue` 는 절대 호출 안 함** →
  타이핑 값·그리드 셀 내용을 구조적으로 수집 못 함. EXE/DB 무접촉. 이벤트 = `work.action`(type).
- **프로세스 필터**: 전역훅 + 콜백에서 hwnd의 pid==nenova pid 확인(2초마다 pid 갱신 → **재시작 자동대응**, 재부착 불필요).
- **노이즈 컷**: 스크롤 화살표/레이아웃창(Vertical·Horizontal·MainView·layoutControl2·Editing control·Form1·한글자제목)/연속중복(300ms). 남김: 명명된 폼 FOREGROUND, 버튼 FOCUS/STATECHANGE, 메뉴, 대화상자 메시지.
- **감시/격리**: 데몬이 자식으로 spawn→crash시 자동 재기동(시간당 10회 초과면 15분 백오프). 사이드카가 죽거나 컴파일 실패여도 **데몬 기존 동작 무영향**(state='disabled'/'crashed', 전부 try/catch). 단일인스턴스 뮤텍스. 부모(데몬) 죽으면 사이드카도 종료(고아 방지).
- **끄기**: config `"workActionRecorder":false` 또는 env `WORK_ACTION=off`. 대상 확장: config `workActionProcs`(기본 `nenova`).
- **업로드 경로**: 사이드카가 JSONL(`~/.orbit/work-actions/actions-*.jsonl`) append → 데몬이 2초마다 tail → 5초/60건 배치로 `_reportBatch` → 기존 `/api/hook`(+local-buffer 폴백). `/api/hook`은 type 화이트리스트 없음, NOISE_TYPES 아님 → `work.step`처럼 저장.

### 성능 자기점검 `src/perf-selfcheck.js` (사장 명시 요구)
- **CPU 자기측정**: 데몬(`process.cpuUsage` 델타)·사이드카(네이티브 `GetProcessTimes`→`__perf` JSONL 라인) 각 프로세스 CPU%·RSS/WS·핸들수를 실측. 30초 틱.
- **"느림이 우리 탓이냐" 판정**: 우리 두 프로세스 CPU 합 vs 시스템 전체 CPU(= `resource-governor` 값 재사용, 재발명 안 함). 우리 CPU≥25% OR (시스템≥75% 且 우리비중≥50%)가 2틱 지속 → **사이드카 자동 스로틀**(control 파일 `pause` → 네이티브가 훅 해제) + `daemon.perf.alert` 보고. 우리 CPU≤12%로 내려가면 재개.
- **업데이트 성능 게이트**: 코드세대(git HEAD8)별 정상상태 스냅샷을 `~/.orbit/perf-baseline.json`에 남겨, 업데이트(=코드세대 변경)마다 전/후 CPU·RSS·핸들·사이드카WS 비교 → 회귀면 `daemon.perf.gate`(regression=true) 보고. 재시작을 자연히 가로질러 측정(기동 2분 워밍업 후 1회).
- 두 모듈 상태는 `daemon.heartbeat`의 `workAction`·`perf` 필드로 admin에 노출.
- 검증(2026-11-04, 실 nenova pid 14908 읽기전용): 화면명(`화훼 관리 프로그램 v1.0.15`,`견적서 관리`)·버튼(`새로고침`) 이름·순서·시각 포착, 노이즈 104→6, pause→훅해제→재개, 부모死→종료, 사이드카 CPU 10%(워밍업)→0.04%·WS 19~22MB. 기존 테스트 239개 PASS. **배포 안 함(코드·로컬검증까지).** 상세: `docs/work-action-recorder.md`.
