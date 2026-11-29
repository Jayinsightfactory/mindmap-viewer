'use strict';
/**
 * /api/data 잠금 회귀 시험 (2026-11-29)
 *
 * 왜: /api/data/export(직원 업무 기록 내려받기)·/api/data/archive(오래된 행 대량 삭제)가
 *     자격 검사 없이 열려 있었다. 저장소가 공개라 주소도 공개이므로 토큰만 있으면 되는 상태로 바꾼다.
 *     /api/data/health 는 지휘실 정기 점검이 토큰 없이 부르므로 그대로 열려 있어야 한다.
 */
const http = require('http');
const express = require('express');

const createDataArchiveRouter = require('../../routes/data-archive');

const TOKEN = 'test-admin-token';

// 규칙 확인은 src/admin-gate 시험이 따로 한다. 여기서는 "라우터가 자격 검사를 거쳐 막는가"만 본다.
function fakeAdminCheck(req) {
  const raw = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim() || String(req.query.token || '').trim();
  if (!raw) return 401;
  return raw === TOKEN ? 0 : 403;
}

function stubDb() {
  return {
    query: async () => ({ rows: [{ bytes: '1048576', total: '0', cnt: '0', oldest: null, newest: null }], rowCount: 0 }),
  };
}

function startServer(routerOptions = {}) {
  const app = express();
  app.use('/api/data', createDataArchiveRouter(Object.assign({
    getDb: stubDb,
    adminCheck: fakeAdminCheck,
    autoSchedule: false,
  }, routerOptions)));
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

describe('/api/data 잠금 — 관리자만 내보내기·삭제', () => {
  let srv;
  beforeAll(async () => { srv = await startServer(); });
  afterAll(() => new Promise((resolve) => srv.close(resolve)));

  test('토큰 없이 내보내기(/export)는 401', async () => {
    const res = await call(srv, { path: '/api/data/export?days=1' });
    expect(res.status).toBe(401);
    expect(res.body).not.toContain('data_json');
  });

  test('모르는 토큰으로 내보내기는 403', async () => {
    const res = await call(srv, { path: '/api/data/export?days=1', token: 'nope' });
    expect(res.status).toBe(403);
  });

  test('관리자 토큰이면 내보내기가 통과한다', async () => {
    const res = await call(srv, { path: '/api/data/export?days=1', token: TOKEN });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toHaveProperty('data');
  });

  test('토큰 없이 아카이브 실행(/archive)은 401 — 미리보기 포함', async () => {
    const res = await call(srv, { method: 'POST', path: '/api/data/archive?keepDays=30' });
    expect(res.status).toBe(401);
    const del = await call(srv, { method: 'POST', path: '/api/data/archive?keepDays=30&dryRun=false' });
    expect(del.status).toBe(401);
  });

  test('토큰 없이 실제 삭제(dryRun=false)는 막힌다', async () => {
    const res = await call(srv, { method: 'POST', path: '/api/data/archive?keepDays=3650&dryRun=false', token: 'nope' });
    expect(res.status).toBe(403);
  });

  test('관리자 토큰이면 아카이브 미리보기가 통과한다', async () => {
    const res = await call(srv, { method: 'POST', path: '/api/data/archive?keepDays=30', token: TOKEN });
    expect(res.status).toBe(200);
  });

  test('건강 확인(/health)은 지금처럼 토큰 없이 열려 있다(지휘실 정기 점검)', async () => {
    const res = await call(srv, { path: '/api/data/health' });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toHaveProperty('database');
  });

  test('adminCheck 를 넘기지 않고 만들어도 잠긴 채로 뜬다(배선 누락 시 fail-closed)', async () => {
    const bare = await startServer({ adminCheck: undefined });
    try {
      const res = await call(bare, { path: '/api/data/export?days=1' });
      expect(res.status).toBe(403);
    } finally {
      await new Promise((resolve) => bare.close(resolve));
    }
  });
});
