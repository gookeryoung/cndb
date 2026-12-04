"""ADR 0203 P3：场景（白板）模板内置库测试（代码常量 + 单一只读端点）.

覆盖 D8 的核心口径：零迁移、零备份变更、不入库、无写端点、key 集合互斥、
正文可移植（任意工作区新建都不引入依赖）、每套模板都能过服务端场景校验。
"""

from __future__ import annotations

import json

import pytest

from cndb.plugins.documents.services import scene, scene_builtins
from cndb.plugins.documents.services.content_builtins import BUILTIN_CONTENT_TEMPLATES
from cndb.plugins.documents.services.export.templates import BUILTIN_TEMPLATES
from cndb.plugins.documents.services.scene_builtins import (
    BUILTIN_SCENE_CATEGORIES,
    BUILTIN_SCENE_TEMPLATES,
    FORBIDDEN_SCENE_SNIPPETS,
    builtin_scene_library,
    builtin_scene_ref,
)

API = "/api/v1/workspaces/{wid}/documents"


def _ws(client, auth, name: str) -> int:
    r = client.post("/api/v1/workspaces", json={"name": name}, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()["id"]


class TestBuiltinSceneConstants:
    def test_categories_and_templates_have_unique_keys(self) -> None:
        keys = [c.key for c in BUILTIN_SCENE_CATEGORIES]
        assert len(keys) == len(set(keys))
        assert len(BUILTIN_SCENE_TEMPLATES) == len(set(BUILTIN_SCENE_TEMPLATES))

    def test_every_template_belongs_to_an_existing_category(self) -> None:
        category_keys = {c.key for c in BUILTIN_SCENE_CATEGORIES}
        for template in BUILTIN_SCENE_TEMPLATES.values():
            assert template.category in category_keys, template.key

    def test_ref_uses_builtin_prefix(self) -> None:
        for key, template in BUILTIN_SCENE_TEMPLATES.items():
            assert template.ref == f"builtin:{key}"
            assert builtin_scene_ref(key) == template.ref

    def test_key_sets_disjoint_from_other_builtin_libraries(self) -> None:
        """D8：三套内置库 key 集合互不相交（避免 ref 互相误解析）."""
        scene_keys = set(BUILTIN_SCENE_TEMPLATES)
        assert not (scene_keys & set(BUILTIN_CONTENT_TEMPLATES))
        assert not (scene_keys & set(BUILTIN_TEMPLATES))

    def test_metadata_is_complete(self) -> None:
        for key, template in BUILTIN_SCENE_TEMPLATES.items():
            assert template.name, key
            assert template.description, key
            assert template.icon, key
            assert template.scene_json.strip(), key


class TestBuiltinSceneContent:
    @pytest.mark.parametrize("key", sorted(BUILTIN_SCENE_TEMPLATES))
    def test_every_template_passes_server_validation(self, key: str) -> None:
        """内置模板必须能过写路径的权威校验，否则「从模板新建」直接 400."""
        template = BUILTIN_SCENE_TEMPLATES[key]
        doc = scene.validate_scene(template.scene_json)
        assert doc.version == 1
        assert len(doc.elements) > 0

    @pytest.mark.parametrize("key", sorted(BUILTIN_SCENE_TEMPLATES))
    def test_template_has_no_dynamic_references(self, key: str) -> None:
        """I2：不含双链 / 表引用 / 工作区路径（任意工作区新建都不引入依赖）."""
        template = BUILTIN_SCENE_TEMPLATES[key]
        for snippet in FORBIDDEN_SCENE_SNIPPETS:
            assert snippet not in template.scene_json, (key, snippet)

    @pytest.mark.parametrize("key", sorted(BUILTIN_SCENE_TEMPLATES))
    def test_template_has_no_external_links(self, key: str) -> None:
        """I2：不含 link 元素的外链（否则白板引用外部地址，非自包含）."""
        payload = json.loads(BUILTIN_SCENE_TEMPLATES[key].scene_json)
        for element in payload["elements"]:
            assert element.get("type") != "link", key
            assert "http" not in json.dumps(element, ensure_ascii=False).lower(), key

    @pytest.mark.parametrize("key", sorted(BUILTIN_SCENE_TEMPLATES))
    def test_template_elements_have_stable_ids(self, key: str) -> None:
        """元素 id 必须齐全：元素级 diff 按 id 判定增删（C20）."""
        payload = json.loads(BUILTIN_SCENE_TEMPLATES[key].scene_json)
        ids = [element.get("id") for element in payload["elements"]]
        assert all(ids), key
        assert len(ids) == len(set(ids)), key

    def test_library_only_keeps_whiteboard_templates(self) -> None:
        """ADR 0215 C4：流程图 / 泳道改用正式 BPMN 模板，白板库只留自由绘制类."""
        assert set(BUILTIN_SCENE_TEMPLATES) == {"architecture", "timeline"}
        payload = json.loads(BUILTIN_SCENE_TEMPLATES["architecture"].scene_json)
        types = {element["type"] for element in payload["elements"]}
        assert {"rectangle", "arrow", "text"} <= types


class TestBuiltinSceneLibraryPayload:
    def test_library_is_grouped_and_ordered(self) -> None:
        library = builtin_scene_library()
        assert [c["key"] for c in library["categories"]] == ["diagram"]
        templates = library["categories"][0]["templates"]
        assert [t["key"] for t in templates] == ["architecture", "timeline"]
        # sort_order 单调不减
        orders = [t["sort_order"] for t in templates]
        assert orders == sorted(orders)

    def test_template_payload_shape(self) -> None:
        library = builtin_scene_library()
        template = library["categories"][0]["templates"][0]
        assert set(template) == {"ref", "key", "name", "description", "icon", "sort_order", "scene_json"}
        assert template["ref"] == f"builtin:{template['key']}"
        # 正文内嵌，前端一次请求即可渲染选择器（避免 N+1）
        assert json.loads(template["scene_json"])["version"] == 1


class TestBuiltinSceneEndpoint:
    def test_member_can_read_builtin_library(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板模板-内置库")
        r = client.get(f"/api/v1/workspaces/{wid}/document-scene-templates/builtin", headers=auth_headers)
        assert r.status_code == 200, r.text
        library = r.json()
        assert library["categories"][0]["key"] == "diagram"
        assert len(library["categories"][0]["templates"]) == 2

    def test_builtin_route_not_shadowed_by_doc_id(self, client, auth_headers):
        """``builtin`` 不得被动态段吃掉（ADR 0185 踩过的 422 坑）."""
        wid = _ws(client, auth_headers, "白板模板-路由")
        r = client.get(f"/api/v1/workspaces/{wid}/document-scene-templates/builtin", headers=auth_headers)
        assert r.status_code == 200, r.text

    def test_non_member_is_rejected(self, client, auth_headers, db):
        wid = _ws(client, auth_headers, "白板模板-非成员")
        from cndb.plugins.accounts.models import User

        user = User(username="scene-outsider", nickname="outsider")
        user.set_password("passw0rd")
        db.add(user)
        db.commit()
        login = client.post("/api/v1/accounts/auth/login", json={"login": "scene-outsider", "password": "passw0rd"})
        outsider = {"Authorization": f"Bearer {login.json()['access_token']}"}
        r = client.get(f"/api/v1/workspaces/{wid}/document-scene-templates/builtin", headers=outsider)
        assert r.status_code in (403, 404), r.text

    def test_builtin_key_works_with_create(self, client, auth_headers):
        """内置模板的正文可以直接用于创建白板（「从模板新建」的服务端前提）."""
        wid = _ws(client, auth_headers, "白板模板-新建")
        template = BUILTIN_SCENE_TEMPLATES["architecture"]
        r = client.post(
            API.format(wid=wid),
            json={"title": "从架构图模板新建", "content": template.scene_json, "content_type": "scene"},
            headers=auth_headers,
        )
        assert r.status_code == 201, r.text
        assert r.json()["content_type"] == "scene"
        assert r.json()["kind"] == "scene"

    def test_no_write_endpoints(self, client, auth_headers):
        """本期**不提供**自定义模板写端点（D8）."""
        wid = _ws(client, auth_headers, "白板模板-无写")
        base = f"/api/v1/workspaces/{wid}/document-scene-templates"
        assert client.post(base, json={"name": "x"}, headers=auth_headers).status_code in (404, 405)
        assert client.delete(f"{base}/1", headers=auth_headers).status_code in (404, 405)


def test_no_migration_added_by_p3() -> None:
    """P3 零迁移：模板是代码常量，不落表（D8）."""
    from cndb.plugins.documents import models
    from cndb.plugins.documents.models import ContentTemplate, Document

    # 只有既有两张模板表 + 文档族，没有新增 scene 模板表
    table_names = {t.name for t in models.Base.metadata.tables.values()}
    assert "documents_scenetemplate" not in table_names
    assert ContentTemplate.__tablename__ == "documents_contenttemplate"
    assert Document.__tablename__ == "documents_document"


def test_scene_builtins_importable_via_services() -> None:
    from cndb.plugins.documents import services

    assert services.scene_builtins is scene_builtins
    assert services.scene_templates.list_builtin_scene_templates()
