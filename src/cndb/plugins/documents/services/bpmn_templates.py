"""流程图（BPMN）模板服务（ADR 0215 P1）.

本期**只有只读内置库**：代码常量、不入库、无写端点、无副本端点、不进备份。
自定义流程图模板不做（ADR 0215 D6，沿用 ADR 0203 D8 的延后口径）。

与内容模板服务（``content_templates.py``）的差别同白板模板服务：没有 ``db`` 参数的
写函数，也没有工作区唯一性 / 门控校验——读权限由路由层 ``require_member`` 统一把关（H64）。
"""

from __future__ import annotations

from typing import Any

from cndb.plugins.documents.services.bpmn_builtins import (
    BuiltinBpmnTemplate,
    builtin_bpmn_library,
    builtin_bpmn_template,
)


def list_builtin_bpmn_templates() -> dict[str, Any]:
    """内置库（ADR 0215 D2）：代码常量，只读、不入库、不分页.

    返回 ``{"categories": [...]}``；与自定义模板列表端点完全分离（本期没有自定义端点），
    因此不存在 ``id`` 类型从 ``int`` 变字符串的兼容问题（同 ADR 0185 D4）。
    """
    return builtin_bpmn_library()


def get_builtin_bpmn_template(key: str) -> BuiltinBpmnTemplate | None:
    """按 key 取内置模板（``builtin:<key>`` 的 key 部分）."""
    return builtin_bpmn_template(key)


__all__ = [
    "get_builtin_bpmn_template",
    "list_builtin_bpmn_templates",
]
