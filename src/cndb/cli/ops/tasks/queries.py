"""运维任务的共用只读查询（不自带任务注册，供 check / repair 复用）."""

from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session


def find_orphan_views(db: Session, workspace_id: int, table_id: int | None = None) -> list[dict[str, Any]]:
    """列出该工作区（可限定单表）的孤儿私有视图，按 (表, 视图 id) 排序.

    孤儿定义（ADR 0003 §7-2）：``visibility='private'`` **且**（``owner_id IS NULL`` 或
    创建者已不是该工作区成员）。``table`` / ``shared`` 档即使 ``owner_id`` 为空也不是孤儿
    —— 前者仍对全表可见，后者仍对名单内可见。
    """
    from cndb.plugins.tables.models import DataTable, DataView, ViewVisibility
    from cndb.plugins.workspaces.models import WorkspaceMember

    q = (
        db.query(DataView, DataTable)
        .join(DataTable, DataTable.id == DataView.table_id)
        .filter(
            DataTable.workspace_id == workspace_id,
            DataView.visibility == ViewVisibility.PRIVATE,
        )
    )
    if table_id is not None:
        q = q.filter(DataView.table_id == table_id)

    member_ids = {
        int(uid)
        for (uid,) in db.query(WorkspaceMember.user_id).filter(WorkspaceMember.workspace_id == workspace_id).all()
    }
    out: list[dict[str, Any]] = []
    for view, table in q.all():
        owner_id = int(view.owner_id) if view.owner_id is not None else None
        if owner_id is not None and owner_id in member_ids:
            continue  # 创建者还在工作区里 → 不是孤儿
        out.append(
            {
                "id": int(view.id),
                "name": str(view.name),
                "table_id": int(table.id),
                "table_name": str(table.name),
                "owner_id": owner_id,
                "scope_key": int(view.scope_key),
                "reason": "创建者已注销" if owner_id is None else "创建者已不在该工作区",
                "created_at": view.created_at.isoformat(sep=" ", timespec="seconds")
                if view.created_at is not None
                else "",
                "updated_at": view.updated_at.isoformat(sep=" ", timespec="seconds")
                if view.updated_at is not None
                else "",
            }
        )
    out.sort(key=lambda r: (r["table_id"], r["id"]))
    return out


__all__ = ["find_orphan_views"]
