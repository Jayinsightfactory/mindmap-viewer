'use strict';
/**
 * routes/data-diet.js — DB 덩치 정리 API (관리자 전용)
 *
 *   GET  /api/data/diet/plan          세 대상의 계획(읽기만, Before → After 추정)
 *   POST /api/data/diet/tokens        정크 토큰 배치 삭제        (기본 dryRun=true)
 *   POST /api/data/diet/relations     오래된 파생 관계 정리      (기본 dryRun=true, ?rebuild=1)
 *   POST /api/data/diet/thumbnails    썸네일 Drive 이관 후 비우기 (기본 dryRun=true)
 *   GET  /api/data/diet/thumbnails/ids     후보 목록(작은 튜플) 한 번에 — 바깥 업로더의 첫 걸음
 *   POST /api/data/diet/thumbnails/fetch   id 목록으로 썸네일 원본만(PK 조회, ≤200행)
 *   GET  /api/data/diet/thumbnails/page    썸네일 원본 페이지 내보내기 (앞의 둘이 느릴 때 대안)
 *   POST /api/data/diet/thumbnails/confirm 바깥 업로더가 올린 결과로 썸네일 비우기 (파일 id 필수)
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

  // [2026-11-30] 서버 서비스 계정은 Drive 용량 0(403)이라 직접 못 올린다. 그때는 바깥 업로더(gog CLI,
  //   운영자 본인 계정)가 페이지를 받아 올리고, 올린 증거를 confirm 으로 돌려준다.
  //   둘 다 위 router.use(관리자 전용) 뒤에 있다 — 주소를 아는 것과 실행 권한은 무관하다.
  router.get('/thumbnails/page', async (req, res) => {
    const db = pool(res);
    if (!db) return;
    try {
      const out = await mod.listThumbnailPage(db, {
        keepDays: toInt(q(req, 'keepDays'), undefined, 1, 3650),
        limit: toInt(q(req, 'limit'), undefined, 1, 200),
        afterTs: q(req, 'afterTs') || null,
        afterId: q(req, 'afterId') || null,
      });
      res.json({ ok: true, ...out });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 후보 목록은 한 번만 싸게 받고(썸네일 없이), 원본은 id 로 페이지씩 가져온다.
  //   events 에 (type, thumbnail) 인덱스가 없어서, 조건을 매 페이지 다시 훑으면 30~100초씩 걸린다(2026-11-30 실측).
  router.get('/thumbnails/ids', async (req, res) => {
    const db = pool(res);
    if (!db) return;
    try {
      const out = await mod.listThumbnailIds(db, {
        keepDays: toInt(q(req, 'keepDays'), undefined, 1, 3650),
        limit: toInt(q(req, 'limit'), undefined, 1, 50000),
      });
      res.json({ ok: true, ...out });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/thumbnails/fetch', async (req, res) => {
    const db = pool(res);
    if (!db) return;
    try {
      const out = await mod.fetchThumbnails(db, { ids: (req.body || {}).ids });
      res.status(out.skipped ? 400 : 200).json({ ok: !out.skipped, ...out });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/thumbnails/confirm', async (req, res) => {
    const db = pool(res);
    if (!db) return;
    try {
      const body = req.body || {};
      const out = await mod.confirmThumbnailArchive(db, {
        ids: body.ids,
        bytes: body.bytes,
        driveFileId: body.driveFileId,
        fileName: body.fileName,
        gzBytes: body.gzBytes,
        userId: body.userId,
        day: body.day,
      });
      // 증거 없이 온 요청은 400 — 서버는 아무 행도 비우지 않았다.
      res.status(out.skipped && out.reason ? 400 : 200).json({ ok: !(out.skipped && out.reason), ...out });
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
