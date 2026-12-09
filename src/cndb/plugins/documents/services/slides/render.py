"""演示文稿布局 → 图元 → PNG（ADR 0254 C6 / P3 / I5）.

**无头导出**：没有浏览器的环境（CI / CLI / 服务端批量）也能把 deck 出成逐页 PNG。
不建第二条绘制通道——把 `SlideLayoutTree` 翻译成既有的 ``charts`` 图元
（``ChartDocument`` / ``Prim``），再交给 ``charts.raster.to_png`` 光栅化：
字体链、颜色解析、圆角都复用同一套（与 ADR 0256 思维导图出图同一做法）。

与浏览器快照（``/export/pages``）的分工：
- 浏览器：所见即所得（真实 DOM 渲染），保真度更高，默认路径；
- 服务端（本模块）：无需浏览器，用于无头场景；文本换行按同一估算口径，
  图表贴冻结位图（C9）。

坐标口径：布局坐标即图元坐标（1 单位 = 1px），``to_png`` 的 ``scale`` 负责倍率。
"""

from __future__ import annotations

import io
import zipfile
from typing import Any

from cndb.plugins.documents.services.charts.primitives import ChartDocument, Prim
from cndb.plugins.documents.services.charts.raster import DEFAULT_SCALE, to_png

#: 输出倍率（1440 宽 → 2 倍即 2560，与浏览器快照的 `PAGE_RENDER_WIDTH` 同量级）
PNG_SCALE = DEFAULT_SCALE
#: 文本行高相对字号的兜底倍率（元素自带 lineHeight 时以它为准）
DEFAULT_LINE_HEIGHT = 1.35
#: 列表符号半径与左边距
BULLET_RADIUS = 4
BULLET_INDENT = 20
#: 单页图片预算（超过则该页降级为占位说明，避免 OOM）
MAX_PAGE_BYTES = 12 * 1024 * 1024


def _text_width(text: str, font_size: float) -> float:
    """估算文本宽度（CJK 一字宽 / ASCII 0.55，与 PDF 出口同口径）."""
    total = 0.0
    for ch in text:
        total += font_size * (1.0 if ord(ch) > 0x2E7F else 0.55)
    return total


def _wrap(text: str, font_size: float, max_width: float) -> list[str]:
    """按估算宽度折行（与 PDF 出口同一算法，保证两侧断行位置一致）."""
    if not text:
        return []
    lines: list[str] = []
    current = ""
    width = 0.0
    for ch in text:
        char_width = font_size * (1.0 if ord(ch) > 0x2E7F else 0.55)
        if width + char_width > max_width and current:
            lines.append(current)
            current = ""
            width = 0.0
        current += ch
        width += char_width
    if current:
        lines.append(current)
    return lines


def _clip(text: str, max_width: float, font_size: float) -> str:
    """单行截断（表格单元格不换行）."""
    if not text:
        return ""
    out = ""
    width = 0.0
    for ch in text:
        char_width = font_size * (1.0 if ord(ch) > 0x2E7F else 0.55)
        if width + char_width > max_width:
            return f"{out}…"
        out += ch
        width += char_width
    return out


def _text_prim(
    text: str,
    x: float,
    y: float,
    font_size: float,
    color: str,
    *,
    anchor: str = "start",
) -> Prim:
    """一行文本图元（``ty`` 是基线，与光栅端语义一致）."""
    return Prim(
        kind="text",
        tx=x,
        ty=y + font_size,
        content=text,
        size=font_size,
        fill=color,
        anchor=anchor,
    )


def _payload(element: dict[str, Any]) -> dict[str, Any]:
    payload = element.get("payload")
    return payload if isinstance(payload, dict) else {}


