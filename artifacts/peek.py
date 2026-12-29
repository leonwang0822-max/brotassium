import os,re,sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
root=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis"
d=os.path.join(root,"dump_renderer")
fn="renderer_000001CB01000000_01200000_RW.bin"
b=open(os.path.join(d,fn),"rb").read()
for off in (0x5CE794,0xDB0D4,0x1345DA,0xBC045E):
    print("="*100); print("offset 0x%X"%off)
    print(b[max(0,off-600):off+900].decode("latin1").replace("\x00",""))
