'use strict';
/**
 * src/orbit-token-guard.js — `orbit_` 토큰을 "등록된 것인지" 확인하고, 잠그기 전에 호출을 관찰한다.
 *
 * 왜 필요한가 (2026-11-30):
 *   - 서버의 14개 주소는 토큰을 이렇게만 확인한다: `if (!token.startsWith('orbit_')) return 401`.
 *     즉 "orbit_" 으로 시작하는 아무 문자열이나 통과한다. 화면 원문(/api/vision/screen-input),
 *     스풀 업로드·조회(/api/vision/spool*), 저장소 이슈(/api/sheet/*)가 여기에 걸려 있다.
 *   - 그렇다고 바로 잠그면, `orbit_auth_tokens` 에 등록되지 않은 옛 토큰으로 도는 데몬이 끊긴다.
 *     그래서 순서를 둔다: ① 관찰(observe) — 호출 수만 기록, 통과 ② 등록 토큰을 쓰는 데몬 한 대(카나리) 확인
 *     ③ 강제(enforce) — 미등록 토큰은 401.
 *
 * 쓰는 법(server.js):
 *   const guard = createOrbitTokenGuard({ getPool: () => dbModule.getDb(), env: process.env });
 *   app.use([...ORBIT_TOKEN_PATHS], guard.middleware);
 *   app.get('/api/admin/orbit-token-observation', _adminGate.middleware, (req, res) => res.json(guard.summary()));
 *
 * 안전:
 *   - 기본값은 observe. 통과시키되 기록만 한다(되돌리기 쉬움).
 *   - 토큰 값은 저장하지 않는다. 앞 12자만 접두어로 남기고, 나머지는 버린다.
 *   - 확인 결과는 60초 캐시. 데몬은 같은 토큰으로 계속 부르므로 매번 DB 를 보지 않는다.
 *   - DB 조회가 실패하면 '등록 여부 미상'으로 다루고, enforce 모드에서도 막지 않는다
 *     (확인 수단 장애로 서비스가 멈추는 것이 더 나쁘다). 대신 unknown 으로 집계한다.
 */

const DEFAULT_TTL_MS = 60 * 1000;
const FLUSH_MS = 60 * 1000;

// 토큰 자체는 남기지 않는다 — 앞 12자(orbit_ + 6자)만.
function tokenPrefix(token) {
  const t = String(token || '');
  return t.slice(0, 12);
}

function toBool(v, dflt) {
  if (v === undefined || v === null || v === '') return dflt;
  return !/^(0|false|no|off)$/i.test(String(v).trim());
}

