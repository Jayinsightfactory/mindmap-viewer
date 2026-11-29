'use strict';
/**
 * /api/data/diet 잠금·기본값 회귀 시험 (2026-11-29)
 *
 * 왜: 이 주소들은 오래된 행을 지우고 직원 화면 썸네일을 DB 에서 비운다.
 *     저장소가 공개라 주소도 공개이므로, 주소를 아는 것과 실행 권한은 무관해야 한다.
 *     그리고 한 번의 POST 실수로 데이터가 사라지지 않도록 기본값은 dry-run 이어야 한다.
 */
const http = require('http');
const express = require('express');

const createDataDietRouter = require('../../routes/data-diet');

const TOKEN = 'test-admin-token';

function fakeAdminCheck(req) {
  const raw = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim() || String(req.query.token || '').trim();
  if (!raw) return 401;
  return raw === TOKEN ? 0 : 403;
}

function fakeDiet() {
  const calls = [];
  const record = (name) => async (_db, opts) => {
    calls.push({ name, opts });
    return { target: name, mode: opts.dryRun === false ? 'apply' : 'dry-run', deleted: 0, archivedRows: 0 };
  };
  return {
    calls,
    estimateReduction: async () => ({ databaseSizeMB: 7368, estimatedReclaimableMB: 1, targets: {} }),
    runTokenCleanup: record('tokens'),
    runRelationCleanup: record('relations'),
    rebuildRelationWindow: jest.fn(async () => ({ windows: [] })),
    archiveThumbnails: record('thumbnails'),
    reclaimSpace: record('reclaim'),
  };
}

function stubDb() {
  return { query: async () => ({ rows: [], rowCount: 0 }) };
}

function startServer({ diet, adminCheck = fakeAdminCheck } = {}) {
  const app = express();
  app.use(express.json());
  // adminCheck: null 은 '배선 누락' 시뮬레이션(구조분해 기본값이 걸리지 않게 명시적 null)
  app.use('/api/data/diet', createDataDietRouter({ getDb: stubDb, adminCheck, diet }));
  return new Promise((resolve) => {
    const srv = http.createServer(app).listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function call(srv, { method = 'GET', path, token }) {
  const { port } = srv.address();
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let d = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { d += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('/api/data/diet — 관리자 전용 + 기본 dry-run', () => {
  let srv;
  let diet;
  beforeAll(async () => {
    diet = fakeDiet();
    srv = await startServer({ diet });
  });
  afterAll(() => new Promise((resolve) => srv.close(resolve)));

  test('토큰 없이는 계획도 실행도 열리지 않는다(401)', async () => {
    expect((await call(srv, { path: '/api/data/diet/plan' })).status).toBe(401);
    expect((await call(srv, { method: 'POST', path: '/api/data/diet/tokens' })).status).toBe(401);
    expect((await call(srv, { method: 'POST', path: '/api/data/diet/thumbnails?dryRun=false' })).status).toBe(401);
  });

  test('모르는 토큰은 403', async () => {
    const res = await call(srv, { method: 'POST', path: '/api/data/diet/tokens?dryRun=false', token: 'nope' });
    expect(res.status).toBe(403);
  });

  test('관리자여도 dryRun 을 명시하지 않으면 실행 함수에 dryRun:true 가 간다', async () => {
    diet.calls.length = 0;
    const res = await call(srv, { method: 'POST', path: '/api/data/diet/tokens', token: TOKEN });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).mode).toBe('dry-run');
    expect(diet.calls[0].opts.dryRun).toBe(true);

    await call(srv, { method: 'POST', path: '/api/data/diet/relations', token: TOKEN });
    await call(srv, { method: 'POST', path: '/api/data/diet/thumbnails', token: TOKEN });
    expect(diet.calls.map((c) => c.opts.dryRun)).toEqual([true, true, true]);
  });

  test('dryRun=false 일 때만 실제 실행이다 — 그리고 rebuild 는 따로 켜야 한다', async () => {
    diet.calls.length = 0;
    await call(srv, { method: 'POST', path: '/api/data/diet/relations?dryRun=false', token: TOKEN });
    expect(diet.calls[0].opts.dryRun).toBe(false);
    expect(diet.rebuildRelationWindow).not.toHaveBeenCalled();

    await call(srv, { method: 'POST', path: '/api/data/diet/relations?dryRun=false&rebuild=1&maxWindows=2', token: TOKEN });
    expect(diet.rebuildRelationWindow).toHaveBeenCalledTimes(1);
    expect(diet.rebuildRelationWindow.mock.calls[0][1]).toMatchObject({ dryRun: false, maxWindows: 2 });
  });

  test('계획 조회는 읽기만 한다', async () => {
    diet.calls.length = 0;
    const res = await call(srv, { path: '/api/data/diet/plan?thumbKeepDays=7', token: TOKEN });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ ok: true, databaseSizeMB: 7368 });
    expect(diet.calls).toHaveLength(0);
  });

  test('adminCheck 배선이 없으면 fail-closed(403)', async () => {
    const bare = await startServer({ adminCheck: null });
    try {
      expect((await call(bare, { path: '/api/data/diet/plan' })).status).toBe(403);
    } finally {
      await new Promise((resolve) => bare.close(resolve));
    }
  });
});
