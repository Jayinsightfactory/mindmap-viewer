'use strict';

const express = require('express');
const http = require('http');
const crypto = require('crypto');
const createKakaoRouter = require('../../routes/kakao-decrypt');

const TOKEN = 'test-sales-read-token';
const TOKEN_HASH = crypto.createHash('sha256').update(TOKEN).digest('hex');
const IMPORT_TOKEN = 'test-kakao-import-token';
const IMPORT_TOKEN_HASH = crypto.createHash('sha256').update(IMPORT_TOKEN).digest('hex');
const FROM = '2026-08-10T00:00:00+09:00';
const TO = '2026-08-11T00:00:00+09:00';
const EXPECTED_LOOKBACK_ISO = new Date(Date.parse(FROM) - 90 * 24 * 60 * 60 * 1000).toISOString();
const ROOMS = ['스케줄방', '빌번호방', '네노바&선율방'];
const PATH = '/api/kakao/nenova-import-schedule-feed';

async function request(server, path, token = TOKEN) {
  const address = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: address.port,
      path,
      method: 'GET',
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data) }));
    });
    req.on('error', reject);
    req.end();
  });
}

function message(id, room = '스케줄방') {
  return {
    id,
    external_message_id: `external-${id}`,
    chat_id: 'schedule-room-id',
    chatroom: room,
    sender: '수입 담당자',
    message: `원문 ${id}`,
    message_type: 'text',
    source: 'nenovakakao',
    created_at: '2026-08-10T00:00:00+09:00',
    imported_at: '2026-08-10T03:00:00+09:00',
    timestamp_approximate: false,
  };
}

