# -*- coding: utf-8 -*-
"""pair-cam.py - 저장 전후 화면용 상주 캡처 (pair-capture.js 가 자식으로 띄움)

- 정해진 프로그램(기본 nenova)이 맨 앞일 때만, 그 창만 찍어 메모리에 최근 8장까지 둔다.
- 파일은 save 명령을 받은 전후 한 쌍만 쓴다. 네트워크는 쓰지 않는다.
- 한 줄 JSON 명령(stdin) -> 한 줄 JSON 답(stdout). 부모가 죽으면(stdin 끝) 스스로 끝난다.
"""
import collections
import io
import json
import os
import sys
import time

from PIL import Image, ImageChops, ImageGrab

KEEP = 8


def _user32():
    import ctypes
    from ctypes import wintypes
    u = ctypes.windll.user32
    u.GetForegroundWindow.restype = wintypes.HWND
    u.GetAncestor.restype = wintypes.HWND
    u.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
    u.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    u.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    return ctypes, wintypes, u


def init_windows():
    """배율이 다른 화면에서도 실제 픽셀로 찍고, 업무 프로그램보다 낮은 순위로 돈다."""
    if os.name != 'nt':
        return
    ctypes, _, u = _user32()
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            u.SetProcessDPIAware()
        except Exception:
            pass
    try:
        k = ctypes.windll.kernel32
        k.GetCurrentProcess.restype = ctypes.c_void_p
        k.SetPriorityClass(ctypes.c_void_p(k.GetCurrentProcess()), 0x4000)  # BELOW_NORMAL
    except Exception:
        pass


def grab_window(proc):
    """맨 앞 창의 주 창(대화상자면 그 주인 창)을 원본 크기로. (그림, 위에 뜬 창 있음). 대상 프로그램이 아니면 None."""
    ctypes, wintypes, u = _user32()
    h = u.GetForegroundWindow()
    if not h:
        return None
    pid = wintypes.DWORD()
    u.GetWindowThreadProcessId(h, ctypes.byref(pid))
    k = ctypes.windll.kernel32
    k.OpenProcess.restype = wintypes.HANDLE
    ph = k.OpenProcess(0x1000, False, pid.value)  # QUERY_LIMITED_INFORMATION
    if not ph:
        return None
    try:
        buf = ctypes.create_unicode_buffer(1024)
        n = wintypes.DWORD(1024)
        ok = k.QueryFullProcessImageNameW(wintypes.HANDLE(ph), 0, buf, ctypes.byref(n))
    finally:
        k.CloseHandle(wintypes.HANDLE(ph))
    if not ok or os.path.splitext(os.path.basename(buf.value))[0].lower() != proc:
        return None
    root = u.GetAncestor(h, 3) or h  # GA_ROOTOWNER
    r = wintypes.RECT()
    if not u.GetWindowRect(root, ctypes.byref(r)) or r.right - r.left < 200 or r.bottom - r.top < 150:
        return None
    im = ImageGrab.grab(bbox=(r.left, r.top, r.right, r.bottom), all_screens=True).convert('RGB')
    return im, root != h  # 두 번째 = 메시지 창 같은 것이 위에 떠 있음


def compare(a, b):
    """숫자 한 칸도 놓치지 않게 원본 픽셀로 비교. 크기가 다르면 비교하지 않는다."""
    if a.size != b.size:
        return {'sameSize': False}
    d = ImageChops.difference(a, b).convert('L').point(lambda p: 255 if p > 24 else 0)
    box = d.getbbox()
    return {'sameSize': True, 'diffPixels': d.histogram()[255], 'diffBox': list(box) if box else None}


class Cam:
    def __init__(self, proc, grab=grab_window):
        self.proc, self.grab_fn = proc.lower(), grab
        self.frames = collections.OrderedDict()  # id -> PNG bytes
        self.pins = set()

    def grab(self, fid):
        t0 = time.time()
        got = self.grab_fn(self.proc)
        t1 = time.time()
        if got is None:
            return {'ok': False, 'reason': 'not_target'}
        im, modal = got
        buf = io.BytesIO()
        im.save(buf, 'PNG', compress_level=1)
        self.frames[fid] = buf.getvalue()
        loose = [k for k in self.frames if k not in self.pins]
        for k in loose[:max(0, len(loose) - KEEP)]:
            del self.frames[k]
        return {'ok': True, 'modal': bool(modal), 't0': int(t0 * 1000), 't1': int(t1 * 1000), 'bytes': len(self.frames[fid]),
                'ms': int((time.time() - t0) * 1000), 'gone': [k for k in loose if k not in self.frames]}

    def save(self, before, after, path):
        a, b = self.frames.get(before), self.frames.get(after)
        if a is None or b is None:
            return {'ok': False, 'reason': 'frame_gone'}
        res = compare(Image.open(io.BytesIO(a)), Image.open(io.BytesIO(b)))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        for tag, data in (('before', a), ('after', b)):
            with open('%s-%s.png' % (path, tag), 'wb') as f:
                f.write(data)
        return dict(res, ok=True)

    def handle(self, c):
        cmd = c.get('cmd')
        if cmd == 'grab':
            return self.grab(c['frame'])
        if cmd == 'pin':
            self.pins.add(c['frame'])
            return {'ok': c['frame'] in self.frames}
        if cmd == 'unpin':
            self.pins.discard(c['frame'])
            return {'ok': True}
        if cmd == 'save':
            return self.save(c['before'], c['after'], c['path'])
        if cmd == 'clear':
            self.frames.clear()
            self.pins.clear()
            return {'ok': True}
        return {'ok': False, 'reason': 'unknown_cmd'}


def main(argv, grab=grab_window):
    cam = Cam(argv[0] if argv else 'nenova', grab)
    out = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', line_buffering=True)
    for line in io.TextIOWrapper(sys.stdin.buffer, encoding='utf-8'):
        try:
            c = json.loads(line)
        except ValueError:
            continue
        try:
            r = cam.handle(c)
        except Exception as e:  # 한 번 실패해도 계속
            r = {'ok': False, 'reason': type(e).__name__}
        out.write(json.dumps(dict(r, id=c.get('id'))) + '\n')
        out.flush()


if __name__ == '__main__':
    init_windows()
    main(sys.argv[1:])
