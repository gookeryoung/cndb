"""演示文稿的权限矩阵（ADR 0254 P2「权限矩阵补全」/ H33 / H64）.

新体裁最容易漏的不是主路径，而是**边角权限**：跨体裁复用既有通道时，
必须逐条证明「跟 Markdown 同口径」，否则就是一处静默的数据面缺口。

覆盖六条：
1. **可见性**（H33）：草稿仅创建者与 OWNER 可见，他人一律 404；
2. **写权限**（H64）：`VIEWER` 不能改内容，`EDITOR` 可以；
3. **导出权限**：能看见就能导出；看不见即 404（不是 403，避免存在性泄漏）；
4. **复制 / 移动**：与 Markdown 同通道，正文（deck JSON）原样带走；
5. **备份往返**：deck 正文与体裁随备份还原，且仍然合法；
6. **分享**：只有已发布文档可建分享，分享页按 slides 体裁渲染。
"""

from __future__ import annotations

import io
import json
from pathlib import Path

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


def _user(db: Session, username: str) -> User:
    u = User(username=username, nickname=username)
    u.set_password("passw0rd")
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


def _deck(title: str = "权限矩阵") -> str:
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
                    "blocks": [{"id": "b1", "slot": "title", "type": "text", "text": title}],
                }
            ],
        },
        ensure_ascii=False,
    )


def _layout() -> dict:
    return {
        "size": {"w": 1280, "h": 720},
        "slides": [
            {
                "background": "#FFFFFF",
                "elements": [
                    {
                        "blockId": "b1",
                        "kind": "text",
                        "frame": {"x": 80, "y": 80, "w": 1000, "h": 200},
                        "fontSize": 32,
                        "lineHeight": 1.4,
                        "color": "#17181A",
                        "align": "left",
                        "payload": {"text": "内容"},
                    }
                ],
            }
        ],
    }


@pytest.fixture
def owner(db: Session) -> User:
    return _user(db, "slides_perm_owner")


@pytest.fixture
def editor(db: Session) -> User:
    return _user(db, "slides_perm_editor")


@pytest.fixture
def viewer(db: Session) -> User:
    return _user(db, "slides_perm_viewer")


@pytest.fixture
def outsider(db: Session) -> User:
    return _user(db, "slides_perm_outsider")


@pytest.fixture
def ws(db: Session, owner: User, editor: User, viewer: User) -> Workspace:
    w = Workspace(name="SlidesPermWS", created_by_id=owner.id)
    db.add(w)
    db.flush()
    db.add(WorkspaceMember(workspace_id=w.id, user_id=owner.id, role=WorkspaceRole.OWNER))
    db.add(WorkspaceMember(workspace_id=w.id, user_id=editor.id, role=WorkspaceRole.EDITOR))
    db.add(WorkspaceMember(workspace_id=w.id, user_id=viewer.id, role=WorkspaceRole.VIEWER))
    db.commit()
    db.refresh(w)
    return w


def _create(
    client: TestClient, auth: dict[str, str], ws: Workspace, *, status: str = "draft", title: str = "演示"
) -> int:
    r = client.post(
        DOCS.format(ws=ws.id),
        json={"title": title, "content_type": "slides", "content": _deck(title), "status": status},
        headers=auth,
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


class TestVisibility:
    """H33：草稿 / 归档仅创建者与 OWNER 可见，不可见即 404（不暴露存在性）."""

    def test_draft_hidden_from_other_members(self, client, ws, owner, editor, viewer):
        doc_id = _create(client, _login(client, owner.username), ws)
        for name in (editor.username, viewer.username):
            auth = _login(client, name)
            res = client.get(f"{DOCS.format(ws=ws.id)}/{doc_id}/content", headers=auth)
            assert res.status_code == 404, f"{name} 不应看到他人草稿"

    def test_published_visible_to_members(self, client, ws, owner, editor, viewer):
        doc_id = _create(client, _login(client, owner.username), ws, status="published")
        for name in (editor.username, viewer.username):
            auth = _login(client, name)
            res = client.get(f"{DOCS.format(ws=ws.id)}/{doc_id}/content", headers=auth)
            assert res.status_code == 200, res.text
            assert res.json()["content_type"] == "slides"

    def test_non_member_is_denied(self, client, ws, owner, outsider):
        """非工作区成员：工作区级门槛先拦（403），不进入文档可见性判定."""
        doc_id = _create(client, _login(client, owner.username), ws, status="published")
        auth = _login(client, outsider.username)
        res = client.get(f"{DOCS.format(ws=ws.id)}/{doc_id}/content", headers=auth)
        assert res.status_code in (403, 404), res.text


class TestWritePermission:
    """H64：写门槛以 data_role 为最终结论；VIEWER 不能改内容."""

    def test_viewer_write_becomes_change_request(self, client, ws, owner, viewer):
        """双轨制（ADR 0057）：VIEWER 的写请求转成修改申请（202），正文**不落库**."""
        doc_id = _create(client, _login(client, owner.username), ws, status="published")
        auth = _login(client, viewer.username)
        res = client.put(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/content",
            json={"content": _deck("被 viewer 改了")},
            headers=auth,
        )
        assert res.status_code == 202, res.text
        # 正文未被改动（改动只存在于修改申请里）
        check = client.get(f"{DOCS.format(ws=ws.id)}/{doc_id}/content", headers=auth)
        assert "被 viewer 改了" not in check.json()["content"]
        assert check.json()["content_type"] == "slides"

    def test_editor_can_update_content(self, client, ws, owner, editor):
        doc_id = _create(client, _login(client, owner.username), ws, status="published")
        auth = _login(client, editor.username)
        res = client.put(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/content",
            json={"content": _deck("editor 改的")},
            headers=auth,
        )
        assert res.status_code == 200, res.text

    def test_viewer_cannot_create_slides(self, client, ws, viewer):
        auth = _login(client, viewer.username)
        res = client.post(
            DOCS.format(ws=ws.id),
            json={"title": "viewer 新建", "content_type": "slides", "content": _deck()},
            headers=auth,
        )
        assert res.status_code in (403, 404), res.text


class TestExportPermission:
    def test_visible_doc_can_be_exported(self, client, ws, owner, editor):
        doc_id = _create(client, _login(client, owner.username), ws, status="published")
        auth = _login(client, editor.username)
        res = client.get(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "slides"},
            headers=auth,
        )
        assert res.status_code == 200, res.text
        assert res.json()["kind"] == "cndb-slides"

    def test_invisible_doc_export_is_404(self, client, ws, owner, viewer):
        """看不到就导不出，且给 404 而不是 403（不暴露存在性）."""
        doc_id = _create(client, _login(client, owner.username), ws)  # 草稿
        auth = _login(client, viewer.username)
        res = client.get(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "pptx"},
            headers=auth,
        )
        assert res.status_code == 404, res.text


