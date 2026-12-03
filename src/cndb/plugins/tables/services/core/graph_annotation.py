"""关联图节点标注：手工坐标与备注（需求 0187 P2 / ADR 0187 D9）.

关联图本身是**纯聚合视图**（``link_graph.py`` 无新表），但「把节点拖到我习惯的位置」
和「给这张表写一句图上的旁注」都需要持久化，故 P2 单独引入 ``tables_graphnode``：

- **工作区级共享，非个人偏好**：备注是团队知识（与表 ``description`` 同级）；坐标
  个人化会让「我拖好的布局同事看不见」，协作场景下反而是负体验；
- 坐标可空：``x`` / ``y`` 为 ``NULL`` = 跟随自动布局，``(0, 0)`` = 用户把节点拖到
  原点并钉住 —— 两者语义不同，读写都不做 ``None → 0`` 的兜底；
- 备注上限 500 字：与 ``DataTable.description`` 的 Text 字段不同，这里刻意限长，因为
  它显示在图节点旁，长文本会把图挤变形；
- 写路径显式失效 ``link_graph`` 的 30s 聚合缓存，否则「刚拖完刷新又跳回去」。
"""

from __future__ import annotations

import math
from typing import Any

from sqlalchemy.orm import Session

from cndb.core.errors import BadRequestError
from cndb.plugins.accounts.models import User
from cndb.plugins.tables.models import DataTable, GraphNode
from cndb.plugins.tables.services.core.access import (
    TableAction,
    preload_table_access,
)
from cndb.plugins.tables.services.core.link_graph import invalidate_link_graph_cache

#: 备注长度上限（图上旁注，不是表描述）
GRAPH_NOTE_MAX_CHARS = 500

#: 坐标绝对值上限：力导向画布的物理坐标，超过这个量级只可能是误传（如屏幕等比放大）
GRAPH_COORD_LIMIT = 1_000_000.0


def annotation_payload(node: GraphNode | None) -> dict[str, Any]:
    """把标注行序列化成节点上的三个字段（无标注时给中性默认）.

    Args:
        node: 标注行；``None`` 表示这张表还没被标注过。

    Returns:
        ``{"x": float | None, "y": float | None, "note": str}``。
    """
    if node is None:
        return {"x": None, "y": None, "note": ""}
    return {
        "x": float(node.x) if node.x is not None else None,
        "y": float(node.y) if node.y is not None else None,
        "note": node.note or "",
    }


def _validate_coord(value: float | None, label: str) -> float | None:
    if value is None:
        return None
    number = float(value)
    if not math.isfinite(number):
        raise BadRequestError(f"{label} 坐标不是有效数字", code="graph_coord_invalid")
    if abs(number) > GRAPH_COORD_LIMIT:
        raise BadRequestError(
            f"{label} 坐标超出范围（绝对值上限 {GRAPH_COORD_LIMIT:g}）",
            code="graph_coord_out_of_range",
        )
    return number


def _validate_note(note: str | None) -> str:
    if note is None:
        return ""
    text = str(note).strip()
    if len(text) > GRAPH_NOTE_MAX_CHARS:
        raise BadRequestError(
            f"节点备注最多 {GRAPH_NOTE_MAX_CHARS} 字（当前 {len(text)}）",
            code="graph_note_too_long",
        )
    return text


