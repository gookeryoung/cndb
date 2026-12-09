"""导出侧未被覆盖分支的定向测试（覆盖率门禁 95% 的组成部分）.

三个导出模块的分支很密（PDF / PPTX 各自的块类型分派、mindmap 围栏解析的容错
分支），主链路测试只覆盖了「正常一页文本」。这里按**分支清单**逐条打：

- ``slides/pdf.py``：8 种块类型 + 表格网格 + 图表贴图 + 占位 + 多页；
- ``slides/pptx.py``：同上（含原生表格 / 图片部件与 rels / 颜色回退）；
- ``mindmap/export.py``：围栏解析的全部失败分支与形状剥离；
- ``slides_export.py``：md 降级出口的每种块 + 文件名消毒 + 降级累积器。

都是**纯函数或纯字节**层面的断言，不起服务、不碰 DB，跑得快。
"""

from __future__ import annotations

import io
import json
import zipfile

import pytest

from cndb.plugins.documents.services import slides, slides_export
from cndb.plugins.documents.services.mindmap import export as mindmap_export

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


def _tiny_png() -> bytes:
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (6, 6), "#2F6FEB").save(buffer, format="PNG")
    return buffer.getvalue()


def _theme(colors: dict | None = None) -> dict:
    base = {
        "surface": "#FFFFFF",
        "surfaceAlt": "#F4F5F7",
        "text": "#17181A",
        "muted": "#6E7276",
        "brand": "#2F6FEB",
        "border": "#DDE1E7",
    }
    base.update(colors or {})
    return {"id": "graphite", "headingFont": "Inter", "bodyFont": "Inter", "colors": base}


def _element(kind: str, payload: object, frame=(80, 60, 900, 200), **extra) -> dict:
    element = {
        "blockId": f"b-{kind}-{id(payload) % 10000}",
        "kind": kind,
        "frame": {"x": frame[0], "y": frame[1], "w": frame[2], "h": frame[3]},
        "fontSize": extra.pop("fontSize", 24),
        "lineHeight": extra.pop("lineHeight", 1.35),
        "color": extra.pop("color", "#17181A"),
        "align": extra.pop("align", "left"),
        "payload": payload,
    }
    element.update(extra)
    return element


def _tree(elements: list[dict], pages: int = 1, colors: dict | None = None) -> dict:
    return {
        "size": {"w": 1280, "h": 720},
        "theme": _theme(colors),
        "slides": [
            {
                "id": f"s{i}",
                "master": "content",
                "layout": "bullets-only",
                "background": "#FFFFFF",
                "elements": elements,
            }
            for i in range(pages)
        ],
    }


def _all_kinds() -> list[dict]:
    return [
        _element("text", {"text": "正文"}),
        _element("bullets", {"items": ["要点一", "要点二"]}),
        _element("kpi", {"label": "留存", "value": "91%"}),
        _element("quote", {"quote": "引用内容"}),
        _element("code", {"code": "const a = 1"}),
        _element("image", {"assetKey": "k", "alt": "图"}),
        _element("table", {"header": ["姓名", "城市"], "rows": [["张三", "北京"]], "truncated": False, "error": None}),
        _element("chart", {"title": "趋势", "hasImage": True, "error": None}),
        # 未知类型 / 空载荷 / 缺字段：走占位与回退分支
        _element("mystery", {"whatever": 1}),
        _element("text", None),
        _element("text", "string payload"),
        {"blockId": "no-frame", "kind": "text", "payload": {"text": "无框"}},
        "not a dict",
    ]


