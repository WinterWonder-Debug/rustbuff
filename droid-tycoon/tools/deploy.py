"""Copy the local droid-tycoon/ folder to the winterwonder.pro repo and push.

Local droid-tycoon/ is the single source of truth. The winterwonder.pro repo
copy (droidtycoon/) is the deploy target and is updated only by this script,
so the two copies cannot drift. api.php and index.php are part of the local
source and are copied too, so the Players tab and the PHP API stay intact.

When styles.css, app.js or data.js changed, the matching ?v=N number in
index.html is raised in both copies (so browsers load the new file).

It mirrors the folder exactly: files that are not in the local source are
removed from the repo copy.

Usage:
  python droid-tycoon/tools/deploy.py            # sync, commit and push
  python droid-tycoon/tools/deploy.py --dry-run  # show what would change
  python droid-tycoon/tools/deploy.py --check    # report drift; exit 1 if any
  python droid-tycoon/tools/deploy.py --repo DIR # use an existing clone of winterwonder.pro
  python droid-tycoon/tools/deploy.py --no-push  # commit in the clone only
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
SUBDIR = "droidtycoon"
PROTECTED = ("api.php", "index.php")
VERSIONED = ("styles.css", "app.js", "data.js")
SKIP_DIRS = {".git", "__pycache__"}
SKIP_SUFFIXES = {".pyc", ".log"}


def collect(root: Path) -> dict[str, Path]:
    files: dict[str, Path] = {}
    if not root.exists():
        return files
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(root)
        if any(part in SKIP_DIRS for part in rel.parts) or path.suffix.lower() in SKIP_SUFFIXES:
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
    ap = argparse.ArgumentParser(description="Sync local droid-tycoon/ to the winterwonder.pro repo.")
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
        target = collect(target_root)

        # Decide which versioned files differ, so index.html gets its ?v= raised.
        changed_assets = [
            name for name in VERSIONED
            if name in local and (name not in target or norm(local[name]) != norm(target[name]))
        ]
        index_path = local["index.html"]
        index_text = index_path.read_bytes().decode("utf-8", "replace")
        target_index = target.get("index.html")
        target_html = target_index.read_bytes().decode("utf-8", "replace") if target_index else ""
        bumped_text, version_notes = bump_assets(index_text, changed_assets, target_html)
        final_local = {rel: path for rel, path in local.items()}
        final_bytes: dict[str, bytes] = {}
        if bumped_text != index_text:
            # keep the file's own line endings: write the bumped text only once, at apply time
            final_bytes["index.html"] = bumped_text.encode("utf-8")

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
            print("In sync: local droid-tycoon/ and the winterwonder.pro droidtycoon/ copy are identical.")
            return 0

        for rel in added:
            print(f"  add     {rel}")
        for rel in changed:
            print(f"  change  {rel}")
        for rel in removed:
            print(f"  remove  {rel}")
        if version_notes:
            print("Version bumps in index.html: " + ", ".join(version_notes))

        if args.check:
            print("Drift found. Run tools/deploy.py to sync the repo copy.")
            return 1
        if args.dry_run:
            print("Dry run: nothing was written, committed or pushed.")
            return 0

        # Apply to the local source (index.html bump) and mirror it to the target.
        if "index.html" in final_bytes:
            index_path.write_bytes(final_bytes["index.html"])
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
        lines = [f"Sync Droid Tycoon from the local droid-tycoon/ source.", ""]
        lines.append("Changed files: " + ", ".join(staged) if staged else "No file list.")
        lines += ["", "The local droid-tycoon/ folder is the single source of truth; droidtycoon/ in this",
                  "repo is a mirror written by tools/deploy.py.", "",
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
