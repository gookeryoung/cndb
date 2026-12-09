"""docx 原件 → 结构化文档模型（ADR 0249 P0）：唯一的 OOXML 解析入口.

为什么要有这一层
----------------
旧实现把「读 OOXML」与「生成 HTML」写在同一个函数里（``office.build_document_html``），
于是覆盖面由手写枚举决定：补一类元素要同时改解析与输出，两个渲染后端也无法互校。
本模块只做**解析**：输入 docx 字节，输出与渲染无关的块序列。渲染后端
（``docx_html`` / ``docx_pdf``）只消费模型，不导入 ``docx``、不碰 XML（I2）。

不变量（ADR 0249）
------------------
- **I3 不静默丢内容**：任何含文本的元素都必须进入模型（超链接 / 文本框 / 内容控件 /
  修订插入与删除 / 公式 / 脚注 / 嵌套表格）。拿不准时宁可产出占位文本，也不丢弃。
- **I4 样式值白名单**：模型只产出**已归一化的数值与枚举**（pt / px / 枚举值），
  原始 OOXML 字符串绝不透传到渲染层，避免样式注入面。

归一化口径
----------
- 长度统一折算为 **pt**（``w:twips`` / 20，``EMU`` / 12700）；渲染层自行转单位；
- 字号为 ``None`` 表示「未显式设置」，由渲染层按文档默认值兜底；
- 颜色为 6 位小写十六进制 ``#rrggbb``，``None`` 表示未设置；
- 列表编号格式取自 ``numbering.xml`` 的 ``abstractNum``，取不到时按 ``bullet`` 兜底。
"""

from __future__ import annotations

import io
import re
from contextlib import suppress
from dataclasses import dataclass, field
from typing import Any

from docx import Document as _DocxDocument
from docx.oxml.ns import qn

from .office import UnsupportedPreview

#: Word 字体名 → 服务器已装字族名（ADR 0249 D8）。
#:
#: **只做名称映射，不新装任何字族**（I1）：字族由 ``export/pdf_fonts`` 的既有发现链
#: （``fc-match`` → ``fc-list :lang=zh`` → 标准目录扫描）注册。未命中时渲染层回落
#: 默认字族并允许字形宽度不同 —— 这是「不保证与 Word 逐行一致」的来源，写进帮助文档。
DOCX_FONT_ALIASES: dict[str, str] = {
    # 中文常用四族（Word 里最常见）
    "宋体": "WenQuanYi Micro Hei",
    "新宋体": "WenQuanYi Micro Hei",
    "simsun": "WenQuanYi Micro Hei",
    "仿宋": "WenQuanYi Micro Hei",
    "仿宋_gb2312": "WenQuanYi Micro Hei",
    "fangsong": "WenQuanYi Micro Hei",
    "黑体": "WenQuanYi Zen Hei",
    "simhei": "WenQuanYi Zen Hei",
    "楷体": "WenQuanYi Micro Hei",
    "楷体_gb2312": "WenQuanYi Micro Hei",
    "kaiti": "WenQuanYi Micro Hei",
    "微软雅黑": "WenQuanYi Zen Hei",
    "microsoft yahei": "WenQuanYi Zen Hei",
    "等线": "WenQuanYi Micro Hei",
    "dengxian": "WenQuanYi Micro Hei",
    # 西文：reportlab 内置字体（无需安装）
    "times new roman": "Times-Roman",
    "arial": "Helvetica",
    "calibri": "Helvetica",
    "cambria": "Times-Roman",
    "courier new": "Courier",
}

#: 标题层级上限（Word 允许 Heading 1..9，渲染端只做到 6）
MAX_HEADING_LEVEL = 6

#: ``w:pgMar`` / ``w:pgSz`` 的 twips → pt
_TWIPS_PER_PT = 20.0
#: EMU → pt（1pt = 12700 EMU）
_EMU_PER_PT = 12700.0

_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
_M = "http://schemas.openxmlformats.org/officeDocument/2006/math"

#: 标题样式名（``Heading 1`` / ``标题 1``）
_HEADING_STYLE_RE = re.compile(r"^(?:Heading|标题)\s*(\d)$", re.IGNORECASE)

