# Potassium 2.7.6 — reverse engineering report

Target build: `versionPotassium=2.7.6`, `versionRoblox=version-52ce6b53b208434f`,
`versionUI=1.0.7`, `versionUIv2=1.8.1`.
Host: Windows 11, `LAPTOP-EA88GR2B`, user `LeonW`.
Dumps taken 2026-12-28 between 20:55 and 21:15 local.

---

## 1. What the error actually was

The operator saw two message boxes owned by `csrss` (`#32770`), captioned
`Authentication Error` with the body `Unknown error`, produced a few seconds after
clicking **Attach to running clients**.

Timeline captured by `elevated_watch.ps1` (kept in `artifacts/`):

```
20:00:55  RobloxPlayerBeta starts
20:01:03  bin\Potassium.exe spawns, ppid = shell, cmd = "...\bin\Potassium.exe" 46248   (+7.5 s)
20:01:13  DNS  auth-3430394859384.potassium.pro -> 198.18.1.12  (proxy TUN)
20:01:18  RobloxPlayerBeta -> 198.18.1.12:443 Established
20:01:22  WINDOW pid=1192 owner=csrss class='#32770' title='Authentication Error'
20:01:26  POPUP_EVENT caption='Authentication Error' message='Unknown error'
```

Two facts follow directly:

1. The dialog is a **native `MessageBoxA`** — `bin\Potassium.exe` imports exactly one
   user32 symbol, `MessageBoxA`. It is not the web UI and not Roblox.
2. The client reaches the auth host and *then* fails, so name resolution, TCP and the
   proxy path all work; what fails is the auth exchange itself.

Endpoint behaviour measured from several independent exit nodes:

| probe | result |
| --- | --- |
| `GET https://auth-3430394859384.potassium.pro/` | **HTTP/1.1 403 Forbidden**, `Server: cloudflare`, title `Sorry, you have been blocked` |
| same from real Chrome | identical 403 |
| same from 4 different egress nodes (Boston / UK / Ashburn / VPS) | identical 403 |
| `GET https://api.potassium.pro/login` | HTTP 400 (route exists, wrong method/body) |
| `POST https://api.potassium.pro/login {}` | HTTP 400 `not found` |
| `GET https://files.potassium.pro/version` | 200 JSON (see below) |

So `auth-…potassium.pro` is being hard-blocked at Cloudflare's edge, independent of the
client's IP. The injected client receives a WAF HTML page instead of an auth response,
the loader maps that to a generic TLS/HTTP error, and the injector prints the catch-all
`Unknown error`. **The injection never reaches the Roblox process** — confirmed by a full
393 MB dump of `RobloxPlayerBeta`: no `Potassium.dll`, no `potassium.pro`, no
`auth-…` anywhere in it.

---

## 2. Binary structure

| file | size | sha256 (first 32) | notes |
| --- | --- | --- | --- |
| `Potassium.exe` | 26,963,968 | `EFF4C9D055A30EC3B2E6CF3070B42360` | Tauri shell |
| `bin\Potassium.exe` | 16,827,904 | `00C1128E7107AC7E871B80495A8B2432` | injector |
| `bin\Potassium.dll` | 8,948,736 | `0F267A4DB4A979C1E9978624C407BBFF` | payload |
| `bin\Decompiler.exe` | 2,788,352 | `EB9CDC2394B3A807DE2EDB19D7DC1B81` | Luau decompiler |

### Packer

Both executables share one commercial protector:

* `.text`, `.rdata`, `.data`, `.pdata` have `PointerToRawData = 0`, `SizeOfRawData = 0`
  — i.e. the *original* sections are blank on disk.
* Two extra sections with randomized names (`.N_#`, `.}Uj` in the shell; `.o<[`, `.Dy5`,
  `.1<X` in the injector) carry a single encrypted image.
* `AddressOfEntryPoint` points **inside** the encrypted section
  (shell: `RVA 0x02735DB6`; injector: inside `.1<X`).
