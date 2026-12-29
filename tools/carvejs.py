import os,re,sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
root=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis"
p=os.path.join(root,"dump_renderer","renderer_000001CB01000000_01200000_RW.bin")
b=open(p,"rb").read()
print("size",len(b))
# Find the run that contains 0x6E6xxx
anchor=7236304
# expand to printable run boundaries but allow JS chars only
jsok=set(range(32,127))|{9,10,13}
def run_bounds(b,a,maxback=4_000_000):
    s=a
    while s>max(0,a-maxback) and b[s-1] in jsok: s-=1
    e=a
    while e<len(b) and b[e] in jsok: e+=1
    return s,e
s,e=run_bounds(b,anchor)
print("run 0x%X-0x%X len=%d"%(s,e,e-s))
# also expand forward aggressively through alternating printable/utf8
chunk=b[s:e]
open(os.path.join(root,"app_bundle_raw.js"),"wb").write(chunk)
print(chunk[:300].decode("latin1"))
print("...")
print(chunk[-300:].decode("latin1"))
