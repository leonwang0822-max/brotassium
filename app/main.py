"""
Brotassium - no-login Roblox injector launcher + offset maintenance console.

Design:
  * There is NO account system. Nothing talks to api.potassium.pro, nothing writes
    user.bin, nothing needs a JWT.
  * The GUI is a thin front-end over two things that already work locally:
      - bin\\Potassium.exe <RobloxPID>   (spawns the injector directly)
      - core.offsets                    (signature scan + golden diff for Roblox builds)
  * If the injector still refuses, the app reports WHY instead of showing
    "Unknown error": it captures the child's exit code and probes the auth host.
"""

from __future__ import annotations

import ctypes
import json
import os
import re
import subprocess
import sys
import threading
import time
import queue
import tkinter as tk
from tkinter import ttk, filedialog, messagebox
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from core import offsets as offmod  # noqa: E402
from core import watch as watchmod  # noqa: E402

APP_NAME = "Brotassium"
CFG_DIR = Path(os.environ.get("LOCALAPPDATA", ".")) / APP_NAME
CFG_PATH = CFG_DIR / "config.json"

ROBLOX_VERSIONS = Path(os.environ.get("LOCALAPPDATA", ".")) / "Roblox" / "Versions"


# ---------------------------------------------------------------- config

DEFAULTS = {
    "bin_dir": r"C:\Users\leonw\Downloads\OpXOyuApWKTlFzrV (4)",
    "roblox_build": "",
}


def load_cfg() -> dict:
    cfg = dict(DEFAULTS)
    if CFG_PATH.exists():
        try:
            cfg.update(json.loads(CFG_PATH.read_text(encoding="utf-8")))
        except Exception:
            pass
    return cfg


def save_cfg(cfg: dict):
    CFG_DIR.mkdir(parents=True, exist_ok=True)
    CFG_PATH.write_text(json.dumps(cfg, indent=1), encoding="utf-8")


# ---------------------------------------------------------------- process helpers

def list_roblox_builds() -> list[Path]:
    if not ROBLOX_VERSIONS.exists():
        return []
    out = []
    for d in sorted(ROBLOX_VERSIONS.iterdir(), reverse=True):
        if d.is_dir() and (d / "RobloxPlayerBeta.exe").exists():
            out.append(d)
    return out


def roblox_pids() -> list[tuple[int, str]]:
    """Return [(pid, exe_path)] for live RobloxPlayerBeta processes."""
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.OpenProcess.restype = ctypes.c_void_p
    k32.QueryFullProcessImageNameW.argtypes = [
        ctypes.c_void_p, ctypes.c_ulong, ctypes.c_wchar_p, ctypes.POINTER(ctypes.c_ulong)
    ]
    found = []
    for pid in _pids_of("RobloxPlayerBeta.exe"):
        h = k32.OpenProcess(0x1000, False, pid)
        if not h:
            continue
        buf = ctypes.create_unicode_buffer(1024)
        n = ctypes.c_ulong(1024)
        k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n))
        k32.CloseHandle(h)
        found.append((pid, buf.value))
    return found


def _pids_of(image: str) -> list[int]:
    """Tasklist-free PID lookup via the toolhelp snapshot API."""
    TH32CS_SNAPPROCESS = 0x2

    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", ctypes.c_ulong), ("cntUsage", ctypes.c_ulong),
            ("th32ProcessID", ctypes.c_ulong), ("th32DefaultHeapID", ctypes.c_void_p),
            ("th32ModuleID", ctypes.c_ulong), ("cntThreads", ctypes.c_ulong),
            ("th32ParentProcessID", ctypes.c_ulong), ("pcPriClassBase", ctypes.c_long),
            ("dwFlags", ctypes.c_ulong), ("szExeFile", ctypes.c_wchar * 260),
        ]

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    snap = k32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if snap == -1:
        return []
    entry = PROCESSENTRY32W()
    entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
    pids = []
    ok = k32.Process32FirstW(snap, ctypes.byref(entry))
    while ok:
        if entry.szExeFile.lower() == image.lower():
            pids.append(int(entry.th32ProcessID))
        ok = k32.Process32NextW(snap, ctypes.byref(entry))
    k32.CloseHandle(snap)
    return pids


