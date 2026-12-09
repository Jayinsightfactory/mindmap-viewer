'use strict';
/**
 * src/memory-bounds.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Bounded LRU/TTL caches, vision queue byte-capping, and lightweight memory
 * diagnostics registry for mindmap-viewer (Orbit server).
 *
 * Zero PII/secrets are ever included in diagnostics output (counts and MB only).
 * ─────────────────────────────────────────────────────────────────────────────
 */

const v8 = require('v8');

function estimateBytes(val) {
  if (val == null) return 0;
  if (typeof val === 'string') return Buffer.byteLength(val, 'utf8');
  if (Buffer.isBuffer(val)) return val.length;
  if (typeof val === 'object') {
    if (typeof val.imageBase64 === 'string') {
      return Buffer.byteLength(val.imageBase64, 'utf8') + 1024;
    }
    if (Array.isArray(val)) {
      let sum = 64;
      for (let i = 0; i < val.length; i++) sum += estimateBytes(val[i]);
      return sum;
    }
    return 512;
  }
  return 64;
}

class BoundedMap extends Map {
  /**
   * @param {object} [opts]
   * @param {number} [opts.maxEntries=500]  Max keys retained (LRU eviction)
   * @param {number} [opts.maxBytes=0]      Optional max estimated bytes (0 = disabled)
   * @param {number} [opts.ttlMs=0]         Optional TTL in ms (0 = no expiration)
   * @param {boolean} [opts.slidingTtl=false] Refresh TTL on read
   * @param {Function} [opts.sizeOf]        Byte estimator fn(value, key)
   * @param {Function} [opts.onEvict]       Callback fn(key, value, reason)
   */
  constructor(opts = {}) {
    super();
    this._maxEntries = Number.isFinite(opts.maxEntries) && opts.maxEntries > 0 ? Math.floor(opts.maxEntries) : 500;
    this._maxBytes   = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0 ? Math.floor(opts.maxBytes) : 0;
    this._ttlMs      = Number.isFinite(opts.ttlMs) && opts.ttlMs > 0 ? opts.ttlMs : 0;
    this._slidingTtl = Boolean(opts.slidingTtl);
    this._sizeOf     = typeof opts.sizeOf === 'function' ? opts.sizeOf : null;
    this._onEvict    = typeof opts.onEvict === 'function' ? opts.onEvict : null;
    this._ts         = new Map();
    this._sizes      = new Map();
    this._bytes      = 0;
    this._evictions  = 0;
  }

  get bytes() {
    return this._bytes;
  }

  get evictions() {
    return this._evictions;
  }

  _removeInternal(key, reason) {
    if (!super.has(key)) return false;
    const prevVal = super.get(key);
    const prevSz  = this._sizes.get(key) || 0;
    this._bytes = Math.max(0, this._bytes - prevSz);
    this._sizes.delete(key);
    this._ts.delete(key);
    super.delete(key);
    if (reason) {
      this._evictions++;
      if (this._onEvict) {
        try { this._onEvict(key, prevVal, reason); } catch {}
      }
    }
    return true;
  }

  _enforceLimits() {
    while (this.size > this._maxEntries) {
      const oldestKey = super.keys().next().value;
      if (oldestKey === undefined) break;
      this._removeInternal(oldestKey, 'maxEntries');
    }
    if (this._maxBytes > 0) {
      while (this._bytes > this._maxBytes && this.size > 1) {
        const oldestKey = super.keys().next().value;
        if (oldestKey === undefined) break;
        this._removeInternal(oldestKey, 'maxBytes');
      }
    }
  }

  set(key, value) {
    const now = Date.now();
    if (super.has(key)) {
      this._removeInternal(key, null);
    }
    const sz = this._sizeOf ? Math.max(0, Number(this._sizeOf(value, key)) || 0) : 0;
    super.set(key, value);
    this._ts.set(key, now);
    if (sz > 0) {
      this._sizes.set(key, sz);
      this._bytes += sz;
    }
    this._enforceLimits();
    return this;
  }

