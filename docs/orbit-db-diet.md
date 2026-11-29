# Orbit DB 다이어트 — 정크 토큰 · 파생 관계 · 화면 썸네일

작성 2026-11-29 · 초안 PR (`feat/orbit-db-diet-and-thumbnail-archive`)

이 문서는 **운영 DB 에서 무엇을 어떤 순서로 줄이는지**에 대한 실행 설명서다. 코드는 `src/orbit-db-diet.js`,
CLI 는 `scripts/orbit-db-diet.js`, 원격 실행은 `/api/data/diet/*`(관리자 전용)에 있다.

---

## 1. 왜 이 세 가지인가 (실측)

2026-11-29 21:15 KST, 운영 서버 읽기 전용 진단(`/api/admin/db-size-diag`, `/api/admin/events-size-diag`) 값:

| 대상 | 크기 | 행 수 | 비고 |
|---|---|---|---|
| **DB 전체** | **7,368 MB** | — | Railway 한도 대비 720% |
| events | 3,554 MB | 983,770 | 그중 `screen.analyzed` **626 MB / 8,807건**(건당 ~71KB = 썸네일 base64) |
| **orbit_auth_tokens** | **1,635 MB** | 3,533,556 | dead tuple 538,732 (직전 정리분, VACUUM 으로 재사용 가능) |
| **ops_relation** | **1,253 MB** | 1,579,637 | 승격 cron 이 events 에서 다시 만들 수 있는 파생 관계 |
| unified_events | 540 MB | 454,828 | `work.action` 564,539건(11-06 이후) |

> 계획서에 적힌 "썸네일 1.6GB"는 **11-29 낮 정리 전** 값이다. 같은 날 14일 이전 events 26,205건을 지우면서
> `screen.analyzed` 가 22,500건/1,609MB → 8,807건/626MB 로 줄었다. 지금 기준 남은 썸네일 덩치는 **약 0.6GB** 다.
> 토큰 1.6GB·관계 1.25GB 는 그대로다.

## 2. 세 가지 정리

### ① `orbit_auth_tokens` — 정크 토큰

발급 누수(2026-09-07 수정)로 쌓인 토큰이 남아 있다. 기존 일일 정리는 `type='session'` 만 지웠다.

삭제 조건(모두 만족해야 지운다):

- `type` ∈ {session, api}
- `created_at <` (session: 30일 전 / **api: 60일 전**)
- `last_used_at IS NULL` 또는 30일 전 이전 — 쓰이는 토큰은 `src/auth.js` 가 요청마다 갱신하고 `expires_at` 도 +90일 연장한다
- `expires_at IS NULL OR expires_at <= NOW()` — 유효기간이 남은 토큰은 보존
- 사용자별 최신 토큰 1개는 보존(잠든 PC가 마지막 토큰으로 깨어나는 경우)

api 토큰을 60일로 잡은 이유: 누수 구간이 2026-09-07 에 끝나 2026-11-29 기준 83일 전이다. 60일이면 누수분을 덮으면서
23일 여유가 남는다. 더 보수적으로 가려면 `--api-keep-days 90`.

### ② `ops_relation` — 오래된 파생 관계

보존 **14일** — 사용자가 2026-11-29 에 `purge-old-events?days=14` 로 정한 이벤트 보존 기준과 같다.
원본 events 가 14일에서 잘리면 그 이전 Action 은 다시 만들 수 없으므로 관계만 남길 이유가 없다.

삭제 조건: `source='orbit'`(승격 cron 이 만든 것) + `ts < 14일 전` + 큐레이션 관계(`person_is_erp_user`) 아님 +
**보존 구간의 Action 을 가리키는 관계 아님**(`/api/ops/actions/:id/context` 가 최근 업무에서 비지 않게).
`source='erp'`·`'nenova-agent'` 는 시트/전산에서 온 별도 근거라 지우지 않는다.

`--rebuild` 를 주면 삭제 후 48시간 창으로 승격을 다시 돌려(멱등) 구간을 재생성한다.

### ③ `screen.analyzed` — 썸네일만 Drive 로 옮기고 DB 에서 비우기

- 대상: `type='screen.analyzed'` + `data_json->>'thumbnail'` 있음 + 아직 아카이브 안 됨 +
  골든/감사/검증 플래그 아님 + `created_at` 이 N일(기본 **3일**) 이전
- 사용자·날짜 그룹으로 `orbit-thumb-{userId}-{YYYY-MM-DD}-{ts}.json.gz` 를 만들어 Drive
  `orbit-thumbnails/YYYY-MM/` 에 업로드 (`GOOGLE_DRIVE_THUMBNAIL_FOLDER_ID` 또는 기존 아카이브 상위 폴더 아래)
- **업로드 후 원격 크기·휴지통 여부를 다시 읽어 검증**하고, 통과한 그룹만 `UPDATE`
- 지우는 것은 `data_json` 의 `thumbnail` 키 하나. `screen/activity/fields/workflow/entities…` 등
  분석 텍스트와 메타데이터는 그대로 두고, 대신 `thumbnail_archived=true`, `thumbnail_archive_file`,
  `thumbnail_archived_at`, `thumbnail_bytes` 를 남긴다
- Drive 설정이 없거나 검증이 실패하면 **아무것도 지우지 않는다**

되돌리기: 아카이브 `.json.gz` 를 내려받아 `--target restore --restore-file <파일> --apply`.
이미 썸네일이 있는 행은 덮어쓰지 않는다.

## 3. 실행 방법

