import sys,re,os
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
f=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_injector\inj_00007FFC8B67C000_00200000_R.bin"
b=open(f,"rb").read()
print("size",len(b))
for needle in (b"auth-",b"license",b"Authentication",b"expire",b"subscription",b"potassium.pro",b"Bearer"):
    i=b.find(needle)
    if i>=0:
        print("="*80); print(needle.decode(),"@0x%X"%i)
        seg=b[max(0,i-350):i+650]
        for m in re.finditer(rb'[ -~]{4,300}',seg): print("   ",m.group().decode("latin1"))