* Entropy of the encrypted section: 7.93 / 7.81.
* No import table survives; only the stub's six `kernel32` imports remain
  (`LoadLibraryA`, `GetProcAddress`, `GetModuleHandleA`, `HeapAlloc`, `HeapFree`, `ExitProcess`).
* On-disk string extraction yields **zero** business strings — the shell we string-scanned
  had 96,045 printable runs, none of them product text.

### Payload DLL

`bin\Potassium.dll` is already a manual-map image:

* valid PE32+ header, `.text/.rdata/.data/.pdata/.rsrc` plus three non-standard sections
  `.rtdat` (0xA0000), `.rtcod` (0x2BC000), `.ehs/.ehx/.rtreloc`.
* **no import directory at all** — the import list is empty, so the loader has to patch
  the IAT by hand.
* This is consistent with the injector calling `LdrLoadDll` + `CreateRemoteThread`
  (both symbols are present in the injector's live memory at
  `0x7FFC8B67C000 + 0x1FE42C` and `+ 0x0FEF48` respectively).

---

## 3. Live extraction

Because everything on disk is encrypted, the analysis moved to live memory.

| process | dump | size | regions |
| --- | --- | --- | --- |
| `Potassium.exe` (shell) pid 33864 / 13408 | `analysis/dump_shell` | 216 MB | 861 |
| `msedgewebview2` renderer pid 37836 | `analysis/dump_renderer` | 309 MB | 963 |
| `bin\Potassium.exe` pid 13976 | `analysis/dump_injector` | 83 MB | 223 |
| `RobloxPlayerBeta.exe` pid 48240 | `analysis/dump_roblox` | 393 MB | 856 |

Region maps for all four are committed under `artifacts/memory/`.

### 3.1 Shell `.rdata` — where the business logic lives

The shell's decrypted `.rdata` sits at `0x7FF730CBD000` (12.1 MB). The product strings
cluster at `0x5E4000–0x625000`. The full carve is
`artifacts/shell_internal_strings.txt` (105,558 strings); the interesting ones:

```
https://api.potassium.pro/login
Incorrect username or password.
Login succeeded but no session token was returned.
preferred_username   name   sub
Bearer
A valid Potassium MCP bearer token is required.        src\mcp.rs
logoutsession_statusws_clientsrun_scriptmcp_statusmcp_replyintegrations_status
integration_connectintegration_disconnectset_configset_multi_instancews_listening
detachscripts_listscripts_readscripts_writescripts_create_filescripts_create_folder
scripts_deletescripts_revealscripts_renamescripts_move...
https://files.potassium.pro/version
https://files.potassium.pro/resource
https://files.potassium.pro/hashes
https://files.potassium.pro/gui_name
the version response has no 'versionRoblox'
version response is missing 'versionPotassium'
resource response is missing 'version'
this deployment is not a WindowsPlayer build
Couldn't reach the download server:
Windows Defender flagged ... and removed it. Add Potassium's folder to Defender's exclusions
No client attached, attach before running a script.
Nothing to run, the script is empty.
Luau analyzer failed to initialize
MoonScript engine failed to initialize
Closing Roblox
Looking up the build
```

Backend libraries identified from their own paths left in `.rdata`:

* `tauri-2.11.2`, `tao-0.35.3`, `wry` (WebView2 embedding)
* `axum-0.8.9` (local HTTP/WS server for MCP)
* `tokio-tungstenite-0.29.0`, `hyper-1.10.1`, `hyper-util-0.1.20`, `http-1.4.1`
* `chrono-0.4.45`, `sqlite3` (MCP transcript store)

### 3.2 Embedded front-end

The Tauri asset table is plaintext inside `.rdata` and resolves to brotli-compressed
module bodies:

