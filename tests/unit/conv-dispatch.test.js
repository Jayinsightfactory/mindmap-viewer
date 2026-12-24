'use strict';
/**
 * conv-dispatch.test.js — 「대화 전달 관제」 공용 상태·작업 큐 (2026-12-12)
 *
 * 확인하는 것
 *   1) 자물쇠: 수신 토큰(운영 PC·미니앱) 또는 관리자 토큰만. 그 밖은 401.
 *   2) 상태: 방 별칭은 한 방만 바꿔도 다른 방 별칭이 살아 있다(두 화면이 서로 덮어쓰지 않는다).
 *   3) 번역 캐시: 같은 문장 해시는 한 벌만, 두 화면이 같은 값을 받는다.
 *   4) 작업 큐: 만들기 → 워커가 한 번만 가져감 → 결과 → 목표 방 업로드 표시.
 *   5) 템플릿: 버튼 추가·수정·지우기(지운 것은 목록에서 빠진다).
 *   6) SQL: 표를 만들고, 큐에서 꺼낼 때 조건부 UPDATE(동시에 두 워커가 못 가져감)를 쓴다.
 *
 * HTTP 검사는 저장소의 다른 검사와 같이 node:http 로 직접 한다(테스트용 새 패키지 없음).
 */
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const createRouter = require('../../routes/conv-dispatch');

const TOKEN = 'test-dispatch-token';
const TOKEN_SHA = crypto.createHash('sha256').update(TOKEN).digest('hex');

function memoryStore() {
  const state = new Map();
  const trans = new Map();
  const history = [];
  const templates = new Map();
  const jobs = new Map();
  return {
    state, trans, history, templates, jobs,
    async ensureTables() {},
    async readState() { return Object.fromEntries(state); },
    async writeState(k, v) { state.set(k, v); },
    async getTrans(hashes) {
      const out = {};
      for (const h of hashes) if (trans.has(h)) out[h] = trans.get(h);
      return out;
    },
    async putTrans(items) {
      for (const item of items) trans.set(item.h, { ko: item.ko, lang: item.lang || '' });
      return items.length;
    },
    async listHistory(limit) { return history.slice(-limit).reverse(); },
    async addHistory(entry) { history.push(entry); return history.length; },
    async listTemplates({ includeDeleted = false } = {}) {
      return [...templates.values()].filter((t) => includeDeleted || !t.deleted);
    },
    async putTemplate(t) { templates.set(t.id, { ...t, deleted: false }); return true; },
    async deleteTemplate(id) {
      const t = templates.get(id);
      if (!t || t.deleted) return 0;
      templates.set(id, { ...t, deleted: true });
      return 1;
    },
    async createJob(job) {
      const allowed = ['queued', 'awaiting_run', 'awaiting_approval', 'needs_review', 'running'];
      const row = { ...job, status: allowed.includes(job.status) ? job.status : 'queued', requested_at: new Date().toISOString() };
      jobs.set(job.id, row);
      return { ...row };
    },
    // 실행 작업의 단계·로그·진행률 조각만 덧붙인다(2026-12-15).
    async patchJob(id, patch = {}) {
      const job = jobs.get(id);
      if (!job) return null;
      if (['queued', 'running', 'awaiting_run', 'done', 'awaiting_approval', 'needs_review', 'approved', 'applied', 'sent', 'failed', 'canceled'].includes(String(patch.status))) job.status = patch.status;
      for (const key of ['action', 'action_params', 'action_state', 'steps', 'progress', 'logs', 'stop_requested', 'approved_at', 'approved_by', 'applied_at', 'canceled_at', 'bot', 'engine_mode', 'grade']) {
        if (patch[key] !== undefined) job[key] = patch[key];
      }
      return { ...job };
    },
    async getJob(id) { return jobs.has(id) ? { ...jobs.get(id) } : null; },
    async listJobs({ status, limit = 30 }) {
      return [...jobs.values()].filter((j) => !status || j.status === status)
        .slice(-limit).reverse().map((j) => ({ ...j }));
    },
    async claimNextJob(worker) {
      const next = [...jobs.values()].filter((j) => j.status === 'queued')
        .sort((a, b) => String(a.requested_at).localeCompare(String(b.requested_at)))[0];
      if (!next) return null;
      next.status = 'running';
      next.worker = worker;
      return { ...next };
    },
    async claimJob(id, worker) {
      const job = jobs.get(id);
      if (!job || job.status !== 'queued') return null;
      job.status = 'running';
      job.worker = worker;
      return { ...job };
    },
    async finishJob(id, patch) {
      const job = jobs.get(id);
      if (!job) return null;
      Object.assign(job, patch);
      job.result = patch.result_sha256 ? { sha256: patch.result_sha256, name: patch.result_name, summary: patch.result_summary } : null;
      return { ...job };
    },
    async markSent(id, { state: sendState, reason }) {
      const job = jobs.get(id);
      if (!job) return null;
      job.status = sendState === 'blocked' ? 'done' : sendState === 'awaiting_approval' ? 'awaiting_approval' : 'sent';
      job.send_state = sendState;
      job.send_reason = reason;
      return { ...job };
    },
    async approveJob(id, { approve = true } = {}) {
      const job = jobs.get(id);
      if (!job || job.status !== 'awaiting_approval' || job.kind === 'bot') return null;
      if (approve === false) {
        job.status = 'canceled';
        job.send_state = 'blocked';
        job.send_reason = '승인하지 않음';
      } else {
        job.status = 'queued';
        job.send_only = true;
        job.approved_at = new Date().toISOString();
        job.send_state = null;
      }
      return { ...job };
    },
  };
}

