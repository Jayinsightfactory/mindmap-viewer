'use strict';
/**
 * DB 용량 기준값 회귀 시험 (2026-11-30)
 *
 * 왜: `const limitMB = 1024; // Railway 1GB` 가 코드에 박혀 있어
 *     ① /api/data/health 가 실제로는 7.4GB/50GB 인 DB를 "729% · critical"로 표시했고
 *     ② 6시간마다 도는 자동 아카이브가 항상 "75% 초과"로 판단해 계속 삭제했다.
 *     기준값은 플랜 실제 볼륨(환경변수 DB_LIMIT_MB)에서 와야 하고, 응답에 출처가 보여야 한다.
 */
const http = require('http');
const express = require('express');

const { getDbLimit, DEFAULT_LIMIT_MB } = require('../../src/db-limit');
const createDataArchiveRouter = require('../../routes/data-archive');

const TOKEN = 'test-admin-token';

describe('db-limit — 기준값은 플랜 용량에서 온다', () => {
  const save = { ...process.env };
  afterEach(() => {
    for (const k of ['DB_LIMIT_MB', 'PG_SIZE_LIMIT_MB']) delete process.env[k];
    Object.assign(process.env, save);
  });

  test('DB_LIMIT_MB 가 있으면 그것을 쓰고 출처를 남긴다', () => {
    expect(getDbLimit({ DB_LIMIT_MB: '51200' })).toEqual({ limitMB: 51200, source: 'DB_LIMIT_MB' });
    expect(getDbLimit({ DB_LIMIT_MB: '51200', PG_SIZE_LIMIT_MB: '1024' }).limitMB).toBe(51200);
  });

  test('옛 이름(PG_SIZE_LIMIT_MB)도 인정한다', () => {
    expect(getDbLimit({ PG_SIZE_LIMIT_MB: '5000' })).toEqual({ limitMB: 5000, source: 'PG_SIZE_LIMIT_MB' });
  });

  test('설정이 없으면 Pro 50GB 로 두되, 추정값임이 출처에 드러난다', () => {
    const got = getDbLimit({});
    expect(got.limitMB).toBe(DEFAULT_LIMIT_MB);
    expect(got.limitMB).toBe(51200);
    expect(got.source).toContain('default');
  });

  test('망가진 값(0·음수·글자)은 무시한다', () => {
    expect(getDbLimit({ DB_LIMIT_MB: '0' }).limitMB).toBe(DEFAULT_LIMIT_MB);
    expect(getDbLimit({ DB_LIMIT_MB: '-5' }).limitMB).toBe(DEFAULT_LIMIT_MB);
    expect(getDbLimit({ DB_LIMIT_MB: 'many' }).limitMB).toBe(DEFAULT_LIMIT_MB);
  });
});

function fakeAdminCheck(req) {
  const raw = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim()
    || String(req.query.token || '').trim();
  if (!raw) return 401;
  return raw === TOKEN ? 0 : 403;
}

function stubDb(sizeBytes, { queries = [] } = {}) {
  return {
    query: async (sql) => {
      queries.push(sql);
      if (/pg_database_size/.test(sql)) return { rows: [{ bytes: String(sizeBytes) }] };
      if (/COUNT\(\*\) as total/.test(sql)) return { rows: [{ total: '1234' }] };
      if (/date_trunc/.test(sql)) return { rows: [] };
      if (/MIN\(timestamp\)/.test(sql)) return { rows: [{ oldest: null, newest: null }] };
      return { rows: [], rowCount: 0 };
    },
  };
}

function startServer(getDb) {
  const app = express();
  app.use('/api/data', createDataArchiveRouter({
    getDb: () => getDb,
    adminCheck: fakeAdminCheck,
    autoSchedule: false,
  }));
  return new Promise((resolve) => {
    const srv = http.createServer(app).listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function get(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('/api/data/health — 한도와 출처', () => {
  test('환경변수 한도(50GB)로 계산하고 7.4GB 는 정상 범위로 나온다', async () => {
    process.env.DB_LIMIT_MB = '51200';
    const srv = await startServer(stubDb(7826454207)); // 7,464MB
    const port = srv.address().port;
    const { status, body } = await get(port, '/api/data/health');
    srv.close();
    expect(status).toBe(200);
    expect(body.database.limitMB).toBe(51200);
    expect(body.database.limitSource).toBe('DB_LIMIT_MB');
    expect(body.database.usagePct).toBe(15);
    expect(body.status).toBe('healthy');
  });

  test('출처가 응답에 없으면 운영에서 어떤 값으로 판정했는지 알 수 없다', async () => {
    delete process.env.DB_LIMIT_MB;
    const srv = await startServer(stubDb(7826454207));
    const port = srv.address().port;
    const { body } = await get(port, '/api/data/health');
    srv.close();
    expect(body.database.limitSource).toBeTruthy();
    expect(body.database.limitMB).toBe(DEFAULT_LIMIT_MB);
  });
});
