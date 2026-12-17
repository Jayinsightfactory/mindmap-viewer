'use strict';
const { readCursor, ARCHIVE_ID, archiveReadSource } = require('../lib/intake-read-cursor');
/**
 * kakao-decrypt.js — 카카오톡 채팅 복호화 + 메시지 분석
 *
 * KakaoTalk PC 버전 채팅 DB 복호화 연구 및 메시지 추출/분석
 *
 * 연구 배경:
 *   - KakaoTalk PC: %LOCALAPPDATA%/Kakao/KakaoTalk/users/{user_hash}/chat_logs.db
 *   - chat_logs 테이블: id, chat_id, user_id, message(encrypted), type, created_at
 *   - 암호화: AES-256-ECB (PBKDF2 키 파생) 또는 XOR (구버전)
 *   - chat_id → chat_room / open_chat 테이블로 채팅방 이름 매핑
 *
 * 엔드포인트:
 *   POST /api/kakao/decrypt    — 암호화된 메시지 배치 복호화
 *   POST /api/kakao/import     — 복호화된 메시지 DB 저장
 *   POST /api/kakao/bot-state  — 운영 PC 봇 처리 상태 요약 저장(본문 없음, import 토큰)
 *   GET  /api/kakao/messages   — 메시지 조회 (필터: chatroom, userId, dateRange, keyword)
 *   GET  /api/kakao/nenova-import-schedule-feed — 수입 도착 공지방 3개 고정 읽기(토큰 필요)
 *   GET  /api/kakao/chatrooms  — 채팅방 목록 + 메시지 수
 *   GET  /api/kakao/stats      — 통계 (총 메시지, 사용자별, 채팅방별, 일별 추이)
 *   POST /api/kakao/analyze    — 주문 패턴 분석 (주문 키워드 감지)
 *   GET  /api/kakao/research   — 복호화 연구 현황
 */
const express = require('express');
const crypto = require('crypto');

async function readNenovaFeedRevision(db, roomId, room, from, to) {
  const result = await db.query(
    `SELECT COUNT(*)::text AS message_count, MAX(imported_at)::text AS last_imported_at
     FROM kakao_messages
     WHERE chat_id = $1 AND chatroom = $2 AND source = $3
       AND created_at >= $4 AND created_at < $5`,
    [roomId, room, 'nenovakakao', from, to]
  );
  const row = result?.rows?.[0];
  if (!row || !/^\d+$/.test(row.message_count)) throw Error('Invalid feed revision');
  return crypto.createHash('sha256')
    .update(JSON.stringify([roomId, from, to, row.message_count, row.last_imported_at]))
    .digest('hex');
}
const KAKAO_IMPORT_TOKEN_SHA256 = process.env.KAKAO_IMPORT_TOKEN_SHA256 || '996dbe719828cdc0d926df282b256d5d8e7d7734a489384907493532a1e93b17';
const IMPORT_SCHEDULE_ROOMS = ['스케줄방', '빌번호방', '네노바&선율방'];
const DEFAULT_SCHEDULE_ROOM_CACHE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_SCHEDULE_ROOM_CACHE_MAX_ENTRIES = 128;
const SCHEDULE_ROOM_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;
const DEFAULT_SCHEDULE_FEED_CACHE_TTL_MS = 20 * 1000;
const DEFAULT_SCHEDULE_FEED_CACHE_MAX_ENTRIES = 64;

