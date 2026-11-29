"""场景（白板）模板服务（ADR 0203 P3 / D8）.

本期**只有只读内置库**：代码常量、不入库、无写端点、无副本端点。
自定义白板模板表 ``documents_scenetemplate`` 与 CRUD 按 D8 延后（触发条件见 ADR）。

因此本模块与内容模板服务（``content_templates.py``）的最大差别是：
没有 ``db`` 参数的写函数，也没有工作区唯一性 / 门控校验——读权限由路由层
``require_member`` 统一把关（H64）。
"""

from __future__ import annotations

from typing import Any

from cndb.plugins.documents.services.scene_builtins import (
    BuiltinSceneTemplate,
    builtin_scene_library,
    builtin_scene_template,
)


def list_builtin_scene_templates() -> dict[str, Any]:
    """内置库（ADR 0203 P3 / D8）：代码常量，只读、不入库、不分页.

    返回 ``{"categories": [...]}``；与自定义列表端点完全分离（本期没有自定义端点），
    因此不存在 ``id`` 类型从 ``int`` 变字符串的兼容问题（同 ADR 0185 D4）。
    """
    return builtin_scene_library()


def get_builtin_scene_template(key: str) -> BuiltinSceneTemplate | None:
    """按 key 取内置模板（``builtin:<key>`` 的 key 部分）."""
    return builtin_scene_template(key)


__all__ = [
    "get_builtin_scene_template",
    "list_builtin_scene_templates",
]
