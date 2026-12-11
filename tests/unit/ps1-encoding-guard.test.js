'use strict';
// PC 에 배포되는 .ps1 인코딩 회귀 방지 (2026-12-10)
// 사고: start-daemon.ps1 이 BOM 없는 UTF-8 로 써져 한글 Windows PowerShell 5.1(코드페이지 949)이
//   한글 주석 끝 바이트로 줄바꿈을 삼키고 구문 오류(exit 1)로 첫 줄도 못 돌았다(템플릿 b587070, 10-05~).
// 바이트 수준 검사(BOM, 949 줄바꿈 삼킴 모사)는 어디서나, PowerShell 5.1 Parser 검사는 Windows 에서만 돈다.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
// 쓰기 함수(daemon-updater _postUpdate · install.ps1/clean-install.ps1 Write-GuardianScript)가 PC 에 다시 쓰는 템플릿.
// 쓰는 쪽이 BOM 을 빠뜨려도 버티도록 "BOM 없이 949 로 읽어도" 구문이 맞아야 한다(이중 방어).
const WRITTEN_TEMPLATES = ['setup/guardian-start-daemon.ps1', 'setup/guardian-watchdog.ps1', 'setup/guardian-watchdog-loop.ps1'];
// 내려받은 그대로(-OutFile → -File) 실행되는 설치 스크립트 — BOM 이 바이트째 보존되므로 BOM 필수.
const DOWNLOADED_SCRIPTS = ['setup/install.ps1', 'setup/clean-install.ps1', 'setup/install-open.ps1'];

const read = (rel) => fs.readFileSync(path.join(ROOT, rel));
const hasBom = (buf) => buf.length >= 3 && buf.slice(0, 3).equals(BOM);
const stripBom = (buf) => (hasBom(buf) ? buf.slice(3) : buf);

// 코드페이지 949 디코더 모사(보수적): 0x81~0xFE 는 선행 바이트로 다음 1바이트를 무조건 함께 먹는다.
// 그 다음 바이트가 줄바꿈(\n/\r)이면 줄이 합쳐져 다음 줄(코드)이 주석 안으로 들어간다 → 그 줄 번호를 돌려준다.
function cp949SwallowedNewlines(buf) {
  const b = stripBom(buf);
  const bad = [];
  let line = 1;
  for (let i = 0; i < b.length;) {
    const c = b[i];
    if (c === 0x0a) { line++; i++; continue; }
    if (c >= 0x81 && c <= 0xfe) {
      const n = b[i + 1];
      if (n === 0x0a || n === 0x0d) bad.push(line);
      if (n === 0x0a) line++;
      i += 2; continue;
    }
    i++;
  }
  return bad;
}

// 한글(비ASCII)은 주석 안에만: 줄의 첫 비ASCII 바이트 앞에 '#' 가 있어야 한다(문자열 안 한글이 949 로 따옴표를 먹는 것 방지)
function nonAsciiOutsideComment(buf) {
  return stripBom(buf).toString('latin1').split('\n').map((l, i) => {
    const m = l.search(/[\x80-\xff]/);
    if (m < 0) return null;
    const h = l.indexOf('#');
    return (h >= 0 && h < m) ? null : i + 1;
  }).filter(Boolean);
}

