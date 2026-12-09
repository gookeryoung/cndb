"""演示文稿主题 token 的 Python 镜像（ADR 0254 C4 / P3）.

**与前端 `slides/theme.ts` 逐值对应**：键集与取值都由
`__fixtures__/layout/themes.json` 钉住（该文件由 TS 侧生成、两侧测试各读一遍），
所以任何一侧改色 / 改字号而不改另一侧，必然有一侧测试红。

为什么需要镜像：P3 的无头导出（无浏览器）要在服务端求布局并出图，而布局需要
主题的字号阶与密度。这不是「第二套主题」，而是同一份 token 的跨语言副本。
"""

from __future__ import annotations

from dataclasses import dataclass

#: 字号阶的具名下标（与前端 `FONT_ROLE` 同序，**不要在别处写魔数**）
FONT_ROLE = {
    "pageTitle": 0,
    "subtitle": 1,
    "heading": 2,
    "subheading": 3,
    "body": 4,
    "bullet": 5,
    "caption": 6,
    "footer": 7,
}


@dataclass(frozen=True)
class SlideTheme:
    """一套主题：色板 + 字体对 + 字号阶 + 圆角 + 密度."""

    id: str
    label: str
    dark: bool
    surface: str
    surface_alt: str
    text: str
    muted: str
    brand: str
    accent2: str
    accent3: str
    accent4: str
    accent5: str
    accent6: str
    border: str
    heading_font: str
    body_font: str
    font_sizes: tuple[int, ...]
    radius: int
    density: str

    def colors(self) -> dict[str, str]:
        """导出端用的色板字典（键与前端 `theme.colors` 同名）."""
        return {
            "surface": self.surface,
            "surfaceAlt": self.surface_alt,
            "text": self.text,
            "muted": self.muted,
            "brand": self.brand,
            "accent2": self.accent2,
            "accent3": self.accent3,
            "accent4": self.accent4,
            "accent5": self.accent5,
            "accent6": self.accent6,
            "border": self.border,
        }


_SANS = "'Inter Variable', 'Inter', system-ui, sans-serif"
_SERIF = "'Source Serif 4', Georgia, serif"

THEMES: dict[str, SlideTheme] = {
    "graphite": SlideTheme(
        id="graphite",
        label="石墨（默认）",
        dark=False,
        surface="#FFFFFF",
        surface_alt="#F4F5F7",
        text="#17181A",
        muted="#6E7276",
        brand="#2F6FEB",
        accent2="#E48B3C",
        accent3="#3DA57A",
        accent4="#B455A0",
        accent5="#4AA8C8",
        accent6="#C9A227",
        border="#DDE1E7",
        heading_font=_SANS,
        body_font=_SANS,
        font_sizes=(54, 28, 36, 24, 20, 18, 14, 12),
        radius=8,
        density="normal",
    ),
    "paper": SlideTheme(
        id="paper",
        label="纸张",
        dark=False,
        surface="#FBFAF5",
        surface_alt="#F2EFE6",
        text="#26221C",
        muted="#6E6659",
        brand="#8E2318",
        accent2="#B4682A",
        accent3="#4C7A4A",
        accent4="#6B5B95",
        accent5="#3E7C8C",
        accent6="#A8842C",
        border="#D8D2C1",
        heading_font=_SERIF,
        body_font=_SERIF,
        font_sizes=(52, 26, 34, 22, 19, 17, 14, 12),
        radius=2,
        density="airy",
    ),
    "ocean": SlideTheme(
        id="ocean",
        label="海洋",
        dark=False,
        surface="#F3FAFD",
        surface_alt="#E3F2F8",
        text="#10262E",
        muted="#4E6B75",
        brand="#0E7490",
        accent2="#1E9E8A",
        accent3="#3B82C4",
        accent4="#7C6FC4",
        accent5="#D97706",
        accent6="#0F766E",
        border="#C9E2EA",
        heading_font=_SANS,
        body_font=_SANS,
        font_sizes=(56, 28, 36, 24, 20, 18, 14, 12),
        radius=12,
        density="normal",
    ),
    "sunrise": SlideTheme(
        id="sunrise",
        label="日出",
        dark=False,
        surface="#FFFBF5",
        surface_alt="#FEEDD8",
        text="#2A1F17",
        muted="#7A6250",
        brand="#C2410C",
        accent2="#E48B3C",
        accent3="#9A6700",
        accent4="#9D4E7C",
        accent5="#4E7C6B",
        accent6="#B45309",
        border="#F0DCC2",
        heading_font=_SANS,
        body_font=_SANS,
        font_sizes=(58, 28, 36, 24, 20, 18, 14, 12),
        radius=16,
        density="airy",
    ),
    "forest": SlideTheme(
        id="forest",
        label="森林",
        dark=False,
        surface="#F6FAF6",
        surface_alt="#E6F1E6",
        text="#16241A",
        muted="#4F6B52",
        brand="#2F7D46",
        accent2="#7C9A2F",
        accent3="#3E7C8C",
        accent4="#9A6B2F",
        accent5="#6B5B95",
        accent6="#2F7D6B",
        border="#CFE3CF",
        heading_font=_SANS,
        body_font=_SANS,
        font_sizes=(54, 28, 36, 24, 20, 18, 14, 12),
        radius=10,
        density="normal",
    ),
    "midnight": SlideTheme(
        id="midnight",
        label="午夜",
        dark=True,
        surface="#131A24",
        surface_alt="#1C2531",
        text="#F2F5F9",
        muted="#9AA7B6",
        brand="#5B9CFF",
        accent2="#F0A45C",
        accent3="#4FD1A5",
        accent4="#D48AD4",
        accent5="#5EC8E0",
        accent6="#E8C468",
        border="#2B3644",
        heading_font=_SANS,
        body_font=_SANS,
        font_sizes=(56, 28, 36, 24, 20, 18, 14, 12),
        radius=12,
        density="compact",
    ),
}

#: 主题 id 全集（顺序与前端 `THEME_IDS` 一致）
THEME_IDS: tuple[str, ...] = tuple(THEMES)

DEFAULT_THEME_ID = "graphite"


def resolve_theme(theme_id: str | None) -> SlideTheme:
    """取主题；未知 id 回落默认（与前端 `resolveTheme` 同口径，不报错）."""
    if theme_id and theme_id in THEMES:
        return THEMES[theme_id]
    return THEMES[DEFAULT_THEME_ID]


def density_scale(theme: SlideTheme) -> float:
    """密度 → 间距倍率（块间距的唯一来源，与前端 `densityScale` 同值）."""
    if theme.density == "compact":
        return 0.85
    if theme.density == "airy":
        return 1.25
    return 1.0


__all__ = [
    "DEFAULT_THEME_ID",
    "FONT_ROLE",
    "THEMES",
    "THEME_IDS",
    "SlideTheme",
    "density_scale",
    "resolve_theme",
]
