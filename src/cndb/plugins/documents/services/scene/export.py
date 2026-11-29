"""场景（白板）导出（ADR 0203 C14 / D11）：``svg`` / ``png`` / ``scene`` 三态.

为什么是这三个、不是 ``md`` / ``docx`` / ``pdf``：白板是二维画布，无法表达为线性文本；
硬转成 Markdown（把整张图塞成图片）会误导下游消费者，且与 Obsidian Canvas 的「原 JSON
兜底」口径不一致。留痕需求用 PNG / SVG 满足，迁移需求用 ``.excalidraw`` JSON 满足。

分工与依赖方向（H69：本模块只依赖 ``.svg``（纯消毒）与 Pillow）：

- **SVG 写端**：服务端**独立**渲染（不跑前端渲染器）——导出必须能在无浏览器环境下完成
  （CLI / 备份 / CI），且不把「前端实现细节」变成数据契约的一份隐式副本；
- **PNG 写端**：同一批几何用 Pillow 光栅化，与 ``charts/raster.py`` 同一思路
  （只做序列化、不做几何计算，CJK 字体复用同一条候选链）；
- **scene 写端**：原样返回场景 JSON——它是**内部 schema**，并非 Excalidraw 的导出格式；
  字段同源（引擎本来就吃这个结构），因此可直接被 Excalidraw 打开。

几何与配色口径与前端 ``sceneSvg.ts`` **逐条对齐**（同样的元素类型集合、
同样的默认色、同样的 padding / 边界规则），否则「所见」与「所导出」会不一致。
"""

from __future__ import annotations

import io
import json
import math
import re
from dataclasses import dataclass
from typing import Any
from xml.sax.saxutils import escape as _escape

from .limits import MAX_SCENE_ELEMENTS
from .validate import iter_elements

#: 画布默认尺寸（与前端 sceneSvg.ts 的 SCENE_DEFAULT_* 一致）
DEFAULT_WIDTH = 960
DEFAULT_HEIGHT = 600
#: 内容四周留白（与前端 SCENE_VIEW_PADDING 一致）
VIEW_PADDING = 24
#: PNG 光栅倍率（2 倍 = Retina 清晰度，与图表导出口径一致）
PNG_SCALE = 2

DEFAULT_STROKE = "#1e1e1e"
DEFAULT_TEXT = "#1e1e1e"
PLACEHOLDER_STROKE = "#9aa4b2"
FONT_STACK = "'Helvetica Neue', Helvetica, Arial, 'PingFang SC', 'Microsoft YaHei', sans-serif"


def _num(value: object, default: float = 0.0) -> float:
    try:
        result = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default
    return result if math.isfinite(result) else default


def _elem_font_size(element: dict[str, Any]) -> float:
    return _num(element.get("fontSize"), 20.0) or 20.0


def bounds_of(element: dict[str, Any]) -> tuple[float, float, float, float]:
    """元素可视边界 ``(x, y, w, h)``；线类按 points 包围盒，文本按字号估算。

    与前端 ``boundsOf`` 同口径：白板的「所见」以这份几何为准，两边算不一致
    就会出现「导出的图比屏幕小一块」这类难查问题。
    """
    x = _num(element.get("x"))
    y = _num(element.get("y"))
    w = _num(element.get("width"))
    h = _num(element.get("height"))

    points = element.get("points")
    if isinstance(points, list) and points:
        xs = [_num(p[0]) for p in points if isinstance(p, (list, tuple)) and len(p) >= 1]
        ys = [_num(p[1]) for p in points if isinstance(p, (list, tuple)) and len(p) >= 2]
        if xs and ys:
            min_x, max_x = min([*xs, 0.0]), max([*xs, 0.0])
            min_y, max_y = min([*ys, 0.0]), max([*ys, 0.0])
            return x + min_x, y + min_y, max(max_x - min_x, 1.0), max(max_y - min_y, 1.0)

    if element.get("type") == "text":
        text = str(element.get("text") or "")
        font_size = _elem_font_size(element)
        if not w:
            w = max(len(text) * font_size * 0.6, font_size)
        if not h:
            h = font_size * 1.35 * max(text.count("\n") + 1, 1)
    return x, y, max(w, 1.0), max(h, 1.0)


