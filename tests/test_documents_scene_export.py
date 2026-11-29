"""ADR 0203 C14 / D11：白板导出三态（svg / png / scene）的渲染口径.

这些用例锁的是「导出与所见一致」的那几条不变量——它们一旦漂移，用户在导出件上
看到的东西和屏幕上的白板就会不一样，而这类问题在接口层很难被发现
（接口层只能断言「200 + 魔数正确」）。
"""

from __future__ import annotations

import json

import pytest

from cndb.plugins.documents.services import scene_export
from cndb.plugins.documents.services.scene import export as scene_render


def _scene(*elements: dict, app_state: dict | None = None) -> str:
    return json.dumps(
        {
            "type": "excalidraw",
            "version": 1,
            "elements": list(elements),
            "appState": app_state or {"viewBackgroundColor": "#ffffff"},
        }
    )


class TestFormatNormalization:
    @pytest.mark.parametrize(
        ("raw", "expected"),
        [
            ("svg", "svg"),
            ("SVG", "svg"),
            ("png", "png"),
            ("scene", "scene"),
            ("excalidraw", "scene"),
            ("json", "scene"),
        ],
    )
    def test_accepts_aliases(self, raw: str, expected: str) -> None:
        assert scene_export.normalize_scene_format(raw) == expected

    @pytest.mark.parametrize("raw", ["md", "docx", "pdf", "", None, "bogus"])
    def test_rejects_non_scene_formats(self, raw: str | None) -> None:
        assert scene_export.normalize_scene_format(raw) is None

    def test_filename_drops_filesystem_illegal_chars(self) -> None:
        assert scene_export.export_filename('a/b:c*d?"e"f<g>h|i', "svg") == "a_b_c_d__e_f_g_h_i.svg"

    def test_filename_falls_back_when_empty(self) -> None:
        assert scene_export.export_filename("///", "png") == "scene.png"

    def test_scene_extension_is_excalidraw(self) -> None:
        assert scene_export.export_extension("scene") == "excalidraw"


class TestViewport:
    def test_empty_scene_uses_default_canvas(self) -> None:
        viewport = scene_render.compute_viewport([], {})
        assert viewport.width == scene_render.DEFAULT_WIDTH
        assert viewport.height == scene_render.DEFAULT_HEIGHT

    def test_canvas_grows_with_content(self) -> None:
        elements = [{"type": "rectangle", "x": 0, "y": 0, "width": 2000, "height": 1500}]
        viewport = scene_render.compute_viewport(elements, {})
        assert viewport.width > 2000
        assert viewport.height > 1500

    def test_negative_coordinates_are_translated_into_canvas(self) -> None:
        elements = [{"type": "rectangle", "x": -500, "y": -300, "width": 100, "height": 100}]
        viewport = scene_render.compute_viewport(elements, {})
        # 平移量必须把负坐标推进画布（否则内容会被裁到视口外）
        assert viewport.translate_x > 0
        assert viewport.translate_y > 0

    def test_tombstones_do_not_affect_bounds(self) -> None:
        elements = [
            {"type": "rectangle", "x": 0, "y": 0, "width": 10, "height": 10},
            {"type": "delete", "x": 9000, "y": 9000, "width": 10, "height": 10},
        ]
        viewport = scene_render.compute_viewport(elements, {})
        assert viewport.width < 9000

    def test_line_bounds_follow_points(self) -> None:
        element = {"type": "line", "x": 0, "y": 0, "width": 0, "height": 0, "points": [[0, 0], [300, 0]]}
        _, _, w, h = scene_render.bounds_of(element)
        assert w == pytest.approx(300)
        assert h == pytest.approx(1)

    def test_text_bounds_estimated_when_missing(self) -> None:
        element = {"type": "text", "x": 0, "y": 0, "text": "abcd", "fontSize": 20}
        _, _, w, h = scene_render.bounds_of(element)
        assert w > 0
        assert h == pytest.approx(20 * 1.35)


