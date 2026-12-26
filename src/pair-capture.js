'use strict';
/**
 * pair-capture.js — 저장 한 번의 "고치기 전"과 "고친 뒤" 화면을 짝으로 남긴다.
 *
 * 켜고 끄기: src/input-capture-config.js (저장소 공통 스위치 + PC 별 끄기). 아래는 PC 별 capture-config.json 의 pairCapture 에 넣는 값
 *   screens: 화면 이름 정규식(기본 "주문"), columns: 화면 이름을 아직 모를 때 쓰는 열 이름(기본 "수량")
 *
 * 순서: 클릭 → 창을 메모리에 찍음 → 첫 글자 직전 화면을 "전"으로 고정 → nenova 의 저장 성공 메시지
 *       → 메시지 창이 닫힌 뒤 화면을 "후"로 → ~/.orbit/pairs/<날짜>/ 에 전·후 PNG 와 설명(json) 저장
 * 버리지 않는 이유: 기존 8×8 비교는 숫자 한 칸 변화를 같은 화면으로 본다. 여기서는 비교로 버리지 않고
 *       원본 픽셀 차이(diffPixels, diffBox)를 함께 적는다.
 * 개인정보: 대상 프로그램 창만, PC 안에만 둔다(서버·AI 로 보내지 않음). 친 글자는 적지 않고 입력 번호만 적는다.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { screenOf, cellOf, norm } = require('./work-action-digest');

const ORBIT_DIR = path.join(os.homedir(), '.orbit');
const DEFAULTS = { proc: 'nenova', screens: '주문', columns: '수량', maxPairs: 500, maxDays: 30 };
const GRAB_GAP_MS = 200;             // 연속 클릭 때 찍는 간격
const DIALOG_CLOSE_MS = 300;         // 메시지 창을 닫은 뒤 화면이 돌아올 시간
const AFTER_WAIT_MS = 5000;          // 아무 조작이 없을 때 "후" 화면을 찍는 시간
const MODAL_RETRY_MS = 15000;        // 메시지 창이 아직 떠 있으면 다시 보는 간격(최대 8번)
const ABANDON_MS = 10 * 60 * 1000;   // 저장 없이 이만큼 지나면 그 수정은 버림
const MAX_FRAMES = 40;
const SLOW_GRAB_MS = 1500;           // 한 장에 이보다 오래 걸린 것이 5번 이어지면 그날은 쉰다
const PYTHON_RETRY_MS = 10 * 60 * 1000; // 아침에 막 켠 PC 는 파이썬 확인이 시간 초과될 수 있어 다시 본다
const LOW_DISK_BYTES = 5 * 1024 ** 3; // 남은 디스크가 이보다 적으면 50쌍만 둔다
const SAVED_MSG = /(저장|등록|수정).{0,6}되었습니다/; // '조회가 완료되었습니다' 는 저장이 아님

/**
 * 짝 만들기 로직. cam 은 { grab(id)→Promise<{ok,t0,t1,gone}>, pin, unpin, save(before,after,path)→Promise, clear }
 */
