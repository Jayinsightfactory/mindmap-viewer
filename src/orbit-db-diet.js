'use strict';
/**
 * orbit-db-diet.js — Orbit PG "남은 덩치" 3종 정리
 *
 *  ① orbit_auth_tokens : 다 쓴/미사용 토큰(session + api) 배치 삭제
 *  ② ops_relation      : 오래된 파생 관계 정리 + (선택) 재생성
 *  ③ screen.analyzed   : 오래된 화면 썸네일만 Drive 로 옮긴 뒤 DB 에서 비우기
 *
 * 공통 안전 계약
 *   - 모든 실행 함수의 기본값은 dryRun=true (읽기만). 실제 쓰기는 dryRun:false 를 명시해야 한다.
 *   - 한 번에 batchSize 행, 최대 maxBatches 회. 힙을 잡지 않고 ctid 부분 삭제로 진행한다.
 *   - VACUUM FULL 은 절대 쓰지 않는다(테이블 잠금). 공간 회수는 reclaimSpace() 의 비잠금
 *     VACUUM(ANALYZE) + pg_repack/재작성 안내로만 제안한다.
 *   - 화면 썸네일은 "Drive 업로드 성공 + (기본) 원격 크기 검증 통과" 를 확인한 그룹만 비운다.
 *     업로더가 없거나 검증이 실패하면 DB 는 그대로 둔다(fail-closed).
 *   - 분석 텍스트/메타데이터(fields·workflow·activity·entities…)는 건드리지 않고
 *     data_json 에서 'thumbnail' 키만 제거한 뒤 thumbnail_archived 표식을 남긴다.
 *
 * 왜 이 세 가지인가 (2026-11-29 실측, handoffs/📦-orbit-db-드라이브-분류-아카이브-및-용량-절감/report.md)
 *   DB 7,368MB 중 events 3,554MB, orbit_auth_tokens 1,635MB, ops_relation 1,253MB,
 *   unified_events 540MB. events 안에서는 screen.analyzed 썸네일이 626MB(8,807건, 건당 ~71KB)로
 *   가장 큰 몫을 차지한다 — 오래된 데이터가 아니라 최근 2주에 쌓인 화면 썸네일이다.
 */

const crypto = require('crypto');
const zlib = require('zlib');
const { buildSafeCutoffClause } = require('./event-archiver');

const MB = 1024 * 1024;
const COUNT_CAP = 200000; // 계획(카운트) 단계 상한 — 1.6GB 테이블에서도 몇 초 안에 끝나게

const TOKEN_DEFAULTS = Object.freeze({
  // session 토큰: 예전부터 30일 조건으로 정리해 왔다(server.js daily-maintenance).
  keepDaysSession: 30,
  // api 토큰(데몬 설치 토큰): 재설치 때마다 새로 찍히며 누수의 본체.
  // 2026-09-07 누수 수정 전후로 쌓인 행이 2026-11-29 기준 80일 남짓이라 60일로 잡는다(여유 23일).
  // 더 보수적으로 가려면 --api-keep-days 90.
  keepDaysApi: 60,
  // 최근 이 기간 안에 실제로 쓰인 토큰은 절대 지우지 않는다(auth.js 가 요청마다 last_used_at 갱신).
  activeDays: 30,
  types: ['session', 'api'],
  // 사용자별 최신 토큰 1개는 남긴다(잠든 PC가 마지막 토큰으로 깨어나는 경우 보호).
  protectNewestPerUser: true,
  protectTokens: [],
  batchSize: 2000,
  maxBatches: 20,
  sleepSeconds: 0.1,
  vacuum: true,
  dryRun: true,
});

const RELATION_DEFAULTS = Object.freeze({
  // 이벤트 보존 기준과 같은 14일. 사용자가 2026-11-29 에 purge-old-events?days=14 로 이미 정한 업무 기준이다.
  // (원본 events 가 14일에서 잘리면 그 이전 Action 은 다시 만들 수 없다 — 관계만 남겨 둘 이유가 없다.)
  keepDays: 14,
  // source='orbit' 만 지운다. 'erp'/'nenova-agent' 는 시트·전산에서 온 별도 근거라 보존.
  source: 'orbit',
  // 사람↔전산 계정 같은 큐레이션 관계는 파생이 아니라서 재생성이 안 된다 — 항상 보존.
  protectRelTypes: ['person_is_erp_user'],
  batchSize: 2000,
  maxBatches: 20,
  sleepSeconds: 0.1,
  vacuum: true,
  dryRun: true,
});

const THUMBNAIL_DEFAULTS = Object.freeze({
  keepDays: 3,
  batchSize: 100,
  maxBatches: 50,
  sleepSeconds: 0.1,
  verify: true,
  requireDrive: true,
  sampleSize: 200,
  folderName: 'orbit-thumbnails',
  dryRun: true,
});

const RECLAIM_TABLES = Object.freeze(['events', 'orbit_auth_tokens', 'ops_relation', 'unified_events']);

// ── 공통 유틸 ───────────────────────────────────────────────────────────────

function isoDaysAgo(days, now = Date.now()) {
  return new Date(now - Number(days) * 86400000).toISOString();
}

function roundMB(bytes) {
  return Math.round((Number(bytes || 0) / MB) * 100) / 100;
}

function _opts(defaults, extra) {
  const out = Object.assign({}, defaults);
  for (const [k, v] of Object.entries(extra || {})) {
    if (v !== undefined) out[k] = v; // 라우터가 넘긴 undefined 가 기본값을 덮지 않게
  }
  return out;
}

async function tableExists(pool, table) {
  const { rows } = await pool.query('SELECT to_regclass($1) AS reg', [`public.${table}`]);
  return Boolean(rows?.[0]?.reg);
}

async function relationSizeMB(pool, table) {
  const { rows } = await pool.query(
    `SELECT pg_total_relation_size(to_regclass($1)) AS total_bytes,
            pg_relation_size(to_regclass($1))      AS heap_bytes,
            pg_indexes_size(to_regclass($1))       AS index_bytes`,
    [`public.${table}`]
  );
  const r = rows?.[0] || {};
  return { table, totalMB: roundMB(r.total_bytes), heapMB: roundMB(r.heap_bytes), indexMB: roundMB(r.index_bytes) };
}

