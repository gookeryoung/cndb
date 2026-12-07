"""Run the F0 static gates in one process (requirement 0207 / 0181 follow-up).

Why this exists
---------------
``make check-fast`` used to chain six targets, each through its own ``uv run``. On Windows every
``uv run`` costs ~0.4 s of interpreter + resolver startup before any work happens, so a gate that
does ~1 s of real work took ~6 s wall clock — 40 % pure overhead. The six steps also printed
110+ lines (one per ADR) that pushed real failures off the screen.

This script keeps the *same* checks but:

1. **One interpreter** — the governance checks (gitkeep / ADR landing / constraints) run in
   process, ruff / pyrefly are invoked as a direct binary (no ``uv run`` wrapper).
2. **One line of output on success** — each step's stdout is captured; it is only printed when
   that step fails. Success prints ``GATE ok  gitkeep 0.02s  adr 0.09s ...``.
3. **Path aware** — the frontend static chain (patches / pure / tsc / eslint, ~4.5 s) is skipped
   entirely unless ``frontend/**`` actually changed; backend-only rounds never pay for it.
4. **Self-measuring** — every run appends a JSON line to ``.gate/timings.jsonl`` so
   ``make gate-report`` can show the trend and a slow-down cannot creep in unnoticed.

Usage::

    python scripts/gates.py                 # F0: governance + ruff + pyrefly (+ frontend if changed)
    python scripts/gates.py --all           # force the frontend chain regardless of the diff
    python scripts/gates.py --no-frontend   # force-skip the frontend chain
    python scripts/gates.py --build         # frontend: pnpm build (compat/scene-gate) + bundle budget
    python scripts/gates.py --verbose       # stream each step's output instead of capturing it
    python scripts/gates.py --timings none  # do not record timings

Exit code 0 means every executed step passed; 1 means at least one failed (the failing step's
own output is printed verbatim).
"""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import shutil
import subprocess  # nosec B404 - the gates shell out to ruff / pyrefly / pnpm
import sys
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "scripts"
FRONTEND = ROOT / "frontend"
TIMINGS = ROOT / ".gate" / "timings.jsonl"

# Reuse the governance scripts as libraries: importing them keeps a single implementation of
# each rule (no re-implemented checks that drift from `make adr-check` / `make constraint-check`).
sys.path.insert(0, str(SCRIPTS))

import adr_index  # noqa: E402
import check_adr_landing  # noqa: E402
import check_constraints  # noqa: E402
import check_deps_policy  # noqa: E402
import check_docs_quality  # noqa: E402
import check_gitkeep  # noqa: E402
import context_split  # noqa: E402

# Frontend paths whose change makes the static chain worth running. Mirrors the reverse of
# verify_changed.FRONTEND_SHARED: any ts / tsx / config / lock change re-runs the chain.
FRONTEND_TRIGGERS = (
    "frontend/src/",
    "frontend/scene-app/",
    "frontend/scripts/",
    "frontend/package.json",
    "frontend/pnpm-lock.yaml",
    "frontend/tsconfig",
    "frontend/vite.config.ts",
    "frontend/eslint",
    "frontend/playwright",
)


@dataclass
class Step:
    """One gate step: a name, a callable returning an exit code, and its captured output."""

    name: str
    run: Callable[[], int]
    seconds: float = 0.0
    output: str = ""
    failed: bool = False
    skipped_reason: str = ""
    extra: dict[str, object] = field(default_factory=dict)


def _git(*args: str) -> str:
    return subprocess.run(  # nosec B603 B607 - fixed command constants
        ["git", *args], cwd=ROOT, capture_output=True, text=True, check=False
    ).stdout


def changed_files(base: str) -> list[str]:
    """Changed paths since ``base`` (untracked included), posix style."""
    diffed = _git("diff", "--name-only", base)
    untracked = _git("ls-files", "--others", "--exclude-standard")
    paths = {line.strip().replace("\\", "/") for line in (diffed + "\n" + untracked).splitlines()}
    return sorted(p for p in paths if p)


def frontend_touched(base: str) -> bool:
    return any(p.startswith(FRONTEND_TRIGGERS) for p in changed_files(base))


def _binary(name: str) -> str:
    """Locate a console script in the active venv, falling back to PATH.

    Calling ``ruff.exe`` directly instead of ``uv run ruff`` is the whole point of this script:
    it skips the ~0.4 s uv startup on every gate round.
    """
    candidate = Path(sys.executable).with_name(f"{name}.exe" if sys.platform == "win32" else name)
    if candidate.exists():
        return str(candidate)
    found = shutil.which(name)
    if found is None:
        raise FileNotFoundError(f"{name} is not installed in this environment (run `make sync`)")
    return found


