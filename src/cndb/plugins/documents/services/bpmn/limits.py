"""正式流程图（BPMN 2.0）的上限常量（ADR 0212 D6）：单点可调，全仓唯一来源.

口径与白板（``services/scene/limits.py``）对齐：

- 单篇体积 2 MiB —— 超限返回 **413**（数据太大而非格式错）；
- 不做元素数上限：BPMN 的「元素」由 XML 结构表达，体积上限已足够防爆，
  再按节点计数会把「流程步骤多」和「注入攻击」混为一谈。

> 与 ``scene/limits.py`` 同一思路：把「防爆」的阈值集中成常量，避免散落在
> 校验、接口与前端三处各写一遍。
"""

from __future__ import annotations

#: BPMN 2.0 的命名空间（OMG 规范固定值，不随版本变化）
BPMN_MODEL_NS = "http://www.omg.org/spec/BPMN/20100524/MODEL"

#: 单篇 BPMN XML 的字节上限（超限 413）
MAX_DIAGRAM_BYTES = 2 * 1024 * 1024

#: XML 里出现即拒绝的片段（防 XXE / 实体膨胀 / 外部 DTD）
FORBIDDEN_XML_MARKERS: tuple[str, ...] = ("<!DOCTYPE", "<!ENTITY")

__all__ = [
    "BPMN_MODEL_NS",
    "FORBIDDEN_XML_MARKERS",
    "MAX_DIAGRAM_BYTES",
]
