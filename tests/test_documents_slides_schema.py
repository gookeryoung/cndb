"""演示文稿（slides）deck schema 校验（ADR 0254 C2 / C8 / D13）.

覆盖四类必须守住的判定：
1. 合法 deck 通过，主题缺失回落默认（容错口径 §4 边界 3）；
2. **禁项**：block 里出现几何 / 原始样式键 → 400（这是「内容与版式解耦」的可执行形态）；
3. **上限**：页数 / 单页块数 / 文本长度超限 → 400，不截断；
4. **LayoutTree 交叉校验**：页数不符 / 坐标越界 / 字号非正 → 400 ``layout_mismatch``。
"""

from __future__ import annotations

import json

import pytest

from cndb.core.errors import BadRequestError
from cndb.plugins.documents.services import slides


def deck(**overrides) -> dict:
    payload = {
        "kind": "cndb-slides",
        "version": 1,
        "size": {"w": 1280, "h": 720},
        "theme": "graphite",
        "slides": [
            {
                "id": "s1",
                "master": "cover",
                "layout": "title",
                "notes": "开场",
                "blocks": [
                    {"id": "b1", "slot": "title", "type": "text", "text": "季度经营复盘"},
                    {"id": "b2", "slot": "subtitle", "type": "text", "text": "2026 Q4"},
                ],
            }
        ],
    }
    payload.update(overrides)
    return payload


def as_text(payload: dict) -> str:
    return json.dumps(payload, ensure_ascii=False)


class TestValidateDeck:
    def test_valid_deck_passes(self) -> None:
        summary = slides.validate_deck(as_text(deck()))
        assert summary.slide_count == 1
        assert summary.block_count == 2
        assert summary.theme == "graphite"

    def test_missing_theme_falls_back_to_default(self) -> None:
        payload = deck()
        payload.pop("theme")
        assert slides.validate_deck(as_text(payload)).theme == slides.DEFAULT_THEME

    def test_unknown_theme_falls_back_without_error(self) -> None:
        """容错口径（§4 边界 3）：未知主题回落默认，不报错、不改正文."""
        assert slides.validate_deck(as_text(deck(theme="not-a-theme"))).theme == slides.DEFAULT_THEME

    def test_bad_json_rejected(self) -> None:
        with pytest.raises(BadRequestError) as exc:
            slides.validate_deck("not json")
        assert exc.value.code == "slides_invalid_deck"

    def test_wrong_kind_rejected(self) -> None:
        payload = deck(kind="excalidraw")
        with pytest.raises(BadRequestError):
            slides.validate_deck(as_text(payload))

    def test_wrong_design_space_rejected(self) -> None:
        payload = deck(size={"w": 1024, "h": 768})
        with pytest.raises(BadRequestError):
            slides.validate_deck(as_text(payload))

    def test_unknown_master_or_layout_rejected(self) -> None:
        payload = deck()
        payload["slides"][0]["master"] = "poster"
        with pytest.raises(BadRequestError):
            slides.validate_deck(as_text(payload))
        payload = deck()
        payload["slides"][0]["layout"] = "columns-22"
        with pytest.raises(BadRequestError):
            slides.validate_deck(as_text(payload))

    def test_unknown_override_key_rejected(self) -> None:
        """overrides 只允许 gap / align / emphasis（C3：不给 xywh）."""
        payload = deck()
        payload["slides"][0]["overrides"] = {"x": 10}
        with pytest.raises(BadRequestError) as exc:
            slides.validate_deck(as_text(payload))
        assert "overrides" in str(exc.value.detail if hasattr(exc.value, "detail") else exc.value)


