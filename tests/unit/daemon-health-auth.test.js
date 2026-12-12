'use strict';
/**
 * /api/admin/daemon-health 잠금 회귀 시험 (2026-12-03)
 *
 * 왜: 이 주소가 만들어진 2026-04-15 이후 계속 로그인 없이 열려 있었고, 응답에 직원 이름·이메일이 들어 있었다.
 * 무로그인 호출자(허브 KPI·원격 안전점검 스크립트)는 summary·total 만 쓰므로, 무로그인에는 집계만 돌려주고
 * 상세(이름·이메일·호스트명)는 관리자 자격이 있을 때만 준다.
 *
 * 방법: server.js 에서 이 경로의 실제 코드를 잘라 내 가짜 app·DB 로 돌린다(서버 기동·PG 불필요).
 * 아울러 같은 유형으로 잠근 주소들이 자격 검사 미들웨어를 달고 있는지 원문에서 확인한다.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const createAdminGate = require('../../src/admin-gate');

const SRC = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8').replace(/\r\n/g, '\n');

const ADMIN_TOKEN = 'admin-api-token';
const SECRET_NAME = '시험직원';
const SECRET_EMAIL = 'sample.person@example.test';

function sliceRoute() {
  const start = SRC.indexOf('let _dhPublicCache');
  const end = SRC.indexOf('// GET /api/admin/event-counts', start);
  if (start < 0 || end < 0) throw new Error('daemon-health 코드를 server.js 에서 찾지 못함');
  return SRC.slice(start, end);
}

function buildApp() {
  const now = Date.now();
  let queries = 0;
  const pool = {
    query: async (sql) => {
      queries++;
      if (/orbit_auth_users/.test(sql)) return { rows: [{ id: 'U1', name: SECRET_NAME, email: SECRET_EMAIL }] };
      return { rows: [{ user_id: 'U1', timestamp: new Date(now - 30000).toISOString(), data_json: { hostname: 'PC-TEST', state: 'ok', uptime: 5000, modules: {} } }] };
    },
  };
  const gate = createAdminGate({
    isMasterToken: (t) => t === 'master-token',
    isAdminToken: (t) => t === ADMIN_TOKEN,
    isAdminReqAsync: async () => false,
  });
  const app = express();
  const factory = new Function('app', 'dbModule', '_adminGate', '_splitProvisionalDaemons', '_pcLinkCache', 'console',
    sliceRoute());
  factory(
    app,
    { getDb: () => pool },
    gate,
    (all) => ({ daemons: all, provisional: [] }),
    { peek: () => null, getStats: () => ({}) },
    { error() {} },
  );
  return { app, getQueries: () => queries };
}

function get(app, headers) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(app).listen(0, '127.0.0.1', () => {
      const req = http.get({ host: '127.0.0.1', port: srv.address().port, path: '/api/admin/daemon-health', headers }, (res) => {
        let buf = '';
        res.on('data', (c) => { buf += c; });
        res.on('end', () => { srv.close(); resolve({ status: res.statusCode, text: buf, json: JSON.parse(buf) }); });
      });
      req.on('error', (e) => { srv.close(); reject(e); });
    });
  });
}

describe('GET /api/admin/daemon-health', () => {
  test('무로그인 — 집계만, 이름·이메일·호스트명 없음', async () => {
    const { app } = buildApp();
    const r = await get(app, {});
    expect(r.status).toBe(200);
    expect(r.json.summary).toBeDefined();
    expect(r.json.total).toBe(1);
    expect(r.json.daemons).toBeUndefined();
    expect(r.text).not.toContain(SECRET_NAME);
    expect(r.text).not.toContain(SECRET_EMAIL);
    expect(r.text).not.toContain('PC-TEST');
    expect(r.text).not.toMatch(/"(userName|email|hostname)"/);
  });

  test('엉터리 토큰 — 무로그인과 같은 집계만', async () => {
    const { app } = buildApp();
    const r = await get(app, { authorization: 'Bearer junk' });
    expect(r.status).toBe(200);
    expect(r.json.daemons).toBeUndefined();
    expect(r.text).not.toContain(SECRET_EMAIL);
  });

  test('관리자 토큰 — 기존 상세 응답 그대로', async () => {
    const { app } = buildApp();
    const r = await get(app, { authorization: 'Bearer ' + ADMIN_TOKEN });
    expect(r.status).toBe(200);
    expect(r.json.daemons).toHaveLength(1);
    expect(r.json.daemons[0].userName).toBe(SECRET_NAME);
    expect(r.json.daemons[0].email).toBe(SECRET_EMAIL);
    expect(r.json.daemons[0].hostname).toBe('PC-TEST');
    expect(r.json.provisional).toBeDefined();
  });

  test('무로그인 반복 호출 — 30초 안에는 DB 를 다시 읽지 않음', async () => {
    const { app, getQueries } = buildApp();
    await get(app, {});
    const after1 = getQueries();
    await get(app, {});
    await get(app, {});
    expect(getQueries()).toBe(after1);
  });
});

describe('같은 유형으로 잠근 /api/admin 주소 — 자격 검사 미들웨어', () => {
  const locked = [
    ['get', '/api/admin/pc-list'], ['get', '/api/admin/install-diag'], ['get', '/api/admin/raw-events'],
    ['get', '/api/admin/capture-health'], ['get', '/api/admin/all-users'], ['post', '/api/admin/workspace-add-member'],
    ['post', '/api/admin/setup-nenova'], ['get', '/api/admin/daemon-log'], ['post', '/api/admin/repair-pc-mapping'],
  ];
  test.each(locked)('%s %s', (method, route) => {
    const needle = `app.${method}('${route}', `;
    let idx = SRC.indexOf(needle);
    expect(idx).toBeGreaterThanOrEqual(0);
    while (idx >= 0) {
      expect(SRC.slice(idx, idx + needle.length + 40)).toContain('_adminGate.middleware');
      idx = SRC.indexOf(needle, idx + 1);
    }
  });
});
