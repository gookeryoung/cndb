"""演示文稿 PDF 出口（ADR 0254 C6 / D5 / H119 / H122）.

**只做机械翻译**：几何已在 ``SlideLayoutTree`` 里定好（前端唯一求解），这里把
``elements`` 按坐标画到 16:9 页面上，不做任何排版决策。

零增量口径（H122 / H107）：
- 用**既有依赖** reportlab（进程内，不经 pdf-worker）；
- 中文字体复用 ``export/pdf_fonts.py`` 的候选发现链，不新装字族；
- 页面尺寸用 deck 的设计空间等比映射到 PDF 点（1 CSS px → 点值按页面宽算）。

主题颜色已在 LayoutTree 的 ``elements[].color`` 里解析成最终值，本模块不查主题。
"""

from __future__ import annotations

from typing import Any

from cndb.plugins.documents.services.slides.validate import DESIGN_H, DESIGN_W

#: PDF 页面尺寸（点）：取 A4 横向宽度量级，等比缩放设计空间
PAGE_WIDTH_PT = 960.0
PAGE_HEIGHT_PT = PAGE_WIDTH_PT * DESIGN_H / DESIGN_W

#: CSS px → PDF pt 的换算系数（只写一处）
PX_TO_PT = PAGE_WIDTH_PT / DESIGN_W

#: 无中文字体时的兜底（Helvetica 没有中文字形，只保证不崩）
_FALLBACK_FONT = "Helvetica"