def probe_auth_host(host: str = "auth-3430394859384.potassium.pro") -> dict:
    """Plain GET; report status without following into the app."""
    import urllib.request
    out = {"host": host, "status": None, "server": None, "blocked": None, "error": None}
    try:
        req = urllib.request.Request(f"https://{host}/", headers={"User-Agent": "Brotassium/1.0"})
        with urllib.request.urlopen(req, timeout=10) as r:
            out["status"] = r.status
            out["server"] = r.headers.get("server")
            out["blocked"] = False
    except urllib.error.HTTPError as e:
        out["status"] = e.code
        out["server"] = e.headers.get("server")
        body = e.read(4096).decode("utf-8", "replace").lower()
        out["blocked"] = ("blocked" in body) or (e.code in (403, 1020))
    except Exception as e:
        out["error"] = str(e)
    return out


# ---------------------------------------------------------------- gui

class App(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title(f"{APP_NAME} - no login")
        self.geometry("980x640")
        self.minsize(860, 560)
        self._ui_q = queue.Queue()
        self.cfg = load_cfg()
        self.sigdb = offmod.DEFAULT_SIGDB
        self.golden_path = Path(__file__).resolve().parent.parent / "core" / "golden.json"
        self._build()
        self._drain_ui()

    # -- layout
    def _build(self):
        pad = {"padx": 6, "pady": 4}
        nb = ttk.Notebook(self)
        nb.pack(fill="both", expand=True, padx=8, pady=8)

        self.tab_attach = ttk.Frame(nb)
        self.tab_offsets = ttk.Frame(nb)
        self.tab_diag = ttk.Frame(nb)
        self.tab_watch = ttk.Frame(nb)
        nb.add(self.tab_attach, text="Attach")
        nb.add(self.tab_offsets, text="Offsets")
        nb.add(self.tab_diag, text="Diagnostics")
        nb.add(self.tab_watch, text="Watch")
        nb.pack(fill="both", expand=True)

        # ---- attach tab
        f = self.tab_attach
        row = ttk.Frame(f); row.pack(fill="x", **pad)
        ttk.Label(row, text="Potassium folder:").pack(side="left")
        self.var_bin = tk.StringVar(value=self.cfg["bin_dir"])
        e = ttk.Entry(row, textvariable=self.var_bin)
        e.pack(side="left", fill="x", expand=True, padx=6)
        ttk.Button(row, text="Browse", command=self._pick_bin).pack(side="left")

        row2 = ttk.Frame(f); row2.pack(fill="both", expand=True, **pad)
        ttk.Label(row2, text="Live Roblox clients").pack(anchor="w")
        self.lb_clients = tk.Listbox(row2, height=6)
        self.lb_clients.pack(fill="both", expand=True, pady=4)

        row3 = ttk.Frame(f); row3.pack(fill="x", **pad)
        ttk.Button(row3, text="Rescan clients", command=self.refresh_clients).pack(side="left")
        ttk.Button(row3, text="Attach selected", command=self.do_attach).pack(side="left", padx=6)
        ttk.Button(row3, text="Launch Roblox", command=self.launch_roblox).pack(side="left")

        ttk.Label(f, text="Injector output").pack(anchor="w", padx=6)
        self.txt_log = tk.Text(f, height=14, wrap="none", font=("Consolas", 9))
        self.txt_log.pack(fill="both", expand=True, padx=6, pady=(0, 8))

        # ---- offsets tab
        f = self.tab_offsets
        r = ttk.Frame(f); r.pack(fill="x", **pad)
        ttk.Label(r, text="Roblox build:").pack(side="left")
        self.var_build = tk.StringVar()
        self.cb_build = ttk.Combobox(r, textvariable=self.var_build, state="readonly", width=52)
        self.cb_build.pack(side="left", padx=6)
        ttk.Button(r, text="Refresh", command=self.refresh_builds).pack(side="left")
        ttk.Button(r, text="Scan", command=self.do_scan).pack(side="left", padx=6)
        ttk.Button(r, text="Promote to golden", command=self.do_promote).pack(side="left")

        self.txt_off = tk.Text(f, height=28, wrap="none", font=("Consolas", 9))
        self.txt_off.pack(fill="both", expand=True, padx=6, pady=6)

        # ---- diag tab
        f = self.tab_diag
        ttk.Button(f, text="Run checks", command=self.do_diag).pack(anchor="w", padx=6, pady=6)
        self.txt_diag = tk.Text(f, height=30, wrap="word", font=("Consolas", 9))
        self.txt_diag.pack(fill="both", expand=True, padx=6, pady=6)

        # ---- watch tab
        f = self.tab_watch
        top = ttk.Frame(f); top.pack(fill="x", **pad)
        ttk.Button(top, text="Check now", command=self.do_watch_once).pack(side="left")
        self.btn_watch = ttk.Button(top, text="Start watching", command=self.toggle_watch)
        self.btn_watch.pack(side="left", padx=6)
        ttk.Label(top, text="(tells you WHICH kind of waiting you are doing)").pack(side="left", padx=8)
        self.txt_watch = tk.Text(f, height=28, wrap="word", font=("Consolas", 9))
        self.txt_watch.pack(fill="both", expand=True, padx=6, pady=6)
        self._watching = False

        self.refresh_clients()
        self.refresh_builds()

    # -- helpers
    def log(self, s: str):
        self._post(self.txt_log, s)

    def _pick_bin(self):
        d = filedialog.askdirectory(initialdir=self.var_bin.get())
        if d:
            self.var_bin.set(d)
            self.cfg["bin_dir"] = d
            save_cfg(self.cfg)

    def refresh_clients(self):
        self.lb_clients.delete(0, "end")
        self._clients = roblox_pids()
        for pid, path in self._clients:
            self.lb_clients.insert("end", f"{pid}   {Path(path).parent.name}")

    def refresh_builds(self):
        builds = list_roblox_builds()
        self.cb_build["values"] = [b.name for b in builds]
        if builds and not self.var_build.get():
            self.var_build.set(builds[0].name)
        self._builds = {b.name: b for b in builds}

    def launch_roblox(self):
        builds = list(Path(self.cb_build["values"]))
        exe = ROBLOX_VERSIONS / (self.var_build.get() or "") / "RobloxPlayerBeta.exe"
        if not exe.exists():
            messagebox.showwarning(APP_NAME, "Pick a Roblox build first.")
            return
        subprocess.Popen([str(exe)], cwd=str(exe.parent))
        self.after(1500, self.refresh_clients)

    # -- attach: spawn the injector directly, no shell, no login
    def do_attach(self):
        sel = self.lb_clients.curselection()
        if not sel:
            messagebox.showwarning(APP_NAME, "Select a Roblox client.")
            return
        pid, _ = self._clients[sel[0]]
        inj = Path(self.var_bin.get()) / "bin" / "Potassium.exe"
        if not inj.exists():
            messagebox.showerror(APP_NAME, f"Injector not found:\n{inj}")
            return
        self.log(f"[*] {inj} {pid}")

        def run():
            try:
                p = subprocess.Popen([str(inj), str(pid)], cwd=str(inj.parent),
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
                out, _ = p.communicate(timeout=120)
                if out:
                    self.log(out.decode("utf-8", "replace"))
                self.log(f"[=] exit code {p.returncode} ({hex(p.returncode & 0xFFFFFFFF)})")
                if p.returncode != 0:
                    self.log("[!] non-zero exit: the payload did not map. See Diagnostics.")
                else:
                    self.log("[+] injector returned success")
            except subprocess.TimeoutExpired:
                self.log("[!] injector still running after 120s (usually = blocked on network)")
            except Exception as e:
                self.log(f"[!] spawn failed: {e}")

        threading.Thread(target=run, daemon=True).start()

    # -- offsets
    def do_scan(self):
        say = lambda s: self._post(self.txt_off, s)
        name = self.var_build.get()
        builds = {b.name: b for b in list_roblox_builds()}
        if name not in builds:
            messagebox.showwarning(APP_NAME, "Pick a Roblox build first.")
            return
        exe = builds[name] / "RobloxPlayerBeta.exe"
        say(f"scanning {exe}\n")

        def run():
            try:
                cur = offmod.harvest(str(exe), self.sigdb, build=name)
                lines = [f"build      {cur.build}",
                         f"sha256     {cur.sha256[:32]}",
                         f"hits       {len(cur.hits)}",
                         f"missing    {cur.missing}",
                         f"ambiguous  {cur.ambiguous}", ""]
                for k, h in sorted(cur.hits.items()):
                    lines.append(f"  {k:22s} target RVA 0x{h.target_rva:08X}   ({h.section})")
                if self.golden_path.exists():
                    raw = json.loads(self.golden_path.read_text(encoding="utf-8"))
                    prev = offmod.ScanResult(**{k: v for k, v in raw.items() if k != "hits"})
                    prev.hits = {k: offmod.Hit(**v) for k, v in raw["hits"].items()}
                    rep = offmod.diff(prev, cur)
                    lines += ["", "diff vs golden:", json.dumps(rep, indent=1)]
                else:
                    lines += ["", "no golden.json yet - hit 'Promote to golden' to create the baseline"]
                for ln in lines:
                    say(ln)
            except Exception as e:
                say(f"[!] {e}")

        threading.Thread(target=run, daemon=True).start()

    def do_promote(self):
        name = self.var_build.get()
        builds = {b.name: b for b in list_roblox_builds()}
        if name not in builds:
            return
        cur = offmod.harvest(str(builds[name] / "RobloxPlayerBeta.exe"), self.sigdb, build=name)
        self.golden_path.write_text(cur.to_json(), encoding="utf-8")
        self._post(self.txt_off, f"[+] golden written -> {self.golden_path}")

    # -- watch: is "waiting" actually going anywhere?
    # Tk is single-threaded: workers may never touch widgets directly.
    # All text goes through a queue drained by the main loop.
    def _post(self, widget, line: str):
        try:
            self._ui_q.put((widget, line))
        except Exception:
            pass

    def _drain_ui(self):
        try:
            while True:
                widget, line = self._ui_q.get_nowait()
                widget.insert("end", line.rstrip() + "\n")
                widget.see("end")
        except queue.Empty:
            pass
        self.after(120, self._drain_ui)

    def _watch_say(self, line: str):
        self._post(self.txt_watch, line)

    def do_watch_once(self):
        def run():
            try:
                watchmod.tick(say=self._watch_say)
            except Exception as e:
                self._watch_say(f"[!] {e}")
        threading.Thread(target=run, daemon=True).start()

    def toggle_watch(self):
        if self._watching:
            self._watching = False
            self.btn_watch.config(text="Start watching")
            self._watch_say("[*] stopped")
            return
        self._watching = True
        self.btn_watch.config(text="Stop watching")

        def run():
            import io, contextlib
            while self._watching:
                try:
                    watchmod.tick(say=self._watch_say)
                except Exception as e:
                    self._watch_say(f"[!] {e}")
                for _ in range(watchmod.INTERVAL):
                    if not self._watching:
                        break
                    time.sleep(1)
        threading.Thread(target=run, daemon=True).start()

    # -- diagnostics: the honest "why did it fail" panel
    def do_diag(self):
        bin_dir = Path(self.var_bin.get())        # read Tk var on the main thread
        self.txt_diag.delete("1.0", "end")

        def say(s):
            self._post(self.txt_diag, s)

        def run():
            say(f"{APP_NAME} diagnostics  {time.strftime('%Y-%m-%d %H:%M:%S')}\n")

            say(f"injector      {(bin_dir / 'bin' / 'Potassium.exe').exists()}")
            say(f"payload       {(bin_dir / 'bin' / 'Potassium.dll').exists()}")
            say(f"account refs  none (no user.bin, no JWT, no api.potassium.pro in this app)")

            say("\n[live clients]")
            for pid, p in roblox_pids():
                say(f"  {pid}  {p}")

            say("\n[auth host probe]")
            r = probe_auth_host()
            say(f"  host    {r['host']}")
            say(f"  status  {r['status']}")
            say(f"  server  {r['server']}")
            if r["blocked"]:
                say("  verdict BLOCKED at the edge (this is what produces 'Unknown error')")
            elif r["error"]:
                say(f"  error   {r['error']}")
            else:
                say("  verdict reachable")

            say("\n[local blockers]")
            for label, ok in _local_checks():
                say(f"  {label:28s} {ok}")

            say("\n[how to read this]")
            say("  1. injector+payload present, client live, auth host BLOCKED")
            say("     -> injector aborts before mapping; nothing local fixes it")
            say("  2. auth host reachable but injector exits non-zero")
            say("     -> patch the injector gate (stage 2 in docs/REPORT.md)")

        threading.Thread(target=run, daemon=True).start()


def _local_checks() -> list[tuple[str, str]]:
    out = []
    try:
        r = subprocess.run(["bcdedit", "/enum", "{current}"], capture_output=True, text=True, timeout=10)
        hv = "hypervisorlaunchtype" in r.stdout and "off" in r.stdout.lower()
        out.append(("hypervisor launch", "off" if hv else "ON (may conflict)"))
    except Exception as e:
        out.append(("hypervisor launch", f"unknown ({e})"))
    try:
        import winreg
        k = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                           r"SYSTEM\CurrentControlSet\Control\DeviceGuard")
        v, _ = winreg.QueryValueEx(k, "EnableVirtualizationBasedSecurity")
        out.append(("VBS", "off" if v == 0 else "ON"))
    except Exception:
        out.append(("VBS", "not set"))
    return out


def main():
    App().mainloop()


if __name__ == "__main__":
    main()
