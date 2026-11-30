'use strict';
/**
 * 표 재작성(VACUUM FULL) 실행 주소 시험 (2026-11-30)
 *
 * 지켜야 하는 것:
 *   1) 관리자 전용(fail-closed)
 *   2) 새벽 창(02:00~04:30 KST) 밖에서는 거부 — 쓰기 잠금이 걸리기 때문
 *   3) 표 이름은 허용목록에서만, confirm 이 표 이름과 정확히 같을 때만
 *   4) 실제로 `VACUUM (FULL, ANALYZE) <표>` 를 잠금 시간제한과 함께 실행
 *   5) 전후 크기·행 수를 돌려준다
 */
const http = require('http');
const express = require('express');

const createDbMaintenanceRouter = require('../../routes/db-maintenance');

const TOKEN = 'test-admin-token';

function fakeAdminCheck(req) {
  const raw = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim()
    || String(req.query.token || '').trim();
  if (!raw) return 401;
  return raw === TOKEN ? 0 : 403;
}

// 표 크기를 조금씩 바꿔 주는 가짜 DB — VACUUM FULL 전후 차이를 보기 위함
function stubDb() {
  const calls = [];
  const sizes = { events: 3_660_000_000, ops_relation: 1_390_000_000 };
  let vacuumed = false;
  const client = {
    query: async (sql) => {
      calls.push({ on: 'client', sql });
      if (/VACUUM \(FULL, ANALYZE\) events/.test(sql)) {
        vacuumed = true;
        sizes.events = 700_000_000;
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => calls.push({ on: 'client', sql: 'RELEASE' }),
  };
  return {
    calls,
    sizes,
    get vacuumed() { return vacuumed; },
    connect: async () => client,
    query: async (sql) => {
      calls.push({ on: 'pool', sql });
      if (/pg_total_relation_size/.test(sql)) {
        const m = sql.match(/pg_total_relation_size\('([a-z_]+)'\)/);
        const t = m ? m[1] : 'events';
        const bytes = sizes[t] || 1_000_000;
        return { rows: [{ pretty: `${Math.round(bytes / 1024 / 1024)} MB`, bytes }] };
      }
      if (/COUNT\(\*\)::bigint/.test(sql)) {
        const m = sql.match(/FROM ([a-z_]+)/);
        return { rows: [{ cnt: m && m[1] === 'events' ? '1059000' : '164000' }] };
      }
      return { rows: [], rowCount: 0 };
    },
  };
}

function startServer(db, nowFn) {
  const app = express();
  app.use('/api/admin/db-maintenance', createDbMaintenanceRouter({
    getDb: () => db,
    adminCheck: fakeAdminCheck,
    now: nowFn,
  }));
  return new Promise((resolve) => {
    const srv = http.createServer(app).listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function call(port, method, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: body ? JSON.parse(body) : {} }));
    });
    req.on('error', reject);
    req.end();
  });
}

// 2026-11-30 02:30 KST = 2026-11-29T17:30:00Z
const AT_0230_KST = new Date('2026-11-29T17:30:00Z');
const AT_1930_KST = new Date('2026-11-30T10:30:00Z');

describe('db-maintenance — 창(window) 판정', () => {
  test('02:30 KST 는 창 안, 19:30 KST 는 창 밖', () => {
    const { inMaintenanceWindow, seoulMinutes } = createDbMaintenanceRouter;
    expect(seoulMinutes(AT_0230_KST)).toBe(150);
    expect(inMaintenanceWindow(AT_0230_KST)).toBe(true);
    expect(inMaintenanceWindow(AT_1930_KST)).toBe(false);
  });
});

describe('db-maintenance — /vacuum-full', () => {
  test('자격이 없으면 401, 관리자가 아니면 403', async () => {
    const db = stubDb();
    const srv = await startServer(db, () => AT_0230_KST);
    const port = srv.address().port;
    expect((await call(port, 'POST', '/api/admin/db-maintenance/vacuum-full?table=events&confirm=events')).status).toBe(401);
    expect((await call(port, 'POST', '/api/admin/db-maintenance/vacuum-full?table=events&confirm=events', { authorization: 'Bearer nope' })).status).toBe(403);
    srv.close();
  });

  test('창 밖에서는 거부하고 아무것도 실행하지 않는다', async () => {
    const db = stubDb();
    const srv = await startServer(db, () => AT_1930_KST);
    const port = srv.address().port;
    const r = await call(port, 'POST', '/api/admin/db-maintenance/vacuum-full?table=events&confirm=events', { authorization: `Bearer ${TOKEN}` });
    srv.close();
    expect(r.status).toBe(409);
    expect(db.vacuumed).toBe(false);
    expect(db.calls.some((c) => /VACUUM/.test(c.sql))).toBe(false);
  });

  test('허용목록에 없는 표·confirm 불일치는 400', async () => {
    const db = stubDb();
    const srv = await startServer(db, () => AT_0230_KST);
    const port = srv.address().port;
    const a = await call(port, 'POST', '/api/admin/db-maintenance/vacuum-full?table=orbit_auth_users;DROP&confirm=x', { authorization: `Bearer ${TOKEN}` });
    const b = await call(port, 'POST', '/api/admin/db-maintenance/vacuum-full?table=events&confirm=ops_relation', { authorization: `Bearer ${TOKEN}` });
    srv.close();
    expect(a.status).toBe(400);
    expect(b.status).toBe(400);
    expect(db.calls.some((c) => /VACUUM/.test(c.sql))).toBe(false);
  });

  test('창 안에서는 VACUUM (FULL, ANALYZE) 를 시간제한과 함께 실행하고 전후 크기를 돌려준다', async () => {
    const db = stubDb();
    const srv = await startServer(db, () => AT_0230_KST);
    const port = srv.address().port;
    const r = await call(port, 'POST', '/api/admin/db-maintenance/vacuum-full?table=events&confirm=events', { authorization: `Bearer ${TOKEN}` });
    srv.close();
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    const sqls = db.calls.map((c) => c.sql);
    expect(sqls).toContain("SET lock_timeout = '20s'");
    expect(sqls).toContain("SET statement_timeout = '5400s'");
    expect(sqls).toContain('VACUUM (FULL, ANALYZE) events');
    expect(r.body.before.bytes).toBeGreaterThan(r.body.after.bytes);
    expect(r.body.savedMB).toBeGreaterThan(2000);
  });

  test('force=1 이라도 forceConfirm 이 없으면 거부한다', async () => {
    const db = stubDb();
    const srv = await startServer(db, () => AT_1930_KST);
    const port = srv.address().port;
    const r = await call(port, 'POST', '/api/admin/db-maintenance/vacuum-full?table=events&confirm=events&force=1', { authorization: `Bearer ${TOKEN}` });
    srv.close();
    expect(r.status).toBe(400);
    expect(db.vacuumed).toBe(false);
  });
});

describe('db-maintenance — /plan', () => {
  test('표별 크기·행 수와 창 상태를 읽기만 해서 돌려준다', async () => {
    const db = stubDb();
    const srv = await startServer(db, () => AT_1930_KST);
    const port = srv.address().port;
    const r = await call(port, 'GET', '/api/admin/db-maintenance/plan', { authorization: `Bearer ${TOKEN}` });
    srv.close();
    expect(r.status).toBe(200);
    expect(r.body.inWindow).toBe(false);
    expect(r.body.tables.find((t) => t.table === 'events').rows).toBe(1059000);
    expect(db.calls.some((c) => /VACUUM/.test(c.sql))).toBe(false);
  });
});
