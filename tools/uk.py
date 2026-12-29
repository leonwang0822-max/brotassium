import os,re,sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
d=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell"
# find MessageBoxA import usage / "Unknown error" narrow string and neighboring pairs
for fn in sorted(os.listdir(d)):
    if not fn.endswith(".bin"): continue
    b=open(os.path.join(d,fn),"rb").read()
    if b"Unknown error" in b:
        for m in re.finditer(rb'Unknown error',b):
            i=m.start()
            print("="*80); print(fn,"@0x%X"%i)
            print(repr(b[max(0,i-80):i+80]))
