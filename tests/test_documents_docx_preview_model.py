"""docx 预览的模型层与渲染层契约（ADR 0249 P0 / P2）.

这些用例守的是三条不该退化的性质：

- **H109 / I3 不静默丢内容**：原件里的文本必须全部进入模型与渲染产物。
  用户报的「预览与实际差异很大」里最刺眼的部分不是排版，而是超链接文字、
  文本框、修订、公式、脚注、嵌套表格整块消失。
- **H108 / I2 分层**：解析只在 ``docx_model``，渲染后端不碰 XML。
- **H110 / I4 样式白名单**：内联 style 只能是枚举或「数值 + 固定单位」。
"""

from __future__ import annotations

import io
import re
import zipfile

import pytest

from cndb.plugins.documents.services.preview import docx_html, docx_model
from cndb.plugins.documents.services.preview.docx_model import Paragraph, Table, parse_docx

_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def _base_docx() -> bytes:
    from docx import Document

    document = Document()
    document.add_paragraph("正文段落")
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def _inject(document_xml_mutator) -> bytes:
    """在既有 docx 上直接改 word/document.xml（构造 python-docx 造不出的结构）."""
    raw = _base_docx()
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        files = {name: archive.read(name) for name in archive.namelist()}
    xml = files["word/document.xml"].decode("utf-8")
    files["word/document.xml"] = document_xml_mutator(xml).encode("utf-8")
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as out:
        for name, blob in files.items():
            out.writestr(name, blob)
    return buffer.getvalue()


def _model_text(data: bytes) -> str:
    return parse_docx(data).text


class TestNoSilentContentLoss:
    """H109 / I3：每一类曾静默丢失的内容都要进模型。"""

    def test_hyperlink_text_is_kept(self) -> None:
        # 旧实现只遍历 paragraph.runs，w:hyperlink 里的 run 不在其中（12 字 → 6 字）
        data = _inject(
            lambda xml: xml.replace(
                "<w:r><w:t>正文段落</w:t></w:r>",
                '<w:r><w:t>前缀</w:t></w:r><w:hyperlink w:id="hl1"><w:r><w:t>链接文字</w:t></w:r></w:hyperlink>',
            )
        )
        text = _model_text(data)
        assert "前缀" in text
        assert "链接文字" in text, "超链接文字不得丢失（ADR 0249 C3）"

    def test_textbox_content_is_kept(self) -> None:
        data = _inject(
            lambda xml: xml.replace(
                "<w:r><w:t>正文段落</w:t></w:r>",
                "<w:r><w:t>正文段落</w:t></w:r><w:r><w:pict><v:shape "
                'xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent>'
                "<w:p><w:r><w:t>文本框里的字</w:t></w:r></w:p>"
                "</w:txbxContent></v:textbox></v:shape></w:pict></w:r>",
            )
        )
        assert "文本框里的字" in _model_text(data), "文本框内容不得丢失（ADR 0249 C3）"

    def test_tracked_changes_are_kept(self) -> None:
        data = _inject(
            lambda xml: xml.replace(
                "<w:r><w:t>正文段落</w:t></w:r>",
                "<w:r><w:t>正文段落</w:t></w:r>"
                "<w:ins><w:r><w:t>插入的文字</w:t></w:r></w:ins>"
                "<w:del><w:r><w:delText>删掉的文字</w:delText></w:r></w:del>",
            )
        )
        text = _model_text(data)
        assert "插入的文字" in text
        assert "删掉的文字" in text, "修订删除的文字也应可见（标记为 deleted）"

    def test_math_is_kept(self) -> None:
        data = _inject(
            lambda xml: xml.replace(
                "</w:body>",
                '<w:p xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">'
                "<m:oMath><m:r><m:t>x=2</m:t></m:r></m:oMath></w:p></w:body>",
            )
        )
        assert "x=2" in _model_text(data), "公式内容不得丢失（ADR 0249 C3）"

    def test_nested_table_is_kept(self) -> None:
        from docx import Document

        document = Document()
        table = document.add_table(rows=1, cols=1)
        table.cell(0, 0).text = "外格"
        inner = table.cell(0, 0).add_table(rows=1, cols=1)
        inner.cell(0, 0).text = "嵌套表格内容"
        buffer = io.BytesIO()
        document.save(buffer)
        assert "嵌套表格内容" in _model_text(buffer.getvalue()), "嵌套表格不得整块消失（ADR 0249 C3）"


