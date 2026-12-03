'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const {
  decide,
  getWatchRoots,
  isBackfillDone,
  BACKFILL_VERSION,
  MAX_BYTES,
  hashFileStream,
  uploadTimeoutMs,
  computeBackoffMs,
  computeBackfillPacingMs,
  precheckShas,
  getStats,
  loadSeenSha,
  saveSeenSha,
  RETRY_MAX,
  RETRY_BATCH_MAX,
  RETRY_QUEUE_MAX,
} = require('../../src/work-file-uploader');
const { inventory } = require('../../src/work-drive-inventory');

describe('work-file-uploader PC capture gaps', () => {
  test('captures 2026-12-02 blocked business samples as ok', () => {
    expect(decide({ filename: '2026년 9월 수입수량 (9월).xlsx' })).toBe('ok');
    expect(decide({ filename: '2026년 10월 수입수량 (10월).xlsx' })).toBe('ok');
    expect(decide({ filename: '호텔 잔량.txt' })).toBe('ok');
    expect(decide({ filename: 'Snenova26120212560.pdf' })).toBe('ok');
    expect(decide({ filename: 'cataLOGO.xlsx' })).toBe('ok');
  });

  test('captures Vietnam AWB, Royal Base, COO, PI, Payment while guarding phone numbers', () => {
    expect(decide({ filename: 'Payment 19 Nov ROYALBASE.pdf' })).toBe('ok');
    expect(decide({ filename: 'RB-261123-006 (ICN).xls' })).toBe('ok');
    expect(decide({ filename: '738-06004810.pdf' })).toBe('ok');
    expect(decide({ filename: '081-6376-8316.pdf' })).toBe('ok');
    expect(decide({ filename: '41177NENOVA_COO.pdf' })).toBe('ok');
    expect(decide({ filename: '(PI) 20261123.pdf' })).toBe('ok');
    expect(decide({ filename: '48-1 베트남 AWB ICN 24 NOV 2026 NENOVA.PDF' })).toBe('ok');
    expect(decide({ filename: '010-1234-5678.pdf' })).toBe('no-signal');
  });

  test('recognizes nested dirSignal with fullPath while blocking personal dirs', () => {
    expect(
      decide({
        filename: '정리본.xlsx',
        fullPath: 'C:\\Users\\test\\Desktop\\48차 발주\\정리본.xlsx',
      })
    ).toBe('ok');
    expect(
      decide({
        filename: '정리본.xlsx',
        fullPath: 'C:\\Users\\test\\Desktop\\개인\\정리본.xlsx',
      })
    ).toBe('no-signal');
  });

  test('preserves PERSONAL_RE privacy guard and JUNK_RE filtering', () => {
    expect(decide({ filename: '이력서.pdf' })).toBe('personal');
    expect(decide({ filename: '급여명세서.xlsx' })).toBe('personal');
    expect(decide({ filename: 'KakaoTalk_20261202.jpg' })).toBe('ext');
    expect(decide({ filename: 'KakaoTalk_20261202.pdf' })).toBe('personal');
    expect(decide({ filename: 'FL68KFM75D8G547.xlsx' })).toBe('junk');
    expect(decide({ filename: 'untitled.xlsx' })).toBe('junk');
    expect(decide({ filename: '제목 없음.xlsx' })).toBe('junk');
  });

  test('getWatchRoots discovers and deduplicates OneDrive redirected Known Folders', () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-roots-'));
    try {
      fs.mkdirSync(path.join(tmpHome, 'Desktop'));
      fs.mkdirSync(path.join(tmpHome, 'OneDrive', '바탕 화면'), { recursive: true });
      fs.mkdirSync(path.join(tmpHome, 'OneDrive - Nenova', '문서'), { recursive: true });
      fs.mkdirSync(path.join(tmpHome, 'OneDrive - Nenova', '기타'), { recursive: true });

      const roots = getWatchRoots(tmpHome, {
        OneDrive: path.join(tmpHome, 'OneDrive'),
        OneDriveCommercial: path.join(tmpHome, 'OneDrive'),
      });
      const paths = roots.map(r => r.root);

      expect(paths).toContain(path.join(tmpHome, 'Desktop'));
      expect(paths).toContain(path.join(tmpHome, 'OneDrive', '바탕 화면'));
      expect(paths).toContain(path.join(tmpHome, 'OneDrive - Nenova', '문서'));
      expect(paths).not.toContain(path.join(tmpHome, 'OneDrive - Nenova', '기타'));

      const desktopEntry = roots.find(r => r.root === path.join(tmpHome, 'Desktop'));
      const oneDriveDesktop = roots.find(r => r.root === path.join(tmpHome, 'OneDrive', '바탕 화면'));
      expect(desktopEntry.isBaseLocal).toBe(true);
      expect(oneDriveDesktop.isBaseLocal).toBe(false);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  test('work-drive-inventory captures nested file whose signal is only in parent folder', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-inv-'));
    try {
      const folder = path.join(tmpRoot, '48차 발주');
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, '정리본.xlsx'), Buffer.alloc(1500, 7));

      const pages = [];
      await inventory(async page => { pages.push(page); }, [tmpRoot]);
      expect(pages[0].rows).toHaveLength(1);
      expect(pages.at(-1)).toEqual({ done: true, files: 1, unreadable: 0, pages: 1 });
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('isBackfillDone enforces BACKFILL_VERSION', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-mark-'));
    try {
      const mark = path.join(tmpDir, 'drive-backfill-done.json');
      expect(isBackfillDone(mark)).toBe(false);

      fs.writeFileSync(mark, JSON.stringify({ ok: true }));
      expect(isBackfillDone(mark)).toBe(false);

      fs.writeFileSync(mark, JSON.stringify({ ok: true, version: BACKFILL_VERSION }));
      expect(isBackfillDone(mark)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('removes 25MB limit and streams hashes and timeouts for >25MB files', async () => {
    expect(MAX_BYTES).toBe(Infinity);
    expect(BACKFILL_VERSION).toBe(3);
    expect(uploadTimeoutMs(1024)).toBe(120000);
    expect(uploadTimeoutMs(26 * 1024 * 1024)).toBe(120000);
    expect(uploadTimeoutMs(500 * 1024 * 1024)).toBe(600000);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-big-'));
    try {
      const bigFile = path.join(tmpRoot, '48-1 뉴질랜드 발주 가능 품목.xlsx');
      const chunk = Buffer.alloc(1024 * 1024, 9);
      const expected = crypto.createHash('sha256');
      const fd = fs.openSync(bigFile, 'w');
      try {
        for (let i = 0; i < 26; i++) {
          fs.writeSync(fd, chunk);
          expected.update(chunk);
        }
      } finally {
        fs.closeSync(fd);
      }

      const actualSha = await hashFileStream(bigFile);
      expect(actualSha).toBe(expected.digest('hex'));

      const pages = [];
      await inventory(async page => { pages.push(page); }, [tmpRoot]);
      expect(pages[0].rows).toHaveLength(1);
      expect(pages[0].rows[0][0]).toBe(actualSha);
      expect(pages[0].rows[0][2]).toBe(26 * 1024 * 1024);
      expect(pages.at(-1)).toEqual({ done: true, files: 1, unreadable: 0, pages: 1 });
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('computes exponential backoff with Retry-After cap and enforces retry bounds', () => {
    expect(BACKFILL_VERSION).toBe(3);
    expect(RETRY_MAX).toBe(8);
    expect(RETRY_BATCH_MAX).toBe(10);
    expect(RETRY_QUEUE_MAX).toBe(150);

    expect(computeBackoffMs(1)).toBe(30000);
    expect(computeBackoffMs(2)).toBe(60000);
    expect(computeBackoffMs(3)).toBe(120000);
    expect(computeBackoffMs(5)).toBe(300000);
    expect(computeBackoffMs(1, 90)).toBe(90000);
    expect(computeBackoffMs(1, 600)).toBe(300000);
  });

  test('persists SHA cache on disk and prunes entries older than 30 days', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-sha-'));
    try {
      const shaFile = path.join(tmpDir, 'drive-seen-sha.json');
      const now = Date.now();
      const mapA = new Map([
        ['recent-sha', now - 1000],
        ['expired-sha', now - 31 * 86400e3],
      ]);
      expect(saveSeenSha(shaFile, mapA)).toBe(true);

      const mapB = new Map();
      const loaded = loadSeenSha(shaFile, mapB);
      expect(loaded).toBe(1);
      expect(mapB.has('recent-sha')).toBe(true);
      expect(mapB.has('expired-sha')).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('computes server-adaptive backfill pacing from ratePerSecond and file size', () => {
    expect(computeBackfillPacingMs(0.5, 1024)).toBe(24000);
    expect(computeBackfillPacingMs(0.5, 10 * 1024 * 1024)).toBe(28000);
    expect(computeBackfillPacingMs(8, 1024)).toBe(4000);
  });

  test('precheckShas queries server batch endpoint and falls back cleanly on error', async () => {
    let mode = 'ok';
    const server = http.createServer((req, res) => {
      res.setHeader('Connection', 'close');
      if (mode === 'error') {
        res.statusCode = 500;
        res.end('fail');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ success: true, existing: ['sha1'] }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = server.address().port;
      const cfg = { url: `http://127.0.0.1:${port}`, token: 'test-token' };
      const hit = await precheckShas(cfg, ['sha1', 'sha2'], '/api/work/drive-ingest-check');
      expect(hit.has('sha1')).toBe(true);
      expect(hit.has('sha2')).toBe(false);

      mode = 'error';
      const fallback = await precheckShas(cfg, ['sha1'], '/api/work/drive-ingest-check');
      expect(fallback.size).toBe(0);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });

  test('getStats exposes SHA cache and cooldown telemetry fields', () => {
    const s = getStats();
    expect(typeof s.seenShaCount).toBe('number');
    expect(typeof s.cooldownSec).toBe('number');
    expect(typeof s.shaPrecheckSkipped).toBe('number');
    expect('serverRatePerSec' in s).toBe(true);
  });
});