/**
 * 테이블 통계 — 행 수는 pg_stat_user_tables 의 추정치(n_live_tup)를 쓴다.
 * 4백만 행 COUNT(*) 는 계획 단계에서 감당할 이유가 없다(추정 오차는 ANALYZE 후 수 % 이내).
 */
async function tableStats(pool, table) {
  const [size, stat] = await Promise.all([
    relationSizeMB(pool, table),
    pool.query(
      `SELECT COALESCE(n_live_tup, 0)::bigint AS live, COALESCE(n_dead_tup, 0)::bigint AS dead
         FROM pg_stat_user_tables WHERE relname = $1`,
      [table]
    ).catch(() => ({ rows: [] })),
  ]);
  const s = stat.rows?.[0] || {};
  return { ...size, liveTuples: Number(s.live || 0), deadTuples: Number(s.dead || 0), rowCountEstimated: true };
}

async function databaseSizeMB(pool) {
  const { rows } = await pool.query('SELECT pg_database_size(current_database()) AS bytes');
  return roundMB(rows?.[0]?.bytes);
}

/**
 * 계획 단계 카운트 — COUNT(*) 가 1.6GB 테이블을 끝까지 훑지 않도록 LIMIT 으로 자른다.
 * 반환값의 capped=true 는 "실제 후보가 이보다 많다"는 뜻(정확한 수는 실행하면서 나온다).
 */
async function countCapped(pool, { from, where, params = [] }, cap = COUNT_CAP) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::bigint AS cnt FROM (SELECT 1 FROM ${from}${where ? ' WHERE ' + where : ''} LIMIT $${params.length + 1}) s`,
    [...params, cap + 1]
  );
  const raw = Number(rows?.[0]?.cnt || 0);
  return { count: Math.min(raw, cap), capped: raw > cap };
}

/**
 * 그룹별 분포 — 상한(샘플) 안에서만 센다. sampled=true 면 '상위 분포'로만 읽어야 한다
 * (전체 건수는 tableStats().liveTuples 로 따로 본다).
 */
async function groupByCapped(pool, { from, where, params = [], groupCol }, cap = COUNT_CAP) {
  const { rows } = await pool.query(
    `SELECT s.k AS key, COUNT(*)::bigint AS cnt
       FROM (SELECT ${groupCol} AS k FROM ${from}${where ? ' WHERE ' + where : ''} LIMIT $${params.length + 1}) s
      GROUP BY s.k ORDER BY cnt DESC`,
    [...params, cap]
  );
  return {
    sampled: true,
    sampleCap: cap,
    rows: (rows || []).map((r) => ({ key: r.key, count: Number(r.cnt || 0) })),
  };
}

// ── ① orbit_auth_tokens ─────────────────────────────────────────────────────

function tokenEligibilitySql({ apiCutoffIso, sessionCutoffIso, activeCutoffIso, types, protectTokens }, alias = 'o') {
  return {
    where: `COALESCE(${alias}.type, 'session') = ANY($4::text[])
      AND ${alias}.created_at IS NOT NULL
      AND ${alias}.created_at < CASE WHEN COALESCE(${alias}.type, 'session') = 'api' THEN ($1)::timestamptz ELSE ($2)::timestamptz END
      AND (${alias}.last_used_at IS NULL OR ${alias}.last_used_at < ($3)::timestamptz)
      AND (${alias}.expires_at IS NULL OR ${alias}.expires_at <= NOW())
      AND NOT (${alias}.token = ANY($5::text[]))`,
    params: [apiCutoffIso, sessionCutoffIso, activeCutoffIso, types, protectTokens],
    orderBy: `${alias}.created_at ASC`,
  };
}

/**
 * 사용자별 최신 토큰 1개 — 잠든 PC가 마지막 토큰으로 깨어나는 경우를 지킨다.
 * 사용자 수는 적고(직원 10여 명) 행은 많으므로, 한 번만 계산해 보호 목록으로 넘긴다.
 */
async function newestTokenPerUser(pool, types) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (user_id) token
       FROM orbit_auth_tokens
      WHERE COALESCE(type, 'session') = ANY($1::text[]) AND user_id IS NOT NULL
      ORDER BY user_id, created_at DESC NULLS LAST`,
    [types]
  );
  return (rows || []).map((r) => r.token).filter(Boolean);
}

async function planTokenCleanup(pool, options = {}) {
  const o = _opts(TOKEN_DEFAULTS, options);
  if (!(await tableExists(pool, 'orbit_auth_tokens'))) {
    return { target: 'tokens', skipped: true, reason: 'table_missing' };
  }

  const protectedTokens = [...(o.protectTokens || [])];
  if (o.protectNewestPerUser) {
    let newest;
    try {
      newest = await newestTokenPerUser(pool, o.types);
    } catch (e) {
      // 최신 토큰을 못 가려내면 api 토큰을 지우다 잠든 PC를 깨뜨릴 수 있다 — 계획을 세우지 않는다.
      return { target: 'tokens', skipped: true, reason: 'newest_token_lookup_failed', error: e.message };
    }
    protectedTokens.push(...newest);
  }

  const el = tokenEligibilitySql({
    apiCutoffIso: isoDaysAgo(o.keepDaysApi),
    sessionCutoffIso: isoDaysAgo(o.keepDaysSession),
    activeCutoffIso: isoDaysAgo(o.activeDays),
    types: o.types,
    protectTokens: protectedTokens,
  });

  const [candidate, byType, stats] = await Promise.all([
    countCapped(pool, { from: 'orbit_auth_tokens o', where: el.where, params: el.params }),
    groupByCapped(pool, { from: 'orbit_auth_tokens', groupCol: "COALESCE(type, 'session')" }),
    tableStats(pool, 'orbit_auth_tokens'),
  ]);

  const totalRows = Math.max(stats.liveTuples, candidate.count);
  const estimatedMB = totalRows > 0 ? Math.round(stats.totalMB * (candidate.count / totalRows) * 100) / 100 : 0;

  return {
    target: 'tokens',
    dryRun: true,
    table: 'orbit_auth_tokens',
    tableSizeMB: stats.totalMB,
    rowCount: totalRows,
    rowCountEstimated: stats.rowCountEstimated,
    deadTuples: stats.deadTuples,
    rowsByTypeSample: byType.rows,   // 상한 안에서 센 분포
    candidateCount: candidate.count,
    candidateCountCapped: candidate.capped,
    estimatedReclaimableMB: estimatedMB,
    policy: {
      types: o.types,
      keepDaysSession: o.keepDaysSession,
      keepDaysApi: o.keepDaysApi,
      activeDays: o.activeDays,
      protectNewestPerUser: o.protectNewestPerUser,
      protectedTokenCount: protectedTokens.length,
      rule: '만료 아님 + 최근 사용 + 사용자별 최신 1개는 보존',
    },
    cutoffIso: { api: el.params[0], session: el.params[1], active: el.params[2] },
  };
}

