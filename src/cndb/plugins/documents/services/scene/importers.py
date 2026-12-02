"""场景（白板）导入转换器（ADR 0203 P4 / D12）：`.excalidraw` 与 Obsidian `.canvas`.

两种来源的差别：

- **`.excalidraw`**：本身就是要的内部结构（`type` / `version` / `elements` / `appState`），
  几乎直存；只做一次「归一化」——补 `version`、剥掉引擎私有状态、逐元素过白名单字段，
  这样导入的文件和新建的白板在版本链里同形。
- **Obsidian `.canvas`**：另一套结构（`nodes` / `edges`，卡片有 `type=text|file|link|group`），
  映射成本项目场景：节点 → 矩形 + 文本卡片（或图片占位）、边 → 箭头。
  **无法映射的字段一律保留在 `_canvas_original`**（不丢数据），
  与既有 `.canvas → Markdown` 导入（`obsidian._canvas_to_markdown`）的「原 JSON 兜底」一致。

两条不变量：

- **I1 输出必过校验**：产出必然能通过 `scene.validate_scene`（元素 id / 类型 / 坐标全部规整）；
- **I2 不引入外部依赖**：`.canvas` 的 `file` 节点不解析成站内引用（白板不进双链，ADR 0203 D6），
  只保留文件路径文本；`link` 节点保留 URL 文本但不做外链元素。
"""

from __future__ import annotations

import json
import re
from typing import Any

from .limits import SCENE_VERSION

#: `.canvas` 卡片默认尺寸（Obsidian 的节点通常自带 width / height，缺省时用它）
DEFAULT_NODE_WIDTH = 240
DEFAULT_NODE_HEIGHT = 100
#: Obsidian 画布坐标可为负；统一平移到非负区（只读渲染按内容边界自适应，不影响视觉）
CANVAS_MARGIN = 40

#: `.canvas` 无法映射的原始字段保留键（不丢数据）
ORIGINAL_KEY = "_canvas_original"

#: 允许从导入元素上保留的字段（其余丢弃：引擎私有 / 历史残留）
_KEPT_ELEMENT_KEYS = frozenset(
    {
        "id",
        "type",
        "x",
        "y",
        "width",
        "height",
        "angle",
        "strokeColor",
        "backgroundColor",
        "fillStyle",
        "strokeWidth",
        "strokeStyle",
        "roughness",
        "opacity",
        "groupIds",
        "frameId",
        "roundness",
        "seed",
        "version",
        "versionNonce",
        "isDeleted",
        "boundElements",
        "updated",
        "link",
        "locked",
        "text",
        "fontSize",
        "fontFamily",
        "textAlign",
        "verticalAlign",
        "containerId",
        "originalText",
        "lineHeight",
        "baseline",
        "points",
        "lastCommittedPoint",
        "startBinding",
        "endBinding",
        "startArrowhead",
        "endArrowhead",
        "elbowed",
        "customData",
        "fileId",
    }
)

#: 白板嵌入图片允许的内嵌格式（只收位图：SVG 可携带脚本，导入 / 预览 / 导出都不收）
_SCENE_FILE_DATA_URL = re.compile(r"^data:(image/(?:png|jpeg|gif|webp));base64,", re.IGNORECASE)


def _clean_files(raw: Any) -> dict[str, Any]:
    """保留场景内嵌图片（``files``），只收 base64 位图.

    Excalidraw 的图片元素只有 ``fileId``，真正的字节在顶层 ``files`` 里。早先把
    ``files`` 整段丢弃，导入 / 编辑后图片元素无文件可读，引擎就渲染成「裂图」。
    这里按白名单保留，非位图（含 SVG）一律丢弃；体积仍由 ``validate_scene`` 的
    2 MiB 上限兜底。
    """
    if not isinstance(raw, dict):
        return {}
    files: dict[str, Any] = {}
    for key, value in raw.items():
        if not isinstance(value, dict):
            continue
        data_url = value.get("dataURL")
        match = _SCENE_FILE_DATA_URL.match(data_url) if isinstance(data_url, str) else None
        if match is None:
            continue
        files[str(key)] = {
            "id": str(value.get("id") or key),
            "mimeType": match.group(1).lower(),
            "dataURL": data_url,
            "created": value.get("created", 0),
        }
    return files


