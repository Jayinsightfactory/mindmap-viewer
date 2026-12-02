'use strict';
// 2026-12-02 drive-ingest 과부하 재발 방지 시험: 가짜 서버(로컬 http) + 가상 시계.
// (a) 재시작 뒤 같은 파일 0회 재전송 (b) 429 Retry-After 준수·백필 지수 백오프
// (c) 실시간 파일이 429 3회 뒤에도 대기열에 남아 나중에 전송 (d) 백필 간격·분당 요청 수

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const up = require('../../src/work-file-uploader');
const T = up.__test;

let server, base, vnow, posts, plan, tmp;

function startServer() {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url.startsWith('/api/daemon/nenova-ingest-config')) {
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ enabled: true, url: base, token: 'test-token', userId: 'u1', userName: 'test' }));
      }
      if (req.method === 'POST' && req.url === '/api/work/drive-ingest') {
        let size = 0;
        req.on('data', (c) => { size += c.length; });
        req.on('end', () => {
          posts.push({ at: vnow, size });
          const next = plan.length ? plan.shift() : { status: 200 };
          res.statusCode = next.status;
          if (next.retryAfter !== undefined) res.setHeader('Retry-After', String(next.retryAfter));
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(next.status === 200 ? { success: true, duplicate: false, classification: {} } : { success: false, error: 'busy' }));
        });
        return;
      }
      res.statusCode = 404; res.end('{}');
    });
    server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
}

function makeFiles(dir, n, prefix = '48차 발주') {
  fs.mkdirSync(dir, { recursive: true });
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = path.join(dir, `${prefix}_${i}.xlsx`);
    fs.writeFileSync(p, Buffer.concat([Buffer.from(`file-${prefix}-${i}-`), Buffer.alloc(1500, i % 251)]));
    out.push(p);
  }
  return out;
}

function configure(extra = {}) {
  T.configure({
    serverUrl: base, token: 'orbit-token',
    ledgerPath: path.join(tmp, '.orbit', 'drive-upload-ledger.json'),
    markPath: path.join(tmp, '.orbit', 'drive-backfill-done.json'),
    roots: [path.join(tmp, 'Desktop')],
    now: () => vnow,
    sleep: async (ms) => { vnow += ms; },
    random: () => 0,
    ...extra,
  });
}

function perMinute(list) {
  if (!list.length) return { max: 0, avg: 0 };
  let max = 0;
  for (let i = 0, j = 0; i < list.length; i++) {
    while (list[i].at - list[j].at >= 60000) j++;
    max = Math.max(max, i - j + 1);
  }
  const spanMin = Math.max(1, (list[list.length - 1].at - list[0].at) / 60000);
  return { max, avg: +(list.length / spanMin).toFixed(2) };
}