function serverWith(store, extra = {}) {
  const app = express();
  app.use(express.json());
  app.use('/api/conv-dispatch', createRouter({
    store, importTokenSha256: TOKEN_SHA, now: () => new Date('2026-12-12T04:00:00Z'), ...extra,
  }));
  const server = http.createServer(app);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function call(server, { method = 'GET', path, token = TOKEN, body }) {
  const address = server.address();
  const payload = body === undefined ? '' : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: address.port, path, method,
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch { parsed = null; }
        resolve({ status: res.statusCode, body: parsed || {} });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

const close = (server) => new Promise((resolve) => server.close(resolve));

describe('대화 전달 관제 공용 상태', () => {
  let store;
  let server;
  beforeEach(async () => {
    store = memoryStore();
    server = await serverWith(store);
  });
  afterEach(async () => { await close(server); });

  test('자물쇠 — 토큰이 없으면 401, 수신 토큰이면 통과', async () => {
    expect((await call(server, { path: '/api/conv-dispatch/state', token: '' })).status).toBe(401);
    expect((await call(server, { path: '/api/conv-dispatch/state', token: 'nope' })).status).toBe(401);
    const ok = await call(server, { path: '/api/conv-dispatch/state' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, labels: {}, watch: { saved: false, rooms: [] } });
  });

  test('관리자 토큰(adminOk=0)도 통과한다 — 네노바 웹은 사장님 토큰을 쓴다', async () => {
    const adminServer = await serverWith(store, {
      adminOk: async (req) => (req.headers.authorization === 'Bearer owner' ? 0 : 401),
    });
    const result = await call(adminServer, { path: '/api/conv-dispatch/state', token: 'owner' });
    expect(result.status).toBe(200);
    await close(adminServer);
  });

  test('방 별칭은 한 방만 바꿔도 다른 방 별칭이 남는다', async () => {
    await call(server, { method: 'POST', path: '/api/conv-dispatch/label', body: { channel: 'kakao', room: '수입방', label: '수입' } });
    const second = await call(server, { method: 'POST', path: '/api/conv-dispatch/label', body: { channel: 'whatsapp', room: '[NENOVA] BOGOTA AVIONES', label: '보고타' } });
    expect(second.body.labels).toEqual({ 'kakao|수입방': '수입', 'whatsapp|[NENOVA] BOGOTA AVIONES': '보고타' });
    const cleared = await call(server, { method: 'POST', path: '/api/conv-dispatch/label', body: { channel: 'kakao', room: '수입방', label: '수입방' } });
    expect(cleared.body.labels).toEqual({ 'whatsapp|[NENOVA] BOGOTA AVIONES': '보고타' });
  });

  test('감시 방·기본 대상은 보낸 키만 바뀐다(서로 덮어쓰지 않는다)', async () => {
    await call(server, {
      method: 'PATCH',
      path: '/api/conv-dispatch/state',
      body: { watch: [{ channel: 'kakao', room: '수입방' }, { channel: 'kakao', room: '수입방' }, { channel: 'kakao', room: '영업방' }] },
    });
    const after = await call(server, { method: 'PATCH', path: '/api/conv-dispatch/state', body: { target_room: '수입방' } });
    expect(after.body.changed).toEqual(['target_room']);
    const state = (await call(server, { path: '/api/conv-dispatch/state' })).body;
    expect(state.watch.rooms).toEqual([{ channel: 'kakao', room: '수입방' }, { channel: 'kakao', room: '영업방' }]);
    expect(state.target_room).toBe('수입방');
    expect((await call(server, { method: 'PATCH', path: '/api/conv-dispatch/state', body: {} })).body.error).toBe('nothing to change');
  });

  test('감시 방 상한은 300 — 60방을 넘겨 저장해도 그대로 남고 300방에서 자른다', async () => {
    const many = Array.from({ length: 120 }, (_, i) => ({ channel: 'whatsapp', room: `방 ${i + 1}` }));
    const saved = await call(server, { method: 'PATCH', path: '/api/conv-dispatch/state', body: { watch: many } });
    expect(saved.status).toBe(200);
    expect(saved.body.changed).toEqual(['watch']);
    const state = (await call(server, { path: '/api/conv-dispatch/state' })).body;
    expect(state.watch.rooms).toHaveLength(120);
    expect(state.watch.rooms[119]).toEqual({ channel: 'whatsapp', room: '방 120' });

    const over = Array.from({ length: 330 }, (_, i) => ({ channel: 'kakao', room: `과다 ${i + 1}` }));
    await call(server, { method: 'PATCH', path: '/api/conv-dispatch/state', body: { watch: over } });
    const capped = (await call(server, { path: '/api/conv-dispatch/state' })).body;
    expect(capped.watch.rooms).toHaveLength(300);
    expect(capped.watch.rooms[299]).toEqual({ channel: 'kakao', room: '과다 300' });
  });

  test('번역 캐시 — 같은 문장 해시는 한 벌, 두 화면이 같은 값을 받는다', async () => {
    const h = crypto.createHash('sha256').update('Hola').digest('hex');
    await call(server, {
      method: 'POST', path: '/api/conv-dispatch/trans',
      body: { items: [{ h, ko: '안녕하세요', lang: 'es' }, { h: 'bad', ko: '무시' }] },
    });
    const got = await call(server, { path: `/api/conv-dispatch/trans?h=${h},ffff` });
    expect(got.body.items).toEqual({ [h]: { ko: '안녕하세요', lang: 'es' } });
  });

  test('작업 큐 — 만들기 → 한 번만 가져감 → 결과 → 목표 방 업로드', async () => {
    const created = await call(server, {
      method: 'POST', path: '/api/conv-dispatch/jobs',
      body: {
        channel: 'wechat', room: 'Cloud 대행 云研一韩国发货', source_message_id: 'm-1',
        media_sha256: 'a'.repeat(64), filename: '48-2.xlsx',
        instruction: '품목·수량을 도착원가 표로 정리해', target_channel: 'kakao', target_room: '수입방',
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.job.status).toBe('queued');
    expect(created.body.job.kind).toBe('file');

    const first = await call(server, { method: 'POST', path: '/api/conv-dispatch/jobs/next', body: { worker: 'ops-pc' } });
    expect(first.body.job.id).toBe(created.body.job.id);
    expect(first.body.job.status).toBe('running');
    const second = await call(server, { method: 'POST', path: '/api/conv-dispatch/jobs/next', body: { worker: 'office-pc' } });
    expect(second.body.job).toBe(null);

    const resultSha = 'b'.repeat(64);
    const done = await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/result`,
      body: { status: 'done', result_sha256: resultSha, result_name: '48-2-도착원가.xlsx', result_summary: '48-2차 12줄 정리' },
    });
    expect(done.body.job.status).toBe('done');
    expect(done.body.job.result.sha256).toBe(resultSha);

    const sent = await call(server, { method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/send`, body: { state: 'sent' } });
    expect(sent.body.job.status).toBe('sent');

    const list = await call(server, { path: '/api/conv-dispatch/jobs?status=sent' });
    expect(list.body.jobs).toHaveLength(1);
  });

  test('글 답장(send)은 첨부 없이도 큐에 들어간다', async () => {
    const created = await call(server, {
      method: 'POST', path: '/api/conv-dispatch/jobs',
      body: { kind: 'send', channel: 'kakao', room: '수입방', instruction: '확인했습니다', target_room: '수입방' },
    });
    expect(created.status).toBe(201);
    expect(created.body.job.kind).toBe('send');
  });

  test('승인 후 업로드 — 자동 실행 결과는 승인 대기로 멈추고, 승인해야 올라간다', async () => {
    const created = await call(server, {
      method: 'POST', path: '/api/conv-dispatch/jobs',
      body: {
        channel: 'wechat', room: 'Cloud 대행 云研一韩国发货', source_message_id: 'm-9',
        media_sha256: 'c'.repeat(64), filename: '50-2.xlsx', instruction: '도착원가로 정리해',
        target_channel: 'kakao', target_room: '수입방', auto_run: true,
      },
    });
    expect(created.body.job.approval_required).toBe(true);

    const claimed = await call(server, { method: 'POST', path: '/api/conv-dispatch/jobs/next', body: { worker: 'ops-pc' } });
    expect(claimed.body.job.id).toBe(created.body.job.id);
    await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/result`,
      body: { status: 'done', result_sha256: 'd'.repeat(64), result_name: '50-2-도착원가.xlsx' },
    });
    const waiting = await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/send`,
      body: { state: 'awaiting_approval', reason: '승인 후 업로드' },
    });
    expect(waiting.body.job.status).toBe('awaiting_approval');
    expect(waiting.body.job.send_state).toBe('awaiting_approval');
    expect(waiting.body.job.sent_at).toBeUndefined();

    // 승인 전에는 워커가 다시 가져가지 않는다.
    expect((await call(server, { method: 'POST', path: '/api/conv-dispatch/jobs/next', body: { worker: 'ops-pc' } })).body.job).toBe(null);

    const approved = await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/approve`, body: { approve: true },
    });
    expect(approved.body.job.status).toBe('queued');
    expect(approved.body.job.send_only).toBe(true);

    // 승인 뒤에는 '올리기만 하는' 작업으로 한 번 더 가져간다(AI를 다시 돌리지 않는다).
    const again = await call(server, { method: 'POST', path: '/api/conv-dispatch/jobs/next', body: { worker: 'ops-pc' } });
    expect(again.body.job.id).toBe(created.body.job.id);
    expect(again.body.job.send_only).toBe(true);
    const sent = await call(server, { method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/send`, body: { state: 'sent' } });
    expect(sent.body.job.status).toBe('sent');

    // 실행 작업(입고·도착원가·지출결의서) — 단계·진행률·로그가 같이 저장되고, 워커가 가져가지 않는다.
    const act = await call(server, {
      method: 'POST', path: '/api/conv-dispatch/jobs',
      body: {
        kind: 'action', status: 'awaiting_run', channel: 'kakao', room: '수입방',
        source_message_id: 'm-10', media_sha256: 'e'.repeat(64), filename: '50-2 인보이스.xlsx',
        instruction: '입고 올려줘', target_channel: 'kakao', target_room: '수입방',
        action: 'stock_in', action_params: { orderYear: '2026' },
        steps: [{ key: 'collect', label: '첨부 받기', state: 'running' }, { key: 'preview', label: '엑셀 판독', state: 'pending' }],
        progress: { total: 2, done: 0, percent: 0, stage: 'collect', stage_label: '첨부 받기', stopped_at: '', can_resume: false },
        logs: [{ at: '2026-12-15T01:00:00.000Z', line: '전산 입고 업로드 — 시작' }],
      },
    });
    expect(act.status).toBe(201);
    expect(act.body.job.kind).toBe('action');
    expect(act.body.job.status).toBe('awaiting_run');
    expect(act.body.job.action).toBe('stock_in');
    expect(act.body.job.steps).toHaveLength(2);
    expect(act.body.job.progress.percent).toBe(0);
    expect(act.body.job.logs[0].line).toContain('시작');

    // 실행 작업은 queued 가 아니므로 워커가 가져가지 않는다(화면이 한 단계씩 민다).
    const none = await call(server, { method: 'POST', path: '/api/conv-dispatch/jobs/next', body: { worker: 'ops-pc' } });
    expect(none.body.job).toBe(null);

    // 한 단계 실행 → 진행률·단계 갱신이 그대로 남는다.
    const patched = await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${act.body.job.id}/patch`,
      body: {
        status: 'running',
        steps: [{ key: 'collect', label: '첨부 받기', state: 'done' }, { key: 'preview', label: '엑셀 판독', state: 'running' }],
        progress: { total: 2, done: 1, percent: 50, stage: 'preview', stage_label: '엑셀 판독', stopped_at: '', can_resume: false },
        logs: [{ at: '2026-12-15T01:00:00.000Z', line: '전산 입고 업로드 — 시작' }, { at: '2026-12-15T01:00:05.000Z', line: '첨부를 받았습니다' }],
        action_state: { attachment: { name: '50-2 인보이스.xlsx', bytes: 1234 } },
      },
    });
    expect(patched.status).toBe(200);
    expect(patched.body.job.progress.percent).toBe(50);
    expect(patched.body.job.logs).toHaveLength(2);
    expect(patched.body.job.action_state.attachment.bytes).toBe(1234);
    expect(patched.body.job.action).toBe('stock_in');

    const view = await call(server, { path: `/api/conv-dispatch/jobs/${act.body.job.id}` });
    expect(view.body.job.progress.stage).toBe('preview');
  });

  test('봇 처리안 — kind=bot·처리안·단계가 보관되고 awaiting_approval 이 done 으로 덮이지 않는다', async () => {
    const proposal = {
      action: 'order_add', confidence: 0.6, week: '52-2',
      items: [{ name: '폴림니아', qty: 10, unit: '박스', action: '추가' }], needsCheck: [],
    };
    const steps = [
      { key: 'collect', label: '글 모으기', state: 'done', at: null, detail: '글 1건' },
      { key: 'read', label: '판독', state: 'done', at: null, detail: '규칙 판독 완료' },
      { key: 'match', label: '전산 키 대조', state: 'pending', at: null, detail: '' },
    ];
    const progress = { total: 5, done: 2, percent: 40, stage: 'match', stage_label: '전산 키 대조', stopped_at: '', can_resume: false };
    const created = await call(server, {
      method: 'POST', path: '/api/conv-dispatch/jobs',
      body: {
        kind: 'bot', status: 'awaiting_approval', channel: 'kakao', room: '영업방',
        source_message_id: 'm-20', instruction: '52-2 콜 카네이션 발주 추가',
        target_channel: 'kakao', target_room: '영업방', approval_required: true,
        bot: proposal, steps, progress, engine_mode: 'rules',
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.job.kind).toBe('bot');
    expect(created.body.job.status).toBe('awaiting_approval');
    expect(created.body.job.bot.action).toBe('order_add');
    expect(created.body.job.engine_mode).toBe('rules');
    expect(created.body.job.steps[1].state).toBe('done');
    expect(created.body.job.progress.percent).toBe(40);

    // 봇 처리안은 워커가 가져가지 않는다(queued 가 아니다).
    expect((await call(server, { method: 'POST', path: '/api/conv-dispatch/jobs/next', body: { worker: 'ops-pc' } })).body.job).toBe(null);

    // 일반 승인 주소(/jobs/:id/approve)는 봇 처리안을 queued 로 바꾸지 못한다(409).
    const blockedApprove = await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/approve`, body: { approve: true },
    });
    expect(blockedApprove.status).toBe(409);
    expect((await call(server, { path: `/api/conv-dispatch/jobs/${created.body.job.id}` })).body.job.status).toBe('awaiting_approval');
    expect((await call(server, { method: 'POST', path: '/api/conv-dispatch/jobs/next', body: { worker: 'ops-pc' } })).body.job).toBe(null);

    // 결과 기록으로 단계를 마저 채워도 awaiting_approval 이 done 으로 바뀌지 않고 처리안이 남는다.
    const saved = await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/result`,
      body: { worker: 'bot', status: 'awaiting_approval', bot: { ...proposal, confidence: 0.7 }, steps, progress },
    });
    expect(saved.body.job.status).toBe('awaiting_approval');
    expect(saved.body.job.bot.confidence).toBe(0.7);
    expect(saved.body.job.steps.find((s) => s.key === 'collect').state).toBe('done');
    expect(saved.body.job.progress.percent).toBe(40);

    // 전산 대조 채점(grade)은 payload 에 덧붙어 최상위 job.grade 로 읽힌다.
    const graded = await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/patch`,
      body: { patch: { grade: { verdict: '정답', checked_at: '2026-12-21T12:00:00.000Z', reason: '분배 변동 이력 일치' } } },
    });
    expect(graded.status).toBe(200);
    expect(graded.body.job.grade.verdict).toBe('정답');
    expect(graded.body.job.status).toBe('awaiting_approval');

    // 승인 → approved(승인 시각 보관), 반영 → applied.
    const approved = await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/result`,
      body: { worker: 'bot', status: 'approved', approved_at: '2026-12-21T10:00:00.000Z', approved_by: 'owner', steps, progress },
    });
    expect(approved.body.job.status).toBe('approved');
    expect(approved.body.job.approved_at).toBe('2026-12-21T10:00:00.000Z');
    const applied = await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/result`,
      body: { worker: 'bot', status: 'applied', applied_at: '2026-12-21T10:01:00.000Z', steps, progress },
    });
    expect(applied.body.job.status).toBe('applied');
    expect(applied.body.job.bot.action).toBe('order_add');
    const listed = await call(server, { path: '/api/conv-dispatch/jobs?status=applied' });
    expect(listed.body.jobs).toHaveLength(1);
  });

  test('승인 대기 작업을 거절하면 취소되고, 승인 대기가 아니면 승인 주소는 409', async () => {
    const created = await call(server, {
      method: 'POST', path: '/api/conv-dispatch/jobs',
      body: { source_message_id: 'm-10', instruction: '정리해', target_room: '수입방', auto_run: true },
    });
    const bad = await call(server, { method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/approve`, body: { approve: true } });
    expect(bad.status).toBe(409);
    await call(server, { method: 'POST', path: '/api/conv-dispatch/jobs/next', body: { worker: 'ops-pc' } });
    await call(server, { method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/result`, body: { status: 'done', result_name: 'x.xlsx' } });
    await call(server, { method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/send`, body: { state: 'awaiting_approval' } });
    const rejected = await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/approve`, body: { approve: false },
    });
    expect(rejected.body.job.status).toBe('canceled');
    expect((await call(server, { path: '/api/conv-dispatch/jobs?status=canceled' })).body.jobs).toHaveLength(1);
  });

  test('사람이 직접 누른 작업은 바로 올라간다(승인 대기 없음)', async () => {
    const created = await call(server, {
      method: 'POST', path: '/api/conv-dispatch/jobs',
      body: { source_message_id: 'm-11', instruction: '정리해', target_room: '수입방' },
    });
    expect(created.body.job.approval_required).toBe(false);
  });

  test('못 보낸 작업은 전달됨으로 바꾸지 않는다', async () => {
    const created = await call(server, {
      method: 'POST', path: '/api/conv-dispatch/jobs',
      body: { source_message_id: 'm-2', instruction: '정리해', target_room: '수입방' },
    });
    await call(server, { method: 'POST', path: '/api/conv-dispatch/jobs/next', body: { worker: 'ops-pc' } });
    await call(server, { method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/result`, body: { status: 'done', result_name: 'x.xlsx' } });
    const blocked = await call(server, {
      method: 'POST', path: `/api/conv-dispatch/jobs/${created.body.job.id}/send`,
      body: { state: 'blocked', reason: '카톡은 평일 09:00~20:00에만 발송됩니다' },
    });
    expect(blocked.body.job.status).toBe('done');
    expect(blocked.body.job.send_state).toBe('blocked');
  });

  test('작업 지시가 없거나 목표 방이 없으면 만들지 않는다', async () => {
    expect((await call(server, {
      method: 'POST', path: '/api/conv-dispatch/jobs', body: { source_message_id: 'm-3', target_room: '수입방' },
    })).body.error).toBe('instruction required');
    expect((await call(server, {
      method: 'POST', path: '/api/conv-dispatch/jobs', body: { source_message_id: 'm-3', instruction: '정리', target_room: '' },
    })).body.error).toBe('target_room required');
  });

  test('템플릿 — 버튼을 만들고 고치고 지운다(지운 버튼은 목록에서 빠진다)', async () => {
    const made = await call(server, {
      method: 'PUT', path: '/api/conv-dispatch/templates',
      body: { label: '도착원가 정리 → 수입방', instruction: '첨부 엑셀을 도착원가 표로 정리해', target_room: '수입방', auto_run: true, match_rule: { extensions: ['xlsx'] } },
    });
    const id = made.body.template.id;
    expect(id).toMatch(/^tpl_/);
    expect(made.body.template.auto_run).toBe(true);

    const updated = await call(server, {
      method: 'PUT', path: '/api/conv-dispatch/templates',
      body: { id, label: '도착원가 정리 → 수입방(자동)', instruction: '첨부 엑셀을 도착원가 표로 정리해', target_room: '수입방', auto_run: true },
    });
    expect(updated.body.template.id).toBe(id);
    expect((await call(server, { path: '/api/conv-dispatch/templates' })).body.templates).toHaveLength(1);

    await call(server, { method: 'DELETE', path: `/api/conv-dispatch/templates/${id}` });
    expect((await call(server, { path: '/api/conv-dispatch/templates' })).body.templates).toHaveLength(0);
    expect((await call(server, { method: 'DELETE', path: `/api/conv-dispatch/templates/${id}` })).status).toBe(404);
  });

  test('이력 — 보낸 기록을 남기고 최근 것부터 준다', async () => {
    await call(server, {
      method: 'POST', path: '/api/conv-dispatch/history',
      body: { channel: 'kakao', room: '수입방', kind: 'reply', text: '확인했습니다', state: 'sent', source_ids: ['m-1'] },
    });
    const list = await call(server, { path: '/api/conv-dispatch/history' });
    expect(list.body.history[0]).toMatchObject({ room: '수입방', state: 'sent', source_ids: ['m-1'] });
    expect(list.body.history[0].at).toBe('12-12 13:00');
  });
});

describe('대화 전달 관제 SQL 경로', () => {
  function fakeDb(rows = {}) {
    const calls = [];
    return {
      calls,
      query: jest.fn(async (sql, params) => {
        calls.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
        if (/CREATE (TABLE|INDEX)/i.test(sql)) return { rows: [] };
        if (/FROM conv_dispatch_jobs WHERE status = 'queued'/i.test(sql)) return { rows: rows.next || [], rowCount: (rows.next || []).length };
        if (/FROM conv_dispatch_jobs WHERE id/.test(sql)) return { rows: rows.job ? [rows.job] : [] };
        return { rows: [], rowCount: 0 };
      }),
    };
  }

  test('표를 모두 만들고, 큐에서 꺼낼 때 조건부 UPDATE로 한 번만 가져간다', async () => {
    const db = fakeDb({ next: [{ id: 'job_1', status: 'running', instruction: '정리' }] });
    const store = createRouter.createStore(db);
    await store.ensureTables();
    const sqls = db.calls.map((c) => c.sql);
    for (const table of ['conv_dispatch_state', 'conv_dispatch_trans', 'conv_dispatch_history', 'conv_dispatch_templates', 'conv_dispatch_jobs']) {
      expect(sqls.some((s) => s.includes(`CREATE TABLE IF NOT EXISTS ${table}`))).toBe(true);
    }
    const job = await store.claimNextJob('ops-pc');
    expect(job.id).toBe('job_1');
    const claimSql = db.calls.map((c) => c.sql).find((s) => s.includes("UPDATE conv_dispatch_jobs SET status = 'running'"));
    expect(claimSql).toContain("WHERE status = 'queued'");
    expect(claimSql).toContain('RETURNING');
  });

  test('보낸 표시는 blocked일 때 status를 sent로 바꾸지 않는다', async () => {
    const db = fakeDb({ job: { id: 'job_2', status: 'done', send_state: 'blocked' } });
    const store = createRouter.createStore(db);
    await store.markSent('job_2', { state: 'blocked', reason: '시간외' });
    const sql = db.calls.map((c) => c.sql).find((s) => s.includes('UPDATE conv_dispatch_jobs SET status'));
    expect(sql).toContain("WHEN $2 = 'blocked' THEN 'done'");
    expect(sql).toContain("ELSE 'sent'");
  });

  test('실행 작업의 단계·로그는 payload 칸에 통째로 보관된다(웹·MOYI 같은 진행률)', async () => {
    const row = {
      id: 'act_1', status: 'running', kind: 'action', instruction: '입고 올려줘',
      payload: JSON.stringify({
        action: 'stock_in',
        steps: [{ key: 'collect', label: '첨부 받기', state: 'done' }],
        progress: { total: 5, done: 1, percent: 20 },
        logs: [{ at: '2026-12-15T01:00:00.000Z', line: '시작' }],
      }),
    };
    const db = fakeDb({ job: row });
    const store = createRouter.createStore(db);
    await store.ensureTables();
    const ddl = db.calls.map((c) => c.sql).join(' ');
    expect(ddl).toContain('ADD COLUMN IF NOT EXISTS payload TEXT');

    // 읽을 때 payload 조각이 작업 최상위로 펼쳐진다(화면이 job.steps 로 바로 읽는다).
    const job = await store.getJob('act_1');
    expect(job.action).toBe('stock_in');
    expect(job.steps).toHaveLength(1);
    expect(job.progress.percent).toBe(20);
    expect(job.logs[0].line).toBe('시작');
    expect(job.status).toBe('running');

    // 덧붙이기도 payload 로 나간다(다른 칸·기존 단계는 건드리지 않는다).
    await store.patchJob('act_1', {
      status: 'awaiting_approval',
      steps: [{ key: 'collect', label: '첨부 받기', state: 'done' }, { key: 'preview', label: '엑셀 판독', state: 'running' }],
      progress: { total: 5, done: 2, percent: 40 },
    });
    const patchSql = db.calls.map((c) => c.sql).reverse().find((s) => s.startsWith('UPDATE conv_dispatch_jobs SET'));
    expect(patchSql).toContain('payload = $');
    expect(patchSql).toContain('status = $');
  });

  test('결과 기록(finishJob)이 처리안·단계를 payload 칸에 이어 붙인다', async () => {
    const row = {
      id: 'bot_1', status: 'awaiting_approval', kind: 'bot', instruction: '발주 추가',
      payload: JSON.stringify({ bot: { action: 'none' }, engine_mode: 'rules', steps: [{ key: 'collect', state: 'running' }] }),
    };
    const db = fakeDb({ job: row });
    const store = createRouter.createStore(db);
    await store.finishJob('bot_1', {
      status: 'awaiting_approval',
      bot: { action: 'order_add', confidence: 0.6 },
      steps: [{ key: 'collect', state: 'done' }],
      progress: { total: 5, done: 1, percent: 20 },
      worker: 'bot',
    });
    const update = db.calls.find((c) => c.sql.startsWith('UPDATE conv_dispatch_jobs SET status'));
    expect(update.sql).toContain('payload = COALESCE($9, payload)');
    const savedPayload = JSON.parse(update.params[8]);
    expect(savedPayload.bot.action).toBe('order_add');
    expect(savedPayload.engine_mode).toBe('rules');
    expect(savedPayload.steps[0].state).toBe('done');
    expect(savedPayload.progress.percent).toBe(20);
    expect(update.params[1]).toBe('awaiting_approval');
  });

  test('승인 대기 표시도 sent로 바꾸지 않고, 승인은 큐로 되돌린다', async () => {
    const db = fakeDb({ job: { id: 'job_3', status: 'awaiting_approval' } });
    const store = createRouter.createStore(db);
    await store.markSent('job_3', { state: 'awaiting_approval', reason: '승인 후 업로드' });
    const sentSql = db.calls.map((c) => c.sql).find((s) => s.includes('UPDATE conv_dispatch_jobs SET status'));
    expect(sentSql).toContain("WHEN $2 = 'awaiting_approval' THEN 'awaiting_approval'");
    await store.approveJob('job_3', { approve: true });
    const approveSql = db.calls.map((c) => c.sql).find((s) => s.includes('send_only = CASE'));
    expect(approveSql).toContain("status = 'awaiting_approval'");
    expect(approveSql).toContain('approved_at = CASE');
    expect(approveSql).toContain("kind <> 'bot'");
  });
});
