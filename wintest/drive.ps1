Add-Type 'using System;using System.Runtime.InteropServices;public static class I{[DllImport("user32.dll")]public static extern void keybd_event(byte v,byte s,uint f,UIntPtr x);[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();[DllImport("user32.dll")]public static extern uint MapVirtualKey(uint c,uint t);
public static void K(byte v){byte s=(byte)MapVirtualKey(v,0);keybd_event(v,s,0,UIntPtr.Zero);System.Threading.Thread.Sleep(20);keybd_event(v,s,2,UIntPtr.Zero);}
public static void C(int x,int y){SetCursorPos(x,y);System.Threading.Thread.Sleep(30);mouse_event(2,0,0,0,UIntPtr.Zero);System.Threading.Thread.Sleep(20);mouse_event(4,0,0,0,UIntPtr.Zero);}}'
if (-not [Console]::NumberLock) { [I]::K(0x90) }
Write-Output "up"
while (($l=[Console]::In.ReadLine()) -ne $null) { $p=$l.Split(' '); if ($p[0] -eq 'k') { [I]::K([byte]$p[1]) } elseif ($p[0] -eq 'c') { [I]::C([int]$p[1],[int]$p[2]) }; Write-Output "ok" }
