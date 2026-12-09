"""演示文稿内置模板库的对外载荷（ADR 0254 C5）.

与 ``bpmn_templates`` / ``scene_templates`` 同形：路由薄、服务纯。本模块只负责
把代码常量组织成前端能直接消费的两级结构（分类 → 模板），不做任何 DB 访问。
"""

from __future__ import annotations

from typing import Any

from cndb.plugins.documents.services.slides_builtins import (
    BUILTIN_SLIDES_CATEGORIES,
    BUILTIN_SLIDES_TEMPLATES,
)


def list_builtin_slides_templates() -> dict[str, Any]:
    """内置库载荷：``categories[].templates[]``（顺序由 ``sort_order`` 决定）."""
    categories: list[dict[str, Any]] = []
    for category in sorted(BUILTIN_SLIDES_CATEGORIES, key=lambda item: item.sort_order):
        items = [
            {
                "ref": template.ref,
                "key": template.key,
                "name": template.name,
                "description": template.description,
                "icon": template.icon,
                "sort_order": template.sort_order,
                "deck_json": template.deck_json,
            }
            for template in sorted(BUILTIN_SLIDES_TEMPLATES, key=lambda item: item.sort_order)
            if template.category == category.key
        ]
        categories.append(
            {
                "key": category.key,
                "name": category.name,
                "description": category.description,
                "sort_order": category.sort_order,
                "templates": items,
            }
        )
    return {"categories": categories, "total": len(BUILTIN_SLIDES_TEMPLATES)}


__all__ = ["list_builtin_slides_templates"]
