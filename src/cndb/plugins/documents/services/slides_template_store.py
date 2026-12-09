"""工作区自定义演示文稿模板 CRUD（ADR 0254 C12 / P2）.

与内置库（``services/slides_builtins.py``，代码常量、只读）分工：
- 内置库：随发版走，无写端点、不进备份；
- 本模块：用户「另存为模板」的产物，落表、随工作区备份往返、可改可删。

三条口径：
1. **正文必须过写入口校验**（`slides.validate_deck`）：模板是「能新建出文档」的骨架，
   存进去的 deck 必须能直接落库，否则等于把坏数据预置给用户；
2. **名称工作区内唯一**（与内容 / 导出模板同口径，`templates_common.ensure_name_free`）；
3. **只存 deck 正文**：主题 / 页型 / 版面都在 JSON 里（C2 单一真相），不拆列，
   避免「表里 theme 与正文 theme 打架」。
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from cndb.core.errors import BadRequestError
from cndb.plugins.accounts.models import User
from cndb.plugins.documents.models import SlidesTemplate
from cndb.plugins.documents.services import slides, templates_common

_MODEL = SlidesTemplate


def _serialize(row: SlidesTemplate) -> dict[str, Any]:
    return {
        "id": row.id,
        "name": row.name,
        "description": row.description or "",
        "icon": row.icon or "",
        "deck_json": row.deck_json or "",
        "sort_order": int(row.sort_order or 0),
    }


def _get(db: Session, workspace_id: int, template_id: int) -> SlidesTemplate:
    """按 id 取单条；跨工作区与不存在统一 404（不区分原因，避免存在性泄漏）."""
    row = templates_common.get_or_404(db, _MODEL, workspace_id, template_id, "演示文稿模板不存在")
    assert isinstance(row, SlidesTemplate)
    return row


def list_slides_templates(db: Session, workspace_id: int) -> dict[str, Any]:
    """列表载荷 `{items, total}`（与其余模板端点同形）."""
    rows = (
        db.execute(select(_MODEL).where(_MODEL.workspace_id == workspace_id).order_by(_MODEL.sort_order, _MODEL.id))
        .scalars()
        .all()
    )
    return templates_common.list_envelope([_serialize(row) for row in rows])


def get_slides_template(db: Session, workspace_id: int, template_id: int) -> dict[str, Any]:
    return _serialize(_get(db, workspace_id, template_id))


def _validate_deck(deck_json: str) -> str:
    """写入口校验：模板必须是能直接新建出文档的 deck."""
    text = (deck_json or "").strip()
    if not text:
        raise BadRequestError("演示文稿模板的正文不能为空")
    slides.validate_deck(text)
    return text


def create_slides_template(
    db: Session,
    workspace_id: int,
    user: User,
    *,
    name: str,
    deck_json: str,
    description: str = "",
    icon: str = "",
    sort_order: int = 0,
) -> dict[str, Any]:
    name = name.strip()
    if not name:
        raise BadRequestError("模板名称不能为空")
    templates_common.ensure_name_free(db, _MODEL, workspace_id, name)
    row = _MODEL(
        workspace_id=workspace_id,
        name=name[:80],
        description=description[:200],
        icon=icon[:32],
        deck_json=_validate_deck(deck_json),
        sort_order=sort_order,
        created_by_id=user.id,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize(row)


def update_slides_template(
    db: Session,
    workspace_id: int,
    template_id: int,
    *,
    name: str | None = None,
    deck_json: str | None = None,
    description: str | None = None,
    icon: str | None = None,
    sort_order: int | None = None,
) -> dict[str, Any]:
    row = _get(db, workspace_id, template_id)
    if name is not None:
        next_name = name.strip()
        if not next_name:
            raise BadRequestError("模板名称不能为空")
        if next_name != row.name:
            templates_common.ensure_name_free(db, _MODEL, workspace_id, next_name, exclude_id=row.id)
            row.name = next_name[:80]
    if deck_json is not None:
        row.deck_json = _validate_deck(deck_json)
    if description is not None:
        row.description = description[:200]
    if icon is not None:
        row.icon = icon[:32]
    if sort_order is not None:
        row.sort_order = sort_order
    db.commit()
    db.refresh(row)
    return _serialize(row)


def delete_slides_template(db: Session, workspace_id: int, template_id: int) -> None:
    row = _get(db, workspace_id, template_id)
    db.delete(row)
    db.commit()


def duplicate_slides_template(db: Session, workspace_id: int, template_id: int, user: User) -> dict[str, Any]:
    """创建副本：名称自动加「 副本」并在重名时递增（与文档副本同口径）."""
    row = _get(db, workspace_id, template_id)
    base = f"{row.name} 副本"
    name = base
    suffix = 2
    existing = {
        item.name for item in db.execute(select(_MODEL).where(_MODEL.workspace_id == workspace_id)).scalars().all()
    }
    while name in existing:
        name = f"{base} {suffix}"
        suffix += 1
    copy = _MODEL(
        workspace_id=workspace_id,
        name=name[:80],
        description=row.description,
        icon=row.icon,
        deck_json=row.deck_json,
        sort_order=row.sort_order,
        created_by_id=user.id,
    )
    db.add(copy)
    db.commit()
    db.refresh(copy)
    return _serialize(copy)


__all__ = [
    "create_slides_template",
    "delete_slides_template",
    "duplicate_slides_template",
    "get_slides_template",
    "list_slides_templates",
    "update_slides_template",
]