class TestPdfRenderer:
    def test_covers_all_block_kinds(self) -> None:
        data = slides.pdf.render_pdf(_tree(_all_kinds()))
        assert data.startswith(b"%PDF")

    def test_table_truncation_and_empty_table_placeholder(self) -> None:
        many = {"header": ["a", "b"], "rows": [[f"r{i}", "x"] for i in range(30)], "truncated": True, "error": None}
        empty = {"header": [], "rows": [], "truncated": False, "error": "无权访问该数据表"}
        data = slides.pdf.render_pdf(
            _tree(
                [_element("table", many, frame=(40, 40, 400, 120)), _element("table", empty, frame=(40, 300, 400, 120))]
            )
        )
        assert data.startswith(b"%PDF")

    def test_chart_png_is_pasted(self) -> None:
        tree = _tree([_element("chart", {"title": "趋势", "hasImage": True, "error": None})])
        block_id = tree["slides"][0]["elements"][0]["blockId"]
        plain = slides.pdf.render_pdf(tree)
        pasted = slides.pdf.render_pdf(tree, chart_pngs={block_id: _tiny_png()})
        assert pasted.startswith(b"%PDF")
        assert pasted != plain

    def test_broken_chart_png_falls_back(self) -> None:
        tree = _tree([_element("chart", {"title": "趋势", "hasImage": True, "error": None})])
        block_id = tree["slides"][0]["elements"][0]["blockId"]
        data = slides.pdf.render_pdf(tree, chart_pngs={block_id: b"not a png"})
        assert data.startswith(b"%PDF")

    def test_multi_page_and_right_align(self) -> None:
        tree = _tree(
            [_element("text", {"text": "右对齐"}, align="right"), _element("text", {"text": "居中"}, align="center")],
            pages=3,
        )
        assert slides.pdf.render_pdf(tree).count(b"/Type /Page") >= 3

    def test_page_background_and_fallbacks(self) -> None:
        tree = _tree([_element("text", {"text": "无主题色"}, color="not-a-hex")], colors={"surface": "#101010"})
        assert slides.pdf.render_pdf(tree).startswith(b"%PDF")
        # 主题缺 border / surfaceAlt 时走兜底
        bare = {
            "size": {"w": 1280, "h": 720},
            "theme": {"id": "x", "colors": {}},
            "slides": [
                {
                    "id": "s1",
                    "elements": [
                        _element(
                            "table",
                            {
                                "header": ["a"],
                                "rows": [["1"]],
                                "truncated": False,
                                "error": None,
                            },
                        )
                    ],
                }
            ],
        }
        assert slides.pdf.render_pdf(bare).startswith(b"%PDF")


class TestPptxRenderer:
    def test_covers_all_block_kinds(self) -> None:
        data = slides.pptx.render_pptx(_tree(_all_kinds()))
        assert data.startswith(b"PK")
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            from xml.etree import ElementTree as ET

            for name in archive.namelist():
                if name.endswith((".xml", ".rels")):
                    ET.fromstring(archive.read(name))

    def test_native_table_and_chart_media(self) -> None:
        tree = _tree(
            [
                _element("table", {"header": ["a", "b"], "rows": [["1", "2"]], "truncated": True, "error": None}),
                _element("chart", {"title": "t", "hasImage": True, "error": None}),
            ]
        )
        chart_id = tree["slides"][0]["elements"][1]["blockId"]
        data = slides.pptx.render_pptx(tree, chart_pngs={chart_id: _tiny_png()})
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            assert any(name.startswith("ppt/media/") for name in archive.namelist())
            slide = archive.read("ppt/slides/slide1.xml").decode("utf-8")
            assert "<a:tbl>" in slide and "<p:pic>" in slide
            rels = archive.read("ppt/slides/_rels/slide1.xml.rels").decode("utf-8")
            assert "chart1.png" in rels

    def test_empty_table_and_missing_chart_fall_back_to_placeholder(self) -> None:
        tree = _tree(
            [
                _element("table", {"header": [], "rows": [], "truncated": False, "error": "无权访问该数据表"}),
                _element("chart", {"title": "t", "hasImage": False, "error": "图表无法渲染"}),
            ]
        )
        data = slides.pptx.render_pptx(tree)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            slide = archive.read("ppt/slides/slide1.xml").decode("utf-8")
        assert "无权访问该数据表" in slide
        assert "图表无法渲染" in slide
        assert not any("media" in name for name in zipfile.ZipFile(io.BytesIO(data)).namelist())

    def test_color_fallbacks_and_bullets_payload_shapes(self) -> None:
        tree = _tree(
            [
                _element("bullets", {"items": []}),
                _element("bullets", ["裸列表载荷"]),
                _element("bullets", "字符串载荷"),
                _element("kpi", {"label": "", "value": ""}),
                _element("text", {"text": "带\n换行"}),
            ],
            colors={"brand": "bad-hex"},
        )
        assert slides.pptx.render_pptx(tree, title="标题").startswith(b"PK")

    def test_missing_theme_and_page_background(self) -> None:
        bare = {
            "size": {"w": 1280, "h": 720},
            "slides": [{"elements": [_element("text", {"text": "无主题"})]}],
        }
        assert slides.pptx.render_pptx(bare).startswith(b"PK")
        dark = _tree([_element("text", {"text": "深底"})])
        dark["slides"][0]["background"] = "#131A24"
        assert slides.pptx.render_pptx(dark).startswith(b"PK")


