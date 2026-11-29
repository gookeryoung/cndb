"""documents 插件路由：场景（白板）模板内置库（ADR 0203 P3 / D8）.

本期只有**一个只读端点**：

- ``GET /{workspace_id}/document-scene-templates/builtin``  内置库（成员可读）

自定义白板模板的表与 CRUD 按 ADR 0203 D8 **延后**（触发条件见 ADR），
因此这里没有 POST / PATCH / DELETE / duplicate。

路径约定与内容模板一致：``/{workspace_id}/document-scene-templates``。
静态段 ``/builtin`` 单段路径，不与任何 ``/{id}`` 路由冲突（本期无 id 路由）；
将来加 CRUD 时同样必须把 ``/builtin`` 声明在 ``/{template_id}`` **之前**
（ADR 0185 已踩过 ``builtin`` 被当 int 解析成 422 的坑）。
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from cndb.api.deps import get_current_user
from cndb.core.database import get_db
from cndb.plugins.accounts.models import User
from cndb.plugins.documents import services
from cndb.plugins.documents.services import templates_common

router = APIRouter(prefix="/{workspace_id}/document-scene-templates", tags=["documents"])


@router.get("/builtin")
def list_builtin_scene_templates(
    workspace_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """列出内置白板模板库（成员可读；ADR 0203 P3）.

    只读、零迁移、零备份变更：模板是代码常量，随应用发布。
    """
    templates_common.require_member(db, workspace_id, current_user)
    return services.scene_templates.list_builtin_scene_templates()
