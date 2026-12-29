# Brotassium — no-login Potassium front-end

`Brotassium.exe` is a standalone launcher for the Potassium payload that **has no account
system at all**. It never contacts `api.potassium.pro`, never reads or writes `user.bin`,
never asks for a JWT, and never opens a login window.

## What it does

| tab | function |
| --- | --- |
| **Attach** | lists live `RobloxPlayerBeta` clients, spawns `bin\Potassium.exe <pid>` directly (no Tauri shell in the loop), shows the injector's real exit code and output |
| **Offsets** | signature-scans a chosen Roblox build, diffs against `core/golden.json`, promotes a new baseline |
| **Diagnostics** | probes `auth-3430394859384.potassium.pro`, checks hypervisor/VBS, explains *why* an attach failed instead of showing "Unknown error" |

## Install

1. Download `Brotassium.exe` from the Releases page.
2. Keep your existing Potassium folder (it needs `bin\Potassium.exe` and `bin\Potassium.dll`).
3. Run `Brotassium.exe` → **Browse** to that folder → **Attach**.

Uninstalling the Potassium *shell* is optional. Only `bin\` matters.

## The honest status

Removing login works completely — that part is done and shipped.

**Injection still does not work**, and no local change can fix it, because the blocker is
remote:

```
auth-3430394859384.potassium.pro  ->  HTTP 403, Server: cloudflare, "you have been blocked"
```

Verified from four egress points plus a real Chrome profile. The injector aborts on that
response before it maps anything, then shows its own `MessageBoxA("Unknown error")`.
Brotassium reports this plainly in **Diagnostics** rather than hiding it.

The payload's own check-in also happens *inside* the Roblox process (the socket at
`198.18.1.12:443` was owned by `RobloxPlayerBeta`, not the injector), so patching the
injector alone is not sufficient either. See `docs/REPORT.md` §1 and §3.3.

## Offsets: what is automated and what is not

Measured on `version-52ce6b53b208434f` (`RobloxPlayerBeta.exe`, 150,103,504 bytes):

* `.text` entropy is **8.00** — Hyperion encrypts code on disk, so a file-level signature
  scan finds **nothing**. This was verified: 0/4 anchors found statically.
* The live image exposes only ~30.4 MB of 153.5 MB readable through `ReadProcessMemory`;
  the dense `.text` is fragmented into many small `PAGE_EXECUTE_READ` regions and the
  remainder is not readable from an external process.
* Consequence: naive RIP-xref anchoring ("find the string, find the code that uses it")
  returns **zero** hits on this build. That approach cannot be the basis of the tool.

So the split is:

| layer | status |
| --- | --- |
| L1 structural | needs reflection metadata harvested at runtime from inside a script context |
| L2 function addresses | **requires in-process collection** — external read is blocked by Hyperion |
| L3 payload table | lives in `Potassium.dll` `.rtdat`; re-anchor after patching the check-in |

`core/live.py` implements the runtime collector (module base resolution, region walk,
read, scan, RVA conversion). It works — it is how the 30.4 MB above was measured — but it
must run against a build whose `.text` is actually exposed, i.e. the payload's own mapped
image after a successful inject, not the vendor's encrypted `RobloxPlayerBeta.exe` at rest.

The `sigdb.json` seeded in `core/offsets.py` contains **template** patterns, not verified
ones. They are placeholders to be replaced by real collected bytes. The Offsets tab is
candid about this: it prints `missing: [...]` rather than inventing numbers.

## Build from source

```powershell
python -m pip install pefile pyinstaller
python -m PyInstaller --noconfirm --onefile --windowed --name Brotassium --paths . app\main.py
```

`Brotassium.exe` is a single 10.5 MB file, no runtime install, no Python needed.

## Layout

```
app/main.py        GUI + attach + diagnostics
core/offsets.py    static scan + golden diff (pefile)
core/live.py       runtime collector (ReadProcessMemory, toolhelp)
core/golden.json   baseline (empty until a real scan succeeds)
```

## Scope

Lab tooling for an asset the operator owns. Vendor binaries are not redistributed; the
release ships only `Brotassium.exe`.

---

## v1.1.0 — Watch tab, and what `/hashes` revealed

### `/hashes` comparison (2026-12-28)

```
Potassium.dll   server 9ea56355...   local 0f267a4d...   DIFF
Potassium.exe   server eb49692a...   local 00c1128e...   DIFF
Decompiler.exe  server eb9cdc23...   local eb9cdc23...   SAME
UJHTsWfaQaTkMszMqHbjxeufjJRbDyJL.dll -> 0f267a4d... = local Potassium.dll
UJHTsWfaQaTkMszMqHbjxeufjJRbDyJL.exe -> 00c1128e... = local bin\Potassium.exe
```

The server hosts **two sets**: a version-pinned pair (the id from `/resource`, which is what
the operator has) and an unprefixed, newer pair. So the local copy is **not stale** — it is
one of the two currently-valid builds. That also explains why `(3).zip` and `(4).zip` are
byte-identical.

### Why "wait" needed a measuring instrument

Waiting has three outcomes and they look identical from the outside:

| kind | watcher signature | meaning |
| --- | --- | --- |
| event resolved | auth host flips to `json-ok` | **works, attach** |
| they shipped something | `/version` or `/hashes` changed recently | keep waiting |
| project is dead | nothing moves for 7 days | waiting is wasted time |

`core/watch.py` distinguishes them. It is deliberately silent unless something moved, and
it prints a verdict:

```
ALIVE          auth host answered JSON        -> run Brotassium and attach
ALIVE_BUILDING something shipped recently     -> keep waiting
FROZEN         nothing moved in 7 days        -> patch the payload instead
```

Measured baseline (2026-12-28 21:37, this network):

```
baseline  build=2.7.6  auth=status-403
quiet     build=2.7.6  auth=status-403
```

### The 403 has two forms, which matters for "wait" and "change IP"

| source | response |
| --- | --- |
| this host's IP `12.12.113.11` | `Sorry, you have been blocked` (hard WAF block) |
| r.jina.ai (other ASN/country) | `Just a moment...` (JS challenge only) |
| nonexistent sibling host | TLS EOF (not configured) |
| any path on the auth host | 403 — **no 404 anywhere**, so the rule is host-wide |
| any path on files./root | normal 404 |

Certificate for the auth host is dedicated and valid to **2027-02-26**, so the hostname is
still configured at the edge — the routing behind it is what is dead.

Consequence: another IP can change *which wall* you hit, but only the `json-ok` form makes
injection work. A JS challenge is just as fatal to a native injector as a hard block.
