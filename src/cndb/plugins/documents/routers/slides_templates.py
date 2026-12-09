"""documents 插件路由：演示文稿模板内置库（ADR 0254 C5 / D7）.

本期只有**一个只读端点**：

- ``GET /{workspace_id}/document-slides-templates/builtin``  内置库（成员可读）

自定义演示文稿模板不做（ADR 0254 C12：落表进 P2），因此这里没有 CRUD。
路径约定与内容 / 导出 / 白板 / 流程图模板一致；``/builtin`` 静态段声明在
任何 ``/{id}`` 路由之前（ADR 0185 已踩过 ``builtin`` 被当 int 解析成 422 的坑）。
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from cndb.api.deps import get_current_user
from cndb.core.database import get_db
from cndb.plugins.accounts.models import User
from cndb.plugins.documents.services import slides_templates, templates_common

router = APIRouter(prefix="/{workspace_id}/document-slides-templates", tags=["documents"])


@router.get("/builtin")
def list_builtin_slides_templates(
    workspace_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """列出内置演示文稿模板库（成员可读；ADR 0254 C5）.

    只读、零迁移、零备份变更：模板是代码常量，随应用发布。
    """
    templates_common.require_member(db, workspace_id, current_user)
    return slides_templates.list_builtin_slides_templates()
