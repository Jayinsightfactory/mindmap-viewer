'use strict';
// 저장 전후 화면 짝 (실제 화면·전산 없음). 파이썬+Pillow 가 있으면 상주 캡처 프로그램도 실제로 돌린다.
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const { createPairer, createCam, prune } = require('../../src/pair-capture');
const { digest, cellOf } = require('../../src/work-action-digest');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pair-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

// 가짜 시계 + 가짜 캠(찍는 데 100ms). 화면 값(value)을 함께 기억한다
function rig(over = {}) {
  let t = 1e12, timers = [], id = 0, target = true;
  const later = (f, ms) => { const x = { f, at: t + ms, id: ++id }; timers.push(x); return x; };
  const cancel = (x) => { timers = timers.filter((y) => y !== x); };
  const shots = new Map(), saved = [];
  const S = { value: 100, dialog: false };
  const cam = {
    grab: (fid) => new Promise((r) => { const s = { ...S }, t0 = t; later(() => { shots.set(fid, s); r(target ? { ok: true, modal: s.dialog, t0, t1: t, gone: [] } : { ok: false }); }, 100); }),
    pin: () => {}, unpin: () => {}, clear: () => {},
    save: (b, a) => { saved.push([shots.get(b), shots.get(a)]); return Promise.resolve({ ok: true, sameSize: true, diffPixels: 1, diffBox: null }); },
  };
  const metas = [];
  const p = createPairer({ cam, dir: tmp, now: () => t, setTimeout: later, clearTimeout: cancel, isTarget: () => target, onPair: (m) => metas.push(m), ...over });
  const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  const go = async (ms) => {
    const end = t + ms;
    for (;;) { const n = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!n) break; cancel(n); t = n.at; n.f(); await flush(); }
    t = end; await flush();
  };
  const act = (ev, role, name, ago = 0) => p.onAction({ t: new Date(t - ago).toISOString(), ev, role, name });
  return { p, S, go, act, saved, metas, now: () => t, setTarget: (v) => { target = v; } };
}
async function editAndSave(r, v, { okLag = 300 } = {}) {
  r.p.onClick(r.now()); await r.go(400); r.act('FOCUS', 'r29', '단 수량 row 7');
  r.p.onChar(r.now()); r.S.value = v; await r.go(600);
  r.p.onClick(r.now()); await r.go(300);                 // 저장 누름
  r.S.dialog = true; await r.go(okLag); r.act('FOCUS', 'statictext', '정상적으로 저장되었습니다.', okLag);
}

describe('저장 전후 짝', () => {
  test('숫자만 바뀐 저장: 전=옛 값, 후=새 값이고 메시지 창이 없다', async () => {
    const r = rig(); r.act('FOCUS', 'r60', '신규 주문 등록');
    await editAndSave(r, 120);
    r.S.dialog = false; r.p.onClick(r.now()); await r.go(1000);
    expect(r.saved).toEqual([[{ value: 100, dialog: false }, { value: 120, dialog: false }]]);
    expect(r.metas[0].afterKind).toBe('after_save');
    expect(r.metas[0].cells).toEqual([{ col: '단 수량', row: 7 }]);
  });
  test('메시지가 늦게 전해지고 이미 다음 칸을 치고 있어도 섞이지 않는다', async () => {
    const r = rig(); r.act('FOCUS', 'r60', '신규 주문 등록');
    r.p.onClick(r.now()); await r.go(400); r.p.onChar(r.now()); r.S.value = 120; await r.go(500);
    r.p.onClick(r.now()); await r.go(200); const savedAt = r.now();
    await r.go(300); r.p.onClick(r.now()); await r.go(250); r.p.onChar(r.now()); r.S.value = 130; await r.go(100);
    r.act('FOCUS', 'statictext', '정상적으로 저장되었습니다.', r.now() - savedAt); await r.go(200);
    expect(r.saved.map((x) => x.map((s) => s.value))).toEqual([[100, 120]]);
    await r.go(300); r.p.onClick(r.now()); await r.go(200); await r.go(3000);
    r.act('FOCUS', 'statictext', '정상적으로 저장되었습니다.'); await r.go(7000);
    expect(r.saved[1].map((s) => s.value)).toEqual([120, 130]);
  });
  test('메시지 창을 오래 두어도 닫힌 뒤 화면을 쓰고, 메시지가 뜬 화면을 다음 전으로 쓰지 않는다', async () => {
    const r = rig(); r.act('FOCUS', 'r60', '신규 주문 등록');
    await editAndSave(r, 120); await r.go(20000);
    r.p.onClick(r.now()); await r.go(50); r.S.dialog = false; await r.go(1000);
    r.p.onChar(r.now()); r.S.value = 130; await r.go(400); r.p.onClick(r.now()); await r.go(300);
    r.act('FOCUS', 'statictext', '정상적으로 저장되었습니다.'); await r.go(6000);
    expect(r.saved).toEqual([[{ value: 100, dialog: false }, { value: 120, dialog: false }], [{ value: 120, dialog: false }, { value: 130, dialog: false }]]);
  });
  test('저장하지 않고 다른 화면으로 가면 남기지 않는다', async () => {
    const r = rig(); r.act('FOCUS', 'r60', '신규 주문 등록');
    r.p.onClick(r.now()); await r.go(400); r.p.onChar(r.now()); await r.go(400);
    r.act('FOCUS', 'r60', '견적서 관리'); r.act('FOCUS', 'statictext', '정상적으로 저장되었습니다.'); await r.go(7000);
    expect(r.saved).toEqual([]);
    expect(r.p.getStatus().abandoned).toBe(1);
  });
  test('주문 화면이 아니거나, 다른 프로그램이거나, 일시정지면 찍지 않는다', async () => {
    const r = rig();
    r.p.onClick(r.now()); await r.go(300);                                   // 화면을 아직 모름
    r.act('FOCUS', 'r60', '견적서 관리'); r.p.onClick(r.now()); await r.go(300);
    r.act('FOCUS', 'r60', '신규 주문 등록'); r.setTarget(false); r.p.onClick(r.now()); await r.go(300);
    r.setTarget(true); r.p.pause(); r.p.onClick(r.now()); await r.go(300);
    expect(r.p.getStatus().grabs).toBe(0);
  });
  test('오래된 짝은 지운다', () => {
    const dir = path.join(tmp, 'old', '2026-12-01'); fs.mkdirSync(dir, { recursive: true });
    const now = Date.parse('2026-12-26');
    [40, 2, 1].forEach((d) => ['-before.png', '-after.png', '.json'].forEach((s) => fs.writeFileSync(path.join(dir, `pair-${now - d * 86400e3}${s}`), 'x')));
    expect(prune(path.join(tmp, 'old'), { maxPairs: 1, maxDays: 30 }, now)).toBe(2);
    expect(fs.readdirSync(dir).length).toBe(3);
  });
});