#: ``list bullet 2`` / ``列表段落 2`` 末尾的层级数字
_LIST_STYLE_LEVEL_RE = re.compile(r"\s(\d)$")

_ALIGN_MAP = {
    "left": "left",
    "start": "left",
    "center": "center",
    "right": "right",
    "end": "right",
    "both": "justify",
    "distribute": "justify",
    "justify": "justify",
}

#: ``numFmt`` 值 → 渲染语义（未知一律按 decimal 有序列表处理）
_BULLET_FMTS = frozenset({"bullet", "none"})


# ── 模型 ──


@dataclass(slots=True)
class Run:
    """一段同格式的行内文本."""

    text: str
    bold: bool = False
    italic: bool = False
    underline: bool = False
    strike: bool = False
    superscript: bool = False
    subscript: bool = False
    size_pt: float | None = None
    font_name: str | None = None
    color: str | None = None
    highlight: str | None = None
    #: 修订删除线（``w:del`` 内的 ``w:delText``）：渲染端应加删除线并弱化
    deleted: bool = False
    #: 脚注 / 尾注引用：渲染端应输出上标标记
    footnote: str | None = None
    #: 行内图片（与文本同处 runs 序列，保留出现顺序）
    image: Image | None = None
    #: 该 run 内含显式分页符（``w:br w:type="page"``）：渲染端在此断开
    page_break: bool = False


@dataclass(slots=True)
class ListInfo:
    """段落所属列表（由 ``w:numPr`` 或列表样式给出）."""

    #: ``bullet`` / ``decimal`` / ``lowerLetter`` …（渲染层只关心「有序 / 无序」）
    num_fmt: str = "bullet"
    #: 0 基层级（``w:ilvl``）
    level: int = 0
    #: 有序列表起始编号
    start: int = 1

    @property
    def ordered(self) -> bool:
        return self.num_fmt not in _BULLET_FMTS


@dataclass(slots=True)
class Paragraph:
    """段落（含排版属性，全部归一化为 pt / 枚举）."""

    runs: list[Run] = field(default_factory=list)
    #: ``left`` / ``center`` / ``right`` / ``justify``
    align: str | None = None
    heading_level: int | None = None
    list_info: ListInfo | None = None
    indent_first_pt: float | None = None
    indent_left_pt: float | None = None
    indent_right_pt: float | None = None
    space_before_pt: float | None = None
    space_after_pt: float | None = None
    #: 行距倍数（``w:line`` 的 auto 规则）；``None`` 表示未设置
    line_spacing: float | None = None
    #: ``Web`` 表示显式分页符（``w:br w:type="page"``）
    page_break_before: bool = False

    @property
    def text(self) -> str:
        return "".join(run.text for run in self.runs)

    @property
    def images(self) -> list[Image]:
        return [run.image for run in self.runs if run.image is not None]

    @property
    def is_blank(self) -> bool:
        """空段落：Word 里常用来撑视觉间距，必须保留（不丢间距）。"""
        return not self.text.strip() and not self.runs


@dataclass(slots=True)
class Image:
    """行内图片（尺寸已折算为 pt；缺 ``wp:extent`` 时置 ``None`` 由渲染层兜底）."""

    blob: bytes
    mime: str
    width_pt: float | None = None
    height_pt: float | None = None


@dataclass(slots=True)
class TableCell:
    """表格单元格：``colspan`` / ``rowspan`` 由 ``gridSpan`` / ``vMerge`` 计算（C3）."""

    children: list[Block] = field(default_factory=list)
    colspan: int = 1
    rowspan: int = 1
    #: ``vMerge`` 的续行格：渲染端不重复输出内容
    merged_continuation: bool = False

    @property
    def text(self) -> str:
        return "\n".join(child.text for child in self.children if isinstance(child, (Paragraph, Table)) and child.text)


@dataclass(slots=True)
class TableRow:
    cells: list[TableCell] = field(default_factory=list)