async function runTokenCleanup(pool, options = {}) {
  const o = _opts(TOKEN_DEFAULTS, options);
  const preview = o.preview === false ? null : await planTokenCleanup(pool, o);
  if (preview && preview.skipped) return preview;
  if (o.dryRun !== false) return preview || { target: 'tokens', skipped: true, reason: 'preview_disabled_dry_run' };

  // 실제 삭제는 계획과 같은 조건을 다시 계산한다(그 사이 새로 쓰인 토큰을 지우지 않게).
  const protectedTokens = [...(o.protectTokens || [])];
  if (o.protectNewestPerUser) {
    try {
      protectedTokens.push(...(await newestTokenPerUser(pool, o.types)));
    } catch (e) {
      return { target: 'tokens', mode: 'apply', skipped: true, reason: 'newest_token_lookup_failed', error: e.message, deleted: 0 };
    }
  }
  const el = tokenEligibilitySql({
    apiCutoffIso: isoDaysAgo(o.keepDaysApi),
    sessionCutoffIso: isoDaysAgo(o.keepDaysSession),
    activeCutoffIso: isoDaysAgo(o.activeDays),
    types: o.types,
    protectTokens: protectedTokens,
  });

  let deleted = 0;
  let batchesRun = 0;
  for (let b = 0; b < o.maxBatches; b++) {
    const { rowCount } = await pool.query(
      `DELETE FROM orbit_auth_tokens
        WHERE ctid IN (
          SELECT o.ctid FROM orbit_auth_tokens o
           WHERE ${el.where}
           ORDER BY ${el.orderBy}
           LIMIT $6
        )`,
      [...el.params, o.batchSize]
    );
    const n = Number(rowCount || 0);
    deleted += n;
    batchesRun += 1;
    if (n < o.batchSize) break;
    if (o.sleepSeconds > 0) await pool.query('SELECT pg_sleep($1)', [o.sleepSeconds]);
  }

  let vacuumAnalyzeRan = false;
  if (o.vacuum !== false && deleted > 0) {
    try {
      await pool.query('VACUUM (ANALYZE) orbit_auth_tokens');
      vacuumAnalyzeRan = true;
    } catch { /* 권한 없으면 건너뜀 — 삭제 자체는 유효 */ }
  }

  return {
    target: 'tokens',
    mode: 'apply',
    deleted,
    batchesRun,
    vacuumAnalyzeRan,
    plannedCandidateCount: preview ? preview.candidateCount : null,
    before: preview,
  };
}

// ── ② ops_relation ──────────────────────────────────────────────────────────

/**
 * 파생 관계 정리 조건.
 *   - source='orbit' (승격 cron 이 events 에서 다시 만들 수 있는 관계)
 *   - ts < cutoff
 *   - 큐레이션 관계(protectRelTypes) 제외
 *   - 아직 살아 있는 Action(보존 구간 안의 unified_events)을 가리키는 관계는 제외
 *     → 최근 업무 화면(/api/ops/actions/:id/context)에서 관계가 사라지지 않는다.
 */
function relationEligibilitySql({ cutoffIso, source, protectRelTypes }, alias = 'o') {
  return {
    where: `${alias}.ts IS NOT NULL
      AND ${alias}.ts < ($1)::timestamptz
      AND ${alias}.source = $2
      AND NOT (${alias}.rel_type = ANY($3::text[]))
      AND NOT EXISTS (
        SELECT 1 FROM unified_events ue
         WHERE ue.id = ${alias}.from_ref AND ue.timestamp >= ($1)::timestamptz
      )
      AND NOT EXISTS (
        SELECT 1 FROM unified_events ue
         WHERE ue.id = ${alias}.to_ref AND ue.timestamp >= ($1)::timestamptz
      )`,
    params: [cutoffIso, source, protectRelTypes],
    orderBy: `${alias}.ts ASC`,
  };
}

async function planRelationCleanup(pool, options = {}) {
  const o = _opts(RELATION_DEFAULTS, options);
  if (!(await tableExists(pool, 'ops_relation'))) {
    return { target: 'relations', skipped: true, reason: 'table_missing' };
  }

  const el = relationEligibilitySql({
    cutoffIso: isoDaysAgo(o.keepDays),
    source: o.source,
    protectRelTypes: o.protectRelTypes,
  });

  const [candidate, byRelType, bySource, stats] = await Promise.all([
    countCapped(pool, { from: 'ops_relation o', where: el.where, params: el.params }),
    groupByCapped(pool, { from: 'ops_relation o', where: el.where, params: el.params, groupCol: 'o.rel_type' }),
    groupByCapped(pool, { from: 'ops_relation', groupCol: 'source' }),
    tableStats(pool, 'ops_relation'),
  ]);

  const totalRows = Math.max(stats.liveTuples, candidate.count);
  const estimatedMB = totalRows > 0 ? Math.round(stats.totalMB * (candidate.count / totalRows) * 100) / 100 : 0;

  return {
    target: 'relations',
    dryRun: true,
    table: 'ops_relation',
    tableSizeMB: stats.totalMB,
    rowCount: totalRows,
    rowCountEstimated: stats.rowCountEstimated,
    rowsBySourceSample: bySource.rows,
    candidateCount: candidate.count,
    candidateCountCapped: candidate.capped,
    candidateByRelTypeSample: byRelType.rows,
    candidateByRelType: byRelType.rows,
    estimatedReclaimableMB: estimatedMB,
    policy: {
      keepDays: o.keepDays,
      source: o.source,
      protectRelTypes: o.protectRelTypes,
      rule: '보존 구간의 Action을 가리키는 관계 · 큐레이션 관계 · 다른 출처(erp/nenova-agent)는 보존',
    },
    cutoffIso: el.params[0],
  };
}

