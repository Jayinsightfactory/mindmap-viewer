'use strict';

const express = require('express');
const http = require('http');
const crypto = require('crypto');
const createRouter = require('../../routes/whatsapp-cloud');

const SECRET = 'practice-app-secret';
const VERIFY = 'practice-verify-token';

function call(server, { method = 'POST', path = '/api/whatsapp/webhook', body, sign = true, badSig = false }) {
  const address = server.address();
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const sig = 'sha256=' + crypto.createHmac('sha256', badSig ? 'wrong' : SECRET).update(payload).digest('hex');
    const req = http.request({
      hostname: '127.0.0.1', port: address.port, path, method,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...(sign ? { 'x-hub-signature-256': sig } : {}) },
    }, (res) => { let data = ''; res.on('data', (c) => { data += c; }); res.on('end', () => resolve({ status: res.statusCode, text: data })); });
    req.on('error', reject);
    req.end(payload);
  });
}

const payload = () => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: {
    metadata: { display_phone_number: '+82 10 0000 1234' },
    contacts: [{ wa_id: '573000000001', profile: { name: '연습 농장' } }],
    messages: [
      { id: 'wamid.1', from: '573000000001', timestamp: '1796100000', type: 'text', text: { body: 'practice order 48-1' } },
      { id: 'wamid.2', from: '573000000001', timestamp: '1796100060', type: 'document', document: { id: 'MEDIA9', filename: 'invoice.pdf', caption: 'CI' } },
    ],
    smb_message_echoes: [{ id: 'wamid.3', from: '820000001234', to: '573000000001', timestamp: '1796100120', type: 'text', text: { body: 'confirmed' } }],
  } }] }],
});

describe('WhatsApp Cloud webhook (official API)', () => {
  let server, db, rows;
  beforeEach(async () => {
    rows = [];
    const seen = new Set();
    db = { query: jest.fn(async (sql, params) => {
      if (sql.includes('INSERT INTO messenger_messages')) { if (seen.has(params[0])) return { rowCount: 0 }; seen.add(params[0]); rows.push(params); return { rowCount: 1 }; }
      return { rowCount: 0 };
    }) };
    const app = express();
    app.use('/api/whatsapp/webhook', express.raw({ type: 'application/json' }));
    app.use(express.json());
    app.use('/api/whatsapp', createRouter({ getDb: () => db, env: { WHATSAPP_APP_SECRET: SECRET, WHATSAPP_VERIFY_TOKEN: VERIFY } }));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
  });
  afterEach(async () => { await new Promise((r) => server.close(r)); });

  test('주소 확인: 맞는 토큰이면 challenge, 틀리면 403', async () => {
    const ok = await call(server, { method: 'GET', path: `/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=777`, sign: false });
    expect(ok.status).toBe(200); expect(ok.text).toBe('777');
    const no = await call(server, { method: 'GET', path: '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1', sign: false });
    expect(no.status).toBe(403);
  });

  test('서명이 틀리거나 없으면 저장하지 않는다', async () => {
    expect((await call(server, { body: payload(), badSig: true })).status).toBe(401);
    expect((await call(server, { body: payload(), sign: false })).status).toBe(401);
    expect(rows.length).toBe(0);
  });

  test('받은 글·첨부·앱에서 보낸 글을 저장하고 번호는 끝 4자리만 남긴다', async () => {
    const r = await call(server, { body: payload() });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toMatchObject({ imported: 3, skipped: 0, total: 3 });
    const [t1, d1, e1] = rows;
    expect(t1[2]).toBe('연습 농장'); expect(t1[4]).toBe('in'); expect(t1[5]).toBe('practice order 48-1');
    expect(d1[6]).toBe('file'); expect(d1[5]).toContain('[첨부] invoice.pdf'); expect(d1[5]).toContain('media:MEDIA9');
    expect(e1[4]).toBe('out'); expect(e1[3]).toBe('회사(번호끝1234)');
    expect(JSON.stringify(rows)).not.toContain('573000000001');
  });

  test('같은 알림을 다시 받아도 늘지 않는다', async () => {
    await call(server, { body: payload() });
    const again = await call(server, { body: payload() });
    expect(JSON.parse(again.text)).toMatchObject({ imported: 0, skipped: 3 });
  });

  test('비밀값이 없으면 받지 않는다', async () => {
    const app = express();
    app.use('/api/whatsapp/webhook', express.raw({ type: 'application/json' }));
    app.use('/api/whatsapp', createRouter({ getDb: () => db, env: {} }));
    const s2 = http.createServer(app); await new Promise((r) => s2.listen(0, '127.0.0.1', r));
    expect((await call(s2, { body: payload() })).status).toBe(503);
    await new Promise((r) => s2.close(r));
  });
});
