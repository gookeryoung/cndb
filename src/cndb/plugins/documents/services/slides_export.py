"""演示文稿导出格式的对外口径（ADR 0254 C6 / D8）.

分层照搬 ``scene_export.py``：路由层只碰两个入口——格式归一化
（``normalize_slide_format``）与导出执行（``export_slides``）；真正的渲染在
``services/slides/{pdf,pptx}.py``（纯函数，无 IO、无 DB）。

**为什么不混进 ``services/export``**：那是「Markdown 正文 → md/docx/pdf」的文本
管道（带图片 / 表格 / 模板解析），slides 与它零交集；混进去会让下次加格式的人
误以为两条语义可以互通（ADR 0254 D8）。

**导出契约与文本导出的差别**（D8）：``pptx`` / ``pdf`` / ``png`` 需要前端上传已求解的
``SlideLayoutTree``，因此走 ``POST``；``slides``（源 JSON）与 ``md``（降级大纲）只需
正文，走 ``GET`` 即可。路由层据此分派。
"""

from __future__ import annotations

import re
from contextvars import ContextVar
from typing import Any

#: 降级原因累积器（一次导出一个上下文；路由读后写 `X-Export-Degraded`）
_DEGRADED: ContextVar[list[str] | None] = ContextVar("slides_degraded", default=None)


def begin_export() -> None:
    """开始一次导出：清空降级原因（同一请求内可重复调用）."""
    _DEGRADED.set([])


def record_degraded(reason: str) -> None:
    """记一条降级原因（I6：降级必报，不静默丢内容）."""
    sink = _DEGRADED.get() or []
    if reason not in sink:
        sink.append(reason)
    _DEGRADED.set(sink)


def collect_degraded() -> list[str]:
    """本次导出累计的降级原因（去重、保持出现顺序）."""
    return list(_DEGRADED.get() or [])


FORMAT_PPTX = "pptx"
FORMAT_PDF = "pdf"
FORMAT_PNG = "png"
FORMAT_SLIDES = "slides"
FORMAT_MD = "md"

#: 需要 LayoutTree 的格式（前端求解 → 上传 → 机械翻译）
LAYOUT_FORMATS: tuple[str, ...] = (FORMAT_PPTX, FORMAT_PDF, FORMAT_PNG)

_ALIASES: dict[str, str] = {
    "pptx": FORMAT_PPTX,
    "powerpoint": FORMAT_PPTX,
    "pdf": FORMAT_PDF,
    "png": FORMAT_PNG,
    "zip": FORMAT_PNG,
    "slides": FORMAT_SLIDES,
    "json": FORMAT_SLIDES,
    "md": FORMAT_MD,
    "markdown": FORMAT_MD,
}

CONTENT_TYPES: dict[str, str] = {
    FORMAT_PPTX: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    FORMAT_PDF: "application/pdf",
    FORMAT_PNG: "application/zip",
    FORMAT_SLIDES: "application/json",
    FORMAT_MD: "text/markdown; charset=utf-8",
}

EXTENSIONS: dict[str, str] = {
    FORMAT_PPTX: "pptx",
    FORMAT_PDF: "pdf",
    FORMAT_PNG: "zip",
    FORMAT_SLIDES: "slides.json",
    FORMAT_MD: "md",
}

SUPPORTED_SLIDE_FORMATS: tuple[str, ...] = (
    FORMAT_PPTX,
    FORMAT_PDF,
    FORMAT_PNG,
    FORMAT_SLIDES,
    FORMAT_MD,
)


def normalize_slide_format(fmt: str | None) -> str | None:
    """请求格式名 → 规范格式；不是 slides 格式返回 None."""
    return _ALIASES.get((fmt or "").strip().lower())


def requires_layout(fmt: str) -> bool:
    """该格式是否需要前端上传 LayoutTree（D8）。"""
    return fmt in LAYOUT_FORMATS


def render_deck_markdown(deck: dict[str, Any], *, title: str = "") -> str:
    """deck → Markdown 大纲 + 讲稿（C6 的 ``md`` 降级出口）.

    「没有版式的纯文本」是唯一能表达的东西：每页一个二级标题（页序号 + 首个标题块），
    正文按 block 顺序列要点，讲稿单独一段。不写任何样式（那是主题的职责）。
    """
    lines: list[str] = []
    if title:
        lines.append(f"# {title}")
        lines.append("")
    for index, slide in enumerate(deck.get("slides") or [], start=1):
        heading = _slide_heading(slide) or f"第 {index} 页"
        lines.append(f"## {index}. {heading}")
        lines.append("")
        for block in slide.get("blocks") or []:
            if not isinstance(block, dict):
                continue
            block_type = block.get("type")
            if block_type == "bullets":
                for item in block.get("items") or []:
                    lines.append(f"- {item}")
            elif block_type == "quote":
                lines.append(f"> {block.get('quote', '')}")
            elif block_type == "code":
                lines.append("```")
                lines.append(str(block.get("code") or ""))
                lines.append("```")
            elif block_type == "kpi":
                lines.append(f"**{block.get('value', '')}** {block.get('label', '')}".strip())
            elif block_type == "image":
                lines.append(f"![{block.get('alt') or '图片'}]({block.get('assetKey', '')})")
            elif block_type in ("tableRef", "chartRef"):
                lines.append(f"（{block_type}：导出 PDF / PPTX 时冻结为静态快照）")
            else:
                text = str(block.get("text") or "").strip()
                if text:
                    lines.append(text)
        notes = str(slide.get("notes") or "").strip()
        if notes:
            lines.append("")
            lines.append(f"**讲稿**：{notes}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def _slide_heading(slide: dict[str, Any]) -> str:
    """页标题：取第一个 text / kpi block 的文本（不猜版式）。"""
    for block in slide.get("blocks") or []:
        if not isinstance(block, dict):
            continue
        if block.get("type") == "text":
            text = str(block.get("text") or "").strip()
            if text:
                return text.split("\n")[0][:80]
        if block.get("type") == "kpi":
            value = str(block.get("value") or "").strip()
            label = str(block.get("label") or "").strip()
            joined = f"{value} {label}".strip()
            if joined:
                return joined[:80]
    return ""


def export_filename(title: str, fmt: str) -> str:
    """``{标题}.{ext}``，剔除文件系统非法字符（与文本导出 ``_export_filename`` 同口径）."""
    safe = re.sub(r'[\\/:*?"<>|]', "_", title).strip()
    if not safe or not safe.strip("_ "):
        safe = "slides"
    return f"{safe}.{EXTENSIONS[fmt]}"


__all__ = [
    "CONTENT_TYPES",
    "EXTENSIONS",
    "FORMAT_MD",
    "FORMAT_PDF",
    "FORMAT_PNG",
    "FORMAT_PPTX",
    "FORMAT_SLIDES",
    "LAYOUT_FORMATS",
    "SUPPORTED_SLIDE_FORMATS",
    "begin_export",
    "collect_degraded",
    "export_filename",
    "normalize_slide_format",
    "record_degraded",
    "render_deck_markdown",
    "requires_layout",
]
