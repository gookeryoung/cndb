"""Targeted coverage gate for the inner loop: only the files this change touched must hit 95%.

Why this exists (requirement 0207 C1)
------------------------------------
``make cov`` runs the whole suite with ``--cov=cndb`` and ``fail_under = 95``. That is the right
gate for CI and for a phase wrap-up, but as inner-loop feedback it is the single most expensive
step (the full suite is ~2 min on 24 cores, longer on a container). Worse, the *global* ratio is
not what a single change can control: adding one untested module to a 95.2 % codebase fails the
gate, while adding a 100 %-covered one changes nothing — the signal is diluted by 500 files the
change never touched.

This script keeps the semantics and narrows the denominator:

1. run the targeted test selection (``scripts/verify_changed.py``'s plan, same fail-safe rules);
2. one ``pytest --cov`` pass with ``--cov-report=json``;
3. read the report and require **the changed files only** to reach ``--threshold`` (default 95),
   using exactly the same line / branch / exclude rules as ``[tool.coverage.report]``.

It never widens the threshold, never skips a test and **honours the same omit list** as
``[tool.coverage.run]`` in ``pyproject.toml``: a file the full gate deliberately excludes
(``cli/main.py`` depends on a real environment, ``gui/**`` needs a desktop) must not be reported
as "changed but uncovered" here either — that would make every touch of an entry point look like
a coverage regression. It answers "did *my* change stay above the bar" instead of "is the whole
project still above the bar". The full ``fail_under`` gate stays in ``make cov`` / CI (H10 unchanged).

Usage::

    make cov-changed                     # changed files vs HEAD, threshold 95
    make cov-changed BASE=origin/main    # against a remote branch
    python scripts/cov_changed.py --dry-run
    python scripts/cov_changed.py --threshold 90 --keep-report

Exit code: 0 = every measured changed file is at or above the threshold (or nothing to measure),
1 = at least one file is below it, 2 = the underlying pytest run failed.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess  # nosec B404 - the gate shells out to pytest
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "scripts"

sys.path.insert(0, str(SCRIPTS))

import verify_changed  # noqa: E402

DEFAULT_THRESHOLD = 95.0


def omitted_patterns() -> list[str]:
    """Read ``[tool.coverage.run].omit`` so this gate and the full gate agree.

    Duplicating the list here would drift; reading it means there is exactly one source
    of truth (``pyproject.toml``). Parsed with :mod:`tomllib` (stdlib, 3.11+).
    """
    try:
        import tomllib

        with (ROOT / "pyproject.toml").open("rb") as handle:
            config = tomllib.load(handle)
        omit = config.get("tool", {}).get("coverage", {}).get("run", {}).get("omit", [])
        return [str(item) for item in omit]
    except Exception:  # pragma: no cover - config read failure must not block the gate
        return []


def is_omitted(path: str, patterns: list[str]) -> bool:
    """True when ``path`` matches an omit pattern (``*`` / ``**`` globs, repo-relative)."""
    from fnmatch import fnmatch

    for pattern in patterns:
        # coverage 的 omit 用 shell 风格 glob；`src/cndb/cli/seed/**` 需同时匹配目录下所有文件
        if fnmatch(path, pattern) or (pattern.endswith("/**") and path.startswith(pattern[:-2] + "/")):
            return True
    return False


def _rel(path: str) -> str:
    """Coverage json reports paths relative to the cwd; normalise to repo-relative posix."""
    return Path(path).as_posix().replace("\\", "/").lstrip("./")


def changed_sources(changed: list[str], patterns: list[str] | None = None) -> list[str]:
    """Source files among the change set that coverage can actually measure.

    Test files are excluded on purpose: they are verified by being run, and the project has never
    required test files themselves to be covered.

    Files in ``[tool.coverage.run].omit`` are excluded too — the full gate never measures them,
    so requiring a percentage here would flag every touch of an entry point as a regression.
    """
    omit = omitted_patterns() if patterns is None else patterns
    sources = []
    for path in changed:
        if not path.startswith("src/cndb/") or not path.endswith(".py"):
            continue
        if verify_changed.module_of(path) is None:
            continue
        # Alembic 迁移只被 `command.upgrade()` 经 exec_module 加载，coverage 记录不到任何行；
        # 把它们当「未导入」判 FAIL 会让每次加迁移都红，而迁移的正确性由专门的
        # migration 回归测试验证（upgrade/downgrade/幂等），本来就不是行覆盖率能表达的。
        if path.startswith("src/cndb/alembic/"):
            continue
        if is_omitted(path, omit):
            continue
        sources.append(path)
    return sources


def measure(report: dict, targets: list[str], threshold: float) -> tuple[list[dict], list[str]]:
    """Return (rows for measured files, error lines) from a coverage json report."""
    files = report.get("files") or {}
    normalized = {_rel(name): data for name, data in files.items()}
    rows: list[dict] = []
    missing: list[str] = []

    for target in targets:
        data = normalized.get(target)
        if data is None:
            missing.append(target)
            continue
        summary = data.get("summary") or {}
        statements = summary.get("num_statements") or 0
        covered = summary.get("covered_lines") or 0
        branches = summary.get("num_branches") or 0
        covered_branches = summary.get("covered_branches") or 0
        # Line ratio is the number the project publishes (fail_under applies to it); branch
        # coverage is reported next to it so a fall-through cannot hide behind lines.
        percent = (covered / statements * 100.0) if statements else 100.0
        branch_percent = (covered_branches / branches * 100.0) if branches else 100.0
        rows.append(
            {
                "file": target,
                "statements": statements,
                "covered": covered,
                "percent": round(percent, 2),
                "branch_percent": round(branch_percent, 2),
                "missing_lines": (data.get("missing_lines") or [])[:20],
                "ok": percent + 1e-9 >= threshold,
            }
        )
    return rows, missing


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Coverage gate restricted to the changed files.")
    parser.add_argument("--base", default="HEAD", help="git base to compare against (default HEAD)")
    parser.add_argument("--threshold", type=float, default=DEFAULT_THRESHOLD, help="per-file minimum (default 95)")
    parser.add_argument("--dry-run", action="store_true", help="only print the plan")
    parser.add_argument("--keep-report", action="store_true", help="keep the coverage json next to htmlcov")
    args = parser.parse_args(argv)

    changed = verify_changed.changed_files(args.base)
    targets = changed_sources(changed)
    if not targets:
        print("[cov-changed] no changed source file under src/cndb — nothing to measure (H10 full gate still applies)")
        return 0

    skipped = [p for p in changed_sources(changed, patterns=[]) if is_omitted(p, omitted_patterns())]
    if skipped:
        print(f"[cov-changed] skipped (in [tool.coverage.run].omit): {', '.join(skipped)}")

    print(f"[cov-changed] {len(targets)} changed source file(s) must reach {args.threshold:g}% lines:")
    for path in targets:
        print(f"  - {path}")

    test_files, reason = verify_changed.plan_backend(changed)
    jobs = os.environ.get("PYTEST_JOBS", "8")
    if test_files is None:
        print(f"[cov-changed] test selection: full suite ({reason})")
        selection = ["-m", "not slow", "-n", jobs]
    elif test_files:
        print(f"[cov-changed] test selection: {len(test_files)} test file(s) ({reason})")
        selection = ["-m", "not slow", "-n", jobs, *test_files]
    else:
        print(f"[cov-changed] test selection: none ({reason}) — nothing can cover the change, gate will fail")
        selection = []

    report_dir = ROOT / "htmlcov" if args.keep_report else Path(tempfile.mkdtemp(prefix="cov-changed-"))
    report_path = report_dir / "coverage.json"
    cmd = [
        "uv",
        "run",
        "pytest",
        *selection,
        "--cov=cndb",
        # 子集运行必然拉低**全局**比例（只跑了 181 个文件而不是全仓），而 pyproject 的
        # `fail_under = 95` 是给全量 `make cov` / CI 定的。不显式关掉它，脚本永远拿不到
        # coverage.json：pytest 先以「Total coverage: 70% < fail_under」退出，这里再误报成
        # 「pytest run failed」（2026-12-06 实测）。阈值判定完全交给下面按**变更文件**算的
        # `--threshold`，H10 的全仓门槛仍在 `make cov` / CI 上，一处不放宽。
        "--cov-fail-under=0",
        "--cov-report=json:" + str(report_path),
        # no term / html reporter: the inner loop only needs the json, and the terminal summary
        # over 500 files is exactly the noise this script exists to remove.
        "--cov-report=",
    ]

    if args.dry_run:
        print(f"[cov-changed] --dry-run: {' '.join(cmd)}")
        return 0

    print(f"[cov-changed] running: {' '.join(cmd)}", flush=True)
    code = subprocess.call(cmd, cwd=ROOT)  # nosec B603 - command built by this script
    if code != 0:
        print("[cov-changed] FAIL the underlying pytest run failed; fix the tests before judging coverage")
        return 2
    if not report_path.exists():
        print(f"[cov-changed] FAIL coverage json was not produced at {report_path}")
        return 2

    report = json.loads(report_path.read_text(encoding="utf-8"))
    rows, missing = measure(report, targets, args.threshold)

    print(f"\n{'file':<60}{'lines':>15}{'branch':>10}  verdict")
    failed = 0
    for row in rows:
        verdict = "ok" if row["ok"] else "FAIL"
        failed += 0 if row["ok"] else 1
        print(
            f"{row['file']:<60}{row['covered']:>7}/{row['statements']:<7}"
            f"{row['percent']:>6.2f}%{row['branch_percent']:>9.2f}%  {verdict}"
        )
        if not row["ok"] and row["missing_lines"]:
            shown = ", ".join(str(n) for n in row["missing_lines"][:12])
            print(f"    missing lines: {shown}")

    for path in missing:
        # A changed source file with no coverage record means it was never imported by any test:
        # that is a real gap, not a measurement artefact, so it fails instead of being ignored.
        print(f"{path:<60}{'not imported by any test':>35}  FAIL")
        failed += 1

    if failed:
        print(
            f"\n[cov-changed] FAIL {failed} changed file(s) below {args.threshold:g}% "
            "(full-suite fail_under gate is unchanged, H10)"
        )
        return 1

    print(f"\n[cov-changed] OK {len(rows)} changed file(s) at or above {args.threshold:g}%")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
