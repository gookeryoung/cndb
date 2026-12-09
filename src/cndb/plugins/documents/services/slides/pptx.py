"""演示文稿 PPTX 出口：**受控 OOXML emitter**（ADR 0254 C6 / D4 / H120）.

为什么自研而不是引库：需求要求「可编辑 PPTX」——标题必须是标题、正文必须是正文、
图片必须是图片。第三方生成器要么体积与依赖不可控（破 H122），要么把内容压成图片。
自研只写**用得到的那个子集**：``p:sld`` / ``p:sp``（文本框）/ ``p:pic``（图片）/ 主题色。

**只做机械翻译**：几何已在 ``SlideLayoutTree`` 里定好（前端唯一求解，H119），
这里把 frame 按 ``1px = 9525 EMU`` 换算成 EMU，不做任何排版决策。

产物结构（最小可打开集）：

```
[Content_Types].xml
_rels/.rels
ppt/presentation.xml
ppt/_rels/presentation.xml.rels
ppt/slideMasters/slideMaster1.xml (+rels)
ppt/slideLayouts/slideLayout1.xml (+rels)
ppt/theme/theme1.xml
ppt/slides/slide{N}.xml (+rels)
docProps/core.xml, docProps/app.xml
```

零新依赖（H122）：zip 用标准库 ``zipfile``，XML 用 ``xml.sax.saxutils.escape`` 手工拼。
"""

from __future__ import annotations

import io
import zipfile
from typing import Any
from xml.sax.saxutils import escape

from cndb.plugins.documents.services.slides.validate import DESIGN_H, DESIGN_W

#: 1 CSS px = 9525 EMU（16:9 设计空间里的固定换算，**只写这一处**）
EMU_PER_PX = 9525
#: 幻灯片尺寸（EMU）
SLIDE_W_EMU = DESIGN_W * EMU_PER_PX
SLIDE_H_EMU = DESIGN_H * EMU_PER_PX

_NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main"
_NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main"
_NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_NS_REL = "http://schemas.openxmlformats.org/package/2006/relationships"
_NS_CT = "http://schemas.openxmlformats.org/package/2006/content-types"
_REL_SLIDE = f"{_NS_R}/slide"
_REL_LAYOUT = f"{_NS_R}/slideLayout"
_REL_MASTER = f"{_NS_R}/slideMaster"
_REL_THEME = f"{_NS_R}/theme"
_REL_IMAGE = f"{_NS_R}/image"

_CT_SLIDE = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"
_CT_LAYOUT = "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"
_CT_MASTER = "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"
_CT_THEME = "application/vnd.openxmlformats-officedocument.theme+xml"
_CT_PRES = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"
_CT_CORE = "application/vnd.openxmlformats-package.core-properties+xml"
_CT_APP = "application/vnd.openxmlformats-officedocument.extended-properties+xml"
_CT_RELS = "application/vnd.openxmlformats-package.relationships+xml"
_CT_PNG = "image/png"


def _emu(px: float) -> int:
    """CSS px → EMU（唯一换算点，H119 的几何一致性依赖它）."""
    return round(px * EMU_PER_PX)


def _color_hex(value: str | None, fallback: str = "17181A") -> str:
    """``#RRGGBB`` / ``#RGB`` → 6 位大写十六进制（OOXML 不接受 ``#``）."""
    if not value:
        return fallback
    text = value.strip().lstrip("#")
    if len(text) == 3:
        text = "".join(ch * 2 for ch in text)
    return text[:6].upper() if len(text) >= 6 else fallback


def _xfrm(x: float, y: float, w: float, h: float) -> str:
    return f'<a:xfrm><a:off x="{_emu(x)}" y="{_emu(y)}"/><a:ext cx="{_emu(w)}" cy="{_emu(h)}"/></a:xfrm>'


def _sp_heading(n: int) -> str:
    return f'<p:sp><p:nvSpPr><p:cNvPr id="{n}" name="TextBox {n}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'