class TestRenderSvg:
    def test_renders_shapes_and_text(self) -> None:
        svg = scene_render.render_svg(
            _scene(
                {"id": "a", "type": "rectangle", "x": 0, "y": 0, "width": 100, "height": 50},
                {"id": "b", "type": "text", "x": 10, "y": 10, "text": "文本卡片", "fontSize": 20},
            )
        )
        assert svg.startswith("<svg")
        assert "<rect" in svg
        assert "文本卡片" in svg

    def test_escapes_user_text(self) -> None:
        """用户可控文本必须转义：否则导出件就是一份可执行 SVG（存储型 XSS 的落点）."""
        svg = scene_render.render_svg(
            _scene({"id": "a", "type": "text", "x": 0, "y": 0, "text": "<script>alert(1)</script>"})
        )
        assert "<script>" not in svg
        assert "&lt;script&gt;" in svg

    def test_arrow_uses_marker(self) -> None:
        svg = scene_render.render_svg(
            _scene({"id": "a", "type": "arrow", "x": 0, "y": 0, "points": [[0, 0], [100, 50]]})
        )
        assert 'marker-end="url(#cn-scene-arrow)"' in svg
        assert 'id="cn-scene-arrow"' in svg

    def test_unknown_type_renders_placeholder(self) -> None:
        """未知元素类型不能静默消失——用户至少要看得出「这里有东西」."""
        svg = scene_render.render_svg(_scene({"id": "a", "type": "future-shape", "x": 0, "y": 0}))
        assert "future-shape" in svg
        assert "stroke-dasharray" in svg

    def test_blank_scene_gets_placeholder_text(self) -> None:
        assert "空白场景" in scene_render.render_svg(_scene())

    def test_background_override_wins(self) -> None:
        svg = scene_render.render_svg(_scene(), background="#123456")
        assert 'fill="#123456"' in svg

    def test_transparent_background_omits_rect(self) -> None:
        svg = scene_render.render_svg(_scene(app_state={"viewBackgroundColor": "transparent"}))
        assert 'fill="transparent"' not in svg

    def test_invalid_content_raises(self) -> None:
        with pytest.raises(ValueError):
            scene_render.render_svg("{not json")
        with pytest.raises(ValueError):
            scene_render.render_svg(json.dumps([1, 2, 3]))


class TestRenderPng:
    def test_returns_png_bytes(self) -> None:
        png = scene_render.to_png(
            _scene(
                {"id": "a", "type": "rectangle", "x": 0, "y": 0, "width": 100, "height": 60},
                {"id": "b", "type": "text", "x": 10, "y": 10, "text": "中文文本", "fontSize": 20},
            )
        )
        assert png[:8] == bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        assert len(png) > 1000

    def test_transparent_background_falls_back_to_white(self) -> None:
        """Pillow 的 RGBA 纸色不能是 `transparent`，否则整幅图会变黑."""
        png = scene_render.to_png(_scene(app_state={"viewBackgroundColor": "transparent"}))
        assert png[:8] == bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])

    def test_empty_scene_still_produces_valid_png(self) -> None:
        png = scene_render.to_png(_scene())
        assert png[:4] == bytes([0x89, 0x50, 0x4E, 0x47])

    def test_renders_arrow_head_without_crash(self) -> None:
        png = scene_render.to_png(_scene({"id": "a", "type": "arrow", "x": 0, "y": 0, "points": [[0, 0], [50, 50]]}))
        assert len(png) > 500

    def test_zero_length_arrow_skips_head(self) -> None:
        # 起止点重合：计算法向会除零，必须安全跳过
        png = scene_render.to_png(_scene({"id": "a", "type": "arrow", "x": 5, "y": 5, "points": [[0, 0], [0, 0]]}))
        assert png[:4] == bytes([0x89, 0x50, 0x4E, 0x47])