```
/assets/index-DRZeOjJV.js        @ 0x2C841D
/assets/index-RbXbFe2B.css       @ 0x58AE4F
/assets/webview-BnvROuOO.js      @ 0x3A9C92
/assets/editor.worker-DyuDvpVp.js@ 0x5D628E
/assets/login-bg-BHqJBpQS.jpg
/assets/login-winter-BFGsRurw.svg
/assets/login-halloween-DKJwyBeq.png
```

The compressed bodies are **not** plain brotli (`brotli`, `zstd`, `deflate`, `lzma`,
`gzip` all fail at every offset within 4 KB of the name), so the protector is
re-encoding them. The **decompressed** front-end does exist in the renderer V8 heap and
was carved out; the largest recovered modules are committed under `artifacts/carved/`
(182 KB parser bundle, 145 KB Monaco/CSS, 68 KB module, 17 KB SPA runtime …).

### 3.3 Injector

`bin\Potassium.exe` polls its parent, then:

1. validates the target is a real `RobloxPlayerBeta` (`NtQueryInformationProcess`
   is its only ntdll import);
2. performs the auth round-trip described in §1;
3. on success maps `Potassium.dll` by hand (`LdrLoadDll`, `CreateRemoteThread`,
   `SetWindowsHookEx` all resolvable in its live heap);
4. on failure calls `MessageBoxA(0, "Unknown error", "Authentication Error", MB_ICONERROR)`
   — that is the dialog the operator saw.

The injector does **not** write a log, which is why the previous session could only see
network-level evidence.

---

## 4. Why it fails now and not before

Nothing in the local environment blocks injection any more:

* VBS/HVCI disabled, `hypervisorlaunchtype off` (applied previously, survives reboot)
* MuMu service + `MuMuNxSup` driver disabled
* Defender real-time was off during the whole capture — and the fresh `(4)` folder is the
  one now excluded

What *did* change is the **remote** side:

* the shipped build is `2.7.6`, and `files.potassium.pro/version` still advertises
  `2.7.6` + `version-52ce6b53b208434f`, so the client is not outdated;
* but `auth-3430394859384.potassium.pro` now answers **403 from Cloudflare** for every
  client and every egress node tested. The build-specific auth host has either been
  rotated, rate-limited into WAF-blocking, or the deployment has been retired.

That single fact explains the whole symptom set: login works (the account/JWT path at
`api.potassium.pro/login` is separate and reachable), injection is attempted, the
per-build auth call is refused, and the loader aborts with a generic message.

### What would actually fix it

1. Do not pin the client to `auth-3430394859384` in code — but that requires a build the
   vendor has not shipped.
2. Ask the vendor to either whitelist the current egress IPs on `auth-*` or issue a
   build with a reachable auth host. Provide them: build `2.7.6`,
   Roblox `0.751.0.7511605` / `version-52ce6b53b208434f`, error `2147549186`
   (`0x80010002` RPC_E_CALL_CANCELED) and the Cloudflare `CF-RAY` values observed.
3. Until a new build exists, no local setting can make this auth call succeed — the
   403 is generated before the request reaches Potassium's own backend.

---

## 5. Reproduction commands

```powershell
# live dump of any target (admin required for the shell / injector)
python tools/dumpmem.py <pid> analysis\dump_<tag> <tag>

# carve JS/CSS/printable blobs out of a dump
python tools/carve2.py

# recover product strings from the shell .rdata
python tools/msgs.py
python tools/anchors.py

# module inventory inside an injector dump
python tools/injmods.py
```

### Packer / protect notes (for future work)

* The encrypted section restores the original image in memory; `dump_shell` and
  `dump_injector` therefore contain the **decrypted** `.text` for those regions, which is
  why `injmods.py` can see 29 page-headers and why business strings are readable.
* The payload is a manual-map image: to analyse `Potassium.dll` statically, dump it from
  Roblox **after** a successful inject and fix up the `.rtcod` section (`OEP` is 0 in all
  dumped copies, so treat it as a reconstructed image rather than a loadable PE).