@dataclass(slots=True)
class Table:
    rows: list[TableRow] = field(default_factory=list)

    @property
    def text(self) -> str:
        return "\n".join(cell.text for row in self.rows for cell in row.cells)


Block = Paragraph | Table | Image


@dataclass(slots=True)
class DocxDocument:
    """一份 docx 的完整模型：正文块 + 页眉页脚 + 页面尺寸与页边距（pt）."""

    blocks: list[Block] = field(default_factory=list)
    header: str = ""
    footer: str = ""
    #: ``(宽, 高)``，pt
    page_size: tuple[float, float] = (595.0, 842.0)  # A4
    #: ``(上, 右, 下, 左)``，pt
    page_margins: tuple[float, float, float, float] = (72.0, 72.0, 72.0, 72.0)

    @property
    def text(self) -> str:
        # 图片没有文本可拼：这里只汇总有文字的块
        return "\n".join(block.text for block in self.blocks if isinstance(block, (Paragraph, Table)) and block.text)


# ── 归一化工具 ──


def _twips(value: Any) -> float | None:
    """``w:twips``（1/20 pt）→ pt；非数字返回 None."""
    try:
        return float(int(str(value))) / _TWIPS_PER_PT
    except (TypeError, ValueError):
        return None


def _half_points(value: Any) -> float | None:
    """字号单位是半磅（``w:sz w:val="24"`` = 12pt）."""
    try:
        return float(int(str(value))) / 2.0
    except (TypeError, ValueError):
        return None


def _emu(value: Any) -> float | None:
    try:
        return float(int(str(value))) / _EMU_PER_PT
    except (TypeError, ValueError):
        return None


def _normalize_color(value: Any) -> str | None:
    """``w:color w:val="FF0000"`` → ``#ff0000``；``auto`` 视为未设置."""
    raw = str(value or "").strip().lower()
    if len(raw) != 6 or raw == "auto":
        return None
    if any(ch not in "0123456789abcdef" for ch in raw):
        return None
    return f"#{raw}"


def _map_font(name: Any) -> str | None:
    """Word 字体名 → 服务器可用字族（D8）；未命中保留原名交由渲染层回落."""
    raw = str(name or "").strip()
    if not raw:
        return None
    return DOCX_FONT_ALIASES.get(raw.lower(), raw)


def _on(element: Any, tag: str) -> bool:
    """``w:b`` / ``w:i`` 这类开关属性：存在且非 ``0`` / ``false`` 即为真."""
    if element is None:
        return False
    child = element.find(qn(tag))
    if child is None:
        return False
    value = (child.get(qn("w:val")) or "").strip().lower()
    return value not in {"0", "false", "off", "none"}


# ── numbering.xml：numId → (numFmt, start) ──


class _Numbering:
    """解析 ``numbering.xml``，把 ``numId`` 映射到编号格式（C4：不只看样式名）."""

    def __init__(self, document: Any) -> None:
        self._by_num_id: dict[str, tuple[str, int]] = {}
        self._abstract: dict[str, dict[int, tuple[str, int]]] = {}
        try:
            part = document.part.numbering_part
            root = part.element
        except Exception:  # 没有 numbering.xml 的文档很常见
            return
        for abstract in root.findall(qn("w:abstractNum")):
            abstract_id = abstract.get(qn("w:abstractNumId")) or ""
            levels: dict[int, tuple[str, int]] = {}
            for lvl in abstract.findall(qn("w:lvl")):
                try:
                    ilvl = int(lvl.get(qn("w:ilvl")) or 0)
                except ValueError:
                    ilvl = 0
                fmt_el = lvl.find(qn("w:numFmt"))
                fmt = (fmt_el.get(qn("w:val")) if fmt_el is not None else "") or "decimal"
                start_el = lvl.find(qn("w:start"))
                try:
                    start = int(start_el.get(qn("w:val")) if start_el is not None else 1)
                except (TypeError, ValueError):
                    start = 1
                levels[ilvl] = (fmt, start)
            self._abstract[abstract_id] = levels
        for num in root.findall(qn("w:num")):
            num_id = num.get(qn("w:numId")) or ""
            ref = num.find(qn("w:abstractNumId"))
            abstract_id = (ref.get(qn("w:val")) if ref is not None else "") or ""
            levels = self._abstract.get(abstract_id, {})
            fmt, start = levels.get(0, ("decimal", 1))
            self._by_num_id[num_id] = (fmt, start)

    def lookup(self, num_id: str, ilvl: int) -> tuple[str, int] | None:
        hit = self._by_num_id.get(num_id)
        if hit is None:
            return None
        fmt, start = hit
        # 层级格式从 abstractNum 取；num 级只缓存了 0 层，逐层再查一次更准
        for levels in self._abstract.values():
            if ilvl in levels and levels[ilvl][0] != "decimal":
                return levels[ilvl]
        return fmt, start


