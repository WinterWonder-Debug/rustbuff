"""Refresh Droid Tycoon data from DroidIndex and show what changed.

What it does:
  1. Downloads fresh DroidIndex pages (droid list, droid pages, rebirth paths,
     missing droid images) into a cache folder.
  2. Runs tools/extract_data.py into a candidate data.js. The current file is
     not touched yet.
  3. Prints a clear diff: new and removed droids, changed values, rebirth path
     changes, meta changes and new images.
  4. Asks before applying. On yes it writes data.js, copies new images and
     bumps the data.js?v=N value in index.html.

It never commits or pushes.

Usage:
  python droid-tycoon/tools/refresh_data.py            # download, diff, ask
  python droid-tycoon/tools/refresh_data.py --dry-run  # download, diff, write nothing
  python droid-tycoon/tools/refresh_data.py --apply    # download, diff, apply without asking
  python droid-tycoon/tools/refresh_data.py --cache DIR  # reuse DIR instead of a temp folder
"""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

BASE = "https://droidindex.com"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")
ROOT = Path(__file__).resolve().parents[1]
EXTRACTOR = Path(__file__).with_name("extract_data.py")

VARIANTS = ["default", "gold", "diamond", "rainbow", "beskar", "galactic", "stellar",
            "kyber", "kyberGreen", "kyberBlue", "kyberPurple", "kyberYellow", "scourge"]
VLABEL = {"default": "Default", "gold": "Gold", "diamond": "Diamond", "rainbow": "Rainbow",
          "beskar": "Beskar", "galactic": "Galactic", "stellar": "Stellar", "kyber": "Kyber",
          "kyberGreen": "Kyber Green", "kyberBlue": "Kyber Blue", "kyberPurple": "Kyber Purple",
          "kyberYellow": "Kyber Yellow", "scourge": "Scourge"}


# ---------- download ----------

def fetch(url: str, tries: int = 3, timeout: int = 25) -> bytes:
    last: Exception | None = None
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    for i in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except Exception as exc:  # network error, 404, timeout
            last = exc
            if i + 1 < tries:
                time.sleep(1.5 * (i + 1))
    raise RuntimeError(f"cannot download {url}: {last}")


def fetch_page(url: str, min_bytes: int = 500) -> bytes:
    data = fetch(url)
    if len(data) < min_bytes:
        raise RuntimeError(f"page looks empty ({len(data)} bytes): {url}")
    return data


def download_pages(cache: Path, assets_dir: Path) -> list[str]:
    """Fill the cache folder and return the card paths that are missing locally."""
    for sub in ("droids", "paths", "cards"):
        (cache / sub).mkdir(parents=True, exist_ok=True)

    index = fetch_page(BASE + "/droids").decode("utf-8", "replace")
    (cache / "index.html").write_text(index, encoding="utf-8")

    slugs = sorted(set(re.findall(r'href="/droids/([a-z0-9-]+)"', index)))
    if len(slugs) < 50:
        raise RuntimeError(f"found only {len(slugs)} droid links on {BASE}/droids; page layout may have changed")
    cards = sorted(set(re.findall(r"/cards/droids/[a-z0-9-]+\.(?:webp|png)", index)))

    (cache / "slugs.txt").write_text("\n".join(slugs) + "\n", encoding="utf-8")
    (cache / "cardpaths.txt").write_text("\n".join(cards) + "\n", encoding="utf-8")

    def save_page(url: str, dest: Path) -> None:
        dest.write_bytes(fetch_page(url))

    jobs = [(f"{BASE}/droids/{slug}", cache / "droids" / f"{slug}.html") for slug in slugs]
    jobs += [(f"{BASE}/guides/rebirth-path-{n}", cache / "paths" / f"path{n}.html") for n in range(1, 7)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(save_page, url, dest) for url, dest in jobs]
        for fut in concurrent.futures.as_completed(futures):
            fut.result()

    needed: list[str] = []
    for path in cards:
        name = path.rsplit("/", 1)[1]
        if (assets_dir / name).exists():
            continue
        data = fetch(BASE + path)
        head = data[:4]
        if head not in (b"\x89PNG", b"RIFF") or len(data) < 200:
            raise RuntimeError(f"image looks broken: {path}")
        (cache / "cards" / name).write_bytes(data)
        needed.append(path)
    return needed


# ---------- formatting helpers ----------

def fmt_num(value) -> str:
    if value is None:
        return "none"
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, (int, float)):
        n = float(value)
        for suffix, scale in (("T", 1e12), ("B", 1e9), ("M", 1e6), ("K", 1e3)):
            if abs(n) >= scale:
                return f"{n / scale:.3g}{suffix}"
        if n == int(n):
            return str(int(n))
        return f"{n:.3g}"
    return short(value)


