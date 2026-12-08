"""思维导图多类别画法（ADR 0256）：判定入口 + 布局 + 导出出图.

对外只暴露四件事：``resolve_mindmap_style``（I2 唯一入口）、``layout_mindmap``
（I4 唯一布局）、``render_png``（导出出图）、``MindmapStyle``。内部结构不构成兼容承诺。
"""

from cndb.plugins.documents.services.mindmap.layout import (
    LayoutEdge,
    LayoutNode,
    LayoutResult,
    layout_mindmap,
)
from cndb.plugins.documents.services.mindmap.render import layout_to_document, render_png
from cndb.plugins.documents.services.mindmap.spec import (
    KIND_LABELS,
    KINDS,
    MindmapStyle,
    MindNode,
    resolve_mindmap_style,
)

__all__ = [
    "KINDS",
    "KIND_LABELS",
    "LayoutEdge",
    "LayoutNode",
    "LayoutResult",
    "MindNode",
    "MindmapStyle",
    "layout_mindmap",
    "layout_to_document",
    "render_png",
    "resolve_mindmap_style",
]
