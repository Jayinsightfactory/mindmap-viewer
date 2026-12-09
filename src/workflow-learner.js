'use strict';
/**
 * workflow-learner.js — 업무 워크플로우 자동 학습 엔진
 *
 * 목적: 사용자의 모든 행동을 시퀀스로 기록 → 반복 패턴 추출 → 자동화 템플릿 생성
 *
 * 데이터 수집 단계:
 * 1. Action Recording — 모든 행동을 원자 단위로 기록
 * 2. Sequence Building — 행동들을 작업 단위로 묶음
 * 3. Pattern Mining — 반복 시퀀스 추출
 * 4. Workflow Extraction — 플로우차트 생성
 * 5. Automation Template — 실행 가능한 자동화 스크립트 생성
 *
 * 저장: PostgreSQL (action_sequences, workflow_patterns) + ~/.orbit/workflows.json
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

// ─── PostgreSQL 연동 ───────────────────────────────────
let _getDb = null;
try {
  const dbPg = require('./db-pg');
  _getDb = dbPg.getDb;
} catch {}

function _pool() {
  return _getDb ? _getDb() : null;
}

/** action_sequences, workflow_patterns 테이블 자동 생성 */
async function _ensureTables() {
  const pool = _pool();
  if (!pool) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS action_sequences (
        id        SERIAL PRIMARY KEY,
        user_id   TEXT NOT NULL,
        sequence_json JSONB NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_action_seq_user ON action_sequences(user_id);

      CREATE TABLE IF NOT EXISTS workflow_patterns (
        id          SERIAL PRIMARY KEY,
        user_id     TEXT NOT NULL,
        pattern     TEXT NOT NULL,
        frequency   INTEGER NOT NULL DEFAULT 1,
        avg_duration_sec FLOAT NOT NULL DEFAULT 0,
        last_seen   TIMESTAMPTZ DEFAULT NOW(),
        score       FLOAT NOT NULL DEFAULT 0,
        UNIQUE(user_id, pattern)
      );
      CREATE INDEX IF NOT EXISTS idx_wf_pattern_user ON workflow_patterns(user_id);
    `);
  } catch (e) {
    console.warn('[workflow-learner] 테이블 생성 경고:', e.message);
  }
}

_ensureTables();

const WORKFLOWS_PATH = path.join(os.homedir(), '.orbit', 'workflows.json');
const ACTIONS_PATH = path.join(os.homedir(), '.orbit', 'action-log.jsonl');

let _workflows = { sequences: [], patterns: [], templates: [] };
let _currentSequence = null;
let _actionBuffer = [];
const _ACTION_BUFFER_MAX = 2000;
let _actionCounter = 0;

// ── 앱 세션 추적 (앱별 사용 시간 계산) ──
let _appSessions = {};  // { appName: { startTs, totalMs, switchCount } }
let _currentAppSession = null;  // { app, startTs }

// ── 앱 전환 시퀀스 추적 ──
let _appSwitchSequence = [];  // [{ from, to, ts, duration }] — 무제한 (DB 저장)

// ── 파일 활동 추적 ──
let _fileActivities = [];  // [{ path, action, app, ts }] — 최근 100개

function _loadWorkflows() {
  try { _workflows = JSON.parse(fs.readFileSync(WORKFLOWS_PATH, 'utf8')); } catch { _workflows = { sequences: [], patterns: [], templates: [] }; }
}

function _saveWorkflows() {
  try {
    fs.mkdirSync(path.dirname(WORKFLOWS_PATH), { recursive: true });
    fs.writeFileSync(WORKFLOWS_PATH, JSON.stringify(_workflows, null, 2));
  } catch {}
}

_loadWorkflows();

// ═══════════════════════════════════════════════════════════════
// 1단계: Action Recording — 모든 행동을 원자 단위로 기록
// ═══════════════════════════════════════════════════════════════

/**
 * 행동 기록 (키로거/마우스/스크린 캡처에서 호출)
 */
function recordAction(action) {
  const entry = {
    ts: Date.now(),
    type: action.type,         // app_switch, click, type, scroll, shortcut, copy, paste, wait, screen_change, file_open, file_save
    app: action.app || '',
    window: action.window || '',
    detail: action.detail || '',  // 클릭 위치, 입력 내용 요약, 단축키 등
    region: action.region || '', // 화면 영역 (LT/RT/LB/RB)
    duration: action.duration || 0,
    visionContext: action.visionContext || '', // Vision 분석 결과
  };

  _actionBuffer.push(entry);
  _actionCounter++;
  if (_actionBuffer.length > _ACTION_BUFFER_MAX) {
    _actionBuffer = _actionBuffer.slice(-_ACTION_BUFFER_MAX);
  }

  // JSONL로 영구 기록 (원본 데이터)
  try {
    fs.appendFileSync(ACTIONS_PATH, JSON.stringify(entry) + '\n');
  } catch {}

  // ── 앱 세션 추적 (사용 시간 계산) ──
  if (entry.app && entry.type === 'app_switch') {
    _trackAppSession(entry.app, entry.ts);
  }

  // ── 파일 활동 감지 (윈도우 타이틀에서 파일 경로 추출) ──
  if (entry.window) {
    _detectFileActivity(entry.window, entry.app, entry.ts);
  }

  // 시퀀스 관리
  if (!_currentSequence) {
    _startNewSequence(entry);
  } else {
    // 앱 전환 또는 5분 공백 → 새 시퀀스
    const gap = entry.ts - (_currentSequence.lastActionTs || entry.ts);
    if (entry.type === 'app_switch' || gap > 5 * 60 * 1000) {
      _endSequence();
      _startNewSequence(entry);
    } else {
      _currentSequence.actions.push(entry);
      _currentSequence.lastActionTs = entry.ts;
      _currentSequence.actionCount++;
    }
  }

  // 100개 행동마다 패턴 분석
  if (_actionCounter % 100 === 0) {
    _analyzePatterns();
  }
}

/**
 * 앱 세션 추적 — 앱 전환 시 이전 앱 시간 기록
 */
function _trackAppSession(newApp, ts) {
  // 이전 앱 세션 종료
  if (_currentAppSession && _currentAppSession.app !== newApp) {
    const prevApp = _currentAppSession.app;
    const duration = ts - _currentAppSession.startTs;
    if (!_appSessions[prevApp]) _appSessions[prevApp] = { totalMs: 0, switchCount: 0 };
    _appSessions[prevApp].totalMs += duration;
    _appSessions[prevApp].switchCount++;

    // 앱 전환 시퀀스 기록 (메모리: 최근 500개)
    _appSwitchSequence.push({ from: prevApp, to: newApp, ts, duration });
    if (_appSwitchSequence.length > 500) _appSwitchSequence = _appSwitchSequence.slice(-500);
  }
  // 새 앱 세션 시작
  _currentAppSession = { app: newApp, startTs: ts };
}

/**
 * 윈도우 타이틀에서 파일 활동 감지
 * Excel: "매출분석.xlsx - Excel"
 * Word: "보고서.docx - Word"
 * 탐색기: "C:\Users\..."
 */
const _filePatterns = [
  /([^\\\/:*?"<>|]+\.xlsx?)(?:\s*[-–—]\s|$)/i,
  /([^\\\/:*?"<>|]+\.docx?)(?:\s*[-–—]\s|$)/i,
  /([^\\\/:*?"<>|]+\.pptx?)(?:\s*[-–—]\s|$)/i,
  /([^\\\/:*?"<>|]+\.pdf)(?:\s*[-–—]\s|$)/i,
  /([^\\\/:*?"<>|]+\.csv)(?:\s*[-–—]\s|$)/i,
  /([^\\\/:*?"<>|]+\.hwp)(?:\s*[-–—]\s|$)/i,
  /([^\\\/:*?"<>|]+\.txt)(?:\s*[-–—]\s|$)/i,
];
let _lastDetectedFile = '';

function _detectFileActivity(windowTitle, app, ts) {
  for (const pattern of _filePatterns) {
    const m = windowTitle.match(pattern);
    if (m && m[1]) {
      const fileName = m[1].trim();
      if (fileName !== _lastDetectedFile) {
        _lastDetectedFile = fileName;
        const activity = { file: fileName, app, ts: new Date(ts).toISOString(), action: 'open' };
        _fileActivities.push(activity);
        if (_fileActivities.length > 100) _fileActivities = _fileActivities.slice(-100);
        // 저장 감지는 Ctrl+S 이벤트에서 처리 (shortcut type)
      }
      break;
    }
  }
}

function _startNewSequence(firstAction) {
  _currentSequence = {
    id: `seq-${Date.now()}`,
    startTs: firstAction.ts,
    lastActionTs: firstAction.ts,
    app: firstAction.app,
    window: firstAction.window,
    actions: [firstAction],
    actionCount: 1,
  };
}

function _endSequence() {
  if (!_currentSequence || _currentSequence.actionCount < 3) return;

  // 시퀀스 요약
  const seq = _currentSequence;
  const summary = {
    id: seq.id,
    app: seq.app,
    startWindow: seq.actions[0]?.window || '',
    endWindow: seq.actions[seq.actions.length - 1]?.window || '',
    actionCount: seq.actionCount,
    duration: seq.lastActionTs - seq.startTs,
    startTs: new Date(seq.startTs).toISOString(),

    // 행동 시그니처 (자동화 매칭용)
    signature: _buildSignature(seq.actions),

    // 행동 요약
    actionSummary: _summarizeActions(seq.actions),

    // 원본 액션 (최대 50개)
    actions: seq.actions.slice(0, 50),
  };

  _workflows.sequences.push(summary);
  // 최근 200개만 유지
  if (_workflows.sequences.length > 200) {
    _workflows.sequences = _workflows.sequences.slice(-200);
  }

  _saveWorkflows();

  // DB에 시퀀스 저장 (비동기, 에러 무시)
  if (_currentUserId) {
    _saveAppSequenceToDB(_currentUserId, [summary]).catch(() => {});
  }

  _currentSequence = null;
}

// ═══════════════════════════════════════════════════════════════
// 2단계: Signature — 행동 시퀀스의 지문 생성
// ═══════════════════════════════════════════════════════════════

/**
 * 행동 시퀀스 → 시그니처 문자열 (패턴 매칭용)
 * 예: "excel:click→type→click→shortcut:ctrl+c→app_switch:chrome→paste"
 */
function _buildSignature(actions) {
  return actions.slice(0, 20).map(a => {
    const app = (a.app || '').split('.')[0];
    switch (a.type) {
      case 'app_switch': return `→${app}`;
      case 'click': return `${app}:click${a.region ? ':' + a.region : ''}`;
      case 'type': return `${app}:type`;
      case 'shortcut': return `${app}:${a.detail || 'key'}`;
      case 'copy': return 'copy';
      case 'paste': return 'paste';
      case 'scroll': return `${app}:scroll`;
      case 'screen_change': return `${app}:change`;
      default: return a.type;
    }
  }).join('|');
}

// ═══════════════════════════════════════════════════════════════
// 3단계: Pattern Mining — 반복 시퀀스 추출 (슬라이딩 윈도우 + DB)
// ═══════════════════════════════════════════════════════════════

/**
 * 앱 전환 시퀀스에서 길이 2~5 슬라이딩 윈도우로 앱 시퀀스 추출
 * 예: [A, B, C, D] → [A→B, B→C, A→B→C, B→C→D, ...]
 */
function _extractAppSubsequences(switches) {
  const appList = switches.map(s => s.to);
  const counts = {};  // pattern → { count, totalDurationMs }
  for (let len = 2; len <= Math.min(5, appList.length); len++) {
    for (let i = 0; i <= appList.length - len; i++) {
      const sub = appList.slice(i, i + len).join('→');
      if (!counts[sub]) counts[sub] = { count: 0, totalDurationMs: 0 };
      counts[sub].count++;
      // 해당 구간의 총 체류 시간 합산
      for (let j = i; j < i + len; j++) {
        counts[sub].totalDurationMs += (switches[j].duration || 0);
      }
    }
  }
  return counts;
}

/**
 * 자동화 점수 계산
 * automationScore = min(1.0, freq/10 * avgDurationSec/300)
 */
function _calcAutomationScore(freq, avgDurationMs) {
  const avgSec = avgDurationMs / 1000;
  return Math.min(1.0, (freq / 10) * (avgSec / 300));
}

/**
 * 앱 전환 시퀀스를 DB에 저장
 */
async function _saveAppSequenceToDB(userId, switches) {
  const pool = _pool();
  if (!pool || !userId) return;
  try {
    await pool.query(
      `INSERT INTO action_sequences (user_id, sequence_json) VALUES ($1, $2)`,
      [userId, JSON.stringify(switches)]
    );
  } catch (e) {
    console.warn('[workflow-learner] sequence DB 저장 실패:', e.message);
  }
}

/**
 * 패턴 빈도를 DB에 upsert (workflow_patterns 테이블)
 */
async function _upsertPatternsToDB(userId, countsMap) {
  const pool = _pool();
  if (!pool || !userId) return;
  for (const [pattern, data] of Object.entries(countsMap)) {
    const avgDurationSec = data.count > 0 ? (data.totalDurationMs / data.count / 1000) : 0;
    const score = _calcAutomationScore(data.count, data.totalDurationMs / data.count);
    try {
      await pool.query(`
        INSERT INTO workflow_patterns (user_id, pattern, frequency, avg_duration_sec, last_seen, score)
        VALUES ($1, $2, $3, $4, NOW(), $5)
        ON CONFLICT (user_id, pattern) DO UPDATE
          SET frequency        = workflow_patterns.frequency + EXCLUDED.frequency,
              avg_duration_sec = (workflow_patterns.avg_duration_sec + EXCLUDED.avg_duration_sec) / 2,
              last_seen        = NOW(),
              score            = EXCLUDED.score
      `, [userId, pattern, data.count, avgDurationSec, score]);
    } catch (e) {
      console.warn('[workflow-learner] pattern upsert 실패:', e.message);
    }
  }
}

// 현재 분석 중인 userId (recordAction 호출 시 주입)
let _currentUserId = null;

function setUserId(userId) { _currentUserId = userId; }

function _analyzePatterns() {
  const sequences = _workflows.sequences;
  if (sequences.length < 5) return;

  // ── 기존: 시그니처 기반 서브시퀀스 (행동 레벨) ──
  const sigCounts = {};
  sequences.forEach(seq => {
    const sig = seq.signature;
    if (!sig || sig.length < 10) return;
    const parts = sig.split('|');
    for (let len = 3; len <= Math.min(8, parts.length); len++) {
      for (let i = 0; i <= parts.length - len; i++) {
        const sub = parts.slice(i, i + len).join('|');
        if (!sigCounts[sub]) sigCounts[sub] = { count: 0, apps: new Set(), examples: [] };
        sigCounts[sub].count++;
        sigCounts[sub].apps.add(seq.app || '');
        if (sigCounts[sub].examples.length < 3) sigCounts[sub].examples.push(seq.id);
      }
    }
  });

  const patterns = Object.entries(sigCounts)
    .filter(([_, v]) => v.count >= 2)
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 20)
    .map(([sig, data]) => ({
      signature: sig,
      count: data.count,
      steps: sig.split('|').length,
      apps: [...data.apps],
      examples: data.examples,
      automatable: _assessAutomatability(sig),
      description: _describePattern(sig),
    }));

  _workflows.patterns = patterns;
  _saveWorkflows();

  // ── 신규: 앱 전환 슬라이딩 윈도우 → DB upsert ──
  if (_appSwitchSequence.length >= 2) {
    const appCounts = _extractAppSubsequences(_appSwitchSequence);

    // TOP 10 빈도 순 필터 (메모리 내 빠른 캐시 갱신)
    const top10 = Object.entries(appCounts)
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 10);
    _workflows.appPatterns = top10.map(([pattern, data]) => ({
      pattern,
      count: data.count,
      avgDurationSec: Math.round(data.totalDurationMs / data.count / 1000),
      isRoutine: data.count >= 3,
      automationScore: _calcAutomationScore(data.count, data.totalDurationMs / data.count),
    }));

    // DB 비동기 upsert (에러 무시)
    if (_currentUserId) {
      _upsertPatternsToDB(_currentUserId, appCounts).catch(() => {});
    }
  }

  // 자동화 가능 패턴이 있으면 템플릿 생성
  patterns.filter(p => p.automatable.score > 0.7).forEach(p => {
    if (!_workflows.templates.find(t => t.signature === p.signature)) {
      _generateTemplate(p);
    }
  });
}

/**
 * 패턴의 자동화 가능성 평가
 */
function _assessAutomatability(signature) {
  const steps = signature.split('|');
  let score = 0;
  const reasons = [];

  // 반복적 클릭 패턴 → 자동화 가능
  const clickCount = steps.filter(s => s.includes('click')).length;
  if (clickCount > 3) { score += 0.3; reasons.push(`반복 클릭 ${clickCount}회`); }

  // 복사→붙여넣기 패턴 → 높은 자동화
  if (signature.includes('copy') && signature.includes('paste')) {
    score += 0.4; reasons.push('복사-붙여넣기 워크플로우');
  }

  // 앱 전환 패턴 → 데이터 연동 자동화
  const appSwitches = steps.filter(s => s.startsWith('→')).length;
  if (appSwitches >= 2) { score += 0.3; reasons.push(`${appSwitches}회 앱 전환 (데이터 연동)`); }

  // 입력→클릭 반복 → 폼 자동화
  const typeClickPattern = signature.match(/type\|.*?click/g);
  if (typeClickPattern && typeClickPattern.length >= 2) {
    score += 0.3; reasons.push('폼 입력 패턴');
  }

  // 단축키 사용 → 이미 반자동화된 작업
  const shortcuts = steps.filter(s => s.includes('ctrl') || s.includes('cmd')).length;
  if (shortcuts > 0) { score += 0.1; reasons.push(`단축키 ${shortcuts}회`); }

  return { score: Math.min(1.0, score), reasons };
}

/**
 * 패턴을 사람이 읽을 수 있는 설명으로 변환
 */
function _describePattern(signature) {
  const steps = signature.split('|');
  const descriptions = [];

  steps.forEach(s => {
    if (s.startsWith('→')) descriptions.push(`${s.slice(1)}으로 전환`);
    else if (s.includes(':click')) descriptions.push('클릭');
    else if (s.includes(':type')) descriptions.push('입력');
    else if (s === 'copy') descriptions.push('복사');
    else if (s === 'paste') descriptions.push('붙여넣기');
    else if (s.includes(':scroll')) descriptions.push('스크롤');
    else if (s.includes('ctrl+c') || s.includes('cmd+c')) descriptions.push('복사(단축키)');
    else if (s.includes('ctrl+v') || s.includes('cmd+v')) descriptions.push('붙여넣기(단축키)');
    else if (s.includes('ctrl+s') || s.includes('cmd+s')) descriptions.push('저장');
  });

  return descriptions.join(' → ');
}

// ═══════════════════════════════════════════════════════════════
// 4단계: Workflow Extraction — 플로우차트 생성
// ═══════════════════════════════════════════════════════════════

function _summarizeActions(actions) {
  const apps = [...new Set(actions.map(a => a.app).filter(Boolean))];
  const types = {};
  actions.forEach(a => { types[a.type] = (types[a.type] || 0) + 1; });

  const windows = [...new Set(actions.map(a => a.window).filter(Boolean))].slice(0, 5);

  // Vision 인사이트 수집
  const visionInsights = actions
    .filter(a => a.visionContext)
    .map(a => a.visionContext)
    .slice(0, 5);

  return {
    apps,
    windows,
    actionTypes: types,
    visionInsights,
    totalActions: actions.length,
  };
}

// ═══════════════════════════════════════════════════════════════
// 5단계: Automation Template 생성
// ═══════════════════════════════════════════════════════════════

function _generateTemplate(pattern) {
  const template = {
    id: `tpl-${Date.now()}`,
    signature: pattern.signature,
    description: pattern.description,
    steps: pattern.signature.split('|').map((step, i) => ({
      order: i + 1,
      action: step,
      description: _describeStep(step),
      automationType: _getAutomationType(step),
    })),
    repeatCount: pattern.count,
    automatable: pattern.automatable,
    createdAt: new Date().toISOString(),
    status: 'learned', // learned → suggested → approved → active
  };

  _workflows.templates.push(template);
  if (_workflows.templates.length > 50) {
    _workflows.templates = _workflows.templates.slice(-50);
  }
  _saveWorkflows();

  console.log(`[workflow-learner] 자동화 템플릿 생성: ${pattern.description} (${pattern.count}회 반복)`);
  return template;
}

function _describeStep(step) {
  if (step.startsWith('→')) return `${step.slice(1)} 앱 실행`;
  if (step.includes(':click:LT')) return '화면 좌측 상단 클릭';
  if (step.includes(':click:RT')) return '화면 우측 상단 클릭';
  if (step.includes(':click:LB')) return '화면 좌측 하단 클릭';
  if (step.includes(':click:RB')) return '화면 우측 하단 클릭';
  if (step.includes(':click')) return '클릭';
  if (step.includes(':type')) return '텍스트 입력';
  if (step === 'copy') return '클립보드에 복사';
  if (step === 'paste') return '클립보드에서 붙여넣기';
  if (step.includes(':scroll')) return '스크롤';
  if (step.includes('ctrl+s') || step.includes('cmd+s')) return '파일 저장';
  if (step.includes('ctrl+z') || step.includes('cmd+z')) return '실행 취소';
  return step;
}

function _getAutomationType(step) {
  if (step.startsWith('→')) return 'app_launch';
  if (step.includes(':click')) return 'ui_click';
  if (step.includes(':type')) return 'keyboard_input';
  if (step === 'copy' || step === 'paste') return 'clipboard';
  if (step.includes('ctrl') || step.includes('cmd')) return 'shortcut';
  return 'other';
}

// ═══════════════════════════════════════════════════════════════
// 외부 API
// ═══════════════════════════════════════════════════════════════

/**
 * 현재 학습 상태 반환
 */
function getStatus() {
  // 앱별 세션 시간 계산 (분 단위)
  const appDurations = {};
  Object.entries(_appSessions).forEach(([app, data]) => {
    appDurations[app] = {
      totalMin: Math.round(data.totalMs / 60000 * 10) / 10,
      switchCount: data.switchCount,
    };
  });

  return {
    totalActions: _actionBuffer.length,
    totalSequences: _workflows.sequences.length,
    totalPatterns: _workflows.patterns.length,
    totalTemplates: _workflows.templates.length,
    currentSequence: _currentSequence ? {
      app: _currentSequence.app,
      actionCount: _currentSequence.actionCount,
      duration: Date.now() - _currentSequence.startTs,
    } : null,
    topPatterns: _workflows.patterns.slice(0, 5).map(p => ({
      description: p.description,
      count: p.count,
      automatable: p.automatable.score,
    })),
    templates: _workflows.templates.slice(-5).map(t => ({
      description: t.description,
      status: t.status,
      repeatCount: t.repeatCount,
    })),
    // ── 새 추적 데이터 ──
    appDurations,  // 앱별 사용 시간
    recentAppSwitches: _appSwitchSequence.slice(-10),  // 최근 앱 전환 이력
    recentFiles: _fileActivities.slice(-10),  // 최근 파일 활동
  };
}

/**
 * 전체 워크플로우 데이터 반환
 */
function getWorkflows() {
  return _workflows;
}

/**
 * 주기적 분석 실행 (데몬에서 호출)
 */
function runAnalysis() {
  _endSequence(); // 현재 시퀀스 마감
  _analyzePatterns();
  _reportToServer(); // 서버에 패턴 전송
  return getStatus();
}

// ═══════════════════════════════════════════════════════════════
// 서버 전송 — 워크플로우 패턴/템플릿을 서버에 주기적 업로드
// ═══════════════════════════════════════════════════════════════

let _reportCallback = null;

function setReporter(callback) {
  _reportCallback = callback;
}

function _reportToServer() {
  if (!_reportCallback) return;
  if (_workflows.patterns.length === 0 && _workflows.templates.length === 0 && _fileActivities.length === 0) return;
  try {
    // 앱별 세션 시간 (분 단위)
    const appDurations = {};
    Object.entries(_appSessions).forEach(([app, data]) => {
      appDurations[app] = { totalMin: Math.round(data.totalMs / 60000 * 10) / 10, switchCount: data.switchCount };
    });

    _reportCallback({
      type: 'workflow.patterns',
      patterns: _workflows.patterns.slice(-20),
      templates: _workflows.templates.slice(-10),
      sequenceCount: _workflows.sequences.length,
      // ── 새 데이터 ──
      appDurations,
      appSwitchSequence: _appSwitchSequence.slice(-20),
      fileActivities: _fileActivities.slice(-20),
      timestamp: new Date().toISOString(),
    });
  } catch {}
}

/**
 * 파일 저장 이벤트 기록 (Ctrl+S 감지 시 keyboard-watcher에서 호출)
 */
function recordFileSave(app, windowTitle) {
  if (!windowTitle) return;
  for (const pattern of _filePatterns) {
    const m = windowTitle.match(pattern);
    if (m && m[1]) {
      const activity = { file: m[1].trim(), app, ts: new Date().toISOString(), action: 'save' };
      _fileActivities.push(activity);
      if (_fileActivities.length > 100) _fileActivities = _fileActivities.slice(-100);
      break;
    }
  }
}

/**
 * 앱 전환 시퀀스 반환
 */
function getAppSwitchSequence() {
  return _appSwitchSequence.slice(-50);
}

/**
 * 파일 활동 이력 반환
 */
function getFileActivities() {
  return _fileActivities.slice(-100);
}

// ═══════════════════════════════════════════════════════════════
// Express Router — /api/workflow/*
// ═══════════════════════════════════════════════════════════════

/**
 * GET /api/workflow/patterns?userId=xxx
 * DB에서 TOP 패턴 반환 (없으면 메모리 캐시)
 */
async function handleGetPatterns(req, res) {
  const userId = req.query.userId || _currentUserId;
  if (!userId) return res.status(400).json({ error: 'userId required' });

  const pool = _pool();
  if (pool) {
    try {
      const { rows } = await pool.query(`
        SELECT pattern, frequency, avg_duration_sec, last_seen, score
        FROM workflow_patterns
        WHERE user_id = $1
        ORDER BY frequency DESC
        LIMIT 20
      `, [userId]);
      return res.json({ userId, patterns: rows });
    } catch (e) {
      console.warn('[workflow-learner] patterns 조회 실패:', e.message);
    }
  }
  // fallback: 메모리
  return res.json({ userId, patterns: _workflows.appPatterns || [] });
}

/**
 * GET /api/workflow/routines?userId=xxx
 * 루틴(3회 이상) 목록 + 자동화점수 반환
 */
async function handleGetRoutines(req, res) {
  const userId = req.query.userId || _currentUserId;
  if (!userId) return res.status(400).json({ error: 'userId required' });

  const pool = _pool();
  if (pool) {
    try {
      const { rows } = await pool.query(`
        SELECT pattern, frequency, avg_duration_sec, score
        FROM workflow_patterns
        WHERE user_id = $1 AND frequency >= 3
        ORDER BY score DESC, frequency DESC
        LIMIT 20
      `, [userId]);
      return res.json({ userId, routines: rows });
    } catch (e) {
      console.warn('[workflow-learner] routines 조회 실패:', e.message);
    }
  }
  // fallback: 메모리
  const routines = (_workflows.appPatterns || []).filter(p => p.isRoutine);
  return res.json({ userId, routines });
}

/**
 * Express 라우터 등록 헬퍼
 * 사용법 (server.js): app.use('/api/workflow', workflowLearner.createRouter())
 */
function createRouter() {
  const express = require('express');
  const router = express.Router();
  router.get('/patterns', (req, res) => handleGetPatterns(req, res).catch(e => res.status(500).json({ error: e.message })));
  router.get('/routines', (req, res) => handleGetRoutines(req, res).catch(e => res.status(500).json({ error: e.message })));
  return router;
}

module.exports = {
  recordAction,
  recordFileSave,
  getStatus,
  getWorkflows,
  runAnalysis,
  setReporter,
  setUserId,
  getAppSwitchSequence,
  getFileActivities,
  createRouter,
};