# ── 行内解析 ──


def _run_images(run: Any, part: Any) -> list[Image]:
    """run 内嵌图片 → Image（inline 与 anchor 都走 ``a:blip``）."""
    images: list[Image] = []
    blips = run.findall(".//" + qn("a:blip"))
    if not blips:
        return images
    # 尺寸从同一 run 的 wp:extent 读（anchor 与 inline 都有该子元素）
    extent = run.find(".//" + qn("wp:extent"))
    width_pt = _emu(extent.get("cx")) if extent is not None else None
    height_pt = _emu(extent.get("cy")) if extent is not None else None
    for blip in blips:
        rid = blip.get(qn("r:embed")) or blip.get(qn("r:link"))
        if not rid:
            continue
        related = getattr(part, "related_parts", {}).get(rid)
        blob = getattr(related, "blob", None) if related is not None else None
        if not blob:
            continue
        mime = "image/png"
        try:
            from cndb.plugins.documents.services.importers.mhtml import _sniff_image_mime

            mime = _sniff_image_mime(blob)
        except Exception:
            mime = "image/png"
        images.append(Image(blob=blob, mime=mime, width_pt=width_pt, height_pt=height_pt))
    return images


def _run_from_element(run: Any, *, deleted: bool = False) -> Run | None:
    """``w:r`` → Run（文本 + 字体 + 颜色 + 高亮 + 上下标）."""
    text_parts: list[str] = []
    page_break = False
    # 脚注 / 尾注引用：Word 总是把它放在 run 里（`<w:r><w:footnoteReference/></w:r>`），
    # 旧实现只在「段落直接子元素」分支里认它，真实文档的标记因此被静默丢弃（H109）。
    footnote_ref: str | None = None
    for child in run:
        tag = child.tag
        if tag == qn("w:t") or tag == qn("w:delText"):
            text_parts.append(child.text or "")
        elif tag in (qn("w:footnoteReference"), qn("w:endnoteReference")):
            footnote_ref = child.get(qn("w:id")) or ""
            text_parts.append(f"[{footnote_ref}]")
        elif tag == qn("w:tab"):
            text_parts.append("\t")
        elif tag == qn("w:br"):
            # 分页符在 run 级别记录（Word 里 Ctrl+Enter 产生的是 run 内的 w:br），
            # 段落级 w:pageBreakBefore 只覆盖「段前分页」那一种写法
            if (child.get(qn("w:type")) or "") == "page":
                page_break = True
            else:
                text_parts.append("\n")
        elif tag == qn("w:noBreakHyphen"):
            text_parts.append("-")
        elif tag in {
            qn("w:pict"),
            qn("w:drawing"),
            "{http://schemas.openxmlformats.org/markup-compatibility/2006}AlternateContent",
        }:
            # 文本框（w:txbxContent）/ 图形容器 / 兼容性包裹：里面的 w:t 也要取出来（I3）
            nested = _all_text(child)
            if nested:
                text_parts.append(nested)
    text = "".join(text_parts)
    if not text and not page_break and footnote_ref is None:
        return None
    rpr = run.find(qn("w:rPr"))
    font_name = None
    size_pt = None
    color = None
    highlight = None
    if rpr is not None:
        fonts = rpr.find(qn("w:rFonts"))
        if fonts is not None:
            font_name = _map_font(fonts.get(qn("w:ascii")) or fonts.get(qn("w:eastAsia")))
        size_pt = _half_points((rpr.find(qn("w:sz")) is not None and rpr.find(qn("w:sz")).get(qn("w:val"))) or None)
        color = _normalize_color(
            (rpr.find(qn("w:color")) is not None and rpr.find(qn("w:color")).get(qn("w:val"))) or None
        )
        highlight = rpr.find(qn("w:highlight")).get(qn("w:val")) if rpr.find(qn("w:highlight")) is not None else None
    return Run(
        text=text,
        bold=_on(rpr, "w:b"),
        italic=_on(rpr, "w:i"),
        underline=_on(rpr, "w:u") or (rpr is not None and rpr.find(qn("w:u")) is not None),
        strike=_on(rpr, "w:strike") or _on(rpr, "w:dstrike"),
        # 脚注 / 尾注标记必须是上标（与段落级分支同口径）
        superscript=_is_vert_align(rpr, "superscript") or footnote_ref is not None,
        subscript=_is_vert_align(rpr, "subscript"),
        size_pt=size_pt,
        font_name=font_name,
        color=color,
        highlight=highlight if highlight and highlight != "none" else None,
        deleted=deleted,
        footnote=footnote_ref,
        page_break=page_break,
    )


