"""场景（白板）JSON 的服务端权威校验（ADR 0203 D4 / C4）.

前端也有同构实现（``frontend/src/pages/documents/scene/sceneValidate.ts``）用于
即时提示，但**权威在服务端**：前端校验可被绕过，而坏数据一旦写进版本链就不可恢复。

错误码与 ``charts/inline.py`` 的块级错误码同一风格（短标签 + 统一中文文案），
前端据 ``code`` 决定提示文案与定位：

============================  ==============================================
code                          含义
============================  ==============================================
``json_invalid``              正文不是合法 JSON 对象
``version_unsupported``       ``version`` 缺失或不在白名单
``elements_invalid``          ``elements`` 不是数组，或含非对象元素
``too_many_elements``         元素数超上限（400）
``text_too_long``             单个文本卡片正文超上限（400）
``too_large``                 单篇体积超上限（**413**，见 limits）
============================  ==============================================
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from cndb.core.errors import BadRequestError

from . import limits

#: 错误码
ERROR_JSON_INVALID = "json_invalid"
ERROR_VERSION_UNSUPPORTED = "version_unsupported"
ERROR_ELEMENTS_INVALID = "elements_invalid"
ERROR_TOO_MANY_ELEMENTS = "too_many_elements"
ERROR_TEXT_TOO_LONG = "text_too_long"
ERROR_TOO_LARGE = "too_large"

_ERROR_TEXT: dict[str, str] = {
    ERROR_JSON_INVALID: "场景正文不是合法的 JSON 对象",
    ERROR_VERSION_UNSUPPORTED: f"场景版本不受支持（仅支持 {', '.join(map(str, limits.SUPPORTED_SCENE_VERSIONS))}）",
    ERROR_ELEMENTS_INVALID: "场景 elements 必须是对象数组",
    ERROR_TOO_MANY_ELEMENTS: f"场景元素数超过上限（{limits.MAX_SCENE_ELEMENTS}）",
    ERROR_TEXT_TOO_LONG: f"单个文本卡片超过 {limits.MAX_TEXT_ELEMENT_CHARS} 字符",
    ERROR_TOO_LARGE: f"场景体积超过上限（{limits.MAX_SCENE_BYTES} 字节）",
}

#: 体积超限走 413（数据太大），其余走 400（格式错）
_STATUS_BY_ERROR: dict[str, int] = {ERROR_TOO_LARGE: 413}


def scene_error_message(code: str) -> str:
    """错误码 → 中文文案（前后端 / 测试共用同一份文案口径）."""
    return _ERROR_TEXT.get(code, code)


class SceneError(BadRequestError):
    """场景校验失败的统一异常（带 ``scene_<code>`` 错误码）."""

    def __init__(self, code: str, detail: str | None = None) -> None:
        super().__init__(
            detail or scene_error_message(code),
            code=f"scene_{code}",
            status_code=_STATUS_BY_ERROR.get(code, 400),
        )
        self.scene_code = code


@dataclass(frozen=True)
class SceneDocument:
    """校验通过后的场景视图：原始载荷 + 元素清单（已展开分组的子元素）."""

    payload: dict[str, Any]
    elements: tuple[dict[str, Any], ...]

    @property
    def version(self) -> int:
        return int(self.payload.get("version") or 0)


def iter_elements(elements: object):
    """递归产出元素（容器的 ``children`` 可能嵌套，与检索侧同一遍历口径）."""
    if not isinstance(elements, (list, tuple)):
        return
    for element in elements:
        yield element
        if isinstance(element, dict):
            yield from iter_elements(element.get("children"))


def validate_scene(content: str) -> SceneDocument:
    """校验场景 JSON；失败抛 :class:`SceneError`（400 / 413）.

    校验顺序刻意「由便宜到贵」：体积 → JSON → version → elements → 单元素，
    以便超限请求在解析大 JSON 之前就被拒绝。
    """
    raw = content or ""
    size = len(raw.encode("utf-8"))
    if size > limits.MAX_SCENE_BYTES:
        raise SceneError(ERROR_TOO_LARGE)

    try:
        payload = json.loads(raw)
    except (ValueError, TypeError) as exc:
        raise SceneError(ERROR_JSON_INVALID) from exc
    if not isinstance(payload, dict):
        raise SceneError(ERROR_JSON_INVALID)

    version = payload.get("version")
    if not isinstance(version, int) or version not in limits.SUPPORTED_SCENE_VERSIONS:
        raise SceneError(ERROR_VERSION_UNSUPPORTED)

    # 注意：不能用 ``payload.get("elements") or []``——``{}`` / ``""`` 都是 falsy，
    # 会被静默当成「空场景」通过校验。只有真正缺键（None）才补空数组。
    raw_value: Any = payload.get("elements")
    raw_elements: list[Any] = [] if raw_value is None else raw_value
    if not isinstance(raw_elements, list):
        raise SceneError(ERROR_ELEMENTS_INVALID)

    elements = list(iter_elements(raw_elements))
    for element in elements:
        if not isinstance(element, dict):
            raise SceneError(ERROR_ELEMENTS_INVALID)
    if len(elements) > limits.MAX_SCENE_ELEMENTS:
        raise SceneError(ERROR_TOO_MANY_ELEMENTS)

    for element in elements:
        if str(element.get("type") or "") != "text":
            continue
        if len(str(element.get("text") or "")) > limits.MAX_TEXT_ELEMENT_CHARS:
            raise SceneError(ERROR_TEXT_TOO_LONG)

    return SceneDocument(payload=payload, elements=tuple(elements))


def ensure_scene(content: str) -> None:
    """只需「通过校验」时的简写（写路径用；不关心解析结果）."""
    validate_scene(content)


__all__ = [
    "ERROR_ELEMENTS_INVALID",
    "ERROR_JSON_INVALID",
    "ERROR_TEXT_TOO_LONG",
    "ERROR_TOO_LARGE",
    "ERROR_TOO_MANY_ELEMENTS",
    "ERROR_VERSION_UNSUPPORTED",
    "SceneDocument",
    "SceneError",
    "ensure_scene",
    "iter_elements",
    "scene_error_message",
    "validate_scene",
]
