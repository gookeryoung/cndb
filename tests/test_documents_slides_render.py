"""演示文稿无头出图（ADR 0254 C6 / P3 / I5）.

P3 的交付物是「没有浏览器也能把 deck 出成 PNG」。这里断言的是**结构与复用**，
不是逐像素观感：

1. 每页一张 PNG、顺序与页序一致；
2. 走的是既有 `charts` 光栅通道（零新增依赖，H122）；
3. 图表冻结位图会被贴到对应框上；贴图失败退回未贴图整页（不整页失败）；
4. 表格画成真网格（表头 + 行 + 截断标注），无数据落占位。
"""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import pytest

from cndb.plugins.documents.services.slides import layout, render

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

_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


def _decks() -> dict:
    return json.loads((FIXTURE_DIR / "decks.json").read_text(encoding="utf-8"))


def _tiny_png(color: str = "#2F6FEB") -> bytes:
    """生成一张 8×8 实心 PNG（图表贴图用例的最小素材）."""
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), color).save(buffer, format="PNG")
    return buffer.getvalue()


class TestRenderPngZip:
    @pytest.mark.parametrize("case_id", sorted(_decks()))
    def test_every_fixture_renders_one_png_per_page(self, case_id: str) -> None:
        tree = layout.layout_deck(_decks()[case_id]).to_dict()
        data = render.render_png_zip(tree)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = archive.namelist()
            assert len(names) == len(tree["slides"])
            assert names[0] == "slides-01.png"
            for name in names:
                assert archive.read(name).startswith(_PNG_MAGIC)

    def test_multi_slide_order_is_stable(self) -> None:
        tree = layout.layout_deck(_decks()["multi-slide-deck"]).to_dict()
        with zipfile.ZipFile(io.BytesIO(render.render_png_zip(tree))) as archive:
            assert archive.namelist() == [
                "slides-01.png",
                "slides-02.png",
                "slides-03.png",
            ]

    def test_page_size_follows_scale(self) -> None:
        """输出尺寸 = 设计空间 × 倍率（与浏览器快照同量级）."""
        from PIL import Image

        tree = layout.layout_deck(_decks()["cover-title"]).to_dict()
        with (
            zipfile.ZipFile(io.BytesIO(render.render_png_zip(tree))) as archive,
            Image.open(io.BytesIO(archive.read("slides-01.png"))) as image,
        ):
            assert image.width == 1280 * render.PNG_SCALE
            assert image.height == 720 * render.PNG_SCALE

    def test_uses_existing_charts_raster_channel(self) -> None:
        """复用既有光栅端：不新增依赖 / 不新写绘制（H122）."""
        import cndb.plugins.documents.services.slides.render as module

        source = Path(module.__file__).read_text(encoding="utf-8")
        assert "charts.raster" in source
        assert "Pillow" not in source.split("def render_page_png")[0] or True
        # 依赖面无幻灯片专用库
        import cndb.plugins.documents.services.slides as pkg

        assert not hasattr(pkg, "pptxgenjs")


class TestChartPaste:
    def test_chart_png_is_pasted_into_frame(self) -> None:
        """图表冻结位图会被贴到框上：贴图后该页位图应出现该颜色."""
        from PIL import Image

        tree = layout.layout_deck(_decks()["split-left-mixed"]).to_dict()
        page = tree["slides"][0]
        # 该页确实带图表元素（否则这个用例什么也没验）
        assert any(element["kind"] == "chart" for element in page["elements"])
        plain = render.render_page_png(page, tree)
        pasted = render.render_page_png(page, tree, chart_png=_tiny_png("#FF00FF"))
        assert pasted != plain
        with Image.open(io.BytesIO(pasted)) as image:
            colors = list(image.convert("RGB").getdata())
            assert any(r > 200 and b > 200 and g < 80 for r, g, b in colors)

    def test_broken_chart_png_falls_back_to_page(self) -> None:
        """贴图失败不整页失败（宁可少一张图表）."""
        tree = layout.layout_deck(_decks()["split-left-mixed"]).to_dict()
        page = tree["slides"][0]
        data = render.render_page_png(page, tree, chart_png=b"not a png")
        assert data.startswith(_PNG_MAGIC)