def _text_box(
    shape_id: int,
    x: float,
    y: float,
    w: float,
    h: float,
    text: str,
    *,
    font_size: float,
    color: str,
    align: str,
    bold: bool = False,
) -> str:
    """原生文本框（H120：不是贴图，用户在 PowerPoint 里可直接编辑）."""
    align_attr = {"center": "ctr", "right": "r", "left": "l"}.get(align, "l")
    size_cs = round(font_size * 100)
    paragraphs: list[str] = []
    for line in (text or "").split("\n"):
        body = ""
        if line:
            body = (
                f'<a:r><a:rPr lang="zh-CN" sz="{size_cs}" b="{1 if bold else 0}" dirty="0">'
                f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill>'
                f"</a:rPr><a:t>{escape(line)}</a:t></a:r>"
            )
        paragraphs.append(f'<a:p><a:pPr algn="{align_attr}"/>{body}</a:p>')
    body_xml = "".join(paragraphs) or f'<a:p><a:pPr algn="{align_attr}"/></a:p>'
    return (
        _sp_heading(shape_id)
        + '<p:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        + _xfrm(x, y, w, h)
        + '</p:spPr><p:txBody><a:bodyPr wrap="square" anchor="t"/>'
        + f"<a:lstStyle/>{body_xml}</p:txBody></p:sp>"
    )


def _bullets_box(
    shape_id: int,
    x: float,
    y: float,
    w: float,
    h: float,
    items: list[str],
    *,
    font_size: float,
    color: str,
) -> str:
    size_cs = round(font_size * 100)
    paragraphs = (
        "".join(
            f'<a:p><a:pPr marL="285750" indent="-285750"><a:buChar char="•"/></a:pPr>'
            f'<a:r><a:rPr lang="zh-CN" sz="{size_cs}"><a:solidFill>'
            f'<a:srgbClr val="{color}"/></a:solidFill></a:rPr>'
            f"<a:t>{escape(item)}</a:t></a:r></a:p>"
            for item in items
        )
        or "<a:p/>"
    )
    return (
        _sp_heading(shape_id)
        + '<p:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        + _xfrm(x, y, w, h)
        + "</p:spPr>"
        + f'<p:txBody><a:bodyPr wrap="square" anchor="t"/><a:lstStyle/>{paragraphs}</p:txBody>'
        + "</p:sp>"
    )


def _placeholder_box(shape_id: int, x: float, y: float, w: float, h: float, label: str) -> str:
    """未支持 / 无内容元素 → 带说明的原生文本框（**不静默丢内容**，与 PDF 出口同口径）."""
    return _text_box(shape_id, x, y, w, h, label, font_size=14, color="6E7276", align="center")


def _slide_xml(elements: list[str], background: str | None) -> str:
    bg = ""
    if background and background.startswith("#"):
        bg = f'<p:bg><p:bgPr><a:solidFill><a:srgbClr val="{_color_hex(background)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>'
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<p:sld xmlns:a="{_NS_A}" xmlns:r="{_NS_R}" xmlns:p="{_NS_P}">'
        f"<p:cSld>{bg}<p:spTree>"
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        f"<p:grpSpPr>{_xfrm(0, 0, 0, 0)}</p:grpSpPr>"
        + "".join(elements)
        + "</p:spTree></p:cSld><p:clrMapOvr><a:overrideClrMapping "
        'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" '
        'accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" '
        'hlink="hlink" folHlink="folHlink"/></p:clrMapOvr></p:sld>'
    )


