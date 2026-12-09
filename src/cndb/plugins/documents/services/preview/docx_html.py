"""docx 模型 → 简化预览 HTML（ADR 0249 P2）.

定位
----
这是 **简化预览与降级路径**：不做页眉页脚 / 分页 / 浮动布局（那要排版引擎，
归 ``docx_pdf``）。但它必须满足两条硬约束：

- **H109 / I3 不静默丢内容**：模型里有的文本必须出现在 HTML 里；
- **H110 / I4 样式值白名单**：内联 ``style`` 的值只能是**枚举**或**数值 + 固定单位**，
  绝不把 OOXML 原始字符串拼进样式属性（``html.escape`` 不转义 ``;`` 与 ``:``，
  属性内可拼新声明）。

本模块**不解析 XML**（H108 / I2）：只消费 :mod:`docx_model` 的模型对象。
"""

from __future__ import annotations

import html
import re
from typing import Final

from .docx_model import DocxDocument, Image, ListInfo, Paragraph, Run, Table, TableCell

#: 高亮色名 → 十六进制（Word 内置 16 色）；未知值不输出背景色
HIGHLIGHT_COLORS: Final[dict[str, str]] = {
    "yellow": "#ffff00",
    "green": "#00ff00",
    "cyan": "#00ffff",
    "magenta": "#ff00ff",
    "blue": "#0000ff",
    "red": "#ff0000",
    "darkBlue": "#000080",
    "darkCyan": "#008080",
    "darkGreen": "#008000",
    "darkMagenta": "#800080",
    "darkRed": "#800000",
    "darkYellow": "#808000",
    "darkGray": "#808080",
    "lightGray": "#c0c0c0",
    "black": "#000000",
    "white": "#ffffff",
}

#: 样式值白名单（H110）：只接受这些形状的片段
_SAFE_STYLE_VALUE = re.compile(
    r"^(?:"
    r"left|center|right|justify|"  # 对齐枚举
    r"-?\d+(?:\.\d+)?(?:pt|px|em|%)|"  # 数值 + 固定单位
    r"#[0-9a-f]{6}|"  # 颜色
    r"underline|line-through|none|"  # 文本装饰枚举
    r"bold|normal|"
    r"[A-Za-z0-9 \-]{1,40}"  # 字族名（已由 DOCX_FONT_ALIASES 归一）
    r")$"
)
_SAFE_STYLE_PROP = re.compile(
    r"^(?:text-align|margin-top|margin-bottom|margin-left|margin-right|text-indent|line-height|"
    r"font-size|font-family|color|background-color|text-decoration|font-weight|width|height)$"
)

#: 图片尺寸上限（pt）：防止单张图把预览撑爆
_MAX_IMAGE_PT = 2000.0


def _style(pairs: list[tuple[str, str]]) -> str:
    """按白名单拼内联样式（任一值不合法则丢弃该条，不整条放弃）."""
    safe: list[str] = []
    for prop, value in pairs:
        if not _SAFE_STYLE_PROP.match(prop):
            continue
        if not value or not _SAFE_STYLE_VALUE.match(value):
            continue
        safe.append(f"{prop}:{value}")
    return f' style="{";".join(safe)}"' if safe else ""


def _pt(value: float | None) -> str | None:
    if value is None:
        return None
    rounded = round(value, 2)
    if rounded == 0:
        return "0"
    return f"{rounded}pt"


def _run_html(run: Run) -> str:
    """一段文本 → 行内 HTML（加粗 / 斜体 / 下划线 / 删除线 / 上下标 / 颜色 / 字号 / 字体）."""
    if run.image is not None:
        return _image_html(run.image)
    text = (run.text or "").replace("\t", "    ")
    if not text:
        return ""
    escaped = html.escape(text).replace("\n", "<br>")

    if run.footnote is not None:
        escaped = f"<sup>{escaped}</sup>"
    else:
        if run.superscript:
            escaped = f"<sup>{escaped}</sup>"
        if run.subscript:
            escaped = f"<sub>{escaped}</sub>"
    if run.strike or run.deleted:
        escaped = f"<del>{escaped}</del>"
    if run.underline:
        escaped = f"<u>{escaped}</u>"
    if run.italic:
        escaped = f"<em>{escaped}</em>"
    if run.bold:
        escaped = f"<strong>{escaped}</strong>"
    if run.highlight:
        color = HIGHLIGHT_COLORS.get(run.highlight)
        if color:
            escaped = f'<mark style="background-color:{color}">{escaped}</mark>'

    pairs: list[tuple[str, str]] = []
    if run.size_pt:
        size = _pt(run.size_pt)
        if size:
            pairs.append(("font-size", size))
    if run.font_name:
        pairs.append(("font-family", run.font_name))
    if run.color:
        pairs.append(("color", run.color))
    if pairs:
        escaped = f"<span{_style(pairs)}>{escaped}</span>"
    return escaped


def _image_html(image: Image) -> str:
    import base64

    width = image.width_pt
    height = image.height_pt
    pairs: list[tuple[str, str]] = []
    if width:
        pairs.append(("width", _pt(min(width, _MAX_IMAGE_PT)) or ""))
    if height:
        pairs.append(("height", _pt(min(height, _MAX_IMAGE_PT)) or ""))
    encoded = base64.b64encode(image.blob).decode("ascii")
    return f'<img src="data:{image.mime};base64,{encoded}" alt=""{_style(pairs)}>'


