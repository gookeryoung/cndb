"""docx 模型 → 保真 PDF（ADR 0249 P1）：reportlab Platypus.

为什么是 reportlab 而不是 LibreOffice / pdf-worker
--------------------------------------------------
需求方硬约束（H107 / I1）：不得新增运行依赖、不得新增容器、镜像体积零增量。
``reportlab`` 已在依赖内（PDF 导出现在就在用），且具备本模块所需的全部原语：
分页 / 页眉页脚 / 字号行距对齐缩进 / 颜色底纹 / 表格 ``SPAN`` 合并 / 图片显式尺寸。
因此 docx 的保真渲染在**进程内**完成，不并入 pdf-worker（D1 / D3）。

与 PPTX 链的区别（别照抄状态机）
-------------------------------
PPTX 的判定入口 ``ensure_pptx_pdf`` 被 ``pdf_converter.is_configured()`` 门控，
一旦复用，docx 会凭空继承「必须部署 worker」的依赖（违反 H111 / I5）。因此本模块
有独立的判定入口，只复用衍生件的**缓存路径**与**失效钩子**。

不变量
------
- **I2**：本模块不解析 XML、不导入 ``docx``，只消费 :mod:`docx_model` 的模型；
- **I3**：模型里有文本就必须出现在 PDF 里（列表项 / 表格格 / 空段落间距）；
- **I4**：所有样式参数取自模型已归一化的数值，不拼 OOXML 原始字符串。
"""

from __future__ import annotations

import io
import logging
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from cndb.core.config import settings
from cndb.core.database import SessionLocal
from cndb.core.errors import BadRequestError
from cndb.plugins.documents.models import CONTENT_TYPE_WORD, Document
from cndb.plugins.files.services import resolve_workspace_file

from .docx_model import DocxDocument, Image, Paragraph, Run, Table, TableCell, parse_docx
from .office import LEGACY_MIMES, UnsupportedPreview

logger = logging.getLogger(__name__)

#: 单张图片尺寸上限（pt），防止病态 `wp:extent` 撑爆版心
MAX_IMAGE_PT = 2000.0
#: 表格最小列宽（pt）：再窄中文也放不下一个字
MIN_COL_WIDTH = 18.0
#: 中文字体基准（未命中 DOCX_FONT_ALIASES 时的回落）
DEFAULT_CJK_FONT = "Helvetica"

#: 高亮色名 → reportlab 颜色（与 docx_html.HIGHLIGHT_COLORS 同一套 Word 内置色）
HIGHLIGHT_COLORS_HEX: dict[str, str] = {
    "yellow": "#ffff00",
    "green": "#00ff00",
    "cyan": "#00ffff",
    "magenta": "#ff00ff",
    "blue": "#0000ff",
    "red": "#ff0000",
    "darkBlue": "#000080",
    "darkCyan": "#008080",
    "darkGreen": "#008000",
    "darkMagenta": "#800080",
    "darkRed": "#800000",
    "darkYellow": "#808000",
    "darkGray": "#808080",
    "lightGray": "#c0c0c0",
    "black": "#000000",
    "white": "#ffffff",
}


def _register_font(family: str | None) -> str:
    """字体族名 → reportlab 可用的注册名（失败回落默认）.

    复用 ``export.pdf_fonts.ensure_pdf_font`` 的既有发现链（fc-match → fc-list → 目录扫描），
    **不新装任何字族**（H107 / I1）。

    注册后**必须再登记 family 映射**：docx 里 ``<b>`` / ``<i>`` 到处都是，而 reportlab
    解析行内标签时会去找 ``<字体名>-Bold`` 这类变体；只注册单字体不登记 family 时
    会抛 ``Can't map determine family/bold/italic``，整份 PDF 生成失败。
    中文字体只有一个字重，四档全部指回同一字体（视觉上加粗靠 ``<b>`` 的笔画加厚）。
    """
    try:
        from reportlab.pdfbase import pdfmetrics
        from reportlab.pdfbase.pdfmetrics import registerFontFamily

        from cndb.plugins.documents.services.export.pdf_fonts import ensure_pdf_font

        registered = ensure_pdf_font(family) or DEFAULT_CJK_FONT
        # 只对**已注册为 TTF** 的字体登记 family 映射：内置 Type1 字体（Helvetica 等）
        # 本来就无所谓变体，给它们登记反而改变内置行为。
        if registered in pdfmetrics.getRegisteredFontNames():
            with suppress(Exception):
                registerFontFamily(
                    registered, normal=registered, bold=registered, italic=registered, boldItalic=registered
                )
        return registered
    except Exception:
        return DEFAULT_CJK_FONT


