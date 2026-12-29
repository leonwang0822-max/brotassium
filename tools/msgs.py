import sys,re
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
p=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell\shell_00007FF730CBD000_00B8E000_R.bin"
b=open(p,"rb").read()
runs=[m.group().decode("latin1") for m in re.finditer(rb'[ -~]{4,600}',b)]
s=set(); seen=[]
for r in runs:
    if r in s: continue
    s.add(r); seen.append(r)
open(r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\shell_all_wordy.txt","w",encoding="utf-8").write("\n".join(seen))
print("total strings:",len(seen))
kw=("auth","login","log in","token","session","mcp","attach","inject","roblox","client","script","update","download","licen","version","timeout","connect","fail","error","user","hwid","expire","subscri","key","instance","ws ","websocket","port")
cands=[x for x in seen if 8<=len(x)<=200 and sum(ch.isalpha() or ch in " _-.()'\"/:%!?," for ch in x)/len(x)>0.9 and any(k in x.lower() for k in kw)]
print("keyword messages:",len(cands))
for c in cands: print("  ",c)
