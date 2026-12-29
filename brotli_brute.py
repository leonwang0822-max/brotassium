import sys,os,brotli,re
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
p=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell\shell_00007FF730CBD000_00B8E000_R.bin"
b=open(p,"rb").read()
outdir=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\assets"
os.makedirs(outdir,exist_ok=True)
names=[b"/assets/index-DRZeOjJV.js",b"/assets/webview-BnvROuOO.js",b"/assets/editor.worker-DyuDvpVp.js",b"/assets/index-RbXbFe2B.css"]
def printable_ratio(d):
    if not d: return 0
    s=d[:300000]
    ok=sum(1 for c in s if 9<=c<=13 or 32<=c<127 or c>=0xC2 and False)
    return ok/len(s)
for n in names:
    base=b.find(n)
    if base<0: print("miss",n); continue
    name_end=base+len(n)
    best=None
    for off in range(name_end,name_end+4000):
        try:
            dc=brotli.Decompressor()
            out=dc.process(b[off:off+40_000_000])
        except Exception:
            continue
        if out and len(out)>2000:
            pr=printable_ratio(out)
            if pr>0.85:
                best=(off,len(out),pr,out); break
    if best:
        off,ln,pr,out=best
        fn=os.path.join(outdir,n.split(b"/")[-1].decode())
        open(fn,"wb").write(out)
        print("OK  %-30s body@0x%X (+%d) size=%d printable=%.2f head=%s"%(n.decode(),off,off-name_end,ln,pr,out[:60]))
    else:
        print("FAIL %-30s"%n.decode())
