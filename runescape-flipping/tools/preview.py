"""Local preview server for the GE Flipper simulator (no PHP needed).

Serves the runescape-flipping/ folder on http://127.0.0.1:8788/ and answers
prices.php requests with the same rules as prices.php: it fetches the OSRS Wiki
API with a clear User-Agent and caches each response for a short time.

Usage:
  python runescape-flipping/tools/preview.py            # http://127.0.0.1:8788/
  python runescape-flipping/tools/preview.py --port 8790
"""
from __future__ import annotations

import argparse
import gzip
import json
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
API = "https://prices.runescape.wiki/api/v2/osrs"
AGENT = "winterwonder-ge-flipper/1.0 (https://winterwonder.pro/runescapeflipping/; price relay)"
CACHE_DIR = Path(tempfile.gettempdir()) / "ww-ge-flipper"
LOOKBACKS = {"6h", "24h", "7d", "30d", "6m", "1y"}
TYPES = {"mapping": ("/mapping", 86400), "latest": ("/latest", 30), "1h": ("/1h", 120), "5m": ("/5m", 60)}


def fetch(url: str) -> bytes | None:
    req = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            if resp.status != 200:
                return None
            return resp.read()
    except (urllib.error.URLError, TimeoutError, OSError):
        return None


def upstream(key: str, path: str, ttl: int) -> bytes | None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    file = CACHE_DIR / f"{key}.json"
    now = time.time()
    if file.is_file() and now - file.stat().st_mtime < ttl:
        return file.read_bytes()
    body = fetch(API + path)
    if body is not None:
        try:
            json.loads(body)
        except ValueError:
            body = None
        else:
            file.write_bytes(body)
            return body
    if file.is_file():
        return file.read_bytes()  # stale copy is better than none
    return None


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):  # quieter log
        if "prices.php" in (args[0] if args else "") or "404" in (args[1] if len(args) > 1 else ""):
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path.endswith("/prices.php") or parsed.path == "/prices.php":
            self.handle_prices(urllib.parse.parse_qs(parsed.query))
            return
        super().do_GET()

    def send_json(self, payload: dict, code: int, max_age: int = 0):
        body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "public, max-age=%d" % max_age if max_age else "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_prices(self, query: dict):
        qtype = (query.get("type") or ["latest"])[0]
        if qtype in TYPES:
            path, ttl = TYPES[qtype]
            key = qtype
        elif qtype == "timeseries":
            item_id = (query.get("id") or [""])[0]
            if not item_id.isdigit():
                self.send_json({"error": "Item id must be a number."}, 400)
                return
            lookback = (query.get("lookback") or ["24h"])[0]
            if lookback not in LOOKBACKS:
                lookback = "24h"
            path = "/timeseries?lookback=%s&id=%s" % (lookback, item_id)
            ttl = 300
            key = "ts-%s-%s" % (lookback, item_id)
        else:
            self.send_json({"error": "Unknown price type."}, 400)
            return
        body = upstream(key, path, ttl)
        if body is None:
            self.send_json({"error": "Live prices are not available right now. Try again in a minute."}, 502)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "public, max-age=%d" % ttl)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main() -> int:
    ap = argparse.ArgumentParser(description="Local preview server for GE Flipper (static files + price relay).")
    ap.add_argument("--port", type=int, default=8788)
    args = ap.parse_args()
    handler = partial(Handler, directory=str(ROOT))
    httpd = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    print(f"GE Flipper preview: http://127.0.0.1:{args.port}/  (Ctrl+C to stop)", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
