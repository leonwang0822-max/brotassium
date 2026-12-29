import sys,os,zlib,bz2,lzma,brotli
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
try:
    import zstandard as zstd
except ImportError:
    zstd=None
p=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell\shell_00007FF730CBD000_00B8E000_R.bin"
b=open(p,"rb").read()
names=[b"/assets/index-DRZeOjJV.js",b"/assets/index-RbXbFe2B.css",b"/assets/webview-BnvROuOO.js"]
def pr(d):
    s=d[:200000]; ok=sum(1 for c in s if 9<=c<=13 or 32<=c<127); return ok/max(1,len(s))
for n in names:
    i=b.find(n); off=i+len(n)
    print("="*70,n.decode(),"body at 0x%X"%off, "first bytes:",b[off:off+8].hex())
    cands=[]
    for skip in range(0,3):
        body=b[off+skip:off+skip+30_000_000]
        # zlib raw deflate both
        for wb,name in ((15,"zlib15"),(-15,"deflate-raw"),(31,"gzip")):
            try:
                d=zlib.decompressobj(wb); out=d.decompress(body[:8_000_000])
                if out and len(out)>1000: cands.append((name,skip,len(out),pr(out),out[:40]))
            except Exception: pass
        try:
            out=lzma.decompress(body[:8_000_000])
            if out and len(out)>1000: cands.append(("lzma",skip,len(out),pr(out),out[:40]))
        except Exception: pass
        try:
            dc=brotli.Decompressor(); out=dc.process(body[:8_000_000])
            if out and len(out)>1000: cands.append(("brotli",skip,len(out),pr(out),out[:40]))
        except Exception: pass
        if zstd:
            try:
                dc=zstd.ZstdDecompressor().decompressobj(); out=dc.decompress(body[:8_000_000])
                if out and len(out)>1000: cands.append(("zstd",skip,len(out),pr(out),out[:40]))
            except Exception: pass
    for c in cands: print("   ",c[0],"skip=%d"%c[1],"size=%d"%c[2],"print=%.2f"%c[3],c[4])
    if not cands: print("    none")
