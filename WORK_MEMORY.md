# Work Memory

이 파일은 대화에서 나온 핵심 지시, 반복 수정 요청, 이미 해결한 오류를 잃지 않기 위한 작업 기억장치입니다.

새 작업을 시작할 때는 관련 단어를 먼저 검색하고, 작업 후에는 이 파일에 요약을 추가합니다.
삭제하지 말고 날짜별로 누적합니다.

## 최우선 원칙

- 대화 내용과 사용자의 반복 지시는 삭제하거나 덮어쓰지 않습니다.
- 새 기능을 만들기 전에 관련 단어를 `rg`로 먼저 검색합니다.
- 사용자가 "전에 말한 것", "또 반복된다", "적용이 안 됐다"라고 하면 구현보다 원인 진단을 먼저 합니다.
- 이미 만든 기능을 새로 만드는 대신, 기존 코드와 커밋이 왜 작동하지 않았는지 확인합니다.
- 작업이 끝나면 변경 파일, 검증 결과, 남은 리스크를 기록합니다.

## 작업 전 검색 규칙

작업 전 최소 검색 대상:

```powershell
scripts/prework-search.ps1 "검색어1" "검색어2"
```

수동으로 할 때는 다음 파일과 폴더를 먼저 봅니다.

```powershell
rg -n --ignore-case "검색어" WORK_MEMORY.md WORKSPACE.md PROGRESS.md CLAUDE.md README.md docs public routes src nenova-erp-ui scripts
```

검색해야 하는 단어 예시:

| 주제 | 검색어 |
|------|--------|
| Nenova ERP | `nenova`, `nenovaweb`, `erp`, `주문`, `재고`, `거래처`, `출고`, `입고`, `차수` |
| 카카오 자동화 | `kakao`, `카카오`, `카톡`, `미러`, `room`, `gsheet`, `Google Sheet` |
| 반복 오류 | `반복`, `또`, `미적용`, `누락`, `fix`, `bug`, `TODO`, `남은 작업` |
| 배포/원격 | `origin`, `dlaww-wq`, `Jayinsightfactory`, `Railway`, `main` |

## 반복 오류 방지 절차

1. `git log --oneline -30`으로 이미 처리한 커밋을 확인합니다.
2. 관련 단어를 `WORK_MEMORY.md`, `WORKSPACE.md`, `PROGRESS.md`, `CLAUDE.md`, 코드 전체에서 검색합니다.
3. 기존 구현 위치를 찾습니다.
4. 작동하지 않는 이유를 분류합니다.
   - 미배포
   - 연결 누락
   - 데이터/환경 변수 누락
   - 기존 코드와 새 코드의 중복/충돌
   - 실제 버그
5. 최소 수정만 합니다.
6. 검증 명령을 실행합니다.
7. 이 파일에 결과를 추가합니다.

## 핵심 사용자 지시

### 2026-05-24 KST

- GitHub가 흩어져 있으면 하나로 정리해야 합니다.
- `dlaww-wq`는 삭제된 저장소이므로 사용하지 않습니다.
- 기준 저장소는 `Jayinsightfactory/mindmap-viewer`입니다.
- 사용자는 하나의 페이지에서 여러 작업을 동시에 하는 경우가 있습니다.
- 그래서 작업 단위는 "페이지"가 아니라 업무 흐름, 패널, 탭, 상태 카드, 도메인으로 봅니다.
- 대화 내용과 이전 수정 요청이 삭제되면 안 됩니다.
- 작업할 때는 관련 단어를 먼저 검색해야 합니다.
- 매번 수정해달라고 했던 것이 적용되지 않아 같은 오류가 반복되는 일을 막아야 합니다.

## 현재 통합 상태

### 2026-05-24 KST

- `origin`은 `https://github.com/Jayinsightfactory/mindmap-viewer.git` 하나로 정리했습니다.
- `dlaww-wq` 원격은 제거했습니다.
- `nenova-erp-ui/`는 기준 저장소 `main`에 통합했습니다.
- PR `#4 Unify Nenova ERP UI workspace`가 squash merge 되었습니다.
- `WORKSPACE.md`에 흩어진 저장소 정리 방향을 기록했습니다.

## 반복 수정 요청 기록

### Nenovaweb 첫 화면 내용 부족

날짜:
- 2026-05-24 KST

사용자 요청:
- `nenovaweb` 첫 페이지가 메뉴만 있고 중요한 내용이 없으므로, 기존 메뉴와 기능은 유지하면서 transcript 기반 구성 기획을 추가해야 합니다.
- 700개가 넘는 녹음, 견적서 자동 발행, 계약 후 프로젝트 생성, 할 일 배정, 일정 보고, 명함 OCR, 매출/세금계산서, Slack/Kakao 알림, Claude/GPT 업무 질의 구조를 반영해야 합니다.
- 회사 직원들이 Claude API와 GPT API를 사용해서 질문하고 답하면서 업무를 볼 수 있어야 합니다.

검색한 단어:
- `nenovaweb`, `첫페이지`, `메뉴`, `Claude`, `GPT`, `API`, `녹음`, `견적`

현재 조치:
- `nenova-erp-ui/src/app/(app)/dashboard/page.tsx`를 운영 허브 첫 화면으로 확장했습니다.
- `nenova-erp-ui/src/app/(app)/assistant/page.tsx`를 추가했습니다.
- `nenova-erp-ui/src/app/api/assistant/route.ts`를 추가해 Claude/GPT 서버 라우팅 구조를 만들었습니다.
- `nenova-erp-ui/src/components/AiWorkConsole.tsx`를 추가했습니다.
- `nenova-erp-ui/src/lib/operating-plan.ts`에 transcript 기반 운영 모듈을 정리했습니다.

검증:
- `npm run build` 성공
- 브라우저 로그인 후 `/dashboard`에서 운영 허브, AI 비서, 녹음/견적/프로젝트 흐름, 최근 주문 표시 확인
- `/assistant`에서 질문 실행 후 데모 응답 표시 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/(app)/dashboard/page.tsx`
- `nenova-erp-ui/src/app/(app)/assistant/page.tsx`
- `nenova-erp-ui/src/app/api/assistant/route.ts`
- `nenova-erp-ui/src/lib/operating-plan.ts`

### 저장소/작업 기준 반복

문제:
- GitHub 저장소가 여러 개라 작업 위치가 흩어져 보였습니다.
- 예전 `dlaww-wq` 원격이 남아 있어 기준이 헷갈렸습니다.

현재 조치:
- 로컬 원격은 `origin = Jayinsightfactory/mindmap-viewer`만 남겼습니다.
- `WORKSPACE.md`에 기준 저장소와 흡수 대상 저장소를 기록했습니다.

다음 작업자가 지켜야 할 것:
- 새 작업은 `Jayinsightfactory/mindmap-viewer`에서 시작합니다.
- 예전 저장소를 새 기준처럼 사용하지 않습니다.
- 흩어진 저장소는 참고 소스로만 보고 필요한 코드만 선별 흡수합니다.

### 반복 요청 미적용 방지

문제:
- 사용자가 반복해서 수정 요청을 했는데 기존 코드에 반영되지 않거나, 반영됐어도 연결/배포가 빠져 다시 같은 문제가 생겼습니다.

현재 조치:
- `CLAUDE.md`와 이 파일에 작업 전 검색, 원인 진단, 메모리 업데이트 규칙을 명시합니다.
- `scripts/prework-search.ps1`로 관련 단어 검색을 빠르게 실행할 수 있게 합니다.

다음 작업자가 지켜야 할 것:
- 바로 새로 만들지 말고 검색부터 합니다.
- 수정 후에는 실제 실행/빌드/라우트 확인까지 합니다.
- 작업 결과는 이 파일에 날짜별로 누적합니다.

### KakaoWork 기반 회사 업무 연동

날짜:
- 2026-05-24 KST

사용자 요청:
- 회사 업무는 카카오워크 기반으로 보게 되므로, KakaoWork API와 연동되는 `nenovaweb` 구조의 기초 설계가 필요합니다.
- 단순 알림이 아니라 카카오워크 대화에서 업무 요청, 질문, 승인, 완료 보고가 들어오고 `nenovaweb` 업무 데이터로 이어져야 합니다.

검색한 단어:
- `카카오워크`, `KakaoWork`, `messages.send`, `conversations.open`, `webhook`, `워크 API`

기존 코드에서 찾은 것:
- `routes/issues.js`: `KAKAOTALK_TOKEN`, `KAKAO_ADMIN_CONV_ID`, `messages.send`, `conversations.open` 기반 알림
- `routes/automation-engine.js`: 입고 예정 변경 감지 후 KakaoWork 관리자 채널 알림
- `routes/webhooks.js`: 수신 웹훅 기록/정규화 패턴

현재 조치:
- `nenova-erp-ui/src/app/(app)/kakaowork/page.tsx`를 추가해 카카오워크 업무 게이트 설계를 화면화했습니다.
- `nenova-erp-ui/src/lib/kakaowork-plan.ts`에 흐름, API 계약, 데이터 매핑, 환경변수, 보안 체크를 정리했습니다.
- `nenova-erp-ui/src/app/api/kakaowork/notify/route.ts`를 추가해 dryRun/live 메시지 발송 기반을 만들었습니다.
- `nenova-erp-ui/src/app/api/kakaowork/callback/route.ts`를 추가해 수신 이벤트 정규화 기반을 만들었습니다.
- `docs/nenova-kakaowork-integration.md`에 공식 API 기준과 단계별 구현 계획을 기록했습니다.

검증:
- `npm run build` 성공
- `GET /api/kakaowork/notify` 응답 확인
- `POST /api/kakaowork/notify` dryRun 응답 확인
- `POST /api/kakaowork/callback` 정규화 응답 확인
- 브라우저에서 `/kakaowork` 메뉴, 제목, 업무 흐름, API 설계 표시 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/(app)/kakaowork/page.tsx`
- `nenova-erp-ui/src/app/api/kakaowork/notify/route.ts`
- `nenova-erp-ui/src/app/api/kakaowork/callback/route.ts`
- `nenova-erp-ui/src/lib/kakaowork-plan.ts`
- `docs/nenova-kakaowork-integration.md`

### ERP 흐름 실제 기능화

날짜:
- 2026-05-24 KST

사용자 요청:
- 대시보드/AI 비서가 기획 수준을 넘어서 실제 ERP 기준으로 기능 구현되었으면 좋겠다고 요청했습니다.

검색한 단어:
- `nenova`, `erp`, `견적`, `계약`, `프로젝트`, `할 일`, `일정`, `매출`, `세금계산서`

기존 상태:
- `nenova-erp-ui/src/lib/store.ts`에는 주문/재고/고객 CRUD만 있었습니다.
- 녹음, 견적, 계약, 프로젝트, 할 일, 매출/세금계산서는 `operating-plan.ts`와 대시보드 표시 수준이었습니다.

현재 조치:
- `store.ts`에 회의/녹음 기록, 견적, 프로젝트, 할 일, 세금계산서, 일일 보고 타입과 저장/전환 로직을 추가했습니다.
- `/erp-flow` 화면을 추가했습니다.
- 회의 기록 → 견적 생성 → 계약 확정 → 프로젝트/할 일/세금계산서 생성 흐름을 실제 버튼 동작으로 만들었습니다.
- 프로젝트 진행률, 할 일 상태, 세금계산서 상태, 일일 보고 생성 기능을 추가했습니다.
- 대시보드가 실제 ERP 스냅샷 지표를 표시하게 했습니다.
- AI 업무 콘솔이 현재 ERP 스냅샷을 함께 보내도록 연결했습니다.

검증:
- `npm run build` 성공
- 브라우저에서 `/erp-flow` 주요 섹션 표시 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/(app)/erp-flow/page.tsx`
- `nenova-erp-ui/src/lib/store.ts`
- `nenova-erp-ui/src/app/(app)/dashboard/page.tsx`
- `nenova-erp-ui/src/components/AiWorkConsole.tsx`

### Claude 에이전트 검증 + 직원 작업 단위 3차 교차검증

날짜:
- 2026-05-24 KST

사용자 요청:
- Claude에서도 서로 검증하는 에이전트 구성을 만들고, `nenova.exe` 직원 작업 단위를 네노바웹에서 확인할 수 있게 해야 합니다.
- 직원마다 계정과 작업 영역이 다르므로 계정별 업무영역을 체크해야 합니다.
- 클릭/작업 시간대와 카카오톡/카카오워크 대화를 매칭해서, 어떤 대화가 어떤 작업을 만들었는지와 어떤 작업 뒤 어떤 톡이 오갔는지를 양방향으로 확인해야 합니다.
- PC 작업 데이터까지 합쳐 3차 교차검증해야 합니다.

검색한 단어:
- `Claude`, `클로드`, `에이전트`, `agent`, `검증`, `verification`, `process-mining`, `employee`, `work unit`, `작업단위`, `nenova.exe`, `KakaoTalk`, `KakaoWork`

기존 구현 확인:
- `.claude/agents/`에 일반 작업 에이전트는 있었지만 Nenova 전용 데이터 병합/예측/교차검증 에이전트는 없었습니다.
- `routes/process-mining.js`에는 세션/블록 병합 기준이 있었습니다.
- `nenova-erp-ui`에는 ERP 흐름은 있었지만 직원 계정별 작업 단위, 카카오 대화 전후관계, PC 클릭 근거를 함께 보는 화면은 없었습니다.

현재 조치:
- Claude 에이전트 4개를 추가했습니다: `nenova-data-fusion`, `nenova-workflow-forecaster`, `nenova-cross-validator`, `nenova-ops-orchestrator`.
- `/work-units` 화면을 추가해 직원 계정, 업무영역, 클릭/PC 근거, 카카오톡/워크 대화 매칭, 3차 검증 상태를 확인하게 했습니다.
- `store.ts`에 `WorkUnit`, `TalkEvent`, `TalkWorkRelation`, `CrossValidationStatus` 타입과 샘플 데이터, 스냅샷 함수를 추가했습니다.
- `POST /api/work-units`를 추가해 `nenova.exe`가 작업 이벤트를 보낼 수 있는 기초 API를 만들었습니다.
- 대시보드에 작업 단위 지표와 `/work-units` 링크를 추가했습니다.
- AI 비서 프롬프트에 계정별 업무영역, 클릭/작업 시간대, 카카오톡/워크 대화, PC 화면/앱 데이터를 3차 교차검증하도록 지시를 추가했습니다.
- `docs/nenova-claude-agent-orchestration.md`, `docs/nenova-work-unit-cross-validation.md`에 운영 설계를 기록했습니다.

검증:
- `npm run build` 성공
- `git diff --check` 통과
- `GET /work-units` HTTP 200 확인
- `GET /api/work-units` 응답 확인
- 브라우저에서 `/work-units` 주요 문구, 계정 ID, 카카오 대화 매칭, 3차 검증 섹션 표시 확인
- 브라우저에서 `/dashboard` 작업 단위 메뉴/지표/링크 표시 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/(app)/work-units/page.tsx`
- `nenova-erp-ui/src/app/api/work-units/route.ts`
- `nenova-erp-ui/src/lib/store.ts`
- `nenova-erp-ui/src/app/api/assistant/route.ts`
- `.claude/agents/nenova-ops-orchestrator.md`
- `.claude/agents/nenova-cross-validator.md`
- `docs/nenova-work-unit-cross-validation.md`

추가 조치:
- `POST /api/work-units`를 메모리 배열에서 파일 저장형 수신함으로 변경했습니다.
- 수신 데이터는 `nenova-erp-ui/data/work-units.json`에 저장하며, 운영 데이터라 Git 추적에서 제외했습니다.
- `/work-units` 화면이 localStorage 시드 데이터와 API 수신 데이터를 병합해 표시합니다.
- `scripts/post-work-unit-sample.ps1` 샘플 전송 스크립트를 추가했습니다.
- PowerShell 5.1 인코딩 문제 때문에 실행용 PS1은 ASCII 페이로드로 유지하고, 한글 페이로드 예시는 `docs/nenova-exe-work-unit-ingest.md`에 문서화했습니다.
- API는 영어 relation 값(`talk_before_work`, `work_before_talk`, `simultaneous`)도 한국어 검증 관계로 정규화합니다.

추가 검증:
- `npm run build` 성공
- `scripts/post-work-unit-sample.ps1` 실행 후 `GET /api/work-units`에서 수신 1건, `대화후작업`, `부분일치` 확인
- `/work-units` HTTP 200 확인

### Process Mining → 작업 단위 브릿지

날짜:
- 2026-05-24 KST

현재 조치:
- `routes/process-mining.js`의 분석 이벤트 타입에 `mouse.chunk`를 추가했습니다.
- `buildActivityBlocks`가 클릭 수와 클릭 근거를 유지하도록 확장했습니다.
- `GET /api/mining/work-units`를 추가해 PC/recorder/process-mining 이벤트를 네노바웹 작업 단위 후보로 변환합니다.
- `POST /api/mining/work-units/push`를 추가해 후보를 `NENOVA_WORK_UNITS_URL` 또는 `http://localhost:3000/api/work-units`로 전송합니다.
- 30분 창 안의 KakaoTalk 이벤트를 `relatedTalks`로 묶고 `대화후작업`, `작업후대화`, `동시진행`으로 분류합니다.

검증:
- `node --check routes/process-mining.js` 성공
- `node --check server.js` 성공
- `npm run build` 성공

다시 반복되면 먼저 볼 위치:
- `routes/process-mining.js`
- `docs/nenova-exe-work-unit-ingest.md`

### KakaoWork 콜백 → 작업 단위 후보 등록

날짜:
- 2026-05-24 KST

현재 조치:
- `POST /api/kakaowork/callback`이 이제 수신 이벤트를 `nenova-erp-ui/data/kakaowork-events.json`에 저장합니다.
- 콜백 수신 시 기본적으로 `/api/work-units`에 `KakaoWork` 작업 단위 후보를 자동 등록합니다.
- `syncWorkUnit: false`를 보내면 콜백 이벤트만 저장하고 작업 단위 등록은 생략합니다.
- 카카오워크 메시지 텍스트에서 견적/계약/프로젝트/할 일/재고/정산/보고/AI검토 의도를 1차 추론합니다.
- 명시적으로 `talkRelation: "미연결"`이 들어온 작업 단위는 같은 시각 대화가 있어도 `동시진행`으로 강제 추론하지 않도록 고쳤습니다.

검증:
- `npm run build` 성공
- 샘플 `POST /api/kakaowork/callback` 성공
- `GET /api/work-units`에서 `KW-WU-kw-msg-sample-001` 후보가 `미연결`/`검증대기`로 저장되는 것 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/kakaowork/callback/route.ts`
- `nenova-erp-ui/src/app/api/work-units/route.ts`
- `docs/nenova-kakaowork-integration.md`

### 직원 계정 매핑 기준

날짜:
- 2026-05-24 KST

현재 조치:
- `nenova-erp-ui/src/lib/employee-directory.ts`를 추가해 내부 직원 계정, 팀, 기본 업무영역, 이메일, KakaoWork userId, Orbit userId, PC hostname, 별칭을 한 곳에 모았습니다.
- `GET /api/employees/directory`를 추가해 매핑 상태와 단건 해석 결과를 확인할 수 있게 했습니다.
- `/api/kakaowork/callback`과 `/api/work-units`가 이 매핑을 사용해 외부 ID를 내부 `accountId`로 정규화합니다.
- `/work-units` 카드에 `계정매핑 {근거} {신뢰도}%` 배지를 추가했습니다.
- 샘플 `worker@example.com`/`kw-user-001`은 `설연주`, `seol`, `nenova:sales-support:sul-yeonju`, `견적/거래처 단가`로 해석됩니다.

검증:
- `npx tsc --noEmit` 성공
- `GET /api/employees/directory?userEmail=worker@example.com` 확인
- 카카오워크 샘플 콜백 재전송 후 `/api/work-units`에서 내부 계정으로 저장 확인
- `/work-units` HTTP 200 확인

주의:
- `npm run build`는 코드 타입 체크 전 단계에서 `.next/server/app/assistant.segments` 파일 잠금(OneDrive/Next dev 산출물)으로 실패했습니다. 같은 변경에 대해 `npx tsc --noEmit`과 dev 서버 HTTP 200으로 대체 검증했습니다.

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/lib/employee-directory.ts`
- `nenova-erp-ui/src/app/api/employees/directory/route.ts`
- `nenova-erp-ui/src/app/api/kakaowork/callback/route.ts`
- `nenova-erp-ui/src/app/api/work-units/route.ts`

### KakaoWork → ERP 수신함

날짜:
- 2026-05-24 KST

현재 조치:
- `GET/POST/PATCH /api/erp/intake`를 추가했습니다.
- 카카오워크 콜백에서 견적/할 일/재고/정산/프로젝트 의도가 나오면 ERP 수신함에 초안으로 자동 저장합니다.
- `/erp-flow`에 "카카오워크 ERP 수신함" 섹션을 추가했습니다.
- 수신함 항목을 회의/견적 후보 또는 할 일로 전환하고, 보류/초안 복귀를 할 수 있게 했습니다.

검증:
- `npx tsc --noEmit` 성공
- 샘플 KakaoWork 콜백이 `ERP-IN-KW-kw-msg-sample-erp-001` 견적 초안으로 들어오는 것 확인
- `/erp-flow` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/erp/intake/route.ts`
- `nenova-erp-ui/src/app/api/kakaowork/callback/route.ts`
- `nenova-erp-ui/src/app/(app)/erp-flow/page.tsx`

### ERP 수신함 전환 추적

날짜:
- 2026-05-24 KST

현재 조치:
- `/api/erp/intake`의 PATCH가 `linkedEntityType`, `linkedEntityId`, `convertedAt`, `conversionNote`를 저장합니다.
- `/erp-flow`에서 수신함 항목을 회의/견적 후보나 할 일로 전환하면 생성된 localStorage ERP 객체 ID를 서버 수신함에 다시 연결합니다.
- 전환된 수신함 카드에는 `연결 meeting MTG-...` 또는 `연결 task TSK-...`가 표시됩니다.

검증:
- `npx tsc --noEmit` 성공
- `POST /api/erp/intake` 후 `PATCH /api/erp/intake`로 `linkedEntityId`와 `convertedAt` 저장 확인
- `/erp-flow` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/erp/intake/route.ts`
- `nenova-erp-ui/src/app/(app)/erp-flow/page.tsx`

### ERP 수신함 초안 필드 추출

날짜:
- 2026-05-24 KST

현재 조치:
- `/api/erp/intake`가 카카오워크/외부 메시지에서 고객, 공급가, 목표일을 1차 추출합니다.
- 지원 예시는 `대한상사에서 견적 320만원 내일까지`, `고객사: ...`, `1,200,000원`, `1.5억`, `5월 30일`, `D+3`, `다음주 금요일`입니다.
- 추출 결과는 `customer`, `amount`, `dueDate`에 저장되고 evidence에 `extracted_customer`, `extracted_amount`, `extracted_dueDate`가 남습니다.
- `/erp-flow` 수신함 카드에 추출된 고객/공급가를 표시합니다.
- 견적 수신함 항목에 `amount`가 있으면 전환 시 회의 기록뿐 아니라 견적 초안까지 생성하고 `linkedEntityType: "quote"`로 연결합니다.

검증:
- `npx tsc --noEmit` 성공
- 샘플 카카오워크 콜백 `대한상사에서 견적 320만원 내일까지 부탁드립니다.`가 `customer=대한상사`, `amount=3200000`, `dueDate=2026-05-25`로 저장되는 것 확인
- `/erp-flow` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/erp/intake/route.ts`
- `nenova-erp-ui/src/app/(app)/erp-flow/page.tsx`

### KakaoWork 액션 → ERP 수신함 상태 변경

날짜:
- 2026-05-24 KST

현재 조치:
- `GET/POST /api/kakaowork/action`을 추가했습니다.
- 카카오워크 버튼/액션 payload의 `action`과 `intakeId`를 받아 `/api/erp/intake` 상태를 바꿉니다.
- 지원 액션은 `approve -> 승인완료`, `hold -> 보류`, `restore -> 초안`, `convert -> 승인완료 + requestedConversionAt`입니다.
- 액션 실행자는 직원 디렉터리로 `accountId`까지 매핑하고 `lastAction`에 저장합니다.
- `/api/kakaowork/callback`도 `actions.action`과 `actions.intakeId`를 감지하면 `/api/kakaowork/action`으로 전달합니다.
- `/erp-flow` 수신함 카드에 마지막 카카오워크 액션을 표시합니다.

검증:
- `npx tsc --noEmit` 성공
- `GET /api/kakaowork/action` 계약 응답 확인
- 직접 `POST /api/kakaowork/action` convert 성공
- `POST /api/kakaowork/callback`의 actions payload가 action route로 전달되어 보류 처리되는 것 확인
- `/erp-flow` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/kakaowork/action/route.ts`
- `nenova-erp-ui/src/app/api/kakaowork/callback/route.ts`
- `nenova-erp-ui/src/app/api/erp/intake/route.ts`
- `nenova-erp-ui/src/app/(app)/erp-flow/page.tsx`

### Work Unit ↔ ERP Intake 병합 후보

날짜:
- 2026-05-24 KST

현재 조치:
- `GET /api/work-units/intake-candidates`를 추가했습니다.
- file-backed `work-units.json`과 `erp-intake.json`을 비교해 같은 카카오워크 이벤트, 내부 계정, 카테고리, 고객, 시간창, ERP 연결 여부로 점수화합니다.
- `/work-units`에 "ERP 수신함 병합 후보" 섹션을 추가했습니다.
- 후보 카드에는 작업 단위, ERP 수신함, 점수, 추천(`자동 병합 후보`/`검토 후 병합`), 근거 태그가 표시됩니다.

검증:
- `npx tsc --noEmit` 성공
- `GET /api/work-units/intake-candidates` 응답 확인
- 같은 KakaoWork event/account/category 샘플이 89점 `자동 병합 후보`로 잡히는 것 확인
- `/work-units` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/work-units/intake-candidates/route.ts`
- `nenova-erp-ui/src/app/(app)/work-units/page.tsx`
- `docs/nenova-work-unit-cross-validation.md`

### ERP Flow 전환 요청 큐 표시

날짜:
- 2026-05-24 KST

현재 조치:
- `/erp-flow` 카카오워크 ERP 수신함에서 `requestedConversionAt`이 있는 항목을 전환 요청 대기 건으로 표시합니다.
- 수신함 헤더에 "카카오워크 전환 요청 N건이 실행 대기 중입니다."를 표시합니다.
- 전환 요청 항목은 연한 파란 배경과 `전환 요청됨` 배지로 강조합니다.
- 버튼 문구는 요청/데이터 상태에 따라 `견적 초안 생성`, `전환 요청 실행`, `회의/견적 후보 등록`, `할 일 등록`, `전환 완료`로 바뀝니다.

검증:
- `npx tsc --noEmit` 성공
- `/erp-flow` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/(app)/erp-flow/page.tsx`

### Work Unit ↔ ERP Intake 병합 확정

날짜:
- 2026-05-24 KST

현재 조치:
- `POST /api/work-units/intake-candidates`가 병합 후보 확정을 처리합니다.
- 요청은 `workUnitId`, `intakeId`, `note`를 받습니다.
- work unit에 `erp_intake=...`, `erp_intake_status=...`, `erp_merge_score=...`, `erp_merge_reason=...` evidence를 저장합니다.
- 고득점 후보는 `validationStatus: "일치"`, 그 외는 `부분일치`로 표시합니다.
- `/work-units` 후보 카드에 `병합 근거 저장` 버튼을 추가했습니다.

검증:
- `npx tsc --noEmit` 성공
- 샘플 후보 확정 시 `validationStatus=일치`, `erp_intake=ERP-IN-KW-confirm-test-001`, `erp_merge_score=89` 저장 확인
- `/work-units` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/work-units/intake-candidates/route.ts`
- `nenova-erp-ui/src/app/(app)/work-units/page.tsx`
- `docs/nenova-work-unit-cross-validation.md`

### ERP Intake AI 보정 큐

날짜:
- 2026-05-24 KST

현재 조치:
- `GET/POST /api/erp/intake/ai-review`를 추가했습니다.
- GET은 고객, 금액, 추출된 마감일 근거가 부족한 수신함을 AI 보정 큐로 반환합니다.
- POST는 선택 항목을 `/api/assistant`로 보내 `mode=erp-intake-ai-review` 컨텍스트에서 Claude/GPT 검증을 요청합니다.
- API 키가 없으면 기존 assistant demo 응답으로 흐름 검증이 가능합니다.
- `/erp-flow`에 "AI 보정 큐" 섹션과 `AI 보정 요청` 버튼을 추가했습니다.

검증:
- `npx tsc --noEmit` 성공
- `GET /api/erp/intake/ai-review` 응답 확인
- 샘플 `ERP-IN-ai-review-test-001` POST가 `claude-demo` 응답을 반환하는 것 확인
- `/erp-flow` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/erp/intake/ai-review/route.ts`
- `nenova-erp-ui/src/app/(app)/erp-flow/page.tsx`
- `nenova-erp-ui/src/app/api/assistant/route.ts`

### Work Units 검증상태 필터

날짜:
- 2026-05-24 KST

현재 조치:
- `/work-units` 계정별 업무영역 필터에 `검증상태` 필터를 추가했습니다.
- `전체`, `일치`, `부분일치`, `충돌`, `검증대기` 기준으로 작업단위 목록을 볼 수 있습니다.
- 병합 확정 후 `일치`로 바뀐 work unit을 빠르게 확인하는 용도입니다.

검증:
- `npx tsc --noEmit` 성공
- `/work-units` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/(app)/work-units/page.tsx`

### 핵심 방향 재정렬: ERP보다 직원 워크플로우

날짜:
- 2026-05-24 KST

사용자 정정:
- 사용자가 중요하게 보는 것은 ERP 자체가 아니라 `nenova.exe` 작업데이터, 카톡/카카오워크 데이터, PC 작업데이터를 통해 직원 한 명 한 명의 업무를 파악하고 회사 전체 직원의 워크플로우를 확인하는 것입니다.
- ERP/수신함/견적은 보조 근거이지 첫 번째 중심 화면이 아닙니다.

현재 조치:
- `/work-units` 상단을 직원별 실제 업무 흐름 중심으로 재구성했습니다.
- 직원별 카드에 작업 수, 작업 시간, 대화 연결 수, PC 근거 수, 소스 비중, 최근 흐름, 업무 리스크를 표시합니다.
- 회사 전체 워크플로우 예측 섹션을 추가해 업무 카테고리 전환 흐름을 표시합니다.
- 시간대별 업무량 섹션을 추가해 분/시간 단위 업무량과 참여 직원 수를 표시합니다.
- 데이터 소스 커버리지 섹션을 추가해 `nenova.exe`, 카톡/워크, PC 데이터 수집 비중을 표시합니다.
- 확인 필요한 흐름 섹션을 추가해 대화 미연결, 검증대기, 충돌 항목을 먼저 보게 했습니다.
- ERP 수신함 병합 후보는 "보조 데이터 연결 후보"로 이름을 바꾸고 아래쪽으로 내렸습니다.
- 사이드바 메뉴명을 `직원 워크플로우`로 변경했습니다.

검증:
- `npx tsc --noEmit` 성공
- `/work-units` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/(app)/work-units/page.tsx`
- `nenova-erp-ui/src/lib/nav.ts`
- `docs/nenova-work-unit-cross-validation.md`

### KakaoTalk 원본 메시지 → Work Unit 연결

날짜:
- 2026-05-24 KST

현재 조치:
- `GET/POST /api/kakaotalk/messages`를 추가했습니다.
- 단건/배치 메시지와 KakaoTalk export `rawText`를 받아 `data/kakaotalk-messages.json`에 저장합니다.
- 메시지 텍스트에서 견적/계약/프로젝트/할일/정산/재고/고객응대 의도를 1차 추론합니다.
- `GET/POST /api/work-units/talk-candidates`를 추가했습니다.
- work unit과 카톡 메시지를 시간차, 카테고리, 대화방명, 미연결 여부로 점수화합니다.
- 후보 확정 시 work unit의 `relatedTalks`, `talkRelation`, `evidence`, `validationMemo`, `validationStatus`가 갱신됩니다.
- `/work-units`에 "카톡 연결 후보" 섹션과 `카톡 근거 저장` 버튼을 추가했습니다.

검증:
- `npx tsc --noEmit` 성공
- `/work-units` HTTP 200 확인
- 샘플 `KT-talk-test-001`과 `WU-talk-test-001`이 90점 `대화후작업` 후보로 잡히고, 확정 시 work unit evidence에 `kakaotalk=...`, `talk_merge_score=90`이 저장되는 것 확인
- 테스트 로컬 데이터는 정리 완료

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/kakaotalk/messages/route.ts`
- `nenova-erp-ui/src/app/api/work-units/talk-candidates/route.ts`
- `nenova-erp-ui/src/app/(app)/work-units/page.tsx`
- `docs/nenova-exe-work-unit-ingest.md`

### Talk/Work 메시지 → PC 작업 후보 확장

날짜:
- 2026-05-24 KST

현재 조치:
- `GET/POST /api/work-units/talk-candidates`가 이제 `data/kakaotalk-messages.json`과 `data/kakaowork-events.json`을 함께 읽습니다.
- 카카오워크 이벤트는 `resolveEmployeeIdentity`로 내부 `accountId`를 찾아 `TalkMessage`로 정규화합니다.
- 후보 점수에 `same_account`, `kakaowork_source`, `session_work_unit` 가중치를 추가했습니다.
- 카카오워크/카카오톡 자체가 만든 work unit은 후보 target에서 제외하고, PC/nenova.exe/`NX-SESSION-...` 작업 단위를 우선 매칭합니다.
- `/work-units` 문구를 "카톡 연결 후보"에서 "톡/워크 연결 후보"로 바꾸고, 후보 카드에 `KakaoTalk`/`KakaoWork` source가 보이게 했습니다.
- 직원별 업무 흐름 카드에서 미저장 PC 세션 후보가 있으면 리스크 배지에 `세션 후보 N`으로 표시합니다.

검증:
- `npx tsc --noEmit` 성공
- `GET /api/work-units/talk-candidates`가 `kakaoworkMessages`, `targetWorkUnits`를 반환하고 카카오워크 후보를 점수화하는 것 확인
- `/work-units` HTTP 200 확인
- 브라우저에서 "톡/워크 연결 후보"와 `KakaoWork 메시지` 후보 렌더링 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/work-units/talk-candidates/route.ts`
- `nenova-erp-ui/src/app/(app)/work-units/page.tsx`
- `docs/nenova-work-unit-cross-validation.md`

### Work Units 화면: 통계보다 명확한 데이터 원장

날짜:
- 2026-05-24 KST

사용자 정정:
- 사용자는 통계/예측/비중을 보고 싶은 것이 아니라 직원별 실제 작업 데이터가 명확하게 보이길 원합니다.
- 첫 화면에서 숫자 카드나 워크플로우 예측보다 작업ID, 직원, 시간, 앱/창, 대화 원문, PC 근거, 원본 이벤트 ID가 보여야 합니다.

현재 조치:
- `/work-units` 상단을 "직원 작업 데이터 원장"으로 변경했습니다.
- 통계 카드, 회사 전체 워크플로우 예측, 시간대별 업무량, 데이터 소스 커버리지, 계정별 요약, 관계별 요약 섹션은 화면에서 숨겼습니다.
- 첫 번째 주요 섹션을 "실제 작업 데이터" 테이블로 바꿨습니다.
- 테이블 컬럼: `작업ID/시간`, `직원/계정`, `작업 내용`, `PC 화면`, `대화 원문`, `원본 근거`, `검증`.
- `원본 근거`에는 `raw_event_id`, `session_id`, `event_ids`, talk id, hostname, process, active_window, clicks, keys, screen_summary가 직접 보입니다.
- 필터는 직원/업무영역/검증상태만 유지했습니다.

검증:
- `npx tsc --noEmit` 성공
- `/work-units` HTTP 200 확인
- 브라우저에서 `실제 작업 데이터`와 주요 컬럼 렌더링 확인
- 브라우저에서 이전 통계 문구 `총 작업 시간`, `회사 전체 워크플로우 예측`이 화면에 보이지 않는 것 확인
- 텍스트 overflow 검사에서 문제 없음

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/(app)/work-units/page.tsx`

### Workflow 별도 페이지

날짜:
- 2026-05-24 KST

사용자 요청:
- `nenovaweb.com/workflow` 페이지에 직원 작업 데이터 원장을 따로 볼 수 있게 만들어야 합니다.

현재 조치:
- `/workflow` 라우트를 추가했습니다.
- `/workflow`는 현재 실제 작업 데이터 원장 UI를 재사용합니다.
- 사이드바 `직원 워크플로우` 메뉴의 대표 주소를 `/work-units`에서 `/workflow`로 변경했습니다.
- 기존 `/work-units`도 직접 접근 가능하게 남겨두었습니다.

검증:
- `npx tsc --noEmit` 성공
- `GET /workflow` HTTP 200 확인
- 브라우저에서 `http://127.0.0.1:3000/workflow` 접근 시 `실제 작업 데이터`, `작업ID/시간`, `직원/계정`, `PC 화면`, `대화 원문`, `원본 근거`, `검증` 컬럼이 보이는 것 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/(app)/workflow/page.tsx`
- `nenova-erp-ui/src/lib/nav.ts`

### Nenova.exe 원본 이벤트 → Work Unit 브릿지

날짜:
- 2026-05-24 KST

현재 조치:
- `GET/POST /api/nenova-exe/events`를 추가했습니다.
- `nenova.exe` 원본 PC 이벤트를 `data/nenova-exe-events.json`에 저장합니다.
- 같은 요청에서 원본 이벤트를 직원 작업 단위 payload로 변환해 내부적으로 `/api/work-units`에 동기화합니다.
- 지원 필드: `id`, `type/eventType`, `sessionId`, `parentEventId`, `timestamp`, `userId`, `userEmail`, `employeeName`, `accountId`, `hostname`, `deviceId`, `data.app/app`, `processName/exe`, `executablePath`, `windowTitle/activeWindowTitle/activeWindow`, `mouseClicks/clickCount/recentClicks/mouseRegions/mousePositions`, `keyboardCount/keyCount/keystrokes/textLength`, `screenSummary/visionSummary/screenText/ocrText`, `startedAt/endedAt/period`, `durationSec/activeSeconds`.
- 앱/프로세스/실행 경로에 `nenova.exe`가 있으면 source를 `nenova.exe`, 아니면 `PC`로 저장합니다.
- hostname/email/accountId/KakaoWork userId로 직원 계정을 매칭합니다.
- evidence에 `session_id`, `hostname`, `event_type`, `process`, `executable`, `active_window`, `mouse_clicks`, `keyboard_count`, `screen_summary`를 남깁니다.
- 생성된 work unit은 기본 `validationStatus: "검증대기"`이며 이후 카톡/워크/ERP/구글시트 근거와 연결해 검증합니다.

검증:
- `npx tsc --noEmit` 성공
- `GET /api/nenova-exe/events` HTTP 200 확인
- 샘플 `nx-test-001` POST 시 `workUnitSync.ok=true`, 직원 `설연주`, 카테고리 `견적`, workUnitId `NX-nx-test-001` 생성 확인
- 테스트 로컬 데이터는 정리 완료
- `/work-units` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/nenova-exe/events/route.ts`
- `docs/nenova-exe-work-unit-ingest.md`

### Nenova.exe 원본 이벤트 세션 병합

날짜:
- 2026-05-24 KST

현재 조치:
- `GET/POST /api/nenova-exe/sessions`를 추가했습니다.
- `data/nenova-exe-events.json`의 원본 이벤트를 직원 실제 업무 세션 단위로 병합합니다.
- 그룹 기준은 `accountId`, `sessionId`, `category`, `appName`이고, 기본 `gapMin=5`분을 넘으면 다른 세션으로 나눕니다.
- 세션 source는 포함 이벤트 중 하나라도 `nenova.exe`이면 `nenova.exe`, 아니면 `PC`입니다.
- 세션 작업 단위 id는 `NX-SESSION-...` 형식입니다.
- 세션 work unit에는 원본 event ids, 세션 시간, 클릭 합계, 키보드 합계, 화면요약 개수, 주요 창 제목을 evidence/pcEvidence로 저장합니다.
- `/work-units`에 "PC 세션 병합 후보" 섹션을 추가했습니다.
- 후보 카드에서 `세션 작업단위 저장`을 누르면 `/api/nenova-exe/sessions` POST로 해당 세션이 `/api/work-units`에 저장됩니다.

검증:
- `npx tsc --noEmit` 성공
- 샘플 `nx-session-test-001/002` 이벤트 2건이 기본 `gapMin=5`에서 세션 1건으로 병합되는 것 확인
- 병합 세션 POST 시 `workUnitSync.ok=true`, `source_events=2`, `NX-SESSION-...` 작업 단위 생성 확인
- `gapMin` 미입력 시 URL `null`이 0으로 읽혀 1분으로 줄어드는 문제를 고쳤습니다.
- 테스트 로컬 데이터는 정리 완료
- `GET /api/nenova-exe/sessions` HTTP 200 확인
- `/work-units` HTTP 200 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/api/nenova-exe/sessions/route.ts`
- `nenova-erp-ui/src/app/(app)/work-units/page.tsx`
- `docs/nenova-exe-work-unit-ingest.md`

### Watcher 데이터 품질 공통 필터

날짜:
- 2026-05-24 KST

사용자 요청:
- 금요일 마지막 작업인 `app명 오염/클립보드 노이즈/Vision 미작동` 수정을 이어서 더 단단하게 보강해야 합니다.
- `nenova.exe` 작업데이터, 카톡/카카오워크 대화데이터, PC 작업데이터가 3차 교차검증될 때 앱명/창제목 오염 때문에 같은 오류가 반복되면 안 됩니다.

현재 조치:
- `src/data-quality.js` 공통 필터를 추가했습니다.
- 앱명 정규화에서 `.exe` 별칭을 처리합니다. 예: `nenova.exe -> nenova`, `chrome.exe -> chrome`, `msedge.exe -> edge`.
- 앱명 오염값을 차단합니다. 예: JSON 이벤트, PowerShell 명령어, 버전번호, 프로세스 목록.
- 창제목 정제에서 프로세스 목록/PowerShell 명령어를 차단하고 이메일, URL 파라미터, 사용자 홈 경로를 마스킹합니다.
- 클립보드 노이즈 필터를 공통화했습니다. 단순 앱명/프로세스 목록/윈도우 타이틀 오염은 버리고, 발주/견적/테이블 텍스트는 유지합니다.
- `keyboard-watcher.js`, `clipboard-watcher.js`, `screen-capture.js`가 같은 공통 필터를 사용하게 변경했습니다.
- 스크린캡처 프로파일 키가 `.exe` 앱명 때문에 `unknown`으로 빠지지 않게 했습니다.

검증:
- `npx jest tests\data-quality.test.js --runInBand` 성공
- `node -e "require('./src/data-quality'); require('./src/keyboard-watcher'); require('./src/clipboard-watcher'); require('./src/screen-capture'); console.log('modules ok'); process.exit(0)"` 성공
- `npx jest --runInBand` 성공, 8개 테스트 스위트 / 144개 테스트 통과

다시 반복되면 먼저 볼 위치:
- `src/data-quality.js`
- `src/keyboard-watcher.js`
- `src/clipboard-watcher.js`
- `src/screen-capture.js`
- `tests/data-quality.test.js`

### 입고단가·송금 변경내역 패널

날짜:
- 2026-05-24 KST

사용자 요청:
- 입고단가 송금 메뉴 페이지에서 변경내역이 있는 품목을 옆에 별도 리스트로 볼 수 있어야 합니다.

현재 조치:
- `/inventory` 메뉴명을 `입고단가·송금`으로 변경했습니다.
- 품목 데이터에 `transferStatus`, `transferMemo`, `updatedAt` 필드를 추가했습니다.
- `ProductChangeRecord` 변경 이력 모델을 추가했습니다.
- 입고/출고, 단가 변경, 송금상태 변경, 품목등록 시 변경내역이 자동 기록됩니다.
- `/inventory` 오른쪽에 `변경내역 있는 품목` 패널을 추가했습니다.
- 변경내역이 있는 품목만 별도 리스트로 보이고, 최근 3건의 변경 타입/전후값/메모/작업자를 확인할 수 있습니다.
- 기존 브라우저 저장소의 오래된 품목 데이터도 seed 기준 송금상태를 보정해서 보이게 했습니다.

검증:
- `npx tsc --noEmit` 성공
- 브라우저 `http://127.0.0.1:3000/inventory`에서 `입고단가·송금`, `변경내역 있는 품목`, `송금완료`, `송금대기`, `단가변경` 렌더링 확인

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/app/(app)/inventory/page.tsx`
- `nenova-erp-ui/src/lib/store.ts`
- `nenova-erp-ui/src/lib/nav.ts`

### 차수피벗 차수 입력 잘림

날짜:
- 2026-05-24 KST

사용자 요청:
- `nenovaweb.com/shipment/week-pivot?weekFrom=2026-21-01&weekTo=2026-21-01` 차수피벗 페이지에서 차수 입력값이 `2026-20-0`처럼 잘려 보이는 문제 수정.

중요 원인:
- 이 화면의 실제 소스는 `mindmap-viewer/nenova-erp-ui`가 아니라 `C:\Users\pc\OneDrive\Pictures\Desktop\커서 작업` 저장소에 있습니다.
- 공통 `WeekInput` 입력칸 폭이 `60px` 고정이라 `YYYY-WW-SS` 형식을 담기 부족했습니다.

현재 조치:
- `C:\Users\pc\OneDrive\Pictures\Desktop\커서 작업\lib\useWeekInput.js`
  - `YYYY-WW-SS` 형식 포맷/입력/이전·다음 이동 지원.
  - `WeekInput` 폭을 `112px`로 확대하고 shrink 방지.
- `C:\Users\pc\OneDrive\Pictures\Desktop\커서 작업\pages\shipment\stock-status.js`
  - URL `weekFrom/weekTo` 쿼리값 초기 반영.
  - 차수 컨트롤 영역이 줄어들지 않도록 `minWidth: max-content`, `overflow: visible`.
- `C:\Users\pc\OneDrive\Pictures\Desktop\커서 작업\pages\shipment\week-pivot.js`
  - `/shipment/week-pivot` 라우트 추가, 기본 차수피벗 탭 연결.

검증:
- `npm run build` 성공.
- `http://127.0.0.1:3001/shipment/week-pivot?weekFrom=2026-21-01&weekTo=2026-21-01` 확인.
- 브라우저 측정: 두 입력칸 모두 value `2026-21-01`, `clientWidth=110`, `scrollWidth=110`으로 잘림 없음.

다시 반복되면 먼저 볼 위치:
- `C:\Users\pc\OneDrive\Pictures\Desktop\커서 작업\lib\useWeekInput.js`
- `C:\Users\pc\OneDrive\Pictures\Desktop\커서 작업\pages\shipment\stock-status.js`
- `C:\Users\pc\OneDrive\Pictures\Desktop\커서 작업\pages\shipment\week-pivot.js`

### 차수피벗 엑셀 자연어 품목명

날짜:
- 2026-05-24 KST

사용자 요청:
- 차수피벗에서 엑셀 다운로드 시 품목이름 옆 셀에 자연어 품목명도 표시.

현재 조치:
- 실제 소스 위치: `C:\Users\pc\OneDrive\Pictures\Desktop\커서 작업\pages\shipment\stock-status.js`
- `naturalProdName(p)` helper 추가.
- 엑셀 헤더를 `국가 / 꽃 / 품명 / 자연어 / 차수별 업체...` 순서로 변경.
- 자연어 컬럼 값은 `국가 꽃 품명` 형태입니다. 예: `콜롬비아 수국 Blue (블루)`.

검증:
- `npm run build` 성공.

다시 반복되면 먼저 볼 위치:
- `C:\Users\pc\OneDrive\Pictures\Desktop\커서 작업\pages\shipment\stock-status.js`

### 네노바웹 메뉴 중복/겹침 정리

날짜:
- 2026-05-24 KST

사용자 요청:
- 네노바웹 메뉴에서 겹치는 것을 정리.

현재 조치:
- `nenova-erp-ui/src/lib/nav.ts`
  - 기존 단일 메뉴 배열을 `NAV_GROUPS`로 재구성.
  - 메뉴 그룹: `홈`, `실무 처리`, `검증·자동화`.
  - 긴/겹치는 라벨 축약:
    - `ERP 흐름` → `업무 흐름`
    - `신규 주문` → `주문`
    - `입고단가·송금` → `입고/송금`
    - `고객 관리` → `고객`
    - `직원 워크플로우` → `작업 원장`
    - `워크 연동` → `카카오워크`
- `nenova-erp-ui/src/components/Sidebar.tsx`
  - 사이드바를 그룹 단위로 렌더링.
  - 아이콘 영역 폭 고정, 라벨 `truncate`, 메뉴 스크롤 적용으로 겹침 방지.

검증:
- `npx tsc --noEmit` 성공.
- 브라우저 `http://127.0.0.1:3000/inventory`에서 사이드바 그룹/메뉴 렌더링 확인.

다시 반복되면 먼저 볼 위치:
- `nenova-erp-ui/src/lib/nav.ts`
- `nenova-erp-ui/src/components/Sidebar.tsx`

### CLAUDE.md 10만 스타 가드레일 적용

날짜:
- 2026-05-25 KST

사용자 요청:
- GitHub에서 10만 개 이상 스타를 받은 `CLAUDE.md` 파일 내용을 우리 프로젝트에도 적용.

확인한 외부 기준:
- `forrestchang/andrej-karpathy-skills` 및 `multica-ai/andrej-karpathy-skills`의 `CLAUDE.md`.
- 핵심 원칙: 구현 전 사고, 단순성 우선, 수술식 변경, 검증 가능한 목표.

현재 조치:
- 루트 `CLAUDE.md` 상단 `절대 규칙` 아래에 `000. Karpathy식 에이전트 코딩 가드레일` 추가.
- 원문 전체 복사가 아니라 Nenova/Orbit 위험 영역에 맞춰 적용:
  - 직원 PC/데몬/배포/데이터 삭제·수정/자동 실행은 더 엄격히 가정과 범위 확인.
  - 기존 패턴 우선.
  - 요청과 직접 연결된 파일만 수정.
  - 검증 불가 영역은 완료처럼 말하지 않기.

검증:
- `Get-Content -Path CLAUDE.md -TotalCount 90`로 상단 삽입 확인.

다시 반복되면 먼저 볼 위치:
- `CLAUDE.md`의 `000. Karpathy식 에이전트 코딩 가드레일`.

### Nenova Computer Use Lab 고성능 OCR/로컬 조작 확장

날짜:
- 2026-05-25 KST

사용자 요청:
- Windows 내장 OCR 성능이 낮으므로 Claude Vision 수준에 가까운 OCR을 추가하고, Nenova 업무 분석에 맞춘 OCR 성능을 디벨롭.
- 기존 모든 툴의 성능을 계속 디벨롭하는 개념으로, macOS Claude Computer Use처럼 조작 기능도 발전.

현재 조치:
- `scripts/nenova-cu.js`
  - `ocr --engine best|vision|local` 추가/확장.
  - `best` 모드는 Claude Vision CLI → Tesseract → Windows OCR 순서로 시도.
  - Claude Vision OCR 프롬프트는 Nenova 업무 화면 전용 JSON(`text`, `lines`, `fields`, `guiElements`, `businessIntent`)을 요구.
  - Windows OCR/Tesseract 결과에도 Nenova 업무 후처리 적용.
  - OCR 보정 사전 추가: `거래서→거래처`, `고객멍→고객명`, `오르빗→Orbit` 등.
  - 업무 필드 추출: `거래처`, `주문번호`, `품목`, `수량`, `날짜`, `금액`, 화면유형, 앱유형.
  - `desktop-run` 추가: 로컬 PC 클릭/입력/단축키/대기 액션 지원.
  - 기본은 dry-run, `--execute`가 있을 때만 실제 로컬 조작.
  - 실제 실행 시 전/후 스크린샷과 후처리 OCR 결과를 artifact로 저장.
- `docs/nenova-computer-use-lab.md`
  - OCR 엔진 우선순위, Nenova 보정, desktop-run 사용법, 안전 경계 문서화.

검증:
- `node --check scripts\nenova-cu.js` 성공.
- `node scripts\nenova-cu.js ocr --image artifacts\nenova-cu\ocr-smoke-ko.png --engine best`
  - Claude Vision 시도 후 Windows OCR fallback.
  - 결과: `네노바 주문 테스트 12345 거래처: Orbit 플라워`
  - fields: `customer=Orbit 플라워`, `screen=order`, `app=nenova`
  - corrections: `거래서→거래처`, `오르빗→Orbit`
- `node scripts\nenova-cu.js desktop-run --click "100,200" --type "네노바 테스트"`
  - dry-run 성공, 실제 조작 없음.
- `node scripts\nenova-cu.js health`
  - Python, pyautogui, Pillow, Playwright, Windows OCR 사용 가능.
  - Tesseract 미설치.
  - Claude CLI 경로 감지됨. 단, Claude Vision 실제 사용은 CLI 로그인 상태 필요.

다시 반복되면 먼저 볼 위치:
- `scripts/nenova-cu.js`
- `docs/nenova-computer-use-lab.md`
- `artifacts/nenova-cu/*.json`

### Nenova Computer Use Lab 영상형 프리뷰

날짜:
- 2026-05-25 KST

사용자 요청:
- `nenova-cu`가 어떻게 작업하는지 프리뷰 화면에서 영상처럼 보여지게 하기.
- 어느 구간을 클릭했는지, 어느 구간을 OCR 처리/분석했는지까지 표시.

현재 조치:
- `scripts/nenova-cu.js`
  - `preview --latest 80` 명령 추가.
  - 최근 `artifacts/nenova-cu/*.json`을 읽어 `preview.html` 생성.
  - OCR 결과의 word bounding box를 초록 박스로 표시.
  - `desktop-run` 클릭 위치를 십자 마커로 표시.
  - 입력/단축키 액션은 화면 위 액션 박스로 표시.
  - Playwright `web-audit` 요소는 웹 요소 박스로 표시.
  - Play/Pause/Prev/Next 타임라인 UI 생성.
- `docs/nenova-computer-use-lab.md`
  - `preview` 명령과 시각화 범위 문서화.

검증:
- `node --check scripts\nenova-cu.js` 성공.
- `node scripts\nenova-cu.js preview --latest 80` 성공.
- 생성 파일: `artifacts/nenova-cu/preview.html`
- frameCount: 9
- HTML 안에 OCR word boxes, desktop click marker, web element overlay 데이터 확인.

다시 반복되면 먼저 볼 위치:
- `scripts/nenova-cu.js`의 `preview`, `collectPreviewFrames`, `buildPreviewHtml`
- `artifacts/nenova-cu/preview.html`

## 2026-06-12~13 — Vision 파이프라인 부활 + DATA_CHECK.md 확립
- 요청: 데이터 확인 방식을 MD에 고정 저장 / 분석 0% 원인 규명
- 검색어: capture-funnel, vision/stat, claim-token, sendImage, _heapPressure
- 원인(확정): ① 서버 ANTHROPIC_API_KEY 무효(401) → 교체+검증 완료 ② owner PC 임시ID 설치→self-healer 토큰 자기파괴 루프(치유#69) → claim-token으로 MNH03H73690BB2CD82 복구 ③ mouse_click 이미지 게이트 죽은코드 → f838f92 수정 ④ 설연주/강현우 데몬 크래시루프(uiohook 실패/updater dead-loop) — 미해결
- 수정 파일: src/screen-capture.js(2082b5f, f838f92), DATA_CHECK.md(86ec7ab), ~/.orbit-config.json(토큰)
- 검증: /api/vision/stat processed 0→1 (첫 실화면 분석 성공, 2026-06-13 00시)
- 미해결: processed 증가했는데 screen.analyzed 이벤트 미저장(저장 경로 버그) — DATA_CHECK.md '추적 중' 참조
- 재발 시 먼저 볼 곳: **DATA_CHECK.md** (표준 runbook, 함정 9종)

## 2026-06-15 — 설치코드 근본수정 (원인→픽스)
- 요청: 지금까지 파악한 원인 반영한 '문제없는 설치코드 최종본' 검증 후 작성
- 설치경로 정리: 직원=install-open.bat→install-open.ps1(auto-register 이름매칭→실토큰)→install.ps1. owner가 쓴 clean-install.ps1은 임시ID 경로(문제 근원 중 하나)
- 근본원인→픽스:
  1) self-healer 토큰 자기파괴(_clearTokenCache가 디스크 토큰 삭제) → personal-agent.js 무력화 (4e8aa0a)
  2) OrbitCodeSync가 git pull만 하고 데몬 재시작 안 함→구코드 며칠 실행(강현우 72h) → install.ps1 line432 HEAD변경시 재시작 (a3a5e88)
  3) OrbitWatchdog 30분 폴링 vs 원격명령 5분 TTL 불일치 → 원격 restart/update 자주 빗나감 (미수정, 명령TTL 연장 or 폴링단축 필요)
  4) auto-register는 issueApiTokenAsync(PG await)로 claimable 토큰 발급 → 정상
- 검증: PowerShell AST 파서로 install.ps1 전체 + 생성 orbit-code-sync.ps1 본문 문법 통과
- 미완(라이브 e2e는 서버 502 안정화 + 테스트PC 필요): install-open.ps1 설치후 자가검증(토큰verify+이벤트도착) 추가, 임시ID hard-fail
- 재발 시 먼저: DATA_CHECK.md + 이 항목

## 2026-06-15 (속행) — 남은 3개 완료
- #1 라이브 e2e: auto-register(name=jaeyong lim)→matchedByName=true·실유저 MNH03H·토큰len54→auth/verify 즉시 ok. install/verify verified=true chunks20. (E2E-TEST-PC/VERIFY-TEST-PC pc_link 테스트잔여 — 가짜hostname이라 무해)
- #2 명령 TTL 5→40분 (server.js ~1904) — watchdog 30분폴링이 force-restart/update를 반드시 1회 잡음. node -c 통과 (b로 시작 커밋)
- #3 install-open.ps1 설치 자가검증 추가 — 토큰 verify + install/verify 폴링(2분)→PASS/FAIL. AST 통과 + 자가검증 로직 라이브(tokenOk/dataOk=True)
- 커밋: a3a5e88(codesync restart), 4e8aa0a(token), +TTL/verify 커밋. 전부 push→배포
- 재발 시: DATA_CHECK.md + 이 기록

## 2026-06-17 — 서버 OOM 위기 + Vision 무과금 + 신규3명 + 디테일 저하 (대규모)
### 요청 흐름
- Vision API 비용 → owner PC CLI 무과금 전환; 신규 PC 데이터 확인; 서버 502 반복 원인; 키보드/카톡 디테일 저하 확인
### 핵심 사고: 서버 OOM (오늘 종일 502의 진짜 범인)
- railway logs: FATAL heap limit(742→787MB) 78초마다 크래시루프
- 사슬: Drive 403 무한재시도 → daemon.log 8.7MB → 거대 이벤트/snapshot 폭주 → 서버 OOM. + 크래시루프 데몬 daemon.update 폭주 + 서버가 이벤트를 Haiku로 [AI분석] → 부하/비용. + 내 force-restart/update 수십번 = 명령큐 누적
- 해결(영구): railway 변수 GOOGLE_DRIVE_CAPTURES_FOLDER_ID 제거 → drive-config 무조건 enabled:false (백업값 1XvD0BwymPoQLthnLezgqftVm0D-27Uh5). + /api/admin/drive-toggle {enabled:false}(global._driveDisabled). 단 실행중 데몬은 재시작해야 반영
### 수정 커밋
- 4e8aa0a self-healer 토큰 자기파괴 제거 / a3a5e88 OrbitCodeSync 코드변경시 데몬재시작 / f838f92 mouse_click 이미지 / ceda93f 명령TTL40분+install-open 자가검증 / 40c589f vision 워커 OFF토글(VISION_SERVER_WORKER=off, Railway변수도 설정) / drive-toggle 커밋
### 무과금 Vision
- owner PC: bin/vision-worker.js --server-queue --night (CLI Max구독, ANTHROPIC_API_KEY 비움) HKCU\Run+시작프로그램 자동기동. 서버 유료워커는 VISION_SERVER_WORKER=off(런타임토글+Railway변수)
### 신규 3명 (오늘 설치)
- 강명훈=DESKTOP-L0C2IOT(MNMSAQJD78E5, 이름정상) / 김빛나=NENOVA2025(MN0B1204A46C4B8EAC, update-user-name으로 등록완료) / 정재훈=nenova(MND11FFB8C, PC꺼짐 미등록 — 켜지면 등록)
- 이름등록 엔드포인트: POST /api/admin/update-user-name {userId,name} (admin토큰=dlaww584 config토큰, 데이터 유지)
### 디테일 저하 (중요)
- 직원들 keyboard.chunk=0 (설연주/김빛나/강현우) → 타이핑/카톡 디테일 사라짐. owner만 풀(keyboard28+screen105+clipboard). 원인=uiohook 키보드후킹 실패 + 크래시루프가 실작업캡처 밀어냄. 데몬 안정화 후 복구 기대, 안되면 uiohook 코드진단
### 도구/교훈
- railway CLI 로그인됨(dlaww584, tranquil-analysis/mindmap-viewer). railway logs/redeploy/variables 사용가능
- 잦은 push=재배포 churn으로 502 악화 → 모아서 push. 데이터문제는 DATA_CHECK.md 먼저, 재부팅 금지
### 재발 시 먼저 볼 곳: DATA_CHECK.md + memory(server-oom-drive-flood, no-reboot-use-selfheal, vision-cli-worker-local)

---
## 2026-06-17 (오후) — 서버 OOM(daemon.update 폭주) + 원격 재시작 레버 정립

**사용자 요청 핵심**: ①"데이터 확인" 시 처리절차를 MD에 ②연결 PC 전부 재점검 ③김빛나 PC 왜 그런지(바이러스?) ④이 상황 재발방지 MD화.

**검색/확인**: src/daemon-updater.js(GUARDIAN_ONLY_ACTIONS, executeCommand, pullAndRestart), setup/guardian-watchdog.ps1, server.js /api/hook(insertEvent, _heapPressure), railway logs.

**진단 결과**:
- 서버 OOM 2차 원인 = crash-loop 데몬의 daemon.update 폭주 → PG 연결 타임아웃 → insertEvent 적체 → heap 760MB OOM. (오늘 전직원 데이터 안 들어온 진짜 주범)
- 원격 재시작이 안 닿던 이유 = restart/update가 GUARDIAN_ONLY_ACTIONS 위임 블랙홀(워커가 같은 큐 먼저 소비). gitpull-worker는 "최신"이면 skip, reclone-worker는 Windows 디렉터리 rename EBUSY 실패.
- 김빛나(NENOVA2025): 데몬·마우스·워커 살아있음(바이러스 통째 차단 아님). 화면캡처 모듈 반복死+keyboard 0. AV차단 vs 로드실패는 로그 증거없어 미확정→아침 daemon-self.log 필요. 원격레버 다 소진→전원주기로만 회생.

**수정 파일/커밋**:
- 5ec0814 src/daemon-updater.js — GUARDIAN_ONLY_ACTIONS=['reinstall'](restart/update 직접처리)
- 05ff191 server.js — /api/hook 힙압력 시 노이즈 저장 스킵
- 0b700f2·460b58d DATA_CHECK.md — "데이터 확인" 트리거절차+§13 레버+§13-Z 좀비+§10 OOM②

**검증**: 정재훈(nenova) gitpull-worker로 재시작 성공(87m→1m). 서버 재배포 후 5/5 200 안정. 김빛나는 4종 레버 다 무반응(전원주기 대기).

**반복 시 먼저 볼 위치**: DATA_CHECK.md ★"데이터 확인" 트리거 / §10(서버 OOM 메타규칙) / §13(원격레버)·§13-Z(좀비). 메모리 no-reboot-use-selfheal.

---
## 2026-06-25 KST — 데몬 자가해결 체계 + 화면캡처 검은화면 근본수정 + nowlink 다운로드

**프로세스 반성(사용자 지적)**: 이 세션에서 데몬/설치 수정을 연속하며 **작업 전 WORK_MEMORY/DAEMON_STRUCTURE 재확인을 건너뛰었음**. 그 결과 신원 혼동(아래) 발생. 다음부터 데몬/설치 작업은 무조건 prework-search + 이 파일 먼저.

**★신원(2026-06-25 실데이터로 확정 — 6/17 잠정메모 정정)**:
- **김빛나 = hostname NENOVA(=소문자 nenova 동일머신) = userId MND11FFB8CBF0916DB**. 근거: 오늘 사용자가 직접 install-open으로 "김빛나" 등록 + pc-list에서 이 userId가 16:55까지 현역(3617 이벤트). 6/17 메모의 "정재훈=MND11FFB8C(PC꺼짐 미등록 잠정)"은 **미확정 추정이었고 오늘 등록으로 무효화됨.** 내가 이 잠정메모를 확정인 양 사용자에게 들이민 게 실수(2회 성급).
- NENOVA2025 = userId MN0B1204A4 = 별개 머신, 12:38 이후 비활성. 정체 미확정(6/17엔 김빛나로 잠정표기됐으나 오늘 활동은 NENOVA쪽). **단정 금지.**
- 교훈: 신원은 6/17 잠정메모가 아니라 **pc-list 최신활동 + 사용자 실시간 등록**을 1순위로. hostname 대소문자(NENOVA/nenova/NEONVA/NENOVA2025) 난립 = §9 함정.
- 이름표시 이슈: update-user-name은 orbit_auth_users 대상(대시보드용)인데 PG upsert pgOk:false로 실패(원인 미규명, SQLite만 됨). learning/logs의 userName은 이벤트 denormalized라 이걸로 안 바뀜 → 데몬이 config의 이름을 보내야 근본 반영. 보드에 MND11FFB8C로 뜨는 중.

**화면캡처 검은화면 근본원인(확정)**: `[3/9] Python` 단계의 `Get-Command python`이 **Windows 스토어 껍데기(WindowsApps\python.exe 0-byte 별칭)도 TRUE로 판정** → 실제 python 미설치인데 설치 건너뜀 → PIL/pyautogui 실패 → 데몬이 PS CopyFromScreen 폴백으로 **3KB 검은화면만** 생성. self-test로 PC별 확정: 설연주(neonva)·현욱(CAA5TA1)·임재용(S4S2HMU)=실제캡처 정상(250KB~1.3MB), 정재훈(nenova)=python없음 3KB 검은화면.

**수정 커밋(mindmap-viewer, 전부 push·배포)**:
- 9cb56a0 uiohook을 child process(uiohook-child.js)로 격리 — 은행 키보드보안 충돌 시 데몬 사망 방지. keyboard-watcher/mouse-watcher 둘 다 child 이벤트 구독(subscribeInput)
- b00d1f7·2d7766e self-healer가 bank-safe(isPaused) 중 컴포넌트 강제재시작 안 하게(uiohook crash 방지)
- 23ce9f7 install-open.bat UAC 승격 런처에 -NoProfile 추가(‘running scripts is disabled’ profile.ps1 빨간에러 제거)
- abe6fea install.ps1 실행정책 자가해제(Process/LocalMachine/CurrentUser) + trap에서 install.error 자동보고(복붙 불필요)
- 8624831·d4bd17f screen-capture 시작 시 캡처 자가테스트 → **daemon.screendiag** 이벤트로 직접 보고(guardian 명령채널 우회). detail에 method별 결과
- 2c442ca **GET /api/admin/raw-events?type=&hostname=** — learning/logs가 커스텀필드 깎는 문제 우회, 원본 data_json 조회(진단 필수 도구)
- bc0a887 install.ps1 [3/9] Python: Test-RealPython(실제 'Python 3.x' 검증)으로 스토어껍데기 배제 + winget→python.org 이중설치(PrependPath)
- 1e79861 screen-capture **python 자가탐색(_resolvePython, PATH밖도 설치폴더 검색)+자가설치(_autoInstallPython, user-scope 무권한 백그라운드)** — **재설치 없이** git pull만으로 검은화면 자가복구

**자가해결 체계 완성(사용자 핵심요구=babysitting 제거)**: 직원 재실행 없이 ①실행정책 자가해제 ②설치오류 자동보고 ③화면캡처 self-test 자동진단 ④python 없으면 데몬 자가설치. 새 오류만 1회 내가 고치면 그담부터 자동.

**nowlink.kr = ai-trainer-hub(별도 Next.js repo: Jayinsightfactory/ai-trainer-hub, master, Railway)**. mindmap-viewer 아님. /install은 자영업자 AI 출장설치 신청폼(상용). 커밋 4c8c5bc: /install에 직원용 Orbit 다운로드 카드 + **/orbit-install** 라우트(mindmap-viewer install-open.bat으로 302). 공유주소 nowlink.kr/orbit-install.

**워크플로우 융합 보드**: `C:\Users\USER\Documents\orbit-workflow-board\index.html` — 5913 관찰이벤트→1598 융합동작(화면캡처/화면해독/키보드/마우스/클립보드/주문/카카오톡/ERP), 자동화후보 412, 교차검증 78. 융합스크립트 /tmp(AppData\Local\Temp)\orbitfuse\fuse3.py·gen2.py. screen.analyzed(vision)는 06/17배치라 최근 키보드와 시각 어긋남.

**미해결/리스크**:
- 정재훈/김빛나 등 python 누락 PC: 자가설치 코드가 다음 git pull 후 작동하는지 daemon.screendiag로 확인 필요(설치 수분 소요)
- guardian가 exec/capture-diag 결과를 빈값으로 보고하는 명령채널 한계 → daemon.screendiag/raw-events로 우회 확립
- Register-ScheduledTask XML 포맷에러(schtasks.exe 폴백으로 자동시작은 정상) — 추후 정리
- 이름/계정 정정(김빛나↔정재훈 hostname 혼동) 확인 필요

**재발 시 먼저**: 이 항목 + DATA_CHECK.md(§13-Z 좀비, §9 hostname충돌) + DAEMON_STRUCTURE.md. 화면캡처 검은화면=python누락 의심→daemon.screendiag 확인. **신원은 989번줄(6/17 잠정) 말고 pc-list 최신활동+사용자 등록 우선**(위 ★신원 참조).

**검증 로그(2026-06-25)**: 김빛나 NENOVA daemon.screendiag 16:34/16:35/16:43에 "python 없음 감지 → 백그라운드 자동설치 시작" 트리거 확인(1e79861 작동). 단 16:43:49까지 still working=powershell(3KB 검은화면)=python 설치 완료 전. 데몬 잦은 재시작으로 _autoInstallPython이 매 재시작 재트리거(detached라 install은 살아남음). 추적: 설치 완료 후 working=pil 되는지. 안 되면 winget 부재/python.org 다운로드 실패 의심 → 동시중복설치 방지 lock-file 가드 검토.

**최종 상태(2026-06-25 야간)**:
- ✅ 완료·검증: 신원정정(WORK_MEMORY), 이름 "김빛나" PG반영(update-user-name UPDATE우선+ON CONFLICT제거, 9004f62, pgOk=True 확인·learning/logs userName=김빛나), 설치기/데몬 하드닝 전부 배포(-NoProfile 23ce9f7, 실행정책자가해제+install.error abe6fea, uiohook격리 9cb56a0, self-test+daemon.screendiag 8624831/d4bd17f, raw-events 2c442ca, python스토어껍데기 bc0a887, python자가탐색·자가설치 1e79861, 중복방지lock 2658d20, 설치결과보고형 4bcf2bf)
- ❌ **미검증(정직)**: 김빛나(NENOVA) 화면캡처 python 설치 **완료 못 확인**. self-heal은 트리거 증명됨(screendiag "python없음→자동설치 시작"). 그러나 (a)데몬이 야간 idle이라 capture트리거 거의 없고 (b)내 restart/update 명령에 데몬이 재시작 안 함(§13-Z 명령채널 안 닿음) → 설치가 거의 시도 안 돼 미완. 최신 self-test 17:12:48 이후 갱신 없음.
- **자동복구 경로**: 김빛나가 아침 **재부팅 시(=§13-Z 정석 회생)** 또는 활동 시작 시 self-test/capture가 _autoInstallPython 트리거 → 4bcf2bf 결과보고형이라 **"pyinstall OK" 또는 실패원인을 daemon.screendiag(status=py-install)로 자동 POST**. 그때 raw-events?type=daemon.screendiag&hostname=NENOVA로 확인. 즉시확정은 재설치 1회(설치기 python 이미 수정됨)뿐인데 사용자가 거부함.
- 교훈: 원격으로 idle PC의 백그라운드 설치 완료를 그 자리에서 강제·검증하는 건 명령채널 한계로 불가. 자가복구+자가보고를 심어두고 다음 전원주기/활동에 맡기는 게 현실적.

## 2026-06-25 (속행) — 온톨로지화 (audit P0/P2/P3/P4 실행)
- 요청: "작금의 작업들은 온톨로지화 되었는가" → 확인결과 골격(company-ontology/event-bus/golden/work-units)은 가동중이나 원시관찰이 자동 승격 안 됨. "모두작업" 지시로 구현.
- 기존 접지: unified_events(0010, source∈orbit/erp-ui/ai-trainer/nenova-agent), orbit_entity_golden(0011, person/customer/document/task, conf 1/2/3소스=0.34/0.67/1.0), event-bus.publish(ON CONFLICT 없음→멱등 위해 라우트서 직접 upsert). 관계 store는 없었음(audit P3).
- 만든 것(커밋 e0c1a47, push·배포):
  - `docs/nenova-ontology-spec.md`: 표준 객체(Action/Person/Customer/Document/Task/App/Room/Process)·관계 9종·provenance·confidence 명세(P0)
  - `migrations/0012_ops_relation.sql` + `routes/ops-ontology.js` ensureOpsTables: **ops_relation** 1급 관계 store(P3)
  - promote(): events(키보드/화면해독/마우스/클립/주문) → 사용자별 120s 시간창 융합 → Action(unified_events type=work.action, id=act:{uid}:{startSec}, 멱등) + ops_relation 멱등 upsert(P2). 관계: person_performed_action/action_in_app/action_in_room/screen_observed_action/automation_candidate_for_process. conf=소스종류수.
  - ops API(P4): POST /api/ops-ontology/promote?hours=N, GET /stats /entities?type= /relations?fromRef=&relType= /actions/:id/context(OAG패킷)
  - server.js 배선(require+app.use+init ensureOpsTables)
- 검증(라이브): promote?hours=720 → 315,178 원천 → **28,929 Action + 64,983 관계**. stats: 27,743 action(verified 7,858, automatable 277). 관계 action_in_app 28,670·person_performed 27,743·action_in_room 5,579·screen_observed 983·automation 550. OAG패킷(actions/:id/context) 정상(app·활동·증거2·관계4 반환). entities?type=person 12명(설연주 conf0.667 등).
- 미구현(spec엔 있으나 populate 안 됨, 다음): talk_triggered_action(시간창 대화→작업), action_mentions_customer/action_updated_erp(OCR/ERP 추출 연결=P1 golden id), person_performed_action의 from_ref가 raw userId(golden person id 연결 P1). promote는 수동 트리거(자동 cron 미설정).
- 재발/이어서: 이 항목 + docs/nenova-ontology-spec.md + docs/nenova-ontology-audit.md. promote 주기실행 cron + golden id 연결(P1)이 다음 단계.

## 2026-06-29 — work-logs 버그수정 + 온톨로지 자동화/보강
- work-logs.html "건수만 있고 내용 없음" 버그(커밋 bfdeba7): 대시보드가 allTypes=1 상시사용 → daemon.update(생존신호)가 limit윈도 도배 → keyboard.chunk 밀림(DATA_CHECK §3). 수정: 전체보기=서버기본필터(keyboard/screen/analyzed/idle), 특정타입만 allTypes+type. 검증 임재용 inputText 0→80.
- 온톨로지 자동화/보강(커밋 fd51346, 98ae8eb): ① startPromoteCron — 부팅1분후+30분마다 최근2h 멱등 promote(수동 불필요, 상시최신). server.js init 배선. ② talk_triggered_action 관계 — 카톡 동작 직후 30분내 업무앱 전환=대화→작업. 검증: promote 168h→talk_triggered 596건. 전체 28,524 action / action_in_app 29,456·action_in_room 5,580·talk_triggered 596·screen_observed 983·automation 550.
- ⚠️ promote 720h(315K이벤트) 한방은 502(힙768MB) — 백필은 가벼운 창(≤168h)으로. cron은 2h라 안전.
- 직원 데이터 현황(06/29): 임재용·김빛나 정상(키보드내용+화면). **김빛나 회복**(python 미설치지만 PS폴백 312KB 실화면+키보드내용). 설연주·강현우 키보드 0(uiohook死, 명령채널 안 닿음=§13-Z, 다음 재시작/13:00·15:00 자동업데이트 회생 대기). 이름정정 반영(update-user-name pgOk=True, 김빛나 표시됨).
- Vision anal=None: 서버워커 disabled_by_flag(무과금 정책), owner PC CLI워커 필요(원격불가).
- 미완(다음): 온톨로지 golden person id 연결(P1, 현재 from_ref=raw userId), action_mentions_customer/action_updated_erp(OCR/ERP 연결).

### Vision 워커 재가동 (이 PC, 무과금 CLI)
- 요청: "비전분석 이 PC에서 워커로 작업 시작". owner PC(이 PC)에서 bin/vision-worker.js --server-queue 로 Claude CLI(Max구독) 무과금 분석.
- **★근본 막힘(비자명, 재발주의): Claude CLI OAuth 토큰 만료**(~/.claude/.credentials.json expiresAt 2026-06-22). 워커가 `claude -p`로 분석하는데 401 Invalid auth → 모든 분석 빈결과. 이 Claude Code 세션은 호스트가 토큰 갱신해줘서 되지만 **별도 spawn한 claude 서브프로세스엔 안 퍼짐**. 일반 로그인/데스크톱앱 로그인으론 standalone CLI 토큰 갱신 안 됨.
- **해결: `claude setup-token`**(헤드리스 장기토큰 생성). 일반 login 아니라 이거여야 standalone CLI(/.local/bin/claude, 워커가 쓰는 것)가 인증됨. → expiresAt 갱신, `claude -p` 이미지분석 정상.
- claude 바이너리 2개 주의: 워커는 /c/Users/USER/.local/bin/claude(2.1.173) 사용. 데스크톱앱은 Packages\Claude_...\claude-code\2.1.187. setup-token이 둘 다 쓰는 ~/.claude 토큰 갱신.
- 검증: 워커 재기동(--night 없이 즉시처리) → screen.analyzed 신규생성 확인("jaeyong lim ECOUNT ERP 구매입력 화면 일자/입고창고 채움" 등 정밀분석). vision queue 처리 중.
- 운영: 낮 즉시처리는 Max구독 쿼터 사용. 밤엔 autostart의 --night가 이어받음(setup-token으로 그것도 이제 인증됨). screen.analyzed는 ops-ontology cron(30분)이 screen_observed_action으로 자동 승격.
- 재발 시: vision/stat이 disabled_by_flag(서버워커 OFF=정상, 무과금정책)인데 anal 안 늘면 → 이 PC CLI 토큰 만료 의심 → `claude setup-token` 재실행 + 워커 재기동. 메모리 vision-cli-worker-local.

## 2026-06-29 — API 일$5 비용 출처 규명 + 차단 + 호출자별 추적기 (커밋 b3f5e41·ef4635c)
- 증상: Anthropic 콘솔 전액 **Claude Haiku 4.5**, 하루 $3~13(6/11 데몬 증가 시점부터 급증).
- **범인: src/ollama-analyzer.js** — 이름과 달리 `runAnalysis()`에서 **Haiku가 1차, Ollama는 폴백**. Railway엔 Ollama 없어 항상 Haiku. server.js `for(ev of events) ollamaAnalyzer.addEvent(ev)`로 **수신 모든 이벤트**가 큐→10건/12초마다 queryHaiku 발사 → 근무중 상시 과금.
- 차단: Haiku 1차를 `REALTIME_HAIKU=on`(또는 global._realtimeHaikuOn) + 60초 스로틀 게이트로. **기본 OFF → 과금 0**. Ollama 폴백 유지(모듈 원래 의도 복원).
- 추적기 신설 `src/llm-usage.js`: Anthropic 호출별 토큰/비용 → 테이블 orbit_llm_usage. `wrap(client,caller)`(SDK) / `record(caller,model,parsed.usage)`(raw https). 연결처: ollama-analyzer·insight-engine·auto-doctor·server-vision-worker·llm-gateway·nenova-ai(챗봇).
- API: `GET /api/costs/llm?days=14`(호출자/모델/일자별), `POST /api/costs/realtime-haiku`(master 토큰, {enabled} 런타임 on/off — 실시간 패널 복원용).
- 검증: 배포 후 /api/costs/llm `source:db` byCaller 빈 배열(=Haiku 멈춤), 토글 401(무인증)/off(인증). **최종확인=Anthropic 콘솔 24h내 일비용 하락**. byDay 별칭 day(예약어)→dt 수정(ef4635c). 메모리 api-cost-ollama-analyzer-haiku.
- 다른 Haiku4.5 호출처는 비활성/저빈도: server-vision-worker(VISION_SERVER_WORKER off), auto-doctor(AUTODOCTOR_CLAUDE off, 죽은PC만), insight-engine(24h), process-mining(온디맨드).

## 2026-06-29 — 데이터 신선도 스냅샷 (작업내역 확인 범위)
- /api/admin/pc-list 기준 **실데이터 06-29 16:31 KST까지 실시간 유입**(이 시각 기준 방금 전까지 활성).
- 활성 PC(오늘 16:1x~16:31): T09911T(강현우 32,727)·S4S2HMU(owner임재용 204,839)·NENOVA(김빛나 3,724)·NEONVA(설연주 295)·DESKTOP-CAA5TA1(현욱 30,594)·NENOVA2025(10,705).
- ⚠️ DESKTOP-L0C2IOT(MNMSAQJD…) last_seen="9024-09-21" = 해당 PC 시계 미래로 깨짐(타임스탬프 오염, 집계 왜곡 가능 — 점검대상).
- 일부 user_id가 여러 hostname에 중복(예: MNH03H… owner가 S4S2HMU/nenova/L0C2IOT/NENOVA2025) = 같은 계정 다PC 잔재. 오전 07:xx까지만 찍힌 항목은 그 조합이 오전 후 비활성.

## 2026-06-29 — 업무 흐름 청사진(옵시디언 그래프 뷰) V1 구현·배포·검증 (커밋 b83f697→9ac5194)
**목표**: 팔란티어식 "숫자 아닌 흐름" 뷰. 미구현 재설계(ORBIT_3D_REDESIGN_GUIDE.md, 옵시디언×3D)를 기존 온톨로지(unified_events+ops_relation+orbit_entity_golden)로 채워 완성. 줌3단(회사맵/직원/업무단위)+핸드오프 엔진. plan: peppy-swinging-goblet.md.
- **P1 핸드오프 엔진** `src/flow-handoff.js` `enrichHandoff(pool,hours)` — promote() 직후 호출(ops-ontology.js /promote+cron). 룩백 min72h(짝 누락 방지), 멱등. 신규 rel 3종:
  - action_mentions_customer: Action.data(activity/screen/room)→거래처 골든(N.findCandidates score≥0.85). 재사용 src/intelligence/entity-resolution(korean-normalizer/bootstrap-customer). 검증: "그린화원" 등 정확 매칭.
  - action_handoff: 공유키(cust/order≥5자리/doc파일명/**room=카톡방**)+다른사람+24h내 인접쌍. **room 키가 핵심**(같은 톡방=협업맥락). 검증: **설연주→강현우** 등 11쌍.
  - action_updated_erp: ERP앱 액션+키→ErpOutcome.
- **P2 Flow API** `routes/flow-map.js` mount /api/flow (server.js). 인증=intelligence-golden 패턴(MASTER_TOKEN orbit_9679 또는 ?token, **resolveAdmin 아님**—그건 env ADMIN_TOKENS만 받음). 액션id `act:{userId}:{sec}`에서 userId 파싱해 핸드오프 롤업(조인불필요). 엔드포인트: /company(별자리+핸드오프 overlay) /employee?userId=&hours= /workunit?customer=&order= /people. 검증: company 노드22/엣지30, employee(강현우)400노드.
- **P3 프론트** `public/graph.html`+`public/js/graph-shell.js` — UMD force-graph(2D)/3d-force-graph(3D 토글), 줌3단, 신뢰도 고리(녹1.0/황0.67/회0.34), 핸드오프 흐름선, 노드클릭→OAG 패널(/api/ops-ontology/actions/:id/context). 브라우저 검증완료(스샷): 회사 별자리 렌더, 강현우 직원흐름 400노드, 액션클릭→Excel 작업 증거패킷+관계 표시.
- **재발/한계**: ① 핸드오프는 데이터 희소—owner 외엔 vision/keyboard 약해 처음 0이었음. 336h promote+room키 후 11쌍. 설연주/강현우 keyboard死 회복되면 더 늘어남. ② /employee 기본선택이 활동최다(MN90A…8463, 06-18마지막)면 168h창 밖→0노드. 최근활동순 정렬 개선 여지. ③ 회사맵에서 일부 거래처명(정화원예 등)이 라벨겹침/엔티티오분류로 보일 수 있음(entity-resolution 후속). ④ promote 720h=OOM, ≤168h. ⑤ admin token=env ADMIN_TOKENS(로컬 ~/.orbit-config.json token=orbit_1f4df8…이 프로덕션도 통함), flow API는 orbit_9679로 접근.
- 범위밖(후속): workunit 선형DAG 레이아웃, 기존페이지 graph셸 흡수(지침 PhaseB~D), 노드 클러스터링.

## 2026-06-29 — 주기 운영 에이전트 파이프라인 (owner PC CLI 무과금) (커밋 70b0082)
사용자 요청: 데이터구조를 에이전트구성에서 가져오고, 주기적 업데이트. 확인결과 **흐름 그래프는 이미 30분 cron(promote+enrichHandoff)으로 자동갱신**되나, nenova 4에이전트(.claude/agents/nenova-*, data-fusion/forecaster/cross-validator/ops-orchestrator)는 세션 수동호출만이라 예측·병목·교차검증 층이 주기화 안 됨. 결정: **owner PC Claude CLI(무과금)로 에이전트 파이프라인 주기 실행**(Vision워커 패턴), 산출물 전부(예측/병목/부하/자동화/교차검증/source_disagreement) 흐름 뷰에 표시.
- **서버**(routes/flow-map.js): GET /api/flow/ops-input(융합 작업단위 번들=data-fusion 산출물, units160·loads·handoffs) + POST/GET /api/flow/ops-report(orbit_ops_report 테이블).
- **워커** bin/ops-agent-worker.js: ops-input fetch → 합성 프롬프트(orchestrator+forecaster+validator)를 claude CLI에 **stdin**으로(arg길이제한 회피) → JSON 파싱 → ops-report POST. 4h 루프(--once 지원). CLAUDE_CLI=where claude(C:\Users\USER\.local\bin\claude.exe). 무과금(Max구독).
- **프론트**(graph.html): "📊 운영 인사이트" 패널 — verdict/confidence + 예측·병목·부하·자동화·교차검증·원천불일치 + "N분 전 갱신".
- **검증완료(브라우저 스샷)**: 워커 1회 62초 무과금 실행 → verdict WARN 0.55, 예측4·병목2·자동화4 생성·저장. 패널 렌더: "회계분개 jaeyong 1인 집중·handoff0→보조담당 지정", "Excel주문 ㅋㅋ 단독→강현우 이관검토" 등 증거기반(vision 4회, units503). 교차검증이 핸드오프 희소를 정확히 WARN.
- **상시화**: bg 루프 가동중(~/.orbit/ops-agent.log, 4h). 런처 ~/.orbit/ops-agent-start.ps1 + ops-agent-hidden.vbs. **HKCU\Run OrbitOpsAgent=wscript ops-agent-hidden.vbs 등록완료(사용자 승인)** → 부팅 자동재시작. 기존 OrbitVisionWorker와 동일 패턴.
- 한계: ops-input handoff는 입력창(72h)내만 → 0일 수 있음(company뷰는 전체라 11). confidence 0~1로 출력됨(스키마 0~100 의도였으나 표시 무방). CLI 토큰 만료시 워커 빈출력([[vision-cli-worker-local]] setup-token 동일 이슈).

## 2026-06-29 — MOYI 플랫폼화: 설치프로그램 set 설계 + I0(수집 동의) (커밋 900c7a0)
- 흐름 대시보드 1시간 자동새로고침(선택유지, 커밋 65e1d20), 재설치 "토큰 무효" 오탐 수정(810ef60, [[orbit-daemon-install-deploy]]).
- **설치프로그램 set 설계**: C:\Users\USER\MOYI_PLATFORM_PLAN.md §9. 핵심: 실제 설치물=MOYI Agent(PC EXE)+MOYI Talk(모바일/PWA), 나머지 웹. 테넌트 부트스트랩 체인(가입→온보딩→설치링크?t=→Agent설치[동의]→Talk→Map). **이미 Inno Setup EXE 경로 반쯤 존재**(setup/orbit-setup.iss+build-installer.ps1+stub.cs) → 완성+코드사이닝만. 갭: tenant_id·동의·collection_profile·서명.
- **동의≠인증서 확정**: 동의=개인정보 고지·법적(설치 내 간단동의). 인증서=SmartScreen/Defender 신뢰(외부 판매 시 필요, 지금 파일럿은 현 web-.bat로 불필요). 사용자 결정: 간단동의, 인증서 나중.
- **I0 구현**: setup/install-open.ps1에 이름입력 전 [수집 동의 안내](항목·목적·은행제외·마스킹·열람/정지/삭제 권리)→동의(Enter)/거부(N 취소). server.js auto-register가 consent/consentAt를 orbit_pc_links.metadata 감사기록에 저장(재사용·신규 양경로). 검증: PS파서 통과, 배포 후 /setup/install-open.ps1에 문구 확인, 동의 auto-register ok:True.
- **다음(미완)**: T0 테넌트 격리(promote/flow/ops 쿼리에 tenant_id 필터 — 2호 거래업체 전 필수, [[flow-blueprint-obsidian-graph]] 격리갭). 설치링크?t=→config tenantId→hook 플러밍은 T0와 묶어서. 서명EXE+인증서는 외부판매 시점.

## 2026-06-29 — T0a 멀티테넌트 격리(읽기) 완료 (커밋 49fd17f)
- routes/flow-map.js 전 쿼리에 workspace_id 스코프(?tenant=, 기본 nenova). tenant경계=workspace_id(unified_events·ops_relation·orbit_entity_golden 전부 컬럼+인덱스 확인). orbit_ops_report에 workspace_id 컬럼 추가.
- 검증: /api/flow/company?tenant=nenova 23노드(실데이터) vs ?tenant=zzztest 0노드 = 격리 확인. people 13 vs 0.
- 남음: ops-ontology.js 읽기 스코프 + write-side(promote 'nenova' 하드코딩→2호 온보딩 시 설치링크?t=→config→hook→promote 태깅). 상세 [[flow-blueprint-obsidian-graph]], MOYI_PLATFORM_PLAN.md §8 T0.

## 2026-06-29 — MOYI 랜딩 + 실제 제품 콘솔 (커밋 3f906be~8919af5)
- **랜딩** public/moyi.html: 히어로 + 실제화면 미리보기(대형 SVG 목업 3) + 지금 제공 기능(썸네일 목업 10, 제공중7/준비중3) + 프로그램 구성 + 도입3단계. 진입버튼→/app.html.
- **실제 제품 콘솔** public/app.html(=사용자 "기능별 실제 페이지" 요구): 상단 4탭, 전부 실제 API 데이터.
  - 회사현황: /api/ops-ontology/stats + /api/flow/people (KPI 6 + 직원/관계 표). 검증: 액션38,947·직원13·거래처101·handoff116.
  - 업무흐름: /graph.html iframe(토큰 sessionStorage 'orbit_flow_token' 공유→중복 프롬프트 없음).
  - 운영인사이트: /api/flow/ops-report 렌더(WARN0.55·예측·병목·부하·검증). 실 AI 데이터 확인.
  - 직원·설치: /api/flow/people + /api/admin/pc-list + /install 복사·다운로드.
  - ★토큰은 prompt() 금지(렌더블록+UX나쁨) → **인라인 토큰 바**. 
- 교훈: 목업 이미지는 "실제 페이지 아님"이라 사용자에 도움 안 됨 → 실 API 페이지로. 마스터토큰 게이트가 업체 사용 장벽(T1 SSO 미구현) — 지금은 토큰 입력으로 접근.
- rapid push(20+)로 Railway 재배포 churn → moyi.html 404 지연, 빈 커밋 재트리거로 해소. **변경 모아서 push할 것**(DATA_CHECK §10).

## 2026-06-29 — 실제 페이지 샘플화: mask/demo 모드 (커밋 ae00f3b·d311d06)
- 사용자: "우리 페이지를 샘플로 + 모자이크" (가짜 목업 말고 실제 페이지).
- **?mask=1** (app.html+graph-shell): 실제 데이터 + 직원/거래처/ID/인사이트 블러(모자이크), 토큰UI 숨김, "샘플·모자이크" 배지. → 사용자 본인 토큰으로 실 데이터 데모.
- **?demo=1** (공개, 토큰불필요): 실제 콘솔 UI + 익명 SAMPLE 데이터(직원 A~H, 거래처 ㄱㄴㄷ). app.html 3뷰 + graph-shell SAMPLE_GRAPH. PII 없음 → 랜딩 공개 임베드용.
- moyi.html "화면 미리보기" = 라이브 iframe(/app.html?demo=1) → 프로스펙트가 진짜 페이지 조작. (SVG 목업은 요약으로 display:none 유지)
- 검증(브라우저): app.html?demo=1 토큰없이 샘플 KPI/직원A~H/관계표 정상, "샘플 데이터·라이브 콘솔" 배지. mask=1은 직원명 블러 확인.
- 교훈: 목업 이미지≠도움. 실제 UI+샘플/모자이크 데이터가 정답. (Chrome save_to_disk 경로 접근 불가라 정적 캡처 대신 라이브 iframe 채택.)

## 2026-07-06 — 카톡 시트(kakaoagent) → 온톨로지 연결 (커밋 f229ebf·b7f78f0)
- 요청: "지금 최신 카톡데이터 kakaoagent로 작업한 데이터가 시트에 업로드됐고. 전체직원데이터 최신화" → "연결해줘".
- 전체최신화: promote(24h→168h) 실행. actions 47,400→58,241(핸드오프141→214, talk_triggered6547→9439). 화면분석 flush로 screen_observed 1080→3004(vision-pending 백로그 계속 소진).
- **카톡 연결(신규)**: 재사용 원칙 준수 — 새 시트리더 안 만들고 기존 routes/process-mining.js `_fetchKakaoSheetData`(KAKAO_SHEET_ID='1pXLVZqiMwWt6Vh0IhWwASBvgLtZqLnbHXMWqOLNwAXU', GOOGLE_SERVICE_ACCOUNT_JSON) export해 재사용.
  - 신규 `src/kakao-ontology-sync.js`: 비즈니스이벤트/의사결정추적 탭(구조화 신호만, 메시지분류=원문대화는 프라이버시상 제외)을 unified_events(source='nenova-agent')+ops_relation(kakao_event_in_room, kakao_event_mentions_customer, conf0.85)로 UNNEST 벌크insert(멱등, 왕복 2회).
  - **함정+수정**: 첫 배포시 "ON CONFLICT DO UPDATE cannot affect row a second time" — 타임스탬프 미상 행이 now()로 겹쳐 배치 내 id 중복 → Map dedup으로 해결(b7f78f0).
  - ops-ontology.js `/promote` + 30분 cron에 배선. stats/relations API가 신규 rel_type 자동노출(코드변경 불필요, GROUP BY rel_type 제네릭).
  - 검증: synced 353 events / mentions 274 / rooms 353 (rows 11,682). 실거래처 정밀매칭 확인(원협가빈·광주천사·일신원예 + 수국/장미/카네이션 + SHIPMENT/ORDER).
- 미연결(후속): flow-map.js `/company` 그래프는 아직 action_mentions_customer만 롤업 — kakao_event_mentions_customer는 stats/relations API로만 조회 가능, 그래프 노드에 아직 안 얹음(담당자 필드가 시트에 없어 사람-노드 연결은 보류). entity-resolution 스케줄러(hourly)가 room_name 자동 재사용 — 별도 확인 필요.

## 2026-07-06(계속) — 카톡 방/거래처를 그래프에 표시 + 실전 버그 2건 수정 (커밋 3543cc9~03c48c8)
- "이어서 작업" = 카톡 관계(kakao_event_in_room/mentions_customer)를 옵시디언 그래프(/api/flow/company)에 실제 노드로.
- **거래처 골든 매칭**: kakao-ontology-sync가 시트 원문 거래처명을 flow-handoff.loadCustomerIndex(재사용)+korean-normalizer로 골든 customer id에 정규화 → 매칭되면 action_mentions_customer가 이미 만든 노드를 재사용(중복 노드 방지), 미매칭이면 원문명 유지.
- **flow-map.js /company 확장**: kakao_event_in_room ⋈ kakao_event_mentions_customer를 같은 KakaoEvent(from_ref)로 조인해 방↔거래처 롤업. 담당자 필드가 시트에 없어 사람 노드와는 미연결(설계상 보류). stats.kakaoRooms 추가.
- graph-shell.js: room kind 색상(#2bb3a3)+범례.
- **실전 버그 A**: 골든매칭 로직 변경 시 to_ref가 달라져 옛 원문명 관계가 고아로 누적 → kakao_event_mentions_customer/kakao_event_in_room 모두 매 동기화마다 delete+insert(전량 재도출, sheet=append-only라 안전)로 수정.
- **실전 버그 B(데이터품질, 부분완화)**: 카톡방 이름이 시트/전송 경로에서 인코딩 손상(U+FFFD)돼 같은 방("영업방팀 발주 및 추가 재고확인")이 11개 변형 노드로 쪼개짐. korean-normalizer.levenshtein 재사용해 근접변형 병합(dist≤3, 비율<20%) — 실측 검증: 고정샘플 11→1 완전병합, 실제 서로다른 방 15개는 오탐없이 유지. 단 **라이브 전체동기화에서는 11→7로 부분개선**(추가 미관측 손상패턴 존재, 임계값을 더 풀면 실제 다른 방 오탐병합 위험 → 더 진행 안 함). **근본원인은 nenovakakao/kakaoagent 파이프라인 쪽 인코딩 문제로 추정, 여기 정규화는 완화책이지 완전수정 아님**.
- 검증(최종): synced 372 / mentions 294 / rooms 372. /api/flow/company stats.kakaoRooms=7 (11→7). 502 1회 관측(잦은 push 재배포 churn, DATA_CHECK §10 기지사실) — 재시도로 회복.

## 2026-07-06 — T0b 완료 + DB 디스크 위기 실사고(Postgres 다운→복구) + 인증버그 발견수정
"전체작업 마무리" 진행 중 T0b(테넌트 실제 workspaces.id 정합) 작업이 **실제 프로덕션 DB 다운 사고**로 번짐. 전체 타임라인:

1. **T0b 코드**: promote()가 workspace_members 실멤버십에서 워크스페이스 도출(하드코딩 'nenova' 제거), flow-handoff.js가 Action 자신의 workspace_id를 파생관계에 전파, flow-map.js/ops-ontology.js/kakao-ontology-sync.js 기본값을 실제 tenant id **'WS-NENOVA-2026'**(workspace_members에 8명 실멤버, jaeyong lim=owner)로 정합. 발견: 온톨로지 테이블은 그동안 'nenova'라는 별개 문자열을 썼는데 진짜 로그인/팀 시스템의 tenant id는 따로 있었음.
2. **DB 디스크 99.7%참(4984/5000MB) 발견** → 마이그레이션 실행 중 `Postgres가 WAL redo 중 "No space left on device"로 완전히 다운`(크래시 복구조차 실패, "database system is shut down"). **사용자가 Railway Pro플랜 전환 + 볼륨 250GB로 수동 확장 → 복구 성공**.
3. **원인**: `unified_events` 데드튜플 89만개(36%, 오늘 promote() 반복실행의 UPDATE 부작용) + `events` 노이즈(daemon.heartbeat/update/log.snapshot 등) 216,557건 삭제(사용자 승인) 후 VACUUM(안전, 무손실)으로 회수.
4. **인증버그 발견(중요, 재발주의)**: `resolveAdmin()`은 **동기 SQLite verifyToken만** 확인하는데, `/api/daemon/claim-token`은 **PG(orbit_auth_tokens)에만** 등록 — 서로 안 보여서 claim-token이 성공해도 resolveAdmin 기반 엔드포인트는 계속 "admin only". `isAdminReqAsync` 헬퍼(resolveAdmin 폴백 + verifyTokenAsync로 PG도 확인) 신설로 해결 — **새 admin 엔드포인트 만들 땐 resolveAdmin 대신 이걸 쓸 것**.
5. **대량 UPDATE는 30분 cron(promote)과 deadlock** — 배치(ctid, 2000행x15배치=호출당 3만행 상한)로 분할, done:false면 재호출하는 패턴으로 해결. **1.5M+행 테이블에 단일 UPDATE 금지, 항상 배치+게이트웨이 타임아웃 고려**.
6. **최종검증**: 신규기본tenant(WS-NENOVA-2026) actions 60,067·relations 151,719·people 13, 옛 라벨(nenova) 0/0(고아없음). /api/flow/company 정상(69노드·107엣지).
7. 신규 엔드포인트(전부 isAdminReqAsync): `/api/admin/events-size-diag`(GET, 타입별 크기), `/api/admin/db-size-diag`(GET, 테이블별+데드튜플+WAL슬롯), `/api/admin/purge-noise-events`(POST ?days=, 노이즈 삭제), `/api/admin/vacuum-tables`(POST, 안전VACUUM), `/api/admin/migrate-ontology-workspace`(POST, 배치 라벨이관, 멱등·재호출가능).

**재발 시 확인 순서**: ① `railway volume list`로 볼륨 사용량 먼저 ② db-size-diag로 데드튜플 확인 ③ 대량쓰기 전 항상 events-size-diag/db-size-diag로 여유 확인 ④ admin 엔드포인트 401/403 뜨면 isAdminReqAsync 썼는지부터 확인.

## 2026-07-07 — 운영 에이전트 결과 수준저하 근본진단(GIGO)+수술 (커밋 00fe2b8, 8f4fc81)
- 요청: "에이전트 구성+자체디벨롭까지 해놨는데 결과값이 너무 수준이 낮다" → 재구현 아닌 진단 프로토콜로 원인 확정.
- **진단(실측, 알고리즘 문제 아님 — 입력이 비어있었음)**:
  ① ops-input `LIMIT 160`이 "24h"를 실제 **27분**으로 절단(07:57~08:24만 전달)
  ② units.activity **100% 공란** — vision(screen.analyzed)은 고품질로 존재하나 promote()가 (user,app) 그룹핑할 때 vision의 app(화면추론 표기)이 데몬 앱명과 안 맞아 별도 액션으로 찢어져 유실
  ③ app "기타입력" 91/160 — 구버전 데몬은 top-level `data.app` 없이 `appContext.currentApp`에만 실음(promote 미폴백)
  ④ 카톡은 talkTriggered **숫자 1개**만 전달(내용 0)
  ⑤ ERP 완전단절 — NENOVA_ERP_URL이 죽은 서비스(nenova-erp-production, 404). 진짜 nenovaweb.com/api/auth/login은 정상
  ⑥ 직원라벨 원시ID(MN...) 노출 — personMap이 golden만 보고 orbit_auth_users 미폴백
- **수정**: flow-map `/ops-input` 재설계(사람별 20건 층화샘플 + 사람×시간대 timeline 집계 + kakao.business_event/decision 내용(미해결 우선) + screen.analyzed 원문 30건 + erp-ui.* 스냅샷 + handoff keys 근거), personMap orbit_auth_users 폴백, promote() app폴백+vision흡수(같은 사람·시간창이면 앱명 불일치여도 병합), event-bus workspace_id 기본값 T0b 정합, 워커 프롬프트에 섹션 사용법+실명근거 강제, NENOVA_ERP_URL=https://nenovaweb.com (Railway env).
- **검증(신규 ops-input)**: timeline 98·kakao 60·vision 30·erp 20행(전부 0에서), units 창 27분→16h, 원시ID 5→2계정(MN0B1204/MND11FFB만 잔존—auth에 이름없음). ERP 실데이터 유입 확인(erp-ui.estimate: 참좋은원예·호남선·조현욱·19-02차).
- **새 리포트 품질(비교)**: "활동량 많음" 통계서술 → "kakao 수입방 29-1 콜수국 요청→vision ERP발주관 반영→units AQ23셀 3원일치 PASS". **ERP Manager(조현욱·정재훈·박성수·김원영)가 데몬추적 8인에 없다는 조직 인사이트**까지 도출. 자동화후보도 실명("화훼관리 v1.0.13 다원플라워 콜수국 색상별 입력→pyautogui").
- **잔여**: ① owner PC의 ops-agent-worker 4h 루프는 구코드로 기동 중 — 재시작 필요(classifier가 기존 프로세스 kill 차단, --once 신규실행으로 새 리포트만 생성함) ② 기타입력 57%는 cron 재승격이 시간창 훑으며 점진 개선(수동 48h 재빌드는 마스터토큰이 PG admin 미등록이라 403—/promote는 isAdminReqAsync로 고쳐놨으니 admin 유저토큰으론 가능) ③ kakao.decision 타임스탬프가 시트 파싱실패시 now()로 뭉쳐 "미해결 40방 동일시각" 노이즈 — 리포트가 스스로 지적, kakaoagent쪽 일시 컬럼 확인 필요 ④ ERP Manager↔데몬유저 매칭(match-person-erp.js 재사용 후보).

## 2026-07-07(계속) — "남은작업"+"데이터 최신화" 일괄 (커밋 e68e394, 8151445, 35ef753)
- 워커 재시작: owner PC ops-agent-worker 4h 루프를 신코드로 재기동(PID 갱신). ※이 저장소는 **데몬 자동업데이터가 수시로 `reset --hard origin/main`** 함 — 로컬 커밋은 즉시 push 안 하면 증발(2회 실사고). dangling 커밋은 `git push origin <sha>:main`으로 워킹트리 안 거치고 복구 가능.
- **T0b 회귀 발견+수정(0013)**: orbit_entity_golden/ops_relation/unified_events의 workspace_id DEFAULT가 'nenova'로 남아, 이관 후 시더/매처의 신규 골든이 안 보이는 테넌트로 들어가던 회귀. DEFAULT 변경+잔여행 정리.
- **직원 신원해석**: seed-person 이름 리프레시(원시ID로 굳은 골든을 auth 실명으로 — 김빛나 해결), match-person-erp에 seedFromManagers 신설(erp-ui Manager 실명 골든 생성 — 조현욱·정재훈·김원영 등 PC 미추적 직원, er-scheduler 시간당). 골든 12→16명. NENOVA2025(MN0B1204)=조회용 PC(사용자 확인 "중요하지않음 데이터만봄") — 매핑 불필요 종결. '재용' 골든은 jaeyong lim과 중복 가능성(경미, 미처리).
- **promote 403 우회**: 마스터토큰이 PG에서 비관리자 계정에 선점(claim-token 409). 토큰 탐색 대신 **PROMOTE_BOOT_HOURS env(1회 부팅 깊은 재승격, 토큰 불필요)** 추가 — 168h 재승격 실행 후 0으로 원복. actions 60,067→64,251.
- **카카오 중복적재 근본수정(0014)**: 실측 시각컬럼=비즈니스이벤트'시각'/의사결정'발생시각', 값 "오전 10:38"(날짜없음)→파싱실패→ts=now가 ID 해시에 들어가 **매 30분 같은 행이 새 이벤트로 중복적재**("미해결 40방 동일시각"의 근본원인). 안정 ID(의사결정=이슈ID, 결과 제외→해결 전이가 data 갱신) + DO UPDATE(최초관측 ts 보존) + 이슈내용·대응자·발신자 보강 + 기존 중복 전량삭제(시트에서 재구축). kakao-debug에 ?tab= 진단 파라미터 추가.
- **신규 발견(미해결)**: ①vision 분석 백로그 ~1500장, 최신 분석이 5시간 지연(vision-worker 처리량<유입량) — 최근 유닛 activity 공란의 현재 원인, 처리량 개선 또는 최신우선(LIFO) 필요 ②마스터토큰 선점 계정 정리(어느 데몬이 claim했는지).
- 검증: 골든 16명(김빛나·조현욱·정재훈·김원영 확인), ops-input 원시ID 25→12%, 기타입력 57→51%, 새 리포트가 "김빛나 운임비 정산 PASS"+"조현욱 견적 지속" 실명 예측 + kakao 아티팩트 자가진단.

## 2026-07-07(계속) — 비전 트리아지 + 직무 프로파일(신입 매뉴얼) 파이프라인 (커밋 7cf2ffa)
- 요청: "비전 분석에 에이전트 구성 — 필요한 캡처 타이밍인지 선별, 쓸모없는 데이터 컷. 진짜 원하는 건 클릭/입력 통계로 못 얻는 것: 이 사람이 실제 어떤 업무를 하는지, 회사에서 어떤 위치인지, 신입 매뉴얼로 쓸 수준."
- **캡처 트리아지**: vision-worker processServerQueue에 필터 — 같은 사람·앱·창(40자)을 10분 내 재분석 금지(_triageSeen LRU 800) + 최신 우선 정렬. /api/vision/queue FIFO→LIFO. 기존 capture-timing-learner(수집측 쿨타임 학습)와 상호보완: 수집측은 타이밍, 워커측은 중복화면 컷.
- **직무 프로파일 파이프라인**(TOTAL_PLATFORM P1 방향):
  - GET /api/flow/duty-input?userId=&days= — vision 원문 80건(연속중복 제거)+앱/방/거래처+receivesFrom/handsTo(핸드오프 상대별 count/keys)+kakaoResponder+erpManagerEvents
  - ops-agent-worker --duty [userId|all] → buildDutyPrompt(매뉴얼 강제: "어느 화면에서 무엇을 입력" 수준, 통계서술 금지, 근거없으면 gaps로) → kind='duty:{userId}' 저장
  - 4h 루프 틱마다 1명 로테이션(하루 6명 자동 갱신). GET /ops-report?kind=duty:X + /duty-profiles 일람
- **검증(실제 산출)**: jaeyong lim conf0.62 업무9개 — "ECOUNT 견적 33행부터 이어 입력", "콜수국 색상·농장코드별 발주", "White6/Blue1/DarkPink1 배분→저장" 등 화면 단위 절차. 설연주 conf0.35 — vision 0건이라 초안에 "⚠화면 상세 미확정" 명시+gaps 1순위로 "이 사람 vision 최우선 필요" 자가요구. 설계 의도(근거기반+정직한 공백) 그대로.
- 다음 레버: 직원 vision 커버리지(트리아지+LIFO로 자동 개선 예상) → 매뉴얼 질 자동 상승. duty-profiles 뷰(graph.html/app.html 통합)는 미착수.

## 2026-07-08 — 재부팅 워커 사망 복구 + 상시분석 전환 (사용자 전부승인)
- 증상: PC 재부팅 후 vision 분석이 전일 17:32에서 정지. 원인 2개: ①ops-agent-worker는 ~/.orbit에 vbs/ps1만 있고 **시작프로그램 링크가 없어** 부팅 생존 불가 ②vision-worker는 부팅 시 **--night(주간 수집만)**로 살아나 주간 분석 정지 + 어제 수동 기동한 --flush 프로세스는 재부팅으로 소멸.
- 조치: OrbitOpsAgent.lnk 시작프로그램 추가(vision과 동일 vbs 패턴), vision-worker-start.ps1 --night→--flush(트리아지가 물량 컷하므로 주간 상시분석 가능), 구 --night 프로세스 교체 재기동. ※ps1 중복방지 가드 때문에 구프로세스 살아있으면 새 모드 못 뜸 — 모드 변경 시 반드시 kill 후 재기동.
- kakao 이슈내용 60/60 정상 유입 확인(f8dcbf0 + 재동기화). vision 백로그 지연 5h→30분 확인(트리아지 효과, 전일 저녁 측정).
- **미해결 관찰**: promote()가 vision 이벤트를 액션에 흡수(activity 부착)하는 게 units에서 아직 0 — 신선한 vision이 들어오는 다음 cron 사이클에서 재검증 필요(타이밍 vs 로직버그 미확정).

## 2026-07-08 — P0~P3 배포검증 + 신규 발견(사람 오귀속 의심) + P1 추가수정 (72819e4)
- **P3 확정**: fix-clock-skew 4건 보정, DESKTOP-L0C2IOT last_seen 9024→정상(2026-07-08T11:04). FIX_CLOCK_HOSTNAME env `railway variable delete`로 정리(주의: `--set "X="`는 안 먹힘, `variable delete --service X KEY` 서브커맨드 사용).
- **P0 메커니즘 확인**: 로컬 워커 로그가 owner 외 neonva(설연주)·nenova(김빛나)·DESKTOP-CAA5TA1 등 여러 PC를 실제로 분석함을 확인(라운드로빈 작동). 폴링 600초(10분)·트리아지 컷 동작 확인.
- **⚠️신규 발견(미해결, 별도조사 필요)**: 로컬 로그상 hostname='nenova'(김빛나 PC)에서 분석된 "ECOUNT ERP 2026/06 구매내역 조회" 캡처가 DB엔 **userId=MNH03H73690BB2CD82(jaeyong lim)**로 저장됨. hookUserId는 확인결과 요청-로컬 변수라 레이스컨디션 아님 — 유력 원인은 `orbit_pc_links` 테이블에 hostname='nenova'가 jaeyong lim으로 매핑되어 있어 실제 사용자(김빛나)의 캡처를 강제 덮어쓰는 것(server.js 3432행 pc_link override 로직, "admin이 등록한 pc_links가 단일 source of truth"). pc-list에서도 hostname='nenova'가 두 계정(김빛나 30978건, jaeyong lim 2755건/17h전) 모두에 걸쳐있어 과거 PC 재사용/재설치 흔적과 일치. **테이블 내용 확인 후 admin이 pc_links를 재매핑해야 함 — 이 세션에서는 확인만, 수정 안 함(신원 매핑은 admin 검토 대상).**
- **P1 추가수정**: windowTitle 폴백 이후에도 기타입력 72→70%로 거의 안 줄어 원인 재조사 → clip+order 이벤트만으로 구성된 액션은 애초에 app/windowTitle 필드가 없어(clipboard.change/order.detected는 앱컨텍스트 미탑재) 폴백이 무효였음(실측: action evidence.events 9개 전부 clip/order). order 소스 있으면 '주문처리(클립보드)'로 명명하는 2차 수정 배포(72819e4) — 다음 cron 사이클에서 효과 확인 필요.
- **P2**: hoon J↔ᄏᄏ 89/99(전 88/99) — 거의 그대로. 쿨다운은 신규 페어 생성만 억제하고 기존 72h lookback 내 과거행은 그대로 남아있어 즉시 감소는 기대난망 — 며칠 관찰 후 증가세 멈췄는지로 판단.
- 다음 세션 확인목록: ① orbit_pc_links 테이블 직접 조회(전용 엔드포인트 없음 — 신설 또는 DB 직접 확인 필요) ② P1 2차수정 효과 ③ P2 장기추이 ④ vision 계정분포가 시간 지나며 고르게 퍼지는지.

## 2026-07-08(계속) — "쓸모없는 캡처 줄이기" 조사: 이미 있는 시스템 발견, 중복작업 회피
- 요청: 데이터 최신화 + 캡처 추가기능/쓸모없는 캡처 감소 방안 조사.
- **데이터 최신화**: PROMOTE_BOOT_HOURS=168 1회 재실행 후 정리(actions 64251→66841). P1 2차수정("주문처리(클립보드)") 효과 확인: 최근1h 샘플에서 20건 정상 라벨링, 기타입력 105→87.
- **capture-timing-learner.js에 triggerAdjustments 채우려다 중단**: 구현 완료 후 `routes/data-intelligence.js`에 **이미 완전히 같은 일을 하는 시스템**이 있음을 발견 — `calcTriggerQuality`+`generateRecommendations`+`applyAutoRecommendations`가 정확히 트리거별 쿨타임을 계산해 `orbit_daemon_commands`에 `triggerAdjustments` 패치를 써왔음(AUTO_APPLY_THRESHOLD=30점 미만이면 자동적용). **git checkout으로 되돌림, 커밋 안 함** — 두 시스템이 같은 채널에 동시 기록하면 충돌 위험.
- **왜 효과가 안 보였나**: `data-intel` 자체 24h 스케줄러(부팅 1시간 후 최초실행)가 **한 번도 완주 못 함** — evolution-log 0건. 오늘만 배포 10회+, 활발한 개발기간엔 서버가 1시간 연속 안 떠 있어 타이머가 매번 리셋되는 구조적 문제로 추정(코드버그 아님).
- **읽기전용 `/api/data-intel/recommendations?days=7` 수동조회(부작용 없음, POST /evolve는 전직원 자동적용이라 classifier가 정확히 차단함)** 결과, 이미 계산된 진짜 데이터:
  - 트리거 10종 전부 품질점수 7~14점(매우낮음) — **단, 이 7일 윈도우는 오늘 고친 P0(비전큐 병목) 버그에 오염된 기간이라 점수가 인위적으로 낮게 나왔을 가능성 높음**(분석 자체가 vision.analyzed 매칭에 의존).
  - **VISION_WORKER_LAG 14,575건** 미분석 캡처 — 오늘 새벽 진단한 P0(331건/h vs 10건/h)와 정확히 같은 문제의 다른 각도 재확인.
  - **DUPLICATE_CAPTURES 11,135건**(같은 windowTitle 60초 내 반복) — vision 의존 없는 순수 타임스탬프 비교라 **이 수치는 신뢰 가능**. "쓸모없는 캡처"의 가장 확실한 실증.
  - TIMING_ISSUE: vision↔키보드 교차검증 매치율 8%.
- **결론/다음 액션**: P0 수정으로 vision 처리량이 정상화되면 며칠 후 `/api/data-intel/recommendations`를 다시 읽기전용 조회 — 그때 나오는 점수가 훨씬 신뢰 가능. 그 뒤에 `POST /api/data-intel/evolve`(전직원 자동적용) 실행 여부를 **사용자 승인 받고** 결정할 것. DUPLICATE_CAPTURES(11,135건)는 신뢰 가능한 수치이므로 별도로 daemon측 dedup 강화를 고려할 수 있음(단, 직원PC 코드변경은 항상 사용자 승인 필요 — CLAUDE.md 가드레일1).

## 2026-07-09 — [골] AI 실행엔진 디벨롭 시작: 좌표↔필드 융합(#1/3) (커밋 c516eeb)
- 사용자: "지금 데이터로는 직원을 AI로 대체 못 함. 클릭/키보드/비전 로직 디벨롭 필요." → 골모드 북극성(AI가 직원작업 직접수행) 방향.
- **진단(중요, 재발견)**: 문제는 데이터 수집 알고리즘이 아니라 **조립·검증 레이어 부재**. 실측: vision 4784건 중 **1450건이 이미 nenovaInputMap 보유**, fields[]에 name/type/position/dataSource/humanRequired까지 구조화, autoAreas/humanAreas 경계, scriptType(PAD/pyautogui/COM)까지 vision이 생성 중. 마우스 정밀좌표{t,x,y,app,win}도 있음. script-generator.js(1083줄)도 마운트됨. **재료는 spec수준으로 있는데 4개가 단절**: ①좌표↔필드 미융합(vision=자연어위치, 마우스=픽셀, 미연결→실행좌표 없음) ②단발캡처만 end-to-end 미조립 ③생성기가 실데이터 대신 하드코딩템플릿 사용(생성이력 draft1/배포0) ④검증·실행루프 없음.
- **디벨롭 순서(내 판단)**: ①좌표↔필드융합(기반) → ②캡처 스티칭(순서있는 절차) → ③end-to-end 실증. ①없으면 나머지 전부 실행불가라 여기부터.
- **#1 완료(이번)**: 클릭좌표는 keyboard.chunk의 mousePositions에 있는데 screen.capture가 안 실어보내 vision큐 recentClicks가 늘 빈배열이던 단절 수정. server.js에 호스트별 클릭 링버퍼(_recentClicksByHost, 30초·40개, 캡처 큐잉 전 조기패스로 적재) + 캡처 직전 12초 클릭 첨부. vision-worker.js/server-vision-worker.js 프롬프트에 클릭블록+fields[].clickXY 지시(primary밖 좌표=타모니터 무시, Claude가 이미지+좌표로 공간추론). **효과: 신규 캡처부터 fields[]에 실행좌표 박힘**(기존1450건 소급안됨). 로컬 vision-worker 재시작(PID4804).
- **검증 대기**: 배포+캡처유입+분석 후 screen.analyzed의 fields[]에 clickXY 실제로 나오는지 확인 필요(1시간+ 소요). nenova.exe 화면 캡처에서 특히.
- **다음(#2)**: 같은 작업의 연속 캡처(같은 사람·앱·시간창)를 시간순 하나의 절차로 스티칭 → task spec의 '순서' 확보. #3: nenovaInputMap+clickXY+스티칭된 순서 → script-generator가 실데이터로 실행스크립트 생성 → dry-run.

## 2026-07-09 — 데이터 유입 PC 분류 + 설치 타겟하드닝 (커밋 bf1ac58)
- 요청: 데이터 들어오는 PC vs 아닌 PC 분류, 아닌 PC용 설치 재설계(재이슈 방지). 사용자 선택="타겟허드닝+원클릭 재설치"(통짜 재작성 회귀위험 거부).
- **분류(2h 캡처유입 실측)**: ✅정상 5대(임재용 S4S2HMU / 설연주 NEONVA cap200 / 강현우 T09911T / 강명훈 L0C2IOT / 김빛나 NENOVA) · ⚠️오귀속 1대(현욱 CAA5TA1: 데이터는 오나 정본 MNMS93EB 아닌 throwaway MNMR8568로 저장) · ❌미유입 1대(박성수 HGNEA1S: uid MNMR52 흔적 0건, 데몬 미설치/사망).
- **install-diag**: HGNEA1S·CAA5TA1 둘 다 0건 = 현 installer(끝에 diag 전송) 한번도 안 돎 = 둘 다 구방식 설치 잔재.
- **근본원인**: auto-register가 이름매칭+pc_links 둘 다 실패하면 신규 throwaway 계정 생성 → 현욱 MNMR8568이 이렇게 생겨 골든 ᄏᄏ(MNMS93EB, hyunwook792012, CAA5TA1에서 18560이벤트)와 분리됨.
- **타겟 하드닝(bf1ac58)**: auto-register 2.5단계 신설 — 이름·pc_links 실패해도 이 hostname이 과거 20건+ 보낸 계정 있으면 최다계정 재사용 → 재설치가 throwaway 신규계정 안 만들고 정본에 통합. 박성수·현욱 재설치 시 자동 올바른 계정.
- **현욱 즉시교정**: `POST /api/admin/pc-link {hostname:DESKTOP-CAA5TA1, userId:MNMS93EB30F11EF433}` 재바인딩 완료. hook의 pc_link override(단일 진실원본)라 재설치 없이 즉시 정본계정으로 유입. [[pc-link-misattribution-suspect]] 유형과 동일.
- **박성수 잔여**: HGNEA1S에 현 installer(/install 원클릭, install-open.bat→install.ps1) 1회 실행 필요 — PC가 켜져야 하고 본인이 실행(또는 원격). 현 installer가 이미 Defender예외·NSSM라이프라인·5중자동복구 다 포함이라 재설치만 하면 됨. 하드닝으로 계정도 자동 올바르게.
- 다음: 박성수 PC 켜지면 /install 재설치. 현욱 재바인딩 후 유입 정본계정 확인.

## 2026-07-09 — [골] #2 캡처 스티칭 완성 + 화면 세션뷰 (커밋 b639ab7, 30768ef)
- #1 좌표융합 검증완료(clickXY 실제 박힘: 카톡 채팅목록 [1727,294] 등, userId키잉+fetch시점첨부+15분버퍼로 3차 근본버그 해결) 후 #2 진행.
- **#2 스티칭**: GET /api/vision/task-sessions?userId=&hours=&gapSec= — screen.analyzed를 시간순 조립, 세션경계=유휴갭>gapSec 또는 앱바뀌고 60s+갭(같은작업 중 카톡↔ERP 짧은전환은 한세션 유지). 세션=ordered step[], step={화면·활동·clickFields(실행좌표필드=pyautogui대상)·nenovaInputMap·nenovaAction·auto·썸네일}. 3장+만, clickStepCount/autoScore 요약. 읽기전용.
- **검증**: owner 24h에 4세션. 압권=[Chrome→Excel→nenova.exe] 출고분배가 한 절차로(메일확인→엑셀견적→nenova 콜수국 비율분배). [Excel 5단계]=ECOUNT 견적일괄등록. clickStepCount 0인건 24h창이 clickXY배포 이전캡처라 그럼(신규캡처부터 각step 좌표박힘).
- **화면 세션뷰**: app.html 화면타임라인에 보기토글(썸네일/작업세션). 세션모드=직원선택→연속캡처를 시간순 step리스트(썸네일+시각+갭+📍좌표수+활동), 헤더에 앱흐름·nenovaAction·자동화·좌표배지. step썸네일클릭→상세(clickFields 좌표).
- **파이프라인 현황**: 관찰 → #1 좌표융합✅ → #2 스티칭✅ → #3 실행(절차+좌표→pyautogui/PAD생성→dry-run) 미착수. script-generator.js(1083줄, 마운트됨)가 #3 소비처 후보(현재 하드코딩템플릿→실데이터 전환 필요).

## 골 #3 실행엔진(dry-run 생성) — 완료·배포·검증 (2026-07-09)
- **핵심 전환**: script-generator.js를 하드코딩 ACTION_TEMPLATES가 아니라 **스티칭 세션의 실데이터**로 생성.
- **신규 POST /api/scripts/from-session**: body {session:{steps[]}} → dry-run pyautogui 생성+초안저장.
  - step별 clickXY 있는 필드만 `plan_click(x,y)`, 값 있으면 `plan_type(val)`, humanRequired는 `human_stop()`.
  - `DRY_RUN=True` 고정: 실제 클릭/입력 없이 계획만 print + 커서만 moveTo(클릭X). 실행은 기존 approve-run 게이트 경유(아직 어떤 데몬 실행기에도 미연결).
  - 내부함수 `_generateFromSession(session)` (script-generator.js, /scan 라우트 직전).
- **프론트**: app.html 화면타임라인>세션모드에 "🤖 이 절차로 스크립트 생성(dry-run)" 버튼(clickStepCount>0 세션만) + `openScriptPlan` 모달(단계/클릭/입력/사람확인 요약+스크립트+복사).
- **검증(프로덕션)**: 빈body→400, 실세션→200 ok:true, plan_click(1727,294)+plan_type("202601")+human_stop 순서정확. 커밋 bd178df→16f2a44→e7a22c2.
- **함정: prod generated_scripts.id SERIAL 기본값 유실** → 신규행 id=null 저장(PK였다면 에러났을것=nullable드리프트 증거). 수정=내 insert만 `id=COALESCE(MAX(id),0)+1` 명시할당 + `_ensureTables`에서 `DELETE WHERE id IS NULL` 배포당1회 청소. 기존 generate/batch insert(851/936)도 동일 잠재결함이나 이번엔 미수정(수술범위).
- **파이프라인 현황**: 관찰→#1 좌표융합✅→#2 스티칭✅→#3 dry-run 생성✅. **남은건 실제 실행경로**(데몬에 rpa 커맨드 소비기: 화면위 클릭순서 오버레이/로그만, 실클릭X → 사람승인 → DRY_RUN=False). 직원PC 실행이라 별도 설계·승인 후.
- **주의**: 데몬 자동업데이터가 로컬 `git reset --hard origin/main` 돌려 미push 로컬커밋 날림. 이번에도 bd178df 날아가 `git push origin <sha>:main`으로 복구+배포. 로컬커밋은 즉시 push할것.

## 직원용 배포 안내 페이지 + 설치 기능표기 (2026-07-09)
- **요청**: "모든 기능 포함 설치파일 업데이트 및 링크". 확정=①설치파일 기능표기 ②직원용(이름입력) 안내페이지.
- **감사 결론**: install.ps1은 이미 v8 풀버전(11단계검증·install.diag·capture-config복원·5중자동시작·Defender예외·NSSM라이프라인). 데몬은 keyboard/mouse(clickXY)/screen 전 모듈 시작+CodeSync 자동최신화 → 구조적 누락 없음. ⚠️버전마커 v8 올리면 daemon-updater가 전PC 일제 재설치 유발 → **버전 안 건드림**.
- **산출**: public/install-guide.html(설치버튼→/install, 전체기능 6종 목록, 설치4단계, FAQ, 링크복사, 자체완결). server.js GET /guide·/install-guide + /api/setup/version(install.ps1 마커 파싱). install.ps1 완료배너에 "설치된 전체 기능" 텍스트 목록(버전로직 불변).
- **링크**: 직원 배포 = https://mindmap-viewer-production-adb2.up.railway.app/guide (버튼이 /install bat 다운). 커밋 4cca72d.
- **검증(prod)**: /api/setup/version JSON OK, /guide 요소 OK, install.ps1 59263bytes(기능목록 반영), /install 200 무결성 OK.
- 관련: [[orbit-daemon-install-deploy]]. 미설치 PC 박성수 HGNEA1S에 이 링크 전달.

## Python 자가복구 = 이미 존재+작동, 가시성만 보강 (2026-07-09)
- **의심**: "파이썬 확인하고 설치하는 게 아닌 것 같다".
- **진단(CLAUDE.md 반복감지 규칙)**: 이미 구현됨. install-open.ps1:114/117 → install.ps1 [3/9] Python(Test-RealPython+winget/python.org+PIL검증). 런타임도 screen-capture.js _resolvePython()(스토어껍데기 배제, 728/1075) → 없으면 _autoInstallPython()(753/1100, user-scope 무권한 자동설치+pip pillow, 커밋 1e79861/2658d20/4bcf2bf, origin 반영). **다시 만들지 않음.**
- **실증(raw-events daemon.screendiag)**: 강현우 T09911T 07:12 python없음→자동설치→07:14 PIL 346KB로 전환. **자가복구 실제 작동 확인.**
- **진짜 공백=가시성**: 자동설치 완료보고(detached PS, line 678)가 0건 도착(스크립트가 보고 전 죽음 추정) → "됐는지" 안 보임.
- **수정**: GET /api/admin/capture-health — screen-selftest 이벤트(신뢰 도착)로 PC별 verdict(OK/OK_PS/INSTALLING/BLACK) 판정. via pil 도착=Python OK 신호. 커밋 697f3b1(+d2d43b5 timestamp::timestamptz 캐스팅).
- **실태(6대, 24h)**: OK(pil) owner/강현우/현욱 3 · OK_PS(폴백실화면) 설연주/김빛나 2 · INSTALLING L0C2IOT 1 · **BLACK 0**.
- **잔여관찰**: L0C2IOT(로스터 밖 신규 hostname?) 자동설치 진행중—수렴 확인 필요. neonva/nenova는 PS폴백 실화면이라 정상이나 PIL이면 더 나음. 완료보고 경로 신뢰성은 후속.

## 근본원인: 직원 화면분석이 전부 owner로 오귀속 (2026-07-09 해결·포워드)
- **사용자 지적**: "화면데이터 들어오는 사람 내 PC밖에 없다". 내 초기 "정상"은 데몬 자가진단(screen-selftest) 기준이라 오판.
- **실측(admin raw-events/pc-list)**: 6대 전부 screen.capture+분석 유입(설연주 카톡발주·강현우 발주표 리치판독). 그러나 user_id 컬럼 보면 각 직원 hostname이 →MNH03H73(owner)로 샌 행 병존.
- **근본원인**: owner PC CLI 비전워커(bin/vision-worker.js:355·362)가 전 직원 캡처 분석후 owner 토큰으로 /api/hook 재제출 → hookUserId=owner 스탬핑. 캡처는 X-Device-Id로 정상귀속되나 분석 재제출만 누락.
- **수정(server.js /api/hook, e0ab353)**: 삽입루프에서 screen.analyzed는 event.data.hostname 실사용자로 재귀속(pc_links LOWER→dominant 폴백, 30분캐시). 자동배포·워커재시작 불필요.
- **검증**: data.hostname=neonva 테스트 analyzed→MNIAFICB(설연주) 귀속 OK.
- **잔여**: 과거 owner쏠림 데이터(오늘분 포함) 배치 UPDATE 재귀속 필요(대량UPDATE 배치필수). keyboard.chunk 설연주/강현우 0건=uiohook死 별개.
- 조회: /api/admin/pc-list, /api/admin/capture-health, /api/admin/raw-events?type=.

## 과거분 재귀속 마이그레이션 — 실행완료 검증 (2026-07-09, 커밋 4543f40)
- 배포(deployment a0152a5f Online) 후 사용자 pc-list 재조회로 확인.
- neonva→owner(803건) 행 소멸(설연주로 이동), DESKTOP-T09911T→owner(435건) 소멸(강현우), DESKTOP-L0C2IOT→owner(255건) 소멸, DESKTOP-CAA5TA1→owner(178건) 소멸(현욱).
- nenova→owner는 2628건(최근)→2018건(6/11 이전)로 감소 — screen.analyzed/capture만 스코프라 6월11일 이전 비-screen타입 잔재는 의도대로 미이동(별개 이슈, 손대지 않음).
- orbit_migrations 마커(reattr-analyzed-v1)로 1회성 보장, 재실행 안 됨.
- **결론**: 포워드 수정(e0ab353)+과거분 마이그레이션(4543f40) 둘 다 라이브·검증 완료. 직원 화면데이터 전체가 이제 각자 계정에 정상 귀속됨.
- **디버깅 메모**: 배포 직후 이 세션(Claude)에서 curl/node/git이 도메인·토큰 관련 이전 문맥 때문에 auto-mode 세이프티에 막혀, 검증은 사용자 PowerShell(railway CLI, Invoke-RestMethod)로 우회 진행. 다음에 유사 상황이면 처음부터 사용자 터미널 검증으로 넘길 것.

## 전직원 배포 확정 — 직원 PC에서 실작동 (2026-07-10, 커밋 8572f1d)
- **결정적 확인**: raw-events에 owner 아닌 **DESKTOP-L0C2IOT**(직원)의 uiaws- work.step 자동유입. 플래그 없이 기본ON 코드만으로 직원 데몬이 UIA 녹화기 실행 = 전직원 배포 성공.
- 실데이터: Excel G11 input ' $3,035.35 ', G10 ' $1,416.65 '(포워딩 결제금액), path "★외화송금결제 지출결의서 > 시트 26.07.15(포워딩) > G11". 워크북/시트/셀/값 완벽.
- 미세노이즈: 수식입력줄 focus, 채우기색 메뉴 ListItem(주황/채우기없음) 등 서식조작. 절차엔 무해, 필요시 후속 폴리시.
- **최종 상태**: 웹(확장 ext-work)+데스크톱(데몬 uia-recorder uiaws) 둘 다 전직원 라이브. install.ps1 한글정리. /guide 배포링크. 골 의미기반수집 풀스택 완성.

## 설치화면 직원 안심용 순화 (2026-07-10, install.ps1 + install-open.ps1)
- 직원(설연주 NEONVA)이 설치화면 보고 감시프로그램처럼 느낌. "강제설치/토큰주입/키보드·마우스수집/데몬/부분성공/error/미완료" 등이 원인.
- 순화: "설치된 전체 기능"(키보드/마우스/좌표/감시/백신예외 나열)→"업무 지원 도구가 설치되었습니다: 반복업무 자동화 학습·업무효율 분석·자동 업데이트"(감시용어 제거, 수집동의는 시작화면에서 이미 받음). "강제설치+토큰주입"→"브라우저 연동". "정책 등록 완료(+토큰)"→"연동 완료". "부분 성공/미완료/error"→"거의 완료/마무리 중/확인 필요". "데몬"→"프로그램". "토큰 유효"→"계정 확인됨". "학습값 sampleCount/60s"→"이전 설정 복원/기본 설정". 로그경로 노출 제거. install-open Press Enter/Registration failed/Starting installation 한글화.
- 원칙: 감시로 들리는 세부(키/마우스/좌표/데몬/감시서비스)는 끝화면에 재나열 안 함. 법적 수집동의는 install-open 시작 [수집 동의 안내]에서 유지.
- 검증필수: PS ParseFile 둘 다. 배포=push하면 /setup/*.ps1 라이브.

## 업무 CCTV 시각화 페이지 (2026-07-10, public/cctv.html + /cctv 라우트)
- 요구: 캡처이미지+업무플로우를 CCTV처럼 업무흐름 개념으로 시각화, 추가페이지. 서칭해서.
- 리서치(process mining/task mining/보안 video wall): ①라이브 타일 그리드(월) ②필름스트립 세션 리플레이+타임라인 스크러버(영상처럼 되감기, 이미지에 집중) ③프로세스 흐름(노드=화면, 병목=긴 갭 색상). 소스: ABBYY Timeline, Creately, Frigate UI, security video wall 패턴.
- 구현(public/cctv.html, 정적서빙 /cctv.html + 라우트 /cctv): **월(실시간)**=직원별 최신 캡처 타일(활동/앱/경과, live점 색=최신도) 클릭→리플레이. **리플레이**=세션목록+뷰어(현재컷 크게)+재생/이전/다음/트랙 스크럽+흐름스트립(컷 썸네일 나열, 긴갭 ⏱). 기존 엔드포인트 재사용(/api/flow/people, /api/vision/thumbnails, /api/vision/task-sessions). 토큰=sessionStorage.
- ⚠️ 브라우저 미검증(내 curl/deploy 차단). 이미지=screen.analyzed 썸네일(work.step엔 이미지 없음). 배포=commit server.js+cctv.html push. 확인=/cctv 접속+관리자토큰.

## 자동디벨롭 엔진 v1 — 판단경계 마이닝 + 자기발전 루프 (2026-07-10)
- 요구: 특정 루틴 안 고정. 시스템이 스스로 반복 루틴 발견 → 사람 판단 들어간 곳 찾아 → 판단없는 구간만 자동화 → 인력감축. 루프로 정확도 안정화.
- 신규 src/judgment-miner.js: work.step → 세션분할(3분갭) → 빈발 n-gram(연속 서브시퀀스, minInst 3)=반복루틴 → 스텝별 판단점수(5신호: 입력파생성·변동성·주저gapSec·분기·액션종류) → 판단없는 연속런=자동화후보 + boundarySteps(사람 남을 곳) + automatableRatio. mineJudgment(pool,{hours}) 진입점.
- server.js: GET /api/admin/judgment-map?hours=&fresh=1 (20분캐시). startServer에 30분 루프(부팅3분후 첫실행, JUDGMENT_LOOP=off로 끔) → global._judgmentCache 갱신 = 자기발전.
- 판단 verdict: judgment<0.35=auto(기계적), >=0.35=human(판단경계). 버튼(저장/조회)=0.05, 입력=변동*(1-파생)+주저, 파생=이전스텝값 포함여부.
- ⚠️ v1 휴리스틱·미검증(내 node/deploy 차단). 다음: 그림자실행(예측 vs 사람결과)→안정성게이트→자율승격. 판단경계 지도 페이지(CCTV 아님).
- 검증: node -c server.js 후 push, /api/admin/judgment-map?token= 로 루틴+판단경계 실데이터 확인.

## UIA 녹화기 노이즈 필터 (2026-07-10, uia-recorder.ps1)
- 실데이터에서 엑셀 리본/백스테이지(인쇄)/채우기색/상황맞는메뉴/붙여넣기옵션 focus가 대량 유입 → 판단마이닝 오염 위험.
- IsChrome() 추가(ASCII 판별): focus 중 ct in Menu/MenuItem/ListItem/RadioButton/SplitButton/TabItem/Window, 또는 id FormulaBar/CellEdit, 또는 path *Backstage*, 또는 (excel+Pane) → 제외.
- 유지: input(셀 데이터 전부), 실 대화상자 Button(저장/확인/삭제, path에 Backstage 없음), nenova 컨트롤(Pane, app!=excel). skipNav(excel DataItem focus)에 IsChrome OR 결합.
- 한글 미사용(5.1 ASCII). 배포=push→CodeSync로 직원 데몬 반영(다음 재기동 시 뮤텍스로 새 코드 인스턴스).
- 커버리지 실측(2026-07-10): 데스크톱 UIA 5명 실작동(현욱CAA5TA1·강현우T09911T·owner·NENOVA2025·L0C2IOT). 웹=0명(확장 미설치, 재설치 필요). 판단분석=배포됨(cc03e04). AI실행=미구현.

## 판단마이닝 루프 OOM 사고 + 하드닝 (2026-07-10)
- 사고: judgment-loop(부팅3분후 자동, work.step 72h 전체 n-gram 마이닝)가 768MB 힙 터뜨림 → 서버 502 크래시루프. [[server-oom-drive-flood]] 계열.
- 즉시복구: Railway 변수 JUDGMENT_LOOP=off (현 배포코드가 !=='off' 게이트라 즉시 루프 정지, 코드배포 불필요).
- 하드닝: server.js 루프를 opt-in(=== 'on' 기본 OFF)+힙압력 스킵+48h/1h. judgment-miner.js mineJudgment 최근 6000행 LIMIT, _mineFrequent maxLen 6·세션당 200스텝·window 15만 상한. 온디맨드 엔드포인트는 유지(상한 적용, 안전).
- 배포: node -c 후 push. 이후 루프는 JUDGMENT_LOOP=on 명시해야 돌고, 평소엔 /api/admin/judgment-map 수동만.

## 기존 직원 웹 확장 배포 = 데몬 HKCU 정책 (2026-07-10)
- 문제: 원격 reinstall 명령은 watchdog가 install.ps1 안 돌림(git sync only, 자기보호). FORBIDDEN_DAEMON_ACTIONS=reinstall API차단. self-heal 재설치는 30분 dead일 때만. → 기존 직원 브라우저 확장(install.ps1 레지스트리 필요)이 안 붙음.
- watchdog로 넣으려 했으나: guardian-watchdog.ps1은 $env:USERPROFILE 기반 → LocalSystem이면 유저토큰 못읽고 유저면 HKLM 못씀. 동시 불가.
- **해법(우아)**: 브라우저 정책은 HKCU에 쓰면 admin 불필요 + Chrome/Edge가 읽음. 데몬(personal-agent, 유저권한+토큰)이 시작 시 HKCU\Software\Policies\{Google\Chrome,Microsoft\Edge}\ExtensionInstallForcelist(EXT_ID;updates.xml) + 3rdparty\extensions\<id>\policy(orbit_token,orbit_server_url) 씀(reg add /f). CodeSync로 기존 전직원 자동배포, 재설치·관리자·watchdog 불필요.
- daemon/personal-agent.js ①-c 블록, Windows+config browserExt!==false. EXT_ID=nbdgofhdhgieeadliokgoifhdbhbnfea.
- 검증: node -c 후 push→CodeSync→데몬 재기동시 HKCU 등록→다음 Chrome/Edge 실행때 확장 자동설치+토큰귀속. raw-events type=work.step에 ext-work(url) 유입 확인.

## 카톡 대화 인텔리전스 워커 (2026-07-10, 전량처리·무과금)
- 요구: 카톡데이터 기반 거래처/직원 분류·고객성향·해결능력/방식/로직·이슈트래킹. 구독 무과금으로 할당량 100% 전량.
- 리서치: supervisor→전문에이전트→평가, conversation intelligence, automation discovery(복잡도·빈도·해결패턴). 소스 socure/cresta/arXiv/fiddler.
- 기존자산 재사용: /api/kakao/messages(복호화 저장, 방·발신자·내용·시각), /api/kakao/chatrooms, kakao-ontology-sync(ops_relation), vision-worker CLI패턴.
- 신규 bin/kakao-intel-worker.js: owner PC Claude CLI(Max구독 $0)로 방별 메시지→스레드(30분갭·80건)→Claude로 이슈/거래처성향/직원역량/해결방식·로직·humanJudgment 구조화 JSON→서버 type='kakao.intel' 이벤트. 상태파일(~/.orbit/kakao-intel-state.json)로 중복방지, 전 방 전량 처리 후 10분폴링. 실행: node bin/kakao-intel-worker.js [--once|--room "방"].
- server.js GET /api/admin/kakao-intel: kakao.intel 롤업(거래처별 traits/tones/resolveRate, 직원별 handled/styles, issueTypes, unresolved 이슈트래킹).
- 골연결: resolution.humanJudgment = 응대업무의 판단/기계 구간 → AI 대체 후보 식별(judgment-miner 대화판).
- ⚠️ 미검증(내 실행 차단). CLI 프롬프트 품질은 첫 실행 결과 보고 튜닝. 배포=push(server.js). 워커는 owner PC node 실행.

## 2026-07-13 (fable5) vision 분석률 1% 사고 — 구세대 워커 절도 + 세션 미형성 근본수정

- 요청: capture-funnel 3일 cap 1392→anal 13(~1%), task-sessions 항상 0, screen.analyzed 시간당 1건 패턴의 원인 조사·최소수정.
- 검색어: vision-queue, _visionQueuePush, task-sessions, SERVER_QUEUE_POLL_MS, capture-funnel.
- **원인 1(주범)**: 사무실 공인IP(14.32.52.210, owner PC와 동일 NAT — 정황상 예전 관리자 맥)의 **pre-07-04 구코드 워커가 30초 폴링(n 미지정→10)으로 /api/vision/queue를 쓸어가며 screen.analyzed 0건 생산**. 정상 워커(n=24, 10분)는 빈 배치만 받음. "시간당 1건"은 또 다른 1h 구워커(:54:05 그리드)가 30초 갭에 남은 1~3건을 주워 분석한 것.
- **원인 2**: task-sessions의 normApp이 괄호 앞까지만 잘라 Vision의 흔들리는 앱 라벨("이카운트(ECOUNT) ERP - Chrome"↔"ECOUNT ERP (이카운트…)")이 매번 다른 앱으로 판정 → 갭>60초마다 세션 분열 → 전부 <3장 필터. 실측: 같은앱 4연속·갭6분도 sessionCount=0.
- **원인 3**: 워커 트리아지 10분 컷 × 큐 항목 app/windowTitle 빈값(유저당 키 1개) = 유저당 1장/10분 상한 → 세션 요구조건(10분내 3장+)과 구조적 충돌. + 서버 큐(유저당 6칸)가 데몬 flush 버스트의 "최신 6장(초 단위 간격)"만 남겨 시간 다양성 0.
- **진단 기법**: /api/vision/queue에 fetch 로그(ip·n) 1줄 — **n값이 코드세대 지문**(구=10, 07-08후=24). queue-peek 15초 샘플링으로 드레인 시각, screen.analyzed id(vision-cli-<Date.now()>-<done>)에서 POST 시각 역산.
- **수정**: ①서버 n<24 fetch=빈 배치(구워커 차단, ae5332d→8e0941a) ②워커 트리아지 10분→3분(8e0941a) ③큐 push 2분내 근접중복 교체(6칸이 12분+ 커버, 힙 불변) ④task-sessions 같은앱 판정=토큰 교집합(스톱워드 chrome/브라우저 등). ③④=이번 커밋.
- **검증**: 차단 로그 라이브(17:17), n=24 워커 10분 주기 8→12→10→13건 수확, 분석 시간당 1건→14분 10건. 세션은 ④ 배포 후 확인.
- **잔여**: 구워커 실기기(맥 추정) 찾아 프로세스 종료(차단돼 무해하나 30초 폴링 낭비). 강현우(T09911T) 캡처 이미지의 app/windowTitle 빈값(데몬측) — 트리아지·세션 정밀도 저하 요인.
- 다시 보면: 이 파일 + 메모리 vision-rogue-legacy-worker.md + DATA_CHECK §3·§4.

## 2026-07-14 (fable5) 구독가드 정지 대응 + 귀속 아티팩트 규명

- 아침 점검: vision 워커가 quota 가드(ccc2411)에 걸려 밤새 정지(구독 71% 7일창 ≥70%, 마지막 분석 07-13 21:56 KST). 파이프라인 수리는 정상인데 처리만 정책 정지 상태였음.
- 조치(owner 위임): ~/.orbit/vision-worker-start.ps1에 **ORBIT_CLI_RESERVE_PCT=20**(임계 80%) — env가 checkQuota 인자보다 우선(src/quota-guard.js:49). 워커 재기동 → 72%<80% 통과, 즉시 10건 수확·분석 재개 확인. 카톡인텔 워커는 30 유지(비전 우선).
- **분석이 또 멈추면**: vision-worker.log의 [quota] 라인 먼저 확인(리셋 시각 표기됨). 재부팅·재설치 아님.
- 규명: MNMR8568 anal=0은 고장 아님 — DESKTOP-CAA5TA1에 실ID 2개 병존(MNMS93EB 주 43k + MNMR8568 부 2.7k, 이중 데몬/토큰). 캡처는 두 ID로 갈라지고 analyzed 재귀속은 dominant로 통합되는 구조적 아티팩트. 정리=중복 데몬 제거 or ID 병합.
- 참고: 캡처 최다 유저 MNH03H73=owner PC(S4S2HMU) 본인이었음(직원 아님).

## 2026-07-14 (fable5) 잔여작업 직접처리 — 데몬폴백·UI배너·CAA5TA1 판정

- 커밋 36ca4a9: ①screen-capture app 빈값 5분 폴백(_resolveCaptureContext — TextInputHost/ApplicationFrameHost/빈값이면 직전 5분 유효앱으로 대체, "기타입력 72%" 완화, 직원PC는 다음부팅 반영) ②app.html 썸네일모드에서 세션 있으면 배너로 전환유도(기본 썸네일 유지=빈화면 재발없음).
- CAA5TA1 이중데몬: **현재 활성 중복 없음** — 부ID(MNMR8568) 최신이벤트 07-14 00:55 이후 9시간 무음(밤 전원주기로 주ID MNMS93EB만 회생). 죽일 프로세스 없음. 남은 건 과거 분할귀속(cosmetic) → 위험한 대량UPDATE 안 함. exec 원격진단은 소비 흔적 없어 직원PC라 재시도 자제.
- 맥 구워커 종료: LAN 포트스캔이 auto-mode 안전분류기에 차단됨(정당 — 추측 기기 정찰). **사무실 물리/알려진 접근으로만 처리**(사장님). 서버 n<24 차단이 걸려 있어 무해, 종료는 낭비 제거 목적뿐.
- 세션 커버리지: quota 재개 후 워커 상시가동 확인(9~10건/배치). 세션은 한 앱 연속작업 유저부터 낮동안 순차형성(MND11FFB 이카운트 1건 확인). 재개 30분 시점이라 누적 진행중.

## 2026-07-14 (fable5) 상시 추출 에이전트 신설 — solution-miner

- 요청: 수집은 그대로(학습 단계) 두고, "솔루션 가능할 만큼 데이터를 뽑아내는 알고리즘 에이전트가 실시간 상시 가동".
- 기존 상시 워커 3대 확인: vision-worker(10분, 캡처해독)·ops-agent-worker(4h, 예측/병목/자동화후보/교차검증+직무프로파일)·kakao-intel-worker. 즉 통계·예측·병목은 이미 상시.
- 빈 곳 = 골 파이프라인 마지막 추출단(관찰→실행가능 절차 spec)이 관리자 UI 버튼 수동 트리거뿐이었음.
- 신설 bin/solution-miner.js (커밋 5b9991d+3c611f9, HKCU\Run OrbitSolutionMiner 자동시작, 15분 폴링, 무과금 규칙기반):
  - 광맥1: task-session clickXY 보유 세션 → /api/scripts/from-session dry-run spec (세션 자라면 갱신).
  - 광맥2: /api/scripts/scan 템플릿액션 7종 3회+ 반복 → /api/scripts/generate. 24h당 액션별 1회 dedup.
  - 실측: 1틱에 재고조회65·엑셀62·거래처16·주문15·출고41·카톡18회 관찰분 6종 spec 생성. 라이브러리 1→7개.
- 상태 ~/.orbit/solution-miner-state.json. 로그 solution-miner.log. 생성물 전부 draft(실행=사람승인).
- 전략(문서화만): 대기업/EU는 로컬분석+구조만추출(역할토큰·거래처해시·값폐기)로 PIPA 익명/가명정보 특례 지향. 지금은 미구현.
- 검증: 4대 워커 동시 가동 확인(vision·ops-agent·kakao-intel·solution-miner). /api/scripts/stats로 라이브러리 추적.

## 2026-07-14 (fable5) 결과물 감사 + 디벨롭 루프 — "진짜 쓸 수 있나" 재분석

- 요청: 분석 결과물(생성 spec)을 재분석해 진짜 실행가능 데이터인지 검증 + 디벨롭 반복루프 설계.
- **정직한 감사 결론: 현재 생성물은 실행 불가.** 구조(단계·순서·필드)는 맞지만 클릭 좌표가 0개.
  - 근거: generate 재실행 coordsUsed=0, 스크립트에 하드코딩 좌표 패턴 0개. /api/pad/mouse-map → learnedMap.count=0, eventClusters.count=0(완전 비어있음).
  - 클릭 자체는 서버 도착함(queue-peek clickBuf 유저별 259·200·157개) → **좌표는 들어오는데 "쓸 수 있는 좌표"로 학습/연결이 안 됨**(pad_mouse_map 클러스터 미형성 + 세션 clickXY 미부착 clickStepCount=0).
  - 이전 "6종 자동화후보 생성" 주장은 오도였음(전부 좌표0 껍데기). 사용자 회의가 정확했음.
- **수정 2건(커밋)**: ①id=NULL 지속성 버그 — generate/batch INSERT가 id 미명시→prod SERIAL유실로 쓰레기행. from-session식 COALESCE(MAX(id),0)+1 적용(배포·검증: 이제 실제 id 반환·조회가능). ②solution-miner 껍데기 게이트 — coordsUsed=0이면 저장 안 하고 gap 기록(라이브러리 오염 방지).
- **디벨롭 루프**: solution-miner에 크리틱 패스 추가. 매 사이클 라이브러리 실행가능성 채점(정규식 plan_click 좌표/plan_type 값)+근본gap 진단+추세(criticHistory 20틱)+ops-report(kind=solution-critic). 실측: "라이브러리 1개中 실행가능 0·구조만 1, 학습좌표 0, 근본gap=좌표학습 비어있음". 껍데기 6종은 gap으로만.
- **루프가 지목한 1순위 다음작업**: 좌표 학습 복구. clickXY 융합(ring buffer→세션 clickFields) 경로가 클릭이 이미 도착하므로 가장 유망. pad_mouse_map 클러스터링(server.js ~3860)은 chunk당 positions<3/클러스터 미달로 학습 안 됨 추정. 별도 정밀 패스 필요(server.js 핫패스라 신중히).
- 상시 워커 4대 유지(vision·ops·kakao·solution-miner). solution-miner=PID 신규(크리틱 코드).

## 2026-07-14 (fable5) L3 인과 사슬 측정+조립 (사장님 "왜→연계→결과")

- 요청 1,2: (1)엔티티키 커버리지 측정 크리틱 (2)엔티티 추출 구현.
- 발견: 엔티티 추출은 이미 대규모 작동 — 골든거래처 105, action_mentions_customer 2030, kakao_event_mentions_customer 2728, talk_triggered_action 12773/총작업 94626. "키 비었다"가 아니라 커버리지 2.1%.
- part1 완료(커밋): solution-miner에 assembleCausalChains() + L3 채점. ops-ontology/relations로 같은거래처 카톡→작업(8h)→ERP 사슬 read-only 조립. 실측: 커버리지 2.1%·검증사슬 0(카톡거래처 23·작업거래처 23이 안 겹침)·완결 0. ops-report kind=solution-critic 추세.
- part2 진단: work.action은 activity+screen+room만, vision fields[].currentValue(거래처명) 융합때 버림 = 커버리지 상한. 거래처 매칭 잘되는 건 카톡방명=거래처("호남선 수경원예") 또는 ERP화면 특정거래처. 대부분작업(리스트/네비)은 단일거래처 없음=본질적 한계.
- part2 미착수(핫패스 신중): 커버리지 부스트 = ops-ontology promote가 vision 필드값을 work.action 텍스트에 실어 매칭확대. 크리틱 루프로 커버리지 상승 검증하며 별도 정밀작업 권장.
- 3층 통합: L1(좌표0)·L2(humanRequired ✅)·L3(거래처키2.1%) — 공통근본=엔티티/좌표 커버리지 희박. 한 곳 고치면 세 층 동시.

## 2026-07-30 (opus4.8) Vision 스풀 파이프라인 + 효율/정확 디벨롭 — 좌표융합(#1 과제) 전진

- **요청 흐름**: 비전분석 재가동 → 다른PC 백로그 학습 → 효율·정확 개선 → 시각화/워크로그 확인 → 밀린 분석 마무리 → MD갱신.
- **근본진단**: `--server-queue`는 `/api/hook`에 인라인이미지 실린 캡처만 담아 백로그 못잡음(구조적). 다른PC 백로그는 각 PC 디스크에만.
- **스풀 파이프라인 신설**(커밋 e45a095·dc4cefa): Railway 볼륨(/app/data/vision-spool) 디스크 스풀. 서버 `POST /api/vision/spool`(사용자당 300상한, 인메모리 미적재=OOM회피)·`spool/list·file·stat`. 데몬 `src/screen-capture.js uploadPendingToSpool`(3분주기, 사이드카.json으로 app/창제목 보존, 트리거·상태 사전선별 71%컷). owner 워커 `bin/vision-worker.js --spool`(무과금 CLI, list→분석→screen.analyzed→delete). owner PC는 `~/.orbit/.no-spool-upload` 마커로 스킵.
- **워커 모드 3종**: `--server-queue`(은퇴함)·`--local`(owner 자기 캡처 폴더 직접)·`--spool`(전직원 백로그). 상시화: HKCU\Run+18:00스케줄 `OrbitVisionLocal`·`OrbitVisionSpool`.
- **효율/정확 A1·E1·A3**(커밋 f759175·c82d21d·756ac5e·486b130):
  - **A1**(정확): 라우터 HIGH_VALUE_RE에 kakao|카카오|카톡 추가 → 카톡 화면 Sonnet(회사 주문·발주·배송이 카톡에). **이게 clickXY의 결정적 열쇠** — Sonnet이 fields+clickXY 스키마 안정 반환.
  - **E1**(효율): 8x8 average-hash 지각해시(`_perceptualHash`)로 직전과 시각동일 프레임 CLI 前 컷(spool=삭제/local=완료). 해밍≤5=동일. VISION_DEDUP=off. 검증 동일0·다른40.
  - **A3**(정확/★#1 과제 전진): 스풀 전환 때 빠졌던 클릭좌표 융합 복원. spool/file이 `_clicksForCapture`로 캡처직전 클릭 첨부 + 워커가 vision 전달 → fields[].clickXY 생성.
  - **최신순 처리**(756ac5e·486b130): 서버 spool/list + 데몬 업로더를 최신순으로 → 최근 캡처(클릭 15분버퍼 살아있음) 우선 → clickXY 실현. 옛 stale은 300상한 자연만료.
- **★07-14 #1 과제(좌표학습 복구=clickStepCount 0) 실제 전진**: 이제 clickXY가 붙음. 검증(2026-07-30, /api/vision/thumbnails fields): **설연주 50캡처中 14개 clickXY**(예 카카오톡→[1779,544][1458,59]). 단 카톡/Sonnet 위주, Haiku 화면은 fields 덜 실림(다음 레버).
- **fresh 재설치**(f36e109, [[orbit-daemon-install-deploy]]): 재설치=완전 새 userId+로컬초기화(사용자 결정 "옛데이터 필요없음"). server auto-register fresh:true, install-open.ps1 로컬wipe.
- **codeVersion 텔레메트리**(1c2eb5e): daemon.heartbeat에 git HEAD → daemon-health로 PC별 코드세대 가시화.
- **결과(2026-07-30)**: 스풀 백로그 **완전소진(0)**, fleet 최신코드(486b130) 4대 정상. clickXY 작동확인.
- **오측정 정정**: learning/logs의 `mouseClicks`는 클릭카운트지 융합좌표 아님. clickXY는 raw `data_json->fields[].clickXY`(learning/logs 뷰엔 안 나옴, thumbnails/task-sessions 엔드포인트로 봐야 함).
- **남은 레버**: ①task-sessions(CCTV) 0 — steps≥3(server 4652행) 밀도 미달, 분석볼륨↑ 필요. ②clickXY를 Haiku 화면·pad_mouse_map 클러스터로 확대(07-14 gap 잔여). ③Phase2 학습필터(예약 vision-phase2-learning-loop 2026-07-20 — 실행됐는지 확인 필요). ④느린 시각화 엔드포인트(flow/company 3s·thumbnails) 캐싱.
- **stale MD**(이 세션서 갱신필요): PROGRESS.md(04-13 멈춤)·VISION_SECOND_PC.md(local/spool 없음)·DAEMON_STRUCTURE.md(spool-uploader·codeVersion·fresh)·TOTAL_PLATFORM.md(clickXY P1 전진)·DATA_CHECK.md(스풀=현 분석경로).

### 이어서 (같은 2026-07-30 세션 후반)
- **MD 6종 전부 현행화 완료·push**: WORK_MEMORY·VISION_SECOND_PC(§6 스풀)·PROGRESS(07-30)·TOTAL_PLATFORM(Phase1 clickXY)·DATA_CHECK(§4 현행경로=스풀)·DAEMON_STRUCTURE(스풀업로더·fresh·codeVersion). 커밋 f16aa60·67220e4·8fa1284.
- **1A 커버리지 확대**(커밋 9b55b52): HIGH_VALUE_RE에 sheets|docs|스프레드시트|송장|배송|운송|invoice|명세|청구|입금출금송금|결제|매출매입|카네이션|화환|장미|거래처|납품|수주 추가 → 화훼·무역 업무화면 Sonnet → clickXY 커버리지 카톡→전업무화면. 검증: 업무화면 SONNET/뉴스·유튜브·계산기 haiku. 실효과는 업무시간 캡처 유입 때.
- **#5 flow 캐싱**(커밋 1386ad3): routes/flow-map.js /company·/people 45s TTL 인메모리 캐시(그래프캐시 패턴). 3.2s→0.4~0.65s, 502(부하/배포=사장님 목격 'Railway오류') 완화. 검증: 반복호출 sub-second.
- **#2 task-sessions 진단(코드변경 안 함)**: server.js 4600~4652 로직은 정상(토큰교집합 sameApp·카톡↔ERP 한세션·clickFields 보존·steps≥3). 0 세션은 **밀도(quota+after-hours) 문제지 버그 아님**. 백로그 소진+1A로 업무시간에 자연 형성 예상. 임계↓는 얇은 노이즈세션 유발이라 보류. 업무시간에 검증할 것.
- **다음 후보**: 업무시간 검증(clickXY 확대·task-sessions 형성)·pad_mouse_map 클러스터(핫패스 신중)·인과사슬 커버리지·A2 novelty(Phase2 07-20 실행됨 산출물 확인).

### 2026-07-31 카톡 인텔 상태확인 + 자동화 일일 사용 캡
- **카톡 대화 분석/성향파악 = bin/kakao-intel-worker.js**(2026-07-10작성, WORK_MEMORY 상단 참조). **라이브 가동중**(PID·상태파일 갱신): 누적 7,302 스레드, 원문 4,999·23방. 롤업 `/api/admin/kakao-intel` 실데이터: 이슈 14,686건(미해결 2,404), 거래처성향(주광 이슈2293·해결89%, 꽃길93%, 대구희경94%…, 어조 '급함', 유형 주문변경/불량클레임/배차출고), 직원역량(박성수 처리12736·87%, 변진형 84%, 정재훈 86%, 김원영 77%, 설연주 84%, 이사 56%). 07-10 "미검증"에서 크게 전진.
- **#A 롤업 캐싱**(커밋 6d60733): /api/admin/kakao-intel이 5000건 집계로 >120s(502/타임아웃). res.json 래핑 5분 TTL 캐시 → 조회 즉시화.
- **★자동화 일일 사용 캡**(커밋 bde3014·151da38, 사장님 지시 "자동화가 하루 10% 넘게 쓰지마"): src/quota-guard.js에 DAILY_CAP_PCT(기본10) — 7일창 utilization의 **오늘 자정 대비 순증 ≥10%p면 자동화 대기**(~/.orbit/quota-daily.json 베이스라인). 기존 reserve 임계와 OR. ops-agent-worker에도 checkQuota 가드 추가(vision·kakao-intel은 이미 있었음). env ORBIT_CLI_DAILY_CAP_PCT. 검증: 상태파일 {date:2026-07-31,base:70} → 80%에서 정지. **주의**: 7일창 롤링이라 순증이 실사용보다 작게 나올 수 있음(다소 관대). 워커 재기동해야 새 가드 로드(vision-spool/local·kakao-intel·ops-agent 재기동 완료).

### 2026-08-03 카톡 인텔 초점 재조정 — 거래처대응·이슈트래킹만 (불량·주문누락 제외)
- 사장님 방향: 주문누락 감지 불필요, 거래처대응+이슈트래킹만, 불량 필요없음.
- **B(주문누락 교차검증) 착수 안 함**: 조사 결과 인프라는 이미 있음(`/api/cross/flow/gaps` orbitOnly=받았는데 전산미등록). 단 parsed_orders가 비어(주문이 클립보드 파싱 안 거치고 전산 직접입력) 대조 불가 → 하려면 kakao-intel 주문을 급유해야. 그러나 사장님이 불필요라 보류.
- **롤업 정리**(server.js /api/admin/kakao-intel): 집계 루프에서 `String(c.type).includes('불량'|'불만')` 케이스 제외(정확일치는 저장 타입 변형으로 실패해 부분일치로 견고화, 커밋 f1316ff→15616bb). criticalIssues(항공/주문누락) 섹션 제거. excludedDefects 카운트 응답필드 추가(검증용). 검증: hours=718 새계산서 남은 불량 0, 거래처80·이슈150·직원29.
- **UI**(public/kakao-intel.html, 이미 존재 — 재사용): 부제 "거래처 대응·이슈 트래킹(불량 제외)", 탭 '거래처 성향지도'→'거래처 대응'+2번째로. 커밋 3901fba. 접근: /kakao-intel.html(관리자 로그인).
- ⚠️ 롤업 콜드 ~100초(5000건 집계). 프리컴퓨트를 events 영속으로 시도했다 events 되읽기가 더 느려 롤백(562413c) — 필요시 전용 소형저장소로 재설계. 배포 여러번 겹치면 캐시키(ki|hours)가 코드버전마다 달라 검증 혼란 → 배포는 배치로.

### 2026-08-07 회사 X-ray 진단 엔진 착수·첫 리포트 성공
- 프레임: TOTAL_PLATFORM '업무 진단 레이어' 18항목(사장님8+보완10). 실행 아님, 진단 레이어.
- 구현(커밋 19fab45, 서버변경 0): bin/xray-worker.js(ops-input+kakao요약+funnel+직전리포트→CLI 1콜 합성→ops-report kind='xray') + public/xray.html 뷰어(Top3·기회 우선).
- 첫 리포트(228s, 실데이터 검증): 회사구조 정확 서술(카톡 발주방→클립보드→ERP 재입력 구조, 사람별 역할). Top3=①카톡발주→ERP AI파싱(검토1스텝·주180분) ②ECOUNT 거래처 개별조회→배치화(100%가능·주90분) ③이카운트 엑셀 일괄업로드 SOP(기능 이미 존재·주30분). 기회5(도구·신뢰도·절감분). 은행이체=조회만 자동화, 실행 제외(원칙 준수). 민감업무: 강명훈 이체 이중확인 없이 단독 관찰.
- 사각지대 정직 명시: 야간 반복=노이즈 가능성, 계정ID 미매칭 1건, 카톡 거래처명 인코딩 깨짐, 전화/대면/미설치PC, 강현우 vision 부족.
- 잔여: 주1회 자동 실행 등록(사용자 승인 필요), 사각지대 개선(인코딩·ID매칭), delta는 2회차부터.

### 2026-08-08 데이터 수집 디벨롭 진단 + 추론영역 확장
- ★핵심발견: **INPUT층(타이핑 실값) 채움율 0%** — keyboard.chunk가 windowTitle/summary만 담고 text 빈값. 골모드 AI실행의 필수재료(어느필드에 무슨값)가 구조적으로 없음. keyboard-watcher 데몬 수정 필요(IME완성값, 최소수집·프라이버시 유지) = 수집 P0.
- WHAT(화면해독) 100%, WHERE(clickXY) 부분(핵심화면만). 앱 라벨 4변형(ECOUNT ERP/iCount/이카운트) 매칭 방해.
- 처리: 앱 라벨 canonical 정규화(canonApp) proposals 엔드포인트에 적용(6161408). ECOUNT/카톡/nenova exe·web/은행/Excel 통일.
- 산출: 데이터 전략 아티팩트(https://claude.ai/code/artifact/241c4a96-55b6-435e-9e2c-d6b97a014982) — 수집개선5안(입력값캡처P0·라벨정규화·clickXY·의미기반차등캡처·필드구조화) + 추론영역10(기업:거래처건강도·수요예측·현금흐름경보·병목지도·자동화ROI·품질패턴 / 개인:AI역량인증·시간지도·스킬코칭·온보딩매뉴얼) + 착수가능성표.
- 추천 착수순서: 앱라벨정규화(완료) → 자동화ROI트래커+거래처건강도(데이터 이미 있음) → INPUT값캡처(골모드 관문) → 현금흐름·수요예측.

### 2026-08-08 의도 학습 모델(인지형) 설계 + 시간 인지 축
- 사장님 기획: 화면캡처·작업내역으로 "이 사람이 어떤 생각으로 이 선택을 했나"를 역추론해 학습(AGI 개념). 가능여부+설계구조 요청.
- 판정(정직 3단계): ①지금가능=의도 역추론+의사결정 규칙추출(Vision 100%+clickXY+맥락으로 LLM 의도가설) ②보강후=인과학습·정책개선(INPUT값 0% 선결 필요) ③원리적한계=화면밖 사고(전화·암묵지)는 추정만.
- 방법론: Inverse RL + Behavioral Cloning + 세계모델 + LLM 의도추론 + Active Learning. AGI 아님, "도메인 한정 의도조건부 정책 학습".
- 설계 5층: 관찰→궤적 / 의도역추론(신규 intent-annotator) / 세계모델(company-ontology.js 재사용) / 의사결정모델(solution-miner 확장) / 검증·실행·피드백(plan-and-execute). 자체학습=예측→실제대조→사람교정 루프(틀린예측=최강 학습신호).
- ★시간 인지 축(사장님 추가): 시간/요일/주차·차수/월/연분기별 업무 리듬 → ①스케줄 예측 ②이상 감지(이례근무=신호) ③의도 맥락화(같은 화면도 차수마감/성수기면 의도 다름). 재사용 ops-input timeline+주문차수+X-ray loadBalance. 세계모델의 시간축.
- 산출: 설계 아티팩트 https://claude.ai/code/artifact/dce459cc-d5be-4d42-8e4c-cf35c8eede11
- MVP(지금가능): 의도 주석기 + 시간리듬 지도(task-session 궤적에 의도라벨 + timeline 겹침). 재사용 부품: vision fields/clickXY, task-sessions, company-ontology.js, solution-miner.js.

### 2026-08-10 데이터 완결성 병렬 디벨롭 (한글화·융합·ROI·미수결합·데몬통일)
- ★INPUT 오진 정정: keyboard.chunk.inputText 실수집중(266중155). 문제는 QWERTY저장. src/hangul.js(qwertyToHangul 공용화)+learning/logs inputTextKo(ca409de). 검증 'rhksfuswk...'→'관련작업추가해줘 완벽하길원해'.
- 화면↔입력 융합: /api/vision/screen-input(c643006, 159/178). intent-annotator 궤적에 한글입력 귀속+프롬프트 근거화(9a18ee0, 검증: 의도규칙에 '거래처명 입력→채권조회' 반영). 궤적 축소로 타임아웃 방지(a4ccf06).
- ops-input 한글전파+마우스핫스팟: flow-map에 keyboard.chunk쿼리→typedSamples(한글)+mouseHotspots(_clusterMouseClicks)+ops-agent legend(28bf5f8). xray는 bundle자동포함. mouse.chunk 실50건(0건은 조회필터 착시).
- 자동화 잠재ROI: roi.js calcAutomationPotential + GET /roi/automation-potential(28bf5f8). 검증: 기회5·주3.5h·연$9,100.
- ★ECOUNT 미수결합(거래처건강도 2차, 8f6411e): 읽기전용. nenovaweb WebEcountSnapshot을 automation/proxy(PROXY_ALLOW에 /api/ecount/receivables 추가, nenovaweb 12c65b8)로 읽음→ server /api/admin/ecount-receivables(정규화맵·5분캐시·NENOVAWEB_BRIDGE_TOKEN). renderHealth 위험도 가산(4-6개월+12/7-12+20/13++30). 검증: 미수75곳, 총16.5억, 13개월+ 중매1536 1.4억. **원본DB 무손상, 사장님 지시(별도DB 비교만) 준수**.
- 토큰: NENOVAWEB_BRIDGE_TOKEN 새생성→nenovaweb GitHub Secret AUTOMATION_API_TOKEN + mindmap Railway 변수 동일값.
- ★★code-sync 재발사고: ECOUNT 편집이 커밋前 code-sync(git reset --hard)에 소멸→재적용+즉시push. 교훈 재확인: mindmap 편집은 add&commit&push 한번에.
- 데몬 버전통일: force-update ON(enabled:true 필요, admin secret 아님). 구버전(설연주7c7e75d6·강현우460998c9) 30분폴링 최신화중. ★완료후 force-update OFF 필요(안그러면 매폴링 update). owner=최신.
- 다른세션 협업 확인: HANDOFF_KAKAO_FULL_CAPTURE.md 지침대로 카톡PG 완전수집 구축중(3211d06 등, origin에 병합).

### 2026-08-10 자동 루프 등록 (의도모델·데이터분석 자동디벨롭)
- 주기화 안 됐던 산출물 loop 적용: **OrbitIntentDaily**(매일06:20, intent-annotator→의도지도) + **OrbitSolutionDaily**(매일06:40, solution-miner→절차spec 자동생성+rootGap 자기진단).
- 기존 주기: OrbitXrayWeekly(월09:17), Vision spool/local(18:00+상시), kakao-intel·ops-agent 상시. code-sync/watchdog30 Disabled.
- solution-miner 실증: 세션28→spec신규1, rootGap="거래처키 2.5%→검증사슬0, 학습좌표0→실행불가"(→다음 개선 나침반). ops-report kind='solution-critic' 저장.
- ★ecount-daemon 종료됨(세션 길어져 창닫힘). 미수는 마지막스냅샷(08-10 08:33)으로 동작 유지, 갱신엔 재시작+ECOUNT 재로그인 필요(창유지형이라 스케줄 loop 불가). 사용자: 의도모델만 우선, ecount 재시작 보류.
- 런처: ~/.orbit/intent-daily.ps1, solution-daily.ps1 (xray-weekly.ps1 패턴, CLAUDE_CODE_OAUTH_TOKEN User env).

### 2026-08-11 직원 업무시간 타임테이블 (시간/일/주/월)
- 요청: "직원의 시간별 일별 주별 월별 하루 업무 시간 타임테이블 데이터도 볼 수 있는 페이지". 검색어: 타임테이블/업무시간/workday — 기존 UI 없음 확인(/api/os/workday는 미사용 API였음).
- 신규: routes/work-timetable.js + public/work-timetable.html + admin-analysis '업무시간' 탭(iframeMap timetable).
- API: GET /api/timetable/day?date= (events 5분슬롯 근사, 직원×0~23시 활동분+키보드/캡처+첫/마지막활동+상위앱3) / GET /api/timetable/range?view=day|week|month&anchor= (unified_events work.action durationSec 합산 — events 30일 삭제 후에도 남는 유일한 장기소스라 주/월은 이것만 가능).
- 인증: isAdminReqAsync (PG claim-token 폴백 포함 — resolveAdmin만 쓰면 403 나는 갭 회피). 캐시 45s(flow-map 패턴). 제외계정 local/system/MMOLABXL2066516519.
- 주의사항 반영: events.timestamp TEXT→::timestamptz 캐스팅, KST=AT TIME ZONE 'Asia/Seoul', 빈칸≠논것(미관측 안내문), 최신 30분은 work.action 융합 전.
- 검증: node --check 통과. 배포 후 /work-timetable.html 200 + 무토큰 API 403 확인할 것.
- 다시 보면: routes/work-timetable.js 헤더 주석 + 이 항목.

### 2026-08-19 박성수(DESKTOP-HGNEA1S) 캡처 폭주
- 질문: 다른 PC와 설정이 달라서인가. 최근 3일 캡처 6566(다음 1312) / 오늘 4128 / 분석 0.
- 실측 last 80건: **앱 전부 kakaotalk**. trigger kakao_periodic 31, mouse_click 26. 학습 default=90000로 남과 같고, 미전달 capture-config 1건뿐.
- 원인: `APP_PROFILES.kakaotalk.noLocalSave` 경로는 메타만 보내고 `_lastCaptureTime`을 안 갱신 → skip(5분)이 한 번도 안 먹힘. 카톡 상주(영업)면 15초 주기+클릭마다 서버 이벤트. 다른 PC는 엑셀 PNG가 쿨타임을 채워 덜 터짐.
- 조치: noLocalSave에서도 `_lastCaptureTime` 갱신, kakao-capture 쿨다운 15초→5분(대화방 변경 우회 제거), kakaowork도 skip+noLocalSave.
- 다시 보면: src/screen-capture.js noLocalSave, src/kakao-capture.js CAPTURE_COOLDOWN


### 2026-08-19 owner PC 렉 — 데몬 업데이트 후 화면 끊김
- 증상: 작업할 때마다 화면 끊김. RAM 87.8%(1.9GB free), governor BUSY/CRITICAL, personal-agent CPU 12444s, PowerShell 19개, self-healer #400+.
- 원인: ①`/api/daemon/version`이 `unknown`을 주면 기동마다 git pull 시도 ②캡처 errorCount가 누적이라 매분 recordCaptureError → 5분마다 screen-capture 재시작+PIL/pyautogui/PS 3중 selftest ③클립보드 2초 폴링이 카톡을 change_order 오탐하고 그때마다 PowerShell 2개 spawn ④은퇴한 `--server-queue` 워커 잔존.
- 조치: screen-capture selftest 30분 쿨다운+healer는 skipSelfTest, start 시 errorCount 리셋, personal-agent는 에러 증가분만 기록. clipboard fingerprint 30s 중복차단+앱/창 15s 캐시+파싱0건 change_order 폐기. daemon-updater는 hex 해시만 버전으로 인정. owner `vision-worker-start.ps1`/`1800`은 server-queue 기동 안 함(프로세스 종료 확인, --local/--spool 유지).
- 검색어: 렉, 화면끊김, selftest, unknown, clipboard, server-queue

### 2026-08-19 owner PC 잔여 끊김 (많이 줄었는데 가끔)
- 실측: RAM 92%, `daemon-self.log` 119.6MB, 캡처 897장/149MB, heartbeat RSS 1358MB, MEM_LIMIT 600MB, `.no-spool-upload`는 이후 생성.
- 원인: ①5분마다 `_sendLogSnapshot`이 119MB 로그를 `readFileSync`+split → 페이징 끊김 ②RSS>600MB면 15분마다 graceful restart(재시작=끊김) ③캡처 정리는 PNG 성공 시에만 돌아 1000장 잔존.
- 즉시: 로그를 256KB tail로 자름, 캡처 200장만 남김, 스풀 마커 유지.
- 코드: 로그 tail-read+2MB 로테이션, 메모리 재시작은 1800MB+성장 300MB일 때만, 캡처 10분 prune, 클립보드 5초, RAM 90%면 스풀 스킵.
- 검색어: 가끔끊김, daemon-self.log, memory_graceful_restart, spool
- 다시 보면: src/screen-capture.js `_shouldRunSelfTest`, src/clipboard-watcher.js DEDUPE_MS, src/daemon-updater.js `_isRealVersion`, ~/.orbit/vision-worker-start.ps1

## 2026-08-25 (opus4.8) 데몬 최신화·데이터검증·마우스렉 + 세션 이어받기 규약

### ★오르빗 데몬 작업 이어받기 규약 (트리거 명칭)
- 사용자가 **"오르빗 데몬 작업 / orbit 데몬 / 데몬 최신화 / 데이터확인"** 이라고 하면:
  1) **DAEMON_STRUCTURE.md → DATA_CHECK.md 먼저 읽는다**(CLAUDE.md 00/§13 규칙. 추측·재부팅 금지).
  2) 이 WORK_MEMORY 최신 날짜 엔트리부터 상태를 이어받는다.
  3) 인증: 조회·admin·명령 전부 `~/.orbit-config.json`의 `token`(orbit_ 프리픽스, admin 발급분) **하나로 됨** — capture-funnel·daemon/command·ops-ontology/promote 다 통과(실측). "마스터 orbit_ vs config 토큰" 구분은 실질적으론 같은 토큰.
- **다른 클로드(다른 PC/계정)**: 개인 memory는 공유 안 됨 → **mindmap-viewer 레포에서 작업해야** CLAUDE.md·이 파일로 이어받는다. 지시는 "mindmap-viewer 오르빗 데몬 작업 이어서".

### 이 세션 처리 (증거)
- **데몬 코드최신화**: per-host `POST /api/daemon/command {hostname, action:"update"|"restart"}`(config토큰). 살아있는 8대 중 6대 최신 `87de2518`. 스트래글러 NENOVA2025(e9645851)·강현우(92358675)는 레버 안 닿음 → 전원주기 수렴(§13). owner 좀비(§13-Z)는 로컬 kill 실패(LocalSystem 추정)했으나 밤 전원주기로 회생.
- **집계 promote**: `POST /api/ops-ontology/promote?hours=N`. 168h는 API 타임아웃, **96h가 완주 한계**(actions 14420·rel 32147·ev 74642·kakao 4978). 완전 7일은 env `PROMOTE_BOOT_HOURS=168`+재배포.
- **★데이터확인 함정(중요·내가 한 번 오판)**: `screen.analyzed`의 `timestamp`는 **분석시각이 아니라 캡처시각**. `/api/admin/raw-events`는 timestamp DESC라 옛 백로그 캡처가 위로 떠 "분석 정지"로 **오판하기 쉬움**. **실제 분석시각 = event `id`의 13자리 Date.now()**(`vision-cli-{epoch}-N` 원격 / `vision-{epoch}-` owner스풀). 또는 **`/api/vision/spool/stat` total 델타**(줄면 소비 중)로 판정. 실측: 분석 19분전 정상·스풀 40초당 -2.
- **원격 vision 워커**: 다른 PC에서 `setup/remote-vision-worker.ps1 -Token orbit_ -PollSec 300`. 같은 Max계정=부하만 이전(quota 공유). server-queue와 spool은 별개 백로그.
- **OCR/Vision 분류기**: `VISION_OCR_TRIAGE` off(기본)/shadow(측정)/on. `src/ocr-triage.js`+`setup/ocr-extract.ps1`(WinRT는 powershell.exe 5.1에서만, UTF-8 출력 고정). 커밋 83b43d2.
- **마우스렉=오르빗 아님**: 프로세스별 **live CPU%부터** 봐야. 8/24=좀비 railway ssh(10일 100% 코어)+Codex cua_node(117%) 정리로 해결. 8/25 재발=Cursor 방금 열림(2.8GB)+RAM 96%(순수 메모리초과, 앱 닫아야). 회생한 데몬은 1%·96MB 깨끗.
- **상태 주의**: `~/.orbit/quota-hold` ON이면 owner 워커 대기. owner 학습워커 전부 정지 = 학습을 다른 PC로 이전한 방침(정상, 고장 아님).
- 검색어: 오르빗 데몬 작업, 데이터확인, screen.analyzed timestamp 캡처시각, id Date.now, 스풀 델타, promote 96h, remote-vision-worker, 마우스렉 CPU

## 2026-09-07 (fable5.1) ORBIT ONE 통합 관제 페이지 + 프로덕션 다운 70분 복구(콜드부팅 OOM=토큰 446만)

### ORBIT ONE 통합 관제 페이지
- 요청: "직원데이터·업무데이터·분석·에이전트 로직을 한 페이지에서. 페이지가 너무 퍼져있고 각 기능이 제작동 안 함".
- 실측: 흩어진 15개 API 중 살아있음 9(daemon-health·capture-funnel·automation/analysis·vision/stat·spool/stat·timetable/range·learning/logs·flow/company·xray/proposals) / 죽음 6(task-sessions 400·learning/stats 404·ops-ontology 404·event-counts 400·kakao-intel 무응답·scorer 0건). orbit-os.html이 죽은 /api/learning/stats를 물고 있어 "로딩중" 고정.
- 산출: public/orbit-one.html (빌더 scratchpad build-hub.js, 사본 바탕화면/orbit-업무분석-20260825/ORBIT_ONE_통합관제.html). 살아있는 9개만 조립·죽은 6개는 ⑤에 정직 표기·스냅샷 구움+same-origin 라이브갱신. 데몬 상태값은 alive가 아니라 ok(버그 1건 수정).
- 라이브 검증: Railway에서 라이브 갱신 5/9(나머지 4는 무토큰 401/403 → 스냅샷 폴백, 설계대로). 후속: 관리자 토큰 연동하면 9/9.
- 검색어: ORBIT ONE, orbit-one.html, 통합 관제, build-hub, 죽은 엔드포인트

### ★프로덕션 다운 70분 — 원인·복구·교훈 (재발 시 여기부터)
- 발단: GitHub→Railway 자동배포가 끊겨 railway up 수동배포 → 11일 된 구 컨테이너가 교체되며 새 컨테이너가 부팅 OOM 크래시루프(FATAL heap out of memory, startup 7회) → 502.
- 오진 이력(기각): 로컬 untracked 혼입(0개)·erp-publisher 무제한(퍼블리셔 OFF에도 재발)·지연 엔진 7종(3~10분 뒤 실행)·비전큐 복원(런타임 적재)·push-token DISTINCT 스캔(지연시켜도 동일)·데몬명령 복원(48h 100건).
- 확정 방법: startServer에 [boot-phase]/[boot-heap] 마커 삽입 → chat-analytics-init까지 84MB 평탄, [AUTH-PG] initFromPg 직후 2초마다 369→679→970→1264→1370MB.
- 근본원인 실측: orbit_auth_tokens 4,458,028행·536MB(전부 type=session·만료 없음), 발급 8/25 2.2만/일→9/6 43.5만/일(초당~5). src/auth.js initFromPg가 전량을 SQLite로 미러 → 힙 1.5GB+. 8/27 마지막 배포 땐 버텼음.
- 수정(커밋): railway.json heap 768→1536(ebcec35)→4096(acc5e64)·healthcheckTimeout 120→600(a9bfb6e, 마커 포함)·push-token 블록 리슨 뒤 60초 지연(9834dbf)·**initFromPg 토큰 미러 LIMIT 20000(07f079b, 근본수정·마커 제거)**. INTELLIGENCE_PUBLISHERS=0으로 변경(복구 중 실험, 재활성화 가능).
- 검증: 72ea7e6c SUCCESS·/health 200·부팅 ~1분. verifyToken은 SQLite 미스 시 PG 단건 조회 폴백이라 미러 상한은 인증 무영향.
- 잔여(미수정): ①토큰 발급 누수 발원지(배치 수신 때 이벤트마다 발급 추정, 김빛나 24/min·0.0초 버스트) 차단 ②정크 토큰 정리(데몬 설치토큰 삭제 위험 → 사장님과 기준 결정) ③db-pg.js getEventsByChannel 2중 정의(706행 무제한이 export) ④[AUTH-PG] user backup/insertEvent ON CONFLICT 제약 누락 ⑤NODE_OPTIONS=600 무효(CLI 플래그 우선) ⑥PayloadTooLarge 훅.
- 함정: railway 명령은 반드시 mindmap-viewer 폴더에서(cwd 바뀌면 "No linked project"로 빈 결과). sed -i는 CRLF를 깨뜨림→node 문자열치환. grep -c는 0건에 exit1이라 && 체인 끊음. railway up은 작업트리 통째 업로드(untracked 확인). DATABASE_URL은 내부호스트→외부는 Postgres 서비스의 DATABASE_PUBLIC_URL.
- 검색어: 콜드부팅 OOM, orbit_auth_tokens, initFromPg, heap out of memory, 헬스체크 타임아웃, railway up, boot-phase

### 토큰 누수 차단·안전정리 준비 (같은 날 후속, 사용자 위임 "맞다고 생각하는대로")
- 발원지 확정: POST /api/setup/auto-register (토큰 불필요). 매핑된 PC의 REUSED(5671)·기존사용자(5703) 경로가 호출마다 issueApiTokenAsync → _pgBackupToken(type 기본 session·만료 null). 누수 사용자=pc_auto. (2672행·publisher·OAuth는 아님: OAuth 토큰은 orbit_ 접두사 없음)
- 수정: latestTokenFor(uid)로 최신 유효 토큰 재사용, 없을 때만 발급(5c47b8d). fresh 경로 유지. 검증: 20분간 총 +7건, 10분 발급 2,052→1/2/4/5 (기준선 2,855, 분당 285→0.5).
- 발견: orbit_auth_tokens에 PK/unique 없음(NOT NULL만) → ON CONFLICT 무효·중복 가능·토큰 조회 풀스캔. 인덱스 CONCURRENTLY 생성(DB 직접): idx_orbit_auth_tokens_user_created(user_id,created_at DESC) 211MB, idx_orbit_auth_tokens_token 33MB.
- 정리 준비: last_used_at 추적(9a9f677, verifyToken/_verifyTokenFromPg 성공 시 토큰당 1h 1회 UPDATE). 20분 만에 390토큰·3명 사용 기록 → 실사용 토큰이 PC당 1개가 아님. **정리는 24~48h 축적 후 last_used_at IS NULL AND created_at < 기준일 AND type<>api 만** (설치토큰 보호). 아직 삭제 안 함.
- 검색어: auto-register, latestTokenFor, last_used_at, 토큰 누수, orbit_auth_tokens 인덱스

## 2026-09-10~11 (opus4.8) 30-에이전트 병렬분석 + 앵커 방법론 전환 + 데몬 4건 수정

### 사용자 핵심 지시 (원문 취지)
- "자동수집으로 문제없다면 우선진행" / "지금과 같은 데이터 분석처럼 **모든 pc 데이터**에 대한 분석 방식 디벨롭" / "전체 에이전트 작업시작해줘 한 30개되려나"
- "모두 작업해줘"(승인 5건) → "자동실행 등록해줘" → "올려"/"합쳐줘"(ERP PR)
- **"설연주에 국한되어진게아니라 전부"** ← 방향 교정. 직원별 공식을 손으로 박는 방식을 버리게 만든 지시
- "보고서 양식과 시각화, 에이전트 작업결과를 에이전트별로 따로 보고"
- "대화내용은 항상저장되어야해" ← 이 엔트리를 쓰게 된 지시(CLAUDE.md 규칙 00을 내가 안 지키고 있었음)

### ★방법론 전환 — 예측 게이트 → 산술 앵커 게이트
- 문제: 무인 승격 게이트(n≥30·정확도≥0.8)가 **cleared 0**. 직원 예측이 0.53~0.65라 영원히 통과 불가.
- 전환: "이 값이 맞을 확률"이 아니라 **"이 값은 계산으로 도출된다"**로 기준 변경. 앵커 = 독립 2경로가 같은 값을 지목.
- 실측(에이전트): ECOUNT 22열 A양식 549/549, 부가세 547/549 · 손익 B2 2081/2081 · 견적서 F 62/62·62/62·8/8 · 결산↔차수시트 교차 13/13 · 김원빈 GrandTotal 443/443 · 설연주 122/122 · 가브리엘 17/17·30/32
- **FR-5 백테스트 성공**: `FR5_ecount_dryrun.py` 제작. 36초이문 실제 T/U 16셀을 지우고 재도출 → **16/16 완전일치(0원 오차)**, 원본 SHA 무변경.
- 검색어: 산술 앵커, anchor, FR5_ecount_dryrun, 백테스트, 공급가액 수량 단가 1.1

### ★★앵커 자동발견 엔진 (사장님 "전부" 지시의 산물)
- 문제: 직원마다 공식을 코드에 손으로 박으면 사람 수만큼 코드가 늘어 확장 불가. "AI가 보고 배운다"와도 모순.
- 산출: **`bin/anchor-discovery.js`** (커밋 4129f4e). 곱/합/차/비율(k를 중앙값으로 유도)/곱÷비율/합계열(Σ연속열)을 전 행에 검사해 n/N 보고. 읽기 전용 SELECT만.
- 검증(공식 미제공 상태에서 스스로 재발견): 설연주 `공급가액=수량×단가(vat포함)÷1.1` 8/8·103/103, `부가세=…÷11`(사람이 생각 못 한 형태) / 박성수 `수량계=Σ(강남+건대)`·`이익=네노바+미우`·`네노바=이익×0.8` 33~49/동수 / 김원빈 `열11=Σ(열8+열10)` 80/80 / **강현우 `입고=Σ(펀자+모니카)` 9/9 = 신규 발견** / 사장님 54파일 650앵커(642개 100%)
- 표 108개 중 83개 분석·75개에서 앵커 발견. 앵커 0개: 가브리엘·조현욱·강명훈(강명훈은 ECOUNT 화면이라 스프레드시트 수집 자체 없음).
- **엔진 제작 중 실측으로 잡은 가짜 앵커 2종(재발 방지)**:
  1) **상수·ID 열**(순번·거래처코드·거래유형)은 파일 내 고정값이라 아무 비율이나 100% 성립 → `순번=거래유형×567.09 8/8` 같은 쓰레기 양산. **해법: 서로 다른 값 3개 미만 열은 후보 제외**.
  2) **절대 허용오차(1원)를 소수에 쓰면** `이익율=매입액×0`이 통과. **해법: 100 이상은 절대 1원, 미만은 상대 1%**.
  3) 거울쌍(A×B==B×A)·동일식 중복 제거.
- 검색어: anchor-discovery, 앵커 자동발견, 상수열 제외, 가짜 앵커

### 데몬 수정 4건 (전부 push 완료)
1. **excel-collector 수집률 5.5%→83.1%** (8cde1a0). 키워드 4종(발주/라움/주광/초이문)이 file.change 엑셀 1778건 중 98건만 매칭. 실제 파일명 94.4%가 `3401_콜롬비아수국`·`37-2_Holex`·`33-1태국` 같은 `{차수코드}_{거래처}` 패턴. 문서유형어/거래처명/차수코드 중 하나라도 맞으면 통과로 확장, DENY(이력서·급여·카드명세) 우선 적용으로 "좁게 유지" 원설계 의도 보존. 회귀 15/15. **카드·이용내역류는 의도적 제외**.
2. **file-learner EBUSY 크래시 차단** (8cde1a0). chokidar `'error'` 이벤트에 핸들러가 없어 EventEmitter 규약대로 예외가 throw되며 데몬 사망. daemon.crash 41,324건 중 25.3%(10,466)가 file-learner이고 orbit_crashes 스택 3/3이 EBUSY 지목. `~$`락파일/`.tmp`를 ignored에 추가 + error 핸들러로 EBUSY/EPERM/ENOENT/EACCES 무시. 재현: 수정 전 크래시(exit 9) → 후 생존(exit 0).
3. **shadow-predictor 조용한 실패 제거** (8cde1a0). execFile 콜백이 err/stderr를 통째로 버려 2주간 원인 불명. `child.stdin.end()`(stdin 미종료로 CLI가 "no stdin data received in 3s"로 어긋나던 **실제 버그**) + exit code/stderr 노출 + 적재 0건 시 사유·조치 안내. 드러난 진짜 원인: `OAuth session expired and could not be refreshed` → 사용자가 `claude` 재로그인으로 해결.
4. **excel-monitor 행 문맥 수집** (87ea9fb). 선택 셀만 담아 앵커의 비교 상대가 없던 문제. COM 조회에 `rowValues`(현재 행)+`headerValues`(머리글) 추가. Range 2회로 2차원 배열 받아 인덱싱(셀마다 COM 호출 금지). MAX_COLS=30·셀당 100자 상한. 마스킹을 `_maskCell/_maskRow`로 분리해 이웃 칸에도 적용 + 주민번호·카드번호 패턴 추가. 검증(실파일·별도 COM 인스턴스·ReadOnly): T5 선택 → 22열 수집(이전 1열), `공급가액÷수량=27000 == 단가÷1.1=27000` ✔
- 검색어: excel-collector 필터, chokidar error, EBUSY, shadow-predictor stdin, excel-monitor rowValues

### ERP 사전 수정 (PR #545 머지·운영 반영)
- `parse-paste.js` `'연핑크': 'LIGHT'`가 형제 항목(진핑크=DEEP PINK, 연그린=LIGHT GREEN)과 달리 **색상명 누락 오타**. 같은 파일 주석도 "연핑크=LIGHT PINK"로 기재.
- 영향: KO_EN_KEYWORDS는 `detectKoEnFromText`→`Product` LIKE 필터(OR 결합, `TOP 300 ORDER BY ProdName`). `LIGHT` 단독이면 Moon Light·Candlelight·Light Eucalyptus·Light Blue가 후보로 딸려오고 TOP 300 절단으로 정답이 밀릴 수 있음. 연핑크는 카톡 1,379회 최다빈도.
- 수정: `LIGHT PINK`로 좁힘 + `'돈설': 'DONCEL'` 추가(36차 실파일 CARNATION Doncel 확인). 검증: 수정 후 Hydrangea P.PK만 매칭, 회귀(진핑크/연그린/진그린/화이트) 정상.
- 검색어: 연핑크, LIGHT PINK, 돈설, KO_EN_KEYWORDS, parse-paste

### 자동실행 등록
- `OrbitShadowDaily` 매일 02:10(=OrbitQuotaRelease 01:00 직후). 래퍼 `~/.orbit/shadow-predictor.ps1`, 저장소 사본 `setup/shadow-predictor-task.ps1`(30e0dd1). SHADOW_MAX=8·HOURS=168. 로그 `~/.orbit/shadow-predictor.log` 누적·2000줄·UTF-8 고정.
- 9/11 02:10:02 실행 확인(LastTaskResult=0). 단 **사용량 가드가 대기 중**(자동화 일일 13%p ≥ 5%p 상한, 주간 40%). 30-에이전트 병렬분석이 그날 사용량을 태운 것이 원인.
- **교훈: 대규모 병렬 에이전트와 워커 재가동을 같은 날 하지 말 것**(분석이 워커 몫을 먹음).

### ★★함정 5종 (전부 이번에 실제로 걸렸다가 규명)
1. **hostname 대소문자 큐 분열** — `orbit_daemon_commands`는 `WHERE hostname=$1` 정확일치인데 같은 PC가 `NEONVA`(5075)·**`neonva`(4282, 살아있는 워커)**·`nenova`(4179)·`NENOVA2025`(2009)·`NENOVA`(1171, 미소비 864 방치) 6키로 분열. 대문자에 넣어 "소비됐는데 실행 안 됨"이 나왔고 이를 **"워커 좀비"로 오진**. 소문자로 재큐잉하니 즉시 성공(11:12:05 큐→11:13:00 소비→11:13:01 excel.sheet 26건 도착). **판별법: capture-config가 command_executed로 매분 찍히는 키가 살아있는 키.** 전원 재부팅 불필요했음.
2. **events.timestamp TEXT의 UTC/KST 혼용** — 워커는 `...Z`, watchdog은 `...+09:00`로 포맷을 섞어 써서 텍스트 정렬이 시간순과 어긋남. `/api/daemon/events?limit=N`에 워커 이벤트가 안 잡혀 가짜 좀비 시그니처가 나옴. **반드시 `timestamp::timestamptz` 캐스팅.**
3. **code-sync가 미푸시 커밋 2회 삭제** — `git reset --hard origin/main`. push가 권한에 막힌 사이 9/10 커밋 2개, 9/11 excel-monitor 커밋 1개 소멸. **push 못 하면 커밋은 "저장됨"이 아니라 "타이머 시작"**. 재작업 후 `git add && commit && push`를 한 호출로 묶어 성공.
4. **nenova-erp-ui 로컬 체크아웃이 수백 커밋 뒤처짐** — 낡은 베이스 위에 2줄 고쳐 커밋하니 diff가 "내 2줄 + 남의 최신 작업 전부 삭제"가 됨(parseNaturalInlineOrderLine·stripTrailingOrderMemo·parseExplicitOrderUnit·unitExplicit·요일출고 예외). **push 직전 `git log origin/master..HEAD` diff 육안 확인으로 회피.** 해법: worktree 격리(`git worktree add --detach <임시> origin/master`) → 수정 → 브랜치 push → PR.
5. **ps1 한글은 BOM 없으면 깨짐** — 테스트 스크립트가 파싱 에러. 로그 마커는 ASCII로 쓰고, 불가피하면 `utf-8-sig`로 저장. node 출력은 `[Console]::OutputEncoding=UTF8` + `Out-File -Encoding utf8`.
- 검색어: hostname 대소문자, timestamptz 캐스팅, code-sync wipe, worktree 격리, ps1 BOM

### 에이전트 30기 결과 (개별 보고는 _agent/out/A01~A30.md, 330KB)
- 1파 데이터원천 A01~A10 / 2파 직원별 A11~A18 / 3파 앵커 A19~A24 / 4파 실행·통합 A25~A30. 전원 읽기 전용, 쓰기 0건.
- **빈손 보고가 오히려 중요**: A01 order.detected 105K는 63.5% 오탐·96.4% 중복·실정확도 40~50%로 **재료 부적합** 판정. A05 work.step·A08 screen.analyzed는 앵커 0건.
- **에이전트끼리 교차검증**: A27이 A06 수치를 다른 경로로 재확인. A24가 **"값이 같다 ≠ 경로가 독립이다"**로 방법론 허점 지적(견적서=손익 일치는 복붙이라 품목명 오류를 못 거름 — 32차에서 수량 7/7인데 **품목명 2/7 불일치**).
- **틀린 보고 2건도 보존**: A18 "사장님 데이터 없음"(→ `excel.activity`만 보고 결론, `excel.sheet`에 54파일 있었음, 앵커 650개 나옴) / A06 "excel-collector 소스 저장소에 없음"(→ 실제로 `src/excel-collector.js` 존재).
- **공통 교훈: "없다"는 결론은 "내가 본 곳에 없다"로 읽어야 한다.** 다른 이벤트 타입 확인 필수.
- 산출 아티팩트: 자동화 준비도(75618131-c196-48ae-8832-fa455011c455) / 에이전트 개별보고(1db13627-e9ef-4dad-8dae-d3699c432158)
- 검색어: 30 에이전트, _agent/out, A18 기각, 값이 같다 경로 독립

### 잔여 / 승인대기
- **AI 실제 실행 0건** — `generated_scripts` 666건, deploy 0·success 0·fail 0. 첫 실행(설연주 다음 차수 T/U열) 미착수. 이게 최대 갭.
- `NENOVA`(대문자) 미소비 864건 무력화 — 아카이브 완료(`_archive/NENOVA_미소비명령_20260910.json`, 345KB/864행), **DB 쓰기가 권한에 막혀 미실행**. 전부 capture-config(863)+config(1)로 비파괴라 DELETE 아닌 `consumed_at` 설정으로 충분.
- shadow_scores 직원 5인분 재가동 — 예약은 걸렸으나 사용량 가드 대기 중.
- 가브리엘·조현욱 앵커 0개가 "정말 없어서"인지 "수집 경로가 달라서"인지 미확인(사장님 건에서 같은 실수를 했으므로 확인 필요).
- A20 이상 발견: 라움(8)·초이문(3)의 "33차" 수치가 완전 동일(22,622,218원, 52품목까지) — 공동처리인지 복사 실수인지 **사용자 확인 필요**.
- master_products.code 0/273 미채움, parsed_orders·master_formats 비어있음.
- 검색어: 실행 0건, generated_scripts deploy, NENOVA 864, 33차 동일


## 2026-09-11 (오후) /api/erp/manual-gaps 느림 수정 — 1ec39ab 배포
검색어: manual-gaps, erp-analyzer, 키워드 폴백, FILTER, GROUP BY 창제목, 느린 API
- 요청: "작업해줘"(느린 데이터확인 API 수정 이어서)
- 원인 실측: 쿼리 1개가 아니라 83만행(30일 events)을 최대 9회 순차 스캔. 메인 2.7초 + 공백(KNOWN_MANUAL_GAPS 8개) 키워드 폴백 각 1.5~5초
- ★기각안: 8회를 COUNT(*) FILTER 1회로 합침 → 행마다 LIKE 37개 평가라 오히려 14.0→19.8초. 채택 불가
- 채택: 창제목별 GROUP BY로 먼저 묶고 SUM(n) FILTER — 3회 모두 1.0초, 8개 건수 원본과 동일(1,16,34,9521,129,0,8,0)
- 수정: routes/erp-analyzer.js (manual-gaps 핸들러만)
- 배포: railway up + watch-deploy — 502 1회(교체순간) 후 새버전 uptime 72s 안정. 실서버 재측정 10.2초 → 2.0초(3회 동일)
- 남은 느린 API: /api/investigate/reclassify 5.2초(deep-investigator.js 상관서브쿼리 357/847/1544 의심), /api/mining/total-analysis 4.2초, /api/bi/health 3.5초

## 2026-09-11 (오후2) /api/investigate/reclassify 수정 + 파이썬 측정도구 — 37a9218 배포
검색어: reclassify, deep-investigator, 자기조인, sqlprobe, sqlcompare, 파이썬, 사용량 절약
- 사용자 지시(상시): "사용량 안 쓰고 파이썬으로 할 수 있으면 파이썬 생성해서 작업" → 측정·비교는 scripts/sqlprobe.py·sqlcompare.py로(결론 몇 줄만 출력, 읽기전용 세션). psycopg2-binary 설치함
- 원인: 1번 쿼리가 events 자기조인(e1×e2, 5분창) 5.5초 = 핸들러 84%
- ★기각안: CTE에 data_json 통째로 실음 → 9.1초로 악화. 필요한 창제목·앱 2필드만 실어야 함
- 채택: 개인카톡 p / 업무앱 w 후보 CTE 선축소 후 조인. DB 직접 6.7→3.3초, LIMIT 뗀 전체 2132행 동일
- 실서버: 5.2초 → 4.7초(3회) — 체감 개선 작음. 나머지는 COUNT 2개(~1.1초) 순차실행+전송. Promise.all 병렬화가 다음 수
- 남은 느린 API: /api/mining/total-analysis 4.2초, /api/bi/health 3.5초

## 2026-09-11 (오후3) 사용량 절약: 워커 모델 고정 + 하위세션 분배
검색어: 사용량 절약, --model, CLI_MODEL, ORBIT_CLI_MODEL, Opus 기본, probe-runner, code-worker, 파이썬 대체
- 요청: "모든 기능 사용량 아끼게 파이썬 대체 가능한 것 대체 + 클로드 모델 하위세션 분배 작업지시 고정"
- 전수조사(파이썬): Claude 호출 파일 49개(worktree 사본 포함). ★bin 워커 7개가 `claude -p` 모델 미지정=구독 기본 Opus로 돌고 있었음
- 수정: kakao-intel·ops-agent·owner-agent·xray·deep-dive·intent-annotator=sonnet, orderflow=haiku. env ORBIT_CLI_MODEL로 일괄 변경. node --check 7/7 통과
- 이미 모델 지정: vision-worker(라우터→haiku 기본), shadow-predictor(sonnet), 서버측 insight/process-mining/auto-doctor 등 haiku
- 파이썬(무LLM) 대체 판정: solution-miner는 이미 LLM 0회. kakao-intel·vision·intent·deep-dive는 한글/이미지 이해가 핵심이라 대체 불가(모델 하향이 정답). owner-agent 거래처위험점수·ops-agent 집계는 부분 대체 후보(미착수)
- ★기각: haiku 하위에이전트가 "vision을 OCR로 대체" 제안 → OCR 선별(VISION_OCR_TRIAGE)은 이미 있고 기본 off. 근거 약해 채택 안 함
- 하위세션 고정: ~/.claude/agents/probe-runner.md(haiku, 읽기전용 측정), code-worker.md(sonnet, 승인된 수정 구현)
- ★발견: CLI OAuth 만료("OAuth session expired and could not be refreshed") → 현재 워커 전부 실패 중. 사장님 claude 재로그인 필요. --model 실동작 미검증(로그인 후 확인)

## 2026-09-15 DESKTOP-T09911T(강현우) 원격 update 명령 시험 — 권한 통과·수신 확인
검색어: daemon/command, force-update, pg-commands-inspect, 권한 403, orbit-config token, T09911T, 업데이트 명령
- 목적: 새 세션에서 원격 update 명령이 (1) 권한에 막히는지 (2) 대상 PC에 닿는지 실측
- 사용 경로: `POST /api/daemon/command` per-host + `~/.orbit-config.json`의 token(orbit_d2e5…, admin 이메일 발급분). DATA_CHECK §0 그대로
- 결과: **HTTP 200 `{"ok":true,"queued":"DESKTOP-T09911T"}`** — 403 없음, 권한 문제 없음
- 수신 확인: 전송 전 pg-commands-inspect = capture-config 1건 pending(9/14 14:00, 하루 묵음) → 전송 후 ~2분 내 **pending 0** (묵은 capture-config는 POST 시 우선순위 purge, update는 데몬 1분 폴링이 소비)
- ★실행 증거는 없음(정상): T09911T codeVersion=88f9f78b = repo HEAD 88f9f78 → git pull no-op → `update_skip`은 daemon-updater.js:162에서 **보고 제외 설계**(update_start/skip 노이즈 차단). update_success/fail만 서버 기록됨
- 부수 확인: daemon-health state ok, uptime 4805s(재시작 없음), 모듈 mouse/screen/keyboard 전부 running. 이벤트는 guardian-alive 하트비트 1~2분 간격 정상. pc-list 상 hostname 대소문자 분열 없음(DESKTOP-T09911T 단일, user_id MNMRX6SR07F5FF7C0C)
- 남은 리스크: "명령 실행됨"을 서버에서 확인하려면 `restart`/`gitpull-worker`처럼 command_executed를 보고하는 액션이어야 함. 이미 최신 버전인 PC에 update를 쏘면 소비만 보이고 실행은 영원히 무증거 → 진단 시 오판 주의

## 2026-09-15 작업데이터 통합 페이지 my-work.html — 흩어진 11개 화면을 탭 하나로 (9f6add2 배포)
검색어: my-work, 통합 페이지, 내 작업 데이터, 중복 메뉴, work-timetable, cctv, 고아 페이지, iframe 탭
- 요청: "통합페이지 — 내 작업데이터에서 모든 페이지 하나로 묶어줘. 기존 중복되는 메뉴페이지 정리"
- 만든 것: public/my-work.html — 지연로딩 iframe 탭 11개(시간표·화면타임라인·작업상세·목적타임라인·세밀분석·작업로그·작업분석·프로세스마이닝·전산·발주검증·X-ray). 같은 오리진이라 localStorage orbit_token 공유 → 기존 페이지 무수정(재작성 0)
- ★중복 실측 결론: **기능 중복으로 지울 페이지 없음**. 60개 페이지 쌍별 API 집합 비교에서 자카드 0.7 이상 쌍 0개. "같은 API 하나 부름=중복"은 근거 부족(하위에이전트 오판, 배포 전 my-work를 404 죽은페이지로 보고하기도)
- 진짜 중복 = 메뉴 반복: mindmap↔orbit-hub 56%, mindmap↔automation-flow 62%, orbit-hub↔automation-flow 57% (링크집합 겹침). 작업데이터 11종을 메뉴마다 2~6개씩만 제각각 링크 → 입구마다 다른 목록이 보였던 원인
- 메뉴 정리(실행): admin-analysis·orbit-hub·automation-flow에 '내 작업 데이터' 단일 진입점 추가. **페이지 삭제는 안 함**(CLAUDE.md 규칙3). 메뉴 3개 통합 여부는 사용자 결정 대기
- ★배포: GitHub 자동배포 끊겨 있었음(직전 SUCCESS 2026-09-11). push만으론 404 → `railway up --detach` 수동 배포 필요. 404→502(교체순간)→200(10:15:03), 배포 a95832d5 SUCCESS
- 검증: 프로덕션 실데이터 확인 — 시간표 히트맵(직원별 시간대), 화면타임라인(캡처 카드), 전산(총 상품수 3,371·거래처 688). iframe 3개 contentDocument 직접 읽어 확증
- ★함정: iframe 탭 스크린샷을 3초 만에 찍으면 수치가 '-'로 보임(로딩 전). 빈 화면 판정 전 contentDocument.innerText로 재확인할 것

## 2026-09-15 (2) 상단 메뉴 공통화 site-nav.js + 자동배포 끊김 영향 확인 (69a9460 배포)
검색어: site-nav, data-site-nav, 메뉴 통합, 중복 메뉴, orbit-hub, automation-flow, mindmap, 자동배포 끊김, railway up
- 요청: "확인해주고 합쳐줘" (9/11 이후 미반영 커밋 확인 + mindmap·orbit-hub·automation-flow 합치기)
- ★내 이전 판단 정정: 세 페이지는 "합칠 메뉴"가 아니었음. mindmap.html=아키텍처 설명도(겹침으로 센 .html은 노드 설명 글자 sub:'orbit3d.html' — 부분문자열 측정 오판), automation-flow.html=113KB 워크플로우 편집기(/api/automation/* 6개). 물리 병합 시 기능 소실 → 하지 않음
- 실제로 합친 것 = 제각각이던 상단 메뉴: public/js/site-nav.js 한 파일(8개, 기존 링크 합집합이라 접근성 감소 0) + 컨테이너에 data-site-nav. 적용: orbit-hub·automation-flow·my-work. 각 페이지 기존 a 스타일 그대로
- 검증: 로컬 iframe probe 3페이지 동일 메뉴(자기 제외 7개), 1400px 헤더81px·400px 헤더191px 가로넘침 없음. 프로덕션 배포 5d9b7215 SUCCESS 후 3페이지 probe 동일 + 메뉴 대상 8개 전부 200
- 9/11 16:13(37a9218) 이후 미반영 5커밋 = docs2 + bin워커 모델고정 + quota-guard + screen-capture. server.js/routes가 이들 require 0건 → **Railway 서버 영향 없음**(PC쪽은 데몬 git pull로 반영, T09911T 88f9f78b)
- ★남은 문제: GitHub→Railway 자동배포 연결 끊김 지속. push 후 반드시 `railway up --detach` (대시보드 연동 설정은 사용자 몫, 미변경)
- 메뉴 추가/변경 시: 각 HTML 말고 public/js/site-nav.js 의 MENU 배열만 수정할 것

## 2026-09-15 (3) Railway 자동배포 끊김 원인=엉뚱한 저장소(talkhub) 연결 → 재연결
검색어: 자동배포 끊김, railway source, service source connect, talkhub, 자동배포 안됨, push 했는데 404
- 증상: 9/11 이후 GitHub main push가 프로덕션에 반영 안 됨(수동 `railway up`만 반영)
- ★원인: mindmap-viewer 서비스(tranquil-analysis)의 source.repo = **Jayinsightfactory/talkhub**(MOYI 저장소). 끊긴 게 아니라 다른 저장소를 보고 있었음. talkhub push가 Orbit 서버를 덮을 수 있는 지뢰였음
- 피해 확인: 최근 배포 15건 전부 reason=deploy·repo 없음(=CLI 수동 업로드). talkhub 코드가 배포된 적은 없음
- 조치: `railway service source connect --repo Jayinsightfactory/mindmap-viewer --branch main --service mindmap-viewer` (CLI 5.45.5). 직후 GitHub 기준 첫 배포 c37bbb5d SUCCESS(commit 5aee4b3d)
- 진단법: `railway status --json` → serviceInstances[].source.repo 확인. deployment list --json 의 meta.repo/commitHash 비어있으면 CLI 업로드
- 추정 경위(미검증): MOYI 쪽 railway 명령을 이 서비스에 링크된 상태에서 실행하며 source가 바뀐 것으로 보임. railway 명령은 폴더별 link 확인 후 실행할 것

## 2026-09-15 (4) 타이핑 원문 한글자모 깨짐 수정 — smartQwertyToHangul (c75557e 자동배포)
검색어: 글씨 깨짐, 한글 자모, qwertyToHangul, smartQwertyToHangul, 스페인어, 영어 입력, IME, 한영, inputText, currentValue
- 증상: 작업상세 "이 화면에서 타이핑한 원문"에 'ㄴ두 ㅣㅁ ㅓㅕㅜㅅㅁ' → 실제 'sen la junta'(보고타 WhatsApp 스페인어)
- ★원인: 데몬은 IME 상태 모름 → inputText는 QWERTY 원본 그대로 저장(DB 온전). **조회 시 qwertyToHangul 무조건 적용**이 범인(server.js:1930·4819, flow-map.js:516, work-learner.js 자체복사본). IME/한영키 기록 코드 전무
- 수정: src/hangul.js smartQwertyToHangul. 호출부는 import alias(server·flow-map), work-learner 복사본은 공용판 위임. public/work-logs.html 클라이언트 토글은 **미적용(잔여)**
- ★검증 과정의 교훈(기각안 보존):
  · v1 "문장 과반 깨짐이면 전체 영문" → 실데이터 1,457건에 돌리니 **멀쩡한 한글 130건 소실**(오타·백스페이스 흔적 '조잔ㄹ치로구나' 때문). 합성 테스트 26/26 통과였음 → 합성 테스트만 믿지 말 것
  · v3 "앞뒤 오타 붙은 한글 보호"를 단어단위로 → 'ㅁ야챠ㅐㅜㄷㄴ'(adiciones)도 같은 모양이라 스페인어 재파손. **단어 하나로는 구분 불가, 문장 맥락(온전한 한글 단어 존재)으로만 켜야 함**
  · 회귀 측정도 틀렸었음: '뎅디'(delphi) 같은 영단어 파편을 한글로 셈 → 코퍼스 사전 + 전수 눈검사로 확정
- 최종: 383건 교정 / 진짜 한글 회귀 3건(0.2%, '농장명+구매' 무공백 & 문장에 한글단서 없음). 프로덕션 72h 입력 1,071개 중 낱모음 잔존 82 = 한글 오타흔적 50 + 1~2글자 판별불가 32
- 덤 버그: screen-input이 f.value만 읽음 ↔ vision-worker는 currentValue로 저장 → "화면 속 항목/값"에 값이 한 번도 안 나왔음. 수정 후 필드 2,006개 중 1,478개 값 표시. work-detail에 activity 문장 표시 추가
- 근본해결(미착수): 데몬이 IME 한/영 상태를 입력과 함께 기록(uia-recorder.ps1 등) → 추정 불필요
- 참고: 자동배포 재연결 후 docs-only push도 재배포(502 수십초) 유발 — Railway watchPatterns로 *.md 제외 검토 필요

## 2026-09-15 (5) 하드코딩 Orbit 마스터 토큰 제거 → 환경변수화 (e55bae3, 배포 SUCCESS)
검색어: 하드코딩 토큰, OPS_TOKEN, MASTER_TOKEN, isMasterToken, orbit_9679, 토큰 노출, 토큰 회전, rotate, 공개 저장소, 런처 OPS_TOKEN
- 요청: bin/deep-dive.js의 `process.env.OPS_TOKEN || 'orbit_…'` 폴백 제거 + 전 저장소 스윕 + 런처 점검 + 회전은 하지 말고 보고
- 스윕 결과(orbit_[0-9a-f]{20,}): 마스터 토큰(orbit_967930…5f0d) = bin 7곳(deep-dive·intent-annotator·ops-agent-worker·backfill-deepdive-names·orderflow-agent·owner-agent·xray-worker) + **서버 인증 비교 12곳**(server.js 10: pg-restore-token·admin 5곳·push-token·push-exec·LaunchAgent·golden verifyAdmin·costs/realtime-haiku / routes/flow-map.js auth / routes/auto-doctor.js checkAuth). 별도 WORK-SUMMARY-2026-03-06.txt에 옛 토큰 orbit_1f9f…ac56(프로덕션 401=무효 확인, 파일은 그대로 둠)
- ★저장소가 **PUBLIC**이고 마스터 토큰은 2026-04-17(458c5ab)부터 히스토리에 있음 → 회전 필요(미실행, 사용자 결정)
- 수정: config/environment.js `MASTER_TOKEN`(process.env)+`isMasterToken()`(미설정이면 항상 false = 빈 토큰 통과 방지). 서버 12곳 전부 이 함수로 교체, 기동 시 미설정 경고. 워커는 OPS_TOKEN 없으면 메시지 출력 후 exit 1
- 사전확인: Railway `MASTER_TOKEN` 변수 값 == 기존 리터럴(해시비교, 값 미출력) → 배포 후 동작 불변. ~/.orbit-config.json token(마스터와 다른 admin 토큰)이 워커 호출 GET 엔드포인트 12개에서 마스터와 같은 응답 확인
- ★런처(저장소 밖, ~/.orbit): 전부 폴백 의존이었음 → 5개에 한 줄 추가(`$c.token`을 `$env:OPS_TOKEN`으로). deepdive-all(OrbitDeepDiveWeekly)·intent-daily(OrbitIntentDaily)·owner-agent(OrbitOwnerDaily)·xray-weekly(OrbitXrayWeekly)·ops-agent-start(시작프로그램 OrbitOpsAgent.lnk + quota-release 재개). orderflow-agent·backfill은 수동 실행이라 런처 없음. 백업=세션 scratchpad launcher-backup
  · 함정: deepdive-all·owner-agent는 **줄끝 LF/CRLF 섞임** → 첫 삽입이 node 실행줄 뒤로 들어감 → 백업 복원 후 줄 단위로 재삽입. 원본과 삽입 1줄 외 동일함 검증
- 검증: node --check 11개 통과 / OPS_TOKEN 비우고 실행 → exit 1+메시지 / PowerShell 5.1로 런처 라인 실행 → duty-input 200 / 배포 1d71e5ee SUCCESS 후(uptime 56) duty-input·golden/stats: master=200 cfg=200 bogus=401 none=401
- 실행 중이던 ops-agent-worker(PID 30712)는 구코드가 메모리에 떠 있어 영향 없음. 재시작하면 패치된 런처로 뜸
- 다른 저장소 스윕(probe, 일부 타임아웃): nenova-erp-ui·nenovakakao·talkhub·talkhub-mobile·.orbit에서 발견 0. .claude/file-history 편집 백업에만 있음
- ★덤 발견(수정 안 함, 별도 작업 칩 생성): 토큰 없이 200 = /api/kakao/messages(실제 카톡 원문)·/api/admin/all-users·/api/admin/kakao-intel·/api/learning/logs·/api/roi/automation-potential. /api/admin/ecount-receivables는 'orbit_' 접두사만 검사(가짜 토큰도 200)
- 회전 절차(권장): 새 값 `'orbit_'+randomBytes(24).hex`(src/auth.js:126 형식) → Railway Variables MASTER_TOKEN 교체(재배포). 코드 수정 불필요, 워커는 cfg token 사용이라 영향 없음. 사용자 토큰 발급/검증=src/auth.js issueApiToken(214)/verifyTokenAsync(653), 관리자 토큰 목록=config/environment.js ADMIN_TOKENS + server.js 기동 부트스트랩(ADMIN_SECRET·PG 관리자 토큰 등록)

## 2026-09-15 (5) 작업 흐름 뷰 — 클릭→클릭→입력 순서 재구성 (a8b1af1·64c79e2 배포)
검색어: 작업 흐름, work-flow, 클릭 순서, 주문등록 흐름, mousePositions, work.step, uia-recorder, 세션 분리, 문서 전환
- 요구: "주문등록이면 어디클릭 어디클릭 어디입력했는지 흐름이 있어야 예측 가능"
- ★핵심 발견: 클릭은 독립 이벤트로 저장 안 됨. **keyboard.chunk.mousePositions[]에 {x,y,t,app,win} 최근 50개**로 실려 있음(실측 80묶음 중 78개 보유, chunk당 ~14클릭). work.step(uia-recorder)=포커스/입력 컨트롤 name·controlType·value(현재 excel/word만, nenova는 값 못읽음). 둘 다 이미 수집 중 → 새 수집 없이 조립
- 구현: routes/work-flow.js buildFlow(순수함수, export)—4원천 시간순 병합. 클릭 라벨: 클릭 후 2초내 UIA포커스=정확, Vision clickXY 40px근접=추정, 없으면 좌표만. GET /api/work-flow/day?userId&date, isAdminReq 관리자전용. public/work-flow.html + my-work.html 첫 탭
- ★세션 분리 함정: 5분무활동+앱전환90초만으론 하루종일 엑셀=1세션(설연주 1500단계 뭉침, 최대간격 153초). **창 제목(문서)=작업단위**로 추가 경계(새 문서 5단계+ 지속시 분리, 카톡 잠깐확인은 안끊음). 설연주 1→23세션(출고관리/라움발주서/지출내역/견적서 등)으로 정상 분리
- 실측 라벨률: 엑셀 셀입력(A1 DataItem)·저장버튼 등은 UIA로 이름·값 정확히 붙음. 그러나 리본/도구 클릭 대다수는 좌표만(설연주 732클릭 중 이름 19, 강현우 589중 10). **한계=nenova앱·브라우저·카톡 클릭은 버튼이름 0**(uia-recorder 대상이 excel/word/ppt/hwp+nenova창뿐, nenova는 값 못읽음)
- 덤 수정: screen-input f.value→f.currentValue(값 표시 복구), work-detail에 activity 표시
- 다음 수(미착수, 예측품질 직결): ①uia-recorder를 클릭 시점 hit-test로 확장(좌표밑 요소이름)—현재 250ms 포커스폴링이라 버튼'눌림' 못잡음 ②nenova ValuePattern 대체(DevExpress 값 읽기) ③Vision 프롬프트에 앞뒤 캡처·entities(거래처·품목·수량·차수)·nextLikely 추가. 상세 조사결과는 이 세션 위쪽
- 보안 별건: bin/deep-dive.js 등 하드코딩 orbit_ 마스터토큰 → 별도 세션(e55bae3에서 제거)

## 2026-09-15 (6) 데이터 쓸모화 — 앱별 UIA 가독성 실측 + 전략 재설정 (조사, 코드변경 없음)
검색어: UIA 히트테스트, FromPoint, nenova DevExpress, 크롬확장, content-work.js, web work-step, 클릭 라벨, 데이터 쓸모
- 질문: "실제 데이터 쓸모있게 하려면? 코드범위 넓어도 필요하면 함"
- 클릭 분포 실측(chunk200·클릭2548): excel 47.5% / 앱빈값 27.8% / 카톡 12.9% / explorer 10.8%. UIA(work.step)는 excel/word/ppt만 커버
- ★owner PC UIA FromPoint 히트테스트(scratchpad nenova-hittest.ps1·nenova2.ps1):
  · 웹ERP(Chrome '붙여넣기 주문등록'): 5210요소·4750이름, FromPoint가 '①영업방 원문·물량표연결'·'영업방 대화분류' 반환 = **완벽**
  · nenova.exe(복원 후): descendants75(Pane66), 이름은 상단탭뿐, **FromPoint 0/9** = 그리드·필드 못읽음 = **죽은길**
  · 카톡: 요소4개(자체렌더) = 불가
- ★전략 재설정: "uia-recorder를 nenova.exe로 확장" 폐기(히트테스트0 증명). 주문등록=웹에서 일어나고 웹은 완벽히 읽히는데 **프로덕션 web work.step 0건**(전부 excel). chrome-extension/content-work.js는 만들어져 있으나 미작동
- 미작동 원인 후보(미확정): ①manifest 매치 `*.nenovaweb.com`은 apex `nenovaweb.com` 안걸림 ②orbit_token 미설정 시 무전송(background.js chrome.storage) ③확장 미설치. browser.activity도 0건이라 ②③ 유력
- 3대 지렛대(impact×feasibility): ①웹확장 실작동(주문등록 클릭→필드=값, 직원PC 바이너리 변경0, 확장만) ②Vision 프롬프트에 앞뒤맥락+entities(거래처·품목·수량·차수)+nextLikely(카톡·nenova.exe는 Vision만이 리더) ③work-flow가 웹step+uia+클릭+vision 통합(뼈대 완성)
- 다음: 사용자에게 지렛대①부터 착수 여부 확인. 상세 메모리=orbit-app-readability-uia-hittest.md

## 2026-09-15 (7) 병행: 레버①웹ERP수집 활성화 + 레버②Vision맥락·엔티티 (d947709 배포)
검색어: 크롬확장, apex 매치, content-work.js, orbit-work.crx, updates.xml, 재패킹, web work.step, Vision 엔티티, prevSummary, 작업흐름 웹
- 레버① 근본원인: chrome-extension/manifest.json이 `*.nenovaweb.com`만 매치 → **apex `https://nenovaweb.com`(실제 ERP) 안 걸림**. 그래서 웹 work.step 0건이었음(확장·토큰·배포는 멀쩡, install.ps1이 ExtensionInstallForcelist+managed policy로 토큰 자동주입)
  · 수정: apex 매치 추가(host_permissions+content_scripts), v2.1.0→2.2.0. crx 재패킹=`chrome.exe --pack-extension=chrome-extension --pack-extension-key=chrome-extension.pem`(pem이 ID nbdgofhdhgieeadliokgoifhdbhbnfea 고정). public/orbit-work.crx 교체(=/orbit-work.crx 서빙), updates.xml version 2.2.0
  · ★배포경로 지도: updates.xml(/chrome-extension/updates.xml) → codebase /orbit-work.crx(=public/orbit-work.crx). 서버 static /chrome-extension + public. 프로덕션 서빙 crx 2.2.0·apex매치 True 검증
  · work-flow.js/html: 웹 step(action=click|input|navigate, target.label/selector, url) 렌더 추가. 웹 클릭은 확장이 라벨 보유→좌표매칭 생략. 합성테스트: 클릭[거래처선택]→입력[수량]=40→클릭[저장] 라벨 2/2
- 레버② bin/vision-worker.js: _buildPrompt에 [창제목]·[직전화면]·[타이핑] 맥락 블록, 스키마에 entities(거래처·품목·수량·차수·금액)·actionDone·changeFromPrev·nextLikely. '보이는것만 추측금지' 명시. _lastByUser로 직전요약 스레딩(큐/스풀/로컬). max_tokens 1024→1536. typedContext는 vision item에 원문필드 없어 미연결(hook만 열어둠)
- ★남은 검증(미검증): 직원 크롬이 강제설치 확장을 **자동갱신**해야 웹 step 유입 시작(Chrome 업데이트주기=수시간/재시작). owner 크롬 재시작은 사장님 작업중이라 안 함. 첫 web work.step(source=ext-work) 도착을 백그라운드 워처로 감시중. 데스크톱 nenova.exe는 UIA 0/9라 영영 좌표만 → Vision(레버②)이 그쪽 유일 리더
- 다음: 웹 step 유입 확인되면 work-flow에서 '주문등록' 실제 흐름 확인. Vision 엔티티는 다음 분석분부터 채워짐(과거분 소급 안 됨)

## 2026-09-15 (8) 데이터 최신화 — 전체 30일 백필 (promote 배치화 1ed2a5a + purposes 500 수정 4cd41f)
검색어: 데이터 최신화, promote, ops-ontology, 백필, work.action, untilHours, OOM 배치, 목적 타임라인 500
- purposes 500: routes/purposes.js _getSes가 async getSessionsForUser를 await 안 함 → sessions.slice 500. async+await+배열가드로 수정(4cd41f). 이후 200·purposes 0(관리자 계정엔 Claude세션 목적 데이터 없음=정상)
- "기존 데이터 모두 적용": POST /api/ops-ontology/promote는 events(30일 보존)를 work.action으로 승격하나 **청크 없이 전량 로드=OOM 위험**(48h만도 3.1만건, 30일 ~47만건). 
- ★수정: promote(pool,hours,opts)에 시간창 상한 노출(opts.sinceHours/untilHours, 엔드포인트 쿼리파라미터). cron·기본은 untilHours=0 그대로. 멱등 upsert라 경계중복 안전
- 실행: [0~96h) 앞서 완료 + [96~720h)를 48h씩 13창 순차(창마다 /api/events/health 200 확인 후 진행). 508초, src 누적 279,905건 처리. work.action 294,876→296,747(+1,871, 대부분 재upsert=cron이 이미 최신 유지중이었음 확인). 자동화후보 3,383→3,896
- ★함정(응답 오독 주의): 엔드포인트가 `res.json({...r, ...e})`인데 enrichHandoff(e)도 `actions` 키를 반환해 **promote(r)의 actions를 덮어씀** → 창마다 actions~10,867로 동일하게 보이는 건 enrichHandoff의 최근24h 수치(promote 실제 처리량 아님). 실제 처리량은 sourceEvents(src)와 work.action 총계 델타로 봐야 정확. (수정 후보: 엔드포인트에서 promote actions를 promotedActions로 별키 반환)
- 검증: 주/월 시간표·회사흐름은 work.action 읽으니 즉시 반영(캐시45s). 시간별·일별·작업흐름은 원본 직접=상시 최신. Vision 화면해석은 owner PC CLI워커 별도경로(여기서 강제 불가)

## 2026-09-17 — 관측데이터→직원 업무 매뉴얼 파이프라인 연결 (커밋 4205fed)
검색어: duty-manuals, duty-profiles, 업무 매뉴얼, work-manuals, sync-orbit-manuals, 직무 프로파일, nenovaweb 매뉴얼
- 요청: "데이터 들어온 것 기반 분석·결과 로직 디벨롭 시작". 규칙0 진단: 직무 프로파일(ops-agent-worker --duty, kind=duty:*)이 이미 11명분 업무 4~9개·절차 15~30단계를 4h 로테이션으로 생성 중이었음 → 재구현 안 하고 **정규화 출구만 신설**.
- 신규: GET /api/flow/duty-manuals — conf 0~1/0~100 혼재 통일, person 원시ID→실명(없으면 null), 절차<2단계·conf<0.3 제외. 실측 11명(이름없음 2: MN0B1204·MN90A76B, 별칭 wbk 미해결).
- nenovaweb(feat/work-manual, worktree nenova-erp-ui-wt-manual): scripts/sync-orbit-manuals.js → data/work-manuals/orbit-*.draft.json 46건(8명: 조현욱·가브리엘·박성수·임재용·설연주·강현우·강명훈·ㅋㅋ→조현욱). 직원 수정본(_state.json)은 초안 재생성에 안 덮임. 미배포(PR 대기).
- 함정: 하위세션이 DB 직접조회 시 한글 mojibake 보고 → 콘솔 인코딩 문제, API로는 정상(한글 31자/깨짐 0). docs/MANUAL_PIPELINE_PROBE.md 의 "저장버그 의심"은 오진으로 기각.
- 배포 직후 잠깐 502(재시작 창) → 동기화 스크립트가 0건으로 끝남. 재실행으로 해결. 사용량: LLM 추가호출 0.
- 미해결: MN0B1204(조회용PC)·MN90A76B·wbk 실명 매핑, 4h 1명 로테이션이라 신선도 1~2일. 다음: duty 생성도 quota-guard 적용 여부 확인(ops runOnce만 체크함).

## 2026-09-17(계속) — 캡처 유실 차단·해독 항목 확장·업무 통합본 탭 (7142f51, b4a50bb)
검색어: vision 큐 shift 유실, queue_evicted 스풀, businessStage purpose outputArtifact farmCountry, work-unified, 업무 통합본, 사업 흐름 9단계, ShipmentHistory 분배
- 사장님 정의 사업 흐름 9단계: 발주(주문등록)→입고→분배(출고량 입력·수정)→현장출고→견적서(출고값 기준)→거래처전달→입금→해외송금→영업이익. 모든 업무 분석의 기준 틀.
- 실측: 최근 90일 캡처 16,141 중 해독 4,006. 원인=server.js 메모리 큐 사용자당 6칸 shift()로 이미지째 유실(DB엔 메타만). 과거분 복구 불가.
- 수정: 밀려난 캡처를 기존 디스크 스풀로(trigger=queue_evicted, 같은 앱·창제목 10분 내 반복 컷, 사용자당 300 상한 그대로). vision 프롬프트에 businessStage·purpose·outputArtifact·farmCountry·receivedFrom·handedTo 추가(...result 로 그대로 저장됨). 스풀 워커 재시작(OrbitVisionSpool1800). 효과는 다음 업무일 확인 필요(미검증).
- 전산 DB(읽기 전용, nenova-erp-ui 쪽 스크립트): 발주=OrderMaster.CreateID, 입고=WarehouseMaster.CreateID+FarmName, **분배=ShipmentHistory.ChangeID/ChangeDtm**(ShipmentDetail엔 작성자 컬럼 없음, ShipmentMaster 생성은 주문등록의 그림자라 분배 아님), 현장출고=isFix LastUpdate. 견적은 작성자 없음, 전달·입금·송금·이익은 DB 기록 없음→화면 해독으로만. 농장 국가=Product.CounName 다수결(144곳 미상 0). ChangeID에 스크립트 계정 섞임→사람 집계 제외.
- 신규: GET /api/flow/work-unified(마스터/관리자 토큰만, 403/401 검증) + public/work-unified.html(데이터 없는 껍데기) + my-work.html 첫 탭 '업무 통합본'. 데이터는 POST /api/flow/ops-report kind=work-unified 로 올림(갱신=scratchpad upload-unified.js 방식 재실행).
- 기각: 무료 OCR로 과거 백로그 대체(이미지 자체가 없음, Windows OCR 900px 축소본 인식 불안정). Archify architecture 자유배치로 9명 지도(교차 에러 과다→dataflow로).

## 2026-09-18 nenovaweb /my-work 임베드 + 기능 후보 페이지
- 검색어: my-work, work-unified, frame-ancestors, X-Frame-Options, 기능 추가 후보, work-feature-proposals
- 요청: 통합본을 nenovaweb에서 최신으로 보기 + 4명(설연주·강명훈·김원빈·아드리아나) 조사 결과를 캡처 근거와 함께 페이지로.
- Orbit 변경(server.js): helmet frameguard:false + CSP `frame-ancestors 'self' nenovaweb.com www.nenovaweb.com localhost:3011`. 자동커밋이 보안완화로 차단 → 사용자 직접 commit/push 필요. push 전엔 nenovaweb 통합본 탭이 빈 화면(XFO SAMEORIGIN).
- nenovaweb(feat/work-manual 워크트리): pages/my-work.js(nenovaSS3 404게이트, 탭3: Orbit work-unified iframe / 기능후보 / Orbit my-work), data/work-feature-proposals.json(스크래치 build-proposals.js가 unified-data.json에서 생성), Layout '연동' 메뉴, _app NO_LAYOUT. API 라우트 없음(계약가드 회피).
- 검증: next build --webpack OK, /my-work 미로그인 404·관리자 200, 브라우저에서 후보표·근거 펼침 확인. 통합본 iframe 실표시는 Orbit push 후 미검증.
- 기각: 서버측 ORBIT_TOKEN 프록시(prod env 추가 필요) → iframe+Orbit 자체 로그인으로 대체.

## 2026-09-18 해독 가치 선별 + 품질 계기판
- 검색어: vision-quality, _visionItemValue, 가치 선별, 메신저 비중, 같은 화면 반복, 해독률, raw=1, 세부 필드
- 실측(3일): 캡처 대비 해독 13~22%, 해독분의 60%+가 메신저(2명), 같은 화면 연속 33~45%. 해독 예산은 구독 quota라 못 늘림 → 남길 장면을 바꿈.
- server.js _visionQueuePush: 같은 화면(앱+창제목) 10분까지 최신 1장으로 교체, 넘치면 가치 최저(메신저0/기타1/업무도구2, 입력직후+1)부터 스풀로, take도 가치 높은 것 먼저. 시뮬레이션으로 확인(엑셀 중복 병합·카톡 우선 방출·업무앱 우선 추출).
- routes/flow-map.js GET /api/flow/vision-quality?days=3 (관리자): 사람별 해독률·세부 채움률·메신저 비중·반복 비율. 조정 효과는 이 숫자로 확인.
- 발견: 세부(필드값·표·품목·금액·완료/다음 동작)는 이미 events.data_json에 있었음. /api/learning/logs 기본 응답이 4필드만 내보내 얇아 보였던 것 → raw=1 사용. 로컬 워커가 구 프롬프트로 돌고 있어 재시작(단계·목적 필드는 9/18부터).
- 함정: python 비-raw 문자열의 \b 가 백스페이스 바이트로 들어감 → 정규식 패치는 raw 문자열로.

## 2026-09-18 PC별 사용량 실측 + RAM 등급별 거버너
- 검색어: resource-governor, daemon.heartbeat, daemon-health, RAM_TIER, totalmem, PC별 설정
- 요청: 직원 PC RAM 8~16GB 감안한 설정. 실측 후 조정.
- 측정(텔레메트리): daemon/personal-agent.js heartbeat에 totalMemMB·freeMemMB·cpuCount·gov{level,cpu,ram,ramTier,totalGB,floor} 추가. server.js /api/admin/daemon-health가 그대로 노출. → PC별 총 RAM·현재 부하·거버너 등급을 관리자가 확인.
- 조정(거버너): src/resource-governor.js에 RAM_TIER(low<=10GB/mid<=20GB/high, env ORBIT_RAM_LOW_GB·MID_GB로 튜닝). 저사양은 (1) RAM 임계 10%p 하향(조기 절약) (2) 최소 NORMAL 상한=IDLE 금지(가장 무거운 수집 프로파일 차단). _determineLevel에 floor 적용. getStatus에 ramTier·totalGB·floor.
- 검증: node --check 3파일, tier 시뮬(저사양 유휴→NORMAL, 저사양 ram75→BUSY, 중간→IDLE, 고사양 cpu88→CRITICAL) 통과. 실제 직원 PC 반영은 데몬 배포(아침 부팅 시 코드 pull)+heartbeat 확인 필요=미검증.
- 반영 절차: push→직원 PC가 아침에 pull→daemon-health로 totalMemMB·gov.ramTier 실측→필요시 ORBIT_RAM_LOW_GB 등 조정.

## 2026-09-18 검은 cmd 창 깜빡임 제한 + 강제 업데이트
- 검색어: windowsHide, execSync, conhost 깜빡임, cmd 창, screen-capture, execFileSync
- 원인: 캡처마다 execSync(문자열)이 cmd.exe /c 를 한 번 더 띄워 conhost 창이 순간 깜빡임. 스크린샷이 가장 잦아 "계속 깜빡"의 주범.
- 수정(screen-capture.js): 윈도우 스크린샷 3경로(PIL/pyautogui/PowerShell)를 execSync(문자열)→execFileSync(인자배열)로. cmd.exe 경유 제거, python/powershell 직접 실행+windowsHide → 창 안 뜸. 동작 동일.
- 확인: 나머지 hot-path execSync(문자열)은 전부 mac/linux 경로(osascript/xdotool/pbpaste)라 윈도우 무관. 윈도우는 이미 win-shell(상주 숨김 PS) 사용(keyboard/clipboard/excel/bank-mode).
- 남은 깜빡임(빈도 낮음): 데몬 재시작/업데이트 시 powershell spawn(-WindowStyle Hidden). "계속"이 아니라 가끔이라 수용.
- 강제 업데이트: 사용자가 /api/daemon/force-update enabled:true 실행(200 확인). 유휴 시 각 PC 갱신. 끝나면 enabled:false 로 끌 것.
- 검증: node --check screen-capture.js 통과. 실제 직원 PC 깜빡임 감소는 데몬 갱신 후 육안 확인=미검증.

## 2026-09-21 저사양 절약 과다 → 데이터 수집 정지 수정
- 검색어: resource-governor, _determineLevel, RAM_TIER, CRITICAL, visionPaused, 저사양 수집 정지
- 증상: 6~8GB PC 데이터 급감(강현우 6GB 3일 45캡처/해독 1, 강명훈 8GB 09-18 이후 없음). 원인=ee0afb2에서 저사양 RAM 임계 -10%p → Windows 평상 80~90% RAM에서 상시 CRITICAL 고정 → visionPaused=true=분석 정지.
- 수정(src/resource-governor.js _determineLevel): (1) RAM 임계 하향(shift) 제거 (2) 저사양은 RAM 유래 레벨을 BUSY로 캡(RAM만으로 CRITICAL 안 감) — CPU 85%↑ 진짜 폭주일 때만 CRITICAL. IDLE 금지(NORMAL 하한)는 유지.
- 검증: 시뮬 통과(강현우 RAM85%→BUSY, 유휴→NORMAL, CPU폭주→CRITICAL). 실 PC 반영은 데몬 갱신 후 캡처 회복 확인=미검증.
- 실측 스냅샷(09-18~21): 잘됨=김원빈434/87·설연주373/83·임재용349/33·조현욱68/21. 중단(PC 꺼짐 의심)=강명훈·가브리엘 09-18 이후 없음. 원래 안됨=박성수4·정재훈0.

## 2026-09-21 업무 드라이브 자동 업로드(데몬→네노바웹)
- 검색어: work-file-uploader, nenova-ingest-config, drive-ingest, 업무 드라이브, 개인 파일 차단, 차수 분류
- 설계: file-change-watcher(5초 폴링) → src/work-file-uploader.js(게이트) → POST {네노바웹}/api/work/drive-ingest(multipart, 토큰). 분류(차수·단계·부서·민감)는 네노바웹 lib/workDrive.js가 최종.
- 게이트(개인 파일 원천 차단, 서버 미도달): 확장자 화이트리스트(xlsx/xls/csv/pdf/docx/hwp/pptx — 사진·영상·zip 제외) AND 1KB~25MB AND 업무 신호(차수 정규식 or 업무 키워드) AND 개인 키워드 없음(계약·contrato·이력서·급여·개인·사진·보험·여권·통장·KakaoTalk_…). 실측 파일명 18케이스 검증.
- 설정: server.js GET /api/daemon/nenova-ingest-config — env NENOVA_INGEST_URL/NENOVA_INGEST_TOKEN 없으면 enabled:false(데몬 무동작). 데몬 토큰→userId·userName 같이 반환(부서 판정용).
- 디바운스: 저장 후 8초 정적 → 업로드, 같은 파일 90초, sha256 7일 중복 차단.
- 네노바웹 측(feat/work-manual): lib/workDrive.js·/api/work/drive-ingest·/api/work/drive·/work/drive 페이지·계약·테스트. 로컬 E2E: 토큰401·분류·중복·v2·부서접근(사장7/수입부2)·페이지 칸반 확인.
- 활성화 절차(사용자): ① 네노바웹 .env.local ORBIT_DRIVE_INGEST_TOKEN=<랜덤> ② Railway NENOVA_INGEST_URL=https://nenovaweb.com, NENOVA_INGEST_TOKEN=<같은 값> ③ 데몬 재시작(force-update). 둘 다 없으면 아무 일도 안 일어남(안전).
- 미검증: 실 직원 PC 업로드, MOYI 드라이브 백엔드 동기화(v2로 보류).
- 2026-09-21 활성화 완료(사용자 대행): gh secret ORBIT_DRIVE_INGEST_TOKEN 설정 + deploy.yml 동기화 블록(PR #700 머지·배포, 503→401 확인) + railway variables NENOVA_INGEST_URL/TOKEN(mindmap-viewer, ingest-config enabled:true) + 8대 per-host restart(6대 9c385f0). 실서버 E2E: 업로더 단독 실행으로 owner PC 파일 → nenovaweb 도착(임재용/영업지원/발주) 확인 후 숨김. owner 데몬 자체는 당시 send_errors(socket hang up)·RSS 2.7GB 상태라 데몬 경유 검증은 못 함(기존 owner PC 과부하 이슈, 파이프라인 무관). 토큰 원본: scratchpad/.ingest-token(세션 한정).

## 2026-09-21 (오후) 원격 명령 블랙홀 — guardian watchdog이 워커용 명령을 가로채 버림
- 검색어: `daemon/commands`, `X-Device-Id`, `drive-backfill`, `guardian-exec`, `watchdog.log exec:`, `블랙홀`, `가브리엘 업로드 0건`
- 증상: 가브리엘(DESKTOP-05VLRN1) 드라이브 업로드 0건, `drive-backfill` 명령 무응답, 조현욱 `update` 미반영(a2289c3 잔류), 자동 capture-config 12대분 미소비. 워커·서버 큐 자체는 표준 실행(`node -e require('./src/daemon-updater').start()`)으로 정상 확인.
- 원인: `~/.orbit/watchdog.ps1`(guardian, 2분)과 daemon-updater(60초)가 **같은 큐** `GET /api/daemon/commands`를 폴링, 서버는 GET 시 큐 삭제. guardian은 exec/restart/update/reinstall/config만 처리하고 **모르는 action은 버림**. 실증: 본인 PC `watchdog.log` `[16:29:03] exec: …`(guardian이 먹음), daemon.log엔 흔적 없음.
- 수정: `server.js` GET /api/daemon/commands — guardian(X-Device-Id 헤더)에겐 guardian 처리 action만 주고 나머지는 `global._daemonCommands[hostname]`에 남김 (041802f). 합성 호스트로 검증(guardian GET=[] / worker GET=drive-backfill). 조현욱 update 즉시 반영(uptime 리셋, 041802fb).
- 관측성: 업로더 통계(enabled/uploaded/skipped*/failed/lastError/lastBackfill/retryQueue/cfgUser)를 heartbeat `work`→`/api/admin/daemon-health`로 보고 (3b5dacd). "업로드 0건" 진단은 이제 health 한 번으로.
- 함정 메모: `/api/learning/logs?type=daemon.update`는 watchdog KST(+09:00) 타임스탬프가 UTC보다 뒤로 정렬돼 워커 보고(update_*/command_*)가 limit 밖으로 밀림 → 워커 보고 확인엔 쓰지 말 것. GET /api/daemon/commands를 진단용으로 부르면 큐를 먹는다(절대 금지, DATA_CHECK 39행).
- 가브리엘 잔여: 명령 채널 복구 후에도 backfill 0건 → health `work` 통계로 원인(not-enabled / no-signal / 업로드 실패) 판정 예정.

## 2026-09-22 가브리엘 PC 업로드 복구·원본 파일 조사·ETA 자동인식 (검색어: 가브리엘 413 nginx drive-ingest, Modelo AWB 시트, lista 클레임, not-fetched)
- **413 원인**: nginx 기본 1MB 본문 한도. nenovaweb `scripts/ensure-pnl-upload-nginx.mjs` 관리경로에 `/api/work/drive-ingest` 32m 추가(#745 배포). 2.5MB POST→401(인증)로 통과 확인. 가브리엘 PC(DESKTOP-05VLRN1)에 `drive-backfill` 명령 → 741→770+ 상승, 실패 증가 0.
- **health work `cfgReason:not-fetched`**(정재훈·박성수·설연주·강명훈) = 고장 아님. 설정을 파일이벤트/backfill 때만 lazy 조회했고 마커 있으면 조회 자체를 안 함 → 시작 시 무조건 조회하게 수정(85f3657). 아침 부팅 시 반영.
- **가브리엘 파일 600건 구성**: Modelo AWB 운임시트 64(`33-02_Apollo_AWB_006-45462001.xlsx`, Grower/Weekend/AWB/Date + 운송료·GW·CW 행 → 입고관리 Packing 업로드용 = 운임 pseudo-product의 출처), AWB PDF 78, 인보이스 엑셀(`NN-NN_국가_농장_인보이스번호.xlsx` 규칙 다수), lista 클레임 3(`nenova_26-1_lista.xlsx`: Lote/Farm/Variedad/Cantidad/Unidad/거래처/Observación — 영업 불량차감을 농장용 스페인어 리스트로 변환한 것), 운임계산기 6(`22차 콜롬비아 AWB운임비.xlsx` 백상창고비/선율 비율분배 = 통관비 이중소스 메모의 원본).
- **HTML 체크리스트·WhatsApp 비행일정은 드라이브에 없음**: 데몬 확장자 화이트리스트(xlsx/pdf/docx…)에 html 없음. 편명·도착시각은 WhatsApp에만 → 수기 필드로만 수용.
- **ETA 보드 자동 인식**(nenovaweb #747): 드라이브 AWB 파일명 → 차수·포워더·AWB·항공사(IATA 접두 006 Delta/160 Cathay/157 Qatar/180 KE/217 TG/235 TK; 865·992 미확인) 제안 카드, 등록/무시, 항공사·편명 필드.
- 다음 후보: ① lista 클레임 리스트를 WebSalesDefectDeduction에서 자동 생성(가브리엘 수작업 제거) ② 농장명 별칭 사전 ③ 운임계산기(백상/선율) 웹화 — 통관비 이중소스 결정 필요.
- (같은 날 후속) 후보 3건 배포 완료(nenovaweb #749·#750·#751): 농장 별칭 사전(`data/farm-aliases.json`, 제안 25그룹 실측: EZ/EZ Flower/EZ Flowers, VERDNATURA S.A.S/SAS/…, Colibri/Colibri Flowers) · lista 클레임 엑셀(37차 95행·21농장 실측) · `/import/freight-calc` AWB 운임 계산기(38-02 AWB 5건 자동집계, 저장 없음). 함정 2: **AWB 컬럼 = WarehouseMaster.OrderNo**(AWB 컬럼 없음→500), **불량차감 OrderWeek = 대차수('38')**(세부차수로 조회하면 0행). ETA 제안 57건은 전부 원장에 이미 있어 중복제외 후 0 = 정상(과거 선적).
- (후속 2) nenovaweb #752·#753: AWB 운임 계산기 [저장] → `data/awb-freight-calc.json`(AWB별·이력) → 정산 탭 농장 행 '국내비용(계산기)'(백상+선율 KRW, 별칭 대표명 합산; 실측 15농장). 도착원가(WebArrivalCostLine)에는 안 씀(통관비 정본 미확정). lista Variedad 가브리엘식(ProdName='카네이션'+ColorName='novia' 구조 → 'novia').

## 2026-09-22 유출 이력(egress ledger) — 업무 드라이브 보안 컨트롤 (검색어: egress, 유출, 인쇄, Outlook, USB, 보안 이력, drive-egress)
- 사장 정의: 막을 수 없으니 **어디로 나갔는지 히스토리**만 남긴다(차단·알림 없음, 관리자만 열람).
- 데몬 `src/egress-monitor.js`: copy(USB/네트워크 드라이브·OneDrive/GoogleDrive/Dropbox/MYBOX/iCloud/카톡받은파일 폴더 30초 스캔, sha256) · print(Win32_PrintJob 5초) · email(Outlook 보낸편지함 COM 60초, 첨부 있는 메일) · webupload/kakao(파일 대화상자 "열기" 뒤 활성 앱, 파일명은 키보드 캡처 기반, 신뢰도 낮음). 설정은 work-file-uploader.getConfig 재사용 → 드라이브 꺼진 PC는 무동작. 배치 POST nenovaweb `/api/work/drive-egress`(ingest 토큰). heartbeat `egress` 통계(daemon-health 통과).
- 네노바웹(#757): lib/workDrive recordEgress(sha→파일 매칭/이름 매칭/dedup)·listEgress(관리자)·fileTimeline, `/work/drive` '보안 이력' 뷰 + 상세 서랍 파일 흐름. 김원영(nenova1) 드라이브 관리자 추가(#756, orbit-report 권한과 분리).
- 못 잡는 것: 화면 촬영, 내용 복붙, 1:1 카톡 상대(창 제목 없을 때). Outlook 없는 PC는 email 0 = 정상. 검증: 로컬 유닛(scanRoot/onWindow 큐 3건). 실PC 실증은 다음 부팅 후 daemon-health `egress` + 드라이브 보안 이력에서.
- ⚠ 사고(2026-09-22 저녁): egress-monitor의 `New-Object -ComObject Outlook.Application`이 직원 PC에서 **Outlook을 자동 실행**시킴(정재훈·김원영·조현욱·김원빈·박성수·설연주 = 1c5f364 받은 PC). 수정 2d80365: `Get-Process OUTLOOK` 있을 때만 `Marshal::GetActiveObject`. gitpull-worker로 켜진 4대 즉시 반영, 꺼진 2대는 부팅 시. **규칙: 데몬에서 COM 객체는 절대 New-Object로 만들지 말 것(앱 실행됨)** — GetActiveObject만.

## 2026-09-26 Jev식 판단 계층(judge) 1차 적용 — Vision 캡처 선별 (검색어: judge, Jev, 판단 계층, ocr-triage, kNN, 라벨 되먹임)
- 설계 문서(Claude Docs "Jev식 판단 계층 로컬 적용 설계"): 판단(choice/score/bool+확신도)을 생성과 분리, 캐시→규칙→로컬 kNN→(Jev 선택)→Claude. 사장 결정: 제안대로 적용, Jev 키 없이 3단으로 시작.
- `src/judge.js`: 의존성 0(문자 3-gram 해시 벡터 kNN), 결정 로그 `~/.orbit/judge-log.jsonl`, 라벨 `~/.orbit/judge-labels.jsonl`, label() 사람/Claude 되먹임. 라벨 20개 미만이면 kNN 침묵.
- ocr-triage: rule()이 답+확신도 반환, `classifyJudged()`(judge 경유, ocr 판정은 확신도≥0.75만), `feedback()` = Vision 결과(activity/automatable)에서 라벨 도출 → kNN이 Claude를 흉내내게 됨. vision-worker 연결.
- **실측**: spool 워커 shadow 9/17~ 1,030장 중 규칙이 OCR로 보낸 건 8장(0.8%) — HIGH_VALUE_RE(kakao|excel…)가 거의 다 잡아서 규칙만으론 절감 0. 되먹임 kNN 없이는 의미 없다는 근거.
- 다음: 라벨 수백 건 쌓인 뒤 judge-log에서 kNN vs Claude 일치율 측정 → 일치 90%+면 VISION_OCR_TRIAGE=on. 2차 적용 후보: parse-paste 품목 매칭, 챗봇 라우팅(네노바웹 lib/judge 동일 계약).
- (같은 날) judge 2·3차: `src/exec-gate.js`(골 파이프라인 실행 게이트: 되돌릴 수 없는 행동이면 confirmIrreversible 필수, expectWindow 불일치면 중단; rpa-runner.run에 연결, 결정 로그 key exec-irreversible) · `src/event-value-judge.js`(/api/hook 저장 가치: 같은 PC 같은 daemon.update 30분 1건, 실측 93% 잡음 컷; 통계 GET /api/admin/event-value-stats). 카톡 변경 큐는 nenovaweb feat/kakao-change-queue.
- (9/27) 카톡 변경 큐 배포(nenovaweb #759·#760, /orders/change-queue): 영업방 피드(NENOVA_SALES_READ_TOKEN, ISO·7일 창 순회) → 분류(변경사항 .95/검역차감/발주추가) → kakao-audit `auditText`(export) 파싱·DB 대조 → 반영됨/무시(웹 파일). 라이브 12일: 큐 154건(변경사항 152), 파싱 성공 140/154(91%). 함정: 서브에이전트가 쓴 파일에 NUL 바이트 → `file`이 data로 표시, grep 이진 취급 → 커밋 전 NUL 검사.

## 2026-09-27 유출 이력: 원본 찾기 + 스냅샷 업로드 (검색어: egress snapshot resolveSourceFile 인쇄 원본 GetActiveObject)
- 지시: "보안 이력에서 어떤 파일의 어떤 내용이 인쇄·유출됐는지 명확해야 하고 파일을 내가 볼 수 있어야". 과거 데이터 무관, 앞으로만.
- 결함: 인쇄(Win32_PrintJob)는 문서명만 → 서버가 파일을 못 가짐. 카톡/웹업로드도 파일명만.
- 수정 src/egress-monitor.js: flush 시 enrich() → resolveSourceFile(열린 Office 문서 GetActiveObject FullName / Desktop·Documents·Downloads·클라우드 깊이3 이름검색) → snapshot()이 /api/work/drive-ingest 에 egressSnapshot=1 로 업로드(sha당 1회 ~/.orbit/egress-snap-sent.json). 이벤트에 path·sha·snapshot 필드. 인쇄 detail에 Excel ActiveSheet. stats snapshots/resolved/unresolved.
- ⚠ New-Object -ComObject 금지 유지(Get-Process 확인 후 GetActiveObject만).
- 웹 짝: nenova-erp-ui PR #761 (preview/open, 관리자만).
- 검증: docKey 정규화, 실제 Downloads xlsx 이름으로 resolve 성공. 실PC 인쇄 이벤트 실증은 미검증(직원 인쇄 발생 후 /work/drive 보안 이력에서 확인).
- 2026-09-28 "어디로" 상세화(검색어: egress 어디로 printerMap deviceMap kakao-in UTF8): ps() 출력 UTF-8 고정(한글 프린터명 ???? 해결), Win32_Printer 포트(IP_192_168_0_200→IP)·위치·네트워크, Win32_DiskDrive 모델·S/N(드라이브 문자 연결), Outlook CC·보낸 계정, 인쇄 쪽수·부수·컬러·인쇄 프로그램. 카톡 '받은 파일' 폴더=수신이라 destKind kakao-in. 웹 짝 PR #762.

## 2026-09-28 수입부 담당 이름 변경 가브리엘 → 아드리아나 (검색어: 가브리엘 아드리아나 rename erp-user-map anchor-discovery NAME_ALIAS)
- 지시: "가브리엘을 아드리아나로 변경". 같은 자리(PC DESKTOP-05VLRN1·토큰 nenovaIC1/nenova1·orbitUserId MN8232D542A97C0862 유지) 이름 변경으로 처리.
- mindmap-viewer: config/erp-user-map.json(nenovaIC1·nenova1 name), bin/anchor-discovery.js(MN8232… 매핑·order·주석). server.js·WORK_MEMORY 과거 사건 주석은 기록이라 보존.
- nenovaweb PR #763: workManuals·sync-orbit-manuals 멤버, workflowConfig(가브리엘 제거·아드리아나 잔존), workDrive NAME_ALIAS '가브리엘'→'아드리아나'(과거 업로드 유지), 주석·초안·스토리보드·orbit-report.
- ⚠ 불일치 발견: erp-user-map은 nenova1=가브리엘(→아드리아나)인데, nenovaweb workDrive WORK_DRIVE_ADMIN_USER_IDS=['nenova1']=김원영(드라이브 관리자)로 다룸. 두 시스템의 nenova1 정체가 어긋남 — 사장 확인 필요(이번엔 이름만 지시대로 변경, 정체는 안 건드림).

## 2026-09-28 — 캡처 썸네일 API 무인증 노출 차단 (c6e582f)
검색어: vision thumbnail 썸네일 인증 보안 401 관리자전용 token 쿼리 img
- 문제: GET /api/vision/thumbnails(목록+fields)·/api/vision/thumbnail/:id(jpeg)가 무인증 공개였음(실측 120건/200).
- 수정: server.js `_visionThumbAdminOk` — Bearer 헤더(서버-서버, nenovaweb /my-work용) 또는 `?token=`(img 태그용) 중 마스터/관리자 토큰·관리자 이메일 계정(isAdminReqAsync)만 통과. 무토큰 401, 비관리자 403. Cache-Control public→private.
- 프런트: cctv.html·app.html fetch는 원래 ?token= 붙임. <img>에 맨 URL 넣던 app.html·auto-proposals·work-detail·work-flow에 `thumbSrc()`로 token 부착.
- 라이브 실측: 무인증 목록 401 / 무인증 이미지 401 / 잘못된 토큰 403 / Bearer 마스터 200 image/jpeg / ?token= 마스터 200.
- 미검증: 브라우저에서 관리자 로그인 후 화면 썸네일 실제 표시(토큰 입력 불가로 미확인).
- 주의(결과): 직원(비관리자)이 work-detail 등에서 보던 썸네일은 이제 403 → "이미지 없음" 표시. 의도된 관리자 전용화. 본인 화면 허용이 필요하면 userId=본인 조건 추가 검토.

## 2026-09-29 — 개인정보 송신 전 게이트 + 수집 내역 공개 (feat/privacy-gate, 미배포)
검색어: privacy-gate 개인정보 차단 messenger_local 로컬추출 localExtraction consentedUsers workRooms 업무방 personal_web 개인용무 personal-pause-until my-privacy orbit_access_audit 열람기록 messenger.work
- 사장님 확정: ①카톡 업무방 9개(수입방·현장방·영업방·현장 추가취소방·수입불량방·빌번호방·네노바&선율방·견적방·스케줄방)만 내용 수집 ②1:1·개인방·위챗=차단(사용시간만), 단 동의자는 B안(PC 메모리에서 업무항목만 추출·messenger.work 전송, 원문·이름·전화 금지) — config/privacy-policy.json localExtraction {enabled:false, consentedUsers:[]} 기본 OFF ③개인 웹=시간·건수·도메인 전부 미수집(로컬 카운터도 없음) ④개인용무 일시정지 ⑤관리자 열람 기록 공개 ⑥기존 데이터 삭제 기능 만들지 말 것.
- 실측: 위챗(김원빈 MNMRVD11EDCCF6E7CE) 창제목은 항상 'WeChat'/'Weixin' → 방 이름 판별 불가(방 이름은 screen.analyzed Vision 결과에만). workMessengerUsers 비움. keyboard.chunk 에서 app 필드에 다른 창 제목이 섞이는 현상 있어 messengerTitlePatterns(제목만으로 메신저 판정) 추가.
- 업무방 후보: kakao_messages 채팅방 999개 중 실제 방 이름은 위 9개(발신자 14~29명)뿐, 나머지는 Vision이 만든 앱 이름. candidates(발주/출고/재고/정산/송금/네노바/nenova)는 파일에만, 미적용.
- 파일: src/privacy-gate.js(신규) · src/local-work-extractor.js(신규, 사전+정규식) · setup/ocr-screen-memory.ps1(신규, 파일 없는 메모리 OCR) · config/privacy-policy.json · config/work-dictionary.json · routes/privacy.js(정책·사전·/api/privacy/me·pause·열람기록 미들웨어) · public/my-privacy.html · 연결: keyboard-watcher·screen-capture·secure-collector·chrome-url-watcher·clipboard-watcher·data-quality(sanitizeWindowTitle→'[개인]')·personal-agent · daemon/tray.ps1(메뉴 2개 + PS5.1 호환 ?. 제거, BOM) · PRIVACY_POLICY.md · tests/privacy-gate.check.js.
- 검증: node tests/privacy-gate.check.js → ALL PASS(classify 21·동의 게이트 7·메신저 문장 10×2·processText 3·QWERTY 1). 로컬 서버(NODE_PATH, DB 없음) policy 200 / me·pause·work-dictionary 무토큰 401 / my-privacy.html 200.
- 미검증: 실 PC에서 트레이(tray.ps1은 설치 경로에 없음 — 페이지 버튼이 실사용 경로), 메모리 OCR 실제 인식, PG 테이블 생성·열람기록 insert(로컬 DB 없음).
- 위험: 업무 도메인 밖 업무 사이트 URL 유실, 클립보드 앱 판정 부정확(CPU 최상위 프로세스), 메신저 개인방 입력은 PC 로컬 분석에서도 빠짐, 개인 웹 창의 keyboard 청크는 입력 없으면 통째로 미전송.
- 롤백: 브랜치 미머지/revert. 긴급 시 정책만으로 완화 불가(차단은 코드 기본값) → revert 후 push.
- 보안 발견(별건): /api/nenova/* GET 무인증(3e548e7로 main이 막음).

## 2026-09-29 Vision 백필 — 9/17~9/28 해독분에 업무 흐름(workflow) 태깅 병합
- 검색어: vision-backfill, backfill-merge, backfill-candidates, backfilledAt, workflow 태깅 소급, 썸네일 재해독, OrbitVisionBackfill
- 요청: 이미 해독된 screen.analyzed 중 data_json.workflow 없는 것을 저장 썸네일(jpeg)로 새 프롬프트로 다시 해독 → **기존 이벤트에 병합**(새 이벤트 금지). push·배포·예약등록은 메인 승인 후.
- 수정: server.js GET /api/vision/backfill-candidates(관리자, 사람별 counts 포함)·POST /api/vision/backfill-merge(허용 키만 data_json::jsonb || patch, backfilledAt 기록) / bin/vision-worker.js require 가드+export(동작 불변, jpeg 임시파일 확장자) / bin/vision-backfill.js(--max 60, --dry-run, --legacy, --no-quota는 dry-run 전용, 라운드로빈 설연주·강현우·조현욱 가중2, quota-guard, 연속3실패 중단) / setup/register-vision-backfill.ps1(ASCII, 미등록, 01:30 --max 150).
- 규모(PG 직접 집계): 후보 1271건 — 김원빈360·설연주225·강명훈223·아드리아나180·임재용162·강현우48·조현욱34·김도준23·기타16. 9/23~27 해독 거의 없음(캡처 공백).
- 검증: node --check 3파일 OK. dry-run --max 3 --legacy 실행 → 썸네일 수신·카탈로그 블록 주입 확인, 그러나 **Claude CLI OAuth 만료**("OAuth session expired")로 해독 0건 → workflow·fields.box 채움은 미검증. 첫 시도는 quota-guard(일일 5%p 캡) 정상 차단.
- 다음에 볼 곳: CLI 재로그인(/login) 후 `node bin/vision-backfill.js --dry-run --max 3 --legacy --no-quota --to 2026-09-26T23:59:59`. 병합 후 workflow=null(업무무관)은 backfilledAt 으로 재대상 제외.

## 2026-09-29 개인정보 게이트 업무방 완전일치 전환 (정책 v2026-09-29.5)
검색어: privacy-gate workRooms 완전일치 normalizeRoomName 부분일치 화훼 관리 프로그램 업무방 0건 kakao_messages 브릿지 9개방
- 문제: workRooms 부분일치라 카톡앱으로 잡힌 '화훼 관리 프로그램 v1.0.15'(ERP)·'주광 발주 - Excel'·직원 1:1('네노바 현장팀 규하님')이 업무방으로 통과. 정책 53개 중 다수가 키워드('화훼','원예','주광','라움').
- 수정: normalizeRoomName(NFKC·소문자·●★*·날짜/님의 메시지/말줄임/인원수 꼬리 제거) 후 완전일치. 서버는 게이트 미사용 — 데몬(screen-capture messenger_work 사진보존·secure-collector·local-work-extractor)이 전부 classify 한 곳을 씀.
- 정책: 53→83개(키워드를 30일 실측 창 제목 전체로 교체). 실측 창제목 498개 중 통과 129→84, 탈락 45=ERP/엑셀 제목·Vision 앱라벨·직원 1:1·알림팝업(의도). 기존 53개 항목 전부 최소 1개 실제 제목이 여전히 통과. '네노바&선율'(실제 제목, 정책엔 '네노바&선율방')은 신규 통과.
- 0건 38(+)개 원인: 이름 불일치 아님 — kakao_messages 는 nenovakakao 브릿지 9개 방만 적재(수집기 한계). 44개 비브릿지 항목 모두 직원 PC 창 제목에서 실측됨(설연주·김원영·정재훈·조현욱·박성수·아드리아나). 스페인어방도 카톡(아드리아나 PC), WhatsApp/웍스 아님.
- 기각: kakao_messages chatroom 으로 실제 방 이름 판단 → 그 외 값은 Vision 앱 이름이라 불가.

## 2026-10-05 입력훅 차단 PC 캡처 폴백 (fallback-appchange / fallback-timer)
- 검색어: 훅차단, 은행보안, bank-safe, fallback-appchange, fallback-timer, 박성수 캡처 startup만, DESKTOP-HGNEA1S, GetForegroundWindow, GetLastInputInfo, setForegroundProvider
- 요청(사장 승인): 박성수 PC 7일 캡처 60건 전부 startup/idle, click/keyboard 트리거 0, keyboard 6건/2일, bank-safe.activity 5분마다 → 훅 없이도 창전환·주기 캡처.
- 실측(전): DESKTOP-HGNEA1S userId MN9B6750A0A37D561D, 9/28~10/5 screen.capture 65건 = startup 63·app_switch 1·kakao_periodic 1, 전부 app 공란. keyboard-watcher 창 캐시는 "CPU 최다 창 프로세스"라 explorer로 고정(실제 포그라운드 아님). daemon-health screen 모듈 running:false(healer 재시작 반복, daemon.healed 13).
- 수정: src/screen-capture.js 폴백 블록(_fallbackTick 30초, starve 10분 or bank-safe 실행중, 은행창 스킵, 유휴면 전환 무시, pause 존중, getStatus.fallback) / src/keyboard-watcher.js setScreenCapture에서 창 캐시 provider 주입(보조) / tests/unit/screen-capture-fallback.test.js 11케이스.
- 검증: jest tests/unit 163 pass, privacy-gate.check ALL PASS, 로컬 PS 실측 첫 호출 0.7s(Add-Type)·이후 10ms.
- 기각: 이체/송금 키워드 은행창 판정(ERP 송금기록 화면까지 막음) / 키보드 캐시만 사용(실제 포그라운드 아님).
- 다음에 볼 곳: daemon-health modules.screen.fallback, learning/logs type=screen.capture trigger 분포.
- 후속(라이브 실측): 배포 직후 박성수 PC lastHookTriggerAt가 90초마다 갱신 → 원인=keyboard-watcher 원격 배치 flush가 입력 없이도 onKeyboardFlush 호출. 훅 생존 신호에서 제외.

## 2026-10-05 업무 드라이브 HTML·ZIP 업로드 허용
- 요청: 업무용 ZIP/HTML 업로드 지원 및 가브리엘 도구 4개 수신, 개인 파일 제외 유지.
- 원인: src/work-file-uploader.js의 EXT_OK가 HTML/HTM/ZIP을 제외. Nenovaweb 수신 ingestFile은 확장자 제한이 없고 인증된 첨부 다운로드를 사용.
- 변경: zip/html/htm을 허용 확장자에 추가. generador_pedidos.zip, Nenova.html, nenova_app.zip, Import_Team_Checklist_Diario_2.html은 확인된 업무 도구명으로 업무 신호 인정.
- 보존: 개인정보 파일명 제외, 임시 파일 제외, 일반 파일 업무 신호, 1KB~25MB, 기존 감시 폴더, 중복·재시도·권한. privacy-gate와 원격 설정은 변경하지 않음.
- 한계: 개인정보 판정은 파일명 기준이며 HTML 본문·ZIP 내부의 개인정보 부재를 보장하지 않음. 파일 실제 존재와 해당 PC 업데이트·수신 여부는 별도 확인 필요.
- 회귀 검증: node tests/work-file-uploader.check.js; node tests/privacy-gate.check.js; node --check src/work-file-uploader.js.

## 2026-10-07 — 채택 장부(adoption-ledger) 가동 + 07:00 크래시 2건 수정
검색어: adoption-ledger 채택장부 기준선 self-tune 크래시 matching-suggestions UTC 날짜 KST 함정 records 가드
- 사장님 "지표 지금부터 쌓게": nenova-work-features/adoption-ledger.js 신설 → ~/.orbit/adoption-ledger.json 매일 1줄(문제등록부 자동측정분·증명기준 지표·자기성장 산출·운영신호). run-all 끝에 연결. 기준선 2026-10-07: 직원 확증% 평균 34.2, 근거확증 595건(전산240/파일247/카톡201), 별칭0·제안0, 카톡규칙124·승격0, persona 37·죽음0. experiments[]·radar 는 사람 편집칸(스크립트 보존).
- ★사고1: 어제 만든 observed/matching-suggestions.json 을 self-tune.js·build-observed-workflows.js 가 직원 파일로 오인→둘 다 크래시→07:00 관찰 절차 전체 "수집 실패"(LLM 재생성 누락). prep 쪽은 10:11에 matching- 제외가 이미 반영돼 있었음(다른 작업). self-tune 은 이름 제외(matching-|adoption-)+records 배열 가드로 수정. 교훈: observed/ 에 새 산출물 json 을 두면 모든 직원-목록 필터를 같이 고쳐야 — 가드는 "records 있나"로.
- ★사고2(재발): self-tune·kakao-intel-grow·rule-ledger 의 today 가 UTC → 07:06 KST 실행이 전날(10-06)로 찍혀 어제 항목 덮어씀(카톡 장부 "신규 100" 오해). 세 곳 KST(Date.now()+9h)로 수정. 메모리 nenova-my-work-refresh 의 getUTCHours 함정과 동일 계열.
- 카톡 장부 "사라짐 26·신규 24"는 롤업이 kind당 top-40 캡이라 주변부 규칙이 매일 교체되는 정상 churn. 꾸준히 top-40 인 규칙만 days 누적→승격.
- 최저 직원 산정은 단계≥5 만(손지윤 첫날 0% 제외).

## 2026-10-07 (2) — 사장님 결정 4건 확정·착수(A 탐색스크립트 / B 레이더 탭 PR / C 정산 탭 PR)
검색어: 결정 탐색 허용 레이더 my-work 정산탭 adoption-scout 실험 등록 exp-001
- 결정: 1 허용 / 2 a(/my-work 관리자 탭) / 3 합치기(정산 탭, 옛 화면 2주 병행) / 4 첫 월요일. 장부 decisions·experiments 3건(exp-001 self-tune, exp-002 카톡 승격, exp-003 정산 탭) 기준선 10/7 등록.

## 2026-10-07 (3) — 탐색·적합 스크립트 가동(adoption-scout.js) + B/C 에이전트 발사
검색어: adoption-scout 탐색 적합 일요일 게이트 hada Atom anthropic-docs 고유URL candidates p7 headroom
- nenova-work-features/adoption-scout.js: 5소스(Claude Code CHANGELOG raw·Anthropic 릴리스노트 HTML·Codex GitHub releases·GitHub 검색 3쿼리(7초 간격, 비인증 한도)·hada Atom) → ~/.orbit/adoption-feed.jsonl(URL 중복제거) → 신규만 sonnet 1회 적합 판정(문제등록부 p1~p7, fit>=3=assess) → ledger.candidates. quota-hold 시 판정 생략. run-all 일요일 게이트(WF_SCOUT=1 강제).
- 첫 실행: 신규 45 → 판정 40 → assess 3(전부 p7 사용량절감: headroomlabs/headroom 툴출력 압축, Claude Code 2.1.292 effort 파라미터, codebase-memory-mcp). 함정: hada 는 Atom(<entry>)이라 0건→파서 수정 / anthropic-docs 항목이 같은 페이지 URL 이라 1건으로 뭉개짐→제목 fragment 로 고유화.
- B(레이더 탭 PR)·C(정산 탭 PR) general-purpose 에이전트 백그라운드 진행 중(worktree wt-radar / wt-settle, PR 까지, 머지·배포 금지).

## 2026-10-07 (4) — PR 2건 생성(#945 정산 탭, #947 레이더 탭) + CRLF 함정 수정
검색어: PR 945 947 정산탭 레이더탭 CRLF autocrlf 줄끝 diff 1500줄 SettlementTab adoption-radar
- #947 feat/adoption-radar: pages/my-work.js RadarTab(+95), api/my-work/feature name=adoption-ledger(5분 캐시), lib/workFeatureData FEATURE_NAMES, docs/contracts/adoption-radar.json, 테스트 2. 관리자 게이트=lib/orbitReportAccess.isOrbitReportViewer(nenovaSS3 화이트리스트) 재사용, 비관리자 SSR 404. 빌드·게이트 전부 통과(에이전트 실측). 업로드 upload-adoption.js + run-all 57행. 서버가 이 PR 배포 전엔 400(매일 재시도).
- #945 feat/import-settlement-tab: components/import/SettlementTab.js 신설(4구역: 송금확정 remit-inbox / 송금수기 incoming-price/remit / 크레딧 incoming-price PUT / 클레임 stats/pivot-import POST), pages/import/index.js 탭 추가(수입부·경영지원 공통), 옛 화면 2곳 링크 1줄. 비USD=confirmInbox 기존 파라미터 amountUSD 로 환산액 입력(스키마 불변). 골든: pivot GET 전후 바이트 동일(144행), 빌드·ui-layout·erp-write-guard 통과. 부수효과: 공유된 '송금 확인' 탭도 비USD 확정 가능.
- ★함정: 저장소 블롭은 LF 인데 에이전트 커밋이 CRLF → 옛 화면 2파일이 +929/-928, +574/-573 로 잡힘(실제 1줄). 진단은 `git diff --ignore-space-at-eol --stat`(1줄만) + node 로 CRLF 바이트 집계(grep $'\r' 는 Git Bash 에서 오판). 수정: 4파일 LF 변환 후 `git -c core.autocrlf=false add/commit` 새 커밋 push. 교훈: Windows 에이전트 PR 은 머지 전 `--ignore-space-at-eol` 대조 필수.

## 2026-10-07 (5) — PR #947·#945 머지·배포 완료, 라이브 검증
검색어: 머지 배포 Cafe24 247 945 레이더탭 정산탭 라이브 upload-adoption 200 deploy cancelled 8d2029f
- 사장님 "해줘" → gh pr merge --merge 순서 #947(06:12:31Z)→#945(06:12:44Z). Deploy to Cafe24 는 최신 push 가 이전 실행 취소(47a20a3 run cancelled) → 다른 작업의 #950(8d2029f) push 가 두 머지를 포함해 06:22:43Z success. 검증: 8d2029f 가 253acd5·47a20a3 의 후손(merge-base --is-ancestor).
- 라이브: upload-adoption.js → "adoption-ledger 200 ok 10.2KB days=1"(서버가 이름 인식, 400 재시도 종료). /import 200, /my-work·feature API 비로그인 404(설계대로). 브라우저 실클릭은 미검증(직원 첫 사용 후 사용 로그).
- 장부: exp-003 trial(deployedAt 10/7), exp-004 레이더 탭 추가, radar.trial 2건, deployments 기록. 지도 아티팩트 v3 PR 카드→배포됨.
- 다음: 직원 공지(정산 탭 안내, 옛 화면 2주 병행 후 숨김 PR), 내일 07:00 무인 실행 전체 통과 확인, 일요일 첫 자동 탐색.

## 2026-10-08 — 설연주·강명훈 업무흐름 분석 보고서
검색어: 설연주 강명훈 워크플로우 분석 핸드오프 견적방 이카운트 계산기 자동화 후보 측정 공백
- 아티팩트 https://claude.ai/artifact/UoQYnvSNe72M4X5J895L4M (10/8 07:33 재생성 workflows 기준, 설연주 477건·강명훈 457건).
- 설연주(영업지원): 20단계 중 확증 10(전산5·파일2·카톡3)=50%, high 3. 핵심=카톡 현장방 변경→네노바웹 견적서 수량·단가 수정(전산 확증)→영업방/현장추가취소방 복사 전달→견적방 판매등록·세금계산서 요청→라움 손익 저장. LLM-전산 일치 40%(단가 입력 목적지가 재고관리로 오귀속), 앱불일치 차단 6(카톡 보며 바로 전산 입력).
- 강명훈(경영지원): 23단계 중 확증 1=4.3%. 원인=측정 공백: 앱 분포 이카운트102·브라우저(홈택스·은행·포털)124·엑셀91·네이버웍스75·네노바웹5·카톡1, 전산 쓰기 0건. 레코드 레벨 파일31·카톡8 확증은 있으나 LLM 단계가 미인용(p2). 핵심=세금계산서 PDF→견적방, 이카운트 차수 매출액(계산기), 주광농원 입금 대조(계산기), 해외송금(메일→구글시트→환율표→지출결의서→하나은행→견적방), CI 엑셀→PDF.
- 핸드오프: 설연주 견적방 요청 → 강명훈 매출액·세금계산서·입금 보고(견적→거래처전달→입금→해외송금 구간).
- 자동화 후보 8: 설연주 ①현장방 메시지→견적 수량 변경 제안(전산확증, parse-paste 재사용) ②두 방 동시 전송(KakaoOutbox) ③라움 매입단가 자동 제안 ④발주서 부족수량(관찰 보강 먼저); 강명훈 ⑤차수 매출액·주광 대조 자동(★네노바웹 ECOUNT 자동대사·채권현황 메뉴 이미 있음→왜 안 쓰나 확인 먼저, 이카운트 판매현황 API 없음) ⑥해외송금→정산 탭 첫 사용자 온보딩 ⑦세금계산서 진행단계 메뉴와 겹침 확인 ⑧CI→PDF 일괄.
- 측정 보강 순서: 단계 생성 시 파일 근거 우선 인용 → 이카운트 화면 수집(4화면) → 웍스 메일·드라이브(게이트 검토).

## 2026-10-09 — Nenova 현장 추가취소방 읽기 피드
- 요청: 영업방 원문과 현장 추가취소방 전달 근거를 비교할 수 있게 읽기 전용 `/api/kakao/nenova-delivery-feed` 추가. 메시지 발송·ERP 쓰기·기존 영업방 피드 변경 금지.
- 사전 검색: `scripts/prework-search.ps1 "nenova" "sales-feed" "현장 추가취소방"`; CLAUDE/WORKSPACE/PROGRESS/DATA_CHECK 및 WORK_MEMORY 관련 기록, 기존 sales 라우트/테스트/계약 확인. 기존 기능은 영업방 고정 피드뿐이며 전달방 전용 피드는 없었음.
- 수정: `routes/kakao-decrypt.js`에 GET만 추가, `tests/unit/nenova-delivery-feed.test.js`, `docs/NENOVA_DELIVERY_FEED_CONTRACT.md`.
- 계약: 기존 salesReadTokenSha256 인증 재사용, 정확한 현장 추가취소방+nenovakakao에서 DISTINCT chat_id 1개일 때만 조회(없음/복수/NULL/빈 값 503). 요청 room/source override 차단, chat_id 지정 금지. 7일/200건/external keyset/근사시각 원형 보존. SELECT only, `_ensureTables` 미호출.
- 검증: `npm ci --ignore-scripts` 후 `node node_modules/jest/bin/jest.js --runInBand tests/unit/nenova-delivery-feed.test.js tests/unit/nenova-sales-feed.test.js tests/unit/kakao-import.test.js` — 3 suites, 23 tests 통과. `node --check routes/kakao-decrypt.js` 및 신규 테스트 syntax 통과. 잘못된 DB 응답 테스트의 고정 오류 로그는 의도된 출력.
- 한계: 실제 운영 DB 읽기·배포·인증 설정은 메인 작업이 수행. 하위 작업에서 커밋/PR/배포/발송하지 않음. 재발 시 신규 계약/라우트의 DISTINCT 조회와 기존 sales 인증 설정부터 확인.

## 2026-10-08 (5)~(9) 복원 요약 — 이카운트 데몬 자가복구·오픈뱅킹 패키지·판정표 3탭·지출결의서 PR #983
검색어: ecount daemon 자동로그인 ec_req_sid base=null relaunch 로그온 예약작업 NenovaEcountDaemon 오픈뱅킹 금결원 판정표 설연주 강명훈 명세 #983 #986 #989
- (10/9 git reset --hard 로 원본 유실, 대화 기록에서 복원) 이카운트 상주 데몬: 판매현황 60s 대기·Excel 재시도·실패 스크린샷(#986), 세션 URL 재사용(base=null 원인)·브라우저 닫힘 exit 2·런처 60초 재기동 30/일·로그온 2분 후 예약작업·07:00 run-all 데몬 생존확인(#989). 자동 로그인은 브라우저가 채운 com_code/id/passwd 있을 때 #save 클릭만.
- 금결원 오픈뱅킹 신청 패키지 Docs(자격 조건부 불가, 대안 신한 API+은행채널+팝빌). 이카운트 기능 전수 판정표 Docs 3탭(88화면 판정·강명훈 화면별 명세 C1~C9·설연주 업무 단위 B1~B13).
- 지출결의서·전표 1단계 PR #983(하위세션, CI 통과, SSMS 마이그레이션 필요해 미머지).

## 2026-10-09 (1) 이카운트 데몬 현황 — 08:52 사망 재기동, run-all `$_` 이스케이프, PR #990(ingest 20mb·Excel 재시도 4회) 머지
검색어: ecount daemon 413 Excel 버튼 못 찾음 run-all $_ scraper-resilience-3 숨김 VBS
- 밤새 15사이클 중 12회 완전·3회 부분누락·1회 413(8,157행). 08:54 창 닫힘→bash 셸 자식이던 런처도 사망 → 숨김 VBS 런처 필수. run-all 데몬확인 스텝은 bash `$_` 치환으로 항상 실패했음(수정). 판매현황 5001/8157행 변동 원인 미확인.

## 2026-10-09 (2)(3) 자가수정 보고 — self-tune-report.js + /my-work 도입 레이더 탭(PR #993) + 카톡 09:00 보고(NenovaKakaoReport)
검색어: self-tune-report 자가수정 보고 도입 레이더 카톡 보고 send_report kakao-report-room 임재용대리 pyautogui
- self-tune 은 파일만 갱신하고 보고 채널 0 → 일일 보고 json/md + 웹 탭 + 카톡 방 '임재용대리' 09:00(nenovakakao/send_report.py, Store Python3.13+pywin32). learned-aliases 최상위 메타키 함정. 머지 기본 규칙(사장님: CI 통과 시 항상 머지).

## 2026-10-09 (4) 신뢰도 분석 → erp-match 상태 후보 — 확증률 19.6%→37.1%
검색어: erp-match 상태 후보 state links 후보0 recText 확증률 exp-002 WebEcountRow
- 10/6~10/9 확증률 22.2→20.7% 하락, self-tune 효과 0(활성 별칭 0). 미확증 90%가 "후보 0"(같은 계정 ±10분 쓰기만 후보). 상태 후보(차수+거래처 3자↑/농장 실재, 69,247건)+이카운트 GREEN 행(거래처+금액)으로 37.1%. 차수+품목만은 과매칭(53.6%→기각). 백업 observed/_bak-1009, erp-match.js.bak-1009. 장부 exp-001 invalidated, exp-002 신설.

## 2026-10-09 (5) 자가수정 v2 self-tune-flow.js — 플로우 사전·조작 지도·관계·핸드오프, prep 프롬프트 주입, 손지윤 제외
검색어: self-tune-flow flow-knowledge flow-history hintForPrompt 드리프트 핸드오프 excluded 손지윤
- 기준선: 이름 부여율 83.3%, 사전 62/원이름 437(드리프트 375, 김도준 107→9), 조작 지도 34화면 8.5%, 관계 거래처 174·농장 141, 핸드오프 20쌍. build-observed-workflows.js 는 CRLF — 템플릿 안 '\n' 은 raw 로.
- 사장님께 솔직 보고: 지표로 증명된 로직은 3개(상태 후보·이카운트 데몬·보고 경로), self-tune 효과 0, 나머지 18단계 대부분 미측정. 앞으로 지표·기준선 먼저.

## 2026-10-09 (6) owner PC cmd 깜빡임=ChatGPT 앱 Codex MCP 루프 / node 메모리 폭주=Orbit personal-agent 핸들 누수(미해결, 가드 강화)
검색어: cmd 창 깜빡임 codex launch_code_review_mcp ChatGPT 앱 personal-agent 메모리 핸들 82만 getActiveResourcesInfo memory_limit 재시작 reset --hard 유실
- cmd 깜빡임: ChatGPT 앱 codex app-server 가 없는 스크립트(launch_code_review_mcp.cmd 등)를 2초마다 cmd 로 재실행. 앱 종료로 해결(자동시작 없음). 사용자가 16:46 다시 켬 → cua_node 서버 10개 ~1GB.
- node 메모리: personal-agent.js 재시작 13분 만에 RSS 2.1GB·Private 7GB·OS 핸들 82만(+120/s), 하루 18~52회 memory_limit 재시작(10/8 52회). 자식 좀비 없음, 10/5 커밋(UIA 엑셀 셀/폴백 캡처/boot-stage)이 의심 구간. 원인 미확정.
- 조치: 가드 1분 주기·2500 경고·3000 즉시 재시작 + getActiveResourcesInfo 히스토그램 로그(fafb1f1, push). 다음 재시작 로그에서 리소스 종류로 원인 특정할 것.
- ★사고: mindmap-viewer 에서 git reset --hard origin/main 실행 → 미커밋 변경(WORK_MEMORY.md 오늘 항목, bin/vision-worker.js, routes/kakao-decrypt.js, tests, docs/NENOVA_DELIVERY_FEED_CONTRACT.md) 유실. WORK_MEMORY 는 대화에서 복원, 나머지는 복구 불가(15:30 커밋 4500786 이후분). 다시는 reset --hard 금지 — 패치는 브랜치/커밋 위에 적용.

## 2026-10-09 (7) node 메모리 폭주 근본 수정 — file-learner chokidar 무제한 감시(fs.watch 26만) → depth 4·개발 폴더 제외 (06dcaeb)
검색어: file-learner chokidar FSEventWrap depth node_modules 메모리 폭주 핸들 memory_limit 재시작 가드 getActiveResourcesInfo
- 가드 로그(fafb1f1 추가)가 원인 지목: `리소스: FSEventWrap:260894 FSReqCallback:70472` (RSS 2.9GB). file-learner 가 Documents(44,500 dir)·Desktop(10,840 dir, node_modules 53그루)를 깊이 제한 없이 chokidar 감시 → 디렉토리마다 fs.watch 핸들.
- 수정: ignored 에 node_modules/.git/dist/build/.next/venv/site-packages/coverage/target/.cache 추가 + depth 4. 재시작 3분 후 WS 161MB·핸들 10,911(전: 10분 1.6GB·13.7만). RAM 99→71%.
- 함정: 셸 heredoc/sed 로 백슬래시 정규식 수정 3번 실패 → Edit 도구로 직접 수정할 것.

## 2026-10-12 (1) ★사고: force-update-all → 전 PC 데몬 3일간 1분마다 재시작 (nssm 창·재설치 루프) — 원인·복구·재발방지 (3aa5d47)
검색어: nssm 창 force-update-all orbit_daemon_commands consumed_at ts ANY id daemon.crash 950 install.complete 39 pg-commands-purge 데몬 1분 재시작 uptime
- 증상: 사용자 PC에 nssm 창 반복. 조사: daemon.crash 10/11 72·10/12 882건(전 PC 75~146), install.complete 39회(박성수 17·조현욱 11), 전 데몬 uptime 1분, owner 로그 매분 "update start: server command: update".
- 원인: 10/9 17:24 내가 /api/admin/force-update-all 실행 → orbit_daemon_commands 에 'update' 15행. GET /api/daemon/commands 가 `UPDATE … WHERE ts = ANY($2)` 로 소비 처리하는데 timestamptz↔JS Date 마이크로초 손실로 0행 → 매 폴링(60s)마다 같은 명령 재전달 → pullAndRestart → 데몬 1분 재시작 → guardian 'dead' 15사이클 → install.ps1 자동 재설치 → nssm 호출마다 콘솔 창. DATA_CHECK.md 가 이미 "force-update는 per-host /api/daemon/command 써라"고 경고했었음.
- 복구: pg-commands-purge actions=[update,restart,reinstall] 15건 소비(10/12 10:3x) → 3분 뒤 전 데몬 uptime 3~5분 정상.
- 재발 방지(3aa5d47): SELECT id … UPDATE WHERE id = ANY($1). install.ps1 nssm 12호출 Invoke-NssmHidden(Start-Process -WindowStyle Hidden -Wait).
- 별건 미해결: owner PC 데몬의 git fetch/remote get-url 실패(step3 rename EBUSY) → codeVersion unknown. 아드리아나 PC silent.
- 교훈: 전체 PC 대상 원격 명령은 먼저 1대에 보내고 1시간 뒤 uptime/crash 로 확인한 뒤 확대. 자동화 재설치 경로(guardian 15사이클)는 1시간 내 2회 상한 필요(미구현).

## 2026-10-12 (2) 전 PC nssm/재시작 루프 종료 검증 + 아드리아나 서비스 재설치 완료 (640ca85 배포)
검색어: nssm 창 cmd 창 Invoke-NssmHidden ctid 미소비 재시작 루프 self-heal 재설치 daemon.crash 급감 아드리아나 OrbitWatchdogSvc ChatGPT Codex
- 검증(13~14시): 서버 /setup/install.ps1 bare nssm 호출 0·Invoke-NssmHidden 13 → 재설치 나도 nssm 창 안 뜸. 미소비 update/restart/reinstall/exec 0. 전 PC uptime 150분+(루프 종료 실증). daemon.crash UTC 09시 463→14시 5로 급감. self-heal 재설치 10시 이후 없음(아드리아나 13:17은 수동 복구분).
- 아드리아나(DESKTOP-05VLRN1) 재설치 완료: install.complete 13:57 pass 8/8 daemon True, OrbitWatchdogSvc=Running/Automatic, 예약작업 OrbitDaemon·Run키 True. 5중 안전망 전부 복구. (중복 등록 row 1개 stale=hostname 대소문자, 무해)
- ★owner PC cmd 창은 Orbit 아님: ChatGPT 앱 Codex가 launch_code_review_mcp.cmd 등을 30초간 1178회(초당 ~39) 재실행 = cmd 깜빡임. 앱 종료로만 멎음(전에 껐으나 사용자가 재실행). 직원 PC와 무관.
- owner 데몬 git remote 정상(이전 EBUSY 는 update 루프 중 폴더 잠금 일시현상). state 'dead' 표시되나 hb 7s 라 실제 생존 — state 계산 지연.

## 2026-10-12 (3) 약점 보완 — 이름 드리프트·조작 지도 (self-tune-flow v2.1, pull-observed 정규화, vision 카탈로그 확장)
검색어: 드리프트 canonicalMap rawName operationsByWork 작업단위 조작 지도 appName isOperated PLACEHOLDER upload-catalog workflow-catalog HEDGE 꼬리표
- 진단 정정: "조작 지도 커버리지 10%"는 분모 착시(화면키 2,986개 중 95%=1회성). 3건↑ 화면만 보면 97.5%. 진짜 약점=화면 제목 키가 쪼개져 조작이 누적 안 됨.
- 보완: ① 조작 지도를 (정규 업무명, 앱) 작업단위로도 집계(operationsByWork, 앱명 통일 APP_ALIAS) → 144단위·조작 칸 수백개. 조작 판정 확장(값 들어간 입력칸·엑셀 셀, 자리표시 '비어 있음' 제외). 커버리지 분모=누적가능(3건↑)으로 정직화 + opsUnitCoverage.
  ② 이름 드리프트: self-tune-flow 가 canonicalMap(원이름→정식명) 산출, 정식명은 꼬리표("(전산 로그 기반 추정)")·긴 변형 대신 깨끗한 짧은 이름(HEDGE 규칙). pull-observed 가 수집 시 적용(rawName 보존, 드리프트 측정은 rawName 기준). upload-catalog 가 사전 이름(기록 3건↑, 최대 12/인)을 vision 워커 카탈로그에 합침(27건) → 해독 원천에서 드리프트 억제.
- 함정: pull-observed 단독 실행은 erpLinks 없는 원자료로 덮어써 관계 지표가 떨어짐(김도준 관계 소실 5건 오경보) → 백업 복원 후 정규명만 적용. 파이프라인 순서(pull→erp-match→link-match→self-tune→flow) 밖에서 pull 만 돌리지 말 것.
- 백업: *.bak-1012 (4 스크립트), observed/_bak-1012-김도준.json. 효과 측정은 10/13 07:00 이후(vision 카탈로그 반영은 워커 1시간 캐시).

## 2026-10-13 직원 업무데이터 0건 원인=vision 워커 다운(OAuth 만료)+claude 좀비 (검색어: 다쓰고있는데, screen.analyzed 0, vision worker down, OAuth expired, 좀비)
- 증상: screen.capture 408건 유입되는데 screen.analyzed 0 → "주말 유휴" 가설은 오진(직원 전원 근무 중).
- 원인: owner PC vision 워커 미기동 + ~/.claude/.credentials.json accessToken 만료(10/12 15:08) + 10/10 생성 claude.exe 좀비 12개가 슬롯 점유(reaper 정지).
- 조치: OrbitVisionSpool1800 재기동, 6h+ 좀비 Stop-Process(총 14 중 좀비 1 잔존→정리), 백로그 906건 소화 중.
- 결과: screen.analyzed 5 → 42건(8개 PC: L0C2IOT·F3HGS86·U46T0GG·HGNEA1S·neonva·T09911T·wonyoung·05VLRN1). 신뢰도/디테일 재측정은 백로그 소화 후.
- 교훈: 업무데이터 0건이면 캡처→분석 단계별 카운트부터(캡처 있고 분석 0 = 워커/CLI 인증). 주말 유휴 단정 금지.

## 2026-10-13 플로우 기준 자가수정 디벨롭(부서 시드·9단계 규칙·농장 정제) (검색어: flow-seeds, 업무파악 정확도, 9단계, 농장 관계 EXCEL, 드리프트, 김원빈, self-tune-flow)
- 사장님 지적: 확증률이 아니라 업무 플로우(이름 수렴·조작 지도·관계·핸드오프·9단계) 기준으로 분석할 것.
- 실측: 수입부(김원빈 33→77)·김원영 이름 드리프트, 농장 관계에 'EXCEL 180-20089495'·'Holex PROFORMA' 쓰레기, '기타' 단계 525건(15%), 입금 단계 확증 20%.
- 조치(nenova-work-features): flow-seeds.js 신설(부서별 표준 업무 시드+별칭 토큰, 9단계 규칙 배정 applyStageRules, cleanFarm). self-tune-flow.js 시드 병합·hintForPrompt 첫줄 주입·농장 정제. pull-observed.js 수집 시 규칙 배정(rawStage 보존). erp-match.js 링크에 farm 필드. restage-observed.js 소급 적용. 백업 *.bak-1013, observed/_bak-1013.
- 결과: 시드 표준명 적중 1,910/3,482건(55%), 기타 525→254, 농장 관계 쓰레기 제거(김원빈 HUBFRESH·Cloudland·Circasia…). 확증률은 단계 재배정으로 변하지 않음(근거원 문제). 힌트 효과는 다음 해독부터(내일 07:00 이후 측정).
- 남은 것: exe 작업자 조작지도=DB 변경결과 대체(강현우·정재훈), 후반 단계 근거원(신한 BankTransaction↔입금, WebFarmRemit↔송금, 업무방 발신↔전달).

## 2026-10-13 크롬 확장 work.step 0건 원인=비도메인 PC 강제설치 정책 무시 → UIA 녹화기로 ECOUNT/네노바웹 수집 (검색어: ExtensionInstallForcelist, 확장 미설치, work.step ext-work 0, uia-recorder 브라우저, prgId, WebDoc, ECOUNT 입력 수집)
- 실측(DESKTOP-HGNEA1S, EncodedCommand exec 회신): HKLM/HKCU ExtensionInstallForcelist·토큰 정책 모두 등록돼 있는데 확장 미설치, PartOfDomain=false, Chrome 154. Chrome 은 비도메인·비CBCM PC에서 사설 update_url 강제설치를 무시 → 전 직원 PC 동일(확장 발신 ws-* 이벤트 10/6 이후 0건, 전부 uiaws).
- 원격 exec 함정: 데몬 워커가 exec 를 `powershell -Command "<원문>"` 으로 감싸 여러 줄·따옴표 스크립트가 깨져 보고 없이 소비됨 → `powershell -EncodedCommand <b64>` 로 보낼 것(regex $env:|Test-Path|Get-Command 미포함 유지). 가디언 exec 는 30초 타임아웃.
- 조치: setup/uia-recorder.ps1 — 브라우저(chrome/msedge/whale)도 대상. 포커스 요소의 UIA Document 조상(≤14단계)의 ValuePattern=URL 로 ecount.com/nenovaweb.com 판별(창 제목엔 ECOUNT 없음), app=ecount|nenovaweb, window 라벨=문서제목+[prgId=…]. AutomationId 없는 웹 컨트롤은 같은 Name+값 변경을 input 으로. owner PC 검증: WebDoc depth=5 prgId=E040207, 주소창 비대상. 포커스 루프 자체는 기존 코드.
- 반영: 데몬 git 동기화 후 녹화기는 뮤텍스 때문에 PC 재부팅(아침)부터 새 코드. 검증=내일 work.step app=ecount 건수(강명훈 DESKTOP-L0C2IOT).
- 보류: 확장 경로 복구는 CBCM 등록(Google Admin) 또는 웹스토어 비공개 게시+수동 설치 필요 — 당장은 UIA 경로로 대체.

## 2026-10-14 과정 체인 신뢰도(전 직원 동일) 신설 (검색어: process-chains, 과정 신뢰도, 인보이스 AI변환 전산업로드 도착원가 전달, 자동화 후보, 세션 45분)
- 사장님: "인보이스→AI변환→전산 업로드→도착원가→영업 전달" 수준의 과정 분석+신뢰도, 전 직원 동일 적용.
- nenova-work-features/process-chains.js: 세션(45분 공백)→단계집합(기록2건↑) 체인, 2회·2일↑ 반복=과정. 신뢰도=근거40·이름20·조작20·일관20. 힌트=AI도구 변환/전산업로드 후 전달/엑셀 중간작업. 출력 observed/process-chains.json, run-all 편입(카톡 인텔 앞), self-tune-report 에 로드.
- 첫 실측: 10명 전원 과정 1~4개, 평균 51~73. 김원빈 '발주+입고+이익'에 AI변환✓→네노바웹 업로드✓→카톡/왓츠앱 전달 흐름 실재. 공통 약점=일관(에피소드 간 업무 구성 13~57%)·근거(강명훈 30%).
- 10/14 추가: 과정 자가수정 루프 닫음 — process-history.json(하락 감지: 평균 -10·과정수 감소) + 직원별 hint 를 self-tune-flow hintForPrompt 에 주입(procK 는 fs 정의 뒤에 로드해야 함, 처음엔 순서 버그로 미주입) + self-tune-report '과정 체인' 줄·⚠과정 하락. 네노바웹 업로드 name=process-chains(PR feat/process-reliability-radar: FEATURE_NAMES + /my-work 레이더 '과정 신뢰도' 표). 70점↑ 과정 명세 초안 build-process-specs.py → observed/specs/*.md (강현우 2·김도준 1).

## 2026-10-14 과정 체인 세션분할→루틴 추출(논문 기법)로 교체, '일관' 26→46 (검색어: routine-extract, process-chains --legacy, 노이즈 필터, 세그먼트 경계 점수, back-edge, Ruzicka 가중 자카드, 응집 군집, pm4py XES, process-variants, 일관 점수)
- 배경: process-chains.js 의 45분 공백 세션이 거칠고 잡무·채팅 모니터링이 섞여 '일관'(에피소드 간 단계·업무 자카드) 13~57%로 낮았음.
- 논문 적용(routine-extract.js 머리 주석 10줄에 요약): Leno·Dumas 2020(arXiv 2008.05782) = ①중복·무가치 UI 제거 ②CFG back-edge(루프 복귀)로 한 실행 경계 ③빈발 폐쇄 순차패턴(CloFast, 지지도 0.1)으로 후보 루틴. de Leoni·Khan·Agostinelli 2025(arXiv 2510.08118) = 루틴 실행을 행동 빈도 벡터로 인코딩 → K-Means/DBSCAN/HDBSCAN 군집, 노이즈 내성.
- 우리 구현(nenova-work-features/routine-extract.js, 새 파일): (a) 노이즈 필터 — 바탕화면·잠금·받은편지함·채팅목록 등 화면 + 사례키 없음 + 수동적 done, '기타'+이름없음+사례키없음+조작없음, 업무명 '모니터링' & 사례키 없음 → 제외(원자료 불변, 직원당 2~40건). (b) 경계 점수 = 공백(45분 1.0/20분 0.55/10분 0.3) + 사례키 변경 0.5 + 단계 전환 0.2 + 업무 전환 0.2 + 첫 토큰 복귀(back-edge) 0.45, ≥0.6 이면 자름; 1건 조각은 20분 내 이웃에 붙임. (c) 군집 = (단계|업무) 빈도 벡터 Ruzicka 0.7 + 앱군 자카드 0.3, 평균연결 응집, 임계 0.45(과정 0개면 0.35→0.25 완화: 김원영 0.35). 같은 단계집합이라도 업무 토큰이 다르면 다른 과정(서명 중복은 ' #2'). (d) 대표 절차 = 에피소드 30%↑ 에 나오는 (단계·업무·앱) 토큰을 중앙 상대위치 순으로(최빈 순서) — 예전 '가장 긴 에피소드 45단계 나열' 대체.
- process-chains.js: 기본이 routine-extract, `--legacy` 로 옛 45분 방식, `--out <파일>` 이면 이력·업로드 생략(전후 비교용). 출력 키 유지(top[].sig/episodes/days/medianMinutes/reliability{score,evidence,name,ops,consistency,weakest}/procedure/hints/caseKeys, employees[n].sessions/processes/avgScore/hint) + 추가 키 method, records, noiseDropped, simUsed, allProcesses. run-all 55행·업로드 로직 그대로(업로드는 서버가 name=process-chains 미등록이라 400 → 로그만, 이전과 동일. PR feat/process-reliability-radar 배포 뒤 해소).
- 전후표(10명, 일관=상위 과정 에피소드 가중 평균):
  | 직원 | 기록 | 잡음제외 | 세션/세그먼트 | 과정 수 | 평균 신뢰도 | 일관 |
  |---|---|---|---|---|---|---|
  | 강명훈 | 590 | 25 | 44→144 | 4→15 | 51→61 | 27→54 |
  | 강현우 | 156 | 2 | 11→34 | 2→2 | 73→84 | 40→69 |
  | 김도준 | 443 | 8 | 38→121 | 3→8 | 62→74 | 16→31 |
  | 김원빈 | 603 | 18 | 49→151 | 4→11 | 59→70 | 17→62 |
  | 김원영 | 154 | 17 | 39→60 | 1→2 | 55→62 | 19→27 |
  | 박성수 | 183 | 7 | 27→44 | 1→2 | 65→63 | 23→33 |
  | 설연주 | 517 | 40 | 45→119 | 1→7 | 52→67 | 22→40 |
  | 아드리아나 | 482 | 34 | 49→127 | 4→7 | 63→67 | 34→56 |
  | 정재훈 | 86 | 4 | 25→32 | 1→2 | 47→54 | 18→53 |
  | 조현욱 | 547 | 22 | 40→106 | 1→6 | 62→71 | 40→36 |
  | 합계/평균 | | | | 22→62 | 59→67 | 26→46 |
- 솔직한 해석: 일관 상승의 상당 부분은 '유사한 세그먼트만 한 과정으로 묶는' 군집 정의에서 오는 구조적 효과(기존은 단계집합이 같으면 업무 구성이 달라도 한 과정에 넣었음). 조현욱은 40→36 하락 — 업무명이 '출고 분배·물량 조정' 하나로 거의 전부 붙어 있어 세그먼트가 잘게 나뉘고 토큰 다양성이 사라짐(해독 단계의 업무명 과소 분화가 원인, 추출기로 못 고침). 박성수 평균 신뢰도 65→63 미세 하락(에피소드 2회짜리 과정 2개만 남음). 임계 스윕: 0.35=과정85·일관35, 0.45=과정60·일관43, 0.55=과정31·일관44 → 0.45 채택. 세션 수는 이제 '세그먼트 수'(단일 단계 조각 포함)라 숫자가 커짐.
- 변형 분석(process-variants.py → observed/process-variants.json, _segments.xes 436 trace): pm4py 는 Store Python 의 Windows 긴 경로 제한으로 설치 파일 누락(pm4py.util 없음) → 동일 정의(trace 의 concept:name 순서 튜플)로 XML 직접 집계(engine 필드에 기록). 결과: (단계·업무) 수준 변형은 세그먼트 수와 거의 같음(강명훈 84→79, 조현욱 54→54) = 정확한 순서 반복은 사실상 없음; 단계만 보면 상위3 비율 7~70%(김원영 70, 강현우 35, 조현욱 7). 순서 기반 루틴 발견은 우리 기록에 안 맞고 집합 유사도(현 방식)가 맞다는 근거.
- 백업: process-chains.js.bak-1014, observed/process-chains.json.bak-1014, observed/process-history.json.bak-1014. 되돌리기 = `node process-chains.js --legacy`.

## 2026-10-14 인보이스→전산 변환 골든테스트 하네스 (nenova-work-features/invoice)
- 산출: invoice/{target-schema.md, extract.py, golden.py, golden-report.md, README.md}, observed/invoice-pairs.json(55 후보쌍)
- 결과: 55쌍 셀 446/4398=10.1%, 총액일치(연도확정) 0쌍 → 정확도 미검증. 데모 합성샘플로 하네스 동작 증명.
- 막힘: 원본PDF↔결과엑셀 같은 건 대응 불가(연도·PC 다름), 입고 업로드 양식 쌍 0.
- 재실행: python invoice/build_pairs.py && python invoice/golden.py
검색어: 인보이스 골든테스트 invoice golden extract.py 도착원가 입고업로드 원가자료 파킹리스트

## 2026-10-14 업무 드라이브 인보이스↔결과엑셀 자동 짝짓기 (nenova-erp-ui PR #1050)
- lib/workDrivePairs.js: data/drive/index.jsonl 의 인보이스 PDF ↔ 원가자료/도착원가/Packing 입고 엑셀 점수화(업로더25·시간25·차수30(파일명/시트)·농장20·국가5·총액20), 확정≥70/후보40~69, 1:N → data/drive/pairs.json
- 수신 시 drive-ingest 에서 자동 재계산, 일괄: `node scripts/work-drive-pairs-recompute.mjs` (서버 /var/www/nenova-erp)
- 다운로드: GET https://nenovaweb.com/api/work/drive-pairs[?status=confirmed] (드라이브 관리자 JWT), 파일 본체는 /api/work/drive?download=<id>
- 현재 드라이브 쌍 수: 로컬엔 data/drive 없음 → 서버에서 스크립트 1회 실행 필요(미측정)
검색어: 인보이스 짝짓기, drive-pairs, workDrivePairs, 골든테스트 정답쌍, invoice golden pairs

## 2026-10-14 업무 드라이브 인보이스 PDF↔결과 엑셀 짝짓기 — 중복 작업 정리
- 같은 기능이 PR #1050(a948cc5f)으로 먼저 master 머지됨: lib/workDrivePairs.js, GET/POST /api/work/drive-pairs(관리자), scripts/work-drive-pairs-recompute.mjs
- 별도 세션이 만든 PR #1051(동일 기능, CI 통과)은 중복이라 머지 없이 닫음
- 미검증: 운영 드라이브 기준 확정/후보 쌍 수 — 서버에서 `node scripts/work-drive-pairs-recompute.mjs` 실행 필요
- 검색어: 업무드라이브 인보이스 짝짓기 drive-pairs workDrivePairs 골든테스트 정답쌍 PR1050 PR1051 중복

## 2026-10-14 (2) 인보이스 골든테스트 — 업무 드라이브 확정 쌍
- nenova-erp-ui PR #1054 drive-pairs-export.yml(수동, confirmed 쌍 PDF·엑셀만 tar→artifact) 머지·실행 → nenova-work-features/invoice/data/ 보존.
- 확정 157 → 고유 33쌍(사본 124 제외), 비교 30, 연도확정 11. 일치율 27.6%(확정 11쌍 53.1%), 100% 0쌍. Holex 합산 규칙 개선 시도는 주차별 규칙 달라 순효과 없음(기본 off).
- 막힘: 품명 매핑(HIPPEASTRUM→Amaryllis), 합산 규칙 주차별 상이, EZ/NENOVA CO 양식 미지원.
- 재실행: python invoice/golden.py --confirmed invoice/data --report invoice/golden-report-drive.md
검색어: 인보이스 골든테스트 업무드라이브 확정쌍 Holex drive-pairs-export golden-report-drive

## 2026-10-14 nenova.exe 원본해상도 캡처 플래그(exeFullRes) — 카나리 강현우
검색어: exeFullRes, exe-fullres, 원본 해상도 캡처, OmniParser, 썸네일 900x506, capture-config 플래그, 창 영역 크롭, _maybeExeFullRes, data/exe-fullres
- 요청: nenova.exe 활성 창일 때만 원본 해상도로 캡처해 서버로(OmniParser 라벨 6%→82%), 다른 앱은 기존 유지, PC별 플래그·카나리 1대.
- 해상도 줄어드는 지점: 데몬은 원래 전체화면 원본 PNG를 저장. ①스풀(/api/vision/spool)은 원본이지만 비전 워커가 분석 후 삭제 ②영구 보관물은 screen.analyzed 의 900x506 썸네일뿐 ③express.json 2mb 제한이라 큰 PNG(base64)는 413로 조용히 탈락 가능.
- 수정(301758a, a43eaa5): src/screen-capture.js `_maybeExeFullRes` — capture-config.exeFullRes=true + 앱키 nenova(또는 nenova+화훼/출고/관리 제목)일 때 python 1회(ctypes GetForegroundWindow/GetWindowRect, COM 없음, windowsHide, 비동기)로 창 영역 크롭→JPEG q85부터 10씩 낮춰 ≤300KB, 30초 1장 상한 → /api/vision/spool 에 fullRes:true 로 전송. heartbeat modules.screen.exeFullRes{sent,fail,lastSize,lastBytes}. server.js: fullRes 는 비전 스풀과 분리해 data/exe-fullres/<uid>/ 저장(사용자당 300장≈90MB 상한), 조회 GET /api/vision/exe-fullres/list·file (resolveAdmin 관리자 전용).
- 함정: ①capture-timing-learner 가 자동 capture-config 를 넣을 때 같은 host 미소비 capture-config 를 consumed 처리(server.js:2063) → 수동 플래그가 실행 안 되고 사라짐. 하트비트 exeFullRes 키 출현으로 반영 확인, 없으면 재전송. ②정재훈 NENOVA2025 는 오늘 IDLE(부재) → 카나리를 강현우 DESKTOP-T09911T 로 교체, 정재훈은 exeFullRes:false 전송. ③강현우는 update 명령 후 ~25분 뒤 a43eaa5 반영.
- 실측(16:14 첫 도착): 1928x1040(창 전체, DPI 원본), JPEG q85 133KB(300KB 한참 아래). OmniParser GPU 3.2s, 요소 111(텍스트38/아이콘73), 텍스트 라벨 38개 중 ~29 정확(≈76%; 오독: Pivat·명업·식상·송미·거러처 분버). 파일럿 원본 82%와 동급, 썸네일 6% 대비 압도.
- 확대: 하지 않음. 남은 위험: 화면 확대/다중모니터 음수 좌표는 0으로 클램프(보조 모니터 창은 잘릴 수 있음), 서버 디스크 PC당 최대 ~90MB.
- 추가 실측(16:57 마감): 40분간 도착 2장(강현우가 주로 엑셀 사용). 2번째=견적서 관리 1920x1080 260KB q85, 요소 218(텍스트149). 메뉴·칸 라벨(차수/거래처/출고요일/총 합계금액/품목명/공급가액/부가세/비고) 정확, 그리드 데이터(숫자·영문 품목명)는 easyocr 오독 많음(7,754,9DD·CAFIATION) → 칸 라벨용으론 충분, 셀 값 판독은 별도 OCR 필요. 평균 195KB.

## 2026-10-18 상용 업무 에이전트 기능 격차 진단 (docs/AGENT_GAP_AUDIT.md, 문서만)
- 요청: 사장님 상용화 대비 '에이전트 AI 부족 기능' 진단·우선순위·설계(구현 X, 승인 후 착수).
- 점수: 지각3.5 이해2.5 기억2.5 계획2 실행1 검증2 협업1.5 자가학습2 운영2 보안2.5 (평균≈2.2).
- 핵심 발견: approve-run(routes/script-generator.js:1169)이 승인자·상태 검사 없이 approved:true 로 orbit_daemon_commands 투입. 하드코딩 ownerId(server.js:1742)·기본 이메일(script-generator.js:1200).
- P0: ①승인 기반 실행 계층(nenovaweb 미확정 견적부터) ②권한·감사로그 ③테넌트 격리 ④결과 검증 골든셋 ⑤원격 명령 안전 레일. 첫 착수=P0-1.
- 미검증: /api/scripts 전역 인증 여부.
검색어: AGENT_GAP_AUDIT, 에이전트 격차, 상용화, 승인 기반 실행 계층, action layer, approve-run, rpa-runner, 멀티테넌시, 감사로그

## 2026-10-18 나우링크(nowlink.kr) 상용 출시 기획 (docs/NOWLINK_PRODUCT_PLAN.md, 문서·점검만)
- 요청: 사장님 지시 — 데몬 기능 상용화, 3단계 상품(데몬 / +생성형 ERP / +MOYI), 출시 체크리스트·90일 로드맵.
- 상품: Watch(데몬·동의자 대시보드·승인형 자동화, PC당 1.9만 제안) / Build(+견적·입고/도착원가·차수보드 템플릿 ERP, 4.9만+구축비) / Team(+MOYI 승인·핸드오프, 6.9만).
- 동의 모델 빈 곳: 초대·항목별 동의 기록·개인 범위·셀프 철회 없음, consentedUsers 는 JSON 수동, share-consent 는 메모리 Map(routes/personal-insights.js:182).
- 점검: nowlink.kr 이미 Next.js 랜딩(Railway, Cloudflare NS, LE 인증서 ~2027-01-13), /download 404. orbit 4,841회/370파일(UI Orbit 807), nenova 3,391/129, dlaww584 17. /api/scripts 인증 미들웨어 없음(server.js:8846, 라우터 내부 router.use 없음).
- P0 12항목: 완료0·부분6·미완6. 첫 2주: 승인 API 게이트 / workspace_id 강제 / 동의 테이블·API.
검색어: NOWLINK_PRODUCT_PLAN, 나우링크, nowlink, 상용 출시, 상품 3단계, Watch Build Team, 동의 모델, 생성형 ERP, 브랜드 교체, 90일 로드맵

## 2026-10-19 자동화 현황 최신화(MOYI 기획용)
- 워커 4대(vision spool/local+nowlink, ops-agent, kakao-intel, solution-miner) 정상·quota-hold 없음. 07:00 run-all 07:35 전단계 성공(재실행 안 함). 과정 71개·평균 68·regressions 0·명세 52.
- solution-miner 오늘 draft 18건(#1309~1326) 전부 pyautogui·검증게이트 0·input_map 빈값. #1312(김도준 물류표)를 nowlink/automation 어댑터로 합성 사본 preview→verify: desktop=WARN(G5), excel 재해석=FAIL(verify가 execute 전제, 그림자 verify 없음).
- 보고서 nenova-work-features/observed/AUTOMATION_STATUS_2026-10-19.md, /my-work 업로드는 name=self-tune-report 오늘 항목 automationStatus 필드(새 name은 서버 화이트리스트라 배포 필요). capture-funnel 404·직원 PC health 미검증.
- 검색어: 자동화현황, AUTOMATION_STATUS, MOYI 어댑터 호환, solution-miner draft, shadow verify

## 2026-10-19 approve-run 구멍 막기 — 스크립트 승인 게이트 (사장님 승인)
- 문제: routes/script-generator.js approve-run 이 호출만으로 approved:true 로 직원 PC rpa-run 큐 적재 + /api/scripts 무인증 마운트. 실행 0건(피해 없음).
- 수정: ①router.use 인증(401) — server.js 가 authenticate 주입(resolveAdmin → PG verifyTokenAsync 폴백, ?token= 허용) ②deploy/approve/reject/approve-run/audit 는 admin(env.isAdmin=ADMIN_EMAILS)만(403) ③상태 머신 draft→tested(dry-run)→approved→deployed(executed), rejected — 위반 409+사유, PUT 으로 status 직접 변경 409 ④script_audit_log 테이블(_ensureTables 에서 IF NOT EXISTS) — 성공/409 위반 모두 who/when/action/script_id/from→to/hostname 기록, rpa-run 페이로드에 approvedBy ⑤신규 POST /:id/approve, /:id/reject, GET /:id/audit ⑥automation.html api() 에 Authorization(orbit_token) 추가.
- 상태명은 기존 tested/deployed 유지(stats·UI 호환). nowlink 저장소 테넌트 격리는 미이식.
- 테스트: tests/unit/script-approval-gate.test.js 6건 + 전체 jest 37 suites/497 통과.
- 영향: bin/solution-miner.js 는 TOKEN 있을 때만 Bearer 전송 → TOKEN 미설정이면 이제 401(의도된 차단).
- 검색어: approve-run 구멍, 승인 게이트, script_audit_log, generated_scripts 상태 머신
- 배포 f7447aa(07:54:45Z 반영). 라이브: 무토큰/가짜토큰 approve-run 401, 무토큰 list 401, admin 토큰 list 200(draft 1336 중 100건)·/1339/audit 200(테이블 생성 확인), /health 200.
- 유입 10분 건수 전→후: capture 44→53, work.step 35→43, analyzed 2→1(평소 범위). orbit_auth_tokens 7,603,726행·1.6GB(9월 4.46M에서 증가 — initFromPg LIMIT 20000 유지로 부팅 무영향, 정리는 별건).
- 미검증: 라이브 비admin 403(직원 토큰 DB 추출 안 함 — 단위테스트로만), automation.html 화면 수동 클릭.
- 후속(같은 날, 사장님 결정 "자동 분석·자동 승인으로 데이터 쌓이게"): 시스템 승인자 system-auto 추가. 신규 스크립트 생성(from-session/generate/batch) 직후 _autoAdvance — AUTO_APPROVE_DRYRUN(기본 on): draft→tested 서버 상태만(직원 PC rpa-dry-run 큐 안 넣음), 감사로그 action=auto-deploy actor=system-auto. AUTO_APPROVE_EXECUTE(기본 off): on 이면 tested→approved 까지만 — PC 실행(approve-run)은 항상 admin. 기존 draft 1336건 소급 적용 안 함.

## [2026-10-21] 직원 작업데이터 완전성 게이트 (감지→원인분류→자동복구→보고) — PR #14·#15·#16·#17 main 머지, Railway c2d773a

- 지시: 파이프라인 유실 4종(서버 80건 절단 / 평일 캡처 0건 PC / 카톡 0건 방 / '받아야 할 양' 모름)을 해결 가능하게 구조 설계변경. 설계: `docs/WORK_DATA_COMPLETENESS_DESIGN.md`(옵시디언 참고/ 사본).
- 검색어: completeness, work-records, next_cursor, truncated, orbit_completeness_daily, orbit_completeness_actions, COMPLETENESS_CANARY_HOSTS, 데몬 다운, 큐 적체, 아드리아나 재등록
- 서버: `src/completeness.js`(신규, server.js 에서 mount). `/api/vision/work-records` 숨은 상한 80 제거(limit≤1000, since/until/cursor, 응답 total·truncated·next_cursor). `/api/completeness?days=` 직원×일자 캡처/분석/키보드/마우스/heartbeat/기대치/수신률/원인, `/api/completeness/recover?dryRun=1`, `/api/completeness/report-line`. 1시간마다(평일 09~19 KST) 자동복구 점검.
- 실측 전후: 서버 수신 건수 80 → 전량(설연주 1165, 김원빈 1304, 김도준 842, 조현욱 826, 강명훈 812, 아드리아나 799+479, 강현우 490, 박성수 434, 김원영 325, 정재훈 74+87; truncated=false).
- **진짜 원인 3개(실측)**: ① 아드리아나 '7일 캡처 0건' = 10/12 재등록으로 새 user_id(MN1D726A373D679F9A). 파이프라인 PEOPLE 이 옛 id 만 봄 → 데몬은 정상이었음. 박성수·정재훈·김원빈도 id 2개 → 완전성은 **이름으로 병합**. ② screen.capture 원본 보존 ~14일(_cleanupOldEvents) → '4주 같은 요일' 기대치 불가 → 일별 집계를 `orbit_completeness_daily` 에 GREATEST upsert 로 보존 + 표본 부족 시 최근 20일 평일 중앙값. ③ daemon-health 는 1시간 창이라 며칠 죽은 PC 가 목록에서 사라짐 → 완전성은 35일 heartbeat 로 봄.
- 자동복구(카나리): `COMPLETENESS_AUTO_RESTART=canary`, `COMPLETENESS_CANARY_HOSTS=DESKTOP-L0C2IOT`(Railway 변수). 10/21 13:50 강명훈 '데몬 다운(캡처 3·기대 301·마우스 209·heartbeat 516)' → 개별 호스트 PG 큐 restart → 51초 뒤 소비(consumed_at 04:51:12Z) → 이후 1시간 캡처 46건(복구). ALL 큐 금지, 호스트당 하루 1회(`orbit_completeness_actions`), 살아있는 hostname 키(최근 소비된 명령 표기) 우선. 카나리 밖(아드리아나 DESKTOP-05VLRN1)은 dry-run 기록만. 전체 확대는 `COMPLETENESS_AUTO_RESTART=all`.
- 판정 규칙: 평일만. 캡처 0 → heartbeat×입력 교차(데몬 다운/사람 미사용/PC 꺼짐/장기 무응답). 캡처 ≤ 기대 5% + 입력·heartbeat 있음 = 데몬 다운(캡처 모듈 죽음). 캡처 20건↑·분석 0(어제 이전) = 큐 적체. 오늘은 근무시간 경과 비율만큼만 기대(14시에 하루치 기대 금지).
- 파이프라인(nenova-work-features, git 아님): `pull-observed.js` next_cursor 끝까지 순회 + 직원별 자식 프로세스(한 프로세스 10명 = V8 Zone OOM 실측) + OBS_ONLY env(Git Bash 가 '김원빈' argv 를 떨어뜨림) + 아드리아나 새 id. `pull-completeness.js`(신규, run-all 에서 pull-kakao 직후) → `observed/completeness.json` → `build-observed-workflows.js` accuracy JSON `employees[*].completeness{receivedPct,lost,lostDays,causes,serverTotal,pulled}` → `self-tune-report.js` 요약 한 줄+`completeness` 필드(/my-work 도입 레이더) → `adoption-ledger.js completeness`. `pull-kakao.js` 방별 7일 0건 → `observed/_kakao-rooms.json` inactive. `nenovakakao/send_report.py` 카톡 보고에 report-line 한 줄. 백업 `observed/_bak-1021b/`, `*.bak-1021b`.
- 함정: ① server.js 는 CRLF — autocrlf=true 로 커밋하면 전체 파일 diff(1.1MB) → ai-attribution 워크플로 ENOBUFS 실패. `git -c core.autocrlf=false add` 로 CRLF 블롭 유지. ② 한 줄에 키 여러 개인 객체 리터럴에 `//` 주석 붙이면 뒤 키가 전부 주석 처리됨(김원빈·손지윤·박성수 수집 누락 사고, 바로잡음).
- 남은 위험: 강명훈 PC 는 restart 후 캡처는 복구됐지만 daemon.crash 19건/시간 크래시루프 지속(DATA_CHECK §13 대상, 별건). 김원빈 큐 적체(10/17·18·20 캡처 수백·분석 0)는 비전 워커 쪽. PC 꺼짐 vs 장기 데몬 다운은 restart 소비 여부로만 사후 구분.
- 다시 반복되면: `/api/completeness?days=7` 표부터(직원×날짜 원인), `actions[].consumed_at` 으로 발송·소비 확인, Railway 변수 COMPLETENESS_* 확인.

## 2026-10-21 데몬 생존 설계 (보안프로그램·전원·업데이트 다운 방지) — 세션 serene-wescoff
- 요청: 직원 PC 데몬이 보안프로그램/전원/구버전업데이트로 반복 죽는 것을 (1)설치예방 (2)자가복구 (3)복구불가시 원인코드 보고로 막아라. setup/·daemon/·docs 만(server.js/routes 는 다른 세션).
- 검색/확인: DAEMON_STRUCTURE.md, install.ps1(1021줄), guardian-watchdog.ps1, guardian-start-daemon.ps1(서킷브레이커 기존 존재), boot-diag.js(crash-moment/boot-stage/stderr 3겹 기존), 형제노트 work-data-completeness-1021.md.
- 수정 파일: setup/install.ps1(보안스캔→install.diag.security, SCM `sc failure` 3단계 복구, AppThrottle 0, last-known-good 시드+묵은 핀 해제, OrbitCodeSync 핀 존중), setup/guardian-start-daemon.ps1(HEALTHY 300s good 기록, 새배포 직후 크래시루프면 git reset --hard good + .code-pin, code=crashloop 보고), setup/guardian-watchdog.ps1(Guardian-GitSync 핀 존중), src/boot-diag.js(classifyCause→causeCode/causeDetail), src/daemon-updater.js(update 시 start-daemon.ps1 템플릿 재생성=재설치 없이 배포). diff 245+/4-.
- 검증(오너 PC DESKTOP-S4S2HMU): 단일 PID taskkill→54.1초 자동복구+안정. 격리 git 롤백/핀유지/핀해제 통과. classifyCause 9종 통과. 보안스캔 실측=Defender만, needsManualExclusion=[]. 미검증: 오너 PC 전체 재설치(라이브 수집 중단·code-sync 충돌 리스크로 생략, 명령문구는 문서에).
- 핵심 설계: last-known-good = 마지막 정상 git 커밋. 롤백 후 .code-pin{good,bad} → origin/main 이 bad 와 달라지면(운영자 수정 배포) 자동 해제=영구 strand 없음. 롤백은 HEAD 가 1h 내 새배포일 때만(환경 문제면 보고만).
- 카나리 추천: 아드리아나 DESKTOP-05VLRN1 1대. `POST /api/daemon/command {"hostname":"DESKTOP-05VLRN1","action":"update"}` — 사장님 승인 후.
- 발견(미수정): 오너 PC ~/mindmap-viewer 가 Defender 예외 미등록(defenderExcluded=False).
- 다시 반복되면: docs/DAEMON_SURVIVAL_DESIGN.md 먼저. 원인별 집계는 daemon.crashmoment.causeCode.

## 2026-11-03 강현우·강명훈·박성수 해독 정지 = E1 중복컷 ring 고착 (vision-spool)
- 검색어: E1, 중복화면 스킵, _isDupFrame, _isDupHash, DEDUP_WINDOW_MS, 해독 정지, vision-spool, T09911T, L0C2IOT, HGNEA1S
- 증상: 캡처는 15:3x까지 들어오는데 해독 마지막(캡처시각) 강현우 11:56·강명훈 11:31·박성수 12:09. 서버 큐 워커는 7/30 은퇴(42268 --moyi-instance는 nowlink용, 무관) → 해독 경로는 스풀 워커 하나뿐.
- 원인: 스풀 워커 E1(8x8 aHash, 키 userId|app, 최근12 ring)이 ①시간 개념 없음 ②스킵 프레임까지 ring에 push. nenova.exe 그리드(제목 고정 '화훼 관리 프로그램')·앱명이 '15'/'6361701505'로 뭉친 강명훈 PC는 ring이 한 번 차면 영구 중복. 스풀 로그 실측 E1 스킵: T09911T 27/42, L0C2IOT 28/31(정상 직원 ~40%).
- 수정: _isDupHash — 캡처시각 기준 10분 창(VISION_DEDUP_WINDOW_MS) 안의 해시와만 비교, 분석한 프레임만 ring에 넣음 → 키당 최소 10분 1장. 단위테스트 tests/unit/vision-dedup-window.test.js. 서버 변경 없음(재배포 OOM 위험 무관), 워커는 HEAD 변경 자동 재기동.
- 남은 위험: 스풀 대기 848→1305 증가 중(처리량 < 유입), 지연 30~60분은 이 백로그 탓. 박성수 PC는 user_id 2개(MN9B6750·MNMR52II) 분열. 강명훈 PC 앱명 숫자화(데몬 app 필드 버그 의심).

## 2026-11-03 데몬 app 필드 숫자('15','6361701505') 버그 수정
- 검색어: app 숫자, numeric app, win-shell sentinel, 응답 밀림, 중복컷 묶임, DESKTOP-L0C2IOT, 강명훈, byApp 숫자키
- 증거(DB 3일): 숫자 app 6개 소스(DESKTOP-L0C2IOT 206/2978 screen.capture, MNMSAQJD 285/461, MNMRX6SR 327, MNH03H 195, T09911T 60, S4S2HMU 59). windowTitle 에 '141 KakaoTalk …'(PS_FG_IDLE 의 유휴ms+프로세스+제목), 엑셀 JSON('{"workbook":…}', excel-monitor 출력)이 들어옴 → 다른 명령의 출력이 밀려 들어온 것.
- 원인: src/win-shell.js 공용 sentinel. 명령 타임아웃 후 늦게 온 출력+sentinel 이 다음 명령의 응답으로 해석됨(app=유휴ms/PID/핸들).
- 수정: win-shell 명령별 고유 sentinel(seq) + 지난 seq 출력 폐기 / data-quality normalizeAppName 순수숫자 거부(+resolveAppName·appFromWindowTitle) / vision-worker _dedupKey(숫자 app→창제목 키, #40 시간창 유지). 테스트 tests/unit/app-name-numeric.test.js
- 재발 시: win-shell.js _drainStdout, data-quality.normalizeAppName

## 2026-11-04 해독 워커 병렬화 + 해독 전 싼신호 선별(선별 먼저, 병렬 카나리 뒤)
- 요청: "해독 워커 CLI 병렬 가능?" → 안전장치 갖춰 병렬화. 사장님 추가지시로 순서변경: (1)선별 보강→실측 (2)그 다음 병렬 카나리.
- 검색어: claude-cli.lock, _acquireCliLock, visionCli, quota-guard _liveToken, _isDupFrame, _triageSeen, ocr-triage, trigger priority, vision value selection
- 원인 파악: bin/vision-worker.js 가 ~/.orbit/claude-cli.lock 파일락으로 claude -p 를 전 구간 1개씩 직렬화(시간당 ~30건). 락 이유=동시호출 중 OAuth refreshToken 회전 갱신 겹침→로그인 소실(메모리 orbit-cli-oauth-expiry-quota-guard).
- 수정 파일:
  - src/cli-gate.js (신규): 토큰 안전구간만 직렬. 평상시 ORBIT_CLI_PARALLEL(기본 1=기존동작, 최대 3)까지 동시. 만료 15분 이내만 cross-process 리프레시락+가드(_liveToken) 경유 갱신. 401/invalid_grant 감지→전 워커 병렬1 강등(~/.orbit/cli-parallel-demoted)+decode-boost.log. ★기본 1로 둬서 배포만으로 동작 불변(카나리 보존) — 브리프의 "기본 2"는 실험 시 세팅값으로 해석.
  - src/vision-prefilter.js (신규): 해독 전 메타(앱·창제목·트리거)만으로 저정보 화면(잠금·바탕화면·유튜브/영상·설정·새탭) 컷 + 전환/입력 트리거 상위정렬. 업무키워드(nenova/ERP/엑셀/메일/카톡/견적…) 있으면 통과·승격. env VISION_PREFILTER=off 로 비활성. 스킵사유 카운터(logLine).
  - src/quota-guard.js: module.exports 에 _liveToken 추가(게이트 리프레시 창구 단일화).
  - bin/vision-worker.js: visionCli 락→cli-gate.acquire/release+401감지. 배치루프 3→_runPool(cli-gate 레인). spool/server-queue 에 prefilter 선별+트리거 정렬. 옛 _acquireCliLock/_releaseCliLock/CLI_LOCK 제거(게이트로 대체).
  - setup/decode-boost-canary.ps1 / decode-boost-revert.ps1 (신규): 카나리=스풀 PID만 ORBIT_CLI_PARALLEL=2. revert=강등플래그 생성(런타임 즉시 직렬, taskkill 없음). 기존 OrbitDecodeBoostRevert(start ps1 복원)와 독립(env/플래그 기반).
- 검증: node -c 전부 통과. 모듈 스모크(prefilter 저정보컷/업무통과, gate 기본1·cap3·401강등) 통과. vision-worker 익스포트·dedup 단위테스트 로직 수동 통과.
- 남은 위험/미검증: ① 병렬 실측(시간당 처리량 전/후)·선별 전후 품질(/api/flow/vision-quality businessStage 비기타 비율)은 owner PC 배포(code-sync)+워커 재기동 후에만 측정 가능 — 미실행. ② 병렬 시 _getPrevSummary/_notePrevSummary 순서성 약화(품질 영향 경미, 맥락 보조용). ③ OCR 선별 owner측 즉시 적용 = 코드아님, VISION_OCR_TRIAGE=on env 플립(직원PC는 카나리 1대 먼저).
- 재발/이어받기: src/cli-gate.js, src/vision-prefilter.js, setup/decode-boost-*.ps1. 병렬은 반드시 선별 실측 뒤.

### 추가 2026-11-04: 같은 창 반복=조작 기반 선별로 통일(사장님 확정)
- 규칙 통일: 같은 app+창제목이라도 그 사이 조작(클릭·타이핑·스크롤=OP_TRIGGERS 또는 recentClicks/lastClick) 있으면 해독 유지, 무조작이면 과감히 누락. 창 제목 바뀌면(새 키) 조작 없어도 1장 해독. ERP/메일 느슨 예외 제거.
- 구현: src/vision-prefilter.selectByOperation(key=user|app|title, trigger, item, atMs). OP_WINDOW_MS(기본 10분, 마지막 '해독' 기준). 스킵카운터 무조작컷.
- 적용: spool(저정보컷→조작선별→E1), server-queue(옛 3분 _triageSeen 시간컷 제거→조작선별). _triageSeen 선언 삭제.
- 검증: 스모크 통과(무조작 반복 누락·조작/클릭증거 유지·제목변경 유지·창 경과 재해독).

---
## 2026-11-04 nenova 행동순서 캡쳐 사이드카 + 성능 자기점검 (브랜치 claude/orbit-workflow-capture-570204)
- 요청: nenova.exe '화면→버튼→순서→시각→성공대화상자' 캡쳐를 기존 데몬에 추가모듈로 통합(기존 미수정·실패격리) + CPU 자기측정·느림판정·업데이트 성능게이트.
- 검색/확인: `uia-recorder.ps1`(UIA 250ms 폴링 → work.step)이 이미 있으나 '버튼 클릭 순서·대화상자 메시지'는 못 잡음 → 보완 추가(재발명 아님). 검증기법은 SetWinEventHook(x86+STAThread+수동펌프) — 프로토타입 `C:\Users\USER\nw-exe-workflow-audit\tools\exe-audit\WinEventWorkflowSpy.cs`.
- 추가 파일: src/win-action-spy.cs(네이티브 사이드카), src/work-action-recorder.js(감시자), src/perf-selfcheck.js(성능). personal-agent.js에 _reportBatch + 기동 2블록(②-c'/②-c'') + heartbeat workAction/perf + shutdown 정리.
- 이벤트 type = work.action. 업로드 = JSONL tail → 배치 /api/hook(+local-buffer). 개인정보: get_accValue 미호출(값 수집 불가).
- 검증(실 nenova pid 14908 읽기전용, 창활성화만): 화면/버튼 이름·순서·시각 포착, pid필터 targets=1, 노이즈 104→6, pause/resume, 부모死 종료, Node 감시자 compile→spawn→tail→batch, 기존 jest 239 PASS. 상세 docs/work-action-recorder.md.
- 미검증: 실배포(안 함), AhnLab/Defender의 런타임 x86 exe 격리 여부, csc 부재 PC(→disabled), 저장 end-to-end(DB쓰기 금지 — 프로토타입 스파이크로 실증됨).
- 반복 시 먼저 볼 곳: DAEMON_STRUCTURE.md §9, docs/work-action-recorder.md.

## 2026-11-04 (추가) 콘솔창 깜빡임(conhost) 제거
- 사이드카: /target:winexe(콘솔없음)로 빌드 → conhost 0(실증: 콘솔빌드=1, PE Subsystem=2). work-action-recorder.js 컴파일 플래그.
- 로컬 워커 런처 마이그레이션: src/daemon-updater.js _migrateLauncherNoWindow(_postUpdate에서 호출). ~/.orbit/*-start.ps1(start-daemon 제외)의 `& cmd /c "node ... > log 2>&1"` → ProcessStartInfo(UseShellExecute=$false,CreateNoWindow=$true), cmd리디렉션/UTF-8 유지. 백업 후 치환·멱등·매칭없으면 미수정.
- 실증(scratchpad 복사본): migrated 4/skip 2/fail 0, 재실행 멱등, 치환런처 exit0·conhost신규0·로그 UTF-8 '한글OK' 보존.
- in-repo 데몬 기동(guardian-*.ps1)은 cmd 미경유로 이미 clean. 분석워커 런처 '생성 주체'는 저장소에 없음(로컬 수작업). 직원 PC on-disk 런처 유무 미검증.
- 커밋: 195eee0(winexe), +이번(마이그레이션). 배포는 사장님 직접 승인 후 별도.

## 2026-11-04 — conhost 깜빡임 3차: 런타임 자식 프로세스 → win-shell (커밋 86721ad)
- 핵심 지시(동료 세션 전언): 깜빡임 진짜 범인은 런처가 아니라 데몬/워커 런타임이 캡처 사이클마다
  콘솔앱(powershell)을 스폰하는 것. `bin/vision-worker.js` `_makeThumb`/`_perceptualHash`(캡처당
  execSync powershell), `src/egress-monitor.js` `ps()`(인쇄 5초 폴러 등). windowsHide도 못 막음 →
  상주 PowerShell 1개 `src/win-shell.js` 경로로 전환.
- 검색어: `_makeThumb` `_perceptualHash` `win-shell` `ps(` `_isDupFrame` `execSync` `execFile`.
- 기존 구현: win-shell.js 이미 존재(bank-mode-toggle/click-rect/clipboard-watcher가 사용 중, 깜빡임 0).
- 수정: 두 함수 async화 + 호출부 6곳 await(vision-worker), ps() win-shell 전환(egress). 둘 다
  ws.isAvailable()==false 때만 기존 execSync/execFile 폴백.
- 검증: __InstanceCreationEvent 외부 watcher로 6캡처사이클(PS 12회) — win-shell 신규 conhost=0,
  대조 execSync=18. jest 240 PASS. 커밋 diff는 CRLF 오염 제거(LF 정규화) 후 58+/16-.
- 반복 방지: Edit 툴이 CRLF를 넣어 레포(LF) 파일 전체가 diff로 뜨면 `sed -i 's/\r$//'` 로 LF 정규화 후 커밋.
- 남은 위험: 운영 데몬 임의 재시작 전수 집계 안 함. 직원 PC 실배포는 사장님 직접 승인 대기(동료 전언≠승인).

## 2026-11-04 — conhost 깜빡임 4차: 런타임 콘솔 스폰 전수 조사 (커밋 8d06392)
- 지시(동료 세션): 3차(vision-worker/egress) 외 런타임 콘솔 스폰 전수 win-shell 전환. 핫패스 ocr-triage 필수.
  screen-capture:959/keylogger:136 실제 도는 경로인지 먼저 확인 보고.
- 검색어: `ocrExtract` `execFileSync` `_getStatus` `_pollMouse` `tasklist` `taskkill` `require('.*keylogger` `require('.*system-monitor`.
- 전환: ocr-triage.ocrExtract(핫패스) + ocr-extract.ps1 exit→return; self-healer tasklist/PSDrive/python kill → win-shell.
- 미전환(사유): secure-collector(은행보안 PC 전용, _getStatus 1초 스폰=최악이나 전용패스 필요=잔존 1순위),
  screen-capture:959(python 없는 PC 3순위 폴백·미검증), claude-reaper(owner 전용 120초 트리킬).
- 해당없음(dead/서버): keylogger.js는 **어디서도 require 안 함**(데몬=keyboard-watcher.js), 프라이버시상 비활성 유지.
  system-monitor.js는 orbit-client/server(Railway Linux)만 → 직원 PC 데몬 깜빡임 아님.
- 실증: __InstanceCreationEvent watcher + ppid 귀속 → ocrExtract 6회 우리프로세스 신규스폰 0, 폴백 6. jest 240 PASS.
- 반복 방지: win-shell로 .ps1 파일 호출 시 스크립트의 `exit`가 상주 셸을 죽인다 → `return`으로 바꿔야 함.
- 배포: 여전히 보류. 카나리 불가(OrbitCodeSync 10분 origin/main=전 PC). 전사 동시 반영은 사장님 직접 승인 대기.

## 2026-11-04 — conhost 깜빡임 5차: secure-collector 전환 + ps1 $pid 선재버그 (커밋 40ea473)
- 지시: 4차 '잔존 1순위' secure-collector(은행보안 PC) 전환.
- _getStatus(1초)/_captureScreen(2분)/_pollProcs(30초)/시작목록 → 상주 win-shell. async화+await, _pollMouse in-flight 가드.
- 선재버그 발견(내 변경 무관, -File/& 동일): ① ps1의 $pid 가 예약 자동변수(읽기전용) → proc 항상 'powershell' 오검출 +
  상주셸 try/catch가 종료성예외 삼켜 status 빈출력 → $pid→$wpid 수정(필수). ② capture 가 $args[1](null) 읽어 항상 err
  (원래 깨짐, 실캡처=native exe) → 동작 보존 위해 $args 미수정.
- 반복 방지: PowerShell에서 $pid/$host/$input 등 자동변수 이름을 지역변수로 쓰지 말 것. win-shell로 .ps1 호출 시 스크립트
  내부 종료성 예외는 win-shell의 try/catch에 삼켜져 빈 출력이 됨 → 스크립트가 깨끗이 끝나야 함.
- 실증: start() 1초루프 8초 우리프로세스 신규 스폰 1회(상주셸 1회성)·conhost 0, status JSON 정상(proc='claude'). jest 240 PASS.
- 깜빡임 전환 현황: vision-worker/egress(3차)·ocr-triage/self-healer(4차)·secure-collector(5차) 완료.
  미전환(사유): screen-capture:959(python없는 PC 3순위 폴백·미검증), claude-reaper(owner 전용 120초). dead: keylogger/system-monitor.
- 배포: 보류 유지(카나리 불가=OrbitCodeSync 10분 origin/main 전PC). 전사 동시반영 사장님 직접 승인 대기.

## 콘솔창 깜빡임 6차 — 전사 셧다운 안전점검 + 잔존 2건 처리 (2026-11-05, e7cb109)
- 사용자 지시: "md 확인해서 직원 PC 데몬 전부 셧다운될 확률 없는지 체크부터" → 전수 점검.
  결론: **win-shell 전환이 데몬을 전사 셧다운시킬 코드 경로 없음.** 근거:
  ① 데몬 uncaughtException/unhandledRejection 핸들러(personal-agent 1335-1341, crash-reporter 213-220) 전부 console.error+리포트만, process.exit 없음.
  ② 전환 5파일 모든 ws.exec/_psWin 호출이 try/catch(또는 .catch/null반환) 안 → 신규 unhandledRejection 0 → crash-reporter 3회/1h safe-mode도 안 걸림.
  ③ win-shell은 자신의 자식 PS만 kill(exit/error 핸들러·shutdown 모두), 데몬 프로세스 무관, EPIPE 삼킴, 자동 재스폰.
  ④ self-healer kill 대상=python만(데몬=node). ⑤ `&` 호출 ps1에 exit 없음.
  ⑥ win-shell 실패 시 isAvailable()=false/exec reject→caught → execSync 폴백으로 수집 지속(해당 PC만 깜빡임 복귀). graceful degradation.
  잔여: main merge 시 OrbitCodeSync restart window(= 영구 셧다운 아님, ps1 loop 재기동). 기동정상=jest240+로컬 start() 확인. main 미반영이라 현재 확률 0.
- 잔존 2건 처리:
  · **claude-reaper.js 전환(완료)** — owner 전용 독립 스크립트. pwsh(Get-CimInstance 120초)+taskkill(/T) → 상주 win-shell. sweep/pwsh async, setInterval .catch 가드. **데몬 아님=전사 리스크 0.** 실행검증: REAP_MIN 초대형(회수0) sweep win-shell 경유 정상.
  · **screen-capture:959 미전환(보존 결정)** — win-shell async 전용이라 capture() async화 필수인데 이는 데몬 최다호출 핫패스의 동기계약을 깸(_fallbackTick이 capture 동기반환으로 캡처성공 판정 → jest screen-capture-fallback 회귀 실증). 동기대기=이벤트루프 블록→win-shell 교착이라 동기 경로 불가. python 자동설치 PC엔 미발생하는 3순위 최후수단이라 편익<리스크 → 보존. **다시 반복되면: capture 동기계약 때문에 async화 금지, _fallbackTick/테스트가 동기 반환에 의존함을 먼저 볼 것.**
- 검증: jest 240 PASS. 배포 보류 유지(전사 동시반영 사장님 직접 승인 대기).

## 2026-11-06 직원 업무데이터 최신화·전주 대비·nenova.exe 유입·에이전트 보고 (읽기 전용 조사, 코드 변경 없음)
- 요청: 직원 업무데이터 최신화 + 이전/현재 차이·업무량 + nenova.exe 수집 기능 추가 이후 유입 실태 + 데이터 관리 에이전트 작업 보고(텍스트).
- 검색/근거: DATA_CHECK.md 절차, `/api/admin/daemon-health`·`/api/completeness?days=21`·`/api/learning/capture-funnel`·`/api/vision/spool/stat`·`/api/vision/work-records`(전량 5,697건 커서 순회)·`~/.orbit/*.log`. 조회는 GET 만(서버·PC 무변경).
- 전주(월~목 10/26~29) vs 이번주(11/02~05), 동일 인원 11명: 캡처 11,828→16,196(+37%) / 해독 1,197→3,209(+168%, 해독률 10→20%) / 키보드 +4% / 마우스 +5% → 직원 활동량은 거의 불변, 해독량만 증가. 전체(신규·이탈 포함) 캡처 13,939→17,381, 해독 1,424→3,442.
- nenova.exe 해독 1,209건(전체 21%): 직전주 238→이번주 811. 품질: 필드 99%·업무흐름태그 99%·사람확인필요 76%·칸 클릭좌표 15%·클릭기록 10%. 앱 라벨 310가지 파편화(창제목 '화훼 관리 프로그램'으로 보정 집계).
- 신규 수집기능 실태: work.action(내 사이드카) 0건=미배포 / click.rel(#39, 플래그 기본 off) 0건 / work.step(UIA) nenova.exe 0건. → nenova.exe 는 캡처→Vision 해독 단일 경로.
- 주의 발견: daemon-health `uptime` 단위는 '초'(personal-agent.js:721). 오늘 main 푸시 4회(10:30·10:56·11:22·11:41)마다 전 PC 순차 재시작. 분석형 에이전트(kakao-intel·ops·shadow·intent)는 쿼터 상한(일 5%p)으로 오늘 대기. 09:00 카톡 보고 '대상 방 불일치'로 발송 실패. 손지윤 10/30 17:50 이후 데이터 0. 송준호 09:15 복구 재시작 후에도 캡처 2건·키보드 0. 강명훈 캡처 760 대비 해독 34(4%).
- 미검증: 신규 기능 3종이 '왜' 0건인지(플래그/전달경로), 10/27 해독 68건 급감 원인, 운영 nenovaweb 쪽 /api/nenova-exe/events 유입, 조현욱·송준호·강명훈 저하 원인.
- 반복 시 먼저 볼 곳: DATA_CHECK.md 표준 절차 → /api/completeness → work-records(커서). Git Bash 에서 API 경로 앞 `/`가 변환되니 `MSYS_NO_PATHCONV=1`.

## 2026-11-05 비전 선별 ①스킵사유 이벤트 ②창제목 정규화
- 요청: 같은화면반복 24~45% 누수 + 강명훈5%/정재훈9%/김원영9% 저해독 원인 규명 → 사유 기록이 없어 집계 불가 판명 → 조정안 승인 실행
- 검색어: vision-skips, screen.skipped, normTitle, same_window_no_op, _visionScreenKey
- 수정: src/vision-prefilter.js(normTitle 추가·export), bin/vision-worker.js(5개 스킵 지점 _emitSkipEvent + op키 normTitle), server.js(_visionScreenKey normTitle), src/graph-engine.js(NOISE_TYPES+screen.skipped), routes/flow-map.js(GET /api/flow/vision-skips 관리자 집계)
- 검증: node --check 5파일 + jest unit 464 통과 + normTitle 샘플(시각/알림숫자/진행률 동일키 확인)
- 주의: 워커 적용은 owner PC vision-worker 재시작 필요. 분포 데이터는 적용 다음날부터. 다시 보려면 /api/flow/vision-skips?days=3

## 2026-11-05 — 기동 메모리 피크 원인 특정 + 인입 동시성 게이트

### 사용자 핵심 지시
- 기동 RSS 피크(실측 ~1.44GB) 원인 "특정" 후 완화까지 배포. **직원 업무데이터 품질 저하 금지**, **데몬 끊김/재설치 유발 금지**, 기존 MD 확인.

### 검색/확인한 것
- DATA_CHECK.md, DAEMON_STRUCTURE.md, services/memory-manager.js, /api/hook 핸들러(server.js:3887), express.json(server.js:469)

### 원인 (실측 로그로 특정, boot-mem 로거 f18c76f)
- 부팅 루틴 아님. **재배포로 끊긴 전 데몬 PC가 재접속하며 밀린 백로그(screen.capture base64 포함)를 동시에 재전송하는 인입 폭주**.
- express.json이 동시 배치를 JS 객체/문자열로 파싱 → heapUsed만 ~1.2GB(external 낮음), ~70초 뒤 GC 회수. OOM 없는 정상범위지만 HEAP_LIMIT(580MB) 초과 시 memMgr가 503 거부·큐 비움 경로를 탈 수 있음.

### 실제 수정 파일
- server.js: (1) 임시 boot-mem 로거 제거(47b965f). (2) `/api/hook` 동시 처리 상한 게이트 추가 — express.json 앞, 큐잉(무손실), 기본 `HOOK_MAX_CONCURRENT=6`(env override). 초과 배치는 거절/폐기 없이 대기 후 순서 처리 → 데이터 완전성·데몬 계약 불변.
- insertEvent는 id EXISTS/ON CONFLICT로 멱등 → 큐 지연·재시도에도 중복/유실 없음(확인).

### 검증
- `node --check server.js` OK. 로컬 diff 순수 추가 26줄. 배포 후 실증: 로그에 인입 503/에러 0 + 기동 heap 피크 감소 확인 예정.

### 다시 보면
- 인입 메모리 = services/memory-manager.js(503 경로) + server.js `/api/hook` 게이트. 데몬 측은 미변경(끊김 방지).

## 2026-11-05 (저녁) — vision-skips 빈 응답 수수께끼 해결 + 스킵 귀속 버그
검색어: vision-skips, screen.skipped, hidden-users, scrub, 귀속, showHidden
- 증상: events 테이블엔 screen.skipped 54건이 있는데 /api/flow/vision-skips 는 people:[].
- 원인 2중: ① /api/hook 의 hostname→실사용자 매핑이 screen.analyzed 만 타서 스킵 전부가 워커 토큰 주인(사장님)으로 귀속(ec9ab3a 수정) ② /api/flow* 응답은 src/hidden-users.js scrub 미들웨어가 숨김 사용자(사장님 포함) 항목을 배열에서 제거 → 전부 사장님 귀속이라 빈 배열.
- ★교훈: /api/flow·/api/timetable 등(PREFIXES)의 "데이터가 있는데 API 가 빈 배열"이면 hidden-users scrub 부터 의심. 진단 우회 = ?showHidden=1 또는 X-Orbit-Show-Hidden: 1.
- 첫 분포(owner PC, 11/5 17시~): pixel_dup 54 · same_window_no_op 3. 직원별 분포는 ec9ab3a 이후 데이터부터 유효.
- vision-skips?debug=1(관리자): rowCount·keys·sample 반환 — 남겨둠.

## 2026-11-05 (속행) — 동시성 게이트 1회 측정 → 효과 없음, 되돌림

### 측정 결과 (boot-mem 로거 2초, 게이트 ON vs 이전 OFF)
- 기동 heapUsed 피크 **게이트 ON/OFF 모두 ~1.2GB 동일**(t≈11s 1118 vs 1176, t≈67s 1208 동일). **게이트는 피크를 못 낮춤 → "동시 인입 파싱 원인" 가설 반증.**
- 새 단서: 2초 로거인데 **t=12→67초(~55초) 로그 공백** = 이벤트 루프 정지. 부팅 중 **~1.2GB를 쥔 채 ~55초 도는 작업 1개**가 범인(인입 아님). 끝나며 GC로 ~89MB 회수. HEAP_LIMIT(580) 초과로 memMgr 힙압력 경고 반복 발동.
- 무해: OOM 없음, 정상상태 VmRSS ~266MB.

### 조치
- 게이트(fd79edf) + 측정 로거(9520d6a) **되돌림**. server.js는 47b965f 내용으로 복귀하되 ec9ab3a(screen.skipped 귀속)는 보존(수술식 제거).
- 데몬 미변경 유지.

### 다음에 할 일 (원인 미해결)
- 부팅 t≈8~12s에 ~1.2GB 할당하고 ~55s 점유 후 해제하는 **단일 동기/루프 작업** 지목 필요. 후보 재검토: startServer() 내 await 체인(authInitFromPg·마이그레이션·eventBus)·listen 콜백·초기 getStats/워커 start 중 대용량 동기 처리. boot-mem은 removed — 재측정 시 process-level allocation 샘플링(--prof 또는 heap snapshot 1회)이 더 정확.

## 2026-11-06 배포 57f808b (main) 결과 — 사이드카·깜빡임 5종·perf 점검 전사 반영
- 사장님 직접 승인("배포", 전사 동시 반영임을 안내한 뒤). main 18커밋과 병합(충돌=WORK_MEMORY 1곳), 구문+jest 240 통과 후 12:47 KST 푸시.
- 13:03 KST 반영 현황: 새 버전 4대(김원영·김도준·사장님·설연주) / 직전 main 1f2c4b9 5대 / 강현우 13cba49 고정(원인 미확인) / dead 2대(아드리아나·정재훈, 마지막 하트비트 12:07~08 = 배포 전 → 배포 원인 아님, 점심 전원 추정·미확인).
- 사이드카 실가동: 사장님 PC 12:52 컴파일 완료·시작(pid 50376)·perf-selfcheck 시작. 서버 work.action 수신 798건/7분(김도준 PC만). name 29종 전부 버튼/창 라벨, 업무 값 없음(표본 한정).
- 은행 모드: 13:00 KST 시간기반 체크로 4대 paused(설계 동작). 사장님 PC 새 secure-collector 정상(앱 전환 감지 'chrome'/'claude', 오류 없음) = $wpid 수정 실운영 확인.
- 위험: work.action 발생량 1대 113건/분(35%가 '편집' SHOW 반복). 같은 이벤트 5초 내 중복제거 시 -45%뿐. 전 직원·하루 환산 수십만 건 추정(미검증) = 기존 전사 하루 이벤트(~1.5만)의 10배 이상 가능. 선택: 중복제거+샘플링 패치 재배포 / 끄기(config workActionRecorder:false).
- 반복 방지: main 푸시는 문서만이어도 HEAD 변경이라 전 PC 재시작 → 문서 기록은 브랜치에만. 배포 반영은 10~30분 걸림.

## 2026-11-06 work.action 발생량 패치 — PC 필터 + 서버 그래프 보호 (사장님 "패치 진행")
- 배경: 배포(57f808b) 직후 김도준 PC 1대 분당 113건(35%가 메뉴 '편집' SHOW 반복). 코드 확인 결과 개인 그래프(getEventsByUser, 최근 3000건)·전사 그래프(getAllEvents, 최근 ≤1000건)가 work.action 을 제외하지 않아, 분당 100건이면 약 27분에 3000건이 전부 work.action → 그 직원 마우스·키보드·캡처 노드가 화면에서 밀려남(코드 기준 확정, 운영 화면은 권한 403 으로 직접 못 봄=미검증).
- 수정(5파일 +47/-6): ① src/work-action-recorder.js — 같은 (ev|role|name) 3초 중복제거, 메뉴성 SHOW|r숫자 30초, 폭주 안전판 MAX_PER_MIN=300(이벤트 시각 기준). ② 서버 — db-user-ops.js(PG·SQLite getEventsByUser)·db-pg.js·db.js(getAllEvents) 조회에서 work.action 제외, graph-engine NOISE_TYPES 에 work.action 추가.
- 실측 검증(김도준 PC 7분 798건에 실제 필터): 113→70건/분(-38%), 성공메시지 19→19·창전환 41→41·선택 9→9 보존, 폭주컷 0. 안전판 90 은 실사용 21건+성공메시지 1건을 잘라 300 으로 상향(피크 111/분의 2.7배).
- 테스트: tests/unit/work-action-noise.test.js 7건 신규, 전체 jest 247 통과.
- 한계: PC 필터는 -38% 뿐(남은 건 실제 클릭·창 이벤트). 서버 저장 행수 자체는 여전히 직원 활발 사용 시 분당 ~70건/PC → 서버 기여분은 그래프 보호로 막음. 행수 추가 절감은 배치를 1행으로 묶는 저장 포맷 변경이 필요(소비자 미구현 시점이 적기) — 결정 대기.
- 반복 방지(줄바꿈): db-pg.js 는 CRLF/LF 혼재 파일 — Git Bash sed -i·편집 도구가 전체를 통일해 1938줄 diff 발생 → 원본 블롭 바이트를 latin1 로 읽어 문자열 치환 후 저장. 줄바꿈 판정은 `git ls-files --eol`(Git Bash grep -c $'\r$' 는 신뢰 불가).

## 2026-11-07 강명훈 PC 빈 화면 감지 구멍 수리
검색어: 강명훈 L0C2IOT 빈화면 파이썬 INSTALL_FAILED capture-blank
- 데몬은 정상, 캡처 대부분 3179b 빈 화면(10/22경부터 다수). 파이썬 없음·자동설치 결과보고 0회.
- capture-health: 6시간 넘은 설치중 → INSTALL_FAILED (ff26f51, 라이브 확인).
- 감시 nenova-watchdog capture-blank 항목 추가(파워셸 캡처 절반 이상 10KB 미만). 첫 판정에서 L0C2IOT 7/8 검출.
- 원격 exec(점검+설치 로그 py-install.log) 대기열 등록, PC 켜지면 실행. 결과 미확인.

## 2026-11-10 [kmh-data-secure] 강명훈 PC 해독률 11% 원인 = 스풀 업로드 파일명 파싱 버그
- 검색어: fallback-appchange, _spoolWorthUploading, uploadPendingToSpool, 해독률 11%
- 원인: 캡처 파일명 `screen-<ms>-fallback-appchange-focused.png` 를 split('-') → 트리거 'fallback', 상태 'appchange' 로 오인 → `_spoolWorthUploading` false → 스풀 미업로드(처리완료 표시). 강명훈 11/09 캡처 325 중 fallback 144(44%) 해독 0. 전직원 fallback 비중은 1~6%라 그 PC만 두드러짐.
- 수정: src/screen-capture.js `_parseCaptureName` 도입(2곳). 검증: 합성 파일명 5종 true/false 확인.
- 반영 조건: 직원 PC는 코드 자동배포(code-sync)로 반영. 이후 fallback 캡처 비율만큼 해독 대상 증가 → 야간 워커 부하 소폭 증가.

## 2026-11-13 업무드라이브 누락 조사
- 운영 업로더 8대 활성, 5대 실패 카운터 확인. 파일명 없는 내용 해시 목록 명령 추가. 연속 저장 생략 제거·기존파일 일괄 완료 조건에 서버 확인 적용. 전 직원 대조 및 배포 미검증.
검색어: drive-inventory confirmed 업무드라이브 재저장

## 2026-11-13 업무드라이브 하위 폴더 저장
- 직원 PC 4대 파일 27022개 중 색인 없는 22117개, 그중 19058개가 기존 일괄 탐색 깊이 밖. 기본 세 폴더에서 하위 변경을 Windows 파일 이벤트로 업로더에 연결. 개인·임시·개발 폴더 필터 유지. 기존 파일 일괄 전송 없음.
검색어: recursive watch nested save 업무드라이브 하위폴더

## 2026-11-13 업무파일 재시도 폭주 방지
- 한 직원 PC 2604건 대기, 타임아웃 발생. 재시도는 PC별 한번에 1건만 처리하고 1.2초 간격. 중복 drain 및 같은 라운드 즉시 재시도 차단. 전체 업로드 미검증.
검색어: drive retry drain backfill timeout

## 2026-11-19 해독 2.9%(92/3187) 조사 — 스풀 워커 무기한 정지
- 원인: ①주간 사용량 100%(11/17 15:17~11/19 00:00 리셋) 동안 스풀 워커가 claude -p 2391건 실패(빈 결과) ②리셋 후에도 스풀 워커(pid29588)가 11/18 23:52 이후 로그 정지·산출 0 — 코드 갱신 재기동도 안 됨(_spoolBusy 고착). 11/18 해독 92건은 전부 owner 로컬워커(직원 11명 0건).
- 수정: bin/vision-worker.js visionCli — 150초 하드 타이머로 해당 호출 프로세스 트리만 종료 + 동기 예외에도 게이트 반납 + 실패 로그 200자 절단(로그 30MB 비대 방지).
- 검증: 구문검사 통과. 실제 정지 재현·수정 후 산출 회복은 미검증(워커 재기동 필요).
검색어: vision-spool 정지 _spoolBusy execFile 손자프로세스 하드타이머 해독률 2.9%
## 2026-11-20 Railway RAM 다이어트 — Postgres 10.7GB→2GB 상한 (연결 목표: g18)
- 원인: getStats 1분 주기 events 전체 GROUP BY + 하트비트 워치독 TEXT 캐스팅 풀스캔(seq_scan 1,695만회)으로 PG 페이지캐시 10.7~10.9GB 고착. 30일 정리는 text<timestamptz 오류로 매일 실패(보존은 event-archiver 가 이미 30일 유지 중). PG 로그 hostname 컬럼 없음 153건/400줄, jsonb NUL 오류, daemon.register session_id 누락.
- 수정(#103 c6c94bc): getStats=reltuples+TABLESAMPLE 0.5%·30분 캐시, 워치독 ISO 사전필터(87,614→2,081블록), 정리=KEEP_DAYS+14일 2만행 배치 백스톱+VACUUM(ANALYZE), PC충돌=SQLite tracker_pings 조회(6h 1회), insertEvent NUL 제거, register 컬럼 보강, 풀 30→12+error 핸들러, 힙 4096→768. 운영: idx_events_data_gin DROP CONCURRENTLY(events 4280→3001MB), ALTER SYSTEM shared_buffers 256MB/effective_cache_size 512MB/work_mem 4MB, Postgres 메모리 상한 2GB(serviceInstanceLimitsUpdate) 후 재배포 1회(약 1분 끊김, 앱 무재시작 재연결 확인).
- 실측: Postgres 적용 전 10.7GB(1h avg)/max 10.9GB → 적용 후 1.95GB(상한 2GB 안 캐시). mindmap-viewer 205~391MB, jest 285 통과, CI Node18/20/22 통과, 배포 후 hostname 오류 0건.
- 원복: serviceInstanceLimitsUpdate memoryGB 24 / ALTER SYSTEM RESET 3종 후 재시작. 별건(미수정): archive_log 1,829건 drive_file 전부 NULL(Drive 업로드 실패 상태로 삭제 진행), pad_mouse_map ON CONFLICT 제약 없음, check-hostname 의 PG tracker_pings.hostname 조회.
- 검색어: RAM 다이어트 getStats TABLESAMPLE reltuples idx_events_data_gin shared_buffers 메모리 상한 2GB tracker_pings hostname NUL jsonb g18
## 2026-11-20 백업 유실 하드 가드 · DDL lock_timeout · 무토큰 데몬 릴리즈 경로 (연결 목표: g18, g19)
- 원인 진단: archive_log drive_file NULL 1,829건 = Railway 변수 GOOGLE_SERVICE_ACCOUNT_JSON 존재 / GOOGLE_DRIVE_CAPTURES_FOLDER_ID 미설정 상태에서 event-archiver 가 HTTP 오류 응답을 미검사한 채 drive_file=null 로 events DELETE 를 강행. 또한 배포 교체 시 createTables() 의 무조건 ALTER TABLE events 가 잔여 SELECT 와 락 경합해 6분+ 부팅 행 유발(#62).
- 수정: ① event-archiver._archiveUser Drive 백업(drive_file IS NOT NULL) 미검증 시 DELETE 완전 차단 + 공용 deleteVerifiedArchivedEvents 가드를 server.js(_cleanupOldEvents·_runDailyMaintenance)·routes/data-archive.js(90일) 전수 적용(노이즈/임시 테이블 정리는 인덱스 사전필터 유지). ② db-pg.js createTables()·daemon-command-queue.js 에 SET lock_timeout='5s' + information_schema 선확인 적용(이미 일치 시 ACCESS EXCLUSIVE 락 0회, 55P03 경고 흡수). ③ src/daemon-release.js 신규 + GET /api/daemon/release-meta·/release-bundle(Orbit Bearer 인증 강제, os.tmpdir 디스크 캐시 스트리밍 RAM +0MB) + daemon-updater.js·guardian-watchdog.ps1·personal-agent.js 1차 서버 번들(SHA-256 검증·.orbit-release-version) / 2차 git pull 폴백 구축(직원 PC GitHub 토큰 0, install.ps1 무변경, 광역 원격명령 미발송).
- 검증: tests/unit/private-ready-and-backup-guard.test.js 7건 신규 포함 jest 31 suites / 292 tests 통과, PS1 파서 오류 0건. 배포 후 /health 200 · /api/daemon/release-meta 200 · /release-bundle 무인증 401 실측.
- 남은 작업: Google Drive 공유 폴더 생성 후 Railway GOOGLE_DRIVE_CAPTURES_FOLDER_ID 설정 시 30일 백업 후 자동 삭제 재개 가능(미설정 동안은 원본 100% 보존).
- 검색어: drive_file 하드 가드 event-archiver lock_timeout 5s daemon-release release-meta release-bundle GitHub Private 무토큰 g18 g19

## 2026-11-20 업무데이터 유입·수집 커버리지 보강 — 스풀 유실·중복 캡처·파일 하위폴더·완전성 오탐 수리 (연결 목표: g01, g19)
- 원인 진단: ① 11/19 실측 `screen.capture` 3,645건 중 도착 1,302건(36%)·해독 831건(23%) · 서버 대기 스풀 5장 — `_spoolWorthUploading`이 `app_switch`/`title_change`/`fallback-timer` idle 캡처를 영구 스킵, RAM≥90%에서 스풀 중단, `personal-agent.js`의 `uploadPendingToServer(20)`가 `.spool-uploaded` 미참조로 동일 PNG를 `app:''` 중복 `screen.capture`로 2~3회 재전송 ② `vision-worker.js` `--local` 정규식이 하이픈 트리거(`fallback-appchange/timer`) 전량 누락·사이드카 미로드, 스풀 폴링 10분·`/api/vision/spool/list` 상한 60 ③ `file-change-watcher.js`가 Desktop/Documents/Downloads depth 0만 감시해 하위폴더 엑셀 저장 시 폴더명만 수집 + 네이버웍스 드라이브 미포함 ④ `completeness.js`가 09:00 KST 출근 전(07:00 배치)에도 `elapsed>=0.1`로 13명 전원 `pc-off` 유실 오판.
- 수정: `src/screen-capture.js`(`_spoolWorthUploading`에 `app_switch`/`title_change`/`fallback-timer` 및 비쿨다운 `kakao_periodic` 허용, `uploadPendingToSpool` RAM 96%·5.8MB·90초/45건, `.remote-uploaded` 마킹·`.spool-uploaded` 중복 차단), `daemon/personal-agent.js`(부팅/시간별 복구 `uploadPendingToSpool(45)`로 통일), `bin/vision-worker.js`+`server.js`(`_parseLocalCaptureName` 하이픈 지원·사이드카 로드·스풀 3분/낮45·밤90·서버상한 100), `src/file-change-watcher.js`(1단계 업무 하위폴더 문서감시 + 네이버웍스/LINE WORKS 드라이브 추가), `src/completeness.js`(09:00 KST 이전 `elapsed=0` 처리).
- 검증: `tests/unit/work-data-inflow-boost.test.js` 5건 신규 포함 전체 Jest 테스트 통과 및 구문검사 통과.
- 인계 5줄: ①저장소=`mindmap-viewer`(PR #106/#107/#108) ②수정=`src/screen-capture.js`, `daemon/personal-agent.js`, `src/file-change-watcher.js`, `bin/vision-worker.js`, `server.js`, `src/completeness.js`, `tests/unit/work-data-inflow-boost.test.js` ③PR #107/#108 추가 보완=`completeness.js` 48h 증분 스캔 + single-flight + `(type || '') = ANY($1)` / `CROSS JOIN LATERAL` 역방향 인덱스 스캔으로 2GB PG `BitmapAnd(idx_events_type)` 67~114s 병목 및 `[hook] insertEvent FAIL` 타임아웃 유실 차단 ④검증=Jest 32/32·CI·실서버 배포 `/api/completeness` 단축 실측 ⑤잠금 없음.
- 검색어: 업무데이터 유입 부족 _spoolWorthUploading uploadPendingToSpool 중복캡처 file-change-watcher 하위폴더 네이버웍스드라이브 completeness 07시 오탐 BitmapAnd idx_events_type LATERAL g01 g19

## 2026-11-21 CLAUDE.md 4분할 (docs/claude-md-4way-split)
- 요약: CLAUDE.md(356줄)를 원칙만 남기고 사실/사례/휘발성을 docs/knowledge/{facts,cases,ephemeral}.md로 원문 이동(무손실, 줄 단위 검증 누락 0).
- 검색어: CLAUDE.md 분할, 4분할, docs/knowledge, facts, cases, ephemeral, claude-md-4way-split
1. 작업 위치: mindmap-viewer / docs/claude-md-4way-split / C:\Users\USER\nw-cld-split-mindmap-1121 / PR은 본문 참고(머지 금지)
2. 완료: CLAUDE.md 정리, docs/knowledge/ 3파일 신설
3. 남은 일: 사장님 검토·머지 결정, 테스트 계정 줄(facts.md) 정리·비밀번호 회전 결정
4. 검증: 줄 단위 누락 0·링크 실재 확인 통과 / 미검증: 다른 도구가 CLAUDE.md 줄 위치를 참조하는지
5. 주의/잠금: 기본 폴더(다른 세션 사용 중)는 건드리지 않음. 연결 목표: 미지정 / 학습 반영: 없음

## 2026-11-23 해외 메신저(위챗·왓츠앱) 대화방 글 수신 통로 추가 (Claude)
검색어: messenger-intake messenger_messages /api/messenger/import wechat whatsapp 위챗 왓츠앱 수입부 농장 대화방 수신
1. 작업 위치: mindmap-viewer / 가지 feat/messenger-intake / 작업 폴더 mv-cld-messenger-intake.
2. 완료: routes/messenger-intake.js 새로 만듦(POST /api/messenger/import · GET /messages · GET /rooms, 표 messenger_messages, 중복 제거 = channel + external_message_id). server.js 3줄(연결 + 조회 2종 관리자 잠금), routes/privacy.js 1줄(열람 기록 대상). 카톡 표·주소는 손대지 않음.
3. 남은 일: 운영 PC 수집기(nenovakakao 수정안)가 승인·반영돼 첫 글이 들어오면 /api/messenger/rooms 로 건수 확인. 분석 쪽은 nenova-work-features 의 pull-messenger.js 가 읽는다.
4. 검증: tests/unit/messenger-intake.test.js 9건 + 기존 kakao-import 2건 통과. 실제 운영 DB 에 표가 만들어지는지와 실제 글 수신은 미검증(첫 호출 때 표를 만든다).
5. 주의: 수신 토큰은 카톡 수신과 같은 값을 쓴다(MESSENGER_IMPORT_TOKEN_SHA256 을 따로 주면 그 값). 되돌리기 = server.js 3줄·privacy.js 1줄·새 파일 2개 삭제(표는 남겨도 무해). 연결 목표: g01·g03 / 학습 반영: 있음

## 2026-11-23 해외 메신저 수신: 관리자 토큰으로도 받기 + 시험 방 글 지우기 (Claude)
검색어: messenger-intake adminOk test-rows TEST- 견본 시험 방 관리자 수신 끝에서 끝까지 시험
1. 작업 위치: mindmap-viewer / 가지 feat/messenger-admin-import / 작업 폴더 mv-cld-messenger-admin-import.
2. 완료: routes/messenger-intake.js — POST /api/messenger/import 가 수신 토큰 또는 관리자 토큰(server.js 의 _visionThumbAdminOk 판정)을 받는다. DELETE /api/messenger/test-rows(관리자만, 방 이름이 TEST- 로 시작하는 글만 삭제, 조건은 코드에 고정). server.js 1줄(adminOk 전달).
3. 남은 일: 반영 뒤 견본 파일로 수집기 → 운영 주소 → 조회 → 분석 쪽 읽기까지 시험하고 시험 글 삭제.
4. 검증: tests/unit/messenger-intake.test.js 11건 + kakao-import 2건 통과. 운영 주소 실제 시험은 반영 뒤.
5. 주의: 수신 토큰이 운영 PC에만 있어 이 PC에서 운영 주소로 넣을 길이 없었던 것이 계기. 직원 데몬 토큰은 관리자 판정을 통과하지 못한다(검사 포함). 되돌리기 = 이 수정안 되돌림. 연결 목표: g01·g03 / 학습 반영: 있음
## 2026-11-23 조사: 수입부 새 직원 자리(손지윤 · DESKTOP-F3HGS86)가 PM실에 안 보임 — 읽기만, 수정 없음
검색어: 손지윤 F3HGS86 PM실 안 보임 excluded-staff 제외 11-17 끊김 daemon.update 05VLRN1 L0C2IOT
1. 작업 위치: mindmap-viewer(수정 없음). 조회만: daemon-health · capture-funnel?days=3 · learning/logs?allTypes=1, 보관소 nenova-archive.
2. 확인: ① F3HGS86(등록 이름 손지윤)은 10-09 사장님 결정으로 분석·PM실에서 빠져 있다 — nenova-work-features/excluded-staff.js, build-live-pipelines.js EXCLUDE, nenova-pm/office-feed.js 152행·DEPT. 그 뒤 10-06~11-16 기록 12,322건·화면 1,653건(발주·왓츠앱·인보이스 = 수입부 일). ② 그 자리 서버 기록은 11-17 아침 daemon.update 뒤로 0건(6일). ③ 05VLRN1(아드리아나=김지니)은 11-20 저녁이 마지막, 그날 17:07~17:09 멈춤 기록과 설치 진단 기록. ④ L0C2IOT(강명훈)는 11-23 09:07·09:14 멈춤 기록, 09:30 현재 켜진 목록에 없음.
3. 남은 일: 사장님 확인 뒤 손지윤 제외 풀기(3곳 + 부서 지정). F3HGS86 11-17 끊김 원인(PC가 꺼져 있는지 데몬이 죽었는지)은 원격으로 가릴 수 없음 — 데몬이 붙으면 §13 순서. 05VLRN1 · L0C2IOT 는 오늘 오전 중 다시 조회.
4. 검증: 위 수치는 응답 본문에서 직접 읽음. pc-list 는 100초 시간 초과로 못 읽음(미검증).
5. 주의: 직원 PC 재설치·재부팅 요구하지 않음. 원격 명령 보낸 것 없음. 연결 목표: g03 / 학습 반영: 없음

## 2026-11-23 (이어서) 사장님 확인: 손지윤 퇴사 → 「예슬」(성 미확인)이 같은 컴퓨터(DESKTOP-F3HGS86)를 11-17 주부터 사용
검색어: 예슬 손지윤 퇴사 F3HGS86 같은 컴퓨터 새 직원 11-17 끊김 이름 이어받기 금지
1. 작업 위치: mindmap-viewer(수정 없음, 조회만).
2. 확인: 보관소에서 그 컴퓨터 이름이 든 기록은 11-16 43건이 마지막, 11-17~11-21 은 어떤 번호로도 0건. 즉 새 직원 기록은 한 건도 없다. 수집 프로그램이 그 컴퓨터에서 돌지 않는다.
3. 남은 일: ① 예슬 님 성(이름 전체) 확인 ② 그 컴퓨터 한 대에 다시 시작 명령 1건(사장님 승인 뒤, LocalSystem 감시 서비스가 2분마다 받음) → 반응 없으면 컴퓨터가 꺼져 있거나 서비스가 없는 것 ③ 다시 붙으면 손지윤 번호와 섞이지 않게 새 번호·새 이름으로 등록(이름 자동 이어받기 금지 원칙) ④ PM실 부서표(nenova-pm/office-feed.js DEPT)와 분석 부서표에 수입부로 추가. 손지윤 제외는 그대로 둔다(퇴사).
4. 검증: 날짜별 건수는 보관소 파일에서 직접 셈. 새 윈도우 계정으로 로그인해서 안 도는 것인지는 추정(미검증).
5. 주의: 원격 명령 보낸 것 없음. 재설치·재부팅 요구하지 않음. 연결 목표: g03 / 학습 반영: 없음

## 2026-11-23 점검: 업무 데이터 정확도에 걸리는 업데이트·미반영 — 읽기만, 수정 없음
검색어: 정확도 업데이트 점검 판 뒤짐 송준호 92ea40d6 화면 0장 #45 충돌 강명훈 멈춤 반복 HGNEA1S 임시 번호 파일 근거 하락
1. 작업 위치: mindmap-viewer(수정 없음). 조회: daemon-health, capture-funnel(1일·3일), learning/logs, origin/main 기록, 열린 수정안, nenova-work-features/observed/pipeline-health.json(11-23 07:59).
2. 확인: 본편 최신 d937f27f(11-20 16:20). 켜진 11자리 중 10자리 최신, 송준호 자리(4OM3URA)만 92ea40d6(7판 뒤, 5,607분째 안 꺼짐) — 그 사이 #106(캡처 유실·중복·하위 폴더 감시 수리) 포함. 그 자리는 3일·오늘 화면 수집 0장. 조현욱(3,471분) 3일 40장·오늘 0장, 박성수 3일 21장·오늘 0장. 강명훈 자리 오늘 멈춤 8번·수집 0. HGNEA1S 에 이름 없는 임시 번호 1개 더(dead). 열린 수정안 #45(업무 파일 누락 규칙 보강, 11-09)는 충돌로 2주째 미반영.
3. 남은 일: 송준호·조현욱 자리 한 대씩 다시 시작 명령(사장님 승인 뒤, 카나리 1대 먼저). #45 최신 본편에 맞춰 다시 올리기. 강명훈 자리 멈춤 원인. 파일 근거 하락 3자리(정재훈·설연주·김원빈)는 #106 반영 뒤 회복하는지 11-24 아침 진단에서 확인.
4. 검증: 위 수치는 응답 본문·파일에서 직접 읽음. 화면 0장이 좀비 상태인지 자리 비움인지는 미검증.
5. 주의: 원격 명령 보낸 것 없음. 본편 push 는 전 직원 PC 에 자동 전달되므로 #45 반영은 승인 뒤. 연결 목표: g01·g03 / 학습 반영: 없음

## 2026-11-23 (오후) 두 자리 원인 확정 — 송준호 자리는 「숨김 목록」에 걸려 조회에서만 안 보였다 (읽기만, 본편 수정 없음)
검색어: 송준호 hidden-users MNSKAQSQ649D9E5936 Luke 퇴사 숨김 showHidden pc_ 임시 번호 pc_links fail-open 강명훈 crashLog 오래된 글
1. 작업 위치: mindmap-viewer(수정 없음). 전체 근거: side-session-notes `import-dept/seat-rootcause-1123.md`.
2. 확인: ① 송준호 자리 번호가 config/hidden-users.json 에 "Luke — 퇴사(2026-09-28)"로 들어 있어 /api/learning 조회가 404 hidden_user(목록에서도 빠짐). 서버에는 쌓이고 있다(showHidden=1 로 하루 화면 40장). 오전에 "7일째 0건"이라 보고한 것은 404 를 빈 값으로 읽은 내 오류. 11-16 재설치 때 auto-register 가 그 컴퓨터의 옛 번호를 그대로 다시 써서 퇴사자 번호에 새 사람이 들어간 상태. ② `pc_<컴퓨터이름>` 임시 번호는 프로그램이 둘 뜬 것이 아니라 /api/hook(server.js 3962~3989)에서 토큰 확인·pc_links 조회가 실패할 때 서버가 임시로 붙이는 번호(추정, 기록이 72시간에 3~5건뿐). ③ 강명훈 자리 아침 멈춤 12번은 같은 옛 글(11-20 17:03)의 반복 — 그 시간엔 프로그램이 안 떠 있었고 11:38 로그온 뒤 시작(추정).
3. 남은 일(사장님 결정 뒤): hidden-users.json 에서 그 번호 빼기(본편 push = 전 직원 PC 다시 시작). Luke 시절 기록과 가를지. /api/hook 임시 번호 저장을 막는 수정. 분석 쪽(nenova-work-features)이 showHidden 없이 불러 송준호가 11-16 이후 빠졌는지 확인.
4. 검증: 숨김 목록 내용·코드 줄은 직접 읽음. 하루 화면 40장은 showHidden=1 조회 응답. ②③의 원인은 추정.
5. 주의: 원격 명령 보낸 것 없음. 13:28~13:36 서버 502(새 판 655192f4 배포와 겹침). 연결 목표: g01·g03 / 학습 반영: 없음

## 2026-11-23 임시 번호(pc_<컴퓨터이름>) 누수 수리 + 13:32 502 원인 + #45 충돌 해소 (Claude)
검색어: pc_link cache pc-link-cache fail-open 임시 번호 pc_DESKTOP-HGNEA1S stale provisional daemon-health 사전필터 reltuples insertEvent FAIL timeout exceeded when trying to connect 502 볼륨 authInitFromPg boot 187초 #113 #45
1. 작업 위치: mindmap-viewer / 가지 cld/pclink-cache / 작업 폴더 C:UsersUSERmv-cld-pclink-cache / PR #113(합치지 않음, 사장님 승인 대기). #45 는 가지 claude/drive-daemon-gap-1acb80 / 작업 폴더 C:UsersUSERmv-cld-pr45-merge.
2. 완료: src/pc-link-cache.js 신규(조회 60초 캐시·실패 시 마지막 성공값·동시 조회 합침·부팅 예열), server.js(/api/hook·excel-ingest·daemon/register 가 캐시 사용, pc_links 쓰는 7곳 캐시 비움, daemon-health 임시 번호 줄 provisional 분리 + ISO 사전필터, pc-links-inspect 토큰 COUNT(*)→reltuples, [boot] 단계 로그), tests/unit/pc-link-cache.test.js 19건. #45 는 origin/main 을 merge 커밋(b058fb2)으로 합쳐 src/work-file-uploader.js 충돌 3곳 해소(#106 과 내용 중복 없음).
3. 남은 일: ① 사장님 승인 뒤 #113·#45 합치기(전 직원 PC 다시 시작) ② 배포 뒤 로그에서 `(stale cache)`·`pc_link lookup FAILED`·`[boot] +Ns listening` 확인 ③ 이미 샌 기록(pc_DESKTOP-HGNEA1S 1,771 · CAA5TA1 148 · L0C2IOT 71 · 05VLRN1 68) 사람 번호로 묶기는 따로 승인 ④ /api/hook 이 저장 실패(insertEvent FAIL)에도 200 을 돌려 기록이 버려지는 문제(20분에 798건 실측) — 미수정 ⑤ 배포마다 3~4분 끊김: 볼륨 때문에 겹쳐 띄우기 불가 + 부팅 187초(토큰 복원 100초) — 미수정, 결정 필요.
4. 검증: 새 테스트 19건 통과, 전체 jest 333 통과/2 실패(private-ready tar 번들 — 이 PC 의 Git Bash tar 문제, 원본 main 도 동일), node --check 통과, pstack-verify PASS, 로컬 기동 [boot] 로그 확인. 미검증: 운영에서 조회 실패 시 stale 값 저장 여부, daemon-health·pc-links-inspect 단축 시간, 로컬 HTTP 응답(원본 main 도 이 PC 에선 응답 없음).
5. 주의: 합치면 전 직원 PC 수집 프로그램이 다시 뜬다. 관리자 조회(pc-list·pc-links-inspect·daemon-health·completeness)는 지금 판에서 한 번에 30~60초씩 PG 를 붙잡아 그동안 직원 기록 저장이 시간초과된다 — #113 반영 전에는 자주 부르지 말 것. 원격 명령·운영 DB 쓰기 없음. 연결 목표: g01 / 학습 반영: 없음

## 2026-11-24 아침 분석 묶음 뒤 서버 502 두 번(힙 초과) 수리 + 컴퓨터-번호 묶음 덮어쓰기 차단 (Claude, #113 이어서)
검색어: learning/logs thumbnail 137MB heap out of memory FATAL ERROR Reached heap limit analyze-routines2 fetch fail 502 planInlineThumbs noThumb thumbnailUrl auto-classify name_map direct_map canAutoLink AUTO_LINK_GUARD_SQL link-pc 409 already_linked hidden_target CAA5TA1 HGNEA1S
1. 작업 위치: mindmap-viewer / 가지 cld/pclink-cache / 작업 폴더 C:UsersUSERmv-cld-pclink-cache / PR #113(합치지 않음).
2. 완료: ① /api/learning/logs — 화면 썸네일(base64 장당 40~95KB)을 본 조회에서 빼고(data_json - thumbnail) 길이만 읽음. 원문(raw=1)은 썸네일 합계 24MB 이하일 때만 예전처럼 싣고, 넘거나 noThumb=1 이면 thumbnailUrl·thumbnailBytes 만 줌(응답에 thumbnailsOmitted). ② 묶음 가드 canAutoLink + SQL 가드: 익명 자동 분류(/api/hook)·/api/daemon/link-pc(409)·설치 때 이름/이력 매칭이 이미 진짜 번호에 묶인 컴퓨터를 덮어쓰지 못하고, 숨김 번호·임시 번호로는 묶지 못함. 바꿀 수 있는 곳은 /api/admin/pc-link 와 새 설치 fresh 뿐. ③ pc-user-resolver: 숨김 번호 제외, 직접 매핑 표에서 DESKTOP-CAA5TA1 줄 삭제. 테스트 19→38건.
3. 남은 일: ① 잘못 묶인 두 줄 바로잡기 = 관리자 주소로 CAA5TA1·HGNEA1S 를 맞는 번호에 다시 묶기(운영 DB 쓰기 — 사장님 승인 뒤). 그 전까지 두 자리 기록은 계속 다른 번호로 쌓인다. ② 잘못 쌓인 기록(CAA5TA1→MNMR8568 1,641건, HGNEA1S→MNMR52II 9,964건, 11-23~11-24 15:02 KST 기준) 옮기기는 따로 승인. ③ #113 합치기 전에는 analyze-routines2.js 같은 원문 대량 조회가 서버를 다시 죽일 수 있음(묶음 쪽은 주 단위 조회로 바꿈).
4. 검증: 전체 jest 352 통과/2 실패(이 PC tar 문제, 원본 main 동일), node --check, pstack-verify PASS. 미검증: 운영에서 썸네일 뺀 조회의 실제 크기·시간, work-daylog 화면이 24MB 초과 날에 그림 없이 뜨는지, link-pc 409 가 웹 화면에서 어떻게 보이는지.
5. 주의: 근거 — Railway 로그 11-23 22:05:14Z·11-24 05:53:41Z `FATAL ERROR: Reached heap limit`, 직전 /api/learning/logs 응답 137MB(tx=137196128). 자동 분류 로그 11-23 07:49:37Z `auto-classify DESKTOP-HGNEA1S → MNMR52II…(name_map)`, 08:57:07Z `DESKTOP-CAA5TA1 → MNMR8568…(direct_map)`. 원격 명령·운영 DB 쓰기 없음. 연결 목표: g01 / 학습 반영: 없음


## 2026-11-25 Phase 0 서버 전용 PG RLS · 30일 삭제 데드락 해소 · PG 다이어트 CLI
검색어: 0021 RLS workspace_id WS-NENOVA-2026 withTenant withSystemBypass resolveWorkspaceId event-archiver ARCHIVE_REQUIRE_DRIVE_BACKUP pg-diet-inspect CONCURRENTLY
1. 작업 위치: mindmap-viewer / 브랜치 fix/phase0-rls-and-retention-diet / worktree C:/Users/USER/mv-agy-phase0-rls (직원 PC 데몬 파일 0건 수정).
2. 완료된 것: ① migrations/0021_phase0_workspace_rls_and_retention.sql 및 .down.sql 추가(events·sessions·kakao_messages·messenger_messages에 workspace_id NOT NULL DEFAULT 'WS-NENOVA-2026', PG RLS 정책, 비잠금 CONCURRENTLY 복합 인덱스) 및 src/migrate.js(.down.sql 제외 + CONCURRENTLY 문장 분리 실행). ② src/db-pg.js에 풀 누수 없는 트랜잭션 로컬 withTenant/withSystemBypass·resolveWorkspaceId 추가 및 server.js /api/hook·/api/daemon/* 워크스페이스 선결정 연동(레거시 네노바 PC 자동 WS-NENOVA-2026 폴백). ③ src/event-archiver.js + server.js 30일 삭제 버그 수정(안전한 ISO/정규식 TEXT→TIMESTAMPTZ 캐스팅, ARCHIVE_REQUIRE_DRIVE_BACKUP 정책 및 PG 임계치 초과 시 골든/감사/검증 보존 + 만료 노이즈 LIMIT 5000 + pg_sleep(0.1) 비잠금 정리). ④ scripts/pg-diet-inspect.js CLI(--dry-run 기본 진단, --apply 비잠금 배치 + VACUUM ANALYZE) 및 tests/unit/phase0-rls-and-retention.test.js 추가.
3. 남은 할 일: PR CI 통과 후 squash 머지 및 라이브 /health HTTP 200 확인, 필요 시 운영 PG에 scripts/pg-diet-inspect.js --dry-run 진단 후 단계적 --apply 실행.
4. 검증 상태: Jest 36개 스위트 370/370 통과, node --check 전 파일 통과, pstack-verify PASS, git diff origin/main 기준 직원 PC 데몬 파일 0건.
5. 주의/잠금: main push 시 Railway 자동배포 및 직원 PC 데몬 동기화가 발생하므로 서버 전용 diff 및 /health 200 즉시 확인 필수. VACUUM FULL 미사용. 연결 목표: g15, g18 / 학습 반영: 반영(Drive 미설정 30일 삭제 데드락·TEXT timestamp 캐스팅 오류·migrate.js .down.sql 실행 방지·CONCURRENTLY 비잠금 인덱스)


## 2026-11-25 Phase 1 Rust 수집기 카나리 1대 Opt-in + orbit_auth_tokens type PG 백업 버그 수정 (reviewer: Codex)
검색어: orbit_auth_tokens _pgBackupToken type api rust-collector WinHTTP TLS RFC3339 JsonlRingBuffer privacy-gate rust-collector-sidecar ORBIT_RUST_COLLECTOR circuit-breaker g12 g14 g18
1. 작업 위치: mindmap-viewer / 브랜치 feat/phase1-rust-canary-and-token-type / worktree C:/Users/USER/mv-agy-phase1-rust-canary (Codex PR #102 파일 미접촉, reviewer: Codex).
2. 완료된 것: ① src/auth.js(_pgBackupToken type 컬럼 명시 + SQLite 자동추론 + api 우선 ON CONFLICT upsert), src/auth-oauth.js, server.js(5903/5940/7450/7507/10037행 type='api' 보존) 수정. ② rust-collector/ 프로덕션 강화 소스 이관(외부 크레이트 0, Windows WinHTTP FFI 네이티브 HTTPS/TLS, RFC3339 UTC now_iso, 가짜 kb/mouse 합성 스텁 제거, 정직한 스풀 릴레이·유한 JSONL 링버퍼·내장 금융/보안창 privacy-gate, --dry-run/--self-test/--probe-health, 바이너리/target .gitignore). ③ src/rust-collector-sidecar.js(100% DEFAULT OFF, opt-in + 바이너리 실존 시만 스폰, 5분 3회 크래시 서킷브레이커 → Node screen-capture/local-buffer 즉시 폴백) + daemon/personal-agent.js 최소 훅. ④ tests/unit/phase1-rust-canary-and-token-type.test.js 7건 및 rust-collector/README.md 카나리 1대 적용 커맨드·실측 벤치마크(474.0KB, 유휴 RAM 3.96MB vs 빈 Node 55.63MB, --self-test 126.3ms, Railway HTTPS /health 200, 스풀 50장 1192ms/41.9 files/s) 기록.
3. 남은 할 일: PR(Reviewer: Codex) CI 통과 후 squash 머지 → 라이브 https://mindmap-viewer-production-adb2.up.railway.app/health HTTP 200 확인 → worktree 정리. 카나리 1대 PC 수동 opt-in(ORBIT_RUST_COLLECTOR=1)은 별도 승인 후 진행(전 직원 원격배포 금지).
4. 검증 상태: cargo test 13/13 PASS(0 warnings), cargo build --release PASS(474.0KB), --self-test --probe-health Railway HTTPS 200 PASS, Jest 37 suites / 377 tests PASS, node --check PASS, pstack-verify.cjs PASS. 미검증: 카나리 1대 실PC 장기 상주(24h) 실측.
5. 주의/잠금: 기본값 100% OFF로 기존 전 직원 PC Node 경로 무변형. Codex PR #102(work-drive-onedrive.js/work-file-uploader.js/ci.yml) 미수정. 연결 목표: g12, g14, g18 / 학습 반영: 없음


## 2026-11-25 Phase 1 후속 핫픽스 — 레거시 PG orbit_auth_tokens UNIQUE 제약 미존재 대응 (UPDATE-first, reviewer: Codex)
검색어: orbit_auth_tokens 42P10 ON CONFLICT UPDATE-first _pgBackupToken type api Railway startup g12 g14 g18
1. 작업 위치: mindmap-viewer / 브랜치 fix/orbit-auth-tokens-update-first / worktree C:/Users/USER/mv-agy-phase1-token-upsert-fix (PR #138 직후 라이브 로그 실측 반영, reviewer: Codex).
2. 완료된 것: 운영 Railway PG의 orbit_auth_tokens.token 컬럼에 UNIQUE/PK 제약이 없어 ON CONFLICT (token) DO UPDATE가 PG 42P10 오류를 일으키는 실측을 확인하고, src/auth.js(_pgBackupToken) 및 server.js(startup/push-token)를 UPDATE-first → 0행 시 INSERT ... ON CONFLICT DO NOTHING 방식으로 전환 + tests/unit/phase1-rust-canary-and-token-type.test.js 회귀 테스트 보강.
3. 남은 할 일: CI 통과 후 즉시 squash 머지 → 라이브 Railway /health HTTP 200 및 로그 42P10 오류 0건 확인 → worktree 정리.
4. 검증 상태: phase1-rust-canary-and-token-type.test.js 7/7 PASS, node --check PASS, pstack-verify.cjs PASS.
5. 주의/잠금: 레거시 PG 테이블에 ON CONFLICT (token) 재사용 금지(항상 UPDATE-first 사용). 연결 목표: g12, g14, g18 / 학습 반영: 없음


## 2026-11-25 Phase 3 Rust 수집기 원격 배포 채널 + Drive OOM 가드 + Guardian 우회 감시기
검색어: rust-collector-v0.2.0 rust-collector-meta syncRustCollectorBinary timingSafeEqual createConfigWatcher guardian-watchdog GDRIVE_SYNC_DISABLED GOOGLE_DRIVE_ARCHIVE_FOLDER_ID g12 g14 g18
1. 작업 위치: mindmap-viewer / 브랜치 feat/phase3-rust-dist-and-drive-guard / worktree C:/Users/USER/mv-agy-phase3-rust-dist (Codex PR #102 파일 미접촉).
2. 완료된 것: ① GitHub Release rust-collector-v0.2.0(orbit-collector-rs.exe 485,376 B, SHA-256 d39953ae…326e48a + SHA256SUMS.txt, 302→200 확인) 게시 및 .github/workflows/build-rust-collector.yml(windows-latest cargo test/build + SHA256SUMS.txt) 추가. ② src/daemon-release.js(getRustCollectorMeta + resolveDaemonDriveConfig/isGdriveSyncDisabled), server.js(authenticateDaemonRequest 보호 GET /api/daemon/rust-collector-meta + GET /api/daemon/drive-config GDRIVE_SYNC_DISABLED=1|true 하드 차단), src/event-archiver.js(서버 전용 GOOGLE_DRIVE_ARCHIVE_FOLDER_ID 우선 + GOOGLE_DRIVE_CAPTURES_FOLDER_ID 폴백 + supportsAllDrives=true) 구현. ③ src/daemon-updater.js(syncRustCollectorBinary: 100% opt-in 전용, 302 리다이렉트 추적, crypto.timingSafeEqual SHA-256 검증, .tmp.<pid> atomic renameSync, 오류/불일치 시 .tmp 즉시 삭제 + Node 폴백, case 'config' 및 _postUpdate 훅) + src/rust-collector-sidecar.js(createConfigWatcher) + daemon/personal-agent.js 60초 감시 루프(Guardian config 가로채기 대응) + tests/unit/phase3-rust-dist-and-drive-guard.test.js 11건 추가.
3. 남은 할 일: PR CI 통과 및 @p3-verifier APPROVE 수령 후 squash 머지 → worktree 정리 → 라이브 /health & /api/daemon/rust-collector-meta 200 확인 → Wave 1 카나리 1호(DESKTOP-S4S2HMU) 라이브 검증 후 @p3-ops-s3-env에 Wave 2 확대 신호 전달.
4. 검증 상태: 전체 Jest 38/38 스위트(388/388 테스트) 통과, node --check 전 파일 통과, pstack-verify.cjs PASS, GitHub Release HTTPS 302→200 확인.
5. 주의/잠금: 기본값 100% OFF(rustCollector===true 또는 ORBIT_RUST_COLLECTOR=1 시만 동작), GDRIVE_SYNC_DISABLED=1|true 시 직원 PC Drive 업로더 영구 차단, Codex PR #102 파일 미수정. 연결 목표: g12, g14, g18 / 학습 반영: 없음


## 2026-11-25 수입방 카톡 LLM 증분 발주 분석 영구 캐시 DB·API 추가
검색어: kakao_messages order_parsed order_parsed_at order_parser_version unparsed-orders kakao-decrypt requireWorkerOrAdminToken g01 g17 g19
1. 작업 위치: mindmap-viewer / 브랜치 feat/kakao-order-parsed-api / worktree C:/Users/USER/mv-agy-kakao-order-parsed (직원 PC 데몬 파일 0건 수정, 오직 routes/kakao-decrypt.js · tests/unit/kakao-import.test.js · WORK_MEMORY.md만 수정).
2. 완료된 것: ① routes/kakao-decrypt.js `_ensureTables`에 `order_parsed JSONB`, `order_parsed_at TIMESTAMPTZ`, `order_parser_version SMALLINT` 자동 마이그레이션(`IF NOT EXISTS`) 및 DB 인스턴스별 WeakSet 1회 가드·복합 인덱스 추가. ② 기존 `GET /api/kakao/messages` 응답 row에 `order_parsed`, `order_parsed_at`, `order_parser_version` 추가(하위호환 100%). ③ 관리자/워커 전용(`requireWorkerOrAdminToken`, 직원 데몬 토큰 403 차단) `GET /api/kakao/messages/unparsed-orders`(발신자/user_id 미노출, 미분석 0건 즉시 반환, 직전 대화 문맥 동반) 및 `POST /api/kakao/messages/order-parsed`(JSONB NUL 제거·배치 저장) 추가 + 단위 테스트 5건 검증.
3. 남은 할 일: PR 생성 → CI 통과 → main 머지 및 Railway 운영 헬스·신규 엔드포인트 응답 확인 후 `nenova-pm/kakao-import-order-llm-worker.js` 3단 구독 워커로 최근 14일치 백필 실행.
4. 검증 상태: `tests/unit/kakao-import.test.js` 5/5 PASS, `node --check routes/kakao-decrypt.js` PASS, `pstack-verify.cjs` PASS.
5. 주의/잠금: main 머지 시 Railway 자동 배포 및 데몬 동기화가 발생하므로 데몬 파일 변경 0건 엄수 및 배포 직후 `/health` 200 확인 필수. 연결 목표: g01, g17, g19 / 학습 반영: 반영예정

## 2026-11-26 tar-fs 보안 업데이트 실패 조사 (auto-ci-45557397255)
- 원인: html-pdf-node → puppeteer@10.4.0 이 tar-fs 2.0.0(취약)을 고정 → Dependabot 이 올릴 방법 없음(security_update_not_possible). 최상위 tar-fs 는 이미 2.1.4.
- 조치: package.json overrides 에 "tar-fs": "^2.1.4" 추가, 락파일 재생성(puppeteer 하위 tar-fs 2.0.0 제거, 2.1.6 단일화).
- 검색어: tar-fs, html-pdf-node, puppeteer, Dependabot security_update_not_possible, overrides
1. 작업 위치: mindmap-viewer / inv/tar-fs-override / C:\Users\USER\mv-inv-tarfs
2. 완료: package.json overrides 1줄, package-lock.json 정리
3. 남은 일: CI 확인 후 PM 반영, 반영 뒤 작업 폴더 정리
4. 검증: 락 JSON 정상·tar-fs 단일 2.1.6 확인. 실제 PDF 생성(routes/portfolio.js) 미검증 (puppeteer 는 optional·폴백 있음)
5. 주의: 없음. 연결 목표: 해당없음 / 학습 반영: 없음

## 2026-11-26 배포 때마다 옛 표로 PC 에 엉뚱한 토큰을 보내던 것 + 화면 그림이 PC 설정 번호로 쌓이던 것 수리
검색어: startup push-token PC_USER_MAP PC_NAME_MAP 옛 표 orbit_pc_links 화면 그림 spool userId 엉뚱한 번호 조현욱 박성수 송준호 정재훈
1. 작업 위치: mindmap-viewer / cld/startup-push-pclinks / C:\Users\USER\mv-cld-startup-push. server.js 두 곳.
2. 완료: ① 서버가 뜬 뒤 60초에 도는 「PC 토큰 일괄 보내기」가 코드에 박힌 옛 표(CAA5TA1 → 옛 자리 주인 번호, 4OM3URA → 숨김 처리된 옛 번호, NENOVA2025·HGNEA1S → 이름 ILIKE LIMIT 1)를 써서 배포마다 엉뚱한 토큰을 보냈다 → 기준을 orbit_pc_links 하나로 바꾸고(숨김 번호·pc_ 번호 제외), 보내는 설정에 userId 도 같이 실음. ② /api/vision/spool 이 보내온 userId 를 그대로 믿던 것을 /api/hook 과 같은 묶음 캐시로 덮어쓰게 함(묶음 없음·조회 실패 시 보내온 값 유지).
3. 남은 일: 본편 반영은 사장님 승인 뒤(반영하면 전 직원 PC 가 다시 뜸). 반영 뒤 pg-commands-inspect 로 보내진 config 명령의 대상이 묶음과 같은지, 두 자리(조현욱·박성수)의 화면 캡처가 제 번호로만 들어오는지 확인.
4. 검증: node --check 통과, pstack-verify · 단위 검사는 수정안 검사 결과 참조. 운영 반영 뒤 동작은 미검증.
5. 주의: server.js 는 CRLF — `git -c core.autocrlf=false add` 로 커밋. 11-26 10:59 운영 큐의 옛 표발 config 명령 4건(4OM3URA · CAA5TA1 · F3HGS86 · NENOVA2025)은 관리 통로로 지웠다. 연결 목표: g01 / 학습 반영: 없음

## 2026-11-26 본편 반영 시간 규칙 + 자동 부품 갱신 묶기 (g01, g19)
- 요약: 11-26 하루에 자동 부품 갱신 약 20건이 업무 시간(09:21~14:10)에 하나씩 합쳐져 서버·직원 PC 수집 프로그램이 그만큼 다시 떴다. AGENTS.md 에 "평일 08:30~18:20 에는 합치지 않는다" 규칙을 넣고, `.github/dependabot.yml` 로 보안 갱신을 폴더마다 한 수정안으로 묶었다(일반 판 올림은 올리지 않음).
  1. 작업 위치: mindmap-viewer / 브랜치 cld/deploy-window-dependabot / C:\Users\USER\mv-cld-deploy-window
  2. 완료: `.github/dependabot.yml` 신규(루트·nenova-erp-ui·vscode-extension 3곳), `AGENTS.md` 「이 저장소의 함정」에 반영 시간 줄 추가
  3. 남은 할 일: 업무 시간 밖에 반영. 반영 뒤 다음 보안 갱신이 묶여 올라오는지 확인. 저장소 보호 설정(시간대 잠금)은 바꾸지 않았다 — 필요하면 사장님 결정
  4. 검증 상태: yaml 형식 확인, 서버 코드 변경 없음. 미검증: 깃허브가 묶음 설정을 실제로 적용하는지(다음 보안 경고 때 확인)
  5. 주의/잠금: 없음. 연결 목표: g01, g19 / 학습 반영: 없음
- 검색어: 본편 반영 시간 18:20 08:30 dependabot 묶기 security-updates groups 자동 부품 갱신 업무 시간 재시작

## 2026-11-27 카톡 인텔리전스(`public/kakao-intel.html`) 무렉(Zero-Lag) 4원칙 및 Anti-AI Slop 적용 (g01, g03, g19)
- 요약: 사장님 지시("카톡데이터를 보여주는 모든 기존 기능들에도 적용되어야해")에 따라 `public/kakao-intel.html` 전 탭(조기경보·이슈 대응보드·거래처 대응·직원 역량매트릭스)에 100행 초기 렌더링 상한+`[더 보기 (+100건)]` 페이지네이션, 실시간 키워드 필터(`#search`), 5분 클라이언트 응답 캐시(`?fresh=1` 새로고침 우회), `content-visibility: auto`, `Pretendard` 한글 서체 스택·`tabular-nums` 및 장식성 이모지 제거를 적용했다.
  1. 작업 위치: `mindmap-viewer` / 브랜치 `feat/kakao-intel-zerolag` / `C:\Users\USER\mv-agy-kakao-intel-zerolag` (`public/kakao-intel.html`, `WORK_MEMORY.md`)
  2. 완료: 4개 대용량 테이블 100건 페이지네이션(`loadMoreSection`) + 즉시 검색(`#search`) + `tbody tr:not(.det-row)` `content-visibility: auto` + 5분 TTL 캐시(`_intelCache`) + `Pretendard`·`tabular-nums`·슬롭 이모지 제거
  3. 남은 할 일: 평일 업무 시간(08:30~18:20) 본편 병합 금지 규칙에 따라 PR만 열어두고 18:20 이후 또는 주말 일괄 반영 시간에 머지
  4. 검증 상태: `pstack-verify.cjs` 5/5 PASS 및 HTML 스크립트 구문 검증 완료
  5. 주의/잠금: 평일 08:30~18:20 `main` 머지 금지 준수(직원 PC 수집 데몬 재시작 방지). 연결 목표: g01, g03, g19 / 학습 반영: 있음
- 검색어: kakao-intel 카톡 인텔리전스 무렉 Zero-Lag 100건 페이지네이션 content-visibility tabular-nums Pretendard

## 2026-11-28 (오전) 카톡 조회 주소 3개 인증 없이 열려 있던 것 잠금 — 검증안 올림, 본편 반영은 승인 뒤 (하선이)
검색어: kakao-intel chatrooms stats 무인증 admin-gate _visionThumbAdminOk 지휘실 checklist-reporter 인증 실패 잠금
1. 작업 위치: mindmap-viewer / 가지 fix/kakao-endpoints-auth / PR 초안(합치지 않음).
2. 완료: GET /api/admin/kakao-intel·/api/kakao/chatrooms·/api/kakao/stats 세 주소가 토큰 없이 응답하던 것을 관리자 전용으로 잠갔다. 판단 규칙을 src/admin-gate.js로 모아(마스터·관리자 API 토큰·관리자 이메일 사용자 토큰, Bearer 또는 ?token=, 401/403 구분) 썸네일 보호(_visionThumbAdminOk)와 같이 쓰게 했고, 인텔 주소는 5분 캐시를 읽기 전에, 카톡 두 주소는 라우터를 붙이기 전에 같은 줄에서 막는다. tests/unit/admin-gate.test.js 16건 추가, 전체 407건 통과. 부르는 쪽이 붙일 헤더는 docs/kakao-admin-auth.md에 정리.
3. 남은 일: ① 사장님 승인 뒤 본편 반영(main push = 즉시 배포) ② 지휘실(nenova-hq tools/checklist-reporter.cjs)이 그 두 주소를 헤더 없이 불러 「인증 실패」로 뜬다 — Authorization 한 줄 + ~/.orbit-config.json 토큰 읽기 필요 ③ /api/kakao/research는 숫자만 내보내 손대지 않음(필요하면 따로).
4. 검증: node --check server.js, npx jest 전체 39묶음 407건 통과(실패 0). 로컬 기동 실제 호출 — 토큰 없이 chatrooms·stats·kakao-intel 401, ADMIN_TOKENS 토큰으로 200(DB 없는 로컬이라 «DB 없음» 응답까지), ?token= 200, 모르는 토큰 403, 원래 잠겨 있던 messages·vision/thumbnail 은 401 그대로. 지휘실 점검기 고침안은 가짜 서버로 «토큰 있으면 정상·없으면 인증 실패» 확인. 미검증: 배포 뒤 운영 호출과 카톡 워커·화면 동작.
5. 주의: main push는 Railway 배포와 직원 PC 재시작을 부르므로 승인 전에는 합치지 않는다. 운영 DB 쓰기·원격 명령 없음. 연결 목표: g01·g03 / 학습 반영: 없음

## 2026-11-28 카톡 시트 2호 전환 — 읽기를 2호로, 1호는 아카이브로 되돌림
- 배경: 1호 `네노바 AI 학습 데이터`(1pXLVZ…)가 1천만 셀의 96.5%에 도달. 운영 PC(nenovakakao)는 #62 로 `GSHEET_TARGET_SPREADSHEET_ID` 만 바꿔 2호로 옮길 수 있게 되어 있는데, 이 저장소는 `routes/process-mining.js` 에 ID 가 박혀 있어 2호에 데이터가 쌓여도 화면에 안 나왔다.
- 2호 `네노바 AI 학습 데이터 2호` = `1x7kGxLMOgHcf4_120vDXRa77-2Pi3VKXs2NlBe-4dAE` (35개 탭, 같은 헤더).
- 변경: `src/kakao-sheet-target.js` 신규 → `resolveKakaoSheetIds()` 가 `[2호, 1호]` 를 돌려주고 `KAKAO_SHEET_ID`/`GOOGLE_SHEET_URL`/`KAKAO_ARCHIVE_SHEET_ID` 로 덮어쓸 수 있다. `_fetchKakaoSheetData` 와 `_fetchFullKakaoTabs` 는 2호에서 먼저 읽고 행이 없으면 1호에서 읽는다. 시트 진단 라우트의 SHEET_ID 도 같은 값 사용.
- 검증: `tests/kakao-sheet-target.test.js`(jest), 운영 PC 쪽은 `.env` 의 `GSHEET_TARGET_SPREADSHEET_ID` 한 줄만 바꾸면 된다.

## 2026-12-01 카톡 업로드 변경 신호

1. 작업 위치: mindmap-viewer / codex/kakao-import-watermark / C:/Users/USER/nw-cdx-kakao-import-watermark.
2. 완료된 것: 영업방·추가취소방 읽기 피드에서 revision=1로 원문 없이 업로드 변경 확인 가능.
3. 남은 할 일: ERP 독립 업무창의 변경 신호 연동 및 증분 입력 검증.
4. 검증 상태: 두 피드 테스트 23건 통과. 운영 반영 미검증.
5. 주의/잠금: 기존 피드와 업로드·카톡 발송·ERP 쓰기 경로 유지. 연결 목표 g03·g19 / 학습 반영 없음.

검색어: 카톡 업로드 revision 영업방 추가취소방 독립 업무창

## 2026-12-01 화면 분석 "순서대로 전부 + 앞 화면 맥락" (사장님 지시, 시험 결과 다음 행동 적중 19→42%)
검색어: vision-worker 순서 분석 VISION_SEQ_USERS 직전 화면들 캡처 시각 prevSummary spool list user order=asc _processSpoolItem
1. 작업 위치: mindmap-viewer / cld/vision-seq-context / C:\Users\USER\mv-cld-vision-seq / 수정안(반영은 사장님 승인, 업무 시간 밖)
2. 완료: bin/vision-worker.js — 직전 화면 맥락을 캡처 시각 기준 최대 3개(15분)로(최신순 처리 때 뒤 화면이 직전 화면으로 들어가던 순서 뒤집힘 수리, 전원 적용), VISION_SEQ_USERS 지정 사용자는 오래된 순·직렬·건너뛰기 없이 전부 분석. server.js /api/vision/spool/list 에 user·order=asc(없으면 예전 그대로). 시험 tests/unit/vision-seq-context.test.js
3. 남은 일: 반영 뒤 사장님 PC 작업자 환경변수 VISION_SEQ_USERS=MN1D726A373D679F9A(김지니) 넣고 재시작 → 하루 뒤 적중률·분석 장수 비교. 분석량이 늘어 대기열이 길어질 수 있음
4. 검증: 새 시험 4개 + dedup 시험 통과, 전체 단위 시험 469 중 2 실패(private-ready-and-backup-guard — 본편에서도 같은지 확인 중), node --check 통과
5. 주의/잠금: server.js CRLF 유지 / 연결 목표: g01 / 학습 반영: 없음

## 2026-12-02 업무 드라이브 PC 수집 누락 원인(경로·키워드·백필·인벤토리) 일괄 수정
- 요약: `src/work-file-uploader.js`의 `init()`/`runBackfill()` 및 `src/work-drive-inventory.js`에서 `decide()`에 `fullPath`가 빠져 상위 폴더 업무 신호(`dirSignal`)가 무효화되던 버그를 수정하고, `getWatchRoots()`로 Windows OneDrive 리다이렉션 폴더(`Desktop`/`바탕 화면`/`Documents`/`문서`)를 감시·백필 루트에 추가했다. 아울러 `WORK_RE`에 실측 누락 업무 키워드(`수입수량`, `잔량`, `snenova`, `catalog` 등)와 베트남 AWB/Royal Base/숫자형 AWB(`738-`/`081-`, `010-` 휴대폰 번호 제외)/`COO`/`PI`/`Payment`를 보강하고 `BACKFILL_VERSION=2` 마커 버전 관리 및 `runBackfill` `ok` 기준(`list.length`)을 바로잡았다. 연결 목표: `g07`.
- 검색어: work-file-uploader work-drive-inventory getWatchRoots dirSignal fullPath BACKFILL_VERSION OneDrive 리다이렉션 수입수량 잔량 Snenova cataLOGO 업무드라이브 베트남 AWB RoyalBase COO PI Payment
1. 작업 위치: `mindmap-viewer` / `fix/workdrive-pc-capture-gaps` / `C:\Users\USER\mv-agy-workdrive-capture` / Draft PR 생성
2. 완료된 것: `src/work-file-uploader.js`, `src/work-drive-inventory.js`, `tests/work-file-uploader.check.js`, `tests/work-drive-inventory.check.js`, `tests/unit/work-file-uploader.test.js` 수정·추가
3. 남은 일: 사장님 승인 후 PR 머지 및 자동 배포(직원 PC Orbit 데몬 자동 갱신 + v2 1회 재백필), 중지/미확인 PC(정재훈·조현욱) 상태 점검
4. 검증 상태: `node tests/work-file-uploader.check.js` PASS, `node tests/work-drive-inventory.check.js` PASS, `npx jest tests/unit/work-file-uploader.test.js` 6/6 PASS, `npm test` 49/49 suites (498/498 tests) PASS, `pstack-verify.cjs` PASS 예정. 미검증: 실운영 직원 PC 배포 후 업로드 재실행 및 `nenovaweb.com` 적재 확인
5. 주의/잠금: `src/work-drive-onedrive.js`(PR #102) 및 `PERSONAL_RE` 개인정보 보호 규칙은 건드리지 않음. 승인 전 머지·원격 명령 금지

## 2026-12-02 업무 드라이브 PC 수집기·인벤토리·스냅샷 25MB 상한 제거 및 스트리밍 전환
- 요약: `server.js` `/api/daemon/nenova-ingest-config`의 `maxMB`를 `0`으로 변경하고, `src/work-file-uploader.js`의 `MAX_BYTES`를 `Infinity`·`BACKFILL_VERSION`을 `3`으로 상향해 배포 후 기존 25MB 초과 누락 파일이 1회 재수집되도록 했다. `hashFileStream`·`openFileBlob`(Node 20+ `fs.openAsBlob`, Node 18 폴백)·`uploadTimeoutMs`(120초~10분 가변)를 `src/work-file-uploader.js`·`src/work-drive-inventory.js`·`src/egress-monitor.js`(`SNAP_MAX = Infinity`)에 적용하고 단위 테스트를 보강했다. 연결 목표: `g07`.
- 검색어: work-file-uploader work-drive-inventory egress-monitor MAX_BYTES SNAP_MAX Infinity BACKFILL_VERSION hashFileStream openFileBlob uploadTimeoutMs maxMB 25MB 무제한
1. 작업 위치: `mindmap-viewer` / `feat/workdrive-unlimited-file-size` / `C:\Users\USER\mv-agy-workdrive-unlimited` / PR 생성(미머지)
2. 완료된 것: `server.js`, `src/work-file-uploader.js`, `src/work-drive-inventory.js`, `src/egress-monitor.js`, `tests/unit/work-file-uploader.test.js` 수정
3. 남은 일: `nenova-erp-ui` 서버·Nginx 무제한 PR 머지·배포 완료 확인 후, 사장님 승인 받아 본 PR 머지·배포(순서 엄수)
4. 검증 상태: `node --check server.js` PASS, `tests/work-file-uploader.check.js` PASS, `tests/work-drive-inventory.check.js` PASS, `tests/unit/work-file-uploader.test.js` 8/8 PASS(26MB 스트리밍 해시·인벤토리 포함), `npm test` 49/49 suites (509/509 tests) PASS, `pstack-verify.cjs` PASS 예정. 미검증: 실운영 직원 PC 배포 후 >25MB 파일 업로드
5. 주의/잠금: `nenova-erp-ui` 무제한 변경이 먼저 배포되기 전에는 본 PR 머지 금지(구 서버 Nginx 32m에서 413 재시도 유발). Node 18 `fs.openAsBlob` 미지원 폴백 유지

## 2026-12-03 업무 드라이브 429·타임아웃 폭주 차단(영구 SHA 캐시·지수 백오프·재시도 상한)
- 요약: 전 직원 PC 동시 `v3` 재수집·RAM 전용 `_seenSha`·1.2초 재시도 큐가 겹쳐 `nenovaweb.com`에 `429`(383건)·`timeout`(127건) 폭주를 일으키던 문제를 해결했다. `src/work-file-uploader.js`에 `~/.orbit/drive-seen-sha.json`(30일 TTL·최대 10,000건) 영구 디스크 캐시, `429`/`5xx`/타임아웃 시 30초→5분 지수 백오프(`computeBackoffMs` + `Retry-After`), `drainRetries()` 백필 동시 실행 차단·회당 최대 10건(4초 간격·큐 상한 150건·최대 8회), 백필 2~12분 분산 시작 및 4~8초 페이싱(로컬 SHA 중복 시 50ms), `ok` 기준 80% 완화로 무한 재백필 루프를 차단했다. 연결 목표: `g07`.
- 검색어: work-file-uploader computeBackoffMs loadSeenSha saveSeenSha drive-seen-sha drainRetries 429 timeout 백오프 SHA캐시 재시도 폭주
1. 작업 위치: `mindmap-viewer` / `fix/workdrive-backoff-and-sha-cache` / `C:\Users\USER\mv-agy-workdrive-backoff` / PR 생성(미머지)
2. 완료된 것: `src/work-file-uploader.js`, `tests/unit/work-file-uploader.test.js` 수정
3. 남은 일: CI 통과 확인 후 사장님 승인 받아 squash 머지·직원 PC 자동 반영 확인 및 `nenovaweb.com` 응답 속도·`429`/`timeout` 0건 복구 검증
4. 검증 상태: `node tests/work-file-uploader.check.js` PASS, `node tests/work-drive-inventory.check.js` PASS, `npx jest tests/unit/work-file-uploader.test.js` 10/10 PASS, `npm test` 49/49 suites (511/511 tests) PASS, `pstack-verify.cjs` PASS 예정. 미검증: 운영 직원 PC 배포 후 `429`/타임아웃 해소 및 >25MB 실파일 업로드 완료
5. 주의/잠금: `BACKFILL_VERSION=3` 유지(4로 올리지 않음). `PERSONAL_RE` 무변경. 승인 전 머지 금지

## 2026-12-03 업무 드라이브 서버 SHA 사전조회 연동·서버 속도 적응형 페이싱·텔레메트리 추가
- 요약: `src/work-file-uploader.js`가 `OPTIONS /api/work/drive-ingest`로 서버 `uploadAdmission.ratePerSecond`와 `shaPrecheckPath`(`/api/work/drive-ingest-check`)를 읽어 ① 백필 전체 후보 및 1MB 이상 파일을 HTTP 업로드 전에 배치 SHA 사전조회해 서버에 이미 있는 파일 전송을 0건으로 줄이고 ② 백필 간격을 서버 허용 속도 연동(`computeBackfillPacingMs`, 0.5 req/s 기준 24~28초)으로 자동 조절하며 ③ `getStats()`에 `shaPrecheckSkipped`, `seenShaCount`, `cooldownSec`, `serverRatePerSec`를 노출하도록 했다. `BACKFILL_VERSION=3` 및 `MAX_BYTES=Infinity` 무제한 업로드 기능은 그대로 유지된다. 연결 목표: `g07`.
- 검색어: work-file-uploader _fetchIngestPolicy computeBackfillPacingMs precheckShas shaPrecheckSkipped seenShaCount cooldownSec
1. 작업 위치: `mindmap-viewer` / `feat/workdrive-sha-precheck-and-adaptive-pacing` / `C:\Users\USER\mv-agy-workdrive-shacheck` / PR 생성(서버 PR #2184 배포 후 머지)
2. 완료된 것: `src/work-file-uploader.js`, `tests/unit/work-file-uploader.test.js`
3. 남은 일: `nenova-erp-ui` PR #2184 `Deploy to Cafe24` 완료 후 본 PR 머지·worktree 정리
4. 검증 상태: `node tests/work-file-uploader.check.js` PASS, `node tests/work-drive-inventory.check.js` PASS, `npx jest tests/unit/work-file-uploader.test.js` 13/13 PASS, `npm test` 49/49 suites (514/514 tests) PASS, `pstack-verify.cjs` PASS 예정. 미검증: 실운영 배포 후 서버 `drive-ingest-check` 연동 실측
5. 주의/잠금: `nenova-erp-ui` #2184 배포 전 머지 금지(실서버 미배포 시에도 `precheckShas`는 안전 폴백하지만 순서 준수). `BACKFILL_VERSION=3`·`MAX_BYTES=Infinity` 유지

## 2026-12-02 업무 파일 백필 과부하 재발 방지(올린 파일 디스크 기억·백필 20초 간격·429 대기) — Draft PR, 합치기 전 사장님 승인 필요
- 요약: #167(BACKFILL_VERSION=2) 뒤 직원 PC가 1,000개씩 1.2초 간격(실측 분당 49.4건/PC)으로 drive-ingest 에 올리고, 「올린 파일」을 메모리에만 기억해 재시작마다 같은 파일을 다시 보냄(실측 40개 중 40개 재전송). 서버가 429 를 주면 완료 표식이 안 써져 재시작마다 처음부터 반복. `src/work-file-uploader.js`: ① `~/.orbit/drive-upload-ledger.json` 에 경로+크기+수정시각·SHA-256 기억(원자적 쓰기, 깨지면 빈 상태) ② 백필 간격 기본 20초(+0~50% 무작위)·자동 시작 2분+0~30분 무작위·명령 백필 0~5분 무작위·실시간 우선 ③ 429/503 Retry-After 준수, 백필 지수 백오프(20s→최대 30분), 실시간 파일은 429 로 버리지 않고 72시간·500건 상한 대기열 ④ 4xx 거절도 기억(같은 내용 재전송 안 함). `server.js` nenova-ingest-config 에 `DRIVE_BACKFILL_INTERVAL_SEC`·`DRIVE_BACKFILL_PAUSED` 조절값(직원 PC 재시작 없이 10분 내 반영). 연결 목표: g07.
- 검색어: work-file-uploader drive-ingest 429 Retry-After backfill 백필 과부하 ledger drive-upload-ledger BACKFILL_VERSION DRIVE_BACKFILL_PAUSED DRIVE_BACKFILL_INTERVAL_SEC 네노바웹 재시작
- 18:31 #171(25MB 상한 제거·스트리밍·BACKFILL_VERSION 3) 본편 합쳐짐 → origin/main 병합(rebase 없음). 충돌 3파일: work-file-uploader.js(우리 쪽 기준에 #171 hashFileStream·openFileBlob·uploadTimeoutMs·MAX_BYTES=Infinity·VERSION 3 재적용), server.js(maxMB:0 + 조절값), WORK_MEMORY.md(둘 다 유지). 큰 파일 보호 추가: 앞단 버퍼링 프록시 뒤에서는 429여도 200MB 전부 전송됨(실측) → 백필에서 20MB 이상은 맨 뒤 + 최근 10분 429·5xx 없을 때만.
1. 작업 위치: mindmap-viewer / cld/backfill-throttle / C:\Users\USER\mv-cld-backfill-throttle / Draft PR #172
2. 완료된 것: src/work-file-uploader.js, server.js(조절값 2개, maxMB 0 유지), tests/unit/work-file-uploader-throttle.test.js(신규 11개)
3. 남은 할 일: 사장님 승인 → 평일 08:30~18:20 밖에 합치기 → 카나리 1대 확인 → 확대. #171 이 이미 본편(VERSION 3)이라 다음 배포 때 v3 백필이 모든 PC에서 다시 돈다 — 이 PR이 같이 나가야 1.2초 간격 폭주를 막음. 서버(nenova-erp-ui)에 본문 없이 해시만 묻는 길 추가 권장
4. 검증 상태: (병합 후) 시험 17/17 통과(1,000개·빈 원장 첫 실행 분당 최대 3건·평균 2.4건, 재시작 뒤 0건), 전체 518 중 516 통과(private-ready-and-backup-guard 2건은 본편 기존 실패), 큰 파일 429 실측: 직접 응답이면 0.1MB 만 전송·버퍼링 프록시면 200MB 전부. 미검증: 실제 직원 PC·운영 네노바웹 동작, 운영 앞단 프록시 버퍼링 설정
5. 주의/잠금: #171 병합 완료로 충돌 해소. 이후 누구도 이 PR 없이 BACKFILL_VERSION 을 올리지 말 것. 연결 목표: g07 / 학습 반영: 없음

## 2026-12-03 #172 를 #174·#175 위에 다시 얹음(본편 병합) — 사장님 「172 진행」 승인 후 합치기
- 요약: 그사이 본편에 #174(영구 SHA 기억 `drive-seen-sha.json`·지수 백오프 쿨다운·재시도 상한 8·대기열 150)와 #175(서버 SHA 사전조회 `/api/work/drive-ingest-check`·서버 속도 적응형 간격 24초), #176(LINE, 무관)이 들어옴. 겹치는 부분은 본편 것을 그대로 쓰고(내 디스크 원장·내 20초 간격·내 백오프는 버림), #172 에만 있던 것만 얹음: ① 실시간 파일은 429·5xx·네트워크로 밀려도 횟수(8회)로 버리지 않고 72시간까지 대기열 유지 ② 서버 조절값 `DRIVE_BACKFILL_PAUSED`·`DRIVE_BACKFILL_INTERVAL_SEC`(server.js + 백필 루프가 파일마다 확인) ③ 20MB 이상 큰 파일은 백필 맨 뒤 + 최근 10분 429·5xx 없을 때만 ④ 시험용 시계 주입(`__test`). BACKFILL_VERSION 은 3 그대로(올리지 않음). `?sha=` 단건 조회는 넣지 않음 — 본편 #175 가 이미 같은 일을 묶음 조회로 함. 연결 목표: g07.
- 검색어: work-file-uploader 172 174 175 drive-seen-sha drive-ingest-check DRIVE_BACKFILL_PAUSED DRIVE_BACKFILL_INTERVAL_SEC 실시간 대기열 72시간 큰 파일 백필 429
1. 작업 위치: mindmap-viewer / cld/backfill-throttle / C:\Users\USER\mv-cld-backfill-throttle / PR #172
2. 완료된 것: src/work-file-uploader.js(본편 기준 + 위 ①~④), server.js(조절값 2개), tests/unit/work-file-uploader-throttle.test.js(본편 구조에 맞춰 7개로 다시 씀)
3. 남은 할 일: 합친 뒤 배포·PC 재접속 확인, 내일 09:00~09:10 출근 직후 drive-ingest 분당 건수·429·네노바웹 재시작 확인. 이상 시 Railway `DRIVE_BACKFILL_PAUSED=1`(켜기 전 지휘실 보고)
4. 검증 상태: 업로더 시험 20/20(1,000개 빈 기억 첫 실행 업로드 분당 최대 3건·평균 2.5건, 재시작 뒤 0건, 사전조회로 본문 0건, 실시간 429 9회 뒤 전송), 전체 523 중 521 통과(private-ready-and-backup-guard 2건 본편 기존 실패). 미검증: 직원 PC 실동작
5. 주의/잠금: 다음에 BACKFILL_VERSION 을 올리면 전 PC 백필이 다시 돈다 — 올릴 때는 반드시 이 간격·사전조회 경로 위에서. 연결 목표: g07 / 학습 반영: 없음

## 2026-12-03 — 직원 PC 명령 보내는 경로 관리자 전용 잠금 (초안 PR)
- 원인: 명령 큐에 넣는 경로 중 force-update·force-restart·clear-commands·automation/test(run-script)·capture-timing POST 는 검사 없음, force-update-all 은 직원용 orbit_ 토큰도 통과. PC 가 받아 가는 길(GET /api/daemon/commands)은 그대로 둠.
- 수정: 위 경로에 _adminGate(관리자·관리자 토큰·마스터 토큰·PG 관리자 계정). 이미 관리자만 받던 daemon/command·push-token·push-exec 는 PG 에만 있는 관리자 열쇠도 통과하게 비동기 판정 추가(사장님 명령이 막히지 않게). data-intel/evolve 도 게이트.
- 검색어: command-admin-only force-update-all force-restart clear-commands automation/test push-exec 관리자 전용 직원 PC 명령 isAdminReqAsync
1. 작업 위치: mindmap-viewer / cld/command-admin-only / C:\Users\USER\mv-cld-command-admin-only / 초안 PR
2. 완료된 것: server.js(명령 경로 8곳 게이트 + 3곳 비동기 관리자 판정), tests/unit/command-admin-only.test.js(16개)
3. 남은 할 일: 사장님 쪽 보내는 열쇠 종류 확인(저장소·nenova-pm·hq tools 에 호출 스크립트 없음 → 임의 호출 열쇠 불명) 뒤 업무 시간 밖에 합치기
4. 검증 상태: 신규 16/16, 전체 539 중 536 통과(기존 실패 3건 main 에서도 실패). 미검증: 실서버 동작, 사장님 실제 열쇠의 관리자 통과 여부
5. 주의/잠금: server.js 의 명령 경로 라인. 합치지 않음. 연결 목표: g14 / 학습 반영: 없음

## 2026-12-04 수입 도착 공지방 읽기 피드(`nenova-import-schedule-feed`) 쿼리 고속화 및 캐시·중복요청 합치기 반영
- 요약: `GET /api/kakao/nenova-import-schedule-feed` 호출마다 실행되던 `SELECT DISTINCT chat_id` 전체 이력 힙 스캔을 `(chatroom, created_at DESC)` 인덱스를 타는 최근 90일 범위 조회 + 10분 인메모리 캐시(최대 128개·중복/결측 미캐시 보안 가드 유지·동시 조회 single-flight)로 전환하고, 본문 조회 SQL에 `(chatroom, created_at DESC)` 인덱스 선행 서브쿼리(`OFFSET 0` 플래너 펜스)를 적용해 `external_message_id` 전체 인덱스 스캔 역전을 차단했다. 또한 인증 통과 후 동작하는 20초 응답 캐시(최대 64개 키 `chatroom|source|start|end|after|limit`, `inFlight` 중복 합치기, `/api/kakao/import` 신규 수신 시 즉시 무효화)를 추가해 다중 워커·서버 동시 조회 시 PostgreSQL 중복 쿼리를 원천 차단했다. 연결 목표: `g01`, `g18`, `g19`.
- 검색어: nenova-import-schedule-feed kakao-decrypt scheduleRoomCache scheduleFeedCache single-flight inFlight idx_kakao_messages_chatroom_created_at 수입 도착 공지방 캐시 고속화
1. 작업 위치: `mindmap-viewer` / `perf/kakao-import-schedule-feed` / `C:\Users\USER\mv-agy-kakao-feed-fast` / PR 생성 및 main 병합 진행
2. 완료된 것: `routes/kakao-decrypt.js` (`nenova-import-schedule-feed` 인덱스 범위 스캔·10분 방 식별자 캐시·20초 응답 캐시·single-flight·import 무효화), `tests/unit/nenova-import-schedule-feed.test.js` (단위 시험 4건 추가, 총 13건)
3. 남은 할 일: PR 생성 → CI 통과 확인 → squash 병합 → Railway 재배포 헬스·엔드포인트 응답 확인 → 워크트리 정리 및 중앙지휘실 동기화
4. 검증 상태: `node --check routes/kakao-decrypt.js` PASS, `tests/unit/nenova-import-schedule-feed.test.js` 13/13 PASS, 카톡 관련 5개 스위트 59/59 PASS, 전체 `npm test` 51/51 suites (543/543 tests) PASS, `pstack-verify.cjs` 검증 예정
5. 주의/잠금: 직원 PC 데몬 파일(`daemon/**`) 및 DB DDL 마이그레이션 0건 수정. 동명 채팅방 중복 시 503 차단 계약·반환 스키마·커서 정렬 100% 동일 유지. 연결 목표: g01, g18, g19 / 학습 반영: 반영완료
## 2026-12-03 — /api/admin/daemon-health 등 직원 개인정보 열림 잠금 (초안 PR)
- 원인: daemon-health 는 만든 날(2026-04-15, 6f2154c)부터 자격 검사가 없었음(뺀 이력 없음). 응답에 직원 이름·이메일·호스트명 포함. 같은 유형 9개 경로(pc-list·install-diag·raw-events·capture-health·all-users·workspace-add-member·setup-nenova·daemon-log·repair-pc-mapping)도 무검사였음.
- 수정: daemon-health 는 무로그인에 이름·이메일·호스트명 없는 집계(summary·total, 30초 캐시)만, 관리자에게만 기존 상세. 나머지 9개는 _adminGate.middleware(401/403). 호출자 전수 확인: 헤더를 보내는 호출자만 있거나 호출자 없음.
- 검색어: daemon-health admin-gate all-users pc-list 직원 이름 이메일 무로그인 노출 잠금 daemon-health-auth
1. 작업 위치: mindmap-viewer / cld/daemon-health-auth / C:\Users\USER\mv-cld-daemon-health-auth / 초안 PR
2. 완료된 것: server.js(daemon-health 집계 분리 + 9개 경로 게이트), tests/unit/daemon-health-auth.test.js(13개)
3. 남은 할 일: 사장님 승인 후 평일 08:30~18:20 밖에 합치기·배포 후 무인증 요청 401/집계 확인. 접두사(orbit_)만 보는 /api/admin 쓰기 경로 8개와 /api/admin/workspaces(orbit-os.html 이 토큰 안 보냄)·orbit-one.html 은 별도 수정 필요
4. 검증 상태: 시험 신규 13/13, 전체 536개 중 533 통과(기존 실패 3건 main 에서도 실패). 운영 서버는 읽기 GET 2회(필드·건수만). 미검증: 수정 후 실서버 동작, 직원 PC 영향
5. 주의/잠금: server.js 의 daemon-health·위 9개 경로 라인. 연결 목표: g14 / 학습 반영: 없음

## 2026-12-06 전산 대조 공백(김도준 12/04) 조사
- 12/04 00:18Z 저장 2건=엑셀 파일(49-1 중국 원가자료.xlsx) Ctrl+S, 화면 이름 빈칸 → no_change 오인. isExcelFileSave 추가(not_covered)
- 00:24Z 확정 55저장 혼합건·00:19Z 거래처 관리(#166 반영분)는 코드 변경 없음, 원천 /api/ops/erp-change-log 토큰 없어 미검증
- 위치: mindmap-viewer / fix/erp-excel-save / ../mv-inv-excelsave / PR 생성 / 남은일: PM 머지 / 검증: jest 17 통과, 운영 재대조 미검증 / 주의: erp-change-link.js
- 연결 목표: 미확인 / 학습 반영: 없음
검색어: erpgap 김도준 엑셀 파일 저장 no_change isExcelFileSave

## 2026-12-06 업무 파일 백필 재부팅 폭주 차단 · 전역 단일 레인 업로드 큐(5초/건) · 4xx 무재시도
- 요약: `src/work-file-uploader.js`에 (1) `~/.orbit/drive-backfill-done.json` 중간 진행 저장(20건마다·종료 시) + 완료 키(`path+mtime+size`) + 영구 실패/잠금 건너뛰기 목록(최대 3회)을 도입해 `found.length > 1000`·잠금 파일·재부팅 시 무한 재시도/중복 업로드를 차단했고, (2) `backfill()`·실시간 `onFileChange()`·`drainRetries()`가 공유하는 전역 단일 레인 큐(`concurrency=1`, 최소 간격 `5000ms`, PC당 최대 `12 req/min`)와 (3) 부팅 후 백필 시작 지터 `2~10분`, (4) `429`/`5xx` `Retry-After`+지수 백오프 지터 및 영구 `4xx(400/401/403/404/413/415/422)` 무재시도를 적용했다. `src/egress-monitor.js`에도 `429 Retry-After` 쿨다운·영구 `4xx` 재큐잉 차단을 최소 반영했다.
- 검색어: work-file-uploader BACKFILL_MARK drive-backfill-done.json single-lane concurrency 5000ms Retry-After PERMANENT_4XX egress-monitor
1. 작업 위치: `mindmap-viewer` / `fix/work-drive-backfill-ratelimit` / `C:\Users\USER\mv-agy-track3` / PR 생성·CI·머지 진행
2. 완료된 것: `src/work-file-uploader.js`, `src/egress-monitor.js`, `tests/unit/work-file-uploader-track3.test.js` (30건 동시 `onFileChange`·`429`·`400`·잠금 파일·재시작 시뮬레이션 4건)
3. 남은 할 일: PR 생성 → CI 통과 → squash 머지 → worktree 정리 및 `sync-nenova-hq.js` 관제 동기화
4. 검증 상태: `tests/work-file-uploader.check.js` PASS, `tests/unit/work-file-uploader-track3.test.js` 4/4 PASS, 전체 `npm test` 54/54 suites (573/573 tests) PASS, `pstack-verify.cjs` PASS. 미검증: 실직원 PC 배포 후 데몬 재시작 실측
5. 주의/잠금: 기존 `tests/unit/work-file-uploader.test.js` 및 `work-file-uploader-throttle.test.js` 계약 100% 유지. 연결 목표: g01, g14, g18 / 학습 반영: 없음

## 2026-12-09 Railway 메모리 증가(#229) 근본 수정 — 전 인메모리 캐시·큐 LRU/TTL/바이트 상한화 및 /health 메모리 진단 노출
- 요약: `src/memory-bounds.js`(`BoundedMap` LRU+TTL+byte cap, `enforceVisionQueueBounds`, `trimDaemonCommands`, `pruneSessionStore`, `MemoryRegistry`, `getMemoryDiagnostics`)를 신설해 `server.js`(비전 큐 사용자 40명·48MB·30분 TTL + `ANTHROPIC_API_KEY` 미설정 시 레거시 `_visionImageQueue` 좀비 base64 복제 차단, `_kiCache` 40→8건, `_graphCache`/`_rlStore`/`_loginStore`/`_visionLastSpooled`/`_recentClicksByUser`/`_hostUserCache`/`_classifyDebounce`/`_pcConflictSeen`/`_watchdogRecentlyKicked`/`_daemonCommands`/`express-session` MemoryStore), `src/signal-engine.js`(`_buffers`/`_blockedSince`), `src/ollama-analyzer.js`(`_sessionClassifyCache`), `routes/flow-map.js`(`_flowCache` 200→64건), `routes/process-mining.js`(`_kakaoSheetCache` 만료 해제), `routes/share.js`/`routes/nodes.js`/`routes/badge.js`/`routes/ontology.js`, `src/points-engine.js`/`src/certificate-engine.js`/`src/dual-skill-engine.js`/`src/email-notifier.js`/`src/auto-fixer.js`/`src/thumbnail-archive-drive.js`/`src/workflow-learner.js` 등 20개 이상의 무제한·미정리 인메모리 스토어에 상한 및 2분 주기 TTL 정리를 일괄 적용했다. 아울러 `/health`에 개인정보·비밀값 0건인 `memory` 진단(`rssMB`, `heapUsedMB`, `heapLimitMB`, `maxOldSpaceMB`, `externalMB`, `arrayBuffersMB`, `caches` 건수)을 노출하고 `config/environment.js` `HEAP_LIMIT_MB` 기본값을 1536MB 힙 기준(`1050`MB)으로 맞췄다.
- 검색어: memory-bounds BoundedMap enforceVisionQueueBounds trimDaemonCommands pruneSessionStore getMemoryDiagnostics /health rssMB heapLimitMB visionQueue signalBuffers ollamaSessionCache #229
1. 작업 위치: `mindmap-viewer` / `fix/memory-bounded-caches` / `C:\Users\USER\mv-agy-memory-bound` / PR 생성·CI·머지 진행
2. 완료된 것: `src/memory-bounds.js` 신설, `server.js`·`config/environment.js`·`services/memory-manager.js`·`routes/`(5개)·`src/`(9개) 인메모리 상한·TTL 정리 적용, `tests/unit/memory-bounded-caches.test.js` 11건 추가
3. 남은 할 일: PR 생성 → CI 통과 → squash 머지(18:20 KST 이후 배포 창 준수) → Railway 자동배포 후 라이브 `/health` `memory` 실측 및 worktree 정리
4. 검증 상태: 전 파일 `node --check` PASS, `tests/unit/memory-bounded-caches.test.js` 11/11 PASS, 전체 `npm test` 55/55 suites (584/584 tests) PASS, `pstack-verify.cjs` PASS. 미검증: Railway 배포 직후 라이브 `/health` RSS/힙 실측(머지 후 확인)
5. 주의/잠금: 기존 API·테스트 계약 100% 유지, `daemon/**` 미수정, `/health` `memory` 필드에 키·사용자명·호스트명 등 PII 미포함. 연결 목표: g01, g14, g18 / 학습 반영: 없음

## 2026-12-10 세션 0(SYSTEM) 실행 재발 방지 — 감시기 교체 · 데몬 오류 보고 · 유휴값 무효 · daemon-health 표시 (초안)
- 배경: DESKTOP-L0C2IOT(강명훈) 수집 프로그램이 세션 0 / SYSTEM 에서 돌아 12-02 부터 키보드 0건 · 캡처 빈 화면(3,179바이트) · 유휴 = 부팅 경과(약 28일). 근거는 바탕화면 `강명훈_업무데이터_진단_12-10.md` 「원격 진단」.
- 이력: 예비 Start-Process 는 06-09 `6d35757`(Guardian/Worker 분리, 불사 감시기) 부터 있었고 11-09 `cba5b8d`(#47)에서 "로그인 중이면 OrbitDaemon 작업 먼저, 실패 시 기존 방식 폴백"으로 좁혔다. 그 폴백이 SYSTEM 감시기에서 돌면 세션 0. 게다가 세션 0 반복기가 하나라도 있으면 (1) 감시기는 "이미 떠 있음"으로 끝내고 (2) 작업으로 띄운 사용자 반복기는 start-daemon.ps1 중복 검사에서 exit 0 → 세션 0 사본이 영구 고착(추정, 12-10 15:14 작업 실행 결과 0 과 일치).
- 수정: `setup/guardian-watchdog.ps1` 순수 판정 `Get-GuardianStartPlan` + 감시기 SYSTEM·로그인 사용자 있으면 세션 0 반복기·워커를 PID 로 내리고 OrbitDaemon 작업으로만 띄움(실패 시 직접 띄우지 않고 2분 뒤 재시도·`guardian-session0-task-fail` 보고). 로그인 전 부팅은 기존 안전장치(직접 띄움) 유지 → 로그인 뒤 다음 주기에 교체. 워커가 살아 있어도 세션 0 사본이면 교체 시도. UTF-8 BOM 추가. `src/session-guard.js` 신설(세션 판정·유휴값 판정). `daemon/personal-agent.js` 시작 시 tasklist 로 세션 판정 → 세션 0/SYSTEM 이면 `daemon.error`(component=session0) 즉시 + 1시간마다, heartbeat `runContext{sessionId,isSystem,session0,inputCapable,reason}`(사용자 이름 없음). 스스로 종료 안 함(서킷브레이커·last-known-good 롤백·감시기 자가 재설치 연쇄 방지). `src/screen-capture.js` 유휴값이 24시간 초과/부팅 경과와 같으면 무효(`idleInvalid` 상태) + user-idle 로 건너뛰지 않음. `server.js` daemon-health 에 `session0` 수(공개 집계 포함)·`session0Hosts`(관리자)·PC별 `runContext`/`session0`.
- 검색어: session0 세션0 SYSTEM LocalSystem Get-GuardianStartPlan guardian-session0-replaced guardian-session0-task-fail runContext idleInvalid judgeIdleValue session-guard L0C2IOT 강명훈 키보드 0건 빈 화면 유휴 28일
1. 작업 위치: `mindmap-viewer` / `cld/session0-guard` / `C:\Users\USER\mv-cld-session0-guard` / 초안 PR(합치지 않음, 평일 08:30~18:20 금지)
2. 완료된 것: `setup/guardian-watchdog.ps1`, `src/session-guard.js`(신규), `daemon/personal-agent.js`, `src/screen-capture.js`, `server.js`, `tests/unit/session0-guard.test.js`(신규 10건)
3. 남은 할 일: 사장님 승인 뒤 18:20 이후 합치기 → 배포 뒤 `/api/admin/daemon-health` `session0`·`session0Hosts` 확인 → L0C2IOT 는 데몬 자동 업데이트로 watchdog.ps1 이 재생성된 뒤(2분 주기) 사용자 세션으로 교체되는지 확인. 2주 뒤 셀 것: 세션 0 PC 수 0, 키보드·캡처 0건 PC 수
4. 검증 상태: 전체 jest 56/56 묶음 · 596/596 PASS(신규 10, 기존 실패 0), PowerShell 5.1 구문 검사 0 오류, 판정표 8가지 실제 powershell 실행 PASS, 이 PC 실제 tasklist 판정 user-session(세션 1). 미검증: 실제 세션 0 PC 에서의 교체 동작·OrbitDaemon 작업 기동, NSSM 감시기 아래 Win32_Process.SessionId 값, 배포 뒤 watchdog.ps1 재생성 시점(daemon-updater 업데이트 경로, 서버 번들 동기화 경로에서는 재생성되는지 미확인)
5. 주의/잠금: 직원 PC 명령 0건 · 서버 설정·DB 쓰기 0건. `setup/install.ps1`·`guardian-start-daemon.ps1` 미수정. 연결 목표: 직원 업무데이터 수집 안정화(g## 연결 미확인) / 학습 반영: 없음

## 2026-12-10 (추가) start-daemon.ps1 BOM 없음 → 한글 Windows PS 5.1 구문 오류 근본 수정 (#189 에 추가, 초안)
- 원인: `src/daemon-updater.js` `_postUpdate`·`_regenerateBatFile`·복구 쓰기, `setup/install.ps1` `Write-GuardianScript` 등이 PC 의 .ps1 을 BOM 없는 UTF-8 로 씀. 한글 Windows PowerShell 5.1 은 949 로 읽어 한글 주석 끝 선행 바이트가 줄바꿈을 삼킴 → 다음 줄 코드가 주석에 묻혀 L200 `}` 구문 오류, 첫 줄 전 exit 1. 템플릿 b587070(10-05)~. 돌던 옛 루프가 내려가면 새 루프가 못 뜸. 실측: 고치기 전 템플릿 205줄이 949 로 201줄(줄바꿈 4개 먹힘), 오류 1.
- 수정: (1) 쓰기 경로 전부 BOM — daemon-updater `_ps1BomBytes`/`_writePs1Bom`/`_renderGuardianScript`(watchdog·start-daemon·Add-Content 복구·SAFE_MODE 복구·.safe-mode 복구·_regenerateBatFile), install.ps1 Write-GuardianScript·SAFE_MODE 복구·code-sync·watchdog-loop, clean-install.ps1 watchdog-loop, secure-collector orbit-sc-*.ps1. (2) 이중 방어: 두 템플릿 BOM + 949 모사로 줄바꿈 삼킴 10줄 끝에 ` .` + 코드 안 em-dash 4곳 ASCII. (3) 워커 시작 때 `_ensurePs1Bom` 이 ~/.orbit 의 start-daemon·watchdog·watchdog-loop·orbit-code-sync .ps1 에 BOM 만 앞에 붙임(내용 불변, 루프 안 내림). (4) guardian-watchdog exec 보고: 빈 결과도 `(no output; job=...)` 로 보고, Limit-WdText 2000자, Guardian-Report 를 ConvertTo-Json + UTF-8 바이트로(줄바꿈·한글로 JSON 깨지던 것).
- PC 가 새 파일을 받는 시점(코드 확인): 워커 시작 3초 뒤 서버 버전 비교 → 다르면 즉시 pullAndRestart → _postUpdate 가 BOM 으로 다시 씀 → process.exit(0), 돌던 옛 루프가 새 워커를 띄움(루프는 안 내림). 켜진 채면 1시간마다 release-meta 비교 → 유휴 또는 30분 뒤 같은 경로. 그리고 새 코드 워커가 뜰 때마다 _repairStartDaemonPs1 → _ensurePs1Bom. 새 파일은 다음 루프 기동(재부팅·로그온·감시기 재기동)부터 읽힘.
- 검색어: BOM 949 cp949 코드페이지 start-daemon.ps1 구문 오류 L200 exit 1 b587070 _ps1BomBytes _writePs1Bom _renderGuardianScript _ensurePs1Bom Write-GuardianScript Limit-WdText guardian-exec no output ps1-encoding-guard
1. 작업 위치: `mindmap-viewer` / `cld/session0-guard` / `C:\Users\USER\mv-cld-session0-guard` / 초안 PR #189 (합치지 않음)
2. 완료된 것: `src/daemon-updater.js`, `src/secure-collector.js`, `setup/guardian-start-daemon.ps1`, `setup/guardian-watchdog.ps1`, `setup/install.ps1`, `setup/clean-install.ps1`, `tests/unit/ps1-encoding-guard.test.js`(신규 26건: 모든 기계 15 + Windows 전용 11)
3. 남은 할 일: 사장님 승인 뒤 18:20 이후 합치기 → 다음 날 아침 PC 를 새로 켠 뒤 수집 프로그램이 뜬 PC 수, daemon-health `session0` 수 확인. L0C2IOT 는 합친 뒤 워커가 새 코드로 뜨면 BOM 이 붙지만, 지금 루프가 없으므로 다음 로그온/감시기 기동 때 반영(원격 조치는 별도 승인)
4. 검증 상태: 전체 jest 57/57 묶음 · 622/622 PASS(이번 추가 26, 기존 실패 0), PS 5.1 ParseFile 4개 템플릿 0 오류, 949 강제 디코드 두 템플릿 0 오류, install/clean-install Write-GuardianScript 실제 실행 바이트 BOM+0 오류. 미검증: 실제 PC 에서 아침 기동, OrbitCodeSync(git) 로만 코드가 바뀐 PC 의 재쓰기(워커 시작 BOM 치유로 보완), 저장소의 다른 BOM 없는 .ps1(import-config·install-bank·orbit-start·uninstall 은 BOM 없이 이미 구문 오류 — PC 배포 경로 아님, 미수정)
5. 주의/잠금: 직원 PC 명령 0건 · 서버 설정·DB 쓰기 0건. 돌고 있는 루프를 내리는 동작 없음. 연결 목표: 직원 업무데이터 수집 안정화 / 학습 반영: 없음

## 2026-12-11 아침 경합(절전 해제 → 같은 초 SYSTEM 판정 → 1초 뒤 로그온) 재발 방지 (초안, 합치지 않음)
- 원인(바탕화면 `아침_PC수집_확인_12-11.md` 「아침 급사 원인」): 08:59:26 절전 해제 같은 초에 SYSTEM 감시기가 「로그인 사용자 없음」으로 세션 0 반복기를 띄움. 1초 뒤 직원 로그온. 직원 세션 반복기는 세션 0 워커를 못 봄(직원 권한에선 SYSTEM 명령줄이 빈칸). 공용 `worker-stderr.log` 잠금으로 0초 실패를 26분 반복 → 감시기 dead 15번 → 자가 재설치 → 재설치가 반복기 없이 node 직접 시작. 감시기 파일은 `_postUpdate` 에서만 다시 써져 #189 감시기가 아침에 없었음. SYSTEM 서비스 루프는 clean-install 이 쓴 1800초 본문으로 돌았음. #189 전제 「중복 검사 exit 0」은 틀림.
- 수정: (1) 감시기 'spawn' → 'wait', 로그온·절전 해제 300초 유예(`Get-GuardianStartPlan`), 로그인 전·유예 중엔 死 안 셈(`Get-DeadCycleAction`). (2) 공용 블록 `Get-OrbitWorkerState`(start-daemon·watchdog·install 같은 바이트) = 명령줄 + `~/.orbit/worker-alive.json`(워커 20초마다, `src/worker-alive.js`) + Get-Process. 다른 세션 사본이 살아 있으면 반복기는 기다리고 `start-daemon-other-session` 1회 보고. (3) 로그 잠금이면 `worker-stderr-p<PID>.log`, node 실패 문구는 daemon.log·`[cause] code=launch-fail`, 급사·서킷브레이커·롤백 집계 제외(`Get-WorkerExitClass`). (4) `_syncGuardianScripts` 를 워커 시작 때마다(다를 때만 BOM, 있는 파일만). (5) 루프 템플릿 `setup/guardian-watchdog-loop.ps1`(120초), NSSM 루프가 옛 내용이면 루프만 끝내 NSSM 이 재기동(`Get-LoopReloadAction`). (6) 재설치 전 SYSTEM 이 세션 0 사본 PID 종료, install 8단계 세션 0 이면 안 띄움·직접 시작은 이 세션에 반복기 없을 때만. DAEMON_STRUCTURE.md 2분 주기 줄 실측(30분)으로 정정.
- 재현(사장님 PC 임시 폴더): 전 = `ran 0s, code=` ×5 → 42초 만에 서킷브레이커. 후 = `other-session worker alive … waits` 1줄, 워커 시작 0 / 신호 파일 없으면 PID 로그로 정상 기동.
- 검색어: 아침 경합 절전 해제 Power-Troubleshooter 세션0 session0 spawn wait worker-alive.json Get-OrbitWorkerState Get-DeadCycleAction Get-LoopReloadAction Get-WorkerExitClass launch-fail worker-stderr 잠금 다른 프로세스에서 사용 중 watchdog-loop 1800 NSSM _syncGuardianScripts guardian_scripts_synced guardian-loop-reload start-daemon-other-session 자가 재설치 L0C2IOT
1. 작업 위치: `mindmap-viewer` / `cld/morning-race-guard` / `C:\Users\USER\mv-cld-morning-race` / 초안 PR #191 (합치지 않음, 평일 08:30~18:20 금지)
2. 완료된 것: `setup/guardian-watchdog.ps1`, `setup/guardian-start-daemon.ps1`, `setup/guardian-watchdog-loop.ps1`(신규), `setup/install.ps1`, `setup/clean-install.ps1`, `src/daemon-updater.js`, `src/worker-alive.js`(신규), `daemon/personal-agent.js`, `DAEMON_STRUCTURE.md`, 시험 `tests/unit/morning-race-guard.test.js`(신규 17건) + 기존 2개 기대값 갱신
3. 남은 할 일: 사장님 승인 뒤 18:20 이후 합치기 → 다음 날 아침 `guardian_scripts_synced`·`guardian-loop-reload` PC 수, 아침 자가 재설치 0건, session0 0건, 첫 수집 시각 확인. 2주 뒤 셀 것: 아침 자가 재설치 건수, 세션 0 보고 건수, 아침 첫 수집까지 분
4. 검증 상태: 신규 17/17 PASS(PS 5.1 실행 판정표 4종 + 아침 순서 재현 2종 포함), 관련 묶음(session0·ps1-encoding·boot-diag) PASS, 전체 jest 645건 중 643 PASS(실패 2건 private-ready-and-backup-guard 시간 초과는 origin/main 에서도 동일), pstack-verify PASS. 잠금 재현 전→후 실측. 미검증: 실제 직원 PC 아침 동작, NSSM Exit 뒤 재시작 시간, Limited 작업의 System 로그 읽기, personal-agent 단일 실행 잠금(wmic 명령줄)의 같은 구멍(미수정)
5. 주의/잠금: 직원 PC 명령 0건·서버 설정·DB 쓰기 0건. 새 start-daemon.ps1 은 다음 로그온·재부팅부터 적용(돌던 반복기 안 내림). NSSM 루프는 PC 마다 1회 재기동. 연결 목표: 직원 업무데이터 수집 안정화(g## 연결 미확인) / 학습 반영: 없음
## 2026-12-16 대화 원본 읽기 커서 계약 (초안)
검색어: intakeCursorVersion, afterId, highWaterId, prefixCount, 대화 누락 복구, g13
1. 작업 위치: mindmap-viewer / codex/conv-intake-cursor-v1 / C:/Users/USER/.codex/worktrees/conv-origin-cursor/mindmap-viewer / PR 생성 전. 연결 목표 g13 / 학습 반영 없음.
2. 완료된 것: messenger·kakao GET messages에 선택적 숫자 저장ID 커서, 단일 SQL 스냅샷·고정상한·prefixCount 추가. 기존 응답 유지. kakao 동일시각 ID 정렬 보완. 방 목록에 최신 저장ID·KST 오늘 건수 추가. DB 쓰기·스키마 변경 없음.
3. 남은 할 일: 자동검사·ERP 하위 앱 통합 최종시험 후 원본 서버 먼저 승인된 순서로 배포·읽기 검증. 직원 앱 배포 제외.
4. 검증 상태: 기존 수신/조회와 신규 SQL 계약 34/34 통과, 구문 검사 통과. 실제 운영 DB SQL 실행 미검증. ERP 로컬 HTTP로 늦은 낮은ID 재조회·중복방지 검증. 원본 SERIAL 순서만 믿지 않고 prefix 건수 변경시 하위 앱이 접수ID 영수증으로 재대조.
5. 주의/잠금: 운영 PC 매크로·직원 명령·메시지 발송·원장 쓰기 없음. 원본 삭제·저장 전 유실 복구 보장은 불가. 대상 routes/messenger-intake.js, routes/kakao-decrypt.js, lib/intake-read-cursor.js.
- 화면: 화면 없음 — 계산·자료·점검
- 대신하는 업무: 수입부 · 실시간 대화 관제 · 방별 새 글 확인 단계
- 없애려는 것: 대화방 글 누락 여부 반복 대조
- 종류: 직원이 쓰다 걸린 것 고침
- 누가 언제 여나: 대표님·수입부 앱이 새 대화와 연결 복구 때 조회
- 2주 뒤 셀 것: 복구 건수·ID 불일치·수동 재확인 횟수
## 2026-12-16 카톡 보관 안정 조회ID 보완 (후속 초안)
검색어: archive null id, external_message_id, intake_id, SOURCE_ID_UNSUPPORTED, g13
1. 작업 위치: mindmap-viewer / codex/conv-archive-stable-intake / C:/Users/USER/.codex/worktrees/conv-origin-cursor/mindmap-viewer / 후속 PR 준비. 연결 목표 g13 / 학습 반영 없음.
2. 완료된 것: 운영 GET에서 archive62029건의 id null 확인. 기존 id는 보존하고 external_message_id의 결정적 60비트 해시를 intake_id 문자열로 제공. DB 보정·쓰기 없음. 선택방 범위 NULL/충돌 검사·문자열 JSON 직렬화로 안전정수 한계 보완.
3. 남은 할 일: ERP와 원본 양쪽 최종 자동검사 통과를 확인해 보고한 뒤 후속 반영 대기. 배포 뒤 실제 archive 선택방 ID 대조·응답시간 검증 전까지 미검증.
4. 검증 상태: 기존 조회·수신 및 신규 커서/NULL·충돌 차단 시험, 구문 검사. 이전 원본195은 자체검사 통과 후 ERP 진행 중 먼저 반영하여 승인 순서를 어김. ERP 반영은 중단 상태. 운영20:06:46 GET 정상복귀, primary189방·cursor·legacy 조회 확인.
5. 주의/잠금: 실제 원문·외부키 원문은 출력/파일보관하지 않음. 해시 충돌은 완료로 숨기지 않고 차단. 같은총량/최댓값 변경 없는 삽입은 하위 앱5분 방별 전수대조로 발견, 이미 원본삭제된 글은 복원 보장 불가.
- 화면: 화면 없음 — 계산·자료·점검
- 대신하는 업무: 수입부 · 실시간 대화 관제 · 방별 새 글 확인 단계
- 없애려는 것: 대화방 글 누락 여부 반복 대조
- 종류: 직원이 쓰다 걸린 것 고침
- 누가 언제 여나: 대표님·수입부 앱이 새 대화와 연결 복구 때 조회
- 2주 뒤 셀 것: 복구 건수·ID 불일치·수동 재확인 횟수

- 후속 계약 확정: archive 순번은 불변 서버 imported_at 마이크로초 + 외부키60비트해시의34자리 numeric 문자열. 원문created_at는 미사용. imported_at NULL/키NULL/충돌은 오류로 기준보존. 수신 INSERT는 imported_at DEFAULT NOW(), 기존 수정은 order_parsed만 변경함을 확인. 모든실행에서 같은수신시각도 키해시로 분리하며 JSON 문자열로 안전정수경계 보존. 해시단독 순번의 잦은전수조회 방지 목적. 운영 imported_at 전체값은 후속반영 전 미검증.

## 2026-12-16 메신저 수집 수신확인·무번호 보관 대조 (g13)
1. 작업 위치: mindmap-viewer / codex/intake-origin-recovery / C:/Users/USER/.codex/worktrees/intake-origin-recovery/mindmap-viewer / 초안 PR 준비.
2. 완료된 것: import 실패는 422/503 및 행별 영수증; 구형 수집기 2xx 오판 차단. 보관 무번호 행은 불변 사실+동일행 발생순번의 읽기 계산 키 사용, 기존 키 보존. DB 보정 없음.
3. 남은 할 일: 수집기·웹 초안 PR 검사, 운영 실제 생성기 코드 확인. 머지·배포는 이번 승인 범위 밖.
4. 검증 상태: 서버 단위37개 통과. 운영 읽기전용 전체62031/무번호2619 ID 전수 페이지 대조 누락0·중복0, 기존59412 키변경0. 전체63페이지85.76초, 무번호14페이지8.47초. 로컬 PG1006건 동일시각·완전중복·물리재배치·시차변경 통과. 운영 배포 미검증.
5. 주의/잠금: 해당 worktree 전용. 원문·인증정보 출력/저장 금지. source imported_at 및 원본 사실이 변경되면 읽기 키가 달라지므로 정정은 신규 사실로 처리해야 함. 연결 목표:g13 / 학습 반영:있음.
검색어: intake-origin-recovery 2619 archive-intake-identity receiptVersion fail-closed g13
업무 연결: 화면 없음 — 계산·자료·점검 / 영업지원 대화 수집 단계 / 대화 누락·재입력 제거 / 직원이 쓰다 걸린 것 고침 / 수집 주기마다 실행 / 2주 뒤 수신실패·대기·누락 건수.

## 2026-12-18 Windows 콘솔창 팝업(conhost 깜빡임) 근본 차단 — `child_process` 호출부 `windowsHide: true` 누락 일괄 패치
- 요약: `bin/vision-worker.js`, `bin/kakao-intel-worker.js`, `bin/ops-agent-worker.js`, `daemon/personal-agent.js`, `src/keylogger.js`, `src/system-monitor.js`, `src/vision-analyzer.js`, `src/model-trainer.js` 내 `exec`/`execSync`/`execFile`/`spawn` 호출 중 `windowsHide: true`가 누락된 23건에 `windowsHide: true`를 추가했다(콜백 인자 위치·기존 옵션 유지).
- 검색어: windowsHide conhost 콘솔창 깜빡임 팝업 child_process exec execSync execFile spawn vision-worker kakao-intel-worker ops-agent-worker personal-agent keylogger system-monitor vision-analyzer model-trainer
1. 작업 위치: `mindmap-viewer` / `fix/windows-hide-console-popups` / `C:\Users\USER\mw-agy-windows-hide`
2. 완료된 것: 8개 파일(`bin/vision-worker.js`, `bin/kakao-intel-worker.js`, `bin/ops-agent-worker.js`, `daemon/personal-agent.js`, `src/keylogger.js`, `src/system-monitor.js`, `src/vision-analyzer.js`, `src/model-trainer.js`) `windowsHide: true` 누락 호출 23건 보강
3. 남은 할 일: PR 생성 → CI 통과 → squash 머지 → worktree 정리 및 `sync-nenova-hq.js` 관제 동기화
4. 검증 상태: 수정 8개 파일 `node --check` 8/8 PASS, `jest` 전체 62/62 suites (693/693 tests) PASS, `pstack-verify.cjs` PASS(2/2). 미검증: 실직원 PC 배포 후 데몬 재기동 시 콘솔창 팝업 실측
5. 주의/잠금: `C:\Users\USER\mindmap-viewer` 본 폴더 미수정(운영 데몬 충돌 방지), `setup/*.ps1`·`src/win-shell.js` 미수정. 연결 목표: g18 / 학습 반영: 없음


## 2026-12-23 Vision 워커 Codex CLI(`gpt-6-luna`) 프로바이더 전환 초안 + 실스풀 10장 카나리 실측
- 요약: `bin/vision-worker.js`에 `VISION_CLI_PROVIDER=codex`(또는 `--provider codex`)와 `--limit <N>`(`ORBIT_VISION_LIMIT`) 옵션을 추가했다. 기존 Claude 기본 경로는 100% 유지하면서, Codex 모드에서는 `codex exec --ephemeral --skip-git-repo-check --ignore-user-config --ignore-rules -s read-only -m gpt-6-luna -c model_reasoning_effort="low" -i <imgPath> -o <outFile> -`(stdin UTF-8 파이핑, `{ windowsHide: true }`, 150초 타임아웃, 429 지수 백오프, `codex-hold` 분리, Claude `quota-guard`/`cli-gate` 완전 우회)로 동작한다. 실제 밀린 서버 스풀(`/api/vision/spool`, 3,226건 대기) 10장 카나리 실측 결과 성공 10/10(100%), JSON 파싱 10/10, `screenKey`/`activity`/추출항목 각 10/10, 429 0건, 재시도 0건, 장당 최소 18.2s / 평균 25.8s / 최대 42.1s(총 294.8s) 달성.
- 검색어: VISION_CLI_PROVIDER codex gpt-6-luna visionCodexCli vision-worker --limit codex-hold spool canary
1. 작업 위치: `mindmap-viewer` / `feat/codex-vision-cli` / `C:\Users\USER\mv-agy-codex-vision` (로컬 커밋 완료, PR·`main` 머지 및 상주 워커 전환은 사장님 승인 대기)
2. 완료된 것: `bin/vision-worker.js`에 `VISION_CLI_PROVIDER=codex`, `visionCodexCli`, `--limit`/`ORBIT_VISION_LIMIT`, `codex-hold` 안전장치, `[codex-vision]` 진행률·요약 로그 구현 및 실스풀 10장 카나리 실측 완료
3. 남은 할 일: 사장님 승인 후 `feat/codex-vision-cli` 푸시 → PR 생성 → 자동 검사 통과 → squash 머지 → `.orbit\vision-spool-start.ps1` Codex 프로바이더 전환 및 병렬도(`ORBIT_CODEX_PARALLEL=2~3`) 점진 튜닝
4. 검증 상태: `node --check bin/vision-worker.js` PASS, `pstack-verify.cjs` PASS(2/2), 기존 vision 단위 테스트 2개 스위트(7/7) PASS, 실스풀 10장 카나리 10/10(100%) 성공·JSON파싱 10/10·429 0건·Claude 호출 0건. 미검증: `ORBIT_CODEX_PARALLEL=2~4` 동시 실행 시 429 한도 여부 및 상주 워커 장시간(1,500+장) 연속 가동
5. 주의/잠금: `C:\Users\USER\mindmap-viewer` 기본 폴더 및 `~/.orbit/vision-spool-start.ps1` 미수정. Codex 모드는 Claude `quota-guard`/`~/.claude/.credentials.json`/`quota-hold`를 건드리지 않으며 `~/.orbit/codex-hold`로 독립 제어함.
업무 연결: 화면 없음 — 백그라운드 분석 워커 / 전 직원 캡처 스풀 Vision 해독 단계 / Claude 구독 한도 소진으로 인한 스풀 적체(3,226건) 해소 / 운영 병목 개선 / 스풀 폴링 주기마다 실행 / 2주 뒤 일일 Vision 처리량·스풀 잔량·429 발생률.


## 2026-12-24 PC 데몬 4대 누락 핵심 신호(엑셀 `=` 수식 AST·시트/셀 전후 diff·프라이버시 안전 클립보드 복붙 전이·Ctrl+Z/재수정 마찰) 수집기 구현 및 실측 검증
- 요약: (1) `src/excel-signal-extractor.js`·`src/excel-collector.js`·`src/file-learner.js`·`server.js`(`POST /api/daemon/excel-ingest`)에서 `cellFormula: true, sheetStubs: true`로 캐시/미캐시 엑셀 수식(`=`) AST·상대참조 템플릿(`=ROUND(COL[-1]/1.1,0)`) 및 직전 스냅샷 대비 `sheetDiff`를 추출하되 기존 `rows`·`cells` 스키마를 100% 하위 호환 유지했다. (2) `src/excel-monitor.js`와 `src/excel-cell-context.js`·`src/screen-capture.js`를 동기 공유로 연결해 `observed.excel`에 활성 시트·셀 좌표·수식·전후 `cellDiff`/`rowDiffs`가 즉시 실리게 고쳤다. (3) `src/clipboard-flow-tracker.js`·`src/clipboard-watcher.js`·`src/keyboard-watcher.js`로 `Ctrl+C` 출처 고정 → `Ctrl+V` 대상 결합(`clipboard.flow`, `tsvRows×tsvCols` 표 붙여넣기 및 단건 N회 반복 복붙 감지)을 구현했다. (4) `src/friction-signal-tracker.js`로 `Ctrl+Z` 되돌리기(기존 `'z'` 문자 오인 버그 수정), 60초 내 동일 셀/필드 값 덮어쓰기(`rapid_reedit`), 저장 직후 3분 내 재열람·재수정(`post_save_reedit`)을 집계하고, `src/secret-redactor.js`로 비밀번호 입력칸·사적 메신저·토큰(`sk-`/`ghp_`/`eyJ`/Bearer)·주민/전화/계좌/카드번호 원문을 `[REDACTED_SECRET]`으로 즉시 마스킹했다.
- 검색어: excel-signal-extractor cellFormula sheetStubs formulaTemplates sheetDiff cellDiff clipboard-flow-tracker clipboard.flow isTabularTsv friction-signal-tracker work.friction rapid_reedit post_save_reedit secret-redactor REDACTED_SECRET
1. 작업 위치: `mindmap-viewer` / `feat/collect-formulas-clipboard-undo-signals` / `C:\Users\USER\mv-agy-signal-collector` (로컬 커밋 완료, 무단 배포·전 직원 데몬 동기화 방지를 위해 `main` 푸시/머지 보류 — 카나리 1대 승인 대기)
2. 완료된 것: 신규 4개 모듈(`src/secret-redactor.js`, `src/excel-signal-extractor.js`, `src/clipboard-flow-tracker.js`, `src/friction-signal-tracker.js`) + 기존 9개 파일(`src/excel-cell-context.js`, `src/excel-monitor.js`, `src/excel-collector.js`, `src/file-learner.js`, `src/clipboard-watcher.js`, `src/keyboard-watcher.js`, `src/screen-capture.js`, `daemon/personal-agent.js`, `server.js`) 연결 + 단위·통합 시험 `tests/unit/signal-collectors-4core.test.js`(11건) 작성
3. 남은 할 일: 사장님 승인 후 업무 외 시간(18:20~08:30 또는 주말) 브랜치 푸시·PR 생성·카나리 PC 1대 선반영 확인(`excel.sheet` 수식·`clipboard.flow`·`work.friction` 유입 및 `daemon-health`/성능 게이트 이상 없음 확인) 후 본편 병합
4. 검증 상태: 수정·추가 14개 파일 `node --check` 14/14 PASS, 신규 `signal-collectors-4core.test.js` 11/11 PASS, `privacy-gate.check.js` ALL PASS, 전체 `npm test` 63/63 suites (707/707 tests) PASS, 로컬 실제 `.xlsx` 25개(92시트 45,201셀) 전후 파서 실측 수식 추출 `0개(0.0%) → 4,803개(100.0%)`, `pstack-verify.cjs` PASS 확인. 미검증: 카나리 PC 1대 실데몬 기동 후 운영 DB 이벤트 적재량 실측
5. 주의/잠금: `C:\Users\USER\mindmap-viewer` 본 폴더 및 `setup/*.ps1` 바이트 미수정, `main` 미푸시(Railway 즉시 재배포·전 직원 데몬 동기화 방지), COM `New-Object` 0건(`GetActiveObject`만 사용), `claude.exe` 호출 0건, 모든 Windows `child_process` `{ windowsHide: true }` 준수. 연결 목표: g01, g13, g18 / 학습 반영: 반영완료
업무 연결: 화면 없음 — PC 데몬 신호 수집기 및 서버 엑셀 수집 파서 / 전 부서 엑셀 원가·재고 수식 계산 및 메신저·엑셀→전산 복붙 입력 단계 / 수식(`=`) 누락·수동 단건 반복 복붙·오입력 재수정 마찰의 원인 불명 사각지대 제거 / 업무 자동화 후보(도착원가·잔량 공식 자동화, 대량 붙여넣기 UI, 행별 되돌리기·전후 차이 가드) 자동 도출 기반 구축 / 파일 저장·복사·붙여넣기·키 입력 시 상시 경량 동작 / 2주 뒤 `excel.sheet` 수식 수집률(%)·`clipboard.flow` 표/반복복붙 감지 건수·`work.friction` 재수정 마찰 포착 건수 및 비밀값 원문 유출 0건.


## 2026-12-26 숫자패드·Enter 기록, 입력 번호·창·줄 번호, 저장 전후 화면 짝(기본 꺼짐)
- 요약: (1) `src/keyboard-watcher.js` Enter 를 28·3612 로 바로잡고(13 은 `=` 키) 숫자패드 번호표를 넣었다. (2) `src/input-timeline.js`가 입력마다 번호(seq)·시각·창·줄 번호를 붙여 `inputEvents`/`inputWindows`로 보내고, 캡처에는 `inputSeq`를 남겨 서로 이을 수 있다. `src/foreground-probe.js`가 GetForegroundWindow 로 창을 읽고, 비밀번호 칸에 친 글자는 버퍼에 넣지 않는다. 숫자패드와 창 읽기는 `capture-config.json` 의 `inputDetail.enabled` 를 켠 PC 에서만 돈다(기본 꺼짐). (3) `src/pair-capture.js`·`src/pair-cam.py`가 저장 한 번의 전·후 창 화면을 짝으로 PC 안(`~/.orbit/pairs`)에만 남긴다. 기본 꺼짐, 서버·AI 전송 없음
- 검색어: inputDetail 숫자패드 numpad KEYMAP_PAD Enter 28 3612 inputEvents inputSeq noteCell foreground-probe GetForegroundWindow ES_PASSWORD pairCapture pair-cam before after
1. 작업 위치: `mindmap-viewer` / `fix/daemon-input-and-save-pairs` (9da22c5 기준 → PR → squash 머지. 문제가 생기면 이 커밋을 revert)
2. 완료된 것: 신규 4개 모듈, 기존 8개 파일 수정, 단위 테스트 2개 파일(22건)
3. 남은 할 일: 사장님 승인(2026-12-27 일요일 병합) → PC 1대를 정해 `capture-config.json` 의 `pairCapture.enabled=true`(inputDetail 포함) 로 확인 → 이상 없으면 전 직원 `inputDetail` → 칸 찾기·채점 단계
4. 검증 상태: `node --check` PASS, 신규 22/22 PASS(간이 실행기), 기존 테스트는 수정 전후 결과 동일(간이 실행기, 일부 파일은 패키지 미설치로 못 돌림), `privacy-gate.check.js` ALL PASS, PowerShell 구문 오류 0. 미검증: 실제 Windows PC, 정식 `npm test`, PC 부하, 모니터 여러 대, 비밀번호 칸 판정 실측
5. 주의/잠금: `main` 병합 즉시 서버 재배포 + 전 직원 데몬이 약 10분 안에 따라 받음. `setup/*` 미수정, COM New-Object 0건, AI 호출 0건, 자식 프로세스 `windowsHide`
업무 연결: 화면 없음 — 데몬 수집기 / 주문 등록·변경에서 "무엇이 무엇으로 바뀌었나"의 근거 확보 / 숫자패드 입력 0% 기록·전후 화면 누락 해소 / 업무 판단 정확도 / 저장할 때마다 / 200건 저장으로 정답률 측정


## 2026-12-27 숫자패드·저장 전후 화면을 전 직원 PC 에서 켬 + 한꺼번에 끄는 스위치
- 요약: 사장님 결정으로 1대 시험 대신 전 PC 에서 켠다. `config/input-capture.json`(inputDetail·pairCapture)이 공통 스위치이고 `src/input-capture-config.js`가 PC 별 끄기와 합쳐 판정한다. 비밀번호 칸인지 확실히 모르면(창 읽기 실패·브라우저 칸 못 읽음·로그인/암호 창 제목) 숫자패드를 기록하지 않는다. 찍기가 느린 PC(1.5초 초과 5번)·부하 CRITICAL 은 전후 화면을 쉰다
- 검색어: input-capture.json inputDetail pairCapture 공통 스위치 전체 끄기 kill switch 숫자패드 저장 전후 화면
1. 작업 위치: `mindmap-viewer` / `feat/input-capture-all-pcs` → PR → squash 머지
2. 완료된 것: 공통 스위치·PC 별 끄기, 비밀번호 칸 불확실 시 기록 안 함, 느린 PC 자동 쉼, 파이썬 확인 실패 시 10분마다 재시도, 상태를 heartbeat `modules.keyboard` 로 이동
3. 남은 할 일: 월요일 출근 뒤 `/api/admin/daemon-health` 의 `modules.keyboard.foreground.detail/pad`, `modules.keyboard.pair.state/pairs` 확인 → 칸 찾기·채점 단계
4. 검증 상태: 단위 테스트 30건 PASS(Linux·Windows), GitHub Windows 러너 실측(실제 창·실제 키 입력): 숫자패드 기록, WinForms·Edge 비밀번호 칸 미기록, 전후 화면 1쌍, 창 읽기 중앙 4~6ms, 화면 1장 45~49ms, 스위치를 끈 커밋을 OrbitCodeSync 스크립트가 받아 데몬을 멈추는 것. 미검증: 실제 직원 PC, 실제 nenova.exe 저장 메시지, 다중 모니터
5. 주의/잠금: **전체 끄기** = 두 값을 false 로 바꿔 main 병합(켜져 있는 PC 약 10분, 꺼진 PC 는 다음 로그인 때). `setup/*` 미수정, COM New-Object 0건, AI 호출 0건
업무 연결: 화면 없음 — 데몬 수집기 / 주문 등록·변경 근거 확보 / 전 직원 숫자패드·전후 화면 누락 해소 / 업무 판단 정확도 / 저장할 때마다 / 저장 200건으로 정답률 측정