def _draw_table(
    element: dict[str, Any],
    frame: dict[str, float],
    elements: list[Prim],
    theme_colors: dict[str, Any],
) -> bool:
    """冻结的表格快照 → 网格 + 单元格文本；无数据返回 False（调用方落占位）."""
    payload = _payload(element)
    header = payload.get("header") or []
    rows = payload.get("rows") or []
    if not header or not rows:
        return False
    cols = max(1, len(header))
    font_size = max(8.0, float(element.get("fontSize") or 18) * 0.6)
    line_h = max(14.0, font_size * 1.6)
    total_rows = len(rows) + 1
    visible_rows = total_rows
    # 行高超出框：按能放下的行数截断（不画出框外）
    if line_h * total_rows > frame["h"]:
        visible_rows = max(1, int(frame["h"] // line_h))
    col_w = frame["w"] / cols
    top = frame["y"]

    for row_index in range(visible_rows):
        row_y = top + row_index * line_h
        is_header = row_index == 0
        if is_header:
            elements.append(
                Prim(
                    kind="rect",
                    x=frame["x"],
                    y=row_y,
                    w=frame["w"],
                    h=line_h,
                    fill=str(theme_colors.get("surfaceAlt") or "#F2EFE6"),
                    stroke=str(theme_colors.get("border") or "#D8D2C1"),
                    stroke_width=0.6,
                )
            )
        else:
            elements.append(
                Prim(
                    kind="line",
                    x1=frame["x"],
                    y1=row_y,
                    x2=frame["x"] + frame["w"],
                    y2=row_y,
                    stroke=str(theme_colors.get("border") or "#D8D2C1"),
                    stroke_width=0.6,
                )
            )
        cells: list[Any] = header if is_header else (rows[row_index - 1] if row_index - 1 < len(rows) else [])
        for col_index in range(cols):
            cell = str(cells[col_index]) if col_index < len(cells) else ""
            elements.append(
                _text_prim(
                    _clip(cell, col_w - 8, font_size),
                    frame["x"] + col_index * col_w + 4,
                    row_y + (line_h - font_size) / 2,
                    font_size,
                    str(theme_colors.get("text") or "#17181A"),
                )
            )
    return True


def page_to_document(
    page: dict[str, Any],
    tree: dict[str, Any],
) -> ChartDocument:
    """一页 LayoutTree → ``ChartDocument``（纯翻译，不做排版决策）."""
    size = tree.get("size") or {}
    width = float(size.get("w") or 1280)
    height = float(size.get("h") or 720)
    theme_colors = (tree.get("theme") or {}).get("colors") or {}
    background = str(page.get("background") or theme_colors.get("surface") or "#FFFFFF")

    elements: list[Prim] = [
        # 整页底色（raster 会把最大矩形当作纸色）
        Prim(kind="rect", x=0, y=0, w=width, h=height, fill=background),
    ]

    for element in page.get("elements") or []:
        if not isinstance(element, dict):
            continue
        frame = element.get("frame") or {}
        x = float(frame.get("x") or 0)
        y = float(frame.get("y") or 0)
        w = float(frame.get("w") or 0)
        h = float(frame.get("h") or 0)
        kind = str(element.get("kind") or "")
        font_size = float(element.get("fontSize") or 18)
        line_height = float(element.get("lineHeight") or DEFAULT_LINE_HEIGHT)
        color = str(element.get("color") or theme_colors.get("text") or "#17181A")
        align = str(element.get("align") or "left")
        anchor = {"center": "middle", "right": "end"}.get(align, "start")
        box = {"x": x, "y": y, "w": w, "h": h}

        if kind in ("text", "code", "quote"):
            text = (
                _payload(element).get("quote")
                if kind == "quote"
                else _payload(element).get("code")
                if kind == "code"
                else _payload(element).get("text")
            )
            lines = _wrap(str(text or ""), font_size, w)
            line_y = y
            for line in lines:
                if line_y + font_size > y + h:
                    break
                elements.append(
                    _text_prim(
                        line,
                        x + (w / 2 if anchor == "middle" else w if anchor == "end" else 0),
                        line_y,
                        font_size,
                        color,
                        anchor=anchor,
                    )
                )
                line_y += font_size * line_height
        elif kind == "kpi":
            payload = _payload(element)
            elements.append(_text_prim(str(payload.get("value") or ""), x, y, font_size, color))
            elements.append(
                _text_prim(
                    str(payload.get("label") or ""),
                    x,
                    y + font_size * 1.4,
                    max(10.0, font_size * 0.45),
                    str(theme_colors.get("muted") or "#6E7276"),
                )
            )
        elif kind == "bullets":
            items = _payload(element).get("items") or []
            line_y = y
            for item in items:
                for index, line in enumerate(_wrap(str(item), font_size, w - BULLET_INDENT)):
                    if line_y + font_size > y + h:
                        break
                    if index == 0:
                        elements.append(
                            Prim(
                                kind="circle",
                                cx=x + BULLET_RADIUS,
                                cy=line_y + font_size * 0.55,
                                r=BULLET_RADIUS,
                                fill=str(theme_colors.get("brand") or "#2F6FEB"),
                            )
                        )
                    elements.append(_text_prim(line, x + BULLET_INDENT, line_y, font_size, color))
                    line_y += font_size * line_height
        elif kind == "table":
            if not _draw_table(element, box, elements, theme_colors):
                _placeholder(box, elements, theme_colors, str(_payload(element).get("error") or "数据表"))
        elif kind == "chart":
            # 图片由调用方在光栅后贴入（ChartDocument 只有矢量图元）；
            # 这里先画一个浅底框，贴图时覆盖
            elements.append(
                Prim(
                    kind="rect",
                    x=x,
                    y=y,
                    w=w,
                    h=h,
                    fill=str(theme_colors.get("surfaceAlt") or "#F4F5F7"),
                    stroke=str(theme_colors.get("border") or "#DDE1E7"),
                    stroke_width=0.8,
                )
            )
        elif kind == "image":
            _placeholder(box, elements, theme_colors, "图片")
        else:
            _placeholder(box, elements, theme_colors, kind or "内容")

    return ChartDocument(width=width, height=height, label=str(page.get("id") or ""), elements=elements)


def _placeholder(
    box: dict[str, float],
    elements: list[Prim],
    theme_colors: dict[str, Any],
    label: str,
) -> None:
    """占位框 + 居中文案（不静默丢内容，与 PDF / PPTX 出口同口径）."""
    border = str(theme_colors.get("border") or "#D8D2C1")
    elements.append(
        Prim(
            kind="rect",
            x=box["x"],
            y=box["y"],
            w=box["w"],
            h=box["h"],
            fill="",
            stroke=border,
            stroke_width=0.8,
            dash="6 6",
        )
    )
    elements.append(
        Prim(
            kind="text",
            tx=box["x"] + box["w"] / 2,
            ty=box["y"] + box["h"] / 2 + 6,
            content=label,
            size=14,
            fill=str(theme_colors.get("muted") or "#6E7276"),
            anchor="middle",
        )
    )


def render_page_png(
    page: dict[str, Any],
    tree: dict[str, Any],
    *,
    chart_png: bytes | None = None,
    scale: int = PNG_SCALE,
) -> bytes:
    """一页 → PNG 字节；``chart_png`` 为该页图表的冻结位图（有则贴到对应框）."""
    document = page_to_document(page, tree)
    data = to_png(document, scale=scale)
    if not chart_png or len(data) > MAX_PAGE_BYTES:
        return data

    # 把冻结的图表位图贴到其元素框上（等比 + 居中），复用刚才的整页位图
    try:
        from PIL import Image

        with Image.open(io.BytesIO(data)) as canvas:
            canvas = canvas.convert("RGB")
            with Image.open(io.BytesIO(chart_png)) as chart:
                chart = chart.convert("RGB")
                for element in page.get("elements") or []:
                    if not isinstance(element, dict) or element.get("kind") != "chart":
                        continue
                    frame = element.get("frame") or {}
                    box = (
                        round(float(frame.get("x") or 0) * scale),
                        round(float(frame.get("y") or 0) * scale),
                        round(float(frame.get("w") or 0) * scale),
                        round(float(frame.get("h") or 0) * scale),
                    )
                    if box[2] <= 0 or box[3] <= 0:
                        continue
                    fitted = chart.copy()
                    fitted.thumbnail((box[2], box[3]))
                    offset_x = box[0] + (box[2] - fitted.width) // 2
                    offset_y = box[1] + (box[3] - fitted.height) // 2
                    canvas.paste(fitted, (offset_x, offset_y))
            buffer = io.BytesIO()
            canvas.save(buffer, format="PNG")
            return buffer.getvalue()
    except Exception:
        # 贴图失败退回未贴图的整页（宁可少一张图表，不要整页失败）
        return data


def render_png_zip(
    tree: dict[str, Any],
    *,
    chart_pngs: dict[str, bytes] | None = None,
    scale: int = PNG_SCALE,
) -> bytes:
    """整份 LayoutTree → 逐页 PNG 打包 zip（``slides-01.png`` …）."""
    chart_pngs = chart_pngs or {}
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
        for index, page in enumerate(tree.get("slides") or []):
            if not isinstance(page, dict):
                continue
            png: bytes | None = None
            for element in page.get("elements") or []:
                if isinstance(element, dict) and element.get("kind") == "chart":
                    png = chart_pngs.get(str(element.get("blockId") or ""))
                    if png:
                        break
            data = render_page_png(page, tree, chart_png=png, scale=scale)
            archive.writestr(f"slides-{index + 1:02d}.png", data)
    return buffer.getvalue()


__all__ = [
    "MAX_PAGE_BYTES",
    "PNG_SCALE",
    "page_to_document",
    "render_page_png",
    "render_png_zip",
]
