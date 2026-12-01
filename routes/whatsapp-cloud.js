'use strict';
/**
 * routes/whatsapp-cloud.js — 회사 업무용 WhatsApp 번호를 공식 연결(WhatsApp Business Cloud API)로 받는 통로
 * (2026-12-01 사장님 지시: "둘 다 회사 업무용인데 비지니스 연결 가능하게 해줘", g01·g03)
 *
 * 비공식 도구(개인 번호에 붙이는 방식)는 쓰지 않는다. Meta 가 이 주소로 보내는 알림만 받는다.
 * 기존 WhatsApp Business 앱 번호를 앱 그대로 쓰면서 공식 연결에 붙이는 방식(coexistence)도 같은 알림 모양이다.
 *   - 손님(농장)이 보낸 글:   value.messages[]                → direction 'in'
 *   - 앱에서 직원이 보낸 글: value.smb_message_echoes[]        → direction 'out' (coexistence)
 *   - 연결 때 옛 대화 넘겨받기: value.history[].threads[].messages[] (coexistence 대화 이력)
 *   - 단체방 글은 공식 연결로 오지 않는다(Meta 정책) — 단체방은 기존 내보내기·화면 기록으로 계속 받는다.
 *
 *   GET  /api/whatsapp/webhook   Meta 의 주소 확인(hub.verify_token 이 WHATSAPP_VERIFY_TOKEN 과 같을 때만 hub.challenge 를 돌려줌)
 *   POST /api/whatsapp/webhook   Meta 알림. X-Hub-Signature-256(앱 비밀값 WHATSAPP_APP_SECRET 으로 만든 서명)이 맞을 때만 저장.
 *                                저장 곳 = 해외 메신저 글 표(messenger_messages, channel 'whatsapp', collector 'official-api').
 *                                파일·사진은 내용 대신 "[첨부] 종류·파일 이름 · media:<id>"를 남긴다(내려받기는 7일 안 — 다음 단계).
 *   비밀값이 서버에 없으면 받지 않는다(503). 저장만 하며 답장·발송은 하지 않는다.
 *   주의: server.js 가 이 주소에만 express.raw 를 먼저 걸어 서명 확인용 원본 바이트를 남긴다.
 */
const express = require('express');
const crypto = require('crypto');

const MAX_TEXT = 8000;
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
// 전화번호는 저장하지 않고 끝 4자리만 남긴다(해외 메신저 통로와 같은 규칙).
const maskNo = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 8 ? `번호끝${d.slice(-4)}` : clean(v, 60); };

function textOf(m) {
  const t = m.type;
  if (t === 'text') return { text: clean(m.text && m.text.body, MAX_TEXT), type: 'text' };
  const media = m[t] || {};
  const mediaType = { image: 'image', document: 'file', audio: 'audio', voice: 'audio', video: 'video', sticker: 'image' }[t];
  if (mediaType) {
    const name = clean(media.filename, 200) || t;
    const cap = clean(media.caption, 2000);
    return { text: `[첨부] ${name}${cap ? ' — ' + cap : ''}${media.id ? ' · media:' + clean(media.id, 80) : ''}`, type: mediaType, attachment: name };
  }
  if (t === 'location') return { text: `[위치] ${clean(media.name || '', 120)} ${media.latitude || ''},${media.longitude || ''}`.trim(), type: 'other' };
  if (t === 'interactive' || t === 'button') { const r = m.interactive || m.button || {}; return { text: clean((r.button_reply && r.button_reply.title) || (r.list_reply && r.list_reply.title) || r.text || '[선택]', 500), type: 'other' }; }
  if (t === 'reaction') return { text: `[반응] ${clean(m.reaction && m.reaction.emoji, 10)}`, type: 'system' };
  return { text: `[${clean(t, 30) || '알 수 없음'}]`, type: 'other' };
}

