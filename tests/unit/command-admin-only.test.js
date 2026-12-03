'use strict';
/**
 * 직원 PC 명령 보내기 경로 관리자 전용 잠금 시험 (2026-12-03)
 *
 * 왜: 명령 큐에 넣는 경로 중 로그인 없이(force-update·force-restart·clear-commands·automation/test·capture-timing POST)
 *     또는 직원용 orbit_ 토큰만으로(force-update-all) 열려 있는 것이 있었다. 보내는 쪽은 관리자만, 받는 쪽(PC 폴링)은 그대로.
 * 방법: server.js 에서 각 경로의 실제 코드를 잘라 가짜 app·DB·열쇠 판정으로 돌린다(서버 기동·PG 불필요).
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const createAdminGate = require('../../src/admin-gate');

const SRC = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8').replace(/\r\n/g, '\n');

const ADMIN = 'admin-api-token';      // ADMIN_TOKENS 에 있는 열쇠
const MASTER = 'master-token';
const PG_ADMIN = 'pg-only-admin';     // 관리자 이메일 계정인데 PG 에만 있는 열쇠(동기 판정은 못 봄)
const EMPLOYEE = 'orbit_employee_token';

function bearer(req) { return String((req.headers && req.headers.authorization) || '').replace(/^Bearer\s+/i, '').trim(); }

function sliceRoute(start) {
  const i = SRC.indexOf(start);
  if (i < 0) throw new Error('못 찾음: ' + start);
  const end = SRC.indexOf('\n});\n', i);
  return SRC.slice(i, end + 5);
}

function makeEnv() {
  const queued = [];
  const env = {
    ADMIN_EMAILS: ['owner@example.test'],
    isMasterToken: (t) => t === MASTER,
    isAdminToken: (t) => t === ADMIN,
  };
  const isAdminReqAsync = async (req) => [ADMIN, PG_ADMIN].includes(bearer(req));
  const resolveAdmin = (req) => {
    const t = bearer(req);
    if (t === ADMIN) return { user: { id: 'admin', email: 'owner@example.test' }, isAdmin: true, token: t };
    if (t === EMPLOYEE) return { user: { id: 'E1', email: 'staff@example.test' }, isAdmin: false, token: t };
    return { user: null, isAdmin: false, token: t };
  };
  const gate = createAdminGate({
    isMasterToken: env.isMasterToken, isAdminToken: env.isAdminToken, isAdminReqAsync,
  });
  const pool = { query: async () => ({ rows: [], rowCount: 0 }) };
  const _daemonCmdQueue = {
    enqueue: async (_p, c) => { queued.push(c); return { id: queued.length, deduped: false, expires_at: null }; },
    fetchForHost: async () => [],
    stableJson: (o) => JSON.stringify(o),
  };
  return { env, isAdminReqAsync, resolveAdmin, gate, pool, _daemonCmdQueue, queued };
}

function buildApp(routes) {
  const ctx = makeEnv();
  global._daemonCommands = {};
  const app = express();
  app.use(express.json());
  const names = ['app', 'env', 'resolveAdmin', 'isAdminReqAsync', '_adminGate', 'dbModule', '_daemonCmdQueue',
    '_DAEMON_CMD_MAX_PER_HOST', '_sanitizeDaemonCommands', 'console', 'process'];
  const code = routes.map(sliceRoute).join('\n');
  const fn = new Function(...names, code);
  fn(app, ctx.env, ctx.resolveAdmin, ctx.isAdminReqAsync, ctx.gate, { getDb: () => ctx.pool }, ctx._daemonCmdQueue,
    50, (c) => c, { log() {}, warn() {}, error() {} }, { env: {} });
  return { app, ctx };
}

function call(app, method, url, token, body) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(app).listen(0, '127.0.0.1', () => {
      const data = body ? JSON.stringify(body) : '';
      const headers = { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) };
      if (token) headers.authorization = 'Bearer ' + token;
      const req = http.request({ host: '127.0.0.1', port: srv.address().port, path: url, method, headers }, (res) => {
        let buf = '';
        res.on('data', (c) => { buf += c; });
        res.on('end', () => { srv.close(); let j = null; try { j = JSON.parse(buf); } catch {} resolve({ status: res.statusCode, json: j }); });
      });
      req.on('error', (e) => { srv.close(); reject(e); });
      req.end(data);
    });
  });
}

describe('로그인 없이 열려 있던 명령 경로 — 관리자만', () => {
  const routes = [
    ["app.post('/api/daemon/force-restart'", 'post', '/api/daemon/force-restart', {}],
    ["app.post('/api/daemon/clear-commands'", 'post', '/api/daemon/clear-commands', {}],
    ["app.post('/api/daemon/force-update'", 'post', '/api/daemon/force-update', { enabled: true }],
  ];
  test.each(routes)('%s', async (start, method, url, body) => {
    const { app } = buildApp([start]);
    expect((await call(app, method, url, null, body)).status).toBe(401);
    expect(global._daemonCommands.ALL).toBeUndefined();
    expect((await call(app, method, url, EMPLOYEE, body)).status).toBe(403);
    expect(global._daemonCommands.ALL).toBeUndefined();
    expect((await call(app, method, url, 'junk', body)).status).toBe(403);
    for (const t of [ADMIN, MASTER, PG_ADMIN]) {
      expect((await call(app, method, url, t, body)).status).toBe(200);
    }
  });

  test('force-restart 관리자 → ALL 큐에 restart 가 실제로 들어감', async () => {
    const { app } = buildApp(["app.post('/api/daemon/force-restart'"]);
    await call(app, 'post', '/api/daemon/force-restart', EMPLOYEE, {});
    expect(global._daemonCommands.ALL).toBeUndefined();
    await call(app, 'post', '/api/daemon/force-restart', ADMIN, {});
    expect(global._daemonCommands.ALL).toHaveLength(1);
    expect(global._daemonCommands.ALL[0].action).toBe('restart');
  });
});

describe('/api/admin/push-exec · /api/daemon/command — 직원 403, 관리자 큐 적재', () => {
  test('push-exec', async () => {
    const { app, ctx } = buildApp(["app.post('/api/admin/push-exec'"]);
    const body = { hostnames: ['PC-A'], action: 'restart' };
    expect((await call(app, 'post', '/api/admin/push-exec', null, body)).status).toBe(403);
    expect((await call(app, 'post', '/api/admin/push-exec', EMPLOYEE, body)).status).toBe(403);
    expect(ctx.queued).toHaveLength(0);
    for (const t of [ADMIN, MASTER, PG_ADMIN]) {
      const r = await call(app, 'post', '/api/admin/push-exec', t, body);
      expect(r.status).toBe(200);
      expect(r.json.queued).toBe(1);
    }
    expect(ctx.queued).toHaveLength(3);
    expect(ctx.queued[0]).toMatchObject({ hostname: 'PC-A', action: 'restart' });
  });

  test('daemon/command (PG 에만 있는 관리자 열쇠도 통과)', async () => {
    const { app, ctx } = buildApp(["app.post('/api/daemon/command'"]);
    const body = { hostname: 'PC-A', action: 'restart' };
    expect((await call(app, 'post', '/api/daemon/command', null, body)).status).toBe(401);
    expect((await call(app, 'post', '/api/daemon/command', EMPLOYEE, body)).status).toBe(403);
    expect(ctx.queued).toHaveLength(0);
    expect((await call(app, 'post', '/api/daemon/command', ADMIN, body)).status).toBe(200);
    expect((await call(app, 'post', '/api/daemon/command', PG_ADMIN, body)).status).toBe(200);
    expect(ctx.queued).toHaveLength(2);
  });
});

describe('PC 가 자기 명령을 받아 가는 길은 그대로(직원 토큰·토큰 없음 모두)', () => {
  test('GET /api/daemon/commands', async () => {
    const { app } = buildApp(["app.get('/api/daemon/commands'"]);
    global._daemonCommands = { 'PC-A': [{ action: 'restart', ts: new Date().toISOString() }], ALL: [] };
    const r1 = await call(app, 'get', '/api/daemon/commands?hostname=PC-A', EMPLOYEE);
    expect(r1.status).toBe(200);
    expect(r1.json.commands.map((c) => c.action)).toEqual(['restart']);
    const r2 = await call(app, 'get', '/api/daemon/commands?hostname=PC-A', null);
    expect(r2.status).toBe(200);
  });
});

describe('원문 확인 — 명령을 큐에 넣는 경로는 모두 관리자 검사를 달고 있다', () => {
  const gated = [
    "app.post('/api/learning/capture-timing', _adminGate.middleware",
    "app.post('/api/automation/test', _adminGate.middleware",
    "app.post('/api/admin/force-update-all', _adminGate.middleware",
    "app.post('/api/admin/force-reinstall-all', _adminGate.middleware",
    "app.post('/api/daemon/force-update', _adminGate.middleware",
    "app.post('/api/daemon/force-restart', _adminGate.middleware",
    "app.post('/api/daemon/clear-commands', _adminGate.middleware",
    "app.post('/api/data-intel/evolve', _adminGate.middleware)",
  ];
  test.each(gated)('%s', (needle) => { expect(SRC).toContain(needle); });

  test('force-update-all 에 orbit_ 접두사 검사가 남아 있지 않다', () => {
    const body = sliceRoute("app.post('/api/admin/force-update-all'");
    expect(body).not.toMatch(/startsWith\('orbit_'\)/);
  });
});
