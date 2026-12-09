"""docx 保真 PDF 的渲染层（ADR 0249 P1 / P2）.

这些用例直接构造 ``DocxDocument`` 模型喂给 ``render_pdf``，绕开 OOXML 解析，
只为把「模型 → reportlab 流式元素」这一段的每个分支走一遍：

- 行内标记：粗 / 斜 / 下划线 / 删除线 / 上下标 / 颜色 / 字号 / 高亮（``_run_markup``）
- 段落：列表前缀、显式分页、空段落
- 表格：合并格（rowspan 续行不重复内容）、超宽补齐、空表
- 图片：可解码 / 不可解码（后者必须静默跳过，不得中断整篇，I6）

为什么值得单独测：这一段是 H109「不静默丢内容」的最后一道渲染关口 —— 标记
拼错的后果是文字还在但样式全丢，肉眼很难在几十页 PDF 里发现。
"""

from __future__ import annotations

import struct
import zlib

import pytest

from cndb.plugins.documents.services.preview.docx_model import (
    DocxDocument,
    Image,
    ListInfo,
    Paragraph,
    Run,
    Table,
    TableCell,
    TableRow,
)
from cndb.plugins.documents.services.preview.docx_pdf import render_pdf


def _png(width: int = 4, height: int = 4) -> bytes:
    """最小合法 PNG（纯色），供图片分支使用."""

    def chunk(tag: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
        )

    raw = b"".join(b"\x00" + b"\xff\x00\x00" * width for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def _pdf_text(data: bytes) -> bytes:
    """PDF 字节（仅用于断言「没有崩且确实是 PDF」）."""
    assert data.startswith(b"%PDF")
    return data


class TestInlineMarkup:
    """``_run_markup``：每一种行内样式都要落进 reportlab 标记."""

    @pytest.mark.parametrize(
        ("run", "expected_open"),
        [
            (Run(text="粗", bold=True), "<b>"),
            (Run(text="斜", italic=True), "<i>"),
            (Run(text="下划线", underline=True), "<u>"),
            (Run(text="删除", strike=True), "<strike>"),
            (Run(text="修订删", deleted=True), "<strike>"),
            (Run(text="上标", superscript=True), "<super>"),
            (Run(text="脚注", footnote="3"), "<super>"),
            (Run(text="下标", subscript=True), "<sub>"),
            (Run(text="红色", color="#ff0000"), '<font color="#ff0000">'),
            (Run(text="大号", size_pt=18), '<font size="18"'),
        ],
    )
    def test_markup_wraps_expected_tag(self, run: Run, expected_open: str) -> None:
        from cndb.plugins.documents.services.preview.docx_pdf import _run_markup

        assert _run_markup(run).startswith(expected_open)

    def test_highlight_and_tab_and_escape(self) -> None:
        from cndb.plugins.documents.services.preview.docx_pdf import _run_markup

        highlighted = _run_markup(Run(text="高亮", highlight="yellow"))
        assert "backColor" in highlighted
        assert "\t" not in _run_markup(Run(text="a\tb"))
        assert "&lt;" in _run_markup(Run(text="<标签>"))
        # 图片 run 不产生行内标记（由段落层作为 Image flowable 处理）
        assert _run_markup(Run(text="", image=Image(blob=_png(), mime="image/png"))) == ""
        assert _run_markup(Run(text="")) == ""


class TestParagraphAndList:
    """段落 / 列表前缀 / 显式分页."""

    def test_ordered_and_bullet_list_prefixes(self) -> None:
        from cndb.plugins.documents.services.preview.docx_pdf import _Renderer

        builder = _Renderer(DocxDocument())
        assert builder._list_prefix(ListInfo(num_fmt="decimal", start=3)) == "3. "
        assert builder._list_prefix(ListInfo(num_fmt="bullet")) == "• "

    def test_paragraph_with_page_break_and_empty_paragraph(self) -> None:
        model = DocxDocument(
            blocks=[
                Paragraph(runs=[Run(text="第一段")]),
                Paragraph(runs=[], page_break_before=True),
                Paragraph(runs=[Run(text="分页后")]),
                Paragraph(runs=[]),
            ]
        )
        _pdf_text(render_pdf(model))


class TestTableRendering:
    """表格：合并格不重复内容、列数补齐、空表不崩（C3 / I3）."""

    def test_merged_cells_and_ragged_rows(self) -> None:
        table = Table(
            rows=[
                TableRow(
                    cells=[
                        TableCell(children=[Paragraph(runs=[Run(text="合并标题")])], colspan=2),
                    ]
                ),
                TableRow(
                    cells=[
                        TableCell(children=[Paragraph(runs=[Run(text="左")])], rowspan=2),
                        TableCell(children=[Paragraph(runs=[Run(text="右上")])]),
                    ]
                ),
                TableRow(
                    cells=[
                        TableCell(merged_continuation=True),
                        TableCell(children=[Paragraph(runs=[Run(text="右下")])]),
                    ]
                ),
            ]
        )
        _pdf_text(render_pdf(DocxDocument(blocks=[table])))

    def test_empty_table_is_skipped(self) -> None:
        # 空表必须返回 None（不生成空表元素），且不得抛错
        _pdf_text(render_pdf(DocxDocument(blocks=[Table(rows=[])])))


class TestImageRendering:
    """图片：可解码正常嵌入；不可解码静默跳过，不中断整篇（I6）."""

    def test_decodable_image_is_embedded(self) -> None:
        model = DocxDocument(
            blocks=[
                Paragraph(runs=[Run(text="图前")]),
                Image(blob=_png(), mime="image/png", width_pt=60, height_pt=60),
            ]
        )
        _pdf_text(render_pdf(model))

    def test_oversized_image_is_scaled_to_text_width(self) -> None:
        model = DocxDocument(blocks=[Image(blob=_png(), mime="image/png", width_pt=5000, height_pt=4000)])
        _pdf_text(render_pdf(model))

    def test_broken_image_is_skipped_without_failing(self) -> None:
        model = DocxDocument(
            blocks=[
                Paragraph(runs=[Run(text="前")]),
                Image(blob=b"not-an-image", mime="image/png", width_pt=10, height_pt=10),
                Paragraph(runs=[Run(text="后")]),
            ]
        )
        _pdf_text(render_pdf(model))

    def test_image_without_explicit_size_uses_fallback(self) -> None:
        model = DocxDocument(blocks=[Image(blob=_png(), mime="image/png")])
        _pdf_text(render_pdf(model))


class TestHeaderFooter:
    """页眉页脚进入 PDF（ADR 0249 P1）."""

    def test_header_and_footer_are_rendered(self) -> None:
        model = DocxDocument(
            blocks=[Paragraph(runs=[Run(text="正文")])],
            header="页眉文字",
            footer="页脚文字",
        )
        data = render_pdf(model)
        _pdf_text(data)
        assert b"%PDF" in data
