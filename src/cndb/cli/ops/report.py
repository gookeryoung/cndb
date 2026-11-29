"""``cndb ops`` 的报告渲染：人读表格 + 机器可读 JSON（``schema = cndb.ops/v1``）.

人读输出走 stdout（可管道），进度走 stderr（不污染 JSON / 表格）；JSON 结构固定，
cron / 告警 / 事后审计可以长期依赖它。
"""

from __future__ import annotations

import datetime as dt
import json
import sys
from typing import Any

SCHEMA = "cndb.ops/v1"


def _pending_destructive(results: list[dict[str, Any]], args: Any) -> bool:
    """是否还有「本该删除但本次没删」的破坏性任务（决定 dry-run 提示与 footer 文案）."""
    if bool(getattr(args, "dry_run", False)) or bool(getattr(args, "apply", False)):
        return False
    return any(item.get("destructive") and item["status"] == "ok" for item in results)


def build_envelope(stage: str, results: list[dict[str, Any]], args: Any) -> dict[str, Any]:
    """组装 JSON 信封（各任务明细保留在 ``tasks[].report`` 里，不做二次整形）.

    ``dry_run`` 只表示「本次有破坏性任务被 dry-run 挡下」，不是「整轮没写库」——
    ``repair`` 阶段（幂等重建 / 回填）默认就会写库，用 ``applied`` 表达这一点。
    """
    ok = [item for item in results if item["status"] == "ok"]
    skipped = [item for item in results if item["status"] == "skipped"]
    failed = [item for item in results if item["status"] == "failed"]
    return {
        "schema": SCHEMA,
        "stage": stage,
        "generated_at": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        "applied": bool(getattr(args, "apply", False)) and not bool(getattr(args, "dry_run", False)),
        "dry_run": _pending_destructive(results, args),
        "tasks": results,
        "summary": {
            "total": len(results),
            "ok": len(ok),
            "skipped": len(skipped),
            "failed": len(failed),
            "duration_ms": sum(int(item.get("duration_ms") or 0) for item in results),
        },
    }


def print_json(stage: str, results: list[dict[str, Any]], args: Any) -> None:
    print(json.dumps(build_envelope(stage, results, args), ensure_ascii=False, indent=2, default=str))


def print_human(stage: str, results: list[dict[str, Any]], args: Any) -> None:
    """人读汇总：每个任务一行，失败附错误；末尾给 dry-run 提示."""
    ok = sum(1 for item in results if item["status"] == "ok")
    skipped = sum(1 for item in results if item["status"] == "skipped")
    failed = len(results) - ok - skipped
    dry_run = build_envelope(stage, results, args)["dry_run"]
    mode = "（clean 为 dry-run，未删除）" if dry_run else ""
    tail = f"，跳过 {skipped}" if skipped else ""
    print(f"[ops {stage}] {len(results)} 个任务：成功 {ok}{tail}，失败 {failed}{mode}")

    marks = {"ok": "✓", "skipped": "-", "failed": "✗"}
    width = max((len(_label(item)) for item in results), default=0)
    for item in results:
        mark = marks.get(item["status"], "?")
        duration = f"{item.get('duration_ms', 0)}ms"
        detail = _detail(item)
        print(f"  {mark} {_label(item):<{width}}  {duration:>7}  {detail}")
        if item["status"] == "failed":
            print(f"      ! {item['error']}")

    if dry_run:
        print("[ops] clean 阶段为 dry-run；确认后加 --apply 执行删除（非交互场景再加 --yes）")


def _label(item: dict[str, Any]) -> str:
    name = f"{item['stage']}:{item['name']}"
    return f"{name} *" if item.get("destructive") else name


def _detail(item: dict[str, Any]) -> str:
    if item["status"] == "failed":
        return "失败"
    if item["status"] == "skipped":
        return "跳过"
    report = item.get("report") or {}
    summary = report.get("summary")
    if isinstance(summary, str) and summary:
        return summary
    return "完成"


def echo(msg: str) -> None:
    print(msg, file=sys.stderr)


__all__ = ["SCHEMA", "build_envelope", "echo", "print_human", "print_json"]