function createPairer(o) {
  const now = o.now || Date.now, later = o.setTimeout || setTimeout, cancel = o.clearTimeout || clearTimeout;
  const cfg = { ...DEFAULTS, ...o.config };
  const screenRe = new RegExp(cfg.screens), colRe = new RegExp(cfg.columns);
  const stats = { grabs: 0, pairs: 0, noBefore: 0, noAfter: 0, abandoned: 0, saveNoEdit: 0, saveFail: 0 };
  let frames = [];              // [{ id, t0, t1, why }]
  let nextId = 1, busy = null, again = false, lastGrabAt = 0;
  let screen = '', lastCol = '';
  let cellLog = [];             // [{ t, col, row }]
  let floor = 0;                // 직전 저장 묶음의 마지막 글자 시각. 이보다 앞선 화면은 옛 값이라 '전'으로 쓰지 않는다
  let paused = false;
  let edit = null;              // 저장 전 수정 { keys:[t], before, scrolled, seqFrom }
  let waiting = null;           // 저장된 뒤 "후" 화면을 기다리는 짝
  let settle = null;

  const onTarget = () => !paused && o.isTarget() && (screen ? screenRe.test(screen) : colRe.test(lastCol));

  function grab(why) {
    if (!onTarget()) return Promise.resolve(null);
    if (busy) {
      if (why === 'after') return busy.then(() => grab(why)); // '후' 화면은 앞의 것이 끝난 뒤 반드시 한 장 더
      again = true; return Promise.resolve(null);
    }
    lastGrabAt = now(); stats.grabs++;
    const f = { id: nextId++, t0: 0, t1: 0 };
    busy = Promise.resolve(o.cam.grab(f.id)).catch(() => null).then((r) => {
      busy = null;
      if (paused) { o.cam.clear(); return null; }
      if (r && r.gone) frames = frames.filter((x) => !r.gone.includes(x.id));
      const ok = !!(r && r.ok);
      if (ok) { f.t0 = r.t0; f.t1 = r.t1; f.modal = !!r.modal; frames.push(f); if (frames.length > MAX_FRAMES) frames.shift(); }
      if (again) { again = false; grab('click'); }
      return ok ? f : null;
    });
    return busy;
  }
  const latest = (test) => { for (let i = frames.length - 1; i >= 0; i--) if (test(frames[i])) return frames[i]; return null; };

  function startEdit(t) {
    // 첫 글자보다 먼저 다 찍힌 가장 최근 화면
    const before = latest((f) => !f.modal && f.t1 <= t && f.t0 >= floor);
    edit = { keys: [t], before, scrolled: false, seqFrom: o.lastSeq ? o.lastSeq() : undefined };
    if (before) o.cam.pin(before.id);
  }
  function dropEdit(why) { if (edit && edit.before) o.cam.unpin(edit.before.id); edit = null; stats[why]++; }

  function onClick(t) {
    if (waiting) afterSoon();
    if (t - lastGrabAt < GRAB_GAP_MS) return;
    grab('click');
  }
  function onEnter() { if (waiting) afterSoon(); }
  function onChar(t) {
    if (waiting && !waiting.nextKeyAt) { waiting.nextKeyAt = t; finish(); }
    if (!onTarget()) return;
    if (edit && t - edit.keys[edit.keys.length - 1] > ABANDON_MS) dropEdit('abandoned');
    if (!edit) startEdit(t);
    else { edit.keys.push(t); if (edit.keys.length > 2000) edit.keys.splice(1, 1); }
  }
  function onWheel() { if (edit) edit.scrolled = true; }

  /** 글자를 친 시각마다 그때의 칸 */
  function cellsOf(keys) {
    const out = [];
    for (const k of keys) {
      let c = null;
      for (const x of cellLog) if (x.t <= k + 20) c = x;
      const last = out[out.length - 1];
      if (c && !(last && last.col === c.col && last.row === c.row)) out.push({ col: c.col, row: c.row });
    }
    return out;
  }

  /** nenova 가 알려 준 화면·칸·저장 메시지 (work-action-recorder) */
  function onAction(a) {
    const n = norm(a.name), at = Date.parse(a.t) || now();
    const cell = a.ev === 'FOCUS' || a.ev === 'SELECTION' ? cellOf(n) : null;
    if (cell) { lastCol = cell.col; cellLog.push({ t: at, ...cell }); if (cellLog.length > 200) cellLog.shift(); return; }
    const sc = screenOf(a);
    if (sc && a.role === 'r60' && sc !== screen) {
      screen = sc; cellLog = []; frames = [];
      if (edit) dropEdit('abandoned');
      return;
    }
    if (a.role === 'statictext' && SAVED_MSG.test(n)) onSaved(at);
  }

  function onSaved(at) {
    if (waiting && Math.abs(at - waiting.savedAt) < 3000) return; // 같은 메시지가 두 번 들려온 것
    if (waiting) finish();
    if (!edit || edit.keys[0] > at) { stats.saveNoEdit++; return; }
    // 메시지가 늦게 전해지는 사이 이미 다음 수정을 시작했을 수 있다
    const mine = edit.keys.filter((k) => k <= at), next = edit.keys.filter((k) => k > at);
    waiting = { ...edit, keys: mine, savedAt: at, nextKeyAt: next[0] || 0, screen, seqTo: o.lastSeq ? o.lastSeq() : undefined };
    edit = null; floor = mine[mine.length - 1];
    if (next.length) { startEdit(next[0]); edit.keys = next; finish(); return; }
    settle = later(() => { settle = null; takeAfter(); }, AFTER_WAIT_MS);
  }
  // 메시지 창을 닫는 클릭·Enter 뒤 잠깐 기다렸다가
  function afterSoon() {
    if (settle) cancel(settle);
    settle = later(() => { settle = null; takeAfter(); }, DIALOG_CLOSE_MS);
  }
  function takeAfter() {
    const w = waiting;
    grab('after').then((f) => {
      if (!w || w !== waiting) return;
      if (f && f.modal && (w.tries = (w.tries || 0) + 1) < 8) { settle = later(() => { settle = null; takeAfter(); }, MODAL_RETRY_MS); return; }
      if (f && !f.modal) w.clean = f;
      finish();
    });
  }

  function finish() {
    const w = waiting;
    if (!w) return;
    waiting = null;
    if (settle) { cancel(settle); settle = null; }
    const lastKey = w.keys[w.keys.length - 1];
    const before = w.before;
    // 1) 메시지 창이 닫힌 뒤 화면 2) 저장을 누르는 순간의 화면(새 값이 이미 보임) 3) 메시지 창이 떠 있는 화면
    let after = w.clean && (!w.nextKeyAt || w.clean.t1 <= w.nextKeyAt) ? w.clean : null, kind = 'after_save';
    if (!after) { after = latest((f) => !f.modal && f.t0 >= lastKey && f.t1 <= w.savedAt); kind = 'at_save'; }
    if (!after) { after = latest((f) => f.t0 >= w.savedAt && (!w.nextKeyAt || f.t1 <= w.nextKeyAt)); kind = 'with_message'; }
    const release = () => { if (before && !(edit && edit.before === before)) o.cam.unpin(before.id); };
    if (!before) { stats.noBefore++; return; }
    if (!after) { stats.noAfter++; release(); return; }
    const id = `pair-${w.savedAt}`;
    const dir = path.join(o.dir, new Date(w.savedAt + 9 * 3600e3).toISOString().slice(0, 10));
    const file = path.join(dir, id);
    Promise.resolve(o.cam.save(before.id, after.id, file)).catch(() => null).then((r) => {
      release();
      if (!r || !r.ok) { stats.saveFail++; return; }
      stats.pairs++;
      const meta = {
        id, app: cfg.proc, screen: w.screen, savedAt: new Date(w.savedAt).toISOString(),
        beforeAt: new Date(before.t1).toISOString(), afterAt: new Date(after.t1).toISOString(), afterKind: kind,
        firstKeyAt: new Date(w.keys[0]).toISOString(), lastKeyAt: new Date(lastKey).toISOString(),
        inputSeq: [w.seqFrom, w.seqTo], cells: cellsOf(w.keys), scrolled: w.scrolled,
        sameSize: r.sameSize, diffPixels: r.diffPixels, diffBox: r.diffBox,
      };
      try { fs.writeFileSync(file + '.json', JSON.stringify(meta)); } catch {}
      if (o.onPair) { try { o.onPair(meta, w); } catch {} }
    });
  }

  function clear() {
    edit = null; waiting = null; frames = []; again = false; cellLog = [];
    if (settle) { cancel(settle); settle = null; }
    try { o.cam.clear(); } catch {}
  }
  return {
    onClick, onEnter, onChar, onWheel, onAction,
    pause: () => { paused = true; clear(); }, resume: () => { paused = false; }, clear,
    getStatus: () => ({ ...stats, screen: !!screen, editing: !!edit }),
  };
}

