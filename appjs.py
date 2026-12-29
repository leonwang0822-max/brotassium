import os,re,sys,json
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
root=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis"
d=os.path.join(root,"dump_renderer")
cmd_needles=[b"scripts_list",b"run_script",b"session_status",b"mcp_status",b"integration_connect",b"set_multi_instance",b"ws_listening"]
hits=[]
for fn in sorted(os.listdir(d)):
    if not fn.endswith(".bin"): continue
    b=open(os.path.join(d,fn),"rb").read()
    found={n.decode():b.find(n) for n in cmd_needles if b.find(n)>=0}
    if len(found)>=2:
        hits.append((fn,len(b),found))
for fn,sz,f in hits:
    print("%-50s %9d %s"%(fn,sz,f))
json.dump([{"file":h[0],"size":h[1],"found":h[2]} for h in hits],open(os.path.join(root,"appjs_hits.json"),"w"),indent=1)