def _theme_xml(theme: dict[str, Any]) -> str:
    """主题色板 → 最小 ``theme1.xml``（6 个色角色 + 字体对，C4）."""
    colors = theme.get("colors") or {}
    heading_font = escape(str(theme.get("headingFont") or "Inter"))
    body_font = escape(str(theme.get("bodyFont") or "Inter"))

    def clr(role: str, fallback: str) -> str:
        return _color_hex(str(colors.get(role) or fallback))

    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<a:theme xmlns:a="{_NS_A}" name="cndb slides">'
        "<a:themeElements>"
        '<a:clrScheme name="cndb">'
        f'<a:dk1><a:srgbClr val="{clr("text", "17181A")}"/></a:dk1>'
        f'<a:lt1><a:srgbClr val="{clr("surface", "FFFFFF")}"/></a:lt1>'
        f'<a:dk2><a:srgbClr val="{clr("muted", "6E7276")}"/></a:dk2>'
        f'<a:lt2><a:srgbClr val="{clr("surfaceAlt", "F5F4EF")}"/></a:lt2>'
        f'<a:accent1><a:srgbClr val="{clr("brand", "2F6FEB")}"/></a:accent1>'
        f'<a:accent2><a:srgbClr val="{clr("accent2", "E48B3C")}"/></a:accent2>'
        f'<a:accent3><a:srgbClr val="{clr("accent3", "3DA57A")}"/></a:accent3>'
        f'<a:accent4><a:srgbClr val="{clr("accent4", "B455A0")}"/></a:accent4>'
        f'<a:accent5><a:srgbClr val="{clr("accent5", "4AA8C8")}"/></a:accent5>'
        f'<a:accent6><a:srgbClr val="{clr("accent6", "C9A227")}"/></a:accent6>'
        '<a:hlink><a:srgbClr val="2F6FEB"/></a:hlink>'
        '<a:folHlink><a:srgbClr val="6E7276"/></a:folHlink>'
        "</a:clrScheme>"
        f'<a:fontScheme name="cndb"><a:majorFont><a:latin typeface="{heading_font}"/>'
        '<a:ea typeface=""/><a:cs typeface=""/></a:majorFont>'
        f'<a:minorFont><a:latin typeface="{body_font}"/><a:ea typeface=""/><a:cs typeface=""/>'
        "</a:minorFont></a:fontScheme>"
        '<a:fmtScheme name="cndb"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
        '</a:fillStyleLst><a:lnStyleLst><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'
        "</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>"
        '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>'
        "</a:fmtScheme>"
        "</a:themeElements></a:theme>"
    )


def _master_xml() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<p:sldMaster xmlns:a="{_NS_A}" xmlns:r="{_NS_R}" xmlns:p="{_NS_P}">'
        "<p:cSld><p:spTree>"
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        f"<p:grpSpPr>{_xfrm(0, 0, 0, 0)}</p:grpSpPr>"
        "</p:spTree></p:cSld>"
        '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" '
        'accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" '
        'hlink="hlink" folHlink="folHlink"/>'
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
        "</p:sldMaster>"
    )


def _layout_xml() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<p:sldLayout xmlns:a="{_NS_A}" xmlns:r="{_NS_R}" xmlns:p="{_NS_P}" type="blank" preserve="1">'
        '<p:cSld name="Blank"><p:spTree>'
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        f"<p:grpSpPr>{_xfrm(0, 0, 0, 0)}</p:grpSpPr>"
        "</p:spTree></p:cSld>"
        "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>"
        "</p:sldLayout>"
    )


def _presentation_xml(slide_count: int) -> str:
    ids = "".join(f'<p:sldId id="{256 + index}" r:id="rId{index + 2}"/>' for index in range(slide_count))
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<p:presentation xmlns:a="{_NS_A}" xmlns:r="{_NS_R}" xmlns:p="{_NS_P}" saveSubsetFonts="1">'
        '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
        f"<p:sldIdLst>{ids}</p:sldIdLst>"
        f'<p:sldSz cx="{SLIDE_W_EMU}" cy="{SLIDE_H_EMU}" type="screen16x9"/>'
        '<p:notesSz cx="6858000" cy="9144000"/>'
        "</p:presentation>"
    )


def _presentation_rels(slide_count: int) -> str:
    rels = [f'<Relationship Id="rId1" Type="{_REL_MASTER}" Target="slideMasters/slideMaster1.xml"/>']
    for index in range(slide_count):
        rels.append(f'<Relationship Id="rId{index + 2}" Type="{_REL_SLIDE}" Target="slides/slide{index + 1}.xml"/>')
    rels.append(f'<Relationship Id="rId{slide_count + 2}" Type="{_REL_THEME}" Target="theme/theme1.xml"/>')
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<Relationships xmlns="{_NS_REL}">' + "".join(rels) + "</Relationships>"
    )


