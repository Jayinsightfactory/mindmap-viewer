'use strict';
/**
 * routes/db-maintenance.js — 잠금이 걸리는 '표 재작성(VACUUM FULL)'을 안전한 창에서만 실행한다.
 *
 * 왜 필요한가 (2026-11-30 실측):
 *   - 운영 DB는 7,464MB 인데, events 의 실제 데이터는 약 640MB다. 나머지 약 2.9GB는 그동안의 삭제로
 *     생긴 빈 공간이다(파일 크기는 줄지 않는다). ops_relation 도 164,429행에 1,326MB다.
 *   - 지금 있는 주소는 `VACUUM (ANALYZE)` 뿐이다. 그건 빈 공간을 '다시 쓸 수 있게' 표시할 뿐 파일을 줄이지 않는다.
 *   - 파일을 실제로 줄이려면 표 재작성(VACUUM FULL)이 필요하고, 그 동안 그 표는 **쓰기 잠금(ACCESS EXCLUSIVE)**이 걸린다.
 *     pagerduty 없이 낮에 걸면 데몬들이 밀린다. 그래서 ① 관리자 전용 ② 새벽 창(기본 02:00~04:30 KST) 밖 거부
 *     ③ 표 하나씩 ④ 확인 문자열 일치 ⑤ 잠금/문장 시간 제한 ⑥ 전후 크기·행 수 보고 로 묶는다.
 *
 * 사용(예약 실행):
 *   GET  /api/admin/db-maintenance/plan
 *   POST /api/admin/db-maintenance/vacuum-full?table=events&confirm=events
 *   POST /api/admin/db-maintenance/vacuum-full?table=ops_relation&confirm=ops_relation
 *
 * 안전:
 *   - adminCheck 를 넘기지 않으면 열리지 않는다(fail-closed).
 *   - 표 이름은 허용목록에서만 고른다(문자열 보간 없음 — 목록에 있는 그대로만).
 *   - `confirm` 이 표 이름과 정확히 같아야 한다(주소 오타·자동 재시도로 실수 실행 방지).
 *   - 창 밖에서 강제로 하려면 `force=1` 과 `confirm=<표>` 를 **둘 다** 줘야 한다.
 *   - lock_timeout 을 걸어, 다른 세션이 그 표를 잡고 있으면 기다리다 죽지 않고 빨리 실패한다.
 */
const express = require('express');
const { createCheckMiddleware } = require('../src/admin-gate');

const ALLOWED_TABLES = ['events', 'unified_events', 'ops_relation', 'orbit_auth_tokens', 'orbit_access_audit', 'sessions'];

// 기본 유지보수 창 — 02:00 ~ 04:30 (Asia/Seoul)
const WINDOW_START_MIN = 2 * 60;
const WINDOW_END_MIN = 4 * 60 + 30;

function seoulMinutes(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const h = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return h * 60 + m;
}

function inMaintenanceWindow(date = new Date()) {
  const mins = seoulMinutes(date);
  return mins >= WINDOW_START_MIN && mins <= WINDOW_END_MIN;
}

function tableSizeQuery(table) {
  return `SELECT pg_size_pretty(pg_total_relation_size('${table}')) AS pretty,
                 pg_total_relation_size('${table}') AS bytes`;
}

