import os,re,sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
d=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\blobs"
keys=[b"__TAURI",b"ipc.localhost",b"potassium",b"license",b"hwid",b"auth-3",b"discord",b"invoke(",b"externalLink",b"session",b"Redux",b"zustand",b"scriptblox",b"ScriptBlox",b"key_system",b"getkey",b"luau",b"Luau",b"CodeMirror",b"monaco"]
for fn in sorted(os.listdir(d)):
    p=os.path.join(d,fn); b=open(p,"rb").read()
    hits={k.decode():b.count(k) for k in keys if b.count(k)}
    if hits: print("%-45s %9d %s"%(fn,len(b),hits))
