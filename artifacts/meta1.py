import re,sys,json,collections
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
p=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\blobs\shell_30CBD000_0061F018_838059.text"
b=open(p,"rb").read()
# split into --#METADATA# blocks / JSON-ish chunks
print("len",len(b))
print("blocks --#:",b.count(b"--#"))
# print first 3000 chars and hunt for interesting keys
s=b.decode("latin1")
print(s[:2500].replace("\n"," ")[:2500])
print("\n--- key hits ---")
for kw in ["CREATABLE_INSTANCES","SECURITY_CAPABILITIES","Script","Lua","lua","sell","Purchase","Remote","Http","getgenv","identifyexecutor","hookfunction","Loadstring","require","sandbox","Elevated","Identity","RobloxScript"]:
    c=s.count(kw)
    if c: print("%-22s %d"%(kw,c))
