'use strict';
// 숫자패드·Enter 기록, 입력마다 번호·창·칸, 비밀번호 칸 제외 (실제 후킹·네트워크 없음)
process.env.ORBIT_PRIVACY_NOIO = '1';
const fs = require('fs'), os = require('os'), path = require('path');
const config = require('../../src/input-capture-config');
const kw = require('../../src/keyboard-watcher');
const probe = require('../../src/foreground-probe');
const { create } = require('../../src/input-timeline');

const PAD = { 0: 82, 1: 79, 2: 80, 3: 81, 4: 75, 5: 76, 6: 77, 7: 71, 8: 72, 9: 73, '.': 83, '-': 74, '+': 78, '*': 55, '/': 3637 };
const TOP = { 1: 2, 2: 3, 3: 4, 4: 5, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 0: 11 };
const ENTER = 28, PAD_ENTER = 3612, TAB = 15, BS = 14, DOWN = 0xe050;
const key = (keycode, mod) => kw._onKeydown({ keycode, ...mod });
const type = (s, map = PAD) => [...s].forEach((c) => key(map[c]));
const raw = () => kw._getInternalStateForTest().rawBuffer;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const texts = (p) => p.inputEvents.filter((e) => e.k === 'text').map((e) => (e.off == null ? null : p.inputText.slice(e.off, e.off + e.len)));

let win;
const fake = { available: () => true, query: () => Promise.resolve(win) };
const NENOVA = { app: 'nenova', password: false, title: '화훼 관리 프로그램' };

beforeEach(() => { kw._setProbeForTest(null); kw._takePayloadForTest(); kw._resetBufferForTest(); win = NENOVA; });
afterAll(() => { kw._setProbeForTest(null); kw._resetBufferForTest(); });

describe('키 번호표', () => {
  test('숫자패드 숫자·기호와 두 Enter 가 기록된다', () => {
    type('12.5'); key(ENTER); type('3*4+1-2/6'); key(PAD_ENTER);
    expect(raw()).toBe('12.5\n3*4+1-2/6\n');
  });
  test("'=' 는 Enter 가 아니라 글자, 윗줄 숫자는 예전 그대로", () => {
    key(13); type('1', TOP); key(13, { shiftKey: true }); type('2', TOP); key(ENTER);
    expect(raw()).toBe('=1+2\n');
  });
  test('끈 PC 는 숫자패드를 기록하지 않고 맨 앞 창도 읽지 않는다', () => {
    let asked = 0;
    kw._setProbeForTest({ available: () => true, query: () => { asked++; return Promise.resolve(win); } }, false);
    type('120'); key(ENTER); type('7', TOP); kw._handleMousedown({ x: 1, y: 1 }); type('8', TOP);
    expect(raw()).toBe('\n78');
    expect(asked).toBe(0);
    expect(kw.getStatus().foreground.exact).toBe(false);
  });
  test('NumLock 이 꺼진 숫자패드(방향키)는 숫자로 적지 않는다', () => {
    [0xee4f, 0xee50, 0xee48, 0xee53].forEach((k) => key(k));
    expect(raw()).toBe('');
  });
});

