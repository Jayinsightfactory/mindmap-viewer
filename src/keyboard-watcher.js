'use strict';

/**
 * keyboard-watcher.js
 * ─────────────────────────────────────────────────────────────────────────────
 * 글로벌 키보드 캡처 (uiohook-napi) — 로컬 학습 아키텍처
 *
 * 핵심 원칙: "로컬에서 학습 → 분석 결과(통계만) 전송"
 * - 원본 키스트로크는 로컬에서만 분석 후 폐기 (서버 전송 안 함)
 * - 5분마다 로컬 분석 실행 후 서버 전송
 * - 서버에는 분석 메트릭 + rawStats(단어수/줄수/패턴) 전송 (rawInput 제거)
 * - 비밀번호 앱 활성 시 자동 중단
 * - macOS Accessibility 권한 필요
 *
 * 내보내는 함수:
 *   start(opts)                    — 감시 시작
 *   stop()                        — 감시 중지
 *   isRunning()                   — 실행 상태
 *   analyzeAndSummarize(rawBuffer) — 원본 버퍼 → 분석 결과 (내용 없음)
 *   getAnalysisHistory()          — 최근 분석 이력 조회
 * ─────────────────────────────────────────────────────────────────────────────
 */

const https = require('https');
const http  = require('http');
const os    = require('os');
const path  = require('path');
const fs    = require('fs');
const { execSync } = require('child_process');
const { normalizeAppName, sanitizeWindowTitle } = require('./data-quality');
// [2026-09-29] 송신 전 개인정보 게이트 — 메신저 개인방·개인 웹·개인용무 중 입력은 버퍼에 넣지 않음
let _privacyGate = null; try { _privacyGate = require('./privacy-gate'); } catch {}
let _localExtractor = null; try { _localExtractor = require('./local-work-extractor'); } catch {}
let _secretRedactor = null; try { _secretRedactor = require('./secret-redactor'); } catch {}
let _frictionTracker = null; try { _frictionTracker = require('./friction-signal-tracker').defaultTracker; } catch {}
let _clipboardWatcherRef = null;
function _getClipboardWatcher() {
  if (_clipboardWatcherRef) return _clipboardWatcherRef;
  try { _clipboardWatcherRef = require('./clipboard-watcher'); } catch {}
  return _clipboardWatcherRef;
}
let _privBlockedChars = 0;         // 이번 청크에서 게이트가 막은 문자 수
let _privBlockedReasons = {};      // kind:reason → 문자 수
function _privAllowKey(ch) {
  if (!_privacyGate) return true;
  try {
    const _app = getActiveApp();
    const v = _privacyGate.classify({ app: _app, windowTitle: getActiveWindowTitle() });
    if (v.allow) return true;
    if (v.kind === 'personal_web') return false; // 개인 웹: 건수도 안 셈
    // B안(동의자만): 메신저 입력은 전송 버퍼 대신 PC 메모리 추출기로 → 업무 항목만 messenger.work 로 전송
    if (v.kind === 'messenger_local' && _localExtractor && ch) { try { _localExtractor.feedKey(v, _app, ch); } catch {} }
    _privBlockedChars++;
    const k = v.kind + ':' + v.reason;
    _privBlockedReasons[k] = (_privBlockedReasons[k] || 0) + 1;
    return false;
  } catch { return true; }
}
function _privMaskTitle(app, title) {
  if (!_privacyGate || !title) return title;
  try { const v = _privacyGate.classify({ app, windowTitle: title }); return v.allow ? title : _privacyGate.maskedTitle(v.kind); } catch { return title; }
}

// ── 원격 서버 설정 (~/.orbit-config.json, 매번 동적 읽기) ───────────────────
function _readOrbitConfig() {
  try {
    let raw = fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8');
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1); // BOM 제거
    return JSON.parse(raw);
  } catch { return {}; }
}
function _getRemoteUrl() {
  const cfg = _readOrbitConfig();
  return cfg.serverUrl || process.env.ORBIT_SERVER_URL || null;
}
function _getRemoteToken() {
  const cfg = _readOrbitConfig();
  return cfg.token || process.env.ORBIT_TOKEN || '';
}

// ── 로컬 학습 엔진 로드 ─────────────────────────────────────────────────────
let localLearning = null;
try {
  localLearning = require('./local-learning-engine');
} catch (e) {
  console.warn('[keyboard-watcher] local-learning-engine 로드 실패, 기본 모드로 동작:', e.message);
}

// ── 비밀번호 앱 제외 목록 ───────────────────────────────────────────────────
const PASSWORD_APPS = [
  '1password', 'keychain', 'bitwarden', 'lastpass', 'dashlane',
  'keeper', 'enpass', 'roboform', 'nordpass',
];

// ── 활동 카테고리 분류 키워드 ──────────────────────────────────────────────
const ACTIVITY_CATEGORIES = {
  email:          ['outlook', 'thunderbird', 'mail', 'gmail', 'mailspring'],
  coding:         ['code', 'vscode', 'rider', 'pycharm', 'intellij', 'cursor', 'windsurf', 'terminal', 'iterm', 'vim'],
  document:       ['word', 'hwp', 'pages', 'notion', 'obsidian', 'docs'],
  chat:           ['slack', 'teams', 'kakaotalk', 'discord', 'zoom', 'line', 'telegram'],
  search:         ['chrome', 'firefox', 'edge', 'brave', 'whale', 'safari'],
  'data-entry':   ['excel', 'sheets', 'calc', 'numbers', 'airtable'],
};

// ── 상태 ────────────────────────────────────────────────────────────────────
let _rawBuffer       = '';          // 원본 키스트로크 버퍼 (로컬 전용, 절대 전송 안 함)
let _activityBuffer  = [];          // 활동 기록 버퍼 (분석 대기)
let _flushTimer      = null;        // 3초 디바운스 타이머 (내부 활동 기록용)
let _analysisTimer   = null;        // 5분 분석 주기 타이머
let _running         = false;
let _paused          = false;       // 은행 보안프로그램 감지 시 일시정지

// heartbeat 진단용 상태
let _kbLastFlushAt   = 0;  // 마지막 성공 keyboard.chunk flush
let _kbLastErrorAt   = 0;
let _kbErrorCount    = 0;
let _kbLastErrorMsg  = '';
let _kbFlushCount    = 0;
let _uiohook         = null;
// uiohook-napi를 별도 child process(uiohook-child.js)로 격리 — native crash(SIGSEGV)가
// 메인 데몬을 죽이지 않도록. 은행 키보드보안(ASTx 등)과 후킹 충돌 시 child만 죽고 재fork.
let _uiohookChild        = null;   // fork된 자식 프로세스 핸들
let _uiohookChildRestarts = 0;     // 연속 재시작 횟수 (5분 내 5회면 포기)
let _uiohookChildFirstStart = 0;   // 첫 fork 시각 (연속 크래시 판정용)
let _safePollingActive   = false;  // safe polling 폴백 활성 여부
let _safePollSkipMouse   = false;  // 폴백 중 마우스 폴링 생략(uiohook 마우스가 살아있을 때)
// [2026-09-11] 키보드만 막히는 경우 감지용.
// 은행 보안프로그램(안티 키로거)은 키보드 후킹만 차단하고 마우스는 통과시킨다.
// 그러면 uiohook child는 살아있어 데몬은 "정상"으로 판단하고 폴백을 시작하지 않는데,
// 창제목·앱 감지·캡처 트리거가 전부 키보드 감시기 소속이라 함께 죽는다.
// 실측(김빛나 PC): 키보드 이벤트 전 기간 0건, 마우스 3,638건, 캡처 151건 전부 startup만.
let _lastKeydownAt       = 0;      // 마지막 키 입력 수신 시각
let _kbBlockedCheckTimer = null;
const KB_BLOCKED_AFTER_MS = 45 * 60 * 1000; // 근무 중 45분간 키입력 0 → 후킹 차단 의심
let _safePollTimer       = null;   // safe polling setInterval 핸들
const _inputSubscribers  = new Map(); // name → { onMousedown, onMouseup, onMousemove, onWheel }
let _orbitPort       = parseInt(process.env.ORBIT_PORT || '4747', 10);
let _orbitUrl        = `http://localhost:${_orbitPort}/api/personal/keyboard`;
let _analysisHistory = [];          // 최근 분석 결과 이력 (최대 100건)
let _sessionStart    = null;        // 세션 시작 시간
let _localModel      = null;        // 로컬 학습 모델 (패턴 인식용)
let _screenCapture   = null;        // 스크린 캡처 모듈 연결
let _lastDetectedApp = '';          // 앱 전환 감지용

