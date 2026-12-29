import urllib.request,sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
for u in ["https://api.potassium.pro/login","https://auth-3430394859384.potassium.pro/","https://telemetry.potassium.pro/","https://chat.potassium.pro/"]:
    try:
        req=urllib.request.Request(u,method="GET",headers={"User-Agent":"Potassium/2.7.6"})
        with urllib.request.urlopen(req,timeout=15) as r:
            print(u,"->",r.status, dict(r.headers).get("server"), r.read()[:200])
    except Exception as e:
        print(u,"ERR",e)