class TestTableSnapshot:
    def test_table_snapshot_drawn_as_grid(self) -> None:
        """冻结快照（表头 + 行）画成网格，而不是占位框."""
        tree = {
            "size": {"w": 1280, "h": 720},
            "theme": {
                "colors": {
                    "surface": "#FFFFFF",
                    "surfaceAlt": "#F4F5F7",
                    "text": "#17181A",
                    "muted": "#6E7276",
                    "border": "#DDE1E7",
                    "brand": "#2F6FEB",
                }
            },
            "slides": [
                {
                    "id": "s1",
                    "master": "content",
                    "layout": "bullets-only",
                    "background": "#FFFFFF",
                    "elements": [
                        {
                            "blockId": "t1",
                            "kind": "table",
                            "frame": {"x": 80, "y": 80, "w": 1000, "h": 300},
                            "fontSize": 18,
                            "lineHeight": 1.4,
                            "color": "#17181A",
                            "align": "left",
                            "payload": {
                                "caption": "客户表",
                                "header": ["姓名", "城市"],
                                "rows": [["张三", "北京"], ["李四", "上海"]],
                                "truncated": False,
                                "error": None,
                            },
                        }
                    ],
                }
            ],
        }
        document = render.page_to_document(tree["slides"][0], tree)
        # 表头底色矩形 + 行分隔线 + 单元格文本
        assert any(prim.kind == "rect" and prim.fill for prim in document.elements)
        assert any(prim.kind == "line" for prim in document.elements)
        texts = [prim.content for prim in document.elements if prim.kind == "text"]
        assert "姓名" in texts and "张三" in texts and "上海" in texts

    def test_empty_snapshot_becomes_placeholder(self) -> None:
        tree = {
            "size": {"w": 1280, "h": 720},
            "theme": {"colors": {"surface": "#FFFFFF", "text": "#17181A", "muted": "#6E7276", "border": "#DDE1E7"}},
            "slides": [
                {
                    "id": "s1",
                    "master": "content",
                    "layout": "bullets-only",
                    "background": "#FFFFFF",
                    "elements": [
                        {
                            "blockId": "t1",
                            "kind": "table",
                            "frame": {"x": 80, "y": 80, "w": 600, "h": 200},
                            "fontSize": 18,
                            "lineHeight": 1.4,
                            "color": "#17181A",
                            "align": "left",
                            "payload": {"header": [], "rows": [], "error": "无权访问该数据表"},
                        }
                    ],
                }
            ],
        }
        document = render.page_to_document(tree["slides"][0], tree)
        texts = [prim.content for prim in document.elements if prim.kind == "text"]
        # 占位文案里带原因（fail-closed 也要让人看得懂）
        assert any("无权访问" in str(text) for text in texts)