def _is_vert_align(rpr: Any, value: str) -> bool:
    if rpr is None:
        return False
    el = rpr.find(qn("w:vertAlign"))
    return el is not None and (el.get(qn("w:val")) or "") == value


# ── 段落解析 ──


def _list_info(paragraph: Any, numbering: _Numbering, style_name: str) -> ListInfo | None:
    """列表判定：``w:numPr`` 优先，其次按样式名（C4：不只看样式名）."""
    numpr = paragraph._p.find(f"{qn('w:pPr')}/{qn('w:numPr')}")
    if numpr is not None:
        num_id_el = numpr.find(qn("w:numId"))
        num_id = (num_id_el.get(qn("w:val")) if num_id_el is not None else "") or ""
        ilvl_el = numpr.find(qn("w:ilvl"))
        try:
            ilvl = int((ilvl_el.get(qn("w:val")) if ilvl_el is not None else 0) or 0)
        except (TypeError, ValueError):
            ilvl = 0
        hit = numbering.lookup(num_id, ilvl)
        if hit is not None:
            fmt, start = hit
            return ListInfo(num_fmt=fmt, level=ilvl, start=start)
        # numId 在 numbering.xml 里查不到时仍按「列表」处理，格式按样式兜底
        lower = style_name.lower()
        return ListInfo(num_fmt="decimal" if lower.startswith("list number") else "bullet", level=ilvl)
    lower = style_name.lower()
    if lower.startswith("list number") or style_name.startswith("列表编号"):
        return ListInfo(num_fmt="decimal")
    # List Paragraph 单独出现不算列表（Word 用它承载缩进），交由 numPr 判定
    if lower.startswith("list bullet") or lower.startswith("list number"):
        kind = "decimal" if lower.startswith("list number") else "bullet"
        # 样式名末尾的数字是层级（Word 里 "List Bullet 2" 就是第二级）
        level_match = _LIST_STYLE_LEVEL_RE.search(lower)
        level = max(int(level_match.group(1)) - 1, 0) if level_match else 0
        return ListInfo(num_fmt=kind, level=level)
    return None


def _paragraph_from(paragraph: Any, part: Any, numbering: _Numbering) -> Paragraph:
    """``w:p`` → Paragraph（含超链接 / 修订 / 公式 / 脚注 / 控件里的文本）."""
    style_name = ""
    try:
        style = paragraph.style
        style_name = (style.name if style is not None else "") or ""
    except Exception:
        style_name = ""

    model = Paragraph()
    _fill_paragraph_props(paragraph, model, style_name)
    model.list_info = _list_info(paragraph, numbering, style_name)

    # 文档序遍历段落子元素：w:r 与 w:hyperlink / w:ins / w:del 等容器穿插出现。
    # 直接遍历 .runs 会漏掉容器内的 run（超链接文字整段消失的根因）。
    for child in paragraph._p:
        _collect_block_child(child, part, model)
    return model


