import os,re,sys,json
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
root=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis"
outdir=os.path.join(root,"blobs"); os.makedirs(outdir,exist_ok=True)
ok=bytes(range(32,127))+b"\t\n\r\x0b\x0c"
okset=set(ok)
def runs(b,minlen=20000):
    res=[];start=None
    for i,c in enumerate(b):
        if c in okset:
            if start is None: start=i
        else:
            if start is not None and i-start>=minlen: res.append((start,i))
            start=None
    if start is not None and len(b)-start>=minlen: res.append((start,len(b)))
    return res
manifest=[]
for tag,d in [("shell",os.path.join(root,"dump_shell")),("renderer",os.path.join(root,"dump_renderer"))]:
    for fn in sorted(os.listdir(d)):
        if not fn.endswith(".bin"): continue
        p=os.path.join(d,fn)
        b=open(p,"rb").read()
        for s,e in runs(b):
            data=b[s:e]
            if len(data)>8*1024*1024: continue
            head=data[:300].decode("latin1")
            kind="js" if re.search(r'function\s*\(|=>|\bconst\b|\bvar\b|export\s',head) else ("css" if re.search(r'\{\s*[a-z-]+\s*:',head) else ("html" if re.search(r'<html|<!DOCTYPE',head,re.I) else "text"))
            name="%s_%s_%08X_%d.%s"%(tag,fn[14:22],s,len(data),kind)
            open(os.path.join(outdir,name),"wb").write(data)
            manifest.append({"name":name,"dump":tag,"size":len(data),"kind":kind,"head":head[:120]})
manifest.sort(key=lambda m:-m["size"])
json.dump(manifest,open(os.path.join(root,"blobs_manifest.json"),"w"),indent=1)
print("blobs:",len(manifest))
for m in manifest[:25]:
    print("  %-40s %9d  %-5s %s"%(m["name"],m["size"],m["kind"],m["head"].replace("\n"," ")[:80]))
