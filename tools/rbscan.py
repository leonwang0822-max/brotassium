import os,sys,re,struct,json,collections
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
d=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_roblox"
idx=json.load(open(os.path.join(d,"index.json")))
needles=[b"potassium",b"Potassium",b"getgenv",b"identifyexecutor",b"hookfunction",b"Luau",b"luau_",b"auth-3430394859384",b"Kepavll",b"scriptblox"]
interesting=[]
for e in idx:
    p=os.path.join(d,e["file"]); b=open(p,"rb").read()
    hits={n.decode():b.find(n) for n in needles if b.find(n)>=0}
    if hits:
        interesting.append((e["size"],e["file"],hits))
which=[b"getgenv",b"identifyexecutor",b"hookfunction"]
interesting.sort(key=lambda x:-len(x[2]))
for sz,fn,h in interesting[:40]:
    print("%10d %-52s %s"%(sz,fn,h))