// ── 상주 캡처 프로그램(pair-cam.py) ─────────────────────────────────────────
function createCam({ python, args, spawn }) {
  let child = null, buf = '', n = 1, starts = [];
  const calls = new Map();
  let last = null, slow = 0;
  function up() {
    if (child) return true;
    const t = Date.now();
    starts = starts.filter((x) => t - x < 3600e3);
    if (starts.length >= 5) return false; // 한 시간에 5번 넘게 죽으면 쉼
    starts.push(t);
    const c = spawn(python, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    child = c; buf = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let r; try { r = JSON.parse(line); } catch { continue; }
        if (r.ms != null) { last = { ms: r.ms, kb: Math.round((r.bytes || 0) / 1024) }; if (slow < 5) slow = r.ms > SLOW_GRAB_MS ? slow + 1 : 0; }
        const cb = calls.get(r.id); if (cb) { calls.delete(r.id); cb(r); }
      }
    });
    const gone = () => { if (child === c) child = null; for (const cb of calls.values()) cb(null); calls.clear(); };
    c.on('exit', gone); c.on('error', gone); c.stdin.on('error', () => {});
    return true;
  }
  function call(cmd) {
    return new Promise((resolve) => {
      if (!up()) return resolve(null);
      const id = n++;
      const timer = setTimeout(() => { calls.delete(id); resolve(null); }, 5000);
      calls.set(id, (r) => { clearTimeout(timer); resolve(r); });
      try { child.stdin.write(JSON.stringify({ ...cmd, id }) + '\n'); } catch { calls.delete(id); clearTimeout(timer); resolve(null); }
    });
  }
  return {
    grab: (frame) => call({ cmd: 'grab', frame }), pin: (frame) => call({ cmd: 'pin', frame }),
    unpin: (frame) => call({ cmd: 'unpin', frame }), save: (before, after, p) => call({ cmd: 'save', before, after, path: p }),
    clear: () => (child ? call({ cmd: 'clear' }) : null), stop: () => { if (child) { try { child.stdin.end(); } catch {} child = null; } },
    tooSlow: () => slow >= 5,
    getStatus: () => ({ alive: !!child, starts: starts.length, last, tooSlow: slow >= 5 }),
  };
}