class TestMergedCells:
    """D6：合并格按 tc 序列算 span，不得重复内容（旧实现输出 4 次）。"""

    def test_horizontal_merge_reports_colspan_once(self) -> None:
        from docx import Document

        document = Document()
        table = document.add_table(rows=2, cols=3)
        table.cell(0, 0).merge(table.cell(0, 2))
        table.cell(0, 0).text = "合并标题"
        buffer = io.BytesIO()
        document.save(buffer)

        model = parse_docx(buffer.getvalue())
        block = next(block for block in model.blocks if isinstance(block, Table))
        first_row = block.rows[0]
        assert len(first_row.cells) == 1, "合并后应只有一个起始格"
        assert first_row.cells[0].colspan == 3
        assert block.text.count("合并标题") == 1, "合并内容不得重复"

    def test_vertical_merge_reports_rowspan(self) -> None:
        from docx import Document

        document = Document()
        table = document.add_table(rows=3, cols=1)
        table.cell(0, 0).merge(table.cell(2, 0))
        table.cell(0, 0).text = "纵向标题"
        buffer = io.BytesIO()
        document.save(buffer)

        model = parse_docx(buffer.getvalue())
        block = next(block for block in model.blocks if isinstance(block, Table))
        assert block.rows[0].cells[0].rowspan == 3
        assert sum(1 for row in block.rows for cell in row.cells if cell.merged_continuation) == 2


class TestTypographyFields:
    """C4：排版属性必须进模型（旧实现一条都不读）。"""

    def test_paragraph_properties(self) -> None:
        from docx import Document
        from docx.enum.text import WD_ALIGN_PARAGRAPH
        from docx.shared import Pt

        document = Document()
        paragraph = document.add_paragraph("居中缩进")
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        paragraph.paragraph_format.first_line_indent = Pt(24)
        paragraph.paragraph_format.left_indent = Pt(12)
        paragraph.paragraph_format.space_before = Pt(10)
        paragraph.paragraph_format.space_after = Pt(18)
        paragraph.paragraph_format.line_spacing = 1.5
        buffer = io.BytesIO()
        document.save(buffer)

        model = parse_docx(buffer.getvalue())
        block = next(block for block in model.blocks if isinstance(block, Paragraph))
        assert block.align == "center"
        assert block.indent_first_pt == pytest.approx(24, abs=0.5)
        assert block.indent_left_pt == pytest.approx(12, abs=0.5)
        assert block.space_before_pt == pytest.approx(10, abs=0.5)
        assert block.space_after_pt == pytest.approx(18, abs=0.5)
        assert block.line_spacing == pytest.approx(1.5, abs=0.05)

    def test_run_properties_and_font_alias(self) -> None:
        from docx import Document
        from docx.shared import Pt, RGBColor

        document = Document()
        run = document.add_paragraph().add_run("描红大字")
        run.font.size = Pt(22)
        run.font.color.rgb = RGBColor(0xC0, 0x00, 0x00)
        run.font.name = "宋体"
        run.font.strike = True
        run.font.superscript = True
        buffer = io.BytesIO()
        document.save(buffer)

        model = parse_docx(buffer.getvalue())
        block = next(block for block in model.blocks if isinstance(block, Paragraph))
        run_model = block.runs[0]
        assert run_model.size_pt == pytest.approx(22, abs=0.5)
        assert run_model.color == "#c00000"
        assert run_model.strike is True
        assert run_model.superscript is True
        # D8：字体名走映射表，不新装字族
        assert run_model.font_name == docx_model.DOCX_FONT_ALIASES["宋体"]

    def test_blank_paragraph_is_kept(self) -> None:
        from docx import Document

        document = Document()
        document.add_paragraph("上段")
        document.add_paragraph("")
        document.add_paragraph("下段")
        buffer = io.BytesIO()
        document.save(buffer)

        model = parse_docx(buffer.getvalue())
        paragraphs = [block for block in model.blocks if isinstance(block, Paragraph)]
        assert any(block.is_blank for block in paragraphs), "空段落承载视觉间距，不得丢弃"

    def test_numpr_list_is_recognized(self) -> None:
        # C4：Word「点项目符号按钮」产生 List Paragraph + w:numPr，样式名不含 List Bullet
        data = _inject(
            lambda xml: xml.replace(
                "<w:r><w:t>正文段落</w:t></w:r>",
                '<w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr>'
                '<w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>'
                "<w:r><w:t>正文段落</w:t></w:r>",
            )
        )
        model = parse_docx(data)
        block = next(block for block in model.blocks if isinstance(block, Paragraph))
        assert block.list_info is not None, "w:numPr 列表必须被识别（不能只看样式名）"

    def test_list_level_nesting(self) -> None:
        from docx import Document

        document = Document()
        document.add_paragraph("一级", style="List Bullet")
        document.add_paragraph("二级", style="List Bullet 2")
        buffer = io.BytesIO()
        document.save(buffer)

        model = parse_docx(buffer.getvalue())
        levels = [
            block.list_info.level
            for block in model.blocks
            if isinstance(block, Paragraph) and block.list_info is not None
        ]
        assert levels == [0, 1], "ilvl 层级必须保留，否则三级列表全平铺"


