'use strict';
/** 해외 메신저 사진·파일 바이트(2026-12-12) — 저장·조회·권한·한도 */
const express = require('express');
const http = require('http');
const crypto = require('crypto');
const createRouter = require('../../routes/messenger-intake');

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function request(server, { method = 'POST', path, token, body, json = true }) {
  const address = server.address();
  const payload = body === undefined ? '' : (json ? JSON.stringify(body) : body);
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: address.port, path, method,
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let parsed = null;
        try { parsed = JSON.parse(buf.toString('utf8')); } catch { parsed = null; }
        resolve({ status: res.statusCode, headers: res.headers, body: parsed, raw: buf });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

describe('Messenger media (사진·파일 바이트)', () => {
  let server;
  let stored;
  let messages;

  beforeEach(async () => {
    stored = new Map();
    messages = new Set();
    const db = {
      query: jest.fn(async (sql, params) => {
        if (sql.includes('INSERT INTO messenger_messages')) {
          const key = `${params[0]}|${params[1]}`;
          if (messages.has(key)) return { rowCount: 0, rows: [] };
          messages.add(key);
          return { rowCount: 1, rows: [{ id: messages.size }] };
        }
        if (sql.includes('INSERT INTO messenger_media')) {
          if (stored.has(params[0])) return { rowCount: 0, rows: [] };
          stored.set(params[0], { mime: params[1], size: params[2], bytes: params[3] });
          return { rowCount: 1, rows: [{ sha256: params[0] }] };
        }
        if (sql.includes('SELECT 1 FROM messenger_media')) {
          return { rowCount: stored.has(params[0]) ? 1 : 0, rows: stored.has(params[0]) ? [{ '?column?': 1 }] : [] };
        }
        if (sql.includes('UPDATE messenger_messages SET media_sha256')) {
          return { rowCount: 1, rows: [] };
        }
        if (sql.includes('FROM messenger_media')) {
          const row = stored.get(params[0]);
          return { rows: row ? [row] : [] };
        }
        return { rowCount: 0, rows: [] };
      }),
    };
    const app = express();
    app.use(express.json({ limit: '12mb' }));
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

  test('stores one image and says it was stored', async () => {
    const digest = sha(PNG);
    const res = await fetch0(server, {
      path: '/api/messenger/media', token: 'test-token',
      body: { sha256: digest, mime: 'image/png', data: PNG.toString('base64') },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, sha256: digest, stored: true, size: PNG.length, mime: 'image/png' });
    expect(stored.get(digest).bytes.equals(PNG)).toBe(true);
  });

  test('the same bytes are stored once', async () => {
    const digest = sha(PNG);
    const body = { sha256: digest, mime: 'image/png', data: PNG.toString('base64') };
    await fetch0(server, { path: '/api/messenger/media', token: 'test-token', body });
    const again = await fetch0(server, { path: '/api/messenger/media', token: 'test-token', body });
    expect(again.body).toMatchObject({ ok: true, stored: false });
    expect(stored.size).toBe(1);
  });

  test('rejects a sha that does not match the bytes', async () => {
    const res = await fetch0(server, {
      path: '/api/messenger/media', token: 'test-token',
      body: { sha256: 'a'.repeat(64), mime: 'image/png', data: PNG.toString('base64') },
    });
    expect(res.status).toBe(422);
    expect(stored.size).toBe(0);
  });

  test('rejects a mime it will not serve back', async () => {
    const res = await fetch0(server, {
      path: '/api/messenger/media', token: 'test-token',
      body: { sha256: sha(PNG), mime: 'text/html', data: PNG.toString('base64') },
    });
    expect(res.status).toBe(415);
  });

  test('needs the import token', async () => {
    const res = await fetch0(server, {
      path: '/api/messenger/media',
      body: { sha256: sha(PNG), mime: 'image/png', data: PNG.toString('base64') },
    });
    expect(res.status).toBe(401);
  });

  test('serves the bytes back to the import token and to an admin', async () => {
    const digest = sha(PNG);
    await fetch0(server, {
      path: '/api/messenger/media', token: 'test-token',
      body: { sha256: digest, mime: 'image/png', data: PNG.toString('base64') },
    });
    const viaToken = await fetch0(server, { method: 'GET', path: `/api/messenger/media/${digest}`, token: 'test-token' });
    expect(viaToken.status).toBe(200);
    expect(viaToken.headers['content-type']).toContain('image/png');
    expect(viaToken.raw.equals(PNG)).toBe(true);

    const viaAdmin = await fetch0(server, { method: 'GET', path: `/api/messenger/media/${digest}`, token: 'admin-token' });
    expect(viaAdmin.status).toBe(200);
    expect(viaAdmin.raw.equals(PNG)).toBe(true);
  });

  test('does not serve bytes to an unknown caller', async () => {
    const digest = sha(PNG);
    await fetch0(server, {
      path: '/api/messenger/media', token: 'test-token',
      body: { sha256: digest, mime: 'image/png', data: PNG.toString('base64') },
    });
    const res = await fetch0(server, { method: 'GET', path: `/api/messenger/media/${digest}`, token: 'wrong' });
    expect(res.status).toBe(401);
  });

  test('404 for an unknown sha and 400 for a malformed one', async () => {
    const missing = await fetch0(server, { method: 'GET', path: `/api/messenger/media/${'b'.repeat(64)}`, token: 'test-token' });
    expect(missing.status).toBe(404);
    const bad = await fetch0(server, { method: 'GET', path: '/api/messenger/media/nothex', token: 'test-token' });
    expect(bad.status).toBe(400);
  });

  test('a message carries its media sha, and a bad sha is rejected as a row', async () => {
    const digest = sha(PNG);
    const res = await fetch0(server, {
      path: '/api/messenger/import', token: 'test-token',
      body: { channel: 'whatsapp', messages: [
        { external_message_id: 'wa-img-1', chatroom: '연습 농장 방', message: '사진 확인', created_at: '2026-12-12T09:30:00+09:00', type: 'image', media_sha256: digest },
        { external_message_id: 'wa-img-2', chatroom: '연습 농장 방', message: '사진 확인', created_at: '2026-12-12T09:31:00+09:00', type: 'image', media_sha256: 'zzzz' },
      ] },
    });
    expect(res.body).toMatchObject({ imported: 1, skipped: 1 });
    expect(res.body.rejected).toEqual({ 'bad-media-sha': 1 });
  });

  test('links a stored photo to a message that arrived earlier', async () => {
    const digest = sha(PNG);
    await fetch0(server, {
      path: '/api/messenger/media', token: 'test-token',
      body: { sha256: digest, mime: 'image/png', data: PNG.toString('base64') },
    });
    const ok = await fetch0(server, {
      path: '/api/messenger/media-link', token: 'test-token',
      body: { channel: 'whatsapp', external_message_id: 'wa-old-1', sha256: digest },
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, linked: 1, sha256: digest });
  });

  test('refuses to link a photo that was never stored', async () => {
    const res = await fetch0(server, {
      path: '/api/messenger/media-link', token: 'test-token',
      body: { channel: 'whatsapp', external_message_id: 'wa-old-1', sha256: 'c'.repeat(64) },
    });
    expect(res.status).toBe(404);
    const bad = await fetch0(server, {
      path: '/api/messenger/media-link', token: 'test-token',
      body: { channel: 'whatsapp', external_message_id: 'wa-old-1', sha256: 'nope' },
    });
    expect(bad.status).toBe(400);
  });

  function fetch0(srv, opts) { return request(srv, opts); }
});