def _escape(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _wrap_printable(text: str, font_size: float, max_width: float) -> list[str]:
    """按估算宽度折行（PDF 出口不做精细排版，只保证不溢出页面）.

    中文按 1 字宽、ASCII 按 0.55 字宽估算（与 ``charts/primitives.text_width`` 同口径）。
    """
    if not text:
        return []
    lines: list[str] = []
    current = ""
    width = 0.0
    for ch in text:
        w = font_size * (1.0 if ord(ch) > 0x2E7F else 0.55)
        if width + w > max_width and current:
            lines.append(current)
            current = ""
            width = 0.0
        current += ch
        width += w
    if current:
        lines.append(current)
    return lines


def _draw_text_block(
    canvas: Any,
    *,
    text: str,
    x: float,
    y: float,
    w: float,
    h: float,
    font_size: float,
    line_height: float,
    color: str,
    align: str,
    font_name: str,
) -> None:
    """在给定框内绘制多行文本（顶部对齐，超出框高即停止）."""
    from reportlab.lib.colors import HexColor

    lines = _wrap_printable(text, font_size, w)
    if not lines:
        return
    leading = font_size * line_height
    baseline = y + h - font_size
    for line in lines:
        if baseline < y - font_size:
            break
        canvas.setFont(font_name, font_size)
        canvas.setFillColor(HexColor(color if color.startswith("#") else "#17181A"))
        if align == "center":
            canvas.drawCentredString((x + w / 2) * PX_TO_PT, baseline * PX_TO_PT, line)
        elif align == "right":
            canvas.drawRightString((x + w) * PX_TO_PT, baseline * PX_TO_PT, line)
        else:
            canvas.drawString(x * PX_TO_PT, baseline * PX_TO_PT, line)
        baseline -= leading


def render_pdf(
    tree: dict[str, Any],
    *,
    title: str = "",
    chart_pngs: dict[str, bytes] | None = None,
) -> bytes:
    """``SlideLayoutTree`` → PDF 字节（每页一屏，16:9）.

    ``chart_pngs`` 是导出时按导出者权限冻结出的图表位图（``blockId → PNG``，C9 / H121）；
    缺失时对应块落占位说明，**不静默留白**。
    """
    chart_pngs = chart_pngs or {}
    import io

    from reportlab.pdfgen import canvas as pdf_canvas

    from cndb.plugins.documents.services.export.pdf_fonts import ensure_pdf_font

    pages = tree.get("slides") or []
    buffer = io.BytesIO()
    pdf = pdf_canvas.Canvas(buffer, pagesize=(PAGE_WIDTH_PT, PAGE_HEIGHT_PT))
    if title:
        pdf.setTitle(title)

    # 字体：只用既有候选链；未命中回落 Helvetica（不新装字族，H122）
    cjk_font = ensure_pdf_font() or _FALLBACK_FONT

    for index, page in enumerate(pages):
        if index:
            pdf.showPage()
        # 页面底色（master 的 surface 由前端给在 background 上）
        background = page.get("background")
        if isinstance(background, str) and background.startswith("#"):
            from reportlab.lib.colors import HexColor

            pdf.setFillColor(HexColor(background))
            pdf.rect(0, 0, PAGE_WIDTH_PT, PAGE_HEIGHT_PT, stroke=0, fill=1)

        for element in page.get("elements") or []:
            if not isinstance(element, dict):
                continue
            frame = element.get("frame") or {}
            x = float(frame.get("x", 0))
            y = float(frame.get("y", 0))
            w = float(frame.get("w", 0))
            h = float(frame.get("h", 0))
            kind = element.get("kind")
            font_size = float(element.get("fontSize") or 18)
            line_height = float(element.get("lineHeight") or 1.4)
            color = str(element.get("color") or "#17181A")
            align = str(element.get("align") or "left")
            payload = element.get("payload")

            if kind in {"text", "quote", "code", "kpi"}:
                text = _text_of(kind, payload)
                if kind == "code":
                    color = str(element.get("color") or "#33363B")
                _draw_text_block(
                    pdf,
                    text=text,
                    x=x,
                    y=y,
                    w=w,
                    h=h,
                    font_size=font_size,
                    line_height=line_height,
                    color=color,
                    align=align,
                    font_name=cjk_font,
                )
            elif kind == "bullets":
                items = _bullets_of(payload)
                line_y = y + h - font_size
                for item in items:
                    lines = _wrap_printable(f"• {item}", font_size, w)
                    for line in lines:
                        if line_y < y - font_size:
                            break
                        pdf.setFont(cjk_font, font_size)
                        from reportlab.lib.colors import HexColor

                        pdf.setFillColor(HexColor(color if color.startswith("#") else "#17181A"))
                        pdf.drawString(x * PX_TO_PT, line_y * PX_TO_PT, line)
                        line_y -= font_size * line_height
            elif kind == "image" and isinstance(payload, dict):
                _draw_placeholder(pdf, x, y, w, h, "[图片]", cjk_font)
            elif kind == "table" and isinstance(payload, dict):
                # C9 / H121：payload 已是冻结快照（表头 + 行 + error），这里只画
                if not _draw_table_snapshot(pdf, x, y, w, h, payload, cjk_font, color, font_size):
                    _draw_placeholder(pdf, x, y, w, h, str(payload.get("error") or "数据表"), cjk_font)
            elif kind == "chart" and isinstance(payload, dict):
                png = chart_pngs.get(str(element.get("blockId") or ""))
                if not _draw_chart_image(pdf, x, y, w, h, png):
                    _draw_placeholder(pdf, x, y, w, h, str(payload.get("error") or "图表"), cjk_font)
            else:
                _draw_placeholder(pdf, x, y, w, h, str(kind or "?"), cjk_font)

    pdf.save()
    return buffer.getvalue()


def _text_of(kind: str, payload: Any) -> str:
    if isinstance(payload, str):
        return payload
    if not isinstance(payload, dict):
        return ""
    if kind == "kpi":
        label = str(payload.get("label") or "")
        value = str(payload.get("value") or "")
        return f"{value} {label}".strip()
    if kind == "quote":
        return str(payload.get("quote") or "")
    if kind == "code":
        return str(payload.get("code") or "")
    return str(payload.get("text") or "")


def _bullets_of(payload: Any) -> list[str]:
    if isinstance(payload, dict):
        items = payload.get("items")
        if isinstance(items, list):
            return [str(item) for item in items]
    if isinstance(payload, list):
        return [str(item) for item in payload]
    return []


def _draw_table_snapshot(
    pdf: Any,
    x: float,
    y: float,
    w: float,
    h: float,
    payload: dict[str, Any],
    font: str,
    color: str,
    font_size: float,
) -> bool:
    """把冻结的表格快照画成真实网格；无数据返回 ``False``（由调用方落占位）."""
    from reportlab.lib.colors import HexColor

    header = payload.get("header") or []
    rows = payload.get("rows") or []
    if not header or not rows:
        return False
    from cndb.plugins.documents.services.slides.validate import DESIGN_W

    del DESIGN_W
    cols = max(1, min(len(header), len(rows[0]) if rows[0] else len(header)))
    line_h = max(12.0, font_size * 1.4)
    table_h = min(h, line_h * (len(rows) + 1))
    if table_h <= 0:
        return False
    col_w = w / cols
    pdf.setFont(font, max(8.0, font_size * 0.7))
    pdf.setStrokeColor(HexColor("#D8D2C1"))
    pdf.setLineWidth(0.6)

    # 表头底色
    header_top = y + h
    pdf.setFillColor(HexColor("#F2EFE6"))
    pdf.rect(x * PX_TO_PT, (header_top - line_h) * PX_TO_PT, w * PX_TO_PT, line_h * PX_TO_PT, stroke=0, fill=1)
    pdf.setFillColor(HexColor(color if color.startswith("#") else "#17181A"))
    for col_index in range(cols):
        cell = str(header[col_index] if col_index < len(header) else "")
        pdf.drawString(
            (x + col_index * col_w + 4) * PX_TO_PT,
            (header_top - line_h + line_h * 0.3) * PX_TO_PT,
            _escape(_clip(cell, col_w, max(8.0, font_size * 0.7))),
        )

    row_y = header_top - line_h * (len(rows) + 0)
    for row in rows:
        row_y -= line_h
        if row_y < y:
            break
        pdf.setStrokeColor(HexColor("#E5E0D5"))
        pdf.line(x * PX_TO_PT, row_y * PX_TO_PT, (x + w) * PX_TO_PT, row_y * PX_TO_PT)
        pdf.setFillColor(HexColor("#33363B"))
        for col_index in range(cols):
            cell = str(row[col_index] if col_index < len(row) else "")
            pdf.drawString(
                (x + col_index * col_w + 4) * PX_TO_PT,
                (row_y + line_h * 0.3) * PX_TO_PT,
                _escape(_clip(cell, col_w, max(8.0, font_size * 0.7))),
            )
    if payload.get("truncated"):
        pdf.setFillColor(HexColor("#6E7276"))
        pdf.drawString(x * PX_TO_PT, (y - 10) * PX_TO_PT, _escape("（已截断）"))
    return True


def _clip(text: str, max_width_px: float, font_size: float) -> str:
    """按估算宽度截断文本（表格单元格不换行）."""
    if not text:
        return ""
    budget = max_width_px - 8
    out = ""
    width = 0.0
    for ch in text:
        w = font_size * (1.0 if ord(ch) > 0x2E7F else 0.55)
        if width + w > budget:
            return out + "…"
        out += ch
        width += w
    return out


def _draw_chart_image(pdf: Any, x: float, y: float, w: float, h: float, png: bytes | None) -> bool:
    """把冻结的图表 PNG 等比贴进框内；无图返回 ``False``."""
    if not png:
        return False
    import io as _io

    from reportlab.lib.utils import ImageReader

    try:
        reader = ImageReader(_io.BytesIO(png))
        width, height = reader.getSize()
    except Exception:
        return False
    if not width or not height:
        return False
    scale = min(w / width, h / height)
    draw_w, draw_h = width * scale, height * scale
    # 居中放置
    offset_x = x + (w - draw_w) / 2
    offset_y = y + (h - draw_h) / 2
    try:
        pdf.drawImage(
            reader,
            offset_x * PX_TO_PT,
            offset_y * PX_TO_PT,
            width=draw_w * PX_TO_PT,
            height=draw_h * PX_TO_PT,
            mask="auto",
        )
    except Exception:
        return False
    return True


def _draw_placeholder(pdf: Any, x: float, y: float, w: float, h: float, label: str, font: str) -> None:
    """未支持的 / 无内容的元素画一个虚线框 + 标签（不静默丢内容，I6 口径）."""
    from reportlab.lib.colors import HexColor

    pdf.setStrokeColor(HexColor("#C9C3B4"))
    pdf.setLineWidth(0.8)
    pdf.setDash(3, 3)
    pdf.rect(x * PX_TO_PT, y * PX_TO_PT, w * PX_TO_PT, h * PX_TO_PT, stroke=1, fill=0)
    pdf.setDash()
    pdf.setFillColor(HexColor("#6E7276"))
    pdf.setFont(font, 12)
    pdf.drawCentredString((x + w / 2) * PX_TO_PT, (y + h / 2) * PX_TO_PT, _escape(label))


__all__ = ["PAGE_HEIGHT_PT", "PAGE_WIDTH_PT", "PX_TO_PT", "render_pdf"]