class TestHtmlRenderer:
    """C6 / I4：HTML 后端吃模型、样式白名单、内容不丢。"""

    _STYLE_RE = re.compile(r'style="([^"]*)"')

    def test_no_raw_ooxml_leaks_into_style(self) -> None:
        from docx import Document
        from docx.enum.text import WD_ALIGN_PARAGRAPH
        from docx.shared import Pt

        document = Document()
        paragraph = document.add_paragraph("样式白名单")
        paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        paragraph.paragraph_format.left_indent = Pt(30)
        buffer = io.BytesIO()
        document.save(buffer)

        markup = docx_html.render_body(parse_docx(buffer.getvalue()))
        for style in self._STYLE_RE.findall(markup):
            for declaration in style.split(";"):
                if not declaration:
                    continue
                _prop, _, value = declaration.partition(":")
                assert re.fullmatch(r"-?\d+(\.\d+)?(pt|px|%|em)?", value) or re.fullmatch(
                    r"[a-z\-]+|#[0-9a-f]{6}|[A-Za-z0-9 \-]{1,40}", value
                ), f"样式值不在白名单内：{declaration!r}"

    def test_html_keeps_every_model_text(self) -> None:
        data = _inject(
            lambda xml: xml.replace(
                "<w:r><w:t>正文段落</w:t></w:r>",
                '<w:r><w:t>前缀</w:t></w:r><w:hyperlink w:id="hl1"><w:r><w:t>链接文字</w:t></w:r></w:hyperlink>',
            )
        )
        model = parse_docx(data)
        markup = docx_html.render_body(model)
        assert "链接文字" in markup

    def test_merged_cell_outputs_colspan(self) -> None:
        from docx import Document

        document = Document()
        table = document.add_table(rows=2, cols=3)
        table.cell(0, 0).merge(table.cell(0, 2))
        table.cell(0, 0).text = "合并标题"
        buffer = io.BytesIO()
        document.save(buffer)

        markup = docx_html.render_body(parse_docx(buffer.getvalue()))
        assert 'colspan="3"' in markup
        assert markup.count("合并标题") == 1


class TestLayering:
    """H108 / I2：渲染后端不得自行解析 XML。"""

    def test_renderers_do_not_import_docx(self) -> None:
        from pathlib import Path

        base = Path(docx_html.__file__).parent
        for name in ("docx_html.py", "docx_pdf.py"):
            source = (base / name).read_text(encoding="utf-8")
            code = re.sub(r'""".*?"""', "", source, flags=re.S)
            code = re.sub(r"#[^\n]*", "", code)
            assert "from docx import" not in code, f"{name} 不得自行解析 OOXML（ADR 0249 I2）"
            assert "docx.oxml" not in code, f"{name} 不得触碰 XML（ADR 0249 I2）"