@dataclass(frozen=True)
class Viewport:
    """导出画布：尺寸 + 把内容搬进画布的平移量."""

    width: float
    height: float
    translate_x: float
    translate_y: float
    zoom: float


def _zoom_of(app_state: dict[str, Any]) -> float:
    zoom = app_state.get("zoom")
    if isinstance(zoom, dict):
        zoom = zoom.get("value")
    value = _num(zoom, 1.0)
    return value if value > 0 else 1.0


def compute_viewport(elements: list[dict[str, Any]], app_state: dict[str, Any]) -> Viewport:
    """按内容边界算画布（与前端 ``renderSceneSvg`` 同一套公式）."""
    visible = [e for e in elements if str(e.get("type") or "") != "delete"]
    if not visible:
        return Viewport(DEFAULT_WIDTH, DEFAULT_HEIGHT, VIEW_PADDING, VIEW_PADDING, 1.0)

    boxes = [bounds_of(e) for e in visible]
    min_x = min(b[0] for b in boxes)
    min_y = min(b[1] for b in boxes)
    max_x = max(b[0] + b[2] for b in boxes)
    max_y = max(b[1] + b[3] for b in boxes)

    padding = VIEW_PADDING
    width = max(max_x - min_x + padding * 2, 320.0)
    height = max(max_y - min_y + padding * 2, 200.0)
    zoom = _zoom_of(app_state)
    scroll_x = _num(app_state.get("scrollX"))
    scroll_y = _num(app_state.get("scrollY"))
    return Viewport(
        width=width,
        height=height,
        translate_x=padding - min_x * zoom - scroll_x,
        translate_y=padding - min_y * zoom - scroll_y,
        zoom=zoom,
    )


