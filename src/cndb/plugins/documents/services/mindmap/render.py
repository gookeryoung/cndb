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
from cndb.plugins.documents.services.mindmap.edge_shape import (
    EdgeShapeContext,
    clamp_line_width,
    resolve_line_shape,
    shape_edges,
)
from cndb.plugins.documents.services.mindmap.layout import LayoutResult
from cndb.plugins.documents.services.mindmap.theme import (
    MindmapPaint,
    branch_index_of,
    export_paint,
    mindmap_paint,
    paint_level,
)

#: 四周留白（px）：与正文插图的内边距观感对齐
MARGIN = 12
#: 节点描边宽度（连线宽度改由主题 `lineWidth` 单源，ADR 0259 D7）
STROKE_W = 1.2
#: 层级文本字号：根 14 / 一级 13 / 更深 12（与预览观感对齐）
FONT_SIZES = (14, 13, 12)
#: 单行文本行高（px）：与 ``spec.NODE_LINE_H`` 同源
LINE_H = 18


def _font_size(depth: int) -> int:
    return FONT_SIZES[min(depth, len(FONT_SIZES) - 1)]


def _line_baseline(node_y: float, node_h: float, line_count: int, line_index: int) -> float:
    """第 ``line_index`` 行的文本基线 y（``Prim.text`` 的 ``ty`` 与光栅端语义一致）."""

    total = line_count * LINE_H
    start = node_y + (node_h - total) / 2
    return start + LINE_H * (line_index + 0.5) + LINE_H * 0.35


def layout_to_document(
    result: LayoutResult,
    *,
    title: str = "",
    paint: MindmapPaint | None = None,
    kind: str = "orgchart",
    direction: str | None = None,
) -> ChartDocument:
    """``LayoutResult`` → ``ChartDocument``（纯翻译，不做几何计算）.

    ``paint``（ADR 0258 P2）：样式涂装；缺省取 ``classic``（既有打印口径，零回归）。
    ``kind`` / ``direction``（ADR 0259 P2）：线形重塑需要**结构与有效方向**才能复现
    布局折线（`elbow` 精确重建的前提）；它们不参与节点几何（I1 / H125）。
    样式与线形**都不参与几何**：本函数的节点坐标与这些参数无关。
    """

    if paint is None:
        paint = mindmap_paint("classic")

    if not result.nodes:
        # 空布局：只给一个可渲染的空白画布（降级时调用方应改用代码块，见 I6）
        return ChartDocument(width=MARGIN * 2 + 1, height=MARGIN * 2 + 1, label=title, elements=[])

    width = result.width + MARGIN * 2
    height = result.height + MARGIN * 2
    elements: list[Prim] = []

    # 连线先画（在节点之下）。
    # ADR 0259 P2：线形在**渲染期**重塑（布局零改动，I1）；线宽取主题单源（D7）。
    edge_width = clamp_line_width(paint.line_width)
    shaped = shape_edges(
        list(result.nodes),
        list(result.edges),
        resolve_line_shape(kind, paint),
        EdgeShapeContext(
            kind=kind,
            dir=direction,
            line_width=edge_width,
            arrow=getattr(paint, "arrow", "none"),
            corner_radius=float(getattr(paint, "corner_radius", 0.0)),
        ),
    )
    for edge in shaped:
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
                    stroke=paint.edge,
                    stroke_width=edge_width,
                )
            )
        # 箭头（D8）：填充三角形走既有 `Prim(kind="path")`，零新依赖
        if edge.arrow_head:
            points = [(x + MARGIN, y + MARGIN) for x, y in edge.arrow_head]
            path_d = "M" + " L".join(f"{x} {y}" for x, y in points) + " Z"
            elements.append(Prim(kind="path", d=path_d, fill=paint.edge, stroke=paint.edge, stroke_width=0.5))

    for node in result.nodes:
        x = node.x + MARGIN
        y = node.y + MARGIN
        is_root = node.depth == 0
        # 档位由「所属一级分支」决定（ADR 0258 I2），与前端 `branchIndexOf` 同口径
        level = paint_level(paint, branch_index_of(node.id))
        elements.append(
            Prim(
                kind="rect",
                x=x,
                y=y,
                w=node.w,
                h=node.h,
                rx=paint.radius,
                fill=level.fill,
                stroke=level.stroke,
                stroke_width=STROKE_W * (1.6 if is_root and paint.root_emphasis else 1.0),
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
                    stroke=paint.edge,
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
                    stroke=paint.edge,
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
                    fill=level.ink,
                    weight=600 if is_root else 400,
                    anchor="middle",
                )
            )

    return ChartDocument(width=width, height=height, label=title, elements=elements)


def render_png(
    result: LayoutResult,
    *,
    title: str = "",
    scale: int = DEFAULT_SCALE,
    theme: str = "classic",
    kind: str = "orgchart",
    direction: str | None = None,
) -> bytes:
    """``LayoutResult`` → PNG 字节（DOCX ``add_picture`` / PDF ``drawImage`` 共用）.

    ``theme``（ADR 0258 P2 / D8）：按文档样式涂装；``auto`` / ``midnight`` 归一到
    ``classic``（导出恒浅底，I7），降级原因由 :func:`export_paint` 的调用方记录。
    ``kind`` / ``direction``（ADR 0259 P2）：线形重塑上下文，不参与几何。
    """

    paint, _reason = export_paint(theme)
    return to_png(
        layout_to_document(result, title=title, paint=paint, kind=kind, direction=direction),
        scale=scale,
    )


__all__ = ["layout_to_document", "render_png"]
