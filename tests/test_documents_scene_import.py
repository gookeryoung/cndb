"""ADR 0203 P4：`.excalidraw` / Obsidian `.canvas` 导入白板.

覆盖 D12 的口径：`.excalidraw` 直存归一化、`.canvas` 结构映射、
无法映射的字段保留在 `_canvas_original`、产物必过服务端校验、
同名不同体裁按改名处理（不互相覆盖）。
"""

from __future__ import annotations

import json

import pytest

from cndb.plugins.documents.services import scene
from cndb.plugins.documents.services.importers import reader
from cndb.plugins.documents.services.scene import importers as scene_importers

API = "/api/v1/workspaces/{wid}/documents"


def _ws(client, auth, name: str) -> int:
    r = client.post("/api/v1/workspaces", json={"name": name}, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _excalidraw(*elements: dict, version: int = 1) -> bytes:
    return json.dumps({"type": "excalidraw", "version": version, "elements": list(elements)}).encode()


def _canvas(nodes: list[dict], edges: list[dict] | None = None) -> bytes:
    return json.dumps({"nodes": nodes, "edges": edges or []}).encode()


# ── 转换器（纯函数）──────────────────────────────────────────────


class TestConvertExcalidraw:
    def test_keeps_raster_files_and_file_id(self) -> None:
        payload = json.dumps(
            {
                "type": "excalidraw",
                "version": 2,
                "elements": [
                    {"id": "img", "type": "image", "x": 0, "y": 0, "width": 100, "height": 60, "fileId": "f1"}
                ],
                "files": {
                    "f1": {"id": "f1", "mimeType": "image/png", "dataURL": "data:image/png;base64,AAAA", "created": 1},
                    "evil": {"id": "evil", "mimeType": "image/svg+xml", "dataURL": "data:image/svg+xml;base64,AAAA"},
                },
            }
        )
        normalized = json.loads(scene_importers.convert_excalidraw(payload))
        assert normalized["elements"][0]["fileId"] == "f1"
        assert normalized["files"]["f1"]["mimeType"] == "image/png"
        assert "evil" not in normalized["files"], "SVG 可携带脚本，导入必须丢弃"

    def test_normalizes_and_passes_validation(self) -> None:
        raw = _excalidraw(
            {"id": "a", "type": "rectangle", "x": 0, "y": 0, "width": 10, "height": 10},
            {"id": "b", "type": "text", "x": 20, "y": 0, "text": "卡片"},
        )
        out = scene_importers.convert_excalidraw(raw)
        doc = scene.validate_scene(out)
        assert len(doc.elements) == 2
        assert doc.version == 1

    @pytest.mark.parametrize("source_version", [1, 2, 3])
    def test_source_version_never_leaks_into_internal_schema(self, source_version: int) -> None:
        """来源文件的 `version` 不得写进内部 schema（否则导入后一保存就被拒）.

        Excalidraw 当前导出 `VERSIONS.excalidraw = 2`，而内部 schema 只认 1：
        原样透传会让导入的白板在下次保存时 400 `scene_version_unsupported`。
        """
        raw = _excalidraw({"id": "a", "type": "rectangle", "width": 10, "height": 10}, version=source_version)
        out = scene_importers.convert_excalidraw(raw)
        payload = json.loads(out)
        assert payload["version"] == scene.SCENE_VERSION
        # 产物必须能通过权威校验，且重新序列化后仍能通过（可继续编辑）
        scene.validate_scene(out)
        scene.validate_scene(json.dumps(payload))
        if source_version == scene.SCENE_VERSION:
            assert "source_version" not in payload
        else:
            assert payload["source_version"] == source_version

    def test_strips_engine_private_fields(self) -> None:
        raw = _excalidraw(
            {
                "id": "a",
                "type": "rectangle",
                "x": 0,
                "y": 0,
                "width": 10,
                "height": 10,
                "seed": 12345,
                "someFutureField": "x",
            }
        )
        out = json.loads(scene_importers.convert_excalidraw(raw))
        element = out["elements"][0]
        # 白名单内的字段保留（seed 仍在白名单），未知字段丢弃
        assert "someFutureField" not in element
        assert "seed" in element

    def test_drops_app_state_except_background(self) -> None:
        raw = json.dumps(
            {
                "type": "excalidraw",
                "version": 1,
                "elements": [],
                "appState": {"zoom": {"value": 3}, "viewBackgroundColor": "#eee"},
            }
        ).encode()
        out = json.loads(scene_importers.convert_excalidraw(raw))
        assert out["appState"] == {"viewBackgroundColor": "#eee"}

    def test_assigns_ids_to_elements_without_one(self) -> None:
        raw = _excalidraw({"type": "rectangle", "width": 5, "height": 5})
        out = json.loads(scene_importers.convert_excalidraw(raw))
        assert out["elements"][0]["id"].startswith("imported-")

    def test_skips_tombstones(self) -> None:
        raw = _excalidraw({"id": "a", "type": "delete"}, {"id": "b", "type": "rect"})
        out = json.loads(scene_importers.convert_excalidraw(raw))
        assert [e["id"] for e in out["elements"]] == ["b"]

    def test_rejects_non_json(self) -> None:
        with pytest.raises(scene_importers.SceneImportError):
            scene_importers.convert_excalidraw(b"{not json")

    def test_rejects_other_type(self) -> None:
        with pytest.raises(scene_importers.SceneImportError):
            scene_importers.convert_excalidraw(json.dumps({"type": "drawio", "elements": []}).encode())

    def test_rejects_non_utf8(self) -> None:
        with pytest.raises(scene_importers.SceneImportError):
            scene_importers.convert_excalidraw(b"\xff\xfe\x00bad")


class TestConvertObsidianCanvas:
    def test_maps_nodes_and_edges(self) -> None:
        raw = _canvas(
            [
                {"id": "n1", "type": "text", "text": "卡片一", "x": 0, "y": 0, "width": 240, "height": 100},
                {"id": "n2", "type": "file", "file": "笔记.md", "x": 300, "y": 0, "width": 200, "height": 80},
            ],
            [{"id": "e1", "fromNode": "n1", "toNode": "n2", "label": "依赖"}],
        )
        out = scene_importers.convert_obsidian_canvas(raw, title="画布")
        doc = scene.validate_scene(out)
        types = [e["type"] for e in doc.elements]
        assert types.count("rectangle") == 2
        assert types.count("text") >= 3  # 两卡片 + 一条边标签
        assert "arrow" in types

    def test_preserves_original_payload(self) -> None:
        raw = _canvas([{"id": "n1", "type": "text", "text": "x", "x": 0, "y": 0}])
        out = json.loads(scene_importers.convert_obsidian_canvas(raw, title="t"))
        assert "_canvas_original" in out
        assert out["_canvas_original"]["nodes"][0]["id"] == "n1"

    def test_negative_coordinates_are_shifted(self) -> None:
        raw = _canvas([{"id": "n1", "type": "text", "text": "x", "x": -100, "y": -50, "width": 100, "height": 50}])
        out = json.loads(scene_importers.convert_obsidian_canvas(raw))
        assert all(e["x"] >= 0 and e["y"] >= 0 for e in out["elements"])

    def test_edge_with_missing_endpoint_is_skipped(self) -> None:
        raw = _canvas(
            [{"id": "n1", "type": "text", "text": "x", "x": 0, "y": 0}],
            [{"id": "e1", "fromNode": "n1", "toNode": "missing"}],
        )
        out = json.loads(scene_importers.convert_obsidian_canvas(raw))
        assert not any(e["type"] == "arrow" for e in out["elements"])

    def test_group_node_renders_label(self) -> None:
        raw = _canvas([{"id": "g1", "type": "group", "label": "分组 A", "x": 0, "y": 0, "width": 300, "height": 200}])
        out = scene_importers.convert_obsidian_canvas(raw)
        texts = [e["text"] for e in json.loads(out)["elements"] if e["type"] == "text"]
        assert "分组 A" in texts

    def test_link_node_keeps_url_as_text(self) -> None:
        raw = _canvas([{"id": "l1", "type": "link", "url": "https://example.com", "x": 0, "y": 0}])
        out = scene_importers.convert_obsidian_canvas(raw)
        texts = [e["text"] for e in json.loads(out)["elements"] if e["type"] == "text"]
        assert any("example.com" in t for t in texts)
        # 不生成外链元素（白板不进双链 / 不外链，D6）
        assert not any(e["type"] == "link" for e in json.loads(out)["elements"])

    def test_rejects_unrecognizable_payload(self) -> None:
        with pytest.raises(scene_importers.SceneImportError):
            scene_importers.convert_obsidian_canvas(json.dumps({"foo": 1}).encode())


# ── reader 分派 ─────────────────────────────────────────────────


class TestReaderDispatch:
    def test_excalidraw_suffix_becomes_scene(self) -> None:
        doc = reader.convert_file(reader.UploadedItem(path="图.excalidraw", data=_excalidraw()))
        assert doc.content_type == "scene"
        assert doc.asset is False
        assert doc.title == "图"

    def test_canvas_suffix_becomes_scene(self) -> None:
        doc = reader.convert_file(reader.UploadedItem(path="板.canvas", data=_canvas([])))
        assert doc.content_type == "scene"

    def test_broken_scene_file_is_unsupported(self) -> None:
        from cndb.plugins.documents.services.importers.errors import UnsupportedImport

        with pytest.raises(UnsupportedImport):
            reader.convert_file(reader.UploadedItem(path="坏.excalidraw", data=b"{bad"))


# ── 接口层 ──────────────────────────────────────────────────────


class TestSceneImportApi:
    def test_import_excalidraw_creates_scene_document(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板导入-原生")
        r = client.post(
            f"/api/v1/workspaces/{wid}/documents/import/files",
            files=[
                (
                    "files",
                    (
                        "流程.excalidraw",
                        _excalidraw({"id": "a", "type": "rect", "width": 10, "height": 10}),
                        "application/json",
                    ),
                )
            ],
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["created"] == 1
        doc = body["documents"][0]
        assert doc["format"] == "scene"

        detail = client.get(f"{API.format(wid=wid)}/{doc['id']}/content", headers=auth_headers)
        assert detail.status_code == 200, detail.text
        assert detail.json()["kind"] == "scene"
        assert json.loads(detail.json()["content"])["elements"][0]["id"] == "a"

    def test_import_canvas_keeps_original(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板导入-画布")
        raw = _canvas([{"id": "n1", "type": "text", "text": "卡片", "x": 0, "y": 0}])
        r = client.post(
            f"/api/v1/workspaces/{wid}/documents/import/files",
            files=[("files", ("看板.canvas", raw, "application/json"))],
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        doc_id = r.json()["documents"][0]["id"]
        detail = client.get(f"{API.format(wid=wid)}/{doc_id}/content", headers=auth_headers)
        content = json.loads(detail.json()["content"])
        assert "_canvas_original" in content
        assert content["elements"]

    def test_import_broken_scene_is_skipped_not_500(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板导入-损坏")
        r = client.post(
            f"/api/v1/workspaces/{wid}/documents/import/files",
            files=[("files", ("坏.excalidraw", b"{not json", "application/json"))],
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["created"] == 0
        assert body["skipped"] == 1

    def test_same_name_different_kind_is_renamed_not_overwritten(self, client, auth_headers):
        """同名 Markdown 文档不被场景导入覆盖（反之亦然）→ 改名新增."""
        wid = _ws(client, auth_headers, "白板导入-同名")
        md_body = {"title": "同名", "content": "# 原文档"}
        md = client.post(API.format(wid=wid), json=md_body, headers=auth_headers)
        assert md.status_code == 201, md.text
        md_id = md.json()["id"]

        payload = _excalidraw({"id": "a", "type": "rect", "width": 5, "height": 5})
        r = client.post(
            f"/api/v1/workspaces/{wid}/documents/import/files",
            files=[("files", ("同名.excalidraw", payload, "application/json"))],
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["created"] == 1
        new_id = body["documents"][0]["id"]
        assert new_id != md_id

        original = client.get(f"{API.format(wid=wid)}/{md_id}/content", headers=auth_headers)
        assert original.json()["kind"] == "text"
        assert "原文档" in original.json()["content"]
