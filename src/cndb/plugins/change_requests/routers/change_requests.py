"""change_requests 插件路由：修改申请 API（设计 3.4 节）.

端点：
- POST /{workspace_id}/tables/{table_id}/change-requests                  — 创建申请（所有成员）
- GET  /{workspace_id}/tables/{table_id}/change-requests                  — 列表（scope=open/all/mine/merged）
- GET  /{workspace_id}/tables/{table_id}/change-requests/{request_id}     — 详情（items diff + 动作流水）
- POST /{workspace_id}/tables/{table_id}/change-requests/{request_id}/merge      — 逐项决策合并（owner/editor）
- POST /{workspace_id}/tables/{table_id}/change-requests/rows/{row_id}/merge      — 行组批量合并（owner/editor）
- POST /{workspace_id}/tables/{table_id}/change-requests/{request_id}/close      — 关闭（owner/editor 或提交人）
- POST /{workspace_id}/tables/{table_id}/change-requests/{request_id}/reopen    — 重开（owner/editor）
- POST /{workspace_id}/tables/{table_id}/change-requests/{request_id}/update-base — 刷新基准（仅提交人）
- POST /{workspace_id}/tables/{table_id}/change-requests/{request_id}/comments   — 评论（所有成员）
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from cndb.api.deps import get_current_user
from cndb.core.database import get_db
from cndb.plugins.accounts.models import User
from cndb.plugins.change_requests import services
from cndb.plugins.change_requests.schemas import (
    AssignPayload,
    ChangeCommentCreate,
    ChangeRequestCreate,
    MergePayload,
    RowMergePayload,
)
from cndb.plugins.tables.models import DataTable
from cndb.plugins.tables.services.core.access import (
    TableAction,
    check_workspace_permission,
    get_table_or_404,
    readable_tables,
)
from cndb.plugins.workspaces.models import WorkspaceRole
from cndb.plugins.workspaces.permissions import raise_permission_denied

router = APIRouter(prefix="/{workspace_id}/tables/{table_id}/change-requests", tags=["change_requests"])
workspace_router = APIRouter(prefix="/{workspace_id}/change-requests", tags=["change_requests"])


def _table_for_read(
    workspace_id: int,
    table_id: int,
    current_user: User,
    db: Session,
) -> DataTable:
    """取表并校验当前成员可读（所有成员均可查看/发起申请）."""
    return get_table_or_404(table_id, workspace_id, db, user=current_user, action=TableAction.READ)


@router.post("", status_code=201)
def create_request(
    workspace_id: int,
    table_id: int,
    payload: ChangeRequestCreate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """创建修改申请（支持多 item；base_values 由服务端快照）."""
    table = _table_for_read(workspace_id, table_id, current_user, db)
    cr = services.create_request(
        db,
        table,
        current_user,
        title=payload.title,
        description=payload.description,
        items=[item.model_dump() for item in payload.items],
        priority=payload.priority,
        due_at=payload.due_at,
    )
    return services.get_request_detail(db, cr, table)


@router.get("")
def list_requests(
    workspace_id: int,
    table_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    scope: str = Query(default="open", pattern="^(open|all|mine|merged)$"),
    group_by: str = Query(default="flat", pattern="^(flat|row)$"),
) -> dict[str, Any]:
    """申请列表，附 conflicts_count 与当前用户写模式 write_mode（direct/change_request/denied）.

    - group_by=flat（缺省）：扁平 items，向后兼容旧前端；
    - group_by=row：按目标行聚合为行组（含冲突/漂移标记），create-only 归 ungrouped。
    """
    table = _table_for_read(workspace_id, table_id, current_user, db)
    write_mode = services.resolve_write_mode(db, table, current_user)
    if group_by == "row":
        grouped = services.list_requests(db, table.id, scope=scope, user=current_user, group_by="row")
        return {**grouped, "write_mode": write_mode}  # type: ignore[dict-item]
    items = services.list_requests(db, table.id, scope=scope, user=current_user)
    return {"items": items, "total": len(items), "write_mode": write_mode}


@workspace_router.get("")
def list_workspace_requests(
    workspace_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    scope: str = Query(default="open", pattern="^(open|all|mine|merged)$"),
) -> dict[str, Any]:
    """工作区级修改申请清单（数据表模块）：跨当前用户可读的表聚合，附 table_name."""
    check_workspace_permission(db, workspace_id, current_user, WorkspaceRole.VIEWER)
    table_ids = [table.id for table in readable_tables(db, workspace_id, current_user)]
    items = services.list_workspace_requests(db, workspace_id, table_ids, scope=scope, user=current_user)
    return {"items": items, "total": len(items)}


@router.get("/assignable-users")
def list_assignable_users(
    workspace_id: int,
    table_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """可指派候选（前端下拉用）：按「表 owner → 字段 owner → 工作区 owner」排序."""
    table = _table_for_read(workspace_id, table_id, current_user, db)
    candidates = services.assignable_users(db, table)
    return {"items": [{"id": user.id, "username": user.username, "nickname": user.nickname} for user in candidates]}


@router.get("/{request_id}")
def get_request(
    workspace_id: int,
    table_id: int,
    request_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """申请详情（items 字段级 diff + 动作流水）."""
    table = _table_for_read(workspace_id, table_id, current_user, db)
    cr = services.get_request_or_404(db, table, request_id)
    return services.get_request_detail(db, cr, table)


@router.post("/{request_id}/merge")
def merge_request(
    workspace_id: int,
    table_id: int,
    request_id: int,
    payload: MergePayload,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """逐项决策合并（仅 owner/editor），落库后申请置 merged."""
    table = _table_for_read(workspace_id, table_id, current_user, db)
    cr = services.get_request_or_404(db, table, request_id)
    decisions = {d.item_id: d.action for d in payload.items}
    return services.merge_request(db, cr, table, current_user, decisions, payload.comment)


@router.post("/rows/{row_id}/merge")
def merge_row_requests(
    workspace_id: int,
    table_id: int,
    row_id: int,
    payload: RowMergePayload,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """行组批量合并：一次审批同一行的多份 open 申请（仅 owner/editor）.

    冲突字段须经 resolutions 显式裁决，否则 409；delete 互斥须经 row_action 裁决。
    """
    table = _table_for_read(workspace_id, table_id, current_user, db)
    return services.merge_row_requests(
        db,
        table,
        row_id,
        current_user,
        request_ids=payload.request_ids,
        resolutions=payload.resolutions,
        row_action=payload.row_action,
        comment=payload.comment,
    )


def _transition(
    db: Session,
    table: DataTable,
    request_id: int,
    current_user: User,
    *,
    action: str,
) -> dict[str, Any]:
    """close/reopen/update-base 公共流程."""
    cr = services.get_request_or_404(db, table, request_id)
    if action == "close":
        role = services.require_reviewer_role(db, table, current_user)
        cr = services.close_request(db, cr, current_user, role)
    elif action == "reopen":
        role = services.require_reviewer_role(db, table, current_user)
        if role not in (WorkspaceRole.OWNER, WorkspaceRole.EDITOR):
            # ADR 0047：403 文案带角色与拥有者指引（唯一出口）
            raise_permission_denied(db, table.workspace, current_user, requirement="仅 owner/editor 可重开")
        cr = services.reopen_request(db, cr, current_user)
    else:  # update-base
        cr = services.update_base(db, cr, table, current_user)
    # 返回完整详情（含 items/actions），与详情页缓存契约一致（缺 items 会致前端渲染崩溃）
    return services.get_request_detail(db, cr, table)


@router.post("/{request_id}/assign")
def assign_request(
    workspace_id: int,
    table_id: int,
    request_id: int,
    payload: AssignPayload,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """指派 / 改派 / 撤销指派（owner/editor 或表 owner；目标须 ∈ 可审候选）."""
    table = _table_for_read(workspace_id, table_id, current_user, db)
    cr = services.get_request_or_404(db, table, request_id)
    services.assign_request(db, cr, table, current_user, assignee_id=payload.assignee_id, note=payload.note)
    return services.get_request_detail(db, cr, table)


@router.post("/{request_id}/close")
def close_request(
    workspace_id: int,
    table_id: int,
    request_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """关闭申请（owner/editor 或提交人本人）."""
    table = _table_for_read(workspace_id, table_id, current_user, db)
    return _transition(db, table, request_id, current_user, action="close")


@router.post("/{request_id}/reopen")
def reopen_request(
    workspace_id: int,
    table_id: int,
    request_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """重开申请（仅 owner/editor）."""
    table = _table_for_read(workspace_id, table_id, current_user, db)
    return _transition(db, table, request_id, current_user, action="reopen")


@router.post("/{request_id}/update-base")
def update_base(
    workspace_id: int,
    table_id: int,
    request_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """刷新基准（仅提交人，stale 复位）."""
    table = _table_for_read(workspace_id, table_id, current_user, db)
    return _transition(db, table, request_id, current_user, action="update-base")


@router.post("/{request_id}/comments", status_code=201)
def add_comment(
    workspace_id: int,
    table_id: int,
    request_id: int,
    payload: ChangeCommentCreate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """添加评论（所有成员，写动作流水）."""
    table = _table_for_read(workspace_id, table_id, current_user, db)
    cr = services.get_request_or_404(db, table, request_id)
    return services.add_comment(db, cr, current_user, payload.content)


__all__ = ["router"]
