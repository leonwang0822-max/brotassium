"""
live.py - runtime offset harvesting.

Why this exists: RobloxPlayerBeta.exe ships with .text entropy 8.00 (Hyperion /
Byfron encrypts code on disk) and imports exactly one DLL. Signature-scanning the
file therefore finds nothing. The decrypted code only exists inside a running
process, so L2 addresses must be harvested live:

    enumerate committed regions -> read -> scan -> subtract module base -> RVA

Nothing here writes to the target.
"""

from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import re
import struct
from dataclasses import dataclass

k32 = ctypes.WinDLL("kernel32", use_last_error=True)

PROCESS_VM_READ = 0x0010
PROCESS_QUERY_INFORMATION = 0x0400
MEM_COMMIT = 0x1000
PAGE_NOACCESS = 0x01
PAGE_GUARD = 0x100
TH32CS_SNAPMODULE = 0x8
TH32CS_SNAPMODULE32 = 0x10


class MEMORY_BASIC_INFORMATION64(ctypes.Structure):
    _fields_ = [
        ("BaseAddress", ctypes.c_ulonglong), ("AllocationBase", ctypes.c_ulonglong),
        ("AllocationProtect", wt.DWORD), ("__a1", wt.DWORD),
        ("RegionSize", ctypes.c_ulonglong), ("State", wt.DWORD),
        ("Protect", wt.DWORD), ("Type", wt.DWORD), ("__a2", wt.DWORD),
    ]


class MODULEENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wt.DWORD), ("th32ModuleID", wt.DWORD), ("th32ProcessID", wt.DWORD),
        ("GlblcntUsage", wt.DWORD), ("ProccntUsage", wt.DWORD),
        ("modBaseAddr", ctypes.c_void_p), ("modBaseSize", wt.DWORD),
        ("hModule", ctypes.c_void_p), ("szModule", ctypes.c_wchar * 256),
        ("szExePath", ctypes.c_wchar * 260),
    ]


def module_base(pid: int, module: str) -> tuple[int, int]:
    """(base, size) of a loaded module in a live process."""
    snap = k32.CreateToolhelp32Snapshot(TH32CS_SNAPMODULE | TH32CS_SNAPMODULE32, pid)
    if snap in (-1, 0xFFFFFFFF):
        return 0, 0
    e = MODULEENTRY32W()
    e.dwSize = ctypes.sizeof(MODULEENTRY32W)
    base = size = 0
    if k32.Module32FirstW(snap, ctypes.byref(e)):
        while True:
            if e.szModule.lower() == module.lower():
                base, size = int(e.modBaseAddr), int(e.modBaseSize)
                break
            if not k32.Module32NextW(snap, ctypes.byref(e)):
                break
    k32.CloseHandle(snap)
    return base, size


def _regions(h):
    addr = 0
    while True:
        mbi = MEMORY_BASIC_INFORMATION64()
        r = k32.VirtualQueryEx(h, ctypes.c_ulonglong(addr), ctypes.byref(mbi), ctypes.sizeof(mbi))
        if not r or mbi.RegionSize == 0:
            break
        yield mbi
        addr = mbi.BaseAddress + mbi.RegionSize


def _read(h, addr: int, size: int) -> bytes | None:
    buf = (ctypes.c_char * size)()
    got = ctypes.c_size_t(0)
    if not k32.ReadProcessMemory(h, ctypes.c_ulonglong(addr), buf, size, ctypes.byref(got)):
        return None
    return buf.raw[: got.value]


def compile_pattern(pattern: str) -> re.Pattern:
    out = bytearray()
    for t in pattern.split():
        if t in ("??", "**", "?"):
            out += b"."
        elif t.endswith("?") and len(t) == 2:
            hi = int(t[0], 16) << 4
            out += b"[" + re.escape(bytes([hi])) + b"-" + re.escape(bytes([hi | 0xF])) + b"]"
        else:
            out += re.escape(bytes([int(t, 16)]))
    return re.compile(bytes(out), re.S)


@dataclass
class LiveHit:
    name: str
    rva: int
    region: int
    hits: int


def harvest_live(pid: int, sigdb: dict, module: str = "RobloxPlayerBeta.exe",
                 max_region_mb: int = 64) -> tuple[dict[str, LiveHit], list[str], dict[str, int]]:
    base, size = module_base(pid, module)
    if not base:
        raise RuntimeError(f"module {module} not loaded in pid {pid}")

    h = k32.OpenProcess(PROCESS_VM_READ | PROCESS_QUERY_INFORMATION, False, pid)
    if not h:
        raise RuntimeError(f"OpenProcess failed ({ctypes.get_last_error()}) - run as admin")

    compiled = {n: (compile_pattern(s["pattern"]), s) for n, s in sigdb.items()}
    found: dict[str, list[int]] = {n: [] for n in sigdb}

    try:
        for mbi in _regions(h):
            if mbi.State != MEM_COMMIT:
                continue
            if mbi.Protect & (PAGE_NOACCESS | PAGE_GUARD):
                continue
            if mbi.RegionSize > max_region_mb * 1024 * 1024:
                continue
            data = _read(h, mbi.BaseAddress, mbi.RegionSize)
            if not data:
                continue
            for name, (rx, spec) in compiled.items():
                for m in rx.finditer(data):
                    abs_addr = mbi.BaseAddress + m.start()
                    if spec.get("resolve") == "rip":
                        off_in_instr = spec.get("instr_len", 7) - 4
                        try:
                            disp = struct.unpack_from("<i", data, m.start() + off_in_instr)[0]
                        except struct.error:
                            continue
                        abs_addr = abs_addr + spec.get("instr_len", 7) + disp
                    found[name].append(abs_addr)
                    if len(found[name]) >= 32:
                        break
    finally:
        k32.CloseHandle(h)

    hits: dict[str, LiveHit] = {}
    ambiguous: dict[str, int] = {}
    missing: list[str] = []
    for name, addrs in found.items():
        if not addrs:
            missing.append(name)
            continue
        # prefer addresses inside the module image
        in_mod = [a for a in addrs if base <= a < base + size]
        pick = in_mod[0] if in_mod else addrs[0]
        if len(in_mod) > 1:
            ambiguous[name] = len(in_mod)
        hits[name] = LiveHit(name=name, rva=pick - base, region=pick, hits=len(addrs))
    return hits, missing, ambiguous
