"""Repeat one frontend test target to expose order / timing flakes.

Usage::

    uv run python scripts/flake_check.py \
        --file src/pages/documents/ContentTemplatePanel.test.tsx --times 20

Only meant for files listed in ``docs/FLAKY_TESTS.md``; it is not part of the
daily gate. Stops at the first failure and returns its exit code, so a flaky
test is not averaged away by later green runs.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"


def runnable(cmd: list[str]) -> list[str]:
    """Make commands such as ``pnpm`` executable on Windows, where they are ``.cmd`` shims.

    CreateProcess cannot start ``pnpm.cmd`` directly (``WinError 2``), it must go through
    ``cmd /c``; on POSIX the command is returned unchanged. Same rule as
    ``scripts/verify_changed.py`` so the two probes behave identically.
    """
    if os.name != "nt":
        return cmd
    exe = shutil.which(cmd[0])
    if exe and Path(exe).suffix.lower() in {".cmd", ".bat"}:
        return ["cmd", "/c", exe, *cmd[1:]]
    return cmd


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", required=True, help="vitest target, relative to frontend/")
    parser.add_argument(
        "--times",
        type=int,
        default=20,
        help="repeat count (default 20, must be >= 1)",
    )
    args = parser.parse_args(argv)
    if args.times < 1:
        parser.error("--times must be >= 1")
    return args


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    # Keep the path relative to frontend/ so vitest treats it as a selector,
    # not as a second config root.
    target = args.file
    print(f"[flake] {target} x{args.times}", flush=True)
    for index in range(1, args.times + 1):
        print(f"[flake] run {index}/{args.times}", flush=True)
        result = subprocess.run(
            runnable(["pnpm", "exec", "vitest", "run", target]),
            cwd=FRONTEND,
            check=False,
        )
        if result.returncode != 0:
            print(
                f"[flake] failed on run {index}/{args.times}; fix the race instead of retrying until green.",
                file=sys.stderr,
                flush=True,
            )
            return result.returncode
    print(f"[flake] all {args.times} runs passed", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
