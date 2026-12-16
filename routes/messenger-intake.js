'use strict';
const { readCursor } = require('../lib/intake-read-cursor');
/**
 * routes/messenger-intake.js — 해외 메신저(위챗·왓츠앱) 대화방 글 수신 (2026-11-23 사장님 지시, g01·g03)
 *
 * 카톡 통로(routes/kakao-decrypt.js, kakao_messages)는 그대로 두고 옆에 따로 둔다.
 *   → 기존 카톡 읽는 쪽(kakao-intel-worker · orderflow-agent · 교차 분석 SQL)에 해외 메신저 글이 섞이지 않는다.
 * 한 건의 모양은 kakao_messages 와 같은 칸 이름 + channel(어느 앱) · direction(받은 글/보낸 글) · collector(가져온 방법).
 *
 *   POST /api/messenger/import    운영 PC 수집기가 보냄. 인증 = 카톡 수신과 같은 수신 토큰(새 비밀값 없음).
 *        { channel: 'wechat'|'whatsapp'|'email'|'line'|'kakao', messages: [{ external_message_id, chatroom, sender, message, created_at, ... }] }
 *        email(네이버웍스 업무 메일, 2026-12-02)만 subject(제목, 200자)와 meta(받는 사람·참조·메일함·첨부 목록, 16KB)를 더 받는다.
 *        첨부 파일 바이트는 이 경로로 받지 않는다(이름·크기·해시만 meta 에). 사진·파일 바이트는 /media 로.
 *        중복 제거 = (channel, external_message_id) 유일. 같은 묶음을 다시 보내도 건수가 늘지 않는다.
 *        응답 imported + skipped = total (수집기는 이 합이 맞을 때만 보낸 묶음을 지운다 — 카톡과 같은 약속).
 *   POST /api/messenger/media     (2026-12-12) 사진·파일 바이트 1건. 인증 = 수신 토큰. 같은 바이트는 sha256 으로 한 번만 저장.
 *        { sha256, mime, data(base64) } — 최대 8MB. 저장한 바이트의 sha256 을 다시 계산해 다르면 받지 않는다.
 *   GET  /api/messenger/media/:sha 메시지 사진·파일 바이트(관리자 또는 수신 토큰). 화면이 <img> 로 바로 쓴다.
 *   GET  /api/messenger/messages  관리자만(server.js 에서 잠금). 카톡 조회와 같은 모양 + channel(+media_sha256).
 *   GET  /api/messenger/rooms     관리자만. 방별 건수·처음/마지막 시각만(글 내용 없음) — 들어오는지 확인용.
 *
 * 수신은 저장일 뿐이다. 전산 등록·발송·승인을 뜻하지 않는다.
 */
const express = require('express');
const crypto = require('crypto');

// kakao(2026-12-05): 운영 PC 휴대폰 알림으로 모은 카톡 전체 방(승인 전 방 포함) 보관용. 기존 카톡 통로(kakao_messages)와 섞지 않는다.
const CHANNELS = ['wechat', 'whatsapp', 'email', 'line', 'kakao'];
const TYPES = ['text', 'image', 'file', 'audio', 'video', 'system', 'other'];
const COLLECTORS = ['export-file', 'local-db', 'linked-device', 'ui-read', 'official-api', 'manual', 'android-notification'];
const MAX_BATCH = 500;
const MAX_TEXT = 8000;
const MAX_SUBJECT = 200;
const MAX_META_BYTES = 16 * 1024;
const MAX_MEDIA_BYTES = 8 * 1024 * 1024;      // 사진 한 장 기준. 더 큰 파일은 운영 PC에만 둔다.
const MEDIA_MIME = /^(image\/(jpeg|png|webp|gif|bmp)|application\/pdf|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet)$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
// email meta 에 남길 수 있는 칸. 그 밖의 칸은 버린다(본문·원문 헤더 전체가 meta 로 새지 않게).
const EMAIL_META_KEYS = ['to', 'cc', 'mailbox', 'mailId', 'thread_key', 'attachments'];

const IMPORT_TOKEN_SHA256 = process.env.MESSENGER_IMPORT_TOKEN_SHA256
  || process.env.KAKAO_IMPORT_TOKEN_SHA256
  || '996dbe719828cdc0d926df282b256d5d8e7d7734a489384907493532a1e93b17';

const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const isIso = (v) => typeof v === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(v)
  && !Number.isNaN(Date.parse(v));