async function runRelationCleanup(pool, options = {}) {
  const o = _opts(RELATION_DEFAULTS, options);
  const preview = o.preview === false ? null : await planRelationCleanup(pool, o);
  if (preview && preview.skipped) return preview;
  if (o.dryRun !== false) return preview || { target: 'relations', skipped: true, reason: 'preview_disabled_dry_run' };

  const el = relationEligibilitySql({
    cutoffIso: isoDaysAgo(o.keepDays),
    source: o.source,
    protectRelTypes: o.protectRelTypes,
  });

  let deleted = 0;
  let batchesRun = 0;
  for (let b = 0; b < o.maxBatches; b++) {
    const { rowCount } = await pool.query(
      `DELETE FROM ops_relation
        WHERE ctid IN (
          SELECT o.ctid FROM ops_relation o
           WHERE ${el.where}
           ORDER BY ${el.orderBy}
           LIMIT $4
        )`,
      [...el.params, o.batchSize]
    );
    const n = Number(rowCount || 0);
    deleted += n;
    batchesRun += 1;
    if (n < o.batchSize) break;
    if (o.sleepSeconds > 0) await pool.query('SELECT pg_sleep($1)', [o.sleepSeconds]);
  }

  let vacuumAnalyzeRan = false;
  if (o.vacuum !== false && deleted > 0) {
    try {
      await pool.query('VACUUM (ANALYZE) ops_relation');
      vacuumAnalyzeRan = true;
    } catch { /* 권한 없으면 건너뜀 */ }
  }

  return {
    target: 'relations',
    mode: 'apply',
    deleted,
    batchesRun,
    vacuumAnalyzeRan,
    plannedCandidateCount: preview ? preview.candidateCount : null,
    before: preview,
  };
}

/**
 * 보존 구간 재생성 — 정리 후 남은 구간을 승격 cron 과 같은 함수로 다시 만든다.
 * promote() 는 한 번에 전 구간을 메모리에 올리므로 48시간 창으로 잘라서 부른다(기존 주석의 OOM 교훈).
 */
async function rebuildRelationWindow(pool, options = {}) {
  const o = _opts({ hours: 48, maxWindows: 6, dryRun: true }, options);
  const promoteFn = o.promote || require('../routes/ops-ontology').promote;
  const windows = [];
  for (let i = 0; i < o.maxWindows; i++) {
    const untilHours = i * o.hours;
    const sinceHours = untilHours + o.hours;
    const r = await promoteFn(pool, o.hours, {
      sinceHours,
      untilHours,
      ...(o.dryRun === false ? {} : { dryRun: true }),
    });
    windows.push({ sinceHours, untilHours, actions: r.actions, relations: r.relations, sourceEvents: r.sourceEvents });
  }
  return { target: 'relations', mode: 'rebuild', dryRun: o.dryRun !== false, windows };
}

// ── ③ screen.analyzed 썸네일 ────────────────────────────────────────────────

// 이 플래그가 하나라도 true 면 업무 핵심 레코드다 — 썸네일만 떼는 것도 하지 않는다.
const PROTECTED_DATA_FLAGS = ['golden', 'audit', 'verified', 'preserve'];

function _protectedFlagClause(alias = 'e') {
  return ['metadata_json', 'data_json']
    .flatMap((col) => PROTECTED_DATA_FLAGS.map((f) => `COALESCE(${alias}.${col}->>'${f}', '') <> 'true'`))
    .join(' AND ');
}

function thumbnailEligibilitySql({ cutoffIso }) {
  return {
    where: `e.type = 'screen.analyzed'
      AND e.data_json->>'thumbnail' IS NOT NULL
      AND COALESCE(e.data_json->>'thumbnail_archived', '') <> 'true'
      AND ${_protectedFlagClause('e')}
      AND ${buildSafeCutoffClause('e.timestamp', '$1', { isTextColumn: true })}`,
    params: [cutoffIso],
    orderBy: 'e.created_at ASC NULLS LAST',
  };
}

const THUMBNAIL_SELECT = `SELECT e.id, e.user_id, e.timestamp,
         e.data_json->>'thumbnail' AS thumbnail,
         pg_column_size(e.data_json->'thumbnail') AS thumb_bytes
    FROM events e`;

async function planThumbnailArchive(pool, options = {}) {
  const o = _opts(THUMBNAIL_DEFAULTS, options);
  const el = thumbnailEligibilitySql({ cutoffIso: isoDaysAgo(o.keepDays) });

  const [candidate, sample, stats] = await Promise.all([
    countCapped(pool, { from: 'events e', where: el.where, params: el.params }),
    pool.query(
      `SELECT COUNT(*)::bigint AS cnt, COALESCE(SUM(s.thumb_bytes), 0)::bigint AS bytes
         FROM (SELECT pg_column_size(e.data_json->'thumbnail') AS thumb_bytes
                 FROM events e WHERE ${el.where} LIMIT $2) s`,
      [...el.params, o.sampleSize]
    ),
    tableStats(pool, 'events'),
  ]);

  const sampleCnt = Number(sample.rows?.[0]?.cnt || 0);
  const sampleBytes = Number(sample.rows?.[0]?.bytes || 0);
  const avgThumbBytes = sampleCnt > 0 ? Math.round(sampleBytes / sampleCnt) : 0;
  const estimatedReclaimableMB = roundMB(candidate.count * avgThumbBytes);

  return {
    target: 'thumbnails',
    dryRun: true,
    table: 'events',
    tableSizeMB: stats.totalMB,
    rowCount: stats.liveTuples,
    candidateCount: candidate.count,
    candidateCountCapped: candidate.capped,
    sampleRows: sampleCnt,
    avgThumbnailKB: Math.round(avgThumbBytes / 1024 * 10) / 10,
    estimatedReclaimableMB,
    estimatedArchiveMB: Math.round(estimatedReclaimableMB * 0.75 * 100) / 100, // base64→원본 바이트, gzip 중립 가정
    policy: {
      keepDays: o.keepDays,
      verify: o.verify,
      requireDrive: o.requireDrive,
      rule: '보존 구간 이전 · 썸네일 있음 · 아직 아카이브 안 됨 · 골든/감사/검증 아님',
    },
    cutoffIso: el.params[0],
  };
}

