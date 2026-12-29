import os,re,sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
d=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell"
for fn in sorted(os.listdir(d)):
    if not fn.endswith(".bin"): continue
    b=open(os.path.join(d,fn),"rb").read()
    for n in (b"Authentication Error",b"Unknown error",b"auth-client",b"Authentication"):
        i=b.find(n)
        if i>=0:
            print("="*80); print(fn,"needle",n,"@0x%X"%i)
            seg=b[max(0,i-1200):i+1500]
            for m in re.finditer(rb'[ -~]{5,200}',seg): print("   ",m.group().decode("latin1"))
