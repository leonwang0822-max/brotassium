import sys,re
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
p=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_shell\shell_00007FF730CBD000_00B8E000_R.bin"
b=open(p,"rb").read()
i=b.find(b"https://api.potassium.pro/login")
print("anchor 0x%X"%i)
seg=b[i-4000:i+4000]
# print printable runs >=5 separated
for m in re.finditer(rb'[\x20-\x7e]{5,300}',seg):
    print(m.group().decode("latin1"))
