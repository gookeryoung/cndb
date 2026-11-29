"""工作区附件管理（需求 0174 / 0200）测试.

覆盖：列表分页/搜索与归属文档、体检引用计数与孤儿判定、回收 dry-run/实际删除、
被引用文件不误删、viewer 403；以及 0200 的内容去重与冗余副本判定。
"""

from __future__ import annotations

import os
import time
from pathlib import Path

from fastapi.testclient import TestClient

BASE = "/api/v1/workspaces/{wid}/documents"
ATT = BASE + "/attachments"


def _ws(client: TestClient, auth: dict[str, str], name: str) -> int:
    r = client.post("/api/v1/workspaces", json={"name": name}, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _write_upload(wid: int, key: str, payload: bytes = b"0123456789") -> Path:
    from cndb.core.config import settings

    directory = Path(settings.UPLOAD_DIR) / str(wid)
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / key
    path.write_bytes(payload)
    old = time.time() - 2 * 24 * 3600
    os.utime(path, (old, old))
    return path


class TestAttachments:
    def test_list_search_and_owner_title(self, client, auth_headers, db):
        from cndb.plugins.accounts.models import User
        from cndb.plugins.documents.services import content as content_service
        from cndb.plugins.files.services import record_owner

        wid = _ws(client, auth_headers, "附件-列表")
        _write_upload(wid, "aaa.png")
        _write_upload(wid, "bbb.pdf", b"x" * 20)
        owner = db.query(User).filter(User.username == "testuser").first()
        assert owner is not None
        doc = content_service.create_document(db, wid, owner, title="图片文档", content="![x](file:aaa.png)")
        record_owner(db, file_key="aaa.png", workspace_id=wid, document_id=doc.id, uploaded_by_id=owner.id)

        r = client.get(ATT.format(wid=wid), headers=auth_headers)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["total"] == 2
        first = next(item for item in body["items"] if item["file_key"] == "aaa.png")
        assert first["document_title"] == "图片文档"
        assert first["has_owner"] is True

        r = client.get(ATT.format(wid=wid), params={"q": "bbb"}, headers=auth_headers)
        assert [item["file_key"] for item in r.json()["items"]] == ["bbb.pdf"]

    def test_scan_and_purge(self, client, auth_headers, db):
        from cndb.core.config import settings
        from cndb.plugins.accounts.models import User
        from cndb.plugins.documents.services import content as content_service

        wid = _ws(client, auth_headers, "附件-回收")
        _write_upload(wid, "used.png")
        orphan = _write_upload(wid, "orphan.png", b"o" * 30)
        owner = db.query(User).filter(User.username == "testuser").first()
        assert owner is not None
        content_service.create_document(db, wid, owner, title="引用文档", content="![x](file:used.png)")

        scan = client.post(f"{ATT.format(wid=wid)}/scan", headers=auth_headers)
        assert scan.status_code == 200, scan.text
        report = scan.json()
        by_key = {item["file_key"]: item for item in report["items"]}
        assert by_key["used.png"]["ref_count"] == 1
        assert by_key["used.png"]["orphan"] is False
        assert by_key["orphan.png"]["orphan"] is True
        assert report["orphan_count"] == 1

        dry = client.post(f"{ATT.format(wid=wid)}/purge", json={"dry_run": True}, headers=auth_headers)
        assert dry.status_code == 200, dry.text
        assert dry.json()["removed_files"] == 0
        assert orphan.is_file()

        apply = client.post(f"{ATT.format(wid=wid)}/purge", json={"dry_run": False}, headers=auth_headers)
        assert apply.status_code == 200, apply.text
        assert apply.json()["removed_files"] == 1
        assert not orphan.is_file()
        assert (Path(settings.UPLOAD_DIR) / str(wid) / "used.png").is_file()

    def test_viewer_forbidden(self, client, auth_headers, db):
        from cndb.plugins.accounts.models import User
        from cndb.plugins.workspaces.models import WorkspaceMember, WorkspaceRole

        wid = _ws(client, auth_headers, "附件-只读")
        viewer = User(username="att_viewer", nickname="att_viewer")
        viewer.set_password("passw0rd")
        db.add(viewer)
        db.flush()
        db.add(WorkspaceMember(workspace_id=wid, user_id=viewer.id, role=WorkspaceRole.VIEWER))
        db.commit()
        r = client.post("/api/v1/accounts/auth/login", json={"login": "att_viewer", "password": "passw0rd"})
        headers = {"Authorization": f"Bearer {r.json()['access_token']}"}
        assert client.get(ATT.format(wid=wid), headers=headers).status_code == 403
        assert client.post(f"{ATT.format(wid=wid)}/scan", headers=headers).status_code == 403


class TestAttachmentContentDedup:
    """需求 0200：上传内容去重（C1/C2/C7）."""

    def _upload(self, client, auth_headers, wid: int, name: str, payload: bytes) -> dict:
        r = client.post(
            f"/api/v1/workspaces/{wid}/files",
            files={"file": (name, payload, "image/png")},
            headers=auth_headers,
        )
        assert r.status_code == 201, r.text
        return r.json()

    def test_same_content_reuses_file_key(self, client, auth_headers):
        """同内容上传两次 → 复用同一 key，目录里只有一份文件（替换图片不再堆副本）."""
        from cndb.core.config import settings

        wid = _ws(client, auth_headers, "去重-同内容")
        payload = b"same-bytes-payload"
        first = self._upload(client, auth_headers, wid, "a.png", payload)
        second = self._upload(client, auth_headers, wid, "b-renamed.png", payload)

        assert first["deduped"] is False
        assert second["deduped"] is True
        assert second["file_key"] == first["file_key"]
        files = [p.name for p in (Path(settings.UPLOAD_DIR) / str(wid)).iterdir() if p.is_file()]
        assert files == [first["file_key"]]

    def test_different_content_same_size_not_merged(self, client, auth_headers):
        wid = _ws(client, auth_headers, "去重-异内容")
        a = self._upload(client, auth_headers, wid, "a.png", b"AAAAAAAA")
        b = self._upload(client, auth_headers, wid, "b.png", b"BBBBBBBB")
        assert a["deduped"] is False
        assert b["deduped"] is False
        assert a["file_key"] != b["file_key"]

    def test_empty_file_not_deduped(self, client, auth_headers):
        """0 字节无区分度，不参与去重（否则所有空文件会被合并成一份）."""
        wid = _ws(client, auth_headers, "去重-空文件")
        a = self._upload(client, auth_headers, wid, "a.png", b"")
        b = self._upload(client, auth_headers, wid, "b.png", b"")
        assert a["file_key"] != b["file_key"]
        assert b["deduped"] is False

    def test_cross_workspace_not_reused(self, client, auth_headers):
        """查找范围限定本工作区，绝不跨工作区复用（C7）."""
        wid1 = _ws(client, auth_headers, "去重-工作区甲")
        wid2 = _ws(client, auth_headers, "去重-工作区乙")
        payload = b"shared-across-workspaces"
        a = self._upload(client, auth_headers, wid1, "a.png", payload)
        b = self._upload(client, auth_headers, wid2, "a.png", payload)
        assert b["deduped"] is False
        assert a["file_key"] != b["file_key"]

    def test_too_many_candidates_skips_dedup(self, client, auth_headers, monkeypatch):
        """候选超过阈值时放弃去重直接新建（宁慢不误）."""
        from cndb.plugins.files import services as files_service

        monkeypatch.setattr(files_service, "CONTENT_DEDUP_MAX_CANDIDATES", 1)
        wid = _ws(client, auth_headers, "去重-阈值")
        payload = b"threshold-payload"
        first = self._upload(client, auth_headers, wid, "a.png", payload)
        # 制造第二个同 size 候选（内容不同），使候选数达到 2 > 阈值 1
        self._upload(client, auth_headers, wid, "b.png", b"threshold-payloaX")
        third = self._upload(client, auth_headers, wid, "c.png", payload)
        assert third["deduped"] is False
        assert third["file_key"] != first["file_key"]


class TestAttachmentRedundantCopies:
    """需求 0200：冗余副本判定与回收（C3/C4/C5）."""

    def test_scan_marks_redundant_copies(self, client, auth_headers, db):
        """3 份同内容、1 份被引用 → 另 2 份标 redundant，被引用的那份不算（C3）."""
        from cndb.plugins.accounts.models import User
        from cndb.plugins.documents.services import content as content_service

        wid = _ws(client, auth_headers, "冗余-三份")
        payload = b"duplicate-image-bytes"
        for key in ("dup1.png", "dup2.png", "dup3.png"):
            _write_upload(wid, key, payload)
        owner = db.query(User).filter(User.username == "testuser").first()
        assert owner is not None
        content_service.create_document(db, wid, owner, title="替换后文档", content="![x](file:dup1.png)")

        r = client.post(ATT.format(wid=wid) + "/scan", headers=auth_headers)
        assert r.status_code == 200, r.text
        report = r.json()
        by_key = {item["file_key"]: item for item in report["items"]}

        assert by_key["dup1.png"]["redundant"] is False
        assert by_key["dup1.png"]["ref_count"] == 1
        assert by_key["dup2.png"]["redundant"] is True
        assert by_key["dup3.png"]["redundant"] is True
        assert report["redundant_count"] == 2

    def test_unreferenced_group_not_marked_redundant(self, client, auth_headers):
        """整组都零引用时不算冗余副本（交给 orphan 判定，不能「同内容就判冗余」）."""
        wid = _ws(client, auth_headers, "冗余-全零引用")
        _write_upload(wid, "unused1.png", b"unused-bytes")
        _write_upload(wid, "unused2.png", b"unused-bytes")

        report = client.post(ATT.format(wid=wid) + "/scan", headers=auth_headers).json()
        by_key = {item["file_key"]: item for item in report["items"]}
        assert by_key["unused1.png"]["redundant"] is False
        assert by_key["unused2.png"]["redundant"] is False
        assert report["redundant_count"] == 0

    def test_owned_but_unreferenced_still_not_orphan(self, client, auth_headers, db):
        """C4：有 FileOwner 但无正文引用（表格附件形态）仍不算孤儿，不被回收."""
        from cndb.core.config import settings
        from cndb.plugins.accounts.models import User
        from cndb.plugins.files.services import record_owner

        wid = _ws(client, auth_headers, "冗余-表格附件保护")
        _write_upload(wid, "table-cell.png", b"table-attachment")
        owner = db.query(User).filter(User.username == "testuser").first()
        assert owner is not None
        record_owner(db, file_key="table-cell.png", workspace_id=wid, uploaded_by_id=owner.id)

        report = client.post(ATT.format(wid=wid) + "/scan", headers=auth_headers).json()
        item = next(i for i in report["items"] if i["file_key"] == "table-cell.png")
        assert item["ref_count"] == 0
        assert item["orphan"] is False
        assert item["redundant"] is False
        # 回收也不会删掉它
        client.post(ATT.format(wid=wid) + "/purge", json={"dry_run": False}, headers=auth_headers)
        assert (Path(settings.UPLOAD_DIR) / str(wid) / "table-cell.png").is_file()

    def test_purge_removes_redundant_and_clears_owner(self, client, auth_headers, db):
        """C5：冗余副本被删、被引用的那份保留，且 FileOwner 不残留."""
        from cndb.core.config import settings
        from cndb.plugins.accounts.models import User
        from cndb.plugins.documents.services import content as content_service
        from cndb.plugins.files.models import FileOwner
        from cndb.plugins.files.services import record_owner

        wid = _ws(client, auth_headers, "冗余-回收")
        payload = b"purge-duplicate-bytes"
        for key in ("keep.png", "drop1.png", "drop2.png"):
            _write_upload(wid, key, payload)
        owner = db.query(User).filter(User.username == "testuser").first()
        assert owner is not None
        content_service.create_document(db, wid, owner, title="在用文档", content="![x](file:keep.png)")
        # 被替换掉的旧副本仍有归属记录（真实场景：上传过、后来引用被改掉）
        record_owner(db, file_key="drop1.png", workspace_id=wid, uploaded_by_id=owner.id)
        record_owner(db, file_key="drop2.png", workspace_id=wid, uploaded_by_id=owner.id)

        dry = client.post(ATT.format(wid=wid) + "/purge", json={"dry_run": True}, headers=auth_headers)
        assert dry.json()["removed_files"] == 0
        assert dry.json()["redundant_count"] == 2

        apply = client.post(ATT.format(wid=wid) + "/purge", json={"dry_run": False}, headers=auth_headers)
        body = apply.json()
        assert body["removed_files"] == 2
        assert body["removed_redundant"] == 2
        root = Path(settings.UPLOAD_DIR) / str(wid)
        assert (root / "keep.png").is_file()
        assert not (root / "drop1.png").exists()
        assert not (root / "drop2.png").exists()
        left = db.query(FileOwner).filter(FileOwner.file_key.in_(["drop1.png", "drop2.png"])).all()
        assert left == []


class TestAttachmentReplaceScenario:
    """需求 0200 原始现场：文档里替换图片后留下同内容不同名的多份副本."""

    def test_replace_image_flow_leaves_single_redundant_set(self, client, auth_headers, db):
        """替换同一篇文档的图片：新上传命中同文档上下文 → 复用 key；

        历史上（去重上线前）已经堆下来的旧副本，体检能识别为冗余并可回收。
        """
        from cndb.core.config import settings
        from cndb.plugins.accounts.models import User
        from cndb.plugins.documents.services import content as content_service
        from cndb.plugins.files.services import record_owner

        wid = _ws(client, auth_headers, "附图-替换")
        owner = db.query(User).filter(User.username == "testuser").first()
        assert owner is not None
        doc = content_service.create_document(db, wid, owner, title="替换图片", content="![x](file:old1.png)")

        payload = b"the-same-replaced-image"
        # 模拟「去重上线前」的存量：同内容三份不同名，引用只在 old1
        for key in ("old1.png", "old2.png", "old3.png"):
            _write_upload(wid, key, payload)
            record_owner(db, file_key=key, workspace_id=wid, document_id=doc.id, uploaded_by_id=owner.id)

        # 再「替换」一次同一张图：命中同文档上下文 → 复用（不新增副本）
        r = client.post(
            f"/api/v1/workspaces/{wid}/files",
            files={"file": ("again.png", payload, "image/png")},
            data={"document_id": str(doc.id)},
            headers=auth_headers,
        )
        assert r.status_code == 201, r.text
        assert r.json()["deduped"] is True
        root = Path(settings.UPLOAD_DIR) / str(wid)
        assert len([p for p in root.iterdir() if p.is_file()]) == 3

        # 存量三份：体检认出 2 份冗余（旧文件有 FileOwner，所以不算孤儿）
        report = client.post(ATT.format(wid=wid) + "/scan", headers=auth_headers).json()
        by_key = {item["file_key"]: item for item in report["items"]}
        assert by_key["old1.png"]["redundant"] is False
        assert by_key["old2.png"]["redundant"] is True
        assert by_key["old3.png"]["redundant"] is True
        assert all(by_key[k]["orphan"] is False for k in ("old1.png", "old2.png", "old3.png"))

        client.post(ATT.format(wid=wid) + "/purge", json={"dry_run": False}, headers=auth_headers)
        assert (root / "old1.png").is_file()
        assert not (root / "old2.png").exists()
        assert not (root / "old3.png").exists()