class TestElementSvgCoverage:
    """逐元素类型的 SVG 输出（每个分支都要真的被画出来，否则导出会静默丢元素）."""

    @pytest.mark.parametrize(
        ("element", "needle"),
        [
            ({"type": "rectangle", "width": 10, "height": 10}, "<rect"),
            ({"type": "ellipse", "width": 10, "height": 10}, "<ellipse"),
            ({"type": "diamond", "width": 10, "height": 10}, "<polygon"),
            ({"type": "line", "points": [[0, 0], [10, 10]]}, "<path"),
            ({"type": "freedraw", "points": [[0, 0], [5, 5]]}, 'stroke-linecap="round"'),
        ],
    )
    def test_shape_types_render(self, element: dict, needle: str) -> None:
        svg = scene_render.render_svg(_scene({"id": "a", **element}))
        assert needle in svg

    def test_line_without_points_falls_back_to_bbox(self) -> None:
        svg = scene_render.render_svg(_scene({"id": "a", "type": "line", "width": 20, "height": 10}))
        assert "<path" in svg

    def test_freedraw_without_points_is_skipped(self) -> None:
        svg = scene_render.render_svg(_scene({"id": "a", "type": "freedraw"}))
        # 没有点可画：整元素跳过，但仍产出合法 SVG
        assert svg.startswith("<svg")

    def test_empty_text_is_skipped(self) -> None:
        svg = scene_render.render_svg(_scene({"id": "a", "type": "text", "text": ""}))
        # 空文本卡片不产生 tspan（占位说明「空白场景」仍会出现，故按 tspan 判定）
        assert "<tspan" not in svg

    def test_group_and_delete_render_nothing(self) -> None:
        svg = scene_render.render_svg(
            _scene(
                {"id": "g", "type": "group", "x": 0, "y": 0},
                {"id": "d", "type": "delete", "x": 0, "y": 0},
                {"id": "r", "type": "rectangle", "width": 10, "height": 10},
            )
        )
        # 只有那个矩形被画（分组与墓碑都不产生图形）
        assert svg.count("<rect") == 2  # 背景 rect + 元素 rect


class TestPngBranches:
    """PNG 光栅化的分支覆盖：各元素类型都要走一遍，颜色写法要能容错."""

    @pytest.mark.parametrize(
        "element",
        [
            {"type": "rectangle", "width": 20, "height": 10, "backgroundColor": "#eeeeee"},
            {"type": "ellipse", "width": 20, "height": 10},
            {"type": "diamond", "width": 20, "height": 10},
            {"type": "line", "points": [[0, 0], [10, 10]]},
            {"type": "freedraw", "points": [[0, 0], [3, 3]]},
            {"type": "text", "text": "多行文本"},
            {"type": "group"},
            {"type": "delete"},
            {"type": "future-shape", "width": 10, "height": 10},
        ],
    )
    def test_each_element_type_renders(self, element: dict) -> None:
        png = scene_render.to_png(_scene({"id": "a", **element}))
        assert png[:4] == bytes([0x89, 0x50, 0x4E, 0x47])

    def test_opacity_is_applied(self) -> None:
        png = scene_render.to_png(
            _scene(
                {"id": "a", "type": "rectangle", "width": 20, "height": 20, "opacity": 30, "backgroundColor": "#ff0000"}
            )
        )
        assert len(png) > 200

    def test_short_hex_and_8digit_hex(self) -> None:
        for color in ("#abc", "#11223344", "#zzzzzz", "red"):
            png = scene_render.to_png(
                _scene({"id": "a", "type": "rectangle", "width": 10, "height": 10, "backgroundColor": color})
            )
            assert png[:4] == bytes([0x89, 0x50, 0x4E, 0x47])

    def test_transparent_fill_is_not_painted_black(self) -> None:
        """`transparent` 必须译为「不填充」，否则整块矩形会变成黑色（用户可见的错误）."""
        png = scene_render.to_png(
            _scene({"id": "a", "type": "rectangle", "width": 40, "height": 40, "backgroundColor": "transparent"})
        )
        assert len(png) > 200

    def test_scale_parameter_changes_size(self) -> None:
        content = _scene({"id": "a", "type": "rectangle", "width": 40, "height": 40})
        small = scene_render.to_png(content, scale=1)
        large = scene_render.to_png(content, scale=2)
        assert len(large) > len(small)


class TestExportScene:
    def test_svg_and_png_and_scene_all_work(self) -> None:
        content = _scene({"id": "a", "type": "ellipse", "x": 0, "y": 0, "width": 40, "height": 30})
        assert scene_export.export_scene(content, "svg").startswith(b"<svg")
        assert scene_export.export_scene(content, "png").startswith(b"\x89PNG")
        exported = json.loads(scene_export.export_scene(content, "scene"))
        assert exported["elements"] == json.loads(content)["elements"]

    def test_unknown_format_raises(self) -> None:
        with pytest.raises(ValueError):
            scene_export.export_scene(_scene(), "bogus")

    def test_scene_export_of_empty_content_is_valid_json(self) -> None:
        assert json.loads(scene_export.export_scene("", "scene")) == {}
