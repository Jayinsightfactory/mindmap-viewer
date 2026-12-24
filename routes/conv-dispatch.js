'use strict';
/**
 * routes/conv-dispatch.js — 「대화 전달 관제」 공용 상태·작업 큐 (2026-12-12)
 *
 * 왜 이 라우터가 필요한가
 *   대화 전달 화면은 두 곳에 있다: 미니앱(폰 화면)과 네노바 웹(nenova-erp-ui)의 '대화 전달 관제' 탭.
 *   둘이 같은 값을 보고 같은 버튼을 눌러야 하므로, **쓰는 값은 한 곳(이 서버)에만** 둔다.
 *   대화 원문은 이미 양쪽이 같은 messenger_messages(운영 DB)를 읽으므로 새로 만들 것이 없다.
 *
 * 여기서 맡는 것 (전부 '사람이 만든 상태'다)
 *   - 방 표시 이름(별칭)·감시 방 목록·기본 대상 방  : conv_dispatch_state
 *   - 화면에 보이는 한국어 번역문(같은 문장은 한 번만 번역) : conv_dispatch_trans
 *   - 보낸 기록('전달됨' 스탬프)                        : conv_dispatch_history
 *   - 파일·이미지 → AI 작업 지시 큐                      : conv_dispatch_jobs
 *   - 작업 명령 버튼 템플릿(자동 실행 조건 포함)          : conv_dispatch_templates
 *
 * 실행은 여기서 하지 않는다. 발송·파일 작업은 운영 PC의 워커가
 *   GET /jobs/next → 작업 수행(클로드/코덱스 CLI 또는 네노바 워커) → 결과 업로드 → POST /jobs/:id/result
 *   → 목표 방 업로드 → POST /jobs/:id/send
 * 순서로 가져간다. 이 서버는 큐와 상태만 들고 있다(서버가 직접 메신저를 보내지 않는다).
 *
 * 인증: 관리자 토큰(사장님 PC·네노바 웹) 또는 수신 토큰(운영 PC 수집기·미니앱). 새 비밀값 없음.
 */
const express = require('express');
const crypto = require('crypto');

const MAX_TEXT = 4000;
const MAX_INSTRUCTION = 4000;
const MAX_RESULT_SUMMARY = 2000;
const MAX_LABEL = 40;
const MAX_WATCH = 300;
const MAX_TEMPLATES = 40;
const MAX_TRANS_BATCH = 200;
const MAX_HISTORY_BATCH = 50;
const STATE_KEYS = ['labels', 'watch', 'target_room', 'target_pinned'];
const JOB_STATUS = ['queued', 'running', 'awaiting_run', 'done', 'awaiting_approval', 'needs_review', 'approved', 'applied', 'sent', 'failed', 'canceled'];
// 봇 처리(analyze→approve→apply)가 결과 기록(/jobs/:id/result)으로 확정하는 상태.
const JOB_RESULT_STATUS = ['done', 'failed', 'awaiting_approval', 'needs_review', 'approved', 'applied', 'canceled'];
// 실행 작업(입고 업로드·도착원가·지출결의서)은 «큐에 바로 넣지 않는다» — 화면이 한 단계씩 부른다.
// 그래서 처음 상태를 awaiting_run 으로 둘 수 있고, 워커는 queued 만 가져가므로 서로 엉키지 않는다.
// 봇 처리안(kind='bot')도 워커가 가져가지 않는 awaiting_approval·needs_review 로 태어난다.
const JOB_CREATE_STATUS = ['queued', 'awaiting_run', 'awaiting_approval', 'needs_review', 'running'];
// 작업 기록에 함께 보관하는 «실행 상태» 조각들(단계·진행률·로그·승인·처리안).
//   이 값이 없으면 웹과 MOYI 가 같은 진행률을 볼 수 없다(2026-12-15 실측: 큐에 늘 비어 있었다).
const JOB_PAYLOAD_KEYS = ['action', 'action_params', 'action_state', 'steps', 'progress', 'logs', 'stop_requested', 'started_at', 'finished_at', 'approved_by', 'approved_at', 'applied_at', 'canceled_at', 'bot', 'engine_mode', 'grade'];
const PAYLOAD_MAX_TEXT = 60000;
const CHANNELS = ['kakao', 'whatsapp', 'wechat', 'email', 'line'];

const clean = (value, max) => String(value == null ? '' : value)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  .trim()
  .slice(0, max);
const isBool = (v) => typeof v === 'boolean';
const SHA256_HEX = /^[a-f0-9]{64}$/;
const JSON_TEXT = (v) => JSON.stringify(v == null ? null : v);
const parseJson = (v) => {
  if (v == null) return null;
  if (typeof v === 'object') return v;             // 드라이버가 이미 파싱해 준 경우
  try { return JSON.parse(v); } catch { return null; }
};

