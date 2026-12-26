'use strict';
/**
 * screen-capture.js — 지능형 스크린 캡처
 *
 * 키로거 데이터를 기반으로 캡처 타이밍을 동적 조절:
 * - 업무 작업 감지 → 짧은 간격 (2분) + Vision 분석
 * - 비업무/대기 → 긴 간격 (10분) + Vision 스킵
 * - 자동화 가능 영역 감지 → 연속 캡처 + 상세 분석
 */

const { execSync, execFileSync } = require('child_process');
const path = require('path');
const fs   = require('fs');
const os   = require('os');
const http = require('http');
const https = require('https');
const { getAppProfileKey, normalizeAppName, sanitizeWindowTitle } = require('./data-quality');

const CAPTURE_DIR   = path.join(os.homedir(), '.orbit', 'captures');
const MAX_CAPTURES  = 500; // 평소 보관(최신 500장)
// [2026-11-13] 아직 스풀로 못 올린 캡처는 최대 2000장까지 더 붙잡아 둔다(업로드가 막힌 동안 500장을 넘겨 지워져
// 해독 기회를 잃던 문제). 이미 올린 것은 예전처럼 500장 밖이면 지우므로 평소 디스크 사용량은 그대로다.
const MAX_UNSENT_CAPTURES = 2000;
const MIN_FREE_BYTES_FOR_BACKLOG = 3 * 1024 * 1024 * 1024; // 여유 3GB 미만이면 예전 한도(500)로
let _pruneTimer = null;

// ── 변화 감지 기반 캡처 (고정 간격 아님) ──
// 최소 쿨타임만 설정 (연속 캡처 방지)
// ── 학습 에이전트 제안 캡처 간격 (~/.orbit/capture-config.json) ──────────────
// 학습 에이전트가 사용자 패턴 분석 후 최적 간격을 여기에 기록
// 파일 없으면 기본값 사용. 5분마다 재로드.
const CAPTURE_CONFIG_PATH = path.join(os.homedir(), '.orbit', 'capture-config.json');
const DEFAULT_COOLTIME = 60 * 1000; // 데이터 미학습 시 기본값: 60초
let _captureConfig = null;
let _captureConfigLoadedAt = 0;

function _loadCaptureConfig() {
  if (Date.now() - _captureConfigLoadedAt < 5 * 60 * 1000) return; // 5분 캐시
  try {
    _captureConfig = JSON.parse(fs.readFileSync(CAPTURE_CONFIG_PATH, 'utf8'));
    _captureConfigLoadedAt = Date.now();
  } catch { _captureConfig = null; }
}

function _getLearnedCooltime(app, windowTitle) {
  _loadCaptureConfig();
  if (!_captureConfig) return null;
  // 앱별 제안값 (학습 에이전트가 { byApp: { excel: 120000, kakaotalk: 45000 }, default: 60000 } 형태로 저장)
  const appLow = getAppProfileKey(app);
  if (_captureConfig.byApp?.[appLow]) return _captureConfig.byApp[appLow];
  if (_captureConfig.default) return _captureConfig.default;
  return null;
}

const MIN_COOLTIME = DEFAULT_COOLTIME;

// ── 캡처 타이밍 인텔리전스 ──────────────────────────────────────────────────
// 활동 상태 머신: IDLE → ACTIVE → FOCUSED → BURST → COOLDOWN
const ACTIVITY_STATES = {
  IDLE:     { captureInterval: 5 * 60 * 1000, label: 'idle' },       // 5분
  ACTIVE:   { captureInterval: 90 * 1000,     label: 'active' },     // 90초
  FOCUSED:  { captureInterval: 2 * 60 * 1000, label: 'focused' },    // 2분
  BURST:    { captureInterval: 30 * 1000,     label: 'burst' },      // 30초
  COOLDOWN: { captureInterval: Infinity,      label: 'cooldown' },   // 캡처 안 함
};

let _activityState = ACTIVITY_STATES.IDLE;
let _stateEnteredAt = Date.now();
let _sameAppStartTime = Date.now(); // 같은 앱 연속 사용 시작 시간
let _lastInputTime = 0;             // 마지막 키/마우스 입력 시간
let _inputCountWindow = 0;          // 30초 윈도우 내 입력 횟수
let _inputWindowStart = Date.now();
let _consecutiveIdleCaptures = 0;   // 연속 idle 캡처 횟수

// 앱별 프로파일 (priority + minInterval)
const APP_PROFILES = {
  nenova:     { priority: 'critical', minInterval: 30000,  sendImage: true },
  excel:      { priority: 'high',     minInterval: 45000,  sendImage: true },
  powerpnt:   { priority: 'high',     minInterval: 60000,  sendImage: true },
  word:       { priority: 'high',     minInterval: 60000,  sendImage: false },
  code:       { priority: 'high',     minInterval: 60000,  sendImage: false },
  rider:      { priority: 'high',     minInterval: 60000,  sendImage: false },
  pycharm:    { priority: 'high',     minInterval: 60000,  sendImage: false },
  cursor:     { priority: 'high',     minInterval: 60000,  sendImage: false },
  chrome:     { priority: 'medium',   minInterval: 90000,  sendImage: false },
  edge:       { priority: 'medium',   minInterval: 90000,  sendImage: false },
  whale:      { priority: 'medium',   minInterval: 90000,  sendImage: false },
  kakaotalk:  { priority: 'skip',     minInterval: 300000, sendImage: false, noLocalSave: true },
  kakaowork:  { priority: 'skip',     minInterval: 300000, sendImage: false, noLocalSave: true },
  slack:      { priority: 'low',      minInterval: 180000, sendImage: false },
  explorer:   { priority: 'low',      minInterval: 120000, sendImage: false },
  calculator: { priority: 'skip',     minInterval: 300000, sendImage: false },
  spotify:    { priority: 'skip',     minInterval: 300000, sendImage: false },
};

// 트리거별 중요도
const TRIGGER_PRIORITY = {
  app_switch:      'high',
  title_change:    'medium',
  idle_result:     'medium',
  keyboard_done:   'high',    // ★ 키보드 입력 완료 (4초 idle 후)
  keyboard_flush:  'high',    // ★ keyboard.chunk 서버 전송 완료
  mouse_click:     'high',    // ★ 마우스 클릭 후 UI 반응 캡처
  ctrl_print:      'high',    // ★ Ctrl+P 인쇄 — 발주서/청구서 출력 감지
  excel_formula:   'high',    // ★ Ctrl+Enter Excel 수식 확정
  key_burst:       'medium',
  click_burst:     'medium',
  startup:         'high',
  tool_end:        'high',
  file_write:      'high',
  manual:          'high',
  'fallback-appchange': 'high',   // 훅 차단 PC: 창/앱 전환 (폴링 감지)
  'fallback-timer':     'medium', // 훅 차단 PC: 활성 중 주기
};

const TRIGGER_QUALITY_POLICY = {
  mouse_click:     { cooltime: 120000, reason: 'image_sampled_in_shouldSendImage' }, // sendImage:false 제거 — _shouldSendImage의 critical/high/1-in-8 샘플링이 결정
  click_burst:     { cooltime: 180000, sendImage: false, reason: 'low_quality_click_burst' },
  file_write:      { cooltime: 120000, sendImage: false, reason: 'low_quality_file_write' },
  keyboard_done:   { cooltime: 120000, sendImage: false, reason: 'keyboard_done_duplicates' },
  keyboard_flush:  { cooltime: 90000,  imageEvery: 2,  reason: 'stable_after_input_upload' },
  app_switch:      { cooltime: 120000, imageEvery: 3,  reason: 'app_switch_duplicates' },
  startup:         { cooltime: 6 * 60 * 60 * 1000, sendImage: false, reason: 'startup_noise' },
  'fallback-appchange': { cooltime: 30000, reason: 'hook_blocked_fallback' },
  'fallback-timer':     { cooltime: 60000, reason: 'hook_blocked_fallback' },
  kakao_periodic:  { cooltime: 5 * 60 * 1000, imageEvery: 4, reason: 'kakao_periodic_noise' },
};

function _getTriggerPolicy(trigger) {
  _loadCaptureConfig();
  const local = TRIGGER_QUALITY_POLICY[trigger] || {};
  const remote = _captureConfig?.triggerAdjustments?.[trigger] || {};
  const cooltime = remote.cooltime || remote.minCooltime || local.cooltime || 0;
  return { ...local, ...remote, cooltime };
}

/**
 * 활동 상태 머신 업데이트
 */
function _updateActivityState() {
  const now = Date.now();
  const sinceLast = now - _lastInputTime;
  const sameAppDuration = now - _sameAppStartTime;

  // 30초 윈도우 리셋
  if (now - _inputWindowStart > 30000) {
    _inputCountWindow = 0;
    _inputWindowStart = now;
  }

  // BURST: 30초 내 50+ 입력
  if (_inputCountWindow >= 50) {
    _activityState = ACTIVITY_STATES.BURST;
  }
  // IDLE: 60초 무입력
  else if (sinceLast > 60000) {
    _activityState = ACTIVITY_STATES.IDLE;
  }
  // FOCUSED: 같은 앱 3분+ 연속 사용
  else if (sameAppDuration > 3 * 60 * 1000 && sinceLast < 60000) {
    _activityState = ACTIVITY_STATES.FOCUSED;
  }
  // ACTIVE: 입력 있음
  else if (sinceLast < 60000) {
    _activityState = ACTIVITY_STATES.ACTIVE;
  }
}

/**
 * 스마트 쿨타임 — 앱 프로파일 + 활동 상태 + 학습값 종합
 */
function _smartCooltime(app, trigger) {
  const appLow = getAppProfileKey(app);
  const profile = APP_PROFILES[appLow];

  // 1순위: 학습 에이전트 제안값
  const learned = _getLearnedCooltime(appLow, _lastWindowTitle);
  if (learned) return learned;

  // 2순위: 앱 프로파일 minInterval
  if (profile) return profile.minInterval;

  // 3순위: 활동 상태 기반
  return _activityState.captureInterval;
}

function _effectiveCooltime(app, trigger) {
  const base = _smartCooltime(app, trigger);
  const policy = _getTriggerPolicy(trigger);
  return Math.max(base || 0, policy.cooltime || 0);
}

/**
 * 캡처 여부 판단 — 중요도 + 쿨타임 + 중복 제거
 */
function _shouldCapture(trigger, app) {
  const now = Date.now();
  const appLow = getAppProfileKey(app);
  const profile = APP_PROFILES[appLow];
  const triggerPriority = TRIGGER_PRIORITY[trigger] || 'medium';
  const triggerPolicy = _getTriggerPolicy(trigger);

  if (triggerPolicy.enabled === false) return false;

  // skip 프로파일 앱은 5분 간격만
  if (profile?.priority === 'skip') {
    return (now - _lastCaptureTime) >= Math.max(300000, triggerPolicy.cooltime || 0);
  }

  // idle 상태에서 연속 캡처 방지 (첫 1회 후 5분마다)
  if (_activityState === ACTIVITY_STATES.IDLE && trigger !== 'app_switch' && trigger !== 'startup' && trigger !== 'fallback-appchange') {
    if (_consecutiveIdleCaptures > 0) {
      return (now - _lastCaptureTime) >= 5 * 60 * 1000;
    }
  }

  // 능동 트리거 (키보드/마우스 이벤트 기반) → 짧은 고정 쿨타임 (앱 프로파일 무시)
  // 이 트리거들은 사용자가 의미 있는 행동을 했을 때만 발생 → 캡처 가치 높음
  const REACTIVE_TRIGGERS = new Set(['keyboard_flush', 'keyboard_done', 'mouse_click', 'ctrl_print', 'excel_formula']);
  if (REACTIVE_TRIGGERS.has(trigger)) {
    return (now - _lastCaptureTime) >= Math.max(45000, triggerPolicy.cooltime || 0);
  }

  // HIGH 트리거 → 앱 프로파일 minInterval만 준수
  if (triggerPriority === 'high') {
    const minInt = profile?.minInterval || 30000;
    return (now - _lastCaptureTime) >= Math.max(minInt, triggerPolicy.cooltime || 0);
  }

  // MEDIUM 트리거 → 스마트 쿨타임 준수
  const cooltime = _effectiveCooltime(app, trigger);
  return (now - _lastCaptureTime) >= cooltime;
}