class TestInlineContainerCoverage:
    """段落子元素里的容器与少见引用（ADR 0249 C3：宁可不排版，不可丢内容）.

    这些分支此前从未被覆盖：脚注 / 尾注引用、smartTag、块级内容控件（sdt）、
    域（fldSimple），以及"还没识别的容器"兜底。它们共同的风险是同一个——新增
    一类 OOXML 容器时悄悄丢字，而 H109 的硬指标是「原件文本量 ≤ 模型文本量」。
    """

    def test_footnote_and_endnote_references_become_superscript_marks(self) -> None:
        data = _inject(
            lambda xml: xml.replace(
                "<w:r><w:t>正文段落</w:t></w:r>",
                "<w:r><w:t>正文段落</w:t></w:r>"
                '<w:r><w:footnoteReference w:id="3"/></w:r>'
                '<w:r><w:endnoteReference w:id="7"/></w:r>',
            )
        )
        model = parse_docx(data)
        paragraph = next(b for b in model.blocks if isinstance(b, Paragraph))
        marks = [r for r in paragraph.runs if r.footnote]
        assert [m.text for m in marks] == ["[3]", "[7]"]
        assert all(m.superscript for m in marks), "脚注 / 尾注标记必须是上标"

    def test_smart_tag_sdt_and_field_simple_keep_text(self) -> None:
        data = _inject(
            lambda xml: xml.replace(
                "<w:r><w:t>正文段落</w:t></w:r>",
                "<w:r><w:t>正文段落</w:t></w:r>"
                '<w:smartTag w:element="place"><w:r><w:t>智能标记字</w:t></w:r></w:smartTag>'
                "<w:sdt><w:sdtContent><w:r><w:t>控件里的字</w:t></w:r></w:sdtContent></w:sdt>"
                '<w:fldSimple w:instr="DATE"><w:r><w:t>域结果</w:t></w:r></w:fldSimple>',
            )
        )
        text = _model_text(data)
        assert "智能标记字" in text
        assert "控件里的字" in text
        assert "域结果" in text

    def test_unknown_container_falls_back_to_text_salvage(self) -> None:
        # 兜底分支：任何没识别的容器，也要把里面的 w:t 挖出来（I3）
        data = _inject(
            lambda xml: xml.replace(
                "<w:r><w:t>正文段落</w:t></w:r>",
                "<w:r><w:t>正文段落</w:t></w:r><w:customXml><w:r><w:t>陌生容器里的字</w:t></w:r></w:customXml>",
            )
        )
        assert "陌生容器里的字" in _model_text(data)

    def test_math_paragraph_wrapper_is_kept(self) -> None:
        # oMathPara（独立公式段）与 oMath 共用同一分支，覆盖它避免只测到一半
        data = _inject(
            lambda xml: xml.replace(
                "</w:body>",
                '<w:p xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">'
                "<m:oMathPara><m:oMath><m:r><m:t>y=3</m:t></m:r></m:oMath></m:oMathPara></w:p></w:body>",
            )
        )
        assert "y=3" in _model_text(data)


class TestParagraphPropertiesEdges:
    """段落排版属性的边界取值（D5：全部归一化为 pt / 枚举）."""

    def _paragraph(self, ppr_xml: str) -> Paragraph:
        data = _inject(
            lambda xml: xml.replace(
                "<w:r><w:t>正文段落</w:t></w:r>",
                f"<w:pPr>{ppr_xml}</w:pPr><w:r><w:t>正文段落</w:t></w:r>",
            )
        )
        model = parse_docx(data)
        return next(b for b in model.blocks if isinstance(b, Paragraph))

    def test_line_spacing_with_exact_rule_is_twips(self) -> None:
        # rule != auto 时 w:line 是 twips（360 twips = 18pt）
        block = self._paragraph('<w:spacing w:line="360" w:lineRule="exact"/>')
        assert block.line_spacing is not None
        assert block.line_spacing == pytest.approx(18, abs=0.5)

    def test_line_spacing_with_auto_rule_is_multiple(self) -> None:
        # rule = auto 时 w:line 是 1/240 倍（360 → 1.5 倍）
        block = self._paragraph('<w:spacing w:line="360" w:lineRule="auto"/>')
        assert block.line_spacing == pytest.approx(1.5, abs=0.05)

    def test_page_break_before_respects_explicit_false(self) -> None:
        assert self._paragraph('<w:pageBreakBefore w:val="1"/>').page_break_before is True
        assert self._paragraph('<w:pageBreakBefore w:val="0"/>').page_break_before is False

    def test_outline_level_maps_to_heading_and_ignores_out_of_range(self) -> None:
        assert self._paragraph('<w:outlineLvl w:val="1"/>').heading_level == 2
        # 超范围（9 → 10 级）不采用，回落样式判定（此处无样式 → None）
        assert self._paragraph('<w:outlineLvl w:val="9"/>').heading_level is None


class TestHeadingFromStyle:
    """样式名 → 标题层级（中英文样式名都要认）."""

    @pytest.mark.parametrize(
        ("style", "expected"),
        [("Title", 1), ("标题", 1), ("Subtitle", 2), ("副标题", 2), ("Heading 3", 3), ("正文", None)],
    )
    def test_style_name_mapping(self, style: str, expected: int | None) -> None:
        from cndb.plugins.documents.services.preview.docx_model import _heading_from_style

        assert _heading_from_style(style) == expected


class TestValueNormalization:
    """字号 / 长度 / 颜色 / 字体名的归一与容错（D5 / D8）."""

    @pytest.mark.parametrize(
        ("raw", "expected"),
        [("FF0000", "#ff0000"), ("ff0000", "#ff0000"), ("auto", None), ("F00", None), ("GGGGGG", None), ("", None)],
    )
    def test_color_normalization(self, raw: str, expected: str | None) -> None:
        from cndb.plugins.documents.services.preview.docx_model import _normalize_color

        assert _normalize_color(raw) == expected

    @pytest.mark.parametrize("raw", ["abc", "", None, "12pt"])
    def test_invalid_numeric_values_do_not_raise(self, raw) -> None:
        from cndb.plugins.documents.services.preview.docx_model import _emu, _half_points

        assert _half_points(raw) is None
        assert _emu(raw) is None

    def test_font_alias_mapping_and_empty(self) -> None:
        from cndb.plugins.documents.services.preview.docx_model import _map_font

        assert _map_font("") is None
        assert _map_font(None) is None
        # 未命中别名时保留原名，交由渲染层回落
        assert _map_font("Some Unknown Font") == "Some Unknown Font"