function createStore(db) {
  let ready = false;
  async function ensureTables() {
    if (ready) return;
    // 값은 JSON 글자로 둔다(양쪽 화면이 통째로 읽고 통째로 쓴다 — 안쪽을 SQL로 골라 쓸 일이 없다).
    await db.query(`CREATE TABLE IF NOT EXISTS conv_dispatch_state (
      k TEXT PRIMARY KEY, v TEXT NOT NULL, updated_at TIMESTAMPTZ DEFAULT NOW())`);
    await db.query(`CREATE TABLE IF NOT EXISTS conv_dispatch_trans (
      h TEXT PRIMARY KEY, ko TEXT NOT NULL, lang TEXT, at TIMESTAMPTZ DEFAULT NOW())`);
    await db.query(`CREATE TABLE IF NOT EXISTS conv_dispatch_history (
      id BIGSERIAL PRIMARY KEY, at TEXT, channel TEXT, room TEXT, kind TEXT, text TEXT,
      state TEXT, reason TEXT, request_id TEXT, source_ids TEXT, actor TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW())`);
    await db.query(`CREATE TABLE IF NOT EXISTS conv_dispatch_templates (
      id TEXT PRIMARY KEY, label TEXT NOT NULL, instruction TEXT NOT NULL,
      target_channel TEXT, target_room TEXT, auto_run BOOLEAN DEFAULT FALSE,
      send_without_approval BOOLEAN DEFAULT FALSE,
      match_rule TEXT, owner TEXT, deleted BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW())`);
    await db.query('ALTER TABLE conv_dispatch_templates ADD COLUMN IF NOT EXISTS send_without_approval BOOLEAN DEFAULT FALSE');
    await db.query(`CREATE TABLE IF NOT EXISTS conv_dispatch_jobs (
      id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'queued', kind TEXT DEFAULT 'file',
      channel TEXT, room TEXT, source_message_id TEXT, media_sha256 TEXT, filename TEXT,
      instruction TEXT NOT NULL, template_id TEXT,
      target_channel TEXT, target_room TEXT, auto_run BOOLEAN DEFAULT FALSE,
      result_sha256 TEXT, result_name TEXT, result_summary TEXT, result_url TEXT,
      error TEXT, worker TEXT, requested_by TEXT,
      approval_required BOOLEAN DEFAULT FALSE, approved_at TIMESTAMPTZ, send_only BOOLEAN DEFAULT FALSE,
      requested_at TIMESTAMPTZ DEFAULT NOW(), claimed_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ, sent_at TIMESTAMPTZ, send_state TEXT, send_reason TEXT)`);
    // 표가 이미 있던 곳(배포 뒤 스키마 보완)도 같은 모양이 되게 한다 — 지운 값은 없다.
    await db.query('ALTER TABLE conv_dispatch_jobs ADD COLUMN IF NOT EXISTS approval_required BOOLEAN DEFAULT FALSE');
    await db.query('ALTER TABLE conv_dispatch_jobs ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ');
    await db.query('ALTER TABLE conv_dispatch_jobs ADD COLUMN IF NOT EXISTS send_only BOOLEAN DEFAULT FALSE');
    // 실행 작업의 단계·진행률·로그·승인 조각을 통째로 담는 칸(양쪽 화면이 통째로 읽고 통째로 쓴다).
    await db.query('ALTER TABLE conv_dispatch_jobs ADD COLUMN IF NOT EXISTS payload TEXT');
    await db.query('CREATE INDEX IF NOT EXISTS idx_conv_dispatch_jobs_status ON conv_dispatch_jobs(status, requested_at)');
    await db.query('CREATE INDEX IF NOT EXISTS idx_conv_dispatch_trans_at ON conv_dispatch_trans(at)');
    ready = true;
  }

  return {
    ensureTables,

    async readState() {
      await ensureTables();
      const result = await db.query('SELECT k, v FROM conv_dispatch_state');
      const out = {};
      for (const row of (result && result.rows) || []) out[row.k] = parseJson(row.v);
      return out;
    },

    async writeState(key, value) {
      await ensureTables();
      await db.query(
        `INSERT INTO conv_dispatch_state(k, v, updated_at) VALUES($1, $2, NOW())
         ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, updated_at = NOW()`,
        [key, JSON_TEXT(value)]
      );
    },

    async getTrans(hashes) {
      if (!hashes.length) return {};
      await ensureTables();
      const result = await db.query('SELECT h, ko, lang FROM conv_dispatch_trans WHERE h = ANY($1)', [hashes]);
      const out = {};
      for (const row of (result && result.rows) || []) out[row.h] = { ko: row.ko, lang: row.lang || '' };
      return out;
    },

    async putTrans(items) {
      if (!items.length) return 0;
      await ensureTables();
      let n = 0;
      for (const item of items) {
        const result = await db.query(
          `INSERT INTO conv_dispatch_trans(h, ko, lang, at) VALUES($1, $2, $3, NOW())
           ON CONFLICT (h) DO UPDATE SET ko = EXCLUDED.ko, lang = EXCLUDED.lang
           RETURNING h`,
          [item.h, item.ko, item.lang || null]
        );
        n += (result && result.rowCount) || 0;
      }
      return n;
    },

    async listHistory(limit) {
      await ensureTables();
      const result = await db.query(
        `SELECT at, channel, room, kind, text, state, reason, request_id, source_ids, actor
         FROM conv_dispatch_history ORDER BY id DESC LIMIT $1`,
        [limit]
      );
      return ((result && result.rows) || []).map((row) => ({
        at: row.at, channel: row.channel, room: row.room, kind: row.kind, text: row.text,
        state: row.state, reason: row.reason, request_id: row.request_id,
        source_ids: parseJson(row.source_ids) || [], actor: row.actor,
      }));
    },

    async addHistory(entry) {
      await ensureTables();
      const result = await db.query(
        `INSERT INTO conv_dispatch_history(at, channel, room, kind, text, state, reason, request_id, source_ids, actor)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [entry.at, entry.channel, entry.room, entry.kind, entry.text, entry.state, entry.reason,
          entry.request_id, JSON_TEXT(entry.source_ids || []), entry.actor]
      );
      return (result && result.rows && result.rows[0] && result.rows[0].id) || null;
    },

    async listTemplates({ includeDeleted = false } = {}) {
      await ensureTables();
      const result = await db.query(
        `SELECT id, label, instruction, target_channel, target_room, auto_run, send_without_approval, match_rule, owner, deleted
         FROM conv_dispatch_templates ${includeDeleted ? '' : 'WHERE deleted = FALSE'}
         ORDER BY updated_at DESC`
      );
      return ((result && result.rows) || []).map((row) => ({
        id: row.id, label: row.label, instruction: row.instruction,
        target_channel: row.target_channel, target_room: row.target_room,
        auto_run: Boolean(row.auto_run), send_without_approval: Boolean(row.send_without_approval),
        match_rule: parseJson(row.match_rule) || {},
        owner: row.owner, deleted: Boolean(row.deleted),
      }));
    },

    async putTemplate(template) {
      await ensureTables();
      const result = await db.query(
        `INSERT INTO conv_dispatch_templates(id, label, instruction, target_channel, target_room, auto_run, send_without_approval, match_rule, owner, deleted, updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,FALSE,NOW())
         ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, instruction = EXCLUDED.instruction,
           target_channel = EXCLUDED.target_channel, target_room = EXCLUDED.target_room,
           auto_run = EXCLUDED.auto_run, send_without_approval = EXCLUDED.send_without_approval,
           match_rule = EXCLUDED.match_rule,
           owner = EXCLUDED.owner, deleted = FALSE, updated_at = NOW()
         RETURNING id`,
        [template.id, template.label, template.instruction, template.target_channel, template.target_room,
          Boolean(template.auto_run), Boolean(template.send_without_approval), JSON_TEXT(template.match_rule || {}), template.owner]
      );
      return Boolean(result && result.rowCount);
    },

    async deleteTemplate(id) {
      await ensureTables();
      const result = await db.query(
        'UPDATE conv_dispatch_templates SET deleted = TRUE, updated_at = NOW() WHERE id = $1 AND deleted = FALSE',
        [id]
      );
      return (result && result.rowCount) || 0;
    },

    async createJob(job) {
      await ensureTables();
      const status = JOB_CREATE_STATUS.includes(String(job.status)) ? String(job.status) : 'queued';
      const payload = payloadText(job);
      await db.query(
        `INSERT INTO conv_dispatch_jobs(id, status, kind, channel, room, source_message_id, media_sha256, filename,
           instruction, template_id, target_channel, target_room, auto_run, requested_by, approval_required, payload)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [job.id, status, job.kind || 'file', job.channel, job.room, job.source_message_id, job.media_sha256, job.filename,
          job.instruction, job.template_id, job.target_channel, job.target_room,
          Boolean(job.auto_run), job.requested_by, Boolean(job.approval_required), payload]
      );
      return this.getJob(job.id);
    },

    /**
     * 실행 상태 조각만 덧붙인다(단계·로그·진행률·승인). 상태(status)도 함께 바꿀 수 있다.
     *   화면이 한 단계씩 실행할 때마다 부르는 길이다. 다른 칸(결과·보냄·오류)은 건드리지 않는다.
     */
    async patchJob(id, patch = {}) {
      await ensureTables();
      const current = await this.getJob(id);
      if (!current) return null;
      const merged = { ...(current.payload || {}) };
      for (const key of JOB_PAYLOAD_KEYS) {
        if (patch[key] !== undefined) merged[key] = patch[key];
      }
      const fields = [];
      const params = [id];
      if (JOB_STATUS.includes(String(patch.status))) {
        params.push(String(patch.status));
        fields.push(`status = $${params.length}`);
      }
      if (patch.error !== undefined) {
        params.push(clean(patch.error, 500) || null);
        fields.push(`error = $${params.length}`);
      }
      if (patch.result_sha256 !== undefined) {
        params.push(clean(patch.result_sha256, 64).toLowerCase() || null);
        fields.push(`result_sha256 = $${params.length}`);
      }
      if (patch.result_name !== undefined) {
        params.push(clean(patch.result_name, 200) || null);
        fields.push(`result_name = $${params.length}`);
      }
      params.push(JSON_TEXT(merged));
      fields.push(`payload = $${params.length}`);
      const result = await db.query(
        `UPDATE conv_dispatch_jobs SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
        params
      );
      const row = result && result.rows && result.rows[0];
      return row ? mapJob(row) : null;
    },

    async getJob(id) {
      await ensureTables();
      const result = await db.query('SELECT * FROM conv_dispatch_jobs WHERE id = $1', [id]);
      const row = result && result.rows && result.rows[0];
      return row ? mapJob(row) : null;
    },

    async listJobs({ status, limit = 30 } = {}) {
      await ensureTables();
      const params = [];
      let where = '';
      if (status) { params.push(status); where = `WHERE status = $${params.length}`; }
      params.push(limit);
      const result = await db.query(
        `SELECT * FROM conv_dispatch_jobs ${where} ORDER BY requested_at DESC LIMIT $${params.length}`,
        params
      );
      return ((result && result.rows) || []).map(mapJob);
    },

    // 워커가 한 건을 가져간다. 두 워커가 동시에 불러도 한 번만 running 이 된다(조건부 UPDATE ... RETURNING).
    async claimNextJob(worker) {
      await ensureTables();
      const result = await db.query(
        `UPDATE conv_dispatch_jobs SET status = 'running', worker = $1, claimed_at = NOW()
         WHERE id = (SELECT id FROM conv_dispatch_jobs WHERE status = 'queued'
                     ORDER BY requested_at ASC LIMIT 1)
           AND status = 'queued'
         RETURNING *`,
        [worker]
      );
      const row = result && result.rows && result.rows[0];
      return row ? mapJob(row) : null;
    },

    async claimJob(id, worker) {
      await ensureTables();
      const result = await db.query(
        `UPDATE conv_dispatch_jobs SET status = 'running', worker = $2, claimed_at = NOW()
         WHERE id = $1 AND status = 'queued' RETURNING *`,
        [id, worker]
      );
      const row = result && result.rows && result.rows[0];
      return row ? mapJob(row) : null;
    },

    async finishJob(id, patch) {
      await ensureTables();
      const current = await this.getJob(id);
      if (!current) return null;
      // 결과 기록에 함께 온 실행 상태 조각(처리안·단계·진행률·승인 시각)은 payload 칸에 이어 붙인다.
      const merged = { ...(current.payload || {}) };
      let payloadChanged = false;
      for (const key of JOB_PAYLOAD_KEYS) {
        if (patch[key] !== undefined) { merged[key] = patch[key]; payloadChanged = true; }
      }
      const result = await db.query(
        `UPDATE conv_dispatch_jobs SET status = $2, result_sha256 = COALESCE($3, result_sha256),
           result_name = COALESCE($4, result_name), result_summary = COALESCE($5, result_summary),
           result_url = COALESCE($6, result_url), error = COALESCE($7, error),
           finished_at = NOW(), worker = COALESCE($8, worker),
           payload = COALESCE($9, payload)
         WHERE id = $1 RETURNING *`,
        [id, patch.status, patch.result_sha256, patch.result_name, patch.result_summary,
          patch.result_url, patch.error, patch.worker, payloadChanged ? JSON_TEXT(merged) : null]
      );
      const row = result && result.rows && result.rows[0];
      return row ? mapJob(row) : null;
    },

    async markSent(id, { state, reason }) {
      await ensureTables();
      // 보내지 못했으면 'sent'로 바꾸지 않는다(화면의 '전달됨' 스탬프가 거짓이 되면 안 된다).
      // 승인 대기(awaiting_approval)도 '보냄'이 아니다 — 사람이 승인해야 실제로 올라간다.
      const result = await db.query(
        `UPDATE conv_dispatch_jobs SET status = CASE WHEN $2 = 'blocked' THEN 'done'
             WHEN $2 = 'awaiting_approval' THEN 'awaiting_approval' ELSE 'sent' END,
           sent_at = CASE WHEN $2 IN ('blocked', 'awaiting_approval') THEN sent_at ELSE NOW() END,
           send_state = $2, send_reason = $3
         WHERE id = $1 RETURNING *`,
        [id, state, reason]
      );
      const row = result && result.rows && result.rows[0];
      return row ? mapJob(row) : null;
    },

    // 승인 대기 작업을 사람이 승인(→ 다시 큐에 넣어 올리기만 하는 작업으로) / 거절(→ 취소).
    // 승인해도 AI를 다시 돌리지 않는다(send_only=true) — 이미 만든 결과 파일을 그대로 올린다.
    // 봇 처리안(kind='bot')은 이 길로 승인할 수 없다 — queued 가 되면 운영 PC 일꾼이 가져가 실제로 보낸다.
    // 봇의 모의 승인은 /jobs/:id/result 로 상태만 approved 로 바꾼다(bot.js·미니앱).
    async approveJob(id, { approve = true } = {}) {
      await ensureTables();
      const result = await db.query(
        `UPDATE conv_dispatch_jobs SET status = CASE WHEN $2 THEN 'queued' ELSE 'canceled' END,
           send_only = CASE WHEN $2 THEN TRUE ELSE send_only END,
           approved_at = CASE WHEN $2 THEN NOW() ELSE approved_at END,
           send_state = CASE WHEN $2 THEN NULL ELSE 'blocked' END,
           send_reason = CASE WHEN $2 THEN NULL ELSE '승인하지 않음' END
         WHERE id = $1 AND status = 'awaiting_approval' AND kind <> 'bot' RETURNING *`,
        [id, approve !== false]
      );
      const row = result && result.rows && result.rows[0];
      return row ? mapJob(row) : null;
    },
  };
}

function mapJob(row) {
  const payload = parseJson(row.payload) || {};
  return {
    ...payload,
    id: row.id,
    status: row.status,
    kind: row.kind || 'file',
    channel: row.channel,
    room: row.room,
    source_message_id: row.source_message_id,
    media_sha256: row.media_sha256,
    filename: row.filename,
    instruction: row.instruction,
    template_id: row.template_id,
    target_channel: row.target_channel,
    target_room: row.target_room,
    auto_run: Boolean(row.auto_run),
    approval_required: Boolean(row.approval_required),
    approved_at: row.approved_at || payload.approved_at || null,
    send_only: Boolean(row.send_only),
    payload,
    result: row.result_sha256 || row.result_name || row.result_url
      ? { sha256: row.result_sha256, name: row.result_name, summary: row.result_summary, url: row.result_url }
      : null,
    error: row.error,
    worker: row.worker,
    requested_by: row.requested_by,
    requested_at: row.requested_at,
    claimed_at: row.claimed_at,
    finished_at: payload.finished_at || row.finished_at,
    sent_at: row.sent_at,
    send_state: row.send_state,
    send_reason: row.send_reason,
  };
}

/** 작업 만들 때 함께 저장할 실행 상태 조각만 골라 JSON 글자로 만든다(너무 크면 자른다). */
function payloadText(job = {}) {
  const payload = {};
  for (const key of JOB_PAYLOAD_KEYS) if (job[key] !== undefined) payload[key] = job[key];
  if (!Object.keys(payload).length) return null;
  const text = JSON_TEXT(payload);
  if (text.length <= PAYLOAD_MAX_TEXT) return text;
  return JSON_TEXT({ ...payload, logs: (payload.logs || []).slice(-20), action_state: {} });
}

// ─── 입력 검사 (화면과 워커가 서로 다른 말을 쓰지 않게 한 곳에서) ───────────────
function normalizeWatch(input) {
  if (!Array.isArray(input)) return { error: 'watch must be an array' };
  const rooms = [];
  const seen = new Set();
  for (const row of input.slice(0, MAX_WATCH)) {
    if (!row || typeof row !== 'object') continue;
    const room = clean(row.room, 200);
    if (!room) continue;
    const channel = CHANNELS.includes(String(row.channel)) ? String(row.channel) : 'kakao';
    const key = `${channel}|${room}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rooms.push({ channel, room });
  }
  return { rooms };
}

function normalizeLabels(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'labels must be an object' };
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (!key.includes('|') || key.length > 240) continue;
    const label = clean(value, MAX_LABEL);
    if (label) out[key] = label;
  }
  return { labels: out };
}

