"""演示文稿体裁的接口链路（ADR 0254 C1 / C6 / D8 / D11）.

覆盖：体裁白名单接受 ``slides``、写入口校验 deck、五种导出格式的分派、
``pptx`` / ``pdf`` 必须携带 LayoutTree（POST）、``png`` 显式 400、
以及 slides 的检索口径（进 FTS、不进双链）。
"""

from __future__ import annotations

import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from cndb.plugins.accounts.models import User
from cndb.plugins.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole

DOCS = "/api/v1/workspaces/{ws}/documents"


def _login(client: TestClient, username: str) -> dict[str, str]:
    r = client.post("/api/v1/accounts/auth/login", json={"login": username, "password": "passw0rd"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def owner(db: Session) -> User:
    u = User(username="slides_owner", nickname="slides_owner")
    u.set_password("passw0rd")
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


@pytest.fixture
def ws(db: Session, owner: User) -> Workspace:
    w = Workspace(name="SlidesWS", created_by_id=owner.id)
    db.add(w)
    db.flush()
    db.add(WorkspaceMember(workspace_id=w.id, user_id=owner.id, role=WorkspaceRole.OWNER))
    db.commit()
    db.refresh(w)
    return w


def deck_json() -> str:
    return json.dumps(
        {
            "kind": "cndb-slides",
            "version": 1,
            "size": {"w": 1280, "h": 720},
            "theme": "graphite",
            "slides": [
                {
                    "id": "s1",
                    "master": "cover",
                    "layout": "title",
                    "notes": "季度复盘开场",
                    "blocks": [
                        {"id": "b1", "slot": "title", "type": "text", "text": "季度经营复盘"},
                    ],
                }
            ],
        },
        ensure_ascii=False,
    )


def layout_tree() -> dict:
    return {
        "size": {"w": 1280, "h": 720},
        "theme": {"colors": {"brand": "#2F6FEB"}},
        "slides": [
            {
                "background": "#FFFFFF",
                "elements": [
                    {
                        "blockId": "b1",
                        "kind": "text",
                        "frame": {"x": 160, "y": 260, "w": 960, "h": 140},
                        "fontSize": 54,
                        "lineHeight": 1.2,
                        "color": "#17181A",
                        "align": "center",
                        "payload": {"text": "季度经营复盘"},
                    }
                ],
            }
        ],
    }


def _create(client: TestClient, auth: dict[str, str], ws: Workspace, content: str | None = None) -> int:
    body = {
        "title": "季度复盘",
        "content_type": "slides",
        "content": content if content is not None else deck_json(),
    }
    r = client.post(DOCS.format(ws=ws.id), json=body, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()["id"]


class TestSlidesKind:
    def test_create_slides_document(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws)
        r = client.get(f"{DOCS.format(ws=ws.id)}/{doc_id}/content", headers=auth)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["content_type"] == "slides"
        assert body["kind"] == "slides"

    def test_invalid_deck_rejected_on_create(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        r = client.post(
            DOCS.format(ws=ws.id),
            json={"title": "坏 deck", "content_type": "slides", "content": "{}"},
            headers=auth,
        )
        assert r.status_code == 400, r.text

    def test_geometry_keys_rejected_on_update(self, client, ws, owner, db):
        """C2：block 里带坐标 → 400（版式只能由求解器决定）."""
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws)
        bad = json.loads(deck_json())
        bad["slides"][0]["blocks"][0]["x"] = 100
        r = client.put(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/content",
            json={"content": json.dumps(bad, ensure_ascii=False)},
            headers=auth,
        )
        assert r.status_code == 400, r.text


class TestSlidesExport:
    def test_export_source_json(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws)
        r = client.get(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "slides"},
            headers=auth,
        )
        assert r.status_code == 200, r.text
        assert "json" in r.headers["content-type"]
        assert r.json()["kind"] == "cndb-slides"

    def test_export_markdown_degrades(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws)
        r = client.get(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "md"},
            headers=auth,
        )
        assert r.status_code == 200, r.text
        text = r.content.decode("utf-8")
        assert "季度经营复盘" in text
        assert "季度复盘开场" in text  # 讲稿保留

    def test_pptx_needs_layout_via_post(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws)
        # GET 走 pptx：缺 LayoutTree → 400
        r = client.get(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "pptx"},
            headers=auth,
        )
        assert r.status_code == 400, r.text
        assert "layout_missing" in r.text

        # POST 携带 LayoutTree → 200 + 可打开包
        r = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "pptx"},
            json={"layout": layout_tree()},
            headers=auth,
        )
        assert r.status_code == 200, r.text
        archive = zipfile.ZipFile(io.BytesIO(r.content))
        assert "ppt/presentation.xml" in archive.namelist()

    def test_pdf_via_post(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws)
        r = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "pdf"},
            json={"layout": layout_tree()},
            headers=auth,
        )
        assert r.status_code == 200, r.text
        assert r.content.startswith(b"%PDF")

    def test_png_renders_headless(self, client, ws, owner, db):
        """ADR 0254 P3：PNG 走服务端**无头**出图（不依赖浏览器），返回 zip 且每页是 PNG."""
        import io as _io
        import zipfile

        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws)
        r = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "png"},
            json={"layout": layout_tree()},
            headers=auth,
        )
        assert r.status_code == 200, r.text
        assert "zip" in r.headers["content-type"]
        with zipfile.ZipFile(_io.BytesIO(r.content)) as archive:
            names = archive.namelist()
            payload = archive.read(names[0])
        assert names == ["slides-01.png"]
        assert payload.startswith(b"\x89PNG\r\n\x1a\n")

    def test_png_without_layout_is_rejected(self, client, ws, owner, db):
        """没有版式数据就没有几何，服务端不猜（与 pptx / pdf 同口径）."""
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws)
        r = client.get(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "png"},
            headers=auth,
        )
        assert r.status_code == 400, r.text

    def test_layout_mismatch_rejected(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws)
        bad = layout_tree()
        bad["slides"].append({"elements": []})  # 页数 2 vs deck 1
        r = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "pptx"},
            json={"layout": bad},
            headers=auth,
        )
        assert r.status_code == 400, r.text
        assert "layout_mismatch" in r.text

    def test_slides_format_not_applicable_to_markdown_doc(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        r = client.post(
            DOCS.format(ws=ws.id),
            json={"title": "普通文档", "content_type": "markdown", "content": "# 标题"},
            headers=auth,
        )
        assert r.status_code == 201, r.text
        doc_id = r.json()["id"]
        res = client.get(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "slides"},
            headers=auth,
        )
        assert res.status_code == 400, res.text
        assert "slides_not_applicable" in res.text