class SceneImportError(ValueError):
    """导入源不是可识别的场景 / 画布（文案面向用户）."""


def _as_float(value: Any, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _clean_element(raw: Any, index: int) -> dict[str, Any] | None:
    """单元素归一化：只留白名单字段 + 保证 id / type / 坐标可用."""
    if not isinstance(raw, dict):
        return None
    element_type = str(raw.get("type") or "").strip()
    if not element_type or element_type == "delete":
        return None
    cleaned = {key: value for key, value in raw.items() if key in _KEPT_ELEMENT_KEYS}
    cleaned["type"] = element_type
    element_id = raw.get("id")
    cleaned["id"] = (
        str(element_id).strip() if isinstance(element_id, str) and element_id.strip() else f"imported-{index}"
    )
    cleaned["x"] = _as_float(raw.get("x"))
    cleaned["y"] = _as_float(raw.get("y"))
    if element_type in {"arrow", "line", "freedraw"}:
        points = raw.get("points")
        cleaned["points"] = points if isinstance(points, list) and points else [[0, 0], [0, 0]]
        cleaned.setdefault("width", abs(_as_float(cleaned["points"][-1][0])))
        cleaned.setdefault("height", abs(_as_float(cleaned["points"][-1][1])))
    else:
        cleaned["width"] = max(_as_float(raw.get("width")), 1.0)
        cleaned["height"] = max(_as_float(raw.get("height")), 1.0)
    if element_type == "text":
        raw_text = raw.get("text")
        # 新版 Excalidraw 把可见文本放在 ``text``；更早的用 ``originalText``
        cleaned["text"] = str(raw_text if raw_text is not None else (raw.get("originalText") or ""))
    return cleaned


def normalize_scene_payload(payload: Any) -> dict[str, Any]:
    """把任意来源的场景载荷归一化成内部结构（`.excalidraw` 直存路径）."""
    if not isinstance(payload, dict):
        raise SceneImportError("不是合法的场景文件（顶层应为 JSON 对象）")
    elements_raw = payload.get("elements") or []
    if not isinstance(elements_raw, list):
        raise SceneImportError("场景 elements 必须是数组")

    elements = [cleaned for index, raw in enumerate(elements_raw) if (cleaned := _clean_element(raw, index))]
    # 内层 `version` 是**我们自己的 schema 版本**，不是来源文件的版本：
    # Excalidraw 当前导出 `version: 2`（VERSIONS.excalidraw），若原样透传，导入的白板
    # 会在下一次保存时被 validate_scene 以 `version_unsupported` 拒绝（数据不可再编辑）。
    # 来源版本另存 `source_version`（加法式字段，校验不读取），保留溯源信息。
    raw_version = payload.get("version")
    app_state = payload.get("appState")
    normalized: dict[str, Any] = {
        "type": "excalidraw",
        "version": SCENE_VERSION,
        "source": "import",
        "elements": elements,
        # 只保留查看态需要的字段（引擎私有状态不进版本链，避免成为数据契约）
        "appState": {"viewBackgroundColor": str((app_state or {}).get("viewBackgroundColor") or "#ffffff")},
    }
    files = _clean_files(payload.get("files"))
    if files:
        normalized["files"] = files
    if isinstance(raw_version, int) and raw_version != SCENE_VERSION:
        normalized["source_version"] = raw_version
    return normalized


def convert_excalidraw(data: bytes | str) -> str:
    """`.excalidraw` → 场景 JSON 文本."""
    try:
        text = data.decode("utf-8") if isinstance(data, bytes) else data
    except UnicodeDecodeError as exc:
        raise SceneImportError("文件不是 UTF-8 编码的场景 JSON") from exc
    try:
        payload = json.loads(text)
    except (ValueError, TypeError) as exc:
        raise SceneImportError("文件不是合法的 JSON") from exc
    if isinstance(payload, dict) and payload.get("type") not in (None, "excalidraw"):
        # 允许缺 type（部分工具导出会省略），但显式写了别的类型就直接拒绝
        raise SceneImportError(f"不是 Excalidraw 场景文件（type={payload.get('type')!r}）")
    return json.dumps(normalize_scene_payload(payload), ensure_ascii=False, indent=2)


def convert_obsidian_canvas(data: bytes | str, *, title: str = "") -> str:
    """Obsidian `.canvas` → 场景 JSON 文本.

    映射规则（与 ``obsidian._canvas_to_markdown`` 的卡片语义对齐）：

    ============  =====================================================
    ``.canvas``   场景
    ============  =====================================================
    ``text``      矩形底板 + 文本卡片（文本原样保留，含 ``[[…]]`` 字面量）
    ``file``      矩形底板 + 文本（文件路径原文；不解析成站内引用）
    ``link``      矩形底板 + 文本（URL 原文；不生成外链元素）
    ``group``     分组标题文本（``groupIds`` 不还原，避免伪造层级）
    ``edge``      箭头（``fromNode`` → ``toNode`` 的锚点坐标）
    ============  =====================================================

    原始节点 / 边整体保留在文档级 ``_canvas_original`` 字段里（不丢数据）。
    """
    try:
        text = data.decode("utf-8") if isinstance(data, bytes) else data
    except UnicodeDecodeError as exc:
        raise SceneImportError("画布文件不是 UTF-8 编码的 JSON") from exc
    try:
        payload = json.loads(text)
    except (ValueError, TypeError) as exc:
        raise SceneImportError("画布文件不是合法的 JSON") from exc
    if not isinstance(payload, dict):
        raise SceneImportError("画布文件结构无法识别（顶层应为 JSON 对象）")
    nodes = payload.get("nodes")
    edges = payload.get("edges")
    if not isinstance(nodes, list) and not isinstance(edges, list):
        raise SceneImportError("画布文件结构无法识别（缺少 nodes / edges）")

    elements: list[dict[str, Any]] = []
    node_anchors: dict[str, tuple[float, float, float, float]] = {}
    min_x = 0.0
    min_y = 0.0

    for index, node in enumerate(nodes or [], start=1):
        if not isinstance(node, dict):
            continue
        x = _as_float(node.get("x"))
        y = _as_float(node.get("y"))
        width = max(_as_float(node.get("width"), DEFAULT_NODE_WIDTH), 1.0)
        height = max(_as_float(node.get("height"), DEFAULT_NODE_HEIGHT), 1.0)
        min_x = min(min_x, x)
        min_y = min(min_y, y)
        node_id = str(node.get("id") or f"node-{index}")
        node_type = str(node.get("type") or "text")
        node_anchors[node_id] = (x, y, width, height)

        label, color = _canvas_node_content(node, node_type)
        if not label and node_type != "group":
            continue
        if node_type == "group":
            # 分组只画一条标题文本，边框交给底板矩形（同色透明填充）
            color = "transparent"
        elements.append(_rect_element(f"{node_id}-box", x, y, width, height, color))
        if label:
            elements.append(_text_element(f"{node_id}-text", x + 12, y + 12, label))

    for index, edge in enumerate(edges or [], start=1):
        if not isinstance(edge, dict):
            continue
        start = node_anchors.get(str(edge.get("fromNode") or ""))
        end = node_anchors.get(str(edge.get("toNode") or ""))
        if start is None or end is None:
            continue  # 端点不在本文件（Obsidian 里可能指向别处），跳过而不是造错位箭头
        sx = start[0] + start[2] / 2
        sy = start[1] + start[3] / 2
        ex = end[0] + end[2] / 2
        ey = end[1] + end[3] / 2
        arrow = _arrow_element(
            f"{edge.get('id') or f'edge-{index}'}",
            sx,
            sy,
            ex - sx,
            ey - sy,
            str(edge.get("label") or ""),
        )
        elements.append(arrow)
        if str(edge.get("label") or "").strip():
            elements.append(
                _text_element(f"{arrow['id']}-label", (sx + ex) / 2, (sy + ey) / 2 - 18, str(edge["label"]))
            )

    # 统一平移到非负区（Obsidian 画布常含负坐标；只读渲染虽自适应，仍规整一次便于对齐）
    offset_x = CANVAS_MARGIN - min_x
    offset_y = CANVAS_MARGIN - min_y
    for element in elements:
        element["x"] = _as_float(element.get("x")) + offset_x
        element["y"] = _as_float(element.get("y")) + offset_y

    normalized = {
        "type": "excalidraw",
        "version": SCENE_VERSION,
        "source": "import:obsidian-canvas",
        "elements": elements,
        "appState": {"viewBackgroundColor": "#ffffff"},
        # 原始结构整份保留（I2：不丢数据；也是排查映射错误的唯一依据）
        ORIGINAL_KEY: {"nodes": nodes or [], "edges": edges or [], "title": title},
    }
    return json.dumps(normalized, ensure_ascii=False, indent=2)


def _canvas_node_content(node: dict[str, Any], node_type: str) -> tuple[str, str]:
    """``.canvas`` 节点 → (文本, 底色). 不支持的节点给一句说明而不是空边框。"""
    if node_type == "text":
        return str(node.get("text") or "").strip(), "#ffffff"
    if node_type == "file":
        file_path = str(node.get("file") or "").strip()
        subpath = str(node.get("subpath") or "").strip()
        target = f"{file_path}{subpath}" if subpath else file_path
        return (f"📄 {target}" if target else ""), "#eef3fb"
    if node_type == "link":
        url = str(node.get("url") or "").strip()
        return (f"🔗 {url}" if url else ""), "#eef3fb"
    if node_type == "group":
        return str(node.get("label") or "").strip(), "transparent"
    return str(node.get("type") or ""), "#f5f5f5"


def _rect_element(element_id: str, x: float, y: float, width: float, height: float, fill: str) -> dict[str, Any]:
    return {
        "id": element_id,
        "type": "rectangle",
        "x": x,
        "y": y,
        "width": width,
        "height": height,
        "strokeColor": "#1e1e1e",
        "backgroundColor": fill,
        "strokeWidth": 2,
        "opacity": 100,
    }


def _text_element(element_id: str, x: float, y: float, text: str, *, size: int = 16) -> dict[str, Any]:
    lines = text.count("\n") + 1
    return {
        "id": element_id,
        "type": "text",
        "x": x,
        "y": y,
        "width": max(len(text.split("\n", maxsplit=1)[0]) * size * 0.6, size),
        "height": size * 1.4 * lines,
        "text": text,
        "fontSize": size,
        "strokeColor": "#1e1e1e",
        "opacity": 100,
    }


def _arrow_element(element_id: str, x: float, y: float, dx: float, dy: float, label: str) -> dict[str, Any]:
    return {
        "id": element_id,
        "type": "arrow",
        "x": x,
        "y": y,
        "width": abs(dx),
        "height": abs(dy),
        "points": [[0, 0], [dx, dy]],
        "strokeColor": "#1e1e1e",
        "strokeWidth": 2,
        "opacity": 100,
        "customData": {"edgeLabel": label} if label else {},
    }


__all__ = [
    "CANVAS_MARGIN",
    "DEFAULT_NODE_HEIGHT",
    "DEFAULT_NODE_WIDTH",
    "ORIGINAL_KEY",
    "SceneImportError",
    "convert_excalidraw",
    "convert_obsidian_canvas",
    "normalize_scene_payload",
]