function localAt(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

function createConvDispatchRouter({
  getDb,
  adminOk = null,
  store = null,
  importTokenSha256 = process.env.CONV_DISPATCH_TOKEN_SHA256
    || process.env.MESSENGER_IMPORT_TOKEN_SHA256
    || process.env.KAKAO_IMPORT_TOKEN_SHA256
    || '996dbe719828cdc0d926df282b256d5d8e7d7734a489384907493532a1e93b17',
  now = () => new Date(),
} = {}) {
  const router = express.Router();
  let cachedStore = store;

  function getStore() {
    if (!cachedStore) {
      const db = getDb && getDb();
      if (!db || !db.query) return null;
      cachedStore = createStore(db);
    }
    return cachedStore;
  }

  async function isAdmin(req) {
    if (typeof adminOk !== 'function') return false;
    try { return (await adminOk(req)) === 0; } catch { return false; }
  }

  async function requireToken(req, res, next) {
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const provided = bearer || String(req.headers['x-conv-dispatch-token'] || '');
    if (provided) {
      const providedBytes = crypto.createHash('sha256').update(provided).digest();
      const expectedBytes = Buffer.from(String(importTokenSha256 || ''), 'hex');
      if (expectedBytes.length === providedBytes.length && crypto.timingSafeEqual(expectedBytes, providedBytes)) return next();
    }
    if (bearer && await isAdmin(req)) return next();
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const guard = async (req, res, next) => {
    if (!getStore()) return res.status(503).json({ error: 'DB not available' });
    return requireToken(req, res, next);
  };

  // ── 상태: 방 표시 이름 · 감시 방 · 기본 대상 ────────────────────────────────
  router.get('/state', guard, async (req, res) => {
    try {
      const state = await getStore().readState();
      res.set('Cache-Control', 'no-store');
      res.json({
        ok: true,
        labels: state.labels || {},
        watch: state.watch || { saved: false, rooms: [] },
        target_room: state.target_room || '',
        target_pinned: Boolean(state.target_pinned),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 한 번에 여러 값을 바꿀 때(관제 탭이 처음 열리며 기본값을 채우는 경우) — 보낸 키만 바뀐다.
  router.patch('/state', guard, async (req, res) => {
    try {
      const body = req.body || {};
      const s = getStore();
      const changed = [];
      if (body.labels !== undefined) {
        const n = normalizeLabels(body.labels);
        if (n.error) return res.status(400).json({ error: n.error });
        await s.writeState('labels', n.labels);
        changed.push('labels');
      }
      if (body.watch !== undefined) {
        const n = normalizeWatch(Array.isArray(body.watch) ? body.watch : body.watch && body.watch.rooms);
        if (n.error) return res.status(400).json({ error: n.error });
        await s.writeState('watch', { saved: n.rooms.length > 0, rooms: n.rooms });
        changed.push('watch');
      }
      if (body.target_room !== undefined) {
        const room = clean(body.target_room, 200);
        if (!room) return res.status(400).json({ error: 'target_room required' });
        await s.writeState('target_room', room);
        changed.push('target_room');
      }
      if (body.target_pinned !== undefined) {
        if (!isBool(body.target_pinned)) return res.status(400).json({ error: 'target_pinned must be boolean' });
        await s.writeState('target_pinned', body.target_pinned);
        changed.push('target_pinned');
      }
      if (!changed.length) return res.status(400).json({ error: 'nothing to change' });
      res.json({ ok: true, changed });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 방 표시 이름 하나 — 별칭은 방 하나만 바꾸는 일이 잦아 따로 둔다(다른 방 별칭을 덮어쓰지 않는다).
  router.post('/label', guard, async (req, res) => {
    try {
      const body = req.body || {};
      const room = clean(body.room, 200);
      const channel = CHANNELS.includes(String(body.channel)) ? String(body.channel) : 'kakao';
      let label = clean(body.label, MAX_LABEL);
      if (body.reset === true) label = '';
      if (!room) return res.status(400).json({ error: 'room required' });
      if (label && label === room) label = '';
      const s = getStore();
      const state = await s.readState();
      const labels = { ...(state.labels || {}) };
      const key = `${channel}|${room}`;
      if (label) labels[key] = label; else delete labels[key];
      await s.writeState('labels', labels);
      res.json({ ok: true, channel, room, label, display: label || room, labels });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── 번역 캐시: 같은 문장은 두 화면이 같은 한국어를 본다 ─────────────────────
  router.get('/trans', guard, async (req, res) => {
    try {
      const raw = String(req.query.h || '');
      const hashes = raw.split(',').map((h) => h.trim()).filter((h) => SHA256_HEX.test(h)).slice(0, MAX_TRANS_BATCH);
      const items = await getStore().getTrans(hashes);
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, items });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/trans', guard, async (req, res) => {
    try {
      const body = req.body || {};
      if (!Array.isArray(body.items)) return res.status(400).json({ error: 'items array required' });
      const items = [];
      for (const row of body.items.slice(0, MAX_TRANS_BATCH)) {
        if (!row || typeof row !== 'object') continue;
        const h = String(row.h || '').trim().toLowerCase();
        const ko = clean(row.ko, MAX_TEXT);
        if (!SHA256_HEX.test(h) || !ko) continue;
        items.push({ h, ko, lang: clean(row.lang, 16) });
      }
      const saved = await getStore().putTrans(items);
      res.json({ ok: true, saved });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── 발송 이력('전달됨' 스탬프) ────────────────────────────────────────────
  router.get('/history', guard, async (req, res) => {
    try {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 40, 1), 100);
      const history = await getStore().listHistory(limit);
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, history });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/history', guard, async (req, res) => {
    try {
      const body = req.body || {};
      const room = clean(body.room, 200);
      const text = clean(body.text, MAX_TEXT);
      if (!room || !text) return res.status(400).json({ error: 'room and text required' });
      const entry = {
        at: clean(body.at, 20) || localAt(now()),
        channel: CHANNELS.includes(String(body.channel)) ? String(body.channel) : 'kakao',
        room,
        kind: clean(body.kind, 20) || 'forward',
        text,
        state: clean(body.state, 20) || 'sent',
        reason: clean(body.reason, 120),
        request_id: clean(body.request_id, 80),
        source_ids: Array.isArray(body.source_ids) ? body.source_ids.slice(0, 5).map((x) => clean(x, 80)) : [],
        actor: clean(body.actor, 80),
      };
      const id = await getStore().addHistory(entry);
      res.json({ ok: true, id, entry });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── 작업 명령 템플릿(버튼) ─────────────────────────────────────────────────
  router.get('/templates', guard, async (req, res) => {
    try {
      const templates = await getStore().listTemplates({ includeDeleted: req.query.includeDeleted === '1' });
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, templates });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.put('/templates', guard, async (req, res) => {
    try {
      const body = req.body || {};
      const s = getStore();
      const existing = await s.listTemplates({ includeDeleted: true });
      const id = clean(body.id, 60) || `tpl_${crypto.randomBytes(6).toString('hex')}`;
      const label = clean(body.label, 40);
      const instruction = clean(body.instruction, MAX_INSTRUCTION);
      if (!label) return res.status(400).json({ error: 'label required' });
      if (!instruction) return res.status(400).json({ error: 'instruction required' });
      if (!existing.some((t) => t.id === id) && existing.filter((t) => !t.deleted).length >= MAX_TEMPLATES) {
        return res.status(409).json({ error: `templates limit ${MAX_TEMPLATES}` });
      }
      const matchRule = body.match_rule && typeof body.match_rule === 'object' ? {
        channels: Array.isArray(body.match_rule.channels)
          ? body.match_rule.channels.filter((c) => CHANNELS.includes(c)).slice(0, 5) : [],
        rooms: Array.isArray(body.match_rule.rooms) ? body.match_rule.rooms.slice(0, 20).map((r) => clean(r, 200)).filter(Boolean) : [],
        extensions: Array.isArray(body.match_rule.extensions)
          ? body.match_rule.extensions.map((e) => clean(e, 8).toLowerCase().replace(/^\./, '')).filter(Boolean).slice(0, 12) : [],
        subject_contains: clean(body.match_rule.subject_contains, 120),
      } : {};
      const template = {
        id,
        label,
        instruction,
        target_channel: CHANNELS.includes(String(body.target_channel)) ? String(body.target_channel) : 'kakao',
        target_room: clean(body.target_room, 200),
        auto_run: body.auto_run === true,
        send_without_approval: body.send_without_approval === true,
        match_rule: matchRule,
        owner: clean(body.owner, 80),
      };
      await s.putTemplate(template);
      res.json({ ok: true, template });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/templates/:id', guard, async (req, res) => {
    try {
      const deleted = await getStore().deleteTemplate(clean(req.params.id, 60));
      if (!deleted) return res.status(404).json({ error: 'not found' });
      res.json({ ok: true, id: req.params.id });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── 파일·이미지 → AI 작업 지시 큐 ───────────────────────────────────────────
  router.post('/jobs', guard, async (req, res) => {
    try {
      const body = req.body || {};
      const instruction = clean(body.instruction, MAX_INSTRUCTION);
      const sourceMessageId = clean(body.source_message_id, 80);
      const mediaSha = clean(body.media_sha256, 64).toLowerCase();
      const targetRoom = clean(body.target_room, 200);
      if (!instruction) return res.status(400).json({ error: 'instruction required' });
      // 파일 작업은 '어느 글의 첨부'인지가 있어야 하고, 글 답장/전달(kind='send')은 본문만 있으면 된다.
      if (!sourceMessageId && body.kind !== 'send') return res.status(400).json({ error: 'source_message_id required' });
      if (mediaSha && !SHA256_HEX.test(mediaSha)) return res.status(400).json({ error: 'bad media_sha256' });
      if (!targetRoom) return res.status(400).json({ error: 'target_room required' });
      const job = {
        id: `job_${crypto.randomBytes(8).toString('hex')}`,
        // 봇 처리안(kind='bot')은 자기 종류 그대로 보관한다 — 'file' 로 바꾸면 화면의 「봇 처리」 창이 처리안을 못 찾는다.
        kind: body.kind === 'send' ? 'send' : (body.kind === 'action' ? 'action' : (body.kind === 'bot' ? 'bot' : 'file')),
        // 실행 작업(kind='action')은 화면이 단계를 밀어 주므로 'awaiting_run' 으로 태어난다 — 워커가 가져가지 않는다.
        status: body.status,
        channel: CHANNELS.includes(String(body.channel)) ? String(body.channel) : 'kakao',
        room: clean(body.room, 200),
        source_message_id: sourceMessageId,
        media_sha256: mediaSha || null,
        filename: clean(body.filename, 200),
        instruction,
        template_id: clean(body.template_id, 60),
        target_channel: CHANNELS.includes(String(body.target_channel)) ? String(body.target_channel) : 'kakao',
        target_room: targetRoom,
        auto_run: body.auto_run === true,
        // '승인 후 업로드' — 요청이 명시하면 그대로, 아니면 자동 실행(auto_run)만 승인을 거친다.
        approval_required: body.approval_required === undefined
          ? body.auto_run === true
          : body.approval_required === true,
        requested_by: clean(body.requested_by, 80),
      };
      // 실행 상태 조각(단계·진행률·로그·승인)은 같이 저장한다 — 웹·MOYI 가 같은 진행률을 본다.
      for (const key of JOB_PAYLOAD_KEYS) if (body[key] !== undefined) job[key] = body[key];
      const created = await getStore().createJob(job);
      res.status(201).json({ ok: true, job: created });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 실행 작업의 단계·진행률·로그·승인 조각을 한 번에 갱신한다(화면이 한 단계씩 실행할 때 부른다).
  router.post('/jobs/:id/patch', guard, async (req, res) => {
    try {
      const body = (req.body || {}).patch && typeof req.body.patch === 'object' ? req.body.patch : (req.body || {});
      const job = await getStore().patchJob(clean(req.params.id, 80), body);
      if (!job) return res.status(404).json({ error: 'not found' });
      res.json({ ok: true, job });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/jobs', guard, async (req, res) => {
    try {
      const status = JOB_STATUS.includes(String(req.query.status)) ? String(req.query.status) : '';
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
      const jobs = await getStore().listJobs({ status, limit });
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, jobs });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 워커가 큐에서 다음 한 건을 가져간다.
  router.post('/jobs/next', guard, async (req, res) => {
    try {
      const worker = clean((req.body || {}).worker, 60) || 'worker';
      const job = await getStore().claimNextJob(worker);
      res.json({ ok: true, job });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/jobs/:id/claim', guard, async (req, res) => {
    try {
      const worker = clean((req.body || {}).worker, 60) || 'worker';
      const job = await getStore().claimJob(clean(req.params.id, 80), worker);
      if (!job) return res.status(409).json({ error: 'not queued' });
      res.json({ ok: true, job });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/jobs/:id/result', guard, async (req, res) => {
    try {
      const body = req.body || {};
      const requested = String(body.status || '');
      // failed|done 만 받으면 봇 처리안의 awaiting_approval·approved·applied 가 모두 done 으로 덮여 사라진다.
      const status = JOB_RESULT_STATUS.includes(requested) ? requested : 'done';
      const sha = clean(body.result_sha256, 64).toLowerCase();
      if (sha && !SHA256_HEX.test(sha)) return res.status(400).json({ error: 'bad result_sha256' });
      const patch = {
        status,
        result_sha256: sha || null,
        result_name: clean(body.result_name, 200) || null,
        result_summary: clean(body.result_summary, MAX_RESULT_SUMMARY) || null,
        result_url: clean(body.result_url, 500) || null,
        error: status === 'failed' ? (clean(body.error, 500) || 'failed') : null,
        worker: clean(body.worker, 60) || null,
      };
      // 처리안(bot)·단계·진행률·승인 시각도 같은 기록에 남긴다.
      for (const key of JOB_PAYLOAD_KEYS) if (body[key] !== undefined) patch[key] = body[key];
      const job = await getStore().finishJob(clean(req.params.id, 80), patch);
      if (!job) return res.status(404).json({ error: 'not found' });
      res.json({ ok: true, job });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/jobs/:id/send', guard, async (req, res) => {
    try {
      const body = req.body || {};
      const state = clean(body.state, 20) || 'sent';
      const reason = clean(body.reason, 200);
      if (!['sent', 'pending', 'blocked', 'awaiting_approval'].includes(state)) return res.status(400).json({ error: 'bad state' });
      // 못 보낸 경우도 남긴다 — 보낸 척하지 않고 사유를 기록한다(화면에 '안 됨'으로 뜬다).
      const job = await getStore().markSent(clean(req.params.id, 80), { state, reason });
      if (!job) return res.status(404).json({ error: 'not found' });
      res.json({ ok: true, job });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 사람이 승인 대기 작업을 승인/거절한다(화면의 「승인 후 업로드」 버튼).
  router.post('/jobs/:id/approve', guard, async (req, res) => {
    try {
      const approve = (req.body || {}).approve !== false;
      const job = await getStore().approveJob(clean(req.params.id, 80), { approve });
      if (!job) return res.status(409).json({ error: 'not awaiting approval' });
      res.json({ ok: true, job, approved: approve });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/jobs/:id', guard, async (req, res) => {
    try {
      const job = await getStore().getJob(clean(req.params.id, 80));
      if (!job) return res.status(404).json({ error: 'not found' });
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, job });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}

module.exports = createConvDispatchRouter;
module.exports.createStore = createStore;
module.exports.STATE_KEYS = STATE_KEYS;
module.exports.JOB_STATUS = JOB_STATUS;
module.exports.CHANNELS = CHANNELS;