/** 오래된 짝 지우기: 30일 지났거나 500쌍을 넘은 것 */
function prune(dir, cfg, at = Date.now()) {
  let all = [];
  try {
    for (const d of fs.readdirSync(dir)) {
      for (const f of fs.readdirSync(path.join(dir, d))) { const m = f.match(/^pair-(\d+)\.json$/); if (m) all.push({ t: +m[1], base: path.join(dir, d, `pair-${m[1]}`) }); }
    }
  } catch { return 0; }
  all.sort((a, b) => b.t - a.t);
  const del = all.filter((x, i) => i >= cfg.maxPairs || at - x.t > cfg.maxDays * 86400e3);
  for (const x of del) for (const s of ['-before.png', '-after.png', '.json']) { try { fs.unlinkSync(x.base + s); } catch {} }
  return del.length;
}

function _diskFree(dir) { try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return Infinity; } }

let _pairer = null, _cam = null, _unsub = null, _pruneTimer = null, _retryTimer = null, _state = 'off';

/** @param {object} d { keyboardWatcher, recorder, resolvePython, isBusy } isBusy = PC 가 아주 바쁨(그동안 찍지 않음) */
function start(d) {
  const on = require('./input-capture-config').read();
  const cfg = { ...DEFAULTS, ...on.pairOptions };
  if (!on.pair) { _state = 'off'; return false; }
  if (process.platform !== 'win32') { _state = 'not_windows'; return false; }
  const python = d.resolvePython();
  if (!python) {
    _state = 'no_python';
    _retryTimer = setTimeout(() => { _retryTimer = null; start(d); }, PYTHON_RETRY_MS);
    if (_retryTimer.unref) _retryTimer.unref();
    return false;
  }
  const gate = require('./privacy-gate');
  const kw = d.keyboardWatcher, dir = path.join(ORBIT_DIR, 'pairs');
  _cam = createCam({ python, args: ['-u', path.join(__dirname, 'pair-cam.py'), cfg.proc], spawn: require('child_process').spawn });
  _pairer = createPairer({
    cam: _cam, config: cfg, dir, lastSeq: kw.lastInputSeq,
    isTarget: () => { const app = kw.getActiveApp(); return String(app).toLowerCase() === String(cfg.proc).toLowerCase() && !kw.isPaused() && !_cam.tooSlow() && !(d.isBusy && d.isBusy()) && gate.classify({ app, windowTitle: kw.getActiveWindowTitle() }).allow; },
  });
  const p = _pairer;
  _unsub = kw.subscribeInput({
    onMousedown: () => p.onClick(Date.now()), onWheel: () => p.onWheel(),
    onTypedChar: (e) => p.onChar(e.t), onEnter: () => p.onEnter(),
    onPause: () => p.pause(), onResume: () => p.resume(),
  }, 'pair-capture');
  d.recorder.onAction((a) => p.onAction(a));
  d.recorder.setTailMs(300);
  const tidy = () => prune(dir, _diskFree(ORBIT_DIR) < LOW_DISK_BYTES ? { ...cfg, maxPairs: 50 } : cfg);
  tidy();
  _pruneTimer = setInterval(tidy, 3600e3);
  if (_pruneTimer.unref) _pruneTimer.unref();
  _state = 'on';
  console.log('[pair-capture] 저장 전후 화면 남기기 켜짐 — PC 안에만 보관:', dir);
  return true;
}
function stop() {
  if (_unsub) { _unsub(); _unsub = null; }
  if (_retryTimer) { clearTimeout(_retryTimer); _retryTimer = null; }
  if (_pruneTimer) { clearInterval(_pruneTimer); _pruneTimer = null; }
  if (_pairer) _pairer.clear();
  if (_cam) _cam.stop();
  _pairer = null; _cam = null; _state = 'off';
}
function getStatus() { return _state === 'on' ? { state: _state, ..._pairer.getStatus(), cam: _cam.getStatus() } : { state: _state }; }

module.exports = { start, stop, getStatus, createPairer, createCam, prune, DEFAULTS };