describe('입력 순서표', () => {
  test('칸마다 번호가 나뉘고 글자는 inputText 자리로만 가리킨다', () => {
    type('120'); key(ENTER); type('45'); kw._handleMousedown({ x: 10, y: 20 }); type('7'); key(DOWN); type('8');
    const p = kw._takePayloadForTest();
    expect(texts(p)).toEqual(['120', '45', '7', '8']);
    expect(p.inputEvents.filter((e) => e.k === 'text').map((e) => e.end)).toEqual(['enter', 'click', 'nav', undefined]);
    const seqs = p.inputEvents.map((e) => e.seq);
    expect(seqs.every((s, i) => i === 0 || s > seqs[i - 1])).toBe(true);
    const allowed = ['seq', 't', 't1', 'k', 'w', 'off', 'len', 'end', 'cut', 'x', 'y']; // 글자를 담는 칸이 없다
    expect(p.inputEvents.every((e) => Object.keys(e).every((k) => allowed.includes(k)))).toBe(true);
  });
  test('새 칸의 원래 값을 지울 때 앞 칸 숫자가 깎이지 않는다', () => {
    type('120'); kw._handleMousedown({ x: 1, y: 1 }); key(BS); key(BS); type('509'); key(BS); type('1');
    const p = kw._takePayloadForTest();
    expect(texts(p)).toEqual(['120', '501']);
    expect(p.inputEvents.filter((e) => e.k === 'text')[1].erased).toBe(true);
  });
  test('전송 경계에서 잘린 숫자는 앞뒤 조각에 표시가 남는다', () => {
    type('12'); const a = kw._takePayloadForTest(); type('0'); key(ENTER); const b = kw._takePayloadForTest();
    expect([a.inputEvents[0].cut, b.inputEvents[0].cont]).toEqual([true, true]);
  });
  test('nenova 가 알려 준 열과 줄이 붙고, 창을 옮기면 옛 칸을 붙이지 않는다', () => {
    const tl = create(() => 1000);
    tl.noteWindow(0, 'nenova', 'A'); tl.noteCell(100, '단 수량', 7);
    tl.char(200, 1); tl.boundary('enter'); tl.noteCell(300, '단 수량', 8); tl.char(400, 2);
    tl.boundary('window'); tl.noteWindow(500, 'nenova', 'B'); tl.char(600, 3);
    const r = tl.drain({ raw: '123', sent: '123', mask: (x) => x, allow: () => true, maskTitle: (a, t) => t, fallback: {} });
    expect(r.events.map((e) => e.cell)).toEqual([{ col: '단 수량', row: 7 }, { col: '단 수량', row: 8 }, undefined]);
  });
});

describe('개인정보', () => {
  test('네 칸에 나눠 친 카드번호는 가려지고, 조각의 자리도 남지 않는다', () => {
    ['4111', '1111', '1111', '1111'].forEach((s) => { type(s); key(TAB); }); type('35');
    const p = kw._takePayloadForTest();
    expect(/4111|1111/.test(JSON.stringify(p.inputText))).toBe(false);
    expect(texts(p)).toEqual([null, null, null, null, '35']);
  });
  test('비밀번호 칸에 친 숫자는 남지 않는다 (아이디 → Tab → 비밀번호 → Enter)', async () => {
    kw._setProbeForTest(fake);
    type('77'); key(TAB); win = { ...NENOVA, password: true }; type('9182'); key(PAD_ENTER);
    await wait(30); win = NENOVA; type('120'); await wait(30);
    const p = kw._takePayloadForTest();
    expect(texts(p)).toEqual(['77', '120']);
    expect(p.inputText.includes('9182')).toBe(false);
    expect(p.privacy.reasons['password_field:focus']).toBeGreaterThan(0);
  });
  test('클릭으로 개인 메신저에 간 뒤 친 글자와 방 이름은 남지 않는다', async () => {
    kw._setProbeForTest(fake);
    kw._handleMousedown({ x: 1, y: 1 }); type('11'); await wait(120);
    win = { app: 'KakaoTalk', password: false, title: '홍길동' };
    kw._handleMousedown({ x: 2, y: 2 }); type('22'); await wait(120);
    const p = kw._takePayloadForTest();
    expect(texts(p)).toEqual(['11']);
    expect(p.app).toBe('nenova');
    expect(JSON.stringify(p).includes('홍길동')).toBe(false);
    expect(kw.getActiveWindowTitle()).not.toBe('홍길동');
  });
});

