"""孤儿视图回收（``cndb ops clean --task workspaces.orphan-views``）.

**为什么必须保留这个出口**：ADR 0003 的 D2 关闭了管理员可见通道（私有视图对表 owner /
工作区 OWNER / 超管一律 404），D3 又把 ``owner_id`` 外键改成 ``ON DELETE SET NULL``
以保留孤儿视图 —— 二者叠加的必然结果是「孤儿没人看得见，也就没人删得掉」。CLI 是它
唯一的清理出口，因此单独成任务并显式标注 ``destructive``。
"""

from __future__ import annotations

from typing import Any

from cndb.cli.ops.registry import SkipTask, TaskContext, register
from cndb.cli.ops.tasks.queries import find_orphan_views


def run_prune_orphan_views(ctx: TaskContext) -> dict[str, Any]:
    """孤儿视图体检 / 回收的共用实现（``ctx.write`` 决定是否真删）."""
    from cndb.plugins.tables.models import DataView

    db = ctx.db
    if ctx.option("workspace") is None:
        raise SkipTask("需要 --workspace（孤儿判定依赖工作区成员关系），已跳过")
    workspace_id, table_id = ctx.scope()
    from cndb.plugins.workspaces.models import Workspace

    assert workspace_id is not None  # 上一行已排除 None，此处收窄供类型检查
    ws = db.get(Workspace, int(workspace_id))
    if ws is None:  # pragma: no cover - ctx.scope() 已校验存在
        raise SkipTask(f"工作区 id={workspace_id} 不存在，已跳过")
    orphans = find_orphan_views(db, int(ws.id), table_id)

    if not ctx.write:
        return {
            "dry_run": True,
            "workspace": {"id": int(ws.id), "name": str(ws.name)},
            "orphans": orphans,
            "removed": [],
            "summary": f"检出孤儿视图 {len(orphans)} 个（dry-run，未删除）",
        }

    removed: list[int] = []
    for item in orphans:
        obj = db.get(DataView, int(item["id"]))
        if obj is not None:
            db.delete(obj)
            removed.append(int(item["id"]))
    db.commit()
    return {
        "dry_run": False,
        "workspace": {"id": int(ws.id), "name": str(ws.name)},
        "orphans": orphans,
        "removed": removed,
        "summary": f"检出孤儿视图 {len(orphans)} 个，已删除 {len(removed)} 个",
    }


@register(
    "workspaces.orphan-views",
    "check",
    "孤儿私有视图体检（创建者已注销 / 已离开工作区）",
    scope=("workspace", "table"),
)
def check_workspace_orphan_views(ctx: TaskContext) -> dict[str, Any]:
    return run_prune_orphan_views(ctx)


@register(
    "workspaces.orphan-views",
    "clean",
    "删除孤儿私有视图（创建者已注销 / 已离开工作区）",
    destructive=True,
    scope=("workspace", "table"),
)
def clean_workspace_orphan_views(ctx: TaskContext) -> dict[str, Any]:
    return run_prune_orphan_views(ctx)


__all__ = ["check_workspace_orphan_views", "clean_workspace_orphan_views", "run_prune_orphan_views"]