  get(key) {
    if (!super.has(key)) return undefined;
    const now = Date.now();
    if (this._ttlMs > 0) {
      const createdAt = this._ts.get(key) || 0;
      if (now - createdAt > this._ttlMs) {
        this._removeInternal(key, 'ttl');
        return undefined;
      }
      if (this._slidingTtl) this._ts.set(key, now);
    }
    const val = super.get(key);
    // LRU touch: move key to tail
    super.delete(key);
    super.set(key, val);
    return val;
  }

  has(key) {
    if (!super.has(key)) return false;
    if (this._ttlMs > 0) {
      const createdAt = this._ts.get(key) || 0;
      if (Date.now() - createdAt > this._ttlMs) {
        this._removeInternal(key, 'ttl');
        return false;
      }
    }
    return true;
  }

  delete(key) {
    return this._removeInternal(key, null);
  }

  clear() {
    super.clear();
    this._ts.clear();
    this._sizes.clear();
    this._bytes = 0;
  }

  prune(now = Date.now()) {
    let removed = 0;
    if (this._ttlMs > 0) {
      for (const [key, createdAt] of this._ts) {
        if (now - createdAt > this._ttlMs) {
          if (this._removeInternal(key, 'ttl')) removed++;
        }
      }
    }
    const before = this.size;
    this._enforceLimits();
    removed += Math.max(0, before - this.size);
    return removed;
  }

  stats() {
    return {
      count: this.size,
      bytes: this._bytes,
      maxEntries: this._maxEntries,
      maxBytes: this._maxBytes,
      evictions: this._evictions,
    };
  }
}

/**
 * Enforce strict caps on a userId -> items[] vision queue Map:
 *  - maxUsers: max distinct users retained
 *  - maxPerUser: max items per user
 *  - maxTotalBytes: max total estimated imageBase64 bytes across ALL users
 *  - ttlMs: drop items older than ttlMs
 */
function enforceVisionQueueBounds(queueByUser, opts = {}) {
  if (!(queueByUser instanceof Map)) return { evicted: 0, totalItems: 0, totalBytes: 0 };
  const maxUsers      = opts.maxUsers || 40;
  const maxPerUser    = opts.maxPerUser || 6;
  const maxTotalBytes = opts.maxTotalBytes || (48 * 1024 * 1024);
  const ttlMs         = opts.ttlMs || (30 * 60 * 1000);
  const now           = opts.now || Date.now();
  const onEvict       = typeof opts.onEvict === 'function' ? opts.onEvict : null;

  let evicted = 0;

  // 1) Expire stale items & enforce per-user cap
  for (const [uid, arr] of queueByUser) {
    if (!Array.isArray(arr) || arr.length === 0) {
      queueByUser.delete(uid);
      continue;
    }
    if (ttlMs > 0) {
      for (let i = arr.length - 1; i >= 0; i--) {
        const tsMs = arr[i]?.ts ? new Date(arr[i].ts).getTime() : now;
        if (Number.isFinite(tsMs) && now - tsMs > ttlMs) {
          const [dropped] = arr.splice(i, 1);
          evicted++;
          if (onEvict) try { onEvict(dropped, 'ttl'); } catch {}
        }
      }
    }
    while (arr.length > maxPerUser) {
      const dropped = arr.shift();
      evicted++;
      if (onEvict) try { onEvict(dropped, 'maxPerUser'); } catch {}
    }
    if (arr.length === 0) queueByUser.delete(uid);
  }

  // 2) Enforce maxUsers (drop oldest-updated user first)
  while (queueByUser.size > maxUsers) {
    const oldestUid = queueByUser.keys().next().value;
    const droppedArr = queueByUser.get(oldestUid) || [];
    queueByUser.delete(oldestUid);
    for (const item of droppedArr) {
      evicted++;
      if (onEvict) try { onEvict(item, 'maxUsers'); } catch {}
    }
  }

  // 3) Compute total bytes and evict oldest/lowest-value items across all users until within maxTotalBytes
  const calcTotal = () => {
    let items = 0;
    let bytes = 0;
    for (const arr of queueByUser.values()) {
      for (const it of arr) {
        items++;
        bytes += estimateBytes(it);
      }
    }
    return { items, bytes };
  };

  let totals = calcTotal();
  while (totals.bytes > maxTotalBytes && totals.items > 0) {
    // Pick the user with the oldest head item (or lowest _val)
    let victimUid = null;
    let victimIdx = 0;
    let victimScore = Infinity;
    let victimTs = Infinity;
    for (const [uid, arr] of queueByUser) {
      if (!arr || !arr.length) continue;
      for (let i = 0; i < arr.length; i++) {
        const it = arr[i];
        const val = it && typeof it._val === 'number' ? it._val : 1;
        const tsMs = it?.ts ? new Date(it.ts).getTime() : 0;
        if (val < victimScore || (val === victimScore && tsMs < victimTs)) {
          victimScore = val;
          victimTs = tsMs;
          victimUid = uid;
          victimIdx = i;
        }
      }
    }
    if (victimUid == null) break;
    const arr = queueByUser.get(victimUid);
    const [dropped] = arr.splice(victimIdx, 1);
    if (arr.length === 0) queueByUser.delete(victimUid);
    evicted++;
    totals.items--;
    totals.bytes = Math.max(0, totals.bytes - estimateBytes(dropped));
    if (onEvict) try { onEvict(dropped, 'maxTotalBytes'); } catch {}
  }

  return { evicted, totalItems: totals.items, totalBytes: totals.bytes };
}