// 발신자 칸이 전화번호로 온 경우(왓츠앱에서 주소록에 없는 사람) 끝 4자리만 남긴다. 같은 사람인지는 구분되고 번호는 저장하지 않는다.
function maskSender(v) {
  const s = clean(v, 120);
  const digits = s.replace(/\D/g, '');
  if (digits.length >= 8 && /^[+\d\s().\-‪‬ ]+$/.test(s)) return `번호끝${digits.slice(-4)}`;
  return s;
}

// email 의 meta: 허용한 칸만 남기고, 직렬화 크기가 한도를 넘으면 그 글을 받지 않는다(잘라 저장하면 받는 사람이 빠진 채 남는다).
function normalizeMeta(value) {
  if (value == null) return { meta: null };
  if (typeof value !== 'object' || Array.isArray(value)) return { error: 'bad-meta' };
  const picked = {};
  for (const key of EMAIL_META_KEYS) {
    if (value[key] !== undefined) picked[key] = value[key];
  }
  if (!Object.keys(picked).length) return { meta: null };
  const json = JSON.stringify(picked);
  if (Buffer.byteLength(json, 'utf8') > MAX_META_BYTES) return { error: 'meta-too-large' };
  return { meta: json };
}

function normalize(msg, channel) {
  if (!msg || typeof msg !== 'object') return { error: 'not-object' };
  const externalId = clean(msg.external_message_id || msg.id, 200);
  const chatroom = clean(msg.chatroom, 200);
  const text = clean(msg.message != null ? msg.message : msg.text, MAX_TEXT);
  const attachment = clean(msg.attachment_name, 200);
  if (!externalId) return { error: 'no-id' };
  if (!chatroom) return { error: 'no-room' };
  if (!text && !attachment) return { error: 'empty' };
  if (!isIso(msg.created_at)) return { error: 'bad-time' };
  if ((channel === 'line' || channel === 'kakao') && (!msg.chat_id || msg.message !== text || msg.chatroom !== chatroom
      || msg.external_message_id !== externalId || String(msg.sender || '').length > 120)) {
    return { error: `${channel}-lossy-or-incomplete` };
  }
  const type = TYPES.includes(msg.type) ? msg.type : 'text';
  const direction = msg.direction === 'in' || msg.direction === 'out' ? msg.direction : null;
  const collector = COLLECTORS.includes(msg.collector) ? msg.collector : 'manual';
  let subject = null;
  let meta = null;
  const mediaSha = msg.media_sha256 == null ? null : clean(msg.media_sha256, 64).toLowerCase();
  if (mediaSha && !SHA256_HEX.test(mediaSha)) return { error: 'bad-media-sha' };
  if (channel === 'email') {
    subject = clean(msg.subject, MAX_SUBJECT) || null;
    const m = normalizeMeta(msg.meta);
    if (m.error) return { error: m.error };
    meta = m.meta;
  }
  return {
    row: [
      channel,
      externalId,
      clean(msg.chat_id, 200) || null,
      chatroom,
      maskSender(msg.sender) || null,
      direction,
      text || `[첨부] ${attachment}`,
      type,
      attachment || null,
      collector,
      new Date(msg.created_at).toISOString(),
      Boolean(msg.timestamp_approximate),
      subject,
      meta,
      mediaSha,
    ],
  };
}