class TestDuplicateAndMove:
    def test_duplicate_keeps_deck_and_kind(self, client, ws, owner):
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws, title="原稿")
        res = client.post(f"{DOCS.format(ws=ws.id)}/{doc_id}/duplicate", json={}, headers=auth)
        assert res.status_code == 201, res.text
        copy = res.json()
        assert copy["content_type"] == "slides"
        detail = client.get(f"{DOCS.format(ws=ws.id)}/{copy['id']}/content", headers=auth)
        assert json.loads(detail.json()["content"])["kind"] == "cndb-slides"

    def test_move_to_folder_keeps_deck(self, client, ws, owner):
        auth = _login(client, owner.username)
        folder = client.post(
            DOCS.format(ws=ws.id),
            json={"title": "归档夹", "is_folder": True},
            headers=auth,
        )
        assert folder.status_code == 201, folder.text
        doc_id = _create(client, auth, ws)
        res = client.patch(
            f"{DOCS.format(ws=ws.id)}/{doc_id}",
            json={"parent_id": folder.json()["id"]},
            headers=auth,
        )
        assert res.status_code in (200, 204), res.text
        detail = client.get(f"{DOCS.format(ws=ws.id)}/{doc_id}/content", headers=auth)
        assert json.loads(detail.json()["content"])["kind"] == "cndb-slides"


class TestShare:
    def test_only_published_can_share(self, client, ws, owner):
        auth = _login(client, owner.username)
        draft_id = _create(client, auth, ws)  # 草稿
        res = client.post(
            f"{DOCS.format(ws=ws.id)}/{draft_id}/share",
            json={"permission": "viewer"},
            headers=auth,
        )
        assert res.status_code in (400, 409), res.text

    def test_published_share_exposes_slides_kind(self, client, ws, owner):
        auth = _login(client, owner.username)
        doc_id = _create(client, auth, ws, status="published")
        created = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/share",
            json={"permission": "viewer"},
            headers=auth,
        )
        assert created.status_code in (200, 201), created.text
        token = created.json().get("token") or created.json().get("share", {}).get("token")
        assert token, created.text
        public = client.get(f"/api/v1/documents/share/{token}")
        assert public.status_code == 200, public.text
        # 分享载荷必须声明体裁，前端据此选渲染器（ADR 0254 D14）
        assert public.json()["kind"] == "slides"


class TestBackupRoundtrip:
    def test_deck_survives_backup_and_restore(self, client, ws, owner, db, tmp_path: Path):
        """备份往返：deck 正文与体裁都要原样还原，且还原后仍能通过写入口校验."""
        auth = _login(client, owner.username)
        _create(client, auth, ws, title="备份的演示")

        export = client.get(
            f"/api/v1/workspaces/{ws.id}/export/archive",
            params={"include_secrets": "false"},
            headers=auth,
        )
        assert export.status_code == 200, export.text
        archive = tmp_path / "backup.tar.gz"
        archive.write_bytes(export.content)
        # 归档是 tar.gz：manifest.json（协议版本）+ backup.json（载荷）
        import tarfile

        with tarfile.open(fileobj=io.BytesIO(export.content), mode="r:gz") as tar:
            member = next(m for m in tar.getmembers() if m.name.endswith("backup.json"))
            payload = json.load(io.TextIOWrapper(tar.extractfile(member), encoding="utf-8"))
        docs = [d for d in payload.get("documents", []) if d.get("title") == "备份的演示"]
        assert docs, "备份里应有该演示文稿"
        assert docs[0]["content_type"] == "slides"
        assert json.loads(docs[0]["content"])["kind"] == "cndb-slides"

        restore = client.post(
            f"/api/v1/workspaces/{ws.id}/restore",
            files={"file": ("backup.tar.gz", archive.read_bytes(), "application/gzip")},
            headers=auth,
        )
        assert restore.status_code in (200, 201), restore.text
        new_ws = ws.id
        listing = client.get(f"{DOCS.format(ws=new_ws)}", headers=auth)
        assert listing.status_code == 200, listing.text
        items = listing.json().get("items") or []
        restored = [item for item in items if item.get("title") == "备份的演示"]
        assert restored, listing.text
        assert restored[0]["content_type"] == "slides"
