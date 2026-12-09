"""布局常量的 Python 镜像（ADR 0254 C3 / P3）.

与前端 `slidesLayout.ts` 的 `INSETS` / `LAYOUTS` / `BLOCK_GAP` / `BLOCK_RENDER` /
覆盖维度解析**逐值对应**。单独成模块的理由：这些常量既要被求解器（`layout.py`）
用，也要被「常量漂移守卫」测试单独比对，混在算法文件里不好定位。

改动规则：任何一侧改了这里的数值，**必须**同提交改前端并把
`__fixtures__/layout/expected.json` 重新生成，否则对拍测试必红。
"""

from __future__ import annotations

from typing import Any

#: 设计空间（16:9 CSS px）
DESIGN_W = 1280
DESIGN_H = 720

#: master 安全区：四周留白 + 页脚占位（与前端 `INSETS` 同值）
INSETS: dict[str, dict[str, int]] = {
    "cover": {"top": 96, "right": 120, "bottom": 120, "left": 120, "footer": 64},
    "section": {"top": 120, "right": 120, "bottom": 120, "left": 120, "footer": 64},
    "content": {"top": 72, "right": 88, "bottom": 96, "left": 88, "footer": 56},
    "end": {"top": 120, "right": 120, "bottom": 120, "left": 120, "footer": 64},
}

#: layout 的 slot 骨架：(名称, 高度权重) 顺序即声明顺序（与前端 `LAYOUTS` 同值）
LAYOUTS: dict[str, tuple[dict[str, Any], ...]] = {
    "title": (
        {"name": "title", "weight": 3},
        {"name": "subtitle", "weight": 1.4},
    ),
    "split-left": (
        {"name": "title", "weight": 1.2},
        {"name": "body", "weight": 3},
        {"name": "aside", "weight": 2},
    ),
    "bullets-only": (
        {"name": "title", "weight": 1},
        {"name": "body", "weight": 4},
    ),
}

#: 块间距基准（px，乘主题密度与 overrides.gap 倍率）
BLOCK_GAP = 20.0

#: block 类型 → 元素类型 + 字号角色（与前端 `BLOCK_RENDER` 同值）
BLOCK_RENDER: dict[str, dict[str, str]] = {
    "text": {"kind": "text", "role": "body"},
    "bullets": {"kind": "bullets", "role": "bullet"},
    "image": {"kind": "image", "role": "caption"},
    "tableRef": {"kind": "table", "role": "caption"},
    "chartRef": {"kind": "chart", "role": "caption"},
    "quote": {"kind": "quote", "role": "heading"},
    "code": {"kind": "code", "role": "body"},
    "kpi": {"kind": "kpi", "role": "pageTitle"},
}

#: `overrides` 允许的维度（不给 xywh）
OVERRIDE_ALIGN = "align"
OVERRIDE_GAP = "gap"
OVERRIDE_EMPHASIS = "emphasis"
OVERRIDE_KEYS: tuple[str, ...] = (OVERRIDE_GAP, OVERRIDE_ALIGN, OVERRIDE_EMPHASIS)

#: 对齐取值（非法回落 left）
ALIGN_VALUES: tuple[str, ...] = ("left", "center", "right")


def resolve_align(overrides: dict[str, Any] | None) -> str:
    """overrides.align → 对齐；非法 / 缺失回落 ``left``（与前端 `resolveAlign` 同口径）."""
    value = (overrides or {}).get(OVERRIDE_ALIGN)
    return value if value in ("center", "right") else "left"


def resolve_emphasis_scale(overrides: dict[str, Any] | None) -> float:
    """overrides.emphasis → 字号倍率（只放大标题类，正文不受影响）."""
    value = (overrides or {}).get(OVERRIDE_EMPHASIS)
    if value == "high":
        return 1.12
    if value == "low":
        return 0.92
    return 1.0


def resolve_gap_scale(overrides: dict[str, Any] | None) -> float:
    """overrides.gap → 间距倍率."""
    value = (overrides or {}).get(OVERRIDE_GAP)
    if value == "sm":
        return 0.7
    if value == "lg":
        return 1.5
    return 1.0


__all__ = [
    "ALIGN_VALUES",
    "BLOCK_GAP",
    "BLOCK_RENDER",
    "DESIGN_H",
    "DESIGN_W",
    "INSETS",
    "LAYOUTS",
    "OVERRIDE_ALIGN",
    "OVERRIDE_EMPHASIS",
    "OVERRIDE_GAP",
    "OVERRIDE_KEYS",
    "resolve_align",
    "resolve_emphasis_scale",
    "resolve_gap_scale",
]