function createMessengerIntakeRouter({ getDb, importTokenSha256 = IMPORT_TOKEN_SHA256, adminOk = null }) {
  const router = express.Router();

  // 관리자 판정은 server.js 가 넘겨 준 함수(_visionThumbAdminOk: 마스터·관리자 토큰만 0)를 쓴다. 접두사 검사가 아니다.
  async function isAdmin(req) {
    if (typeof adminOk !== 'function') return false;
    try { return (await adminOk(req)) === 0; } catch { return false; }
  }

  // 수신 토큰(운영 PC 수집기) 또는 관리자 토큰(사장님 PC에서 내보내기 파일을 직접 올릴 때·시험)만 받는다.
  async function requireImportToken(req, res, next) {
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const provided = bearer || String(req.headers['x-messenger-import-token'] || '');
    const providedBytes = crypto.createHash('sha256').update(provided).digest();
    const expectedBytes = Buffer.from(String(importTokenSha256 || ''), 'hex');
    if (provided && expectedBytes.length === providedBytes.length && crypto.timingSafeEqual(expectedBytes, providedBytes)) return next();
    if (bearer && await isAdmin(req)) return next();
    return res.status(401).json({ error: 'Unauthorized' });
  }

  let ready = false;
  async function ensureTables(db) {
    if (ready) return;
    await db.query(`
      CREATE TABLE IF NOT EXISTS messenger_messages (
        id BIGSERIAL PRIMARY KEY,
        channel TEXT NOT NULL,
        external_message_id TEXT NOT NULL,
        chat_id TEXT,
        chatroom TEXT NOT NULL,
        sender TEXT,
        direction TEXT,
        message TEXT,
        message_type TEXT DEFAULT 'text',
        attachment_name TEXT,
        collector TEXT,
        created_at TIMESTAMPTZ NOT NULL,
        timestamp_approximate BOOLEAN DEFAULT FALSE,
        imported_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS uq_messenger_messages_channel_ext ON messenger_messages(channel, external_message_id)');
    await db.query('CREATE INDEX IF NOT EXISTS idx_messenger_messages_created_at ON messenger_messages(created_at)');
    await db.query('CREATE INDEX IF NOT EXISTS idx_messenger_messages_room ON messenger_messages(channel, chatroom)');
    // email 칸(2026-12-02). 기본값 없는 칸 추가라 표를 다시 쓰지 않는다. chat_id 인덱스는 migrations/0023 이 CONCURRENTLY 로 만든다.
    await db.query('ALTER TABLE messenger_messages ADD COLUMN IF NOT EXISTS subject TEXT');
    await db.query('ALTER TABLE messenger_messages ADD COLUMN IF NOT EXISTS meta JSONB');
    // 사진·파일(2026-12-12). 바이트는 따로 표에 두고 글에는 sha256 만 남긴다(같은 사진을 여러 번 저장하지 않는다).
    await db.query('ALTER TABLE messenger_messages ADD COLUMN IF NOT EXISTS media_sha256 TEXT');
    await db.query(`
      CREATE TABLE IF NOT EXISTS messenger_media (
        sha256 TEXT PRIMARY KEY,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        bytes BYTEA NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    ready = true;
  }

  router.post('/import', requireImportToken, async (req, res) => {
    try {
      const body = req.body || {};
      const channel = String(body.channel || '');
      if (!CHANNELS.includes(channel)) return res.status(400).json({ error: `channel must be one of ${CHANNELS.join(', ')}` });
      if (!Array.isArray(body.messages)) return res.status(400).json({ error: 'messages array required' });
      if (body.messages.length > MAX_BATCH) return res.status(413).json({ error: `at most ${MAX_BATCH} messages per request` });

      const db = getDb();
      if (!db || !db.query) return res.status(503).json({ error: 'DB not available' });
      await ensureTables(db);

      let imported = 0;
      let skipped = 0;
      const rejected = {};
      const receipts = [];
      for (const [index, msg] of body.messages.entries()) {
        const n = normalize(msg, channel);
        if (n.error) { skipped++; rejected[n.error] = (rejected[n.error] || 0) + 1; receipts.push({ index, status: 'rejected', reason: n.error }); continue; }
        try {
          const result = await db.query(
            `INSERT INTO messenger_messages
               (channel, external_message_id, chat_id, chatroom, sender, direction, message, message_type, attachment_name, collector, created_at, timestamp_approximate, subject, meta, media_sha256)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15)
             ON CONFLICT (channel, external_message_id) DO NOTHING
             RETURNING id`,
            n.row
          );
          if (result && result.rowCount > 0) imported++;
          else skipped++;
          receipts.push({ index, status: 'stored' });
        } catch (rowErr) {
          console.error('[MessengerIntake] import row error:', rowErr.code || 'database-error');
          skipped++;
          rejected['db-error'] = (rejected['db-error'] || 0) + 1;
          receipts.push({ index, status: 'retry', reason: 'db-error' });
        }
      }
      const failed = receipts.some(item => item.status !== 'stored');
      res.status(failed ? (rejected['db-error'] ? 503 : 422) : 200)
        .json({ ok: !failed, receiptVersion: 1, receipts, channel, imported, skipped, rejected, total: body.messages.length });
    } catch (err) {
      console.error('[MessengerIntake] import error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // 사진·파일 바이트 한 건. 같은 바이트(sha256)는 한 번만 저장한다 — 방을 넘나들어도 한 벌.
  router.post('/media', requireImportToken, async (req, res) => {
    try {
      const body = req.body || {};
      const sha256 = String(body.sha256 || '').trim().toLowerCase();
      const mime = String(body.mime || '').trim().toLowerCase();
      const data = String(body.data || '');
      if (!SHA256_HEX.test(sha256)) return res.status(400).json({ error: 'sha256 (64 hex) required' });
      if (!MEDIA_MIME.test(mime)) return res.status(415).json({ error: 'mime not allowed' });
      if (!data) return res.status(400).json({ error: 'data (base64) required' });
      const bytes = Buffer.from(data, 'base64');
      if (!bytes.length) return res.status(400).json({ error: 'empty data' });
      if (bytes.length > MAX_MEDIA_BYTES) return res.status(413).json({ error: `media too large (max ${MAX_MEDIA_BYTES})` });
      const actual = crypto.createHash('sha256').update(bytes).digest('hex');
      if (actual !== sha256) return res.status(422).json({ error: 'sha256 mismatch' });

      const db = getDb();
      if (!db || !db.query) return res.status(503).json({ error: 'DB not available' });
      await ensureTables(db);
      const result = await db.query(
        `INSERT INTO messenger_media (sha256, mime, size, bytes) VALUES ($1, $2, $3, $4)
         ON CONFLICT (sha256) DO NOTHING RETURNING sha256`,
        [sha256, mime, bytes.length, bytes]
      );
      res.json({ ok: true, sha256, stored: Boolean(result && result.rowCount > 0), size: bytes.length, mime });
    } catch (err) {
      console.error('[MessengerIntake] media import error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // 이미 들어간 글에 사진 sha 를 달아 준다(글은 먼저 오고 사진은 나중에 올 수 있다).
  router.post('/media-link', requireImportToken, async (req, res) => {
    try {
      const body = req.body || {};
      const channel = String(body.channel || '');
      const externalId = clean(body.external_message_id, 200);
      const sha256 = String(body.sha256 || '').trim().toLowerCase();
      if (!CHANNELS.includes(channel)) return res.status(400).json({ error: 'unknown channel' });
      if (!externalId) return res.status(400).json({ error: 'external_message_id required' });
      if (!SHA256_HEX.test(sha256)) return res.status(400).json({ error: 'sha256 (64 hex) required' });
      const db = getDb();
      if (!db || !db.query) return res.status(503).json({ error: 'DB not available' });
      await ensureTables(db);
      const stored = await db.query('SELECT 1 FROM messenger_media WHERE sha256 = $1', [sha256]);
      if (!(stored && stored.rows && stored.rows.length)) return res.status(404).json({ error: 'media not stored' });
      const result = await db.query(
        'UPDATE messenger_messages SET media_sha256 = $1 WHERE channel = $2 AND external_message_id = $3',
        [sha256, channel, externalId]
      );
      res.json({ ok: true, channel, external_message_id: externalId, sha256, linked: (result && result.rowCount) || 0 });
    } catch (err) {
      console.error('[MessengerIntake] media link error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // 화면이 <img> 로 바로 쓰는 바이트. 관리자 토큰 또는 수신 토큰(운영 PC·미니앱)이면 준다.
  router.get('/media/:sha', async (req, res) => {
    try {
      const sha256 = String(req.params.sha || '').trim().toLowerCase();
      if (!SHA256_HEX.test(sha256)) return res.status(400).json({ error: 'sha256 (64 hex) required' });
      const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const provided = bearer || String(req.headers['x-messenger-import-token'] || '');
      const providedBytes = crypto.createHash('sha256').update(provided).digest();
      const expectedBytes = Buffer.from(String(importTokenSha256 || ''), 'hex');
      const tokenOk = Boolean(provided) && expectedBytes.length === providedBytes.length
        && crypto.timingSafeEqual(expectedBytes, providedBytes);
      if (!tokenOk && !(bearer && await isAdmin(req))) return res.status(401).json({ error: 'Unauthorized' });

      const db = getDb();
      if (!db || !db.query) return res.status(503).json({ error: 'DB not available' });
      await ensureTables(db);
      const result = await db.query('SELECT mime, size, bytes FROM messenger_media WHERE sha256 = $1', [sha256]);
      const row = result && result.rows && result.rows[0];
      if (!row || !row.bytes) return res.status(404).json({ error: 'not found' });
      const raw = Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes);
      res.set('Content-Type', row.mime);
      res.set('Content-Length', String(raw.length));
      res.set('Cache-Control', 'private, max-age=604800');
      res.end(raw);
    } catch (err) {
      console.error('[MessengerIntake] media read error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/messages', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const db = getDb();
      if (!db || !db.query) return res.status(503).json({ error: 'DB not available' });
      await ensureTables(db);

      const { channel, chatroom, chat_id: chatId, externalMessageId, startDate, endDate, limit, offset } = req.query;
      const conditions = [];
      const params = [];
      if (channel !== undefined) {
        if (!CHANNELS.includes(channel)) return res.status(400).json({ error: 'unknown channel' });
        params.push(channel); conditions.push(`channel = $${params.length}`);
      }
      if (chatroom) { params.push(String(chatroom)); conditions.push(`chatroom = $${params.length}`); }
      if (chatId) { params.push(String(chatId)); conditions.push(`chat_id = $${params.length}`); }
      if (externalMessageId !== undefined) {
        if (!channel || typeof externalMessageId !== 'string' || !externalMessageId || externalMessageId.length > 200) return res.status(400).json({ error: 'exact lookup requires channel and externalMessageId' });
        params.push(externalMessageId); conditions.push(`external_message_id = $${params.length}`);
      }
      for (const [value, op] of [[startDate, '>='], [endDate, '<=']]) {
        if (value === undefined) continue;
        if (Number.isNaN(Date.parse(String(value)))) return res.status(400).json({ error: 'bad date' });
        params.push(new Date(String(value)).toISOString()); conditions.push(`created_at ${op} $${params.length}`);
      }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const queryLimit = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 1000);
      const queryOffset = Math.max(parseInt(offset, 10) || 0, 0);

      const cursor = await readCursor({ db, table: 'messenger_messages',
        columns: 'id, channel, external_message_id, chat_id, chatroom, sender, direction, message, message_type, attachment_name, media_sha256, collector AS source, created_at, timestamp_approximate, subject, meta',
        conditions, params, query: req.query });
      if (cursor) return res.json(cursor);
      const count = await db.query(`SELECT COUNT(*) AS total FROM messenger_messages ${where}`, params);
      const data = await db.query(
        `SELECT id, channel, external_message_id, chat_id, chatroom, sender, direction, message, message_type,
                attachment_name, media_sha256, collector AS source, created_at, timestamp_approximate, subject, meta
         FROM messenger_messages ${where}
         ORDER BY created_at DESC, id DESC
         LIMIT ${queryLimit} OFFSET ${queryOffset}`,
        params
      );
      res.json({ ok: true, total: parseInt((count.rows[0] || {}).total, 10) || 0, limit: queryLimit, offset: queryOffset, messages: data.rows });
    } catch (err) {
      if (err.status === 400) return res.status(400).json({ error: err.message });
      if (err.code === 'SOURCE_ID_UNSUPPORTED') return res.status(503).json({ error: err.message, code: err.code });
      console.error('[MessengerIntake] messages error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // 시험 방 글 지우기 — 관리자만. 방 이름이 'TEST-' 로 시작하는 글만 지운다(조건이 코드에 박혀 있어 실제 방은 지울 수 없다).
  router.delete('/test-rows', async (req, res) => {
    try {
      if (!(await isAdmin(req))) return res.status(401).json({ error: 'Unauthorized' });
      const db = getDb();
      if (!db || !db.query) return res.status(503).json({ error: 'DB not available' });
      await ensureTables(db);
      const result = await db.query("DELETE FROM messenger_messages WHERE chatroom LIKE 'TEST-%'");
      res.json({ ok: true, deleted: result.rowCount || 0 });
    } catch (err) {
      console.error('[MessengerIntake] test-rows delete error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/rooms', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const db = getDb();
      if (!db || !db.query) return res.status(503).json({ error: 'DB not available' });
      await ensureTables(db);
      const result = await db.query(`
        SELECT channel, chatroom, COUNT(*) AS message_count, COUNT(DISTINCT sender) AS sender_count,
               MIN(created_at) AS first_message, MAX(created_at) AS last_message, MAX(imported_at) AS last_imported, MAX(id)::text AS latest_intake_id, COUNT(*) FILTER (WHERE created_at >= (date_trunc('day', NOW() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul')) AS today_count
        FROM messenger_messages
        GROUP BY channel, chatroom
        ORDER BY MAX(created_at) DESC
      `);
      res.json({ ok: true, intakeCursorVersion: 1, count: result.rows.length, rooms: result.rows });
    } catch (err) {
      console.error('[MessengerIntake] rooms error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return router;
}

module.exports = createMessengerIntakeRouter;
module.exports.normalize = normalize;
module.exports.maskSender = maskSender;
module.exports.CHANNELS = CHANNELS;
module.exports.normalizeMeta = normalizeMeta;
