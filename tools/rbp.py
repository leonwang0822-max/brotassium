import os,sys,re
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
d=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_roblox"
pats=["potassium","Potassium","auth-3430394859384","potassium.pro","getgenv","Luau::","Hyperion"]
for fn in sorted(os.listdir(d)):
    if not fn.endswith(".bin"): continue
    b=open(os.path.join(d,fn),"rb").read()
    for pt in ["potassium.pro","auth-3430394859384","Potassium.dll","Kepav"]:
        i=b.find(pt.encode())
        if i>=0: print(fn,"|",pt,"@0x%X"%i, repr(b[max(0,i-40):i+60]))
