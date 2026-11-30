'use strict';
/**
 * orbit_ 토큰 관찰·강제 시험 (2026-11-30)
 *
 * 지켜야 하는 것:
 *   1) 기본은 observe — 미등록 토큰도 통과시키되 기록한다(바로 잠그면 옛 데몬이 끊긴다).
 *   2) enforce 로 바꾸면 미등록 토큰은 401, 등록 토큰은 통과.
 *   3) 확인 결과는 캐시해 매 요청 DB 를 보지 않는다.
 *   4) DB 조회가 실패하면 '미상'으로 두고 막지 않는다(확인 수단 장애로 서비스가 멈추지 않게).
 *   5) 토큰 값은 저장하지 않는다 — 접두어만.
 */
const http = require('http');
const express = require('express');

const { createOrbitTokenGuard, ORBIT_TOKEN_PATHS } = require('../../src/orbit-token-guard');

function fakePool(registered = []) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/FROM orbit_auth_tokens/.test(sql)) {
        const hit = registered.includes(params[0]);
        return { rows: hit ? [{ user_id: 'MN-TEST-USER' }] : [] };
      }
      return { rows: [], rowCount: 0 };
    },
  };
}

function startApp(guard) {
  const app = express();
  app.use(ORBIT_TOKEN_PATHS, guard.middleware);
  app.get('/api/vision/spool/list', (req, res) => res.json({ ok: true }));
  app.get('/api/sheet/issues', (req, res) => res.json({ ok: true, issues: [] }));
  return new Promise((resolve) => {
    const srv = http.createServer(app).listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function get(port, path, token) {
  return new Promise((resolve, reject) => {
    const headers = token ? { authorization: `Bearer ${token}` } : {};
    const req = http.request({ host: '127.0.0.1', port, path, headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: body ? JSON.parse(body) : {} }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('orbit-token-guard — 대상 주소', () => {
  test('쓰기 주소(직원 표시명 변경)도 같은 문 뒤에 있다', () => {
    expect(ORBIT_TOKEN_PATHS).toContain('/api/admin/rename-user');
    expect(ORBIT_TOKEN_PATHS).toContain('/api/vision/screen-input');
    expect(ORBIT_TOKEN_PATHS).toContain('/api/sheet/issues');
    expect(ORBIT_TOKEN_PATHS.length).toBeGreaterThanOrEqual(14);
  });
});

describe('orbit-token-guard — observe(기본)', () => {
  test('미등록 토큰도 통과시키고, 미등록 접두어로 집계한다', async () => {
    const pool = fakePool([]);
    const guard = createOrbitTokenGuard({ getPool: () => pool, env: {} });
    const srv = await startApp(guard);
    const port = srv.address().port;
    const r1 = await get(port, '/api/vision/spool/list', 'orbit_legacy0001');
    const r2 = await get(port, '/api/sheet/issues', 'orbit_legacy0001');
    srv.close();
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const s = guard.summary();
    expect(s.mode).toBe('observe');
    expect(s.totalCalls).toBe(2);
    expect(s.unknownTokens[0].prefix).toBe('orbit_legacy');
    expect(s.unknownTokens[0].calls).toBe(2);
    expect(s.unknownTokens[0].paths).toContain('/api/sheet/issues');
  });

  test('등록 토큰은 unknown 에 들어가지 않는다', async () => {
    const pool = fakePool(['orbit_registered01']);
    const guard = createOrbitTokenGuard({ getPool: () => pool, env: {} });
    const srv = await startApp(guard);
    const port = srv.address().port;
    await get(port, '/api/vision/spool/list', 'orbit_registered01');
    srv.close();
    const s = guard.summary();
    expect(s.unknownTokens.length).toBe(0);
    expect(s.byPath[0].registered).toBe(true);
  });

  test('같은 토큰은 캐시되어 DB 를 한 번만 본다', async () => {
    const pool = fakePool(['orbit_registered01']);
    const guard = createOrbitTokenGuard({ getPool: () => pool, env: {} });
    const srv = await startApp(guard);
    const port = srv.address().port;
    for (let i = 0; i < 5; i++) await get(port, '/api/vision/spool/list', 'orbit_registered01');
    srv.close();
    expect(pool.calls.filter((c) => /FROM orbit_auth_tokens/.test(c.sql)).length).toBe(1);
  });
});

describe('orbit-token-guard — enforce', () => {
  test('미등록 토큰은 401, 등록 토큰은 통과', async () => {
    const pool = fakePool(['orbit_registered01']);
    const guard = createOrbitTokenGuard({ getPool: () => pool, env: { ORBIT_TOKEN_MODE: 'enforce' } });
    const srv = await startApp(guard);
    const port = srv.address().port;
    const bad = await get(port, '/api/vision/spool/list', 'orbit_whatever');
    const good = await get(port, '/api/vision/spool/list', 'orbit_registered01');
    srv.close();
    expect(bad.status).toBe(401);
    expect(bad.body.reason).toBe('token_not_registered');
    expect(good.status).toBe(200);
  });

  test('토큰이 없거나 orbit_ 로 시작하지 않으면 401', async () => {
    const guard = createOrbitTokenGuard({ getPool: () => fakePool([]), env: { ORBIT_TOKEN_MODE: 'enforce' } });
    const srv = await startApp(guard);
    const port = srv.address().port;
    const none = await get(port, '/api/vision/spool/list');
    const other = await get(port, '/api/vision/spool/list', 'abc123');
    srv.close();
    expect(none.status).toBe(401);
    expect(other.status).toBe(401);
  });

  test('DB 조회가 실패하면 막지 않는다(확인 수단 장애로 서비스 중단 금지)', async () => {
    const guard = createOrbitTokenGuard({
      getPool: () => ({ query: async () => { throw new Error('pg down'); } }),
      env: { ORBIT_TOKEN_MODE: 'enforce' },
    });
    const srv = await startApp(guard);
    const port = srv.address().port;
    const r = await get(port, '/api/vision/spool/list', 'orbit_whatever');
    srv.close();
    expect(r.status).toBe(200);
  });
});

describe('orbit-token-guard — 기록', () => {
  test('flush 는 토큰 값이 아니라 접두어·경로·건수만 남긴다', async () => {
    const pool = fakePool([]);
    const guard = createOrbitTokenGuard({ getPool: () => pool, env: {} });
    const srv = await startApp(guard);
    const port = srv.address().port;
    await get(port, '/api/sheet/issues', 'orbit_legacy0001');
    srv.close();
    const res = await guard.flush();
    expect(res.flushed).toBe(1);
    const inserts = pool.calls.filter((c) => /INSERT INTO orbit_token_calls/.test(c.sql));
    expect(inserts.length).toBe(1);
    // 파라미터: [hour, prefix, path, registered, calls] — 전체 토큰이 들어가면 안 된다
    expect(inserts[0].params[1]).toBe('orbit_legacy');
    expect(JSON.stringify(inserts[0].params)).not.toContain('orbit_legacy0001');
    expect(inserts[0].params[2]).toBe('/api/sheet/issues');
  });
});
