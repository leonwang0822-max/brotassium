import sys,os,re,json,struct
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
p=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell\shell_00007FF730CBD000_00B8E000_R.bin"
b=open(p,"rb").read()
print("size",len(b))
# 1) which asset names and where
for a in [b"index-DRZeOjJV.js",b"webview-BnvROuOO.js",b"editor.worker-DyuDvpVp.js",b"index-RbXbFe2B.css",b".woff2"]:
    i=b.find(a); print(a.decode(),"->",("0x%X"%i) if i>=0 else "--")
# 2) gather unique strings in rdata
strs=re.findall(rb'[\x20-\x7e]{6,400}',b)
print("strings:",len(strs))
keys=["api.potassium","auth","login","token","license","hwid","session","subscription","discord","files.potassium","telemetry","chat.potassium","worker","inject","attach","beta","admin","key","expire","uid","user"]
seen=set()
out=[]
for s in strs:
    t=s.decode("latin1")
    if any(k in t.lower() for k in keys) and t not in seen:
        seen.add(t); out.append(t)
print("interesting unique:",len(out))
for t in out[:400]: print("  ",t[:200])
open(r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\shell_rdata_strings.txt","w",encoding="utf-8",errors="replace").write("\n".join(seen))
