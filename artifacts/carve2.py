import os,re,json,sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
root=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis"
outdir=os.path.join(root,"carved"); os.makedirs(outdir,exist_ok=True)
jsok=set(range(32,127))|{9,10,13}
manifest=[]
for tag,d in [("shell",os.path.join(root,"dump_shell")),("renderer",os.path.join(root,"dump_renderer"))]:
    for fn in sorted(os.listdir(d)):
        if not fn.endswith(".bin"): continue
        b=open(os.path.join(d,fn),"rb").read()
        n=len(b); i=0
        while i<n:
            if b[i] in jsok:
                s=i
                while i<n and b[i] in jsok: i+=1
                if i-s>=3000:
                    data=b[s:i]
                    ratio=sum(1 for c in data if c in jsok)/len(data)
                    txt=data.decode("latin1")
                    score=sum(k in txt for k in ("function","const ","=>","return","export","class ","invoke","await","async"))
                    if score>=2:
                        manifest.append({"tag":tag,"file":fn,"off":s,"len":len(data),"score":score,"head":txt[:120]})
            else:
                i+=1
manifest.sort(key=lambda m:(-m["len"]))
print("carved:",len(manifest))
for i,m in enumerate(manifest[:60]):
    name="%s_%s_%08X_%d.js"%(m["tag"],m["file"][:20],m["off"],m["len"])
    open(os.path.join(outdir,name),"wb").write(open(os.path.join(root,"dump_"+m["tag"],m["file"]),"rb").read()[m["off"]:m["off"]+m["len"]])
    print("%-58s %8d score=%d %s"%(name,m["len"],m["score"],m["head"].replace("\n"," ")[:70]))
json.dump(manifest,open(os.path.join(root,"carved_manifest.json"),"w"),indent=1)