def _master_rels() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<Relationships xmlns="{_NS_REL}">'
        f'<Relationship Id="rId1" Type="{_REL_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/>'
        f'<Relationship Id="rId2" Type="{_REL_THEME}" Target="../theme/theme1.xml"/>'
        "</Relationships>"
    )


def _layout_rels() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<Relationships xmlns="{_NS_REL}">'
        f'<Relationship Id="rId1" Type="{_REL_MASTER}" Target="../slideMasters/slideMaster1.xml"/>'
        "</Relationships>"
    )


def _slide_rels(image_rels: list[str] | None = None) -> str:
    rels = [f'<Relationship Id="rId1" Type="{_REL_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/>']
    for rel_id in image_rels or []:
        index = rel_id.replace("rIdImg", "")
        rels.append(f'<Relationship Id="{rel_id}" Type="{_REL_IMAGE}" Target="../media/chart{index}.png"/>')
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<Relationships xmlns="{_NS_REL}">' + "".join(rels) + "</Relationships>"
    )


def _content_types(slide_count: int) -> str:
    overrides = [
        f'<Override PartName="/ppt/presentation.xml" ContentType="{_CT_PRES}"/>',
        f'<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="{_CT_MASTER}"/>',
        f'<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="{_CT_LAYOUT}"/>',
        f'<Override PartName="/ppt/theme/theme1.xml" ContentType="{_CT_THEME}"/>',
        f'<Override PartName="/docProps/core.xml" ContentType="{_CT_CORE}"/>',
        f'<Override PartName="/docProps/app.xml" ContentType="{_CT_APP}"/>',
    ]
    for index in range(slide_count):
        overrides.append(f'<Override PartName="/ppt/slides/slide{index + 1}.xml" ContentType="{_CT_SLIDE}"/>')
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<Types xmlns="{_NS_CT}">'
        f'<Default Extension="rels" ContentType="{_CT_RELS}"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        f'<Default Extension="png" ContentType="{_CT_PNG}"/>' + "".join(overrides) + "</Types>"
    )


def _root_rels() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<Relationships xmlns="{_NS_REL}">'
        f'<Relationship Id="rId1" Type="{_REL_SLIDE}" Target="ppt/presentation.xml"/>'
        '<Relationship Id="rId2" '
        'Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" '
        'Target="docProps/core.xml"/>'
        '<Relationship Id="rId3" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" '
        'Target="docProps/app.xml"/>'
        "</Relationships>"
    )


def _core_xml(title: str) -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        "<cp:coreProperties "
        'xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/">'
        f"<dc:title>{escape(title)}</dc:title>"
        "<dc:creator>cndb</dc:creator>"
        "</cp:coreProperties>"
    )


def _app_xml(slide_count: int) -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
        "<Application>cndb</Application>"
        f"<Slides>{slide_count}</Slides>"
        "</Properties>"
    )


def render_pptx(
    tree: dict[str, Any],
    *,
    title: str = "",
    chart_pngs: dict[str, bytes] | None = None,
) -> bytes:
    """``SlideLayoutTree`` → PPTX 字节（原生可编辑形状，H120）.

    ``chart_pngs`` 是导出时按导出者权限冻结的图表位图（``blockId → PNG``，C9 / H121）；
    表格快照已在 ``element.payload`` 里（表头 + 行），直接写成**原生 PPTX 表格**
    而不是贴图——这样用户拿到 PPTX 后还能改数字（H120 的实质）。
    """
    pages = tree.get("slides") or []
    theme = tree.get("theme") or {}
    chart_pngs = chart_pngs or {}

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", _content_types(len(pages)))
        archive.writestr("_rels/.rels", _root_rels())
        archive.writestr("docProps/core.xml", _core_xml(title))
        archive.writestr("docProps/app.xml", _app_xml(len(pages)))
        archive.writestr("ppt/presentation.xml", _presentation_xml(len(pages)))
        archive.writestr("ppt/_rels/presentation.xml.rels", _presentation_rels(len(pages)))
        archive.writestr("ppt/slideMasters/slideMaster1.xml", _master_xml())
        archive.writestr("ppt/slideMasters/_rels/slideMaster1.xml.rels", _master_rels())
        archive.writestr("ppt/slideLayouts/slideLayout1.xml", _layout_xml())
        archive.writestr("ppt/slideLayouts/_rels/slideLayout1.xml.rels", _layout_rels())
        archive.writestr("ppt/theme/theme1.xml", _theme_xml(theme))
        # 图表位图：一页一个 media 文件 + 一条 slide rels（C9 冻结后无活引用）
        media: list[tuple[str, bytes]] = []
        for index, page in enumerate(pages):
            page_images = _page_images(page, chart_pngs)
            shapes = _shapes_for_page(page, chart_pngs, page_images)
            archive.writestr(
                f"ppt/slides/slide{index + 1}.xml",
                _slide_xml(shapes, page.get("background")),
            )
            archive.writestr(
                f"ppt/slides/_rels/slide{index + 1}.xml.rels",
                _slide_rels([rel for _filename, rel in page_images.values()]),
            )
            for block_id, (filename, _rel) in page_images.items():
                media.append((f"ppt/media/{filename}", chart_pngs[block_id]))
        for path, data in media:
            archive.writestr(path, data)
    return buffer.getvalue()


