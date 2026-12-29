import sys,os,re
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
p=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell\shell_00007FF730CBD000_00B8E000_R.bin"
b=open(p,"rb").read()
lo,hi=0x5E0000,0x622000   # business-string region around api.potassium.pro
seg=b[lo:hi]
strs=re.findall(rb'[\x20-\x7e]{4,300}',seg)
seen=[]
for s in strs:
    t=s.decode("latin1")
    if t not in seen: seen.append(t)
print("region strings:",len(seen))
for t in seen:
    print(t)
