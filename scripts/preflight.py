"""One command to open a work round: environment, dirty baseline and gate status.

Why this exists (requirement 0207 C3)
------------------------------------
The most expensive inner-loop failure mode is not a slow gate, it is **discovering a red baseline
halfway through a change**: the agent writes 200 lines, runs the gate, and cannot tell which red
belongs to it. Real cases from this repo: an untracked test file tripped ``ruff`` (RUF059) and a
pre-existing ``documents_scene_api`` failure appeared only in the full suite.

``make preflight`` runs, in one process, in under two seconds:

1. the environment guard (the LD_LIBRARY_PATH / sqlite deserialize trap that hangs tests);
2. the F0 gates (``scripts/gates.py``), so a red baseline shows up before any edit;
3. a dirty-worktree note (how many files are already modified — the caller is not alone in this
   tree if another process is editing);
4. a summary of the last recorded pytest failures (``.pytest_cache/v/cache/lastfailed``), so the
   round starts from "these two are already known red" instead of rediscovering them.

Usage::

    make preflight
    python scripts/preflight.py --skip-gates     # only the environment / dirty / lastfailed part

Exit code 0 means the baseline is clean enough to start; 1 means fix the baseline first
(``make preflight`` prints the exact failing step output).
"""

from __future__ import annotations

import argparse
import json
import subprocess  # nosec B404 - the preflight shells out to the gate script
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "scripts"
LASTFAILED = ROOT / ".pytest_cache" / "v" / "cache" / "lastfailed"
# A cache older than this is not "last round": the tree may be a different branch entirely.
LASTFAILED_MAX_AGE_HOURS = 12

sys.path.insert(0, str(SCRIPTS))

import check_env  # noqa: E402


def _git(*args: str) -> str:
    return subprocess.run(  # nosec B603 B607 - fixed command constants
        ["git", *args], cwd=ROOT, capture_output=True, text=True, check=False
    ).stdout


def dirty_files() -> list[str]:
    return [line for line in _git("status", "--porcelain").splitlines() if line.strip()]


def last_failures() -> tuple[list[str], float | None]:
    """Node ids recorded by the previous pytest run and when that cache was written.

    ``--lf`` style caches are only edited for the tests a run actually executed, so a targeted
    run leaves older entries behind. The caller therefore labels the list as a hint (not a
    verdict) and drops it when the file itself is old.
    """
    try:
        mtime = LASTFAILED.stat().st_mtime
        data = json.loads(LASTFAILED.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return [], None
    if not isinstance(data, dict):
        return [], None
    return [str(node) for node, failed in data.items() if failed], mtime


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Open a work round: environment + baseline gates.")
    parser.add_argument("--skip-gates", action="store_true", help="skip the F0 gate run")
    parser.add_argument("--max-lines", type=int, default=8, help="how many dirty / failed entries to list")
    args = parser.parse_args(argv)

    problems: list[str] = []

    ok, reason, version = check_env.probe()
    if ok:
        print(f"PREFLIGHT env ok  Python {sys.version.split()[0]} / SQLite {version}")
    else:
        print(f"PREFLIGHT env FAIL  {reason}")
        print("  fix: unset LD_LIBRARY_PATH (or run through make, which unexports it), then retry")
        problems.append("env")

    dirty = dirty_files()
    if dirty:
        print(f"PREFLIGHT dirty  {len(dirty)} file(s) already modified before this round")
        for line in dirty[: args.max_lines]:
            print(f"  {line}")
        if len(dirty) > args.max_lines:
            print(f"  ... {len(dirty) - args.max_lines} more")
        print("  note: unrelated changes in the tree also show up in `make verify-changed`;")
        print("        use `make verify-changed BASE=origin/main` for a change-set-only view")
    else:
        print("PREFLIGHT dirty  clean")

    failures, failed_at = last_failures()
    age_hours = (time.time() - failed_at) / 3600 if failed_at else None
    if failures and age_hours is not None and age_hours > LASTFAILED_MAX_AGE_HOURS:
        print(
            f"PREFLIGHT lastfailed  ignored {len(failures)} entr(y) from {age_hours:.0f}h ago "
            f"(cache older than {LASTFAILED_MAX_AGE_HOURS}h, not this round)"
        )
    elif failures:
        # Targeted runs only edit the entries they executed, so this list can mix rounds.
        print(f"PREFLIGHT lastfailed  {len(failures)} entr(y) from the last pytest cache — a hint, not a verdict")
        for node in failures[: args.max_lines]:
            print(f"  {node}")
        if len(failures) > args.max_lines:
            print(f"  ... {len(failures) - args.max_lines} more")
    else:
        print("PREFLIGHT lastfailed  none recorded (empty cache also counts as none)")

    if not args.skip_gates:
        print("PREFLIGHT gates ...", flush=True)
        code = subprocess.call(  # nosec B603 - fixed command constant
            [sys.executable, str(SCRIPTS / "gates.py")], cwd=ROOT
        )
        if code != 0:
            problems.append("gates")

    if problems:
        print(f"PREFLIGHT FAIL  {', '.join(problems)} — fix the baseline before writing code")
        return 1
    print("PREFLIGHT ok  baseline is green, start editing")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