// 알림 한 통 → 저장할 줄들
function rowsFromPayload(payload) {
  const out = [];
  for (const entry of (payload && payload.entry) || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      const business = maskNo(v.metadata && v.metadata.display_phone_number);
      const names = {};
      for (const c of v.contacts || []) names[c.wa_id] = clean(c.profile && c.profile.name, 120);
      const push = (m, direction, peer) => {
        if (!m || !m.id || !m.timestamp) return;
        const body = textOf(m);
        if (!body.text) return;
        const peerName = names[peer] || maskNo(peer);
        out.push({
          external_message_id: clean(m.id, 200),
          chat_id: maskNo(peer),
          chatroom: peerName || '이름 없음',
          sender: direction === 'out' ? `회사(${business})` : peerName,
          direction,
          message: body.text,
          type: body.type,
          attachment_name: body.attachment || null,
          created_at: new Date(Number(m.timestamp) * 1000).toISOString(),
        });
      };
      for (const m of v.messages || []) push(m, 'in', m.from);
      for (const m of v.smb_message_echoes || []) push(m, 'out', m.to);
      for (const h of v.history || []) for (const th of h.threads || []) for (const m of th.messages || []) {
        const fromMe = m.from && v.metadata && String(m.from).replace(/\D/g, '') === String(v.metadata.display_phone_number || '').replace(/\D/g, '');
        push(m, fromMe ? 'out' : 'in', fromMe ? (m.to || th.id) : (m.from || th.id));
      }
    }
  }
  return out;
}

function createWhatsappCloudRouter({ getDb, env = process.env }) {
  const router = express.Router();
  let ready = false;
  async function ensureTables(db) {
    if (ready) return;
    // 표는 해외 메신저 통로(routes/messenger-intake.js)와 같다. 먼저 생겨 있지 않아도 되도록 같은 정의로 만든다.
    await db.query(`CREATE TABLE IF NOT EXISTS messenger_messages (
      id BIGSERIAL PRIMARY KEY, channel TEXT NOT NULL, external_message_id TEXT NOT NULL, chat_id TEXT, chatroom TEXT NOT NULL,
      sender TEXT, direction TEXT, message TEXT, message_type TEXT DEFAULT 'text', attachment_name TEXT, collector TEXT,
      created_at TIMESTAMPTZ NOT NULL, timestamp_approximate BOOLEAN DEFAULT FALSE, imported_at TIMESTAMPTZ DEFAULT NOW())`);
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS uq_messenger_messages_channel_ext ON messenger_messages(channel, external_message_id)');
    ready = true;
  }

  router.get('/webhook', (req, res) => {
    const want = env.WHATSAPP_VERIFY_TOKEN;
    if (!want) return res.status(503).send('not configured');
    if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === want) return res.status(200).send(String(req.query['hub.challenge'] || ''));
    return res.status(403).send('forbidden');
  });

  router.post('/webhook', async (req, res) => {
    const secret = env.WHATSAPP_APP_SECRET;
    if (!secret) return res.status(503).json({ error: 'not configured' });
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
    const sig = String(req.headers['x-hub-signature-256'] || '');
    const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
    const a = Buffer.from(sig), b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'bad signature' });
    let payload;
    try { payload = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'bad json' }); }
    const rows = rowsFromPayload(payload);
    let imported = 0, skipped = 0;
    try {
      const db = getDb();
      if (!db || !db.query) return res.status(503).json({ error: 'DB not available' });
      await ensureTables(db);
      for (const r of rows) {
        const result = await db.query(
          `INSERT INTO messenger_messages (channel, external_message_id, chat_id, chatroom, sender, direction, message, message_type, attachment_name, collector, created_at, timestamp_approximate)
           VALUES ('whatsapp', $1, $2, $3, $4, $5, $6, $7, $8, 'official-api', $9, FALSE)
           ON CONFLICT (channel, external_message_id) DO NOTHING RETURNING id`,
          [r.external_message_id, r.chat_id, r.chatroom, r.sender, r.direction, r.message, r.type, r.attachment_name, r.created_at]);
        if (result && result.rowCount > 0) imported++; else skipped++;
      }
    } catch (e) {
      console.error('[WhatsAppCloud] store error:', e.message);
      return res.status(500).json({ error: 'store failed' }); // Meta 가 다시 보낸다(중복은 ON CONFLICT 로 걸러짐)
    }
    return res.status(200).json({ ok: true, imported, skipped, total: rows.length });
  });

  return router;
}

module.exports = createWhatsappCloudRouter;
module.exports._rowsFromPayload = rowsFromPayload;