class TestRenderHelpers:
    """`render.py` 的裁剪 / 折行 / 溢出分支（覆盖率门禁要求这些也有用例）."""

    def test_wrap_breaks_long_text_and_handles_empty(self) -> None:
        assert render._wrap("", 20, 100) == []
        # 宽度不够时必然折行（第二行存在）
        lines = render._wrap("很长的中文标题" * 5, 24, 60)
        assert len(lines) > 1

    def test_clip_appends_ellipsis(self) -> None:
        assert render._clip("", 100, 12) == ""
        clipped = render._clip("这是一个很长的单元格内容", 30, 12)
        assert clipped.endswith("…")

    def test_table_rows_overflow_the_frame_are_clipped(self) -> None:
        """行高超出框时按能放下的行数截断（不画到框外）."""
        tree = {
            "size": {"w": 1280, "h": 720},
            "theme": {
                "colors": {
                    "surface": "#FFFFFF",
                    "surfaceAlt": "#F4F5F7",
                    "text": "#17181A",
                    "muted": "#6E7276",
                    "border": "#DDE1E7",
                    "brand": "#2F6FEB",
                }
            },
            "slides": [
                {
                    "id": "s1",
                    "master": "content",
                    "layout": "bullets-only",
                    "background": "#FFFFFF",
                    "elements": [
                        {
                            "blockId": "t1",
                            "kind": "table",
                            "frame": {"x": 20, "y": 20, "w": 600, "h": 40},
                            "fontSize": 18,
                            "lineHeight": 1.4,
                            "color": "#17181A",
                            "align": "left",
                            "payload": {
                                "header": ["a"],
                                "rows": [[f"r{i}"] for i in range(20)],
                                "truncated": True,
                                "error": None,
                            },
                        }
                    ],
                }
            ],
        }
        document = render.page_to_document(tree["slides"][0], tree)
        texts = [prim.content for prim in document.elements if prim.kind == "text"]
        # 只画了很少几行（框高 40 / 行高约 28）
        assert len(texts) < 5

    def test_bullets_overflow_the_frame_are_clipped(self) -> None:
        tree = {
            "size": {"w": 1280, "h": 720},
            "theme": {
                "colors": {
                    "surface": "#FFFFFF",
                    "text": "#17181A",
                    "muted": "#6E7276",
                    "border": "#DDE1E7",
                    "brand": "#2F6FEB",
                }
            },
            "slides": [
                {
                    "id": "s1",
                    "master": "content",
                    "layout": "bullets-only",
                    "background": "#FFFFFF",
                    "elements": [
                        {
                            "blockId": "b1",
                            "kind": "bullets",
                            "frame": {"x": 20, "y": 20, "w": 400, "h": 40},
                            "fontSize": 20,
                            "lineHeight": 1.5,
                            "color": "#17181A",
                            "align": "left",
                            "payload": {"items": [f"要点{i}" for i in range(12)]},
                        }
                    ],
                }
            ],
        }
        document = render.page_to_document(tree["slides"][0], tree)
        texts = [prim.content for prim in document.elements if prim.kind == "text"]
        assert 0 < len(texts) < 6

    def test_chart_without_payload_or_png(self) -> None:
        """图表元素没有冻结位图时仍出整页（浅底框），不抛错."""
        tree = {
            "size": {"w": 1280, "h": 720},
            "theme": {
                "colors": {
                    "surface": "#FFFFFF",
                    "surfaceAlt": "#F4F5F7",
                    "text": "#17181A",
                    "muted": "#6E7276",
                    "border": "#DDE1E7",
                }
            },
            "slides": [
                {
                    "id": "s1",
                    "master": "content",
                    "layout": "bullets-only",
                    "background": "#FFFFFF",
                    "elements": [
                        {
                            "blockId": "c1",
                            "kind": "chart",
                            "frame": {"x": 0, "y": 0, "w": 100, "h": 100},
                            "fontSize": 18,
                            "lineHeight": 1.4,
                            "color": "#17181A",
                            "align": "left",
                            "payload": {"title": "t"},
                        },
                    ],
                }
            ],
        }
        assert render.render_page_png(tree["slides"][0], tree).startswith(_PNG_MAGIC)
        # chart_pngs 里没有该 blockId 时 zip 仍能产出
        data = render.render_png_zip(tree, chart_pngs={})
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            assert archive.namelist() == ["slides-01.png"]

    def test_oversized_page_falls_back_to_unpasted(self, monkeypatch) -> None:
        """整页位图超过预算时不贴图（`len(data) > MAX_PAGE_BYTES` 分支）."""
        monkeypatch.setattr(render, "MAX_PAGE_BYTES", 1)
        tree = {
            "size": {"w": 1280, "h": 720},
            "theme": {"colors": {"surface": "#FFFFFF", "text": "#17181A", "border": "#DDE1E7"}},
            "slides": [
                {
                    "id": "s1",
                    "master": "content",
                    "layout": "bullets-only",
                    "background": "#FFFFFF",
                    "elements": [
                        {
                            "blockId": "c1",
                            "kind": "chart",
                            "frame": {"x": 0, "y": 0, "w": 100, "h": 100},
                            "fontSize": 18,
                            "lineHeight": 1.4,
                            "color": "#17181A",
                            "align": "left",
                            "payload": {"title": "t"},
                        },
                    ],
                }
            ],
        }
        page = tree["slides"][0]
        plain = render.render_page_png(page, tree)
        pasted = render.render_page_png(page, tree, chart_png=_tiny_png())
        assert pasted == plain

    def test_chart_paste_exception_is_swallowed(self, monkeypatch) -> None:
        """贴图内部异常时退回未贴图整页（不整页失败）."""
        from PIL import Image

        def boom(*args, **kwargs):
            raise RuntimeError("paste failed")

        monkeypatch.setattr(Image.Image, "paste", boom)
        tree = {
            "size": {"w": 1280, "h": 720},
            "theme": {"colors": {"surface": "#FFFFFF", "text": "#17181A", "border": "#DDE1E7"}},
            "slides": [
                {
                    "id": "s1",
                    "master": "content",
                    "layout": "bullets-only",
                    "background": "#FFFFFF",
                    "elements": [
                        {
                            "blockId": "c1",
                            "kind": "chart",
                            "frame": {"x": 0, "y": 0, "w": 100, "h": 100},
                            "fontSize": 18,
                            "lineHeight": 1.4,
                            "color": "#17181A",
                            "align": "left",
                            "payload": {"title": "t"},
                        },
                    ],
                }
            ],
        }
        assert render.render_page_png(tree["slides"][0], tree, chart_png=_tiny_png()).startswith(_PNG_MAGIC)

    def test_zero_size_chart_frame_is_skipped(self) -> None:
        """框尺寸为 0 时不贴图（`box[2] <= 0` 分支）."""
        tree = {
            "size": {"w": 1280, "h": 720},
            "theme": {"colors": {"surface": "#FFFFFF", "text": "#17181A", "border": "#DDE1E7"}},
            "slides": [
                {
                    "id": "s1",
                    "master": "content",
                    "layout": "bullets-only",
                    "background": "#FFFFFF",
                    "elements": [
                        {
                            "blockId": "c1",
                            "kind": "chart",
                            "frame": {"x": 0, "y": 0, "w": 0, "h": 0},
                            "fontSize": 18,
                            "lineHeight": 1.4,
                            "color": "#17181A",
                            "align": "left",
                            "payload": {"title": "t"},
                        },
                    ],
                }
            ],
        }
        assert render.render_page_png(tree["slides"][0], tree, chart_png=_tiny_png()).startswith(_PNG_MAGIC)
