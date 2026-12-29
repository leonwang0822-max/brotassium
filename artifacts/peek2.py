import sys,os,re
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
p=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell\shell_00007FF730CBD000_00B8E000_R.bin"
b=open(p,"rb").read()
print("size",len(b))
for off in (0x2C8425,0x3A9C9A,0x5D628E,0x6186B8,0x5E7A35):
    print("="*70,"0x%X"%off)
    seg=b[max(0,off-200):off+200]
    print(seg.decode("latin1").replace("\x00","."))
