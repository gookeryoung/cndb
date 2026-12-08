"""思维导图布局 → 图元 → PNG（ADR 0256 P0 / I5 零增量）.

**不建第二条出图通道**：本模块把 :class:`LayoutResult` 翻译成既有的
``charts.primitives.ChartDocument`` / ``Prim`` 图元，再交给
``charts.raster.to_png`` 光栅化。于是字体链（``pdf_fonts._cjk_font_candidates``）、
颜色解析、虚线、圆角都复用同一套，**零新增依赖、零新容器**（I5 / D6）。

坐标口径：布局坐标即图元坐标（1 单位 = 1px），``to_png`` 的 ``scale`` 负责倍率。
四周留 ``MARGIN`` 空白，避免节点贴边被裁。
"""

from __future__ import annotations

from cndb.plugins.documents.services.charts.primitives import ChartDocument, Prim
from cndb.plugins.documents.services.charts.raster import DEFAULT_SCALE, to_png
from cndb.plugins.documents.services.mindmap.layout import LayoutResult

#: 四周留白（px）：与正文插图的内边距观感对齐
MARGIN = 12
#: 节点圆角半径
NODE_RADIUS = 6
#: 节点描边宽度 / 连线宽度
STROKE_W = 1.2
EDGE_W = 1.2
#: 层级文本字号：根 14 / 一级 13 / 更深 12（与预览观感对齐）
FONT_SIZES = (14, 13, 12)
#: 线条与文字颜色（打印口径：浅底深字，两主题一致）
INK = "#17181A"
MUTED = "#6E7276"
NODE_FILL = "#FFFFFF"
NODE_STROKE = "#B9B1A0"
ROOT_FILL = "#FBFAF5"
#: 单行文本行高（px）：与 ``spec.NODE_LINE_H`` 同源
LINE_H = 18


def _font_size(depth: int) -> int:
    return FONT_SIZES[min(depth, len(FONT_SIZES) - 1)]


def _line_baseline(node_y: float, node_h: float, line_count: int, line_index: int) -> float:
    """第 ``line_index`` 行的文本基线 y（``Prim.text`` 的 ``ty`` 与光栅端语义一致）."""

    total = line_count * LINE_H
    start = node_y + (node_h - total) / 2
    return start + LINE_H * (line_index + 0.5) + LINE_H * 0.35


def layout_to_document(result: LayoutResult, *, title: str = "") -> ChartDocument:
    """``LayoutResult`` → ``ChartDocument``（纯翻译，不做几何计算）."""

    if not result.nodes:
        # 空布局：只给一个可渲染的空白画布（降级时调用方应改用代码块，见 I6）
        return ChartDocument(width=MARGIN * 2 + 1, height=MARGIN * 2 + 1, label=title, elements=[])

    width = result.width + MARGIN * 2
    height = result.height + MARGIN * 2
    elements: list[Prim] = []

    # 连线先画（在节点之下）
    for edge in result.edges:
        if len(edge.path) < 2:
            continue
        for index in range(len(edge.path) - 1):
            x1, y1 = edge.path[index]
            x2, y2 = edge.path[index + 1]
            elements.append(
                Prim(
                    kind="line",
                    x1=x1 + MARGIN,
                    y1=y1 + MARGIN,
                    x2=x2 + MARGIN,
                    y2=y2 + MARGIN,
                    stroke=MUTED,
                    stroke_width=EDGE_W,
                )
            )

    for node in result.nodes:
        x = node.x + MARGIN
        y = node.y + MARGIN
        is_root = node.depth == 0
        elements.append(
            Prim(
                kind="rect",
                x=x,
                y=y,
                w=node.w,
                h=node.h,
                rx=NODE_RADIUS,
                fill=ROOT_FILL if is_root else NODE_FILL,
                stroke=NODE_STROKE,
                stroke_width=STROKE_W * (1.6 if is_root else 1.0),
            )
        )
        # 括号图：左侧一条竖线 + 上折角（只到第 2 层，ADR 0256 §4 边界 5）
        if node.brace:
            elements.append(
                Prim(
                    kind="line",
                    x1=x - 6,
                    y1=y,
                    x2=x - 6,
                    y2=y + node.h,
                    stroke=NODE_STROKE,
                    stroke_width=STROKE_W,
                )
            )
            elements.append(
                Prim(
                    kind="line",
                    x1=x - 6,
                    y1=y,
                    x2=x,
                    y2=y,
                    stroke=NODE_STROKE,
                    stroke_width=STROKE_W,
                )
            )
        size = _font_size(node.depth)
        for line_index, line in enumerate(node.lines):
            if not line:
                continue
            elements.append(
                Prim(
                    kind="text",
                    tx=x + node.w / 2,
                    ty=_line_baseline(y, node.h, len(node.lines), line_index),
                    content=line,
                    size=size,
                    fill=INK if is_root else MUTED,
                    weight=600 if is_root else 400,
                    anchor="middle",
                )
            )

    return ChartDocument(width=width, height=height, label=title, elements=elements)


def render_png(result: LayoutResult, *, title: str = "", scale: int = DEFAULT_SCALE) -> bytes:
    """``LayoutResult`` → PNG 字节（DOCX ``add_picture`` / PDF ``drawImage`` 共用）."""

    return to_png(layout_to_document(result, title=title), scale=scale)


__all__ = ["layout_to_document", "render_png"]
