import os,re,sys,json,collections
root=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis"
targets=[os.path.join(root,"dump_shell"),os.path.join(root,"dump_renderer")]
pat_list={
 "http_url":re.compile(rb'https?://[a-zA-Z0-9._~:/?#\[\]@!$&\'()*+,;=%-]{6,120}'),
 "potassium_host":re.compile(rb'[a-zA-Z0-9-]{1,40}\.potassium\.pro'),
 "bearer":re.compile(rb'Bearer\s+[A-Za-z0-9\-_\.]{10,}'),
 "uuid":re.compile(rb'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'),
 "ws_url":re.compile(rb'wss?://[^\s"\'<>]{6,120}'),
 "html":re.compile(rb'<!DOCTYPE html|<html|<script',re.I),
 "jsident":re.compile(rb'__TAURI__|invoke\(|tauri://|ipc://|window\.__TAURI|__TAURI_INTERNALS__'),
}
found=collections.defaultdict(collections.Counter)
for d in targets:
    for fn in os.listdir(d):
        if not fn.endswith(".bin"): continue
        p=os.path.join(d,fn)
        b=open(p,"rb").read()
        for k,pat in pat_list.items():
            for m in pat.finditer(b):
                s=m.group().decode('latin1',errors='replace')
                if len(s)>200: s=s[:200]
                found[k][s]+=1
for k in pat_list:
    c=found[k]
    print("="*90); print(k, "unique=%d total=%d"%(len(c),sum(c.values())))
    for s,n in c.most_common(40):
        print("   %4d  %s"%(n,s))
json.dump({k:dict(v) for k,v in found.items()},open(os.path.join(root,"mem_findings.json"),"w"),indent=1)