function createDbMaintenanceRouter({ getDb, adminCheck, now = () => new Date() } = {}) {
  const router = express.Router();
  router.use(createCheckMiddleware(adminCheck));

  function pool(res) {
    const db = typeof getDb === 'function' ? getDb() : null;
    if (!db?.query) {
      res.status(503).json({ error: 'db not available' });
      return null;
    }
    return db;
  }

  async function measure(db, table) {
    const t = await db.query(tableSizeQuery(table));
    const c = await db.query(`SELECT COUNT(*)::bigint AS cnt FROM ${table}`);
    return {
      table,
      size: t.rows[0]?.pretty,
      bytes: Number(t.rows[0]?.bytes || 0),
      rows: Number(c.rows[0]?.cnt || 0),
    };
  }

  // GET /plan — 재작성 후보와 지금 창 안인지 (읽기만)
  router.get('/plan', async (req, res) => {
    const db = pool(res);
    if (!db) return;
    try {
      const at = now();
      const tables = [];
      for (const table of ALLOWED_TABLES) {
        try {
          tables.push(await measure(db, table));
        } catch (e) {
          tables.push({ table, error: e.message });
        }
      }
      const totalBytes = tables.reduce((s, t) => s + (t.bytes || 0), 0);
      res.json({
        ok: true,
        at: at.toISOString(),
        seoulMinutes: seoulMinutes(at),
        inWindow: inMaintenanceWindow(at),
        window: { startMin: WINDOW_START_MIN, endMin: WINDOW_END_MIN, timezone: 'Asia/Seoul' },
        allowedTables: ALLOWED_TABLES,
        tables,
        // 재작성은 표 크기만큼 임시 공간을 더 쓴다 — 볼륨 여유가 표 크기의 2배는 있어야 한다.
        rewriteNeedsBytes: totalBytes,
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // POST /vacuum-full?table=events&confirm=events — 표 하나를 재작성한다(쓰기 잠금).
  router.post('/vacuum-full', async (req, res) => {
    const db = pool(res);
    if (!db) return;
    const table = String(req.query.table || req.body?.table || '').trim();
    const confirm = String(req.query.confirm || req.body?.confirm || '').trim();
    const force = String(req.query.force || '') === '1';

    if (!ALLOWED_TABLES.includes(table)) {
      return res.status(400).json({ error: 'table not allowed', allowedTables: ALLOWED_TABLES });
    }
    if (confirm !== table) {
      return res.status(400).json({ error: 'confirm must equal table name', table });
    }
    const at = now();
    if (!force && !inMaintenanceWindow(at)) {
      return res.status(409).json({
        error: 'outside maintenance window',
        window: '02:00-04:30 Asia/Seoul',
        seoulMinutes: seoulMinutes(at),
        hint: '창 밖에서 정말 필요하면 force=1 과 confirm=<table> 을 함께 준다',
      });
    }
    if (force && req.query.forceConfirm !== 'yes-i-know') {
      return res.status(400).json({ error: 'force needs forceConfirm=yes-i-know' });
    }

    const before = await measure(db, table).catch((e) => ({ table, error: e.message }));
    const startedAt = Date.now();
    let client;
    try {
      client = typeof db.connect === 'function' ? await db.connect() : db;
      // 다른 세션이 이 표를 잡고 있으면 오래 기다리지 않는다. 문장은 길게 허용(재작성 자체는 오래 걸린다).
      await client.query("SET lock_timeout = '20s'");
      await client.query("SET statement_timeout = '5400s'");
      await client.query(`VACUUM (FULL, ANALYZE) ${table}`);
    } catch (e) {
      if (client && typeof client.release === 'function') client.release();
      return res.status(500).json({
        ok: false, table, error: e.message, tookMs: Date.now() - startedAt, before,
      });
    }
    if (client && typeof client.release === 'function') client.release();

    const after = await measure(db, table).catch((e) => ({ table, error: e.message }));
    const savedMB = before?.bytes && after?.bytes ? Math.round((before.bytes - after.bytes) / 1024 / 1024) : null;
    console.log(`[db-maintenance] VACUUM FULL ${table}: ${before?.size || '?'} → ${after?.size || '?'} (${savedMB}MB 회수, ${Date.now() - startedAt}ms)`);
    res.json({
      ok: true,
      table,
      forced: force,
      before,
      after,
      savedMB,
      tookMs: Date.now() - startedAt,
    });
  });

  return router;
}

module.exports = createDbMaintenanceRouter;
module.exports.ALLOWED_TABLES = ALLOWED_TABLES;
module.exports.inMaintenanceWindow = inMaintenanceWindow;
module.exports.seoulMinutes = seoulMinutes;
