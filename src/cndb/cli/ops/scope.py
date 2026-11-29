"""运维任务的作用域解析：``--workspace`` / ``--table`` 统一口径.

此前 ``cndb views`` 的 ``--workspace`` 支持 id 或名称、``cndb tables`` 只认 id，运维得记
两套写法。这里统一为「纯数字按 id，否则按名称（重名报错）」，所有任务共用。
"""

from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session


def resolve_workspace(db: Session, ref: str | int) -> Any:
    """解析 ``--workspace``：纯数字按 id，否则按名称（重名报错）."""
    from cndb.plugins.workspaces.models import Workspace

    text = str(ref).strip()
    if text.isdigit():
        ws = db.get(Workspace, int(text))
        if ws is None:
            raise SystemExit(f"[error] 工作区 id={text} 不存在")
        return ws
    matches = db.query(Workspace).filter(Workspace.name == text).all()
    if not matches:
        raise SystemExit(f"[error] 工作区名称 {text!r} 不存在")
    if len(matches) > 1:
        ids = ", ".join(str(w.id) for w in matches)
        raise SystemExit(f"[error] 工作区名称 {text!r} 不唯一（id: {ids}），请改用 id")
    return matches[0]


def resolve_table(db: Session, workspace_id: int, ref: str | int) -> Any:
    """解析 ``--table``：纯数字按 id，否则按名称（限该工作区内，重名报错）."""
    from cndb.plugins.tables.models import DataTable

    text = str(ref).strip()
    if text.isdigit():
        dt = db.query(DataTable).filter(DataTable.id == int(text), DataTable.workspace_id == workspace_id).first()
        if dt is None:
            raise SystemExit(f"[error] 该工作区下不存在数据表 id={text}")
        return dt
    matches = db.query(DataTable).filter(DataTable.name == text, DataTable.workspace_id == workspace_id).all()
    if not matches:
        raise SystemExit(f"[error] 该工作区下不存在数据表名称 {text!r}")
    if len(matches) > 1:
        ids = ", ".join(str(t.id) for t in matches)
        raise SystemExit(f"[error] 数据表名称 {text!r} 不唯一（id: {ids}），请改用 id")
    return matches[0]


def resolve_workspace_id(db: Session, ref: str | int | None) -> int | None:
    """解析可选的工作区引用为 id；``None`` 原样返回（= 全部工作区）."""
    if ref is None:
        return None
    return int(resolve_workspace(db, ref).id)


__all__ = ["resolve_table", "resolve_workspace", "resolve_workspace_id"]
