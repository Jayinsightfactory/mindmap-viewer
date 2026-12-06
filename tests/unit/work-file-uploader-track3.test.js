'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const up = require('../../src/work-file-uploader');
const T = up.__test;

let server, base, vnow, posts, planByFile, inFlight, maxInFlight, tmp;

function startMockServer() {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET' && req.url.startsWith('/api/daemon/nenova-ingest-config')) {
        return res.end(JSON.stringify({ enabled: true, url: base, token: 'test-token', userId: 'u1', userName: 'tester' }));
      }
      if (req.method === 'OPTIONS' && req.url === '/api/work/drive-ingest') {
        return res.end(JSON.stringify({ uploadAdmission: { ratePerSecond: 0.5, burst: 4 }, shaPrecheckPath: '' }));
      }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        if (req.method === 'POST' && req.url === '/api/work/drive-ingest') {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          const rawBody = Buffer.concat(chunks).toString('utf8');
          const m = /name="filename"\r\n\r\n([^\r\n]+)/.exec(rawBody);
          const filename = m ? m[1] : 'unknown';
          posts.push({ at: vnow, filename, size: rawBody.length });

          const queue = planByFile.get(filename);
          const next = queue && queue.length ? queue.shift() : { status: 200 };
          setTimeout(() => {
            inFlight--;
            res.statusCode = next.status;
            if (next.retryAfter !== undefined) res.setHeader('Retry-After', String(next.retryAfter));
            res.end(JSON.stringify(next.status === 200
              ? { success: true, duplicate: false, classification: { cycle: '48-1', stage: 'order' } }
              : { success: false, error: 'err_' + next.status }));
          }, 10);
          return;
        }
        res.statusCode = 404;
        res.end('{}');
      });
    });
    server.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
}

function makeBusinessFile(dir, name, size = 1600, fill = 11) {
  fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, name);
  fs.writeFileSync(fp, Buffer.concat([Buffer.from(`hdr-${name}-`), Buffer.alloc(size, fill)]));
  return fp;
}

function configureUploader(extra = {}) {
  T.configure({
    serverUrl: base,
    token: 'orbit-token',
    seenShaPath: path.join(tmp, '.orbit', 'drive-seen-sha.json'),
    markPath: path.join(tmp, '.orbit', 'drive-backfill-done.json'),
    roots: [path.join(tmp, 'Desktop')],
    now: () => vnow,
    sleep: async (ms) => { vnow += ms; },
    random: () => 0,
    ...extra,
  });
}

function calcPerMinute(list) {
  let max = 0;
  for (let i = 0, j = 0; i < list.length; i++) {
    while (list[i].at - list[j].at >= 60000) j++;
    max = Math.max(max, i - j + 1);
  }
  return max;
}

function minGapMs(list) {
  if (list.length < 2) return Infinity;
  let min = Infinity;
  for (let i = 1; i < list.length; i++) {
    min = Math.min(min, list[i].at - list[i - 1].at);
  }
  return min;
}

beforeAll(startMockServer);
afterAll(() => new Promise((r) => server.close(r)));

