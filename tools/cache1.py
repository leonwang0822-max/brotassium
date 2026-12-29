import os,sys,re
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
base=r"C:\Users\leonw\AppData\Local\com.pot.potassium-tauri\EBWebView\Default\Cache\Cache_Data"
fs=[]
for fn in os.listdir(base):
    p=os.path.join(base,fn)
    if os.path.isfile(p):
        fs.append((os.path.getsize(p),p))
fs.sort(reverse=True)
print("cache files:",len(fs))
for sz,p in fs[:15]:
    b=open(p,"rb").read()
    keys=re.findall(rb'[ -~]{8,120}',b[:4096])
    print("%9d %-20s %s"%(sz,os.path.basename(p)," | ".join(k.decode() for k in keys[:6])))
# search for asset urls inside cache bodies
print("\n--- searching for index-DRZeOjJV / tauri.localhost/assets ---")
for sz,p in fs:
    if sz<2000: continue
    b=open(p,"rb").read()
    if b"index-DRZeOjJV" in b or b"/assets/webview-" in b:
        print("hit",sz,os.path.basename(p), b[:200])
