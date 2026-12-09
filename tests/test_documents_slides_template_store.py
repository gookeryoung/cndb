"""工作区自定义演示文稿模板（ADR 0254 C12 / P2）.

覆盖：CRUD、名称唯一、正文必须是合法 deck（坏数据不落表）、
创建副本命名、只读/写权限、以及**备份往返**（新键不升版本号，旧包按空导入）。
"""

from __future__ import annotations

import io
import json
import tarfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from cndb.plugins.accounts.models import User
from cndb.plugins.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole

PATH = "/api/v1/workspaces/{ws}/document-slides-templates"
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


def _deck(title: str = "模板标题") -> str:
    return json.dumps(
        {
            "kind": "cndb-slides",
            "version": 1,
            "size": {"w": 1280, "h": 720},
            "theme": "ocean",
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


@pytest.fixture
def owner(db: Session) -> User:
    return _user(db, "slides_tpl_owner2")


@pytest.fixture
def viewer(db: Session) -> User:
    return _user(db, "slides_tpl_viewer2")


@pytest.fixture
def ws(db: Session, owner: User, viewer: User) -> Workspace:
    w = Workspace(name="SlidesTplStoreWS", created_by_id=owner.id)
    db.add(w)
    db.flush()
    db.add(WorkspaceMember(workspace_id=w.id, user_id=owner.id, role=WorkspaceRole.OWNER))
    db.add(WorkspaceMember(workspace_id=w.id, user_id=viewer.id, role=WorkspaceRole.VIEWER))
    db.commit()
    db.refresh(w)
    return w


class TestCrud:
    def test_create_and_list(self, client, ws, owner):
        auth = _login(client, owner.username)
        created = client.post(
            PATH.format(ws=ws.id),
            json={"name": "我的封面", "deck_json": _deck(), "description": "自用"},
            headers=auth,
        )
        assert created.status_code == 201, created.text
        body = created.json()
        assert body["name"] == "我的封面"
        assert json.loads(body["deck_json"])["kind"] == "cndb-slides"

        listing = client.get(PATH.format(ws=ws.id), headers=auth)
        assert listing.status_code == 200, listing.text
        assert listing.json()["total"] == 1

    def test_rejects_invalid_deck(self, client, ws, owner):
        """正文必须是能新建出文档的 deck（坏数据不落表）."""
        auth = _login(client, owner.username)
        bad = client.post(
            PATH.format(ws=ws.id),
            json={"name": "坏的", "deck_json": '{"kind":"cndb-slides"}'},
            headers=auth,
        )
        assert bad.status_code == 400, bad.text

    def test_rejects_empty_deck(self, client, ws, owner):
        auth = _login(client, owner.username)
        res = client.post(PATH.format(ws=ws.id), json={"name": "空的", "deck_json": ""}, headers=auth)
        assert res.status_code == 400, res.text

    def test_rejects_geometry_in_blocks(self, client, ws, owner):
        """C2 的禁项在模板这一层同样生效."""
        auth = _login(client, owner.username)
        deck = json.loads(_deck())
        deck["slides"][0]["blocks"][0]["x"] = 10
        res = client.post(
            PATH.format(ws=ws.id),
            json={"name": "带坐标", "deck_json": json.dumps(deck, ensure_ascii=False)},
            headers=auth,
        )
        assert res.status_code == 400, res.text

    def test_name_unique(self, client, ws, owner):
        auth = _login(client, owner.username)
        first = client.post(PATH.format(ws=ws.id), json={"name": "重名", "deck_json": _deck()}, headers=auth)
        assert first.status_code == 201, first.text
        second = client.post(PATH.format(ws=ws.id), json={"name": "重名", "deck_json": _deck()}, headers=auth)
        assert second.status_code == 400, second.text

    def test_update_and_delete(self, client, ws, owner):
        auth = _login(client, owner.username)
        created = client.post(PATH.format(ws=ws.id), json={"name": "旧名", "deck_json": _deck()}, headers=auth).json()
        tid = created["id"]

        patched = client.patch(
            f"{PATH.format(ws=ws.id)}/{tid}",
            json={"name": "新名", "deck_json": _deck("新标题")},
            headers=auth,
        )
        assert patched.status_code == 200, patched.text
        assert patched.json()["name"] == "新名"
        assert "新标题" in patched.json()["deck_json"]

        removed = client.delete(f"{PATH.format(ws=ws.id)}/{tid}", headers=auth)
        assert removed.status_code == 204, removed.text
        assert client.get(PATH.format(ws=ws.id), headers=auth).json()["total"] == 0

    def test_duplicate_appends_suffix(self, client, ws, owner):
        auth = _login(client, owner.username)
        created = client.post(PATH.format(ws=ws.id), json={"name": "封面", "deck_json": _deck()}, headers=auth).json()
        dup = client.post(f"{PATH.format(ws=ws.id)}/{created['id']}/duplicate", headers=auth)
        assert dup.status_code == 201, dup.text
        assert dup.json()["name"] == "封面 副本"
        # 再复制一次：名称递增而不是撞唯一键
        dup2 = client.post(f"{PATH.format(ws=ws.id)}/{created['id']}/duplicate", headers=auth)
        assert dup2.status_code == 201, dup2.text
        assert dup2.json()["name"] == "封面 副本 2"

    def test_cross_workspace_404(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        created = client.post(PATH.format(ws=ws.id), json={"name": "跨区", "deck_json": _deck()}, headers=auth).json()
        other = Workspace(name="OtherWS", created_by_id=owner.id)
        db.add(other)
        db.flush()
        db.add(WorkspaceMember(workspace_id=other.id, user_id=owner.id, role=WorkspaceRole.OWNER))
        db.commit()
        res = client.get(f"{PATH.format(ws=other.id)}/{created['id']}", headers=auth)
        assert res.status_code == 404, res.text


class TestPermissions:
    def test_viewer_can_read_but_not_write(self, client, ws, owner, viewer):
        owner_auth = _login(client, owner.username)
        client.post(PATH.format(ws=ws.id), json={"name": "共享模板", "deck_json": _deck()}, headers=owner_auth)
        viewer_auth = _login(client, viewer.username)
        assert client.get(PATH.format(ws=ws.id), headers=viewer_auth).status_code == 200
        denied = client.post(
            PATH.format(ws=ws.id),
            json={"name": "viewer 新建", "deck_json": _deck()},
            headers=viewer_auth,
        )
        assert denied.status_code in (403, 404), denied.text


class TestBackupRoundtrip:
    def test_templates_survive_backup_and_restore(self, client, ws, owner, tmp_path: Path):
        """备份往返：自定义模板随工作区一起还原（新键不升版本号）."""
        auth = _login(client, owner.username)
        created = client.post(
            PATH.format(ws=ws.id),
            json={"name": "备份模板", "deck_json": _deck("备份的标题")},
            headers=auth,
        )
        assert created.status_code == 201, created.text

        export = client.get(
            f"/api/v1/workspaces/{ws.id}/export/archive",
            params={"include_secrets": "false"},
            headers=auth,
        )
        assert export.status_code == 200, export.text
        with tarfile.open(fileobj=io.BytesIO(export.content), mode="r:gz") as tar:
            member = next(m for m in tar.getmembers() if m.name.endswith("backup.json"))
            payload = json.load(io.TextIOWrapper(tar.extractfile(member), encoding="utf-8"))
        items = payload.get("slides_templates") or []
        assert [t["name"] for t in items] == ["备份模板"]
        assert "备份的标题" in items[0]["deck_json"]

        archive = tmp_path / "slides-tpl.tar.gz"
        archive.write_bytes(export.content)
        restore = client.post(
            f"/api/v1/workspaces/{ws.id}/restore",
            files={"file": ("backup.tar.gz", archive.read_bytes(), "application/gzip")},
            headers=auth,
        )
        assert restore.status_code in (200, 201), restore.text
        assert restore.json().get("imported_slides_templates") == 1
        listing = client.get(PATH.format(ws=ws.id), headers=auth)
        assert [t["name"] for t in listing.json()["items"]] == ["备份模板"]

    def test_old_backup_without_key_imports_empty(self, client, ws, owner):
        """旧包缺 slides_templates 键 → 按空导入（不报错、不阻断）."""
        auth = _login(client, owner.username)
        # 先造一份含模板的备份，再从 payload 里删掉键模拟旧包
        client.post(PATH.format(ws=ws.id), json={"name": "旧包模板", "deck_json": _deck()}, headers=auth)
        export = client.get(
            f"/api/v1/workspaces/{ws.id}/export/archive",
            params={"include_secrets": "false"},
            headers=auth,
        )
        with tarfile.open(fileobj=io.BytesIO(export.content), mode="r:gz") as src:
            members = {m.name: src.extractfile(m).read() for m in src.getmembers() if m.isfile()}
        backup_name = next(name for name in members if name.endswith("backup.json"))
        payload = json.loads(members[backup_name])
        payload.pop("slides_templates", None)
        members[backup_name] = json.dumps(payload, ensure_ascii=False).encode("utf-8")

        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as out:
            for name, data in members.items():
                info = tarfile.TarInfo(name=name)
                info.size = len(data)
                out.addfile(info, io.BytesIO(data))

        restore = client.post(
            f"/api/v1/workspaces/{ws.id}/restore",
            files={"file": ("backup.tar.gz", buf.getvalue(), "application/gzip")},
            headers=auth,
        )
        assert restore.status_code in (200, 201), restore.text
        assert restore.json().get("imported_slides_templates") == 0