function getVisionQueueStats(queueByUser) {
  if (!(queueByUser instanceof Map)) return { users: 0, items: 0, bytes: 0, mb: 0 };
  let items = 0;
  let bytes = 0;
  for (const arr of queueByUser.values()) {
    if (!Array.isArray(arr)) continue;
    for (const it of arr) {
      items++;
      bytes += estimateBytes(it);
    }
  }
  return {
    users: queueByUser.size,
    items,
    bytes,
    mb: Math.round((bytes / 1048576) * 100) / 100,
  };
}

function trimDaemonCommands(cmdsObj, opts = {}) {
  if (!cmdsObj || typeof cmdsObj !== 'object') return 0;
  const maxHosts   = opts.maxHosts || 100;
  const maxPerHost = opts.maxPerHost || 25;
  const maxAgeMs   = opts.maxAgeMs || (6 * 60 * 60 * 1000);
  const now        = opts.now || Date.now();
  let removed = 0;

  const keys = Object.keys(cmdsObj);
  for (const k of keys) {
    const arr = cmdsObj[k];
    if (!Array.isArray(arr)) {
      delete cmdsObj[k];
      removed++;
      continue;
    }
    const before = arr.length;
    const filtered = arr.filter(cmd => {
      if (!cmd || typeof cmd !== 'object') return false;
      if (cmd.ts) {
        const tsMs = new Date(cmd.ts).getTime();
        if (Number.isFinite(tsMs) && now - tsMs > maxAgeMs) return false;
      }
      return true;
    });
    const trimmed = filtered.length > maxPerHost ? filtered.slice(-maxPerHost) : filtered;
    removed += Math.max(0, before - trimmed.length);
    if (trimmed.length === 0) {
      delete cmdsObj[k];
    } else {
      cmdsObj[k] = trimmed;
    }
  }

  const remainingKeys = Object.keys(cmdsObj);
  if (remainingKeys.length > maxHosts) {
    // Keep 'ALL' and drop oldest keys first
    const droppable = remainingKeys.filter(k => k !== 'ALL');
    const excess = remainingKeys.length - maxHosts;
    for (let i = 0; i < excess && i < droppable.length; i++) {
      removed += (cmdsObj[droppable[i]] || []).length;
      delete cmdsObj[droppable[i]];
    }
  }
  return removed;
}

