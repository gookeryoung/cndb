"""思维导图渲染样式（ADR 0258 P2 / I2–I4 / I7 / H124）.

四组断言，与 ``frontend/src/components/Document/mindmapTheme.test.ts`` 一一对应：

1. **色板单源（I4 / H124）**：读同一份 fixture
   ``frontend/src/components/Document/__fixtures__/mindmapTheme/palettes.json``，
   逐档比对 ``theme.py`` 的取值 —— 两侧差异即缺陷。
2. **可读性门槛（I6）**：8 套 × 根档 + 6 分支档的对比度下限。
3. **解析单一入口（I3）**：合法值命中、未知值回落 ``auto``、重复行取第一条合法行。
4. **导出归一（I7 / D8）**：``auto`` / ``midnight`` → ``classic`` + 降级原因。
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from cndb.plugins.documents.services.mindmap.theme import (
    FIXED_THEMES,
    LEVEL_COUNT,
    PRINT_FALLBACK_THEME,
    THEME_LABELS,
    THEMES,
    branch_index_of,
    export_paint,
    mindmap_paint,
    paint_level,
    resolve_mindmap_theme,
)

FIXTURE = (
    Path(__file__).resolve().parent.parent
    / "frontend"
    / "src"
    / "components"
    / "Document"
    / "__fixtures__"
    / "mindmapTheme"
    / "palettes.json"
)


def _fixture() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))["themes"]


def _luminance(hex_color: str) -> float:
    """WCAG 相对亮度（与 TS `luminance` 逐值一致）."""

    value = int(hex_color[1:], 16)
    channels = []
    for shift in (16, 8, 0):
        channel = ((value >> shift) & 0xFF) / 255
        channels.append(channel / 12.92 if channel <= 0.03928 else ((channel + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def _contrast(a: str, b: str) -> float:
    hi, lo = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


# ── 1. 色板单源 ─────────────────────────────────────────


def test_fixture_exists() -> None:
    assert FIXTURE.is_file(), f"缺对拍裁判：{FIXTURE}"


def test_theme_ids_match_fixture() -> None:
    assert sorted(_fixture()) == sorted(FIXED_THEMES)


def test_palette_matches_fixture_per_level() -> None:
    fixture = _fixture()
    for theme in FIXED_THEMES:
        want = fixture[theme]
        assert mindmap_paint(theme).to_dict() == want, f"{theme} 与 fixture 不一致"


def test_each_theme_has_six_branch_levels() -> None:
    for theme in FIXED_THEMES:
        assert len(mindmap_paint(theme).levels) == LEVEL_COUNT


def test_theme_enum_and_labels_cover_all() -> None:
    assert THEMES[0] == "auto"
    assert sorted(THEME_LABELS) == sorted(THEMES)


# ── 2. 可读性门槛 ───────────────────────────────────────


def test_contrast_floors() -> None:
    failures: list[str] = []
    for theme in FIXED_THEMES:
        paint = mindmap_paint(theme)
        levels = [("root", paint.root), *[(f"level{i}", lv) for i, lv in enumerate(paint.levels)]]
        for name, level in levels:
            ink_on_fill = _contrast(level.ink, level.fill)
            visible = max(_contrast(level.fill, paint.paper), _contrast(level.stroke, paint.paper))
            if ink_on_fill < 4.5:
                failures.append(f"{theme}.{name} ink/fill {ink_on_fill:.2f}")
            if visible < 1.35:
                failures.append(f"{theme}.{name} visible {visible:.2f}")
        edge_on_paper = _contrast(paint.edge, paint.paper)
        if edge_on_paper < 1.35:
            failures.append(f"{theme}.edge {edge_on_paper:.2f}")
    assert failures == []


def test_measured_baseline_not_degraded() -> None:
    """实测最低值不劣于 ADR §4.3 记录的基线（回归护栏）."""

    inks: list[float] = []
    visibilities: list[float] = []
    edges: list[float] = []
    for theme in FIXED_THEMES:
        paint = mindmap_paint(theme)
        for level in (paint.root, *paint.levels):
            inks.append(_contrast(level.ink, level.fill))
            visibilities.append(max(_contrast(level.fill, paint.paper), _contrast(level.stroke, paint.paper)))
        edges.append(_contrast(paint.edge, paint.paper))
    assert min(inks) >= 4.74
    assert min(visibilities) >= 1.09
    assert min(edges) >= 3.1


# ── 3. 解析单一入口 ─────────────────────────────────────


@pytest.mark.parametrize("code", [None, "", "mindmap\n  root((x))"])
def test_missing_directive_is_auto(code: str | None) -> None:
    assert resolve_mindmap_theme(code) == "auto"


@pytest.mark.parametrize("theme", THEMES)
def test_all_themes_recognised(theme: str) -> None:
    assert resolve_mindmap_theme(f"mindmap\n%% cndb:theme={theme}\n  root") == theme


def test_coexists_with_kind_directive() -> None:
    code = "mindmap\n%% cndb:type=orgchart\n%% cndb:theme=ocean\n  root((x))\n    客户"
    assert resolve_mindmap_theme(code) == "ocean"


@pytest.mark.parametrize(
    ("code", "expected"),
    [
        ("mindmap\n%% cndb:theme=neon\n  root", "auto"),
        ("mindmap\n%% cndb:theme=\n  root", "auto"),
        ("mindmap\n%% cndb:theme=OCEAN\n  root", "ocean"),
        ("mindmap\n%% 只是注释\n  root", "auto"),
    ],
)
def test_malformed_falls_back(code: str, expected: str) -> None:
    assert resolve_mindmap_theme(code) == expected


def test_first_valid_directive_wins() -> None:
    code = "mindmap\n%% cndb:theme=neon\n%% cndb:theme=forest\n%% cndb:theme=ocean\n  root"
    assert resolve_mindmap_theme(code) == "forest"


# ── 4. 分支档位与导出归一 ───────────────────────────────


def test_branch_index_of() -> None:
    assert branch_index_of("0") == -1
    assert branch_index_of("0.0") == 0
    assert branch_index_of("0.2.3") == 2
    assert branch_index_of("") == -1


def test_paint_level_wraps() -> None:
    paint = mindmap_paint("classic")
    assert paint_level(paint, -1) == paint.root
    assert paint_level(paint, 0) == paint.levels[0]
    assert paint_level(paint, 5) == paint.levels[5]
    assert paint_level(paint, 6) == paint.levels[0]
    assert paint_level(paint, 7) == paint.levels[1]


def test_subtree_inherits_branch_level() -> None:
    paint = mindmap_paint("ocean")
    assert paint_level(paint, branch_index_of("0.3.0.2")) == paint_level(paint, branch_index_of("0.3"))


def test_export_auto_is_silent_alias() -> None:
    """`auto` 是默认值：归一 classic 只是实现细节，不得污染降级响应头."""

    paint, reason = export_paint("auto")
    assert reason is None
    assert paint == mindmap_paint(PRINT_FALLBACK_THEME)


def test_export_midnight_is_reported_degradation() -> None:
    """`midnight` 是显式选择的深底，打印不可用，属真实降级（I6 必报）."""

    paint, reason = export_paint("midnight")
    assert reason == "theme-print-fallback"
    assert paint == mindmap_paint(PRINT_FALLBACK_THEME)


def test_export_unknown_theme_falls_back_silently() -> None:
    paint, reason = export_paint("neon")
    assert reason is None
    assert paint == mindmap_paint(PRINT_FALLBACK_THEME)


@pytest.mark.parametrize("theme", ["classic", "ocean", "forest", "sunset", "berry", "mono"])
def test_export_keeps_explicit_theme(theme: str) -> None:
    paint, reason = export_paint(theme)
    assert reason is None
    assert paint == mindmap_paint(theme)