```bash
# 0) 먼저 계획만 (읽기 전용, 기본값)
node scripts/orbit-db-diet.js

# 1) 대상별 실행 (하나씩, 결과를 보고 다음으로)
node scripts/orbit-db-diet.js --target tokens --apply
node scripts/orbit-db-diet.js --target relations --apply
node scripts/orbit-db-diet.js --target thumbnails --apply

# 2) 지운 공간을 새 유입이 재사용하도록 (파일 크기는 아직 그대로)
node scripts/orbit-db-diet.js --target reclaim --reclaim-table orbit_auth_tokens --apply
```

원격에서는 같은 일을 관리자 토큰으로:

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$SERVER/api/data/diet/plan"
curl -s -X POST -H "Authorization: Bearer $TOKEN" "$SERVER/api/data/diet/thumbnails?dryRun=false&keepDays=3"
```

주소와 기본값:

| 주소 | 하는 일 | 기본값 |
|---|---|---|
| `GET /api/data/diet/plan` | 세 대상 계획 + Before→After 추정 | 읽기만 |
| `POST /api/data/diet/tokens` | 정크 토큰 배치 삭제 | `dryRun=true` |
| `POST /api/data/diet/relations` | 오래된 파생 관계 정리 (`rebuild=1` 이면 재생성) | `dryRun=true` |
| `POST /api/data/diet/thumbnails` | 썸네일 Drive 이관 후 비우기 | `dryRun=true`, `verify=true` |
| `POST /api/data/diet/reclaim` | VACUUM(ANALYZE) + 재작성 안내 | `dryRun=true` |

모든 주소는 관리자 전용이고, `adminCheck` 배선이 빠지면 열리지 않고 403 으로 떨어진다(fail-closed).

## 4. 예상 절감량 (Before → After)

계산식: `예상 회수 = 표 크기 × 정리 후보 행수 / 전체 행수` (행수는 `pg_stat_user_tables.n_live_tup` 추정).
썸네일은 표본 200행의 `pg_column_size(data_json->'thumbnail')` 평균으로 계산한다.

| 대상 | Before | 정리 후보(추정) | 논리 회수 | 근거 |
|---|---|---|---|---|
| orbit_auth_tokens | 1,635 MB / 3.53M행 | 2.4~3.3M행 (60일·미사용) | **1.1~1.5 GB** | 행당 ~464B, 누수분 대부분이 60일 초과 |
| ops_relation | 1,253 MB / 1.58M행 | 0.5~1.0M행 (14일) | **0.3~0.8 GB** | 관계 ts 분포에 따라 폭 |
| screen.analyzed 썸네일 | 626 MB / 8,807행 | ~7,000행 (3일) | **0.4~0.5 GB** | 건당 71KB, 3일 이전 비중 75~81% |
| **합계** | **7,368 MB** | — | **약 1.8~2.8 GB** | 논리 크기 기준 |

정확한 후보 수는 서버에서 `node scripts/orbit-db-diet.js` (또는 `GET /api/data/diet/plan`)의
`candidateCount` 로 확정한다. 이 문서의 범위는 실측 표 크기 + 확인된 시간 분포로 계산한 추정이다.

### 파일 크기가 바로 줄지 않는 이유

행을 지워도 `pg_database_size` 는 줄지 않는다(공간을 재사용할 뿐). 실제 파일 축소는 재작성이 필요하다.

1. `VACUUM (ANALYZE) <표>` — 비잠금. dead tuple 을 재사용 가능으로 표시(수백 MB 규모면 이것만으로 증가 속도가 크게 줄어든다).
2. `pg_repack` — 무중단 재작성. `CREATE EXTENSION IF NOT EXISTS pg_repack;` 후
   `pg_repack --no-superuser-check --dbname "$DATABASE_URL" --table=public.events --jobs=2 --wait-timeout=60`
   (Railway 관리형 PG 에서 확장이 막혀 있으면 3번)
3. 정비 시간 `VACUUM FULL public.<표>` — ACCESS EXCLUSIVE 잠금, 쓰기 중단 필요.

`VACUUM FULL` 은 이 저장소의 기존 규칙(`scripts/pg-diet-inspect.js`: "NEVER VACUUM FULL")대로 **자동 실행하지 않는다**.
`/api/data/diet/reclaim` 은 1번만 실행하고 2·3번 명령을 안내한다.

## 5. 안전 계약 (시험이 지키는 것)

- 실행 함수 기본값은 `dryRun=true`. `dryRun=false` 를 명시해야만 쓴다.
- 배치 삭제: `batchSize` 행 · `maxBatches` 회 · `pg_sleep` 간격. 한 번에 테이블을 잠그지 않는다.
- 토큰: 최근 사용·유효 만료·사용자별 최신 1개는 보존. 최신 토큰을 못 가려내면 **아무것도 지우지 않는다**.
- 관계: 다른 출처·큐레이션 관계·보존 구간의 Action 참조는 보존.
- 썸네일: Drive 업로드 + 검증 통과 그룹만 비운다. 업로드 실패 그룹은 DB 그대로. 로그는 `thumbnail_archive_log`.
- `VACUUM FULL` 문자열은 코드·마이그레이션 어디에도 없다(시험으로 고정).

## 6. 롤백

- 토큰·관계: 삭제분은 각각 재발급/재승격으로 복구된다(관계는 `--rebuild`). 토큰은 데몬이 재등록하면 새로 발급된다.
- 썸네일: Drive 아카이브에서 파일을 내려받아 `--target restore --restore-file <파일> --apply`.
- 마이그레이션 0022: `migrations/0022_orbit_db_diet_indexes.down.sql` (인덱스만 제거, 데이터 무관).
