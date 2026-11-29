"""运维任务注册表（cndb ops 的唯一任务清单）.

设计要点：任务清单只在这里定义一份，``ops list`` / ``--task`` 选择 / ``ops all`` 编排 /
help 文案全部从注册表派生 —— 不再像过去那样在每个子命令里各写一套 argparse 子命令，
从而杜绝「加一条运维能力就要动入口、文档和 cron」的膨胀。

任务按**阶段**分组（阶段 = 动词，任务 = 域）：

- ``check``  只读体检，永不写库
- ``repair`` 幂等重建 / 回填（重复执行结果一致，不删除业务数据）；``--dry-run`` 可演练
- ``clean``  不可逆回收；**默认 dry-run，``--apply`` 才真删**
- ``tick``   常驻调度（按租约 / 水位单飞），**永不被 ``all`` 包含**

同一个任务名可以同时出现在 ``check`` 与 ``clean``（如 ``documents.storage``）：体检与回收
是同一段巡检逻辑的两种副作用级别，共用实现，只由 ``write`` 开关区分。
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal

Stage = Literal["check", "repair", "clean", "tick"]

#: 阶段执行顺序（``ops all`` 按此顺序跑；tick 不在 ``all`` 内）
STAGE_ORDER: tuple[Stage, ...] = ("check", "repair", "clean", "tick")

#: ``ops all`` 覆盖的阶段（显式排除 tick：它有租约 / 水位语义，混进批量会重复触发调度）
ALL_STAGES: tuple[Stage, ...] = ("check", "repair", "clean")


class SkipTask(Exception):
    """任务在当前参数 / 环境下不适用（如缺少必需的范围参数）.

    与失败严格区分：``skipped`` 不计入失败、不影响退出码。典型场景是
    ``workspaces.orphan-views`` 需要 ``--workspace``，而在 ``ops all`` 的无范围模式下
    「不跑」才是正确语义 —— 否则一键运维会恒红。
    """


@dataclass
class TaskContext:
    """任务执行上下文：一条 session + 已解析的全局选项."""

    db: Any
    args: Any

    @property
    def stage(self) -> Stage:
        return self.args.stage  # type: ignore[no-any-return]

    @property
    def write(self) -> bool:
        """本任务是否允许真正写库（由阶段 + ``--apply`` / ``--dry-run`` 共同决定）."""
        return bool(self.args.write)

    def option(self, name: str, default: Any = None) -> Any:
        return getattr(self.args, name, default)

    def scope(self) -> tuple[int | None, int | None]:
        """解析 ``--workspace`` / ``--table`` 为 ``(workspace_id, table_id)``.

        两者都接受 id 或唯一名称（口径见 ``ops.scope``）；``--table`` 必须与
        ``--workspace`` 同时给出（表名只在工作区内唯一）。每次调用都重新解析，
        结果在同一次任务执行内保持一致，不靠全局缓存。
        """
        from cndb.cli.ops.scope import resolve_table, resolve_workspace

        ws_ref = self.option("workspace")
        workspace_id = int(resolve_workspace(self.db, ws_ref).id) if ws_ref is not None else None

        table_id = self.option("table_id")
        table_ref = self.option("table")
        if table_id is None and table_ref is not None:
            if workspace_id is None:
                raise SystemExit("[error] --table 需要同时给出 --workspace")
            table_id = int(resolve_table(self.db, workspace_id, table_ref).id)
        return workspace_id, table_id


@dataclass(frozen=True)
class TaskDef:
    """一条运维任务定义."""

    name: str
    stage: Stage
    summary: str
    run: Callable[[TaskContext], dict[str, Any]]
    destructive: bool = False
    opt_in: bool = False
    scope: tuple[str, ...] = field(default_factory=tuple)
    notes: str = ""

    @property
    def key(self) -> str:
        return f"{self.stage}:{self.name}"


_REGISTRY: list[TaskDef] = []


def register(
    name: str,
    stage: Stage,
    summary: str,
    *,
    destructive: bool = False,
    opt_in: bool = False,
    scope: tuple[str, ...] = (),
    notes: str = "",
) -> Callable[[Callable[[TaskContext], dict[str, Any]]], Callable[[TaskContext], dict[str, Any]]]:
    """把函数登记为一条运维任务（装饰器）.

    ``opt_in=True``：**只有显式 ``--task`` 指定才运行**，裸 ``ops <stage>`` 与 ``ops all``
    默认跳过。用于「会联网 / 需要凭据 / 会触发外部抓取 / 会改写用户内容」的诊断与动作
    —— 一键运维必须是零外部副作用，否则既不敢放进 cron，也会在没配 Key 的机器上恒红。
    """

    def decorate(func: Callable[[TaskContext], dict[str, Any]]) -> Callable[[TaskContext], dict[str, Any]]:
        _REGISTRY.append(
            TaskDef(
                name=name,
                stage=stage,
                summary=summary,
                run=func,
                destructive=destructive,
                opt_in=opt_in,
                scope=scope,
                notes=notes,
            )
        )
        return func

    return decorate


def all_tasks() -> list[TaskDef]:
    """全部任务（含 opt-in；按阶段 + 任务名排序）."""
    return sorted(_REGISTRY, key=lambda task: (STAGE_ORDER.index(task.stage), task.name))


def tasks_for(stage: Stage, *, include_opt_in: bool = False) -> list[TaskDef]:
    """某个阶段的任务（按任务名排序，保证输出与执行顺序可预期）."""
    items = [task for task in _REGISTRY if task.stage == stage]
    if not include_opt_in:
        items = [task for task in items if not task.opt_in]
    return sorted(items, key=lambda task: task.name)


def select(stage: Stage, patterns: list[str] | None, *, strict: bool = True) -> list[TaskDef]:
    """按 ``--task`` 选择任务；``patterns`` 为空表示该阶段全部任务.

    支持逗号分隔与 ``*`` 通配（如 ``documents.*``）。未知名称默认报错，避免
    「拼错任务名 → 静默什么都没跑」；``all`` 阶段逐阶段选任务时传 ``strict=False``
    （一个模式往往只存在于部分阶段，不是错误）。
    """
    candidates = tasks_for(stage, include_opt_in=bool(patterns))
    if not patterns:
        return candidates
    wanted: list[str] = []
    for chunk in patterns:
        wanted.extend(part.strip() for part in str(chunk).split(",") if part.strip())
    if not wanted:
        return candidates

    chosen: list[TaskDef] = []
    unknown: list[str] = []
    for pattern in wanted:
        if pattern in {"all", "*"}:
            return candidates
        matched = [task for task in candidates if _matches(task.name, pattern)]
        if not matched:
            unknown.append(pattern)
            continue
        for task in matched:
            if task not in chosen:
                chosen.append(task)
    if unknown and strict:
        available = ", ".join(task.name for task in candidates) or "(无)"
        raise SystemExit(f"[error] {stage} 阶段没有这些任务: {', '.join(unknown)}\n        可用: {available}")
    return chosen


def _matches(name: str, pattern: str) -> bool:
    """``*`` 通配的任务名匹配（只在末尾 / 中间都支持）."""
    if "*" not in pattern:
        return name == pattern
    import fnmatch

    return fnmatch.fnmatchcase(name, pattern)


__all__ = [
    "ALL_STAGES",
    "STAGE_ORDER",
    "SkipTask",
    "TaskContext",
    "TaskDef",
    "all_tasks",
    "register",
    "select",
    "tasks_for",
]
