import json,urllib.request,sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
def get(u,timeout=20,h=None):
    req=urllib.request.Request(u,headers=h or {"User-Agent":"Mozilla/5.0"})
    with urllib.request.urlopen(req,timeout=timeout) as r: return r.status,dict(r.headers),r.read()
# docs sitemap / api index
for u in ["https://docs.potassium.pro/sitemap.xml","https://docs.potassium.pro/llms.txt","https://docs.potassium.pro/api-reference/introduction"]:
    try:
        st,h,b=get(u); print("="*80); print(u,st,len(b)); print(b[:2500].decode("utf-8","replace"))
    except Exception as e: print("="*80); print(u,"ERR",e)
