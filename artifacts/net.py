import json,urllib.request,ssl,sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
def get(url,timeout=20,headers=None):
    req=urllib.request.Request(url,headers=headers or {"User-Agent":"Mozilla/5.0"})
    with urllib.request.urlopen(req,timeout=timeout) as r:
        return r.status, dict(r.headers), r.read()
for u in ["https://files.potassium.pro/version",
          "https://files.potassium.pro/resource",
          "https://api.potassium.pro/",
          "https://docs.potassium.pro/"]:
    try:
        st,h,b=get(u)
        print("="*80); print(u,"->",st,len(b))
        print(b[:1500].decode("utf-8",errors="replace"))
    except Exception as e:
        print("="*80); print(u,"ERR",e)
