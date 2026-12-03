'use strict';

const express = require('express');
const http = require('http');
const crypto = require('crypto');
const createMessengerRouter = require('../../routes/messenger-intake');
const { createIntakePublisher } = require('../../src/intake-event');

function post(server, body) {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: server.address().port, path: '/api/messenger/import', method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), authorization: 'Bearer test-token' },
    }, res => { let d = ''; res.on('data', c => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(d) })); });
    req.on('error', reject); req.end(payload);
  });
}

describe('intake → event bus', () => {
  test('publisher: 글 위치만 싣고 원문은 싣지 않는다', async () => {
    const publish = jest.fn(async () => ({}));
    createIntakePublisher({ publish })('messenger', { channel: 'whatsapp', chatroom: '연습 방', message_id: 7, direction: 'in', message_type: 'text', created_at: '2026-12-03T01:00:00Z', message: '원문' });
    await new Promise(r => setImmediate(r));
    expect(publish).toHaveBeenCalledTimes(1);
    const evt = publish.mock.calls[0][0];
    expect(evt.type).toBe('messenger.message');
    expect(evt.source).toBe('orbit');
    expect(JSON.stringify(evt)).not.toContain('원문');
    expect(evt.data).toMatchObject({ channel: 'whatsapp', chatroom: '연습 방', message_id: 7 });
  });

  test('publisher: 버스 실패는 삼키고 경고는 1분에 한 번만', async () => {
    const warn = jest.fn();
    const onImported = createIntakePublisher({ publish: async () => { throw new Error('EventBus not initialized'); } }, { warn });
    onImported('kakao', { chatroom: '수입방', message_id: 'k1' }); onImported('kakao', { chatroom: '수입방', message_id: 'k2' });
    await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test('publisher: 알 수 없는 종류·버스 없음은 아무것도 안 한다', () => {
    expect(() => createIntakePublisher(null)('messenger', {})).not.toThrow();
    const publish = jest.fn();
    createIntakePublisher({ publish })('other', {});
    expect(publish).not.toHaveBeenCalled();
  });

  describe('messenger import 라우트', () => {
    let server, seen, onImported;
    beforeEach(async () => {
      seen = new Set(); onImported = jest.fn();
      const db = { query: jest.fn(async (sql, params) => {
        if (sql.includes('INSERT INTO messenger_messages')) { const k = `${params[0]}|${params[1]}`; if (seen.has(k)) return { rowCount: 0, rows: [] }; seen.add(k); return { rowCount: 1, rows: [{ id: seen.size }] }; }
        return { rowCount: 0, rows: [] };
      }) };
      const app = express(); app.use(express.json());
      app.use('/api/messenger', createMessengerRouter({ getDb: () => db, importTokenSha256: crypto.createHash('sha256').update('test-token').digest('hex'), onImported }));
      server = app.listen(0); await new Promise(r => server.once('listening', r));
    });
    afterEach(() => new Promise(r => server.close(r)));
    const msg = (id) => ({ external_message_id: id, chatroom: '연습 방', sender: '연습', message: 'practice', created_at: '2026-12-03T09:30:00+09:00', direction: 'in' });

    test('새로 저장된 글만 알리고, 같은 글을 다시 올리면 알리지 않는다', async () => {
      const first = await post(server, { channel: 'whatsapp', messages: [msg('a'), msg('b')] });
      expect(first.body).toMatchObject({ imported: 2 });
      expect(onImported).toHaveBeenCalledTimes(2);
      expect(onImported.mock.calls[0][0]).toBe('messenger');
      expect(onImported.mock.calls[0][1]).toMatchObject({ channel: 'whatsapp', chatroom: '연습 방', direction: 'in', message_id: 1 });
      const again = await post(server, { channel: 'whatsapp', messages: [msg('a')] });
      expect(again.body).toMatchObject({ imported: 0, skipped: 1 });
      expect(onImported).toHaveBeenCalledTimes(2);
    });

    test('알림 함수가 터져도 수신은 정상 응답', async () => {
      onImported.mockImplementation(() => { throw new Error('boom'); });
      const res = await post(server, { channel: 'whatsapp', messages: [msg('z')] });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ ok: true, imported: 1 });
    });
  });
});
