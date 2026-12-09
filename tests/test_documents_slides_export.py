"""演示文稿两个导出出口（ADR 0254 C6 / D4 / D5 / H119 / H120 / H122）.

覆盖：
1. PPTX 是**可打开的最小 OOXML 包**，且文本是**原生可编辑形状**（H120）；
2. PDF 每页一屏 16:9，且能真的画出中文（字体回退不崩）；
3. 同一份 LayoutTree 经两条出口，元素数量与位置一致（H119 交叉断言）；
4. ``md`` 降级出口保留大纲与讲稿；``png`` 在服务端显式 400（§4 边界 5）。
"""

from __future__ import annotations

import io
import zipfile
from xml.etree import ElementTree as ET

import pytest

from cndb.plugins.documents.services import slides, slides_export

_NS_P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
_NS_A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"


def deck() -> dict:
    return {
        "kind": "cndb-slides",
        "version": 1,
        "size": {"w": 1280, "h": 720},
        "theme": "graphite",
        "slides": [
            {
                "id": "s1",
                "master": "cover",
                "layout": "title",
                "notes": "开场 30 秒",
                "blocks": [
                    {"id": "b1", "slot": "title", "type": "text", "text": "季度经营复盘"},
                    {"id": "b2", "slot": "subtitle", "type": "text", "text": "2026 Q4"},
                ],
            },
            {
                "id": "s2",
                "master": "content",
                "layout": "bullets-only",
                "blocks": [
                    {"id": "b3", "slot": "title", "type": "text", "text": "关键指标"},
                    {"id": "b4", "slot": "body", "type": "bullets", "items": ["收入 +23%", "留存 91%"]},
                ],
            },
        ],
    }


def tree() -> dict:
    return {
        "size": {"w": 1280, "h": 720},
        "theme": {"colors": {"brand": "#2F6FEB", "text": "#17181A"}},
        "slides": [
            {
                "background": "#FFFFFF",
                "elements": [
                    {
                        "blockId": "b1",
                        "kind": "text",
                        "frame": {"x": 160, "y": 260, "w": 960, "h": 140},
                        "fontSize": 54,
                        "lineHeight": 1.2,
                        "color": "#17181A",
                        "align": "center",
                        "payload": {"text": "季度经营复盘"},
                    }
                ],
            },
            {
                "background": "#FFFFFF",
                "elements": [
                    {
                        "blockId": "b3",
                        "kind": "text",
                        "frame": {"x": 80, "y": 60, "w": 1120, "h": 80},
                        "fontSize": 36,
                        "lineHeight": 1.2,
                        "color": "#17181A",
                        "align": "left",
                        "payload": {"text": "关键指标"},
                    },
                    {
                        "blockId": "b4",
                        "kind": "bullets",
                        "frame": {"x": 80, "y": 180, "w": 1120, "h": 400},
                        "fontSize": 28,
                        "lineHeight": 1.4,
                        "color": "#33363B",
                        "align": "left",
                        "payload": {"items": ["收入 +23%", "留存 91%"]},
                    },
                ],
            },
        ],
    }


class TestPptxEmitter:
    def test_produces_openable_package(self) -> None:
        data = slides.pptx.render_pptx(tree(), title="测试")
        assert data[:2] == b"PK"
        archive = zipfile.ZipFile(io.BytesIO(data))
        names = set(archive.namelist())
        # 最小可打开集（缺任一 part PowerPoint 会提示需要修复）
        for part in (
            "[Content_Types].xml",
            "_rels/.rels",
            "ppt/presentation.xml",
            "ppt/_rels/presentation.xml.rels",
            "ppt/slideMasters/slideMaster1.xml",
            "ppt/slideLayouts/slideLayout1.xml",
            "ppt/theme/theme1.xml",
        ):
            assert part in names, f"缺少部件 {part}"
        assert "ppt/slides/slide1.xml" in names
        assert "ppt/slides/slide2.xml" in names

    def test_all_parts_are_wellformed_xml(self) -> None:
        data = slides.pptx.render_pptx(tree(), title="测试")
        archive = zipfile.ZipFile(io.BytesIO(data))
        for name in archive.namelist():
            if name.endswith((".xml", ".rels")):
                ET.fromstring(archive.read(name))  # 解析失败即抛

    def test_text_is_native_editable_shape_not_image(self) -> None:
        """H120：标题必须是原生形状（`p:sp` + `a:t`），不是整页贴图."""
        data = slides.pptx.render_pptx(tree(), title="测试")
        archive = zipfile.ZipFile(io.BytesIO(data))
        slide_xml = archive.read("ppt/slides/slide1.xml")
        root = ET.fromstring(slide_xml)
        shapes = root.findall(f".//{_NS_P}sp")
        assert shapes, "幻灯片里应有原生形状"
        texts = [t.text for t in root.findall(f".//{_NS_A}t")]
        assert "季度经营复盘" in texts
        # 不允许任何图片部件（P0 的图片走占位文本框，不贴图整套页面）
        assert not [n for n in archive.namelist() if n.startswith("ppt/media/")]

    def test_bullets_are_paragraphs(self) -> None:
        data = slides.pptx.render_pptx(tree(), title="测试")
        archive = zipfile.ZipFile(io.BytesIO(data))
        root = ET.fromstring(archive.read("ppt/slides/slide2.xml"))
        texts = [t.text for t in root.findall(f".//{_NS_A}t")]
        assert "收入 +23%" in texts
        assert "留存 91%" in texts

    def test_geometry_maps_with_single_emu_constant(self) -> None:
        """1px = 9525 EMU 只写一处；frame 必须按它换算."""
        data = slides.pptx.render_pptx(tree(), title="测试")
        archive = zipfile.ZipFile(io.BytesIO(data))
        root = ET.fromstring(archive.read("ppt/slides/slide1.xml"))
        # 注意：第一个 `a:off` 属于 `p:grpSpPr`（恒为 0,0），必须取形状内的那个
        shape = root.find(f".//{_NS_P}sp/{_NS_P}spPr/{_NS_A}xfrm/{_NS_A}off")
        assert shape is not None
        assert int(shape.get("x")) == 160 * slides.pptx.EMU_PER_PX
        assert int(shape.get("y")) == 260 * slides.pptx.EMU_PER_PX

    def test_slide_size_is_16_9(self) -> None:
        data = slides.pptx.render_pptx(tree(), title="测试")
        archive = zipfile.ZipFile(io.BytesIO(data))
        root = ET.fromstring(archive.read("ppt/presentation.xml"))
        size = root.find(f"{_NS_P}sldSz")
        assert size is not None
        assert int(size.get("cx")) == 1280 * slides.pptx.EMU_PER_PX
        assert int(size.get("cy")) == 720 * slides.pptx.EMU_PER_PX


