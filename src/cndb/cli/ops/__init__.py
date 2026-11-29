"""``cndb ops`` —— 运维命令的统一入口（需求 0205 / S1）.

**为什么合并**：此前 10 个顶层命令承载 14 项运维能力（``docs`` / ``files`` / ``views`` /
``tables`` / ``lookup`` / ``llm`` / ``link`` / ``pipeline`` / ``design-refactor`` / ``sync``），
各写一套 argparse、一套 ``_get_session``、一套 ``--apply`` vs ``--dry-run`` vs ``--fix``
口径，加一项能力就要动入口 + 文档 + cron。现在收敛为**动词做阶段、域做任务**：

    check   只读体检（永不写库）
    repair  幂等重建 / 回填
    clean   不可逆回收（默认 dry-run，--apply 才删）
    tick    常驻调度（永不进 all）
    all     一键处理全部 = check → repair → clean（不含 tick）

任务清单唯一来源是 ``registry``，``list`` / ``--task`` / ``all`` / help 全部由它派生。
"""

from __future__ import annotations

import argparse
import sys
from typing import Any

# 注册任务：import 即注册（顺序 = 阶段执行顺序）
from cndb.cli.ops.tasks import check as _check  # noqa: F401
from cndb.cli.ops.tasks import clean as _clean  # noqa: F401
from cndb.cli.ops.tasks import datasource as _datasource  # noqa: F401
from cndb.cli.ops.tasks import llm as _llm  # noqa: F401
from cndb.cli.ops.tasks import repair as _repair  # noqa: F401
from cndb.cli.ops.tasks import tick as _tick  # noqa: F401
from cndb.cli.ops.tasks import views as _views  # noqa: F401

STAGES = ("check", "repair", "clean", "tick", "all")

#: 阶段级说明（帮助与 ``ops list`` 共用）
STAGE_HELP = {
    "check": "只读体检（永不写库）",
    "repair": "幂等重建 / 回填（--dry-run 可演练）",
    "clean": "不可逆回收（默认 dry-run，--apply 才删除）",
    "tick": "常驻调度（生产由 cron 调用；不进 all）",
    "all": "一键处理全部 = check → repair → clean（不含 tick）",
}


def _add_common(p: argparse.ArgumentParser) -> None:
    p.add_argument(
        "--task", action="append", metavar="NAME", help="只跑指定任务（逗号分隔，支持 documents.* 通配；缺省全部）"
    )
    p.add_argument("--workspace", default=None, help="限定工作区（id 或唯一名称）")
    p.add_argument("--table", default=None, help="限定数据表（id 或该工作区内唯一名称）")
    p.add_argument("--days", type=int, default=None, help="保留天数（回收 / 体检类任务；缺省取配置）")
    p.add_argument("--limit", type=int, default=None, help="单次处理 / 打印上限")
    p.add_argument("--force", action="store_true", help="强制重算（如附件内容指纹全量补算）")
    p.add_argument("--batch-size", type=int, default=None, help="每批处理行数（回填类任务）")
    p.add_argument("--apply", action="store_true", help="实际执行写入 / 删除（clean 默认 dry-run）")
    p.add_argument("--dry-run", action="store_true", help="显式声明只演练（优先于 --apply）")
    p.add_argument("--yes", action="store_true", help="非交互确认（ops all --apply 用）")
    p.add_argument("--json", action="store_true", help="以 JSON 输出（schema=cndb.ops/v1）")
    p.add_argument(
        "--fail-on",
        choices=["none", "issues"],
        default="none",
        help="退出码策略：none=仅失败时非 0；issues=体检发现问题也非 0（适合告警）",
    )
    p.add_argument(
        "--workspace-id", dest="workspace_id", type=int, default=None, help="tick / 同步任务：只处理指定工作区 id"
    )
    p.add_argument("--job-id", dest="job_id", type=int, default=None, help="同步任务：只执行指定任务 id")
    p.add_argument("--user", default=None, help="大模型任务：指定用户名（多用户时必填）")
    p.add_argument("--action", default=None, help="大模型任务：按动作过滤（如 document.polish）")
    p.add_argument("--status", default=None, choices=["success", "failed"], help="大模型任务：按状态过滤")
    p.add_argument("--fix", action="store_true", help="同 --apply（旧 tables doctor 的写法，保留以兼容习惯）")


def _stage_parser(sub: Any, stage: str) -> None:
    p = sub.add_parser(stage, help=STAGE_HELP[stage], description=STAGE_HELP[stage])
    _add_common(p)