// 스크린 캡처 연결 (personal-agent에서 주입)
function setScreenCapture(sc) {
  _screenCapture = sc;
  // [2026-10-05] 훅 차단 PC 폴백: 30초 창 폴링 캐시를 스크린캡처에 공유 (새 프로세스 없음)
  if (sc && typeof sc.setForegroundProvider === 'function') sc.setForegroundProvider(() => ({ app: getActiveApp(), title: getActiveWindowTitle() }));
}

// ── 분석 주기 (밀리초) ──────────────────────────────────────────────────────
const ANALYSIS_INTERVAL_MS = 60 * 1000;  // 1분 (개발 단계 — 실시간 수집)
const MAX_HISTORY = 100;                       // 최대 분석 이력 보관 수

// ── 활성 앱/윈도우 캐시 ──────────────────────────────────────────────────────
// Windows에서는 30초 주기 백그라운드 폴링으로 win-shell(long-lived ps) 통해 갱신
// → uiohook keydown/mousedown 핸들러에서는 캐시만 동기 반환 → 콘솔 깜빡임 0
let _cachedApp = '';
let _cachedTitle = '';
let _winPollTimer = null;
let _winShell = null;
let _winShellFailed = false;
const _WIN_POLL_MS = 30 * 1000; // 30초마다 active app/window 갱신

// macOS/Linux 캐시 (가벼운 명령이라 1초 유지)
let _macCachedApp = '', _macCachedAppTs = 0;
let _macCachedTitle = '', _macCachedTitleTs = 0;
const _MAC_CACHE_MS = 1000;

const PS_GET_APP = '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; (Get-Process | Where-Object {$_.MainWindowHandle -ne 0} | Sort-Object -Property CPU -Descending | Select-Object -First 1).Name';
const PS_GET_TITLE = '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; (Get-Process | Where-Object {$_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne ""} | Sort-Object -Property CPU -Descending | Select-Object -First 1).MainWindowTitle';

function _loadWinShell() {
  if (_winShell || _winShellFailed) return _winShell;
  try {
    _winShell = require('./win-shell');
  } catch (e) {
    _winShellFailed = true;
    console.warn('[keyboard-watcher] win-shell load 실패, execSync 폴백:', e.message);
  }
  return _winShell;
}

async function _refreshWinCache() {
  if (process.platform !== 'win32') return;
  const ws = _loadWinShell();
  if (ws && ws.isAvailable()) {
    try {
      const app = await ws.exec(PS_GET_APP, 4000);
      const cleanApp = normalizeAppName(app, _cachedApp);
      if (cleanApp) _cachedApp = cleanApp;
    } catch (e) { /* keep previous cache */ }
    try {
      const title = await ws.exec(PS_GET_TITLE, 4000);
      const cleanTitle = sanitizeWindowTitle(title, _cachedTitle);
      if (cleanTitle) _cachedTitle = cleanTitle;
    } catch (e) { /* keep previous cache */ }
  } else {
    // 폴백: 종전 execSync 방식 (콘솔 깜빡임 발생) — win-shell 실패 시에만
    try {
      const out = execSync(
        `powershell -NoProfile -WindowStyle Hidden -NonInteractive -Command "${PS_GET_APP}"`,
        { timeout: 2000, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }
      );
      const cleanApp = normalizeAppName(out, _cachedApp);
      if (cleanApp) _cachedApp = cleanApp;
    } catch {}
    try {
      const out = execSync(
        `powershell -NoProfile -WindowStyle Hidden -NonInteractive -Command "${PS_GET_TITLE}"`,
        { timeout: 2000, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }
      );
      const cleanTitle = sanitizeWindowTitle(out, _cachedTitle);
      if (cleanTitle) _cachedTitle = cleanTitle;
    } catch {}
  }
}

function _startWinPoll() {
  if (process.platform !== 'win32' || _winPollTimer) return;
  // 즉시 1회 (백그라운드) + 이후 30초 주기
  _refreshWinCache();
  _winPollTimer = setInterval(_refreshWinCache, _WIN_POLL_MS);
}

function _stopWinPoll() {
  if (_winPollTimer) { clearInterval(_winPollTimer); _winPollTimer = null; }
}

// ── 현재 활성 앱 감지 (sync 인터페이스 유지) ───────────────────────────────
function getActiveApp() {
  if (process.platform === 'darwin') {
    const now = Date.now();
    if (now - _macCachedAppTs < _MAC_CACHE_MS) return _macCachedApp;
    try {
      const script = `tell application "System Events" to get name of first process where frontmost is true`;
      _macCachedApp = normalizeAppName(execSync(`osascript -e '${script}'`, { timeout: 1000 }).toString(), _macCachedApp);
      _macCachedAppTs = now;
    } catch {}
    return _macCachedApp;
  }
  if (process.platform === 'win32') {
    // Windows: 캐시만 반환 (백그라운드 polling이 갱신)
    return _cachedApp;
  }
  return '';
}

// ── 활성 윈도우 타이틀 (sync 인터페이스 유지) ──────────────────────────────
function getActiveWindowTitle() {
  if (process.platform === 'darwin') {
    const now = Date.now();
    if (now - _macCachedTitleTs < _MAC_CACHE_MS) return _macCachedTitle;
    try {
      const script = `
        tell application "System Events"
          set fp to first process where frontmost is true
          tell fp to get name of front window
        end tell`;
      _macCachedTitle = sanitizeWindowTitle(execSync(`osascript -e '${script}'`, { timeout: 1000 }).toString(), _macCachedTitle);
      _macCachedTitleTs = now;
    } catch {}
    return _macCachedTitle;
  }
  if (process.platform === 'win32') {
    return _cachedTitle;
  }
  if (process.platform === 'linux') {
    try {
      return sanitizeWindowTitle(execSync('xdotool getactivewindow getwindowname 2>/dev/null || echo ""', { timeout: 1000 }).toString());
    } catch { return ''; }
  }
  return '';
}

// ── 비밀번호 앱 확인 ────────────────────────────────────────────────────────
function isPasswordApp(appName) {
  return PASSWORD_APPS.some(p => appName.includes(p));
}

// ── 활동 카테고리 분류 (로컬) ───────────────────────────────────────────────
function classifyActivityLocal(appName) {
  const app = (appName || '').toLowerCase();
  for (const [category, keywords] of Object.entries(ACTIVITY_CATEGORIES)) {
    if (keywords.some(k => app.includes(k))) return category;
  }
  return 'other';
}

// ══════════════════════════════════════════════════════════════════════════════
// analyzeAndSummarize — 핵심 함수: 원본 버퍼 → 분석 결과 (내용 제거)
// ══════════════════════════════════════════════════════════════════════════════

/**
 * 원본 키스트로크 버퍼를 분석하고 요약 결과만 반환
 * 원본 내용은 절대 반환하지 않음
 *
 * @param {string} rawBuffer - 원본 키스트로크 텍스트 (분석 후 폐기)
 * @param {Object} [context] - 추가 컨텍스트 { app, windowTitle, activities }
 * @returns {Object} 분석 결과 — { activityType, patterns, metrics, appContext, summary }
 */
