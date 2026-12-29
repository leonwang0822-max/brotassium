import os,sys,re,json
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
root=r"C:\Users\leonw\.t3\scratch\2026-12-29-help-me-check-why-did-5635490c\analysis"
needles={"tauri_internals":b"__TAURI_INTERNALS__","ipc_localhost":b"ipc.localhost","invoke_meta":b"__TAURI_INVOKE_KEY__",
         "asset_index":b"index-DRZeOjJV.js","webview_js":b"webview-BnvROuOO.js","editorworker":b"editor.worker-DyuDvpVp.js",
         "tauri_api":b"window.__TAURI__","withGlobalTauri":b"withGlobalTauri","auth_host":b"auth-3430394859384",
         "api_pot":b"api.potassium.pro"}
for tag,d in [("shell",os.path.join(root,"dump_shell")),("renderer",os.path.join(root,"dump_renderer"))]:
    for fn in sorted(os.listdir(d)):
        if not fn.endswith(".bin"): continue
        p=os.path.join(d,fn); b=open(p,"rb").read()
        hit=[(k,b.find(n)) for k,n in needles.items() if b.find(n)>=0]
        if hit: print("%-8s %-45s %s"%(tag,fn,", ".join("%s@0x%X"%(k,o) for k,o in hit)))