describe('바이트 수준 (모든 기계)', () => {
  test.each([...WRITTEN_TEMPLATES, ...DOWNLOADED_SCRIPTS])('%s 첫 3바이트 UTF-8 BOM', (rel) => {
    expect(hasBom(read(rel))).toBe(true);
  });

  test.each(WRITTEN_TEMPLATES)('%s 949 로 읽어도 줄바꿈을 삼키는 비ASCII 줄 없음', (rel) => {
    expect(cp949SwallowedNewlines(read(rel))).toEqual([]);
  });

  test.each(WRITTEN_TEMPLATES)('%s 한글은 주석 안에만', (rel) => {
    expect(nonAsciiOutsideComment(read(rel))).toEqual([]);
  });

  test('모사기가 줄바꿈 삼킴(홀수 바이트 정렬 + 선행 바이트 + \\n)을 잡고, 줄 끝 ASCII 한 글자로 막힌다', () => {
    const broken = Buffer.from('# \u2192\uac31\uc2e0\n    if ($x) {\n', 'utf8'); // e2 86|92 ea|b0 b1|ec 8b|a0 0a -> 줄바꿈 먹힘
    expect(cp949SwallowedNewlines(broken)).toEqual([1]);
    expect(cp949SwallowedNewlines(Buffer.from('# \u2192\uac31\uc2e0 .\n    if ($x) {\n', 'utf8'))).toEqual([]);
  });

  test('daemon-updater 쓰기 함수가 만든 바이트: BOM 1개 + 자리표시 치환', () => {
    const du = require('../../src/daemon-updater');
    for (const name of ['guardian-start-daemon.ps1', 'guardian-watchdog.ps1']) {
      const out = du._renderGuardianScript(name, { __ORBIT_REMOTE__: 'https://example.test', __ORBIT_DIR__: 'C:\\x\\mindmap-viewer', __NODE_EXE__: 'C:\\node.exe' });
      expect(hasBom(out)).toBe(true);
      expect(hasBom(out.slice(3))).toBe(false);           // 템플릿 BOM 과 겹쳐 BOM 두 개가 되지 않음
      expect(out.toString('utf8')).not.toMatch(/__ORBIT_REMOTE__|__ORBIT_DIR__|__NODE_EXE__/);
    }
    expect(hasBom(du._ps1BomBytes('\uFEFFabc'))).toBe(true);
    expect(du._ps1BomBytes('\uFEFFabc').length).toBe(6);
    expect(du._ps1BomBytes('').equals(BOM)).toBe(true);
  });

  test('이미 BOM 없이 깨진 파일 자가 치유: 내용 그대로 BOM 만 추가, 두 번째는 그대로', () => {
    const du = require('../../src/daemon-updater');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-bomheal-'));
    try {
      const p = path.join(dir, 'start-daemon.ps1');
      const body = Buffer.from('# \u2192\uac31\uc2e0\nWrite-Output 1\n', 'utf8');
      fs.writeFileSync(p, body);
      expect(du._ensurePs1Bom(p)).toBe('added');
      const after = fs.readFileSync(p);
      expect(after.slice(0, 3).equals(BOM)).toBe(true);
      expect(after.slice(3).equals(body)).toBe(true);
      expect(du._ensurePs1Bom(p)).toBe('ok');
      expect(fs.readFileSync(p).length).toBe(body.length + 3);
      expect(du._ensurePs1Bom(path.join(dir, 'none.ps1'))).toBe('missing');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('daemon-updater: PC 의 .ps1 을 BOM 없이 쓰는 줄이 없다', () => {
    const src = read('src/daemon-updater.js').toString('utf8');
    const lines = src.split(/\r?\n/).filter(l => /writeFileSync\([^)]*(ps1|wdRepairPath|sdPath|orbitPs1)/i.test(l));
    for (const l of lines) expect(l).toMatch(/_ps1BomBytes|_writePs1Bom|wdBytes|sdBytes/);
  });

  test.each(['setup/install.ps1', 'setup/clean-install.ps1'])('%s: .ps1 쓰기는 모두 BOM(UTF8Encoding $true)', (rel) => {
    const src = read(rel).toString('utf8');
    const lines = src.split(/\r?\n/).filter(l => /WriteAllText\(\s*\$(OutPath|sdExist|codeSyncPs1|wdLoopPath)\b/.test(l));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      if (/\$utf8\)/.test(l)) continue; // clean-install Write-GuardianScript: $utf8 = UTF8Encoding($true) (아래에서 확인)
      expect(l).toMatch(/UTF8Encoding\]?::new\(\$true\)|UTF8Encoding\(\$true\)/);
    }
    if (/\$utf8\)/.test(src)) expect(src).toMatch(/\$utf8 = New-Object System\.Text\.UTF8Encoding\(\$true\)/);
  });
});

