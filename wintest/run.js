// Windows 러너에서 실제 창·실제 키로: 숫자패드, 비밀번호 칸, 저장 전후 화면, 브라우저 칸
const { spawn, spawnSync, execSync } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path');
process.env.ORBIT_PRIVACY_NOIO = '1';
const R = path.join(__dirname, '..'); const log = (...a) => console.log('@@', ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'];
fs.mkdirSync(path.join(os.homedir(), '.orbit'), { recursive: true });
(async () => {
  log('session', os.release(), os.cpus().length + ' cpu');
  const m = spawnSync('powershell', [...PS, path.join(__dirname, 'app.ps1')], { encoding: 'utf8' }); if (m.stderr) log(m.stderr.slice(0, 500));
  const app = spawn(path.join(__dirname, 'nenova.exe')); await wait(3000);
  const d = spawn('powershell', [...PS, path.join(__dirname, 'drive.ps1')]); let q = []; d.stdout.on('data', (x) => { for (const l of String(x).split(/\r?\n/)) if (l.trim()) q.shift()?.(l); });
  const send = (s) => new Promise((r) => { q.push(r); if (s) d.stdin.write(s + '\n'); }); log('driver', await send());
  const click = (x, y) => send(`c ${x + 48} ${y + 71}`), pad = async (s) => { for (const c of s) { await send('k ' + (0x60 + +c)); await wait(60); } }, enter = () => send('k 13');
  const probe = require(R + '/src/foreground-probe'), kw = require(R + '/src/keyboard-watcher'), pair = require(R + '/src/pair-capture');
  kw.start({ analysisInterval: 3600e3 }); await wait(6000);
  let act; pair.start({ keyboardWatcher: kw, recorder: { onAction: (f) => { act = f; }, setTailMs() {} }, resolvePython: () => 'python' });
  const A = (role, name) => act({ t: new Date().toISOString(), ev: 'FOCUS', role, name });
  await click(60, 60); await wait(800); log('normal box', JSON.stringify(await probe.query()));
  A('r60', '신규 주문 등록'); await click(60, 60); A('r29', '단 수량 row 7'); await wait(700);
  await pad('120'); await enter(); await wait(600);
  await click(440, 65); await wait(300); A('statictext', '정상적으로 저장되었습니다.'); await wait(700); log('message box', JSON.stringify(await probe.query())); await enter(); await wait(2500);
  log('pair', JSON.stringify(kw.getStatus().foreground), JSON.stringify(pair.getStatus()));
  await click(60, 160); await wait(100); await pad('9182'); await wait(400); log('password box 1', JSON.stringify(await probe.query()));
  await click(60, 260); await wait(100); await pad('7364'); await enter(); await wait(400); log('password box 2', JSON.stringify(await probe.query()));
  await click(60, 60); await pad('45'); await wait(3500);
  const P = kw._takePayloadForTest() || {}; log('text', JSON.stringify(P.inputText), JSON.stringify(P.privacy)); log('events', JSON.stringify(P.inputEvents), JSON.stringify(P.inputWindows));
  const dir = path.join(os.homedir(), '.orbit', 'pairs'); for (const x of fs.existsSync(dir) ? fs.readdirSync(dir) : []) for (const f of fs.readdirSync(path.join(dir, x))) { const p = path.join(dir, x, f); log('file', f, fs.statSync(p).size, f.endsWith('.json') ? fs.readFileSync(p, 'utf8') : ''); fs.mkdirSync('out', { recursive: true }); fs.copyFileSync(p, path.join('out', f)); }
  // 시간
  const ts = []; for (let i = 0; i < 40; i++) { const t = Date.now(); await probe.query(); ts.push(Date.now() - t); } ts.sort((a, b) => a - b); log('probe ms median/max', ts[20], ts[39]);
  // 브라우저
  const html = path.join(__dirname, 'p.html'); fs.writeFileSync(html, '<title>order check</title><body style="margin:0"><input id=a type=password autofocus style="position:absolute;left:50px;top:50px"><input id=b style="position:absolute;left:50px;top:150px">');
  const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
  spawn(edge, ['--no-first-run', '--no-default-browser-check', '--user-data-dir=' + path.join(os.tmpdir(), 'prof'), '--new-window', '--window-position=0,0', '--window-size=900,700', 'file:///' + html.replace(/\\/g, '/')], { detached: true });
  await wait(9000); await send('c 300 550'); await wait(500);
  for (let i = 0; i < 3; i++) { await send('k 9'); await wait(700); const t = Date.now(), r = await probe.query(); log('edge tab', i, JSON.stringify(r), (Date.now() - t) + 'ms'); await pad(['5551', '6662', '7773'][i]); await wait(500); }
  const E = kw._takePayloadForTest() || {}; log('edge text', JSON.stringify(E.inputText), JSON.stringify(E.privacy)); log('edge windows', JSON.stringify(E.inputWindows));
  const te = []; for (let i = 0; i < 20; i++) { const t = Date.now(); await probe.query(); te.push(Date.now() - t); } te.sort((a, b) => a - b); log('edge probe ms median/max', te[10], te[19]);
  log('final', JSON.stringify(kw.getStatus().foreground), JSON.stringify(pair.getStatus()));
  try { log('cpu sec\n' + execSync('powershell -NoProfile -Command "Get-Process python,powershell -EA SilentlyContinue | Select Name,CPU,@{n=\'MB\';e={[int]($_.WS/1MB)}} | Format-Table -Auto | Out-String"').toString().trim()); } catch {}
  process.exit(0);
})().catch((e) => { log('FAIL', e.stack); process.exit(1); });