def _page_images(page: dict[str, Any], chart_pngs: dict[str, bytes]) -> dict[str, tuple[str, str]]:
    """一页里需要嵌入的图表位图：``blockId → (部件文件名, rId)``.

    只收集**真的有 PNG** 的块；缺失的块由调用方落占位（I6：降级必报）。
    """
    images: dict[str, tuple[str, str]] = {}
    for element in page.get("elements") or []:
        if not isinstance(element, dict) or element.get("kind") != "chart":
            continue
        block_id = str(element.get("blockId") or "")
        if not block_id or block_id not in chart_pngs:
            continue
        index = len(images) + 1
        images[block_id] = (f"chart{index}.png", f"rIdImg{index}")
    return images


def _shapes_for_page(
    page: dict[str, Any],
    chart_pngs: dict[str, bytes] | None = None,
    page_images: dict[str, tuple[str, str]] | None = None,
) -> list[str]:
    """一页的元素 → 原生形状序列（文本框 / 项目符号 / 占位说明）."""
    shapes: list[str] = []
    for index, element in enumerate(page.get("elements") or []):
        if not isinstance(element, dict):
            continue
        frame = element.get("frame") or {}
        x = float(frame.get("x", 0))
        y = float(frame.get("y", 0))
        w = float(frame.get("w", 0))
        h = float(frame.get("h", 0))
        shape_id = index + 2
        kind = str(element.get("kind") or "")
        font_size = float(element.get("fontSize") or 18)
        color = _color_hex(str(element.get("color") or ""))
        align = str(element.get("align") or "left")
        payload = element.get("payload")

        if kind in ("text", "quote", "code", "kpi"):
            text = _text_of(kind, payload)
            bold = kind == "kpi" or float(font_size) >= 32
            shapes.append(
                _text_box(
                    shape_id,
                    x,
                    y,
                    w,
                    h,
                    text,
                    font_size=font_size,
                    color=color,
                    align=align,
                    bold=bold,
                )
            )
        elif kind == "bullets":
            shapes.append(
                _bullets_box(
                    shape_id,
                    x,
                    y,
                    w,
                    h,
                    _bullets_of(payload),
                    font_size=font_size,
                    color=color,
                )
            )
        elif kind == "image":
            # 图片字节嵌入需要 rels + media 部件（P1 未做，见 ADR 0254 边界）；
            # 这里给出可读占位，保证「不静默丢内容」。
            shapes.append(_placeholder_box(shape_id, x, y, w, h, "图片"))
        elif kind == "table" and isinstance(payload, dict):
            # C9 / H121：payload 已是冻结快照；写成**原生表格**（可继续编辑数字，H120）
            table = _table_shape(shape_id, x, y, w, h, payload, font_size, color)
            if table is None:
                shapes.append(_placeholder_box(shape_id, x, y, w, h, str(payload.get("error") or "数据表")))
            else:
                shapes.append(table)
        elif kind == "chart":
            # 图表是位图快照（导出者权限冻结）；无图则占位
            block_id = str(element.get("blockId") or "")
            png = (chart_pngs or {}).get(block_id)
            rel = (page_images or {}).get(block_id)
            if png and rel:
                shapes.append(_picture_shape(shape_id, x, y, w, h, rel[1]))
            else:
                shapes.append(_placeholder_box(shape_id, x, y, w, h, str((payload or {}).get("error") or "图表")))
        else:
            shapes.append(_placeholder_box(shape_id, x, y, w, h, str(kind or "内容")))
    return shapes


