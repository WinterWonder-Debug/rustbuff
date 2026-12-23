"""Copy the local runescape-flipping/ folder to the winterwonder.pro repo and push.

Local runescape-flipping/ is the single source of truth. The winterwonder.pro
repo copy (ge/) is the deploy target and is updated only by this
script, so the two copies cannot drift. prices.php, index.php and tutorial.php
are part of the local source and are copied too, so live prices, icons and
fresh page loads keep working.

When styles.css, engine.js, app.js or tutorial.js changed, the matching ?v=N
number in index.html and tutorial.html is raised in both copies (so browsers
load the new file). The tools/ folder is not copied to the site.

Usage:
  python runescape-flipping/tools/deploy.py            # sync, commit and push
  python runescape-flipping/tools/deploy.py --dry-run  # show what would change
  python runescape-flipping/tools/deploy.py --check    # report drift; exit 1 if any
  python runescape-flipping/tools/deploy.py --repo DIR # use an existing clone of winterwonder.pro
  python runescape-flipping/tools/deploy.py --no-push  # commit in the clone only
"""
from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO_URL = "https://github.com/WinterWonder-Debug/winterwonder.pro.git"
ROOT = Path(__file__).resolve().parents[1]
SUBDIR = "ge"
PROTECTED = ("prices.php", "index.php", "tutorial.php", "index.html", "tutorial.html")
VERSIONED = ("styles.css", "engine.js", "market.js", "app.js", "tutorial.js")
PAGES = ("index.html", "tutorial.html")
SKIP_DIRS = {".git", "__pycache__", "tools", "tests"}
SKIP_SUFFIXES = {".pyc", ".log"}
SKIP_FILES = {"README.md"}


def collect(root: Path, skip_meta: bool = True) -> dict[str, Path]:
    files: dict[str, Path] = {}
    if not root.exists():
        return files
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(root)
        if any(part in SKIP_DIRS for part in rel.parts) or path.suffix.lower() in SKIP_SUFFIXES:
            continue
        if skip_meta and rel.as_posix() in SKIP_FILES:
            continue
        files[rel.as_posix()] = path
    return files


def norm(path: Path) -> bytes:
    """Bytes for comparison; line endings do not count as a change."""
    data = path.read_bytes()
    if data[:4] in (b"\x89PNG", b"RIFF"):
        return data
    try:
        return data.decode("utf-8").replace("\r\n", "\n").encode("utf-8")
    except UnicodeDecodeError:
        return data


def bump_assets(html: str, changed_assets: list[str], target_html: str) -> tuple[str, list[str]]:
    """Raise the ?v= number so it is higher than the number in the repo copy."""
    notes: list[str] = []
    for name in changed_assets:
        local = re.search(re.escape(name) + r"\?v=(\d+)", html)
        if not local:
            continue
        local_n = int(local.group(1))
        remote = re.search(re.escape(name) + r"\?v=(\d+)", target_html)
        new_n = max(local_n, int(remote.group(1)) + 1) if remote else local_n + 1
        if new_n == local_n:
            continue
        html = html[: local.start(1)] + str(new_n) + html[local.end(1):]
        old_label = remote.group(1) if remote else str(local_n)
        notes.append(f"{name}?v={old_label} -> ?v={new_n}")
    return html, notes


def git(repo: Path, *args: str, check: bool = True) -> subprocess.CompletedProcess:
    proc = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True,
                          encoding="utf-8", errors="replace")
    if check and proc.returncode != 0:
        raise RuntimeError((proc.stderr or proc.stdout or f"git {' '.join(args)} failed").strip())
    return proc