def _run_capturing(cmd: list[str], cwd: Path) -> int:
    """Run a command and print its combined output to the current stdout.

    ``subprocess.call`` would write straight to the inherited file descriptor, bypassing the
    ``redirect_stdout`` used by :func:`run_steps` — the failing step's output would then appear
    above the summary instead of under its own header. Capturing and re-printing keeps the two
    in the right order no matter how the step is invoked.

    ``encoding="utf-8"`` is mandatory, not cosmetic: ruff / pyrefly / eslint emit UTF-8, while
    ``text=True`` alone decodes with the Windows locale codec (gbk) and raises
    ``UnicodeDecodeError`` the moment any rule message quotes a non-ASCII character — the gate
    then reports a decoding traceback instead of the actual lint error.
    """
    result = subprocess.run(  # nosec B603 - command built from constants
        cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False
    )
    for stream in (result.stdout, result.stderr):
        if stream:
            print(stream, end="" if stream.endswith("\n") else "\n")
    return result.returncode


def _governance_steps() -> list[Step]:
    """gitkeep / ADR landing / constraints, all importable and cheap (each well under 0.3 s)."""

    def gitkeep() -> int:
        return check_gitkeep.main([])

    def adr() -> int:
        code = check_adr_landing.main([])
        if code:
            return code
        # Two generated files are verified here so neither can go stale:
        #   docs/adr/INDEX.md       — one line per ADR (agent context map, requirement 0207 C5)
        #   docs/context/<domain>.md — glossary shards (requirement 0207 C6)
        code = adr_index.main(["--check"])
        if code:
            return code
        return context_split.main(["--check"])

    def constraints() -> int:
        return check_constraints.main([])

    def deps_policy() -> int:
        # H78 / ADR 0225 I2：禁止「同包双行 + sys_platform marker」的依赖声明回流
        return check_deps_policy.main([])

    def docs() -> int:
        # ADR 0231 / H97-H101：Markdown 正确性（围栏 / 表格 / 链接 / 空白 / 死引用 / 体积 /
        # H79 支持矩阵）。单一实现，本步只调用（I1）；全仓扫描实测 ≈0.2 s。
        return check_docs_quality.main([])

    return [
        Step(name="gitkeep", run=gitkeep),
        Step(name="adr", run=adr),
        Step(name="constraint", run=constraints),
        Step(name="deps-policy", run=deps_policy),
        Step(name="docs", run=docs),
    ]


def _ruff_step() -> Step:
    exe = _binary("ruff")

    def run() -> int:
        # Short-circuit like the Makefile's two-line recipe: format only runs when check is clean
        code = _run_capturing([exe, "check", "src", "tests", "--cache-dir", ".ruff_cache"], ROOT)
        if code:
            return code
        return _run_capturing([exe, "format", "--check", "src", "tests"], ROOT)

    return Step(name="ruff", run=run)


def _pyrefly_step() -> Step:
    exe = _binary("pyrefly")
    # -j 0: parallel across cores, same flag as CI
    return Step(name="pyrefly", run=lambda: _run_capturing([exe, "check", "-j", "0"], ROOT))


def _frontend_step(pnpm: str) -> Step:
    # `pnpm check` = check:patches && test:pure:check && typecheck && lint (see frontend/package.json)
    return Step(name="frontend", run=lambda: _run_capturing([pnpm, "check"], FRONTEND))


def _frontend_build_step(pnpm: str) -> Step:
    """Pre-push variant: the CI `frontend-build` tail (compat + scene-gate) plus the bundle budget.

    `make pre-push` is the documented local entry for these two (see AGENTS §3.2); `gates.py
    --build` keeps it in the same process without adding a script. `pnpm build` already runs
    check-patches / scene:build / tsc / vite / check-browser-compat --strict / scene-gate, so the
    static chain is not repeated.
    """

    def run() -> int:
        code = _run_capturing([pnpm, "build"], FRONTEND)
        if code:
            return code
        return _run_capturing([pnpm, "bundle:budget"], FRONTEND)

    return Step(name="frontend-build", run=run)


def _pnpm() -> str | None:
    if sys.platform == "win32":
        for name in ("pnpm.cmd", "pnpm.exe", "pnpm.bat"):
            found = shutil.which(name)
            if found:
                return found
        return None
    return shutil.which("pnpm")