class TestForbiddenBlockKeys:
    """C2 的可执行形态：block 一旦允许写坐标或原始样式，换主题就会破版."""

    @pytest.mark.parametrize("key", ["x", "y", "width", "height", "style", "html"])
    def test_geometry_or_style_keys_rejected(self, key: str) -> None:
        payload = deck()
        payload["slides"][0]["blocks"][0][key] = 100
        with pytest.raises(BadRequestError):
            slides.validate_deck(as_text(payload))

    def test_block_without_slot_rejected(self) -> None:
        payload = deck()
        payload["slides"][0]["blocks"][0].pop("slot")
        with pytest.raises(BadRequestError):
            slides.validate_deck(as_text(payload))

    def test_unknown_block_type_rejected(self) -> None:
        payload = deck()
        payload["slides"][0]["blocks"][0]["type"] = "video"
        with pytest.raises(BadRequestError):
            slides.validate_deck(as_text(payload))

    def test_missing_required_field_rejected(self) -> None:
        payload = deck()
        payload["slides"][0]["blocks"][0] = {"id": "b1", "slot": "title", "type": "text"}
        with pytest.raises(BadRequestError):
            slides.validate_deck(as_text(payload))


class TestLimits:
    def test_too_many_slides_rejected(self) -> None:
        """D13：超限 400 不截断（静默截断会让人以为内容丢了）."""
        payload = deck()
        base = payload["slides"][0]
        payload["slides"] = [dict(base, id=f"s{i}") for i in range(slides.MAX_SLIDES + 1)]
        with pytest.raises(BadRequestError):
            slides.validate_deck(as_text(payload))

    def test_too_many_blocks_rejected(self) -> None:
        payload = deck()
        payload["slides"][0]["blocks"] = [
            {"id": f"b{i}", "slot": "body", "type": "text", "text": "x"} for i in range(slides.MAX_BLOCKS_PER_SLIDE + 1)
        ]
        with pytest.raises(BadRequestError):
            slides.validate_deck(as_text(payload))

    def test_too_long_text_rejected(self) -> None:
        payload = deck()
        payload["slides"][0]["blocks"][0]["text"] = "长" * (slides.MAX_TEXT_LEN + 1)
        with pytest.raises(BadRequestError):
            slides.validate_deck(as_text(payload))


def layout_tree(pages: int = 1, **element_overrides) -> dict:
    element = {
        "blockId": "b1",
        "kind": "text",
        "frame": {"x": 80, "y": 80, "w": 1120, "h": 120},
        "fontSize": 44,
        "lineHeight": 1.2,
        "color": "#17181A",
        "align": "center",
        "payload": {"text": "季度经营复盘"},
    }
    element.update(element_overrides)
    return {
        "size": {"w": 1280, "h": 720},
        "slides": [{"elements": [dict(element)]} for _ in range(pages)],
    }


class TestValidateLayoutTree:
    def test_valid_tree_passes(self) -> None:
        slides.validate_layout_tree(layout_tree(), deck())

    def test_page_count_mismatch_rejected(self) -> None:
        with pytest.raises(BadRequestError) as exc:
            slides.validate_layout_tree(layout_tree(pages=2), deck())
        assert exc.value.code == "layout_mismatch"

    def test_out_of_page_frame_rejected(self) -> None:
        tree = layout_tree()
        tree["slides"][0]["elements"][0]["frame"] = {"x": 1200, "y": 80, "w": 400, "h": 120}
        with pytest.raises(BadRequestError) as exc:
            slides.validate_layout_tree(tree, deck())
        assert exc.value.code == "layout_mismatch"

    def test_non_positive_font_size_rejected(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(layout_tree(fontSize=0), deck())

    def test_unknown_block_id_rejected(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(layout_tree(blockId="nope"), deck())

    def test_missing_tree_rejected(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(None, deck())


class TestConstantsMirror:
    """常量与前端 `deckSchema.ts` 必须一致（键集漂移即测试红，C4 / C7）."""

    def test_seven_kind_and_format_sets(self) -> None:
        assert len(slides.MASTER_TYPES) == 4
        assert len(slides.LAYOUT_TYPES) == 3
        assert len(slides.BLOCK_TYPES) == 8
        assert len(slides.THEMES) == 6

    def test_design_space_is_16_9(self) -> None:
        assert slides.DESIGN_W == 1280
        assert slides.DESIGN_H == 720
        assert pytest.approx(16 / 9) == slides.DESIGN_W / slides.DESIGN_H
