-- 0022_orbit_db_diet_indexes.sql
-- DB 다이어트(정크 토큰 · 오래된 파생 관계 · 화면 썸네일) 중 ops_relation 경로가 쓰는 인덱스.
--
-- 왜:
--   ops_relation 은 1,253MB(158만행)인데 인덱스가 from_ref / rel_type / to_ref 뿐이라
--   "오래된 관계를 ts 로 잘라 지운다"(source + ts)와 "워크스페이스별 최신 관계"(workspace_id + ts DESC)
--   조회가 매번 전체를 훑었다. 정리·재조회가 같은 인덱스를 쓰게 한다.
--
-- 만들지 않은 것:
--   events(type, created_at) — 이미 idx_events_type / idx_events_timestamp 가 있고,
--   썸네일 이관은 type + created_at 정렬 + LIMIT 배치라 기존 인덱스로 충분하다.
--   수 GB 테이블에 인덱스를 하나 더 얹는 비용이 이득보다 크다.
--
-- 안전:
--   - 전부 CREATE INDEX CONCURRENTLY IF NOT EXISTS — 쓰기(/api/hook)를 막지 않는다.
--   - src/migrate.js 가 트랜잭션 밖에서 문장 단위로 실행한다(0021 과 동일 규칙).

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_opsrel_source_ts
  ON ops_relation (source, ts);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_opsrel_ws_ts
  ON ops_relation (workspace_id, ts DESC);
