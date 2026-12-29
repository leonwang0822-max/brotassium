import sys,re,struct
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
p=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell\shell_00007FF730CBD000_00B8E000_R.bin"
b=open(p,"rb").read()
i=b.find(b"/assets/index-DRZeOjJV.js")
print("anchor 0x%X"%i)
print("--- raw bytes around anchor (hex) ---")
seg=b[i-64:i+96]
print(seg.hex(' '))
print("--- tail of asset name onwards, as ascii ---")
print(b[i:i+400].decode("latin1").replace("\x00","."))
# look for a table of entries: many '/assets/...' names in sequence
names=[m.start() for m in re.finditer(rb'/assets/[A-Za-z0-9_\-]+\.(?:js|css)',b)]
print("\nasset name occurrences:",len(names))
for o in names[:60]:
    print("  0x%X  %s"%(o,b[o:o+70].split(b'\x00')[0].decode("latin1")))
