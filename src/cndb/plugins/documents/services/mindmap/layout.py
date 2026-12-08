"""思维导图多类别布局（ADR 0256 P0 / I4）—— 与前端 ``mindmapLayout.ts`` 逐值对应.

**为什么有第二份实现**：预览必须零延迟（前端求解），而导出是服务端行为
（分享页 / 未来批量 / CLI），不能依赖前端上传几何（ADR 0256 D5）。
两份实现由同一批 golden fixtures 对拍、**容差 0**：差异即缺陷，禁止只改一侧。

几何口径（与 TS 逐行对应，改动必须同步两侧）：

1. 布局与字体无关：字符宽度表（全角 13 / 半角 7）推算节点宽度；
2. 取整一律 ``round_half_up``（**禁止**内置 ``round()``，它是银行家舍入）；
3. 坐标先在浮点域算完，最后整体平移到非负象限再取整；
4. 遍历顺序：深度优先、子节点按原文顺序。

**`mindmap`（放射）类别只在服务端有布局**：预览继续走 Mermaid（ADR 0256 D8：不回归
既有视觉），所以前端 `layoutMindmap` 对 `mindmap` 返回空结果，本文件则提供确定性放射
布局供导出使用；两侧只承诺「内容 / 层级一致」，不承诺坐标一致（§4 边界 1）。

三族算法：
- ``tidy-tree``：``orgchart`` / ``logic`` / ``tree`` / ``brace``（后序累加叶子占位 + 父取子中点）；
- ``balanced``：一级子节点按序偶数右 / 奇数左，各组用 tidy-tree 沿 y 展开；
- ``fishbone``：根节点中心在原点，脊线向 +x，一级主因交替上下 60° 斜肋。
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from cndb.plugins.documents.services.mindmap.spec import (
    BALANCED_GROUP_GAP,
    FISHBONE_ANGLE_DEG,
    FISHBONE_CHILD_GAP,
    FISHBONE_MAX_RIBS,
    FISHBONE_RIB,
    KIND_BALANCED,
    KIND_BRACE,
    KIND_FISHBONE,
    KIND_LOGIC,
    KIND_MINDMAP,
    KIND_ORGCHART,
    KIND_TREE,
    LAYER_GAP,
    LIMIT_DEPTH,
    LIMIT_NODES,
    NODE_BASE_H,
    NODE_MIN_W,
    ROOT_GAP,
    SIBLING_GAP,
    MindmapStyle,
    MindNode,
    measure_node,
    round_half_up,
    stat_tree,
)


@dataclass
class LayoutNode:
    """布局输出节点（坐标整数、以整幅图左上角为原点）."""

    id: str
    lines: list[str]
    x: int
    y: int
    w: int
    h: int
    depth: int
    brace: bool = False

    def to_dict(self) -> dict[str, Any]:
        payload = {
            "id": self.id,
            "lines": self.lines,
            "x": self.x,
            "y": self.y,
            "w": self.w,
            "h": self.h,
            "depth": self.depth,
        }
        if self.brace:
            payload["brace"] = True
        return payload


@dataclass
class LayoutEdge:
    """连线：折线取点（曲线在布局期折线化）."""

    from_: str
    to: str
    path: list[tuple[float, float]]

    def to_dict(self) -> dict[str, Any]:
        return {
            "from": self.from_,
            "to": self.to,
            "path": [[int(x), int(y)] for x, y in self.path],
        }


@dataclass
class LayoutResult:
    """整幅布局结果；``degraded`` 非空表示发生过降级（I6：调用方必须提示）."""

    width: int = 0
    height: int = 0
    nodes: list[LayoutNode] = field(default_factory=list)
    edges: list[LayoutEdge] = field(default_factory=list)
    degraded: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "width": self.width,
            "height": self.height,
            "nodes": [node.to_dict() for node in self.nodes],
            "edges": [edge.to_dict() for edge in self.edges],
            "degraded": self.degraded,
        }


@dataclass
class _Draft:
    """布局期草稿节点（浮点坐标，最后统一取整）."""

    id: str
    lines: list[str]
    w: int
    h: int
    depth: int
    x: float = 0.0
    y: float = 0.0


@dataclass(frozen=True)
class _Axes:
    """布局朝向：``sibling`` 是兄弟展开轴，``depth`` 是层级推进轴."""

    sibling: str
    depth: str
    sign: int


def _axes_for(direction: str | None) -> _Axes:
    if direction == "td":
        return _Axes("x", "y", 1)
    if direction == "bu":
        return _Axes("x", "y", -1)
    if direction == "rl":
        return _Axes("y", "x", -1)
    return _Axes("y", "x", 1)


def _sibling_size(node: _Draft, axes: _Axes) -> int:
    return node.w if axes.sibling == "x" else node.h


def _depth_size(node: _Draft, axes: _Axes) -> int:
    return node.w if axes.depth == "x" else node.h


def _draft_tree(root: MindNode) -> tuple[list[_Draft], dict[str, _Draft], dict[str, list[str]]]:
    drafts: list[_Draft] = []
    by_id: dict[str, _Draft] = {}
    kids: dict[str, list[str]] = {}

    def walk(node: MindNode, depth: int) -> None:
        width, height, lines = measure_node(node.text)
        draft = _Draft(id=node.id, lines=lines, w=width, h=height, depth=depth)
        drafts.append(draft)
        by_id[node.id] = draft
        kids[node.id] = [child.id for child in node.children or []]
        for child in node.children or []:
            walk(child, depth + 1)

    walk(root, 0)
    return drafts, by_id, kids


def _dedupe(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """去掉相邻重复点（轴对齐时折点会退化）."""

    out: list[tuple[float, float]] = []
    for point in points:
        px, py = float(point[0]), float(point[1])
        if out and out[-1][0] == px and out[-1][1] == py:
            continue
        out.append((px, py))
    return out


def _orthogonal_path(parent: _Draft, child: _Draft, axes: _Axes) -> list[tuple[float, float]]:
    ps = parent.x + parent.w / 2 if axes.sibling == "x" else parent.y + parent.h / 2
    cs = child.x + child.w / 2 if axes.sibling == "x" else child.y + child.h / 2
    if axes.depth == "x":
        pd = parent.x + parent.w if axes.sign > 0 else parent.x
        cd = child.x if axes.sign > 0 else child.x + child.w
    else:
        pd = parent.y + parent.h if axes.sign > 0 else parent.y
        cd = child.y if axes.sign > 0 else child.y + child.h
    mid = (pd + cd) / 2
    if axes.depth == "x":
        return _dedupe([(pd, ps), (mid, ps), (mid, cs), (cd, cs)])
    return _dedupe([(ps, pd), (ps, mid), (cs, mid), (cs, cd)])


def _bezier_path(source: _Draft, target: _Draft, ctrl: tuple[float, float]) -> list[tuple[float, float]]:
    """二次贝塞尔折线化（8 段，与 TS ``bezierPath`` 同口径）."""

    x0, y0 = source.x + source.w / 2, source.y + source.h / 2
    x2, y2 = target.x + target.w / 2, target.y + target.h / 2
    points: list[tuple[float, float]] = []
    for index in range(9):
        t = index / 8
        mt = 1 - t
        x = mt * mt * x0 + 2 * mt * t * ctrl[0] + t * t * x2
        y = mt * mt * y0 + 2 * mt * t * ctrl[1] + t * t * y2
        points.append((x, y))
    return _dedupe(points)


def _tidy_tree(root_id: str, by_id: dict[str, _Draft], kids: dict[str, list[str]], axes: _Axes) -> None:
    """后序累加叶子位置 + 父取子中点（ADR 0256 §2 tidy-tree 族）."""

    extent: dict[str, float] = {}

    def measure_extent(node_id: str) -> float:
        node = by_id[node_id]
        children = kids.get(node_id) or []
        own = _sibling_size(node, axes)
        if not children:
            extent[node_id] = float(own)
            return float(own)
        total = sum(measure_extent(child) for child in children)
        total += SIBLING_GAP * (len(children) - 1)
        value = max(float(own), total)
        extent[node_id] = value
        return value

    measure_extent(root_id)

    def place(node_id: str, sibling_start: float, depth_pos: float) -> None:
        node = by_id[node_id]
        children = kids.get(node_id) or []
        own = extent.get(node_id, float(_sibling_size(node, axes)))
        sibling_pos = sibling_start + (own - _sibling_size(node, axes)) / 2
        if axes.depth == "x":
            node.x = depth_pos
            node.y = sibling_pos
        else:
            node.x = sibling_pos
            node.y = depth_pos
        if not children:
            return
        gap = ROOT_GAP if node.depth == 0 else LAYER_GAP
        next_depth = depth_pos + axes.sign * (_depth_size(node, axes) + gap)
        total = sum(extent.get(child, 0.0) for child in children)
        total += SIBLING_GAP * (len(children) - 1)
        cursor = sibling_start + (own - total) / 2
        for child in children:
            place(child, cursor, next_depth)
            cursor += extent.get(child, 0.0) + SIBLING_GAP

    place(root_id, 0.0, 0.0)


def _normalize(drafts: list[_Draft], edges: list[LayoutEdge]) -> LayoutResult:
    """整体平移到非负象限 + 取整（round_half_up）."""

    if not drafts:
        return LayoutResult()
    min_x = min(draft.x for draft in drafts)
    min_y = min(draft.y for draft in drafts)
    dx, dy = -min_x, -min_y
    nodes = [
        LayoutNode(
            id=draft.id,
            lines=list(draft.lines),
            x=round_half_up(draft.x + dx),
            y=round_half_up(draft.y + dy),
            w=round_half_up(float(draft.w)),
            h=round_half_up(float(draft.h)),
            depth=draft.depth,
        )
        for draft in drafts
    ]
    width = round_half_up(max(draft.x + draft.w for draft in drafts) + dx)
    height = round_half_up(max(draft.y + draft.h for draft in drafts) + dy)
    shifted: list[LayoutEdge] = []
    for edge in edges:
        shifted.append(
            LayoutEdge(
                from_=edge.from_,
                to=edge.to,
                path=[(round_half_up(x + dx), round_half_up(y + dy)) for x, y in edge.path],
            )
        )
    return LayoutResult(
        width=max(width, NODE_MIN_W),
        height=max(height, NODE_BASE_H),
        nodes=nodes,
        edges=shifted,
        degraded=[],
    )


def _layout_tidy(root: MindNode, direction: str | None, kind: str) -> LayoutResult:
    axes = _axes_for(direction)
    drafts, by_id, kids = _draft_tree(root)
    _tidy_tree(root.id, by_id, kids, axes)
    edges: list[LayoutEdge] = []
    for draft in drafts:
        for child_id in kids.get(draft.id) or []:
            child = by_id[child_id]
            edges.append(LayoutEdge(from_=draft.id, to=child_id, path=_orthogonal_path(draft, child, axes)))
    result = _normalize(drafts, edges)
    if kind == KIND_BRACE:
        # 括号只装饰到第 2 层（更深会重叠，§4 边界 5）
        for node in result.nodes:
            if node.depth < 2:
                node.brace = True
    return result


def _layout_balanced(root: MindNode) -> LayoutResult:
    """一级子节点按序偶数右 / 奇数左，各组沿 y 展开（ADR 0256 §2 balanced 族）."""

    drafts, by_id, kids = _draft_tree(root)
    children = root.children or []
    right = [child for index, child in enumerate(children) if index % 2 == 0]
    left = [child for index, child in enumerate(children) if index % 2 == 1]

    root_draft = by_id[root.id]
    root_draft.x = -root_draft.w / 2
    root_draft.y = -root_draft.h / 2

    edges: list[LayoutEdge] = []
    placed: set[str] = {root.id}

    def layout_group(group: list[MindNode], sign: int) -> None:
        if not group:
            return
        axes = _Axes("y", "x", sign)
        extent: dict[str, float] = {}

        def measure_extent(node_id: str) -> float:
            node = by_id[node_id]
            grand = kids.get(node_id) or []
            own = _sibling_size(node, axes)
            if not grand:
                extent[node_id] = float(own)
                return float(own)
            total = sum(measure_extent(child) for child in grand)
            total += SIBLING_GAP * (len(grand) - 1)
            value = max(float(own), total)
            extent[node_id] = value
            return value

        span = sum(measure_extent(child.id) for child in group)
        span += SIBLING_GAP * (len(group) - 1)

        depth_start = (
            root_draft.x + root_draft.w + BALANCED_GROUP_GAP if sign > 0 else root_draft.x - BALANCED_GROUP_GAP
        )

        def place_subtree(node_id: str, sibling_start: float, depth_pos: float) -> None:
            node = by_id[node_id]
            grand = kids.get(node_id) or []
            own = extent.get(node_id, float(_sibling_size(node, axes)))
            sibling_pos = sibling_start + (own - _sibling_size(node, axes)) / 2
            node.x = depth_pos if sign > 0 else depth_pos - node.w
            node.y = sibling_pos
            placed.add(node_id)
            if not grand:
                return
            next_depth = depth_pos + node.w + LAYER_GAP if sign > 0 else depth_pos - node.w - LAYER_GAP
            total = sum(extent.get(child, 0.0) for child in grand)
            total += SIBLING_GAP * (len(grand) - 1)
            cursor = sibling_start + (own - total) / 2
            for child in grand:
                place_subtree(child, cursor, next_depth)
                cursor += extent.get(child, 0.0) + SIBLING_GAP

        cursor = -span / 2
        for child in group:
            place_subtree(child.id, cursor, depth_start)
            cursor += extent.get(child.id, 0.0) + SIBLING_GAP
            placed.add(child.id)
            child_draft = by_id[child.id]
            root_cx = root_draft.x + root_draft.w / 2
            root_cy = root_draft.y + root_draft.h / 2
            child_cx = child_draft.x + child_draft.w / 2
            edges.append(
                LayoutEdge(
                    from_=root.id,
                    to=child.id,
                    path=_bezier_path(root_draft, child_draft, ((root_cx + child_cx) / 2, root_cy)),
                )
            )

            def walk(parent_id: str) -> None:
                for child_id in kids.get(parent_id) or []:
                    parent = by_id[parent_id]
                    grand_draft = by_id[child_id]
                    edges.append(
                        LayoutEdge(
                            from_=parent_id,
                            to=child_id,
                            path=_orthogonal_path(parent, grand_draft, axes),
                        )
                    )
                    walk(child_id)

            walk(child.id)

    layout_group(right, 1)
    layout_group(left, -1)
    ordered = [draft for draft in drafts if draft.id in placed]
    return _normalize(ordered, edges)


def _layout_fishbone(root: MindNode) -> LayoutResult:
    """根节点中心在原点，脊线向 +x，一级主因交替上下 60° 斜肋（ADR 0256 §2）."""

    drafts: list[_Draft] = []
    edges: list[LayoutEdge] = []
    degraded: list[str] = []

    root_w, root_h, root_lines = measure_node(root.text)
    drafts.append(_Draft(id=root.id, lines=root_lines, w=root_w, h=root_h, depth=0, x=-root_w / 2, y=-root_h / 2))

    ribs = list(root.children or [])
    if len(ribs) > FISHBONE_MAX_RIBS:
        degraded.append("fishbone-ribs")
        ribs = ribs[:FISHBONE_MAX_RIBS]

    rib_step = FISHBONE_RIB * 1.6
    rib_rad = math.radians(FISHBONE_ANGLE_DEG)
    dx_rib = math.cos(rib_rad) * FISHBONE_RIB
    dy_rib = math.sin(rib_rad) * FISHBONE_RIB

    for index, rib in enumerate(ribs):
        sign = -1 if index % 2 == 0 else 1
        slot_x = rib_step * (index + 0.5)
        width, height, lines = measure_node(rib.text)
        tip_x = slot_x + dx_rib
        tip_y = sign * dy_rib
        drafts.append(
            _Draft(
                id=rib.id,
                lines=lines,
                w=width,
                h=height,
                depth=1,
                x=tip_x - width / 2,
                y=tip_y - height / 2,
            )
        )
        edges.append(LayoutEdge(from_=root.id, to=rib.id, path=_dedupe([(0, 0), (slot_x, 0), (tip_x, tip_y)])))

        for child_index, child in enumerate(rib.children or []):
            child_w, child_h, child_lines = measure_node(child.text)
            offset = (child_index + 1) * FISHBONE_CHILD_GAP
            attach_x = slot_x + dx_rib * 0.5
            attach_y = sign * dy_rib * 0.5 + sign * offset
            drafts.append(
                _Draft(
                    id=child.id,
                    lines=child_lines,
                    w=child_w,
                    h=child_h,
                    depth=2,
                    x=attach_x + FISHBONE_CHILD_GAP - child_w / 2,
                    y=attach_y - child_h / 2,
                )
            )
            edges.append(
                LayoutEdge(
                    from_=rib.id,
                    to=child.id,
                    path=_dedupe([(slot_x + dx_rib, sign * dy_rib), (attach_x, attach_y)]),
                )
            )
            if child.children:
                degraded.append("fishbone-depth")

    result = _normalize(drafts, edges)
    result.degraded = degraded
    return result


def _layout_radial(root: MindNode) -> LayoutResult:
    """`mindmap` 放射布局（导出专用，ADR 0256 D8 明示的保真缺口）.

    确定性口径：角度按各子树**叶子数**比例分配整圈 360°，起始角固定 ``-90°``（正上方），
    子节点按原文顺序顺时针排列；环半径 = ``(ROOT_GAP + LAYER_GAP) × depth``。
    """

    drafts: list[_Draft] = []
    edges: list[LayoutEdge] = []
    ring_step = ROOT_GAP + LAYER_GAP

    def leaf_count(node: MindNode) -> int:
        children = node.children or []
        if not children:
            return 1
        return sum(leaf_count(child) for child in children)

    root_w, root_h, root_lines = measure_node(root.text)
    drafts.append(_Draft(id=root.id, lines=root_lines, w=root_w, h=root_h, depth=0, x=-root_w / 2, y=-root_h / 2))
    centres: dict[str, tuple[float, float]] = {root.id: (0.0, 0.0)}

    def place_children(node: MindNode, start_angle: float, span: float, depth: int) -> None:
        children = node.children or []
        if not children:
            return
        total = sum(leaf_count(child) for child in children)
        cursor = start_angle
        origin = centres[node.id]
        for child in children:
            share = span * (leaf_count(child) / total)
            middle = cursor + share / 2
            radius = ring_step * depth
            cx = math.cos(middle) * radius
            cy = math.sin(middle) * radius
            width, height, lines = measure_node(child.text)
            drafts.append(
                _Draft(
                    id=child.id,
                    lines=lines,
                    w=width,
                    h=height,
                    depth=depth,
                    x=cx - width / 2,
                    y=cy - height / 2,
                )
            )
            centres[child.id] = (cx, cy)
            edges.append(
                LayoutEdge(
                    from_=node.id,
                    to=child.id,
                    path=_dedupe([(origin[0], origin[1]), (cx, cy)]),
                )
            )
            place_children(child, cursor, share, depth + 1)
            cursor += share

    place_children(root, -math.pi / 2, math.tau, 1)
    return _normalize(drafts, edges)


def layout_mindmap(root: MindNode, style: MindmapStyle, max_width: int = 800) -> LayoutResult:
    """布局唯一入口（ADR 0256 §2）.

    ``mindmap`` 类别在服务端走放射布局（前端预览仍为 Mermaid，ADR 0256 D8）。
    ``degraded`` 非空表示发生过降级，调用方必须提示 / 在导出响应头标记（I6）。
    """

    del max_width  # 保留形参以对齐 TS 签名；当前各族都不按可用宽度回折
    count, depth = stat_tree([root])
    if count > LIMIT_NODES or depth > LIMIT_DEPTH:
        return LayoutResult(
            degraded=["too-many-nodes" if count > LIMIT_NODES else "too-deep"],
        )

    kind = style.kind
    if kind == KIND_MINDMAP:
        return _layout_radial(root)
    if kind == KIND_BALANCED:
        return _layout_balanced(root)
    if kind == KIND_FISHBONE:
        result = _layout_fishbone(root)
        if "fishbone-depth" in result.degraded:
            # 肋深超限按 tree 重排（需求方已接受，ADR 0256 D9）
            fallback = _layout_tidy(root, "td", KIND_TREE)
            fallback.degraded = ["fishbone-depth"]
            return fallback
        return result
    if kind == KIND_LOGIC:
        return _layout_tidy(root, style.dir or "lr", KIND_LOGIC)
    if kind == KIND_ORGCHART:
        return _layout_tidy(root, "td", KIND_ORGCHART)
    if kind == KIND_TREE:
        return _layout_tidy(root, "td", KIND_TREE)
    if kind == KIND_BRACE:
        return _layout_tidy(root, "td", KIND_BRACE)
    return LayoutResult()