def load_scene(content: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """解析场景正文 → ``(payload, 展开后的元素清单)``；非法时抛 ``ValueError``.

    写路径已经用 ``validate_scene`` 把关，这里再解析一次是因为导出可能读到
    **历史版本**（早期版本可能没经过当前校验），不能假设一定合法。
    """
    try:
        payload = json.loads(content or "")
    except (ValueError, TypeError) as exc:
        raise ValueError("场景正文不是合法的 JSON") from exc
    if not isinstance(payload, dict):
        raise ValueError("场景正文不是合法的 JSON 对象")
    elements = [e for e in iter_elements(payload.get("elements")) if isinstance(e, dict)]
    if len(elements) > MAX_SCENE_ELEMENTS:
        raise ValueError("场景元素过多，无法导出")
    return payload, elements


def _background_of(payload: dict[str, Any], override: str | None) -> str:
    if override is not None:
        return override
    app_state = payload.get("appState")
    if isinstance(app_state, dict):
        value = app_state.get("viewBackgroundColor")
        if isinstance(value, str) and value.strip():
            return value.strip()
    return "transparent"


def _element_svg(element: dict[str, Any]) -> str:
    """单元素 → SVG 片段（未知类型画虚线占位框，不静默消失）."""
    stroke = str(element.get("strokeColor") or DEFAULT_STROKE) or DEFAULT_STROKE
    fill = str(element.get("backgroundColor") or "transparent") or "transparent"
    stroke_width = max(_num(element.get("strokeWidth"), 2.0), 0.5)
    opacity = min(1.0, max(0.0, _num(element.get("opacity"), 100.0) / 100.0))
    common = f'stroke="{_escape(stroke)}" stroke-width="{stroke_width:g}" fill="{_escape(fill)}" opacity="{opacity:g}"'

    etype = str(element.get("type") or "")
    x, y = _num(element.get("x")), _num(element.get("y"))
    w, h = _num(element.get("width")), _num(element.get("height"))

    if etype == "rectangle":
        return f'<rect x="{x:g}" y="{y:g}" width="{max(w, 0):g}" height="{max(h, 0):g}" rx="8" {common} />'
    if etype == "ellipse":
        return (
            f'<ellipse cx="{x + w / 2:g}" cy="{y + h / 2:g}" rx="{max(w / 2, 0):g}" ry="{max(h / 2, 0):g}" {common} />'
        )
    if etype == "diamond":
        cx, cy = x + w / 2, y + h / 2
        points = f"{cx:g},{y:g} {x + w:g},{cy:g} {cx:g},{y + h:g} {x:g},{cy:g}"
        return f'<polygon points="{points}" {common} />'
    if etype in {"arrow", "line"}:
        raw_points = element.get("points")
        pts: list[list[float]] = []
        if isinstance(raw_points, list) and raw_points:
            pts = [[_num(p[0]), _num(p[1])] for p in raw_points if isinstance(p, (list, tuple))]
        if not pts:
            pts = [[0.0, 0.0], [w, h]]
        d = " ".join(f"{'M' if i == 0 else 'L'}{x + px:g} {y + py:g}" for i, (px, py) in enumerate(pts))
        marker = ' marker-end="url(#cn-scene-arrow)"' if etype == "arrow" else ""
        return f'<path d="{d}" fill="none" {common}{marker} />'
    if etype == "freedraw":
        raw_points = element.get("points")
        if not isinstance(raw_points, list) or not raw_points:
            return ""
        d = " ".join(
            f"{'M' if i == 0 else 'L'}{x + _num(p[0]):g} {y + _num(p[1]):g}"
            for i, p in enumerate(raw_points)
            if isinstance(p, (list, tuple))
        )
        return f'<path d="{d}" fill="none" {common} stroke-linecap="round" stroke-linejoin="round" />'
    if etype == "text":
        text = str(element.get("text") or "")
        if not text:
            return ""
        font_size = _elem_font_size(element)
        lines = text.split("\n")
        line_height = font_size * 1.25
        tspans = "".join(
            f'<tspan x="{x:g}" y="{y + font_size * 0.95 + i * line_height:g}">{_escape(line)}</tspan>'
            for i, line in enumerate(lines)
        )
        color = str(element.get("strokeColor") or DEFAULT_TEXT) or DEFAULT_TEXT
        return (
            f'<text font-family="{FONT_STACK}" font-size="{font_size:g}" '
            f'fill="{_escape(color)}" opacity="{opacity:g}">{tspans}</text>'
        )
    if etype in {"delete", "group"}:
        return ""
    # 未知类型：占位框 + 类型名
    label = _escape(etype or "unknown")
    return (
        f'<rect x="{x:g}" y="{y:g}" width="{max(w, 12):g}" height="{max(h, 12):g}" rx="4" '
        f'fill="none" stroke="{PLACEHOLDER_STROKE}" stroke-width="1" stroke-dasharray="4 4" />'
        f'<text x="{x + 4:g}" y="{y + 14:g}" font-family="{FONT_STACK}" font-size="12" '
        f'fill="{PLACEHOLDER_STROKE}">{label}</text>'
    )


def render_svg(content: str, *, background: str | None = None) -> str:
    """场景正文 → 自包含 SVG 字符串（导出 / 分享页同源）."""
    payload, elements = load_scene(content)
    viewport = compute_viewport(elements, payload.get("appState") if isinstance(payload.get("appState"), dict) else {})
    bg = _background_of(payload, background)

    body = "\n  ".join(part for part in (_element_svg(e) for e in elements) if part)
    if not body:
        body = (
            f'<text x="{VIEW_PADDING}" y="{VIEW_PADDING + 20}" font-family="{FONT_STACK}" '
            f'font-size="14" fill="{PLACEHOLDER_STROKE}">（空白场景）</text>'
        )

    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{viewport.width:g}" height="{viewport.height:g}" '
        f'viewBox="0 0 {viewport.width:g} {viewport.height:g}">',
        "  <defs>",
        '    <marker id="cn-scene-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" '
        'markerHeight="6" orient="auto-start-reverse">',
        '      <path d="M0 0 L10 5 L0 10 z" fill="context-stroke" />',
        "    </marker>",
        "  </defs>",
    ]
    if bg and bg != "transparent":
        parts.append(
            f'  <rect x="0" y="0" width="{viewport.width:g}" height="{viewport.height:g}" fill="{_escape(bg)}" />'
        )
    parts.append(
        f'  <g transform="translate({viewport.translate_x:g} {viewport.translate_y:g}) scale({viewport.zoom:g})">'
    )
    parts.append(f"  {body}")
    parts.append("  </g>")
    parts.append("</svg>")
    return "\n".join(parts)


# ── PNG：Pillow 光栅化（只做序列化，不做几何计算）────────────────────


