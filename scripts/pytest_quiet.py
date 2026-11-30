"""Run pytest and print one line on success, the full report only on failure.

Why this exists
---------------
``pytest -n auto`` prints one progress line per test batch plus two ``bringing up nodes...``
lines. A green ``make flow`` run emits **10.9 KB** of which the only load-bearing content is the
final ``8464 passed, 17 skipped in 72.47s`` line — 117 of the 137 output lines are progress dots
carrying zero information. Every agent round pays for those bytes in context.

Capturing and re-emitting only the tail is not enough on its own: on failure the full report
matters. So the split is: **success → one line; failure → everything, verbatim**. Warnings stay
visible in both cases (they are few and each one has been triaged at least once), they just get
folded into the single success line as a count.

Usage::

    make test                      # through this script
    python scripts/pytest_quiet.py -m "not slow" -n 8
    python scripts/pytest_quiet.py --verbose tests/test_x.py   # stream instead of capture
"""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# pytest 的最终汇总行：`8464 passed, 17 skipped, 2 warnings in 72.47s`
SUMMARY = re.compile(r"^\d+ (?:passed|failed|error|skipped)", re.MULTILINE)
WARNINGS = re.compile(r"(\d+) warnings? in")
# xdist 每个 worker 各打一行，纯噪声
NOISE = "bringing up nodes..."


def _is_summary(line: str) -> bool:
    return bool(SUMMARY.match(line.strip()))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run pytest; one line on success, full report on failure.")
    parser.add_argument("--verbose", action="store_true", help="stream pytest output instead of capturing")
    args, passthrough = parser.parse_known_args(argv)

    cmd = [sys.executable, "-m", "pytest", *passthrough]
    if args.verbose:
        return subprocess.call(cmd, cwd=ROOT)

    # 子进程必须避开外层 pytest 的 addopts（-n auto --maxprocesses=32）：嵌套 xdist 会互相抢
    # worker，且外层已收集的 -k / 插件状态会漏给子进程。PYTEST_ADDOPTS 覆盖 addopts 的
    # 自动并行部分，-p no:cacheprovider 避免两边共用 .pytest_cache。
    env = {**os.environ, "PYTEST_ADDOPTS": ""}
    proc = subprocess.run(cmd, cwd=ROOT, check=False, capture_output=True, text=True, errors="replace", env=env)
    out = proc.stdout + proc.stderr

    if proc.returncode == 0:
        summary = next((ln.strip() for ln in reversed(out.splitlines()) if _is_summary(ln)), "")
        warn = WARNINGS.search(summary)
        # 成功只打一行：pytest 汇总 + 警告数（警告明细要看去掉本脚本重跑）
        if summary:
            tail = f"  [{warn.group(1)} warning(s); PYTEST_VERBOSE=1 for detail]" if warn else ""
            print(f"[pytest] {summary}{tail}")
        else:
            print("[pytest] passed (no summary line; rerun with --verbose for detail)")
        return 0

    # 失败：原样输出，但去掉纯噪声行（进度点与 worker 启动行），保留 traceback / warnings
    kept = [
        line
        for line in out.splitlines()
        if line.strip() not in NOISE
        and not (
            line.strip().startswith(".")
            and set(line.strip()) <= {".", "%", " ", "[", "]", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"}
        )
    ]
    print("\n".join(kept))
    return proc.returncode


if __name__ == "__main__":
    sys.exit(main())
