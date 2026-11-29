#!/usr/bin/env node
'use strict';
/**
 * scripts/orbit-db-diet.js — Orbit PG 남은 덩치 3종 정리 CLI
 *
 * 사용법:
 *   node scripts/orbit-db-diet.js                          # 전체 계획(dry-run, 읽기만)
 *   node scripts/orbit-db-diet.js --target tokens --apply
 *   node scripts/orbit-db-diet.js --target relations --apply --keep-days 45
 *   node scripts/orbit-db-diet.js --target thumbnails --apply --thumb-keep-days 3
 *   node scripts/orbit-db-diet.js --target relations --rebuild --apply
 *   node scripts/orbit-db-diet.js --target reclaim --reclaim-table events --apply
 *   node scripts/orbit-db-diet.js --target restore --restore-file ~/orbit-thumb-U-1-2026-11-19.json.gz --apply
 *   node scripts/orbit-db-diet.js --json
 *
 * 안전 규칙:
 *   - 기본은 dry-run. --apply 를 줘야만 쓰기(DELETE/UPDATE/VACUUM ANALYZE)를 한다.
 *   - 썸네일은 Drive 업로드(+검증)가 끝난 그룹만 비운다. Drive 설정이 없으면 아무것도 지우지 않는다.
 *   - VACUUM FULL 은 쓰지 않는다(테이블 잠금). 파일 크기 회수는 --target reclaim 안내를 따른다.
 *   - DATABASE_URL·토큰 값은 절대 출력하지 않는다.
 */

require('dotenv').config();

const diet = require('../src/orbit-db-diet');

const TARGETS = ['all', 'tokens', 'relations', 'thumbnails', 'reclaim', 'restore'];

function parseArgs(argv = []) {
  const opts = {
    target: 'all',
    apply: false,
    dryRun: true,
    json: false,
    rebuild: false,
    verify: true,
    vacuum: true,
    protectNewest: true,
    batchSize: undefined,
    maxBatches: undefined,
    sleepSeconds: undefined,
    keepDays: undefined,        // relations / 공통
    tokenKeepDays: undefined,   // session
    apiKeepDays: undefined,
    activeDays: undefined,
    thumbKeepDays: undefined,
    reclaimTable: 'events',
    sampleSize: undefined,
    restoreFile: undefined,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--apply') { opts.apply = true; opts.dryRun = false; }
    else if (arg === '--dry-run') { opts.apply = false; opts.dryRun = true; }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--rebuild') opts.rebuild = true;
    else if (arg === '--no-verify') opts.verify = false;
    else if (arg === '--no-vacuum') opts.vacuum = false;
    else if (arg === '--no-protect-newest') opts.protectNewest = false;
    else if (arg === '--target' && next() !== undefined) {
      const t = String(argv[i]).trim();
      if (!TARGETS.includes(t)) throw new Error(`unknown --target: ${t} (${TARGETS.join('|')})`);
      opts.target = t;
    }
    else if (arg === '--batch-size' && next() !== undefined) opts.batchSize = clampInt(argv[i], 1, 50000);
    else if (arg === '--max-batches' && next() !== undefined) opts.maxBatches = clampInt(argv[i], 1, 500);
    else if (arg === '--sleep-sec' && next() !== undefined) {
      const s = Number(argv[i]);
      if (Number.isFinite(s) && s >= 0) opts.sleepSeconds = Math.min(s, 5);
    }
    else if (arg === '--keep-days' && next() !== undefined) opts.keepDays = clampInt(argv[i], 1, 3650);
    else if (arg === '--token-keep-days' && next() !== undefined) opts.tokenKeepDays = clampInt(argv[i], 1, 3650);
    else if (arg === '--api-keep-days' && next() !== undefined) opts.apiKeepDays = clampInt(argv[i], 1, 3650);
    else if (arg === '--active-days' && next() !== undefined) opts.activeDays = clampInt(argv[i], 1, 3650);
    else if (arg === '--thumb-keep-days' && next() !== undefined) opts.thumbKeepDays = clampInt(argv[i], 1, 3650);
    else if (arg === '--sample-size' && next() !== undefined) opts.sampleSize = clampInt(argv[i], 10, 5000);
    else if (arg === '--reclaim-table' && next() !== undefined) opts.reclaimTable = String(argv[i]);
    else if (arg === '--restore-file' && next() !== undefined) opts.restoreFile = String(argv[i]);
  }
  return opts;
}

