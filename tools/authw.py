import sys,re
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
f=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell\shell_00000291CA810000_00153000_R.bin"
b=open(f,"rb").read()
base=0x291CA810000
def ana(o,span=400):
    seg=b[max(0,o-span):o+span]
    print("  ascii:",repr(seg.decode("latin1"))[:600])
    print("  utf16:",repr(seg.decode("utf-16le","replace"))[:600])
for label,off in [("Authentication(0x74F66)",0x74F66),("Unknown16(0xB67CC)",0xB67CC)]:
    print("="*80,label," VA=0x%X"%(base+off))
    ana(off)