def _collect_block_child(child: Any, part: Any, model: Paragraph, *, deleted: bool = False) -> None:
    """把段落子元素里的文本与图片收进 model（递归处理容器元素）."""
    tag = child.tag
    if tag == qn("w:r"):
        run = _run_from_element(child, deleted=deleted)
        if run is not None:
            model.runs.append(run)
        # 图片按出现顺序插进 runs（Run.image 承载，渲染层据此输出行内图片）
        for image in _run_images(child, part):
            model.runs.append(Run(text="", image=image))
        return
    if tag == qn("w:hyperlink"):
        for nested in child:
            _collect_block_child(nested, part, model, deleted=deleted)
        return
    if tag == qn("w:ins"):
        for nested in child:
            _collect_block_child(nested, part, model, deleted=False)
        return
    if tag == qn("w:del"):
        for nested in child:
            _collect_block_child(nested, part, model, deleted=True)
        return
    if tag == qn("w:smartTag") or tag == qn("w:sdt") or tag == qn("w:sdtContent"):
        for nested in child:
            _collect_block_child(nested, part, model, deleted=deleted)
        return
    if tag == qn("w:fldSimple"):
        for nested in child:
            _collect_block_child(nested, part, model, deleted=deleted)
        return
    if tag == qn("w:footnoteReference") or tag == qn("w:endnoteReference"):
        ref_id = child.get(qn("w:id")) or ""
        model.runs.append(Run(text=f"[{ref_id}]", superscript=True, footnote=ref_id))
        return
    if tag in (f"{{{_M}}}oMath", f"{{{_M}}}oMathPara"):
        math_text = _math_text(child)
        if math_text:
            model.runs.append(Run(text=math_text, italic=True))
        return
    if tag == qn("w:txbxContent"):
        text = _all_text(child)
        if text:
            model.runs.append(Run(text=text))
        return
    # w:bookmarkStart / w:proofErr / w:pPr 等无关元素直接跳过
    if tag == qn("w:pPr") or tag == qn("w:bookmarkStart") or tag == qn("w:bookmarkEnd"):
        return
    # 兜底：任何还没识别的容器，把里面的文本挖出来（I3：宁可不排版，不可丢内容）
    text = _all_text(child)
    if text:
        model.runs.append(Run(text=text))


def _all_text(element: Any) -> str:
    """递归收集元素下所有 ``w:t`` / ``w:delText`` / ``m:t`` 文本."""
    parts: list[str] = []
    for el in element.iter():
        if el.tag in {qn("w:t"), qn("w:delText"), f"{{{_M}}}t"}:
            parts.append(el.text or "")
    return "".join(parts)


def _math_text(element: Any) -> str:
    """OMML → 行内纯文本（不重建公式排版，只保证内容不丢，I3）."""
    parts: list[str] = []
    for el in element.iter():
        if el.tag == f"{{{_M}}}t":
            parts.append(el.text or "")
    return "".join(parts)


def _fill_paragraph_props(paragraph: Any, model: Paragraph, style_name: str) -> None:
    """段落排版属性（对齐 / 缩进 / 行距 / 段距 / 大纲级别）→ 归一化模型字段."""
    ppr = paragraph._p.find(qn("w:pPr"))
    if ppr is None:
        model.heading_level = _heading_from_style(style_name)
        return

    jc = ppr.find(qn("w:jc"))
    if jc is not None:
        model.align = _ALIGN_MAP.get((jc.get(qn("w:val")) or "").lower())

    spacing = ppr.find(qn("w:spacing"))
    if spacing is not None:
        model.space_before_pt = _twips(spacing.get(qn("w:before")))
        model.space_after_pt = _twips(spacing.get(qn("w:after")))
        line = spacing.get(qn("w:line"))
        rule = (spacing.get(qn("w:lineRule")) or "").lower()
        if line is not None:
            if rule in {"", "auto"}:
                # auto 时 w:line 是 240 分之一（240 = 单倍行距）
                with suppress(TypeError, ValueError):
                    model.line_spacing = round(int(line) / 240.0, 2)
            else:
                model.line_spacing = _twips(line)

    ind = ppr.find(qn("w:ind"))
    if ind is not None:
        model.indent_first_pt = _twips(ind.get(qn("w:firstLine")))
        model.indent_left_pt = _twips(ind.get(qn("w:left")))
        model.indent_right_pt = _twips(ind.get(qn("w:right")))

    page_break = ppr.find(qn("w:pageBreakBefore"))
    if page_break is not None:
        model.page_break_before = (page_break.get(qn("w:val")) or "").lower() not in {"0", "false"}

    outline = ppr.find(qn("w:outlineLvl"))
    if outline is not None:
        try:
            level = int(outline.get(qn("w:val")) or 0) + 1
            if 1 <= level <= MAX_HEADING_LEVEL:
                model.heading_level = level
        except (TypeError, ValueError):
            pass
    if model.heading_level is None:
        model.heading_level = _heading_from_style(style_name)