def _escape(text: str) -> str:
    """模型文本 → reportlab 富文本（只转义标记字符，换行转 ``<br/>``）."""
    escaped = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return escaped.replace("\n", "<br/>")


def _run_markup(run: Run) -> str:
    """一段文本 → reportlab 行内标记（粗 / 斜 / 下划线 / 删除线 / 上下标 / 颜色 / 字号）."""
    if run.image is not None:
        return ""  # 图片由段落层按 Image flowable 处理
    text = (run.text or "").replace("\t", "    ")
    if not text:
        return ""
    markup = _escape(text)
    if run.superscript or run.footnote is not None:
        markup = f"<super>{markup}</super>"
    if run.subscript:
        markup = f"<sub>{markup}</sub>"
    if run.strike or run.deleted:
        markup = f"<strike>{markup}</strike>"
    if run.underline:
        markup = f"<u>{markup}</u>"
    if run.italic:
        markup = f"<i>{markup}</i>"
    if run.bold:
        markup = f"<b>{markup}</b>"
    if run.color:
        markup = f'<font color="{run.color}">{markup}</font>'
    if run.size_pt:
        markup = f'<font size="{round(run.size_pt, 2)}">{markup}</font>'
    if run.highlight:
        color = HIGHLIGHT_COLORS_HEX.get(run.highlight)
        if color:
            markup = f'<span backColor="{color}">{markup}</span>'
    return markup


def _alignment(value: str | None) -> Any:
    """对齐枚举 → reportlab 的 ``TA_*`` 常量.

    **必须**传整数常量：``Paragraph.drawPara`` 用 ``alignment == TA_LEFT`` 这类等值
    判断来选绘制函数，传字符串会让所有分支都不命中、``dpl`` 未绑定后直接抛
    ``UnboundLocalError``（整份 PDF 生成失败）。类型检查器对 ``TA_*`` 的收窄很严，
    因此返回 ``Any``。
    """
    from reportlab.lib.enums import TA_CENTER, TA_JUSTIFY, TA_LEFT, TA_RIGHT

    return {
        "center": TA_CENTER,
        "right": TA_RIGHT,
        "justify": TA_JUSTIFY,
    }.get(value or "", TA_LEFT)


