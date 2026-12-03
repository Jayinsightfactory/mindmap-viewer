'use strict';
// drive-ingest 과부하 재발 방지 시험(#172, #174·#175 위에 얹음): 가짜 서버(로컬 http) + 가상 시계.
// (a) 재시작 뒤 같은 파일 0회 재전송·서버 사전조회로 본문 생략 (b) 429 Retry-After·쿨다운
// (c) 실시간 파일이 429 를 여러 번 받아도 대기열에 남았다가 전송 (d) 백필 간격·분당 요청 수·서버 조절값 (e) 큰 파일 뒤로

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

const up = require('../../src/work-file-uploader');
const T = up.__test;

let server, base, vnow, posts, checks, plan, existing, cfgExtra, tmp;

function startServer() {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET' && req.url.startsWith('/api/daemon/nenova-ingest-config')) {
        return res.end(JSON.stringify({ enabled: true, url: base, token: 'test-token', userId: 'u1', userName: 'test', ...cfgExtra }));
      }
      if (req.method === 'OPTIONS' && req.url === '/api/work/drive-ingest') {
        return res.end(JSON.stringify({ uploadAdmission: { ratePerSecond: 0.5, burst: 4 }, shaPrecheckPath: '/api/work/drive-ingest-check' }));
      }
      let body = [];
      req.on('data', (c) => body.push(c));
      req.on('end', () => {
        body = Buffer.concat(body);
        if (req.url === '/api/work/drive-ingest-check') {
          checks.push({ at: vnow });
          const shas = JSON.parse(body.toString()).shas || [];
          return res.end(JSON.stringify({ success: true, existing: shas.filter((s) => existing.has(s)), checked: shas.length }));
        }
        if (req.method === 'POST' && req.url === '/api/work/drive-ingest') {
          posts.push({ at: vnow, size: body.length });
          const next = plan.length ? plan.shift() : { status: 200 };
          res.statusCode = next.status;
          if (next.retryAfter !== undefined) res.setHeader('Retry-After', String(next.retryAfter));
          return res.end(JSON.stringify(next.status === 200 ? { success: true, duplicate: false, classification: {} } : { success: false, error: 'busy' }));
        }
        res.statusCode = 404; res.end('{}');
      });
    });
    server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
}