async function ensureArchiveLogTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS thumbnail_archive_log (
      id          SERIAL PRIMARY KEY,
      run_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      user_id     TEXT,
      archive_day TEXT,
      row_count   INTEGER NOT NULL DEFAULT 0,
      thumb_bytes BIGINT NOT NULL DEFAULT 0,
      gz_bytes    BIGINT NOT NULL DEFAULT 0,
      file_name   TEXT,
      drive_file  TEXT,
      status      TEXT NOT NULL DEFAULT 'pending',
      error       TEXT
    )
  `);
}

async function _logGroup(pool, row) {
  try {
    await pool.query(
      `INSERT INTO thumbnail_archive_log
        (user_id, archive_day, row_count, thumb_bytes, gz_bytes, file_name, drive_file, status, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [row.userId || null, row.day || null, row.rowCount || 0, row.thumbBytes || 0, row.gzBytes || 0,
        row.fileName || null, row.driveFile || null, row.status, row.error || null]
    );
  } catch { /* 로그 실패가 삭제 판단을 바꾸지 않는다 */ }
}

function _groupKey(row) {
  const user = String(row.user_id || 'unknown');
  const day = String(row.timestamp || '').slice(0, 10) || 'unknown';
  return { user, day, key: `${user}|${day}` };
}

function buildArchivePayload(rows, { userId, day, now = new Date().toISOString() } = {}) {
  return {
    version: '1.0',
    type: 'screen-analyzed-thumbnail-archive',
    exportedAt: now,
    userId: userId || null,
    day: day || null,
    rowCount: rows.length,
    // 썸네일만 옮긴다. 화면 분석 텍스트·fields·workflow 는 DB 에 그대로 남는다.
    thumbnails: rows.map((r) => ({ id: r.id, timestamp: r.timestamp, thumbnail: r.thumbnail })),
  };
}

async function archiveThumbnails(pool, options = {}) {
  const o = _opts(THUMBNAIL_DEFAULTS, options);
  const preview = o.preview === false ? null : await planThumbnailArchive(pool, o);
  if (preview && preview.skipped) return preview;
  if (o.dryRun !== false) return preview;

  const { createDriveUploader, isThumbnailDriveConfigured } = require('./thumbnail-archive-drive');
  const uploader = o.uploader || (isThumbnailDriveConfigured(o.env || process.env) ? createDriveUploader({ env: o.env || process.env }) : null);
  if (!uploader) {
    return {
      target: 'thumbnails',
      mode: 'apply',
      skipped: true,
      reason: 'drive_not_configured',
      archivedRows: 0,
      message: 'GOOGLE_SERVICE_ACCOUNT_JSON + 폴더 ID 가 없어 아무것도 비우지 않았습니다.',
      before: preview,
    };
  }

  const el = thumbnailEligibilitySql({ cutoffIso: isoDaysAgo(o.keepDays) });
  await ensureArchiveLogTable(pool);

  const summary = {
    target: 'thumbnails',
    mode: 'apply',
    archivedRows: 0,
    archivedBytes: 0,
    uploadedFiles: 0,
    batchesRun: 0,
    groups: [],
    errors: [],
    before: preview,
  };

  for (let b = 0; b < o.maxBatches; b++) {
    const { rows } = await pool.query(
      `${THUMBNAIL_SELECT}
        WHERE ${el.where}
        ORDER BY ${el.orderBy}
        LIMIT $2`,
      [...el.params, o.batchSize]
    );
    if (!rows?.length) break;
    summary.batchesRun += 1;

    const groups = new Map();
    for (const row of rows) {
      const g = _groupKey(row);
      if (!groups.has(g.key)) groups.set(g.key, { user: g.user, day: g.day, rows: [] });
      groups.get(g.key).rows.push(row);
    }

    for (const group of groups.values()) {
      const thumbBytes = group.rows.reduce((s, r) => s + Number(r.thumb_bytes || 0), 0);
      const payload = buildArchivePayload(group.rows, { userId: group.user, day: group.day });
      const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload)), { level: 6 });
      const name = `orbit-thumb-${String(group.user).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)}-${group.day}-${Date.now()}.json.gz`;

      let up;
      try {
        up = await uploader.upload({
          name,
          buffer: gz,
          contentType: 'application/gzip',
          folderName: o.folderName,
          monthKey: group.day.slice(0, 7),
        });
        if (!up?.fileId) throw new Error('업로드 응답에 파일 id 없음');
        if (o.verify) {
          const ok = await uploader.verify(up.fileId, { minBytes: 1 });
          if (!ok) throw new Error('Drive 검증 실패(크기 0 또는 휴지통)');
        }
      } catch (e) {
        summary.errors.push({ userId: group.user, day: group.day, error: e.message });
        await _logGroup(pool, { userId: group.user, day: group.day, rowCount: group.rows.length, thumbBytes, gzBytes: gz.length, status: 'failed', error: e.message });
        continue; // 이 그룹은 DB 를 건드리지 않는다.
      }

      const ids = group.rows.map((r) => r.id);
      const rowBytes = group.rows.map((r) => Number(r.thumb_bytes || 0));
      const archivedAt = new Date().toISOString();
      // 행마다 자기 썸네일 바이트를 기록한다(그룹 합계를 모든 행에 복사하지 않는다).
      const upd = await pool.query(
        `UPDATE events e
            SET data_json = ((e.data_json - 'thumbnail') || jsonb_build_object(
                  'thumbnail_archived', true,
                  'thumbnail_archive_file', $2::text,
                  'thumbnail_archived_at', $3::text,
                  'thumbnail_bytes', t.bytes))
           FROM (SELECT unnest($1::text[]) AS id, unnest($4::bigint[]) AS bytes) t
          WHERE e.id = t.id
            AND e.data_json->>'thumbnail' IS NOT NULL`,
        [ids, up.fileId, archivedAt, rowBytes]
      );

      summary.archivedRows += Number(upd.rowCount || 0);
      summary.archivedBytes += thumbBytes;
      summary.uploadedFiles += 1;
      summary.groups.push({ userId: group.user, day: group.day, rows: group.rows.length, driveFile: up.fileId, fileName: up.name || name });
      await _logGroup(pool, {
        userId: group.user, day: group.day, rowCount: group.rows.length, thumbBytes,
        gzBytes: gz.length, fileName: up.name || name, driveFile: up.fileId, status: 'success',
      });
    }

    if (rows.length < o.batchSize) break;
    if (o.sleepSeconds > 0) await pool.query('SELECT pg_sleep($1)', [o.sleepSeconds]);
  }

  return summary;
}

