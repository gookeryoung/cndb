"""ADR 0203 P1：场景服务的判定层测试（校验 / 上限 / 元素级 diff / SVG 消毒）.

覆盖 C4（服务端权威校验）、C20（元素级摘要）、C18 / D15（SVG 消毒）。
写路径与接口层由 ``test_documents_scene_api.py`` 覆盖。
"""

from __future__ import annotations

import json

import pytest

from cndb.plugins.documents.services import scene
from cndb.plugins.documents.services.scene import diff, limits, svg, validate


def _scene(*elements: dict, version: int = 1) -> str:
    return json.dumps({"type": "excalidraw", "version": version, "elements": list(elements)}, ensure_ascii=False)


# ── 校验 ──────────────────────────────────────────────────────────


class TestValidateScene:
    def test_accepts_minimal_scene(self) -> None:
        doc = scene.validate_scene(_scene({"id": "a", "type": "text", "text": "hi"}))
        assert doc.version == 1
        assert doc.elements[0]["text"] == "hi"

    def test_accepts_empty_elements(self) -> None:
        assert scene.validate_scene('{"version": 1}').elements == ()

    def test_json_invalid(self) -> None:
        with pytest.raises(scene.SceneError) as exc:
            scene.validate_scene("{not json")
        assert exc.value.scene_code == validate.ERROR_JSON_INVALID
        assert exc.value.status_code == 400
        assert exc.value.code == "scene_json_invalid"

    @pytest.mark.parametrize("payload", ["[]", '"str"', "123", "null"])
    def test_non_object_payload_invalid(self, payload: str) -> None:
        with pytest.raises(scene.SceneError) as exc:
            scene.validate_scene(payload)
        assert exc.value.scene_code == validate.ERROR_JSON_INVALID

    @pytest.mark.parametrize("version", [2, 0, None, "1"])
    def test_version_unsupported(self, version) -> None:
        payload = json.dumps({"version": version, "elements": []})
        with pytest.raises(scene.SceneError) as exc:
            scene.validate_scene(payload)
        assert exc.value.scene_code == validate.ERROR_VERSION_UNSUPPORTED

    def test_elements_not_array(self) -> None:
        with pytest.raises(scene.SceneError) as exc:
            scene.validate_scene('{"version": 1, "elements": {}}')
        assert exc.value.scene_code == validate.ERROR_ELEMENTS_INVALID

    def test_elements_with_non_object(self) -> None:
        with pytest.raises(scene.SceneError) as exc:
            scene.validate_scene('{"version": 1, "elements": [1]}')
        assert exc.value.scene_code == validate.ERROR_ELEMENTS_INVALID

    def test_too_many_elements(self) -> None:
        elements = [{"id": str(i), "type": "rect"} for i in range(limits.MAX_SCENE_ELEMENTS + 1)]
        with pytest.raises(scene.SceneError) as exc:
            scene.validate_scene(_scene(*elements))
        assert exc.value.scene_code == validate.ERROR_TOO_MANY_ELEMENTS
        assert exc.value.status_code == 400

    def test_nested_children_count_toward_limit(self) -> None:
        """分组子元素也计入上限（否则嵌套可以绕过）."""
        inner = [{"id": f"c{i}", "type": "rect"} for i in range(limits.MAX_SCENE_ELEMENTS)]
        payload = _scene({"id": "g", "type": "group", "children": inner})
        with pytest.raises(scene.SceneError) as exc:
            scene.validate_scene(payload)
        assert exc.value.scene_code == validate.ERROR_TOO_MANY_ELEMENTS

    def test_text_too_long(self) -> None:
        payload = _scene({"id": "t", "type": "text", "text": "x" * (limits.MAX_TEXT_ELEMENT_CHARS + 1)})
        with pytest.raises(scene.SceneError) as exc:
            scene.validate_scene(payload)
        assert exc.value.scene_code == validate.ERROR_TEXT_TOO_LONG

    def test_too_large_is_413(self) -> None:
        """体积超限走 413（数据太大），不是 400 —— 与上传配额同语义."""
        payload = "x" * (limits.MAX_SCENE_BYTES + 1)
        with pytest.raises(scene.SceneError) as exc:
            scene.validate_scene(payload)
        assert exc.value.scene_code == validate.ERROR_TOO_LARGE
        assert exc.value.status_code == 413

    def test_size_checked_before_parsing(self) -> None:
        """超限请求在解析大 JSON 之前就被拒绝（先量后解析）."""
        payload = "{" + "x" * (limits.MAX_SCENE_BYTES + 1)
        with pytest.raises(scene.SceneError) as exc:
            scene.validate_scene(payload)
        assert exc.value.scene_code == validate.ERROR_TOO_LARGE

    def test_error_messages_are_chinese_and_stable(self) -> None:
        for code in (
            validate.ERROR_JSON_INVALID,
            validate.ERROR_VERSION_UNSUPPORTED,
            validate.ERROR_ELEMENTS_INVALID,
            validate.ERROR_TOO_MANY_ELEMENTS,
            validate.ERROR_TEXT_TOO_LONG,
            validate.ERROR_TOO_LARGE,
        ):
            assert scene.scene_error_message(code)
        assert scene.scene_error_message("unknown_code") == "unknown_code"

    def test_ensure_scene_shortcut(self) -> None:
        scene.ensure_scene(_scene())
        with pytest.raises(scene.SceneError):
            scene.ensure_scene("bad")