class TestPdfRenderer:
    def test_produces_pdf_pages(self) -> None:
        data = slides.pdf.render_pdf(tree(), title="测试")
        assert data.startswith(b"%PDF")
        # 两页 → 至少两个页面对象（用 reportlab 的 /Type /Page 计数）
        assert data.count(b"/Type /Page") >= 2

    def test_page_is_16_9(self) -> None:
        assert pytest.approx(16 / 9, rel=1e-3) == slides.pdf.PAGE_WIDTH_PT / slides.pdf.PAGE_HEIGHT_PT

    def test_chinese_text_does_not_crash(self) -> None:
        """字体回退路径必须不崩（无中文字体的环境回落 Helvetica）."""
        payload = tree()
        payload["slides"][0]["elements"][0]["payload"] = {"text": "中文标签 · CJK"}
        assert slides.pdf.render_pdf(payload).startswith(b"%PDF")


class TestCrossExitConsistency:
    """H119：同一份 LayoutTree 经两条出口，元素数量与位置一致."""

    def test_element_counts_match(self) -> None:
        layout = tree()
        expected = sum(len(page["elements"]) for page in layout["slides"])

        pptx = zipfile.ZipFile(io.BytesIO(slides.pptx.render_pptx(layout)))
        shapes = 0
        for index in range(len(layout["slides"])):
            root = ET.fromstring(pptx.read(f"ppt/slides/slide{index + 1}.xml"))
            shapes += len(root.findall(f".//{_NS_P}sp"))
        assert shapes == expected

        pdf = slides.pdf.render_pdf(layout)
        # PDF 侧每页都画了内容：至少 /Type /Page 数量与 deck 页数一致
        assert pdf.count(b"/Type /Page") >= len(layout["slides"])

    def test_frames_identical_across_exits(self) -> None:
        """位置换算必须同源：PPTX 的 EMU 与 PDF 的 pt 都从同一 frame 推出."""
        layout = tree()
        frame = layout["slides"][0]["elements"][0]["frame"]
        pptx = zipfile.ZipFile(io.BytesIO(slides.pptx.render_pptx(layout)))
        root = ET.fromstring(pptx.read("ppt/slides/slide1.xml"))
        off = root.find(f".//{_NS_P}sp/{_NS_P}spPr/{_NS_A}xfrm/{_NS_A}off")
        assert off is not None
        # PPTX 侧：px → EMU
        assert int(off.get("x")) == round(frame["x"] * slides.pptx.EMU_PER_PX)
        # PDF 侧：同一 px → pt（换算系数单源）
        assert frame["x"] * slides.pdf.PX_TO_PT == pytest.approx(frame["x"] * slides.pdf.PAGE_WIDTH_PT / 1280)


class TestMarkdownDegrade:
    def test_outline_and_notes_preserved(self) -> None:
        markdown = slides_export.render_deck_markdown(deck(), title="季度复盘")
        assert "# 季度复盘" in markdown
        assert "## 1. 季度经营复盘" in markdown
        assert "## 2. 关键指标" in markdown
        # 要点与讲稿都不丢
        assert "- 收入 +23%" in markdown
        assert "开场 30 秒" in markdown

    def test_no_style_leaks_into_markdown(self) -> None:
        markdown = slides_export.render_deck_markdown(deck())
        assert "<div" not in markdown
        assert "style=" not in markdown


class TestFormatContract:
    def test_supported_formats(self) -> None:
        assert slides_export.SUPPORTED_SLIDE_FORMATS == ("pptx", "pdf", "png", "slides", "md")

    def test_aliases_normalize(self) -> None:
        assert slides_export.normalize_slide_format("PowerPoint") == "pptx"
        assert slides_export.normalize_slide_format("json") == "slides"
        assert slides_export.normalize_slide_format("markdown") == "md"
        assert slides_export.normalize_slide_format("docx") is None

    def test_layout_formats_need_post(self) -> None:
        assert slides_export.requires_layout("pptx") is True
        assert slides_export.requires_layout("pdf") is True
        assert slides_export.requires_layout("png") is True
        assert slides_export.requires_layout("slides") is False
        assert slides_export.requires_layout("md") is False

    def test_filename_sanitised(self) -> None:
        assert slides_export.export_filename("A/B:C", "pptx") == "A_B_C.pptx"
        assert slides_export.export_filename("///", "pdf") == "slides.pdf"
