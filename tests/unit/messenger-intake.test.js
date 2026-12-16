'use strict';

const express = require('express');
const http = require('http');
const crypto = require('crypto');
const createRouter = require('../../routes/messenger-intake');

function call(server, { method = 'POST', path = '/api/messenger/import', token, body }) {
  const address = server.address();
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = http.request({
      hostname: '127.0.0.1', port: address.port, path, method,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
    });
    req.on('error', reject);
    req.end(payload);
  });
}

const good = (over = {}) => ({
  external_message_id: 'wa-1', chatroom: '연습 농장 방', sender: '연습 발신자', message: 'practice text',
  created_at: '2026-11-23T09:30:00+09:00', ...over,
});

describe('Messenger intake (WeChat · WhatsApp)', () => {
  let server;
  let db;
  let seen;

  beforeEach(async () => {
    seen = new Set();
    db = {
      query: jest.fn(async (sql, params) => {
        if (sql.includes('INSERT INTO messenger_messages')) {
          const key = `${params[0]}|${params[1]}`;
          if (seen.has(key)) return { rowCount: 0, rows: [] };
          seen.add(key);
          return { rowCount: 1, rows: [{ id: seen.size }] };
        }
        if (sql.includes('COUNT(*) AS total')) return { rows: [{ total: '0' }] };
        return { rowCount: 0, rows: [] };
      }),
    };
    const app = express();
    app.use(express.json());
    app.use('/api/messenger', createRouter({
      getDb: () => db,
      importTokenSha256: crypto.createHash('sha256').update('test-token').digest('hex'),
      adminOk: async req => (String(req.headers.authorization || '') === 'Bearer admin-token' ? 0 : 403),
    }));
    server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
  });

  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  const inserts = () => db.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO messenger_messages'));

  test('partial validation failure is non-2xx for old collectors, with exact indexed receipts', async () => {
    const response = await call(server, { token: 'test-token', body: { channel: 'whatsapp', messages: [good(), null, good({ external_message_id: 'later' })] } });
    expect(response.status).toBe(422);
    expect(response.body.ok).toBe(false);
    expect(response.body.receipts).toEqual([{ index: 0, status: 'stored' }, { index: 1, status: 'rejected', reason: 'not-object' }, { index: 2, status: 'stored' }]);
    expect(inserts()).toHaveLength(2);
  });

  test('a database failure preserves successful following rows and cannot report success', async () => {
    const original = db.query.getMockImplementation();
    db.query.mockImplementation(async (sql, params) => {
      if (sql.includes('INSERT INTO messenger_messages') && params[1] === 'fail') throw Object.assign(new Error('synthetic'), { code: '08006' });
      return original(sql, params);
    });
    const response = await call(server, { token: 'test-token', body: { channel: 'whatsapp', messages: [good({ external_message_id: 'fail' }), good()] } });
    expect(response.status).toBe(503);
    expect(response.body.receipts).toEqual([{ index: 0, status: 'retry', reason: 'db-error' }, { index: 1, status: 'stored' }]);
  });

  test('LINE intake deduplicates and rejects lossy text instead of silently truncating', async () => {
    const row=good({external_message_id:'line-export-test',chat_id:'line-business'});
    const body={channel:'line',messages:[row]};
    expect((await call(server,{token:'test-token',body})).body.imported).toBe(1);
    expect((await call(server,{token:'test-token',body})).body.skipped).toBe(1);
    const bad=await call(server,{token:'test-token',body:{channel:'line',messages:[{...row,message:'x'.repeat(8001)}]}});
    expect(bad.body.rejected['line-lossy-or-incomplete']).toBe(1);
  });

  test('kakao channel stores notification rows apart from kakao_messages and rejects lossy rows', async () => {
    const row=good({external_message_id:'notif-abc',chat_id:'notif-room-1',chatroom:'임재용대리',collector:'android-notification'});
    const body={channel:'kakao',messages:[row]};
    const first=await call(server,{token:'test-token',body});
    expect(first.body.imported).toBe(1);
    expect(inserts()[0][1][0]).toBe('kakao');
    expect(inserts()[0][1][9]).toBe('android-notification');
    expect(inserts()[0][0]).not.toContain('kakao_messages');
    expect((await call(server,{token:'test-token',body})).body.skipped).toBe(1);
    const noRoomId=await call(server,{token:'test-token',body:{channel:'kakao',messages:[{...row,external_message_id:'notif-2',chat_id:undefined}]}});
    expect(noRoomId.body.rejected['kakao-lossy-or-incomplete']).toBe(1);
  });

  test('exact LINE lookup binds channel, room, and external ID parameters', async () => {
    const r=await call(server,{method:'GET',path:'/api/messenger/messages?channel=line&chat_id=business&externalMessageId=line-export-test'});
    expect(r.status).toBe(200);
    const query=db.query.mock.calls.find(([sql])=>sql.includes('SELECT id, channel'));
    expect(query[0]).toContain('external_message_id = $3');
    expect(query[1]).toEqual(['line','business','line-export-test']);
    const bad=await call(server,{method:'GET',path:'/api/messenger/messages?externalMessageId=x'});
    expect(bad.status).toBe(400);
  });

  test('rejects imports without the import token', async () => {
    const response = await call(server, { body: { channel: 'whatsapp', messages: [] } });
    expect(response.status).toBe(401);
    expect(inserts()).toHaveLength(0);
  });

  test('rejects unknown channels and oversized batches', async () => {
    const bad = await call(server, { token: 'test-token', body: { channel: 'telegram', messages: [] } });
    expect(bad.status).toBe(400);
    const big = await call(server, { token: 'test-token', body: { channel: 'wechat', messages: new Array(501).fill(good()) } });
    expect(big.status).toBe(413);
  });

  test('stores one message with the channel and an idempotent conflict clause', async () => {
    const response = await call(server, { token: 'test-token', body: { channel: 'whatsapp', messages: [good({ direction: 'in', collector: 'export-file' })] } });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ imported: 1, skipped: 0, total: 1 });
    const [sql, row] = inserts()[0];
    expect(sql).toContain('ON CONFLICT (channel, external_message_id) DO NOTHING');
    expect(row[0]).toBe('whatsapp');
    expect(row[1]).toBe('wa-1');
    expect(row[5]).toBe('in');
    expect(row[9]).toBe('export-file');
    expect(row[10]).toBe('2026-11-23T00:30:00.000Z');
  });

  test('sending the same batch twice does not add rows, and imported + skipped always equals total', async () => {
    const body = { channel: 'wechat', messages: [good({ external_message_id: 'a' }), good({ external_message_id: 'b' })] };
    const first = await call(server, { token: 'test-token', body });
    const second = await call(server, { token: 'test-token', body });
    expect(first.body).toMatchObject({ imported: 2, skipped: 0 });
    expect(second.body).toMatchObject({ imported: 0, skipped: 2 });
    expect(second.body.imported + second.body.skipped).toBe(second.body.total);
  });

  test('the same id on another channel is a different message', async () => {
    await call(server, { token: 'test-token', body: { channel: 'wechat', messages: [good({ external_message_id: 'same' })] } });
    const other = await call(server, { token: 'test-token', body: { channel: 'whatsapp', messages: [good({ external_message_id: 'same' })] } });
    expect(other.body.imported).toBe(1);
  });

  test('skips rows without id, room, text or a time with an offset, and says why', async () => {
    const response = await call(server, {
      token: 'test-token',
      body: { channel: 'whatsapp', messages: [
        good({ external_message_id: '' }), good({ chatroom: ' ' }), good({ message: '' }),
        good({ created_at: '2026-11-23 09:30' }), good({ external_message_id: 'ok' }),
      ] },
    });
    expect(response.body).toMatchObject({ imported: 1, skipped: 4, total: 5 });
    expect(response.body.rejected).toEqual({ 'no-id': 1, 'no-room': 1, empty: 1, 'bad-time': 1 });
  });

  test('keeps only the last four digits when the sender is a phone number', async () => {
    await call(server, { token: 'test-token', body: { channel: 'whatsapp', messages: [good({ sender: '+00 123 456 7890' })] } });
    expect(inserts()[0][1][4]).toBe('번호끝7890');
    expect(createRouter.maskSender('Farm Practice 2')).toBe('Farm Practice 2');
  });

  test('an attachment without text is stored as an attachment line', async () => {
    await call(server, { token: 'test-token', body: { channel: 'wechat', messages: [good({ message: '', type: 'file', attachment_name: 'practice-invoice.pdf' })] } });
    const row = inserts()[0][1];
    expect(row[6]).toBe('[첨부] practice-invoice.pdf');
    expect(row[7]).toBe('file');
  });

  test('an admin token may import, a non-admin token may not', async () => {
    const admin = await call(server, { token: 'admin-token', body: { channel: 'whatsapp', messages: [good({ chatroom: 'TEST-practice' })] } });
    expect(admin.status).toBe(200);
    expect(admin.body.imported).toBe(1);
    const staff = await call(server, { token: 'orbit_staff-token', body: { channel: 'whatsapp', messages: [good()] } });
    expect(staff.status).toBe(401);
  });

  test('test-row cleanup is admin only and can only match rooms starting with TEST-', async () => {
    const denied = await call(server, { method: 'DELETE', path: '/api/messenger/test-rows', token: 'test-token' });
    expect(denied.status).toBe(401);
    const ok = await call(server, { method: 'DELETE', path: '/api/messenger/test-rows', token: 'admin-token' });
    expect(ok.status).toBe(200);
    const del = db.query.mock.calls.find(([sql]) => sql.startsWith('DELETE FROM messenger_messages'));
    expect(del[0]).toBe("DELETE FROM messenger_messages WHERE chatroom LIKE 'TEST-%'");
    expect(del[1]).toBeUndefined();
  });

  test('the read endpoint validates channel and dates', async () => {
    const bad = await call(server, { method: 'GET', path: '/api/messenger/messages?channel=telegram' });
    expect(bad.status).toBe(400);
    const badDate = await call(server, { method: 'GET', path: '/api/messenger/messages?startDate=yesterday' });
    expect(badDate.status).toBe(400);
    const ok = await call(server, { method: 'GET', path: '/api/messenger/messages?channel=wechat&limit=5000' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, total: 0, limit: 1000, messages: [] });
  });

  // ── email 채널(네이버웍스 업무 메일, 2026-12-02) ──
  const mail = (over = {}) => good({
    external_message_id: 'naverworks:practice@nenova.example:1001',
    chat_id: 'farm.example',
    chatroom: '메일:연습 농장',
    sender: 'sales@farm.example',
    direction: 'in',
    message: '연습 제목\n\n연습 본문',
    type: 'text',
    collector: 'official-api',
    subject: '연습 제목',
    meta: { to: ['practice@nenova.example'], cc: [], mailbox: 'practice@nenova.example', mailId: 1001, thread_key: 't-1' },
    ...over,
  });

  test('email is an accepted channel and stores subject and meta', async () => {
    const response = await call(server, { token: 'test-token', body: { channel: 'email', messages: [mail()] } });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ channel: 'email', imported: 1, skipped: 0, total: 1 });
    const [sql, row] = inserts()[0];
    expect(sql).toContain('subject, meta, media_sha256');
    expect(sql).toContain('$14::jsonb');
    expect(row).toHaveLength(15);
    expect(row[0]).toBe('email');
    expect(row[2]).toBe('farm.example');
    expect(row[4]).toBe('sales@farm.example');
    expect(row[9]).toBe('official-api');
    expect(row[12]).toBe('연습 제목');
    expect(JSON.parse(row[13])).toEqual({ to: ['practice@nenova.example'], cc: [], mailbox: 'practice@nenova.example', mailId: 1001, thread_key: 't-1' });
    expect(row[14]).toBeNull();                      // 메일은 미디어 바이트를 싣지 않는다
  });

  test('email meta keeps only allowed keys and the subject is capped at 200 chars', async () => {
    await call(server, { token: 'test-token', body: { channel: 'email', messages: [mail({
      subject: 'S'.repeat(300),
      meta: { to: ['a@farm.example'], raw_headers: 'x', body_html: '<p>x</p>' },
    })] } });
    const row = inserts()[0][1];
    expect(row[12]).toHaveLength(200);
    expect(JSON.parse(row[13])).toEqual({ to: ['a@farm.example'] });
  });

  test('email rows with oversized or malformed meta are rejected with a reason', async () => {
    const response = await call(server, { token: 'test-token', body: { channel: 'email', messages: [
      mail({ external_message_id: 'big', meta: { attachments: [{ name: 'x'.repeat(17 * 1024) }] } }),
      mail({ external_message_id: 'arr', meta: ['not', 'an', 'object'] }),
      mail({ external_message_id: 'none', meta: undefined, subject: undefined }),
    ] } });
    expect(response.body).toMatchObject({ imported: 1, skipped: 2, total: 3 });
    expect(response.body.rejected).toEqual({ 'meta-too-large': 1, 'bad-meta': 1 });
    const row = inserts()[0][1];
    expect(row[12]).toBeNull();
    expect(row[13]).toBeNull();
  });

  test('subject and meta are ignored on chat channels', async () => {
    await call(server, { token: 'test-token', body: { channel: 'whatsapp', messages: [good({ subject: 'x', meta: { to: ['a'] } })] } });
    const row = inserts()[0][1];
    expect(row[12]).toBeNull();
    expect(row[13]).toBeNull();
  });

  test('resending the same mail does not add a row', async () => {
    const id = 'naverworks:practice@nenova.example:7';
    await call(server, { token: 'test-token', body: { channel: 'email', messages: [mail({ external_message_id: id })] } });
    const again = await call(server, { token: 'test-token', body: { channel: 'email', messages: [mail({ external_message_id: id })] } });
    expect(again.body).toMatchObject({ imported: 0, skipped: 1 });
  });

  test('the read endpoint accepts channel=email with a chat_id filter and returns subject and meta', async () => {
    const ok = await call(server, { method: 'GET', path: '/api/messenger/messages?channel=email&chat_id=farm.example' });
    expect(ok.status).toBe(200);
    const select = db.query.mock.calls.find(([sql]) => sql.includes('FROM messenger_messages') && sql.includes('ORDER BY created_at DESC'));
    expect(select[0]).toContain('subject, meta');
    expect(select[0]).toContain('chat_id = $2');
    expect(select[1]).toEqual(['email', 'farm.example']);
  });

  test('table setup adds the email columns idempotently', async () => {
    await call(server, { method: 'GET', path: '/api/messenger/rooms' });
    const sqls = db.query.mock.calls.map(([sql]) => sql);
    expect(sqls).toContain('ALTER TABLE messenger_messages ADD COLUMN IF NOT EXISTS subject TEXT');
    expect(sqls).toContain('ALTER TABLE messenger_messages ADD COLUMN IF NOT EXISTS meta JSONB');
  });
});

describe('migration 0023 (messenger email channel)', () => {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '..', '..', 'migrations');

  test('adds columns without defaults and builds the chat index concurrently', () => {
    const sql = fs.readFileSync(path.join(dir, '0023_messenger_email_channel.sql'), 'utf8');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS subject TEXT;');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS meta JSONB;');
    expect(sql).toContain('CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messenger_messages_chat');
    expect(sql).not.toMatch(/DEFAULT/);
  });

  test('down migration drops only the index, never the columns', () => {
    const sql = fs.readFileSync(path.join(dir, '0023_messenger_email_channel.down.sql'), 'utf8');
    expect(sql).toContain('DROP INDEX CONCURRENTLY IF EXISTS idx_messenger_messages_chat');
    expect(sql).not.toMatch(/DROP COLUMN\s+(IF EXISTS\s+)?(subject|meta)/);
  });
});
