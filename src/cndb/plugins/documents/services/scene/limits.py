"""场景（白板）服务的上限常量（ADR 0203 P1）：单点可调，全仓唯一来源.

上限口径与既有约定对齐：

- 单篇体积 2 MiB —— 超限返回 **413**（与上传配额同语义：数据太大而非格式错）；
- 元素数 2000 / 单文本卡片 20 000 字符 —— 超限返回 **400**（格式层面的约束）。

> 与 ``charts/inline.py`` 的 ``MAX_BLOCK_BYTES = 32KB`` / ``MAX_BLOCKS_PER_DOC = 50``
> 同一思路：把「防爆」的阈值集中成常量，避免散落在校验、接口与前端三处各写一遍。
"""

from __future__ import annotations

#: 场景 JSON schema 版本白名单（结构变更才加，未知版本一律拒绝）
SCENE_VERSION = 1
SUPPORTED_SCENE_VERSIONS: tuple[int, ...] = (SCENE_VERSION,)

#: 单篇场景 JSON 的字节上限（超限 413）
MAX_SCENE_BYTES = 2 * 1024 * 1024
#: 元素数上限（含分组容器的子元素）
MAX_SCENE_ELEMENTS = 2000
#: 单个文本卡片的正文长度上限
MAX_TEXT_ELEMENT_CHARS = 20_000
#: 缩略图 SVG 的字节上限（超限服务端丢弃并留空，不阻断保存）
MAX_PREVIEW_SVG_BYTES = 256 * 1024

__all__ = [
    "MAX_PREVIEW_SVG_BYTES",
    "MAX_SCENE_BYTES",
    "MAX_SCENE_ELEMENTS",
    "MAX_TEXT_ELEMENT_CHARS",
    "SCENE_VERSION",
    "SUPPORTED_SCENE_VERSIONS",
]