// ── ③-b 서버가 직접 올릴 수 없을 때: 바깥 업로더(gog CLI 등)와 주고받는 두 걸음 ──────────
// 왜: 이 서버의 서비스 계정은 Drive 용량이 0 이라 업로드가 403 으로 막힌다(2026-11-30 실측).
//     그때는 운영자 본인 계정으로 올린 뒤, 올린 결과를 confirm 으로 돌려준다.
//     안전 계약은 ③ 과 같다 — 업로드 증거(파일 id) 없는 confirm 은 아무 행도 비우지 않는다.

const THUMB_PAGE_DEFAULTS = Object.freeze({ keepDays: 3, limit: 50, afterTs: null, afterId: null });
const THUMB_CONFIRM_MAX = 500;

/**
 * 페이지 하나를 내보낸다. 썸네일(base64)을 그대로 싣고, (timestamp, id) 오름차순 커서로 이어 읽는다.
 * 커서 비교와 정렬을 같은 글자 순서로 맞추므로 빠지거나 겹치는 행이 없다.
 */
async function listThumbnailPage(pool, options = {}) {
  const o = _opts(THUMB_PAGE_DEFAULTS, options);
  const limit = Math.min(Math.max(parseInt(o.limit, 10) || THUMB_PAGE_DEFAULTS.limit, 1), 200);
  const el = thumbnailEligibilitySql({ cutoffIso: isoDaysAgo(o.keepDays) });
  const params = [...el.params];
  let where = el.where;
  if (o.afterTs) {
    params.push(String(o.afterTs), String(o.afterId || ''));
    where += `\n      AND (e.timestamp, e.id) > ($2::text, $3::text)`;
  }
  params.push(limit + 1); // 하나 더 읽어 '뒤가 남았는지'를 안다
  // 정렬은 (id, timestamp) 작은 튜플로만 하고, 썸네일(건당 ~70KB)은 뽑힌 행만 PK 로 가져온다.
  // 한 번에 정렬하면 7천 행 × 70KB 를 매기 정렬해 페이지당 30~46초가 걸렸다(2026-11-30 실측).
  const { rows } = await pool.query(
    `WITH pick AS (
       SELECT e.id, e.timestamp
         FROM events e
        WHERE ${where}
        ORDER BY e.timestamp ASC, e.id ASC
        LIMIT $${params.length}
     )
     SELECT e.id, e.user_id, e.timestamp,
            e.data_json->>'thumbnail' AS thumbnail,
            pg_column_size(e.data_json->'thumbnail') AS thumb_bytes
       FROM events e
       JOIN pick p ON p.id = e.id
      ORDER BY p.timestamp ASC, p.id ASC`,
    params
  );
  const list = rows || [];
  const hasMore = list.length > limit;
  const page = hasMore ? list.slice(0, limit) : list;
  const last = page[page.length - 1] || null;
  return {
    target: 'thumbnails',
    mode: 'page',
    keepDays: o.keepDays,
    count: page.length,
    bytes: page.reduce((s, r) => s + Number(r.thumb_bytes || 0), 0),
    hasMore,
    nextCursor: hasMore && last ? { afterTs: last.timestamp, afterId: last.id } : null,
    rows: page.map((r) => ({
      id: r.id,
      userId: r.user_id,
      timestamp: r.timestamp,
      thumbnailBytes: Number(r.thumb_bytes || 0),
      thumbnail: r.thumbnail,
    })),
  };
}

/**
 * 후보 목록(작은 튜플)만 한 번에 뽑는다. 썸네일 바이트는 넣지 않는다.
 * 왜 따로 두나: events 에는 (type, thumbnail) 인덱스가 없어 조건에 맞는 행을 고르려면 매번 넓은 구간을
 *   훑는다(2026-11-30 실측 — 페이지마다 30~100초). 목록을 한 번 만들고 id 로 한 페이지씩 가져오면
 *   같은 훑기를 페이지 수만큼 되풀이하지 않는다.
 */
async function listThumbnailIds(pool, options = {}) {
  const o = _opts({ keepDays: 3, limit: 50000 }, options);
  const limit = Math.min(Math.max(parseInt(o.limit, 10) || 50000, 1), 50000);
  const el = thumbnailEligibilitySql({ cutoffIso: isoDaysAgo(o.keepDays) });
  const { rows } = await pool.query(
    `SELECT e.id, e.user_id, e.timestamp,
            pg_column_size(e.data_json->'thumbnail') AS thumb_bytes
       FROM events e
      WHERE ${el.where}
      ORDER BY e.timestamp ASC, e.id ASC
      LIMIT $2`,
    [...el.params, limit + 1]
  );
  const list = rows || [];
  const out = list.slice(0, limit);
  return {
    target: 'thumbnails',
    mode: 'ids',
    keepDays: o.keepDays,
    count: out.length,
    truncated: list.length > limit, // 잘렸으면 keepDays 를 줄이거나 다시 호출해 이어서 받는다
    bytes: out.reduce((s, r) => s + Number(r.thumb_bytes || 0), 0),
    ids: out.map((r) => ({ id: r.id, userId: r.user_id, timestamp: r.timestamp, thumbnailBytes: Number(r.thumb_bytes || 0) })),
  };
}

/**
 * id 목록으로 썸네일 원본만 가져온다(PK 조회). 한 번에 200행까지.
 * 이미 비워졌거나 사라진 id 는 조용히 빠진다 — 호출자가 '요청 수 = 받은 수'로 확인해야 한다.
 */
