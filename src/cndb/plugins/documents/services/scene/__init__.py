"""场景（白板）服务包（ADR 0203 P1）：校验 / 上限 / 元素级 diff / SVG 消毒.

模块分工与依赖方向（单向无环，H69）：

- :mod:`.limits` —— 纯常量，不 import 同包任何模块；
- :mod:`.validate` —— 只依赖 ``limits`` 与 ``cndb.core.errors``；
- :mod:`.diff` —— 只依赖 ``validate.iter_elements``（同包向下）；
- :mod:`.svg` —— 只依赖 ``limits``（**不**依赖 ``validate``：消毒与 schema 无关）；
- :mod:`.export` —— 依赖 ``validate.iter_elements`` 与 ``limits``（导出三态 svg / png / scene）。

本包不写库、不读库：纯函数 + 常量，便于单测与前端同构实现对齐。
"""

from __future__ import annotations

from .diff import SceneDiff, SceneElementChange, compare_scene_elements
from .export import render_svg as render_scene_svg
from .export import to_png as render_scene_png
from .limits import (
    MAX_PREVIEW_SVG_BYTES,
    MAX_SCENE_BYTES,
    MAX_SCENE_ELEMENTS,
    MAX_TEXT_ELEMENT_CHARS,
    SCENE_VERSION,
    SUPPORTED_SCENE_VERSIONS,
)
from .svg import sanitize_svg
from .validate import (
    ERROR_ELEMENTS_INVALID,
    ERROR_JSON_INVALID,
    ERROR_TEXT_TOO_LONG,
    ERROR_TOO_LARGE,
    ERROR_TOO_MANY_ELEMENTS,
    ERROR_VERSION_UNSUPPORTED,
    SceneDocument,
    SceneError,
    ensure_scene,
    iter_elements,
    scene_error_message,
    validate_scene,
)

__all__ = [
    "ERROR_ELEMENTS_INVALID",
    "ERROR_JSON_INVALID",
    "ERROR_TEXT_TOO_LONG",
    "ERROR_TOO_LARGE",
    "ERROR_TOO_MANY_ELEMENTS",
    "ERROR_VERSION_UNSUPPORTED",
    "MAX_PREVIEW_SVG_BYTES",
    "MAX_SCENE_BYTES",
    "MAX_SCENE_ELEMENTS",
    "MAX_TEXT_ELEMENT_CHARS",
    "SCENE_VERSION",
    "SUPPORTED_SCENE_VERSIONS",
    "SceneDiff",
    "SceneDocument",
    "SceneElementChange",
    "SceneError",
    "compare_scene_elements",
    "ensure_scene",
    "iter_elements",
    "render_scene_png",
    "render_scene_svg",
    "sanitize_svg",
    "scene_error_message",
    "validate_scene",
]
