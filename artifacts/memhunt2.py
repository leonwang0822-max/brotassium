import os,re,sys,json,collections
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
root=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis"
targets=[os.path.join(root,"dump_shell"),os.path.join(root,"dump_renderer")]
pat_list={
 "http_url":re.compile(rb'https?://[a-zA-Z0-9._~:/?#\[\]@!$&\'()*+,;=%-]{6,140}'),
 "potassium_host":re.compile(rb'[a-zA-Z0-9-]{1,40}\.potassium\.pro'),
 "ws_url":re.compile(rb'wss?://[a-zA-Z0-9._~:/?#\[\]@!$&\'()*+,;=%-]{6,140}'),
 "tauri_ipc":re.compile(rb'ipc\.localhost/[A-Za-z0-9_%/|:.\-]{2,60}'),
 "jsfile":re.compile(rb'(?:/assets/|/static/)[A-Za-z0-9_\-\.]+\.(?:js|css|html|wasm)'),
}
found=collections.defaultdict(collections.Counter)
where=collections.defaultdict(set)
for d in targets:
    for fn in os.listdir(d):
        if not fn.endswith(".bin"): continue
        p=os.path.join(d,fn)
        b=open(p,"rb").read()
        for k,pat in pat_list.items():
            for m in pat.finditer(b):
                s=m.group().decode('latin1',errors='replace')
                found[k][s]+=1; where[k].add((os.path.basename(d),m.start()))
for k in pat_list:
    c=found[k]
    print("="*90); print(k, "unique=%d total=%d"%(len(c),sum(c.values())))
    for s,n in c.most_common(120):
        print("   %4d  %s"%(n,s))
out={k:{"counts":dict(found[k]),"locs":sorted([list(x) for x in where[k]])[:400]} for k in pat_list}
json.dump(out,open(os.path.join(root,"mem_findings2.json"),"w",encoding="utf-8"),indent=1)
