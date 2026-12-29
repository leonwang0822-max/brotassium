import re,os,struct,zlib,hashlib,collections
root=r"C:\Users\leonw\Downloads\OpXOyuApWKTlFzrV (4)"
files={"shell":os.path.join(root,"Potassium.exe"),
       "injector":os.path.join(root,"bin","Potassium.exe"),
       "payload":os.path.join(root,"bin","Potassium.dll"),
       "decompiler":os.path.join(root,"bin","Decompiler.exe")}
out=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis"
def strings(b,minlen=4,wide=True):
    if wide:
        pat=re.compile(rb'(?:[\x20-\x7e]\x00){%d,}'%minlen)
        for m in pat.finditer(b):
            yield m.start(),'W',m.group().decode('utf-16le',errors='replace')
    pat=re.compile(rb'[\x20-\x7e]{%d,}'%minlen)
    for m in pat.finditer(b):
        yield m.start(),'A',m.group().decode('latin1',errors='replace')
for k,p in files.items():
    b=open(p,'rb').read()
    lines=[]
    cnt=0
    for off,enc,s in strings(b,5,wide=(k!='decompiler')):
        lines.append("%08X %s %s"%(off,enc,s))
        cnt+=1
    open(os.path.join(out,"strings",k+".txt"),"w",encoding="utf-8",errors="replace").write("\n".join(lines))
    print("%-10s %9d bytes  %7d strings"%(k,len(b),cnt))
    # interesting greps
    pats=[r'https?://',r'[a-z0-9-]+\.potassium\.pro',r'Bearer',r'api[_-]?key',r'token',r'\bkey\b',r'lua',r'Luau',r'cloudflare',r'hwid',r'discord']
    hits=collections.Counter()
    for _,_,s in strings(b,6,wide=False):
        for pt in pats:
            if re.search(pt,s,re.I): hits[pt]+=1
    print("   ",dict(hits))
