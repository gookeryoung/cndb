"""正式流程图（BPMN 2.0）修改申请的元素级变化摘要（ADR 0212 D10 / P2）.

修改申请的 ``proposed_content`` 是整份 BPMN XML，逐行 diff 对评审人不可读：
bpmn-js 保存时会重排元素顺序、重写 DI（图形坐标）段，任何一次编辑都会让整份
XML 全线飘红。因此这里产出**元素级摘要**，与白板（ADR 0203 C20）同构：

- ``added`` / ``removed``：按 ``id`` 判定增删（引擎生成的稳定 id）；
- ``renamed``：同 id 元素的 ``name`` 变化，带 ``before`` / ``after`` 短片段；
- ``moved``：同 id 图形在 DI 段的坐标位移（超过阈值才算，避免抖动噪声）。

设计取舍：

- **不做**语义三方合并（ADR 0212 边界 1 不做清单：图结构合并冲突不可判定）；
- 无 ``id`` 的元素不参与（BPMN 规范要求元素有 id，缺失即非本系统产出的正文）；
- 摘要只含计数与短文本，不含整份正文（隐私口径与 H38 一致）；
- 解析失败按「无变化」处理，不抛错——摘要不可用不该阻断申请查看。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any
from xml.etree import ElementTree as ET

#: 位移判定阈值（BPMN DI 坐标单位，与浏览器像素近似）：小于该值视为抖动
MOVE_THRESHOLD = 2.0
#: 名称变化片段的最大展示长度
NAME_PREVIEW_CHARS = 120

#: 只统计「有语义的」业务元素：DI 段（图形坐标）单独用于位移判定，不重复计数
_DI_PREFIX = "BPMNDiagram"


@dataclass
class DiagramElementChange:
    """单个元素的名称变化（``before`` / ``after`` 已截断）."""

    element_id: str
    before: str
    after: str


@dataclass
class DiagramDiff:
    """两份流程图正文的元素级差异摘要."""

    added: int = 0
    removed: int = 0
    renamed: int = 0
    moved: int = 0
    name_changes: list[DiagramElementChange] = field(default_factory=list)

    @property
    def changed(self) -> bool:
        """是否有任何变化（供调用方决定是否展示摘要）."""
        return bool(self.added or self.removed or self.renamed or self.moved)

    def summary(self) -> str:
        """一行中文摘要（修改申请卡片标题用）."""
        if not self.changed:
            return "流程图无变化"
        parts: list[str] = []
        if self.added:
            parts.append(f"新增 {self.added}")
        if self.removed:
            parts.append(f"删除 {self.removed}")
        if self.renamed:
            parts.append(f"重命名 {self.renamed}")
        if self.moved:
            parts.append(f"移动 {self.moved}")
        return "流程图元素：" + "、".join(parts)

    def to_payload(self) -> dict[str, Any]:
        """接口 / 申请卡片载荷（``name_changes`` 只带短片段）."""
        return {
            "added": self.added,
            "removed": self.removed,
            "renamed": self.renamed,
            "moved": self.moved,
            "changed": self.changed,
            "summary": self.summary(),
            "name_changes": [
                {"element_id": c.element_id, "before": c.before, "after": c.after} for c in self.name_changes
            ],
        }


def _local_name(tag: object) -> str:
    """去掉命名空间前缀：``{ns}task`` → ``task``."""
    if not isinstance(tag, str):
        return ""
    return tag.rsplit("}", 1)[-1]


def _safe_root(content: str) -> ET.Element | None:
    """解析正文；失败返回 ``None``（摘要不可用不该抛错）."""
    if not content.strip():
        return None
    try:
        return ET.fromstring(content)
    except ET.ParseError:
        return None


def _preview(text: str) -> str:
    text = text.strip()
    if len(text) <= NAME_PREVIEW_CHARS:
        return text
    return text[:NAME_PREVIEW_CHARS] + "…"


def _index_elements(root: ET.Element | None) -> dict[str, dict[str, Any]]:
    """按 ``id`` 索引业务元素（跳过 DI 段），记录名称与是否在 DI 中有坐标."""
    index: dict[str, dict[str, Any]] = {}
    if root is None:
        return index
    for element in root.iter():
        if _local_name(element.tag) == _DI_PREFIX:
            continue
        element_id = element.get("id")
        if not element_id:
            continue
        index.setdefault(
            element_id,
            {"name": element.get("name", ""), "tag": _local_name(element.tag)},
        )
    return index


def _index_positions(root: ET.Element | None) -> dict[str, tuple[float, float]]:
    """从 DI 段收集 ``bpmnElement → (x, y)``（图形坐标，用于位移判定）."""
    positions: dict[str, tuple[float, float]] = {}
    if root is None:
        return positions
    for element in root.iter():
        name = _local_name(element.tag)
        if name not in ("BPMNShape", "BPMNEdge", "BPMNLabel"):
            continue
        target = element.get("bpmnElement")
        if not target:
            continue
        for child in element:
            x = child.get("x")
            y = child.get("y")
            if x is None or y is None:
                continue
            try:
                positions.setdefault(target, (float(x), float(y)))
            except ValueError:
                continue
            break
    return positions


def compare_diagram_elements(before: str, after: str) -> DiagramDiff:
    """比较两份 BPMN 2.0 正文，返回元素级摘要.

    入参是正文原文（与 ``document_versions.content`` 同形）；解析失败按空图处理，
    不抛错——摘要不可用不该阻断保存或申请查看。
    """
    before_root = _safe_root(before)
    after_root = _safe_root(after)

    before_index = _index_elements(before_root)
    after_index = _index_elements(after_root)
    before_pos = _index_positions(before_root)
    after_pos = _index_positions(after_root)

    diff = DiagramDiff()
    diff.added = len(after_index.keys() - before_index.keys())
    diff.removed = len(before_index.keys() - after_index.keys())

    for element_id in before_index.keys() & after_index.keys():
        old = before_index[element_id]
        new = after_index[element_id]
        if old["name"] != new["name"]:
            diff.renamed += 1
            if len(diff.name_changes) < 20:
                diff.name_changes.append(DiagramElementChange(element_id, _preview(old["name"]), _preview(new["name"])))
        old_xy = before_pos.get(element_id)
        new_xy = after_pos.get(element_id)
        if old_xy is None or new_xy is None:
            continue
        if abs(old_xy[0] - new_xy[0]) > MOVE_THRESHOLD or abs(old_xy[1] - new_xy[1]) > MOVE_THRESHOLD:
            diff.moved += 1

    return diff
