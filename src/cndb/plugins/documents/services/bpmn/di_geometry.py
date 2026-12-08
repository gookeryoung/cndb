"""BPMN DI 折点几何自检（需求 0253 C4 / C5）：**只服务内置模板**.

导入期 bpmn-js 按 DI 原样渲染，**不会**重算折点（``CroppingConnectionDocking`` 只在
拖拽端点 / 编辑连线时调用），所以模板里手写错的点会直接可见：

- **A** 起点取到形状中心 → 线从形状内部穿出；
- **B** 起点离边界有缺口 → 箭头悬空、接不上；
- **C** 折点落在无关节点内 → 线穿模 / 断成两截；
- **D** 从形状内部抵达终点（含终点取圆心）→ 箭头方向反了 / 埋在形状里。

本模块只做**只读检查**，不改图、不进文档写入口（C5）：用户自己拖出来的图允许折点
不贴边（编辑态会纠偏），把「折点必须贴边」变成服务端硬校验会误拒用户正文。
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass

#: 贴边容差（px）：模板坐标都是整数手写，1px 内视为贴边
DOCK_TOLERANCE = 1.5

#: 不参与「无关节点穿模」判定的容器（池 / 泳道本来就包住所有元素）
CONTAINER_TAGS = ("participant", "lane")

_NS = {
    "bpmn": "http://www.omg.org/spec/BPMN/20100524/MODEL",
    "bpmndi": "http://www.omg.org/spec/BPMN/20100524/DI",
    "dc": "http://www.omg.org/spec/DD/20100524/DC",
    "di": "http://www.omg.org/spec/DD/20100524/DI",
}


@dataclass(frozen=True)
class ShapeBounds:
    """``bpmndi:BPMNShape`` 的矩形与形状类别."""

    element_id: str
    x: float
    y: float
    width: float
    height: float
    kind: str  # rect | diamond | circle

    @property
    def cx(self) -> float:
        return self.x + self.width / 2

    @property
    def cy(self) -> float:
        return self.y + self.height / 2

    def contains(self, px: float, py: float, margin: float = 0.0) -> bool:
        """点是否落在形状内部（含 ``margin`` 的内缩 / 外扩）."""

        return (
            self.x + margin <= px <= self.x + self.width - margin
            and self.y + margin <= py <= self.y + self.height - margin
        )

    def on_boundary_distance(self, px: float, py: float) -> float:
        """点到形状边界的最短距离（在形状内 / 外都按最短距离算）."""

        if self.kind == "circle":
            rx = self.width / 2
            ry = self.height / 2
            norm = ((px - self.cx) / rx) ** 2 + ((py - self.cy) / ry) ** 2
            # 椭圆边界的近似距离：按归一化半径差乘平均半径
            return abs(math.sqrt(norm) - 1.0) * (rx + ry) / 2
        if self.kind == "diamond":
            rx = self.width / 2
            ry = self.height / 2
            # 菱形边界：|dx|/rx + |dy|/ry = 1
            value = abs(px - self.cx) / rx + abs(py - self.cy) / ry
            return abs(value - 1.0) * min(rx, ry)
        # 矩形：到四条边的最短距离
        return min(
            abs(px - self.x),
            abs(px - (self.x + self.width)),
            abs(py - self.y),
            abs(py - (self.y + self.height)),
        )


@dataclass(frozen=True)
class DockingIssue:
    """一条折点缺陷：``code`` 取 A / B / C / D（见模块 docstring）."""

    code: str
    edge_id: str
    detail: str


_DIAMOND_RE = re.compile(r"Gateway$|Gateway_")
_CIRCLE_RE = re.compile(r"Event$|Event_|^Event")


def _shape_kind(element_id: str, tag: str) -> str:
    """按元素标签 / id 判定形状类别（BPMN 里网关是菱形、事件是圆）."""

    if tag.endswith("Gateway") or _DIAMOND_RE.search(element_id):
        return "diamond"
    if "Event" in tag or _CIRCLE_RE.search(element_id):
        return "circle"
    return "rect"


def parse_shapes(xml: str) -> tuple[dict[str, ShapeBounds], dict[str, str]]:
    """解析 DI：返回 ``(形状表, 元素 id → 元素标签)``."""

    from xml.etree import ElementTree as ET

    root = ET.fromstring(xml)
    tags: dict[str, str] = {}
    for element in root.iter():
        element_id = element.get("id")
        if not element_id:
            continue
        local = element.tag.rsplit("}", 1)[-1]
        if local in ("BPMNDiagram", "BPMNPlane", "BPMNShape", "BPMNEdge", "Bounds", "waypoint"):
            continue
        tags[element_id] = local

    shapes: dict[str, ShapeBounds] = {}
    for shape in root.iter(f"{{{_NS['bpmndi']}}}BPMNShape"):
        element_id = shape.get("bpmnElement")
        if not element_id:
            continue
        bounds = shape.find(f"{{{_NS['dc']}}}Bounds")
        if bounds is None:
            continue
        tag = tags.get(element_id, "")
        if tag.lower() in CONTAINER_TAGS:
            continue
        shapes[element_id] = ShapeBounds(
            element_id=element_id,
            x=float(bounds.get("x", 0)),
            y=float(bounds.get("y", 0)),
            width=float(bounds.get("width", 0)),
            height=float(bounds.get("height", 0)),
            kind=_shape_kind(element_id, tag),
        )
    return shapes, tags


def _edge_endpoints(xml: str) -> dict[str, tuple[str, str]]:
    """连线 id → ``(sourceRef, targetRef)``."""

    from xml.etree import ElementTree as ET

    root = ET.fromstring(xml)
    pairs: dict[str, tuple[str, str]] = {}
    for element in root.iter():
        local = element.tag.rsplit("}", 1)[-1]
        if local not in ("sequenceFlow", "messageFlow", "association"):
            continue
        element_id = element.get("id")
        source = element.get("sourceRef")
        target = element.get("targetRef")
        if element_id and source and target:
            pairs[element_id] = (source, target)
    return pairs


def find_docking_issues(xml: str) -> list[DockingIssue]:
    """扫描一份 BPMN XML 的折点缺陷（空列表 = 无缺陷）.

    判定口径（与需求 0253「修正口径」一致）：

    - 首折点必须贴在源形状边界上（``DOCK_TOLERANCE`` 内），且**不得**在形状内部；
      贴边但落在中心 = A / B 的并集判定；
    - 末折点必须贴在目标形状边界上，且不得在形状内部（含圆心）= D；
    - 中间折点不得落在**无关**形状内部（排除源 / 目标 / 池 / 泳道）= C。
    """

    from xml.etree import ElementTree as ET

    shapes, _tags = parse_shapes(xml)
    endpoints = _edge_endpoints(xml)
    issues: list[DockingIssue] = []

    root = ET.fromstring(xml)
    for edge in root.iter(f"{{{_NS['bpmndi']}}}BPMNEdge"):
        edge_id = edge.get("bpmnElement") or edge.get("id") or "?"
        points = [(float(wp.get("x", 0)), float(wp.get("y", 0))) for wp in edge.findall(f"{{{_NS['di']}}}waypoint")]
        if len(points) < 2:
            continue
        source_ref, target_ref = endpoints.get(edge_id, ("", ""))
        source = shapes.get(source_ref)
        target = shapes.get(target_ref)

        if source is not None:
            px, py = points[0]
            distance = source.on_boundary_distance(px, py)
            inside = source.contains(px, py, margin=1.0)
            if inside:
                issues.append(DockingIssue("A", edge_id, f"起点 {px:g},{py:g} 在源形状内部"))
            elif distance > DOCK_TOLERANCE:
                issues.append(DockingIssue("B", edge_id, f"起点 {px:g},{py:g} 离源形状边界 {distance:.1f}px"))

        if target is not None:
            px, py = points[-1]
            distance = target.on_boundary_distance(px, py)
            inside = target.contains(px, py, margin=1.0)
            if inside:
                issues.append(DockingIssue("D", edge_id, f"终点 {px:g},{py:g} 在目标形状内部"))
            elif distance > DOCK_TOLERANCE:
                issues.append(DockingIssue("D", edge_id, f"终点 {px:g},{py:g} 离目标形状边界 {distance:.1f}px"))

        for px, py in points[1:-1]:
            for element_id, shape in shapes.items():
                if element_id in (source_ref, target_ref):
                    continue
                if shape.contains(px, py, margin=1.0):
                    issues.append(DockingIssue("C", edge_id, f"折点 {px:g},{py:g} 落在无关节点 {element_id} 内"))
                    break

    return issues
