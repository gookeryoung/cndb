"""演示文稿（slides）deck schema 的**服务端校验**（ADR 0254 C2 / C8 / D13）.

唯一职责：判断一份 deck JSON（以及导出时上传的 LayoutTree）**能不能用**，
不能就 400。**不做排版决策**（H119 / I2）——几何只由前端
``slidesLayout.ts`` 求解，这里只校验它给的东西合不合法。

三条硬口径：

1. **禁项**（C2）：block 内不得出现绝对坐标与原始样式 —— ``x`` / ``y`` / ``width`` /
   ``height`` / ``style`` / ``html`` 等键出现即 400。这是「内容与版式解耦」（I1）的
   可执行形态：一旦允许写坐标，换主题就会破版。
2. **上限**（D13）：页数 ≤100 / 单页 block ≤40 / 单个文本 ≤2000 字，**超限 400 不截断**。
   静默截断会让用户以为内容丢了。
3. **容错口径**（§4 边界 3）：主题缺失 / 未知 id 回落默认主题，**不报错、不改正文**。

与前端 ``deckSchema.ts`` 的关系：两边读同一套常量（``LIMITS`` / ``BLOCK_TYPES`` /
``MASTER_TYPES`` / ``LAYOUT_TYPES``），由 ``tests/test_documents_slides_schema.py``
与 ``deckSchema.test.ts`` 各自锁住，键集漂移即测试红。
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, NoReturn

from cndb.core.errors import BadRequestError

#: deck 格式标识（与前端 `deckSchema.ts::DECK_KIND` 同值）
DECK_KIND = "cndb-slides"
#: 设计空间（16:9 CSS px）：1px = 9525 EMU 的换算只写一处（见 `pptx.py`）
DESIGN_W = 1280
DESIGN_H = 720
#: 默认主题（缺失 / 未知 id 都回落到它，§4 边界 3）
DEFAULT_THEME = "graphite"

#: 主题 id 全集（与前端 `theme.ts::THEMES` 键集一致，6 套）
THEMES: tuple[str, ...] = (
    "graphite",
    "paper",
    "ocean",
    "sunrise",
    "forest",
    "midnight",
)

#: master（页级框架）P0 四种（C3）
MASTER_TYPES: tuple[str, ...] = ("cover", "section", "content", "end")
#: layout（slot 骨架）P0 三种（C3）
LAYOUT_TYPES: tuple[str, ...] = ("title", "split-left", "bullets-only")
#: block P0 八种（C3）
BLOCK_TYPES: tuple[str, ...] = (
    "text",
    "bullets",
    "image",
    "tableRef",
    "chartRef",
    "quote",
    "code",
    "kpi",
)
#: `overrides` 允许的维度（C3：不给 xywh）
OVERRIDE_KEYS: tuple[str, ...] = ("gap", "align", "emphasis")

#: 上限（D13）
MAX_SLIDES = 100
MAX_BLOCKS_PER_SLIDE = 40
MAX_TEXT_LEN = 2000

#: block 内禁止出现的键（C2 / I1）：一旦允许写坐标或原始样式，换主题就会破版
FORBIDDEN_BLOCK_KEYS: tuple[str, ...] = (
    "x",
    "y",
    "width",
    "height",
    "left",
    "top",
    "right",
    "bottom",
    "style",
    "className",
    "html",
    "raw",
    "dangerouslySetInnerHTML",
)

#: 各 block 类型必填的文本字段（用于「禁项之外还得有内容」的判定）
_REQUIRED_TEXT: dict[str, tuple[str, ...]] = {
    "text": ("text",),
    "bullets": ("items",),
    "image": ("assetKey",),
    "tableRef": ("tableId",),
    "chartRef": ("chart",),
    "quote": ("quote",),
    "code": ("code",),
    "kpi": ("label", "value"),
}


@dataclass(frozen=True)
class DeckSummary:
    """通过校验后的轻量摘要（调用方据此决定是否还要继续处理）."""

    theme: str
    slide_count: int
    block_count: int


def _fail(message: str, code: str = "slides_invalid_deck") -> NoReturn:
    """抛 400。返回类型用 ``NoReturn`` 而不是 ``None``：让类型检查知道调用点之后不可达。"""
    raise BadRequestError(message, code=code)


def parse_deck(content: str | None) -> dict[str, Any]:
    """把正文解析成 deck dict；解析失败 / 根不是对象 → 400."""
    try:
        payload = json.loads(content or "")
    except (ValueError, TypeError):
        _fail("演示文稿正文不是合法 JSON")
    if not isinstance(payload, dict):
        _fail("演示文稿正文的根必须是对象")
    return payload


def _check_tokens(payload: dict[str, Any]) -> tuple[str, list[dict[str, Any]]]:
    if payload.get("kind") != DECK_KIND:
        _fail(f"演示文稿正文必须带 kind={DECK_KIND}")
    theme = payload.get("theme")
    # 容错（§4 边界 3）：缺失 / 未知回落默认主题，不报错、不改正文
    if not isinstance(theme, str) or theme not in THEMES:
        theme = DEFAULT_THEME
    size = payload.get("size")
    if not isinstance(size, dict) or size.get("w") != DESIGN_W or size.get("h") != DESIGN_H:
        _fail(f"演示文稿设计空间必须是 {DESIGN_W}×{DESIGN_H}")
    slides = payload.get("slides")
    if not isinstance(slides, list):
        _fail("演示文稿必须带 slides 数组")
    if len(slides) > MAX_SLIDES:
        _fail(f"演示文稿最多 {MAX_SLIDES} 页，当前 {len(slides)} 页")
    return theme, slides


def _check_slide(index: int, slide: Any) -> int:
    where = f"第 {index + 1} 页"
    if not isinstance(slide, dict):
        _fail(f"{where}必须是对象")
    if slide.get("master") not in MASTER_TYPES:
        _fail(f"{where}的 master 不在 {list(MASTER_TYPES)} 内")
    if slide.get("layout") not in LAYOUT_TYPES:
        _fail(f"{where}的 layout 不在 {list(LAYOUT_TYPES)} 内")
    blocks = slide.get("blocks")
    if not isinstance(blocks, list):
        _fail(f"{where}必须带 blocks 数组")
    if len(blocks) > MAX_BLOCKS_PER_SLIDE:
        _fail(f"{where}最多 {MAX_BLOCKS_PER_SLIDE} 个内容块，当前 {len(blocks)} 个")
    overrides = slide.get("overrides")
    if overrides is not None:
        if not isinstance(overrides, dict):
            _fail(f"{where}的 overrides 必须是对象")
        unknown = [key for key in overrides if key not in OVERRIDE_KEYS]
        if unknown:
            _fail(f"{where}的 overrides 只支持 {list(OVERRIDE_KEYS)}，收到 {unknown}")
    notes = slide.get("notes")
    if isinstance(notes, str) and len(notes) > MAX_TEXT_LEN:
        _fail(f"{where}的讲稿超过 {MAX_TEXT_LEN} 字")
    return len(blocks)


def _check_block(where: str, block: Any) -> None:
    if not isinstance(block, dict):
        _fail(f"{where}的内容块必须是对象")
    forbidden = [key for key in FORBIDDEN_BLOCK_KEYS if key in block]
    if forbidden:
        # C2 的可执行形态：block 只声明内容 + slot，不得带几何或原始样式
        _fail(f"{where}的内容块不允许出现 {forbidden}（版式由布局求解器决定）")
    block_type = block.get("type")
    if block_type not in BLOCK_TYPES:
        _fail(f"{where}的内容块 type 不在 {list(BLOCK_TYPES)} 内")
    slot = block.get("slot")
    if not isinstance(slot, str) or not slot.strip():
        _fail(f"{where}的内容块必须声明 slot")
    for field in _REQUIRED_TEXT.get(str(block_type), ()):
        if field not in block:
            _fail(f"{where}的 {block_type} 块缺少 {field}")
    for key, value in block.items():
        if isinstance(value, str) and len(value) > MAX_TEXT_LEN:
            _fail(f"{where}的内容块字段 {key} 超过 {MAX_TEXT_LEN} 字")


def validate_deck(content: str | None) -> DeckSummary:
    """写入口校验：合法返回摘要，非法抛 400（``BadRequestError``）."""
    payload = parse_deck(content)
    theme, slides = _check_tokens(payload)
    block_total = 0
    for index, slide in enumerate(slides):
        block_total += _check_slide(index, slide)
        for block in slide["blocks"]:
            _check_block(f"第 {index + 1} 页", block)
    return DeckSummary(theme=theme, slide_count=len(slides), block_count=block_total)


def validate_layout_tree(tree: Any, deck: dict[str, Any]) -> None:
    """导出上传的 LayoutTree 校验（C8）：只验结构，不重算几何.

    必过项：page 数与 deck 一致、每页元素坐标/尺寸在页内、字号为正、blockId 都属于
    该页的 block 集合。任一不符 → 400 ``layout_mismatch``（不猜、不修正）。
    """
    if not isinstance(tree, dict):
        _fail("缺少布局数据（laydown tree）", code="layout_mismatch")
    size = tree.get("size")
    if not isinstance(size, dict) or size.get("w") != DESIGN_W or size.get("h") != DESIGN_H:
        _fail("布局数据的设计空间与 deck 不一致", code="layout_mismatch")
    pages = tree.get("slides")
    if not isinstance(pages, list):
        _fail("布局数据缺少 slides 数组", code="layout_mismatch")
    deck_slides = deck.get("slides") or []
    if len(pages) != len(deck_slides):
        _fail(
            f"布局数据页数（{len(pages)}）与 deck 页数（{len(deck_slides)}）不一致",
            code="layout_mismatch",
        )
    for index, page in enumerate(pages):
        if not isinstance(page, dict):
            _fail(f"第 {index + 1} 页布局数据必须是对象", code="layout_mismatch")
        elements = page.get("elements")
        if not isinstance(elements, list):
            _fail(f"第 {index + 1} 页布局数据缺少 elements 数组", code="layout_mismatch")
        allowed_ids = {block.get("id") for block in (deck_slides[index].get("blocks") or []) if isinstance(block, dict)}
        for element in elements:
            if not isinstance(element, dict):
                _fail(f"第 {index + 1} 页的元素必须是对象", code="layout_mismatch")
            frame = element.get("frame")
            if not isinstance(frame, dict):
                _fail(f"第 {index + 1} 页的元素缺少 frame", code="layout_mismatch")
            try:
                x = float(frame["x"])
                y = float(frame["y"])
                w = float(frame["w"])
                h = float(frame["h"])
            except (KeyError, TypeError, ValueError):
                _fail(f"第 {index + 1} 页的元素 frame 必须含数值 x/y/w/h", code="layout_mismatch")
            if w <= 0 or h <= 0 or x < 0 or y < 0 or x + w > DESIGN_W + 1 or y + h > DESIGN_H + 1:
                _fail(f"第 {index + 1} 页的元素超出页面范围", code="layout_mismatch")
            block_id = element.get("blockId")
            if allowed_ids and block_id not in allowed_ids:
                _fail(f"第 {index + 1} 页的元素 blockId 不在 deck 内", code="layout_mismatch")
            font_size = element.get("fontSize")
            if font_size is not None and float(font_size) <= 0:
                _fail(f"第 {index + 1} 页的元素字号必须为正", code="layout_mismatch")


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
    "parse_deck",
    "validate_deck",
    "validate_layout_tree",
]