function clampInt(v, min, max) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(Math.max(n, min), max);
}

function tokenOptions(o) {
  return Object.assign(
    { dryRun: o.dryRun },
    o.tokenKeepDays !== undefined ? { keepDaysSession: o.tokenKeepDays } : {},
    o.apiKeepDays !== undefined ? { keepDaysApi: o.apiKeepDays } : {},
    o.activeDays !== undefined ? { activeDays: o.activeDays } : {},
    o.batchSize !== undefined ? { batchSize: o.batchSize } : {},
    o.maxBatches !== undefined ? { maxBatches: o.maxBatches } : {},
    o.sleepSeconds !== undefined ? { sleepSeconds: o.sleepSeconds } : {},
    { vacuum: o.vacuum, protectNewestPerUser: o.protectNewest }
  );
}

function relationOptions(o) {
  return Object.assign(
    { dryRun: o.dryRun },
    o.keepDays !== undefined ? { keepDays: o.keepDays } : {},
    o.batchSize !== undefined ? { batchSize: o.batchSize } : {},
    o.maxBatches !== undefined ? { maxBatches: o.maxBatches } : {},
    o.sleepSeconds !== undefined ? { sleepSeconds: o.sleepSeconds } : {}
  );
}

function thumbnailOptions(o) {
  return Object.assign(
    { dryRun: o.dryRun, verify: o.verify },
    o.thumbKeepDays !== undefined ? { keepDays: o.thumbKeepDays } : {},
    o.batchSize !== undefined ? { batchSize: o.batchSize } : {},
    o.maxBatches !== undefined ? { maxBatches: o.maxBatches } : {},
    o.sleepSeconds !== undefined ? { sleepSeconds: o.sleepSeconds } : {},
    o.sampleSize !== undefined ? { sampleSize: o.sampleSize } : {}
  );
}