def _heading_from_style(style_name: str) -> int | None:
    """样式名 → 标题层级（中英文 Word 样式名都识别）."""
    name = (style_name or "").strip()
    lower = name.lower()
    if lower in {"title", "标题"}:
        return 1
    if lower in {"subtitle", "副标题"}:
        return 2
    match = _HEADING_STYLE_RE.match(name)
    if match is not None:
        return min(max(int(match.group(1)), 1), MAX_HEADING_LEVEL)
    return None


# ── 表格解析 ──


def _table_from(table: Any, part: Any, numbering: _Numbering) -> Table:
    """``w:tbl`` → Table：按真实 ``tc`` 序列算 ``colspan`` / ``rowspan``（D6）.

    关键：**不能用** ``row.cells`` —— python-docx 对合并格会重复返回同一个 ``tc``，
    导致内容重复（实测「表 1 参数总览」被输出 4 次）。
    """
    from docx.table import Table as _Table

    model = Table()
    pending_spans: dict[int, int] = {}  # grid 列号 → 还差几行收尾（rowspan 累计）
    rows = table.rows
    for row_index, row in enumerate(rows):
        tcs = row._tr.findall(qn("w:tc"))
        cells: list[TableCell] = []
        grid_col = 0
        for tc in tcs:
            tcpr = tc.find(qn("w:tcPr"))
            grid_span = 1
            v_merge_el = None
            if tcpr is not None:
                gs = tcpr.find(qn("w:gridSpan"))
                if gs is not None:
                    try:
                        grid_span = max(1, int(gs.get(qn("w:val")) or 1))
                    except (TypeError, ValueError):
                        grid_span = 1
                v_merge_el = tcpr.find(qn("w:vMerge"))

            is_continuation = False
            if v_merge_el is not None:
                merge_val = (v_merge_el.get(qn("w:val")) or "continue").lower()
                is_continuation = merge_val == "continue"

            cell = TableCell(merged_continuation=is_continuation)
            cell.colspan = grid_span
            if is_continuation:
                # 续行：把它上面那一格的行跨度 +1，本格标记为「不输出」
                owner_row = pending_spans.get(grid_col)
                if owner_row is not None:
                    owner = _find_cell_at(model, owner_row, grid_col)
                    if owner is not None:
                        owner.rowspan += 1
                        cell.colspan = grid_span
                        cell.children = []
                        cells.append(cell)
                        grid_col += grid_span
                        continue
            if v_merge_el is not None and not is_continuation:
                # w:vMerge 无 val = 续行；val="restart" = 起始格
                pending_spans[grid_col] = row_index
            else:
                pending_spans.pop(grid_col, None)

            cell.children = _cell_children(tc, part, numbering)
            cells.append(cell)
            grid_col += grid_span
        model.rows.append(TableRow(cells=cells))

    unused = _Table  # 保持导入用于类型提示的意图明确
    del unused
    return model