class TestNumberingTolerance:
    """numbering.xml 的畸形取值不得让解析失败（真实 Word 文件里确实存在）."""

    def test_malformed_ilvl_and_start_fall_back(self) -> None:
        from docx import Document

        document = Document()
        document.add_paragraph("列表项", style="List Bullet")
        buffer = io.BytesIO()
        document.save(buffer)

        raw = buffer.getvalue()
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            files = {name: archive.read(name) for name in archive.namelist()}
        numbering = files["word/numbering.xml"].decode("utf-8")
        # ilvl 非整数 + start 非整数：都必须被容错，不得抛错
        numbering = numbering.replace('w:ilvl="0"', 'w:ilvl="x"', 1)
        numbering = numbering.replace('w:start w:val="1"', 'w:start w:val="oops"', 1)
        files["word/numbering.xml"] = numbering.encode("utf-8")

        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as writer:
            for name, blob in files.items():
                writer.writestr(name, blob)

        model = parse_docx(out.getvalue())
        assert any(isinstance(b, Paragraph) for b in model.blocks)


class TestSectionGeometry:
    """页面尺寸 / 四边页边距 / 页眉页脚（ADR 0249 P1：打印版式依赖这些值）."""

    def _docx_with(self, **kwargs) -> bytes:
        from docx import Document

        document = Document()
        document.add_paragraph("正文")
        section = document.sections[0]
        for key, value in kwargs.items():
            setattr(section, key, value)
        buffer = io.BytesIO()
        document.save(buffer)
        return buffer.getvalue()

    def test_custom_page_size_and_margins(self) -> None:
        from docx.shared import Pt

        data = self._docx_with(top_margin=Pt(50), right_margin=Pt(40), bottom_margin=Pt(30), left_margin=Pt(20))
        model = parse_docx(data)
        assert model.page_margins[0] == pytest.approx(50, abs=0.5)
        assert model.page_margins[1] == pytest.approx(40, abs=0.5)
        assert model.page_margins[2] == pytest.approx(30, abs=0.5)
        assert model.page_margins[3] == pytest.approx(20, abs=0.5)
        assert model.page_size[0] > 0 and model.page_size[1] > 0

    def test_header_and_footer_text_are_extracted(self) -> None:
        from docx import Document

        document = Document()
        document.add_paragraph("正文")
        section = document.sections[0]
        section.header.paragraphs[0].text = "页眉文字"
        section.footer.paragraphs[0].text = "页脚文字"
        buffer = io.BytesIO()
        document.save(buffer)

        model = parse_docx(buffer.getvalue())
        assert "页眉文字" in model.header
        assert "页脚文字" in model.footer

    def test_vertical_merge_marks_continuation(self) -> None:
        from docx import Document

        document = Document()
        table = document.add_table(rows=2, cols=2)
        table.cell(0, 0).text = "纵向合并"
        table.cell(0, 0).merge(table.cell(1, 0))
        table.cell(0, 1).text = "右上"
        table.cell(1, 1).text = "右下"
        buffer = io.BytesIO()
        document.save(buffer)

        parsed = next(b for b in parse_docx(buffer.getvalue()).blocks if isinstance(b, Table))
        # 起始格声明 rowspan，续行格标记为 continuation（渲染端据此不重复输出内容）
        first_cell = parsed.rows[0].cells[0]
        assert first_cell.rowspan >= 2
        assert any(cell.merged_continuation for row in parsed.rows for cell in row.cells)

    def test_run_level_tab_and_explicit_page_break(self) -> None:
        data = _inject(
            lambda xml: xml.replace(
                "<w:r><w:t>正文段落</w:t></w:r>",
                '<w:r><w:t>前</w:t><w:tab/><w:t>后</w:t><w:br w:type="page"/><w:t>下一页</w:t></w:r>',
            )
        )
        paragraph = next(b for b in parse_docx(data).blocks if isinstance(b, Paragraph))
        assert "\t" in paragraph.text
        assert any(run.page_break for run in paragraph.runs), "run 内显式分页符必须被记录"
