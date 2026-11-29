'use strict';
/**
 * Orbit DB 다이어트 — 정크 토큰 / 파생 관계 / 화면 썸네일 이관
 *
 * 지키려는 것:
 *   1) 실행 함수의 기본값은 dry-run 이다(실수로 지우지 않는다).
 *   2) 토큰: 최근 사용·유효 만료·사용자별 최신 1개는 절대 지우지 않는다. api 토큰은 더 보수적(90일).
 *   3) 관계: 다른 출처(erp/nenova-agent)·큐레이션 관계·보존 구간의 Action 을 가리키는 관계는 남긴다.
 *   4) 썸네일: Drive 업로드(+검증)가 끝난 그룹만 비우고, 분석 텍스트는 건드리지 않는다.
 *   5) VACUUM FULL 은 절대 쓰지 않는다.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const diet = require('../../src/orbit-db-diet');
const pgDietCli = require('../../scripts/orbit-db-diet');

const norm = (sql) => String(sql).replace(/\s+/g, ' ').trim();

function makePool(handler) {
  const calls = [];
  const pool = {
    query: jest.fn(async (sql, params) => {
      const s = norm(sql);
      const p = params || [];
      calls.push({ sql: s, params: p });
      return (await handler(s, p, calls)) || { rows: [], rowCount: 0 };
    }),
  };
  return { pool, calls };
}

const SIZE_ROW = { total_bytes: 1635 * 1024 * 1024, heap_bytes: 1400 * 1024 * 1024, index_bytes: 235 * 1024 * 1024 };
const STAT_ROW = { live: 3533556, dead: 0 };

describe('orbit_auth_tokens — 정크 토큰 정리', () => {
  function tokenPool(overrides = {}) {
    return makePool((sql, params) => {
      // 주의: pg_total_relation_size(to_regclass(...)) 도 'to_regclass' 를 포함하므로 크기 조회를 먼저 본다.
      if (sql.includes('pg_total_relation_size')) return { rows: [SIZE_ROW] };
      if (sql.includes('to_regclass')) return { rows: [{ reg: 'orbit_auth_tokens' }] };
      if (sql.includes('DISTINCT ON (user_id)')) return { rows: [{ token: 'keep-newest-u1' }, { token: 'keep-newest-u2' }] };
      if (sql.includes('FROM pg_stat_user_tables')) return { rows: [STAT_ROW] };
      if (sql.includes('pg_total_relation_size')) return { rows: [SIZE_ROW] };
      if (sql.includes('SELECT COUNT(*)::bigint AS cnt FROM (SELECT 1 FROM orbit_auth_tokens o')) {
        return { rows: [{ cnt: overrides.candidate !== undefined ? overrides.candidate : 150000 }] };
      }
      if (sql.includes('SELECT s.k AS key')) return { rows: [{ key: 'api', cnt: 3200000 }, { key: 'session', cnt: 333556 }] };
      if (sql.includes('DELETE FROM orbit_auth_tokens')) {
        return { rowCount: overrides.deleteRows ? overrides.deleteRows.shift() : 0 };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  test('계획: 만료·최근 사용·사용자 최신 토큰을 보호하는 조건으로 후보를 센다(쓰기 0회)', async () => {
    const { pool, calls } = tokenPool();
    const plan = await diet.planTokenCleanup(pool, {});

    expect(plan.skipped).toBeUndefined();
    expect(plan.table).toBe('orbit_auth_tokens');
    expect(plan.candidateCount).toBe(150000);
    expect(plan.tableSizeMB).toBe(1635);
    expect(plan.estimatedReclaimableMB).toBeGreaterThan(50);
    expect(plan.policy.protectedTokenCount).toBe(2);
    expect(plan.policy.keepDaysApi).toBe(60);
    expect(plan.policy.keepDaysSession).toBe(30);

    const countSql = calls.find((c) => c.sql.includes('SELECT COUNT(*)::bigint AS cnt FROM (SELECT 1 FROM orbit_auth_tokens o')).sql;
    expect(countSql).toContain("COALESCE(o.type, 'session') = ANY($4::text[])");
    expect(countSql).toContain('o.created_at < CASE WHEN');
    expect(countSql).toContain('o.last_used_at IS NULL OR o.last_used_at < ($3)::timestamptz');
    // 중요: 발급 토큰은 expires_at 이 NULL 이다. NOT (expires_at > NOW()) 로 쓰면 NULL 이라 전부 제외된다.
    expect(countSql).toContain('(o.expires_at IS NULL OR o.expires_at <= NOW())');
    expect(countSql).toContain('NOT (o.token = ANY($5::text[]))');
    expect(countSql).toContain('LIMIT $6'); // 계획 단계 상한

    const countCall = calls.find((c) => c.sql.includes('SELECT COUNT(*)::bigint AS cnt FROM (SELECT 1 FROM orbit_auth_tokens o'));
    expect(countCall.params[3]).toEqual(['session', 'api']);
    expect(countCall.params[4]).toEqual(['keep-newest-u1', 'keep-newest-u2']);

    expect(calls.some((c) => /DELETE|VACUUM/i.test(c.sql))).toBe(false);
  });

  test('계획: 최신 토큰을 못 가려내면 아무 계획도 세우지 않는다(fail-closed)', async () => {
    const { pool } = makePool((sql) => {
      if (sql.includes('to_regclass')) return { rows: [{ reg: 'orbit_auth_tokens' }] };
      if (sql.includes('DISTINCT ON (user_id)')) throw new Error('statement timeout');
      return { rows: [] };
    });
    const plan = await diet.planTokenCleanup(pool, {});
    expect(plan.skipped).toBe(true);
    expect(plan.reason).toBe('newest_token_lookup_failed');
  });

  test('실행: dryRun 기본값이면 DELETE 를 하지 않는다', async () => {
    const { pool, calls } = tokenPool();
    const r = await diet.runTokenCleanup(pool, {});
    expect(r.dryRun).toBe(true);
    expect(calls.some((c) => c.sql.includes('DELETE FROM orbit_auth_tokens'))).toBe(false);
  });

  test('실행: --apply 는 ctid 배치로 지우고, 배치가 차면 쉬고, 작으면 멈춘다', async () => {
    const { pool, calls } = tokenPool({ deleteRows: [3, 3, 1] });
    const r = await diet.runTokenCleanup(pool, {
      dryRun: false,
      preview: false,
      batchSize: 3,
      maxBatches: 10,
      sleepSeconds: 0.1,
    });

    expect(r.mode).toBe('apply');
    expect(r.deleted).toBe(7);
    expect(r.batchesRun).toBe(3);

    const del = calls.filter((c) => c.sql.includes('DELETE FROM orbit_auth_tokens'));
    expect(del).toHaveLength(3);
    expect(del[0].sql).toMatch(/DELETE FROM orbit_auth_tokens WHERE ctid IN \(\s*SELECT o\.ctid FROM orbit_auth_tokens o WHERE/);
    expect(del[0].sql).toContain('ORDER BY o.created_at ASC LIMIT $6');
    expect(del[0].params[5]).toBe(3);

    expect(calls.filter((c) => c.sql.includes('pg_sleep'))).toHaveLength(2); // 마지막 짧은 배치 뒤에는 쉬지 않음
    expect(calls.some((c) => c.sql === 'VACUUM (ANALYZE) orbit_auth_tokens')).toBe(true);
    expect(calls.some((c) => /VACUUM FULL/i.test(c.sql))).toBe(false);
  });

  test('실행: 늦게 쓰인 토큰 보호를 위해 보호 목록을 실행 직전에 다시 계산한다', async () => {
    const { pool, calls } = tokenPool({ deleteRows: [0] });
    await diet.runTokenCleanup(pool, { dryRun: false, preview: false, sleepSeconds: 0 });
    const newestCalls = calls.filter((c) => c.sql.includes('DISTINCT ON (user_id)'));
    expect(newestCalls.length).toBe(1);
  });
});

describe('ops_relation — 오래된 파생 관계 정리·재생성', () => {
  function relationPool() {
    return makePool((sql) => {
      if (sql.includes('pg_total_relation_size')) return { rows: [{ total_bytes: 1253 * 1024 * 1024, heap_bytes: 1100 * 1024 * 1024, index_bytes: 153 * 1024 * 1024 }] };
      if (sql.includes('to_regclass')) return { rows: [{ reg: 'ops_relation' }] };
      if (sql.includes('FROM pg_stat_user_tables')) return { rows: [{ live: 1581765, dead: 38541 }] };
      if (sql.includes('SELECT COUNT(*)::bigint AS cnt FROM (SELECT 1 FROM ops_relation o')) return { rows: [{ cnt: 120000 }] };
      if (sql.includes('SELECT s.k AS key')) return { rows: [{ key: 'person_performed_action', cnt: 60000 }] };
      if (sql.includes('DELETE FROM ops_relation')) return { rowCount: 120000 };
      return { rows: [], rowCount: 0 };
    });
  }

  test('계획: source=orbit · 보존 구간 밖 · 살아있는 Action 참조 아님 · 큐레이션 관계 제외', async () => {
    const { pool, calls } = relationPool();
    const plan = await diet.planRelationCleanup(pool, { keepDays: 14 });

    expect(plan.candidateCount).toBe(120000);
    expect(plan.policy.protectRelTypes).toContain('person_is_erp_user');
    const countSql = calls.find((c) => c.sql.includes('FROM ops_relation o WHERE')).sql;
    expect(countSql).toContain('o.ts < ($1)::timestamptz');
    expect(countSql).toContain('o.source = $2');
    expect(countSql).toContain('NOT (o.rel_type = ANY($3::text[]))');
    expect(countSql).toContain('FROM unified_events ue WHERE ue.id = o.from_ref AND ue.timestamp >= ($1)::timestamptz');
    expect(countSql).toContain('FROM unified_events ue WHERE ue.id = o.to_ref AND ue.timestamp >= ($1)::timestamptz');

    expect(calls.some((c) => /DELETE/i.test(c.sql))).toBe(false);
  });

  test('기본 보존 기간은 사용자가 정한 이벤트 기준(14일)과 같다', () => {
    expect(diet.RELATION_DEFAULTS.keepDays).toBe(14);
    expect(diet.TOKEN_DEFAULTS.keepDaysApi).toBe(60);
    expect(diet.TOKEN_DEFAULTS.keepDaysSession).toBe(30);
    expect(diet.THUMBNAIL_DEFAULTS.keepDays).toBe(3);
  });

  test('실행: dryRun 기본값이면 삭제하지 않는다', async () => {
    const { pool, calls } = relationPool();
    const r = await diet.runRelationCleanup(pool, {});
    expect(r.dryRun).toBe(true);
    expect(calls.some((c) => c.sql.includes('DELETE FROM ops_relation'))).toBe(false);
  });

  test('실행: 배치 삭제 + 마지막 배치가 작으면 종료', async () => {
    const callsSeen = [];
    const { pool } = makePool((sql) => {
      if (sql.includes('pg_total_relation_size') || sql.includes('pg_indexes_size')) return { rows: [SIZE_ROW] };
      if (sql.includes('to_regclass')) return { rows: [{ reg: 'ops_relation' }] };
      if (sql.includes('FROM pg_stat_user_tables')) return { rows: [{ live: 100, dead: 0 }] };
      if (sql.includes('SELECT COUNT(*)::bigint AS cnt FROM (SELECT 1 FROM ops_relation o')) return { rows: [{ cnt: 5 }] };
      if (sql.includes('SELECT s.k AS key')) return { rows: [] };
      if (sql.includes('DELETE FROM ops_relation')) {
        const n = callsSeen.length === 0 ? 100 : 40;
        callsSeen.push(n);
        return { rowCount: n };
      }
      return { rows: [], rowCount: 0 };
    });
    const r = await diet.runRelationCleanup(pool, { dryRun: false, batchSize: 100, maxBatches: 5, sleepSeconds: 0 });
    expect(r.deleted).toBe(140);
    expect(r.batchesRun).toBe(2);
  });

  test('재생성: 48시간 창으로 나눠 승격하고, dryRun 이면 승격도 미리보기로만 돈다', async () => {
    const seen = [];
    const promote = jest.fn(async (pool, hours, opts) => {
      seen.push({ hours, ...opts });
      return { actions: 2, relations: 6, sourceEvents: 10 };
    });
    const r = await diet.rebuildRelationWindow({}, { promote, hours: 48, maxWindows: 3, dryRun: true });
    expect(r.mode).toBe('rebuild');
    expect(promote).toHaveBeenCalledTimes(3);
    expect(seen[0]).toMatchObject({ hours: 48, sinceHours: 48, untilHours: 0, dryRun: true });
    expect(seen[1]).toMatchObject({ sinceHours: 96, untilHours: 48 });
    expect(r.windows.reduce((s, w) => s + w.relations, 0)).toBe(18);
  });
});

describe('screen.analyzed — 썸네일 Drive 이관 후 비우기', () => {
  function thumbPool(rows = []) {
    let selectCount = 0;
    return makePool((sql, params) => {
      if (sql.includes('FROM pg_stat_user_tables')) return { rows: [{ live: 1009397, dead: 181 }] };
      if (sql.includes('pg_total_relation_size')) return { rows: [{ total_bytes: 3554 * 1024 * 1024, heap_bytes: 3000 * 1024 * 1024, index_bytes: 554 * 1024 * 1024 }] };
      if (sql.includes('SELECT COUNT(*)::bigint AS cnt FROM (SELECT 1 FROM events e')) return { rows: [{ cnt: 22000 }] };
      if (sql.includes('SUM(s.thumb_bytes)')) return { rows: [{ cnt: 200, bytes: 200 * 75 * 1024 }] };
      if (sql.includes('SELECT e.id, e.user_id, e.timestamp')) {
        selectCount += 1;
        return { rows: selectCount === 1 ? rows : [] };
      }
      // 실제 DB 는 UPDATE ... WHERE id = ANY($1) 의 실제 갱신 행 수를 돌려준다 — 목도 id 수로 답한다.
      if (sql.includes('UPDATE events')) return { rowCount: Array.isArray(params[0]) ? params[0].length : 0 };
      return { rows: [], rowCount: 0 };
    });
  }

  const sampleRows = [
    { id: 'sa-1', user_id: 'U-1', timestamp: '2026-11-19T01:00:00.000Z', thumbnail: 'QUJD', thumb_bytes: 120000 },
    { id: 'sa-2', user_id: 'U-1', timestamp: '2026-11-19T02:00:00.000Z', thumbnail: 'REVG', thumb_bytes: 90000 },
    { id: 'sa-3', user_id: 'U-2', timestamp: '2026-11-20T03:00:00.000Z', thumbnail: 'R0hJ', thumb_bytes: 80000 },
  ];

  test('계획: 분석 텍스트는 그대로 두고 썸네일 바이트만 회수 대상으로 센다', async () => {
    const { pool, calls } = thumbPool(sampleRows);
    const plan = await diet.planThumbnailArchive(pool, { keepDays: 3 });

    expect(plan.target).toBe('thumbnails');
    expect(plan.candidateCount).toBe(22000);
    expect(plan.avgThumbnailKB).toBe(75);
    expect(plan.estimatedReclaimableMB).toBeGreaterThan(1500);

    const countSql = calls.find((c) => c.sql.includes('SELECT COUNT(*)::bigint AS cnt FROM (SELECT 1 FROM events e')).sql;
    expect(countSql).toContain("e.type = 'screen.analyzed'");
    expect(countSql).toContain("e.data_json->>'thumbnail' IS NOT NULL");
    expect(countSql).toContain("COALESCE(e.data_json->>'thumbnail_archived', '') <> 'true'");
    expect(countSql).toContain("COALESCE(e.metadata_json->>'golden', '') <> 'true'");
    expect(countSql).toContain('to_char('); // TEXT timestamp 안전 비교(event-archiver 규칙 재사용)
    expect(calls.some((c) => /UPDATE|DELETE/i.test(c.sql))).toBe(false);
  });

  test('실행: dryRun 기본값이면 업로드도 UPDATE 도 하지 않는다', async () => {
    const upload = jest.fn();
    const { pool, calls } = thumbPool(sampleRows);
    const r = await diet.archiveThumbnails(pool, { uploader: { upload, verify: async () => true } });
    expect(r.dryRun).toBe(true);
    expect(upload).not.toHaveBeenCalled();
    expect(calls.some((c) => c.sql.includes('UPDATE events'))).toBe(false);
  });

  test('실행: Drive 설정이 없으면 아무것도 비우지 않는다(fail-closed)', async () => {
    const { pool, calls } = thumbPool(sampleRows);
    const r = await diet.archiveThumbnails(pool, { dryRun: false, preview: false, env: {} });
    expect(r.skipped).toBe(true);
    expect(r.reason).toBe('drive_not_configured');
    expect(calls.some((c) => c.sql.includes('UPDATE events'))).toBe(false);
  });

  test('실행: 업로드는 사용자·날짜 그룹 단위로 gzip 올리고, 성공한 그룹만 썸네일 키를 뺀다', async () => {
    const uploads = [];
    const upload = jest.fn(async ({ name, buffer, contentType }) => {
      uploads.push({ name, contentType, payload: JSON.parse(zlib.gunzipSync(buffer).toString('utf8')) });
      return { fileId: `file-${uploads.length}`, name };
    });
    const verify = jest.fn(async () => true);
    const { pool, calls } = thumbPool(sampleRows);

    const r = await diet.archiveThumbnails(pool, {
      dryRun: false,
      preview: false,
      uploader: { upload, verify },
      batchSize: 100,
      sleepSeconds: 0,
    });

    expect(r.batchSize).toBeUndefined(); // 내부 옵션은 노출하지 않는다
    expect(upload).toHaveBeenCalledTimes(2); // U-1/11-19, U-2/11-20
    expect(verify).toHaveBeenCalledTimes(2);
    expect(r.archivedRows).toBe(3);
    expect(r.archivedBytes).toBe(290000);

    const first = uploads[0];
    expect(first.contentType).toBe('application/gzip');
    expect(first.name).toMatch(/^orbit-thumb-U-1-2026-11-19-.*\.json\.gz$/);
    expect(first.payload.type).toBe('screen-analyzed-thumbnail-archive');
    expect(first.payload.rowCount).toBe(2);
    expect(first.payload.thumbnails.map((t) => t.id)).toEqual(['sa-1', 'sa-2']);
    expect(first.payload.thumbnails[0]).toEqual({ id: 'sa-1', timestamp: '2026-11-19T01:00:00.000Z', thumbnail: 'QUJD' });

    const updates = calls.filter((c) => c.sql.includes('UPDATE events'));
    expect(updates).toHaveLength(2);
    expect(updates[0].sql).toContain("(e.data_json - 'thumbnail') || jsonb_build_object(");
    expect(updates[0].sql).toContain("'thumbnail_archived', true");
    expect(updates[0].sql).toContain("'thumbnail_archive_file', $2::text");
    expect(updates[0].sql).toContain('unnest($4::bigint[])'); // 행별 바이트(그룹 합계 복사 금지)
    expect(updates[0].sql).not.toMatch(/data_json\s*=\s*'\{\}'/); // 분석 텍스트 통째 교체 금지
    expect(updates[0].params[0]).toEqual(['sa-1', 'sa-2']);
    expect(updates[0].params[1]).toBe('file-1');
    expect(updates[0].params[3]).toEqual([120000, 90000]);

    const logInserts = calls.filter((c) => c.sql.includes('INSERT INTO thumbnail_archive_log'));
    expect(logInserts).toHaveLength(2);
    expect(logInserts.every((c) => c.params[7] === 'success')).toBe(true);
  });

  test('실행: 업로드 실패 그룹은 DB 를 그대로 둔다(부분 실패가 데이터를 지우지 않는다)', async () => {
    const upload = jest.fn(async ({ name }) => {
      if (name.includes('U-2')) throw new Error('quota exceeded');
      return { fileId: 'ok-1', name };
    });
    const { pool, calls } = thumbPool(sampleRows);

    const r = await diet.archiveThumbnails(pool, {
      dryRun: false,
      preview: false,
      uploader: { upload, verify: async () => true },
      sleepSeconds: 0,
    });

    expect(r.archivedRows).toBe(2); // U-1 만 성공
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].userId).toBe('U-2');
    const updates = calls.filter((c) => c.sql.includes('UPDATE events'));
    expect(updates).toHaveLength(1);
    expect(updates[0].params[0]).toEqual(['sa-1', 'sa-2']);
  });

  test('실행: 원격 검증이 실패하면 비우지 않는다', async () => {
    const upload = jest.fn(async ({ name }) => ({ fileId: 'f-1', name }));
    const { pool, calls } = thumbPool(sampleRows);
    const r = await diet.archiveThumbnails(pool, {
      dryRun: false,
      preview: false,
      uploader: { upload, verify: async () => false },
      sleepSeconds: 0,
    });
    expect(r.archivedRows).toBe(0);
    expect(r.errors.length).toBe(2);
    expect(calls.some((c) => c.sql.includes('UPDATE events'))).toBe(false);
  });

  test('되돌리기: 아카이브 페이로드의 썸네일을 DB 에 되살리되, 이미 썸네일이 있는 행은 건드리지 않는다', async () => {
    const payload = { type: 'screen-analyzed-thumbnail-archive', thumbnails: sampleRows.map((r) => ({ id: r.id, timestamp: r.timestamp, thumbnail: r.thumbnail })) };

    const { pool: dryPool, calls: dryCalls } = makePool(() => ({ rows: [], rowCount: 0 }));
    const preview = await diet.restoreThumbnails(dryPool, { payload });
    expect(preview.dryRun).toBe(true);
    expect(preview.candidates).toBe(3);
    expect(dryCalls.some((c) => c.sql.includes('UPDATE events'))).toBe(false);

    const { pool, calls } = makePool(() => ({ rowCount: 3 }));
    const r = await diet.restoreThumbnails(pool, { payload, dryRun: false });
    expect(r.restored).toBe(3);
    const upd = calls.find((c) => c.sql.includes('UPDATE events'));
    expect(upd.sql).toContain("(e.data_json - 'thumbnail_archived') || jsonb_build_object('thumbnail', t.thumb)");
    expect(upd.sql).toContain("e.data_json->>'thumbnail' IS NULL");
    expect(upd.params[0]).toEqual(['sa-1', 'sa-2', 'sa-3']);
    expect(upd.params[1]).toEqual(['QUJD', 'REVG', 'R0hJ']);
  });
});

describe('공간 회수 — 비잠금 VACUUM + 재작성 안내', () => {
  test('VACUUM FULL 은 절대 쓰지 않고, 허용 표 밖의 이름은 거부한다', async () => {
    const { pool, calls } = makePool((sql) => {
      if (sql.includes('pg_total_relation_size')) return { rows: [{ total_bytes: 1024 * 1024 * 1024, heap_bytes: 900 * 1024 * 1024, index_bytes: 124 * 1024 * 1024 }] };
      if (sql.includes('pg_available_extensions')) return { rows: [{ name: 'pg_repack', default_version: '1.5.0' }] };
      if (sql.includes('pg_extension')) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });

    await expect(diet.reclaimSpace(pool, { table: 'events; DROP TABLE events' })).rejects.toThrow(/unsupported table/);

    const plan = await diet.reclaimSpace(pool, { table: 'events' });
    expect(plan.dryRun).toBe(true);
    expect(calls.some((c) => c.sql.startsWith('VACUUM'))).toBe(false);
    expect(plan.guidance.join('\n')).toContain('pg_repack');
    expect(plan.pgRepack.available).toBe(true);

    const applied = await diet.reclaimSpace(pool, { table: 'events', dryRun: false });
    expect(applied.vacuumAnalyzeRan).toBe(true);
    expect(calls.some((c) => c.sql === 'VACUUM (ANALYZE) events')).toBe(true);
    expect(calls.some((c) => /VACUUM FULL/i.test(c.sql))).toBe(false);
  });

  test('계획 합계: DB 크기에서 세 대상의 예상 회수량을 뺀 값을 보여준다', async () => {
    const { pool } = makePool((sql) => {
      if (sql.includes('pg_database_size')) return { rows: [{ bytes: 7368 * 1024 * 1024 }] };
      if (sql.includes('pg_total_relation_size')) return { rows: [{ total_bytes: 1000 * 1024 * 1024, heap_bytes: 900 * 1024 * 1024, index_bytes: 100 * 1024 * 1024 }] };
      if (sql.includes('to_regclass')) return { rows: [{ reg: 'x' }] };
      if (sql.includes('DISTINCT ON (user_id)')) return { rows: [] };
      if (sql.includes('FROM pg_stat_user_tables')) return { rows: [{ live: 1000, dead: 0 }] };
      if (sql.includes('SELECT COUNT(*)::bigint AS cnt FROM (SELECT 1 FROM orbit_auth_tokens o')) return { rows: [{ cnt: 500 }] };
      if (sql.includes('SELECT COUNT(*)::bigint AS cnt FROM (SELECT 1 FROM ops_relation o')) return { rows: [{ cnt: 500 }] };
      if (sql.includes('SELECT COUNT(*)::bigint AS cnt FROM (SELECT 1 FROM events e')) return { rows: [{ cnt: 500 }] };
      if (sql.includes('SUM(s.thumb_bytes)')) return { rows: [{ cnt: 10, bytes: 75 * 1024 * 10 }] };
      if (sql.includes('SELECT s.k AS key')) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });

    const est = await diet.estimateReduction(pool, {});
    expect(est.databaseSizeMB).toBe(7368);
    // 토큰 1000MB×500/1000=500, 관계 1000MB×500/1000=500, 썸네일 500×75KB≈36.62
    expect(est.targets.tokens.estimatedReclaimableMB).toBe(500);
    expect(est.targets.relations.estimatedReclaimableMB).toBe(500);
    expect(est.targets.thumbnails.estimatedReclaimableMB).toBeCloseTo(36.62, 1);
    expect(est.estimatedReclaimableMB).toBeCloseTo(1036.62, 1);
    expect(est.estimatedLiveSizeAfterMB).toBeCloseTo(6331.38, 1);
    expect(est.physicalShrinkNote).toContain('pg_database_size');
    expect(est.planHash).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe('CLI/마이그레이션 정적 가드', () => {
  test('CLI 기본값은 dry-run 이고, --apply 에서만 해제된다', () => {
    expect(pgDietCli.parseArgs([])).toMatchObject({ target: 'all', dryRun: true, apply: false, verify: true });
    expect(pgDietCli.parseArgs(['--apply', '--target', 'thumbnails', '--thumb-keep-days', '7'])).toMatchObject({
      target: 'thumbnails', dryRun: false, apply: true, thumbKeepDays: 7,
    });
    expect(() => pgDietCli.parseArgs(['--target', 'nope'])).toThrow(/unknown --target/);
    expect(pgDietCli.parseArgs(['--target', 'restore', '--restore-file', '/tmp/a.json.gz'])).toMatchObject({
      target: 'restore', restoreFile: '/tmp/a.json.gz', dryRun: true,
    });
  });

  test('0022 마이그레이션은 CONCURRENTLY 인덱스만 만들고 VACUUM FULL 을 쓰지 않는다', () => {
    const up = fs.readFileSync(path.join(__dirname, '..', '..', 'migrations', '0022_orbit_db_diet_indexes.sql'), 'utf8');
    const down = fs.readFileSync(path.join(__dirname, '..', '..', 'migrations', '0022_orbit_db_diet_indexes.down.sql'), 'utf8');
    expect(up).toContain('CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_opsrel_source_ts');
    expect(up).toContain('CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_opsrel_ws_ts');
    expect(up).not.toMatch(/VACUUM/i);
    expect(down).toContain('DROP INDEX CONCURRENTLY IF EXISTS idx_opsrel_source_ts');
    expect(down).toContain("DELETE FROM _migrations WHERE name = '0022_orbit_db_diet_indexes.sql'");
  });

  test('라우터는 관리자를 하나라도 안 거치면 열리지 않는다(정적 배선 확인)', () => {
    const serverSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');
    expect(serverSrc).toContain("app.use('/api/data/diet', require('./routes/data-diet')({ getDb: dbModule.getDb, adminCheck: (req) => _adminGate.check(req) }));");
    const routeSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'routes', 'data-diet.js'), 'utf8');
    expect(routeSrc).toContain('router.use(createCheckMiddleware(adminCheck))');
    expect(routeSrc).toContain("toBool(q(req, 'dryRun'), true)");
  });
});
