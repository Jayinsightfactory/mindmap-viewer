'use strict';

const {
  BoundedMap,
  estimateBytes,
  enforceVisionQueueBounds,
  getVisionQueueStats,
  trimDaemonCommands,
  pruneSessionStore,
  registerCache,
  unregisterCache,
  pruneAll,
  getMemoryDiagnostics,
} = require('../../src/memory-bounds');

describe('src/memory-bounds — Bounded LRU/TTL caches & diagnostics', () => {
  test('BoundedMap enforces maxEntries with LRU eviction under flood insertion', () => {
    const map = new BoundedMap({ maxEntries: 50 });
    for (let i = 0; i < 500; i++) {
      map.set(`k-${i}`, { idx: i });
      if (i === 10) map.get('k-0'); // touch k-0 so it moves to MRU
    }
    expect(map.size).toBe(50);
    expect(map.evictions).toBe(450);
    expect(map.has('k-499')).toBe(true);
    expect(map.has('k-1')).toBe(false);
  });

  test('BoundedMap preserves recently accessed (LRU) keys over older untouched keys', () => {
    const map = new BoundedMap({ maxEntries: 3 });
    map.set('a', 1);
    map.set('b', 2);
    map.set('c', 3);
    expect(map.get('a')).toBe(1); // 'a' becomes MRU; 'b' is now LRU
    map.set('d', 4);
    expect(map.has('b')).toBe(false);
    expect(map.has('a')).toBe(true);
    expect(map.has('c')).toBe(true);
    expect(map.has('d')).toBe(true);
  });

  test('BoundedMap enforces maxBytes under large payload flood', () => {
    const map = new BoundedMap({
      maxEntries: 1000,
      maxBytes: 10 * 1024, // 10 KB
      sizeOf: (v) => Buffer.byteLength(String(v), 'utf8'),
    });
    const chunk = 'x'.repeat(2048); // 2 KB each
    for (let i = 0; i < 50; i++) {
      map.set(`blob-${i}`, chunk);
    }
    expect(map.bytes).toBeLessThanOrEqual(10 * 1024);
    expect(map.size).toBeLessThanOrEqual(5);
    expect(map.evictions).toBeGreaterThanOrEqual(45);
  });

  test('BoundedMap expires entries by TTL on prune() and lazy get()', () => {
    const map = new BoundedMap({ maxEntries: 100, ttlMs: 1000 });
    map.set('old-1', 'v1');
    map.set('old-2', 'v2');
    const future = Date.now() + 2000;
    const removed = map.prune(future);
    expect(removed).toBe(2);
    expect(map.size).toBe(0);
  });

  test('enforceVisionQueueBounds caps users, items per user, total bytes, and TTL under screenshot flood', () => {
    const q = new Map();
    const fakeImg = 'A'.repeat(256 * 1024); // ~256 KB base64 each
    const now = Date.now();

    // Flood 60 users x 10 items = 600 screenshots (~150 MB uncompressed)
    for (let u = 0; u < 60; u++) {
      const arr = [];
      for (let i = 0; i < 10; i++) {
        arr.push({
          userId: `u-${u}`,
          ts: new Date(now - (10 - i) * 1000).toISOString(),
          imageBase64: fakeImg,
          _val: i % 3,
        });
      }
      q.set(`u-${u}`, arr);
    }

    const evictedItems = [];
    const res = enforceVisionQueueBounds(q, {
      maxUsers: 40,
      maxPerUser: 6,
      maxTotalBytes: 2 * 1024 * 1024, // 2 MB strict cap
      ttlMs: 30 * 60 * 1000,
      now,
      onEvict: (it) => evictedItems.push(it),
    });

    const stats = getVisionQueueStats(q);
    expect(stats.users).toBeLessThanOrEqual(40);
    expect(stats.bytes).toBeLessThanOrEqual(2 * 1024 * 1024);
    expect(res.evicted).toBeGreaterThan(500);
    expect(evictedItems.length).toBe(res.evicted);
    for (const arr of q.values()) {
      expect(arr.length).toBeLessThanOrEqual(6);
    }
  });

  test('trimDaemonCommands enforces host cap, per-host cap, and stale command expiration', () => {
    const now = Date.now();
    const cmds = {};
    for (let h = 0; h < 150; h++) {
      cmds[`HOST-${h}`] = [];
      for (let i = 0; i < 40; i++) {
        cmds[`HOST-${h}`].push({
          action: 'ping',
          ts: new Date(i < 10 ? now - 10 * 3600 * 1000 : now - 1000).toISOString(),
        });
      }
    }
    cmds.ALL = [{ action: 'drive-upload', ts: new Date(now).toISOString() }];

    const removed = trimDaemonCommands(cmds, { maxHosts: 100, maxPerHost: 25, maxAgeMs: 6 * 3600 * 1000, now });
    expect(removed).toBeGreaterThan(0);
    expect(Object.keys(cmds).length).toBeLessThanOrEqual(100);
    expect(cmds.ALL).toBeDefined();
    for (const arr of Object.values(cmds)) {
      expect(arr.length).toBeLessThanOrEqual(25);
    }
  });

  test('pruneSessionStore removes expired sessions and enforces maxSessions cap', () => {
    const now = Date.now();
    const store = { sessions: {} };
    for (let i = 0; i < 700; i++) {
      const exp = i < 100 ? new Date(now - 60000).toISOString() : new Date(now + (i + 1) * 1000).toISOString();
      store.sessions[`sid-${i}`] = JSON.stringify({ cookie: { expires: exp } });
    }
    const removed = pruneSessionStore(store, { maxSessions: 500, now });
    expect(removed).toBe(200);
    expect(Object.keys(store.sessions).length).toBe(500);
  });

  test('signal-engine stays strictly bounded under 800-session flood', () => {
    const signalEngine = require('../../src/signal-engine');
    for (let i = 0; i < 800; i++) {
      signalEngine.record(`flood-sess-${i}`, { type: 'file.write', timestamp: Date.now(), data: {} });
    }
    const diag = getMemoryDiagnostics();
    expect(diag.caches.signalBuffers).toBeLessThanOrEqual(500);
    for (let i = 0; i < 800; i++) signalEngine.clearSession(`flood-sess-${i}`);
  });

  test('ollama-analyzer session classification cache stays bounded under 600-session flood', async () => {
    const ollama = require('../../src/ollama-analyzer');
    const prevKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      for (let i = 0; i < 600; i++) {
        // Populate directly via BoundedMap API to test strict cap without network latency
        ollama._sessionClassifyCache.set(`ol-flood-${i}`, { purposeLabel: 't', macroCat: 'dev', goal: 'g', ts: Date.now() });
      }
      expect(ollama._sessionClassifyCache.size).toBeLessThanOrEqual(500);
      expect(ollama.getSessionClassification('ol-flood-599')).toBeTruthy();
      expect(ollama.getSessionClassification('ol-flood-0')).toBeNull();
    } finally {
      if (prevKey !== undefined) process.env.ANTHROPIC_API_KEY = prevKey;
      ollama._sessionClassifyCache.clear();
    }
  });

  test('dual-skill-engine, points-engine, and auto-fixer enforce bounds under flood insertion', () => {
    const dualSkill = require('../../src/dual-skill-engine');
    for (let c = 0; c < 600; c++) {
      dualSkill.accumulatePattern(
        { clientId: `client-${c}`, userName: 'u', ext: '.js', fileName: `f-${c}.js`, activityType: 'edit' },
        { category: 'refactor', automatable: false, confidence: 0.8, pattern: 'p', suggestion: 's' }
      );
    }
    const points = require('../../src/points-engine');
    for (let u = 0; u < 2200; u++) {
      points.awardPoints(`user-${u}`, 'event', 1);
    }
    const autoFixer = require('../../src/auto-fixer');
    const fakeCmds = {};
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      for (let h = 0; h < 600; h++) {
        autoFixer.analyzeAndFix(
          { type: 'daemon.error', data: { hostname: `HOST-${h}`, error: "Cannot find module 'xyz'" } },
          fakeCmds
        );
      }
    } finally {
      logSpy.mockRestore();
    }
    const diag = getMemoryDiagnostics();
    expect(diag.caches.dualSkillClients).toBeLessThanOrEqual(500);
    expect(diag.caches.pointsLedger).toBeLessThanOrEqual(2000);
    expect(diag.caches.autoFixCooldowns).toBe(500);
    autoFixer.resetCooldown();
  });

  test('getMemoryDiagnostics exposes numeric MB & counts only (zero PII/secrets)', () => {
    registerCache('testProbe', () => ({ count: 3, secretKey: 'should-be-stripped' }), () => 0);
    try {
      const diag = getMemoryDiagnostics({ heapPressure: false });
      expect(typeof diag.rssMB).toBe('number');
      expect(typeof diag.heapUsedMB).toBe('number');
      expect(typeof diag.heapLimitMB).toBe('number');
      expect(typeof diag.externalMB).toBe('number');
      expect(typeof diag.arrayBuffersMB).toBe('number');
      expect(diag.heapPressure).toBe(false);
      expect(diag.caches.testProbe).toEqual({ count: 3 });
      expect(JSON.stringify(diag)).not.toContain('should-be-stripped');
      expect(pruneAll()).toBeGreaterThanOrEqual(0);
      expect(estimateBytes({ imageBase64: 'abcd' })).toBe(1028);
    } finally {
      unregisterCache('testProbe');
    }
  });
});
