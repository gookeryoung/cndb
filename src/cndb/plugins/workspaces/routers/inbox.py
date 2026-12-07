"""待办收件箱路由（ADR 0229 P0）—— 跨工作区 / 工作区级的待办**明细**.

`GET /api/v1/inbox` 与 `GET /api/v1/workspaces/{wid}/inbox` 共用
:func:`cndb.plugins.workspaces.services.inbox.collect_inbox`。计数与明细同源
（`/home/summary` 取 `counts`、本路由取 `items`），因此两处数字恒相等（ADR 0229 C2 / I4）。

**不外泄**（I4）：载荷只含定位信息（kind / workspace_id / table_id / target_id /
title / status / stale / assignee_id / priority / due_at / age_hours / reasons），
不含字段名与行值（H17 / H53）；不可读工作区整块不出现。
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from cndb.api.deps import get_current_user
from cndb.core.database import get_db
from cndb.plugins.accounts.models import User
from cndb.plugins.workspaces.services.inbox import DEFAULT_LIMIT, KINDS, collect_inbox

router = APIRouter(tags=["inbox"])

#: 独立前缀的全局路由（`GET /api/v1/inbox`），由 plugin 挂到 api 根
global_router = APIRouter(tags=["inbox"])


@global_router.get("/inbox")
def global_inbox(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    kind: Annotated[list[str] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = DEFAULT_LIMIT,
) -> dict[str, Any]:
    """跨工作区待办明细（我可见的全部工作区）.

    `kind` 可重复传（`?kind=issue&kind=doc_review_due`）；`counts` 始终是全量计数，
    不受分页与筛选影响（ADR 0229 边界 6）。
    """
    return collect_inbox(db, current_user, kinds=kind, limit=limit)


@router.get("/{workspace_id}/inbox")
def workspace_inbox(
    workspace_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    kind: Annotated[list[str] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = DEFAULT_LIMIT,
) -> dict[str, Any]:
    """工作区级待办明细（与全局同口径，只是范围收窄到一个工作区）."""
    return collect_inbox(db, current_user, workspace_ids=[workspace_id], kinds=kind, limit=limit)


__all__ = ["KINDS", "global_router", "router"]
