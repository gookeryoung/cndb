"""``cndb ops`` 的执行编排：分阶段、逐任务、汇总、退出码.

关键语义（需求 0205 C5）：

- ``ops all`` 只跑 ``check → repair → clean``，**不含 tick**；
- ``all`` 下 clean 默认 dry-run，``--apply`` 才真删，交互环境下先要求确认；
- 单个任务失败**不中断**其余任务，最后汇总并以非 0 退出（一个域炸掉不该阻断其它回收，
  但 cron / CI 必须能感知）；
- 一个任务都没跑 = 用法错（防「拼错任务名却静默通过」）。
"""

from __future__ import annotations

import sys
import time
import traceback
from contextlib import suppress
from typing import Any

from cndb.cli.ops import registry
from cndb.cli.ops.registry import ALL_STAGES, STAGE_ORDER, SkipTask, TaskContext, TaskDef

#: ``--task`` 解析结果：``{stage: [name_pattern, ...]}``；``None`` 表示该阶段全跑
StagePatterns = dict[str, list[str]] | None


def build_plan(stage: str, patterns: StagePatterns) -> list[TaskDef]:
    """按阶段展开执行计划（``all`` 展开为三个非 tick 阶段）."""
    if stage == "all":
        plan: list[TaskDef] = []
        if patterns is None:  # 无 --task：三个阶段全跑
            for item in ALL_STAGES:
                plan.extend(registry.select(item, None))
            return plan
        # 有 --task：只在被点名的阶段里选任务，其余阶段不跑（避免「限定一个任务却把
        # 别的阶段整套跑一遍」）。strict=False：一个模式往往只存在于部分阶段。
        for item in ALL_STAGES:
            names = patterns.get(item)
            if not names:
                continue
            plan.extend(registry.select(item, names, strict=False))
        return plan
    if stage not in STAGE_ORDER:
        raise SystemExit(f"[error] 未知阶段: {stage}")
    scoped = (patterns or {}).get(stage)
    return registry.select(stage, scoped)  # type: ignore[arg-type]


def resolve_write(task: TaskDef, args: Any) -> bool:
    """判定单个任务是否真的写库.

    - 显式 ``--dry-run`` 一律不写（优先于 ``--apply``）；
    - ``clean`` / ``destructive`` 任务默认不写，``--apply`` 才写；
    - ``check`` 恒不写（只读体检任务本身不接写入分支）；
    - ``repair`` / ``tick`` 默认写（本就是幂等重建 / 调度执行）。
    """
    if getattr(args, "dry_run", False):
        return False
    if task.stage == "check":
        return False
    apply = bool(getattr(args, "apply", False)) or bool(getattr(args, "fix", False))
    if task.stage == "clean" or task.destructive:
        return apply
    return True


def run_task(task: TaskDef, args: Any, *, db: Any = None) -> dict[str, Any]:
    """执行单个任务并计时；异常转成 ``failed`` 记录而不中断整轮."""
    from cndb.cli.ops.session import get_session

    owned = db is None
    session = db if db is not None else get_session()
    started = time.perf_counter()
    try:
        task_args = _task_args(task, args)
        payload = task.run(TaskContext(db=session, args=task_args))
        payload.setdefault("dry_run", not task_args.write and task.stage != "check")
        return {
            "name": task.name,
            "stage": task.stage,
            "status": "ok",
            "destructive": task.destructive,
            "duration_ms": int((time.perf_counter() - started) * 1000),
            "report": payload,
        }
    except SkipTask as exc:
        return {
            "name": task.name,
            "stage": task.stage,
            "status": "skipped",
            "destructive": task.destructive,
            "duration_ms": int((time.perf_counter() - started) * 1000),
            "error": str(exc),
            "report": {"summary": f"跳过：{exc}"},
        }
    except SystemExit as exc:  # 用法错（缺必需参数）：记失败但不终止整轮
        return _failure(task, started, str(exc) or "SystemExit")
    except Exception as exc:
        _rollback(session)
        return _failure(task, started, f"{type(exc).__name__}: {exc}", traceback.format_exc(limit=5))
    finally:
        if owned:
            session.close()