async function fetchThumbnails(pool, options = {}) {
  const ids = Array.isArray(options.ids) ? options.ids.map((v) => String(v || '').trim()).filter(Boolean) : [];
  if (ids.length === 0) return { target: 'thumbnails', mode: 'fetch', requested: 0, count: 0, rows: [] };
  if (ids.length > 200) return { target: 'thumbnails', mode: 'fetch', requested: ids.length, skipped: true, reason: 'too_many_ids', count: 0, rows: [] };
  const { rows } = await pool.query(
    `SELECT e.id, e.user_id, e.timestamp,
            e.data_json->>'thumbnail' AS thumbnail,
            pg_column_size(e.data_json->'thumbnail') AS thumb_bytes
       FROM events e
      WHERE e.id = ANY($1::text[])
        AND e.data_json->>'thumbnail' IS NOT NULL`,
    [ids]
  );
  const list = rows || [];
  return {
    target: 'thumbnails',
    mode: 'fetch',
    requested: ids.length,
    count: list.length,
    bytes: list.reduce((s, r) => s + Number(r.thumb_bytes || 0), 0),
    rows: list.map((r) => ({ id: r.id, userId: r.user_id, timestamp: r.timestamp, thumbnailBytes: Number(r.thumb_bytes || 0), thumbnail: r.thumbnail })),
  };
}

/**
 * 바깥 업로더가 "이 행들을 이 파일로 올렸다"고 돌려줄 때 DB 에서 썸네일만 뺀다.
 *   - 파일 id 가 없으면 400(아무것도 비우지 않는다).
 *   - ids 와 bytes 길이가 다르면 거부(엉뚱한 행에 표식을 남기지 않는다).
 *   - 썸네일이 이미 없는 행은 건드리지 않는다(그 사이 다른 경로가 지운 행을 덮지 않게).
 */
async function confirmThumbnailArchive(pool, options = {}) {
  const ids = Array.isArray(options.ids) ? options.ids.map((v) => String(v || '').trim()).filter(Boolean) : [];
  const bytes = Array.isArray(options.bytes) ? options.bytes.map((v) => Number(v || 0)) : [];
  const driveFileId = String(options.driveFileId || '').trim();
  const out = {
    target: 'thumbnails',
    mode: 'confirm',
    driveFileId: driveFileId || null,
    requested: ids.length,
    updated: 0,
    archivedBytes: 0,
    skipped: 0,
    missingIds: [],
  };

  if (!driveFileId) return { ...out, skipped: true, reason: 'drive_file_id_required' };
  if (ids.length === 0 || ids.length !== bytes.length) return { ...out, skipped: true, reason: 'ids_bytes_mismatch' };
  if (ids.length > THUMB_CONFIRM_MAX) return { ...out, skipped: true, reason: 'too_many_rows' };
  if (ids.some((id) => id.length > 200) || new Set(ids).size !== ids.length) {
    return { ...out, skipped: true, reason: 'bad_ids' };
  }

  await ensureArchiveLogTable(pool);
  const archivedAt = new Date().toISOString();
  const { rows } = await pool.query(
    `UPDATE events e
        SET data_json = ((e.data_json - 'thumbnail') || jsonb_build_object(
              'thumbnail_archived', true,
              'thumbnail_archive_file', $2::text,
              'thumbnail_archived_at', $3::text,
              'thumbnail_bytes', t.bytes))
       FROM (SELECT unnest($1::text[]) AS id, unnest($4::bigint[]) AS bytes) t
      WHERE e.id = t.id
        AND e.data_json->>'thumbnail' IS NOT NULL
      RETURNING t.bytes`,
    [ids, driveFileId, archivedAt, bytes]
  );

  out.updated = Number(rows?.length || 0);
  out.archivedBytes = (rows || []).reduce((s, r) => s + Number(r.bytes || 0), 0);
  out.skipped = out.requested - out.updated;

  if (out.skipped > 0) {
    // 왜 못 비웠는지(이미 없음/이미 아카이브됨/없는 행)만 작게 확인한다.
    const { rows: miss } = await pool.query(
      `SELECT e.id FROM events e
        WHERE e.id = ANY($1::text[])
          AND (e.data_json->>'thumbnail' IS NULL OR COALESCE(e.data_json->>'thumbnail_archived', '') = 'true')`,
      [ids]
    ).catch(() => ({ rows: [] }));
    out.missingIds = (miss || []).map((r) => r.id);
  }

  await _logGroup(pool, {
    userId: options.userId || null,
    day: options.day || null,
    rowCount: out.updated,
    thumbBytes: out.archivedBytes,
    gzBytes: Number(options.gzBytes || 0),
    fileName: options.fileName || null,
    driveFile: driveFileId,
    status: out.updated === out.requested ? 'success' : (out.updated > 0 ? 'partial' : 'failed'),
    error: out.updated === out.requested ? null : `updated ${out.updated}/${out.requested}`,
  });

  return out;
}

/**
 * 되돌리기 — Drive 에 올렸던 아카이브(로컬로 내려받은 .json.gz)의 썸네일을 DB 에 되살린다.
 * data_json 의 다른 키(분석 텍스트·workflow…)는 그대로 두고 'thumbnail' 만 다시 붙인다.
 * 대상이 이미 썸네일을 가지고 있으면 덮어쓰지 않는다(그 사이 새로 생긴 것을 지키기 위해).
 */
async function restoreThumbnails(pool, { payload, dryRun = true } = {}) {
  const list = Array.isArray(payload?.thumbnails) ? payload.thumbnails : [];
  const rows = list.filter((t) => t && t.id && typeof t.thumbnail === 'string' && t.thumbnail.length > 0);
  const result = {
    target: 'restore',
    dryRun: dryRun !== false,
    payloadType: payload?.type || null,
    candidates: rows.length,
    restored: 0,
    skippedNoThumb: list.length - rows.length,
  };
  if (dryRun !== false || rows.length === 0) return result;

  let restored = 0;
  const CHUNK = 200;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const { rowCount } = await pool.query(
      `UPDATE events e
          SET data_json = ((e.data_json - 'thumbnail_archived') || jsonb_build_object('thumbnail', t.thumb))
         FROM (SELECT unnest($1::text[]) AS id, unnest($2::text[]) AS thumb) t
        WHERE e.id = t.id AND e.data_json->>'thumbnail' IS NULL`,
      [chunk.map((r) => r.id), chunk.map((r) => r.thumbnail)]
    );
    restored += Number(rowCount || 0);
  }
  result.restored = restored;
  return result;
}

