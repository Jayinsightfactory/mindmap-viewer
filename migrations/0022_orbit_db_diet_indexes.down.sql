-- 0022_orbit_db_diet_indexes.down.sql
-- 0022 롤백: 다이어트용 인덱스만 되돌린다(데이터는 건드리지 않는다).
DROP INDEX CONCURRENTLY IF EXISTS idx_opsrel_source_ts;
DROP INDEX CONCURRENTLY IF EXISTS idx_opsrel_ws_ts;
DELETE FROM _migrations WHERE name = '0022_orbit_db_diet_indexes.sql';