test('행동 요약에 줄 번호가 남는다', () => {
  const d = digest([{ ev: 'FOCUS', role: 'r29', name: '단 수량 row 7' }, { ev: 'FOCUS', role: 'r29', name: '단 수량 row 8' }]);
  expect(d.cells).toEqual([{ col: '단 수량', row: 7 }, { col: '단 수량', row: 8 }]);
  expect(d.fields).toEqual(['단 수량']);
  expect(cellOf('Auto filter row column Prod Name')).toBeNull();
});

const hasPil = spawnSync('python3', ['-c', 'import PIL.ImageGrab'], { stdio: 'ignore' }).status === 0;
(hasPil ? test : test.skip)('상주 캡처: 숫자 한 칸 차이도 저장하고 차이 위치를 적는다', async () => {
  const runner = path.join(tmp, 'run.py');
  fs.writeFileSync(runner, [
    'import importlib.util, sys', 'sys.dont_write_bytecode = True', 'from PIL import Image, ImageDraw',
    `s = importlib.util.spec_from_file_location("cam", ${JSON.stringify(path.join(__dirname, '../../src/pair-cam.py'))}); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)`,
    'n = [0]',
    'def fake(proc):',
    '    n[0] += 1', '    im = Image.new("RGB", (800, 600), "white"); ImageDraw.Draw(im).text((400, 300), "100" if n[0] == 1 else "120", fill="black"); return (im, False) if n[0] < 3 else None',
    'm.main(["nenova"], fake)'].join('\n'));
  const cam = createCam({ python: 'python3', args: ['-u', runner], spawn });
  const a = await cam.grab(1), b = await cam.grab(2), c = await cam.grab(3);
  expect([a.ok, b.ok, c.ok]).toEqual([true, true, false]);
  const r = await cam.save(1, 2, path.join(tmp, 'x', 'pair-1'));
  expect(r.sameSize).toBe(true); expect(r.diffPixels).toBeGreaterThan(0);
  expect(r.diffBox[0]).toBeGreaterThan(399); expect(r.diffBox[3]).toBeLessThan(320);
  expect(fs.readdirSync(path.join(tmp, 'x')).sort()).toEqual(['pair-1-after.png', 'pair-1-before.png']);
  cam.stop();
});

test('찍는 데 1.5초가 넘는 일이 5번 이어지면 그만 찍는다', async () => {
  const slow = path.join(tmp, 'slow.js');
  fs.writeFileSync(slow, "require('readline').createInterface({input:process.stdin}).on('line',(l)=>{const c=JSON.parse(l);console.log(JSON.stringify({ok:true,ms:1800,bytes:1,id:c.id}))})");
  const cam = createCam({ python: process.execPath, args: [slow], spawn });
  for (let i = 0; i < 4; i++) await cam.grab(i);
  expect(cam.tooSlow()).toBe(false);
  await cam.grab(9);
  expect(cam.tooSlow()).toBe(true);
  cam.stop();
});
