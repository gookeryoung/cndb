"""正式流程图（BPMN 2.0 XML）的服务端权威校验（ADR 0212 D5 / D6 / I5）.

为什么必须有服务端校验：正文是用户可控的 XML，且要能被 bpmn.io / Camunda 等外部
工具打开。只靠前端校验有两个洞——(1) 前端可被绕过；(2) 坏 XML 一旦写进版本链就
不可恢复（与白板 ``scene/validate.py`` 同一理由）。

安全口径（I5 / D6）：

- **拒绝 DOCTYPE / ENTITY**：两者是 XXE 与「实体膨胀」的唯一载体，BPMN 建模
  没有合法用途，出现即拒；
- 解析器不取外部 DTD（``xml.etree`` 的 Expat 默认行为），再加显式预检；
- 只接受根为 BPMN 2.0 命名空间的 ``definitions``，且必须含 ``process`` 或
  ``collaboration``——空壳 XML 会让查看器白屏，不如在写入口就拒。

错误码与 ``scene/validate.py`` 同一风格（短标签 + 统一中文文案 + 单点状态码）：

========================  ==============================================
code                      含义
========================  ==============================================
``diagram_invalid``        XML 不可解析 / 根不是 definitions / 没有任何流程
``diagram_too_large``      单篇体积超上限（**413**）
========================  ==============================================
"""

from __future__ import annotations

import xml.etree.ElementTree as ET
from dataclasses import dataclass
from typing import Any

from cndb.core.errors import BadRequestError

from . import limits

#: 错误码
ERROR_INVALID = "diagram_invalid"
ERROR_TOO_LARGE = "diagram_too_large"

_ERROR_TEXT: dict[str, str] = {
    ERROR_INVALID: "流程图正文不是合法的 BPMN 2.0 XML",
    ERROR_TOO_LARGE: f"流程图体积超过上限（{limits.MAX_DIAGRAM_BYTES} 字节）",
}

#: 体积超限走 413（数据太大），其余走 400（格式错）
_STATUS_BY_ERROR: dict[str, int] = {ERROR_TOO_LARGE: 413}

#: 允许作为根的元素（BPMN 2.0 MODEL 命名空间内）
ROOT_TAG = "definitions"


class DiagramError(BadRequestError):
    """流程图校验失败的统一异常（带 ``diagram_*`` 错误码）."""

    def __init__(self, code: str, detail: str | None = None) -> None:
        super().__init__(
            detail or _ERROR_TEXT.get(code, code),
            code=code,
            status_code=_STATUS_BY_ERROR.get(code, 400),
        )
        self.diagram_code = code


@dataclass(frozen=True)
class DiagramDocument:
    """校验通过后的流程图视图：原文 + 流程 / 协作节点名清单."""

    content: str
    processes: tuple[str, ...]
    collaborations: tuple[str, ...]

    @property
    def is_collaboration(self) -> bool:
        """是否含池 / 泳道（``collaboration`` 存在）."""
        return bool(self.collaborations)


def _local_name(tag: object) -> str:
    """``{ns}definitions`` → ``definitions``（非字符串标签返回空串）."""
    if not isinstance(tag, str):
        return ""
    return tag.rsplit("}", 1)[-1]


def _split_tag(tag: object) -> tuple[str, str]:
    """``{ns}name`` → ``(ns, name)``；无命名空间时 ns 为空串."""
    if not isinstance(tag, str):
        return "", ""
    if tag.startswith("{"):
        ns, _, name = tag[1:].partition("}")
        return ns, name
    return "", tag


def _reject_forbidden_markers(raw: str) -> None:
    """拒绝 DOCTYPE / ENTITY（XML 里这两者大小写敏感，但保守起见统一按大写比对）."""
    upper = raw.upper()
    for marker in limits.FORBIDDEN_XML_MARKERS:
        if marker in upper:
            raise DiagramError(ERROR_INVALID, f"流程图不允许包含 {marker}（禁用外部实体与 DTD）")


def _node_names(root: ET.Element, name: str) -> tuple[str, ...]:
    """按本地名收集元素清单：优先 ``name`` 属性，缺省用 ``id``，都没有给空串."""
    found: list[str] = []
    for element in root.iter():
        _, local = _split_tag(element.tag)
        if local != name:
            continue
        label: Any = element.get("name") or element.get("id") or ""
        found.append(str(label))
    return tuple(found)


def validate_diagram(content: str) -> DiagramDocument:
    """校验 BPMN XML；失败抛 :class:`DiagramError`（400 / 413）.

    校验顺序刻意「由便宜到贵」：体积 → 危险标记 → 解析 → 根元素 → 流程节点，
    以便超限 / 明显恶意的载荷在真正解析（大 XML 的贵操作）之前就被拒绝。
    """
    raw = content or ""
    if len(raw.encode("utf-8")) > limits.MAX_DIAGRAM_BYTES:
        raise DiagramError(ERROR_TOO_LARGE)

    _reject_forbidden_markers(raw)

    try:
        root = ET.fromstring(raw)
    except ET.ParseError as exc:
        raise DiagramError(ERROR_INVALID, f"流程图 XML 无法解析：{exc}") from exc
    except (ValueError, TypeError) as exc:  # pragma: no cover - 编码类异常兜底
        raise DiagramError(ERROR_INVALID) from exc

    namespace, local = _split_tag(root.tag)
    if local != ROOT_TAG or namespace != limits.BPMN_MODEL_NS:
        raise DiagramError(
            ERROR_INVALID,
            f"流程图根元素必须是 BPMN 2.0 的 {ROOT_TAG}，实际为 {local or '<空>'}",
        )

    processes = _node_names(root, "process")
    collaborations = _node_names(root, "collaboration")
    if not processes and not collaborations:
        raise DiagramError(ERROR_INVALID, "流程图至少需要一个 process 或 collaboration")

    return DiagramDocument(content=raw, processes=processes, collaborations=collaborations)


def ensure_diagram(content: str) -> None:
    """只需「通过校验」时的简写（写路径用；不关心解析结果）."""
    validate_diagram(content)


def diagram_summary(content: str) -> str:
    """一句话摘要（修改申请 / 列表展示用）：流程数与池数；非法正文返回空串.

    不抛错的原因：摘要用于展示，坏数据不该让列表接口 500；真正的拦截在写路径。
    """
    try:
        doc = validate_diagram(content)
    except DiagramError:
        return ""
    parts = [f"{len(doc.processes)} 个流程"]
    if doc.collaborations:
        parts.append(f"{len(doc.collaborations)} 个协作（池 / 泳道）")
    return " · ".join(parts)


__all__ = [
    "ERROR_INVALID",
    "ERROR_TOO_LARGE",
    "ROOT_TAG",
    "DiagramDocument",
    "DiagramError",
    "diagram_summary",
    "ensure_diagram",
    "validate_diagram",
]
