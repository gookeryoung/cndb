"""SVG 白名单消毒（ADR 0203 D15 / C18）：一切用户可控 SVG 上库前的唯一权威.

为什么必须做：SVG 是**可执行文档**，可带 ``<script>`` / ``<foreignObject>``（内嵌
HTML）/ ``on*`` 事件属性 / ``href="javascript:"`` / DOCTYPE 外部实体。缩略图与导入
素材都源自用户可控内容，内联注入即存储型 XSS。

为什么是白名单：黑名单永远漏（``<use href="data:...">``、SVG 过滤器副作用、
``animate`` 改属性等）。这里只保留**绘制所需**的标签与属性，其它一律丢弃。

实现只依赖标准库 ``xml.etree``（Expat）——不引第三方 sanitizer：

- 解析器**关闭**实体展开与外部实体（``resolve_entities=False`` 之外，Expat 默认不
  取外部 DTD；再加 DOCTYPE 预检直接拒绝）；
- 解析失败返回空串（**失败即丢弃**，不尝试修补）；
- 输出前统一序列化为安全的 SVG 文本，由前端以 ``<img src="data:image/svg+xml;...">``
  渲染（``<img>`` 上下文不执行脚本，双保险）。
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET

from . import limits

SVG_NS = "http://www.w3.org/2000/svg"

# 输出用默认命名空间（避免 ET 生成 ns0:rect 这种前缀；浏览器两种都认，但前者
# 更接近原始 SVG，体积也更小）。
ET.register_namespace("", SVG_NS)

#: 允许保留的标签（绘制所需的形状 / 文本 / 分组 / 渐变 / 裁剪）
ALLOWED_TAGS: frozenset[str] = frozenset(
    {
        "svg",
        "g",
        "defs",
        "title",
        "desc",
        "path",
        "rect",
        "circle",
        "ellipse",
        "line",
        "polyline",
        "polygon",
        "text",
        "tspan",
        "image",
        "linearGradient",
        "radialGradient",
        "stop",
        "clipPath",
        "mask",
        "pattern",
        "marker",
        "use",
        "symbol",
    }
)

#: 允许保留的属性（几何 / 样式 / 引用；``href`` 单独校验）
ALLOWED_ATTRS: frozenset[str] = frozenset(
    {
        "id",
        "class",
        "style",
        "xmlns",
        "xmlns:xlink",
        "viewBox",
        "width",
        "height",
        "x",
        "y",
        "x1",
        "y1",
        "x2",
        "y2",
        "cx",
        "cy",
        "r",
        "rx",
        "ry",
        "d",
        "points",
        "transform",
        "fill",
        "fill-opacity",
        "fill-rule",
        "stroke",
        "stroke-width",
        "stroke-opacity",
        "stroke-linecap",
        "stroke-linejoin",
        "stroke-dasharray",
        "stroke-dashoffset",
        "opacity",
        "font-family",
        "font-size",
        "font-weight",
        "font-style",
        "text-anchor",
        "dominant-baseline",
        "letter-spacing",
        "offset",
        "stop-color",
        "stop-opacity",
        "gradientUnits",
        "gradientTransform",
        "patternUnits",
        "patternContentUnits",
        "clipPathUnits",
        "maskUnits",
        "markerWidth",
        "markerHeight",
        "refX",
        "refY",
        "orient",
        "preserveAspectRatio",
        "role",
        "aria-label",
    }
)

#: 允许出现在 href / xlink:href 上的协议前缀（``#`` 片段引用最常用）
_SAFE_HREF = re.compile(r"^(?:#|data:image/(?:png|jpeg|gif|webp);base64,)", re.IGNORECASE)
#: 属性值里的危险协议（``javascript:`` / ``vbscript:`` / ``data:text/html``）
_UNSAFE_VALUE = re.compile(r"(?:javascript|vbscript|data\s*:\s*text/html)", re.IGNORECASE)
#: 注释 / PI / DOCTYPE 预检（任何 DOCTYPE 都拒绝：外部实体是 XXE 入口）
_DOCTYPE_RE = re.compile(r"<!(?:DOCTYPE|ENTITY)", re.IGNORECASE)


def _local(tag: str) -> str:
    """去掉 ``{namespace}`` 前缀，便于白名单比对."""
    return tag.rsplit("}", 1)[-1]


def _attr_local(name: str) -> str:
    return name.rsplit("}", 1)[-1]


def sanitize_svg(raw: str | bytes | None) -> str:
    """消毒 SVG 文本；返回 ``""`` 表示整份丢弃（超限 / 不可解析 / 非 SVG）.

    调用方语义：``""`` **不是**错误——缩略图渲染不出就不显示，绝不阻断保存。
    """
    if not raw:
        return ""
    if isinstance(raw, bytes):
        try:
            raw = raw.decode("utf-8")
        except UnicodeDecodeError:
            return ""

    if len(raw.encode("utf-8")) > limits.MAX_PREVIEW_SVG_BYTES:
        return ""
    # DOCTYPE / ENTITY 预检：直接拒绝，不给 Expat 任何 XXE 机会
    if _DOCTYPE_RE.search(raw):
        return ""

    try:
        # DOCTYPE / ENTITY 已在上面预检拒绝；解析结果只用于重建白名单树，
        # 从不回传原始文本，因此不存在 XXE 与实体展开路径。
        root = ET.fromstring(raw)
    except ET.ParseError:
        return ""
    if _local(root.tag) != "svg":
        return ""

    cleaned = _clean_element(root)
    if cleaned is None:
        return ""
    return ET.tostring(cleaned, encoding="unicode")


def _clean_element(element: ET.Element) -> ET.Element | None:
    """递归重建元素树：丢弃非白名单标签与其整棵子树."""
    name = _local(element.tag)
    if name not in ALLOWED_TAGS:
        return None

    out = ET.Element(f"{{{SVG_NS}}}{name}")
    for raw_name, value in element.attrib.items():
        attr = _attr_local(raw_name)
        if not _is_allowed_attr(attr, value):
            continue
        out.set(attr, value)

    # 文本节点的处理：``<text>`` / ``<title>`` / ``<desc>`` 保留文本；其它标签的
    # 裸文本（多数是缩进空白）直接丢，避免把用户文本塞进几何节点。
    if name in {"text", "tspan", "title", "desc"} and element.text and element.text.strip():
        out.text = element.text

    for child in element:
        cleaned = _clean_element(child)
        if cleaned is None:
            continue
        out.append(cleaned)
        # 原样保留尾随空白（换行格式），不影响渲染
        if child.tail and child.tail.strip():
            cleaned.tail = child.tail

    return out


def _is_allowed_attr(attr: str, value: str) -> bool:
    if attr in {"href", "xlink:href"}:
        return bool(_SAFE_HREF.match(value.strip()))
    if attr not in ALLOWED_ATTRS:
        return False
    # ``style`` 与任意允许属性都可能夹带危险协议
    return not _UNSAFE_VALUE.search(value)


__all__ = [
    "ALLOWED_ATTRS",
    "ALLOWED_TAGS",
    "SVG_NS",
    "sanitize_svg",
]