class TestSlidesSearchScope:
    def test_notes_and_text_are_indexed(self, client, ws, owner, db):
        """D11：slides 进全文检索（讲稿 + 页文本）."""
        auth = _login(client, owner.username)
        _create(client, auth, ws)
        r = client.get(
            f"/api/v1/workspaces/{ws.id}/search",
            params={"q": "季度复盘开场"},
            headers=auth,
        )
        assert r.status_code == 200, r.text
        hits = r.json().get("documents") or r.json().get("results") or []
        assert hits, f"讲稿应可被检索命中：{r.text}"

    def test_wikilink_does_not_create_edge(self, client, ws, owner, db):
        """D11：slides 不进双链 —— 正文里的 `[[…]]` 不造边."""
        auth = _login(client, owner.username)
        payload = json.loads(deck_json())
        payload["slides"][0]["blocks"][0]["text"] = "见 [[另一篇文档]]"
        doc_id = _create(client, auth, ws, json.dumps(payload, ensure_ascii=False))
        r = client.get(
            f"{DOCS.format(ws=ws.id)}/links/graph",
            headers=auth,
        )
        assert r.status_code == 200, r.text
        payload = r.json()
        nodes = payload.get("nodes") or []
        edges = payload.get("edges") or []
        ids = {str(node.get("id")) for node in nodes}
        # 该 slides 文档不应出现任何指向 / 来自它的边
        doc_node = f"doc:{doc_id}"
        assert not [edge for edge in edges if doc_node in (str(edge.get("source")), str(edge.get("target")))], (
            f"slides 不应产生双链边（nodes={ids}）"
        )


class TestFtsIndexText:
    def test_slides_index_text_extracts_readable_fields(self) -> None:
        from cndb.plugins.documents.services.content.fts import slides_index_text

        text = slides_index_text(deck_json())
        assert "季度经营复盘" in text
        assert "季度复盘开场" in text
        # 结构键不进索引
        assert "cndb-slides" not in text
        assert "graphite" not in text

    def test_broken_deck_indexes_empty(self) -> None:
        from cndb.plugins.documents.services.content.fts import slides_index_text

        assert slides_index_text("not json") == ""
        assert slides_index_text("{}") == ""


class TestStructuredDiffPayload:
    """ADR 0254 P2：diff 端点只对 slides 体裁附带两端原文（结构化比对用）."""

    def test_version_diff_includes_contents_for_slides(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws)
        updated = json.loads(deck_json())
        updated["slides"][0]["blocks"][0]["text"] = "改过的标题"
        r = client.put(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/content",
            json={"content": json.dumps(updated, ensure_ascii=False)},
            headers=auth,
        )
        assert r.status_code == 200, r.text
        res = client.get(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/diff",
            params={"base": 1, "head": 2},
            headers=auth,
        )
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["base_content"] and body["head_content"]
        assert "改过的标题" in body["head_content"]
        assert "改过的标题" not in body["base_content"]

    def test_version_diff_omits_contents_for_markdown(self, client, ws, owner, db):
        """文本体裁不加载荷（纯增量、向后兼容）."""
        auth = _login(client, owner.username)
        created = client.post(
            DOCS.format(ws=ws.id),
            json={"title": "普通文档", "content_type": "markdown", "content": "# A"},
            headers=auth,
        )
        doc_id = created.json()["id"]
        client.put(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/content",
            json={"content": "# B"},
            headers=auth,
        )
        res = client.get(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/diff",
            params={"base": 1, "head": 2},
            headers=auth,
        )
        assert res.status_code == 200, res.text
        body = res.json()
        assert body.get("base_content") is None
        assert body.get("head_content") is None

    def test_draft_diff_includes_contents_for_slides(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws)
        # 保存草稿（不落版本）
        draft = json.loads(deck_json())
        draft["slides"][0]["blocks"][0]["text"] = "草稿标题"
        saved = client.put(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/draft",
            json={"content": json.dumps(draft, ensure_ascii=False), "base_version_number": 1},
            headers=auth,
        )
        assert saved.status_code in (200, 201), saved.text
        res = client.get(f"{DOCS.format(ws=ws.id)}/{doc_id}/draft/diff", headers=auth)
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["head_content"] and "草稿标题" in body["head_content"]
        assert "草稿标题" not in body["base_content"]
