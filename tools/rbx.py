import os,re,sys,json
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
d=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_roblox"
idx=json.load(open(os.path.join(d,"index.json")))
need=[b"executor",b"getgenv",b"getrawmetatable",b"checkcaller",b"firetouchinterest",b"Kepav",b"could not be injected",b"Injection",b"injection failed",b"manual map",b"ManualMap",b"SetThreadContext"]
# search RWX/private exec regions
for e in idx:
    if e["size"] > 40_000_000: continue
    prot=e["protect"]
    if not ("X" in prot): continue
    p=os.path.join(d,e["file"]); b=open(p,"rb").read()
    hits={}
    for n in need:
        i=b.find(n)
        if i>=0: hits[n.decode()]=i
    if hits: print("%10d %-46s %-8s %s"%(e["size"],e["file"],prot,hits))
