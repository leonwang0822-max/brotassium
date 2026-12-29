import sys,re
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
p=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell\shell_00007FF730CBD000_00B8E000_R.bin"
b=open(p,"rb").read()
# the business block was 0x5E0000-0x622000
seg=b[0x5E4000:0x625000]
t=seg.decode("latin1")
# print every printable run, but only runs that are "wordy" (contain space or lowercase words, len>=6)
runs=[m.group() for m in re.finditer(r'[ -~]{6,400}',t)]
def wordy(s):
    return sum(ch.isalpha() or ch==' ' for ch in s)/len(s) > 0.85
seen=set(); out=[]
for s in runs:
    if s in seen: continue
    seen.add(s)
    if wordy(s) and re.search(r'[a-z]{3}',s): out.append(s)
print("wordy runs:",len(out))
for s in out:
    print(s)
