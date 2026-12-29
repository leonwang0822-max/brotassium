import os,re,sys,json
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
root=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis"
dumps=[("shell",os.path.join(root,"dump_shell")),("renderer",os.path.join(root,"dump_renderer"))]
outdir=os.path.join(root,"carve"); os.makedirs(outdir,exist_ok=True)
# Carve large printable-ASCII blobs (JS/CSS/HTML) and large UTF-16 blobs
def printable_ratio(b):
    if not b: return 0
    ok=sum(1 for c in b[:200000] if 9<=c<=13 or 32<=c<127)
    return ok/min(len(b),200000)
results=[]
for tag,d in dumps:
    for fn in sorted(os.listdir(d)):
        if not fn.endswith(".bin"): continue
        p=os.path.join(d,fn)
        b=open(p,"rb").read()
        # find JS-ish anchors
        for anchor in [b"<!DOCTYPE html", b"<!doctype html", b'"use strict"', b"function ", b"const ", b"import ", b"__TAURI_INTERNALS__", b"tauri://"]:
            pass
        # chunk scan: split into 1MB windows, find windows with high printable ratio
        W=1<<20
        for off in range(0,len(b),W):
            chunk=b[off:off+W]
            r=printable_ratio(chunk)
            if r>0.85 and len(chunk)>60000:
                # find JS/HTML/CSS signature
                head=chunk[:4000]
                sig=[]
                for name,pat in [("html",rb"<html|<!DOCTYPE"),("js",rb"function |=>|const |let |require\("),("css",rb"\{[^}]*:[^}]*;\s*\}")]:
                    if re.search(pat,head,re.I): sig.append(name)
                results.append({"dump":tag,"file":fn,"off":off,"len":len(chunk),"ratio":round(r,3),"sig":sig})
print("candidate windows:",len(results))
from collections import Counter
print(Counter([tuple(r["sig"]) for r in results]).most_common(12))
json.dump(results,open(os.path.join(root,"carve_candidates.json"),"w"),indent=1)
# dump top candidates
picked=[r for r in results if r["sig"]]
picked.sort(key=lambda r:-r["len"])
for i,r in enumerate(picked[:40]):
    p=os.path.join(dumps[0][1] if r["dump"]=="shell" else dumps[1][1], r["file"])
    with open(p,"rb") as f:
        f.seek(r["off"]); data=f.read(r["len"])
    # trim to printable run
    s=0
    while s<len(data) and not (9<=data[s]<=13 or 32<=data[s]<127): s+=1
    e=len(data)
    while e>s and not (9<=data[e-1]<=13 or 32<=data[e-1]<127): e-=1
    name="%02d_%s_%s_%08X_%s"%(i,r["dump"],"_".join(r["sig"]),r["off"],r["file"][14:22])
    open(os.path.join(outdir,name+".txt"),"wb").write(data[s:e])
    print("  %-60s %8d bytes  %s"%(name,len(data[s:e]),r["sig"]))
