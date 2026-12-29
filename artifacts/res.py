import json,urllib.request,sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
ver="UJHTsWfaQaTkMszMqHbjxeufjJRbDyJL"
cands=["https://files.potassium.pro/resource/%s"%ver,
       "https://files.potassium.pro/resources/%s"%ver,
       "https://files.potassium.pro/%s"%ver,
       "https://files.potassium.pro/ui/%s"%ver,
       "https://files.potassium.pro/build/%s"%ver,
       "https://files.potassium.pro/resource/%s.zip"%ver,
       "https://files.potassium.pro/manifest","https://files.potassium.pro/manifest.json",
       "https://files.potassium.pro/","https://files.potassium.pro/latest.json",
       "https://files.potassium.pro/ui","https://files.potassium.pro/ui.json"]
for u in cands:
    try:
        req=urllib.request.Request(u,headers={"User-Agent":"Mozilla/5.0"},method="GET")
        with urllib.request.urlopen(req,timeout=15) as r:
            b=r.read()
            print("%-70s %s %8d %s"%(u,r.status,len(b),dict(r.headers).get("Content-Type")))
            if len(b)<400: print("    ",b[:300])
    except Exception as e:
        print("%-70s ERR %s"%(u,e))