function analyzeAndSummarize(rawBuffer, context = {}) {
  const buffer = rawBuffer || '';
  const app = context.app || getActiveApp();
  const windowTitle = context.windowTitle || '';
  const activities = context.activities || _activityBuffer;

  // ── 1. 활동 분류 ──
  let activityType = 'other';
  let confidence = 0.5;

  if (localLearning) {
    const classification = localLearning.classifyActivity(windowTitle, app, buffer);
    activityType = classification.type;
    confidence = classification.confidence;
  } else {
    activityType = classifyActivityLocal(app);
  }

  // ── 2. 키스트로크 메트릭 추출 (내용 제거) ──
  const totalChars = buffer.length;
  const words = buffer.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const lines = buffer.split('\n').length;

  // 기호 비율 (코딩 지표)
  const symbolCount = (buffer.match(/[{}()\[\]<>;=+\-*/|&!~^%]/g) || []).length;
  const symbolRatio = totalChars > 0 ? Math.round(symbolCount / totalChars * 100) / 100 : 0;

  // 숫자 비율 (데이터 입력 지표)
  const numberCount = (buffer.match(/\d/g) || []).length;
  const numberRatio = totalChars > 0 ? Math.round(numberCount / totalChars * 100) / 100 : 0;

  // 백스페이스 빈도 → 정확도 역추정
  const backspaceEstimate = context.backspaceCount || 0;
  const accuracy = totalChars > 0
    ? Math.round((1 - backspaceEstimate / (totalChars + backspaceEstimate)) * 100)
    : 100;

  // 평균 단어 길이
  const avgWordLength = wordCount > 0
    ? Math.round(words.reduce((s, w) => s + w.length, 0) / wordCount * 10) / 10
    : 0;

  // ── 3. 타이핑 패턴 분석 ──
  const patterns = {
    // 반복 타이핑 감지 (같은 문자열 반복)
    repetitiveTyping: _detectRepetitiveTyping(buffer),
    // 복사-붙여넣기 빈도 추정
    copyPasteFrequency: context.copyPasteCount || 0,
    // 타이핑 버스트 (연속 입력 구간)
    burstCount: buffer.split(/\n{2,}|\t{2,}/).filter(Boolean).length,
  };

  // ── 4. 패턴 감지 (로컬 학습 엔진 사용) ──
  let detectedPatterns = { repetitivePatterns: [], automationOpportunities: [], workflowSteps: [] };
  if (localLearning && activities.length > 0) {
    detectedPatterns = localLearning.detectPatterns(activities);
  }

  // ── 5. 핵심 구문 요약 (원본 내용 대신 카테고리 + 통계만) ──
  //    절대 원본 텍스트를 포함하지 않음
  const keyPhraseSummary = _summarizeKeyPhrases(buffer, activityType);

  // ── 6. 분석 결과 반환 (원본 내용 없음) ──
  return {
    activityType,
    confidence,
    patterns: {
      repetitiveTyping: patterns.repetitiveTyping,
      copyPasteFrequency: patterns.copyPasteFrequency,
      burstCount: patterns.burstCount,
      detected: detectedPatterns,
    },
    metrics: {
      totalChars,
      wordCount,
      lineCount: lines,
      symbolRatio,
      numberRatio,
      accuracy,
      avgWordLength,
      // 타이핑 속도는 세션 컨텍스트에서 계산
    },
    appContext: {
      app,
      category: activityType,
      windowContext: _sanitizeWindowTitle(windowTitle),  // 민감 정보 제거
    },
    summary: keyPhraseSummary,
    // 원본 키스트로크 내용 없음 (실제 전송은 _emit 페이로드의 inputText에서 처리 — 옵션2)
  };
}

/**
 * 반복 타이핑 감지 (패턴만, 내용 없음)
 * @private
 */
function _detectRepetitiveTyping(buffer) {
  if (buffer.length < 20) return { detected: false, score: 0 };

  // N-gram 반복 분석 (4글자 단위)
  const ngrams = {};
  for (let i = 0; i <= buffer.length - 4; i++) {
    const gram = buffer.substring(i, i + 4);
    ngrams[gram] = (ngrams[gram] || 0) + 1;
  }

  const maxRepeat = Math.max(...Object.values(ngrams), 0);
  const totalGrams = Object.keys(ngrams).length;
  const repetitionScore = totalGrams > 0 ? maxRepeat / totalGrams : 0;

  return {
    detected: repetitionScore > 0.3,
    score: Math.round(repetitionScore * 100) / 100,
    // 반복 내용 자체는 포함하지 않음
  };
}

/**
 * 핵심 구문 요약 — 카테고리와 통계만 (원본 텍스트 절대 포함 안 함)
 * @private
 */
function _summarizeKeyPhrases(buffer, activityType) {
  if (!buffer || buffer.length < 5) return '입력 없음';

  const wordCount = buffer.split(/\s+/).filter(Boolean).length;
  const lineCount = buffer.split('\n').length;

  // 활동 유형별 요약 텍스트 (내용 없이 패턴만)
  switch (activityType) {
    case 'coding':
      return `코드 작성: ${lineCount}줄, 기호 포함 코드 패턴`;
    case 'email':
      return `이메일 작성: ${wordCount}단어 텍스트 입력`;
    case 'document':
      return `문서 작성: ${wordCount}단어, ${lineCount}줄`;
    case 'chat':
      return `채팅/메시지: ${wordCount}단어, ${lineCount}메시지`;
    case 'search':
      return `검색/브라우징: ${wordCount}단어 입력`;
    case 'data-entry':
      return `데이터 입력: ${wordCount}항목, 숫자 포함`;
    default:
      return `일반 입력: ${wordCount}단어, ${lineCount}줄`;
  }
}

/**
 * 윈도우 제목 정제 — 민감 정보 제거
 * @private
 */
function _sanitizeWindowTitle(title) {
  return sanitizeWindowTitle(title);
}


// ══════════════════════════════════════════════════════════════════════════════
// 내부 버퍼 → 로컬 활동 기록 (서버 전송 아님)
// ══════════════════════════════════════════════════════════════════════════════

/**
 * 내부 flush — 원본 버퍼를 로컬 활동 기록에 추가 (서버 전송 X)
 * @private
 */
function _flushToLocalBuffer() {
  if (_flushTimer) { clearTimeout(_flushTimer); _flushTimer = null; }
  const text = _rawBuffer;
  if (!text) return;

  const app = normalizeAppName(getActiveApp(), '');
  if (isPasswordApp(app)) {
    console.log(`[keyboard-watcher] 비밀번호 앱(${app}) 감지 → 버퍼 삭제`);
    _rawBuffer = '';
    return;
  }

  // 윈도우 타이틀 수집 (뭘 하고 있는지) — 다른 곳에서 참조하므로 먼저 선언
  const windowTitle = sanitizeWindowTitle(getActiveWindowTitle());

  // 스크린 캡처 트리거: 앱 전환 감지
  if (app && app !== _lastDetectedApp) {
    if (_screenCapture) _screenCapture.onAppChange(app);
    try { _frictionTracker?.recordWindowFocus({ app, windowTitle }); } catch {}
  }
  if (app) _lastDetectedApp = app;
  // 동일 창 내 텍스트 입력 확정 시 마찰 감지기(60초 내 동일 필드 덮어쓰기 / 저장 후 3분 내 재수정) 기록
  try {
    let exSnap = null;
    try {
      const xc = require('./excel-cell-context');
      if (xc.isExcel(app, windowTitle)) exSnap = xc.getSnapshot(windowTitle);
    } catch {}
    _frictionTracker?.recordFieldEdit({
      app,
      windowTitle,
      workbook: exSnap?.workbook,
      sheet: exSnap?.sheet,
      cell: exSnap?.cell,
      value: text.slice(-120),
    });
  } catch {}
  // 워크플로우 학습: 모든 행동 기록
  try {
    const wf = require('./workflow-learner');
    wf.recordAction({
      type: app !== _lastDetectedApp ? 'app_switch' : 'type',
      app,
      window: windowTitle,
      detail: `keys:${text.length}`,
      region: '',
    });
  } catch {}
  // 스크린 캡처: 윈도우 타이틀 변경 (활동 레벨 판단용)
  if (_screenCapture && windowTitle && _screenCapture.onWindowTitleChange) {
    _screenCapture.onWindowTitleChange(windowTitle);
  }
  // 스크린 캡처: 키 입력 활동
  if (_screenCapture) _screenCapture.onKeyActivity();

  // 활동 기록 (로컬 메모리에만)
  _activityBuffer.push({
    app,
    windowTitle,
    category: classifyActivityLocal(app),
    timestamp: new Date().toISOString(),
    keystrokeMetrics: {
      totalKeys: text.length,
      wordCount: text.split(/\s+/).filter(Boolean).length,
    },
    activity_type: 'active',
    duration_sec: 3,
  });

  // 원본 버퍼는 유지 (5분 분석 주기까지)
  // _rawBuffer는 삭제하지 않음 — _runPeriodicAnalysis에서 삭제
}

/**
 * 5분 주기 분석 실행 — 원본 버퍼 분석 후 삭제, 결과만 서버 전송
 * @private
 */
