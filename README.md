# brotassium — Potassium 2.7.6 static + live-memory reversal

Reverse-engineering notes and extracted artifacts for the Roblox executor **Potassium 2.7.6**
(`versionRoblox = version-52ce6b53b208434f`, `versionUI = 1.0.7`, `versionUIv2 = 1.8.1`).

Everything here was produced from a local copy the operator already owned, by analysing
on-disk binaries plus live process memory. No remote service was attacked; all endpoint
probes were plain GET/POST to the vendor's own public API surface.

## TL;DR of the failure the operator saw

* `bin\Potassium.exe <RobloxPID>` is auto-spawned by the Tauri shell ~7.5 s after Roblox starts.
* The injector connects to `auth-3430394859384.potassium.pro` (Cloudflare-fronted).
* That host returns **HTTP 403** for every exit node tried (Boston, UK, Ashburn, VPS) and also
  for a standalone client — a WAF/edge block, not a per-IP rate limit.
* When the auth call fails the loader aborts **before** mapping anything into Roblox and the
  injector shows the native `Authentication Error` / `Unknown error` dialog (MessageBox from
  `bin\Potassium.exe`). No `Potassium.dll` module ever appears in the Roblox process.
* Therefore: the injection itself is fine; **authentication is the blocker**.

See `docs/REPORT.md` for the full chain.

## Layout

| path | contents |
| --- | --- |
| `docs/REPORT.md` | full reverse-engineering writeup + error analysis |
| `docs/payload-sha256.txt` | hashes of the shipped binaries |
| `artifacts/shell_internal_strings.txt` | every printable string carved from the live shell `.rdata` (105k) |
| `artifacts/tauri_commands.json` | recovered Tauri IPC command table |
| `artifacts/strings/` | raw string dumps of shell / injector / payload / decompiler |
| `artifacts/carved/` | JS/CSS modules carved out of Tauri webview memory |
| `artifacts/memory/*.json` | per-region VAD maps for the three dumps |
| `tools/` | the analysis scripts used to produce everything above |

## Reproducing the extraction

```powershell
# 1. dump live process memory (admin for the Tauri shell / injector)
python tools/dumpmem.py <pid> analysis\dump_shell shell
# 2. carve printable blobs (JS/CSS/strings)
python tools/carve2.py
# 3. pull the business strings out of the shell .rdata
python tools/msgs.py ; python tools/anchors.py
```

## Recovered architecture

```
Potassium.exe              Tauri 2.11.2 shell (Rust + axum 0.8.9 + tungstenite), packed
 └─ bin\Potassium.exe      injector, 16.8 MB, packed, MessageBoxA on auth failure
     └─ bin\Potassium.dll  manual-mapped payload, 8.9 MB, zero import table
 └─ bin\Decompiler.exe     Luau decompiler helper (bundled)
```

### Tauri IPC surface (recovered verbatim)

`logout`, `session_status`, `ws_clients`, `run_script`, `mcp_status`, `mcp_reply`,
`integrations_status`, `integration_connect`, `integration_disconnect`, `set_config`,
`set_multi_instance`, `ws_listening`, `detach`, `scripts_list`, `scripts_read`,
`scripts_write`, `scripts_create_file`, `scripts_create_folder`, `scripts_delete`,
`scripts_reveal`, `scripts_rename`, `scripts_move`, `split_section`, `section_path`,
`check_for_update`, `release_notes`, `download_binaries`, `luau_diagnostics`,
`set_always_on_top`, `set_webview_zoom`.

### Backend endpoints

| endpoint | behaviour |
| --- | --- |
| `https://api.potassium.pro/login` | POST; returns JWT (`preferred_username`, `name`, `sub`) |
| `https://files.potassium.pro/version` | `{"versionPotassium","versionRoblox","versionUI","versionUIv2"}` |
| `https://files.potassium.pro/resource` | `{"version": "<opaque-id>"}` |
| `https://files.potassium.pro/hashes` | binary hash manifest used before download |
| `https://files.potassium.pro/gui_name` | UI bundle name |
| `https://auth-3430394859384.potassium.pro` | per-build auth host; **Cloudflare 403** |
| `https://telemetry.potassium.pro`, `https://chat.potassium.pro` | telemetry / MCP chat |

### Error strings recovered from the shell (verbatim)

```
Incorrect username or password.
Login succeeded but no session token was returned.
A valid Potassium MCP bearer token is required.            (src\mcp.rs)
Luau analyzer failed to initialize
MoonScript engine failed to initialize
the version response has no 'versionRoblox'
version response is missing 'versionPotassium'
resource response is missing 'version'
this deployment is not a WindowsPlayer build
Couldn't reach the download server: 
Windows Defender flagged ... and removed it. Add Potassium's folder to Defender's exclusions
The update to ... was undone because Windows Defender ... removed part of it
No client attached, attach before running a script.
Nothing to run, the script is empty.
Script exceeds the ...
```

## Attribution / scope

Internal lab material. Vendor binaries are not redistributed here — only hashes,
derived strings, and addresses. The packer used on both executables is a commercial
protector (empty original sections + single high-entropy overlay + randomized section
names); the payload DLL is a manual-map image with an empty import directory.