def register_ops_subparser(sub: Any) -> None:
    """向顶层 ArgumentParser 注册 ``cndb ops``."""
    p_ops = sub.add_parser("ops", help="运维统一入口（check / repair / clean / tick / all）")
    ops_sub = p_ops.add_subparsers(dest="ops_cmd")

    p_list = ops_sub.add_parser("list", help="列出全部运维任务（名称 / 阶段 / 是否删除数据）")
    p_list.add_argument("--json", action="store_true", help="以 JSON 输出")
    for stage in STAGES:
        _stage_parser(ops_sub, stage)


def _resolve_patterns(args: argparse.Namespace) -> dict[str, list[str]] | None:
    """解析 ``--task`` 为 ``{stage: [pattern, ...]}``；``None`` = 全部任务.

    支持三种写法：
    - 无阶段前缀（``--task tables.trash``）：作用于当前子命令的阶段（``all`` 时作用于全部阶段）；
    - 带阶段前缀（``--task clean:tables.trash``）：只作用于该阶段；
    - 逗号分隔 / ``*`` 通配（``--task documents.*``）。
    """
    stage = getattr(args, "ops_cmd", None) or ""
    plain: list[str] = []
    namespaced: dict[str, list[str]] = {name: [] for name in ("check", "repair", "clean", "tick")}
    for chunk in getattr(args, "task", None) or []:
        for part in str(chunk).split(","):
            part = part.strip()
            if not part:
                continue
            prefix, sep, name = part.partition(":")
            if sep and prefix in namespaced:
                namespaced[prefix].append(name)
            else:
                plain.append(part)

    scoped: dict[str, list[str]] = {key: list(value) for key, value in namespaced.items() if value}
    if not plain and not scoped:
        return None

    if stage == "all":
        for item in ("check", "repair", "clean"):
            if plain:
                scoped[item] = plain + scoped.get(item, [])
        return scoped or None

    merged = plain + scoped.get(stage, [])
    return {stage: merged} if merged else None


def ops_command(args: argparse.Namespace) -> None:
    """分发 ``cndb ops <stage|list>``."""
    from cndb.cli.ops import registry, report, runner

    cmd = getattr(args, "ops_cmd", None)
    if cmd is None:
        print("[error] 缺少 ops 阶段，可用: list / check / repair / clean / tick / all", file=sys.stderr)
        sys.exit(2)

    if cmd == "list":
        _print_list(registry, report, json_output=bool(getattr(args, "json", False)))
        return

    if cmd not in STAGES:  # pragma: no cover - argparse 已收窄
        print(f"[error] 未知 ops 阶段: {cmd}", file=sys.stderr)
        sys.exit(2)

    args.task = _resolve_patterns(args)  # type: ignore[attr-defined]
    results, code = runner.run(cmd, args)
    if not results:
        sys.exit(code)
    if getattr(args, "json", False):
        report.print_json(cmd, results, args)
    else:
        report.print_human(cmd, results, args)
    sys.exit(code)


def _print_list(registry: Any, report: Any, *, json_output: bool) -> None:
    tasks = registry.all_tasks()
    if json_output:
        import json

        print(
            json.dumps(
                {
                    "schema": report.SCHEMA,
                    "stages": list(STAGE_HELP.items()),
                    "tasks": [
                        {
                            "name": task.name,
                            "stage": task.stage,
                            "summary": task.summary,
                            "destructive": task.destructive,
                            "opt_in": task.opt_in,
                            "scope": list(task.scope),
                            "notes": task.notes,
                        }
                        for task in tasks
                    ],
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return

    print("[ops] 运维任务清单（* = 会删除数据，默认 dry-run；+ = 需 --task 显式指定才运行）")
    for stage in ("check", "repair", "clean", "tick"):
        items = [task for task in tasks if task.stage == stage]
        print(f"\n  {stage} — {STAGE_HELP[stage]}")
        if not items:
            print("    （无）")
            continue
        width = max(len(task.name) for task in items)
        for task in items:
            mark = "*" if task.destructive else ("+" if task.opt_in else " ")
            notes = f"  [{task.notes}]" if task.notes else ""
            print(f"    {mark} {task.name:<{width}}  {task.summary}{notes}")
    print("\n[ops] 一键处理全部：cndb ops all [--apply --yes]（不包含 tick）")


__all__ = ["STAGES", "STAGE_HELP", "ops_command", "register_ops_subparser"]