function _runPeriodicAnalysis() {
  const now = new Date().toISOString();
  const periodStart = _sessionStart || now;

  // 분석할 데이터가 없으면 스킵 (마우스 클릭·Ctrl+Z·복붙만 있어도 chunk 생성 — 키보드 문자 없는 작업 기록)
  if (_rawBuffer.length === 0 && _activityBuffer.length === 0 && _mouseClickCount === 0 && _undoCount === 0 && _copyPasteCount === 0) return;

  console.log(`[keyboard-watcher] 로컬 분석 실행 — 버퍼 크기: ${_rawBuffer.length}자, 활동: ${_activityBuffer.length}건`);

  // ── 로컬 분석 실행 ──
  const analyzed = analyzeAndSummarize(_rawBuffer, {
    activities: _activityBuffer,
  });

  // ── 분석 이력에 추가 ──
  const historyEntry = {
    period: { start: periodStart, end: now },
    ...analyzed,
    timestamp: now,
  };
  _analysisHistory.push(historyEntry);
  if (_analysisHistory.length > MAX_HISTORY) {
    _analysisHistory = _analysisHistory.slice(-MAX_HISTORY);
  }

  // ── 로컬 모델 업데이트 (충분한 데이터가 모이면) ──
  if (localLearning && _analysisHistory.length >= 5 && _analysisHistory.length % 5 === 0) {
    try {
      _localModel = localLearning.buildLocalModel(_analysisHistory);
      console.log('[keyboard-watcher] 로컬 모델 업데이트 완료');
    } catch (e) {
      console.warn('[keyboard-watcher] 모델 업데이트 실패:', e.message);
    }
  }

  // ── 윈도우 타이틀 이력 추출 ──
  const windowHistory = {};
  _activityBuffer.forEach(a => {
    if (a.windowTitle && a.app) {
      windowHistory[a.app] = a.windowTitle;
    }
  });

  // ── 앱별 프로필 업데이트 (tool-profiler) ──
  try {
    const profiler = require('./tool-profiler');
    const appCounts = {};
    _activityBuffer.forEach(a => {
      if (!a.app) return;
      if (!appCounts[a.app]) appCounts[a.app] = { keys: 0, windows: new Set() };
      appCounts[a.app].keys += a.keystrokeMetrics?.totalKeys || 0;
      if (a.windowTitle) appCounts[a.app].windows.add(a.windowTitle);
    });
    const curApp = normalizeAppName(getActiveApp(), '');
    Object.entries(appCounts).forEach(([app, data]) => {
      profiler.recordActivity(app, {
        keyCount: data.keys,
        mouseClicks: _mouseClickCount,
        durationMin: (ANALYSIS_INTERVAL_MS / 60000),
        windowTitle: windowHistory[app] || '',
        previousApp: curApp !== app ? curApp : '',
      });
    });
  } catch {}


  // ── 타이핑 속도 계산 (chars/min) ──
  let typingSpeed = 0;
  if (_typingTimestamps.length >= 2) {
    const tsSpan = _typingTimestamps[_typingTimestamps.length - 1] - _typingTimestamps[0];
    if (tsSpan > 0) typingSpeed = Math.round((_typingTimestamps.length / (tsSpan / 60000)) * 10) / 10;
  }

  // ── 현재 활성 앱/윈도우 (최상위 필드로 포함 — 서버 저장 보장) ──
  const currentApp = normalizeAppName(getActiveApp(), 'unknown');
  const currentWindow = _privMaskTitle(currentApp, sanitizeWindowTitle(getActiveWindowTitle()));
  // [2026-09-29] 개인정보 게이트: 창 이력의 개인 제목 마스킹 + 차단 요약(원문 없음)
  for (const _a of Object.keys(windowHistory)) {
    const _m = _privMaskTitle(_a, windowHistory[_a]);
    if (_m === '[개인]') delete windowHistory[_a]; else windowHistory[_a] = _m; // 개인 웹은 흔적도 안 남김
  }
  // 이번 청크에 보낼 입력이 없고 지금 창이 개인 웹이면 청크 자체를 보내지 않음(개인 웹 사용 시간 미수집)
  if (currentWindow === '[개인]' && !(_rawBuffer || '').trim() && !_privBlockedChars) {
    _rawBuffer = ''; _activityBuffer = []; _mouseClickCount = 0; _mouseQuadrants = {}; _mouseClickPositions = [];
    _tabCount = 0; _enterCount = 0; _copyCount = 0; _pasteCount = 0; _undoCount = 0; _redoCount = 0; _backspaceCount = 0; _typingTimestamps = []; _sessionStart = now;
    try { _frictionTracker?.flushWindow(); } catch {}
    return;
  }
  const _privInfo = _privBlockedChars > 0
    ? { redacted: true, reason: Object.keys(_privBlockedReasons).sort((a, b) => _privBlockedReasons[b] - _privBlockedReasons[a])[0] || '', charCount: _privBlockedChars, reasons: { ..._privBlockedReasons } }
    : undefined;
  if (_privInfo && _privacyGate) {
    for (const [k, n] of Object.entries(_privBlockedReasons)) { const [kind, reason] = k.split(':'); _privacyGate.record('keyboard', { allow: false, kind, reason }, n); }
  }
  _privBlockedChars = 0; _privBlockedReasons = {};

  // W-2 비밀값 원천 마스킹: 전송 전 inputText 내 토큰·계좌·주민번호·전화번호·카드번호·비밀번호 즉시 치환
  const _rawSlice = (_rawBuffer || '').slice(0, 5000);
  const _redactedInput = _secretRedactor
    ? _secretRedactor.redactText(_rawSlice, { app: currentApp, windowTitle: currentWindow })
    : { maskedText: _rawSlice, redacted: false, redactedTypes: [] };
  const _safeInputText = _redactedInput.blockedByContext ? '' : _redactedInput.maskedText;
  const _mergedPrivInfo = _redactedInput.redacted
    ? {
        ...(_privInfo || {}),
        redacted: true,
        secretRedacted: true,
        redactedTypes: _redactedInput.redactedTypes,
      }
    : _privInfo;
  const _frictionWindow = (() => {
    try { return _frictionTracker ? _frictionTracker.flushWindow() : undefined; }
    catch { return undefined; }
  })();

  // ── 분석 결과 → 로컬 즉시 + 원격 배치 큐 ──
  const payload = JSON.stringify({
    type: 'keyboard.analyzed',
    analyzed: {
      // ── 최상위 windowTitle/app (서버 data_json에서 직접 접근 가능) ──
      windowTitle: currentWindow,
      app: currentApp,
      activityType: analyzed.activityType,
      patterns: analyzed.patterns,
      metrics: analyzed.metrics,
      appContext: {
        ...(analyzed.appContext || {}),
        currentApp,
        currentWindow,
        windowHistory, // { "chrome": "구글 검색 - Google", "excel": "매출분석.xlsx" }
      },
      summary: analyzed.summary,
      mouseClicks: _mouseClickCount,
      mouseRegions: { ..._mouseQuadrants },
      mousePositions: _mouseClickPositions.slice(-50),
      // ── 옵션2(소유자 결정 2026-06-18): 원본 입력 텍스트 전송 ON (W-2 비밀값 마스킹 강제) ──
      inputText: _safeInputText,
      privacy: _mergedPrivInfo, // 게이트 차단 또는 비밀값 마스킹 메타 — 원문 비밀값은 0건
      rawStats: {
        wordCount: analyzed.metrics.wordCount,
        lineCount: analyzed.metrics.lineCount,
        avgWordLen: analyzed.metrics.avgWordLength,
        totalChars: analyzed.metrics.totalChars,
        symbolRatio: analyzed.metrics.symbolRatio,
      },
      // ── 타이핑 패턴 메트릭 (자동화 학습용) ──
      typingPatterns: {
        charsPerMin: typingSpeed,
        tabCount: _tabCount,           // 필드 이동 횟수 → 데이터 입력 지표
        enterCount: _enterCount,       // Enter 횟수 → 폼 제출/행 입력 지표
        copyCount: _copyCount,         // Ctrl+C / Ctrl+X 횟수
        pasteCount: _pasteCount,       // Ctrl+V 횟수
        undoCount: _undoCount,         // Ctrl+Z 되돌리기 횟수
        redoCount: _redoCount,         // Ctrl+Y / Ctrl+Shift+Z 다시실행 횟수
        backspaceCount: _backspaceCount, // 수정 횟수 → 정확도 역추정
        copyPasteRatio: _copyCount > 0 ? Math.round(_pasteCount / _copyCount * 100) / 100 : 0,
      },
      frictionSignals: _frictionWindow,
    },
    period: { start: periodStart, end: now },
    ts: now,
  });
  // 로컬 서버: 즉시 전송
  _postToLocalhost(payload);
  // 원격 서버: 배치 큐에 추가 (10분마다 일괄 전송)
  _remoteBatchQueue.push(payload);

  // ── 원본 버퍼 초기화 (서버에 이미 전송됨) ──
  _rawBuffer = '';
  _activityBuffer = [];
  _mouseClickCount = 0;
  _mouseQuadrants = {};
  _mouseClickPositions = [];
  _tabCount = 0;
  _enterCount = 0;
  _copyCount = 0;
  _pasteCount = 0;
  _undoCount = 0;
  _redoCount = 0;
  _backspaceCount = 0;
  _typingTimestamps = [];
  _sessionStart = now;

  console.log('[keyboard-watcher] 분석 완료 — 통계만 전송됨 (원본 텍스트 제외)');
}


// ══════════════════════════════════════════════════════════════════════════════
// HTTP POST — 분석 결과 전송
// ══════════════════════════════════════════════════════════════════════════════

// ── 원격 배치 전송 큐 ───────────────────────────────────────────
const _remoteBatchQueue = [];
const REMOTE_BATCH_INTERVAL = 90 * 1000; // 1.5분마다 전송 (개발 단계 — 실시간)
let _remoteBatchTimer = null;

