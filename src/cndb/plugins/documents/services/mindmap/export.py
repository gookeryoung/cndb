"""思维导图围栏 → 导出内嵌位图（ADR 0256 C5 / D6 / I6）.

导出侧的唯一入口：``render_mindmap_block()``。做三件事——

1. 把围栏正文解析成树（解析失败 / 空树 → 返回 ``None``，调用方回落代码块）；
2. 按类别求布局（``layout_mindmap``），布局会给出 ``degraded`` 原因；
3. 光栅成 PNG（复用 ``charts.raster.to_png``，零新增依赖，I5）。

**降级必报**（I6）：任何降级都追加到 :data:`DEGRADATIONS`（``ContextVar``），
由路由在响应头写 ``X-Export-Degraded: mindmap:<reason>``。用 ``ContextVar`` 而不是
模块级 list，是因为导出在线程 / 任务池里并发执行，共享可变列表会串味。
"""

from __future__ import annotations

from contextvars import ContextVar
from typing import Any

from cndb.plugins.documents.services.mindmap.layout import layout_mindmap
from cndb.plugins.documents.services.mindmap.render import (
    DEFAULT_SCALE,
    render_png,
)
from cndb.plugins.documents.services.mindmap.spec import MindmapStyle, mind_node_from_dict
from cndb.plugins.documents.services.mindmap.theme import export_paint

#: 降级原因累积器（一次导出一个上下文；路由读取后写响应头）
DEGRADATIONS: ContextVar[list[str] | None] = ContextVar("mindmap_degradations", default=None)

#: 节点上限：与 ``spec.LIMIT_NODES`` 同源，这里只为早退避免无谓解析
_MAX_CODE_LINES = 2000


def begin_export() -> None:
    """开始一次导出：清空降级原因（同一请求内多次调用是幂等的）."""

    DEGRADATIONS.set([])


def collect_degraded() -> list[str]:
    """本次导出累计的降级原因（去重、保持出现顺序）."""

    seen: list[str] = []
    for reason in DEGRADATIONS.get() or []:
        if reason not in seen:
            seen.append(reason)
    return seen


def _record(reason: str) -> None:
    sink = DEGRADATIONS.get() or []
    sink.append(f"mindmap:{reason}")
    DEGRADATIONS.set(sink)


def parse_mindmap_code(code: str) -> dict[str, Any] | None:
    """把 ``mindmap`` 围栏正文解析成 ``{text, children}`` 树；失败返回 ``None``.

    解析口径与前端 ``parseMindmapTree`` 保持一致的三条硬要求：
    首非空行是 ``mindmap``；只有一个根；缩进是两空格的整数倍。
    注释行（``%%``，含类别指令行）跳过。
    """

    if not code or code.count("\n") > _MAX_CODE_LINES:
        return None
    lines = code.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    raws: list[tuple[int, str]] = []
    saw_head = False
    for line in lines:
        stripped = line.strip()
        if not stripped:
            continue
        if not saw_head:
            if stripped.lower() != "mindmap":
                return None
            saw_head = True
            continue
        if stripped.startswith("%%"):
            continue  # 注释 / 类别指令行
        indent = len(line) - len(line.lstrip(" "))
        if indent % 2 != 0:
            return None
        raws.append((indent // 2, stripped))
    if not raws:
        return None
    min_depth = min(depth for depth, _ in raws)
    if min_depth > 1:
        return None
    normalized = [(depth - min_depth, text) for depth, text in raws]
    if [depth for depth, _ in normalized].count(0) != 1:
        return None
    if normalized[0][0] != 0:
        return None
    for index in range(1, len(normalized)):
        if normalized[index][0] > normalized[index - 1][0] + 1:
            return None

    root: dict[str, Any] = {"text": _strip_shape(normalized[0][1]), "children": []}
    stack: list[tuple[int, dict[str, Any]]] = [(0, root)]
    for depth, text in normalized[1:]:
        while stack and stack[-1][0] >= depth:
            stack.pop()
        if not stack or stack[-1][0] != depth - 1:
            return None
        parent = stack[-1][1]
        node: dict[str, Any] = {"text": _strip_shape(text), "children": []}
        parent["children"].append(node)
        stack.append((depth, node))
    return root


def _strip_shape(raw: str) -> str:
    """剥离 Mermaid 形状标记：``root((x))`` → ``x``（与前端 ``splitShape`` 同口径）."""

    text = raw.strip()
    for opener, closer in (("((", "))"), ("{{", "}}"), ("(", ")"), ("[", "]")):
        if text.endswith(closer) and text.count(opener) >= 1:
            start = text.find(opener)
            inner = text[start + len(opener) : -len(closer)]
            if inner:
                return inner.strip()
    return text


def render_mindmap_block(
    kind: str,
    direction: str | None,
    code: str,
    *,
    title: str = "",
    scale: int = DEFAULT_SCALE,
    theme: str = "auto",
) -> bytes | None:
    """围栏 → PNG 字节；无法出图时返回 ``None`` 并记录降级原因（I6）.

    调用方（docx / pdf）在 ``None`` 时必须回落代码块，**不得**静默丢内容。
    """

    payload = parse_mindmap_code(code)
    if payload is None:
        _record("parse-failed")
        return None
    root = mind_node_from_dict(payload)
    try:
        result = layout_mindmap(root, MindmapStyle(kind=kind, dir=direction))
    except Exception:  # pragma: no cover - 布局异常兜底，绝不中断整篇导出
        _record("layout-failed")
        return None
    for reason in result.degraded:
        _record(reason)
    if not result.nodes:
        _record("empty-layout")
        return None
    # 样式（ADR 0258 P2 / I7）：导出恒浅底，auto / midnight 归一 classic 并记降级
    _paint, theme_reason = export_paint(theme)
    if theme_reason is not None:
        _record(theme_reason)
    try:
        return render_png(result, title=title, scale=scale, theme=theme, kind=kind, direction=direction)
    except Exception:  # pragma: no cover - Pillow 绘制失败兜底
        _record("raster-failed")
        return None


__all__ = [
    "DEGRADATIONS",
    "begin_export",
    "collect_degraded",
    "parse_mindmap_code",
    "render_mindmap_block",
]