def _pil_color(raw: object, default: str | None = None) -> str | None:
    """把场景里的颜色写法转成 Pillow 可接受的十六进制 / rgba 元组.

    场景正文的颜色可能带 ``transparent``（引擎用它表示「无填充」），Pillow 不认，
    必须显式转成 None（不填充），否则整块会被涂成黑色。
    """
    if raw is None:
        return default
    text = str(raw).strip()
    if not text or text.lower() in {"transparent", "none"}:
        return None
    return text


#: 十六进制颜色（3 / 6 / 8 位）——**严格校验**：颜色是用户可控字段，
#: 直接把任意字符串交给 Pillow 会在导出时抛 ValueError（500），必须在这里兜住。
_HEX_COLOR = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")
#: 具名色白名单之外的取值一律视为非法（Pillow 认得很多名字，但拼错就抛错）
_NAMED_COLORS = frozenset(
    {"black", "white", "red", "green", "blue", "yellow", "orange", "purple", "gray", "grey", "transparent"}
)


def _rgba(color: str, opacity: float) -> tuple[int, int, int, int]:
    """十六进制 / 具名色 + 元素透明度 → Pillow 颜色（含 alpha）.

    **永不抛错**：非法颜色回退为完全不透明的黑色，而不是让整次导出 500。
    颜色来自用户可控的场景 JSON（引擎允许自由输入），这里必须是最后一道防线。
    """
    alpha = round(min(1.0, max(0.0, opacity)) * 255)
    text = color.strip()
    if _HEX_COLOR.match(text):
        body = text[1:]
        if len(body) == 3:
            body = "".join(ch * 2 for ch in body)
        try:
            if len(body) == 8:
                r, g, b, a = (int(body[i : i + 2], 16) for i in (0, 2, 4, 6))
                return (r, g, b, int(a * alpha / 255))
            r, g, b = (int(body[i : i + 2], 16) for i in (0, 2, 4))
            return (r, g, b, alpha)
        except ValueError:
            return (0, 0, 0, alpha)
    if text.lower() in _NAMED_COLORS:
        return (0, 0, 0, alpha) if text.lower() == "transparent" else (*_NAMED_RGB[text.lower()], alpha)
    return (0, 0, 0, alpha)


#: 具名色的 RGB 表（只覆盖白名单，不做通用解析）
_NAMED_RGB: dict[str, tuple[int, int, int]] = {
    "black": (0, 0, 0),
    "white": (255, 255, 255),
    "red": (255, 0, 0),
    "green": (0, 128, 0),
    "blue": (0, 0, 255),
    "yellow": (255, 255, 0),
    "orange": (255, 165, 0),
    "purple": (128, 0, 128),
    "gray": (128, 128, 128),
    "grey": (128, 128, 128),
}