function readBoundedCache(cache, key, nowMs) {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (nowMs >= entry.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

function writeBoundedCache(cache, key, value, ttlMs, maxEntries, nowMs) {
  if (!(ttlMs > 0) || !(maxEntries > 0)) return;
  if (cache.has(key)) cache.delete(key);
  if (cache.size >= maxEntries) {
    for (const [k, entry] of cache) {
      if (nowMs >= entry.expiresAt) cache.delete(k);
    }
  }
  while (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: nowMs + ttlMs });
}

function createKakaoDecryptRouter({
  getDb,
  importTokenSha256 = KAKAO_IMPORT_TOKEN_SHA256,
  salesReadTokenSha256 = process.env.NENOVA_SALES_READ_TOKEN_SHA256 || '',
  salesRoomId = process.env.NENOVA_SALES_ROOM_ID || '',
  authenticateAdmin = null,
  scheduleRoomCacheTtlMs = DEFAULT_SCHEDULE_ROOM_CACHE_TTL_MS,
  scheduleRoomCacheMaxEntries = DEFAULT_SCHEDULE_ROOM_CACHE_MAX_ENTRIES,
  scheduleFeedCacheTtlMs = DEFAULT_SCHEDULE_FEED_CACHE_TTL_MS,
  scheduleFeedCacheMaxEntries = DEFAULT_SCHEDULE_FEED_CACHE_MAX_ENTRIES,
  now = Date.now,
}) {
  const router = express.Router();
  const _ensuredDbs = new WeakSet();
  const _ensuredReportDbs = new WeakSet();
  const scheduleRoomCache = new Map();
  const scheduleRoomInFlight = new Map();
  const scheduleFeedCache = new Map();
  const scheduleFeedInFlight = new Map();

  function clearImportScheduleFeedCache() {
    scheduleRoomCache.clear();
    scheduleFeedCache.clear();
  }
  router.clearImportScheduleFeedCache = clearImportScheduleFeedCache;

  function invalidateScheduleRoomOnImport(room, incomingChatId) {
    if (!IMPORT_SCHEDULE_ROOMS.includes(room)) return;
    const prefix = `${room}|`;
    for (const key of scheduleFeedCache.keys()) {
      if (key.startsWith(prefix)) scheduleFeedCache.delete(key);
    }
    const roomKey = `${room}|nenovakakao`;
    const cachedRoom = scheduleRoomCache.get(roomKey);
    if (cachedRoom && (!incomingChatId || cachedRoom.value !== incomingChatId)) {
      scheduleRoomCache.delete(roomKey);
    }
  }

  function matchesSha256(provided, expectedHex) {
    if (!provided || !/^[a-f0-9]{64}$/i.test(String(expectedHex || ''))) return false;
    const providedHash = crypto.createHash('sha256').update(provided).digest('hex');
    const expectedBytes = Buffer.from(expectedHex, 'hex');
    const providedBytes = Buffer.from(providedHash, 'hex');
    return expectedBytes.length === providedBytes.length && crypto.timingSafeEqual(expectedBytes, providedBytes);
  }

  function requireImportToken(req, res, next) {
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const provided = bearer || String(req.headers['x-kakao-import-token'] || '');
    if (!matchesSha256(provided, importTokenSha256)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
  }

  async function _defaultAuthenticateAdmin(rawToken) {
    if (!rawToken) return { ok: false, status: 401 };
    try {
      const env = require('../config/environment');
      if (env.isMasterToken(rawToken) || env.isAdminToken(rawToken)) {
        return { ok: true, status: 200 };
      }
      const auth = require('../src/auth');
      const user = auth.verifyToken(rawToken) || (auth.verifyTokenAsync ? await auth.verifyTokenAsync(rawToken) : null);
      if (!user) return { ok: false, status: 401 };
      if (!env.isAdmin(user.email)) return { ok: false, status: 403 };
      return { ok: true, status: 200 };
    } catch {
      return { ok: false, status: 401 };
    }
  }

  async function requireWorkerOrAdminToken(req, res, next) {
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const provided = bearer
      || String(req.headers['x-kakao-import-token'] || '').trim()
      || String(req.headers['x-orbit-token'] || '').trim()
      || String(req.headers['x-api-key'] || '').trim();
    if (!provided) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (matchesSha256(provided, importTokenSha256)) {
      return next();
    }
    const checkFn = typeof authenticateAdmin === 'function' ? authenticateAdmin : _defaultAuthenticateAdmin;
    const authRes = await checkFn(provided, req);
    if (authRes && authRes.ok) {
      return next();
    }
    const code = authRes && authRes.status === 403 ? 403 : 401;
    return res.status(code).json({ error: code === 403 ? 'Forbidden' : 'Unauthorized' });
  }

  // ── 테이블 초기화 ──
  async function _ensureTables(db) {
    if (!db || typeof db.query !== 'function') return;
    if (_ensuredDbs.has(db)) return;
    await db.query(`
      CREATE TABLE IF NOT EXISTS kakao_messages (
        id SERIAL PRIMARY KEY,
        external_message_id TEXT,
        timestamp_approximate BOOLEAN DEFAULT FALSE,
        chat_id TEXT,
        chatroom TEXT,
        user_id TEXT,
        sender TEXT,
        message TEXT,
        message_type TEXT DEFAULT 'text',
        decryption_method TEXT,
        original_encrypted TEXT,
        source TEXT DEFAULT 'import',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        imported_at TIMESTAMPTZ DEFAULT NOW(),
        order_parsed JSONB DEFAULT NULL,
        order_parsed_at TIMESTAMPTZ DEFAULT NULL,
        order_parser_version SMALLINT DEFAULT NULL
      )
    `);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS external_message_id TEXT`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS chat_id TEXT`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS chatroom TEXT`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS user_id TEXT`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS sender TEXT`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS message TEXT`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS message_type TEXT DEFAULT 'text'`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS decryption_method TEXT`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS original_encrypted TEXT`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'import'`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS timestamp_approximate BOOLEAN DEFAULT FALSE`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS imported_at TIMESTAMPTZ DEFAULT NOW()`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS order_parsed JSONB DEFAULT NULL`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS order_parsed_at TIMESTAMPTZ DEFAULT NULL`);
    await db.query(`ALTER TABLE kakao_messages ADD COLUMN IF NOT EXISTS order_parser_version SMALLINT DEFAULT NULL`);
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_kakao_messages_external_message_id
      ON kakao_messages(external_message_id)
      WHERE external_message_id IS NOT NULL
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS kakao_decrypt_log (
        id SERIAL PRIMARY KEY,
        batch_id TEXT,
        total_count INT DEFAULT 0,
        success_count INT DEFAULT 0,
        fail_count INT DEFAULT 0,
        method TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_kakao_messages_chatroom ON kakao_messages(chatroom)
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_kakao_messages_user_id ON kakao_messages(user_id)
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_kakao_messages_created_at ON kakao_messages(created_at)
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_kakao_messages_chatroom_created_at ON kakao_messages(chatroom, created_at DESC)
    `);
    _ensuredDbs.add(db);
  }

  async function _ensureReportTable(db) {
    if (!db || typeof db.query !== 'function') return;
    if (_ensuredReportDbs.has(db)) return;
    await db.query(`CREATE TABLE IF NOT EXISTS orbit_ops_report (
      id BIGSERIAL PRIMARY KEY, ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      kind TEXT NOT NULL DEFAULT 'ops', source TEXT DEFAULT 'cli-agent', report JSONB NOT NULL )`);
    try {
      await db.query(`ALTER TABLE orbit_ops_report ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-NENOVA-2026'`);
    } catch {}
    _ensuredReportDbs.add(db);
  }

  // ═══════════════════════════════════════════════════════════════
  // 복호화 함수들
  // ═══════════════════════════════════════════════════════════════

  /**
   * Method 1: AES-256-ECB (PC KakaoTalk 최신 버전)
   * PBKDF2로 userId 기반 키 파생 → AES-256-ECB 복호화
   */
  function decryptAES(encryptedBase64, userId) {
    try {
      const key = crypto.pbkdf2Sync(String(userId), 'salt', 2, 32, 'sha256');
      const encryptedBuffer = Buffer.from(encryptedBase64, 'base64');
      const decipher = crypto.createDecipheriv('aes-256-ecb', key, null);
      decipher.setAutoPadding(true);
      let decrypted = decipher.update(encryptedBuffer);
      decrypted = Buffer.concat([decrypted, decipher.final()]);
      return { success: true, text: decrypted.toString('utf8'), method: 'aes-256-ecb' };
    } catch (err) {
      return { success: false, error: err.message, method: 'aes-256-ecb' };
    }
  }

  /**
   * Method 2: XOR 기반 (구버전 KakaoTalk)
   * userId 바이트를 반복 XOR
   */
  function decryptXOR(encryptedBase64, userId) {
    try {
      const encryptedBytes = Buffer.from(encryptedBase64, 'base64');
      const keyBytes = Buffer.from(String(userId));
      const decryptedBytes = Buffer.from(
        encryptedBytes.map((b, i) => b ^ keyBytes[i % keyBytes.length])
      );
      const text = decryptedBytes.toString('utf8');
      // 유효한 UTF-8 텍스트인지 간단 검증
      if (/[\x00-\x08\x0E-\x1F]/.test(text.substring(0, 50))) {
        return { success: false, error: 'Invalid UTF-8 output (likely wrong method)', method: 'xor' };
      }
      return { success: true, text, method: 'xor' };
    } catch (err) {
      return { success: false, error: err.message, method: 'xor' };
    }
  }

  /**
   * 자동 복호화 — AES 먼저 시도, 실패 시 XOR 시도
   */
  function autoDecrypt(encryptedBase64, userId) {
    const aesResult = decryptAES(encryptedBase64, userId);
    if (aesResult.success) return aesResult;
    const xorResult = decryptXOR(encryptedBase64, userId);
    if (xorResult.success) return xorResult;
    return { success: false, error: 'Both AES and XOR failed', method: 'none', details: { aes: aesResult.error, xor: xorResult.error } };
  }

  // ═══════════════════════════════════════════════════════════════
  // POST /api/kakao/decrypt — 암호화된 메시지 배치 복호화
  // ═══════════════════════════════════════════════════════════════
  router.post('/decrypt', async (req, res) => {
    try {
      const { messages, userId, method } = req.body;
      if (!messages || !Array.isArray(messages)) {
        return res.status(400).json({ error: 'messages array required' });
      }
      if (!userId) {
        return res.status(400).json({ error: 'userId required for key derivation' });
      }

      const batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const results = [];
      let successCount = 0;
      let failCount = 0;

      for (const msg of messages) {
        const encrypted = typeof msg === 'string' ? msg : msg.encrypted || msg.message;
        if (!encrypted) {
          results.push({ success: false, error: 'empty message', index: results.length });
          failCount++;
          continue;
        }

        let result;
        if (method === 'aes') {
          result = decryptAES(encrypted, userId);
        } else if (method === 'xor') {
          result = decryptXOR(encrypted, userId);
        } else {
          result = autoDecrypt(encrypted, userId);
        }

        result.index = results.length;
        result.originalLength = encrypted.length;
        if (typeof msg === 'object') {
          result.chat_id = msg.chat_id;
          result.sender = msg.sender;
          result.created_at = msg.created_at;
        }
        results.push(result);

        if (result.success) successCount++;
        else failCount++;
      }

      // 복호화 로그 기록
      const db = getDb();
      if (db?.query) {
        try {
          await _ensureTables(db);
          await db.query(
            `INSERT INTO kakao_decrypt_log (batch_id, total_count, success_count, fail_count, method)
             VALUES ($1, $2, $3, $4, $5)`,
            [batchId, messages.length, successCount, failCount, method || 'auto']
          );
        } catch (logErr) {
          console.error('[KakaoDecrypt] log write error:', logErr.message);
        }
      }

      res.json({
        ok: true,
        batchId,
        total: messages.length,
        success: successCount,
        failed: failCount,
        results,
      });
    } catch (err) {
      console.error('[KakaoDecrypt] decrypt error:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // ═══════════════════════════════════════════════════════════════
  // POST /api/kakao/import — 복호화된 메시지 DB 저장
  // ═══════════════════════════════════════════════════════════════
  router.post('/import', requireImportToken, async (req, res) => {
    try {
      const db = getDb();
      if (!db?.query) return res.status(503).json({ error: 'DB not available' });
      await _ensureTables(db);

      const { messages, chatroom, source } = req.body;
      if (!messages || !Array.isArray(messages)) {
        return res.status(400).json({ error: 'messages array required' });
      }

      let imported = 0;
      let skipped = 0;
      const receipts = [];

      for (const [index, msg] of messages.entries()) {
        if (!msg || typeof msg !== 'object') { skipped++; receipts.push({ index, status: 'rejected', reason: 'not-object' }); continue; }
        try {
          const text = msg.message || msg.text || msg.decrypted;
          const externalMessageId = String(msg.external_message_id || msg.id || '').trim();
          if (!text || !externalMessageId) { skipped++; receipts.push({ index, status: 'rejected', reason: 'incomplete' }); continue; }

          const resolvedChatId = msg.chat_id || null;
          const resolvedChatroom = msg.chatroom || chatroom || 'unknown';
          const resolvedSource = source || 'import';
          const result = await db.query(
            `INSERT INTO kakao_messages (external_message_id, chat_id, chatroom, user_id, sender, message, message_type, decryption_method, original_encrypted, source, created_at, timestamp_approximate)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             ON CONFLICT (external_message_id) WHERE external_message_id IS NOT NULL DO NOTHING
             RETURNING external_message_id`,
            [
              externalMessageId,
              resolvedChatId,
              resolvedChatroom,
              msg.user_id || null,
              msg.sender || null,
              text,
              msg.type || 'text',
              msg.decryption_method || null,
              msg.original_encrypted || null,
              resolvedSource,
              msg.created_at || new Date().toISOString(),
              Boolean(msg.timestamp_approximate),
            ]
          );
          if (result.rowCount > 0) {
            imported++;
            if (resolvedSource === 'nenovakakao') {
              invalidateScheduleRoomOnImport(resolvedChatroom, resolvedChatId);
            }
          }
          else skipped++;
          receipts.push({ index, status: 'stored' });
        } catch (insertErr) {
          console.error('[KakaoDecrypt] import row error:', insertErr.code || 'database-error');
          skipped++;
          receipts.push({ index, status: 'retry', reason: 'db-error' });
        }
      }

      const failed = receipts.some(item => item.status !== 'stored');
      res.status(failed ? (receipts.some(item => item.status === 'retry') ? 503 : 422) : 200)
        .json({ ok: !failed, receiptVersion: 1, receipts, imported, skipped, total: messages.length });
    } catch (err) {
      console.error('[KakaoDecrypt] import error:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // ═══════════════════════════════════════════════════════════════
  // POST /api/kakao/bot-state — 운영 PC 봇 처리 상태 요약 저장
  // ═══════════════════════════════════════════════════════════════
  router.post('/bot-state', requireImportToken, async (req, res) => {
    try {
      const db = getDb();
      if (!db?.query) return res.status(503).json({ error: 'DB not available' });

      const { state, machine } = req.body || {};
      if (!state || typeof state !== 'object' || Array.isArray(state)) {
        return res.status(400).json({ error: 'state object required' });
      }

      const serialized = JSON.stringify(state);
      if (serialized.length > 512 * 1024) {
        return res.status(413).json({ error: 'state too large' });
      }

      const safeMachine = (typeof machine === 'string'
        ? machine.trim().replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64)
        : '') || 'unknown';

      const workspaceId = 'WS-NENOVA-2026';
      const kind = 'kakao-bot-state';

      await _ensureReportTable(db);
      await db.query(
        `INSERT INTO orbit_ops_report (workspace_id, kind, source, report) VALUES ($1,$2,$3,$4)`,
        [workspaceId, kind, `nenovakakao:${safeMachine}`, serialized]
      );
      try {
        await db.query(
          `DELETE FROM orbit_ops_report WHERE workspace_id=$1 AND kind=$2 AND ts < NOW() - INTERVAL '7 days'`,
          [workspaceId, kind]
        );
      } catch {}

      res.json({ ok: true, kind });
    } catch (err) {
      console.error('[KakaoDecrypt] bot-state error:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // ── Nenova 영업방 전용 읽기 피드 (수신은 ERP 등록 승인이 아님) ──
  router.get('/nenova-sales-feed', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const providedToken = bearer || String(req.headers['x-nenova-sales-read-token'] || '');
    const configuredHash = String(salesReadTokenSha256 || '');
    const configuredRoomId = String(salesRoomId || '');

    if (!configuredRoomId || !/^[a-f0-9]{64}$/i.test(configuredHash)) {
      return res.status(503).json({ error: 'Nenova sales feed is not configured' });
    }

    const providedHash = crypto.createHash('sha256').update(providedToken).digest('hex');
    const expectedBytes = Buffer.from(configuredHash, 'hex');
    const providedBytes = Buffer.from(providedHash, 'hex');
    if (!providedToken || expectedBytes.length !== providedBytes.length || !crypto.timingSafeEqual(expectedBytes, providedBytes)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { from, to, afterId, afterKey, limit, chat_id: requestedChatId, chatroom: requestedChatroom, source: requestedSource } = req.query;
    const isIsoWithOffset = value => typeof value === 'string'
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
      && !Number.isNaN(Date.parse(value));
    const parseBoundedInteger = (value, fallback, min, max) => {
      if (value === undefined) return fallback;
      if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
    };
    const isValidExternalKey = value => typeof value === 'string'
      && value.length > 0
      && value.length <= 512
      && !/[\u0000-\u001f\u007f-\u009f]/.test(value);

    if (
      (requestedChatId !== undefined && requestedChatId !== configuredRoomId)
      || (requestedChatroom !== undefined && requestedChatroom !== '영업방')
      || (requestedSource !== undefined && requestedSource !== 'nenovakakao')
    ) {
      return res.status(400).json({ error: 'Room selection is fixed' });
    }

    if (!isIsoWithOffset(from) || !isIsoWithOffset(to)) {
      return res.status(400).json({ error: 'from and to must be ISO timestamps with timezone offsets' });
    }

    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);
    if (toMs <= fromMs || toMs - fromMs > 7 * 24 * 60 * 60 * 1000) {
      return res.status(400).json({ error: 'Requested period must be greater than zero and at most 7 days' });
    }

    const parsedAfterId = parseBoundedInteger(afterId, 0, 0, Number.MAX_SAFE_INTEGER);
    const parsedLimit = parseBoundedInteger(limit, 100, 1, 200);
    const parsedAfterKey = afterKey === undefined || afterKey === ''
      ? ''
      : (isValidExternalKey(afterKey) ? afterKey : null);
    if (
      parsedAfterId === null
      || parsedAfterId !== 0
      || parsedAfterKey === null
      || parsedLimit === null
      || (parsedAfterKey !== '' && afterId !== undefined)
    ) {
      return res.status(400).json({ error: 'Invalid pagination parameters' });
    }

    const db = getDb();
    if (!db?.query) return res.status(503).json({ error: 'Service unavailable' });

    try {
      if (req.query.revision !== undefined) {
        if (req.query.revision !== '1' || afterKey !== undefined || afterId !== undefined || limit !== undefined) {
          return res.status(400).json({ error: 'Invalid revision parameters' });
        }
        const revision = await readNenovaFeedRevision(db, configuredRoomId, '영업방', from, to);
        return res.json({ ok: true, revision });
      }
      const result = await db.query(
        `SELECT id, external_message_id, chat_id, chatroom, sender, message, message_type, source,
                created_at, imported_at, timestamp_approximate
         FROM kakao_messages
         WHERE chat_id = $1
           AND chatroom = $2
           AND source = $3
           AND created_at >= $4
           AND created_at < $5
           AND ($6::text = '' OR external_message_id COLLATE "C" > $6::text COLLATE "C")
         ORDER BY external_message_id COLLATE "C" ASC
         LIMIT $7`,
        [configuredRoomId, '영업방', 'nenovakakao', from, to, parsedAfterKey, parsedLimit + 1]
      );
      if (!result || !Array.isArray(result.rows)) throw new Error('Invalid sales feed query result');
      const rows = result.rows;
      if (rows.some(row => !isValidExternalKey(row.external_message_id))) {
        return res.status(500).json({ error: 'Sales feed contains an invalid external message key' });
      }
      const messages = rows.slice(0, parsedLimit).map(row => ({
        id: row.id,
        external_message_id: row.external_message_id,
        chat_id: row.chat_id,
        chatroom: row.chatroom,
        sender: row.sender,
        message: row.message,
        message_type: row.message_type,
        source: row.source,
        created_at: row.created_at,
        imported_at: row.imported_at,
        timestamp_approximate: row.timestamp_approximate,
      }));

      res.json({
        ok: true,
        messages,
        hasMore: rows.length > parsedLimit,
        nextAfterKey: messages.length > 0 ? messages[messages.length - 1].external_message_id : null,
        nextAfterId: null,
      });
    } catch {
      console.error('[NenovaSalesFeed] read failed');
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ── Nenova 현장 추가취소방 전용 읽기 피드 (수신은 ERP 등록 승인이 아님) ──
  router.get('/nenova-delivery-feed', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const providedToken = bearer || String(req.headers['x-nenova-sales-read-token'] || '');
    const configuredHash = String(salesReadTokenSha256 || '');

    if (!/^[a-f0-9]{64}$/i.test(configuredHash)) {
      return res.status(503).json({ error: 'Nenova delivery feed is not configured' });
    }

    const providedHash = crypto.createHash('sha256').update(providedToken).digest('hex');
    const expectedBytes = Buffer.from(configuredHash, 'hex');
    const providedBytes = Buffer.from(providedHash, 'hex');
    if (!providedToken || expectedBytes.length !== providedBytes.length || !crypto.timingSafeEqual(expectedBytes, providedBytes)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { from, to, afterId, afterKey, limit, chat_id: requestedChatId, chatroom: requestedChatroom, source: requestedSource } = req.query;
    const isIsoWithOffset = value => typeof value === 'string'
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
      && !Number.isNaN(Date.parse(value));
    const parseBoundedInteger = (value, fallback, min, max) => {
      if (value === undefined) return fallback;
      if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
    };
    const isValidExternalKey = value => typeof value === 'string'
      && value.length > 0
      && value.length <= 512
      && !/[\u0000-\u001f\u007f-\u009f]/.test(value);

    if (
      requestedChatId !== undefined
      || (requestedChatroom !== undefined && requestedChatroom !== '현장 추가취소방')
      || (requestedSource !== undefined && requestedSource !== 'nenovakakao')
    ) {
      return res.status(400).json({ error: 'Room selection is fixed' });
    }

    if (!isIsoWithOffset(from) || !isIsoWithOffset(to)) {
      return res.status(400).json({ error: 'from and to must be ISO timestamps with timezone offsets' });
    }

    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);
    if (toMs <= fromMs || toMs - fromMs > 7 * 24 * 60 * 60 * 1000) {
      return res.status(400).json({ error: 'Requested period must be greater than zero and at most 7 days' });
    }

    const parsedAfterId = parseBoundedInteger(afterId, 0, 0, Number.MAX_SAFE_INTEGER);
    const parsedLimit = parseBoundedInteger(limit, 100, 1, 200);
    const parsedAfterKey = afterKey === undefined || afterKey === ''
      ? ''
      : (isValidExternalKey(afterKey) ? afterKey : null);
    if (
      parsedAfterId === null
      || parsedAfterId !== 0
      || parsedAfterKey === null
      || parsedLimit === null
      || (parsedAfterKey !== '' && afterId !== undefined)
    ) {
      return res.status(400).json({ error: 'Invalid pagination parameters' });
    }

    const db = getDb();
    if (!db?.query) return res.status(503).json({ error: 'Service unavailable' });

    try {
      // Fixed room discovery is read-only and fails closed on identity conflicts.
      const rooms = await db.query(
        'SELECT DISTINCT chat_id FROM kakao_messages WHERE chatroom = $1 AND source = $2 LIMIT 2',
        ['현장 추가취소방', 'nenovakakao']
      );
      if (!rooms || !Array.isArray(rooms.rows)) throw new Error('Invalid delivery room query result');
      if (rooms.rows.length !== 1 || typeof rooms.rows[0].chat_id !== 'string' || !rooms.rows[0].chat_id.trim()) {
        return res.status(503).json({ error: 'Nenova delivery room is unavailable or ambiguous' });
      }
      const configuredRoomId = rooms.rows[0].chat_id;
      if (req.query.revision !== undefined) {
        if (req.query.revision !== '1' || afterKey !== undefined || afterId !== undefined || limit !== undefined) {
          return res.status(400).json({ error: 'Invalid revision parameters' });
        }
        const revision = await readNenovaFeedRevision(db, configuredRoomId, '현장 추가취소방', from, to);
        return res.json({ ok: true, revision });
      }
      const result = await db.query(
        `SELECT id, external_message_id, chat_id, chatroom, sender, message, message_type, source,
                created_at, imported_at, timestamp_approximate
         FROM kakao_messages
         WHERE chat_id = $1
           AND chatroom = $2
           AND source = $3
           AND created_at >= $4
           AND created_at < $5
           AND ($6::text = '' OR external_message_id COLLATE "C" > $6::text COLLATE "C")
         ORDER BY external_message_id COLLATE "C" ASC
         LIMIT $7`,
        [configuredRoomId, '현장 추가취소방', 'nenovakakao', from, to, parsedAfterKey, parsedLimit + 1]
      );
      if (!result || !Array.isArray(result.rows)) throw new Error('Invalid delivery feed query result');
      const rows = result.rows;
      if (rows.some(row => !isValidExternalKey(row.external_message_id))) {
        return res.status(500).json({ error: 'Delivery feed contains an invalid external message key' });
      }
      const messages = rows.slice(0, parsedLimit).map(row => ({
        id: row.id,
        external_message_id: row.external_message_id,
        chat_id: row.chat_id,
        chatroom: row.chatroom,
        sender: row.sender,
        message: row.message,
        message_type: row.message_type,
        source: row.source,
        created_at: row.created_at,
        imported_at: row.imported_at,
        timestamp_approximate: row.timestamp_approximate,
      }));

      res.json({
        ok: true,
        messages,
        hasMore: rows.length > parsedLimit,
        nextAfterKey: messages.length > 0 ? messages[messages.length - 1].external_message_id : null,
        nextAfterId: null,
      });
    } catch {
      console.error('[NenovaDeliveryFeed] read failed');
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ── Nenova 수입 도착 공지방 3개 고정 읽기 피드 (수신은 ERP 등록 승인이 아님) ──
  async function resolveImportScheduleRoomId(db, room, fromMs) {
    const roomCacheKey = `${room}|nenovakakao`;
    const cachedRoomId = readBoundedCache(scheduleRoomCache, roomCacheKey, now());
    if (cachedRoomId !== undefined) return cachedRoomId;

    let pendingRoom = scheduleRoomInFlight.get(roomCacheKey);
    if (!pendingRoom) {
      const lookbackIso = new Date(fromMs - SCHEDULE_ROOM_LOOKBACK_MS).toISOString();
      pendingRoom = (async () => {
        const rooms = await db.query(
          'SELECT DISTINCT chat_id FROM kakao_messages WHERE chatroom = $1 AND source = $2 AND created_at >= $3::timestamptz LIMIT 2',
          [room, 'nenovakakao', lookbackIso]
        );
        if (!rooms || !Array.isArray(rooms.rows)) throw new Error('Invalid import schedule room query result');
        if (rooms.rows.length !== 1 || typeof rooms.rows[0].chat_id !== 'string' || !rooms.rows[0].chat_id.trim()) {
          return null;
        }
        const resolvedId = rooms.rows[0].chat_id;
        writeBoundedCache(
          scheduleRoomCache,
          roomCacheKey,
          resolvedId,
          scheduleRoomCacheTtlMs,
          scheduleRoomCacheMaxEntries,
          now()
        );
        return resolvedId;
      })();
      scheduleRoomInFlight.set(roomCacheKey, pendingRoom);
      pendingRoom.finally(() => {
        if (scheduleRoomInFlight.get(roomCacheKey) === pendingRoom) {
          scheduleRoomInFlight.delete(roomCacheKey);
        }
      }).catch(() => {});
    }
    return pendingRoom;
  }

  router.get('/nenova-import-schedule-feed', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const providedToken = bearer || String(req.headers['x-nenova-sales-read-token'] || '');
    const configuredHash = String(salesReadTokenSha256 || '');

    if (!/^[a-f0-9]{64}$/i.test(configuredHash)) {
      return res.status(503).json({ error: 'Nenova import schedule feed is not configured' });
    }

    const providedHash = crypto.createHash('sha256').update(providedToken).digest('hex');
    const expectedBytes = Buffer.from(configuredHash, 'hex');
    const providedBytes = Buffer.from(providedHash, 'hex');
    if (!providedToken || expectedBytes.length !== providedBytes.length || !crypto.timingSafeEqual(expectedBytes, providedBytes)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { from, to, afterId, afterKey, limit, chat_id: requestedChatId, chatroom: requestedChatroom, source: requestedSource, room: requestedRoom } = req.query;
    const isIsoWithOffset = value => typeof value === 'string'
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
      && !Number.isNaN(Date.parse(value));
    const parseBoundedInteger = (value, fallback, min, max) => {
      if (value === undefined) return fallback;
      if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
    };
    const isValidExternalKey = value => typeof value === 'string'
      && value.length > 0
      && value.length <= 512
      && !/[\u0000-\u001f\u007f-\u009f]/.test(value);

    if (
      requestedChatId !== undefined
      || requestedChatroom !== undefined
      || (requestedSource !== undefined && requestedSource !== 'nenovakakao')
    ) {
      return res.status(400).json({ error: 'Room selection is fixed' });
    }
    if (typeof requestedRoom !== 'string' || !IMPORT_SCHEDULE_ROOMS.includes(requestedRoom)) {
      return res.status(400).json({ error: 'room must be one of the fixed import schedule rooms' });
    }

    if (!isIsoWithOffset(from) || !isIsoWithOffset(to)) {
      return res.status(400).json({ error: 'from and to must be ISO timestamps with timezone offsets' });
    }

    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);
    if (toMs <= fromMs || toMs - fromMs > 7 * 24 * 60 * 60 * 1000) {
      return res.status(400).json({ error: 'Requested period must be greater than zero and at most 7 days' });
    }

    const parsedAfterId = parseBoundedInteger(afterId, 0, 0, Number.MAX_SAFE_INTEGER);
    const parsedLimit = parseBoundedInteger(limit, 100, 1, 200);
    const parsedAfterKey = afterKey === undefined || afterKey === ''
      ? ''
      : (isValidExternalKey(afterKey) ? afterKey : null);
    if (
      parsedAfterId === null
      || parsedAfterId !== 0
      || parsedAfterKey === null
      || parsedLimit === null
      || (parsedAfterKey !== '' && afterId !== undefined)
    ) {
      return res.status(400).json({ error: 'Invalid pagination parameters' });
    }

    const db = getDb();
    if (!db?.query) return res.status(503).json({ error: 'Service unavailable' });

    const feedCacheKey = `${requestedRoom}|nenovakakao|${from}|${to}|${parsedAfterKey}|${parsedLimit}`;
    const cachedResponse = readBoundedCache(scheduleFeedCache, feedCacheKey, now());
    if (cachedResponse !== undefined) {
      return res.json(cachedResponse);
    }

    try {
      let inFlight = scheduleFeedInFlight.get(feedCacheKey);
      if (!inFlight) {
        inFlight = (async () => {
          // Fixed room discovery is read-only, uses (chatroom, created_at DESC) bounded lookback, and fails closed on identity conflicts.
          const configuredRoomId = await resolveImportScheduleRoomId(db, requestedRoom, fromMs);
          if (!configuredRoomId) {
            return { status: 503, body: { error: 'Nenova import schedule room is unavailable or ambiguous' } };
          }
          const result = await db.query(
            `SELECT id, external_message_id, chat_id, chatroom, sender, message, message_type, source,
                    created_at, imported_at, timestamp_approximate
             FROM (
               SELECT id, external_message_id, chat_id, chatroom, sender, message, message_type, source,
                      created_at, imported_at, timestamp_approximate
               FROM kakao_messages
               WHERE chatroom = $2
                 AND created_at >= $4::timestamptz
                 AND created_at < $5::timestamptz
                 AND chat_id = $1
                 AND source = $3
               OFFSET 0
             ) AS window_rows
             WHERE ($6::text = '' OR external_message_id COLLATE "C" > $6::text COLLATE "C")
             ORDER BY external_message_id COLLATE "C" ASC
             LIMIT $7`,
            [configuredRoomId, requestedRoom, 'nenovakakao', from, to, parsedAfterKey, parsedLimit + 1]
          );
          if (!result || !Array.isArray(result.rows)) throw new Error('Invalid import schedule feed query result');
          const rows = result.rows;
          if (rows.some(row => !isValidExternalKey(row.external_message_id))) {
            return { status: 500, body: { error: 'Import schedule feed contains an invalid external message key' } };
          }
          const messages = rows.slice(0, parsedLimit).map(row => ({
            id: row.id,
            external_message_id: row.external_message_id,
            chat_id: row.chat_id,
            chatroom: row.chatroom,
            sender: row.sender,
            message: row.message,
            message_type: row.message_type,
            source: row.source,
            created_at: row.created_at,
            imported_at: row.imported_at,
            timestamp_approximate: row.timestamp_approximate,
          }));

          const body = {
            ok: true,
            messages,
            hasMore: rows.length > parsedLimit,
            nextAfterKey: messages.length > 0 ? messages[messages.length - 1].external_message_id : null,
            nextAfterId: null,
          };
          writeBoundedCache(
            scheduleFeedCache,
            feedCacheKey,
            body,
            scheduleFeedCacheTtlMs,
            scheduleFeedCacheMaxEntries,
            now()
          );
          return { status: 200, body };
        })();
        scheduleFeedInFlight.set(feedCacheKey, inFlight);
        inFlight.finally(() => {
          if (scheduleFeedInFlight.get(feedCacheKey) === inFlight) {
            scheduleFeedInFlight.delete(feedCacheKey);
          }
        }).catch(() => {});
      }

      const outcome = await inFlight;
      res.status(outcome.status).json(outcome.body);
    } catch {
      console.error('[NenovaImportScheduleFeed] read failed');
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ═══════════════════════════════════════════════════════════════
  // GET /api/kakao/messages/unparsed-orders — 미분석 수입방 발주 카톡 증분 조회 (발신자/개인식별자 미노출)
  // ═══════════════════════════════════════════════════════════════
  router.get('/messages/unparsed-orders', requireWorkerOrAdminToken, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const db = getDb();
      if (!db?.query) return res.status(503).json({ error: 'DB not available' });
      await _ensureTables(db);

      const parseBoundedInt = (val, fallback, min, max) => {
        if (val === undefined || val === '') return fallback;
        if (typeof val !== 'string' || !/^\d+$/.test(val.trim())) return null;
        const n = Number(val.trim());
        return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
      };

      const chatroom = req.query.chatroom === undefined || req.query.chatroom === ''
        ? '수입방'
        : String(req.query.chatroom).trim();
      if (!chatroom || chatroom.length > 64 || !chatroom.includes('수입')) {
        return res.status(400).json({ error: 'Invalid chatroom for import order parser' });
      }

      const days = parseBoundedInt(req.query.days, 14, 1, 60);
      const limit = parseBoundedInt(req.query.limit, 30, 1, 100);
      const parserVersion = parseBoundedInt(req.query.parserVersion, 1, 1, 32767);
      const contextCount = parseBoundedInt(req.query.contextCount, 6, 0, 20);
      if (days === null || limit === null || parserVersion === null || contextCount === null) {
        return res.status(400).json({ error: 'Invalid query parameters' });
      }

      const sinceIso = new Date(Date.now() - days * 86400 * 1000).toISOString();
      const unparsedRes = await db.query(
        `SELECT id, external_message_id, chatroom, message, message_type, source, created_at, timestamp_approximate, order_parser_version
         FROM kakao_messages
         WHERE chatroom = $1
           AND created_at >= $2
           AND (order_parsed IS NULL OR COALESCE(order_parser_version, 0) < $3)
         ORDER BY created_at ASC, id ASC
         LIMIT $4`,
        [chatroom, sinceIso, parserVersion, limit]
      );

      const unparsedRows = Array.isArray(unparsedRes?.rows) ? unparsedRes.rows : [];
      if (unparsedRows.length === 0) {
        return res.json({
          ok: true,
          chatroom,
          days,
          limit,
          parserVersion,
          remainingTotal: 0,
          messages: [],
          contextMessages: [],
        });
      }

      const targetIds = unparsedRows.map(r => Number(r.id)).filter(n => Number.isSafeInteger(n) && n > 0);
      const firstCreatedAt = unparsedRows[0].created_at;

      const [countRes, contextRes] = await Promise.all([
        db.query(
          `SELECT COUNT(*) AS remaining
           FROM kakao_messages
           WHERE chatroom = $1
             AND created_at >= $2
             AND (order_parsed IS NULL OR COALESCE(order_parser_version, 0) < $3)`,
          [chatroom, sinceIso, parserVersion]
        ),
        contextCount > 0
          ? db.query(
              `SELECT id, external_message_id, chatroom, message, message_type, source, created_at, order_parsed, order_parser_version
               FROM kakao_messages
               WHERE chatroom = $1
                 AND created_at <= $2
                 AND NOT (id = ANY($3::int[]))
               ORDER BY created_at DESC, id DESC
               LIMIT $4`,
              [chatroom, firstCreatedAt, targetIds, contextCount]
            )
          : Promise.resolve({ rows: [] }),
      ]);

      const remainingTotal = parseInt(countRes?.rows?.[0]?.remaining, 10) || unparsedRows.length;
      const contextRows = Array.isArray(contextRes?.rows) ? contextRes.rows.slice().reverse() : [];

      res.json({
        ok: true,
        chatroom,
        days,
        limit,
        parserVersion,
        remainingTotal,
        messages: unparsedRows.map(r => ({
          id: r.id,
          external_message_id: r.external_message_id,
          chatroom: r.chatroom,
          message: r.message,
          message_type: r.message_type,
          source: r.source,
          created_at: r.created_at,
          timestamp_approximate: r.timestamp_approximate,
          order_parser_version: r.order_parser_version ?? null,
        })),
        contextMessages: contextRows.map(r => ({
          id: r.id,
          external_message_id: r.external_message_id,
          chatroom: r.chatroom,
          message: r.message,
          message_type: r.message_type,
          source: r.source,
          created_at: r.created_at,
          order_parsed: r.order_parsed ?? null,
          order_parser_version: r.order_parser_version ?? null,
        })),
      });
    } catch (err) {
      console.error('[KakaoDecrypt] unparsed-orders error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ═══════════════════════════════════════════════════════════════
  // POST /api/kakao/messages/order-parsed — 증분 워커 LLM 발주 분석 결과 배치 저장
  // ═══════════════════════════════════════════════════════════════
  router.post('/messages/order-parsed', requireWorkerOrAdminToken, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const db = getDb();
      if (!db?.query) return res.status(503).json({ error: 'DB not available' });
      await _ensureTables(db);

      const batch = Array.isArray(req.body)
        ? req.body
        : (Array.isArray(req.body?.items) ? req.body.items : req.body?.results);
      if (!Array.isArray(batch) || batch.length === 0 || batch.length > 100) {
        return res.status(400).json({ error: 'Batch array of 1..100 items required' });
      }

      const VALID_KINDS = new Set(['addition', 'review', 'cleaned']);
      const defaultVersionRaw = Number(req.body?.parser_version ?? req.body?.parserVersion ?? 1);
      const defaultVersion = Number.isSafeInteger(defaultVersionRaw) && defaultVersionRaw >= 1 && defaultVersionRaw <= 32767
        ? defaultVersionRaw
        : 1;

      let updated = 0;
      let skipped = 0;

      for (const entry of batch) {
        if (!entry || typeof entry !== 'object') {
          skipped++;
          continue;
        }
        const parsedObj = entry.order_parsed;
        if (!parsedObj || typeof parsedObj !== 'object' || Array.isArray(parsedObj) || !VALID_KINDS.has(parsedObj.kind)) {
          skipped++;
          continue;
        }
        const verRaw = Number(entry.parser_version ?? entry.parserVersion ?? defaultVersion);
        const parserVersion = Number.isSafeInteger(verRaw) && verRaw >= 1 && verRaw <= 32767 ? verRaw : defaultVersion;
        const safeJson = JSON.stringify(parsedObj).replace(/\\u0000|\u0000/g, '');

        const numId = Number(entry.id);
        const extId = typeof entry.external_message_id === 'string' ? entry.external_message_id.trim() : '';

        let updRes;
        if (Number.isSafeInteger(numId) && numId > 0) {
          updRes = await db.query(
            `UPDATE kakao_messages
             SET order_parsed = $1::jsonb,
                 order_parsed_at = NOW(),
                 order_parser_version = $2
             WHERE id = $3`,
            [safeJson, parserVersion, numId]
          );
        } else if (extId) {
          updRes = await db.query(
            `UPDATE kakao_messages
             SET order_parsed = $1::jsonb,
                 order_parsed_at = NOW(),
                 order_parser_version = $2
             WHERE external_message_id = $3`,
            [safeJson, parserVersion, extId]
          );
        } else {
          skipped++;
          continue;
        }

        if (updRes && updRes.rowCount > 0) updated++;
        else skipped++;
      }

      res.json({ ok: true, updated, skipped, total: batch.length });
    } catch (err) {
      console.error('[KakaoDecrypt] order-parsed save error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ═══════════════════════════════════════════════════════════════
  // GET /api/kakao/messages — 메시지 조회 (필터 지원)
  // ═══════════════════════════════════════════════════════════════
  router.get('/messages', async (req, res) => {
    try {
      const db = getDb();
      if (!db?.query) return res.json({ error: 'DB not available' });
      await _ensureTables(db);

      const { chatroom, userId, startDate, endDate, keyword, limit, offset } = req.query;
      const conditions = [];
      const params = [];
      let paramIdx = 1;

      if (chatroom) {
        conditions.push(`chatroom = $${paramIdx++}`);
        params.push(chatroom);
      }
      if (userId) {
        conditions.push(`user_id = $${paramIdx++}`);
        params.push(userId);
      }
      if (startDate) {
        conditions.push(`created_at >= $${paramIdx++}`);
        params.push(startDate);
      }
      if (endDate) {
        conditions.push(`created_at <= $${paramIdx++}`);
        params.push(endDate);
      }
      if (keyword) {
        conditions.push(`message ILIKE $${paramIdx++}`);
        params.push(`%${keyword}%`);
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const queryLimit = Math.min(parseInt(limit) || 100, 1000);
      const queryOffset = parseInt(offset) || 0;

      res.set('Cache-Control', 'no-store');
      const cursor = await readCursor({ db, table: 'kakao_messages',
        columns: `${ARCHIVE_ID} AS id, external_message_id, chat_id, chatroom, user_id, sender, message, message_type, source, created_at, timestamp_approximate, order_parsed, order_parsed_at, order_parser_version`,
        conditions, params, query: req.query });
      if (cursor) return res.json(cursor);
      const countRes = await db.query(`SELECT COUNT(*) as total FROM kakao_messages ${where}`, params);
      const total = parseInt(countRes.rows[0].total);

      const dataRes = await db.query(
        `SELECT id, external_message_id, chat_id, chatroom, user_id, sender, message, message_type, source, created_at, timestamp_approximate, order_parsed, order_parsed_at, order_parser_version, (${ARCHIVE_ID})::text AS intake_id
         FROM ${archiveReadSource(conditions)}
         ORDER BY created_at DESC, intake_id DESC
         LIMIT ${queryLimit} OFFSET ${queryOffset}`,
        params
      );

      res.json({
        ok: true,
        total,
        limit: queryLimit,
        offset: queryOffset,
        messages: dataRes.rows,
      });
    } catch (err) {
      if (err.status === 400) return res.status(400).json({ error: err.message });
      console.error('[KakaoDecrypt] messages error:', err.message);
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  });

  // ═══════════════════════════════════════════════════════════════
  // GET /api/kakao/chatrooms — 채팅방 목록 + 메시지 수
  // ═══════════════════════════════════════════════════════════════
  router.get('/chatrooms', async (req, res) => {
    try {
      const db = getDb();
      if (!db?.query) return res.json({ error: 'DB not available' });
      await _ensureTables(db);

      const result = await db.query(`
        SELECT
          chatroom,
          COUNT(*) as message_count,
          COUNT(DISTINCT sender) as sender_count,
          COUNT(DISTINCT user_id) as user_count,
          MIN(created_at) as first_message,
          MAX(created_at) as last_message,
          MAX(${ARCHIVE_ID})::text as latest_intake_id,
          COUNT(*) FILTER (WHERE created_at >= (date_trunc('day', NOW() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul')) as today_count
        FROM ${archiveReadSource()}
        GROUP BY chatroom
        ORDER BY message_count DESC
      `);

      res.json({
        ok: true,
        count: result.rows.length,
        chatrooms: result.rows,
        intakeCursorVersion: 1,
      });
    } catch (err) {
      console.error('[KakaoDecrypt] chatrooms error:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // ═══════════════════════════════════════════════════════════════
  // GET /api/kakao/stats — 통계 (총 메시지, 사용자별, 채팅방별, 일별 추이)
  // ═══════════════════════════════════════════════════════════════
  router.get('/stats', async (req, res) => {
    try {
      const db = getDb();
      if (!db?.query) return res.json({ error: 'DB not available' });
      await _ensureTables(db);

      const [totalRes, perUserRes, perRoomRes, dailyRes, decryptLogRes] = await Promise.all([
        // 총 메시지 수
        db.query(`SELECT COUNT(*) as total, COUNT(DISTINCT chatroom) as rooms, COUNT(DISTINCT sender) as senders FROM kakao_messages`),
        // 사용자(sender)별 메시지 수
        db.query(`
          SELECT sender, COUNT(*) as message_count, COUNT(DISTINCT chatroom) as room_count
          FROM kakao_messages
          WHERE sender IS NOT NULL
          GROUP BY sender
          ORDER BY message_count DESC
          LIMIT 50
        `),
        // 채팅방별 메시지 수
        db.query(`
          SELECT chatroom, COUNT(*) as message_count
          FROM kakao_messages
          GROUP BY chatroom
          ORDER BY message_count DESC
          LIMIT 50
        `),
        // 일별 메시지 추이 (최근 30일)
        db.query(`
          SELECT DATE(created_at) as date, COUNT(*) as count
          FROM kakao_messages
          WHERE created_at >= NOW() - INTERVAL '30 days'
          GROUP BY DATE(created_at)
          ORDER BY date DESC
        `),
        // 복호화 로그
        db.query(`
          SELECT method, SUM(total_count) as total, SUM(success_count) as success, SUM(fail_count) as failed
          FROM kakao_decrypt_log
          GROUP BY method
        `),
      ]);

      res.json({
        ok: true,
        summary: totalRes.rows[0],
        perUser: perUserRes.rows,
        perChatroom: perRoomRes.rows,
        dailyTrend: dailyRes.rows,
        decryptionStats: decryptLogRes.rows,
      });
    } catch (err) {
      console.error('[KakaoDecrypt] stats error:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // ═══════════════════════════════════════════════════════════════
  // POST /api/kakao/analyze — 주문 패턴 분석
  // ═══════════════════════════════════════════════════════════════
  router.post('/analyze', async (req, res) => {
    try {
      const db = getDb();
      if (!db?.query) return res.json({ error: 'DB not available' });
      await _ensureTables(db);

      const { chatroom, startDate, endDate, limit: queryLimit } = req.body;

      // 주문 관련 키워드
      const ORDER_KEYWORDS = ['주문', '발주', '보내주세요', '부탁', '추가', '취소', '변경'];
      // 수량 패턴: 숫자 + 단위
      const QUANTITY_REGEX = /(\d+(?:\.\d+)?)\s*(단|박스|개|EA|ea|kg|KG|톤|팩|봉|병|캔|케이스)/g;

      // 메시지 조회
      const conditions = [];
      const params = [];
      let paramIdx = 1;

      if (chatroom) {
        conditions.push(`chatroom = $${paramIdx++}`);
        params.push(chatroom);
      }
      if (startDate) {
        conditions.push(`created_at >= $${paramIdx++}`);
        params.push(startDate);
      }
      if (endDate) {
        conditions.push(`created_at <= $${paramIdx++}`);
        params.push(endDate);
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const maxRows = Math.min(parseInt(queryLimit) || 5000, 10000);

      const msgRes = await db.query(
        `SELECT id, chatroom, sender, message, created_at
         FROM kakao_messages ${where}
         ORDER BY created_at DESC
         LIMIT ${maxRows}`,
        params
      );

      // master_products 로드 (있으면)
      let masterProducts = [];
      try {
        const prodRes = await db.query('SELECT name, name_en, name_alias, code, unit FROM master_products');
        masterProducts = prodRes.rows;
      } catch {
        // 마스터 테이블 없으면 무시
      }

      // 주문 후보 추출
      const orderCandidates = [];
      let scanned = 0;

      for (const row of msgRes.rows) {
        scanned++;
        const text = row.message || '';

        // 키워드 매칭
        const matchedKeywords = ORDER_KEYWORDS.filter(kw => text.includes(kw));
        if (matchedKeywords.length === 0) continue;

        // 수량 추출
        const quantities = [];
        let qMatch;
        const qRegex = new RegExp(QUANTITY_REGEX.source, 'g');
        while ((qMatch = qRegex.exec(text)) !== null) {
          quantities.push({ amount: parseFloat(qMatch[1]), unit: qMatch[2] });
        }

        // 마스터 제품 매칭
        const matchedProducts = [];
        for (const prod of masterProducts) {
          const names = [prod.name, prod.name_en, ...(Array.isArray(prod.name_alias) ? prod.name_alias : [])].filter(Boolean);
          for (const name of names) {
            if (text.includes(name)) {
              matchedProducts.push({ name: prod.name, code: prod.code, unit: prod.unit, matchedBy: name });
              break;
            }
          }
        }

        orderCandidates.push({
          messageId: row.id,
          chatroom: row.chatroom,
          sender: row.sender,
          message: text.length > 200 ? text.substring(0, 200) + '...' : text,
          keywords: matchedKeywords,
          quantities,
          products: matchedProducts,
          confidence: _calcOrderConfidence(matchedKeywords, quantities, matchedProducts),
          created_at: row.created_at,
        });
      }

      // 신뢰도 순 정렬
      orderCandidates.sort((a, b) => b.confidence - a.confidence);

      res.json({
        ok: true,
        scanned,
        totalCandidates: orderCandidates.length,
        candidates: orderCandidates.slice(0, 100),
        keywords: ORDER_KEYWORDS,
        masterProductCount: masterProducts.length,
      });
    } catch (err) {
      console.error('[KakaoDecrypt] analyze error:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  /**
   * 주문 신뢰도 계산
   */
  function _calcOrderConfidence(keywords, quantities, products) {
    let score = 0;
    // 키워드 점수
    if (keywords.includes('주문') || keywords.includes('발주')) score += 40;
    if (keywords.includes('보내주세요') || keywords.includes('부탁')) score += 30;
    if (keywords.includes('추가') || keywords.includes('변경') || keywords.includes('취소')) score += 20;
    // 수량이 있으면 높은 신뢰도
    if (quantities.length > 0) score += 30;
    // 마스터 제품 매칭
    if (products.length > 0) score += 30;
    return Math.min(score, 100);
  }

  // ═══════════════════════════════════════════════════════════════
  // GET /api/kakao/research — 복호화 연구 현황
  // ═══════════════════════════════════════════════════════════════
  router.get('/research', async (req, res) => {
    try {
      const db = getDb();
      let dbStats = null;

      if (db?.query) {
        try {
          await _ensureTables(db);
          const logRes = await db.query(`
            SELECT method, SUM(total_count) as attempts, SUM(success_count) as successes,
                   ROUND(SUM(success_count)::numeric / NULLIF(SUM(total_count), 0) * 100, 1) as success_rate
            FROM kakao_decrypt_log
            GROUP BY method
          `);
          const msgCount = await db.query('SELECT COUNT(*) as total FROM kakao_messages');
          dbStats = {
            decryptionAttempts: logRes.rows,
            storedMessages: parseInt(msgCount.rows[0].total),
          };
        } catch {
          // DB 에러 무시
        }
      }

      res.json({
        ok: true,
        research: {
          status: 'in_progress',
          lastUpdated: '2026-03-22',
          dbPath: '%LOCALAPPDATA%/Kakao/KakaoTalk/users/{user_hash}/chat_logs.db',
          dbFormat: 'SQLite (encrypted)',
          tableStructure: {
            chat_logs: {
              columns: ['id', 'chat_id', 'user_id', 'message (encrypted)', 'type', 'created_at'],
              encryption: 'AES-256-ECB on message column',
            },
            chat_room: {
              columns: ['id', 'name', 'type', 'member_count'],
              note: 'chat_id maps to chatroom name',
            },
            open_chat: {
              columns: ['id', 'name', 'link', 'member_count'],
              note: 'Open chat rooms (if used)',
            },
          },
          decryptionMethods: [
            {
              name: 'AES-256-ECB',
              version: 'PC KakaoTalk (최신)',
              keyDerivation: 'PBKDF2(userId, "salt", iterations=2, keylen=32, digest=sha256)',
              status: 'implemented',
              notes: 'Most common on recent PC KakaoTalk versions. ECB mode, PKCS padding.',
            },
            {
              name: 'XOR',
              version: 'PC KakaoTalk (구버전)',
              keyDerivation: 'userId bytes repeated as XOR key',
              status: 'implemented',
              notes: 'Simple XOR cipher found in older versions. Less reliable.',
            },
            {
              name: 'AES-256-CBC',
              version: 'Mobile (참고용)',
              keyDerivation: 'Not yet researched for mobile',
              status: 'not_started',
              notes: 'Mobile version may use different encryption. Lower priority.',
            },
          ],
          knownChallenges: [
            'user_hash 폴더명 → userId 매핑 필요',
            'KakaoTalk 버전별 암호화 방식 차이',
            'salt 값이 버전마다 다를 수 있음',
            'PBKDF2 iteration 횟수 정확한 값 확인 필요',
            'DB 파일 접근 시 KakaoTalk 프로세스 종료 필요 (lock)',
          ],
          nextSteps: [
            '직원 PC에서 chat_logs.db 파일 수집',
            'userId 확인 방법 정립',
            '암호화 방식 자동 감지 로직 개선',
            'Vision OCR 결과와 교차 검증',
            '복호화 성공 시 자동 import 파이프라인 구축',
          ],
        },
        dbStats,
      });
    } catch (err) {
      console.error('[KakaoDecrypt] research error:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}

module.exports = createKakaoDecryptRouter;