def _table_shape(
    shape_id: int,
    x: float,
    y: float,
    w: float,
    h: float,
    payload: dict[str, Any],
    font_size: float,
    color: str,
) -> str | None:
    """冻结快照 → **原生 PPTX 表格**（``p:graphicFrame``），无数据返回 ``None``."""
    header = payload.get("header") or []
    rows = payload.get("rows") or []
    if not header or not rows:
        return None
    cols = max(1, len(header))
    total_rows = len(rows) + 1
    col_w = _emu(w / cols)
    row_h = _emu(max(20.0, h / total_rows))
    cell_size = round(max(9.0, font_size * 0.6) * 100)

    def cell(text: str, bold: bool = False, fill: str | None = None) -> str:
        fill_xml = f'<a:solidFill><a:srgbClr val="{fill}"/></a:solidFill>' if fill else "<a:noFill/>"
        return (
            "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>"
            f'<a:p><a:r><a:rPr lang="zh-CN" sz="{cell_size}" b="{1 if bold else 0}">'
            f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill></a:rPr>'
            f"<a:t>{escape(text)}</a:t></a:r></a:p></a:txBody>"
            f"<a:tcPr>{fill_xml}</a:tcPr></a:tc>"
        )

    header_row = "".join(cell(str(header[i]) if i < len(header) else "", True, "F2EFE6") for i in range(cols))
    body_rows = "".join(
        "<a:tr>" + "".join(cell(str(row[i]) if i < len(row) else "") for i in range(cols)) + "</a:tr>" for row in rows
    )
    return (
        f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{shape_id}" name="Table {shape_id}"/>'
        '<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/>'
        "</p:nvGraphicFramePr>"
        f"{_xfrm(x, y, w, h)}"
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">'
        f'<a:tbl><a:tblPr firstRow="1"/><a:tblGrid>'
        + "".join(f'<a:gridCol w="{col_w}"/>' for _ in range(cols))
        + "</a:tblGrid>"
        f'<a:tr h="{row_h}">{header_row}</a:tr>' + body_rows + "</a:tbl></a:graphicData></a:graphic></p:graphicFrame>"
    )


def _picture_shape(
    shape_id: int,
    x: float,
    y: float,
    w: float,
    h: float,
    rel_id: str,
) -> str:
    """图表快照 → ``p:pic`` 形状（位图已由 ``render_pptx`` 写入 ``ppt/media/``）."""
    return (
        f'<p:pic><p:nvPicPr><p:cNvPr id="{shape_id}" name="Chart {shape_id}"/>'
        '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>'
        f'<p:blipFill><a:blip r:embed="{rel_id}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
        f"{_xfrm(x, y, w, h)}</p:pic>"
    )


def _text_of(kind: str, payload: Any) -> str:
    if isinstance(payload, str):
        return payload
    if not isinstance(payload, dict):
        return ""
    if kind == "kpi":
        label = str(payload.get("label") or "")
        value = str(payload.get("value") or "")
        return f"{value} {label}".strip()
    if kind == "quote":
        return str(payload.get("quote") or "")
    if kind == "code":
        return str(payload.get("code") or "")
    return str(payload.get("text") or "")


def _bullets_of(payload: Any) -> list[str]:
    if isinstance(payload, dict):
        items = payload.get("items")
        if isinstance(items, list):
            return [str(item) for item in items]
    if isinstance(payload, list):
        return [str(item) for item in payload]
    return []


__all__ = ["EMU_PER_PX", "SLIDE_H_EMU", "SLIDE_W_EMU", "render_pptx"]
