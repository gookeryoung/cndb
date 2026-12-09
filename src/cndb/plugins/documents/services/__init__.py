"""documents 插件服务包."""

from __future__ import annotations

#: 体裁判定（ADR 0203 I1）：services.kinds 是 kinds 模块的再导出，调用方
#: 写 ``services.kinds.kind_of(...)`` 即可，无需 import 插件根模块。
from cndb.plugins import documents as _documents_pkg

from . import (
    ai,
    bpmn,
    bpmn_builtins,
    bpmn_templates,
    change_requests,
    charts,
    content,
    content_templates,
    drafts,
    export,
    export_template_store,
    importers,
    issues,
    mindmap_export,
    move,
    obsidian,
    parse,
    references,
    scene,
    scene_builtins,
    scene_export,
    scene_templates,
    search,
    slides,
    slides_builtins,
    slides_export,
    slides_template_store,
    slides_templates,
    storage,
    visibility,
)

kinds = _documents_pkg.kinds

__all__ = [
    "ai",
    "bpmn",
    "bpmn_builtins",
    "bpmn_templates",
    "change_requests",
    "charts",
    "content",
    "content_templates",
    "drafts",
    "export",
    "export_template_store",
    "importers",
    "issues",
    "kinds",
    "mindmap_export",
    "move",
    "obsidian",
    "parse",
    "references",
    "scene",
    "scene_builtins",
    "scene_export",
    "scene_templates",
    "search",
    "slides",
    "slides_builtins",
    "slides_export",
    "slides_template_store",
    "slides_templates",
    "storage",
    "visibility",
]