/**
 * 이미지 전송 여부 판단 — HIGH 이벤트 + critical/high 앱만
 */
function _shouldSendImage(trigger, app) {
  const appLow = getAppProfileKey(app);
  const profile = APP_PROFILES[appLow];
  const triggerPriority = TRIGGER_PRIORITY[trigger] || 'medium';
  const triggerPolicy = _getTriggerPolicy(trigger);

  if (triggerPolicy.sendImage === false) return false;
  if (triggerPolicy.imageEvery && triggerPolicy.imageEvery > 1) {
    if ((global._captureCounter || 0) % triggerPolicy.imageEvery !== 0) return false;
  }

  // 임계값 완화: Vision 분석 데이터 부족 (현재 7건) → 학습 부트스트랩
  // critical/high 모두 image 전송, medium 은 일부 비율, skip/low 만 metadata

  // mouse_click — critical=항상, high=1/3 비율 (Vision 부담 감소)
  if (trigger === 'mouse_click') {
    if (profile?.priority === 'critical') return true;
    if (profile?.priority === 'high') return ((global._captureCounter || 0) % 3 === 0);
    if (profile?.priority === 'skip') return false;
    // scenario-1 테스트: 그 외 업무앱(ERP웹/브라우저/채팅 클릭 작업) 1/8 throttle 샘플
    return ((global._captureCounter || 0) % 8 === 0);
  }

  // keyboard_flush / keyboard_done — critical/high 모두 image, 미지 앱도 25% 비율
  if (trigger === 'keyboard_flush' || trigger === 'keyboard_done') {
    if (!profile) return ((global._captureCounter || 0) % 4 === 0); // unknown: 25% 샘플
    return profile?.priority === 'critical' || profile?.priority === 'high' || profile?.priority === 'medium';
  }

  // ctrl_print / excel_formula / ctrl_s — 항상 이미지 (작업 마디)
  if (['ctrl_print', 'excel_formula', 'ctrl_s'].includes(trigger)) {
    return true;
  }

  // critical 앱 — 항상 이미지
  if (profile?.priority === 'critical') return true;

  // high 앱 — sendImage true면 이미지
  if (profile?.priority === 'high' && profile?.sendImage) return true;

  // medium 앱 (chrome/edge) + HIGH 트리거 — 1/2 비율 image (browser 화면도 학습)
  if (profile?.priority === 'medium' && triggerPriority === 'high') {
    return ((global._captureCounter || 0) % 2 === 0);
  }

  // 앱 전환 — 매 2번째 이미지 (기존 1/3 → 1/2 완화)
  if (trigger === 'app_switch') {
    return (global._captureCounter || 0) % 2 === 0;
  }

  // 프로파일 없는(미정의) 앱 + HIGH 트리거 — 매 3번째 이미지
  if (!profile && triggerPriority === 'high') {
    return ((global._captureCounter || 0) % 3 === 0);
  }

  // unknown app + high/critical 트리거 — 33% 샘플 (앱 감지 오류 대응)
  if (!profile) {
    const highTriggers = new Set(['keyboard_flush', 'keyboard_done', 'click_burst', 'app_switch', 'file_write']);
    if (highTriggers.has(trigger)) return ((global._captureCounter || 0) % 3 === 0);
  }

  // skip/low + 나머지 — metadata만
  return false;
}

// 앱별 기본 가치 (윈도우 타이틀/키 입력으로 재판단됨)
const APP_BASE = {
  high: new Set(['excel', 'powerpnt', 'word', 'code', 'rider', 'pycharm', 'intellij',
    'cursor', 'windsurf', 'figma', 'photoshop', 'illustrator', 'premiere',
    'autocad', 'solidworks', 'tableau', 'powerbi', 'nenova']),
  low: new Set(['calculator', 'photos', 'music', 'vlc', 'spotify', 'games']),
};

// 윈도우 타이틀에서 업무 키워드 감지
const WORK_KEYWORDS = [
  /매출|수익|이익|비용|예산|결산|회계|invoice|budget/i,
  /계약|견적|발주|수주|납품|재고|물류|shipping/i,
  /보고서|기획서|제안서|회의록|분석|report|proposal/i,
  /프로젝트|일정|마감|deadline|task|이슈|issue/i,
  /고객|클라이언트|거래처|client|customer/i,
  /개발|코드|버그|배포|서버|API|데이터베이스/i,
  /디자인|UI|UX|레이아웃|목업|mockup/i,
  /채용|면접|인사|평가|교육|training/i,
  /\.xlsx|\.pptx|\.docx|\.pdf|\.csv/i,
  /jira|confluence|notion|asana|trello|linear/i,
];

// 자동화 가능 패턴 (반복 작업 감지)
const AUTOMATION_PATTERNS = [
  /vlookup|hlookup|index.*match|pivot|피벗/i,
  /복사.*붙여넣기|copy.*paste|ctrl\+c.*ctrl\+v/i,
  /반복.*입력|같은.*작업|동일.*패턴/i,
  /매크로|macro|자동화|automate/i,
];

let _lastCaptureTime = 0;
let _lastCapturePath = ''; // 이전 캡처 경로 (diff 비교용)
let _lastActiveApp   = '';
let _lastWindowTitle  = '';
let _idleTimer       = null;
let _spoolTimer      = null;
let _running         = false;
let _paused          = false;  // 은행 보안프로그램 감지 시 일시정지

// heartbeat 진단용 상태
let _scCaptureCount  = 0;  // 이 세션에서 성공한 capture 수
let _scLastCaptureAt = 0;
let _scErrorCount    = 0;
let _scLastErrorAt   = 0;
let _scLastErrorMsg  = '';
let _visionEnabled   = false;
let _lastAnalysis    = null;
let _screenResolution = null;  // 화면 해상도 캐시

// ── 활동 상태 추적 (키로거에서 업데이트) ──
let _currentActivity = 'idle';     // high / normal / idle / automation
let _keyActivityCount = 0;         // 최근 키 입력 횟수
let _lastKeyTime = 0;
let _recentApps = [];              // 최근 앱 이력 (반복 패턴 감지용)
let _automationScore = 0;          // 자동화 가능성 점수

/**
 * 화면 해상도 감지 (시작 시 1회 + 캐시)
 */
function _detectScreenResolution() {
  if (_screenResolution) return _screenResolution;
  try {
    if (process.platform === 'win32') {
      const out = execSync(
        'powershell.exe -NoProfile -WindowStyle Hidden -NonInteractive -Command "[System.Windows.Forms.Screen]::PrimaryScreen.Bounds | ForEach-Object { \\"$($_.Width)x$($_.Height)\\" }"',
        { timeout: 3000, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }
      ).trim();
      _screenResolution = out || 'unknown';
    } else if (process.platform === 'darwin') {
      const out = execSync('system_profiler SPDisplaysDataType 2>/dev/null | grep Resolution', { timeout: 3000, encoding: 'utf8' }).trim();
      const m = out.match(/(\d+)\s*x\s*(\d+)/);
      _screenResolution = m ? `${m[1]}x${m[2]}` : 'unknown';
    } else {
      _screenResolution = 'unknown';
    }
  } catch { _screenResolution = 'unknown'; }
  return _screenResolution;
}

function _checkVisionEnabled() {
  try {
    const { getApiKey } = require('./vision-analyzer');
    _visionEnabled = !!getApiKey();
    // vision enabled
  } catch { _visionEnabled = false; }
}

function _sendAnalysisToServer(result, trigger, filepath) {
  try {
    const orbitConfig = (() => {
      try { let r = fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8'); if(r.charCodeAt(0)===0xFEFF) r=r.slice(1); return JSON.parse(r); } catch { return {}; }
    })();
    const serverUrl = orbitConfig.serverUrl || process.env.ORBIT_SERVER_URL;
    const token = orbitConfig.token || process.env.ORBIT_TOKEN || '';
    const payload = JSON.stringify({
      events: [{
        id: 'vision-' + Date.now(),
        type: 'screen.analyzed',
        source: 'vision-analyzer',
        sessionId: 'daemon-' + os.hostname(),
        timestamp: new Date().toISOString(),
        data: {
          trigger,
          activity: result.activity,
          app: normalizeAppName(result.app, 'unknown'),
          description: result.description,
          details: result.details || '',
          confidence: result.confidence,
          filename: path.basename(filepath),
          automationScore: _automationScore,
          activityLevel: _currentActivity,
        },
      }],
    });
    // localhost
    try {
      const lr = http.request({ hostname: 'localhost', port: parseInt(process.env.ORBIT_PORT || '4747'), path: '/api/hook', method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } }, r => r.resume());
      lr.on('error', () => {}); lr.write(payload); lr.end();
    } catch {}
    // remote
    if (serverUrl) {
      try {
        const url = new URL('/api/hook', serverUrl);
        const mod = url.protocol === 'https:' ? https : http;
        const h = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
        if (token) h['Authorization'] = 'Bearer ' + token;
        const rr = mod.request({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
          path: url.pathname, method: 'POST', headers: h, timeout: 10000 }, r => {
          let rd = ''; r.on('data', c => rd += c);
          r.on('end', () => {
            try {
              const rj = JSON.parse(rd);
              if (rj._commands && Array.isArray(rj._commands)) {
                for (const cmd of rj._commands) {
                  // 2026-06-09 changed: update 명령 처리 제거
                  // 이전: screen-capture가 직접 process.exit(0) 호출 → 데몬 전체 죽임
                  // 문제: 같은 update를 personal-agent + keyboard-watcher + screen-capture가 중복 처리
                  //       데몬이 3번 죽음 예약 → 자주 죽는 핵심 원인
                  // 해결: daemon-updater.js만 update 처리
                }
              }
            } catch {}
          });
        });
        rr.on('error', () => {}); rr.write(payload); rr.end();
      } catch {}
    }
  } catch {}
}

function ensureDir() { fs.mkdirSync(CAPTURE_DIR, { recursive: true }); }

// 지울 파일 고르기(순수 함수): 최신순 목록에서 keep 장은 무조건 보관, 그 밖은 "아직 안 올린 것"만 keepUnsent 장째까지 보관.
function _pruneTargets(filesNewestFirst, sentSet, keep, keepUnsent) {
  const del = [];
  filesNewestFirst.forEach((f, i) => {
    if (i < keep) return;
    if (i < keepUnsent && !sentSet.has(f)) return;
    del.push(f);
  });
  return del;
}
function _unsentKeepLimit(keep) {
  try { if (fs.existsSync(path.join(os.homedir(), '.orbit', '.no-spool-upload'))) return keep; } catch {} // 스풀로 안 올리는 PC(분석 PC)는 예전대로
  try { if (typeof fs.statfsSync === 'function') { const st = fs.statfsSync(CAPTURE_DIR); if (st.bavail * st.bsize < MIN_FREE_BYTES_FOR_BACKLOG) return keep; } } catch {}
  return Math.max(keep, MAX_UNSENT_CAPTURES);
}
function pruneOldCaptures(keep = MAX_CAPTURES) {
  try {
    ensureDir();
    const files = fs.readdirSync(CAPTURE_DIR).filter(f => f.startsWith('screen-') && f.endsWith('.png')).sort().reverse();
    let sentSet = new Set();
    try { sentSet = new Set(fs.readFileSync(path.join(CAPTURE_DIR, '.spool-uploaded'), 'utf8').split(/\r?\n/).filter(Boolean)); } catch {}
    _pruneTargets(files, sentSet, keep, _unsentKeepLimit(keep)).forEach(f => {
      try { fs.unlinkSync(path.join(CAPTURE_DIR, f)); } catch {}
      try { fs.unlinkSync(path.join(CAPTURE_DIR, f.replace(/\.png$/i, '.json'))); } catch {}
    });
  } catch {}
}

