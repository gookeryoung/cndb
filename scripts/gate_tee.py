"""Run a long gate, keep its full output in ``.gate/logs/<name>.log``, end with a failure digest.

Why this exists
---------------
The wrap-up gates (``make check-frontend`` / ``make check-build`` / ``make flow``) print minutes of
output whose load-bearing part is the *failure block* in the middle: vitest lists one line per
failing file plus the assertion diff, tsc prints every type error after the tests. Piping such a
gate through ``tail`` (or hitting the output cap) hides exactly those lines, and the only way to
see them was to run the whole gate again — measured on ``make check-frontend``: 12 failures,
3 min per run, two extra runs per round just to read the errors.

So: capture once, persist it, and **re-print the digest at the very end**. A truncated tail still
shows which files failed and where the log lives; nobody needs to re-run to learn that.

Usage::

    python scripts/gate_tee.py --name check-frontend -- make -j1 frontend-coverage frontend-static

Exit code is the wrapped command's, so the gate is still fail-closed.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOG_DIR = ROOT / ".gate" / "logs"

# 失败摘要的取样规则：这些行自带「哪个文件 / 哪条断言 / 哪个类型错误」，是重跑也只会多看一眼的部分。
DIGEST_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"^\s*FAIL\s"),  # vitest 失败文件 / 用例
    re.compile(r"^\s*×\s"),  # vitest 逐用例失败标记
    re.compile(r"^\s*FAILED\s"),  # pytest 失败用例
    re.compile(r"error TS\d+"),  # tsc 类型错误
    re.compile(r"^\s*\d+ failed"),  # 汇总行
    re.compile(r"failed \|"),  # vitest 文件 / 用例汇总
    re.compile(r"\[ELIFECYCLE\]"),
    re.compile(r"error:", re.IGNORECASE),
)

DIGEST_LIMIT = 12


def failure_digest(output: str, limit: int = DIGEST_LIMIT) -> list[str]:
    """Pick the load-bearing failure lines out of a gate's output (deduped, order kept)."""
    hits: list[str] = []
    seen: set[str] = set()
    for line in output.splitlines():
        stripped = line.strip()
        if not stripped or stripped in seen:
            continue
        if any(pattern.search(line) for pattern in DIGEST_PATTERNS):
            seen.add(stripped)
            hits.append(stripped)
    if len(hits) > limit:
        return [*hits[:limit], f"... {len(hits) - limit} more line(s) of the same kind, see the log"]
    return hits


def _emit(text: str) -> None:
    """Print without ever dying on a console that cannot encode a character."""
    try:
        print(text)
    except UnicodeEncodeError:
        encoding = sys.stdout.encoding or "utf-8"
        print(text.encode(encoding, errors="replace").decode(encoding, errors="replace"))
    sys.stdout.flush()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run a gate, persist its log, print a failure digest.")
    parser.add_argument("--name", required=True, help="log file base name, e.g. check-frontend")
    parser.add_argument("command", nargs=argparse.REMAINDER, help="-- <command> [args...]")
    args = parser.parse_args(argv)

    command = args.command
    if command[:1] == ["--"]:
        command = command[1:]
    if not command:
        parser.error("missing command: -- <command> [args...]")

    proc = subprocess.run(
        command,
        cwd=ROOT,
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    output = proc.stdout + proc.stderr

    LOG_DIR.mkdir(parents=True, exist_ok=True)
    log_path = LOG_DIR / f"{args.name}.log"
    log_path.write_text(output, encoding="utf-8", errors="replace")

    if proc.returncode == 0:
        _emit(f"[gate] {args.name} ok  (full log: {log_path.relative_to(ROOT)})")
        return 0

    # 失败：完整输出照旧给出（traceback / 断言差异一条不少），末尾再给摘要与日志路径，
    # 这样即便调用方用 `| tail` 截断，看到的也是「哪些文件失败 + 日志在哪」。
    _emit(output.rstrip())
    digest = failure_digest(output)
    _emit("")
    _emit(f"[gate] {args.name} FAIL (exit {proc.returncode}) full log: {log_path.relative_to(ROOT)}")
    for line in digest:
        _emit(f"  - {line}")
    if not digest:
        _emit("  - no digest line matched; read the output above / the log file")
    return proc.returncode


if __name__ == "__main__":
    sys.exit(main())
