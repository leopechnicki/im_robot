"""Rule 11: the image provider removed in 0.8.0 (#136) must not come back.

Scans what we SHIP and what we BUILD FROM for its name (case-insensitive):

  python scripts/banned_provider_check.py --source              tracked repo files
  python scripts/banned_provider_check.py imrobot-1.2.0.tgz python/dist/*.whl python/dist/*.tar.gz <dir> ...

Archives (.tgz / .tar.gz / .whl / .zip) are read member by member, directories
are walked. Exit 1 on any hit. Only CHANGELOG.md may name it (release history,
never rewritten), and only in --source mode: CHANGELOG.md is not shipped.
The name is assembled at runtime so this file does not match itself.
Release gate: .github/workflows/release-gate.yml.
"""

from __future__ import annotations

import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path

BANNED = ("pollin" + "ations").encode()
SOURCE_ALLOWED = {"CHANGELOG.md"}


def _hit(data: bytes) -> bool:
    return BANNED in data.lower()


def scan_archive(path: Path) -> tuple[int, list[str]]:
    hits: list[str] = []
    n = 0
    name = path.name.lower()
    if name.endswith((".tgz", ".tar.gz")):
        with tarfile.open(path, "r:gz") as tf:
            for m in tf.getmembers():
                if m.isfile():
                    n += 1
                    f = tf.extractfile(m)
                    if f is not None and _hit(f.read()):
                        hits.append(f"{path.name}:{m.name}")
    elif name.endswith((".whl", ".zip")):
        with zipfile.ZipFile(path) as zf:
            for info in zf.infolist():
                if not info.is_dir():
                    n += 1
                    if _hit(zf.read(info)):
                        hits.append(f"{path.name}:{info.filename}")
    else:
        raise SystemExit(f"not an archive this check reads: {path}")
    return n, hits


def scan_dir(root: Path) -> tuple[int, list[str]]:
    hits: list[str] = []
    n = 0
    for p in root.rglob("*"):
        if p.is_file():
            n += 1
            if _hit(p.read_bytes()):
                hits.append(str(p))
    return n, hits


def scan_source(repo: Path) -> tuple[int, list[str]]:
    files = subprocess.run(
        ["git", "ls-files", "-z"], cwd=repo, capture_output=True, check=True
    ).stdout.split(b"\0")
    hits: list[str] = []
    n = 0
    for raw in files:
        rel = raw.decode()
        if not rel or rel in SOURCE_ALLOWED:
            continue
        p = repo / rel
        if p.is_file():
            n += 1
            if _hit(p.read_bytes()):
                hits.append(rel)
    return n, hits


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 2
    total, hits = 0, []
    for arg in argv:
        if arg == "--source":
            n, h = scan_source(Path(__file__).resolve().parents[1])
            what = "tracked files (CHANGELOG.md exempt)"
        else:
            p = Path(arg)
            if not p.exists():
                print(f"::error::rule-11 check: {arg} does not exist")
                return 1
            n, h = scan_dir(p) if p.is_dir() else scan_archive(p)
            what = str(p)
        if n == 0:
            print(f"::error::rule-11 check: {what} has no files (wrong path?)")
            return 1
        print(f"rule-11: scanned {n} files in {what}: {len(h)} hit(s)")
        total += n
        hits += h
    if hits:
        for h in hits:
            print(f"::error::banned image provider named in {h}")
        return 1
    print(f"rule-11: clean ({total} files)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
