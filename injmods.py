import os,sys,struct,json
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
d=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\dump_injector"
idx=json.load(open(os.path.join(d,"index.json")))
def pe_info(b):
    if len(b)<0x1000 or b[:2]!=b"MZ": return None
    try:
        e=struct.unpack_from("<I",b,0x3C)[0]
        if b[e:e+4]!=b"PE\0\0": return None
        mach,nsec=struct.unpack_from("<HH",b,e+4)
        ts=struct.unpack_from("<I",b,e+8)[0]
        magic=struct.unpack_from("<H",b,e+24)[0]
        ep=struct.unpack_from("<I",b,e+24+16)[0]
        return dict(machine=hex(mach),nsec=nsec,ts=ts,magic=hex(magic),ep=ep)
    except Exception: return None
rows=[]
for e in idx:
    p=os.path.join(d,e["file"])
    b=open(p,"rb").read()
    info=pe_info(b)
    if info:
        # timestamp -> date
        import datetime
        try: dt=datetime.datetime.utcfromtimestamp(info["ts"]).strftime("%Y-%m-%d %H:%M")
        except Exception: dt="?"
        rows.append((int(e["base"],16),e["file"],e["size"],info,dt))
rows.sort()
print("PE modules found:",len(rows))
for base,fn,sz,info,dt in rows:
    print("  0x%016X %10d  %s  ts=%s ep=0x%X nsec=%d  %s"%(base,sz,info["machine"],dt,info["ep"],info["nsec"],fn))
