import os,sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
d=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell"
for need in ("Unknown error","Authentication Error","Authentication"):
    w=need.encode("utf-16le")
    print("###",need)
    for fn in sorted(os.listdir(d)):
        if not fn.endswith(".bin"): continue
        b=open(os.path.join(d,fn),"rb").read()
        i=b.find(w)
        if i>=0: print("  ",fn,"@0x%X"%i)