def _failure(task: TaskDef, started: float, error: str, tb: str = "") -> dict[str, Any]:
    result: dict[str, Any] = {
        "name": task.name,
        "stage": task.stage,
        "status": "failed",
        "destructive": task.destructive,
        "duration_ms": int((time.perf_counter() - started) * 1000),
        "error": error,
        "report": {},
    }
    if tb:
        result["traceback"] = tb
    return result


def _rollback(session: Any) -> None:
    """任务异常后回滚当前事务，避免脏 session 影响后续任务."""
    with suppress(Exception):  # 回滚失败不阻塞后续任务
        session.rollback()


def _task_args(task: TaskDef, args: Any) -> Any:
    """派生单任务参数：注入阶段 / 写开关，任务不需要自己判断阶段."""
    import argparse

    ns = argparse.Namespace(**vars(args))
    ns.stage = task.stage
    ns.write = resolve_write(task, args)
    return ns


def run(stage: str, args: Any, *, db: Any = None) -> tuple[list[dict[str, Any]], int]:
    """执行整轮，返回 ``(results, exit_code)``."""
    plan = build_plan(stage, getattr(args, "task", None))
    if not plan:
        print(f"[ops {stage}] 没有可执行的任务", file=sys.stderr)
        return [], 2

    if stage == "all" and not getattr(args, "json", False) and not _confirm_all(plan, args):
        print("[ops all] 已取消", file=sys.stderr)
        return [], 1

    from cndb.cli.ops.session import get_session

    results: list[dict[str, Any]] = []
    shared = db if db is not None else get_session()
    try:
        for task in plan:
            print(f"[ops] → {task.stage}:{task.name} {task.summary}", file=sys.stderr)
            result = run_task(task, args, db=shared)
            results.append(result)
            if result["status"] == "failed":
                print(f"[ops] ✗ {task.stage}:{task.name} {result['error']}", file=sys.stderr)
            elif result["status"] == "skipped":
                print(f"[ops] - {task.stage}:{task.name} {result['error']}", file=sys.stderr)
    finally:
        if db is None:
            shared.close()

    return results, exit_code(results, args)


def _confirm_all(plan: list[TaskDef], args: Any) -> bool:
    """``ops all --apply`` 的交互确认（``--yes`` / 非 TTY 直接执行）."""
    will_delete = [task for task in plan if resolve_write(task, args) and task.destructive]
    if not will_delete or getattr(args, "yes", False):
        return True
    if not sys.stdin.isatty():  # pragma: no cover - 非交互环境按显式 --apply 执行
        return True
    names = ", ".join(f"{task.stage}:{task.name}" for task in will_delete)
    answer = input(f"[ops all] 以下会不可逆删除数据：{names}\n继续？[y/N] ")
    return answer.strip().lower() in {"y", "yes"}


def exit_code(results: list[dict[str, Any]], args: Any) -> int:
    """退出码：0 无失败 / 1 有失败或（``--fail-on issues``）检出问题 / 2 用法错."""
    if not results:
        return 2
    if any(item["status"] == "failed" for item in results):
        return 1
    if getattr(args, "fail_on", "none") == "issues" and any(_has_issues(item) for item in results):
        return 1
    return 0


def _has_issues(result: dict[str, Any]) -> bool:
    """体检报告里是否有需要人处理的问题（供 ``--fail-on issues`` 使用）."""
    if result["stage"] != "check" or result["status"] != "ok":
        return False
    report = result.get("report") or {}
    return bool(
        report.get("issues")
        or report.get("orphans")
        or report.get("unknown_time")
        or report.get("missing_files")
        or report.get("matched")
        or report.get("consistent") is False
    )


__all__ = [
    "StagePatterns",
    "build_plan",
    "exit_code",
    "resolve_write",
    "run",
    "run_task",
]