def short(value, limit: int = 90) -> str:
    if value is None:
        return "none"
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= limit else text[: limit - 3] + "..."


def same(a, b) -> bool:
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool) and not isinstance(b, bool):
        return abs(float(a) - float(b)) <= 1e-9 * max(1.0, abs(float(a)), abs(float(b)))
    return a == b


def fmt_protocol(bonus) -> str:
    if not bonus:
        return "none"
    return f"credits x{short(bonus.get('credits'))}, craft +{short(bonus.get('craft'))}"


def fmt_recipe(recipe, names: dict[str, str]) -> str:
    if not recipe:
        return "none"
    parts = []
    for item in recipe:
        name = names.get(item["id"], item["id"])
        parts.append(f"{item['count']}x {name}" if item.get("count", 1) > 1 else name)
    return " + ".join(parts)


def fmt_reqs(reqs) -> str:
    return ", ".join(f"{r['id']} ({r['tier']})" for r in (reqs or [])) or "none"


def pretty_date(iso: str) -> str:
    try:
        d = datetime.date.fromisoformat(iso)
        return f"{d.strftime('%b')} {d.day}, {d.year}"
    except ValueError:
        return iso


# ---------- diff ----------

def diff_droid(old: dict, new: dict, names: dict[str, str]) -> list[str]:
    out: list[str] = []
    for field in ("name", "rarity", "cls", "fusion", "iconic", "icon", "dexPage", "dexCard",
                  "companionPerk", "iconicEffect", "protocolPower"):
        if old.get(field) != new.get(field):
            out.append(f"{field}: {short(old.get(field))} -> {short(new.get(field))}")
    if not same(old.get("base"), new.get("base")):
        out.append(f"base: {fmt_num(old.get('base'))} -> {fmt_num(new.get('base'))}/s")

    for label, field in (("income", "income"), ("perk", "perks")):
        a, b = old.get(field) or {}, new.get(field) or {}
        keys = VARIANTS + sorted((set(a) | set(b)) - set(VARIANTS))
        for key in keys:
            if a.get(key) == b.get(key) or (field == "income" and same(a.get(key), b.get(key))):
                continue
            label_k = VLABEL.get(key, key)
            if field == "income":
                out.append(f"income {label_k}: {fmt_num(a.get(key))} -> {fmt_num(b.get(key))}/s")
            else:
                out.append(f"perk {label_k}: {short(a.get(key))} -> {short(b.get(key))}")

    a, b = old.get("protocolBonus") or {}, new.get("protocolBonus") or {}
    for key in VARIANTS + sorted((set(a) | set(b)) - set(VARIANTS)):
        if a.get(key) != b.get(key):
            out.append(f"protocol {VLABEL.get(key, key)}: {fmt_protocol(a.get(key))} -> {fmt_protocol(b.get(key))}")

    ra, rb = fmt_recipe(old.get("recipe"), names), fmt_recipe(new.get("recipe"), names)
    if ra != rb:
        out.append(f"recipe: {ra} -> {rb}")

    na, nb = old.get("notes") or [], new.get("notes") or []
    if na != nb:
        for note in na:
            if note not in nb:
                out.append(f"note removed: {note}")
        for note in nb:
            if note not in na:
                out.append(f"note added: {note}")
    return out


