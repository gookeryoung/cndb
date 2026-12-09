"""演示文稿（slides）服务包（ADR 0254）：schema 校验 + 两个导出出口.

分层（与 ``services/bpmn`` / ``services/scene`` 同形）：

- :mod:`.validate` —— deck / LayoutTree 校验，**不做排版决策**（H119）；
- :mod:`.pdf` —— reportlab 进程内绘制（同 ADR 0249 口径）；
- :mod:`.pptx` —— 自研受控 OOXML emitter（H120：原生可编辑形状）。

两者都**只消费**前端上传的 ``SlideLayoutTree``：几何已定，这里只做机械翻译。
"""

from cndb.plugins.documents.services.slides import layout as layout
from cndb.plugins.documents.services.slides import pdf as pdf
from cndb.plugins.documents.services.slides import pptx as pptx
from cndb.plugins.documents.services.slides import render as render
from cndb.plugins.documents.services.slides import snapshot as snapshot
from cndb.plugins.documents.services.slides.validate import (
    BLOCK_TYPES,
    DECK_KIND,
    DEFAULT_THEME,
    DESIGN_H,
    DESIGN_W,
    FORBIDDEN_BLOCK_KEYS,
    LAYOUT_TYPES,
    MASTER_TYPES,
    MAX_BLOCKS_PER_SLIDE,
    MAX_SLIDES,
    MAX_TEXT_LEN,
    OVERRIDE_KEYS,
    THEMES,
    DeckSummary,
    parse_deck,
    validate_deck,
    validate_layout_tree,
)


def snapshot_record(reason: str) -> None:
    """把冻结阶段的降级原因并入导出响应头（I6：降级必报）.

    复用 ``slides_export`` 的 ContextVar 累积器：导出是并发执行的一次性动作，
    共享可变状态会串味。
    """
    from cndb.plugins.documents.services.slides_export import record_degraded

    record_degraded(reason)


__all__ = [
    "BLOCK_TYPES",
    "DECK_KIND",
    "DEFAULT_THEME",
    "DESIGN_H",
    "DESIGN_W",
    "FORBIDDEN_BLOCK_KEYS",
    "LAYOUT_TYPES",
    "MASTER_TYPES",
    "MAX_BLOCKS_PER_SLIDE",
    "MAX_SLIDES",
    "MAX_TEXT_LEN",
    "OVERRIDE_KEYS",
    "THEMES",
    "DeckSummary",
    "layout",
    "parse_deck",
    "pdf",
    "pptx",
    "render",
    "snapshot",
    "snapshot_record",
    "validate_deck",
    "validate_layout_tree",
]
