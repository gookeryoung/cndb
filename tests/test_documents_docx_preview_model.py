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