def _find_cell_at(table: Table, row_index: int, grid_col: int) -> TableCell | None:
    """按 (行, grid 列) 找到起始格 —— 只在 rowspan 回填时用."""
    if row_index >= len(table.rows):
        return None
    col = 0
    for cell in table.rows[row_index].cells:
        if col == grid_col and not cell.merged_continuation:
            return cell
        col += cell.colspan
    return None


def _cell_children(tc: Any, part: Any, numbering: _Numbering) -> list[Block]:
    """单元格内的块序列（段落 + 嵌套表格，递归）."""
    from docx.table import Table as _Table
    from docx.text.paragraph import Paragraph as _Paragraph

    children: list[Block] = []
    for child in tc.iterchildren():
        if child.tag == qn("w:p"):
            paragraph = _Paragraph(child, tc)
            model = _paragraph_from(paragraph, part, numbering)
            children.append(model)
        elif child.tag == qn("w:tbl"):
            children.append(_table_from(_Table(child, tc), part, numbering))
    return children


# ── 顶层解析 ──


def _section_geometry(document: Any) -> tuple[tuple[float, float], tuple[float, float, float, float]]:
    """取第一节的页面尺寸与页边距（pt）."""
    page_size = (595.0, 842.0)
    margins = (72.0, 72.0, 72.0, 72.0)
    try:
        section = document.sections[0]
    except Exception:
        return page_size, margins
    sect_pr = section._sectPr
    pg_sz = sect_pr.find(qn("w:pgSz"))
    if pg_sz is not None:
        width = _twips(pg_sz.get(qn("w:w")))
        height = _twips(pg_sz.get(qn("w:h")))
        if width and height:
            page_size = (width, height)
    pg_mar = sect_pr.find(qn("w:pgMar"))
    if pg_mar is not None:
        top = _twips(pg_mar.get(qn("w:top")))
        right = _twips(pg_mar.get(qn("w:right")))
        bottom = _twips(pg_mar.get(qn("w:bottom")))
        left = _twips(pg_mar.get(qn("w:left")))
        # 四个边距逐一兜底（不用 zip 推导：pyrefly 无法把变长 tuple 收窄成四元组）
        margins = (
            top if top is not None else margins[0],
            right if right is not None else margins[1],
            bottom if bottom is not None else margins[2],
            left if left is not None else margins[3],
        )
    return page_size, margins


def _header_footer_text(container: Any) -> str:
    """页眉 / 页脚纯文本（多段落以空格连接）."""
    if container is None:
        return ""
    parts: list[str] = []
    for paragraph in getattr(container, "paragraphs", []):
        text = (paragraph.text or "").strip()
        if text:
            parts.append(text)
    return " ".join(parts)


def parse_docx(data: bytes) -> DocxDocument:
    """docx 字节 → 结构化模型（唯一解析入口，ADR 0249 I2）.

    Raises:
        UnsupportedPreview: 非 docx / 损坏 / 加密。
    """
    try:
        document = _DocxDocument(io.BytesIO(data))
    except Exception as exc:
        raise UnsupportedPreview(f"Word 原件无法解析：{exc}") from exc

    numbering = _Numbering(document)
    model = DocxDocument()
    model.page_size, model.page_margins = _section_geometry(document)

    try:
        for child in document.element.body.iterchildren():
            if child.tag == qn("w:p"):
                from docx.text.paragraph import Paragraph as _Paragraph

                model.blocks.append(_paragraph_from(_Paragraph(child, document), document.part, numbering))
            elif child.tag == qn("w:tbl"):
                from docx.table import Table as _Table

                model.blocks.append(_table_from(_Table(child, document), document.part, numbering))
        try:
            section = document.sections[0]
            model.header = _header_footer_text(section.header)
            model.footer = _header_footer_text(section.footer)
        except Exception:
            model.header = ""
            model.footer = ""
    except UnsupportedPreview:
        raise
    except Exception as exc:
        raise UnsupportedPreview(f"Word 原件无法解析：{exc}") from exc

    return model


__all__ = [
    "DOCX_FONT_ALIASES",
    "Block",
    "DocxDocument",
    "Image",
    "ListInfo",
    "Paragraph",
    "Run",
    "Table",
    "TableCell",
    "TableRow",
    "parse_docx",
]