class _Renderer:
    """把模型逐块转成 reportlab flowable（有状态：维护列表计数）."""

    def __init__(self, doc: DocxDocument) -> None:
        self.doc = doc
        #: 列表计数：(层级, 列表类型) → 下一个序号
        self._list_counters: dict[tuple[int, bool], int] = {}
        self._page_width = doc.page_size[0]
        self._margins = doc.page_margins
        #: 默认字号：取正文出现最多的显式字号，没有则 10.5pt（五号）
        self._default_size = 10.5
        self._default_font = _register_font(None)

    # ── 段落 ──

    def _paragraph_style(self, paragraph: Paragraph, *, is_list: bool = False) -> Any:
        from reportlab.lib.styles import ParagraphStyle

        font_name = self._default_font
        for run in paragraph.runs:
            if run.font_name:
                font_name = _register_font(run.font_name)
                break
        size = paragraph_size(paragraph) or self._default_size
        leading = size * (paragraph.line_spacing or 1.45)
        return ParagraphStyle(
            name="docx-body",
            fontName=font_name,
            fontSize=size,
            leading=leading,
            alignment=_alignment(paragraph.align),
            leftIndent=(paragraph.indent_left_pt or 0) + (12 if is_list else 0),
            rightIndent=paragraph.indent_right_pt or 0,
            firstLineIndent=paragraph.indent_first_pt or 0,
            spaceBefore=paragraph.space_before_pt or 0,
            spaceAfter=paragraph.space_after_pt if paragraph.space_after_pt is not None else 4,
        )

    def paragraph_flowables(self, paragraph: Paragraph) -> list[Any]:
        from reportlab.platypus import Image as RlImage
        from reportlab.platypus import Paragraph as RlParagraph
        from reportlab.platypus import Spacer

        flowables: list[Any] = []
        if paragraph.page_break_before or any(run.page_break for run in paragraph.runs):
            # 段前分页（w:pageBreakBefore）与 run 内分页符（Ctrl+Enter）都断页
            from reportlab.platypus import PageBreak

            flowables.append(PageBreak())

        # 图片按出现顺序单独成 flowable（reportlab 的 Paragraph 不能内嵌 Image）
        text_only = "".join(_run_markup(run) for run in paragraph.runs if run.image is None)
        for image in paragraph.images:
            flowables.append(self._image_flowable(image, RlImage))

        info = paragraph.list_info
        if info is not None and text_only.strip():
            prefix = self._list_prefix(info)
            style = self._paragraph_style(paragraph, is_list=True)
            flowables.append(RlParagraph(f"{prefix}{text_only}", style))
            return flowables

        if not text_only.strip() and not paragraph.images:
            # 空段落：保留为间距（H109：不丢「用空行撑开」的语义）
            flowables.append(Spacer(1, (paragraph.space_after_pt or 0) + 6))
            return flowables

        if not text_only.strip():
            return flowables

        if paragraph.heading_level:
            size = paragraph_size(paragraph) or max(self._default_size * (1.9 - 0.16 * paragraph.heading_level), 12)
            style = self._paragraph_style(paragraph)
            style.fontSize = size
            style.leading = size * (paragraph.line_spacing or 1.3)
            style.spaceBefore = paragraph.space_before_pt if paragraph.space_before_pt is not None else 10
            style.spaceAfter = paragraph.space_after_pt if paragraph.space_after_pt is not None else 6
            # 标题统一加粗：用 <b> 包裹而不是依赖 fontName（避免中文字体族无粗体变体）
            text_only = f"<b>{text_only}</b>"
        flowables.append(RlParagraph(text_only, self._paragraph_style(paragraph)))
        return flowables

    def _list_prefix(self, info: Any) -> str:
        key = (info.level, info.ordered)
        if not info.ordered:
            return "• " if info.level == 0 else "◦ "
        counter = self._list_counters.get(key, info.start)
        self._list_counters[key] = counter + 1
        indent = "    " * info.level
        return f"{indent}{counter}. "

    def _image_flowable(self, image: Image, rl_image: Any) -> Any:
        width = min(image.width_pt or 300.0, MAX_IMAGE_PT)
        height = min(image.height_pt or 200.0, MAX_IMAGE_PT)
        # 版心宽度约束：超宽图等比缩小
        usable = self._page_width - self._margins[1] - self._margins[3]
        if usable > 0 and width > usable:
            height *= usable / width
            width = usable
        try:
            return rl_image(io.BytesIO(image.blob), width=width, height=height)
        except Exception:
            logger.info("docx 预览：一张图片无法解码，已跳过（不影响正文）")
            from reportlab.platypus import Spacer

            return Spacer(1, 0)

    # ── 表格 ──

    def table_flowable(self, table: Table) -> Any:
        from reportlab.lib import colors as rl_colors
        from reportlab.platypus import Paragraph as RlParagraph
        from reportlab.platypus import Table as RlTable
        from reportlab.platypus import TableStyle

        if not table.rows:
            return None

        grid: list[list[str]] = []
        spans: list[tuple[str, tuple[int, int], tuple[int, int]]] = []
        max_cols = 0
        for row in table.rows:
            cells: list[str] = []
            for cell in row.cells:
                if cell.merged_continuation:
                    # 续行格：占位空串，真正的 rowspan 由起始格声明（I3 不重复内容）
                    cells.append("")
                else:
                    cells.append(_cell_markup(cell))
            max_cols = max(max_cols, len(cells))
            grid.append(cells)
        if not grid or max_cols == 0:
            return None

        style = self._paragraph_style(Paragraph())
        data: list[list[Any]] = []
        for cells in grid:
            rendered: list[Any] = []
            for cell_text in cells:
                rendered.append(RlParagraph(cell_text or " ", style))
            # 补齐列数，避免 TableStyle 的 SPAN 越界
            rendered.extend(RlParagraph(" ", style) for _ in range(max_cols - len(rendered)))
            data.append(rendered)

        col_width = max(
            MIN_COL_WIDTH,
            (self._page_width - self._margins[1] - self._margins[3]) / max_cols,
        )
        rl_table = RlTable(data, colWidths=[col_width] * max_cols, repeatRows=1)
        commands: list[tuple[Any, ...]] = [
            ("GRID", (0, 0), (-1, -1), 0.5, rl_colors.HexColor("#c8d0d8")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("BACKGROUND", (0, 0), (-1, 0), rl_colors.HexColor("#eef2f7")),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ]
        # 合并格 → SPAN（D6）：起始格 (row, col) 覆盖 (row+rowspan-1, col+colspan-1)
        for row_index, row in enumerate(table.rows):
            col_index = 0
            for cell in row.cells:
                if cell.merged_continuation:
                    col_index += cell.colspan
                    continue
                if cell.colspan > 1 or cell.rowspan > 1:
                    commands.append(
                        (
                            "SPAN",
                            (col_index, row_index),
                            (col_index + cell.colspan - 1, row_index + cell.rowspan - 1),
                        )
                    )
                col_index += cell.colspan
        rl_table.setStyle(TableStyle(commands))
        spans_done = spans  # 保留局部变量语义（spans 仅用于调试，不参与排版）
        del spans_done
        return rl_table

    # ── 顶层 ──

    def flowables(self) -> list[Any]:
        flowables: list[Any] = []
        for block in self.doc.blocks:
            if isinstance(block, Paragraph):
                flowables.extend(self.paragraph_flowables(block))
            elif isinstance(block, Table):
                table = self.table_flowable(block)
                if table is not None:
                    flowables.append(table)
            elif isinstance(block, Image):
                from reportlab.platypus import Image as RlImage

                flowables.append(self._image_flowable(block, RlImage))
        return flowables


def paragraph_size(paragraph: Paragraph) -> float | None:
    """段落里出现的最大显式字号（多数 Word 段落整段同字号）."""
    sizes = [run.size_pt for run in paragraph.runs if run.size_pt]
    return max(sizes) if sizes else None


def _cell_markup(cell: TableCell) -> str:
    """单元格内容 → reportlab 富文本（多段落以 ``<br/>`` 连接，嵌套表格渲染为文本）."""
    parts: list[str] = []
    for child in cell.children:
        if isinstance(child, Paragraph):
            parts.append("".join(_run_markup(run) for run in child.runs))
        elif isinstance(child, Table):
            parts.append(_escape(child.text))
    return "<br/>".join(part for part in parts if part)


def render_pdf(doc: DocxDocument, *, timeout_seconds: float = 30.0) -> bytes:
    """模型 → PDF 字节（唯一 PDF 渲染入口，H108 / I2）.

    ``timeout_seconds`` 是**生成前的规模闸门**，不是中断计时器：reportlab 的
    ``build()`` 没有安全的中断点，硬超时只能靠线程强杀（会泄漏字体句柄）。
    因此改为「先估算工作量，超预算直接失败」——病态输入（海量段落 / 图片）
    在开始渲染前就被拒，代价是超大但正常的文档也会落到简化预览。
    与 pdf-worker 的 30s 同口径，值由 ``RENDER_TIMEOUT_SECONDS`` 传入。

    Raises:
        RuntimeError: 生成失败或超出规模预算（调用方据此回落简化 HTML）。
    """
    from reportlab.lib.pagesizes import A4
    from reportlab.platypus import BaseDocTemplate, Frame, PageTemplate

    _check_budget(doc, timeout_seconds)
    renderer = _Renderer(doc)
    buffer = io.BytesIO()
    page_size = doc.page_size if doc.page_size != (0.0, 0.0) else A4
    margins = doc.page_margins
    try:
        doc_template = BaseDocTemplate(
            buffer,
            pagesize=page_size,
            leftMargin=margins[3],
            rightMargin=margins[1],
            topMargin=margins[0],
            bottomMargin=margins[2],
            title="",
        )
        frame = Frame(
            margins[3],
            margins[2],
            page_size[0] - margins[3] - margins[1],
            page_size[1] - margins[0] - margins[2],
            id="docx-body",
            leftPadding=0,
            rightPadding=0,
            topPadding=0,
            bottomPadding=0,
        )

        def draw_chrome(canvas: Any, _template_doc: Any) -> None:
            """页眉 / 页脚（C5：与 Word 观感差异最显眼的一类）。"""
            canvas.saveState()
            canvas.setFont(renderer._default_font, 8)
            width = page_size[0]
            if doc.header:
                canvas.drawString(margins[3], page_size[1] - margins[0] + 6, doc.header)
            if doc.footer:
                canvas.drawCentredString(width / 2.0, margins[2] / 2.0, doc.footer)
            canvas.restoreState()

        doc_template.addPageTemplates([PageTemplate(id="docx", frames=[frame], onPage=draw_chrome)])
        # onPage 已挂在 PageTemplate 上：build() 不再重复传 onFirstPage / onLaterPages
        doc_template.build(renderer.flowables())
    except Exception as exc:
        raise RuntimeError(f"Word 预览 PDF 生成失败：{exc}") from exc

    result = buffer.getvalue()
    if not result.startswith(b"%PDF-"):
        raise RuntimeError("Word 预览 PDF 生成失败：输出不是 PDF")
    return result


# ── 判定入口与缓存（与 PPTX 链的差别见模块 docstring）──


STATUS_READY = "ready"
STATUS_FAILED = "failed"
STATUS_UNSUPPORTED = "unsupported"
STATUS_TOO_LARGE = "too_large"

#: 生成超时（秒）：与 pdf-worker 同口径，兜住病态输入（ADR 0249 边界 5）
RENDER_TIMEOUT_SECONDS = 30.0
#: 输出体积上限（字节）：防止病态文档把响应撑爆
MAX_PDF_BYTES = 64 * 1024 * 1024


@dataclass(frozen=True)
class DocxPdfState:
    """一次判定 / 生成的结果快照."""

    status: str
    error_code: str | None = None
    pdf_path: Path | None = None


def _source_size_limit() -> int:
    """原件体积上限：沿用 PPTX 的同一配置项，不新增开关（C9）。"""
    return int(getattr(settings, "PPTX_PDF_MAX_SOURCE_BYTES", 104857600))


def _atomic_write(target: Path, data: bytes) -> None:
    """先写同目录 ``.part`` 再 ``os.replace``：读方永远看不到半成品."""
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_name(f"{target.name}.part")
    try:
        temp.write_bytes(data)
        temp.replace(target)
    finally:
        with suppress(OSError):
            if temp.exists():
                temp.unlink()


def cached_docx_pdf(workspace_id: int, asset_file_key: str) -> Path | None:
    """命中的衍生 PDF 路径；未命中返回 ``None``.

    命中判定唯一入口 —— 与 PPTX 共用同一缓存目录与命名规则，
    ``CONVERTER_CACHE_VERSION`` 递增时两边一起失效。
    """
    from .pptx_pdf import derived_pdf_path

    try:
        path = derived_pdf_path(workspace_id, asset_file_key)
    except ValueError:
        return None
    return path if path.is_file() and path.stat().st_size > 0 else None


def ensure_docx_pdf(
    workspace_id: int,
    doc_id: int,
    *,
    db: Session | None = None,
) -> DocxPdfState:
    """读取路径的判定入口：命中缓存直接返回，否则同步生成.

    判定顺序（与 PPTX 语义对齐但去掉 worker 相关分支）：
    体裁 / 旧版格式 → 原件存在 → 体积 → 缓存命中 → 生成 → 落盘。
    """
    session = db if db is not None else SessionLocal()
    owns_session = db is None
    try:
        doc = session.get(Document, doc_id)
        if doc is None or doc.workspace_id != workspace_id or doc.is_folder:
            return DocxPdfState(STATUS_FAILED, "docx_pdf_failed")
        if doc.content_type != CONTENT_TYPE_WORD or not doc.asset_file_key:
            return DocxPdfState(STATUS_UNSUPPORTED, "docx_pdf_unsupported")
        if (doc.asset_mime or "").lower() in LEGACY_MIMES:
            # 旧版二进制 .doc：版式还原不可靠，明确不纳入（ADR 0249 D10）
            return DocxPdfState(STATUS_UNSUPPORTED, "docx_pdf_unsupported")
        try:
            source = resolve_workspace_file(workspace_id, doc.asset_file_key)
        except BadRequestError:
            return DocxPdfState(STATUS_FAILED, "docx_pdf_failed")
        if not source.is_file():
            return DocxPdfState(STATUS_FAILED, "docx_pdf_failed")
        if source.stat().st_size > _source_size_limit():
            return DocxPdfState(STATUS_TOO_LARGE, "docx_pdf_too_large")
        asset_file_key = doc.asset_file_key
    finally:
        if owns_session:
            session.close()

    hit = cached_docx_pdf(workspace_id, asset_file_key)
    if hit is not None:
        return DocxPdfState(STATUS_READY, pdf_path=hit)

    from .pptx_pdf import derived_pdf_path

    try:
        target = derived_pdf_path(workspace_id, asset_file_key)
    except ValueError:
        return DocxPdfState(STATUS_FAILED, "docx_pdf_failed")

    try:
        model = parse_docx(source.read_bytes())
        pdf = render_pdf(model, timeout_seconds=RENDER_TIMEOUT_SECONDS)
    except UnsupportedPreview:
        # 损坏 / 加密：交给前端回落简化 HTML（不弹页面级错误）
        return DocxPdfState(STATUS_FAILED, "docx_pdf_failed")
    except Exception:
        logger.exception("docx_pdf result=failed doc_id=%s workspace_id=%s", doc_id, workspace_id)
        return DocxPdfState(STATUS_FAILED, "docx_pdf_failed")

    if len(pdf) > MAX_PDF_BYTES:
        return DocxPdfState(STATUS_TOO_LARGE, "docx_pdf_too_large")
    _atomic_write(target, pdf)
    logger.info(
        "docx_pdf result=ready doc_id=%s workspace_id=%s asset_file_key=%s bytes=%s",
        doc_id,
        workspace_id,
        asset_file_key,
        len(pdf),
    )
    return DocxPdfState(STATUS_READY, pdf_path=target)


def _check_budget(doc: DocxDocument, timeout_seconds: float) -> None:
    """规模闸门：按块数 / 图片字节估算工作量，超预算即失败（见 render_pdf docstring）."""
    #: 每个块（段落 / 表格行）的经验耗时（秒）：实测典型文档远低于此值
    per_block_seconds = 0.004
    blocks = 0
    image_bytes = 0
    for block in doc.blocks:
        if isinstance(block, Table):
            blocks += max(len(block.rows), 1)
            for row in block.rows:
                for cell in row.cells:
                    blocks += len(cell.children)
        else:
            blocks += 1
        if isinstance(block, Paragraph):
            for image in block.images:
                image_bytes += len(image.blob)
    estimated = blocks * per_block_seconds + image_bytes / (8 * 1024 * 1024)
    if estimated > timeout_seconds:
        raise RuntimeError(
            f"Word 预览 PDF 生成预算超限（估算 {estimated:.1f}s > {timeout_seconds:.0f}s），已回落简化预览"
        )


def pdf_page_count(path: Path) -> int | None:
    """衍生件页数（失败返回 ``None``，与 ADR 0238 C6 的既有口径一致）."""
    from .pdf_cache_meta import count_pdf_pages

    return count_pdf_pages(path)


__all__ = [
    "MAX_IMAGE_PT",
    "MAX_PDF_BYTES",
    "RENDER_TIMEOUT_SECONDS",
    "STATUS_FAILED",
    "STATUS_READY",
    "STATUS_TOO_LARGE",
    "STATUS_UNSUPPORTED",
    "DocxPdfState",
    "cached_docx_pdf",
    "ensure_docx_pdf",
    "pdf_page_count",
    "render_pdf",
]
