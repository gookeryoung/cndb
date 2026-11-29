"""ADR 0203 P0 接口层：场景（白板）体裁的写入口、文本管线隔离与导出边界.

本文件只覆盖 P0 承诺的能力（C1 / C2 / C5 / C6 / C7 / C14 / C16）：

- 创建：``content_type=scene`` 可创建；非法类型 400；文件夹忽略该字段；
- 读写：场景正文原样往返，序列化带 ``kind``；
- 文本管线隔离：不产 TOC / 摘要、不进双链与知识图谱、FTS 只索引文本卡片；
- 导出：``md`` / ``docx`` / ``pdf`` 一律 400 ``scene_not_exportable``；
- 不丢能力：Markdown 文档行为逐条不变。

场景 JSON 的 schema 校验（``validate_scene``）属 P1，本文件不覆盖。
"""

from __future__ import annotations

import json

API = "/api/v1/workspaces/{wid}/documents"


def _ws(client, auth, name: str) -> int:
    r = client.post("/api/v1/workspaces", json={"name": name}, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _scene(*elements: dict) -> str:
    return json.dumps({"type": "excalidraw", "version": 1, "elements": list(elements)}, ensure_ascii=False)


def _create(client, auth, wid: int, title: str, content: str = "", **extra) -> dict:
    body = {"title": title, "content": content, **extra}
    r = client.post(API.format(wid=wid), json=body, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()


class TestSceneCreate:
    def test_create_scene_document(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-创建")
        payload = _scene({"type": "text", "text": "第一张卡片"})
        doc = _create(client, auth_headers, wid, "我的白板", payload, content_type="scene")
        assert doc["content_type"] == "scene"
        assert doc["kind"] == "scene"
        assert doc["is_folder"] is False
        # 场景不产 TOC / 摘要（I4）
        assert doc["toc_json"] == []
        assert doc["summary"] == ""

    def test_rejects_unknown_content_type(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-非法类型")
        r = client.post(
            API.format(wid=wid),
            json={"title": "坏类型", "content": "", "content_type": "pdf"},
            headers=auth_headers,
        )
        assert r.status_code == 400, r.text
        assert "不支持的文档类型" in r.text

    def test_folder_ignores_content_type(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-文件夹")
        doc = _create(client, auth_headers, wid, "某个文件夹", content_type="scene", is_folder=True)
        assert doc["content_type"] == "folder"
        assert doc["kind"] == "folder"

    def test_markdown_default_unchanged(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-默认")
        doc = _create(client, auth_headers, wid, "普通文档", "# 标题\n\n正文段落")
        assert doc["content_type"] == "markdown"
        assert doc["kind"] == "text"
        # 文本体裁照旧解析 TOC / 摘要（C16 不丢能力）
        assert doc["toc_json"]
        assert doc["summary"] == "正文段落"


class TestSceneContentRoundtrip:
    def test_content_survives_roundtrip(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-往返")
        payload = _scene({"type": "text", "text": "卡片 A"}, {"type": "rectangle"})
        doc = _create(client, auth_headers, wid, "往返白板", payload, content_type="scene")
        detail = client.get(f"{API.format(wid=wid)}/{doc['id']}/content", headers=auth_headers)
        assert detail.status_code == 200, detail.text
        assert json.loads(detail.json()["content"])["elements"][0]["text"] == "卡片 A"

    def test_scene_does_not_bind_export_template(self, client, auth_headers):
        """场景不绑定排版模板（ADR 0203 §4 边界 3）."""
        wid = _ws(client, auth_headers, "白板-模板绑定")
        doc = _create(
            client,
            auth_headers,
            wid,
            "绑模板的白板",
            _scene(),
            content_type="scene",
            export_template_ref="builtin:research",
        )
        assert doc["export_template_ref"] is None


class TestSceneNotInTextPipeline:
    def test_scene_not_parsed_into_toc_or_summary(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-解析")
        # 正文里带 Markdown 标题也没用：场景不解析
        payload = _scene({"type": "text", "text": "## 不是标题"})
        doc = _create(client, auth_headers, wid, "含井号白板", payload, content_type="scene")
        assert doc["toc_json"] == []
        assert doc["summary"] == ""

    def test_scene_has_no_outgoing_links(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-双链")
        target = _create(client, auth_headers, wid, "目标文档", "正文")
        # 文本卡片里的 [[目标文档]] 只是字面量，不构成链接（I4）
        payload = _scene({"type": "text", "text": "见 [[目标文档]]"})
        doc = _create(client, auth_headers, wid, "引用白板", payload, content_type="scene")
        r = client.get(f"{API.format(wid=wid)}/{doc['id']}/links", headers=auth_headers)
        assert r.status_code == 200, r.text
        assert r.json()["items"] == []

        # 反向：目标文档的 backlinks 不含该白板
        back = client.get(f"{API.format(wid=wid)}/{target['id']}/backlinks", headers=auth_headers)
        assert back.status_code == 200, back.text
        assert all(item["document_id"] != doc["id"] for item in back.json()["items"])

    def test_scene_not_in_link_graph(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-图谱")
        _create(client, auth_headers, wid, "图目标", "正文")
        _create(
            client,
            auth_headers,
            wid,
            "图白板",
            _scene({"type": "text", "text": "[[图目标]]"}),
            content_type="scene",
        )
        r = client.get(f"/api/v1/workspaces/{wid}/documents/links/graph", headers=auth_headers)
        assert r.status_code == 200, r.text
        ids = {node["title"] for node in r.json()["nodes"]}
        assert "图白板" not in ids
        assert r.json()["edges"] == []

    def test_scene_full_text_search_uses_text_cards_only(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-检索")
        payload = _scene({"type": "text", "text": "唯一的白板文案"}, {"type": "rectangle"})
        _create(client, auth_headers, wid, "检索白板", payload, content_type="scene")

        hit = client.get(
            f"/api/v1/workspaces/{wid}/documents/search", params={"q": "唯一的白板文案"}, headers=auth_headers
        )
        assert hit.status_code == 200, hit.text
        assert any(item["title"] == "检索白板" for item in hit.json()["items"])

        miss = client.get(
            f"/api/v1/workspaces/{wid}/documents/search", params={"q": '"type":"rectangle"'}, headers=auth_headers
        )
        assert miss.status_code == 200, miss.text
        assert all(item["title"] != "检索白板" for item in miss.json()["items"])


class TestSceneExportBoundary:
    def test_text_formats_rejected_for_scene(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-导出")
        doc = _create(
            client, auth_headers, wid, "导出白板", _scene({"type": "text", "text": "x"}), content_type="scene"
        )
        for fmt in ("md", "docx", "pdf"):
            r = client.get(f"{API.format(wid=wid)}/{doc['id']}/export", params={"format": fmt}, headers=auth_headers)
            assert r.status_code == 400, f"{fmt}: {r.text}"
            assert "scene_not_exportable" in r.text

    def test_markdown_export_still_works(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-导出回归")
        doc = _create(client, auth_headers, wid, "正常文档", "正文")
        r = client.get(f"{API.format(wid=wid)}/{doc['id']}/export", params={"format": "md"}, headers=auth_headers)
        assert r.status_code == 200, r.text

    def test_svg_export(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-导出 svg")
        payload = _scene(
            {"id": "a", "type": "rectangle", "x": 0, "y": 0, "width": 100, "height": 60},
            {"id": "b", "type": "text", "x": 10, "y": 10, "text": "卡片文本", "fontSize": 20},
        )
        doc = _create(client, auth_headers, wid, "导出 SVG", payload, content_type="scene")
        r = client.get(f"{API.format(wid=wid)}/{doc['id']}/export", params={"format": "svg"}, headers=auth_headers)
        assert r.status_code == 200, r.text
        assert r.headers["content-type"].startswith("image/svg+xml")
        body = r.text
        assert body.startswith("<svg")
        # 几何与文本都要真的画出来，而不是「空 SVG 200」
        assert "<rect" in body
        assert "卡片文本" in body
        assert ".svg" in r.headers["content-disposition"]

    def test_png_export_has_png_magic(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-导出 png")
        payload = _scene({"id": "a", "type": "ellipse", "x": 0, "y": 0, "width": 80, "height": 40})
        doc = _create(client, auth_headers, wid, "导出 PNG", payload, content_type="scene")
        r = client.get(f"{API.format(wid=wid)}/{doc['id']}/export", params={"format": "png"}, headers=auth_headers)
        assert r.status_code == 200, r.text
        assert r.headers["content-type"] == "image/png"
        assert r.content[:8] == bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        assert ".png" in r.headers["content-disposition"]

    def test_scene_export_returns_saved_content(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-导出 json")
        payload = _scene({"id": "a", "type": "diamond", "x": 5, "y": 5, "width": 50, "height": 50})
        doc = _create(client, auth_headers, wid, "导出 JSON", payload, content_type="scene")
        r = client.get(f"{API.format(wid=wid)}/{doc['id']}/export", params={"format": "scene"}, headers=auth_headers)
        assert r.status_code == 200, r.text
        assert r.headers["content-type"].startswith("application/json")
        exported = json.loads(r.content)
        assert exported["elements"] == json.loads(payload)["elements"]
        assert exported["version"] == 1
        assert ".excalidraw" in r.headers["content-disposition"]

    def test_scene_formats_rejected_for_text_document(self, client, auth_headers):
        """反向边界：文本文档导出 png/svg 必须 400，不能产出空文件误导用户."""
        wid = _ws(client, auth_headers, "白板-导出反向")
        doc = _create(client, auth_headers, wid, "普通文档", "正文")
        for fmt in ("svg", "png", "scene"):
            r = client.get(f"{API.format(wid=wid)}/{doc['id']}/export", params={"format": fmt}, headers=auth_headers)
            assert r.status_code == 400, f"{fmt}: {r.text}"
            assert "scene_not_applicable" in r.text

    def test_unknown_format_lists_scene_options(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-导出未知格式")
        doc = _create(client, auth_headers, wid, "白板", _scene(), content_type="scene")
        r = client.get(f"{API.format(wid=wid)}/{doc['id']}/export", params={"format": "bogus"}, headers=auth_headers)
        assert r.status_code == 400
        assert "svg" in r.text and "png" in r.text and "scene" in r.text

    def test_broken_scene_history_exports_400_not_500(self, client, auth_headers, db):
        """历史版本可能是早期脏数据：导出要 400 而不是 500（不把内部异常抛给用户）."""
        wid = _ws(client, auth_headers, "白板-导出坏历史")
        doc = _create(client, auth_headers, wid, "坏历史", _scene(), content_type="scene")
        # 绕过写路径校验直接塞进版本链，模拟早期脏数据
        from cndb.plugins.documents.models import DocumentVersion

        db.add(
            DocumentVersion(
                document_id=doc["id"],
                version_number=2,
                content="{not json",
                content_size=9,
                content_hash="deadbeef",
                change_summary="脏数据",
                change_type="manual",
            )
        )
        db.commit()
        r = client.get(f"{API.format(wid=wid)}/{doc['id']}/export", params={"format": "svg"}, headers=auth_headers)
        assert r.status_code == 400, r.text
        assert "scene_invalid" in r.text


# ── P1：写路径权威校验（C4）与修改申请摘要（C20）─────────────────


class TestSceneWriteValidation:
    def test_bad_json_rejected_on_create(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-坏JSON")
        r = client.post(
            API.format(wid=wid),
            json={"title": "坏白板", "content": "{not json", "content_type": "scene"},
            headers=auth_headers,
        )
        assert r.status_code == 400, r.text
        assert "scene_json_invalid" in r.text

    def test_unsupported_version_rejected(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-版本")
        payload = json.dumps({"version": 99, "elements": []})
        r = client.post(
            API.format(wid=wid),
            json={"title": "版本白板", "content": payload, "content_type": "scene"},
            headers=auth_headers,
        )
        assert r.status_code == 400, r.text
        assert "scene_version_unsupported" in r.text

    def test_bad_json_leaves_no_trace(self, client, auth_headers):
        """校验在建行之前：坏数据不产生文档行（否则列表里会出现打不开的白板）."""
        wid = _ws(client, auth_headers, "白板-无痕迹")
        client.post(
            API.format(wid=wid),
            json={"title": "不该存在", "content": "{bad", "content_type": "scene"},
            headers=auth_headers,
        )
        listing = client.get(API.format(wid=wid), params={"limit": 200}, headers=auth_headers)
        assert listing.status_code == 200
        assert all(item["title"] != "不该存在" for item in listing.json()["items"])

    def test_bad_json_rejected_on_update(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-更新校验")
        doc = _create(
            client, auth_headers, wid, "可编辑白板", _scene({"id": "a", "type": "rect"}), content_type="scene"
        )
        r = client.put(
            f"{API.format(wid=wid)}/{doc['id']}/content",
            json={"content": "}{"},
            headers=auth_headers,
        )
        assert r.status_code == 400, r.text
        assert "scene_json_invalid" in r.text

    def test_valid_scene_update_creates_version(self, client, auth_headers):
        wid = _ws(client, auth_headers, "白板-更新")
        doc = _create(client, auth_headers, wid, "更新白板", _scene({"id": "a", "type": "rect"}), content_type="scene")
        new_payload = _scene({"id": "a", "type": "text", "text": "改过"})
        r = client.put(
            f"{API.format(wid=wid)}/{doc['id']}/content",
            json={"content": new_payload},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        assert r.json()["version_number"] == 2

    def test_unchanged_scene_does_not_create_version(self, client, auth_headers):
        """同内容重存不产生新版本（H35 的「无变化」口径，直编路径返回当前文档）."""
        wid = _ws(client, auth_headers, "白板-无变化")
        payload = _scene({"id": "a", "type": "rect"})
        doc = _create(client, auth_headers, wid, "无变化白板", payload, content_type="scene")
        r = client.put(
            f"{API.format(wid=wid)}/{doc['id']}/content",
            json={"content": payload},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        assert r.json()["version_number"] == 1
        # 显式提交路径才走 409 no_changes
        submit = client.post(
            f"{API.format(wid=wid)}/{doc['id']}/submit",
            json={"content": payload, "base_version_number": 1},
            headers=auth_headers,
        )
        assert submit.status_code == 409, submit.text
        assert "no_changes" in submit.text


class TestSceneChangeRequestSummary:
    def test_viewer_gets_element_level_summary(self, client, db):
        """C20：viewer 保存场景 → 202 + 申请载荷，diff 为元素级摘要而非逐行 diff."""
        from cndb.plugins.accounts.models import User
        from cndb.plugins.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole

        # owner 建工作区与白板
        owner = _make_user(db, "scene-owner")
        ws = Workspace(name="白板-申请摘要", created_by_id=owner.id)
        db.add(ws)
        db.flush()
        db.add(WorkspaceMember(workspace_id=ws.id, user_id=owner.id, role=WorkspaceRole.OWNER))
        db.commit()
        db.refresh(ws)
        owner_auth = _login(client, "scene-owner")

        payload = _scene({"id": "a", "type": "text", "text": "旧文案", "x": 0, "y": 0})
        doc = _create(client, owner_auth, ws.id, "申请白板", payload, content_type="scene")
        # 发布后才能被 viewer 看到（H33：草稿仅创建者与 OWNER 可见）
        published = client.patch(
            f"{API.format(wid=ws.id)}/{doc['id']}", json={"status": "published"}, headers=owner_auth
        )
        assert published.status_code == 200, published.text

        # 关闭直编并加一个 viewer（viewer 保存一律转修改申请）
        ws.allow_edit = False
        db.commit()
        _make_user(db, "scene-viewer")
        viewer = db.query(User).filter(User.username == "scene-viewer").one()
        db.add(WorkspaceMember(workspace_id=ws.id, user_id=viewer.id, role=WorkspaceRole.VIEWER))
        db.commit()
        viewer_auth = _login(client, "scene-viewer")

        new_payload = _scene(
            {"id": "a", "type": "text", "text": "新文案", "x": 0, "y": 0},
            {"id": "b", "type": "rect", "x": 10, "y": 10},
        )
        r = client.put(
            f"{API.format(wid=ws.id)}/{doc['id']}/content",
            json={"content": new_payload, "base_version_number": 1},
            headers=viewer_auth,
        )
        assert r.status_code == 202, r.text
        cr = r.json()["change_request"]
        # 逐行 diff 对场景无意义：必须是元素级摘要
        payload_diff = cr.get("diff") or {}
        assert "scene" in payload_diff, payload_diff
        summary = payload_diff["scene"]
        assert summary["text_changed"] == 1
        assert summary["added"] == 1
        assert summary["text_changes"][0]["before"] == "旧文案"
        assert summary["text_changes"][0]["after"] == "新文案"


def _login(client, username: str) -> dict[str, str]:
    r = client.post("/api/v1/accounts/auth/login", json={"login": username, "password": "passw0rd"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _make_user(db, username: str):
    from cndb.plugins.accounts.models import User

    u = User(username=username, nickname=username)
    u.set_password("passw0rd")
    db.add(u)
    db.commit()
    db.refresh(u)
    return u
