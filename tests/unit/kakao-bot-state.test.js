'use strict';

const express = require('express');
const http = require('http');
const crypto = require('crypto');
const createKakaoRouter = require('../../routes/kakao-decrypt');

async function request(server, { method = 'POST', path = '/api/kakao/bot-state', token, body }) {
  const address = server.address();
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : '';
    const headers = {
      ...(body !== undefined
        ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
        : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
    const req = http.request({
      hostname: '127.0.0.1',
      port: address.port,
      path,
      method,
      headers,
    }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: data ? JSON.parse(data) : null }));
    });
    req.on('error', reject);
    if (body !== undefined) req.end(payload);
    else req.end();
  });
}

describe('POST /api/kakao/bot-state', () => {
  let server;
  let db;

  beforeEach(async () => {
    db = {
      query: jest.fn(async () => ({ rowCount: 1, rows: [] })),
    };
    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use('/api/kakao', createKakaoRouter({
      getDb: () => db,
      importTokenSha256: crypto.createHash('sha256').update('test-import-token').digest('hex'),
      authenticateAdmin: async rawToken => {
        if (rawToken === 'test-admin-token') return { ok: true, status: 200 };
        return { ok: false, status: 401 };
      },
    }));
    server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
  });

  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  test('1. rejects request with no token and does not INSERT', async () => {
    const res = await request(server, {
      body: { state: { counts: { ok: 1 } }, machine: 'DESKTOP-TEST' },
    });
    expect(res.status).toBe(401);
    const inserts = db.query.mock.calls.filter(([sql]) => /INSERT/i.test(sql));
    expect(inserts).toHaveLength(0);
  });

  test('2. rejects request with wrong token', async () => {
    const res = await request(server, {
      token: 'wrong-import-token',
      body: { state: { counts: { ok: 1 } }, machine: 'DESKTOP-TEST' },
    });
    expect(res.status).toBe(401);
    const inserts = db.query.mock.calls.filter(([sql]) => /INSERT/i.test(sql));
    expect(inserts).toHaveLength(0);
  });

  test('3. rejects admin token alone (write requires the import token)', async () => {
    const res = await request(server, {
      token: 'test-admin-token',
      body: { state: { counts: { ok: 1 } }, machine: 'DESKTOP-TEST' },
    });
    expect(res.status).toBe(401);
    const inserts = db.query.mock.calls.filter(([sql]) => /INSERT/i.test(sql));
    expect(inserts).toHaveLength(0);
  });

  test('4. rejects missing, array, or string state with 400', async () => {
    for (const body of [
      { machine: 'DESKTOP-TEST' },
      { state: null, machine: 'DESKTOP-TEST' },
      { state: [1, 2, 3], machine: 'DESKTOP-TEST' },
      { state: 'not-an-object', machine: 'DESKTOP-TEST' },
    ]) {
      const res = await request(server, {
        token: 'test-import-token',
        body,
      });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'state object required' });
    }
    const inserts = db.query.mock.calls.filter(([sql]) => /INSERT/i.test(sql));
    expect(inserts).toHaveLength(0);
  });

  test('5. stores valid state in orbit_ops_report with expected params', async () => {
    const state = {
      updatedAt: '2026-12-17T12:00:00Z',
      counts: { ok: 12, parseFailed: 2 },
      failedIds: ['msg-101', 'msg-102'],
    };
    const res = await request(server, {
      token: 'test-import-token',
      body: { state, machine: 'DESKTOP-TEST' },
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, kind: 'kakao-bot-state' });

    const insertCall = db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO orbit_ops_report'));
    expect(insertCall).toBeDefined();
    expect(insertCall[1]).toEqual([
      'WS-NENOVA-2026',
      'kakao-bot-state',
      'nenovakakao:DESKTOP-TEST',
      JSON.stringify(state),
    ]);
    expect(JSON.parse(insertCall[1][3])).toEqual(state);
  });

  test('6. ignores client-supplied kind and workspace_id in body', async () => {
    const state = { counts: { ok: 5, parseFailed: 0 } };
    const res = await request(server, {
      token: 'test-import-token',
      body: {
        state,
        machine: 'DESKTOP-TEST',
        kind: 'ops',
        workspace_id: 'X',
        source: 'other-source',
      },
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, kind: 'kakao-bot-state' });

    const insertCall = db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO orbit_ops_report'));
    expect(insertCall).toBeDefined();
    expect(insertCall[1]).toEqual([
      'WS-NENOVA-2026',
      'kakao-bot-state',
      'nenovakakao:DESKTOP-TEST',
      JSON.stringify(state),
    ]);
  });

  test('7. sanitizes machine with odd characters to allowed characters only', async () => {
    const state = { counts: { ok: 1 } };
    const res = await request(server, {
      token: 'test-import-token',
      body: { state, machine: 'a b/c<script>' },
    });
    expect(res.status).toBe(200);

    const insertCall = db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO orbit_ops_report'));
    expect(insertCall).toBeDefined();
    expect(insertCall[1][2]).toBe('nenovakakao:abcscript');
    expect(insertCall[1][2]).toMatch(/^nenovakakao:[A-Za-z0-9_.-]{1,64}$/);
  });

  test('8. rejects oversized state (> 512KB) with 413 and no INSERT', async () => {
    const oversizedState = { pad: 'x'.repeat(512 * 1024 + 10) };
    const res = await request(server, {
      token: 'test-import-token',
      body: { state: oversizedState, machine: 'DESKTOP-TEST' },
    });
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'state too large' });

    const inserts = db.query.mock.calls.filter(([sql]) => /INSERT/i.test(sql));
    expect(inserts).toHaveLength(0);
  });

  test('9. returns 200 when prune DELETE query rejects', async () => {
    db.query.mockImplementation(async sql => {
      if (sql.includes('DELETE FROM orbit_ops_report')) {
        throw new Error('prune failed');
      }
      return { rowCount: 1, rows: [] };
    });

    const res = await request(server, {
      token: 'test-import-token',
      body: { state: { counts: { ok: 3 } }, machine: 'DESKTOP-TEST' },
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, kind: 'kakao-bot-state' });

    const insertCall = db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO orbit_ops_report'));
    const deleteCall = db.query.mock.calls.find(([sql]) => sql.includes('DELETE FROM orbit_ops_report'));
    expect(insertCall).toBeDefined();
    expect(deleteCall).toBeDefined();
  });

  test('10. returns 503 when getDb returns null', async () => {
    db = null;
    const res = await request(server, {
      token: 'test-import-token',
      body: { state: { counts: { ok: 1 } }, machine: 'DESKTOP-TEST' },
    });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: 'DB not available' });
  });
});