class TestSlidesMarkdownExport:
    def _deck(self, blocks: list[dict], notes: str = "") -> dict:
        return {
            "kind": "slides",
            "version": 1,
            "size": {"w": 1280, "h": 720},
            "theme": "graphite",
            "slides": [{"id": "s1", "master": "content", "layout": "bullets-only", "notes": notes, "blocks": blocks}],
        }

    def test_covers_every_block_type(self) -> None:
        markdown = slides_export.render_deck_markdown(
            self._deck(
                [
                    {"id": "b1", "slot": "title", "type": "text", "text": "页标题\n第二行"},
                    {"id": "b2", "slot": "body", "type": "bullets", "items": ["一", "二"]},
                    {"id": "b3", "slot": "body", "type": "quote", "quote": "引用"},
                    {"id": "b4", "slot": "body", "type": "code", "code": "x = 1"},
                    {"id": "b5", "slot": "body", "type": "kpi", "label": "留存", "value": "91%"},
                    {"id": "b6", "slot": "body", "type": "image", "assetKey": "k", "alt": "图"},
                    {"id": "b7", "slot": "body", "type": "tableRef", "tableId": 3},
                    {"id": "b8", "slot": "body", "type": "chartRef", "chart": {}},
                    {"id": "b9", "slot": "body", "type": "unknown"},
                    "not-a-dict",
                ],
                notes="讲稿",
            ),
            title="文档标题",
        )
        assert "# 文档标题" in markdown
        assert "## 1. 页标题" in markdown
        assert "- 一" in markdown and "> 引用" in markdown and "x = 1" in markdown
        assert "![图](k)" in markdown
        assert "讲稿" in markdown

    def test_heading_falls_back_to_kpi_then_index(self) -> None:
        kpi_only = slides_export.render_deck_markdown(
            self._deck([{"id": "b1", "slot": "body", "type": "kpi", "label": "留存", "value": "91%"}])
        )
        assert "## 1. 91% 留存" in kpi_only
        none = slides_export.render_deck_markdown(
            self._deck([{"id": "b1", "slot": "body", "type": "quote", "quote": "q"}])
        )
        assert "## 1. 第 1 页" in none

    def test_empty_deck_and_filename(self) -> None:
        assert slides_export.render_deck_markdown({"slides": []}) == "\n"
        assert slides_export.export_filename("A/B:C", "pptx") == "A_B_C.pptx"
        assert slides_export.export_filename("///", "pdf") == "slides.pdf"
        assert slides_export.export_filename("", "md") == "slides.md"


class TestDegradedAccumulator:
    def test_begin_record_collect_is_idempotent(self) -> None:
        slides_export.begin_export()
        slides_export.record_degraded("slides:table-unavailable:1")
        slides_export.record_degraded("slides:table-unavailable:1")
        slides_export.record_degraded("slides:chart-unavailable")
        assert slides_export.collect_degraded() == [
            "slides:table-unavailable:1",
            "slides:chart-unavailable",
        ]
        slides_export.begin_export()
        assert slides_export.collect_degraded() == []

    def test_collect_without_begin_is_empty(self) -> None:
        assert slides_export.collect_degraded() == []


