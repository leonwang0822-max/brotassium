import sys,time
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
import ctypes, ctypes.wintypes as wt
user32=ctypes.WinDLL("user32",use_last_error=True)
u32=user32
# enumerate top windows of Potassium
EnumWindows=user32.EnumWindows
EnumWindowsProc=ctypes.WINFUNCTYPE(wt.BOOL,wt.HWND,wt.LPARAM)
def title(h):
    n=user32.GetWindowTextLengthW(h); b=ctypes.create_unicode_buffer(n+1); user32.GetWindowTextW(h,b,n+1); return b.value
def cls(h):
    b=ctypes.create_unicode_buffer(256); user32.GetClassNameW(h,b,256); return b.value
out=[]
@EnumWindowsProc
def cb(h,l):
    t=title(h)
    if t and ("Potassium" in t or "injection" in t.lower()):
        pid=wt.DWORD(); user32.GetWindowThreadProcessId(h,ctypes.byref(pid))
        out.append((h,pid.value,cls(h),t))
    return True
EnumWindows(cb,0)
for h,pid,c,t in out: print("hwnd=%d pid=%d class=%s title=%r"%(h,pid,c,t))
