import os,re,sys,json,collections
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
d=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_injector"
keys=[b"potassium.pro",b"auth-",b"Bearer",b"license",b"hwid",b"Unknown error",b"Authentication",b"token",b"session",b"login",
      b"Hyperion",b"inject",b"manualmap",b"ManualMap",b"LdrLoadDll",b"queueuserapc",b"SetWindowsHookEx",b"CreateRemoteThread",
      b"luau",b"Luau",b"roblox",b"Roblox",b"Unable to",b"failed",b"Failed",b"error",b"Error",b"admin",b"Admin",b"expire",b"subscription"]
hits=collections.defaultdict(list)
for fn in sorted(os.listdir(d)):
    if not fn.endswith(".bin"): continue
    b=open(os.path.join(d,fn),"rb").read()
    for k in keys:
        i=b.find(k)
        if i>=0: hits[k.decode()].append((fn,i))
for k in keys:
    kk=k.decode(); v=hits.get(kk)
    if v:
        print("%-16s %d files e.g. %s"%(kk,len(v),v[0]))
print("\n=== human-readable strings mentioning auth/error ===")
pat=re.compile(rb'[ -~]{8,160}')
seen=set()
for fn in sorted(os.listdir(d)):
    if not fn.endswith(".bin"): continue
    b=open(os.path.join(d,fn),"rb").read()
    for m in pat.finditer(b):
        s=m.group().decode("latin1")
        ls=s.lower()
        if any(w in ls for w in ("potassium.pro","auth","unknown error","hyperlink","inject fail","attach","session","expired","licen","hwid","unauthor","forbidden","banned","trial")):
            if s not in seen:
                seen.add(s); print("[%s+0x%X] %s"%(fn[4:12],m.start(),s))
    if len(seen)>400: break