def to_png(content: str, *, background: str | None = None, scale: int = PNG_SCALE) -> bytes:
    """场景正文 → PNG 字节（Pillow；CJK 字体复用图表的候选链）."""
    from PIL import Image, ImageDraw

    payload, elements = load_scene(content)
    viewport = compute_viewport(elements, payload.get("appState") if isinstance(payload.get("appState"), dict) else {})
    bg = _background_of(payload, background)
    paper = "#ffffff" if bg == "transparent" else bg

    width = max(1, round(viewport.width * scale))
    height = max(1, round(viewport.height * scale))
    img = Image.new(
        "RGBA", (width, height), _rgba(paper, 1.0) if isinstance(_rgba(paper, 1.0), tuple) else (255, 255, 255, 255)
    )
    draw = ImageDraw.Draw(img, "RGBA")

    zoom = viewport.zoom
    ox, oy = viewport.translate_x, viewport.translate_y

    def tx(v: float) -> float:
        return (v * zoom + ox) * scale

    def ty(v: float) -> float:
        return (v * zoom + oy) * scale

    for element in elements:
        etype = str(element.get("type") or "")
        if etype in {"delete", "group"}:
            continue
        opacity = min(1.0, max(0.0, _num(element.get("opacity"), 100.0) / 100.0))
        stroke_raw = _pil_color(element.get("strokeColor"), DEFAULT_STROKE)
        fill_raw = _pil_color(element.get("backgroundColor"))
        stroke = _rgba(stroke_raw, opacity) if stroke_raw else None
        fill = _rgba(fill_raw, opacity) if fill_raw else None
        line_width = max(1, round(max(_num(element.get("strokeWidth"), 2.0), 0.5) * zoom * scale))

        x, y = _num(element.get("x")), _num(element.get("y"))
        w, h = _num(element.get("width")), _num(element.get("height"))

        if etype == "rectangle":
            box = [tx(x), ty(y), tx(x + w), ty(y + h)]
            draw.rounded_rectangle(
                box,
                radius=max(1, round(8 * zoom * scale)),
                fill=fill,
                outline=stroke,
                width=line_width if stroke else 0,
            )
        elif etype == "ellipse":
            box = [tx(x), ty(y), tx(x + w), ty(y + h)]
            draw.ellipse(box, fill=fill, outline=stroke, width=line_width if stroke else 0)
        elif etype == "diamond":
            cx, cy = tx(x + w / 2), ty(y + h / 2)
            draw.polygon([(cx, ty(y)), (tx(x + w), cy), (cx, ty(y + h)), (tx(x), cy)], fill=fill, outline=stroke)
        elif etype in {"arrow", "line", "freedraw"}:
            raw_points = element.get("points")
            if not isinstance(raw_points, list) or not raw_points:
                continue
            pts = [(tx(x + _num(p[0])), ty(y + _num(p[1]))) for p in raw_points if isinstance(p, (list, tuple))]
            if len(pts) >= 2:
                draw.line(pts, fill=stroke or fill or "#000000", width=line_width)
            if etype == "arrow" and len(pts) >= 2:
                _draw_arrow_head(draw, pts[-2], pts[-1], stroke or fill or "#000000", max(6, line_width * 3))
        elif etype == "text":
            _draw_text(draw, element, tx(x), ty(y), zoom * scale, opacity)
        else:
            # 未知类型：虚线占位框（提示「这里有东西」）
            box = [tx(x), ty(y), tx(x + max(w, 12)), ty(y + max(h, 12))]
            draw.rectangle(box, outline=PLACEHOLDER_STROKE, width=max(1, line_width))

    out = io.BytesIO()
    img.convert("RGB").save(out, format="PNG", optimize=True)
    return out.getvalue()


def _draw_arrow_head(
    draw: object, prev: tuple[float, float], tip: tuple[float, float], color: object, size: float
) -> None:
    """箭头头部：沿主轴三角（与 SVG marker 的视觉量级对齐）."""
    dx, dy = tip[0] - prev[0], tip[1] - prev[1]
    length = math.hypot(dx, dy)
    if length <= 0:
        return
    ux, uy = dx / length, dy / length
    # 垂直于主轴的法向
    nx, ny = -uy, ux
    base_x, base_y = tip[0] - ux * size, tip[1] - uy * size
    half = size * 0.4
    draw.polygon(  # type: ignore[attr-defined]
        [(tip[0], tip[1]), (base_x + nx * half, base_y + ny * half), (base_x - nx * half, base_y - ny * half)],
        fill=color,
    )


def _draw_text(draw: object, element: dict[str, Any], px: float, py: float, factor: float, opacity: float) -> None:
    """文本卡片：逐行绘制，字体走图表的 CJK 候选链（同一条，不建第二条）."""
    from cndb.plugins.documents.services.charts.raster import _load_font

    text = str(element.get("text") or "")
    if not text:
        return
    font_size = max(1, round(_elem_font_size(element) * factor))
    font = _load_font(font_size)
    color_raw = _pil_color(element.get("strokeColor")) or DEFAULT_TEXT
    color = _rgba(color_raw, opacity)
    line_height = font_size * 1.25
    for index, line in enumerate(text.split("\n")):
        baseline = py + font_size * 0.95 + index * line_height
        if font is None:
            draw.text((px, baseline), line, fill=color)  # type: ignore[attr-defined]
        else:
            draw.text((px, baseline), line, font=font, fill=color)  # type: ignore[attr-defined]


__all__ = [
    "DEFAULT_HEIGHT",
    "DEFAULT_WIDTH",
    "PNG_SCALE",
    "VIEW_PADDING",
    "Viewport",
    "bounds_of",
    "compute_viewport",
    "load_scene",
    "render_svg",
    "to_png",
]