def run_steps(steps: Iterable[Step], *, verbose: bool) -> None:
    """Execute each step, capturing stdout so a green run prints one line per step at most."""
    for step in steps:
        if step.skipped_reason:
            continue
        buffer = io.StringIO()
        started = time.perf_counter()
        try:
            if verbose:
                code = step.run()
            else:
                with contextlib.redirect_stdout(buffer), contextlib.redirect_stderr(buffer):
                    code = step.run()
        except Exception as exc:  # a broken step must not abort the remaining gates
            code = 1
            buffer.write(f"{type(exc).__name__}: {exc}\n")
        step.seconds = time.perf_counter() - started
        step.output = buffer.getvalue()
        step.failed = code != 0


def report(steps: list[Step]) -> bool:
    """Print the one-line summary; dump the failing step's captured output verbatim."""
    ran = [s for s in steps if not s.skipped_reason]
    failed = [s for s in ran if s.failed]
    skipped = [s for s in steps if s.skipped_reason]

    if not failed:
        parts = "  ".join(f"{s.name} {s.seconds:.2f}s" for s in ran)
        total = sum(s.seconds for s in ran)
        print(f"GATE ok  {parts}   total {total:.2f}s")
        for step in skipped:
            print(f"GATE skip {step.name}: {step.skipped_reason}")
        return True

    for step in failed:
        print(f"\n{'=' * 70}\nGATE FAIL {step.name} ({step.seconds:.2f}s)\n{'=' * 70}")
        print(step.output.rstrip() or "(no output)")
    names = " ".join(s.name for s in failed)
    print(f"\nGATE FAILED  {names}   ({len(ran)} step(s) ran, {sum(s.seconds for s in ran):.2f}s)")
    return False


def record_timings(steps: list[Step], *, triggered_by: str) -> None:
    """Append one JSON line; `make gate-report` reads it to catch long-term slow-down."""
    TIMINGS.parent.mkdir(parents=True, exist_ok=True)
    entry = {
        "ts": datetime.now(UTC).isoformat(timespec="seconds"),
        "trigger": triggered_by,
        "ok": not any(s.failed for s in steps if not s.skipped_reason),
        "total": round(sum(s.seconds for s in steps if not s.skipped_reason), 3),
        "steps": {s.name: round(s.seconds, 3) for s in steps if not s.skipped_reason},
        "skipped": {s.name: s.skipped_reason for s in steps if s.skipped_reason},
    }
    with TIMINGS.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(entry, ensure_ascii=False) + "\n")


def main(argv: list[str] | None = None) -> int:
    # Keep the terminal's own encoding (cp936 on Windows) but never crash on a character it cannot
    # represent: a gate must report a lint error, not die while printing it.
    for stream in (sys.stdout, sys.stderr):
        with contextlib.suppress(AttributeError, OSError):
            stream.reconfigure(errors="replace")

    parser = argparse.ArgumentParser(description="Run the F0 static gates in a single process.")
    parser.add_argument(
        "--base", default="HEAD", help="git base for frontend change detection (default HEAD, i.e. uncommitted)"
    )
    parser.add_argument("--all", action="store_true", help="always run the frontend static chain")
    parser.add_argument("--no-frontend", action="store_true", help="never run the frontend static chain")
    parser.add_argument(
        "--build",
        action="store_true",
        help="run the CI frontend-build tail (build + bundle budget) instead of the static chain",
    )
    parser.add_argument(
        "--only-governance",
        action="store_true",
        help="run gitkeep / ADR / constraints only (docs-only rounds, `make check-docs`)",
    )
    parser.add_argument("--verbose", action="store_true", help="stream each step's output")
    parser.add_argument("--timings", default=str(TIMINGS), help="timings jsonl path, or 'none' to disable")
    args = parser.parse_args(argv)

    steps: list[Step] = _governance_steps()
    if not args.only_governance:
        steps.extend([_ruff_step(), _pyrefly_step()])

    frontend = _frontend_step("pnpm")
    if args.only_governance:
        frontend.skipped_reason = "--only-governance"
    elif args.no_frontend:
        frontend.skipped_reason = "--no-frontend"
    elif args.all or frontend_touched(args.base):
        pnpm = _pnpm()
        if pnpm is None:
            frontend.skipped_reason = "pnpm not on PATH (run `make frontend-sync`)"
        elif args.build:
            frontend = _frontend_build_step(pnpm)
        else:
            frontend = _frontend_step(pnpm)
    else:
        frontend.skipped_reason = "no frontend change"
    steps.append(frontend)

    run_steps(steps, verbose=args.verbose)
    ok = report(steps)

    if args.timings.lower() != "none":
        record_timings(steps, triggered_by="all" if args.all else "changed")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