# ── 元素级 diff ───────────────────────────────────────────────────


class TestSceneDiff:
    def test_no_change(self) -> None:
        payload = _scene({"id": "a", "type": "text", "text": "x"})
        d = scene.compare_scene_elements(payload, payload)
        assert d.changed is False
        assert d.summary() == "场景无变化"
        assert d.to_payload()["text_changes"] == []

    def test_added_and_removed(self) -> None:
        before = _scene({"id": "a", "type": "rect"})
        after = _scene({"id": "b", "type": "rect"})
        d = scene.compare_scene_elements(before, after)
        assert (d.added, d.removed) == (1, 1)
        assert "新增 1" in d.summary() and "删除 1" in d.summary()

    def test_text_changed_carries_snippets(self) -> None:
        before = _scene({"id": "a", "type": "text", "text": "旧文案"})
        after = _scene({"id": "a", "type": "text", "text": "新文案"})
        d = scene.compare_scene_elements(before, after)
        assert d.text_changed == 1
        assert d.text_changes[0].before == "旧文案"
        assert d.text_changes[0].after == "新文案"
        assert d.text_changes[0].element_id == "a"

    def test_long_text_preview_truncated(self) -> None:
        long_text = "x" * (diff.TEXT_PREVIEW_CHARS + 50)
        d = scene.compare_scene_elements(
            _scene({"id": "a", "type": "text", "text": "短"}),
            _scene({"id": "a", "type": "text", "text": long_text}),
        )
        assert d.text_changes[0].after.endswith("…")
        assert len(d.text_changes[0].after) == diff.TEXT_PREVIEW_CHARS + 1

    def test_move_above_threshold_counted(self) -> None:
        before = _scene({"id": "a", "type": "rect", "x": 0, "y": 0})
        after = _scene({"id": "a", "type": "rect", "x": 50, "y": 0})
        assert scene.compare_scene_elements(before, after).moved == 1

    def test_move_below_threshold_ignored(self) -> None:
        before = _scene({"id": "a", "type": "rect", "x": 0, "y": 0})
        after = _scene({"id": "a", "type": "rect", "x": 1, "y": 1})
        assert scene.compare_scene_elements(before, after).moved == 0

    def test_text_change_not_double_counted_as_move(self) -> None:
        before = _scene({"id": "a", "type": "text", "text": "旧", "x": 0, "y": 0})
        after = _scene({"id": "a", "type": "text", "text": "新", "x": 100, "y": 100})
        d = scene.compare_scene_elements(before, after)
        assert d.text_changed == 1
        assert d.moved == 0

    def test_elements_without_id_fall_back_to_fingerprint(self) -> None:
        before = _scene({"type": "rect", "x": 0})
        after = _scene({"type": "rect", "x": 0})
        assert scene.compare_scene_elements(before, after).added == 0

    def test_invalid_json_treated_as_empty(self) -> None:
        d = scene.compare_scene_elements("{bad", _scene({"id": "a", "type": "rect"}))
        assert d.added == 1
        assert scene.compare_scene_elements("{bad", "{bad").changed is False

    def test_nested_children_compared(self) -> None:
        before = _scene({"id": "g", "type": "group", "children": [{"id": "c", "type": "text", "text": "旧"}]})
        after = _scene({"id": "g", "type": "group", "children": [{"id": "c", "type": "text", "text": "新"}]})
        assert scene.compare_scene_elements(before, after).text_changed == 1