function createOrbitTokenGuard({ getPool, env = process.env, ttlMs = DEFAULT_TTL_MS, logger = console, now = () => Date.now() } = {}) {
  const cache = new Map();   // token -> { registered, userId, at }
  const calls = new Map();   // `${prefix}|${path}|${registered}` -> count
  const unknown = new Map(); // prefix -> { calls, firstSeen, lastSeen, paths:Set }

  function mode() {
    return String(env.ORBIT_TOKEN_MODE || 'observe').toLowerCase() === 'enforce' ? 'enforce' : 'observe';
  }

  function tokenFrom(req) {
    const h = String((req && req.headers && req.headers.authorization) || '').replace(/^Bearer\s+/i, '').trim();
    if (h) return h;
    return String((req && req.query && req.query.token) || '').trim();
  }

  async function lookup(token) {
    const hit = cache.get(token);
    if (hit && now() - hit.at < ttlMs) return hit;
    const pool = typeof getPool === 'function' ? getPool() : null;
    if (!pool?.query) return { registered: null, reason: 'no_db', at: now() };
    try {
      const { rows } = await pool.query('SELECT user_id FROM orbit_auth_tokens WHERE token = $1 LIMIT 1', [token]);
      const out = rows.length
        ? { registered: true, userId: rows[0].user_id }
        : { registered: false };
      out.at = now();
      cache.set(token, out);
      return out;
    } catch (e) {
      // 확인 수단 장애 — 미상(null)으로 두고 통과시킨다.
      return { registered: null, reason: 'db_error: ' + e.message, at: now() };
    }
  }

  function record(prefix, path, registered) {
    const key = `${prefix}|${path}|${registered}`;
    calls.set(key, (calls.get(key) || 0) + 1);
    if (registered === false) {
      const u = unknown.get(prefix) || { calls: 0, firstSeen: new Date().toISOString(), lastSeen: null, paths: new Set() };
      u.calls += 1;
      u.lastSeen = new Date().toISOString();
      u.paths.add(path);
      unknown.set(prefix, u);
    }
  }

  async function check(req) {
    const token = tokenFrom(req);
    if (!token) return { ok: false, code: 401, reason: 'no_token', token: null };
    if (!token.startsWith('orbit_')) return { ok: false, code: 401, reason: 'not_orbit_token', token };
    const info = await lookup(token);
    // app.use(path, ...) 안에서는 req.path 가 마운트 지점 기준으로 잘린다("/").
    // 기록은 실제 요청 주소로 남겨야 쓸모가 있으므로 originalUrl 에서 질의문자열만 뗀다.
    const rawUrl = String((req && (req.originalUrl || req.url)) || '');
    const path = rawUrl.split('?')[0] || String((req && req.path) || '');
    record(tokenPrefix(token), path, info.registered);
    if (mode() === 'enforce' && info.registered === false) {
      return { ok: false, code: 401, reason: 'token_not_registered', token, info };
    }
    return { ok: true, token, info, mode: mode() };
  }

  async function middleware(req, res, next) {
    const r = await check(req);
    if (r.ok) return next();
    return res.status(r.code || 401).json({
      error: r.code === 401 ? 'unauthorized' : 'forbidden',
      reason: r.reason,
      mode: mode(),
    });
  }

  /** 관찰 결과를 한 시간 단위로 표에 남긴다(토큰 값 아님, 접두어·경로·건수). */
  async function flush(poolOverride) {
    const pool = poolOverride || (typeof getPool === 'function' ? getPool() : null);
    if (!pool?.query) return { flushed: 0, reason: 'no_db' };
    const rows = [...calls.entries()];
    if (!rows.length) return { flushed: 0 };
    calls.clear();
    const hour = new Date(now());
    hour.setUTCMinutes(0, 0, 0);
    let n = 0;
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS orbit_token_calls (
        hour_utc TIMESTAMPTZ NOT NULL,
        token_prefix TEXT NOT NULL,
        path TEXT NOT NULL,
        registered BOOLEAN,
        calls INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (hour_utc, token_prefix, path, registered)
      )`);
      for (const [key, count] of rows) {
        const [prefix, path, reg] = key.split('|');
        const registered = reg === 'true' ? true : reg === 'false' ? false : null;
        await pool.query(
          `INSERT INTO orbit_token_calls (hour_utc, token_prefix, path, registered, calls)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (hour_utc, token_prefix, path, registered)
           DO UPDATE SET calls = orbit_token_calls.calls + EXCLUDED.calls`,
          [hour.toISOString(), prefix, path, registered, count]
        );
        n += count;
      }
    } catch (e) {
      logger.warn?.('[orbit-token-guard] flush 실패:', e.message);
      return { flushed: 0, reason: e.message };
    }
    return { flushed: n };
  }

  function summary() {
    return {
      mode: mode(),
      totalCalls: [...calls.values()].reduce((s, v) => s + v, 0),
      byPath: [...calls.entries()]
        .map(([key, count]) => {
          const [prefix, path, reg] = key.split('|');
          return { prefix, path, registered: reg === 'true' ? true : reg === 'false' ? false : null, count };
        })
        .sort((a, b) => b.count - a.count),
      unknownTokens: [...unknown.entries()].map(([prefix, v]) => ({
        prefix, calls: v.calls, firstSeen: v.firstSeen, lastSeen: v.lastSeen, paths: [...v.paths],
      })).sort((a, b) => b.calls - a.calls),
      note: mode() === 'observe'
        ? '관찰 단계 — 미등록 토큰도 통과시키고 기록만 한다. 등록 토큰 데몬 카나리 확인 뒤 ORBIT_TOKEN_MODE=enforce 로 바꾼다.'
        : '강제 단계 — 미등록 토큰은 401.',
      flushIntervalMs: FLUSH_MS,
      cacheTtlMs: ttlMs,
      tokenStorage: '접두어 12자만 저장(토큰 값 미저장)',
    };
  }

  function startAutoFlush() {
    const timer = setInterval(() => { flush().catch(() => {}); }, FLUSH_MS);
    if (typeof timer.unref === 'function') timer.unref();
    return timer;
  }

  return { check, middleware, flush, summary, startAutoFlush, tokenPrefix, mode };
}

// 잠글 대상 주소 — server.js 에서 `token.startsWith('orbit_')` 만 보던 곳들.
const ORBIT_TOKEN_PATHS = [
  '/api/vision/server-worker',
  '/api/vision/queue-push',
  '/api/vision/spool',
  '/api/vision/spool/list',
  '/api/vision/spool/file',
  '/api/vision/spool/stat',
  '/api/vision/screen-input',
  '/api/xray/proposals',
  '/api/sheet/issues',
  '/api/sheet/deployment',
  '/api/sheet/crashes',
  '/api/sheet/roadmap',
  // 아래 둘은 '/api/admin/' 아래에 있지만 실제 확인은 `token.startsWith('orbit_')` 뿐이었다.
  // rename-user 는 쓰기(직원 표시명 변경)이므로 같은 문 뒤에 둔다.
  '/api/admin/rename-user',
  '/api/admin/ecount-receivables',
];

module.exports = { createOrbitTokenGuard, ORBIT_TOKEN_PATHS, tokenPrefix, toBool };