def diff_data(old: dict | None, new: dict, new_images: list[str]) -> list[str]:
    lines: list[str] = []
    if old is None:
        lines.append("No current data.js to compare against; everything counts as new.")
        old = {"meta": {}, "droids": [], "paths": {}}

    # Meta
    ma, mb = old.get("meta") or {}, new.get("meta") or {}
    meta: list[str] = []
    for field in ("gameVersion", "checked", "sources"):
        if ma.get(field) != mb.get(field):
            meta.append(f"  meta {field}: {short(ma.get(field))} -> {short(mb.get(field))}")
    if ma.get("finishPower") != mb.get("finishPower"):
        meta.append("  meta finishPower changed")
    na, nb = ma.get("notes") or [], mb.get("notes") or []
    for note in na:
        if note not in nb:
            meta.append(f"  note removed: {note}")
    for note in nb:
        if note not in na:
            meta.append(f"  note added: {note}")

    # Droids
    old_d = {d["id"]: d for d in old.get("droids") or []}
    new_d = {d["id"]: d for d in new.get("droids") or []}
    names = {sid: d.get("name", sid) for sid, d in {**old_d, **new_d}.items()}
    added = [new_d[sid] for sid in new_d if sid not in old_d]
    removed = [old_d[sid] for sid in old_d if sid not in new_d]
    changed: list[tuple[dict, list[str]]] = []
    for sid in new_d:
        if sid not in old_d:
            continue
        changes = diff_droid(old_d[sid], new_d[sid], names)
        if changes:
            changed.append((new_d[sid], changes))

    # Rebirth paths
    paths: list[str] = []
    p_old, p_new = old.get("paths") or {}, new.get("paths") or {}
    for n in sorted(set(p_old) | set(p_new), key=lambda s: int(s) if s.isdigit() else 999):
        ao = {(r["from"], r["to"]): r for r in p_old.get(n, [])}
        bn = {(r["from"], r["to"]): r for r in p_new.get(n, [])}
        for key in sorted(bn):
            label = f"  path {n}, row {key[0]} -> {key[1]}: "
            if key not in ao:
                paths.append(label + f"NEW ({bn[key].get('creditsText')}; {fmt_reqs(bn[key].get('requirements'))})")
                continue
            a, b = ao[key], bn[key]
            parts = []
            if a.get("creditsText") != b.get("creditsText") or not same(a.get("credits"), b.get("credits")):
                parts.append(f"credits {a.get('creditsText')} -> {b.get('creditsText')}")
            if fmt_reqs(a.get("requirements")) != fmt_reqs(b.get("requirements")):
                parts.append(f"requirements [{fmt_reqs(a.get('requirements'))}] -> [{fmt_reqs(b.get('requirements'))}]")
            for field in ("unlocks", "super"):
                if a.get(field) != b.get(field):
                    parts.append(f"{field}: {short(a.get(field))} -> {short(b.get(field))}")
            if parts:
                paths.append(label + "; ".join(parts))
        for key in sorted(set(ao) - set(bn)):
            paths.append(f"  path {n}, row {key[0]} -> {key[1]}: REMOVED")

    if not (meta or added or removed or changed or paths or new_images):
        return []

    if meta:
        lines.append("Meta:")
        lines += meta
    lines.append("")
    lines.append(f"New droids ({len(added)}):")
    for d in added:
        kind = " fusion" if d.get("fusion") else ""
        lines.append(f"  + {d['name']} [{d['id']}] - {d['rarity']} {d['cls']}{kind}, base {fmt_num(d.get('base'))}/s, icon {d.get('icon')}")
    if removed:
        lines.append("")
        lines.append(f"Removed droids ({len(removed)}):")
        for d in removed:
            lines.append(f"  - {d['name']} [{d['id']}] - {d['rarity']} {d['cls']}")
    lines.append("")
    lines.append(f"Changed droids ({len(changed)}):")
    for d, changes in changed:
        lines.append(f"  {d['name']} [{d['id']}]")
        for change in changes:
            lines.append(f"    - {change}")
    lines.append("")
    lines.append(f"Rebirth path changes ({len(paths)}):")
    lines += paths or ["  none"]
    if new_images:
        lines.append("")
        lines.append(f"New images ({len(new_images)}):")
        lines += [f"  + assets/droids/{p.rsplit('/', 1)[1]}" for p in new_images]
    return lines


# ---------- apply ----------

def bump_version(html: str, pattern: str) -> tuple[str, str]:
    """Increase the ?v=N number in one script/link tag. Return (new html, note)."""
    match = re.search(pattern, html)

    def repl(m: re.Match) -> str:
        return f"{m.group(1)}{int(m.group(2)) + 1}"

    if not match:
        return html, "no ?v= number found"
    old = match.group(0)
    return html[: match.start()] + repl(match) + html[match.end():], f"{old} -> {old[:-len(match.group(2))]}{int(match.group(2)) + 1}"


def apply_changes(candidate: Path, cache: Path, new_images: list[str], new_meta: dict) -> None:
    shutil.copyfile(candidate, ROOT / "data.js")
    print(f"  wrote data.js (from {candidate})")

    assets_dir = ROOT / "assets" / "droids"
    assets_dir.mkdir(parents=True, exist_ok=True)
    for path in new_images:
        name = path.rsplit("/", 1)[1]
        shutil.copyfile(cache / "cards" / name, assets_dir / name)
        print(f"  added assets/droids/{name}")

    index_file = ROOT / "index.html"
    html = index_file.read_text(encoding="utf-8")
    original = html
    html, data_note = bump_version(html, r"(data\.js\?v=)(\d+)")
    if html != original:
        index_file.write_text(html, encoding="utf-8")
        print(f"  index.html: {data_note}")

    version = new_meta.get("gameVersion")
    checked = new_meta.get("checked")
    if version:
        html = re.sub(r'(<span class="meta-pill">Game v)[^<]*(</span>)',
                      lambda m: m.group(1) + str(version) + m.group(2), html)
    if checked:
        html = re.sub(r'(<span class="meta-pill">Data checked )[^<]*(</span>)',
                      lambda m: m.group(1) + pretty_date(str(checked)) + m.group(2), html)
    if html != (index_file.read_text(encoding="utf-8")):
        index_file.write_text(html, encoding="utf-8")
        print(f"  index.html: header pills set to Game v{version}, Data checked {pretty_date(str(checked))}")


