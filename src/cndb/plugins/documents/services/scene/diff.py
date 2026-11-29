"""场景（白板）修改申请的元素级变化摘要（ADR 0203 C20 / §4 边界 2）.

修改申请的 ``proposed_content`` 是整份场景 JSON，逐行 diff 对评审人不可读
（元素顺序一变全文飘红）。因此这里产出**元素级摘要**：

- ``added`` / ``removed``：按元素 ``id`` 判定增删（引擎生成的稳定 id）；
- ``text_changed``：同 id 文本卡片的正文变化，带 ``before`` / ``after`` 片段；
- ``moved``：同 id 元素的 x/y 位移（超过阈值才算，避免抖动噪声）。

设计取舍：

- **不做**语义三方合并（``ADR 0203 §4`` 不做清单第 3 项）：元素 id 由引擎生成、
  顺序不稳定，合并冲突不可判定；
- 无 ``id`` 的元素（手写 / 旧数据）按**内容指纹**归组，退化但可用；
- 摘要本身只含计数与短文本片段，**不含整份正文**（隐私口径与 H38 一致）。
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from typing import Any

#: 位移判定阈值（像素）：小于该值视为抖动，不计入 ``moved``
MOVE_THRESHOLD_PX = 2.0
#: 文本变化片段的最大展示长度
TEXT_PREVIEW_CHARS = 120


@dataclass
class SceneElementChange:
    """单个文本卡片的变化（``before`` / ``after`` 已截断）."""

    element_id: str
    before: str
    after: str


@dataclass
class SceneDiff:
    """场景两份正文的元素级差异摘要."""

    added: int = 0
    removed: int = 0
    moved: int = 0
    text_changed: int = 0
    text_changes: list[SceneElementChange] = field(default_factory=list)

    @property
    def changed(self) -> bool:
        """是否有任何变化（供调用方决定是否展示摘要）."""
        return bool(self.added or self.removed or self.moved or self.text_changed)

    def summary(self) -> str:
        """一行中文摘要（修改申请卡片标题用）."""
        if not self.changed:
            return "场景无变化"
        parts: list[str] = []
        if self.added:
            parts.append(f"新增 {self.added}")
        if self.removed:
            parts.append(f"删除 {self.removed}")
        if self.text_changed:
            parts.append(f"文本修改 {self.text_changed}")
        if self.moved:
            parts.append(f"移动 {self.moved}")
        return "场景元素：" + "、".join(parts)

    def to_payload(self) -> dict[str, Any]:
        """接口 / 申请卡片载荷（``text_changes`` 只带短片段）."""
        return {
            "added": self.added,
            "removed": self.removed,
            "moved": self.moved,
            "text_changed": self.text_changed,
            "changed": self.changed,
            "summary": self.summary(),
            "text_changes": [
                {"element_id": c.element_id, "before": c.before, "after": c.after} for c in self.text_changes
            ],
        }


def _element_key(element: Any) -> str:
    """元素身份：优先 ``id``，缺失时用内容指纹（手写 / 旧数据兜底）."""
    if isinstance(element, dict):
        raw_id = element.get("id")
        if isinstance(raw_id, str) and raw_id.strip():
            return f"id:{raw_id}"
        return "fp:" + _fingerprint(element)
    return "fp:" + _fingerprint(element)


def _fingerprint(element: Any) -> str:
    canonical = json.dumps(element, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def _index_by_key(elements: object) -> dict[str, dict[str, Any]]:
    index: dict[str, dict[str, Any]] = {}
    from .validate import iter_elements

    for element in iter_elements(elements):
        if not isinstance(element, dict):
            continue
        index.setdefault(_element_key(element), element)
    return index


def _as_float(value: Any) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def _preview(text: str) -> str:
    text = text.strip()
    if len(text) <= TEXT_PREVIEW_CHARS:
        return text
    return text[:TEXT_PREVIEW_CHARS] + "…"


def compare_scene_elements(before: str, after: str) -> SceneDiff:
    """比较两份场景 JSON，返回元素级摘要.

    入参是正文原文（与 ``document_versions.content`` 同形）；解析失败按空场景处理，
    不抛错——摘要不可用不该阻断保存或申请查看。
    """
    before_index = _index_by_key(_safe_elements(before))
    after_index = _index_by_key(_safe_elements(after))

    diff = SceneDiff()
    diff.added = len(after_index.keys() - before_index.keys())
    diff.removed = len(before_index.keys() - after_index.keys())

    for key in before_index.keys() & after_index.keys():
        old = before_index[key]
        new = after_index[key]
        if _is_text(old) or _is_text(new):
            old_text = str(old.get("text") or "")
            new_text = str(new.get("text") or "")
            if old_text != new_text:
                diff.text_changed += 1
                diff.text_changes.append(
                    SceneElementChange(
                        element_id=str(new.get("id") or old.get("id") or key),
                        before=_preview(old_text),
                        after=_preview(new_text),
                    )
                )
        if (
            abs(_as_float(old.get("x")) - _as_float(new.get("x"))) > MOVE_THRESHOLD_PX
            or abs(_as_float(old.get("y")) - _as_float(new.get("y"))) > MOVE_THRESHOLD_PX
        ):
            diff.moved += 1

    # 同一改动既算文本又算移动时，文本优先（避免摘要里同一元素被数两次）
    diff.moved = max(0, diff.moved - diff.text_changed)
    diff.text_changes.sort(key=lambda c: c.element_id)
    return diff


def _is_text(element: dict[str, Any]) -> bool:
    return str(element.get("type") or "") == "text"


def _safe_elements(content: str) -> list[Any]:
    try:
        payload = json.loads(content or "{}")
    except (ValueError, TypeError):
        return []
    if not isinstance(payload, dict):
        return []
    elements = payload.get("elements")
    return elements if isinstance(elements, list) else []


__all__ = [
    "MOVE_THRESHOLD_PX",
    "TEXT_PREVIEW_CHARS",
    "SceneDiff",
    "SceneElementChange",
    "compare_scene_elements",
]
