import os,sys,re,json
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
base=r"C:\Users\leonw\AppData\Local\com.pot.potassium-tauri\EBWebView\Default\Cache\Cache_Data"
idx=open(os.path.join(base,"index"),"rb").read()
print("index size",len(idx),idx[:32].hex())
urls=set(m.decode() for m in re.findall(rb'https?://[a-zA-Z0-9._~:/?#\[\]@!$&\'()*+,;=%-]{5,200}',idx))
for u in sorted(urls): print(" ",u)
open(r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\cache_urls.txt","w",encoding="utf-8").write("\n".join(sorted(urls)))
