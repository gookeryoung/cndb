"""思维导图渲染样式（ADR 0258 P2 / I3 / I4 / I7 / H124）.

与前端 ``components/Document/mindmapTheme.ts`` 逐条对应：

- 样式 id 集合、逐档色值、``paper`` / ``edge`` / ``radius`` / ``rootEmphasis`` 完全相等；
- 解析容错口径相同（取第一条合法指令行，未知 id 视为不存在）；
- 分支档位口径相同（根 = ``root`` 档，一级第 i 个分支 0-based 取 ``i % 6``）。

**两份实现的裁判是同一份 fixture**：``frontend/src/components/Document/__fixtures__/mindmapTheme/palettes.json``
被本模块的测试与 TS 单测同时读取，差异即缺陷（H124）。

**导出侧没有 CSS 变量**（D8 / I7）：``auto`` 与 ``midnight`` 一律解析为 ``classic``
（打印介质），并记录 ``theme-print-fallback`` 降级原因，由路由写进 ``X-Export-Degraded``。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

THEME_AUTO = "auto"
THEME_CLASSIC = "classic"
THEME_OCEAN = "ocean"
THEME_FOREST = "forest"
THEME_SUNSET = "sunset"
THEME_BERRY = "berry"
THEME_MONO = "mono"
THEME_MIDNIGHT = "midnight"

#: 样式枚举（顺序即面板顺序，``auto`` 在前；与 TS `MINDMAP_THEMES` 同值）
THEMES: tuple[str, ...] = (
    THEME_AUTO,
    THEME_CLASSIC,
    THEME_OCEAN,
    THEME_FOREST,
    THEME_SUNSET,
    THEME_BERRY,
    THEME_MONO,
    THEME_MIDNIGHT,
)

#: 样式 → 中文名（与 TS `MINDMAP_THEME_LABELS` 同值）
THEME_LABELS: dict[str, str] = {
    THEME_AUTO: "跟随主题",
    THEME_CLASSIC: "经典纸面",
    THEME_OCEAN: "深海蓝",
    THEME_FOREST: "自然绿",
    THEME_SUNSET: "暖阳橙",
    THEME_BERRY: "莓果紫",
    THEME_MONO: "极简灰",
    THEME_MIDNIGHT: "暗夜",
}

#: 导出兜底预设（D8 / I7）：没有 CSS 变量，也没有打印可用的深底
PRINT_FALLBACK_THEME = THEME_CLASSIC

#: 导出时**静默**归一到 :data:`PRINT_FALLBACK_THEME` 的样式：``auto`` 是默认值，
#: 归一只是「没有 CSS 变量」的实现细节，不是降级，不得污染 ``X-Export-Degraded``。
EXPORT_ALIASES: frozenset[str] = frozenset({THEME_AUTO})

#: 导出时归一并**记录降级**的样式：用户显式选了暗色纸底，打印不可用（D8 / I6）
PRINT_DEGRADED_THEMES: frozenset[str] = frozenset({THEME_MIDNIGHT})

#: 分支档数（与 Mermaid ``cScale0..5`` 对齐）
LEVEL_COUNT = 6

_THEME_DIRECTIVE_RE = re.compile(r"^\s*%%\s*cndb:theme=([\w-]+)\s*$")


@dataclass(frozen=True)
class LevelPaint:
    """单档涂装（填充 / 文字 / 描边）."""

    fill: str
    ink: str
    stroke: str

    def to_dict(self) -> dict[str, str]:
        return {"fill": self.fill, "ink": self.ink, "stroke": self.stroke}


@dataclass(frozen=True)
class MindmapPaint:
    """一套样式的完整涂装（与 TS ``MindmapPaint`` 同结构）."""

    paper: str
    root: LevelPaint
    levels: tuple[LevelPaint, ...]
    edge: str
    radius: int
    root_emphasis: bool = True
    #: 连线线形（ADR 0259 C1 / D3）：``None`` = 跟随结构（``auto``，I3 零回归）
    line_shape: str | None = None
    #: 线宽 px，夹取到 [1.0, 2.4]（D7：预览与导出同一口径）
    line_width: float = 1.4
    #: 末端箭头（``none`` 只画线）
    arrow: str = "none"
    #: ``rounded`` 的转角半径 px（其余线形忽略）
    corner_radius: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "paper": self.paper,
            "root": self.root.to_dict(),
            "levels": [level.to_dict() for level in self.levels],
            "edge": self.edge,
            "radius": self.radius,
            "rootEmphasis": self.root_emphasis,
            "lineShape": self.line_shape,
            "lineWidth": self.line_width,
            "arrow": self.arrow,
            "cornerRadius": self.corner_radius,
        }


#: 固定色板（hex 单源，见 H124）。顺序与取值必须与 ``mindmapTheme.ts`` 逐档相等。
_PAINTS: dict[str, MindmapPaint] = {
    THEME_CLASSIC: MindmapPaint(
        paper="#FFFFFF",
        root=LevelPaint("#1F2937", "#FFFFFF", "#1F2937"),
        levels=(
            LevelPaint("#E8EDF3", "#3F5B78", "#3F5B78"),
            LevelPaint("#E6F0EA", "#3D6B4F", "#3D6B4F"),
            LevelPaint("#F3EBE2", "#7A5A32", "#7A5A32"),
            LevelPaint("#EDE8F2", "#5B4A78", "#5B4A78"),
            LevelPaint("#E4EEF1", "#2F6570", "#2F6570"),
            LevelPaint("#F2E9E9", "#7A4A4A", "#7A4A4A"),
        ),
        edge="#8A93A0",
        radius=6,
        line_shape="elbow",
        line_width=1.2,
        arrow="none",
        corner_radius=0,
    ),
    THEME_OCEAN: MindmapPaint(
        paper="#F7FAFC",
        root=LevelPaint("#0F3B5C", "#FFFFFF", "#0F3B5C"),
        levels=(
            LevelPaint("#1B5E8C", "#FFFFFF", "#1B5E8C"),
            LevelPaint("#12726F", "#FFFFFF", "#12726F"),
            LevelPaint("#2A6E9E", "#FFFFFF", "#2A6E9E"),
            LevelPaint("#0E5C74", "#FFFFFF", "#0E5C74"),
            LevelPaint("#3A6BA8", "#FFFFFF", "#3A6BA8"),
            LevelPaint("#155E52", "#FFFFFF", "#155E52"),
        ),
        edge="#2C6E93",
        radius=6,
        line_shape="rounded",
        line_width=2.0,
        arrow="end",
        corner_radius=6,
    ),
    THEME_FOREST: MindmapPaint(
        paper="#FAFCF8",
        root=LevelPaint("#1F4A32", "#FFFFFF", "#1F4A32"),
        levels=(
            LevelPaint("#E4F1E4", "#245C38", "#245C38"),
            LevelPaint("#EAF3DF", "#3F6021", "#3F6021"),
            LevelPaint("#E1F0EC", "#1F5C52", "#1F5C52"),
            LevelPaint("#F0F2DC", "#5A6020", "#5A6020"),
            LevelPaint("#E7EFE9", "#2C5844", "#2C5844"),
            LevelPaint("#DFEDE1", "#1F5A3C", "#1F5A3C"),
        ),
        edge="#4A6B52",
        radius=6,
        line_shape="curve",
        line_width=1.8,
        arrow="none",
        corner_radius=0,
    ),
    THEME_SUNSET: MindmapPaint(
        paper="#FFFBF4",
        root=LevelPaint("#7A3A12", "#FFFFFF", "#7A3A12"),
        levels=(
            LevelPaint("#B4531F", "#FFFFFF", "#B4531F"),
            LevelPaint("#9C3D2A", "#FFFFFF", "#9C3D2A"),
            LevelPaint("#A8621B", "#FFFFFF", "#A8621B"),
            LevelPaint("#8A4A1E", "#FFFFFF", "#8A4A1E"),
            LevelPaint("#9A5A14", "#FFFFFF", "#9A5A14"),
            LevelPaint("#8F3B30", "#FFFFFF", "#8F3B30"),
        ),
        edge="#A0562A",
        radius=6,
        line_shape="curve",
        line_width=2.2,
        arrow="end",
        corner_radius=0,
    ),
    THEME_BERRY: MindmapPaint(
        paper="#FDF9FE",
        root=LevelPaint("#4A2359", "#FFFFFF", "#4A2359"),
        levels=(
            LevelPaint("#F0E7F7", "#4A2359", "#4A2359"),
            LevelPaint("#F7E7EF", "#7A2350", "#7A2350"),
            LevelPaint("#EDE7F9", "#3B2A78", "#3B2A78"),
            LevelPaint("#F9E9F2", "#8A2A5C", "#8A2A5C"),
            LevelPaint("#EFE6F4", "#54296B", "#54296B"),
            LevelPaint("#F4E8EC", "#6B2440", "#6B2440"),
        ),
        edge="#7A4A80",
        radius=10,
        line_shape="curve",
        line_width=2.2,
        arrow="end",
        corner_radius=0,
    ),
    THEME_MONO: MindmapPaint(
        paper="#FFFFFF",
        root=LevelPaint("#1F2937", "#FFFFFF", "#1F2937"),
        levels=(
            LevelPaint("#F2F2F2", "#1F2937", "#1F2937"),
            LevelPaint("#EDEDED", "#1F2937", "#1F2937"),
            LevelPaint("#F5F5F5", "#1F2937", "#1F2937"),
            LevelPaint("#EAEAEA", "#1F2937", "#1F2937"),
            LevelPaint("#F0F0F0", "#1F2937", "#1F2937"),
            LevelPaint("#E8E8E8", "#1F2937", "#1F2937"),
        ),
        edge="#6B7280",
        radius=2,
        line_shape="straight",
        line_width=1.0,
        arrow="none",
        corner_radius=0,
    ),
    THEME_MIDNIGHT: MindmapPaint(
        paper="#0F1115",
        root=LevelPaint("#E6EDF3", "#0F1115", "#E6EDF3"),
        levels=(
            LevelPaint("#1C2431", "#DCE3EC", "#7E8A9C"),
            LevelPaint("#1A2A2A", "#D5E6E0", "#7E8A9C"),
            LevelPaint("#232033", "#E2DCF0", "#7E8A9C"),
            LevelPaint("#2A2118", "#F0E2D2", "#7E8A9C"),
            LevelPaint("#1B2430", "#D8E4F0", "#7E8A9C"),
            LevelPaint("#251C24", "#EEDCE8", "#7E8A9C"),
        ),
        edge="#7E8A9C",
        radius=6,
        line_shape="curve",
        line_width=1.6,
        arrow="none",
        corner_radius=0,
    ),
}

#: 固定色板（不含 ``auto``）—— 镜像测试的比对对象
FIXED_THEMES: tuple[str, ...] = tuple(THEMES[1:])


def resolve_mindmap_theme(code: str | None) -> str:
    """围栏正文 → 样式 id（I3 唯一入口；未知 / 畸形回落 ``auto``）."""

    if not code:
        return THEME_AUTO
    for line in code.split("\n"):
        match = _THEME_DIRECTIVE_RE.match(line)
        if not match:
            continue
        theme = match.group(1).lower()
        if theme not in THEMES:
            continue
        return theme
    return THEME_AUTO


def mindmap_paint(theme: str) -> MindmapPaint:
    """样式 id → 涂装（``auto`` 与未知值回落 ``classic``，因为导出侧无 CSS 变量）."""

    return _PAINTS.get(theme, _PAINTS[PRINT_FALLBACK_THEME])


def export_paint(theme: str) -> tuple[MindmapPaint, str | None]:
    """导出用涂装 + 降级原因（I7 / D8）.

    - ``auto``（默认值）静默归一到 :data:`PRINT_FALLBACK_THEME`，**不记降级**；
    - ``midnight`` 归一到打印预设并返回 ``"theme-print-fallback"``（显式选了深底，
      打印不可用，属真实降级，I6 要求必报）；
    - 其余样式原样返回 ``None``。
    """

    if theme in PRINT_DEGRADED_THEMES:
        return _PAINTS[PRINT_FALLBACK_THEME], "theme-print-fallback"
    if theme in EXPORT_ALIASES or theme not in _PAINTS:
        return _PAINTS[PRINT_FALLBACK_THEME], None
    return mindmap_paint(theme), None


def paint_level(paint: MindmapPaint, branch_index: int) -> LevelPaint:
    """分支下标 → 档位（I2）：根（``-1``）取 ``root``，一级第 i 个取 ``levels[i % 6]``."""

    if branch_index < 0:
        return paint.root
    return paint.levels[branch_index % len(paint.levels)]


def branch_index_of(node_id: str) -> int:
    """布局节点 id → 分支下标（与 TS ``branchIndexOf`` 同口径）."""

    parts = node_id.split(".")
    if len(parts) < 2:
        return -1
    try:
        return int(parts[1])
    except ValueError:
        return -1


__all__ = [
    "EXPORT_ALIASES",
    "FIXED_THEMES",
    "LEVEL_COUNT",
    "PRINT_DEGRADED_THEMES",
    "PRINT_FALLBACK_THEME",
    "THEMES",
    "THEME_LABELS",
    "LevelPaint",
    "MindmapPaint",
    "branch_index_of",
    "export_paint",
    "mindmap_paint",
    "paint_level",
    "resolve_mindmap_theme",
]