/**
 * app 필드 정규화 — windowTitle/clipboard/JSON/명령어 오염만 필터.
 * 정상 process name은 패턴 제약 없이 통과 (한글·괄호·특수문자 포함 가능).
 */
function _sanitizeAppName(raw) {
  return normalizeAppName(raw, '');
}

// [2026-07-14] 캡처 app/windowTitle 빈값 폴백 — 타이핑 중 포그라운드가 TextInputHost(IME)/
// ApplicationFrameHost(UWP 호스트)로 잡히거나 한글 프로세스명이 normalizeAppName ASCII 필터에
// 걸리면 app=''로 서버에 감 → vision 트리아지 키·작업세션 앱 판정이 유저당 1개로 뭉개짐("기타입력 72%").
// 직전 5분 내 유효 앱/창제목으로 대체한다(화면은 실제로 그 앱이 떠 있으므로 의미상 정확).
const _NONINFORMATIVE_APPS = new Set(['', 'textinputhost', 'applicationframehost', 'searchhost', 'shellexperiencehost']);
let _lastGoodCtx = { app: '', title: '', at: 0 };
function _resolveCaptureContext(rawApp, rawTitle) {
  let app = _sanitizeAppName(rawApp);
  let title = sanitizeWindowTitle(rawTitle);
  if (!_NONINFORMATIVE_APPS.has(app)) {
    _lastGoodCtx = { app, title: title || _lastGoodCtx.title, at: Date.now() };
  } else if (Date.now() - _lastGoodCtx.at < 5 * 60 * 1000) {
    app = _lastGoodCtx.app;
    if (!title) title = _lastGoodCtx.title;
  }
  return { app, title };
}

/**
 * 캡처 파일을 서버로 업로드 (서버에서 Vision 분석)
 */
function _uploadCaptureToServer(filepath, trigger, context) {
  return new Promise((resolve) => {
  try {
    const orbitConfig = (() => {
      try { let r = fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8'); if(r.charCodeAt(0)===0xFEFF) r=r.slice(1); return JSON.parse(r); } catch { return {}; }
    })();
    const serverUrl = orbitConfig.serverUrl || process.env.ORBIT_SERVER_URL;
    const token = orbitConfig.token || process.env.ORBIT_TOKEN || '';
    if (!serverUrl) return resolve(false);

    // 이미지를 base64로 인코딩해서 전송
    const imageData = fs.readFileSync(filepath);
    const base64 = imageData.toString('base64');

    const resolvedCtx = _resolveCaptureContext(context.app, context.windowTitle);
    const payload = JSON.stringify({
      events: [{
        id: 'capture-' + Date.now(),
        type: 'screen.capture',
        source: 'screen-capture',
        sessionId: 'daemon-' + os.hostname(),
        timestamp: new Date().toISOString(),
        data: {
          trigger,
          triggerReason: _getTriggerDescription(trigger),
          app: context.privacyKind ? (context.app || '') : resolvedCtx.app,
          windowTitle: context.privacyKind ? context.windowTitle : resolvedCtx.title,
          privacyKind: context.privacyKind || undefined,   // 게이트 차단 시에만 (원문 없음)
          privacyReason: context.privacyReason || undefined,
          activityLevel: context.activityLevel || '',
          automationScore: context.automationScore || 0,
          cooltime: context.cooltime || _effectiveCooltime(context.app, trigger),
          capturePolicy: context.capturePolicy || _getTriggerPolicy(trigger),
          screenResolution: _detectScreenResolution(),
          previousCapture: context.previousCapture || '',
          filename: path.basename(filepath),
          imageBase64: base64,  // 서버에서 Vision 분석용
          hostname: os.hostname(),
          inputSeq: context.inputSeq,
        },
      }],
    });

    // 원격 서버 전송
    const url = new URL('/api/hook', serverUrl);
    const mod = url.protocol === 'https:' ? https : http;
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
    };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const req = mod.request({
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname,
      method: 'POST',
      headers,
      timeout: 30000,
    }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode >= 200 && res.statusCode < 300));
    });
    req.on('error', (e) => { console.warn('[screen-capture] 업로드 실패:', e.message); resolve(false); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.write(payload);
    req.end();
  } catch (e) { console.warn('[screen-capture] 업로드 에러:', e.message); resolve(false); }
  });
}

function _markRemoteUploaded(filename) {
  if (!filename) return;
  try {
    ensureDir();
    const marker = path.join(CAPTURE_DIR, '.remote-uploaded');
    let sentSet = new Set();
    try { sentSet = new Set(fs.readFileSync(marker, 'utf8').split(/\r?\n/).filter(Boolean)); } catch {}
    if (sentSet.has(filename)) return;
    sentSet.add(filename);
    fs.writeFileSync(marker, [...sentSet].slice(-4000).join('\n'), 'utf8');
  } catch {}
}

async function uploadPendingToServer(limit = 20) {
  ensureDir();
  let sentSet = new Set();
  const marker = path.join(CAPTURE_DIR, '.remote-uploaded');
  try { sentSet = new Set(fs.readFileSync(marker, 'utf8').split(/\r?\n/).filter(Boolean)); } catch {}
  let spoolSet = new Set();
  try { spoolSet = new Set(fs.readFileSync(path.join(CAPTURE_DIR, '.spool-uploaded'), 'utf8').split(/\r?\n/).filter(Boolean)); } catch {}

  let files = [];
  try {
    files = fs.readdirSync(CAPTURE_DIR)
      .filter(f => f.startsWith('screen-') && f.endsWith('.png') && !sentSet.has(f) && !spoolSet.has(f))
      .sort();
  } catch { return 0; }

  let count = 0;
  for (const f of files.slice(0, limit)) {
    const filepath = path.join(CAPTURE_DIR, f);
    const parts = _parseCaptureName(f);
    const trigger = parts[2] || 'boot_recovery';
    const activityLevel = parts[3] || 'unknown';
    let meta = { app: '', windowTitle: '' };
    try { meta = JSON.parse(fs.readFileSync(filepath.replace(/\.png$/i, '.json'), 'utf8')); } catch {}
    const ok = await _uploadCaptureToServer(filepath, trigger, {
      app: meta.app || '',
      windowTitle: meta.windowTitle || '',
      activityLevel,
      automationScore: 0,
      previousCapture: '',
    });
    if (ok) {
      sentSet.add(f);
      count++;
    }
  }
  if (count > 0) {
    try { fs.writeFileSync(marker, [...sentSet].slice(-4000).join('\n'), 'utf8'); } catch {}
    console.log(`[screen-capture] 부팅 복구 업로드 ${count}건 완료`);
  }
  return count;
}