function _startRemoteBatch() {
  if (_remoteBatchTimer) return;
  _remoteBatchTimer = setInterval(_flushRemoteBatch, REMOTE_BATCH_INTERVAL);
}

function _flushRemoteBatch() {
  if (!_getRemoteUrl() || _remoteBatchQueue.length === 0) return;
  const batch = _remoteBatchQueue.splice(0); // 큐 비우기
  console.log(`[keyboard-watcher] 원격 배치 전송: ${batch.length}건`);
  batch.forEach(body => _postToRemote(body));
  // ★ keyboard.chunk 전송 완료 = 입력 사이클 종료 → 화면 캡처 트리거
  if (_screenCapture?.onKeyboardFlush) {
    try { _screenCapture.onKeyboardFlush(); } catch {}
  }
}

/**
 * @private — localhost 즉시 전송
 */
function _postToLocalhost(body) {
  try {
    const url = new URL(_orbitUrl);
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request({
      hostname: url.hostname,
      port:     url.port || (url.protocol === 'https:' ? 443 : 80),
      path:     url.pathname,
      method:   'POST',
      headers:  { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, res => res.resume());
    req.on('error', () => {});
    req.write(body);
    req.end();
  } catch {}
}

/**
 * @private — 원격 Railway 서버 전송 (/api/hook 엔드포인트)
 * 로컬 분석 결과를 hook 이벤트 형식으로 변환하여 전송
 */
function _postToRemote(body) {
  if (!_getRemoteUrl()) return;
  try {
    const parsed = JSON.parse(body);
    // hook 이벤트 형식으로 변환
    const hookPayload = JSON.stringify({
      events: [{
        id:        'kb-' + Date.now(),
        type:      'keyboard.chunk',
        source:    'keylogger',
        sessionId: 'daemon-' + os.hostname(),
        timestamp: parsed.ts || new Date().toISOString(),
        data:      parsed.analyzed || parsed,
      }],
      fromRemote: true,
    });
    const url = new URL('/api/hook', _getRemoteUrl());
    const mod = url.protocol === 'https:' ? https : http;
    const headers = {
      'Content-Type':   'application/json',
      'Content-Length':  Buffer.byteLength(hookPayload),
    };
    if (_getRemoteToken()) headers['Authorization'] = `Bearer ${_getRemoteToken()}`;
    const req = mod.request({
      hostname: url.hostname,
      port:     url.port || (url.protocol === 'https:' ? 443 : 80),
      path:     url.pathname,
      method:   'POST',
      headers,
      timeout:  10000,
    }, res => {
      let resData = '';
      res.on('data', c => resData += c);
      res.on('end', () => {
        if (res.statusCode < 300) {
          // 서버 응답에 _commands가 있으면 실행 (강제 업데이트 우회)
          try {
            const resJson = JSON.parse(resData);
            // 2026-06-09 changed: update 명령 처리 제거
            // 이전: keyboard-watcher가 직접 process.exit(0) 호출 → 데몬 전체 죽임
            // 문제: personal-agent.js + screen-capture.js + daemon-updater.js 4중 중복 처리
            //       update 한 번에 데몬이 3번 죽음 예약 → 데몬 자주 죽는 핵심 원인
            // 해결: daemon-updater.js만 update 처리. 다른 모듈은 무시.
            // (watcher는 데이터 수집에 집중, 전체 프로세스 죽이지 않음)
          } catch {}
          _kbLastFlushAt = Date.now();
          _kbFlushCount++;
        } else {
          _kbErrorCount++;
          _kbLastErrorAt = Date.now();
          _kbLastErrorMsg = `HTTP ${res.statusCode}`;
          console.warn(`[keyboard-watcher] 원격 서버 응답: ${res.statusCode}`);
        }
      });
    });
    req.on('error', (err) => {
      _kbErrorCount++;
      _kbLastErrorAt = Date.now();
      _kbLastErrorMsg = err.message;
      console.warn('[keyboard-watcher] 원격 서버 전송 실패:', err.message);
    });
    req.on('timeout', () => { req.destroy(); });
    req.write(hookPayload);
    req.end();
  } catch (err) {
    _kbErrorCount++;
    _kbLastErrorAt = Date.now();
    _kbLastErrorMsg = err.message;
    console.warn('[keyboard-watcher] 원격 전송 오류:', err.message);
  }
}


// ══════════════════════════════════════════════════════════════════════════════
// 키 이벤트 핸들러 — 원본 입력을 로컬 버퍼에만 저장
// ══════════════════════════════════════════════════════════════════════════════

let _backspaceCount = 0;  // 정확도 측정용
let _copyPasteCount = 0;  // 복사-붙여넣기 카운트
let _copyCount = 0;       // Ctrl+C / Ctrl+X 횟수 (별도 집계)
let _pasteCount = 0;      // Ctrl+V 횟수 (별도 추적)
let _undoCount = 0;       // Ctrl+Z 되돌리기 횟수
let _redoCount = 0;       // Ctrl+Y / Ctrl+Shift+Z 다시실행 횟수
let _tabCount = 0;        // Tab 키 횟수 (데이터 입력 감지)
let _enterCount = 0;      // Enter 키 횟수 (폼 제출/데이터 입력 감지)
let _mouseClickCount = 0; // 마우스 클릭 카운트
let _mouseQuadrants = {};  // 클릭 위치 영역 추적 (LT/RT/LB/RB)
let _mouseClickPositions = []; // 클릭 좌표 기록 [{x,y,t}] — 최근 200개
let _typingTimestamps = []; // 타이핑 속도 계산용 타임스탬프 (최근 100개)

function _onKeydown(e) {
  _lastKeydownAt = Date.now();   // 후킹 차단 감지용 — pause 여부와 무관하게 "수신됐다"는 사실을 기록
  // 은행 보안프로그램 일시정지 중이면 이벤트 무시
  if (_paused) return;

  const { keycode, shiftKey, ctrlKey, metaKey } = e;

  // Ctrl+Z / Cmd+Z 감지 (실행 취소 / 되돌리기 — 기존에는 'z' 타이핑으로 버퍼에 오인되던 버그 수정)
  if ((ctrlKey || metaKey) && keycode === 44) {
    const app = getActiveApp();
    const windowTitle = getActiveWindowTitle();
    if (shiftKey) {
      _redoCount++;
      try { _frictionTracker?.recordUndo({ app, windowTitle, isRedo: true, ts: _lastKeydownAt }); } catch {}
      try { require('./workflow-learner').recordAction({ type: 'shortcut', app, window: windowTitle, detail: 'ctrl+shift+z' }); } catch {}
    } else {
      _undoCount++;
      let exSnap = null;
      try {
        const xc = require('./excel-cell-context');
        if (xc.isExcel(app, windowTitle)) exSnap = xc.getSnapshot(windowTitle);
      } catch {}
      try {
        _frictionTracker?.recordUndo({
          app,
          windowTitle,
          workbook: exSnap?.workbook,
          sheet: exSnap?.sheet,
          cell: exSnap?.cell,
          isRedo: false,
          ts: _lastKeydownAt,
        });
      } catch {}
      try { require('./workflow-learner').recordAction({ type: 'shortcut', app, window: windowTitle, detail: 'ctrl+z' }); } catch {}
    }
    return;
  }

  // Ctrl+Y / Cmd+Y 감지 (다시 실행)
  if ((ctrlKey || metaKey) && keycode === 21) {
    _redoCount++;
    try { _frictionTracker?.recordUndo({ app: getActiveApp(), windowTitle: getActiveWindowTitle(), isRedo: true, ts: _lastKeydownAt }); } catch {}
    try { require('./workflow-learner').recordAction({ type: 'shortcut', app: getActiveApp(), window: getActiveWindowTitle(), detail: 'ctrl+y' }); } catch {}
    return;
  }

  // Ctrl+C / Cmd+C (복사, 46) 및 Ctrl+X / Cmd+X (잘라내기, 45) → 복사 출처 즉시 고정
  if ((ctrlKey || metaKey) && (keycode === 46 || keycode === 45)) {
    _copyPasteCount++;
    _copyCount++;
    try {
      _getClipboardWatcher()?.notifyCopyTrigger({
        app: getActiveApp(),
        windowTitle: getActiveWindowTitle(),
        ts: _lastKeydownAt,
      });
    } catch {}
    return;
  }

  // Ctrl+V / Cmd+V 감지 (붙여넣기 → 복사 슬롯과 즉시 결합해 clipboard.flow 생성)
  if ((ctrlKey || metaKey) && keycode === 47) {
    _copyPasteCount++;
    _pasteCount++;
    try {
      _getClipboardWatcher()?.notifyPasteTrigger({
        targetApp: getActiveApp(),
        targetWindow: getActiveWindowTitle(),
        ts: _lastKeydownAt,
      });
    } catch {}
    return;
  }

  // Ctrl+S / Cmd+S 감지 (파일 저장 → workflow-learner + frictionTracker 저장 후 3분 내 재수정 기준점 등록)
  if ((ctrlKey || metaKey) && keycode === 31) {
    const app = getActiveApp();
    const win = getActiveWindowTitle();
    try {
      const wf = require('./workflow-learner');
      wf.recordFileSave(app, win);
      wf.recordAction({ type: 'shortcut', app, window: win, detail: 'ctrl+s' });
    } catch {}
    try { _frictionTracker?.recordSave({ app, windowTitle: win, source: 'ctrl_s', ts: _lastKeydownAt }); } catch {}
    if (_screenCapture) _screenCapture.onFileWrite();
    return;
  }

  // Ctrl+P 감지 (인쇄 — 발주서/청구서 출력 순간)
  if ((ctrlKey || metaKey) && keycode === 25) {
    try {
      const wf = require('./workflow-learner');
      wf.recordAction({ type: 'shortcut', app: getActiveApp(), window: getActiveWindowTitle(), detail: 'ctrl+p (print)' });
    } catch {}
    if (_screenCapture?.onPrint) _screenCapture.onPrint();
    return;
  }

  // Ctrl+Enter 감지 (Excel 수식 확정, 대화 전송 등)
  if (ctrlKey && keycode === 28) { // keycode 28 = Enter in most layouts
    try {
      const wf = require('./workflow-learner');
      wf.recordAction({ type: 'shortcut', app: getActiveApp(), window: getActiveWindowTitle(), detail: 'ctrl+enter' });
    } catch {}
    const curApp = (getActiveApp() || '').toLowerCase();
    if (curApp.includes('excel') || curApp.includes('sheet')) {
      if (_screenCapture?.onExcelFormula) _screenCapture.onExcelFormula();
    }
    _enterCount++;
    if (_privAllowKey('\n')) _rawBuffer += '\n';
    _flushToLocalBuffer();
    return;
  }

  // Tab 키 감지 (데이터 입력/필드 이동 지표)
  if (keycode === 15) {
    _tabCount++;
    if (_privAllowKey(' ')) _rawBuffer += '\t';
    return;
  }

  // Enter → 내부 flush (로컬 활동 기록에 추가, 서버 전송 아님)
  if (keycode === 13) {
    _enterCount++;
    if (_privAllowKey('\n')) _rawBuffer += '\n';
    _flushToLocalBuffer();
    return;
  }

  // Backspace
  if (keycode === 14) {
    if (_privAllowKey('\b')) _rawBuffer = _rawBuffer.slice(0, -1);
    _backspaceCount++;
    return;
  }

  // 그 외 Ctrl/Cmd 단축키(Ctrl+A, Ctrl+F 등)는 일반 문자로 버퍼에 섞이지 않게 차단
  if (ctrlKey || metaKey) return;

  // 특수키 무시 (Ctrl, Alt, Meta, Fn, Arrow 등)
  if (keycode < 2 || keycode > 200) return;

  // 출력 가능한 문자
  const char = _keycodeToChar(keycode, shiftKey);
  if (!char) return;

  if (_privAllowKey(char)) _rawBuffer += char;

  // 타이핑 속도 추적 (최근 100개 타임스탬프)
  const now = Date.now();
  _typingTimestamps.push(now);
  if (_typingTimestamps.length > 100) _typingTimestamps = _typingTimestamps.slice(-100);

  // 3초 디바운스 → 로컬 활동 기록
  if (_flushTimer) clearTimeout(_flushTimer);
  _flushTimer = setTimeout(_flushToLocalBuffer, 3000);
  if (_flushTimer.unref) _flushTimer.unref();
}


// ── 간이 keycode → char 맵 ──────────────────────────────────────────────────
const KEYMAP = {
  2:'1', 3:'2', 4:'3', 5:'4', 6:'5', 7:'6', 8:'7', 9:'8', 10:'9', 11:'0',
  12:'-', 13:'=', 16:'q', 17:'w', 18:'e', 19:'r', 20:'t', 21:'y', 22:'u',
  23:'i', 24:'o', 25:'p', 26:'[', 27:']', 30:'a', 31:'s', 32:'d', 33:'f',
  34:'g', 35:'h', 36:'j', 37:'k', 38:'l', 39:';', 40:"'", 44:'z', 45:'x',
  46:'c', 47:'v', 48:'b', 49:'n', 50:'m', 51:',', 52:'.', 53:'/', 57:' ',
};
const KEYMAP_SHIFT = {
  2:'!', 3:'@', 4:'#', 5:'$', 6:'%', 7:'^', 8:'&', 9:'*', 10:'(', 11:')',
  12:'_', 13:'+', 16:'Q', 17:'W', 18:'E', 19:'R', 20:'T', 21:'Y', 22:'U',
  23:'I', 24:'O', 25:'P', 26:'{', 27:'}', 30:'A', 31:'S', 32:'D', 33:'F',
  34:'G', 35:'H', 36:'J', 37:'K', 38:'L', 39:':', 40:'"', 44:'Z', 45:'X',
  46:'C', 47:'V', 48:'B', 49:'N', 50:'M', 51:'<', 52:'>', 53:'?',
};

function _keycodeToChar(code, shift) {
  return (shift ? KEYMAP_SHIFT[code] : KEYMAP[code]) || null;
}


// ══════════════════════════════════════════════════════════════════════════════
// 공개 API
// ══════════════════════════════════════════════════════════════════════════════

/**
 * 감시 시작
 * @param {Object} opts - { port, analysisInterval }
 */
function start(opts = {}) {
  if (_running) return;
  if (opts.port) {
    _orbitPort = opts.port;
    _orbitUrl  = `http://localhost:${opts.port}/api/personal/keyboard`;
  }

  _sessionStart = new Date().toISOString();
  _rawBuffer = '';
  _activityBuffer = [];
  _backspaceCount = 0;
  _copyPasteCount = 0;
  _copyCount = 0;
  _pasteCount = 0;
  _undoCount = 0;
  _redoCount = 0;
  _tabCount = 0;
  _enterCount = 0;
  _mouseClickCount = 0;
  _mouseQuadrants = {};
  _mouseClickPositions = [];
  _typingTimestamps = [];

  // ORBIT_SAFE_MODE=1 (env) 또는 ~/.orbit/.safe-mode 파일 (24시간 TTL) 존재 시 safe polling 모드
  // 2026-04-22 변경: .safe-mode 무조건 생성 제거 (daemon-updater). 실제 crash 발생 시에만 생성.
  // 또한 24h 이상 된 .safe-mode는 무시 (영구 차단 방지). crash-reporter가 재생성 담당.
  const _safeModeEnv  = process.env.ORBIT_SAFE_MODE === '1';
  const _safeModeFile = (() => {
    try {
      const p = path.join(os.homedir(), '.orbit', '.safe-mode');
      if (!fs.existsSync(p)) return false;
      const ageMs = Date.now() - fs.statSync(p).mtimeMs;
      const MAX_AGE = 1 * 3600 * 1000; // 1h TTL (2026-06-08 24h→1h: crash-reporter와 동기화)
      if (ageMs > MAX_AGE) {
        try { fs.unlinkSync(p); } catch {}
        console.log('[keyboard-watcher] .safe-mode TTL 경과 (>1h) — 자동 삭제, uiohook 재시도');
        return false;
      }
      return true;
    } catch { return false; }
  })();
  const _safeMode = _safeModeEnv || _safeModeFile;

  // ── 공통: 윈도우 폴링 + 분석/배치 타이머 (입력 후킹 방식과 무관하게 항상) ──
  _startWinPoll();
  const interval = opts.analysisInterval || ANALYSIS_INTERVAL_MS;
  if (!_analysisTimer) _analysisTimer = setInterval(_runPeriodicAnalysis, interval);
  _startRemoteBatch();
  _running = true;

  if (_safeMode) {
    const _reason = _safeModeEnv ? 'env ORBIT_SAFE_MODE=1' : '.safe-mode 파일 (1h 이내)';
    console.log(`[keyboard-watcher] safe-mode (${_reason}) — uiohook 스킵, safe polling 전환`);
    _startSafePolling();
    return;
  }

  // uiohook을 child process로 격리 fork — native crash가 데몬을 죽이지 않음
  try {
    _forkUiohookChild();
    _startKeyboardBlockWatch();   // 키보드 후킹만 차단되는 경우 감시(보안SW 안티키로거 대응)
  } catch (err) {
    console.error('[keyboard-watcher] uiohook child fork 실패:', err.message);
    _reportDaemonError('keyboard-watcher-uiohook-fork', err.message);
    _startSafePolling();
  }
}

// ── keyboard-watcher 자체 mousedown 처리 (캡처 트리거 + 워크플로우 학습) ──
function _handleMousedown(e) {
  if (_paused) return; // 은행 보안 일시정지 중 무시
  _mouseClickCount++;
  // 클릭 좌표 기록 (최근 200개, 자동화 스크립트 생성용) — 앱/창 포함
  _mouseClickPositions.push({ x: e.x, y: e.y, t: Date.now(), app: getActiveApp(), win: getActiveWindowTitle() });
  if (_mouseClickPositions.length > 200) _mouseClickPositions = _mouseClickPositions.slice(-200);
  if (_screenCapture?.onMouseBurst) _screenCapture.onMouseBurst();
  if (_screenCapture?.onMouseClick) _screenCapture.onMouseClick({ x: e.x, y: e.y }); // 클릭 1번 → 2초 후 캡처
  // 워크플로우 학습: 클릭 기록 (좌표 포함)
  try {
    const wf = require('./workflow-learner');
    const q = `${e.x < 960 ? 'L' : 'R'}${e.y < 540 ? 'T' : 'B'}`;
    wf.recordAction({ type: 'click', app: getActiveApp(), window: getActiveWindowTitle(), region: q, x: e.x, y: e.y });
  } catch {}
  // Track click position regions (quadrant-based)
  const quadrant = `${e.x < 960 ? 'L' : 'R'}${e.y < 540 ? 'T' : 'B'}`;
  _mouseQuadrants[quadrant] = (_mouseQuadrants[quadrant] || 0) + 1;
}

// ── 입력 이벤트 구독 (mouse-watcher 등이 child의 이벤트를 받기 위함) ──
// 같은 name으로 재구독하면 교체(중복 카운트 방지). 반환값은 unsubscribe 함수.
function subscribeInput(handlers, name = 'default') {
  if (handlers && typeof handlers === 'object') _inputSubscribers.set(name, handlers);
  return () => _inputSubscribers.delete(name);
}
function _notifySubscribers(kind, e) {
  for (const s of _inputSubscribers.values()) {
    try { const fn = s[kind]; if (typeof fn === 'function') fn(e); } catch {}
  }
}

// ── uiohook child fork + IPC 라우팅 ──
function _forkUiohookChild() {
  const { fork } = require('child_process');
  const childPath = path.join(__dirname, 'uiohook-child.js');
  if (!_uiohookChildFirstStart) _uiohookChildFirstStart = Date.now();
  const child = fork(childPath, [], { windowsHide: true });
  _uiohookChild = child;

  child.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'keydown':
        // idle 알림은 pause 여부와 무관 (기존 동작 보존), _onKeydown 내부에서 _paused 체크
        try { require('./idle-detector').touch(); } catch {}
        try { _onKeydown(msg.e || {}); }
        catch (_e) { console.warn('[keyboard-watcher] keydown handler error (무시):', _e?.message); }
        break;
      case 'mousedown':
        try { _handleMousedown(msg.e || {}); }
        catch (_e) { console.warn('[keyboard-watcher] mousedown handler error (무시):', _e?.message); }
        _notifySubscribers('onMousedown', msg.e || {});
        break;
      case 'mouseup':
        _notifySubscribers('onMouseup', msg.e || {});
        break;
      case 'mousemove':
        _notifySubscribers('onMousemove', msg.e || {});
        break;
      case 'wheel':
        _notifySubscribers('onWheel', msg.e || {});
        break;
      case 'stable':
        // 5초 안정 → 연속 크래시 카운터 리셋
        _uiohookChildRestarts = 0;
        _uiohookChildFirstStart = 0;
        break;
      case 'load_error':
      case 'start_error':
      case 'handler_error':
        console.error('[keyboard-watcher] uiohook child', msg.type + ':', msg.error);
        _reportDaemonError('keyboard-watcher-uiohook', `${msg.type}: ${msg.error}`);
        _giveUpUiohook();
        break;
      default:
        break; // started / heartbeat / uncaught / unhandled / shutdown
    }
  });

  child.on('error', (e) => {
    console.warn('[keyboard-watcher] uiohook child error:', e?.message);
  });

  child.on('exit', (code, signal) => {
    if (_uiohookChild === child) _uiohookChild = null;
    if (!_running) return;          // stop() 중 정상 종료 → 재시작 안 함
    if (_safePollingActive) return; // 이미 폴백 중
    console.warn(`[keyboard-watcher] uiohook child 종료 (code=${code}, signal=${signal}) — 재시작 예약`);
    _scheduleUiohookRefork();
  });
}

