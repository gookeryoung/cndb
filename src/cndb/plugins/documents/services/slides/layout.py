"""演示文稿布局求解器的 Python 镜像（ADR 0254 C8 / P3 / H119）.

**为什么有第二份实现**：P3 的无头导出（没有浏览器的环境）必须在服务端求解布局，
否则 `png` 只能依赖前端快照。两份实现由**同一批 golden fixtures 对拍、容差 0**：

- 输入：`__fixtures__/layout/expected.json` 由前端生成；
- 校验：`tests/test_documents_slides_layout.py` 读同一份文件逐元素比对。

算法与常量与前端 `slidesLayout.ts` 逐条对应（master 安全区 / slot 权重 / 块间距 /
字号角色 / 覆盖维度）。改一侧必须同时改另一侧，否则测试必红。

三条硬口径（与 TS 版一致）：
1. **纯函数**：零 IO、零随机；同一 deck + 同一主题 → 逐字节同一结果；
2. **坐标为整数**：取整一律 `round_half_up`（JS `Math.round` 对正数的语义），
   **禁止**内置 `round()`（银行家舍入会让两侧差 1px）；
3. **与字体无关**：字号来自主题字号阶，不测量文本宽度做自适应。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from cndb.plugins.documents.services.slides.spec_constants import (
    BLOCK_GAP,
    BLOCK_RENDER,
    DESIGN_H,
    DESIGN_W,
    INSETS,
    LAYOUTS,
    resolve_align,
    resolve_emphasis_scale,
    resolve_gap_scale,
)
from cndb.plugins.documents.services.slides.themes import (
    FONT_ROLE,
    SlideTheme,
    density_scale,
    resolve_theme,
)


def round_half_up(value: float) -> int:
    """取整口径：``floor(x + 0.5)``（等价 JS ``Math.round`` 对正数；不是银行家舍入）."""
    return int(value + 0.5) if value >= 0 else -int(-value + 0.5)


@dataclass(frozen=True)
class Frame:
    """元素框（整数 px，原点在图左上角）."""

    x: int
    y: int
    w: int
    h: int

    def to_dict(self) -> dict[str, int]:
        return {"x": self.x, "y": self.y, "w": self.w, "h": self.h}


@dataclass(frozen=True)
class LayoutElement:
    """一页里的一个元素：几何 + **最终**字号 / 行高 / 颜色 / 对齐 + 载荷."""

    block_id: str
    kind: str
    frame: Frame
    font_size: int
    line_height: float
    color: str
    align: str
    payload: Any

    def to_dict(self) -> dict[str, Any]:
        return {
            "blockId": self.block_id,
            "kind": self.kind,
            "frame": self.frame.to_dict(),
            "fontSize": self.font_size,
            "lineHeight": self.line_height,
            "color": self.color,
            "align": self.align,
            "payload": self.payload,
        }


@dataclass(frozen=True)
class LayoutPage:
    """一页."""

    id: str
    master: str
    layout: str
    background: str
    elements: tuple[LayoutElement, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "master": self.master,
            "layout": self.layout,
            "background": self.background,
            "elements": [element.to_dict() for element in self.elements],
        }


@dataclass(frozen=True)
class SlideLayoutTree:
    """整份 deck 的布局结果（与前端 `SlideLayoutTree` 同形）."""

    size: dict[str, int]
    theme: dict[str, Any]
    slides: tuple[LayoutPage, ...] = field(default_factory=tuple)

    def to_dict(self) -> dict[str, Any]:
        return {
            "size": self.size,
            "theme": self.theme,
            "slides": [page.to_dict() for page in self.slides],
        }


def _payload_of(block: dict[str, Any]) -> Any:
    """内容载荷：只搬运语义字段，不带几何 / 样式（与前端 `payloadOf` 逐分支对应）."""
    block_type = block.get("type")
    if block_type == "bullets":
        return {"items": list(block.get("items") or [])}
    if block_type == "quote":
        return {"quote": block.get("quote") or block.get("text") or ""}
    if block_type == "code":
        return {"code": block.get("code") or block.get("text") or ""}
    if block_type == "kpi":
        return {"label": block.get("label") or "", "value": block.get("value") or ""}
    if block_type == "image":
        return {"assetKey": block.get("assetKey") or "", "alt": block.get("alt") or ""}
    if block_type == "tableRef":
        return {"tableId": block.get("tableId")}
    if block_type == "chartRef":
        return {"chart": block.get("chart")}
    return {"text": block.get("text") or ""}


def _role_of(slot_name: str, block_type: str) -> str:
    """字号角色：**由 slot 决定**（标题槽用 pageTitle / 副标题槽用 subheading），
    其余回落到 block 类型自带的角色（与前端 `toElement` 同口径）。
    """
    if slot_name == "title":
        return "pageTitle"
    if slot_name == "subtitle":
        return "subheading"
    return BLOCK_RENDER.get(block_type, BLOCK_RENDER["text"])["role"]


def _group_by_slot(blocks: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    groups: dict[str, list[dict[str, Any]]] = {}
    for block in blocks:
        groups.setdefault(str(block.get("slot") or ""), []).append(block)
    return groups


def _to_element(
    block: dict[str, Any],
    frame: Frame,
    theme: SlideTheme,
    align: str,
    emphasis: float,
    slot_name: str,
) -> LayoutElement:
    render = BLOCK_RENDER.get(str(block.get("type") or ""), BLOCK_RENDER["text"])
    role = _role_of(slot_name, str(block.get("type") or ""))
    base_size = theme.font_sizes[FONT_ROLE[role]]
    scale = emphasis if role in ("pageTitle", "heading", "subheading") else 1.0
    font_size = round_half_up(base_size * scale)
    if render["kind"] == "kpi":
        color = theme.brand
    elif block.get("type") == "quote":
        color = theme.muted
    else:
        color = theme.text
    return LayoutElement(
        block_id=str(block.get("id") or ""),
        kind=render["kind"],
        frame=frame,
        font_size=font_size,
        line_height=1.5 if render["kind"] == "bullets" else 1.35,
        color=color,
        align=align,
        payload=_payload_of(block),
    )


def layout_page(page: dict[str, Any], theme: SlideTheme) -> LayoutPage:
    """一页求解：master 安全区 → layout slot 骨架 → block 顺序堆叠."""
    master = str(page.get("master") or "content")
    insets = INSETS.get(master, INSETS["content"])
    layout_name = str(page.get("layout") or "bullets-only")
    slots = LAYOUTS.get(layout_name, LAYOUTS["bullets-only"])
    overrides = page.get("overrides") or {}
    align = resolve_align(overrides)
    gaps = BLOCK_GAP * density_scale(theme) * resolve_gap_scale(overrides)
    emphasis = resolve_emphasis_scale(overrides)

    area_x = float(insets["left"])
    area_y = float(insets["top"])
    area_w = float(DESIGN_W - insets["left"] - insets["right"])
    area_h = float(DESIGN_H - insets["top"] - insets["bottom"] - insets["footer"])

    blocks = [block for block in (page.get("blocks") or []) if isinstance(block, dict)]
    groups = _group_by_slot(blocks)

    ordered_slots = [slot["name"] for slot in slots]
    orphans = [block for block in blocks if str(block.get("slot") or "") not in ordered_slots]
    if orphans:
        body_slot = next((slot["name"] for slot in slots if slot["name"] == "body"), slots[-1]["name"])
        groups[body_slot] = [*groups.get(body_slot, []), *orphans]

    total_weight = sum(slot["weight"] for slot in slots)
    total_gaps = gaps * max(len(slots) - 1, 0)
    usable_h = area_h - total_gaps

    elements: list[LayoutElement] = []
    cursor_y = area_y
    for slot in slots:
        slot_h = (usable_h * slot["weight"]) / total_weight
        slot_blocks = groups.get(slot["name"], [])
        if slot_blocks:
            usable = slot_h - gaps * max(len(slot_blocks) - 1, 0)
            block_h = usable / len(slot_blocks)
            for index, block in enumerate(slot_blocks):
                frame = Frame(
                    x=round_half_up(area_x),
                    y=round_half_up(cursor_y + index * (block_h + gaps)),
                    w=round_half_up(area_w),
                    h=round_half_up(block_h),
                )
                elements.append(_to_element(block, frame, theme, align, emphasis, slot["name"]))
        cursor_y += slot_h + gaps

    return LayoutPage(
        id=str(page.get("id") or ""),
        master=master,
        layout=layout_name,
        background=theme.surface,
        elements=tuple(elements),
    )


def layout_deck(deck: dict[str, Any], theme_id: str | None = None) -> SlideLayoutTree:
    """整份 deck 求解（唯一入口；与前端 `layoutDeck` 逐条对应）."""
    theme = resolve_theme(theme_id or deck.get("theme"))
    slides = [layout_page(page, theme) for page in (deck.get("slides") or []) if isinstance(page, dict)]
    return SlideLayoutTree(
        size={"w": DESIGN_W, "h": DESIGN_H},
        theme={
            "id": theme.id,
            "headingFont": theme.heading_font,
            "bodyFont": theme.body_font,
            "colors": theme.colors(),
        },
        slides=tuple(slides),
    )


__all__ = [
    "Frame",
    "LayoutElement",
    "LayoutPage",
    "SlideLayoutTree",
    "layout_deck",
    "layout_page",
    "round_half_up",
]