# ---------- main ----------

def main() -> int:
    ap = argparse.ArgumentParser(description="Refresh Droid Tycoon data from DroidIndex and show the diff.")
    ap.add_argument("--dry-run", action="store_true", help="show the diff only; write nothing")
    ap.add_argument("--apply", action="store_true", help="apply the changes without asking")
    ap.add_argument("--cache", help="folder for downloaded pages (default: a new temp folder)")
    args = ap.parse_args()

    cache = Path(args.cache).resolve() if args.cache else Path(tempfile.mkdtemp(prefix="dt-refresh-"))
    assets_dir = ROOT / "assets" / "droids"

    print(f"Droid Tycoon data refresh. Project: {ROOT}")
    print(f"Cache: {cache}")
    print("Downloading DroidIndex pages ...", flush=True)
    try:
        new_images = download_pages(cache, assets_dir)
    except RuntimeError as exc:
        print(f"FAILED: {exc}")
        print("Nothing was changed.")
        return 1
    slugs = (cache / "slugs.txt").read_text(encoding="utf-8").split()
    print(f"  downloaded {len(slugs)} droid pages, 6 rebirth path pages, {len(new_images)} new images")

    candidate = cache / "data.js"
    print("Running extractor ...", flush=True)
    proc = subprocess.run(
        [sys.executable, str(EXTRACTOR), "--src", str(cache), "--out", str(candidate)],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    output = (proc.stdout or "").strip()
    if output:
        print("Extractor output:")
        for line in output.splitlines():
            print(f"  {line}")
    if proc.returncode != 0 or not candidate.exists():
        err = (proc.stderr or "").strip()
        print("FAILED: the extractor could not build data.js.")
        if err:
            print("Extractor error:")
            for line in err.splitlines():
                print(f"  {line}")
        print("Nothing was changed. A new game version may need new rules or overrides in extract_data.py.")
        return 2

    try:
        new_data = json.loads(candidate.read_text(encoding="utf-8").split("window.DT_DATA = ", 1)[1].rstrip().rstrip(";"))
    except Exception as exc:
        print(f"FAILED: cannot read the new data.js: {exc}")
        return 2
    old_file = ROOT / "data.js"
    old_data = None
    if old_file.exists():
        text = old_file.read_text(encoding="utf-8")
        old_data = json.loads(text[text.index("{"): text.rindex("}") + 1])

    lines = diff_data(old_data, new_data, new_images)
    meta = new_data.get("meta") or {}
    print()
    print(f"Extracted: {len(new_data.get('droids', []))} droids, game version {meta.get('gameVersion')}, checked {meta.get('checked')}")
    if not lines:
        print("No changes: data.js and images already match DroidIndex.")
        return 0

    print("=== Changes vs current data.js ===")
    print("\n".join(lines))
    print()
    summary = []
    for label, key in (("new droid", "New droids ("), ("removed droid", "Removed droids ("),
                       ("changed droid", "Changed droids ("), ("path change", "Rebirth path changes ("),
                       ("new image", "New images (")):
        for line in lines:
            if line.startswith(key):
                count = int(line[len(key):-2])
                if count:
                    summary.append(f"{count} {label}{'s' if count != 1 else ''}")
    if any(line.startswith("Meta:") for line in lines):
        summary.insert(0, "meta changed")
    print("Total: " + ", ".join(summary))

    if args.dry_run:
        print("Dry run: nothing was written. data.js and images are unchanged.")
        return 0
    if not args.apply:
        if not sys.stdin.isatty():
            print("Not applied: no terminal to ask in. Run again with --apply to write these changes.")
            return 0
        try:
            answer = input("Apply these changes to the project? [y/N] ").strip().lower()
        except EOFError:
            answer = ""
        if answer not in ("y", "yes"):
            print("Not applied. data.js and images are unchanged.")
            return 0

    print("Applying ...")
    apply_changes(candidate, cache, new_images, meta)
    print("Done. Next steps:")
    print("  1. Open index.html in a browser and check the changed droids and values.")
    print("  2. If all looks right, commit and push. The helper did not commit or push.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
