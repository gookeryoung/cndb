"""流程图导出的对外口径（ADR 0212 D7）：格式别名 + 文件名 + 字节封装.

**服务端只导出 BPMN XML**，这条边界由 ADR 0212 边界 2 决定：正式图的 SVG / PNG
是浏览器侧 bpmn-js 的渲染产物，服务端没有渲染能力（也不该为了导出把整个
bpmn-js 搬进 Python）。因此：

- ``xml`` —— 原样返回正文，外部工具（bpmn.io / Camunda / 建模器）可直接打开；
- ``svg`` / ``png`` —— 由前端查看器在浏览器侧生成并直接下载，服务端**不参与**；
  请求这两个格式走 GET 导出会得到 ``diagram_not_exportable``，提示改用查看器。

与白板 ``services/scene_export.py`` 的分层一致：路由薄、服务纯，格式解析集中在
一处。区别是白板有服务端渲染模块（``scene/export.py``），BPMN 没有。
"""

from __future__ import annotations

import re

FORMAT_XML = "xml"
FORMAT_SVG = "svg"
FORMAT_PNG = "png"

#: 规范格式名 → 别名（``bpmn`` / ``bpmn20`` 是生态里常见的叫法）.
#:
#: **只登记服务端真能产出的格式**。``svg`` / ``png`` 刻意不在此表：这两个名字
#: 同时是白板的导出格式（``scene_export``），若在这里也认，白板导出 svg 会被
#: 流程图的体裁分派抢走。它们是 :data:`CLIENT_SIDE_FORMATS`，只在错误提示里出现。
_ALIASES: dict[str, str] = {
    "xml": FORMAT_XML,
    "bpmn": FORMAT_XML,
    "bpmn20": FORMAT_XML,
}

#: 服务端能产出的格式（见模块文档：SVG / PNG 在浏览器侧）
SUPPORTED_DIAGRAM_FORMATS: tuple[str, ...] = (FORMAT_XML,)

CONTENT_TYPES: dict[str, str] = {
    FORMAT_XML: "application/xml",
    FORMAT_SVG: "image/svg+xml",
    FORMAT_PNG: "image/png",
}

EXTENSIONS: dict[str, str] = {
    FORMAT_XML: "bpmn",
    FORMAT_SVG: "svg",
    FORMAT_PNG: "png",
}

#: 浏览器侧生成、服务端不产出的格式（用于给出可执行的错误提示）
CLIENT_SIDE_FORMATS: tuple[str, ...] = (FORMAT_SVG, FORMAT_PNG)


def normalize_diagram_format(fmt: str | None) -> str | None:
    """请求格式名 → ``xml`` / ``svg`` / ``png``；不认识返回 None."""
    return _ALIASES.get((fmt or "").strip().lower())


def export_diagram(content: str, fmt: str) -> bytes:
    """按格式产出导出字节；格式不可服务端导出时抛 ``ValueError``（由路由转 400）."""
    if fmt == FORMAT_XML:
        return (content or "").encode("utf-8")
    raise ValueError(f"不支持的流程图导出格式: {fmt}")


def export_content_type(fmt: str) -> str:
    return CONTENT_TYPES[fmt]


def export_extension(fmt: str) -> str:
    return EXTENSIONS[fmt]


def export_filename(title: str, fmt: str) -> str:
    """``{标题}.{ext}``，剔除文件系统非法字符（与文本 / 白板导出同口径）."""
    safe = re.sub(r'[\/:*?"<>|]', "_", title).strip()
    if not safe or not safe.strip("_ "):
        safe = "diagram"
    return f"{safe}.{export_extension(fmt)}"


__all__: list[str] = [
    "CLIENT_SIDE_FORMATS",
    "CONTENT_TYPES",
    "EXTENSIONS",
    "FORMAT_PNG",
    "FORMAT_SVG",
    "FORMAT_XML",
    "SUPPORTED_DIAGRAM_FORMATS",
    "export_content_type",
    "export_diagram",
    "export_extension",
    "export_filename",
    "normalize_diagram_format",
]