// [2026-09-11] 키보드 후킹만 막힌 상태 감지 → 창/앱 폴백 가동.
// uiohook child가 살아있고 마우스는 들어오는데 키 입력만 오랫동안 0이면,
// 보안 소프트웨어가 키보드 후킹만 차단한 것으로 보고 safe polling을 켠다(마우스는 제외).
// 이렇게 해야 창제목·앱 감지·캡처 트리거가 되살아난다. 키 입력 자체는 여전히 못 받지만,
// "무슨 화면에서 일하는지"는 복구되므로 수집이 startup 한 장에서 벗어난다.
function _startKeyboardBlockWatch() {
  if (_kbBlockedCheckTimer) return;
  _kbBlockedCheckTimer = setInterval(() => {
    if (!_running || _paused) return;             // 정지·은행모드 중엔 판정하지 않음
    if (_safePollingActive) return;               // 이미 폴백 중
    if (!_uiohookChild) return;                   // child가 없으면 기존 refork 경로가 처리
    if (_lastKeydownAt === 0) _lastKeydownAt = Date.now();  // 기동 직후 오탐 방지: 기준점만 잡고 다음 주기에 판정
    else if (Date.now() - _lastKeydownAt > KB_BLOCKED_AFTER_MS) {
      console.warn('[keyboard-watcher] uiohook은 살아있으나 키 입력이 ' +
        Math.round(KB_BLOCKED_AFTER_MS / 60000) + '분간 0건 — 키보드 후킹 차단 의심, 창/앱 폴백 가동');
      _reportDaemonError('keyboard-watcher-blocked',
        'uiohook alive but no keydown for ' + Math.round(KB_BLOCKED_AFTER_MS / 60000) + 'min — window/app fallback started');
      _startSafePolling({ skipMouse: true });     // 마우스는 uiohook이 담당하므로 제외
    }
  }, 5 * 60 * 1000);
  if (_kbBlockedCheckTimer.unref) _kbBlockedCheckTimer.unref();
}

