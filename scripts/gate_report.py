"""Show the F0 gate timing trend (requirement 0207 C4).

``scripts/gates.py`` appends one JSON line per run to ``.gate/timings.jsonl``. This script reads
the tail of that file and prints the per-step p50 / p90 plus the trend of the total, so a
slow-down creeping back in (bigger ADR set, more frontend files, a heavier lint rule) becomes
visible before it costs another minute per round.

Usage::

    make gate-report              # last 30 runs
    python scripts/gate_report.py --runs 100
    python scripts/gate_report.py --json

Exit code is always 0: this is a measurement, not a gate.
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_TIMINGS = ROOT / ".gate" / "timings.jsonl"
# Budgets from AGENTS 3.3 (F0 <= 10s, tightened to <= 2s once gates.py lands); used to flag
# regressions rather than to block anything.
BUDGET_TOTAL = 2.0


def load(path: Path, runs: int) -> list[dict]:
    if not path.exists():
        return []
    entries: list[dict] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            entries.append(json.loads(line))
        except ValueError:
            continue  # a partially written line (concurrent run) must not break the report
    return entries[-runs:]


def summarize(entries: list[dict]) -> dict[str, dict[str, float]]:
    """Per step: count, p50, p90, max — over the runs where that step actually executed."""
    steps: dict[str, list[float]] = {}
    for entry in entries:
        for name, seconds in (entry.get("steps") or {}).items():
            if isinstance(seconds, (int, float)):
                steps.setdefault(name, []).append(float(seconds))
    summary: dict[str, dict[str, float]] = {}
    for name, values in steps.items():
        ordered = sorted(values)
        summary[name] = {
            "runs": float(len(ordered)),
            "p50": round(statistics.median(ordered), 3),
            "p90": round(ordered[max(0, int(len(ordered) * 0.9) - 1)], 3),
            "max": round(ordered[-1], 3),
        }
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Show the F0 gate timing trend.")
    parser.add_argument("--runs", type=int, default=30, help="number of most recent runs to read")
    parser.add_argument("--timings", default=str(DEFAULT_TIMINGS), help="timings jsonl path")
    parser.add_argument("--json", action="store_true", help="print the summary as JSON")
    args = parser.parse_args(argv)

    entries = load(Path(args.timings), args.runs)
    if not entries:
        print(f"[gate-report] no timings recorded yet ({args.timings}); run `make check-fast` first")
        return 0

    summary = summarize(entries)
    totals = [float(e.get("total", 0)) for e in entries]
    failures = sum(1 for e in entries if not e.get("ok", True))
    p50 = statistics.median(totals)

    if args.json:
        print(
            json.dumps(
                {"runs": len(entries), "failures": failures, "p50_total": round(p50, 3), "steps": summary},
                ensure_ascii=False,
                indent=2,
            )
        )
        return 0

    print(f"[gate-report] last {len(entries)} run(s), {failures} failed, total p50 {p50:.2f}s")
    print(f"{'step':<14}{'runs':>6}{'p50':>9}{'p90':>9}{'max':>9}")
    for name in sorted(summary, key=lambda n: summary[n]["p50"], reverse=True):
        row = summary[name]
        print(f"{name:<14}{int(row['runs']):>6}{row['p50']:>8.2f}s{row['p90']:>8.2f}s{row['max']:>8.2f}s")
    if p50 > BUDGET_TOTAL:
        print(
            f"[gate-report] WARN total p50 {p50:.2f}s is above the F0 budget of {BUDGET_TOTAL:.1f}s "
            "(AGENTS 3.3) — measure before adding rules, do not widen the gate."
        )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