function pruneSessionStore(store, opts = {}) {
  if (!store || !store.sessions || typeof store.sessions !== 'object') return 0;
  const maxSessions = opts.maxSessions || 500;
  const now = opts.now || Date.now();
  let removed = 0;
  const entries = [];

  for (const [sid, raw] of Object.entries(store.sessions)) {
    let expMs = 0;
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const exp = parsed && parsed.cookie && parsed.cookie.expires;
      if (exp) expMs = new Date(exp).getTime();
    } catch {}
    if (expMs > 0 && expMs <= now) {
      delete store.sessions[sid];
      removed++;
    } else {
      entries.push([sid, expMs || now]);
    }
  }

  if (entries.length > maxSessions) {
    entries.sort((a, b) => a[1] - b[1]);
    const excess = entries.length - maxSessions;
    for (let i = 0; i < excess; i++) {
      delete store.sessions[entries[i][0]];
      removed++;
    }
  }
  return removed;
}

function resolveConfiguredOldSpaceMB() {
  const sources = [
    ...(Array.isArray(process.execArgv) ? process.execArgv : []),
    String(process.env.NODE_OPTIONS || ''),
  ].join(' ');
  const m = sources.match(/--max-old-space-size=(\d+)/);
  return m ? Number(m[1]) : null;
}

// ─── Global Cache & Diagnostics Registry ─────────────────────────────────────
const _registry = new Map(); // name -> { inspect: fn -> number|object, prune: fn(now) -> number }
let _pruneTimer = null;

function registerCache(name, inspectFn, pruneFn = null) {
  if (!name || typeof inspectFn !== 'function') return;
  _registry.set(name, { inspect: inspectFn, prune: typeof pruneFn === 'function' ? pruneFn : null });
}

function unregisterCache(name) {
  _registry.delete(name);
}

function pruneAll(now = Date.now()) {
  let totalRemoved = 0;
  for (const entry of _registry.values()) {
    if (!entry.prune) continue;
    try {
      const n = Number(entry.prune(now)) || 0;
      totalRemoved += n;
    } catch {}
  }
  return totalRemoved;
}

function getCacheCounts() {
  const counts = {};
  for (const [name, entry] of _registry) {
    try {
      const v = entry.inspect();
      if (typeof v === 'number' && Number.isFinite(v)) {
        counts[name] = v;
      } else if (v && typeof v === 'object') {
        const safe = {};
        for (const [k, val] of Object.entries(v)) {
          if (typeof val === 'number' && Number.isFinite(val)) safe[k] = val;
        }
        counts[name] = safe;
      }
    } catch {}
  }
  return counts;
}

function getMemoryDiagnostics(extra = {}) {
  const usage = process.memoryUsage();
  const heapStats = v8.getHeapStatistics();
  const toMB = (bytes) => Math.round((bytes / 1048576) * 10) / 10;
  const heapLimitMB = Math.round((heapStats.heap_size_limit / 1048576) * 10) / 10;
  const maxOldSpaceMB = resolveConfiguredOldSpaceMB();

  return {
    rssMB: toMB(usage.rss),
    heapUsedMB: toMB(usage.heapUsed),
    heapTotalMB: toMB(usage.heapTotal),
    heapLimitMB,
    ...(maxOldSpaceMB ? { maxOldSpaceMB } : {}),
    externalMB: toMB(usage.external),
    arrayBuffersMB: toMB(usage.arrayBuffers || 0),
    heapPressure: Boolean(extra.heapPressure),
    caches: getCacheCounts(),
  };
}

function startPeriodicPrune(intervalMs = 120000) {
  if (_pruneTimer) return _pruneTimer;
  _pruneTimer = setInterval(() => {
    try { pruneAll(); } catch {}
  }, intervalMs);
  if (typeof _pruneTimer.unref === 'function') _pruneTimer.unref();
  return _pruneTimer;
}

function stopPeriodicPrune() {
  if (_pruneTimer) {
    clearInterval(_pruneTimer);
    _pruneTimer = null;
  }
}

module.exports = {
  BoundedMap,
  estimateBytes,
  enforceVisionQueueBounds,
  getVisionQueueStats,
  trimDaemonCommands,
  pruneSessionStore,
  resolveConfiguredOldSpaceMB,
  registerCache,
  unregisterCache,
  pruneAll,
  getCacheCounts,
  getMemoryDiagnostics,
  startPeriodicPrune,
  stopPeriodicPrune,
};