// child가 비정상 종료 시 30초 후 재fork. 5분 내 5회 이상이면 포기 → safe polling.
function _scheduleUiohookRefork() {
  _uiohookChildRestarts++;
  const within5min = _uiohookChildFirstStart && (Date.now() - _uiohookChildFirstStart) < 5 * 60 * 1000;
  if (_uiohookChildRestarts >= 5 && within5min) {
    console.warn('[keyboard-watcher] uiohook child 5회 연속 크래시 — uiohook 포기, safe polling 전환');
    _reportDaemonError('keyboard-watcher-uiohook', 'uiohook child 5회 연속 크래시 — safe polling');
    // .safe-mode 생성으로 다음 start에서도 uiohook 스킵 (1h TTL, crash-reporter와 동기화)
    try { fs.writeFileSync(path.join(os.homedir(), '.orbit', '.safe-mode'), new Date().toISOString()); } catch {}
    _startSafePolling();
    return;
  }
  setTimeout(() => {
    if (_running && !_uiohookChild && !_safePollingActive) {
      try { _forkUiohookChild(); }
      catch (e) { console.error('[keyboard-watcher] refork 실패:', e.message); _startSafePolling(); }
    }
  }, 30 * 1000);
}

// uiohook 자체 사용 불가(load/start 에러) → child 정리 후 safe polling
function _giveUpUiohook() {
  try { if (_uiohookChild) { _uiohookChild.removeAllListeners('exit'); _uiohookChild.kill(); } } catch {}
  _uiohookChild = null;
  _startSafePolling();
}

