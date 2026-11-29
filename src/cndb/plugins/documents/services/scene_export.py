"""场景（白板）导出格式的对外口径（ADR 0203 C14 / D11）.

路由层只需两个入口：格式归一化（`normalize_scene_format`）与导出执行（`export_scene`）。
真正的渲染在 `services/scene/export.py`（纯函数，无 IO、无 DB）——这里做的是
「格式别名解析 + HTTP 契约」（MIME / 扩展名 / 文件名），与 `services/export`
的文本导出保持同一分层：路由薄、服务纯。

**为什么不在 `services/export` 里加**：那是「Markdown 正文 → md/docx/pdf」的
文本导出管道（带图片 / 表格 / 模板解析），场景与它零交集；混进去会让两条
完全不同的语义共用一个白名单，下次加格式时必然有人误以为可以互通。
"""

from __future__ import annotations

import re

from .scene import export as scene_render

FORMAT_SVG = "svg"
FORMAT_PNG = "png"
FORMAT_SCENE = "scene"

#: 规范格式名 → 别名（与文本导出一样兼容常见写法）
_ALIASES: dict[str, str] = {
    "svg": FORMAT_SVG,
    "png": FORMAT_PNG,
    "scene": FORMAT_SCENE,
    "excalidraw": FORMAT_SCENE,
    "json": FORMAT_SCENE,
}

CONTENT_TYPES: dict[str, str] = {
    FORMAT_SVG: "image/svg+xml",
    FORMAT_PNG: "image/png",
    FORMAT_SCENE: "application/json",
}

EXTENSIONS: dict[str, str] = {
    FORMAT_SVG: "svg",
    FORMAT_PNG: "png",
    # `.excalidraw` 是生态里的通用后缀（同名 JSON 结构），便于再拖回引擎
    FORMAT_SCENE: "excalidraw",
}

SUPPORTED_SCENE_FORMATS: tuple[str, ...] = (FORMAT_SVG, FORMAT_PNG, FORMAT_SCENE)


def normalize_scene_format(fmt: str | None) -> str | None:
    """请求格式名 → ``svg`` / ``png`` / ``scene``；不是场景格式返回 None."""
    return _ALIASES.get((fmt or "").strip().lower())


def export_scene(content: str, fmt: str) -> bytes:
    """按格式产出导出字节；场景正文非法时抛 ``ValueError``（由路由转 400）."""
    if fmt == FORMAT_SCENE:
        # 原样返回：内部 schema 与 `.excalidraw` 同源（type/version/elements/appState）
        return (content or "{}").encode("utf-8")
    if fmt == FORMAT_SVG:
        return scene_render.render_svg(content).encode("utf-8")
    if fmt == FORMAT_PNG:
        return scene_render.to_png(content)
    raise ValueError(f"不支持的场景导出格式: {fmt}")


def export_content_type(fmt: str) -> str:
    return CONTENT_TYPES[fmt]


def export_extension(fmt: str) -> str:
    return EXTENSIONS[fmt]


def export_filename(title: str, fmt: str) -> str:
    """``{标题}.{ext}``，剔除文件系统非法字符（与文本导出的 `_export_filename` 同口径）."""
    safe = re.sub(r'[\/:*?"<>|]', "_", title).strip()
    # 全由分隔符构成的标题（如「///」）替换后只剩下划线，用于文件名没有辨识度
    if not safe or not safe.strip("_ "):
        safe = "scene"
    return f"{safe}.{export_extension(fmt)}"


__all__: list[str] = [
    "CONTENT_TYPES",
    "EXTENSIONS",
    "FORMAT_PNG",
    "FORMAT_SCENE",
    "FORMAT_SVG",
    "SUPPORTED_SCENE_FORMATS",
    "export_content_type",
    "export_extension",
    "export_filename",
    "export_scene",
    "normalize_scene_format",
]