// 로컬 캡처 백로그를 서버 볼륨 스풀(/api/vision/spool)로 업로드 → owner PC 무과금 CLI가 소진.
// /api/hook(인메모리 큐, OOM위험) 대신 디스크 스풀로 보내 다른 PC 백로그를 중앙에서 분석 가능케 함.
// 사이드카(.json)가 있으면 app/창제목을 실어 라우터(핵심=Sonnet) 작동, 없으면 빈값(구 백로그=Haiku).
// 트리거·상태 기반 사전 선별(분석 전, 파일명만으로 공짜) — "필요없는 것부터 안 올린다".
// 유휴/쿨다운 화면은 새 정보가 거의 없어 제외. 의도적 작업 트리거(클릭·타이핑·인쇄 등)는 유지.
// 향후 학습 루프(앱×트리거×상태별 유용도)로 이 규칙을 데이터 기반으로 정교화(v2).
// 캡처 파일명 screen-<ms>-<trigger>-<state>.png 파싱. 하이픈 든 트리거(fallback-appchange/-timer)가
// split('-')에서 'fallback'+'appchange'로 쪼개져 스풀 선별에서 전량 누락되던 버그 방지(강명훈 PC 해독 11%).
function _parseCaptureName(f) {
  const base = f.replace(/\.png$/i, '');
  const m = base.match(/^screen-(\d+)-(fallback-appchange|fallback-timer|[^-]+)-?(.*)$/);
  return m ? ['screen', m[1], m[2], m[3]] : base.split('-');
}
const _SPOOL_KEEP_TRIGGERS = new Set(['mouse_click', 'click', 'ui_click', 'click_burst', 'keyboard_flush', 'keyboard_done', 'keyboard_input', 'key_burst', 'excel_formula', 'print', 'ctrl_print', 'file_write', 'tool_end', 'fallback-appchange', 'fallback-timer', 'app_switch', 'title_change']);
function _spoolWorthUploading(trigger, stateLabel) {
  if (trigger === 'low_quality_click_burst' || trigger === 'startup') return false; // 명시적 저품질·부팅 노이즈
  if (_SPOOL_KEEP_TRIGGERS.has(trigger)) return true;                               // 의도적 작업·창전환 트리거 → 상태 무관 유지
  if (trigger === 'kakao_periodic') return stateLabel !== 'cooldown';               // privacy-gate 통과 업무방 PNG만 저장되므로 쿨다운 외 유지
  if (stateLabel === 'idle' || stateLabel === 'cooldown') return false;             // 나머지(유휴 주기 캡처)는 유휴면 제외
  return stateLabel === 'active' || stateLabel === 'focused' || stateLabel === 'burst';
}
function _postSpool(serverUrl, token, body) {
  return new Promise((resolve) => {
    try {
      const url = new URL('/api/vision/spool', serverUrl);
      const mod = url.protocol === 'https:' ? https : http;
      const payload = JSON.stringify(body);
      const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
      if (token) headers['Authorization'] = 'Bearer ' + token;
      const req = mod.request({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80), path: url.pathname, method: 'POST', headers, timeout: 30000 },
        res => { res.resume(); res.on('end', () => resolve(res.statusCode >= 200 && res.statusCode < 300)); });
      req.on('error', () => resolve(false)); req.on('timeout', () => { req.destroy(); resolve(false); });
      req.write(payload); req.end();
    } catch { resolve(false); }
  });
}
async function uploadPendingToSpool(limit = 45) { // [2026-11-20] 30→45, 90초 주기, RAM 상한 96%, 크기 5.8MB (8MB JSON 상한 내)
  // 분석 PC(owner)는 --local로 자기 캡처를 직접 처리 → 스풀 업로드 스킵(중복 방지)
  try { if (fs.existsSync(path.join(os.homedir(), '.orbit', '.no-spool-upload'))) return 0; } catch {}
  // RAM 96%+ 극심 포화 시만 스킵 (8GB 사무실 PC의 평소 90~93%에서 스풀 전면 중단되던 유실 해소)
  try {
    const ramPct = Math.round((1 - os.freemem() / os.totalmem()) * 100);
    if (ramPct >= 96) return 0;
  } catch {}
  ensureDir();
  const orbitConfig = (() => { try { let r = fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8'); if (r.charCodeAt(0) === 0xFEFF) r = r.slice(1); return JSON.parse(r); } catch { return {}; } })();
  const serverUrl = orbitConfig.serverUrl || process.env.ORBIT_SERVER_URL;
  const token = orbitConfig.token || process.env.ORBIT_TOKEN || '';
  const userId = orbitConfig.userId || process.env.ORBIT_USER_ID || '';
  if (!serverUrl || !userId) return 0; // userId 없으면 귀속 불가 → 스킵

  const marker = path.join(CAPTURE_DIR, '.spool-uploaded');
  let sentSet = new Set();
  try { sentSet = new Set(fs.readFileSync(marker, 'utf8').split(/\r?\n/).filter(Boolean)); } catch {}

  let files = [];
  // [2026-07-23] 최신순 업로드 — 최근 캡처(클릭좌표 15분버퍼 살아있음+업무 관련성↑)를 먼저 스풀로.
  // 옛 백로그는 링버퍼(500)에서 자연 만료. clickXY 융합이 실제로 붙게 하는 핵심.
  try { files = fs.readdirSync(CAPTURE_DIR).filter(f => f.startsWith('screen-') && f.endsWith('.png') && !sentSet.has(f)).sort().reverse(); }
  catch { return 0; }

  let count = 0, skipped = 0;
  for (const f of files.slice(0, limit)) {
    try {
      const parts0 = _parseCaptureName(f);
      // 트리거·상태 사전 선별 — 필요없는 화면은 올리지 않고 처리완료로 표시(재스캔 방지)
      if (!_spoolWorthUploading(parts0[2] || '', parts0[3] || '')) { sentSet.add(f); skipped++; continue; }
      const filepath = path.join(CAPTURE_DIR, f);
      const st = fs.statSync(filepath);
      if (st.size > 5_800_000) { sentSet.add(f); continue; }        // 5.8MB↑(base64 ~7.7MB) 스킵 — 서버 8MB 상한 맞춤
      const parts = parts0;
      const epoch = parseInt(parts[1]) || Date.now();
      const trigger = parts[2] || '';
      let meta = { app: '', windowTitle: '' };
      try { meta = JSON.parse(fs.readFileSync(filepath.replace(/\.png$/i, '.json'), 'utf8')); } catch {} // 사이드카(있으면)
      const base64 = fs.readFileSync(filepath).toString('base64');
      const ok = await _postSpool(serverUrl, token, {
        imageBase64: base64, app: meta.app || '', windowTitle: meta.windowTitle || '',
        excel: meta.excel || undefined, lastClick: meta.lastClick || undefined, inputSeq: meta.inputSeq,
        hostname: os.hostname(), userId, ts: new Date(epoch).toISOString(), trigger, captureId: f.replace(/\.png$/i, ''),
      });
      if (ok) { sentSet.add(f); count++; }
    } catch {}
  }
  if (count > 0 || skipped > 0) {
    try { fs.writeFileSync(marker, [...sentSet].slice(-4000).join('\n'), 'utf8'); } catch {}
    console.log(`[screen-capture] 스풀 업로드 ${count}건 · 트리거선별 스킵 ${skipped}건`);
  }
  return count;
}

/**
 * 최소 쿨타임 반환 — 카카오톡/주문 앱 활성 시 단축
 */
function _getCurrentCooltime() {
  const app = getAppProfileKey(_lastActiveApp);
  const win = sanitizeWindowTitle(_lastWindowTitle).toLowerCase();

  // 1순위: 학습 에이전트 제안값 (capture-config.json)
  const learned = _getLearnedCooltime(app, win);
  if (learned) return learned;

  // 2순위: 기본 fallback (학습 전 초기값)
  return MIN_COOLTIME; // 60초
}

/**
 * 키로거 데이터 기반 활동 레벨 업데이트
 */
function _updateActivityLevel(app, windowTitle) {
  const appLow = getAppProfileKey(app);

  // 자동화 패턴 감지 (윈도우 타이틀에서)
  const isAutomation = AUTOMATION_PATTERNS.some(p => p.test(windowTitle || ''));
  if (isAutomation) {
    _automationScore = Math.min(10, _automationScore + 2);
    if (_automationScore >= 4) {
      _currentActivity = 'automation';
      return;
    }
  } else {
    _automationScore = Math.max(0, _automationScore - 0.5);
  }

  // 1단계: 윈도우 타이틀에 업무 키워드가 있는지 (앱 무관)
  const titleHasWork = WORK_KEYWORDS.some(p => p.test(windowTitle || ''));

  if (titleHasWork) {
    // 업무 내용 감지 → 고가치 (카카오톡이든 크롬이든)
    _currentActivity = 'work_high';
  } else if (APP_BASE.high.has(appLow)) {
    // 업무 전용 앱 (Excel/코딩 등)
    _currentActivity = 'work_high';
  } else if (APP_BASE.low.has(appLow)) {
    // 비업무 앱 (계산기/음악 등)
    _currentActivity = 'idle';
  } else if (_keyActivityCount > 15) {
    // 키 입력 활발 → 뭔가 하고 있음
    _currentActivity = 'work_normal';
  } else if (_keyActivityCount > 5) {
    _currentActivity = 'work_normal';
  } else {
    _currentActivity = 'idle';
  }

  // 반복 앱 전환 감지 (같은 앱 2개를 번갈아 사용 = 복사/참조 작업)
  _recentApps.push(appLow);
  if (_recentApps.length > 10) _recentApps = _recentApps.slice(-10);
  const uniqueRecent = [...new Set(_recentApps.slice(-6))];
  if (uniqueRecent.length === 2 && _recentApps.length >= 6) {
    // 2개 앱만 번갈아 사용 → 자동화 후보
    _automationScore = Math.min(10, _automationScore + 1);
  }
}

/**
 * 캡처 실행
 */
// ── 실제 python 경로 탐색 (스토어 껍데기 배제) — PATH에 없어도 설치폴더 직접 검색 ──
let _pythonPath = null;       // 성공 경로 캐시
let _pyMissingAt = 0;         // MISSING 판정 시각 (TTL 재탐색용)
let _pyInstallTried = false;  // 자동설치 1회 가드
function _resolvePython() {
  if (_pythonPath) return _pythonPath;
  if (_pyMissingAt && (Date.now() - _pyMissingAt) < 5 * 60 * 1000) return null; // 5분 TTL
  const cands = ['python'];
  try {
    const bases = [];
    if (process.env.LOCALAPPDATA) bases.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Python'));
    if (process.env.ProgramFiles) bases.push(process.env.ProgramFiles);
    bases.push('C:\\');
    for (const b of bases) {
      try { for (const d of fs.readdirSync(b)) if (/^Python3\d*$/i.test(d)) cands.push(path.join(b, d, 'python.exe')); } catch {}
    }
    // python.org 새 설치관리자(3.14+)는 %LOCALAPPDATA%\Python\pythoncore-3.xx-64 에 깐다 — 2026-11-09 강명훈 PC
    if (process.env.LOCALAPPDATA) {
      const pm = path.join(process.env.LOCALAPPDATA, 'Python');
      try { for (const d of fs.readdirSync(pm).sort().reverse()) if (/^pythoncore-3/i.test(d)) cands.push(path.join(pm, d, 'python.exe')); } catch {}
    }
  } catch {}
  for (const c of cands) {
    try {
      const v = execSync(`"${c}" --version`, { timeout: 5000, windowsHide: true, stdio: 'pipe' }).toString();
      if (/Python 3\.\d+/.test(v)) { _pythonPath = c; _pyMissingAt = 0; return c; }
    } catch {}
  }
  _pythonPath = null; _pyMissingAt = Date.now();
  return null;
}

// ── python 없을 때 자가설치 (user-scope, 무권한, 백그라운드 1회) — 재설치 없이 검은화면 복구 ──
function _autoInstallPython() {
  if (_pyInstallTried || process.platform !== 'win32') return;
  _pyInstallTried = true;
  // 재시작 간 중복 설치 방지(lock): detached 설치가 여러 개 떠서 서로 잠그면 영영 완료 못 함.
  // 20분 이내 lock 있으면 스킵 — 한 번의 설치가 끝까지 가도록.
  try {
    const lock = path.join(os.homedir(), '.orbit', '.py-installing');
    try { const st = fs.statSync(lock); if (Date.now() - st.mtimeMs < 20 * 60 * 1000) { console.log('[screen-capture] python 설치 진행 중(lock) — 스킵'); return; } } catch {}
    try { fs.writeFileSync(lock, String(Date.now())); } catch {}
  } catch {}
  try {
    // 결과를 daemon.screendiag로 직접 보고하는 설치 스크립트를 파일로 쓰고 detached 실행.
    // (detached -Command은 출력이 안 보여 실패원인 미상 → 스크립트가 winget/다운로드 단계별 결과를 서버로 POST)
    const installPs1 = path.join(os.homedir(), '.orbit', 'orbit-py-install.ps1');
    const L = [
      "$ErrorActionPreference='Continue'",
      "$log=@()",
      "function Has-Py { try { return ((& python --version 2>&1 | Out-String) -match 'Python 3\\.\\d+') } catch { return $false } }",
      "if (-not (Has-Py)) { try { winget install -e --id Python.Python.3.11 --silent --accept-source-agreements --accept-package-agreements --scope user 2>&1 | Out-Null; $log+='winget' } catch { $log+=('winget-err:'+$_.Exception.Message) }; $env:Path=[Environment]::GetEnvironmentVariable('Path','User')+';'+[Environment]::GetEnvironmentVariable('Path','Machine') }",
      "if (-not (Has-Py)) { try { $u=\"$env:TEMP\\orbit-py.exe\"; Invoke-WebRequest 'https://www.python.org/ftp/python/3.11.9/python-3.11.9-amd64.exe' -OutFile $u -UseBasicParsing -TimeoutSec 300; $log+='dl'; Start-Process $u -ArgumentList '/quiet','InstallAllUsers=0','PrependPath=1','Include_pip=1' -Wait; $log+='pyinst' } catch { $log+=('pyorg-err:'+$_.Exception.Message) }; $env:Path=[Environment]::GetEnvironmentVariable('Path','User')+';'+[Environment]::GetEnvironmentVariable('Path','Machine') }",
      "$ok=Has-Py",
      "if ($ok) { try { python -m pip install --quiet pillow pyautogui requests 2>&1 | Out-Null; $log+='pip' } catch { $log+=('pip-err:'+$_.Exception.Message) } }",
      "try { Remove-Item \"$env:USERPROFILE\\.orbit\\.py-installing\" -Force -EA SilentlyContinue } catch {}",
      "try { $cfg=Get-Content \"$env:USERPROFILE\\.orbit-config.json\" -Raw | ConvertFrom-Json; $d=('pyinstall '+($(if($ok){'OK'}else{'FAIL'}))+' ['+($log -join ' ')+']'); $b=@{events=@(@{id=\"pyinst-$env:COMPUTERNAME-$(Get-Date -Format yyyyMMddHHmmss)\";type='daemon.screendiag';source='py-installer';sessionId='install';timestamp=(Get-Date -Format o);data=@{hostname=$env:COMPUTERNAME;status='py-install';ok=$ok;detail=$d}})} | ConvertTo-Json -Depth 6 -Compress; Invoke-RestMethod -Uri \"$($cfg.serverUrl)/api/hook\" -Method POST -ContentType 'application/json' -Headers @{'X-Device-Id'=$env:COMPUTERNAME;'Authorization'=\"Bearer $($cfg.token)\"} -Body $b -TimeoutSec 15 | Out-Null } catch {}",
    ];
    fs.writeFileSync(installPs1, L.join('\r\n'), 'utf8');
    const { spawn } = require('child_process');
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', installPs1], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    console.log('[screen-capture] python 자동설치 시작 (백그라운드 + 결과보고)');
    try { _postScreenDiag({ ok: false, working: null, detail: 'python 없음 감지 → 백그라운드 자동설치 시작 (결과 보고 예정)' }); } catch {}
  } catch (e) { console.warn('[screen-capture] python 자동설치 실패:', e && e.message); }
}

// ── [2026-10-14 exeFullRes] nenova.exe 창 원본 해상도 캡처 (capture-config.exeFullRes=true 인 PC만, 기본 off) ──
// 썸네일(900px)은 DevExpress 그리드의 작은 한글 라벨을 OCR 못 함(라벨 6%) → 창 영역만 원본 크기로 잘라 JPEG 품질을 낮춰 300KB 이하로.
// python 한 번(ctypes GetForegroundWindow/GetWindowRect, COM 없음, windowsHide)으로 크롭+저장, 비동기라 캡처 루프를 막지 않음.
const EXE_FULLRES_MAX_BYTES = 300 * 1024;
let _exeFullResLastAt = 0, _exeFullResStats = { sent: 0, fail: 0, lastBytes: 0, lastSize: '' };
function _isNenovaExeWindow(app, title) {
  if (getAppProfileKey(app) === 'nenova') return true;
  return /nenova/i.test(String(app || '')) && /화훼|출고|관리/.test(String(title || ''));
}
function _maybeExeFullRes(pngPath, now, trigger) {
  if (process.platform !== 'win32') return;
  _loadCaptureConfig();
  if (!_captureConfig?.exeFullRes) return;
  if (!_isNenovaExeWindow(_lastActiveApp, _lastWindowTitle)) return;
  if (now - _exeFullResLastAt < 30000) return; // 30초 1장 상한(서버 디스크·메모리 보호)
  const _py = _resolvePython();
  if (!_py) return;
  _exeFullResLastAt = now;
  const jpgPath = pngPath.replace(/\.png$/i, '.exe.jpg');
  const script = [
    'import ctypes,io,json,sys',
    'from PIL import ImageGrab',
    'u=ctypes.windll.user32',
    'try: ctypes.windll.shcore.SetProcessDpiAwareness(2)',
    'except Exception: u.SetProcessDPIAware()',
    'h=u.GetForegroundWindow(); r=(ctypes.c_long*4)(); u.GetWindowRect(h,ctypes.byref(r))',
    'b=[max(0,r[0]),max(0,r[1]),r[2],r[3]]',
    'im=ImageGrab.grab(bbox=b if b[2]-b[0]>200 and b[3]-b[1]>150 else None).convert("RGB")',
    'q=85',
    'while True:',
    ' buf=io.BytesIO(); im.save(buf,"JPEG",quality=q,optimize=True)',
    ` if buf.tell()<=${EXE_FULLRES_MAX_BYTES} or q<=40: break`,
    ' q-=10',
    'open(sys.argv[1],"wb").write(buf.getvalue())',
    'print(json.dumps({"w":im.width,"h":im.height,"q":q,"bytes":buf.tell(),"rect":b}))',
  ].join('\n');
  const ctx = { app: _lastActiveApp, windowTitle: _lastWindowTitle };
  const { execFile } = require('child_process');
  execFile(_py, ['-c', script, jpgPath], { timeout: 15000, windowsHide: true }, (err, stdout) => {
    if (err || !fs.existsSync(jpgPath)) { _exeFullResStats.fail++; return; }
    let info = {};
    try { info = JSON.parse(String(stdout).trim().split(/\r?\n/).pop()); } catch {}
    const orbitConfig = (() => { try { let r = fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8'); if (r.charCodeAt(0) === 0xFEFF) r = r.slice(1); return JSON.parse(r); } catch { return {}; } })();
    const serverUrl = orbitConfig.serverUrl || process.env.ORBIT_SERVER_URL;
    const userId = orbitConfig.userId || process.env.ORBIT_USER_ID || '';
    if (!serverUrl || !userId) { try { fs.unlinkSync(jpgPath); } catch {} return; }
    const mc = _resolveCaptureContext(ctx.app, ctx.windowTitle);
    let lastClick;
    if (_lastClick && now - _lastClick.t <= 30000) lastClick = { x: _lastClick.x, y: _lastClick.y, agoMs: now - _lastClick.t };
    _postSpool(serverUrl, orbitConfig.token || process.env.ORBIT_TOKEN || '', {
      imageBase64: fs.readFileSync(jpgPath).toString('base64'), fullRes: true, imageType: 'jpeg',
      width: info.w, height: info.h, jpegQuality: info.q, windowRect: info.rect, lastClick,
      app: mc.app || '', windowTitle: mc.title || '', hostname: os.hostname(), userId,
      ts: new Date(now).toISOString(), trigger, captureId: path.basename(jpgPath, '.jpg'),
    }).then(ok => {
      if (ok) { _exeFullResStats.sent++; _exeFullResStats.lastBytes = info.bytes || 0; _exeFullResStats.lastSize = `${info.w}x${info.h}`; }
      else _exeFullResStats.fail++;
      try { fs.unlinkSync(jpgPath); } catch {} // 로컬엔 원본 PNG가 이미 있음 → JPG는 남기지 않음
    });
  });
}

function capture(trigger = 'manual') {
  // 은행 보안프로그램 일시정지 중이면 캡처 스킵
  if (_paused) return null;

  // ── 인텔리전스: 상태 머신 업데이트 + 스마트 판단 ──
  _updateActivityState();

  if (!_shouldCapture(trigger, _lastActiveApp)) return null;

  // [2026-09-29] 송신 전 개인정보 게이트 — 개인방/개인웹/개인용무 중이면 PNG 저장·스풀·업로드 없이 메타(앱·종류·시각)만
  let _pv = null;
  try { _pv = require('./privacy-gate').classify({ app: _lastActiveApp, windowTitle: _lastWindowTitle }); } catch {}
  if (_pv && !_pv.allow) {
    try { _fbStats.lastPrivacy = _pv.kind + '@' + trigger; } catch {}
    if (_pv.kind === 'personal_web') { _lastCaptureTime = Date.now(); return null; } // 개인 웹: 이벤트 없음
    try { require('./privacy-gate').record('screen', _pv); } catch {}
    // B안(동의자만): 메신저 화면은 파일 없이 메모리 OCR → 업무 항목만 전송(local-work-extractor)
    if (_pv.kind === 'messenger_local') { try { require('./local-work-extractor').ocrForeground(_pv, _lastActiveApp); } catch {} }
    _sendCaptureMetadata('(privacy-blocked)', trigger, {
      app: _pv.kind === 'paused' ? '' : _lastActiveApp,
      windowTitle: require('./privacy-gate').maskedTitle(_pv.kind),
      privacyKind: _pv.kind, privacyReason: _pv.reason,
      activityLevel: _activityState?.label || '', capturePolicy: _getTriggerPolicy(trigger),
    });
    _lastCaptureTime = Date.now(); // 쿨타임 갱신(차단 화면 연속 재시도 방지)
    return null;
  }

  // noLocalSave 앱(카카오톡 등): PNG 저장 없이 메타데이터만 서버 전송 (개인 대화 내용 로컬 저장 방지)
  const _appKey = getAppProfileKey(_lastActiveApp);
  // [2026-09-29] 단, 개인정보 정책의 '회사 업무 카톡방'(privacy-policy workRooms)으로 판정된 창은 사진을 남겨 해독한다(사장님 결정: 업무방 내용 수집).
  if (APP_PROFILES[_appKey]?.noLocalSave && !(_pv && _pv.allow && _pv.kind === 'messenger_work')) {
    _sendCaptureMetadata('(no-save)', trigger, {
      app: _lastActiveApp, windowTitle: _lastWindowTitle,
      activityLevel: _activityState?.label || '', automationScore: _automationScore,
      cooltime: _effectiveCooltime(_lastActiveApp, trigger), capturePolicy: _getTriggerPolicy(trigger),
    });
    _scCaptureCount++;
    _scLastCaptureAt = Date.now();
    _lastCaptureTime = Date.now(); // PNG를 안 써도 쿨타임은 갱신. 미갱신 시 카톡 skip(5분)이 무효화됨
    return null;
  }

  ensureDir();
  const now = Date.now();
  const stateLabel = _activityState.label || 'unknown';
  const filename = `screen-${now}-${trigger}-${stateLabel}.png`;
  const filepath = path.join(CAPTURE_DIR, filename);

  try {
    if (process.platform === 'darwin') {
      execSync(`screencapture -x -t png "${filepath}"`, { timeout: 5000 });
    } else if (process.platform === 'linux') {
      try { execSync(`scrot "${filepath}"`, { timeout: 5000 }); }
      catch { execSync(`gnome-screenshot -f "${filepath}"`, { timeout: 5000 }); }
    } else if (process.platform === 'win32') {
      // [2026-09-18] 검은 cmd 창 깜빡임 제거: 캡처마다 execSync(문자열)은 cmd.exe /c 를 한 번 더 띄워
      // conhost 창이 순간 깜빡인다(직원 PC 최다 불만). 인자 배열 형태(execFileSync)로 바꿔 cmd.exe 경유를
      // 없앤다 — 파이썬/파워셸을 직접 실행하므로 windowsHide 로 창이 실제로 안 뜬다. 캡처 동작은 동일.
      const escaped = filepath.replace(/\\/g, '\\\\');
      const FILE_OPTS = { timeout: 8000, windowsHide: true, stdio: 'pipe' };
      let captured = false;

      const _py = _resolvePython();  // 스토어 껍데기 배제한 실제 python (PATH 밖이어도 탐색)

      // 1순위: PIL ImageGrab.grab() — 검은화면 없음 (2026-04-강명훈 PC 확인)
      if (!captured && _py) {
        try {
          execFileSync(_py, ['-c', `from PIL import ImageGrab; ImageGrab.grab().save('${escaped}')`], FILE_OPTS);
          if (fs.existsSync(filepath)) captured = true;
        } catch {}
      }

      // 2순위: pyautogui.screenshot() 폴백
      if (!captured && _py) {
        try {
          execFileSync(_py, ['-c', `import pyautogui; pyautogui.screenshot('${escaped}')`], FILE_OPTS);
          if (fs.existsSync(filepath)) captured = true;
        } catch {}
      }

      // python이 아예 없으면(검은화면 원인) 백그라운드 자가설치 트리거 — 재설치 불필요
      if (!_py) _autoInstallPython();

      // 3순위: PowerShell CopyFromScreen 최후수단 (검은화면 가능)
      if (!captured) {
        execFileSync('powershell.exe', [
          '-NoProfile', '-WindowStyle', 'Hidden', '-NonInteractive', '-Command',
          `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::PrimaryScreen | ForEach-Object { $bmp = New-Object System.Drawing.Bitmap($_.Bounds.Width, $_.Bounds.Height); $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($_.Bounds.Location, [System.Drawing.Point]::Empty, $_.Bounds.Size); $bmp.Save('${escaped}') }`,
        ], { timeout: 10000, windowsHide: true, stdio: 'pipe' });
      }
    } else { return null; }

    if (!fs.existsSync(filepath)) {
      _scErrorCount++;
      _scLastErrorAt = Date.now();
      _scLastErrorMsg = 'capture command returned no file';
      return null;
    }
    const prevCapturePath = _lastCapturePath;
    _lastCapturePath = filepath;
    _lastCaptureTime = now;
    _scCaptureCount++;
    _scLastCaptureAt = now;

    // idle 연속 카운트
    if (_activityState === ACTIVITY_STATES.IDLE) _consecutiveIdleCaptures++;
    else _consecutiveIdleCaptures = 0;

    console.log(`[screen-capture] ${trigger}/${stateLabel}: ${filename}`);

    // ── 사이드카 메타 저장(app/창제목) — 스풀 업로더/로컬워커가 라우터(핵심=Sonnet)에 사용 ──
    // PNG 파일명엔 app/창제목이 없어 백로그 분석이 메타를 잃는다. 캡처 시점 컨텍스트를 옆에 남긴다.
    try {
      const _mc = _resolveCaptureContext(_lastActiveApp, _lastWindowTitle);
      const _side = { app: _mc.app || '', windowTitle: _mc.title || '', trigger, inputSeq: _inputSeq() }; // inputSeq = 이 화면 직전의 마지막 입력 번호
      // [2026-10-05 어디에넣음] 캡처 직전 클릭 좌표(30초 내) + 엑셀이면 시트·셀주소·수식줄값(UIA, 실패 시 생략)
      if (_lastClick && now - _lastClick.t <= 30000) _side.lastClick = { x: _lastClick.x, y: _lastClick.y, agoMs: now - _lastClick.t };
      let _xc = null;
      try {
        _xc = require('./excel-cell-context');
        if (_xc.isExcel(_mc.app, _mc.title)) {
          const _warmExcel = _xc.getSnapshot(_mc.title, now);
          if (_warmExcel) _side.excel = _warmExcel;
        }
      } catch {}
      const _sidePath = filepath.replace(/\.png$/i, '.json');
      fs.writeFileSync(_sidePath, JSON.stringify(_side));
      try {
        if (_xc && _xc.isExcel(_mc.app, _mc.title)) {
          _xc.probe(_mc.title, (ex) => { if (ex) { try { fs.writeFileSync(_sidePath, JSON.stringify({ ..._side, excel: ex })); } catch {} } });
        }
      } catch {}
    } catch {}

    // [2026-10-14 exeFullRes] nenova.exe 활성 창이면 창 영역 원본 해상도 JPEG(≤300KB)를 별도 업로드 — OmniParser 칸 라벨용
    try { _maybeExeFullRes(filepath, now, trigger); } catch {}

    // ── 인텔리전스: 이미지 전송 여부 판단 ──
    if (!global._captureCounter) global._captureCounter = 0;
    global._captureCounter++;

    const context = {
      app: _lastActiveApp,
      windowTitle: _lastWindowTitle,
      activityLevel: stateLabel,
      automationScore: _automationScore,
      previousCapture: prevCapturePath || '',
      cooltime: _effectiveCooltime(_lastActiveApp, trigger),
      capturePolicy: _getTriggerPolicy(trigger),
      inputSeq: _inputSeq(),
    };

    if (_shouldSendImage(trigger, _lastActiveApp)) {
      _uploadCaptureToServer(filepath, trigger, context).then(ok => { if (ok) _markRemoteUploaded(filename); }).catch(() => {});
    } else {
      _sendCaptureMetadata(filepath, trigger, context);
      _markRemoteUploaded(filename);
    }

    pruneOldCaptures();

    return filepath;
  } catch (e) {
    _scErrorCount++;
    _scLastErrorAt = Date.now();
    _scLastErrorMsg = e.message;
    console.warn('[screen-capture] 실패:', e.message);
    return null;
  }
}

// heartbeat 진단용 — 모듈 상태 보고
function getStatus() {
  const now = Date.now();
  const sinceLast = _scLastCaptureAt ? Math.round((now - _scLastCaptureAt) / 1000) : null;
  let state = 'ok';
  if (!_running)                           state = 'dead';
  else if (_paused)                        state = 'paused';
  else if (_scErrorCount >= 5)             state = 'degraded';
  // recency 기반 degrade 제거 — 캡처는 전적으로 활동(앱 전환/키 입력 등) 트리거
  return {
    running:      _running,
    paused:       _paused,
    state,
    captureCount: _scCaptureCount,
    fallback:     (() => { try { return getFallbackStatus(); } catch { return null; } })(), // 훅 차단 폴백 진단
    exeFullRes:   _captureConfig?.exeFullRes ? _exeFullResStats : undefined, // [2026-10-14] exe 원본 캡처 진단
    lastCaptureAt:  _scLastCaptureAt ? new Date(_scLastCaptureAt).toISOString() : null,
    secondsSinceCapture: sinceLast,
    errorCount:   _scErrorCount,
    lastErrorAt:  _scLastErrorAt ? new Date(_scLastErrorAt).toISOString() : null,
    lastErrorMsg: _scLastErrorMsg || null,
    activityState: _activityState,
  };
}

// ── 변화 감지 트리거 (고정 간격 없음 — 변화가 있을 때만 캡처) ──

// 트리거 1: 앱 전환 → 즉시 캡처
function onAppChange(appName) {
  if (!_running) return;
  const cleanApp = normalizeAppName(appName, '');
  if (cleanApp && cleanApp !== _lastActiveApp) {
    const prevApp = _lastActiveApp;
    _lastActiveApp = cleanApp;
    _keyActivityCount = 0;
    _sameAppStartTime = Date.now(); // FOCUSED 상태 리셋
    _lastInputTime = Date.now();
    _updateActivityLevel(cleanApp, _lastWindowTitle);
    capture('app_switch');
  }
}

// [2026-12-26] 진짜 맨 앞 창이 바뀜. 제목을 먼저 맞춰 개인정보 게이트가 새 창 기준으로 판정하게 한다.
// 같은 앱에서 제목만 바뀐 것은 상태만 맞추고 찍지 않는다(캡처 수를 늘리지 않음 — 찍는 조건은 예전 그대로).
function onForeground(appName, title) {
  if (!_running) return;
  _lastWindowTitle = sanitizeWindowTitle(title);
  onAppChange(appName);
}

// 트리거 2: 윈도우 타이틀 변경 → 캡처 (같은 앱 내에서 탭/문서 전환)
let _lastCapturedTitle = '';
function onWindowTitleChange(title) {
  if (!_running) return;
  _lastWindowTitle = sanitizeWindowTitle(title);
  _updateActivityLevel(_lastActiveApp, _lastWindowTitle);
  // 타이틀이 실질적으로 변경됐을 때만 (숫자/시간 변경 무시)
  const normalized = (_lastWindowTitle || '').replace(/[\d:/.]+/g, '').trim();
  const lastNorm = _lastCapturedTitle.replace(/[\d:/.]+/g, '').trim();
  if (normalized !== lastNorm && normalized.length > 3) {
    _lastCapturedTitle = _lastWindowTitle;
    capture('title_change');
  }
}

// 트리거 3: 키보드 idle → 결과물 화면 캡처
// 키 입력 멈춘 직후 = 뭔가 입력 완료 = 그 화면이 중요한 순간
function onKeyActivity() {
  if (!_running) return;
  _noteHookTrigger();
  _keyActivityCount++;
  _lastKeyTime = Date.now();
  _lastInputTime = Date.now();
  _inputCountWindow++;
  if (_idleTimer) clearTimeout(_idleTimer);
  // 4초 idle → 입력 완료 화면 캡처 (기존 15초에서 단축)
  _idleTimer = setTimeout(() => {
    capture('keyboard_done');
  }, 4000);
}

// 트리거 3-B: 키보드 chunk flush → keyboard.chunk 이벤트 전송 완료 = 입력 사이클 종료
// keyboard-watcher.js의 _flush() 에서 호출됨
let _flushCaptureTimer = null;
function onKeyboardFlush() {
  if (!_running) return;
  // 주의: 원격 배치 flush는 입력 없어도 주기적으로 불림 → 훅 생존 신호로 쓰지 않음(_noteHookTrigger 제외)
  if (_idleTimer) { clearTimeout(_idleTimer); _idleTimer = null; }
  if (_flushCaptureTimer) clearTimeout(_flushCaptureTimer);
  // 3초 후 캡처 (입력 결과가 화면에 렌더링될 시간 확보)
  _flushCaptureTimer = setTimeout(() => {
    capture('keyboard_flush');
    _flushCaptureTimer = null;
  }, 3000);
}

// 트리거 4: 키보드 폭주 → 작업 중 캡처 (임계값 대폭 낮춤)
let _burstTimer = null;
function onKeyBurst() {
  if (!_running) return;
  _noteHookTrigger();
  if (_keyActivityCount > 15 && !_burstTimer) { // 기존 50 → 15
    _burstTimer = setTimeout(() => {
      capture('key_burst');
      _burstTimer = null;
    }, 3000); // 기존 5s → 3s
  }
}

// 트리거 5-A: 마우스 클릭 단일 → 2초 후 캡처 (버튼/메뉴 클릭 결과)
// 핵심: 클릭 1번만으로 트리거 (기존엔 20번 필요)
let _clickSingleTimer = null;
let _lastClick = null; // [2026-10-05] 최근 클릭 좌표 1건 — 사이드카에 실어 '어디를 눌렀나' 보존
function onMouseClick(pos) {
  try { if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) _lastClick = { x: Math.round(pos.x), y: Math.round(pos.y), t: Date.now() }; } catch {}
  if (!_running) return;
  _noteHookTrigger();
  _lastInputTime = Date.now();
  _inputCountWindow++;
  if (_clickSingleTimer) clearTimeout(_clickSingleTimer);
  // 2초 후 캡처 — UI 반응 대기 (다이얼로그, 화면전환 등)
  _clickSingleTimer = setTimeout(() => {
    capture('mouse_click');
    _clickSingleTimer = null;
  }, 2000);
}

// 트리거 5-B: 마우스 폭주 (연속 클릭) → UI 조작 중 즉시
let _clickBurstCount = 0;
let _clickBurstTimer = null;
function onMouseBurst() {
  if (!_running) return;
  _noteHookTrigger();
  _clickBurstCount++;
  _lastInputTime = Date.now();
  _inputCountWindow++;
  if (_clickBurstCount > 8 && !_clickBurstTimer) {
    _clickBurstTimer = setTimeout(() => {
      capture('click_burst');
      _clickBurstCount = 0;
      _clickBurstTimer = null;
    }, 2500);
  }
}

// 트리거 6: 도구/파일 이벤트 → 즉시
// 캡처 메타데이터만 서버 전송 (이미지 없이 — OOM 방지)
function _sendCaptureMetadata(filepath, trigger, context) {
  try {
    const orbitConfig = (() => {
      try { let r = fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8'); if(r.charCodeAt(0)===0xFEFF) r=r.slice(1); return JSON.parse(r); } catch { return {}; }
    })();
    const serverUrl = orbitConfig.serverUrl || process.env.ORBIT_SERVER_URL;
    const token = orbitConfig.token || process.env.ORBIT_TOKEN || '';
    if (!serverUrl) return;

    const resolvedCtx = _resolveCaptureContext(context.app, context.windowTitle);
    const payload = JSON.stringify({
      events: [{
        id: 'capture-' + Date.now(),
        type: 'screen.capture',
        source: 'screen-capture',
        sessionId: 'daemon-' + os.hostname(),
        timestamp: new Date().toISOString(),
        data: {
          trigger,
          triggerReason: _getTriggerDescription(trigger),
          app: resolvedCtx.app,
          windowTitle: resolvedCtx.title,
          activityLevel: context.activityLevel || '',
          automationScore: context.automationScore || 0,
          cooltime: context.cooltime || _effectiveCooltime(context.app, trigger),
          capturePolicy: context.capturePolicy || _getTriggerPolicy(trigger),
          screenResolution: _detectScreenResolution(),
          filename: path.basename(filepath),
          hostname: os.hostname(),
          inputSeq: context.inputSeq,
          // imageBase64 제외 — 서버 OOM 방지, 로컬에만 보관
        },
      }],
    });

    const url = new URL('/api/hook', serverUrl);
    const mod = url.protocol === 'https:' ? https : http;
    const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const req = mod.request({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname, method: 'POST', headers, timeout: 10000 }, r => r.resume());
    req.on('error', () => {});
    req.write(payload);
    req.end();
  } catch {}
}

/**
 * 트리거 유형을 사람이 읽을 수 있는 설명으로 변환
 */
function _getTriggerDescription(trigger) {
  const descriptions = {
    startup:         '데몬 시작 시 초기 캡처',
    app_switch:      '앱 전환 감지',
    title_change:    '윈도우 타이틀 변경 (탭/문서 전환)',
    keyboard_flush:  '★ 입력 완료 — keyboard.chunk 서버 전송 직후',
    keyboard_done:   '★ 입력 완료 — 4초 키보드 idle 감지',
    mouse_click:     '★ 마우스 클릭 후 UI 반응 화면',
    idle_result:     '키 입력 후 idle 감지',
    key_burst:       '키보드 연속 입력 중',
    click_burst:     '마우스 연속 클릭 중',
    tool_end:        '도구/명령 완료',
    file_write:      '파일 저장 감지',
    manual:          '수동 캡처',
    'fallback-appchange': '입력훅 차단 PC — 창/앱 전환(폴링)',
    'fallback-timer':     '입력훅 차단 PC — 활성 중 주기 캡처',
  };
  return descriptions[trigger] || trigger;
}

function onToolEnd() { if (_running) capture('tool_end'); }
function onFileWrite() { if (_running) capture('file_write'); }

// Ctrl+P 인쇄 감지 → 즉시 캡처 (발주서/청구서 출력 순간)
let _lastPrintCapture = 0;
function onPrint() {
  if (!_running) return;
  const now = Date.now();
  if (now - _lastPrintCapture < 10000) return; // 10초 cooltime
  _lastPrintCapture = now;
  capture('ctrl_print');
}

// Ctrl+Enter Excel 수식 확정 → 즉시 캡처 (수식 결과 화면)
let _lastFormulaCapture = 0;
function onExcelFormula() {
  if (!_running) return;
  const now = Date.now();
  if (now - _lastFormulaCapture < 15000) return; // 15초 cooltime
  _lastFormulaCapture = now;
  capture('excel_formula');
}

// startup 캡처 중복 방지 — 5분 내 재시작 시 startup 캡처 skip (노이즈 감소)
const _STARTUP_FLAG_PATH = require('path').join(require('os').tmpdir(), '.orbit_startup_ts');
const _SELFTEST_FLAG_PATH = require('path').join(require('os').tmpdir(), '.orbit_selftest_ts');
function _shouldCaptureStartup() {
  try {
    const prev = Number(require('fs').readFileSync(_STARTUP_FLAG_PATH, 'utf8'));
    if (Date.now() - prev < 5 * 60 * 1000) return false; // 5분 내 재시작 = skip
  } catch {}
  try { require('fs').writeFileSync(_STARTUP_FLAG_PATH, String(Date.now()), 'utf8'); } catch {}
  return true;
}
function _shouldRunSelfTest() {
  try {
    const prev = Number(require('fs').readFileSync(_SELFTEST_FLAG_PATH, 'utf8'));
    if (Date.now() - prev < 30 * 60 * 1000) return false; // healer 재시작마다 3중 캡처 금지
  } catch {}
  try { require('fs').writeFileSync(_SELFTEST_FLAG_PATH, String(Date.now()), 'utf8'); } catch {}
  return true;
}

// ── screen.diag 직접 전송 (/api/hook — guardian 명령채널 우회, 신뢰성 100%) ──
function _postScreenDiag(data) {
  try {
    let cfg = {};
    try { let r = fs.readFileSync(path.join(os.homedir(), '.orbit-config.json'), 'utf8'); if (r.charCodeAt(0) === 0xFEFF) r = r.slice(1); cfg = JSON.parse(r); } catch {}
    const serverUrl = cfg.serverUrl || process.env.ORBIT_SERVER_URL;
    const token = cfg.token || process.env.ORBIT_TOKEN || '';
    if (!serverUrl) return;
    const payload = JSON.stringify({ events: [{ id: 'scdiag-' + Date.now(), type: 'daemon.screendiag', source: 'screen-capture', sessionId: 'daemon-' + os.hostname(), timestamp: new Date().toISOString(), data: { hostname: os.hostname(), status: 'screen-selftest', ...data } }] });
    const url = new URL('/api/hook', serverUrl);
    const mod = url.protocol === 'https:' ? https : http;
    const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), 'X-Device-Id': os.hostname() };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const req = mod.request({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80), path: url.pathname, method: 'POST', headers, timeout: 15000 }, res => res.resume());
    req.on('error', () => {}); req.on('timeout', () => req.destroy());
    req.write(payload); req.end();
  } catch {}
}

// ── 시작 시 캡처 자가테스트: 3방법(PIL/pyautogui/PS)을 실제로 돌려보고 결과 보고 ──
// dedup/트리거/idle 무관하게 항상 1회 — 화면캡처가 진짜 되는지 신뢰성 있게 판정.
function _runStartupSelfTest() {
  if (process.platform !== 'win32') return;
  setTimeout(() => {
    try {
      const tmp = path.join(os.tmpdir(), 'orbit-captest-' + Date.now() + '.png');
      const esc = tmp.replace(/\\/g, '\\\\');
      const _py = _resolvePython();
      const _pyCmd = _py ? `"${_py}"` : 'python';
      const methods = [
        ['pil',        `${_pyCmd} -c "from PIL import ImageGrab; ImageGrab.grab().save('${esc}')"`],
        ['pyautogui',  `${_pyCmd} -c "import pyautogui; pyautogui.screenshot('${esc}')"`],
        ['powershell', `powershell.exe -NoProfile -WindowStyle Hidden -NonInteractive -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::PrimaryScreen | ForEach-Object { $bmp = New-Object System.Drawing.Bitmap($_.Bounds.Width, $_.Bounds.Height); $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($_.Bounds.Location, [System.Drawing.Point]::Empty, $_.Bounds.Size); $bmp.Save('${esc}') }"`],
      ];
      const results = []; let working = null;
      for (const [name, cmd] of methods) {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        let ok = false, bytes = 0, err = ''; const t0 = Date.now();
        try {
          execSync(cmd, { timeout: 12000, windowsHide: true, stdio: 'pipe' });
          if (fs.existsSync(tmp)) { bytes = fs.statSync(tmp).size; ok = bytes > 2048; }
        } catch (e) { err = String((e && (e.stderr || e.message)) || '').slice(0, 100); }
        results.push({ method: name, ok, bytes, ms: Date.now() - t0, err });
        if (ok && !working) working = name;
      }
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
      const detail = working
        ? ('capture OK via ' + working + ' [' + results.map(r => r.method + ':' + (r.ok ? r.bytes + 'b' : 'X')).join(' ') + ']')
        : ('capture ALL FAILED [' + results.map(r => r.method + ':' + (r.err || 'no-file')).join(' | ') + ']').slice(0, 190);
      _postScreenDiag({ ok: !!working, working, detail, methods: results });
      console.log('[screen-capture] selftest: ' + detail);
      // python 없음 = 검은화면 근본원인 → 재설치 없이 백그라운드 자가설치
      if (!_py) _autoInstallPython();
    } catch (e) { try { _postScreenDiag({ ok: false, error: String(e && e.message || '').slice(0, 100) }); } catch {} }
  }, 9000);
}

// ══════════════════════════════════════════════════════════════════════════════
// [2026-10-05] 훅 차단 PC 폴백 캡처 (은행보안 등으로 키보드/마우스 후킹이 막힌 PC)
//  - 입력훅 트리거(keyboard_*/mouse_click/burst)가 FALLBACK.starveMs 동안 0건이거나
//    bank-safe-collector(훅 결과 비어있음 감지)가 돌고 있을 때만 동작 → 정상 PC 동작 불변
//  - 신규 프로세스 없음: keyboard-watcher의 30초 창 폴링 캐시(setForegroundProvider)를 재사용
//  - 앱/창제목 변경 → 'fallback-appchange', 활성 중 주기 → 'fallback-timer'(75초)
//  - 은행 창은 메타도 없이 스킵. 개인정보 게이트·쿨타임·이미지선별은 capture() 그대로 적용
//  - 활성 판정: GetLastInputInfo(훅 아님, win-shell 상주 PS 재사용). 실패 시 창 변경 시각으로 대체
// ══════════════════════════════════════════════════════════════════════════════
const FALLBACK = { tickMs: 30000, starveMs: 10 * 60 * 1000, timerMs: 75000, activeMs: 3 * 60 * 1000 };
const BANKING_WINDOW_RE = /은행|뱅킹|bank|공동인증|공인인증|인증서|\botp\b|nprotect|ahnlab|touchen|veraport|inisafe|ipinside|delfino|anysign|magicline|kbstar|wooribank|shinhan|hanabank|kebhana|nonghyup|nhbank|\bibk\b/i;
let _fbTimer = null;
let _fgProvider = null;           // () => ({ app, title })
let _lastHookTriggerAt = Date.now();
let _fbLastFgKey = '';
let _fbLastFgChangeAt = 0;
let _fbLastTimerAt = 0;
let _fbIdleMs = null;             // GetLastInputInfo 결과 (null=미측정/실패)
let _fbIdleDisabled = false;
let _fbIdleInvalid = null;        // [2026-12-10] 유휴값 무효 판정 기록 { reason, rawIdleMs, uptimeMs, at } (null=정상/미측정)
let _fbStats = { appchange: 0, timer: 0, bankSkip: 0, active: false };
let _fbCaptureFn = (t) => capture(t); // 테스트에서 교체 가능

let _inputSeqProvider = null;     // () => 마지막 입력 번호 (keyboard-watcher 주입)
function setInputSeqProvider(fn) { _inputSeqProvider = typeof fn === 'function' ? fn : null; }
function _inputSeq() { try { return (_inputSeqProvider && _inputSeqProvider()) || undefined; } catch { return undefined; } }
function setForegroundProvider(fn) { _fgProvider = typeof fn === 'function' ? fn : null; }
function _noteHookTrigger() { _lastHookTriggerAt = Date.now(); }

function _bankSafeRunning() {
  try {
    const m = require.cache[require.resolve('./bank-safe-collector')]; // 이미 로드된 경우만 조회 (새로 로드 안 함)
    return !!(m && m.exports && typeof m.exports.isRunning === 'function' && m.exports.isRunning());
  } catch { return false; }
}

function _isHookStarved(now) {
  return (now - _lastHookTriggerAt) >= FALLBACK.starveMs || _bankSafeRunning();
}

function _isBankingWindow(app, title) {
  return BANKING_WINDOW_RE.test(String(app || '')) || BANKING_WINDOW_RE.test(String(title || ''));
}

// 포그라운드 창(실제 GetForegroundWindow) + 마지막 입력 경과(GetLastInputInfo) — 훅 아님, 상주 PS 1회 호출/틱
const PS_FG_IDLE = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; if (-not ('OrbitFgFb' -as [type])) { Add-Type -TypeDefinition 'using System;using System.Text;using System.Runtime.InteropServices;public static class OrbitFgFb{[StructLayout(LayoutKind.Sequential)]public struct L{public uint s;public uint t;}[DllImport(\"user32.dll\")]static extern bool GetLastInputInfo(ref L l);[DllImport(\"user32.dll\")]public static extern IntPtr GetForegroundWindow();[DllImport(\"user32.dll\",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr h,StringBuilder s,int n);[DllImport(\"user32.dll\")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);public static uint Idle(){var l=new L();l.s=(uint)Marshal.SizeOf(l);GetLastInputInfo(ref l);return (uint)Environment.TickCount-l.t;}public static string Title(IntPtr h){var b=new StringBuilder(512);GetWindowText(h,b,512);return b.ToString();}}' }; $h=[OrbitFgFb]::GetForegroundWindow(); [uint32]$fp=0; [void][OrbitFgFb]::GetWindowThreadProcessId($h,[ref]$fp); $fn=''; try { $fn=(Get-Process -Id $fp -ErrorAction Stop).ProcessName } catch {}; ([string][OrbitFgFb]::Idle()) + [char]9 + $fn + [char]9 + ([OrbitFgFb]::Title($h) -replace '[\\t\\r\\n]',' ')";
let _fbFg = null;                 // { app, title, at } — 실제 포그라운드 (없으면 provider 캐시 사용)
function _parseFgIdle(out) {
  const parts = String(out || '').trim().split('\t');
  const n = parseInt(parts[0], 10);
  return { idleMs: Number.isFinite(n) && n >= 0 ? n : null, app: (parts[1] || '').trim(), title: (parts[2] || '').trim() };
}
function _refreshIdleMs() {
  if (process.platform !== 'win32' || _fbIdleDisabled) return;
  let ws = null;
  try { ws = require('./win-shell'); } catch { _fbIdleDisabled = true; return; }
  if (!ws || !ws.isAvailable || !ws.isAvailable()) return;
  Promise.resolve(ws.exec(PS_FG_IDLE, 15000)).then(out => {
    const r = _parseFgIdle(out);
    _applyIdleSample(r.idleMs, os.uptime() * 1000);
    _fbFg = r.app ? { app: r.app, title: r.title, at: Date.now() } : null;
  }).catch(() => { _fbIdleMs = null; });
}

// [2026-12-10] 유휴값 무효 판정 — 세션 0(SYSTEM) 에서는 GetLastInputInfo 가 입력을 못 봐서
//   유휴 = 부팅 후 경과(강명훈 PC 약 28일)가 나오고, 그 값 때문에 늘 'user-idle' 로 캡처를 건너뛰었다.
//   부팅 경과와 거의 같거나 24시간을 넘는 값은 버리고(null), 그 동안은 유휴로 건너뛰지 않는다. 상태에 남긴다.
function _applyIdleSample(idleMs, uptimeMs) {
  if (idleMs == null) { _fbIdleMs = null; _fbIdleInvalid = null; return; }
  let verdict = { valid: true, reason: null };
  try { verdict = require('./session-guard').judgeIdleValue(idleMs, uptimeMs); } catch {}
  if (verdict.valid) { _fbIdleMs = idleMs; _fbIdleInvalid = null; return; }
  _fbIdleMs = null;
  _fbIdleInvalid = { reason: verdict.reason, rawIdleMs: idleMs, uptimeMs: Math.round(uptimeMs), at: new Date().toISOString() };
  _fbStats.idleInvalidCount = (_fbStats.idleInvalidCount || 0) + 1;
}

function _fallbackTick(nowArg) {
  const now = nowArg || Date.now();
  if (!_running || _paused) return null;
  if (!_fgProvider) _fgProvider = () => null; // provider 미주입이어도 실제 포그라운드(PS)로 동작
  if (!_isHookStarved(now)) { _fbStats.active = false; return null; }
  _fbStats.active = true;
  _refreshIdleMs(); // 비동기 — 다음 틱에 반영
  let fg = null;
  if (_fbFg && (now - _fbFg.at) < 2 * FALLBACK.tickMs) fg = _fbFg; // 실제 포그라운드 우선
  else { try { fg = _fgProvider(); } catch { fg = null; } }
  const app = normalizeAppName((fg && fg.app) || '', '');
  const title = sanitizeWindowTitle((fg && fg.title) || '');
  _fbStats.lastApp = app; _fbStats.fgSource = (fg === _fbFg) ? 'ps' : 'cache';
  if (!app) { _fbStats.last = 'no-app'; return null; }
  if (_isBankingWindow(app, title)) { _fbStats.bankSkip++; _fbStats.last = 'bank-skip'; _fbStats.lastApp = '(bank)'; return 'bank-skip'; }

  // 실제 입력 신호(GetLastInputInfo)가 있으면 활동상태에 반영 (훅 없이도 idle/active 구분)
  if (_fbIdleMs != null && _fbIdleMs < FALLBACK.activeMs) {
    _lastInputTime = Math.max(_lastInputTime, now - _fbIdleMs);
  }

  const key = app + '|' + title.replace(/[\d:/.]+/g, '').trim();
  // 유휴(입력 3분+ 없음)면 창 목록 흔들림(CPU순 폴링)을 전환으로 오인하지 않도록 키만 갱신
  if (key !== _fbLastFgKey && _fbIdleMs != null && _fbIdleMs >= FALLBACK.activeMs) { _fbLastFgKey = key; return null; }
  if (key !== _fbLastFgKey) {
    const appChanged = app !== _lastActiveApp;
    _fbLastFgKey = key;
    _fbLastFgChangeAt = now;
    _lastActiveApp = app;
    _lastWindowTitle = title;
    if (appChanged) _sameAppStartTime = now;
    _lastInputTime = Math.max(_lastInputTime, now); // 창 전환 = 사용자 활동
    try { _updateActivityLevel(app, title); } catch {}
    const r = _fbCaptureFn('fallback-appchange');
    _fbStats.last = r ? 'appchange' : 'appchange-skipped';
    if (r) { _fbStats.appchange++; _fbLastTimerAt = now; }
    return r ? 'fallback-appchange' : null;
  }

  // 유휴값이 무효(세션 0 신호)면 유휴로 건너뛰지 않는다 — 75초 간격 제한은 그대로
  const userActive = _fbIdleInvalid
    ? true
    : (_fbIdleMs != null)
      ? _fbIdleMs < FALLBACK.activeMs
      : (now - _fbLastFgChangeAt) < FALLBACK.activeMs;
  if (!userActive) { _fbStats.last = 'user-idle'; return null; }
  if ((now - _fbLastTimerAt) < FALLBACK.timerMs) { _fbStats.last = 'timer-wait'; return null; }
  _lastActiveApp = app;
  _lastWindowTitle = title;
  const r = _fbCaptureFn('fallback-timer');
  _fbStats.last = r ? 'timer' : 'timer-skipped';
  if (r) { _fbStats.timer++; _fbLastTimerAt = now; }
  return r ? 'fallback-timer' : null;
}

function _startFallback() {
  if (_fbTimer) return;
  _lastHookTriggerAt = Date.now();
  _fbTimer = setInterval(() => { try { _fallbackTick(); } catch {} }, FALLBACK.tickMs);
  if (_fbTimer.unref) _fbTimer.unref();
}
function _stopFallback() { if (_fbTimer) { clearInterval(_fbTimer); _fbTimer = null; } }
function getFallbackStatus() {
  return { ..._fbStats, lastHookTriggerAt: new Date(_lastHookTriggerAt).toISOString(), idleMs: _fbIdleMs, idleInvalid: _fbIdleInvalid, provider: !!_fgProvider };
}
// 테스트 전용
function _fallbackTestHooks() {
  return {
    tick: _fallbackTick, FALLBACK, BANKING_WINDOW_RE,
    setHookAt: (t) => { _lastHookTriggerAt = t; },
    setIdleMs: (v) => { _fbIdleMs = v; _fbIdleInvalid = null; _fbIdleDisabled = true; },
    applyIdleSample: (v, up) => { _fbIdleDisabled = true; _applyIdleSample(v, up); },
    getIdleInvalid: () => _fbIdleInvalid,
    parseFgIdle: _parseFgIdle, PS_FG_IDLE,
    setRunning: (v) => { _running = v; },
    setCapture: (fn) => { _fbCaptureFn = fn || ((t) => capture(t)); },
    reset: () => { _fbIdleInvalid = null; _fbFg = null; _fbLastFgKey = ''; _fbLastFgChangeAt = 0; _fbLastTimerAt = 0; _lastCaptureTime = 0; _fbStats = { appchange: 0, timer: 0, bankSkip: 0, active: false }; },
  };
}

function start(opts) {
  if (_running) return;
  _running = true;
  _lastCaptureTime = 0;
  _scErrorCount = 0;
  _checkVisionEnabled();
  _detectScreenResolution();
  // startup 캡처 — 5분 내 재시작이면 skip (노이즈 1529건 원인)
  if (_shouldCaptureStartup()) capture('startup');
  // 캡처 자가테스트 — 콜드스타트만. healer 재시작(skipSelfTest)과 30분 쿨다운은 생략
  // (재시작마다 PIL+pyautogui+PS 3중 캡처가 화면 끊김 유발, 2026-08-19)
  if (!(opts && opts.skipSelfTest) && _shouldRunSelfTest()) _runStartupSelfTest();
  // 스풀 업로더: 로컬 캡처 백로그를 서버 볼륨으로(owner는 마커로 스킵). 90초 주기, 45건.
  try { setTimeout(() => { uploadPendingToSpool().catch(() => {}); }, 45 * 1000); } catch {}
  if (!_spoolTimer) _spoolTimer = setInterval(() => { uploadPendingToSpool().catch(() => {}); }, 90 * 1000);
  try { setTimeout(() => pruneOldCaptures(), 20 * 1000); } catch {}
  if (!_pruneTimer) _pruneTimer = setInterval(() => pruneOldCaptures(), 10 * 60 * 1000);
  _startFallback();
}

function stop() {
  _running = false;
  _stopFallback();
  if (_spoolTimer) { clearInterval(_spoolTimer); _spoolTimer = null; }
  if (_pruneTimer) { clearInterval(_pruneTimer); _pruneTimer = null; }
  if (_idleTimer) { clearTimeout(_idleTimer); _idleTimer = null; }
  if (_flushCaptureTimer) { clearTimeout(_flushCaptureTimer); _flushCaptureTimer = null; }
  if (_burstTimer) { clearTimeout(_burstTimer); _burstTimer = null; }
  if (_clickSingleTimer) { clearTimeout(_clickSingleTimer); _clickSingleTimer = null; }
  if (_clickBurstTimer) { clearTimeout(_clickBurstTimer); _clickBurstTimer = null; }
}

/**
 * 일시정지 (은행 보안프로그램 감지 시)
 * 캡처 트리거를 무시
 */
function pause() {
  if (_paused) return;
  _paused = true;
  if (_idleTimer) { clearTimeout(_idleTimer); _idleTimer = null; }
  if (_flushCaptureTimer) { clearTimeout(_flushCaptureTimer); _flushCaptureTimer = null; }
  if (_burstTimer) { clearTimeout(_burstTimer); _burstTimer = null; }
  if (_clickSingleTimer) { clearTimeout(_clickSingleTimer); _clickSingleTimer = null; }
  if (_clickBurstTimer) { clearTimeout(_clickBurstTimer); _clickBurstTimer = null; }
  console.log('[screen-capture] 일시정지됨 (은행 보안)');
}

/**
 * 재개 (은행 보안프로그램 종료 시)
 */
function resume() {
  if (!_paused) return;
  _paused = false;
  console.log('[screen-capture] 재개됨');
}

/**
 * 일시정지 상태 확인
 * @returns {boolean}
 */
function isPaused() { return _paused; }

function getLastAnalysis() { return _lastAnalysis; }
function getCurrentActivity() { return { level: _currentActivity, automationScore: _automationScore, cooltime: _getCurrentCooltime() }; }

function getRecentCaptures(count = 10) {
  ensureDir();
  try {
    return fs.readdirSync(CAPTURE_DIR).filter(f => f.startsWith('screen-') && f.endsWith('.png'))
      .sort().reverse().slice(0, count).map(f => path.join(CAPTURE_DIR, f));
  } catch { return []; }
}

module.exports = {
  start, stop, capture, getRecentCaptures, getLastAnalysis, getCurrentActivity,
  onAppChange, onKeyActivity, onKeyboardFlush, onWindowTitleChange, onToolEnd, onFileWrite,
  onKeyBurst, onMouseBurst, onMouseClick, onPrint, onExcelFormula,
  uploadPendingToServer, uploadPendingToSpool, _pruneTargets, _parseCaptureName, _spoolWorthUploading,
  pause, resume, isPaused,
  onForeground, setInputSeqProvider, _resolvePython,
  setForegroundProvider, getFallbackStatus, _fallbackTestHooks,
  getStatus,
  CAPTURE_DIR,
};