// ── safe polling 폴백: uiohook 없이 앱/윈도우/마우스 좌표 수집 ──
// opts.skipMouse — uiohook 마우스는 살아있고 키보드만 막힌 경우(은행 보안 안티키로거 등).
// 이때 마우스까지 폴링하면 같은 움직임을 두 번 세게 되므로 창/앱 추적만 한다.
function _startSafePolling(opts = {}) {
  if (_safePollingActive) return;
  _safePollingActive = true;
  _safePollSkipMouse = !!opts.skipMouse;
  if (process.platform !== 'win32') return;
  console.log(`[keyboard-watcher] fallback: safe polling mode (${_safePollSkipMouse ? 'app/window only — 마우스는 uiohook 사용중' : 'app/window/mouse'})`);
  _running = true;
  let _lastApp = '', _lastWin = '';

  const pollFn = () => {
    if (_paused) return;
    try {
      const app = getActiveApp();
      const win = getActiveWindowTitle();

      // 앱 전환 감지 → 이벤트 기록 + 캡처 트리거
      if (app !== _lastApp || win !== _lastWin) {
        _lastApp = app; _lastWin = win;
        _activityBuffer.push({ app, window: win, ts: Date.now(), type: 'app_switch' });
        if (_screenCapture?.capture) _screenCapture.capture('app_switch');
      }

      // 마우스 좌표 (PowerShell) — uiohook 마우스가 살아있으면 중복이므로 건너뛴다
      if (_safePollSkipMouse) return;
      try {
        const mouseJson = execSync(
          'powershell.exe -NoProfile -Command "[System.Windows.Forms.Cursor]::Position | ConvertTo-Json -Compress"',
          { timeout: 3000, encoding: 'utf8', windowsHide: true }
        ).trim();
        const pos = JSON.parse(mouseJson);
        if (pos.X !== undefined) {
          const q = `${pos.X < 960 ? 'L' : 'R'}${pos.Y < 540 ? 'T' : 'B'}`;
          _mouseQuadrants[q] = (_mouseQuadrants[q] || 0) + 1;
        }
      } catch {}
    } catch {}
  };

  _safePollTimer = setInterval(pollFn, 15000); // 15초 간격
  console.log('[keyboard-watcher] safe polling 실행 중 (15초 간격)');
}

// ── daemon.error 서버 전송 (auto-fixer 연동) ──
function _reportDaemonError(component, error) {
  const url = _getRemoteUrl();
  if (!url) return;
  try {
    const hostname = require('os').hostname();
    const body = JSON.stringify({ events: [{
      id: 'daemon-err-' + Date.now(), type: 'daemon.error', source: component,
      sessionId: 'daemon-' + hostname, timestamp: new Date().toISOString(),
      data: { component, error: String(error), hostname, platform: process.platform, nodeVersion: process.version },
    }] });
    const u = new URL(url + '/api/hook');
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, r => r.resume());
    req.on('error', () => {});
    req.write(body); req.end();
  } catch {}
}

/**
 * 감시 중지
 */
function stop() {
  if (!_running) return;

  if (_kbBlockedCheckTimer) { clearInterval(_kbBlockedCheckTimer); _kbBlockedCheckTimer = null; }

  // 마지막 분석 실행 + 원격 배치 플러시
  _runPeriodicAnalysis();
  _flushRemoteBatch();
  if (_remoteBatchTimer) { clearInterval(_remoteBatchTimer); _remoteBatchTimer = null; }

  // 타이머 정리
  if (_analysisTimer) { clearInterval(_analysisTimer); _analysisTimer = null; }
  if (_flushTimer) { clearTimeout(_flushTimer); _flushTimer = null; }
  if (_safePollTimer) { clearInterval(_safePollTimer); _safePollTimer = null; }
  _safePollingActive = false;
  _stopWinPoll();
  try { _winShell?.shutdown?.(); } catch {}

  // uiohook child 종료 (exit 핸들러 제거 후 kill → 재fork 방지)
  try { if (_uiohookChild) { _uiohookChild.removeAllListeners('exit'); _uiohookChild.kill(); } } catch {}
  _uiohookChild = null;
  try { _uiohook?.uIOhook.stop(); } catch {}
  _running = false;

  // 종료 시 남은 버퍼가 있으면 마지막 분석 실행
  if (_rawBuffer.length > 0) {
    try { _runPeriodicAnalysis(); } catch {}
  }
  _rawBuffer = '';
  _activityBuffer = [];

  console.log('[keyboard-watcher] 종료 — 잔여 데이터 전송 완료');
}

/**
 * 실행 상태 확인
 * @returns {boolean}
 */
function isRunning() { return _running; }

/**
 * 최근 분석 이력 조회
 * @param {number} [count=10] - 조회할 이력 수
 * @returns {Array}
 */
function getAnalysisHistory(count = 10) {
  return _analysisHistory.slice(-count);
}

/**
 * 일시정지 (은행 보안프로그램 감지 시)
 * uiohook 자체는 중단하지 않고 이벤트 핸들러에서 무시
 */
function pause() {
  if (_paused) return;
  _paused = true;
  // 현재 버퍼 내용 보호를 위해 flush
  if (_rawBuffer) _flushToLocalBuffer();
  console.log('[keyboard-watcher] 일시정지됨 (은행 보안)');
}

/**
 * 재개 (은행 보안프로그램 종료 시)
 */
function resume() {
  if (!_paused) return;
  _paused = false;
  console.log('[keyboard-watcher] 재개됨');
}

/**
 * 일시정지 상태 확인
 * @returns {boolean}
 */
function isPaused() { return _paused; }

// ══════════════════════════════════════════════════════════════════════════════
// 은행 보안 환경 자동 감지 → bank-safe-collector 폴백
// ══════════════════════════════════════════════════════════════════════════════
let _emptyCount = 0;
let _bankSafe = null;

function _checkBankSecurity() {
  // Windows에서만 동작
  if (process.platform !== 'win32') return;

  // 최근 분석 결과가 비어있으면 카운트 증가
  const history = getAnalysisHistory();
  const last = history[history.length - 1];
  if (last && (!last.appName || last.appName === '') && (!last.windowTitle || last.windowTitle === '')) {
    _emptyCount++;
  } else {
    _emptyCount = 0;
    // 정상 복구 시 bank-safe-collector 중지
    if (_bankSafe) {
      try { _bankSafe.notifyActive(); } catch {}
    }
  }

  // 5회 연속 비어있으면 은행 보안 감지 → bank-safe-collector 시작
  if (_emptyCount >= 5 && !_bankSafe) {
    try {
      _bankSafe = require('./bank-safe-collector');
      if (!_bankSafe.isRunning()) {
        console.log('[keyboard-watcher] 은행 보안 감지 → bank-safe-collector 시작');
        _bankSafe.start({
          serverUrl: _getRemoteUrl(),
          token: _getRemoteToken(),
          interval: 5 * 60 * 1000,
        });
      }
    } catch (e) {
      console.warn('[keyboard-watcher] bank-safe-collector 로드 실패:', e.message);
    }
  }
}

// 5분마다 은행 보안 체크
if (process.platform === 'win32') {
  const _bankSecTimer = setInterval(_checkBankSecurity, 5 * 60 * 1000);
  if (_bankSecTimer.unref) _bankSecTimer.unref();
}

// ══════════════════════════════════════════════════════════════════════════════
// 내보내기
// ══════════════════════════════════════════════════════════════════════════════

// heartbeat 진단용 — 모듈 상태 보고
function getStatus() {
  const now = Date.now();
  const sinceFlush = _kbLastFlushAt ? Math.round((now - _kbLastFlushAt) / 1000) : null;
  let state = 'ok';
  if (!_running)                              state = 'dead';
  else if (_paused)                           state = 'paused';
  else if (_kbErrorCount >= 5 && sinceFlush === null) state = 'degraded';
  // recency 기반 degrade 제거 — 키보드는 유저가 안 치면 5분 윈도우에도 0건 가능
  return {
    running:      _running,
    paused:       _paused,
    state,
    flushCount:   _kbFlushCount,
    lastFlushAt:  _kbLastFlushAt ? new Date(_kbLastFlushAt).toISOString() : null,
    secondsSinceFlush: sinceFlush,
    errorCount:   _kbErrorCount,
    lastErrorAt:  _kbLastErrorAt ? new Date(_kbLastErrorAt).toISOString() : null,
    lastErrorMsg: _kbLastErrorMsg || null,
    queueSize:    _remoteBatchQueue.length,
  };
}

module.exports = {
  start,
  stop,
  isRunning,
  analyzeAndSummarize,
  getAnalysisHistory,
  setScreenCapture,
  subscribeInput,
  pause,
  resume,
  isPaused,
  getActiveApp,
  getActiveWindowTitle,
  getStatus,
  _onKeydown,
  _getInternalStateForTest: () => ({
    rawBuffer: _rawBuffer,
    undoCount: _undoCount,
    redoCount: _redoCount,
    copyCount: _copyCount,
    pasteCount: _pasteCount,
  }),
  _resetBufferForTest: () => {
    if (_flushTimer) { clearTimeout(_flushTimer); _flushTimer = null; }
    _rawBuffer = '';
    _undoCount = 0;
    _redoCount = 0;
    _copyCount = 0;
    _pasteCount = 0;
    _copyPasteCount = 0;
  },
};