describe('Nenova import schedule feed', () => {
  let server;
  let db;
  let roomQuery;
  let router;
  const q = (room, extra = '') => `${PATH}?room=${encodeURIComponent(room)}&from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(TO)}${extra}`;

  async function startRouter(options = {}) {
    const app = express();
    app.use(express.json());
    router = createKakaoRouter({
      getDb: () => ({ query: (sql, params) => sql.startsWith('SELECT DISTINCT chat_id') ? roomQuery(sql, params) : db.query(sql, params) }),
      salesReadTokenSha256: TOKEN_HASH,
      importTokenSha256: IMPORT_TOKEN_HASH,
      ...options,
    });
    app.use('/api/kakao', router);
    server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
  }

  beforeEach(() => {
    db = { query: jest.fn(async () => ({ rows: [] })) };
    roomQuery = jest.fn(async () => ({ rows: [{ chat_id: 'schedule-room-id' }] }));
  });

  afterEach(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    server = null;
  });

  test('503 when token hash is not configured', async () => {
    await startRouter({ salesReadTokenSha256: '' });
    const response = await request(server, q('스케줄방'));
    expect(response.status).toBe(503);
    expect(db.query).not.toHaveBeenCalled();
    expect(roomQuery).not.toHaveBeenCalled();
  });

  test('401 for missing or wrong token', async () => {
    await startRouter();
    expect((await request(server, q('스케줄방'), 'wrong-token')).status).toBe(401);
    expect((await request(server, q('스케줄방'), '')).status).toBe(401);
    expect(roomQuery).not.toHaveBeenCalled();
  });

  test('400 when room is missing or not one of the three fixed rooms', async () => {
    await startRouter();
    const noRoom = await request(server, `${PATH}?from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(TO)}`);
    expect(noRoom.status).toBe(400);
    expect(noRoom.body.error).toBe('room must be one of the fixed import schedule rooms');
    for (const room of ['현장 추가취소방', '다른방', '']) {
      const response = await request(server, q(room));
      expect(response.status).toBe(400);
      expect(response.body.error).toBe('room must be one of the fixed import schedule rooms');
    }
    expect(roomQuery).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
  });

  test('400 Room selection is fixed for chat_id / chatroom / foreign source', async () => {
    await startRouter();
    for (const suffix of ['&chat_id=x', '&chatroom=x', '&source=other']) {
      const response = await request(server, q('스케줄방', suffix));
      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Room selection is fixed');
    }
    expect((await request(server, q('스케줄방', '&source=nenovakakao'))).status).toBe(200);
  });

  test.each(ROOMS)('200 for room %s and passes bounded index predicates to SQL', async room => {
    db.query.mockResolvedValueOnce({ rows: [message(1, room)] });
    await startRouter();
    const response = await request(server, q(room));
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({ ok: true, hasMore: false, nextAfterKey: 'external-1', nextAfterId: null });
    expect(roomQuery).toHaveBeenCalledWith(
      'SELECT DISTINCT chat_id FROM kakao_messages WHERE chatroom = $1 AND source = $2 AND created_at >= $3::timestamptz LIMIT 2',
      [room, 'nenovakakao', EXPECTED_LOOKBACK_ISO]
    );
    const [sql, params] = db.query.mock.calls[0];
    expect(sql.trim()).toMatch(/^SELECT /);
    expect(sql).toContain('WHERE chatroom = $2');
    expect(sql).toContain('AND created_at >= $4::timestamptz');
    expect(sql).toContain('AND created_at < $5::timestamptz');
    expect(sql).toContain('OFFSET 0');
    expect(sql).toContain('ORDER BY external_message_id COLLATE "C" ASC');
    expect(params).toEqual(['schedule-room-id', room, 'nenovakakao', FROM, TO, '', 101]);
  });

  test('503 when chat_id is missing, ambiguous, or malformed', async () => {
    await startRouter();
    for (const rows of [[], [{ chat_id: 'one' }, { chat_id: 'two' }], [{ chat_id: null }]]) {
      roomQuery.mockResolvedValueOnce({ rows });
      const response = await request(server, q('빌번호방'));
      expect(response.status).toBe(503);
      expect(response.body.error).toBe('Nenova import schedule room is unavailable or ambiguous');
    }
    expect(db.query).not.toHaveBeenCalled();
  });

  test('400 for period over 7 days, limit 201, bad afterKey', async () => {
    await startRouter();
    const cases = [
      `${PATH}?room=${encodeURIComponent('스케줄방')}&from=${encodeURIComponent(FROM)}&to=${encodeURIComponent('2026-08-18T00:00:01+09:00')}`,
      q('스케줄방', '&limit=201'),
      q('스케줄방', '&afterKey=%00unsafe'),
    ];
    for (const path of cases) expect((await request(server, path)).status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('pagination returns hasMore and nextAfterKey, passes cursor back', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [message(10), message(11), message(12)] })
      .mockResolvedValueOnce({ rows: [message(12)] });
    await startRouter();
    const first = await request(server, q('스케줄방', '&limit=2'));
    expect(first.status).toBe(200);
    expect(first.body.messages).toHaveLength(2);
    expect(first.body).toMatchObject({ hasMore: true, nextAfterKey: 'external-11', nextAfterId: null });
    const second = await request(server, q('스케줄방', '&limit=2&afterKey=external-11'));
    expect(second.body).toMatchObject({ hasMore: false, nextAfterKey: 'external-12' });
    expect(db.query.mock.calls[1][1][5]).toBe('external-11');
  });

  test('500 when the database throws', async () => {
    db.query.mockRejectedValueOnce(new Error('boom'));
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    await startRouter();
    const response = await request(server, q('스케줄방'));
    expect(response.status).toBe(500);
    expect(response.body.error).toBe('Internal server error');
    expect(spy).toHaveBeenCalledWith('[NenovaImportScheduleFeed] read failed');
    spy.mockRestore();
  });

  test('caches 200 response for 20s and room chat_id for 10m while blocking unauthenticated cache reads', async () => {
    let clockMs = 1_700_000_000_000;
    db.query
      .mockResolvedValueOnce({ rows: [message(1)] })
      .mockResolvedValueOnce({ rows: [message(1), message(2)] })
      .mockResolvedValueOnce({ rows: [message(1), message(2), message(3)] });
    await startRouter({ now: () => clockMs });

    const first = await request(server, q('스케줄방'));
    expect(first.status).toBe(200);
    expect(first.body.messages).toHaveLength(1);
    expect(roomQuery).toHaveBeenCalledTimes(1);
    expect(db.query).toHaveBeenCalledTimes(1);

    // Within 20s: served from response cache (0 DB queries), but 401 still enforced before cache
    clockMs += 19_999;
    expect((await request(server, q('스케줄방'), 'wrong-token')).status).toBe(401);
    const cachedHit = await request(server, q('스케줄방'));
    expect(cachedHit.status).toBe(200);
    expect(cachedHit.body.messages).toHaveLength(1);
    expect(roomQuery).toHaveBeenCalledTimes(1);
    expect(db.query).toHaveBeenCalledTimes(1);

    // Past 20s (< 10m): response cache expires (1 message query), room chat_id cache still warm (0 room queries)
    clockMs += 2;
    const after20s = await request(server, q('스케줄방'));
    expect(after20s.status).toBe(200);
    expect(after20s.body.messages).toHaveLength(2);
    expect(roomQuery).toHaveBeenCalledTimes(1);
    expect(db.query).toHaveBeenCalledTimes(2);

    // Past 10m: both caches expire, triggering bounded room query + message query
    clockMs += 10 * 60 * 1000;
    const after10m = await request(server, q('스케줄방'));
    expect(after10m.status).toBe(200);
    expect(after10m.body.messages).toHaveLength(3);
    expect(roomQuery).toHaveBeenCalledTimes(2);
    expect(db.query).toHaveBeenCalledTimes(3);

    // Explicit reset helper clears both caches immediately
    router.clearImportScheduleFeedCache();
    db.query.mockResolvedValueOnce({ rows: [message(4)] });
    const afterReset = await request(server, q('스케줄방'));
    expect(afterReset.body.messages).toEqual([message(4)]);
    expect(roomQuery).toHaveBeenCalledTimes(3);
    expect(db.query).toHaveBeenCalledTimes(4);
  });

  test('coalesces concurrent identical requests (single-flight) and parallel multi-window room lookups', async () => {
    let releaseRoom;
    let releaseBody;
    const roomGate = new Promise(resolve => { releaseRoom = resolve; });
    const bodyGate = new Promise(resolve => { releaseBody = resolve; });

    roomQuery.mockImplementationOnce(async () => {
      await roomGate;
      return { rows: [{ chat_id: 'schedule-room-id' }] };
    });
    db.query.mockImplementation(async (_sql, params) => {
      await bodyGate;
      return { rows: [message(params[3] === FROM ? 10 : 20)] };
    });

    await startRouter();

    const otherFrom = '2026-08-03T00:00:00+09:00';
    const otherTo = '2026-08-10T00:00:00+09:00';
    const otherWindowPath = `${PATH}?room=${encodeURIComponent('스케줄방')}&from=${encodeURIComponent(otherFrom)}&to=${encodeURIComponent(otherTo)}`;

    // 4 identical window requests + 1 adjacent window request for the same room in parallel
    const pending = Promise.all([
      request(server, q('스케줄방')),
      request(server, q('스케줄방')),
      request(server, q('스케줄방')),
      request(server, q('스케줄방')),
      request(server, otherWindowPath),
    ]);

    await new Promise(resolve => setTimeout(resolve, 25));
    releaseRoom();
    await new Promise(resolve => setTimeout(resolve, 25));
    releaseBody();

    const responses = await pending;
    for (const r of responses) expect(r.status).toBe(200);
    expect(responses[0].body.messages).toEqual([message(10)]);
    expect(responses[3].body.messages).toEqual([message(10)]);
    expect(responses[4].body.messages).toEqual([message(20)]);

    // 5 concurrent HTTP calls -> 1 room query + 2 distinct window queries (not 5 + 5)
    expect(roomQuery).toHaveBeenCalledTimes(1);
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  test('evicts oldest response cache keys beyond max limit (LRU)', async () => {
    db.query.mockImplementation(async (_sql, params) => ({ rows: [message(params[6])] }));
    await startRouter({ scheduleFeedCacheMaxEntries: 2 });

    await request(server, q('스케줄방', '&limit=1'));
    await request(server, q('스케줄방', '&limit=2'));
    // Refresh limit=1 so limit=2 becomes oldest
    await request(server, q('스케줄방', '&limit=1'));
    expect(db.query).toHaveBeenCalledTimes(2);

    // Insert limit=3 -> evicts limit=2
    await request(server, q('스케줄방', '&limit=3'));
    expect(db.query).toHaveBeenCalledTimes(3);

    // limit=1 is still cached; limit=2 misses and queries DB again
    await request(server, q('스케줄방', '&limit=1'));
    expect(db.query).toHaveBeenCalledTimes(3);
    await request(server, q('스케줄방', '&limit=2'));
    expect(db.query).toHaveBeenCalledTimes(4);
  });

  test('invalidates cached schedule feed on POST /api/kakao/import and rechecks room on chat_id change', async () => {
    db.query.mockImplementation(async sql => {
      if (sql.trim().startsWith('SELECT id, external_message_id')) {
        return { rows: [message(db.query.mock.calls.length)] };
      }
      if (sql.includes('INSERT INTO kakao_messages')) {
        return { rowCount: 1, rows: [{ external_message_id: 'new-msg' }] };
      }
      return { rowCount: 0, rows: [] };
    });

    await startRouter();
    const first = await request(server, q('스케줄방'));
    expect(first.status).toBe(200);
    expect(roomQuery).toHaveBeenCalledTimes(1);
    const selectCallsBefore = db.query.mock.calls.filter(([sql]) => sql.trim().startsWith('SELECT id, external_message_id')).length;
    expect(selectCallsBefore).toBe(1);

    // Import new message with SAME chat_id -> invalidates feed response cache, keeps room cache
    const address = server.address();
    const postImport = payload => new Promise((resolve, reject) => {
      const raw = JSON.stringify(payload);
      const req = http.request({
        hostname: '127.0.0.1',
        port: address.port,
        path: '/api/kakao/import',
        method: 'POST',
        headers: {
          authorization: `Bearer ${IMPORT_TOKEN}`,
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(raw),
        },
      }, res => {
        let data = '';
        res.on('data', c => { data += c; });
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
      });
      req.on('error', reject);
      req.end(raw);
    });

    const imp1 = await postImport({
      source: 'nenovakakao',
      chatroom: '스케줄방',
      messages: [{ external_message_id: 'ext-new-1', chat_id: 'schedule-room-id', message: '신규 스케줄 공지' }],
    });
    expect(imp1.status).toBe(200);

    const second = await request(server, q('스케줄방'));
    expect(second.status).toBe(200);
    const selectCallsAfterSameRoom = db.query.mock.calls.filter(([sql]) => sql.trim().startsWith('SELECT id, external_message_id')).length;
    expect(selectCallsAfterSameRoom).toBe(2);
    expect(roomQuery).toHaveBeenCalledTimes(1);

    // Import conflicting chat_id -> invalidates room cache so next GET detects ambiguity (503)
    roomQuery.mockResolvedValueOnce({ rows: [{ chat_id: 'schedule-room-id' }, { chat_id: 'rogue-room-id' }] });
    await postImport({
      source: 'nenovakakao',
      chatroom: '스케줄방',
      messages: [{ external_message_id: 'ext-rogue-1', chat_id: 'rogue-room-id', message: '중복 방 메시지' }],
    });
    const third = await request(server, q('스케줄방'));
    expect(third.status).toBe(503);
    expect(roomQuery).toHaveBeenCalledTimes(2);
  });
});
