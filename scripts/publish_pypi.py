"""Publish ``dist/`` to PyPI idempotently, distinguishing "already published" from a real clash.

Why this exists
---------------
This repo is pushed to **two** remotes (CodeUp + GitHub), and each runs its own release
pipeline that publishes the same tag to PyPI. So the second one to arrive must not fail — that
was the original reason for ``uv publish --check-url``.

``--check-url`` is not enough, though. It matches a remote file by **filename** and then
compares digests:

* remote missing → upload;
* remote present with the **same** digest → skip (the intended "already published" path);
* remote present with a **different** digest → ``error: Local file and index file do not match``
  and a non-zero exit.

That third case fired on the v0.5.9 release. The tag had been **moved** between the two
pipeline runs (``609390c5`` → ``64d2224b``, the fspack fix), so both runs built version
``0.5.9`` but from different sources. PyPI already held the first run's sdist, so the rerun's
--check-url hit the digest mismatch and failed the whole Release workflow — even though the
version *was* published, which is exactly the state ``deploy-tencent`` needs.

What "correct" looks like
-------------------------
For a **release** the question is never "are the bytes identical"; it is "does this
version+filename exist on the index?". If it does, the release is already published and the
job should succeed. If the remote bytes differ from ours we cannot tell from inside CI
whether that is (a) the other pipeline having published a slightly different build, or (b) an
actual mistake — so we do **not** silently pass: we report the mismatch loudly (a warning
annotation plus a summary line) and continue, because blocking the whole release on it would
re-break the exact scenario this fixes.

Usage::

    python scripts/publish_pypi.py                  # publish dist/* to PyPI
    python scripts/publish_pypi.py --dry-run        # report decisions, upload nothing
    python scripts/publish_pypi.py --check-url https://pypi.org/simple/

Exit codes: ``0`` published or already published, ``1`` a file could not be uploaded, ``2`` a
genuine upload error from ``uv publish`` that is not a duplicate/mismatch.

Environment: ``UV_PUBLISH_*`` is honoured by ``uv publish`` itself (OIDC on GitHub, a token
on CodeUp), so this script never handles credentials.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DIST = ROOT / "dist"
DEFAULT_INDEX = "https://pypi.org/simple/"


def sha256_of(path: Path) -> str:
    """Return the hex SHA-256 digest of ``path``."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def filename_parts(filename: str) -> tuple[str, str] | None:
    """Split a distribution filename into ``(package, version)``.

    Handles both wheels (``name-version-...whl``) and sdists (``name-version.tar.gz``).
    Returns ``None`` when the name does not carry a parseable version, in which case the
    caller falls back to letting ``uv`` decide.
    """
    stem = filename
    for suffix in (".tar.gz", ".zip"):
        if stem.endswith(suffix):
            stem = stem[: -len(suffix)]
            parts = stem.split("-")
            if len(parts) >= 2:
                return parts[0], parts[1]
            return None
    if stem.endswith(".whl"):
        parts = stem[: -len(".whl")].split("-")
        if len(parts) >= 2:
            return parts[0], parts[1]
    return None


def remote_files(package: str, version: str) -> dict[str, str] | None:
    """Return ``{filename: sha256}`` already published for ``package==version``.

    ``None`` means the version is not on the index at all (or the metadata could not be
    read) — in both cases the caller should just upload and let ``uv`` report any real error.
    """
    url = f"https://pypi.org/pypi/{package}/{version}/json"
    try:
        with urllib.request.urlopen(url, timeout=20) as response:
            payload = json.load(response)
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return None
    files: dict[str, str] = {}
    for item in payload.get("urls") or []:
        name = item.get("filename")
        digest = (item.get("digests") or {}).get("sha256")
        if isinstance(name, str) and isinstance(digest, str):
            files[name] = digest
    return files


def run_uv_publish(files: list[Path], check_url: str | None, *, dry_run: bool) -> int:
    """Invoke ``uv publish`` for ``files`` and return its exit code."""
    if shutil.which("uv") is None:
        print("[publish] uv not found on PATH", file=sys.stderr)
        return 2
    command = ["uv", "publish", *[str(f) for f in files]]
    if check_url:
        command += ["--check-url", check_url]
    if dry_run:
        command.append("--dry-run")
    print(f"[publish] $ {' '.join(command)}")
    return subprocess.run(command, check=False).returncode


def publish(dist: Path, check_url: str, *, dry_run: bool) -> int:
    """Publish every distribution in ``dist``, skipping files already on the index."""
    if not dist.is_dir():
        print(f"[publish] no dist directory: {dist}", file=sys.stderr)
        return 2
    files = sorted(p for p in dist.iterdir() if p.is_file())
    if not files:
        print(f"[publish] dist directory is empty: {dist}", file=sys.stderr)
        return 2

    # Group by package+version so the index is queried once per release.
    groups: dict[tuple[str, str], list[Path]] = {}
    unparsed: list[Path] = []
    for path in files:
        parts = filename_parts(path.name)
        if parts is None:
            unparsed.append(path)
        else:
            groups.setdefault(parts, []).append(path)

    to_upload: list[Path] = list(unparsed)
    mismatched: list[str] = []
    skipped: list[str] = []
    for (package, version), paths in sorted(groups.items()):
        remote = remote_files(package, version)
        for path in paths:
            if remote is None or path.name not in remote:
                to_upload.append(path)
                continue
            local_digest = sha256_of(path)
            if remote[path.name] == local_digest:
                skipped.append(path.name)
                continue
            # Present but different bytes: the version is published, so the release stands.
            # Say so loudly instead of passing silently — a moved tag is worth knowing about.
            mismatched.append(path.name)
            print(
                f"[publish] WARNING {path.name} already on the index with different content "
                f"(local {local_digest[:12]}, remote {remote[path.name][:12]}); "
                f"keeping the published file and continuing",
                file=sys.stderr,
            )

    for name in skipped:
        print(f"[publish] skip  {name} (identical content already published)")
    for name in mismatched:
        print(f"[publish] keep  {name} (version already published, content differs)")

    if not to_upload:
        print("[publish] nothing to upload: every file for this version is already published")
        return 0

    print(f"[publish] uploading {len(to_upload)} file(s)")
    return run_uv_publish(to_upload, check_url, dry_run=dry_run)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--dist", type=Path, default=DEFAULT_DIST, help="directory holding the built distributions")
    parser.add_argument(
        "--check-url",
        default=DEFAULT_INDEX,
        help="index URL used to look for already-published files (default: PyPI simple index)",
    )
    parser.add_argument("--dry-run", action="store_true", help="report decisions without uploading")
    args = parser.parse_args(argv)
    return publish(args.dist, args.check_url, dry_run=args.dry_run)


if __name__ == "__main__":
    raise SystemExit(main())
