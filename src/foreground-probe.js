'use strict';
/**
 * foreground-probe.js — 진짜 맨 앞 창(GetForegroundWindow)과 "비밀번호 칸인지"만 읽는다.
 *
 * 왜: keyboard-watcher 는 "켜진 뒤 CPU 를 가장 많이 쓴 프로그램"을 지금 쓰는 창으로 기록해
 *     엑셀에서 친 내용이 다른 프로그램 이름으로 남고, 개인정보 게이트도 엉뚱한 창으로 판정했다.
 * 방법: 상주 win-shell 재사용(새 프로세스·창 없음, COM New-Object 없음). 칸의 값은 읽지 않는다.
 *   결과 0=아님, 1=비밀번호 칸, 2=브라우저인데 못 읽음(이때는 숫자패드를 기록하지 않는다)
 *   비밀번호 칸 = 일반 프로그램은 Edit 컨트롤의 ES_PASSWORD, 브라우저는 UIA IsPassword.
 */
const PS = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; if (-not ('OrbitFgNow' -as [type])) { Add-Type -TypeDefinition 'using System;using System.Text;using System.Runtime.InteropServices;public static class OrbitFgNow{"
  + "[StructLayout(LayoutKind.Sequential)]public struct G{public int s;public int f;public IntPtr a;public IntPtr focus;public IntPtr c;public IntPtr m;public IntPtr v;public IntPtr r;public int x1;public int y1;public int x2;public int y2;}"
  + "[DllImport(\"user32.dll\")]public static extern IntPtr GetForegroundWindow();"
  + "[DllImport(\"user32.dll\",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr h,StringBuilder s,int n);"
  + "[DllImport(\"user32.dll\",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder s,int n);"
  + "[DllImport(\"user32.dll\")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);"
  + "[DllImport(\"user32.dll\")]static extern bool GetGUIThreadInfo(uint t,ref G g);"
  + "[DllImport(\"user32.dll\")]static extern int GetWindowLong(IntPtr h,int i);"
  + "public static string Title(IntPtr h){var b=new StringBuilder(512);GetWindowText(h,b,512);return b.ToString();}"
  + "public static bool Pw(uint t){var g=new G();g.s=Marshal.SizeOf(g);if(!GetGUIThreadInfo(t,ref g)||g.focus==IntPtr.Zero)return false;var b=new StringBuilder(128);GetClassName(g.focus,b,128);return b.ToString().ToUpper().Contains(\"EDIT\")&&(GetWindowLong(g.focus,-16)&0x20)!=0;}}' }; "
  + "$h=[OrbitFgNow]::GetForegroundWindow(); if ($h -ne [IntPtr]::Zero) { [uint32]$fp=0; $ft=[OrbitFgNow]::GetWindowThreadProcessId($h,[ref]$fp); $fn=''; try { $fn=(Get-Process -Id $fp -ErrorAction Stop).ProcessName } catch {}; "
  + "$pw=0; if ([OrbitFgNow]::Pw($ft)) { $pw=1 } elseif ($fn -match '^(chrome|msedge|whale|brave|firefox)$') { try { Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $pw=[int][System.Windows.Automation.AutomationElement]::FocusedElement.Current.IsPassword } catch { $pw=2 } }; "
  + "$fn + [char]9 + $pw + [char]9 + ([OrbitFgNow]::Title($h) -replace '[\\t\\r\\n]',' ') }";

function parse(out) {
  const p = String(out || '').split(/\r?\n/).pop().split('\t');
  if (p.length < 3 || !p[0].trim()) return null;
  return { app: p[0].trim(), password: p[1].trim() === '1', unknown: p[1].trim() === '2', title: p.slice(2).join(' ').trim() };
}

let _ws = null, _wsTried = false;
function _shell() {
  if (!_wsTried) { _wsTried = true; try { _ws = require('./win-shell'); } catch { _ws = null; } }
  return _ws;
}
function available() {
  if (process.platform !== 'win32') return false;
  const ws = _shell();
  return !!(ws && ws.isAvailable && ws.isAvailable());
}
/** @returns {Promise<{app,password,unknown,title}|null>} 못 읽으면 null (throw 안 함) */
function query(timeoutMs = 4000) {
  if (!available()) return Promise.resolve(null);
  return Promise.resolve(_shell().exec(PS, timeoutMs)).then(parse).catch(() => null);
}

module.exports = { available, query, parse, PS };