beforeAll(startServer);
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  vnow = 1_000_000; posts = []; plan = [];
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-throttle-'));
  T.reset();
  configure();
});
afterEach(() => { T.reset(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe('work-file-uploader 과부하 방지', () => {
  test('(a) 재시작(메모리 초기화) 뒤 같은 파일은 0회 재전송, 같은 내용 다른 경로도 0회', async () => {
    makeFiles(path.join(tmp, 'Desktop'), 30);
    const r1 = await up.backfill({ startJitterSec: 0 });
    expect(r1).toMatchObject({ ok: true, attempted: 30, sent: 30, known: 0 });
    expect(posts).toHaveLength(30);
    expect(fs.existsSync(path.join(tmp, '.orbit', 'drive-upload-ledger.json'))).toBe(true);

    // 프로그램 재시작 흉내: 메모리 상태를 모두 버리고 같은 기억 파일로 다시 시작
    T.reset(); configure(); posts = [];
    const r2 = await up.backfill({ startJitterSec: 0 });
    expect(r2).toMatchObject({ ok: true, attempted: 30, sent: 0, known: 30 });
    expect(posts).toHaveLength(0);

    // 같은 내용을 다른 폴더에 복사 → 내용 해시로 알아보고 보내지 않음
    const copy = path.join(tmp, 'Desktop', 'sub', '48차 발주_copy.xlsx');
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(path.join(tmp, 'Desktop', '48차 발주_0.xlsx'), copy);
    expect(await T.upload({ eventType: 'change', filename: path.basename(copy), fullPath: copy }, 0, { kind: 'realtime' })).toBe('known');
    expect(posts).toHaveLength(0);

    // 파일이 실제로 바뀌면 다시 보낸다
    const f0 = path.join(tmp, 'Desktop', '48차 발주_0.xlsx');
    fs.appendFileSync(f0, 'changed');
    expect(await T.upload({ eventType: 'change', filename: path.basename(f0), fullPath: f0 }, 0, { kind: 'realtime' })).toBe('sent');
    expect(posts).toHaveLength(1);
  });

  test('(a-2) 기억 파일이 깨져 있어도 멈추지 않고 빈 상태로 시작', async () => {
    const ledger = path.join(tmp, '.orbit', 'drive-upload-ledger.json');
    fs.mkdirSync(path.dirname(ledger), { recursive: true });
    fs.writeFileSync(ledger, '{"v":1,"files":{"x":');
    T.reset(); configure();
    makeFiles(path.join(tmp, 'Desktop'), 2);
    const r = await up.backfill({ startJitterSec: 0 });
    expect(r).toMatchObject({ ok: true, sent: 2 });
    expect(JSON.parse(fs.readFileSync(ledger, 'utf8')).v).toBe(1); // 원자적으로 새로 씀
    expect(fs.readdirSync(path.dirname(ledger)).filter((n) => n.endsWith('.tmp'))).toHaveLength(0);
  });

  test('(b) 429 + Retry-After 준수, 백필은 지수 백오프(20s→40s→80s)', async () => {
    makeFiles(path.join(tmp, 'Desktop'), 2);
    plan = [{ status: 429, retryAfter: 7 }, { status: 429, retryAfter: 7 }, { status: 429, retryAfter: 7 }];
    const r = await up.backfill({ startJitterSec: 0, intervalSec: 20 });
    expect(r).toMatchObject({ ok: true, sent: 2 });
    expect(posts).toHaveLength(5); // 429 3번 + 성공 2번
    const gaps = posts.slice(1).map((p, i) => p.at - posts[i].at);
    expect(gaps[0]).toBeGreaterThanOrEqual(20000); // 첫 429 → 백오프 20s (Retry-After 7s 보다 큼)
    expect(gaps[1]).toBeGreaterThanOrEqual(40000);
    expect(gaps[2]).toBeGreaterThanOrEqual(80000);
    expect(T.state().backfillBackoffMs).toBe(0); // 성공하면 백오프 초기화

    // 실시간도 Retry-After 를 지킨다
    posts = []; plan = [{ status: 429, retryAfter: 9 }];
    const f = makeFiles(path.join(tmp, 'Desktop', 'rt'), 1, '49차 입고')[0];
    expect(await T.upload({ eventType: 'change', filename: path.basename(f), fullPath: f }, 0, { kind: 'realtime' })).toBe('retry');
    const t429 = posts[0].at;
    await T.drainRetries();
    expect(posts).toHaveLength(2);
    expect(posts[1].at - t429).toBeGreaterThanOrEqual(9000);
  });

  test('(c) 실시간 파일은 429를 3번 받아도 버리지 않고 대기열에 남았다가 나중에 전송', async () => {
    const f = makeFiles(path.join(tmp, 'Desktop', 'rt'), 1, '50차 출고')[0];
    const evt = { eventType: 'change', filename: path.basename(f), fullPath: f };
    plan = [{ status: 429, retryAfter: 5 }, { status: 429, retryAfter: 5 }, { status: 429, retryAfter: 5 }, { status: 429, retryAfter: 5 }];
    expect(await T.upload(evt, 0, { kind: 'realtime' })).toBe('retry');
    for (let i = 0; i < 3; i++) await T.drainRetries(); // 예전 코드는 여기서 '포기'(RETRY_MAX=3)
    expect(posts).toHaveLength(4);
    expect(T.retryQueue().size).toBe(1);
    expect(up.getStats().failed).toBe(0);
    await T.drainRetries(); // 서버가 회복
    expect(posts).toHaveLength(5);
    expect(T.retryQueue().size).toBe(0);
    expect(up.getStats().uploaded).toBe(1);
  });

  test('(c-2) 대기열은 72시간 지나면 만료, 500건 상한', async () => {
    const f = makeFiles(path.join(tmp, 'Desktop', 'rt'), 1, '51차 송금')[0];
    plan = [{ status: 503, retryAfter: 5 }];
    await T.upload({ eventType: 'change', filename: path.basename(f), fullPath: f }, 0, { kind: 'realtime', since: vnow - 73 * 3600e3 });
    expect(T.retryQueue().size).toBe(0);
    expect(up.getStats().failed).toBe(1);
  });

  test('(d) 백필 간격 20초(무작위 0~50% 추가), 실시간은 백필을 기다리지 않음 + 1,000개 분당 요청 수', async () => {
    makeFiles(path.join(tmp, 'Desktop'), 10);
    await up.backfill({ startJitterSec: 0 });
    const gaps = posts.slice(1).map((p, i) => p.at - posts[i].at);
    expect(Math.min(...gaps)).toBe(20000);

    // 백필 직후 실시간 파일은 2초 간격만 지키고 바로 나간다
    const f = makeFiles(path.join(tmp, 'Desktop', 'rt'), 1, '52차 운임')[0];
    const last = posts.at(-1).at;
    await T.upload({ eventType: 'change', filename: path.basename(f), fullPath: f }, 0, { kind: 'realtime' });
    expect(posts.at(-1).at - last).toBeLessThanOrEqual(2000);

    // 1,000개 백필(무작위 0.5 → 평균 25초)
    T.reset(); fs.rmSync(path.join(tmp, 'Desktop'), { recursive: true, force: true }); fs.rmSync(path.join(tmp, '.orbit'), { recursive: true, force: true });
    configure({ random: () => 0.5 }); posts = [];
    makeFiles(path.join(tmp, 'Desktop'), 1000);
    const r = await up.backfill({ startJitterSec: 0 });
    expect(r).toMatchObject({ ok: true, sent: 1000 });
    const m = perMinute(posts);
    const durMin = (posts.at(-1).at - posts[0].at) / 60000;
    console.log(`[throttle] 1,000개: 분당 최대 ${m.max}건, 평균 ${m.avg}건, 소요 ${durMin.toFixed(1)}분`);
    expect(m.max).toBeLessThanOrEqual(3);

    // 재시작 후 같은 1,000개 → 0건
    T.reset(); configure({ random: () => 0.5 }); posts = [];
    const r2 = await up.backfill({ startJitterSec: 0 });
    expect(r2).toMatchObject({ ok: true, sent: 0, known: 1000 });
    expect(posts).toHaveLength(0);
    console.log('[throttle] 재시작 후 같은 1,000개 재전송: 0건');
  }, 60000);

  test('서버 설정 backfillPaused 면 백필은 0건, 실시간은 계속', async () => {
    const orig = server.listeners('request')[0];
    server.removeAllListeners('request');
    server.on('request', (req, res) => {
      if (req.method === 'GET') { res.end(JSON.stringify({ enabled: true, url: base, token: 't', backfillPaused: true })); return; }
      orig(req, res);
    });
    try {
      makeFiles(path.join(tmp, 'Desktop'), 3);
      expect(await up.backfill({ startJitterSec: 0 })).toMatchObject({ ok: false, reason: 'paused' });
      expect(posts).toHaveLength(0);
      const f = path.join(tmp, 'Desktop', '48차 발주_0.xlsx');
      expect(await T.upload({ eventType: 'change', filename: path.basename(f), fullPath: f }, 0, { kind: 'realtime' })).toBe('sent');
    } finally { server.removeAllListeners('request'); server.on('request', orig); }
  });

  test('큰 파일(20MB 이상)은 백필 맨 뒤, 최근 10분 안에 429가 있으면 보내지 않고 기다림', async () => {
    const dir = path.join(tmp, 'Desktop');
    fs.mkdirSync(dir, { recursive: true });
    const big = path.join(dir, '48차 발주_big.zip');
    fs.writeFileSync(big, Buffer.alloc(21 * 1024 * 1024, 3));
    makeFiles(dir, 2);
    fs.utimesSync(big, new Date(), new Date(Date.now() + 60000)); // 가장 최신이어도 뒤로
    plan = [{ status: 429, retryAfter: 5 }];
    const r = await up.backfill({ startJitterSec: 0 });
    expect(r).toMatchObject({ ok: true, sent: 3 });
    expect(posts).toHaveLength(4);
    expect(posts.at(-1).size).toBeGreaterThan(21 * 1024 * 1024); // 마지막이 큰 파일
    expect(posts.slice(0, 3).every((p) => p.size < 1024 * 1024)).toBe(true);
    expect(posts.at(-1).at - posts[0].at).toBeGreaterThanOrEqual(10 * 60 * 1000); // 429 뒤 10분 조용해진 다음
  });

  test('자동 백필은 전부 정리(전송·중복·거절)됐을 때만 완료 표식을 쓴다', async () => {
    makeFiles(path.join(tmp, 'Desktop'), 3);
    plan = [{ status: 400 }]; // 4xx 는 다시 보내도 같으므로 '정리됨'
    const r = await T.autoBackfill();
    expect(r).toMatchObject({ ok: true, attempted: 3 });
    expect(up.isBackfillDone(path.join(tmp, '.orbit', 'drive-backfill-done.json'))).toBe(true);
  });
});
