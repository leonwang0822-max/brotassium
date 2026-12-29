import sys,re
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
f=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis\shell_all_wordy.txt"
lines=open(f,encoding="utf-8",errors="replace").read().split("\n")
keys=["deployment is not","version response","WindowsPlayer","files.potassium.pro","api.potassium.pro","Bearer","Login succeeded","Incorrect username","MCP bearer","Closing Roblox","Looking up the build","is not a folder","repair-progress","was undone","Luau analyzer","MoonScript engine","Nothing to run","No client attached","Script exceeds","Connection reset","websocket start_send","is not connected"]
for k in keys:
    for i,l in enumerate(lines):
        if k in l:
            print("="*90); print("[%d] %r"%(i,l))
            for j in range(max(0,i-6),min(len(lines),i+7)):
                print("   %5d %s"%(j,lines[j][:200]))
