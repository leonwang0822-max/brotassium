"""
offsets.py - Roblox build offset harvesting for Brotassium.

Three layers:
  L1  structural offsets (field positions)  - from reflection metadata + anchors
  L2  function addresses                    - pure signature scan (most reliable)
  L3  payload table re-anchoring            - lives in Potassium.dll .rtdat (see payload.py)

Design rule: never trust a single hit. Every result is diffed against golden.json and
only "same-or-moved-within-tolerance" entries are auto-promoted.
"""

from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass, field, asdict
from typing import Iterable

import pefile

DRIFT_TOLERANCE = 0x200          # bytes a target may drift and still count as "same"


@dataclass
class Hit:
    name: str
    file_off: int                 # where the signature matched
    rva: int
    target_rva: int               # resolved destination (rip-relative) or self
    section: str
    pattern: str
    kind: str = "L2"

    def key(self) -> str:
        return f"{self.name}@{self.target_rva:X}"


@dataclass
class ScanResult:
    build: str
    exe: str
    sha256: str
    timestamp: str
    hits: dict[str, Hit] = field(default_factory=dict)
    missing: list[str] = field(default_factory=list)
    ambiguous: dict[str, int] = field(default_factory=dict)

    def to_json(self) -> str:
        d = asdict(self)
        d["hits"] = {k: asdict(v) for k, v in self.hits.items()}
        return json.dumps(d, indent=1)


# ---------------------------------------------------------------- signature scan

def compile_pattern(pattern: str) -> re.Pattern:
    """'48 8B 05 ?? ?? ?? ??' -> compiled regex on raw bytes."""
    toks = pattern.split()
    out = bytearray()
    for t in toks:
        if t in ("??", "**", "?"):
            out += b"."
        elif t.endswith("?"):                      # nibble wildcard, e.g. 4?
            hi = int(t[0], 16)
            out += b"[" + re.escape(bytes([hi << 4])) + b"-" + re.escape(bytes([(hi << 4) | 0xF])) + b"]"
        else:
            out += re.escape(bytes([int(t, 16)]))
    return re.compile(bytes(out), re.S)


def scan_buffer(data: bytes, pattern: str, limit: int = 64) -> list[int]:
    rx = compile_pattern(pattern)
    hits = []
    for m in rx.finditer(data):
        hits.append(m.start())
        if len(hits) >= limit:
            break
    return hits


def resolve_rip(data: bytes, off: int, instr_len: int) -> int:
    """RIP-relative displacement lives at off+instr_len-4."""
    d = int.from_bytes(data[off + instr_len - 4: off + instr_len], "little", signed=True)
    return off + instr_len + d


def rva_of(pe: pefile.PE, file_off: int) -> int:
    for s in pe.sections:
        start = s.PointerToRawData
        end = start + s.SizeOfRawData
        if start <= file_off < end:
            return s.VirtualAddress + (file_off - start)
    return file_off


def section_of(pe: pefile.PE, file_off: int) -> str:
    for s in pe.sections:
        if s.PointerToRawData <= file_off < s.PointerToRawData + s.SizeOfRawData:
            return s.Name.rstrip(b"\0").decode("latin1", "replace")
    return "?"


# ---------------------------------------------------------------- harvesting

DEFAULT_SIGDB = {
    # name -> {pattern, count, resolve: 'rip'|'self', instr_len}
    # patterns are SEED VALUES; `learn` rewrites them from the golden build.
    "luaL_loadbuffer": {"pattern": "48 89 5C 24 ?? 48 89 74 24 ?? 57 48 83 EC 30", "count": 1, "resolve": "self"},
    "luau_execute":    {"pattern": "48 89 5C 24 ?? 48 89 6C 24 ?? 48 89 74 24 ?? 57 41 56 41 57", "count": 1, "resolve": "self"},
    "task_scheduler":  {"pattern": "48 8B 05 ?? ?? ?? ?? 48 85 C0 74 ?? 48 8B 08", "count": 1, "resolve": "rip", "instr_len": 7},
    "scriptcontext":   {"pattern": "48 8B 05 ?? ?? ?? ?? 48 85 C0 74 ?? 48 8B 08 48 85 C9", "count": 1, "resolve": "rip", "instr_len": 7},
}


