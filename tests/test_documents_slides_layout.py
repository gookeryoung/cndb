"""演示文稿布局两侧对拍：TS 与 Python 同 golden fixtures（ADR 0254 C8 / P3 / H119）.

``__fixtures__/layout/`` 是**唯一裁判**，三份文件各管一件事：

- ``decks.json``：输入 deck（由前端生成，两侧读同一份，避免复制定义）；
- ``expected.json``：前端求解出的 LayoutTree（逐元素、坐标 / 字号 / 配色 / 载荷）；
- ``themes.json``：主题 token 表（钉住 Python 镜像与前端逐值相等，C4）。

本模块只**比对**，不生成期望值。任何一侧改动导致几何变化都必须同提交更新 fixtures，
否则这里或前端 ``slidesLayout.fixtures.test.ts`` 必红 —— 这是「禁止只改一侧」的
可执行形态（与 ADR 0256 思维导图对拍同一范式）。
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from cndb.plugins.documents.services.slides.layout import layout_deck, round_half_up
from cndb.plugins.documents.services.slides.spec_constants import (
    BLOCK_GAP,
    BLOCK_RENDER,
    DESIGN_H,
    DESIGN_W,
    INSETS,
    LAYOUTS,
    OVERRIDE_KEYS,
)
from cndb.plugins.documents.services.slides.themes import (
    FONT_ROLE,
    THEME_IDS,
    THEMES,
    density_scale,
    resolve_theme,
)

FIXTURE_DIR = (
    Path(__file__).resolve().parents[1]
    / "frontend"
    / "src"
    / "pages"
    / "documents"
    / "slides"
    / "__fixtures__"
    / "layout"
)


def _load(name: str) -> dict:
    return json.loads((FIXTURE_DIR / name).read_text(encoding="utf-8"))


DECKS = _load("decks.json")
EXPECTED = _load("expected.json")
THEMES_FIXTURE = _load("themes.json")


@pytest.mark.parametrize("case_id", sorted(DECKS))
def test_layout_matches_ts_fixture(case_id: str) -> None:
    """Python 求解结果与前端 golden 逐字节一致（容差 0）."""
    actual = layout_deck(DECKS[case_id]).to_dict()
    assert actual == EXPECTED[case_id]


def test_every_fixture_case_has_expected_entry() -> None:
    """不留孤儿：输入与期望必须一一对应."""
    assert set(DECKS) == set(EXPECTED)


def test_design_space_is_16_9() -> None:
    assert DESIGN_W == 1280
    assert DESIGN_H == 720
    assert pytest.approx(16 / 9) == DESIGN_W / DESIGN_H


class TestThemeMirror:
    """C4：主题 token 跨语言逐值一致（前端 `theme.ts` ↔ 本模块 `themes.py`）."""

    def test_theme_ids_match(self) -> None:
        assert set(THEME_IDS) == set(THEMES_FIXTURE)

    @pytest.mark.parametrize("theme_id", sorted(THEMES_FIXTURE))
    def test_theme_values_match(self, theme_id: str) -> None:
        want = THEMES_FIXTURE[theme_id]
        theme = THEMES[theme_id]
        assert theme.id == want["id"]
        assert theme.label == want["label"]
        assert theme.dark is want["dark"]
        assert theme.colors() == want["colors"]
        assert theme.heading_font == want["headingFont"]
        assert theme.body_font == want["bodyFont"]
        assert list(theme.font_sizes) == want["fontSizes"]
        assert theme.radius == want["radius"]
        assert theme.density == want["density"]

    def test_font_role_order_matches_frontend(self) -> None:
        """字号阶下标必须与前端 `FONT_ROLE` 同序（错位会让所有字号整体偏移）."""
        assert FONT_ROLE == {
            "pageTitle": 0,
            "subtitle": 1,
            "heading": 2,
            "subheading": 3,
            "body": 4,
            "bullet": 5,
            "caption": 6,
            "footer": 7,
        }

    def test_unknown_theme_falls_back(self) -> None:
        assert resolve_theme("nope").id == "graphite"
        assert resolve_theme(None).id == "graphite"

    def test_density_scale_values(self) -> None:
        assert density_scale(THEMES["midnight"]) == pytest.approx(0.85)
        assert density_scale(THEMES["paper"]) == pytest.approx(1.25)
        assert density_scale(THEMES["graphite"]) == 1.0


class TestConstantsMirror:
    """常量表与前端同值（fixtures 也能抓到漂移，这里给出更直接的失败信息）."""

    def test_insets_cover_four_masters(self) -> None:
        assert set(INSETS) == {"cover", "section", "content", "end"}

    def test_layouts_cover_three_skeletons(self) -> None:
        assert set(LAYOUTS) == {"title", "split-left", "bullets-only"}
        assert [slot["name"] for slot in LAYOUTS["split-left"]] == ["title", "body", "aside"]

    def test_block_render_covers_eight_types(self) -> None:
        assert set(BLOCK_RENDER) == {
            "text",
            "bullets",
            "image",
            "tableRef",
            "chartRef",
            "quote",
            "code",
            "kpi",
        }

    def test_override_keys_are_three(self) -> None:
        assert set(OVERRIDE_KEYS) == {"align", "emphasis", "gap"}

    def test_block_gap_value(self) -> None:
        assert BLOCK_GAP == 20.0


class TestRoundHalfUp:
    """取整口径：必须与 JS `Math.round` 对正数一致，**不能**用内置 `round()`."""

    @pytest.mark.parametrize(
        ("value", "want"),
        [(0.5, 1), (1.5, 2), (2.5, 3), (0.49, 0), (1.49, 1), (286.66, 287), (0.0, 0)],
    )
    def test_positive_values(self, value: float, want: int) -> None:
        assert round_half_up(value) == want

    def test_differs_from_bankers_rounding(self) -> None:
        # 内置 round() 是银行家舍入：round(0.5) == 0，round(2.5) == 2
        assert round(0.5) == 0
        assert round_half_up(0.5) == 1
        assert round(2.5) == 2
        assert round_half_up(2.5) == 3


class TestDeterminism:
    def test_same_input_same_output(self) -> None:
        for case_id, deck in DECKS.items():
            first = layout_deck(deck).to_dict()
            second = layout_deck(deck).to_dict()
            assert first == second, case_id

    def test_coordinates_are_integers(self) -> None:
        for case_id, deck in DECKS.items():
            for page in layout_deck(deck).to_dict()["slides"]:
                for element in page["elements"]:
                    for value in element["frame"].values():
                        assert isinstance(value, int), case_id
                    assert isinstance(element["fontSize"], int), case_id

    def test_elements_stay_inside_page(self) -> None:
        for case_id, deck in DECKS.items():
            for page in layout_deck(deck).to_dict()["slides"]:
                for element in page["elements"]:
                    frame = element["frame"]
                    assert frame["x"] >= 0
                    assert frame["y"] >= 0
                    assert frame["x"] + frame["w"] <= DESIGN_W + 1, case_id
                    assert frame["y"] + frame["h"] <= DESIGN_H + 1, case_id

    def test_payload_carries_no_geometry(self) -> None:
        """I1：载荷只搬语义字段，几何 / 样式键不得出现（与前端一致）."""
        forbidden = {"x", "y", "width", "height", "style"}
        for deck in DECKS.values():
            tree = layout_deck(deck).to_dict()
            for page in tree["slides"]:
                for element in page["elements"]:
                    payload = element["payload"]
                    if isinstance(payload, dict):
                        assert not (forbidden & set(payload))
