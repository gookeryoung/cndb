"""思维导图连线线形（ADR 0259 P2 / I1 / I2 / I5）—— 前端 `edgeShape.ts` 的镜像.

**布局零改动**：线形是**渲染期**的重塑，`layout.py` / `layout_mindmap()` 一行不改，
`LayoutResult` 与布局 fixtures 逐字节相等（H125）。本模块只做「把布局折线换成主题
线形」，不产生新的节点位置。

**双侧镜像（H126）**：与 `components/Document/edgeShape.ts` 共用同一批
``__fixtures__/edgeShape/`` 文件，容差 0。`elbow` 对 tidy-tree 必须**精确重建**
布局折线（不是近似）——测试里有一条专门断言它与 `LayoutResult.edges[].path` 相等。

取整一律 ``round_half_up``（JS ``Math.round`` 对正数的语义）；**禁止**内置 ``round()``。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

#: 线宽夹取区间（标尺口径，改动要先改 ADR 0259 D7 / C9）
LINE_WIDTH_MIN = 1.0
LINE_WIDTH_MAX = 2.4
LINE_WIDTH_FALLBACK = 1.4

#: 箭头尺寸（px）：长 8 / 半宽 3.5
ARROW_LENGTH = 8.0
ARROW_HALF_WIDTH = 3.5

#: 曲线折线段数（8 段 → 9 点，与布局 `_bezier_path` 同口径）
CURVE_SEGMENTS = 8
#: 圆角折线段数（4 段）
ROUND_SEGMENTS = 4

#: 线形取值
SHAPE_ELBOW = "elbow"
SHAPE_CURVE = "curve"
SHAPE_STRAIGHT = "straight"
SHAPE_ROUNDED = "rounded"
SHAPE_NATIVE = "native"

LINE_SHAPES: tuple[str, ...] = (SHAPE_ELBOW, SHAPE_CURVE, SHAPE_STRAIGHT, SHAPE_ROUNDED)


def round_half_up(value: float) -> int:
    """取整口径（与布局 `round_half_up` 同值）."""
    return int(value + 0.5) if value >= 0 else -int(-value + 0.5)


def clamp_line_width(value: float | None) -> float:
    """线宽夹取：非有限值回落 1.4，越界夹到 [1.0, 2.4]."""
    if value is None:
        return LINE_WIDTH_FALLBACK
    try:
        number = float(value)
    except (TypeError, ValueError):
        return LINE_WIDTH_FALLBACK
    if not math.isfinite(number):
        return LINE_WIDTH_FALLBACK
    return min(LINE_WIDTH_MAX, max(LINE_WIDTH_MIN, number))


def resolve_line_shape(kind: str, paint: Any) -> str:
    """线形判定（唯一入口，I3 / I5）.

    顺序：``fishbone`` 原生 → 主题显式值 → 按结构兜底。
    注意导出侧 ``auto`` 已被 ``theme.export_paint`` 解析为 ``classic``（ADR 0259 §4 边界 8），
    所以这里的 ``paint`` 通常是显式值。
    """
    if kind == "fishbone":
        return SHAPE_NATIVE
    shape = getattr(paint, "line_shape", None)
    if shape:
        return str(shape)
    if kind == "balanced":
        return SHAPE_CURVE
    if kind == "mindmap":
        return SHAPE_STRAIGHT
    return SHAPE_ELBOW


def effective_dir(kind: str, direction: str | None) -> str | None:
    """结构 → **有效方向**（与前端 `effectiveDir` 同值）.

    布局里 ``orgchart`` / ``tree`` / ``brace`` 一律走 ``td``、``logic`` 走
    ``direction or 'lr'``；重塑必须用同一方向，否则 `elbow` 重建会翻轴。
    """
    if kind in ("orgchart", "tree", "brace"):
        return "td"
    if kind == "logic":
        return direction or "lr"
    return None


def _axes(direction: str | None) -> tuple[str, str, int]:
    """布局朝向 ``(sibling, depth, sign)``（与 `layout._axes_for` 同值）."""
    if direction == "td":
        return ("x", "y", 1)
    if direction == "bu":
        return ("x", "y", -1)
    if direction == "rl":
        return ("y", "x", -1)
    return ("y", "x", 1)


def _dedupe(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    for point in points:
        if out and out[-1][0] == point[0] and out[-1][1] == point[1]:
            continue
        out.append(point)
    return out


@dataclass(frozen=True)
class ShapedEdge:
    """重塑后的连线：折线点 + 可选箭头三角形."""

    from_: str
    to: str
    path: list[tuple[int, int]]
    arrow_head: list[tuple[int, int]] | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "from": self.from_,
            "to": self.to,
            "path": [[x, y] for x, y in self.path],
        }
        if self.arrow_head is not None:
            payload["arrowHead"] = [[x, y] for x, y in self.arrow_head]
        return payload


@dataclass(frozen=True)
class EdgeShapeContext:
    """重塑上下文（只影响画法，不参与节点布局）."""

    kind: str
    dir: str | None = None
    line_width: float = LINE_WIDTH_FALLBACK
    arrow: str = "none"
    corner_radius: float = 0.0


def _elbow_path(box_from: Any, box_to: Any, direction: str | None) -> list[tuple[float, float]]:
    """`elbow`：与布局 `_orthogonal_path` **同一套公式**，故对 tidy-tree 精确相等."""
    sibling, depth, sign = _axes(direction)
    ps = box_from.x + box_from.w / 2 if sibling == "x" else box_from.y + box_from.h / 2
    cs = box_to.x + box_to.w / 2 if sibling == "x" else box_to.y + box_to.h / 2
    if depth == "x":
        pd = box_from.x + box_from.w if sign > 0 else box_from.x
        cd = box_to.x if sign > 0 else box_to.x + box_to.w
    else:
        pd = box_from.y + box_from.h if sign > 0 else box_from.y
        cd = box_to.y if sign > 0 else box_to.y + box_to.h
    mid = (pd + cd) / 2
    if depth == "x":
        return _dedupe([(pd, ps), (mid, ps), (mid, cs), (cd, cs)])
    return _dedupe([(ps, pd), (ps, mid), (cs, mid), (cs, cd)])


def _straight_path(anchor_a: tuple[float, float], anchor_b: tuple[float, float]) -> list[tuple[float, float]]:
    return _dedupe([anchor_a, anchor_b])


def _curve_path(
    anchor_a: tuple[float, float],
    anchor_b: tuple[float, float],
    direction: str | None,
) -> list[tuple[float, float]]:
    """`curve`：二次贝塞尔折线化 8 段；主轴取层级轴（与布局 `_bezier_path` 同口径）."""
    _sibling, depth, _sign = _axes(direction)
    ax, ay = anchor_a
    bx, by = anchor_b
    ctrl = ((ax + bx) / 2, ay) if depth == "x" else (ax, (ay + by) / 2)
    points: list[tuple[float, float]] = []
    for index in range(CURVE_SEGMENTS + 1):
        t = index / CURVE_SEGMENTS
        mt = 1 - t
        points.append(
            (
                mt * mt * ax + 2 * mt * t * ctrl[0] + t * t * bx,
                mt * mt * ay + 2 * mt * t * ctrl[1] + t * t * by,
            )
        )
    return _dedupe(points)


def _move_toward(p0: tuple[float, float], p1: tuple[float, float], distance: float) -> tuple[float, float]:
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    length = math.hypot(dx, dy)
    if length == 0:
        return (p0[0], p0[1])
    return (p0[0] + dx / length * distance, p0[1] + dy / length * distance)


def _seg_length(p0: tuple[float, float], p1: tuple[float, float]) -> float:
    return math.hypot(p1[0] - p0[0], p1[1] - p0[1])


def _rounded_path(elbow: list[tuple[float, float]], corner_radius: float) -> list[tuple[float, float]]:
    """`rounded`：把每个内角替换为圆弧（折线化 4 段）；半径按相邻段长夹取."""
    if len(elbow) < 3 or corner_radius <= 0:
        return elbow
    out: list[tuple[float, float]] = [elbow[0]]
    for index in range(1, len(elbow) - 1):
        prev, corner, nxt = elbow[index - 1], elbow[index], elbow[index + 1]
        radius = min(corner_radius, _seg_length(prev, corner) / 2, _seg_length(corner, nxt) / 2)
        if radius <= 0:
            out.append(corner)
            continue
        start = _move_toward(corner, prev, radius)
        end = _move_toward(corner, nxt, radius)
        out.append((round_half_up(start[0]), round_half_up(start[1])))
        for step in range(1, ROUND_SEGMENTS + 1):
            t = step / ROUND_SEGMENTS
            mt = 1 - t
            out.append(
                (
                    round_half_up(mt * mt * start[0] + 2 * mt * t * corner[0] + t * t * end[0]),
                    round_half_up(mt * mt * start[1] + 2 * mt * t * corner[1] + t * t * end[1]),
                )
            )
    out.append(elbow[-1])
    return _dedupe(out)


def _arrow_head(path: list[tuple[int, int]]) -> list[tuple[int, int]] | None:
    """箭头三角形（D8：导出走 `Prim(kind="path", fill=…)`，零新依赖）."""
    if len(path) < 2:
        return None
    tip = path[-1]
    prev = path[-2]
    dx, dy = tip[0] - prev[0], tip[1] - prev[1]
    length = math.hypot(dx, dy)
    if length == 0:
        return None
    ux, uy = dx / length, dy / length
    nx, ny = -uy, ux
    base_x = tip[0] - ux * ARROW_LENGTH
    base_y = tip[1] - uy * ARROW_LENGTH
    return [
        (round_half_up(tip[0]), round_half_up(tip[1])),
        (round_half_up(base_x + nx * ARROW_HALF_WIDTH), round_half_up(base_y + ny * ARROW_HALF_WIDTH)),
        (round_half_up(base_x - nx * ARROW_HALF_WIDTH), round_half_up(base_y - ny * ARROW_HALF_WIDTH)),
    ]


def shape_edges(
    nodes: list[Any],
    edges: list[Any],
    shape: str,
    ctx: EdgeShapeContext,
) -> list[ShapedEdge]:
    """重塑全部连线（唯一入口，与前端 `shapeEdges` 逐条对应）.

    ``shape == 'native'`` 时原样返回布局点（只补箭头），这是 `fishbone` 的例外口径（I5）。
    """
    by_id = {node.id: node for node in nodes}
    want_arrow = ctx.arrow == "end"
    direction = effective_dir(ctx.kind, ctx.dir)
    shaped: list[ShapedEdge] = []

    for edge in edges:
        raw = [(float(x), float(y)) for x, y in edge.path]
        if shape == SHAPE_NATIVE:
            points = _dedupe(raw)
        else:
            anchor_a = raw[0] if raw else (0.0, 0.0)
            anchor_b = raw[-1] if raw else (0.0, 0.0)
            if shape == SHAPE_STRAIGHT:
                points = _straight_path(anchor_a, anchor_b)
            elif shape == SHAPE_CURVE:
                points = _curve_path(anchor_a, anchor_b, direction)
            else:
                box_from = by_id.get(edge.from_)
                box_to = by_id.get(edge.to)
                if box_from is None or box_to is None:
                    # 缺节点：退回布局点（不猜几何，与前端同口径）
                    points = _dedupe(raw)
                else:
                    elbow = _elbow_path(box_from, box_to, direction)
                    points = _rounded_path(elbow, ctx.corner_radius) if shape == SHAPE_ROUNDED else elbow

        rounded = [(round_half_up(x), round_half_up(y)) for x, y in points]
        arrow_head = _arrow_head(rounded) if want_arrow else None
        shaped.append(ShapedEdge(from_=edge.from_, to=edge.to, path=rounded, arrow_head=arrow_head))
    return shaped


__all__ = [
    "ARROW_HALF_WIDTH",
    "ARROW_LENGTH",
    "CURVE_SEGMENTS",
    "LINE_SHAPES",
    "LINE_WIDTH_FALLBACK",
    "LINE_WIDTH_MAX",
    "LINE_WIDTH_MIN",
    "ROUND_SEGMENTS",
    "SHAPE_CURVE",
    "SHAPE_ELBOW",
    "SHAPE_NATIVE",
    "SHAPE_ROUNDED",
    "SHAPE_STRAIGHT",
    "EdgeShapeContext",
    "ShapedEdge",
    "clamp_line_width",
    "effective_dir",
    "resolve_line_shape",
    "round_half_up",
    "shape_edges",
]