def set_annotation(
    db: Session,
    workspace_id: int,
    table_id: int,
    user: User,
    *,
    x: float | None,
    y: float | None,
    note: str | None,
    has_x: bool = True,
    has_y: bool = True,
    has_note: bool = True,
) -> dict[str, Any]:
    """写入（或更新）一张表在图上的坐标与备注.

    Args:
        db: 数据库会话。
        workspace_id: 工作区 id。
        table_id: 表 id（必须在同一工作区）。
        user: 当前用户。
        x: 横坐标；``None`` 表示「取消钉住、跟随自动布局」。
        y: 纵坐标；语义同 ``x``。
        note: 图上旁注；``None`` 视作空串。
        has_x: 调用方是否显式传了 ``x``（未传 = 保持原值）。
        has_y: 调用方是否显式传了 ``y``（未传 = 保持原值）。
        has_note: 调用方是否显式传了 ``note``（未传 = 保持原值）。前端拖完节点
            只提交 ``x`` / ``y``，缺省不清备注。

    Returns:
        写入后的标注 payload。

    Raises:
        BadRequestError: 表不在本工作区 / 无编辑权限 / 坐标或备注不合法。
    """
    table = db.query(DataTable).filter(DataTable.id == table_id, DataTable.workspace_id == workspace_id).first()
    if table is None or table.trashed:
        raise BadRequestError("数据表不存在", code="graph_table_not_found")

    # 坐标与备注都是「图的展示层」，但仍然要求 EDIT_SCHEMA：能改表结构的人才能改
    # 这张表在图上的呈现，避免只读成员给别人的图添乱。
    preload = preload_table_access(db, [table], user)
    if not preload.check(db, table, user, TableAction.EDIT_SCHEMA):
        raise BadRequestError("没有编辑这张表的权限", code="graph_table_forbidden", status_code=403)

    row = db.query(GraphNode).filter(GraphNode.workspace_id == workspace_id, GraphNode.table_id == table_id).first()
    if row is None:
        row = GraphNode(workspace_id=workspace_id, table_id=table_id, x=None, y=None, note="")
        db.add(row)

    if has_x:
        row.x = _validate_coord(x, "横")
    if has_y:
        row.y = _validate_coord(y, "纵")
    if has_note:
        row.note = _validate_note(note)

    db.commit()
    db.refresh(row)
    invalidate_link_graph_cache(workspace_id)
    return annotation_payload(row)


def clear_annotation(db: Session, workspace_id: int, table_id: int, user: User) -> dict[str, Any]:
    """清除一张表的坐标与备注（回到自动布局）.

    直接删行而不是写空值：没有标注的表不需要行，也让 ``tables_graphnode`` 的行数
    自然跟随「真的被标注过的表」。
    """
    table = db.query(DataTable).filter(DataTable.id == table_id, DataTable.workspace_id == workspace_id).first()
    if table is None or table.trashed:
        raise BadRequestError("数据表不存在", code="graph_table_not_found")
    preload = preload_table_access(db, [table], user)
    if not preload.check(db, table, user, TableAction.EDIT_SCHEMA):
        raise BadRequestError("没有编辑这张表的权限", code="graph_table_forbidden", status_code=403)

    row = db.query(GraphNode).filter(GraphNode.workspace_id == workspace_id, GraphNode.table_id == table_id).first()
    if row is not None:
        db.delete(row)
        db.commit()
        invalidate_link_graph_cache(workspace_id)
    return annotation_payload(None)


def annotations_for(
    db: Session,
    workspace_id: int,
    table_ids: set[int] | list[int],
) -> dict[int, dict[str, Any]]:
    """批量读标注（供聚合视图一次查回，避免逐表 N+1）.

    Args:
        db: 数据库会话。
        workspace_id: 工作区 id。
        table_ids: 需要取标注的表 id 集合。

    Returns:
        ``{table_id: {"x", "y", "note"}}``，没有标注的表不出现在结果里。
    """
    ids = {int(tid) for tid in table_ids}
    if not ids:
        return {}
    rows = db.query(GraphNode).filter(GraphNode.workspace_id == workspace_id, GraphNode.table_id.in_(ids)).all()
    return {int(row.table_id): annotation_payload(row) for row in rows}


__all__ = [
    "GRAPH_COORD_LIMIT",
    "GRAPH_NOTE_MAX_CHARS",
    "annotation_payload",
    "annotations_for",
    "clear_annotation",
    "set_annotation",
]