// ── 공간 회수 (파일 크기 실제 축소) ─────────────────────────────────────────

async function pgRepackStatus(pool) {
  try {
    const [available, installed] = await Promise.all([
      pool.query(`SELECT name, default_version FROM pg_available_extensions WHERE name = 'pg_repack'`),
      pool.query(`SELECT extversion FROM pg_extension WHERE extname = 'pg_repack'`).catch(() => ({ rows: [] })),
    ]);
    return {
      available: (available.rows || []).length > 0,
      availableVersion: available.rows?.[0]?.default_version || null,
      installed: (installed.rows || []).length > 0,
      installedVersion: installed.rows?.[0]?.extversion || null,
    };
  } catch (e) {
    return { available: false, availableCheckError: e.message };
  }
}

function reclaimGuidance(table, repack) {
  const lines = [
    `VACUUM (ANALYZE) ${table} — 지운 공간을 '재사용 가능'으로 표시할 뿐 파일은 줄지 않는다.`,
  ];
  if (repack?.installed) {
    lines.push(`pg_repack — 무중단 재작성: pg_repack --no-superuser-check --dbname "$DATABASE_URL" --table=public.${table} --jobs=2 --wait-timeout=60`);
  } else if (repack?.available) {
    lines.push('pg_repack 확장이 설치돼 있지 않다: CREATE EXTENSION IF NOT EXISTS pg_repack; (슈퍼유저/관리형 DB 권한 필요)');
  } else {
    lines.push('pg_repack 사용 불가(Railway 관리형 PG 제한 가능). 대안: ① 정비 시간에 VACUUM FULL public.' + table + ' (ACCESS EXCLUSIVE 잠금 — 쓰기 중단) ② 그림자 테이블 재작성 후 RENAME 교체');
  }
  lines.push('두 방법 모두 기본키가 필요하다(events.id / orbit_auth_tokens.token / ops_relation.id 모두 PK 있음).');
  return lines;
}

async function reclaimSpace(pool, options = {}) {
  const o = _opts({ table: '', dryRun: true }, options);
  const table = String(o.table || '');
  if (!RECLAIM_TABLES.includes(table)) {
    throw new Error(`unsupported table: ${table || '(empty)'} — 허용: ${RECLAIM_TABLES.join(', ')}`);
  }
  const before = await relationSizeMB(pool, table);
  let vacuumAnalyzeRan = false;
  let vacuumError = null;
  if (o.dryRun === false) {
    try {
      // 테이블을 잠그는 VACUUM FULL 은 쓰지 않는다.
      await pool.query(`VACUUM (ANALYZE) ${table}`);
      vacuumAnalyzeRan = true;
    } catch (e) {
      vacuumError = e.message;
    }
  }
  const after = await relationSizeMB(pool, table);
  const repack = await pgRepackStatus(pool);
  return {
    target: 'reclaim',
    table,
    dryRun: o.dryRun !== false,
    beforeMB: before.totalMB,
    afterMB: after.totalMB,
    heapMB: after.heapMB,
    indexMB: after.indexMB,
    vacuumAnalyzeRan,
    vacuumError,
    pgRepack: repack,
    guidance: reclaimGuidance(table, repack),
  };
}

// ── 통합 계획 (Before → After) ──────────────────────────────────────────────

async function estimateReduction(pool, options = {}) {
  const o = _opts({}, options);
  const [dbMB, tokens, relations, thumbnails] = await Promise.all([
    databaseSizeMB(pool),
    planTokenCleanup(pool, o.token || {}),
    planRelationCleanup(pool, o.relation || {}),
    planThumbnailArchive(pool, o.thumbnail || {}),
  ]);
  const parts = [tokens, relations, thumbnails].filter((p) => !p.skipped);
  const estimatedReclaimableMB = Math.round(parts.reduce((s, p) => s + (p.estimatedReclaimableMB || 0), 0) * 100) / 100;
  return {
    databaseSizeMB: dbMB,
    targets: { tokens, relations, thumbnails },
    estimatedReclaimableMB,
    estimatedLiveSizeAfterMB: Math.round((dbMB - estimatedReclaimableMB) * 100) / 100,
    physicalShrinkNote: '행 삭제 직후 pg_database_size 는 그대로다(공간 재사용). 파일 크기 축소는 reclaimSpace + pg_repack/재작성이 필요하다.',
    measuredAt: new Date().toISOString(),
    planHash: crypto.createHash('sha1').update(JSON.stringify({
      t: [tokens.candidateCount, tokens.estimatedReclaimableMB],
      r: [relations.candidateCount, relations.estimatedReclaimableMB],
      h: [thumbnails.candidateCount, thumbnails.estimatedReclaimableMB],
    })).digest('hex').slice(0, 12),
  };
}

module.exports = {
  MB,
  COUNT_CAP,
  TOKEN_DEFAULTS,
  RELATION_DEFAULTS,
  THUMBNAIL_DEFAULTS,
  THUMB_PAGE_DEFAULTS,
  THUMB_CONFIRM_MAX,
  RECLAIM_TABLES,
  PROTECTED_DATA_FLAGS,
  isoDaysAgo,
  tableExists,
  relationSizeMB,
  tableStats,
  databaseSizeMB,
  countCapped,
  groupByCapped,
  tokenEligibilitySql,
  relationEligibilitySql,
  thumbnailEligibilitySql,
  newestTokenPerUser,
  planTokenCleanup,
  runTokenCleanup,
  planRelationCleanup,
  runRelationCleanup,
  rebuildRelationWindow,
  planThumbnailArchive,
  archiveThumbnails,
  listThumbnailPage,
  listThumbnailIds,
  fetchThumbnails,
  confirmThumbnailArchive,
  restoreThumbnails,
  buildArchivePayload,
  ensureArchiveLogTable,
  pgRepackStatus,
  reclaimGuidance,
  reclaimSpace,
  estimateReduction,
  _groupKey,
  _protectedFlagClause,
};