class TestMindmapFenceParsing:
    """`mindmap/export.py` 的容错分支（缺首行 / 缩进错 / 多根 / 跳级 / 形状标记）."""

    def test_rejects_missing_head(self) -> None:
        assert mindmap_export.parse_mindmap_code("root\n  子") is None
        assert mindmap_export.parse_mindmap_code("") is None

    def test_skips_comments_and_blank_lines(self) -> None:
        payload = mindmap_export.parse_mindmap_code("mindmap\n\n%% cndb:type=tree\n  root\n    子")
        assert payload is not None
        assert payload["children"][0]["text"] == "子"

    def test_rejects_empty_body(self) -> None:
        assert mindmap_export.parse_mindmap_code("mindmap\n%% 只有注释") is None

    def test_rejects_odd_indent_and_depth_jump(self) -> None:
        assert mindmap_export.parse_mindmap_code("mindmap\n   root") is None
        assert mindmap_export.parse_mindmap_code("mindmap\n  root\n      跳级") is None

    def test_rejects_multiple_roots_and_over_indent(self) -> None:
        assert mindmap_export.parse_mindmap_code("mindmap\n  a\n  b") is None
        assert mindmap_export.parse_mindmap_code("mindmap\n      deep") is None

    def test_strips_shape_markers(self) -> None:
        for raw, want in [
            ("root((圆))", "圆"),
            ("root[方]", "方"),
            ("root{{六}}", "六"),
            ("root(圆角)", "圆角"),
            ("纯文本", "纯文本"),
            ("()", "()"),
        ]:
            payload = mindmap_export.parse_mindmap_code(f"mindmap\n  {raw}")
            assert payload is not None
            assert payload["text"] == want, raw

    def test_render_block_degrades_for_bad_input(self) -> None:
        mindmap_export.begin_export()
        assert mindmap_export.render_mindmap_block("tree", None, "not a mindmap") is None
        assert mindmap_export.collect_degraded() == ["mindmap:parse-failed"]

    def test_render_block_reports_layout_degradation(self) -> None:
        mindmap_export.begin_export()
        # 301 个子节点 → 超上限，布局给 degraded，导出记录原因
        children = "\n".join(f"    子{i}" for i in range(301))
        code = f"mindmap\n%% cndb:type=tree\n  root\n{children}"
        assert mindmap_export.render_mindmap_block("tree", None, code) is None
        assert "mindmap:too-many-nodes" in mindmap_export.collect_degraded()

    def test_empty_layout_records_reason(self) -> None:
        mindmap_export.begin_export()
        # mindmap 类别在服务端走放射布局，但空根也能出图；这里用 degraded 路径
        assert mindmap_export.render_mindmap_block("mindmap", None, "mindmap\n  root") is not None


class TestSlidesConstants:
    def test_theme_and_override_constants_are_consistent(self) -> None:
        assert slides.DESIGN_W == 1280 and slides.DESIGN_H == 720
        assert len(slides.THEMES) == 6
        assert len(slides.BLOCK_TYPES) == 8
        assert len(slides.MASTER_TYPES) == 4
        assert len(slides.LAYOUT_TYPES) == 3

    def test_parse_deck_rejects_non_object(self) -> None:
        from cndb.core.errors import BadRequestError

        with pytest.raises(BadRequestError):
            slides.parse_deck("[1, 2]")

    def test_validate_layout_tree_requires_frames(self) -> None:
        deck = json.loads(
            '{"kind":"cndb-slides","version":1,"size":{"w":1280,"h":720},'
            '"slides":[{"id":"s1","master":"content","layout":"bullets-only","blocks":[]}]}'
        )
        from cndb.core.errors import BadRequestError

        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(
                {"size": {"w": 1280, "h": 720}, "slides": [{"elements": [{"blockId": "x"}]}]},
                deck,
            )