def main() -> int:
    ap = argparse.ArgumentParser(description="Sync local runescape-flipping/ to the winterwonder.pro repo.")
    ap.add_argument("--dry-run", action="store_true", help="show changes only; write, commit and push nothing")
    ap.add_argument("--check", action="store_true", help="report drift only; exit 1 when the copies differ")
    ap.add_argument("--repo", help="path to an existing clone of winterwonder.pro (default: a temp clone)")
    ap.add_argument("--no-push", action="store_true", help="commit in the clone but do not push")
    args = ap.parse_args()

    local = collect(ROOT)
    for name in PROTECTED:
        if name not in local:
            print(f"FAILED: {name} is missing from {ROOT}. It must stay in the local source.")
            return 1

    temp_dir: Path | None = None
    try:
        if args.repo:
            repo = Path(args.repo).resolve()
            if not (repo / ".git").exists():
                print(f"FAILED: {repo} is not a git clone of winterwonder.pro.")
                return 1
        else:
            temp_dir = Path(tempfile.mkdtemp(prefix="ww-deploy-"))
            repo = temp_dir / "winterwonder.pro"
            print("Cloning winterwonder.pro ...", flush=True)
            try:
                proc = subprocess.run(["git", "clone", "--quiet", "--depth", "1", REPO_URL, str(repo)],
                                      capture_output=True, text=True, encoding="utf-8", errors="replace")
            except FileNotFoundError:
                print("FAILED: git was not found.")
                return 1
            if proc.returncode != 0:
                print("FAILED: could not clone the repo:")
                print((proc.stderr or proc.stdout).strip())
                return 1

        target_root = repo / SUBDIR
        target = collect(target_root, skip_meta=False)

        # Decide which versioned files differ, so the pages get their ?v= raised.
        changed_assets = [
            name for name in VERSIONED
            if name in local and (name not in target or norm(local[name]) != norm(target[name]))
        ]
        final_local = {rel: path for rel, path in local.items()}
        final_bytes: dict[str, bytes] = {}
        version_notes: list[str] = []
        for page in PAGES:
            if page not in local:
                continue
            page_text = local[page].read_bytes().decode("utf-8", "replace")
            target_page = target.get(page)
            target_html = target_page.read_bytes().decode("utf-8", "replace") if target_page else ""
            bumped_text, notes = bump_assets(page_text, changed_assets, target_html)
            for note in notes:
                version_notes.append(f"{page}: {note}")
            if bumped_text != page_text:
                final_bytes[page] = bumped_text.encode("utf-8")

        def as_norm(rel: str) -> bytes:
            if rel in final_bytes:
                return final_bytes[rel].replace(b"\r\n", b"\n")
            return norm(final_local[rel])

        changed = sorted(r for r in final_local if r in target and as_norm(r) != norm(target[r]))
        added = sorted(r for r in final_local if r not in target)
        removed = sorted(r for r in target if r not in final_local)

        print(f"Source: {ROOT}")
        print(f"Target: {target_root}")
        if not (changed or added or removed):
            print("In sync: local runescape-flipping/ and the winterwonder.pro ge/ copy are identical.")
            return 0

        for rel in added:
            print(f"  add     {rel}")
        for rel in changed:
            print(f"  change  {rel}")
        for rel in removed:
            print(f"  remove  {rel}")
        if version_notes:
            print("Version bumps in the HTML pages: " + ", ".join(version_notes))

        if args.check:
            print("Drift found. Run tools/deploy.py to sync the repo copy.")
            return 1
        if args.dry_run:
            print("Dry run: nothing was written, committed or pushed.")
            return 0

        # Apply to the local source (page bumps) and mirror it to the target.
        for rel, data in final_bytes.items():
            local[rel].write_bytes(data)
        for rel in final_local:
            dest = target_root / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(final_local[rel], dest)
        for rel in removed:
            (target_root / rel).unlink()

        status = git(repo, "status", "--porcelain", "--", SUBDIR).stdout.strip()
        if not status:
            print("Already in sync after copying. Nothing to commit.")
            return 0
        git(repo, "add", "-A", "--", SUBDIR)
        staged = git(repo, "diff", "--cached", "--name-only").stdout.split()
        lines = ["Add the RuneScape GE flipping simulator.", ""]
        lines.append("Changed files: " + ", ".join(staged) if staged else "No file list.")
        lines += ["", "The local runescape-flipping/ folder is the single source of truth; ge/",
                  "in this repo is a mirror written by tools/deploy.py.", "",
                  "🤖 Generated with Freebuff", "Co-Authored-By: Freebuff <noreply@freebuff.com>"]
        git(repo, "commit", "-q", "-m", "\n".join(lines))
        commit = git(repo, "rev-parse", "--short", "HEAD").stdout.strip()
        print(f"Committed {commit} in winterwonder.pro.")
        if args.no_push:
            print("Not pushed (--no-push).")
            return 0
        print("Pushing ...", flush=True)
        git(repo, "push", "origin", "HEAD")
        print("Pushed. The site updates after the server's next pull (about 1 minute).")
        return 0
    except RuntimeError as exc:
        print(f"FAILED: {exc}")
        return 1
    finally:
        if temp_dir is not None:
            shutil.rmtree(temp_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
