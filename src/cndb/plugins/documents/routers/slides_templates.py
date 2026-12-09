"""documents 插件路由：演示文稿模板内置库（ADR 0254 C5 / D7）.

两类端点（与内容模板同形，ADR 0254 C5 / C12）：

- ``GET  /builtin``        内置库（成员可读；代码常量两级结构）
- ``GET  /{id}``           单个自定义模板（成员可读；跨工作区 404）
- ``GET  ""``              自定义模板列表（成员可读；``{items, total}``）
- ``POST ""``              新建（editor+，名称工作区唯一，正文必须过 deck 校验）
- ``PATCH /{id}`` / ``PUT /{id}``  更新（editor+）
- ``POST /{id}/duplicate`` 创建副本（editor+）
- ``DELETE /{id}``         删除（editor+）

**``/builtin`` 静态段必须声明在任何 ``/{id}`` 路由之前**（ADR 0185 已踩过
``builtin`` 被当 int 解析成 422 的坑）。
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from cndb.api.deps import get_current_user
from cndb.core.database import get_db
from cndb.plugins.accounts.models import User
from cndb.plugins.documents import services
from cndb.plugins.documents.schemas import SlidesTemplateCreate, SlidesTemplateUpdate
from cndb.plugins.documents.services import slides_template_store, slides_templates, templates_common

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


@router.get("")
def list_slides_templates(
    workspace_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """列出工作区自定义演示文稿模板（成员可读）."""
    templates_common.require_member(db, workspace_id, current_user)
    return slides_template_store.list_slides_templates(db, workspace_id)


@router.post("", status_code=201)
def create_slides_template(
    workspace_id: int,
    payload: SlidesTemplateCreate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """新建自定义模板（editor+）."""
    services.content.require_editor(db, workspace_id, current_user)
    return slides_template_store.create_slides_template(
        db,
        workspace_id,
        current_user,
        name=payload.name,
        deck_json=payload.deck_json,
        description=payload.description,
        icon=payload.icon,
        sort_order=payload.sort_order,
    )


@router.get("/{template_id}")
def get_slides_template(
    workspace_id: int,
    template_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """单个自定义模板（成员可读；跨工作区 404）."""
    templates_common.require_member(db, workspace_id, current_user)
    return slides_template_store.get_slides_template(db, workspace_id, template_id)


@router.patch("/{template_id}")
def patch_slides_template(
    workspace_id: int,
    template_id: int,
    payload: SlidesTemplateUpdate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """更新自定义模板（editor+）：只改显式传的键."""
    services.content.require_editor(db, workspace_id, current_user)
    return slides_template_store.update_slides_template(
        db,
        workspace_id,
        template_id,
        **payload.model_dump(exclude_unset=True),
    )


@router.put("/{template_id}")
def put_slides_template(
    workspace_id: int,
    template_id: int,
    payload: SlidesTemplateUpdate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """更新自定义模板（与 PATCH 等价，ADR 0177 D6）."""
    services.content.require_editor(db, workspace_id, current_user)
    return slides_template_store.update_slides_template(
        db,
        workspace_id,
        template_id,
        **payload.model_dump(exclude_unset=True),
    )


@router.post("/{template_id}/duplicate", status_code=201)
def duplicate_slides_template(
    workspace_id: int,
    template_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """创建副本（editor+）：名称加「 副本」并在重名时递增."""
    services.content.require_editor(db, workspace_id, current_user)
    return slides_template_store.duplicate_slides_template(db, workspace_id, template_id, current_user)


@router.delete("/{template_id}", status_code=204)
def delete_slides_template(
    workspace_id: int,
    template_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> None:
    """删除自定义模板（editor+）."""
    services.content.require_editor(db, workspace_id, current_user)
    slides_template_store.delete_slides_template(db, workspace_id, template_id)