function makeFiles(dir, n, prefix = '48차 발주', size = 1500) {
  fs.mkdirSync(dir, { recursive: true });
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = path.join(dir, `${prefix}_${i}.xlsx`);
    fs.writeFileSync(p, Buffer.concat([Buffer.from(`file-${prefix}-${i}-`), Buffer.alloc(size, i % 251)]));
    out.push(p);
  }
  return out;
}
const shaOf = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function configure() {
  T.configure({
    serverUrl: base, token: 'orbit-token',
    seenShaPath: path.join(tmp, '.orbit', 'drive-seen-sha.json'),
    markPath: path.join(tmp, '.orbit', 'drive-backfill-done.json'),
    roots: [path.join(tmp, 'Desktop')],
    now: () => vnow,
    sleep: async (ms) => { vnow += ms; },
    random: () => 0,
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
const gaps = (list) => list.slice(1).map((p, i) => p.at - list[i].at);
const quiet = () => jest.spyOn(console, 'log').mockImplementation(() => {});

beforeAll(startServer);
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  vnow = 1_000_000; posts = []; checks = []; plan = []; existing = new Set(); cfgExtra = {};
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-throttle-'));
  T.reset(); configure(); quiet();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { T.reset(); jest.restoreAllMocks(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe('work-file-uploader 과부하 방지(#172)', () => {
  test('(a) 재시작 뒤 같은 파일 재전송 0건, 서버에 이미 있으면 본문 안 보냄', async () => {
    makeFiles(path.join(tmp, 'Desktop'), 30);
    const r1 = await up.backfill({});
    expect(r1).toMatchObject({ ok: true, attempted: 30, confirmed: 30 });
    expect(posts).toHaveLength(30);
    T.saveSeenShaNow();

    T.reset(); configure(); posts = [];
    const r2 = await up.backfill({});
    expect(r2).toMatchObject({ ok: true, attempted: 30 });
    expect(posts).toHaveLength(0);

    // 기억 파일이 없어도 서버 사전조회에 있으면 본문 0건
    T.reset(); fs.rmSync(path.join(tmp, '.orbit'), { recursive: true, force: true }); configure(); posts = [];
    for (const p of fs.readdirSync(path.join(tmp, 'Desktop'))) existing.add(shaOf(path.join(tmp, 'Desktop', p)));
    await up.backfill({});
    expect(posts).toHaveLength(0);
    expect(checks.length).toBeGreaterThanOrEqual(1);
  });

  test('(b) 429 + Retry-After: 쿨다운(최소 30초·Retry-After 중 큰 값)을 지나서 다음 전송', async () => {
    makeFiles(path.join(tmp, 'Desktop'), 3);
    plan = [{ status: 429, retryAfter: 45 }];
    await up.backfill({});
    expect(posts.length).toBe(3); // 첫 파일 429 → 대기열(백필이 끝난 뒤 재시도), 나머지 2개 전송
    expect(gaps(posts)[0]).toBeGreaterThanOrEqual(45000);
  });

  test('(c) 실시간 파일은 429 를 9번(예전 상한 8) 받아도 버리지 않고 대기열에 남았다가 전송', async () => {
    const f = makeFiles(path.join(tmp, 'Desktop', 'rt'), 1, '50차 출고')[0];
    const evt = { eventType: 'change', filename: path.basename(f), fullPath: f };
    plan = Array.from({ length: 9 }, () => ({ status: 429, retryAfter: 5 }));
    await T.upload(evt, 0);
    for (let i = 0; i < 8; i++) { vnow += 6 * 60 * 1000; await T.drainRetries(); }
    expect(posts).toHaveLength(9);
    expect(T.retryQueue().size).toBe(1);
    expect(up.getStats().failed).toBe(0);
    vnow += 6 * 60 * 1000; await T.drainRetries();
    expect(posts).toHaveLength(10);
    expect(T.retryQueue().size).toBe(0);
    expect(up.getStats().uploaded).toBe(1);
  });

  test('(c-2) 실시간 대기열은 72시간 지나면 만료', async () => {
    const f = makeFiles(path.join(tmp, 'Desktop', 'rt'), 1, '51차 송금')[0];
    const evt = { eventType: 'change', filename: path.basename(f), fullPath: f };
    plan = [{ status: 503 }, { status: 503 }];
    await T.upload(evt, 0);
    vnow += 73 * 3600 * 1000;
    await T.drainRetries();
    expect(T.retryQueue().size).toBe(0);
    expect(up.getStats().failed).toBe(1);
  });

  test('(d) 1,000개 백필(빈 기억 첫 실행): 분당 3건 이하, 재시작 후 0건', async () => {
    makeFiles(path.join(tmp, 'Desktop'), 1000);
    const r = await up.backfill({});
    expect(r).toMatchObject({ ok: true, confirmed: 1000 });
    const m = perMinute(posts);
    const durMin = (posts.at(-1).at - posts[0].at) / 60000;
    console.info(`[throttle] 1,000개 첫 실행: 업로드 분당 최대 ${m.max}건·평균 ${m.avg}건, 소요 ${durMin.toFixed(1)}분, 사전조회 ${checks.length}회`);
    expect(m.max).toBeLessThanOrEqual(3);
    T.saveSeenShaNow();
    T.reset(); configure(); posts = [];
    await up.backfill({});
    expect(posts).toHaveLength(0);
    console.info('[throttle] 재시작 후 같은 1,000개 재전송: 0건');
  }, 120000);

  test('(d-2) 서버 조절값: backfillIntervalSec=60 이면 60초 간격, backfillPaused 면 백필 0건·실시간은 전송', async () => {
    cfgExtra = { backfillIntervalSec: 60 };
    makeFiles(path.join(tmp, 'Desktop'), 4);
    await up.backfill({});
    expect(Math.min(...gaps(posts))).toBeGreaterThanOrEqual(60000);

    T.reset(); configure(); posts = []; cfgExtra = { backfillPaused: true };
    fs.rmSync(path.join(tmp, '.orbit'), { recursive: true, force: true });
    expect(await up.backfill({})).toMatchObject({ ok: false, reason: 'paused' });
    expect(posts).toHaveLength(0);
    const f = makeFiles(path.join(tmp, 'Desktop', 'rt'), 1, '52차 운임')[0];
    expect(await T.upload({ eventType: 'change', filename: path.basename(f), fullPath: f }, 0)).toBe(true);
    expect(posts).toHaveLength(1);
  });

  test('(e) 큰 파일(20MB 이상)은 백필 맨 뒤, 최근 10분 안에 429 가 있었으면 기다렸다가 전송', async () => {
    const dir = path.join(tmp, 'Desktop');
    makeFiles(dir, 2);
    const big = path.join(dir, '48차 발주_big.zip');
    fs.writeFileSync(big, Buffer.alloc(21 * 1024 * 1024, 3));
    fs.utimesSync(big, new Date(), new Date(Date.now() + 60000)); // 가장 최신이어도 뒤로
    plan = [{ status: 200 }, { status: 429, retryAfter: 5 }];
    await up.backfill({});
    expect(posts).toHaveLength(3);
    expect(posts.at(-1).size).toBeGreaterThan(21 * 1024 * 1024);
    expect(posts.at(-1).at - posts[1].at).toBeGreaterThanOrEqual(10 * 60 * 1000);
  });
});
