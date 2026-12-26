'use strict';
/**
 * input-timeline.js — 키·클릭·붙여넣기마다 번호(seq)·시각·창·칸을 붙이는 시간표 (순수 로직, I/O 없음)
 *
 * 왜: keyboard.chunk 는 1분치 입력이 한 덩어리 글(inputText)이라 "어느 칸에 무엇을 쳤나"를 나눌 수 없었다.
 *
 * 개인정보: 친 글자는 여기 저장하지 않는다. inputText 안의 자리(off, len)만 가리킨다.
 *   → 글자가 있는 곳은 예전처럼 inputText 한 곳뿐이고, 기존 마스킹·보관기간·열람 규칙이 그대로 적용된다.
 *   → 마스킹으로 글자가 가려졌거나 자리가 어긋나면 off/len 을 붙이지 않는다(잘못 잇지 않음).
 */
const MAX_EVENTS = 200;
const MAX_MARKS = 120;

function create(now = Date.now) {
  let seq = 0;            // 재시작해도 커지도록 시각(ms)에서 시작
  let events = [];
  let open = null;        // 지금 치고 있는 칸
  let continued = false;  // 전송 경계에서 잘린 입력의 뒷부분
  let erasedBefore = false;
  let dropped = 0;
  let windows = [];       // [{ since, app, title }]
  let cells = [];         // [{ t, col, row }]  nenova 가 알려 준 열 이름·줄 번호

  const nextSeq = () => (seq = seq ? seq + 1 : now());
  function push(ev) {
    events.push(ev);
    if (events.length > MAX_EVENTS) { events.shift(); dropped++; }
    return ev;
  }
  const mark = (list, v) => { list.push(v); if (list.length > MAX_MARKS) list.shift(); };

  /** 글자 1개가 버퍼에 붙은 직후. bufLen = 붙은 뒤 길이 */
  function char(t, bufLen) {
    if (!open) {
      open = push({ seq: nextSeq(), t, t1: t, k: 'text', off: bufLen - 1, len: 0 });
      if (erasedBefore) open.erased = true; // 치기 전에 원래 값을 지웠다
      if (continued) open.cont = true;
      erasedBefore = false; continued = false;
    }
    open.t1 = t;
    open.len = bufLen - open.off;
  }
  /** 지우기. true = 지금 친 글자를 지운 것(버퍼에서도 한 글자 뺄 것), false = 원래 있던 값을 지운 것 */
  function erase(t) {
    if (open && open.len > 0) { open.len--; open.t1 = t; return true; }
    erasedBefore = true;
    return false;
  }
  /** 칸을 떠남(enter|tab|nav|click|window|paste|save|esc) */
  function boundary(end) {
    if (open) { open.end = end; open = null; }
    erasedBefore = false; continued = false;
  }
  function event(t, k, extra) {
    boundary(k);
    return push({ seq: nextSeq(), t, k, ...extra });
  }

  function noteWindow(since, app, title) {
    const last = windows[windows.length - 1];
    if (last && last.app === app && last.title === title) return;
    mark(windows, { since, app, title });
  }
  function noteCell(t, col, row) { mark(cells, { t, col, row }); }

  /** 이번 묶음에서 마지막으로 글자를 친 창 */
  function typedWindow() { for (let i = events.length - 1; i >= 0; i--) if (events[i].k === 'text') return windowAt(events[i].t); return null; }

  const lastAt = (list, key, t) => { for (let i = list.length - 1; i >= 0; i--) if (list[i][key] <= t) return list[i]; return null; };
  function windowAt(t) { return lastAt(windows, 'since', t); }
  function cellFor(ev) {
    // 클릭: 누른 뒤 0.7초 안에 옮겨 간 칸. 글자: 치기 시작할 때의 칸(오차 0.02초 — 넓히면 한 자리만 치고 넘긴 줄이 다음 줄로 붙는다)
    const c = lastAt(cells, 't', ev.t + (ev.k === 'click' ? 700 : 20));
    if (!c || (ev.k === 'click' && c.t < ev.t - 50)) return undefined;
    // 창을 옮긴 뒤 새 칸 소식이 없으면 옛 칸을 붙이지 않는다
    const w = windowAt(ev.t);
    if (w && c.t < w.since) return undefined;
    return { col: c.col, row: c.row };
  }

  // 마스킹된 글에서 이 조각의 새 자리. 가려졌거나 확실하지 않으면 null
  function locate(ev, raw, sent, mask) {
    const end = ev.off + ev.len;
    if (ev.len <= 0 || end > raw.length) return null;
    if (sent === raw) return { off: ev.off, len: ev.len };
    const piece = raw.slice(ev.off, end), head = mask(raw.slice(0, end));
    return head.endsWith(piece) && sent.startsWith(head) ? { off: head.length - ev.len, len: ev.len } : null;
  }

  /**
   * 1분 묶음으로 꺼낸다.
   * @param {object} o  raw(마스킹 전), sent(실제 보내는 inputText), mask(글→마스킹된 글),
   *                    allow(app,title)→bool (개인 창이면 false → 이벤트 자체를 버림), maskTitle, fallback{app,title}
   */
  function drain(o) {
    const out = [], table = [];
    const wasOpen = !!open;
    if (open) { open.cut = true; open = null; }
    for (const ev of events) {
      const w = windowAt(ev.t) || { app: o.fallback.app, title: o.fallback.title };
      if (!o.allow(w.app, w.title)) continue;
      const { off, len, ...rest } = ev;
      const title = o.maskTitle(w.app, w.title);
      let wi = table.findIndex((x) => x.app === w.app && x.title === title);
      if (wi < 0) wi = table.push({ app: w.app, title }) - 1;
      const e = { ...rest, w: wi };
      if (ev.k === 'text') { const p = locate({ off, len }, o.raw, o.sent, o.mask); if (p) Object.assign(e, p); }
      if (/nenova/i.test(w.app)) { const c = cellFor(ev); if (c) e.cell = c; }
      out.push(e);
    }
    const res = { events: out, windows: table, dropped };
    events = []; dropped = 0; continued = wasOpen;
    return res;
  }
  function clear() { events = []; open = null; continued = false; erasedBefore = false; dropped = 0; }

  return { char, erase, boundary, event, noteWindow, noteCell, windowAt, typedWindow, drain, clear, lastSeq: () => seq };
}

module.exports = { create };
