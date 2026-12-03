"""正式流程图（BPMN 2.0）服务包（ADR 0212 P1）：上限 / 校验 / 导出.

模块分工与依赖方向（单向无环，H69）：

- :mod:`.limits` —— 纯常量，不 import 同包任何模块；
- :mod:`.validate` —— 只依赖 ``limits`` 与 ``cndb.core.errors``；
- :mod:`.export` —— 只依赖 ``validate`` 与 ``limits``（导出 svg / png / xml）；
- :mod:`.diff` —— 修改申请的元素级摘要（ADR 0212 D9），只依赖标准库 ``ElementTree``。

与白板 ``services/scene/`` 的分工差异：BPMN 的「渲染」不在服务端做（ADR 0212
边界 2：SVG / PNG 由浏览器侧 bpmn-js 生成），因此这里**没有** render 模块；
``export`` 只做「格式别名 + 白名单消毒 + 字节封装」，几何计算全在前端。

本包不写库、不读库：纯函数 + 常量，便于单测与前端同构实现对齐。
"""

from __future__ import annotations

from .diff import (
    DiagramDiff,
    DiagramElementChange,
    compare_diagram_elements,
)
from .export import (
    FORMAT_PNG,
    FORMAT_SVG,
    FORMAT_XML,
    SUPPORTED_DIAGRAM_FORMATS,
    export_content_type,
    export_diagram,
    export_extension,
    export_filename,
    normalize_diagram_format,
)
from .limits import BPMN_MODEL_NS, FORBIDDEN_XML_MARKERS, MAX_DIAGRAM_BYTES
from .validate import (
    ERROR_INVALID,
    ERROR_TOO_LARGE,
    ROOT_TAG,
    DiagramDocument,
    DiagramError,
    diagram_summary,
    ensure_diagram,
    validate_diagram,
)

__all__ = [
    "BPMN_MODEL_NS",
    "ERROR_INVALID",
    "ERROR_TOO_LARGE",
    "FORBIDDEN_XML_MARKERS",
    "FORMAT_PNG",
    "FORMAT_SVG",
    "FORMAT_XML",
    "MAX_DIAGRAM_BYTES",
    "ROOT_TAG",
    "SUPPORTED_DIAGRAM_FORMATS",
    "DiagramDiff",
    "DiagramDocument",
    "DiagramElementChange",
    "DiagramError",
    "compare_diagram_elements",
    "diagram_summary",
    "ensure_diagram",
    "export_content_type",
    "export_diagram",
    "export_extension",
    "export_filename",
    "normalize_diagram_format",
    "validate_diagram",
]
