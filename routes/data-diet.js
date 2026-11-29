'use strict';
/**
 * routes/data-diet.js — DB 덩치 정리 API (관리자 전용)
 *
 *   GET  /api/data/diet/plan          세 대상의 계획(읽기만, Before → After 추정)
 *   POST /api/data/diet/tokens        정크 토큰 배치 삭제        (기본 dryRun=true)
 *   POST /api/data/diet/relations     오래된 파생 관계 정리      (기본 dryRun=true, ?rebuild=1)
 *   POST /api/data/diet/thumbnails    썸네일 Drive 이관 후 비우기 (기본 dryRun=true)
 *   POST /api/data/diet/reclaim       비잠금 VACUUM + 공간 회수 안내 (기본 dryRun=true)
 *
 * 안전:
 *   - router.use 로 모든 주소를 관리자 전용으로 잠근다. adminCheck 가 없거나 예외면 403(fail-closed).
 *   - dryRun 은 "명시적으로 false" 일 때만 해제된다(주소 오타·빈 값으로 삭제되지 않게).
 *   - 저장소가 공개이므로 주소를 아는 것과 실행 권한은 무관해야 한다.
 */
const express = require('express');
const { createCheckMiddleware } = require('../src/admin-gate');

function toBool(v, dflt) {
  if (v === undefined || v === null || v === '') return dflt;
  return !/^(0|false|no|off)$/i.test(String(v).trim());
}

function toInt(v, dflt, min, max) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(Math.max(n, min), max);
}

function createDataDietRouter({ getDb, adminCheck, diet } = {}) {
  const router = express.Router();
  const mod = diet || require('../src/orbit-db-diet');

  router.use(createCheckMiddleware(adminCheck));

  function pool(res) {
    const db = typeof getDb === 'function' ? getDb() : null;
    if (!db?.query) {
      res.status(503).json({ error: 'db not available' });
      return null;
    }
    return db;
  }

  const q = (req, key) => (req.query[key] !== undefined ? req.query[key] : req.body?.[key]);

  router.get('/plan', async (req, res) => {
    const db = pool(res);
    if (!db) return;
    try {
      const estimate = await mod.estimateReduction(db, {
        token: {
          keepDaysSession: toInt(q(req, 'tokenKeepDays'), undefined, 1, 3650),
          keepDaysApi: toInt(q(req, 'apiKeepDays'), undefined, 1, 3650),
          activeDays: toInt(q(req, 'activeDays'), undefined, 1, 3650),
        },
        relation: { keepDays: toInt(q(req, 'relationKeepDays'), undefined, 1, 3650) },
        thumbnail: { keepDays: toInt(q(req, 'thumbKeepDays'), undefined, 1, 3650) },
      });
      res.json({ ok: true, ...estimate });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/tokens', async (req, res) => {
    const db = pool(res);
    if (!db) return;
    try {
      const out = await mod.runTokenCleanup(db, {
        dryRun: toBool(q(req, 'dryRun'), true),
        keepDaysSession: toInt(q(req, 'keepDays'), undefined, 1, 3650),
        keepDaysApi: toInt(q(req, 'apiKeepDays'), undefined, 1, 3650),
        activeDays: toInt(q(req, 'activeDays'), undefined, 1, 3650),
        batchSize: toInt(q(req, 'batchSize'), undefined, 1, 50000),
        maxBatches: toInt(q(req, 'maxBatches'), undefined, 1, 500),
        protectNewestPerUser: toBool(q(req, 'protectNewest'), true),
      });
      res.json({ ok: true, ...out });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/relations', async (req, res) => {
    const db = pool(res);
    if (!db) return;
    try {
      const dryRun = toBool(q(req, 'dryRun'), true);
      const keepDays = toInt(q(req, 'keepDays'), undefined, 1, 3650);
      const out = await mod.runRelationCleanup(db, {
        dryRun,
        keepDays,
        batchSize: toInt(q(req, 'batchSize'), undefined, 1, 50000),
        maxBatches: toInt(q(req, 'maxBatches'), undefined, 1, 500),
      });
      let rebuild = null;
      if (toBool(q(req, 'rebuild'), false)) {
        rebuild = await mod.rebuildRelationWindow(db, { dryRun, maxWindows: toInt(q(req, 'maxWindows'), 6, 1, 48) });
      }
      res.json({ ok: true, ...out, ...(rebuild ? { rebuild } : {}) });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/thumbnails', async (req, res) => {
    const db = pool(res);
    if (!db) return;
    try {
      const out = await mod.archiveThumbnails(db, {
        dryRun: toBool(q(req, 'dryRun'), true),
        keepDays: toInt(q(req, 'keepDays'), undefined, 1, 3650),
        batchSize: toInt(q(req, 'batchSize'), undefined, 1, 5000),
        maxBatches: toInt(q(req, 'maxBatches'), undefined, 1, 500),
        verify: toBool(q(req, 'verify'), true),
      });
      res.json({ ok: true, ...out });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/reclaim', async (req, res) => {
    const db = pool(res);
    if (!db) return;
    try {
      const out = await mod.reclaimSpace(db, {
        table: String(q(req, 'table') || 'events'),
        dryRun: toBool(q(req, 'dryRun'), true),
      });
      res.json({ ok: true, ...out });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  return router;
}

module.exports = createDataDietRouter;
module.exports.toBool = toBool;
module.exports.toInt = toInt;