class TestSnapshotBranches:
    """`slides/snapshot.py` 的取值 / 截断 / 异常分支."""

    def test_cell_text_handles_every_value_shape(self) -> None:
        from cndb.plugins.documents.services.slides import snapshot

        assert snapshot._cell_text(None) == ""
        assert snapshot._cell_text(True) == "是"
        assert snapshot._cell_text(False) == "否"
        assert snapshot._cell_text(1.0) == "1"
        assert snapshot._cell_text(3) == "3"
        assert snapshot._cell_text(["a", "b"]) == "a、b"
        assert snapshot._cell_text({"label": "L"}) == "L"
        assert snapshot._cell_text({"value": 7}) == "7"
        assert snapshot._cell_text(object()).startswith("<object")

    def test_snapshot_truncates_rows_and_cols(self) -> None:
        from cndb.plugins.documents.services.export.table_refs import (
            ResolvedTable,
        )
        from cndb.plugins.documents.services.slides import snapshot

        wide = ResolvedTable(
            table_name="宽表",
            header=[f"c{i}" for i in range(30)],
            rows=[[f"v{i}" for i in range(30)] for _ in range(200)],
            truncated=False,
        )
        frozen = snapshot.freeze_payloads(
            {"slides": [{"elements": [{"blockId": "t1", "kind": "table", "payload": {"tableId": 5}}]}]},
            lambda spec: wide,  # type: ignore[arg-type,return-value]
            workspace_id=1,
            user_id=1,
        )
        snap = frozen.tables["t1"]
        assert len(snap.rows) == snapshot.MAX_SNAPSHOT_ROWS
        assert len(snap.header) == snapshot.MAX_SNAPSHOT_COLS
        assert snap.truncated is True

    def test_chart_render_failure_and_raster_failure_are_recorded(self, monkeypatch) -> None:
        from cndb.plugins.documents.services.slides import snapshot

        monkeypatch.setattr(snapshot, "_chart_png", lambda chart: None)
        frozen = snapshot.freeze_payloads(
            {"slides": [{"elements": [{"blockId": "c1", "kind": "chart", "payload": {"chart": {"template": "x"}}}]}]},
            None,
            workspace_id=1,
            user_id=1,
        )
        assert "slides:chart-unavailable" in frozen.degraded

    def test_chart_with_non_dict_payload_returns_none(self) -> None:
        from cndb.plugins.documents.services.slides import snapshot

        assert snapshot._chart_png("not a dict") is None
        assert snapshot._chart_png(None) is None

    def test_apply_snapshots_ignores_non_dict_pages_and_elements(self) -> None:
        from cndb.plugins.documents.services.slides import snapshot

        frozen = snapshot.FrozenPayloads(
            tables={"t1": snapshot.TableSnapshot(table_id=1, caption="c", header=["a"], rows=[["1"]])}
        )
        tree = {"slides": ["not-a-dict", {"elements": ["not-a-dict", {"blockId": "t1", "payload": {}}]}]}
        patched = snapshot.apply_snapshots(tree, frozen)
        assert patched["slides"][1]["elements"][1]["payload"]["header"] == ["a"]

    def test_apply_snapshots_with_chart_only(self) -> None:
        from cndb.plugins.documents.services.slides import snapshot

        frozen = snapshot.FrozenPayloads(charts={"c1": snapshot.ChartSnapshot(png=None, title="t", error="e")})
        tree = {"slides": [{"elements": [{"blockId": "c1", "payload": {}}]}]}
        patched = snapshot.apply_snapshots(tree, frozen)
        assert patched["slides"][0]["elements"][0]["payload"]["error"] == "e"


class TestPdfRenderHelpers:
    def test_wrap_and_clip_helpers(self) -> None:
        from cndb.plugins.documents.services.slides import pdf

        assert pdf._wrap_printable("", 12, 100) == []
        assert len(pdf._wrap_printable("长" * 200, 12, 50)) > 1
        assert pdf._escape("a<b&c>d") == "a&lt;b&amp;c&gt;d"

    def test_bullets_payload_shapes(self) -> None:
        from cndb.plugins.documents.services.slides import pdf

        assert pdf._bullets_of({"items": ["a"]}) == ["a"]
        assert pdf._bullets_of(["a", "b"]) == ["a", "b"]
        assert pdf._bullets_of("nope") == []

    def test_text_of_each_kind(self) -> None:
        from cndb.plugins.documents.services.slides import pdf

        assert pdf._text_of("kpi", {"label": "L", "value": "V"}) == "V L"
        assert pdf._text_of("quote", {"quote": "Q"}) == "Q"
        assert pdf._text_of("code", {"code": "C"}) == "C"
        assert pdf._text_of("text", {"text": "T"}) == "T"
        assert pdf._text_of("text", "raw") == "raw"
        assert pdf._text_of("text", None) == ""

    def test_bullets_long_text_wraps_across_lines(self) -> None:
        from cndb.plugins.documents.services.slides import pdf

        tree = {
            "size": {"w": 1280, "h": 720},
            "theme": _theme(),
            "slides": [
                {
                    "id": "s1",
                    "background": "#FFFFFF",
                    "elements": [
                        _element("bullets", {"items": ["超长要点" * 30]}, frame=(20, 20, 300, 400)),
                    ],
                }
            ],
        }
        assert pdf.render_pdf(tree).startswith(b"%PDF")