def _paragraph_style(paragraph: Paragraph) -> str:
    pairs: list[tuple[str, str]] = []
    if paragraph.align:
        pairs.append(("text-align", paragraph.align))
    if paragraph.indent_first_pt:
        pairs.append(("text-indent", _pt(paragraph.indent_first_pt) or ""))
    # 段前 / 段后 / 左右缩进各用独立属性：`margin` 简写会让白名单正则难以校验
    if paragraph.space_before_pt:
        pairs.append(("margin-top", _pt(paragraph.space_before_pt) or ""))
    if paragraph.space_after_pt:
        pairs.append(("margin-bottom", _pt(paragraph.space_after_pt) or ""))
    if paragraph.indent_left_pt:
        pairs.append(("margin-left", _pt(paragraph.indent_left_pt) or ""))
    if paragraph.indent_right_pt:
        pairs.append(("margin-right", _pt(paragraph.indent_right_pt) or ""))
    if paragraph.line_spacing:
        # 用百分比而不是无单位倍数：H110 白名单只收「数值 + 固定单位」，
        # 旧的 `1.5` 会被 `_SAFE_STYLE_VALUE` 丢掉 —— 行距在简化预览里因此从未生效
        # （PDF 侧是生效的，两边观感不一致）。`150%` 与 `1.5` 在 CSS 里等价。
        pairs.append(("line-height", f"{round(paragraph.line_spacing * 100)}%"))
    return _style(pairs)


def _paragraph_inner(paragraph: Paragraph) -> str:
    return "".join(_run_html(run) for run in paragraph.runs)


def _list_open_tag(info: ListInfo) -> str:
    return "ol" if info.ordered else "ul"


def _table_html(table: Table) -> str:
    """表格 → ``<table>``：合并格输出 ``colspan`` / ``rowspan``，续行格不输出（D6）."""
    if not table.rows:
        return ""
    from .docx_model import Paragraph as _P

    def cell_tag(cell: TableCell) -> str:
        attrs = ""
        if cell.colspan > 1:
            attrs += f' colspan="{int(cell.colspan)}"'
        if cell.rowspan > 1:
            attrs += f' rowspan="{int(cell.rowspan)}"'
        return "td" + attrs

    out: list[str] = ['<table class="docx"><tbody>']
    for index, row in enumerate(table.rows):
        cells: list[str] = []
        for cell in row.cells:
            if cell.merged_continuation:
                # 续行格由起始格的 rowspan 覆盖，不重复输出
                continue
            tag = "th" if index == 0 else cell_tag(cell)
            if index == 0 and (cell.colspan > 1 or cell.rowspan > 1):
                tag = "th" + cell_tag(cell)[2:]
            inner = "".join(
                _paragraph_inner(child) if isinstance(child, _P) else _table_html(child)
                for child in cell.children
                if isinstance(child, (_P, Table))
            )
            cells.append(f"<{tag}>{inner}</{tag}>")
        out.append(f"<tr>{''.join(cells)}</tr>")
    out.append("</tbody></table>")
    return "".join(out)


def render_body(doc: DocxDocument) -> str:
    """模型 → body 内标记（不含 ``<html>`` 骨架，由调用方套）."""
    parts: list[str] = []
    # 列表栈：按 (kind, level) 维护，层级变化时开关对应的 ul / ol
    list_stack: list[tuple[str, int]] = []

    def close_lists(until: int = -1) -> None:
        while len(list_stack) > max(until + 1, 0):
            kind, _level = list_stack.pop()
            parts.append(f"</{kind}>")

    for block in doc.blocks:
        if isinstance(block, Image):
            parts.append(_image_html(block))
            continue
        if isinstance(block, Table):
            close_lists()
            markup = _table_html(block)
            if markup:
                parts.append(markup)
            continue
        if not isinstance(block, Paragraph):
            continue

        inner = _paragraph_inner(block)
        if block.page_break_before or any(run.page_break for run in block.runs):
            # 简化预览不做真实分页，但保留「这里换页」的可见分隔（I3 不丢结构信息）
            close_lists()
            parts.append('<div class="cn-docx-pagebreak"></div>')

        info = block.list_info
        if info is not None and inner.strip():
            # 层级：只保留比当前 level 更浅的栈项
            while list_stack and list_stack[-1][1] > info.level:
                kind, _level = list_stack.pop()
                parts.append(f"</{kind}>")
            kind = _list_open_tag(info)
            if not list_stack or list_stack[-1][1] < info.level or list_stack[-1][0] != kind:
                parts.append(f"<{kind}>")
                list_stack.append((kind, info.level))
            parts.append(f"<li{_paragraph_style(block)}>{inner}</li>")
            continue

        close_lists()
        if block.heading_level:
            level = min(max(block.heading_level, 1), 6)
            parts.append(f"<h{level}{_paragraph_style(block)}>{inner}</h{level}>")
        elif not block.text.strip() and not block.images:
            # 空段落：Word 常用来撑间距，保留节点（H109：不丢间距语义）
            parts.append('<p class="cn-docx-blank">&nbsp;</p>')
        else:
            parts.append(f"<p{_paragraph_style(block)}>{inner}</p>")
    close_lists()
    return "".join(parts)


__all__ = ["HIGHLIGHT_COLORS", "render_body"]
