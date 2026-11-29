"""阶段 tick：常驻调度任务（生产由系统 cron 调用）.

约定：**永不被 ``ops all`` 包含**。这些任务自带单飞语义（DB 租约 / 分钟槽水位），
混进批量执行会重复触发调度，也会把「每分钟都在跑」和「偶尔跑一次」混为一谈。
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from cndb.cli.ops.registry import TaskContext, register


@register(
    "datasource.sync",
    "tick",
    "数据同步到期扫描（cron 每分钟；DB 租约保证单飞）",
    scope=("workspace",),
    notes="deploy/ops.sh tick datasource.sync",
)
def tick_datasource_sync(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.datasource.services.scheduler import tick

    report = tick(
        ctx.db,
        now=dt.datetime.now(dt.UTC),
        limit=int(ctx.option("limit") or 20),
        workspace_id=_optional_int(ctx.option("workspace_id")),
    )
    payload = report.to_dict()
    payload["summary"] = (
        f"到期 {payload['examined']}，执行 {payload['executed']}"
        f"（成功 {payload['succeeded']} / 失败 {payload['failed']}），"
        f"租约占用跳过 {payload['skipped_leased']}"
    )
    return payload


@register(
    "pipeline.tick",
    "tick",
    "流水线定时触发扫描（cron 每分钟；分钟槽水位去重）",
    scope=("workspace",),
    notes="deploy/ops.sh tick pipeline.tick",
)
def tick_pipeline(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.pipeline.services.scheduler import DEFAULT_TICK_LIMIT, tick

    report = tick(
        ctx.db,
        now=dt.datetime.now(dt.UTC),
        limit=int(ctx.option("limit") or DEFAULT_TICK_LIMIT),
        workspace_id=_optional_int(ctx.option("workspace_id")),
    )
    payload = report.to_dict()
    payload["summary"] = (
        f"到期 {payload['examined']}，执行 {payload['executed']}"
        f"（成功 {payload['succeeded']} / 失败 {payload['failed']}），"
        f"活跃运行跳过 {payload['skipped_conflict']}"
    )
    return payload


@register(
    "workspaces.links",
    "tick",
    "工作区链接到期回收（cron 每 5 分钟；回收链接创建的成员行）",
    notes="deploy/ops.sh tick workspaces.links",
)
def tick_workspace_links(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.workspaces.services.links import sweep_expired_links

    payload = sweep_expired_links(ctx.db, limit=int(ctx.option("limit") or 200))
    return {**payload, "summary": f"过期链接 {payload['expired']} 条"}


def _optional_int(value: Any) -> int | None:
    return int(value) if value not in (None, "") else None


__all__ = ["tick_datasource_sync", "tick_pipeline", "tick_workspace_links"]
