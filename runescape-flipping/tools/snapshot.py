"""Build prices-fallback.json, the saved price snapshot used when live prices fail.

Fetches the mapping, latest and 1h payloads from the OSRS Wiki real-time prices
API, keeps only the fields the simulator uses, and writes prices-fallback.json
next to index.html. Run it after big market changes or every few weeks:

  python runescape-flipping/tools/snapshot.py
"""
from __future__ import annotations

import json
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
API = "https://prices.runescape.wiki/api/v2/osrs"
AGENT = "winterwonder-ge-flipper/1.0 (https://winterwonder.pro/ge/; price snapshot)"
OUT = ROOT / "prices-fallback.json"
MAP_FIELDS = ("id", "name", "members", "limit", "icon")
LATEST_FIELDS = ("high", "low")
HOUR_FIELDS = ("avgHighPrice", "avgLowPrice", "highPriceVolume", "lowPriceVolume")


def get(path: str) -> dict:
    req = urllib.request.Request(API + path, headers={"User-Agent": AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def pick(src: dict | None, fields: tuple[str, ...]) -> dict:
    if not isinstance(src, dict):
        return {}
    return {k: src[k] for k in fields if k in src and src[k] is not None}


def main() -> int:
    print("Fetching mapping, latest and 1h ...", flush=True)
    mapping_raw = get("/mapping")
    latest = get("/latest")
    hourly = get("/1h")
    last_data = latest.get("data") or {}
    hour_data = hourly.get("data") or {}
    ids = {str(k) for k in last_data if pick(last_data[k], ("high", "low"))}
    mapping = []
    for m in mapping_raw if isinstance(mapping_raw, list) else []:
        if str(m.get("id")) not in ids:
            continue
        mapping.append({k: m[k] for k in MAP_FIELDS if k in m and m[k] is not None})
    snap = {
        "time": int(latest.get("time") or time.time()),
        "latest": {"time": latest.get("time"), "data": {i: pick(last_data.get(i), LATEST_FIELDS) for i in ids}},
        "hourly": {"time": hourly.get("time"), "data": {i: pick(hour_data.get(i), HOUR_FIELDS) for i in ids}},
        "mapping": mapping,
    }
    text = json.dumps(snap, separators=(",", ":"), ensure_ascii=False)
    OUT.write_text(text, encoding="utf-8")
    print(f"Wrote {OUT.name}: {len(mapping)} items, {len(text) / 1024:.0f} KB, prices from {time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime(snap['time']))}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
