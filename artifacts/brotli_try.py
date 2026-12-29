import sys,os,re,brotli
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
p=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell\shell_00007FF730CBD000_00B8E000_R.bin"
b=open(p,"rb").read()
outdir=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\assets"
os.makedirs(outdir,exist_ok=True)
names=[b"/assets/index-DRZeOjJV.js",b"/assets/webview-BnvROuOO.js",b"/assets/editor.worker-DyuDvpVp.js",b"/assets/index-RbXbFe2B.css"]
for n in names:
    i=b.find(n)
    if i<0: print(n,"not found"); continue
    off=i+len(n)
    ok=None; res=None
    for skip in range(0,4):
        for delta in range(-1,3):
            try:
                d=brotli.decompress(b[off+skip: off+skip+ (len(b)-off-skip)])
                ok=(skip,delta); res=d; break
            except Exception as e:
                pass
        if res: break
    if not res:
        # try streaming decompress which tolerates trailing garbage
        try:
            dec=brotli.Decompressor(); 
            res=None
            for chunk_start in range(0,3):
                try:
                    dc=brotli.Decompressor()
                    res=dc.process(b[off+chunk_start:])
                    if res: break
                except Exception as e:
                    last=e
        except Exception as e:
            pass
    if res:
        name=n.split(b"/")[-1].decode()
        fn=os.path.join(outdir,name)
        open(fn,"wb").write(res)
        print("%-30s at 0x%X  decompressed=%d  head=%s"%(name,off,len(res),res[:80]))
    else:
        print("%-30s at 0x%X  brotli failed"%(n.decode(),off))
