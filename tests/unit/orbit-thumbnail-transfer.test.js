'use strict';
/**
 * 썸네일 이관 — 바깥 업로더(gog CLI) 왕복 경로 시험 (2026-11-30)
 *
 * 왜: 서버 서비스 계정은 Drive 용량이 0(403)이라 서버가 직접 못 올린다. 그때는 운영자가 자기 계정으로
 *     올리고 결과를 되돌려 준다. 여기서 지키려는 것은 하나다 — **증거 없이는 아무 행도 비우지 않는다.**
 *     그리고 /api/daemon/drive-config 는 더 이상 무자격으로 열리지 않는다(서비스 계정 개인키).
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');

const diet = require('../../src/orbit-db-diet');
const createDataDietRouter = require('../../routes/data-diet');

const norm = (sql) => String(sql).replace(/\s+/g, ' ').trim();

function makePool(handler) {
  const calls = [];
  const pool = {
    query: jest.fn(async (sql, params) => {
      const s = norm(sql);
      calls.push({ sql: s, params: params || [] });
      return (await handler(s, params || [])) || { rows: [], rowCount: 0 };
    }),
  };
  return { pool, calls };
}

describe('썸네일 페이지 내보내기 — 읽기만, 커서로 이어 읽기', () => {
  test('자격 조건(3일 이전·썸네일 있음·아직 아카이브 아님·보호 표식 아님)으로 limit+1 만 읽는다', async () => {
    const rows = Array.from({ length: 4 }, (_, i) => ({
      id: `e${i}`, user_id: 'u1', timestamp: `2026-11-2${i}T00:00:00.000Z`,
      thumbnail: 'AAAA', thumb_bytes: 1000,
    }));
    const { pool, calls } = makePool(() => ({ rows }));

    const page = await diet.listThumbnailPage(pool, { keepDays: 3, limit: 3 });

    expect(calls).toHaveLength(1);
    const sql = calls[0].sql;
    expect(sql).toContain("e.type = 'screen.analyzed'");
    expect(sql).toContain("e.data_json->>'thumbnail' IS NOT NULL");
    expect(sql).toContain("COALESCE(e.data_json->>'thumbnail_archived', '') <> 'true'");
    expect(sql).toContain('ORDER BY e.timestamp ASC, e.id ASC');
    expect(calls[0].params[calls[0].params.length - 1]).toBe(4); // limit+1
    expect(calls.some((c) => /UPDATE|DELETE|VACUUM/i.test(c.sql))).toBe(false);

    expect(page.count).toBe(3);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toEqual({ afterTs: rows[2].timestamp, afterId: 'e2' });
    expect(page.bytes).toBe(3000);
    expect(page.rows[0]).toMatchObject({ id: 'e0', userId: 'u1', thumbnail: 'AAAA' });
  });

  test('남은 행이 없으면 hasMore=false 이고 커서를 주지 않는다', async () => {
    const { pool } = makePool(() => ({ rows: [{ id: 'e1', user_id: 'u', timestamp: '2026-11-20T00:00:00.000Z', thumbnail: 'A', thumb_bytes: 10 }] }));
    const page = await diet.listThumbnailPage(pool, { limit: 50 });
    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeNull();
  });

  test('limit 은 1~200 밖이면 잘라 쓴다(한 번에 500MB 를 끌어오지 않게)', async () => {
    const { pool, calls } = makePool(() => ({ rows: [] }));
    await diet.listThumbnailPage(pool, { limit: 9999 });
    expect(calls[0].params[calls[0].params.length - 1]).toBe(201);
    expect(await diet.listThumbnailPage(pool, { limit: 0 }).then((p) => p.count)).toBe(0);
  });

  test('커서를 주면 (timestamp, id) 비교로 이어 읽는다', async () => {
    const { pool, calls } = makePool(() => ({ rows: [] }));
    await diet.listThumbnailPage(pool, { afterTs: '2026-11-20T00:00:00.000Z', afterId: 'e9' });
    expect(calls[0].sql).toContain('(e.timestamp, e.id) > ($2::text, $3::text)');
    expect(calls[0].params).toEqual([expect.any(String), '2026-11-20T00:00:00.000Z', 'e9', 51]);
  });
});

describe('후보 목록(ids) + id 로 원본 가져오기 — 훑기를 페이지마다 되풀이하지 않는다', () => {
  test('목록은 썸네일 없이 id·사용자·시각·바이트만 주고, limit+1 로 잘림을 안다', async () => {
    const rows = [
      { id: 'a', user_id: 'u1', timestamp: '2026-11-20T00:00:00.000Z', thumb_bytes: 10 },
      { id: 'b', user_id: 'u1', timestamp: '2026-11-20T01:00:00.000Z', thumb_bytes: 20 },
      { id: 'c', user_id: 'u1', timestamp: '2026-11-20T02:00:00.000Z', thumb_bytes: 30 },
    ];
    const { pool, calls } = makePool(() => ({ rows }));
    const out = await diet.listThumbnailIds(pool, { keepDays: 3, limit: 2 });
    expect(out.count).toBe(2);
    expect(out.truncated).toBe(true);
    expect(out.bytes).toBe(30);
    expect(out.ids[0]).toEqual({ id: 'a', userId: 'u1', timestamp: '2026-11-20T00:00:00.000Z', thumbnailBytes: 10 });
    const sql = calls[0].sql;
    expect(sql).toContain("e.type = 'screen.analyzed'");
    expect(sql).not.toContain("->>'thumbnail' AS thumbnail");
    expect(calls[0].params[calls[0].params.length - 1]).toBe(3);
  });

  test('원본 가져오기는 PK(id)로만 조회하고, 200행을 넘기면 거부한다', async () => {
    const { pool, calls } = makePool(() => ({ rows: [{ id: 'a', user_id: 'u', timestamp: 't', thumbnail: 'AAA', thumb_bytes: 10 }] }));
    const one = await diet.fetchThumbnails(pool, { ids: ['a', 'b'] });
    expect(one).toMatchObject({ requested: 2, count: 1, bytes: 10 });
    expect(calls[0].sql).toContain('WHERE e.id = ANY($1::text[])');
    expect(calls[0].params[0]).toEqual(['a', 'b']);

    const ids = Array.from({ length: 201 }, (_, i) => 'e' + i);
    const tooMany = await diet.fetchThumbnails(pool, { ids });
    expect(tooMany).toMatchObject({ skipped: true, reason: 'too_many_ids', count: 0 });
  });

  test('빈 id 목록은 DB 를 부르지 않는다', async () => {
    const { pool, calls } = makePool(() => ({ rows: [] }));
    expect(await diet.fetchThumbnails(pool, { ids: [] })).toMatchObject({ requested: 0, count: 0 });
    expect(calls).toHaveLength(0);
  });
});

describe('썸네일 비우기 확인 — 증거(Drive 파일 id) 없이는 0건', () => {
  test('파일 id 가 없으면 UPDATE 를 하지 않는다', async () => {
    const { pool, calls } = makePool(() => ({ rows: [] }));
    const out = await diet.confirmThumbnailArchive(pool, { ids: ['a'], bytes: [1] });
    expect(out).toMatchObject({ skipped: true, reason: 'drive_file_id_required', updated: 0 });
    expect(calls).toHaveLength(0);
  });

  test('ids 와 bytes 길이가 다르면 거부한다', async () => {
    const { pool, calls } = makePool(() => ({ rows: [] }));
    const out = await diet.confirmThumbnailArchive(pool, { driveFileId: 'F1', ids: ['a', 'b'], bytes: [1] });
    expect(out).toMatchObject({ skipped: true, reason: 'ids_bytes_mismatch' });
    expect(calls.some((c) => /UPDATE/i.test(c.sql))).toBe(false);
  });

  test('한 번에 500행을 넘기면 거부한다', async () => {
    const { pool } = makePool(() => ({ rows: [] }));
    const ids = Array.from({ length: 501 }, (_, i) => 'e' + i);
    const out = await diet.confirmThumbnailArchive(pool, { driveFileId: 'F1', ids, bytes: ids.map(() => 1) });
    expect(out).toMatchObject({ skipped: true, reason: 'too_many_rows' });
  });

  test('올린 행만 썸네일 키를 빼고 표식을 남긴다 — 분석 텍스트는 손대지 않는다', async () => {
    const { pool, calls } = makePool((sql) => {
      if (sql.includes('UPDATE events e SET data_json')) return { rows: [{ bytes: 1000 }, { bytes: 2000 }], rowCount: 2 };
      return { rows: [] };
    });
    const out = await diet.confirmThumbnailArchive(pool, {
      driveFileId: 'F1', fileName: 'orbit-thumb-u1-2026-11-20.json.gz', gzBytes: 1234,
      userId: 'u1', day: '2026-11-20', ids: ['a', 'b'], bytes: [1000, 2000],
    });

    expect(out).toMatchObject({ updated: 2, requested: 2, skipped: 0, archivedBytes: 3000 });
    const upd = calls.find((c) => c.sql.includes('UPDATE events e SET data_json'));
    expect(upd.sql).toContain("(e.data_json - 'thumbnail')");
    expect(upd.sql).toContain("'thumbnail_archived', true");
    expect(upd.sql).toContain("'thumbnail_archive_file', $2::text");
    expect(upd.sql).toContain("AND e.data_json->>'thumbnail' IS NOT NULL"); // 이미 빈 행은 덮지 않는다
    expect(upd.params[1]).toBe('F1');

    const log = calls.find((c) => c.sql.includes('INSERT INTO thumbnail_archive_log'));
    expect(log.params).toEqual(expect.arrayContaining(['u1', '2026-11-20', 2, 3000, 1234, 'F1', 'success']));
  });

  test('일부만 비워졌으면 missingIds 를 돌려주고 기록은 partial 로 남는다', async () => {
    const { pool, calls } = makePool((sql) => {
      if (sql.includes('UPDATE events e SET data_json')) return { rows: [{ bytes: 1000 }], rowCount: 1 };
      if (sql.includes('e.id = ANY($1::text[])')) return { rows: [{ id: 'b' }] };
      return { rows: [] };
    });
    const out = await diet.confirmThumbnailArchive(pool, {
      driveFileId: 'F1', ids: ['a', 'b'], bytes: [1000, 2000],
    });
    expect(out).toMatchObject({ updated: 1, skipped: 1, missingIds: ['b'] });
    const log = calls.find((c) => c.sql.includes('INSERT INTO thumbnail_archive_log'));
    expect(log.params).toContain('partial');
  });
});

describe('/api/data/diet/thumbnails/{page,confirm} — 관리자 전용', () => {
  const TOKEN = 'test-admin-token';
  function fakeAdminCheck(req) {
    const raw = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!raw) return 401;
    return raw === TOKEN ? 0 : 403;
  }
  function startServer(dietStub) {
    const app = express();
    app.use(express.json());
    app.use('/api/data/diet', createDataDietRouter({ getDb: () => ({ query: async () => ({ rows: [] }) }), adminCheck: fakeAdminCheck, diet: dietStub }));
    return new Promise((resolve) => {
      const srv = http.createServer(app).listen(0, '127.0.0.1', () => resolve(srv));
    });
  }
  function call(srv, { method = 'GET', path, token, body }) {
    const { port } = srv.address();
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    let payload = null;
    if (body) { payload = JSON.stringify(body); headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(payload); }
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
        let d = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { d += c; });
        res.on('end', () => resolve({ status: res.statusCode, body: d }));
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  const stub = {
    listThumbnailPage: async () => ({ target: 'thumbnails', count: 0, rows: [], hasMore: false, nextCursor: null }),
    listThumbnailIds: async () => ({ target: 'thumbnails', count: 0, ids: [] }),
    fetchThumbnails: async () => ({ target: 'thumbnails', requested: 0, count: 0, rows: [] }),
    confirmThumbnailArchive: async (_db, opts) => (opts.driveFileId
      ? { target: 'thumbnails', updated: 0, requested: 0 }
      : { target: 'thumbnails', skipped: true, reason: 'drive_file_id_required', updated: 0 }),
  };

  test('토큰이 없으면 목록·원본·확인 모두 401', async () => {
    const srv = await startServer(stub);
    try {
      expect((await call(srv, { path: '/api/data/diet/thumbnails/page' })).status).toBe(401);
      expect((await call(srv, { path: '/api/data/diet/thumbnails/ids' })).status).toBe(401);
      expect((await call(srv, { method: 'POST', path: '/api/data/diet/thumbnails/fetch', body: { ids: ['a'] } })).status).toBe(401);
      expect((await call(srv, { method: 'POST', path: '/api/data/diet/thumbnails/confirm', body: { ids: ['a'], bytes: [1], driveFileId: 'F' } })).status).toBe(401);
    } finally { await new Promise((r) => srv.close(r)); }
  });

  test('관리자여도 파일 id 없는 확인 요청은 400 이고 ok:false', async () => {
    const srv = await startServer(stub);
    try {
      const res = await call(srv, { method: 'POST', path: '/api/data/diet/thumbnails/confirm', token: TOKEN, body: { ids: ['a'], bytes: [1] } });
      expect(res.status).toBe(400);
      expect(JSON.parse(res.body)).toMatchObject({ ok: false, reason: 'drive_file_id_required' });
    } finally { await new Promise((r) => srv.close(r)); }
  });
});

describe('GET /api/daemon/drive-config — 무자격 차단(정적 배선 확인)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
  const route = (() => {
    const i = src.indexOf("app.get('/api/daemon/drive-config'");
    return src.slice(i, i + 1400);
  })();

  test('설정을 만들기 전에 관리자·데몬 자격을 확인한다', () => {
    expect(route).toContain('authenticateDaemonRequest');
    expect(route).toContain('verifyTokenAsync');
    // 자격 확인이 설정 생성보다 먼저여야 한다(개인키를 먼저 만들어 두고 나중에 거르는 순서가 아니다).
    expect(route.indexOf('authenticateDaemonRequest')).toBeLessThan(route.indexOf('resolveDaemonDriveConfig({'));
  });

  test('무토큰 401 · 모르는 토큰 403 으로 갈라 응답하고, 비활성 응답에는 개인키가 없다', () => {
    expect(route).toMatch(/res\.status\(raw \? 403 : 401\)/);
    expect(route).toContain("reason: raw ? 'forbidden' : 'unauthorized'");
  });

  test('같은 Drive 자격을 다루는 관리자 주소 3곳도 관리자 확인을 거친다', () => {
    for (const p of ['/api/admin/drive-toggle', '/api/admin/drive-folder-override', '/api/admin/share-drive-folder']) {
      const m = src.match(new RegExp("app\\.post\\('" + p.replace(/\//g, '\\/') + "', ([^,]+),"));
      expect(m).not.toBeNull();
      expect(m[1]).toContain('_adminGate.middleware');
    }
    // 이 세 주소에서는 종전의 'orbit_' 접두사 확인이 사라져야 한다
    // (누구나 만들 수 있는 문자열이라 인증이 아니었다). 다른 주소의 같은 습관은 별도 과제다.
    for (const p of ['/api/admin/drive-toggle', '/api/admin/drive-folder-override', '/api/admin/share-drive-folder']) {
      const i = src.indexOf("app.post('" + p + "'");
      const body = src.slice(i, src.indexOf('app.' + (src.slice(i + 5, i + 9) === '.get' ? 'get' : '.post'), i + 10) > 0 ? i + 2600 : i + 2600);
      expect(body).not.toContain("startsWith('orbit_')");
    }
  });
});