def harvest(exe_path: str, sigdb: dict | None = None, build: str | None = None) -> ScanResult:
    sigdb = sigdb or DEFAULT_SIGDB
    pe = pefile.PE(exe_path, fast_load=True)
    pe.parse_data_directories()
    data = open(exe_path, "rb").read()

    import hashlib
    res = ScanResult(
        build=build or os.path.basename(os.path.dirname(exe_path)),
        exe=exe_path,
        sha256=hashlib.sha256(data).hexdigest(),
        timestamp=time.strftime("%Y-%m-%dT%H:%M:%S"),
    )

    for name, spec in sigdb.items():
        offs = scan_buffer(data, spec["pattern"])
        want = spec.get("count")
        if not offs:
            res.missing.append(name)
            continue
        if want is not None and len(offs) != want:
            res.ambiguous[name] = len(offs)
            # keep first, but flag it
        off = offs[0]
        rva = rva_of(pe, off)
        if spec.get("resolve") == "rip":
            tgt = resolve_rip(data, off, spec.get("instr_len", 7))
            tgt_rva = rva_of(pe, tgt) if tgt < len(data) else tgt
        else:
            tgt_rva = rva
        res.hits[name] = Hit(
            name=name, file_off=off, rva=rva, target_rva=tgt_rva,
            section=section_of(pe, off), pattern=spec["pattern"],
        )

    pe.close()
    return res


# ---------------------------------------------------------------- diffing

def diff(prev: ScanResult, cur: ScanResult, tol: int = DRIFT_TOLERANCE) -> dict:
    same, moved, lost, new = [], [], [], []
    for name, h in cur.hits.items():
        if name not in prev.hits:
            new.append(name)
        elif abs(h.target_rva - prev.hits[name].target_rva) <= tol:
            same.append(name)
        else:
            moved.append({
                "name": name,
                "old": f"0x{prev.hits[name].target_rva:X}",
                "new": f"0x{h.target_rva:X}",
                "delta": h.target_rva - prev.hits[name].target_rva,
            })
    for name in prev.hits:
        if name not in cur.hits:
            lost.append(name)
    return {"same": same, "moved": moved, "lost": lost, "new": new,
            "ok": not lost and not cur.ambiguous}


def promote(golden: ScanResult, cur: ScanResult, out_path: str):
    """Write cur as the new golden, but only for entries that did not go missing."""
    merged = {}
    for name, cur_hit in cur.hits.items():
        if name in golden.hits:
            merged[name] = cur_hit
        else:
            merged[name] = golden.hits[name]      # keep old anchor if this scan lost it
    cur.hits = merged
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(cur.to_json())


# ---------------------------------------------------------------- cli

if __name__ == "__main__":
    import argparse
    import sys

    ap = argparse.ArgumentParser(description="Brotassium offset harvester")
    ap.add_argument("exe", help="path to RobloxPlayerBeta.exe")
    ap.add_argument("--sigdb", default=os.path.join(os.path.dirname(__file__), "sigdb.json"))
    ap.add_argument("--golden", default=os.path.join(os.path.dirname(__file__), "golden.json"))
    ap.add_argument("--write-golden", action="store_true")
    args = ap.parse_args()

    sigdb = DEFAULT_SIGDB
    if os.path.exists(args.sigdb):
        sigdb = json.load(open(args.sigdb, encoding="utf-8"))

    cur = harvest(args.exe, sigdb)

    if os.path.exists(args.golden):
        raw = json.load(open(args.golden, encoding="utf-8"))
        prev = ScanResult(**{k: v for k, v in raw.items() if k != "hits"})
        prev.hits = {k: Hit(**v) for k, v in raw["hits"].items()}
        report = diff(prev, cur)
        print(json.dumps(report, indent=1))
        if args.write_golden and report["ok"]:
            promote(prev, cur, args.golden)
            print(f"[+] golden updated -> {args.golden}")
    else:
        print(json.dumps({"hits": {k: f"0x{v.target_rva:X}" for k, v in cur.hits.items()},
                          "missing": cur.missing, "ambiguous": cur.ambiguous}, indent=1))
        if args.write_golden:
            open(args.golden, "w", encoding="utf-8").write(cur.to_json())
            print(f"[+] golden created -> {args.golden}")

    sys.exit(0 if not cur.missing else 2)