const winOnly = process.platform === 'win32' ? describe : describe.skip;
winOnly('PowerShell 5.1 Parser (Windows 전용)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-ps1enc-'));
  afterAll(() => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} });

  // $Mode: '949' = BOM 떼고 코드페이지 949 로 디코드해 ParseInput (로캘 무관하게 한글 Windows 재현) / 'file' = ParseFile(실제 바이트)
  const checker = path.join(tmpDir, 'check.ps1');
  fs.writeFileSync(checker, '\uFEFF' + [
    'param([string]$Path, [string]$Mode)',
    '$e = $null; $t = $null',
    'if ($Mode -eq "949") {',
    '  $b = [IO.File]::ReadAllBytes($Path)',
    '  if ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF) { $b = $b[3..($b.Length - 1)] }',
    '  $txt = [Text.Encoding]::GetEncoding(949).GetString($b)',
    '  [void][System.Management.Automation.Language.Parser]::ParseInput($txt, [ref]$t, [ref]$e)',
    '} else {',
    '  [void][System.Management.Automation.Language.Parser]::ParseFile($Path, [ref]$t, [ref]$e)',
    '}',
    '"errors=$($e.Count)"',
    '$e | Select-Object -First 3 | ForEach-Object { "L$($_.Extent.StartLineNumber) $($_.ErrorId)" }',
  ].join('\r\n'), 'utf8');
  const ps = (args) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', checker, ...args], { windowsHide: true, timeout: 60000 }).toString().trim();

  test.each(WRITTEN_TEMPLATES)('%s: BOM 없이 949 로 읽어도 구문 오류 0', (rel) => {
    expect(ps(['-Path', path.join(ROOT, rel), '-Mode', '949'])).toBe('errors=0');
  }, 60000);

  test.each([...WRITTEN_TEMPLATES, ...DOWNLOADED_SCRIPTS])('%s: 저장소 바이트 ParseFile 오류 0', (rel) => {
    expect(ps(['-Path', path.join(ROOT, rel), '-Mode', 'file'])).toBe('errors=0');
  }, 60000);

  test('고장 재현: 고치기 전 템플릿(c7cc1b6, 10-21 판)을 BOM 없이 949 로 읽으면 오류가 난다(검사기 자체 확인)', () => {
    let old = null;
    try { old = execFileSync('git', ['show', 'c7cc1b6:setup/guardian-start-daemon.ps1'], { cwd: ROOT, windowsHide: true }); } catch {}
    if (!old) return; // 얕은 체크아웃이면 건너뜀
    const p = path.join(tmpDir, 'old-start-daemon.ps1');
    fs.writeFileSync(p, old);
    expect(ps(['-Path', p, '-Mode', '949'])).not.toBe('errors=0');
  }, 60000);

  test('daemon-updater 가 실제로 쓴 바이트 ParseFile 오류 0', () => {
    const du = require('../../src/daemon-updater');
    for (const name of ['guardian-start-daemon.ps1', 'guardian-watchdog.ps1']) {
      const p = path.join(tmpDir, 'du-' + name);
      fs.writeFileSync(p, du._renderGuardianScript(name, { __ORBIT_REMOTE__: 'https://example.test', __ORBIT_DIR__: 'C:\\x\\mindmap-viewer', __NODE_EXE__: 'C:\\node.exe' }));
      expect(ps(['-Path', p, '-Mode', 'file'])).toBe('errors=0');
    }
  }, 60000);

  test.each(['setup/install.ps1', 'setup/clean-install.ps1'])('%s Write-GuardianScript 가 실제로 쓴 바이트: BOM + ParseFile 오류 0', (rel) => {
    const src = read(rel).toString('utf8').replace(/^\uFEFF/, '');
    const start = src.indexOf('function Write-GuardianScript');
    expect(start).toBeGreaterThanOrEqual(0);
    const next = src.indexOf('\nfunction ', start + 10);
    const fnText = src.slice(start, next > 0 ? next : undefined);
    const outs = WRITTEN_TEMPLATES.map(t => path.join(tmpDir, rel.replace(/\W/g, '_') + '-' + path.basename(t)));
    const runner = path.join(tmpDir, 'runner-' + rel.replace(/\W/g, '_') + '.ps1');
    fs.writeFileSync(runner, '\uFEFF' + [
      '$ErrorActionPreference = "Stop"',
      `$DIR = '${ROOT.replace(/'/g, "''")}'`,
      '$REMOTE = "https://example.test"',
      'function Log([string]$m) {}',
      'function Read-OrbitScriptUtf8([string]$p) { [IO.File]::ReadAllText($p, [Text.Encoding]::UTF8) }',
      'function Test-OrbitScriptContent([string]$c) { return [bool]$c }',
      fnText,
      ...WRITTEN_TEMPLATES.map((t, i) => `[void](Write-GuardianScript '${path.basename(t)}' '${outs[i].replace(/'/g, "''")}' @{ '__ORBIT_REMOTE__' = 'https://example.test'; '__ORBIT_DIR__' = 'C:\\x'; '__NODE_EXE__' = 'C:\\node.exe' })`),
    ].join('\r\n'), 'utf8');
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', runner], { windowsHide: true, timeout: 60000 });
    for (const o of outs) {
      const b = fs.readFileSync(o);
      expect(hasBom(b)).toBe(true);
      expect(hasBom(b.slice(3))).toBe(false);
      expect(ps(['-Path', o, '-Mode', 'file'])).toBe('errors=0');
    }
  }, 90000);
});

module.exports = { cp949SwallowedNewlines };