beforeEach(() => {
  vnow = 10_000_000;
  posts = [];
  planByFile = new Map();
  inFlight = 0;
  maxInFlight = 0;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-track3-'));
  T.reset();
  configureUploader();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  T.reset();
  jest.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('work-file-uploader Track 3 simulation & guarantees', () => {
  test('30 simultaneous onFileChange events share single-lane queue: concurrency=1, interval>=5000ms, <=12 req/min', async () => {
    configureUploader({ debounceMs: 15 });
    const dir = path.join(tmp, 'Desktop');
    const files = [];
    for (let i = 0; i < 30; i++) {
      files.push(makeBusinessFile(dir, `49차_발주_${String(i).padStart(2, '0')}.xlsx`, 1500, (i % 200) + 1));
    }

    // Fire 30 simultaneous onFileChange events
    for (const fp of files) {
      up.onFileChange({ eventType: 'change', filename: path.basename(fp), fullPath: fp });
    }

    // Wait until all 30 debounce callbacks have entered the queue and drained
    const deadline = Date.now() + 10000;
    while (posts.length < 30 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    // Let the last response settle completely
    await new Promise((r) => setTimeout(r, 40));

    expect(posts).toHaveLength(30);
    expect(maxInFlight).toBe(1);
    expect(minGapMs(posts)).toBeGreaterThanOrEqual(5000);
    expect(calcPerMinute(posts)).toBeLessThanOrEqual(12);
    expect(up.getStats().uploaded).toBe(30);
  });

  test('429 honors Retry-After and 400/permanent 4xx retries 0 times', async () => {
    const dir = path.join(tmp, 'Desktop');
    const f429 = makeBusinessFile(dir, '49차_송금_retry.xlsx', 1500, 1);
    const f400 = makeBusinessFile(dir, '49차_발주_bad400.xlsx', 1500, 2);
    const f413 = makeBusinessFile(dir, '49차_발주_bad413.xlsx', 1500, 3);

    planByFile.set(path.basename(f429), [{ status: 429, retryAfter: 2 }, { status: 200 }]);
    planByFile.set(path.basename(f400), [{ status: 400 }]);
    planByFile.set(path.basename(f413), [{ status: 413 }]);

    await T.upload({ eventType: 'change', filename: path.basename(f400), fullPath: f400 }, 0);
    await T.upload({ eventType: 'change', filename: path.basename(f413), fullPath: f413 }, 0);
    // 400 and 413 must NOT be in retry queue (0 retries)
    expect(T.retryQueue().has(f400)).toBe(false);
    expect(T.retryQueue().has(f413)).toBe(false);
    expect(posts.filter((p) => p.filename === path.basename(f400))).toHaveLength(1);
    expect(posts.filter((p) => p.filename === path.basename(f413))).toHaveLength(1);

    await T.upload({ eventType: 'change', filename: path.basename(f429), fullPath: f429 }, 0);
    expect(T.retryQueue().has(f429)).toBe(true);
    expect(up.__test.state().cooldownUntil).toBeGreaterThan(vnow);

    // drainRetries before Retry-After+backoff expires must NOT fire early
    const beforeCooldownCount = posts.length;
    await T.drainRetries();
    expect(posts).toHaveLength(beforeCooldownCount);

    // Advance virtual clock past cooldown and drain retry -> 429 succeeds, 400/413 stay at 1 attempt
    vnow = up.__test.state().cooldownUntil + 1000;
    await T.drainRetries();
    expect(posts.filter((p) => p.filename === path.basename(f429))).toHaveLength(2);
    expect(posts.filter((p) => p.filename === path.basename(f400))).toHaveLength(1);
    expect(posts.filter((p) => p.filename === path.basename(f413))).toHaveLength(1);
    expect(T.retryQueue().size).toBe(0);

    const retryPosts = posts.filter((p) => p.filename === path.basename(f429));
    expect(retryPosts[1].at - retryPosts[0].at).toBeGreaterThanOrEqual(2000);
  });

  test('BACKFILL_MARK incremental save, locked file skip after 3 retries, >maxFiles batches, and restart skip', async () => {
    const dir = path.join(tmp, 'Desktop');
    const markPath = path.join(tmp, '.orbit', 'drive-backfill-done.json');

    // Create 25 valid business files (triggers 20-file incremental save) + 1 unreadable/locked file
    for (let i = 0; i < 25; i++) {
      makeBusinessFile(dir, `50차_출고_${String(i).padStart(2, '0')}.xlsx`, 1500, (i % 200) + 10);
    }
    const lockedPath = makeBusinessFile(dir, '50차_입고_locked.xlsx', 1500, 99);

    // Mock locked file failure on fs.createReadStream for that path
    const origCreateReadStream = fs.createReadStream;
    let lockEnabled = true;
    jest.spyOn(fs, 'createReadStream').mockImplementation((p, opts) => {
      if (lockEnabled && path.resolve(String(p)) === path.resolve(lockedPath)) {
        const { EventEmitter } = require('node:events');
        const fake = new EventEmitter();
        process.nextTick(() => fake.emit('error', Object.assign(new Error('EBUSY'), { code: 'EBUSY' })));
        return fake;
      }
      return origCreateReadStream.call(fs, p, opts);
    });

    // Run 1 with maxFiles: 12 (simulating >maxFiles across reboots)
    const r1 = await up.backfill({ maxFiles: 12 });
    expect(r1.hasMore).toBe(true);
    expect(up.isBackfillDone(markPath)).toBe(false);
    const mark1 = up.loadBackfillMark(markPath);
    expect(Object.keys(mark1.confirmedKeys).length).toBeGreaterThanOrEqual(11);

    // Simulated reboot 2: remaining files in batches (without seenSha to prove markPath alone skips confirmed!)
    const postsAfterRun1 = posts.length;
    T.reset();
    fs.rmSync(path.join(tmp, '.orbit', 'drive-seen-sha.json'), { force: true });
    configureUploader();

    const r2 = await up.backfill({ maxFiles: 12 });
    expect(r2.hasMore).toBe(true);
    // Reboot 3: remaining files
    T.reset();
    fs.rmSync(path.join(tmp, '.orbit', 'drive-seen-sha.json'), { force: true });
    configureUploader();

    const r3 = await up.backfill({ maxFiles: 12 });
    expect(r3.hasMore).toBe(false);
    // Exactly 25 confirmed uploads total across all 3 runs — ZERO re-uploads of confirmed files!
    const uniqueConfirmedUploaded = new Set(posts.map((p) => p.filename));
    expect(posts).toHaveLength(25);
    expect(uniqueConfirmedUploaded.size).toBe(25);
    expect(postsAfterRun1).toBeLessThanOrEqual(12);

    // Locked file has failCounts === 1 (or skipped if >=3). Run 2 more reboots so locked hits max 3 retries and terminates forever!
    for (let k = 0; k < 2; k++) {
      T.reset();
      configureUploader();
      await up.backfill({ maxFiles: 12 });
    }
    expect(up.isBackfillDone(markPath)).toBe(true);
    const finalMark = up.loadBackfillMark(markPath);
    expect(Object.keys(finalMark.confirmedKeys)).toHaveLength(25);
    expect(Object.keys(finalMark.skippedKeys)).toHaveLength(1);

    // Reboot 6: isBackfillDone is true AND direct backfill() makes 0 HTTP requests
    const countBeforeReboot6 = posts.length;
    T.reset();
    configureUploader();
    const r6 = await up.backfill({ maxFiles: 12 });
    expect(r6.ok).toBe(true);
    expect(posts).toHaveLength(countBeforeReboot6);
  });

  test('startup jitter bounds are 2 ~ 10 min', () => {
    expect(up.BACKFILL_STARTUP_MIN_MS).toBe(2 * 60 * 1000);
    expect(up.BACKFILL_STARTUP_MIN_MS + up.BACKFILL_STARTUP_JITTER_MS).toBe(10 * 60 * 1000);
    expect(up.UPLOAD_MIN_INTERVAL_MS).toBe(5000);
    expect(up.PERMANENT_4XX.has(400)).toBe(true);
    expect(up.PERMANENT_4XX.has(422)).toBe(true);
    expect(up.PERMANENT_4XX.has(429)).toBe(false);
  });
});