# ── SVG 消毒（D15 / C18）──────────────────────────────────────────


class TestSanitizeSvg:
    def test_keeps_drawing_primitives(self) -> None:
        out = scene.sanitize_svg(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">'
            '<rect x="1" y="2" width="3" height="4" fill="#fff"/><path d="M0 0L5 5"/></svg>'
        )
        assert "<rect" in out and "<path" in out
        assert 'xmlns="http://www.w3.org/2000/svg"' in out

    def test_strips_script(self) -> None:
        out = scene.sanitize_svg('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
        assert "script" not in out

    def test_strips_foreign_object(self) -> None:
        out = scene.sanitize_svg(
            '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><body>x</body></foreignObject></svg>'
        )
        assert "foreignObject" not in out and "<body" not in out

    def test_strips_event_handlers(self) -> None:
        out = scene.sanitize_svg('<svg xmlns="http://www.w3.org/2000/svg"><rect onload="x()" onmouseover="y()"/></svg>')
        assert "onload" not in out and "onmouseover" not in out

    def test_rejects_javascript_href(self) -> None:
        out = scene.sanitize_svg(
            '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">'
            '<a xlink:href="javascript:alert(1)"><text>t</text></a></svg>'
        )
        assert "javascript" not in out
        # 非白名单标签 <a> 整棵丢弃，但 <svg> 仍合法
        assert "<svg" in out

    def test_allows_fragment_and_safe_data_href(self) -> None:
        out = scene.sanitize_svg('<svg xmlns="http://www.w3.org/2000/svg"><use href="#shape"/></svg>')
        assert 'href="#shape"' in out

    def test_strips_unsafe_style_value(self) -> None:
        out = scene.sanitize_svg('<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(javascript:x)"/></svg>')
        assert "javascript" not in out

    @pytest.mark.parametrize(
        "payload",
        [
            '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>',
            '<!ENTITY xxe SYSTEM "file:///etc/passwd"><svg/>',
        ],
    )
    def test_rejects_doctype_and_entities(self, payload: str) -> None:
        assert scene.sanitize_svg(payload) == ""

    def test_rejects_non_svg_root(self) -> None:
        assert scene.sanitize_svg("<html><body>x</body></html>") == ""

    def test_rejects_unparsable(self) -> None:
        assert scene.sanitize_svg("not xml") == ""
        assert scene.sanitize_svg("") == ""
        assert scene.sanitize_svg(None) == ""

    def test_rejects_oversize(self) -> None:
        big = '<svg xmlns="http://www.w3.org/2000/svg">' + "x" * limits.MAX_PREVIEW_SVG_BYTES + "</svg>"
        assert scene.sanitize_svg(big) == ""

    def test_accepts_bytes_and_rejects_bad_encoding(self) -> None:
        assert "<rect" in scene.sanitize_svg(b'<svg xmlns="http://www.w3.org/2000/svg"><rect x="1"/></svg>')
        assert scene.sanitize_svg(b"\xff\xfe\x00bad") == ""

    def test_whitelists_are_explicit(self) -> None:
        # 关键「危险标签」不在白名单里（回归保护：别把 script 加进去）
        for tag in ("script", "foreignObject", "iframe", "animate", "set", "handler"):
            assert tag not in svg.ALLOWED_TAGS
        # href 走单独校验，不做普通属性
        assert "href" not in svg.ALLOWED_ATTRS


# ── 包层不变量 ────────────────────────────────────────────────────


def test_scene_package_exports_public_surface() -> None:
    for name in (
        "validate_scene",
        "ensure_scene",
        "compare_scene_elements",
        "sanitize_svg",
        "SceneError",
        "SceneDiff",
    ):
        assert name in scene.__all__
        assert hasattr(scene, name)


def test_limits_module_has_no_internal_imports() -> None:
    """H69：``limits`` 是叶子模块，不得 import 同包其它模块."""
    import ast
    from pathlib import Path

    src = Path(limits.__file__).read_text(encoding="utf-8")
    tree = ast.parse(src)
    internal: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            module = node.module or ""
            # 相对导入（``from .`` / ``from .x``）即同包依赖；``__future__`` 不算
            if node.level > 0 or module.startswith("cndb.plugins.documents.services.scene"):
                internal.append(f"from {'.' * node.level}{module} import ...")
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.startswith("cndb.plugins.documents.services.scene"):
                    internal.append(f"import {alias.name}")
    assert internal == []
