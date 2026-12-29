import ctypes,ctypes.wintypes as wt,sys,subprocess,json
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
k32=ctypes.WinDLL("kernel32",use_last_error=True)
class PE32(ctypes.Structure):
    _fields_=[("cb",wt.DWORD)]
# query image path via QueryFullProcessImageNameW
k32.OpenProcess.restype=wt.HANDLE
k32.OpenProcess.argtypes=[wt.DWORD,wt.BOOL,wt.DWORD]
PROCESS_QUERY_LIMITED=0x1000
k32.QueryFullProcessImageNameW.argtypes=[wt.HANDLE,wt.DWORD,wt.LPWSTR,ctypes.POINTER(wt.DWORD)]
def imgpath(pid):
    h=k32.OpenProcess(PROCESS_QUERY_LIMITED,False,pid)
    if not h: return None
    b=ctypes.create_unicode_buffer(1024); n=wt.DWORD(1024)
    ok=k32.QueryFullProcessImageNameW(h,0,b,ctypes.byref(n))
    ctypes.windll.kernel32.CloseHandle(h)
    return b.value if ok else None
for pid in (13408,13976,14232,48240,33576):
    print(pid, imgpath(pid))
