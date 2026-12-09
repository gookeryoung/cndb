"""docx 简化 HTML 预览的渲染层（ADR 0249 P2 / H110）.

直接构造 ``DocxDocument`` 喂给 ``render_body``，覆盖行内样式、段落样式白名单、
列表栈、合并表格、图片与分页分隔。两条硬口径：

- **H109 不丢内容 / 不丢结构**：空段落保留为「撑间距」节点、分页保留可见分隔、
  合并格只输出一次内容；
- **H110 样式白名单**：所有 inline style 只能是枚举或「数值 + 固定单位」，
  不得把 OOXML 原始串拼进属性（这里顺带断言没有裸的 ``pt`` 之外单位）。
"""

from __future__ import annotations

import re
import struct
import zlib

import pytest

from cndb.plugins.documents.services.preview.docx_html import render_body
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


def _png(size: int = 4) -> bytes:
    def chunk(tag: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
        )

    raw = b"".join(b"\x00" + b"\xff\x00\x00" * size for _ in range(size))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


class TestInlineMarkup:
    """行内样式 → HTML 标签（顺序：内到外 sup → del → u → em → strong → mark → span）."""

    @pytest.mark.parametrize(
        ("run", "fragment"),
        [
            (Run(text="粗", bold=True), "<strong>"),
            (Run(text="斜", italic=True), "<em>"),
            (Run(text="下划线", underline=True), "<u>"),
            (Run(text="删除", strike=True), "<del>"),
            (Run(text="修订", deleted=True), "<del>"),
            (Run(text="上标", superscript=True), "<sup>"),
            (Run(text="脚注", footnote="5"), "<sup>"),
            (Run(text="下标", subscript=True), "<sub>"),
            (Run(text="高亮", highlight="yellow"), "<mark"),
        ],
    )
    def test_inline_style_tags(self, run: Run, fragment: str) -> None:
        assert fragment in render_body(DocxDocument(blocks=[Paragraph(runs=[run])]))

    def test_span_carries_size_font_and_color(self) -> None:
        run = Run(text="样式", size_pt=15, font_name="SimSun", color="#ff0000")
        markup = render_body(DocxDocument(blocks=[Paragraph(runs=[run])]))
        assert "font-size:15pt" in markup
        assert "font-family:SimSun" in markup
        assert "color:#ff0000" in markup

    def test_tab_and_newline_and_escape(self) -> None:
        markup = render_body(DocxDocument(blocks=[Paragraph(runs=[Run(text="a\tb\nc<d>")])]))
        assert "    " in markup  # tab → 4 空格
        assert "<br>" in markup
        assert "&lt;d&gt;" in markup

    def test_image_run_renders_img(self) -> None:
        markup = render_body(
            DocxDocument(blocks=[Paragraph(runs=[Run(text="", image=Image(blob=_png(), mime="image/png"))])])
        )
        assert "<img" in markup
        assert "data:image/png;base64," in markup


class TestParagraphStyleWhitelist:
    """H110：内联 style 只能是枚举值或「数值 + 固定单位」."""

    def test_all_paragraph_properties_become_whitelisted_styles(self) -> None:
        paragraph = Paragraph(
            runs=[Run(text="样式段")],
            align="center",
            indent_first_pt=24,
            indent_left_pt=12,
            indent_right_pt=6,
            space_before_pt=10,
            space_after_pt=18,
            line_spacing=1.5,
        )
        markup = render_body(DocxDocument(blocks=[paragraph]))
        assert "text-align:center" in markup
        assert "text-indent:24pt" in markup
        assert "margin-top:10pt" in markup
        assert "margin-bottom:18pt" in markup
        assert "margin-left:12pt" in markup
        assert "margin-right:6pt" in markup
        assert "line-height:150%" in markup, "行距必须落成带单位的百分比（H110 白名单会丢弃无单位倍数）"
        # 白名单反向断言：除 pt / 无单位倍数 / 颜色 / 字体名外，不得出现别的单位
        for value in re.findall(r"[a-z-]+:([^;\"]+)", markup):
            assert re.fullmatch(
                r"[\d.]+(?:pt|%|em|px)|[\d.]+|#[0-9a-f]{6}|center|left|right|justify|[A-Za-z ]+", value
            ), value


class TestBlockStructure:
    """列表栈 / 标题 / 空段落 / 分页分隔 / 嵌套表格（H109）."""

    def test_heading_levels_and_clamp(self) -> None:
        markup = render_body(
            DocxDocument(
                blocks=[
                    Paragraph(runs=[Run(text="一级")], heading_level=1),
                    Paragraph(runs=[Run(text="超范围")], heading_level=9),
                ]
            )
        )
        assert "<h1" in markup
        assert "<h6" in markup, "超过 6 级要夹取到 h6，不得输出 h9"

    def test_blank_paragraph_is_preserved(self) -> None:
        markup = render_body(DocxDocument(blocks=[Paragraph(runs=[])]))
        assert "cn-docx-blank" in markup

    def test_page_break_divider(self) -> None:
        markup = render_body(
            DocxDocument(blocks=[Paragraph(runs=[Run(text="前")]), Paragraph(runs=[], page_break_before=True)])
        )
        assert "cn-docx-pagebreak" in markup

    def test_nested_list_levels_open_and_close(self) -> None:
        blocks = [
            Paragraph(runs=[Run(text="一级有序")], list_info=ListInfo(num_fmt="decimal", level=0)),
            Paragraph(runs=[Run(text="二级无序")], list_info=ListInfo(num_fmt="bullet", level=1)),
            Paragraph(runs=[Run(text="回到一级")], list_info=ListInfo(num_fmt="decimal", level=0)),
            Paragraph(runs=[Run(text="正文")]),
        ]
        markup = render_body(DocxDocument(blocks=blocks))
        assert markup.count("<ol>") == 1
        assert markup.count("<ul>") == 1
        assert markup.count("</ol>") == 1
        assert markup.count("</ul>") == 1
        assert markup.count("<li") == 3

    def test_table_merged_cells_and_header(self) -> None:
        table = Table(
            rows=[
                TableRow(cells=[TableCell(children=[Paragraph(runs=[Run(text="表头")])], colspan=2)]),
                TableRow(
                    cells=[
                        TableCell(children=[Paragraph(runs=[Run(text="纵向合并")])], rowspan=2),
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
        markup = render_body(DocxDocument(blocks=[table]))
        assert 'colspan="2"' in markup
        assert 'rowspan="2"' in markup
        assert markup.count("纵向合并") == 1, "续行格不得重复输出内容（D6）"

    def test_empty_table_renders_nothing(self) -> None:
        assert render_body(DocxDocument(blocks=[Table(rows=[])])) == ""

    def test_standalone_image_block(self) -> None:
        markup = render_body(DocxDocument(blocks=[Image(blob=_png(), mime="image/png", width_pt=40, height_pt=40)]))
        assert "<img" in markup