function fmt(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function line(label, value) {
  return `  ${String(label).padEnd(26)} ${value}`;
}

function formatPlan(p) {
  if (!p || p.skipped) return [`  건너뜀: ${p ? p.reason : 'no-plan'}`];
  const out = [];
  out.push(`[${p.target}] ${p.table}  ${fmt(p.tableSizeMB)}MB · 행≈${fmt(p.rowCount)}`);
  out.push(line('정리 후보', `${fmt(p.candidateCount)}${p.candidateCountCapped ? '+' : ''} 행`));
  out.push(line('예상 회수(논리)', `${fmt(p.estimatedReclaimableMB)}MB`));
  if (p.rowsByTypeSample) out.push(line('유형 분포(샘플)', p.rowsByTypeSample.map((r) => `${r.key || 'null'}=${fmt(r.count)}`).join(' · ')));
  if (p.rowsBySourceSample) out.push(line('출처 분포(샘플)', p.rowsBySourceSample.map((r) => `${r.key || 'null'}=${fmt(r.count)}`).join(' · ')));
  if (p.candidateByRelTypeSample) out.push(line('관계종류(샘플)', p.candidateByRelTypeSample.slice(0, 6).map((r) => `${r.key}=${fmt(r.count)}`).join(' · ')));
  if (p.avgThumbnailKB) out.push(line('썸네일 평균', `${p.avgThumbnailKB}KB × ${fmt(p.candidateCount)} → 아카이브≈${fmt(p.estimatedArchiveMB)}MB`));
  if (p.policy) out.push(line('보존 규칙', p.policy.rule || ''));
  return out;
}

function formatApply(r) {
  if (!r) return ['  (결과 없음)'];
  if (r.skipped) return [`  건너뜀: ${r.reason}${r.message ? ' — ' + r.message : ''}`];
  if (r.target === 'thumbnails') {
    return [
      `  올린 파일 ${fmt(r.uploadedFiles)}개 · 비운 행 ${fmt(r.archivedRows)} · 원본 ${fmt(Math.round(r.archivedBytes / 1024 / 1024))}MB`,
      r.errors?.length ? `  실패 그룹 ${r.errors.length}개(DB 보존): ${r.errors.slice(0, 3).map((e) => `${e.day}:${e.error}`).join(' | ')}` : '  실패 없음',
    ];
  }
  if (r.target === 'reclaim') {
    return [
      `  ${r.table}: ${fmt(r.beforeMB)}MB → ${fmt(r.afterMB)}MB (VACUUM ANALYZE ${r.vacuumAnalyzeRan ? '실행' : '미실행'})`,
      ...r.guidance.map((g) => '  · ' + g),
    ];
  }
  return [`  삭제 ${fmt(r.deleted)}행 · 배치 ${fmt(r.batchesRun)}회 · 계획 후보 ${fmt(r.plannedCandidateCount)}`];
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!process.env.DATABASE_URL) {
    console.error('[db-diet] DATABASE_URL 이 없습니다.');
    process.exitCode = 1;
    return;
  }

  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, connectionTimeoutMillis: 10000 });
  const report = { mode: opts.dryRun ? 'dry-run' : 'apply', target: opts.target, startedAt: new Date().toISOString() };

  try {
    if (opts.target === 'all' && opts.dryRun) {
      report.estimate = await diet.estimateReduction(pool, {
        token: tokenOptions(opts),
        relation: relationOptions(opts),
        thumbnail: thumbnailOptions(opts),
      });
    }

    if (opts.target === 'tokens' || opts.target === 'all') {
      report.tokens = await diet.runTokenCleanup(pool, tokenOptions(opts));
    }
    if (opts.target === 'relations' || opts.target === 'all') {
      report.relations = await diet.runRelationCleanup(pool, relationOptions(opts));
      if (opts.rebuild) {
        report.rebuild = await diet.rebuildRelationWindow(pool, { dryRun: opts.dryRun, maxWindows: opts.maxBatches || 6 });
      }
    }
    if (opts.target === 'thumbnails' || opts.target === 'all') {
      report.thumbnails = await diet.archiveThumbnails(pool, thumbnailOptions(opts));
    }
    if (opts.target === 'reclaim') {
      report.reclaim = await diet.reclaimSpace(pool, { table: opts.reclaimTable, dryRun: opts.dryRun });
    }
    if (opts.target === 'restore') {
      if (!opts.restoreFile) throw new Error('--target restore 에는 --restore-file <아카이브 .json.gz> 가 필요합니다.');
      const zlib = require('zlib');
      const fs = require('fs');
      const raw = fs.readFileSync(opts.restoreFile);
      const text = opts.restoreFile.endsWith('.gz') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
      report.restore = await diet.restoreThumbnails(pool, { payload: JSON.parse(text), dryRun: opts.dryRun });
    }
  } finally {
    await pool.end();
  }

  report.finishedAt = new Date().toISOString();

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const out = [`=== Orbit DB Diet (${report.mode.toUpperCase()}) ===`];
  if (report.estimate) {
    out.push(`DB ${fmt(report.estimate.databaseSizeMB)}MB · 예상 논리 회수 ${fmt(report.estimate.estimatedReclaimableMB)}MB → ${fmt(report.estimate.estimatedLiveSizeAfterMB)}MB`);
    out.push(`  ${report.estimate.physicalShrinkNote}`);
  }
  for (const k of ['tokens', 'relations', 'thumbnails']) {
    if (!report[k]) continue;
    out.push('');
    out.push(...(report[k].mode === 'apply' ? formatApply(report[k]) : formatPlan(report[k])));
  }
  if (report.rebuild) {
    out.push('');
    out.push(`[재생성] ${report.rebuild.windows.map((w) => `${w.sinceHours}~${w.untilHours}h:${fmt(w.relations)}관계`).join(' · ')}`);
  }
  if (report.reclaim) {
    out.push('');
    out.push(...formatApply(report.reclaim));
  }
  if (report.restore) {
    out.push('');
    out.push(`[되돌리기] ${report.restore.dryRun ? '미리보기' : '실행'} — 복원 후보 ${fmt(report.restore.candidates)}행 · 되살림 ${fmt(report.restore.restored)}행`);
  }
  if (opts.dryRun) {
    out.push('');
    out.push('실제 실행: --apply (예: node scripts/orbit-db-diet.js --target tokens --apply)');
  }
  console.log(out.join('\n'));
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[db-diet] 실패:', err.message);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, tokenOptions, relationOptions, thumbnailOptions, formatPlan, formatApply, TARGETS };
