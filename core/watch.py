"""
watch.py - tell you WHICH kind of "waiting" you are doing.

Every WATCH_INTERVAL it checks, and only speaks when something actually changed:

  /version       -> new versionPotassium / versionRoblox  = they shipped a build  (good)
  /hashes        -> any hash changed                       = they rebuilt binaries (good)
  auth host      -> status/body class changed              = the block lifted     (good)

Three verdicts printed once they become provable:
  ALIVE_BUILDING  = hashes/version moved within the window   -> keep waiting
  ALIVE_BLOCKED   = build moved, auth still blocked          -> keep waiting
  FROZEN          = nothing moved for FROZEN_DAYS            -> waiting is pointless
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request

INTERVAL = int(os.environ.get("BROT_WATCH_INTERVAL", "900"))     # 15 min
STATE = os.path.join(os.path.dirname(__file__), "watch_state.json")
FROZEN_SECONDS = 7 * 24 * 3600                                  # 7 days

VERSION_URL = "https://files.potassium.pro/version"
HASHES_URL = "https://files.potassium.pro/hashes"
AUTH_URL = "https://auth-3430394859384.potassium.pro/"


def fetch(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": "Brotassium-Watch/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read(800)
    except urllib.error.HTTPError as e:
        return e.code, e.read(800)
    except Exception as e:
        return None, str(e).encode()[:200]


def classify_auth(status, body: bytes) -> str:
    """Turn an auth response into a stable category, so we notice a *change*."""
    if status is None:
        return "unreachable"
    if isinstance(body, bytes):
        t = body.decode("utf-8", "replace")
    else:
        t = str(body)
    low = t.lower()
    if status == 200 and "{" in t:
        return "json-ok"                      # <-- injection would work
    if "just a moment" in low:
        return "js-challenge"
    if "you have been blocked" in low:
        return "waf-blocked"
    if status == 404:
        return "404-route-missing"
    return f"status-{status}"


def probe():
    s1, b1 = fetch(VERSION_URL)
    s2, b2 = fetch(HASHES_URL)
    s3, b3 = fetch(AUTH_URL)
    try:
        version = json.loads(b1) if s1 == 200 else {}
    except Exception:
        version = {}
    try:
        hashes = json.loads(b2) if s2 == 200 else {}
    except Exception:
        hashes = {}
    return {
        "t": int(time.time()),
        "version": version,
        "hashes": hashes,
        "auth": classify_auth(s3, b3),
    }


def load_state():
    if os.path.exists(STATE):
        try:
            return json.load(open(STATE, encoding="utf-8"))
        except Exception:
            pass
    return {"first": None, "last": None, "version": None, "hashes": None, "auth": None, "moved_at": None,
            "events": []}


def diff(old, new):
    ev = []
    if old.get("version") and old["version"] != new["version"]:
        ev.append(f"version changed: {old['version']} -> {new['version']}")
    if old.get("hashes") and old["hashes"] != new["hashes"]:
        changed = [k for k in new["hashes"] if old["hashes"].get(k) != new["hashes"].get(k)]
        ev.append(f"binaries rebuilt: {changed}")
    if old.get("auth") and old["auth"] != new["auth"]:
        ev.append(f"auth host class: {old['auth']} -> {new['auth']}")
    return ev


def tick(say=print):
    st = load_state()
    now = probe()
    now_iso = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(now["t"]))

    if st["first"] is None:
        st["first"] = now["t"]
        st["version"], st["hashes"], st["auth"] = now["version"], now["hashes"], now["auth"]
        say(f"[{now_iso}] baseline taken  "
              f"build={now['version'].get('versionPotassium')}  "
              f"auth={now['auth']}")
        st["last"] = now["t"]
        _save(st)
        return

    events = diff(st, now)
    if events:
        for e in events:
            say(f"[{now_iso}] CHANGED  {e}")
            st["events"].append({"t": now["t"], "what": e})
        st["moved_at"] = now["t"]
        st["version"], st["hashes"], st["auth"] = now["version"], now["hashes"], now["auth"]
    else:
        say(f"[{now_iso}] quiet  auth={now['auth']}  build={st['version'].get('versionPotassium')}")

    # verdict
    moved_at = st.get("moved_at")
    if now["auth"] == "json-ok":
        say("  ==> ALIVE: auth host answered JSON. Run Brotassium and attach now.")
    elif moved_at and time.time() - moved_at < 48 * 3600:
        say("  ==> ALIVE_BUILDING: something shipped recently. Keep waiting.")
    elif time.time() - st["first"] > FROZEN_SECONDS:
        say("  ==> FROZEN: nothing has moved in 7 days. Waiting will not help; patch the payload instead.")

    st["last"] = now["t"]
    _save(st)


def _save(st):
    json.dump(st, open(STATE, "w", encoding="utf-8"), indent=1)


def loop():
    print(f"watching every {INTERVAL}s  (Ctrl+C to stop)")
    while True:
        try:
            tick()
        except KeyboardInterrupt:
            print("\nstopped")
            return
        except Exception as e:
            print(f"[!] {e}")
        time.sleep(INTERVAL)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--once":
        tick()
    else:
        loop()