describe('비밀번호 칸인지 모를 때', () => {
  const cases = [['브라우저 칸을 못 읽음', { app: 'chrome', password: false, unknown: true, title: '회원 정보' }],
    ['암호를 묻는 창 제목', { app: 'excel', password: false, title: '암호' }], ['로그인 창 제목', { app: 'nenova', password: false, title: '로그인' }]];
  test.each(cases)('%s: 숫자패드를 기록하지 않고, 업무 창으로 돌아오면 다시 기록한다', async (_n, w) => {
    kw._setProbeForTest(fake); win = w;
    kw._handleMousedown({ x: 1, y: 1 }); type('9182'); await wait(120);
    win = NENOVA; kw._handleMousedown({ x: 2, y: 2 }); type('120'); await wait(120);
    const p = kw._takePayloadForTest();
    expect(p.inputText.includes('9182')).toBe(false);
    expect(texts(p)).toEqual(['120']);
  });
  test('쉬었다 치는 사이 비밀번호 창이 저절로 떠도 남지 않는다', async () => {
    kw._setProbeForTest(fake); type('12'); await wait(3100);
    win = { ...NENOVA, password: true }; type('9182'); await wait(50);
    expect(kw._takePayloadForTest().inputText).toBe('12');
  }, 8000);
});

describe('켜고 끄기', () => {
  const file = (name, o) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-')), name); fs.writeFileSync(f, typeof o === 'string' ? o : JSON.stringify(o)); return f; };
  const on = { inputDetail: true, pairCapture: true };
  const pick = (g, l) => { const r = config.read(file('g.json', g), l ? file('l.json', l) : '/none'); return [r.detail, r.pair]; };
  test('저장소 공통 스위치는 켜져 있고, PC 설정이 없어도 켜진다', () => {
    const r = config.read(config.GLOBAL_PATH, '/none');
    expect([r.detail, r.pair]).toEqual([true, true]);
  });
  test('공통 스위치를 끄면 PC 설정이 켜짐이어도 모두 꺼진다', () => {
    const local = { inputDetail: { enabled: true }, pairCapture: { enabled: true } };
    expect(pick({ inputDetail: false, pairCapture: false }, local)).toEqual([false, false]);
    expect(pick({ inputDetail: false, pairCapture: true }, local)).toEqual([false, false]);
    expect(pick({ inputDetail: true, pairCapture: false }, local)).toEqual([true, false]);
    expect(pick('깨진 파일', local)).toEqual([false, false]);
  });
  test('PC 한 대만 끌 수 있다', () => {
    expect(pick(on, { inputDetail: { enabled: false } })).toEqual([false, false]);
    expect(pick(on, { default: 60000, pairCapture: { enabled: false } })).toEqual([true, false]);
    expect(config.read(file('g.json', on), file('l.json', { pairCapture: { maxPairs: 9 } })).pairOptions).toEqual({ maxPairs: 9 });
  });
});

describe('맨 앞 창', () => {
  test('메신저에서 전산으로 옮긴 직후 친 숫자의 앞자리가 빠지지 않는다', async () => {
    kw._setProbeForTest(fake);
    win = { app: 'KakaoTalk', password: false, title: '홍길동' };
    kw._handleMousedown({ x: 1, y: 1 }); await wait(120);
    win = NENOVA;
    kw._handleMousedown({ x: 2, y: 2 }); type('120'); key(ENTER); await wait(150);
    const p = kw._takePayloadForTest();
    expect(texts(p)).toEqual(['120']);
    expect(p.inputWindows[p.inputEvents.find((e) => e.k === 'text').w].app).toBe('nenova');
  });
  test('창 읽기가 멈춰도 윗줄 숫자는 잃지 않고 순서도 그대로다. 숫자패드는 그동안 기록하지 않는다', async () => {
    kw._setProbeForTest({ available: () => true, query: () => new Promise(() => {}) });
    kw._handleMousedown({ x: 1, y: 1 }); type('12', TOP); kw._handleMousedown({ x: 2, y: 2 }); type('34', TOP); type('99');
    expect(raw()).toBe('');
    await wait(3400);
    expect(texts(kw._takePayloadForTest())).toEqual(['12', '34']);
  }, 8000);
  test('읽기 스크립트: 새 프로세스·COM 생성·칸 값 읽기 없음, 출력 해석', () => {
    expect(probe.PS).not.toMatch(/New-Object|Start-Process|ValuePattern|WM_GETTEXT/i);
    expect(probe.parse('chrome\t1\t로그인')).toEqual({ app: 'chrome', password: true, unknown: false, title: '로그인' });
    expect(probe.parse('')).toBeNull();
  });
});
