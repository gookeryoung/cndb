"""附件内容指纹（ADR 0201）接口层与判定层测试.

覆盖：上传记录哈希（C3）、写盘单一入口（C3）、列表返回与哈希前缀搜索（C5/C6）、
单条补算（C8）、体检复用持久化哈希（C7）、下载 ETag + immutable（C9）、
CLI rehash（C8）。
"""

from __future__ import annotations

import argparse
import hashlib
import os
import time
from pathlib import Path

from fastapi.testclient import TestClient

DOCS = "/api/v1/workspaces/{wid}/documents"
ATT = DOCS + "/attachments"
FILES = "/api/v1/workspaces/{wid}/files"


def _ws(client: TestClient, auth: dict[str, str], name: str) -> int:
    r = client.post("/api/v1/workspaces", json={"name": name}, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _upload(client: TestClient, auth: dict[str, str], wid: int, name: str, payload: bytes) -> dict:
    r = client.post(FILES.format(wid=wid), files={"file": (name, payload, "image/png")}, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _write_upload(wid: int, key: str, payload: bytes) -> Path:
    from cndb.core.config import settings

    directory = Path(settings.UPLOAD_DIR) / str(wid)
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / key
    path.write_bytes(payload)
    old = time.time() - 2 * 24 * 3600
    os.utime(path, (old, old))
    return path


def _user(db):
    from cndb.plugins.accounts.models import User

    owner = db.query(User).filter(User.username == "testuser").first()
    assert owner is not None
    return owner


class TestHashOnWrite:
    """C3：写盘即算哈希，单一入口覆盖落盘路径."""

    def test_upload_records_sha256(self, client, auth_headers, db):
        from cndb.plugins.files.services import owner_of

        wid = _ws(client, auth_headers, "指纹-上传")
        payload = b"hash-me-please"
        body = _upload(client, auth_headers, wid, "a.png", payload)

        assert body["content_hash"] == _sha(payload)
        assert body["content_hash_algo"] == "sha256"
        owner = owner_of(db, body["file_key"])
        assert owner is not None
        assert owner.content_hash == _sha(payload)
        assert owner.content_hash_algo == "sha256"

    def test_deduped_upload_returns_existing_hash(self, client, auth_headers):
        """去重复用时也带上哈希，前端行为一致."""
        wid = _ws(client, auth_headers, "指纹-去重")
        payload = b"dedup-same-bytes"
        first = _upload(client, auth_headers, wid, "a.png", payload)
        second = _upload(client, auth_headers, wid, "b.png", payload)

        assert second["deduped"] is True
        assert second["file_key"] == first["file_key"]
        assert second["content_hash"] == _sha(payload)

    def test_store_workspace_bytes_is_single_entry(self, client, auth_headers, db):
        """store_workspace_bytes 返回的哈希与落盘字节一致."""
        from cndb.core.config import settings
        from cndb.plugins.files.services import store_workspace_bytes

        wid = _ws(client, auth_headers, "指纹-单一入口")
        payload = b"single-entry-write"
        key, digest = store_workspace_bytes(db, workspace_id=wid, data=payload, suffix=".bin")
        assert digest == _sha(payload)
        assert (Path(settings.UPLOAD_DIR) / str(wid) / key).read_bytes() == payload

    def test_document_duplicate_inherits_hash(self, client, auth_headers, db):
        """副本复制字节不变 → 直接沿用源哈希（不重读）。"""
        from cndb.core.config import settings
        from cndb.plugins.documents.services import content as content_service
        from cndb.plugins.files.services import owner_of, record_owner

        wid = _ws(client, auth_headers, "指纹-副本")
        owner = _user(db)
        payload = b"asset-bytes-for-duplicate"
        directory = Path(settings.UPLOAD_DIR) / str(wid)
        directory.mkdir(parents=True, exist_ok=True)
        source_key = "asset-source.svg"
        (directory / source_key).write_bytes(payload)
        doc = content_service.create_document(
            db, wid, owner, title="原件文档", content="", content_type="image", asset_file_key=source_key
        )
        record_owner(db, file_key=source_key, workspace_id=wid, document_id=doc.id, content_hash=_sha(payload))

        r = client.post(f"{DOCS.format(wid=wid)}/{doc.id}/duplicate", json={}, headers=auth_headers)
        assert r.status_code == 201, r.text
        copy_doc = content_service.get_document_or_404(db, wid, r.json()["id"])
        assert copy_doc.asset_file_key != source_key
        copy_owner = owner_of(db, copy_doc.asset_file_key or "")
        assert copy_owner is not None
        assert copy_owner.content_hash == _sha(payload)


class TestHashInList:
    """C5 / C6：列表返回哈希，搜索支持哈希前缀."""

    def test_list_returns_hash_fields(self, client, auth_headers):
        wid = _ws(client, auth_headers, "指纹-列表")
        payload = b"listed-bytes"
        body = _upload(client, auth_headers, wid, "listed.png", payload)

        r = client.get(ATT.format(wid=wid), headers=auth_headers)
        assert r.status_code == 200, r.text
        item = next(i for i in r.json()["items"] if i["file_key"] == body["file_key"])
        assert item["content_hash"] == _sha(payload)
        assert item["content_hash_algo"] == "sha256"

    def test_list_search_by_hash_prefix(self, client, auth_headers):
        wid = _ws(client, auth_headers, "指纹-搜哈希")
        payload = b"searchable-bytes"
        body = _upload(client, auth_headers, wid, "searchable.png", payload)
        _upload(client, auth_headers, wid, "other.png", b"other-bytes")

        digest = _sha(payload)
        r = client.get(ATT.format(wid=wid), params={"q": digest[:8]}, headers=auth_headers)
        assert r.status_code == 200, r.text
        keys = [i["file_key"] for i in r.json()["items"]]
        assert keys == [body["file_key"]]

    def test_unhashed_file_reports_null(self, client, auth_headers, db):
        """历史文件（未计算）返回 None，前端据此显示「未计算」（I3）."""
        from cndb.plugins.files.services import record_owner

        wid = _ws(client, auth_headers, "指纹-未计算")
        _write_upload(wid, "legacy.png", b"legacy-bytes")
        record_owner(db, file_key="legacy.png", workspace_id=wid, uploaded_by_id=_user(db).id)

        items = client.get(ATT.format(wid=wid), headers=auth_headers).json()["items"]
        item = next(i for i in items if i["file_key"] == "legacy.png")
        assert item["content_hash"] is None


class TestHashRecompute:
    """C8：单条补算（懒回填）."""

    def test_compute_hash_endpoint(self, client, auth_headers, db):
        from cndb.plugins.files.services import record_owner

        wid = _ws(client, auth_headers, "指纹-补算")
        payload = b"backfill-bytes"
        _write_upload(wid, "backfill.png", payload)
        record_owner(db, file_key="backfill.png", workspace_id=wid, uploaded_by_id=_user(db).id)

        r = client.post(f"{ATT.format(wid=wid)}/hash", json={"file_key": "backfill.png"}, headers=auth_headers)
        assert r.status_code == 200, r.text
        assert r.json()["content_hash"] == _sha(payload)
        assert r.json()["recomputed"] is True

        again = client.post(f"{ATT.format(wid=wid)}/hash", json={"file_key": "backfill.png"}, headers=auth_headers)
        assert again.json()["recomputed"] is False

    def test_compute_hash_missing_file(self, client, auth_headers, db):
        from cndb.plugins.files.services import record_owner

        wid = _ws(client, auth_headers, "指纹-文件丢失")
        record_owner(db, file_key="gone.png", workspace_id=wid, uploaded_by_id=_user(db).id)

        r = client.post(f"{ATT.format(wid=wid)}/hash", json={"file_key": "gone.png"}, headers=auth_headers)
        assert r.status_code == 404


class TestScanReusesStoredHash:
    """C7：体检冗余分组复用持久化哈希，不重复读盘."""

    def test_scan_uses_stored_hash_without_reading_files(self, client, auth_headers, db, monkeypatch):
        from cndb.plugins.documents.services import attachments as att_service
        from cndb.plugins.documents.services import content as content_service
        from cndb.plugins.files.services import record_owner

        wid = _ws(client, auth_headers, "指纹-体检复用")
        payload = b"scan-reuse-bytes"
        digest = _sha(payload)
        for key in ("re1.png", "re2.png", "re3.png"):
            _write_upload(wid, key, payload)
        owner = _user(db)
        content_service.create_document(db, wid, owner, title="在用", content="![x](file:re1.png)")
        for key in ("re1.png", "re2.png", "re3.png"):
            record_owner(db, file_key=key, workspace_id=wid, uploaded_by_id=owner.id, content_hash=digest)

        calls: list[str] = []
        original = att_service.sha256_of_file

        def _spy(path):
            calls.append(str(path))
            return original(path)

        monkeypatch.setattr(att_service, "sha256_of_file", _spy)

        report = client.post(f"{ATT.format(wid=wid)}/scan", headers=auth_headers).json()
        by_key = {i["file_key"]: i for i in report["items"]}
        assert by_key["re1.png"]["redundant"] is False
        assert by_key["re2.png"]["redundant"] is True
        assert by_key["re3.png"]["redundant"] is True
        # 三份都有持久化哈希 → 体检期间一次读盘都不该发生
        assert calls == []


class TestDownloadCacheHeaders:
    """C9：有哈希时返回 ETag + immutable；无哈希退回现状."""

    def _doc_for(self, client, auth_headers, db, wid: int, payload: bytes, name: str) -> str:
        from cndb.plugins.documents.services import content as content_service
        from cndb.plugins.files.services import record_owner

        _write_upload(wid, name, payload)
        owner = _user(db)
        doc = content_service.create_document(db, wid, owner, title=name, content=f"![x](file:{name})")
        record_owner(
            db,
            file_key=name,
            workspace_id=wid,
            document_id=doc.id,
            uploaded_by_id=owner.id,
            content_hash=_sha(payload),
        )
        return name

    def test_etag_and_immutable(self, client, auth_headers, db):
        wid = _ws(client, auth_headers, "指纹-缓存")
        payload = b"cached-bytes"
        key = self._doc_for(client, auth_headers, db, wid, payload, "cached.png")

        r = client.get(FILES.format(wid=wid) + f"/{key}", headers=auth_headers)
        assert r.status_code == 200, r.text
        assert r.headers["etag"] == f'"sha256:{_sha(payload)}"'
        assert "immutable" in r.headers["cache-control"]

    def test_no_hash_no_etag(self, client, auth_headers, db):
        from cndb.plugins.documents.services import content as content_service
        from cndb.plugins.files.services import record_owner

        wid = _ws(client, auth_headers, "指纹-无缓存头")
        _write_upload(wid, "plain.png", b"plain-bytes")
        owner = _user(db)
        doc = content_service.create_document(db, wid, owner, title="plain", content="![x](file:plain.png)")
        record_owner(db, file_key="plain.png", workspace_id=wid, document_id=doc.id, uploaded_by_id=owner.id)

        r = client.get(FILES.format(wid=wid) + "/plain.png", headers=auth_headers)
        assert r.status_code == 200, r.text
        # 未计算哈希时**不**给内容指纹 ETag（starlette 自带的 mtime+size ETag 不算）
        assert not str(r.headers.get("etag", "")).startswith('"sha256:')
        assert "immutable" not in str(r.headers.get("cache-control", ""))


def _rehash(db, workspace_id=None, *, limit=None, force=False, write=True):
    """调用 ``cndb ops repair --task files.hash`` 的任务函数（需求 0205 合并后的入口）."""
    from cndb.cli.ops.registry import TaskContext
    from cndb.cli.ops.tasks.repair import repair_files_hash

    args = argparse.Namespace(
        stage="repair",
        write=write,
        workspace=workspace_id,
        table=None,
        table_id=None,
        limit=limit,
        force=force,
    )
    return repair_files_hash(TaskContext(db=db, args=args))


class TestCliRehash:
    """C8：``ops repair --task files.hash`` 可重入、只补空值、--limit 生效."""

    def _prepare(self, client, auth_headers, db, name: str, count: int) -> int:
        from cndb.plugins.files.services import record_owner

        wid = _ws(client, auth_headers, name)
        owner = _user(db)
        for index in range(count):
            key = f"{name}-{index}.png"
            _write_upload(wid, key, f"payload-{index}".encode())
            record_owner(db, file_key=key, workspace_id=wid, uploaded_by_id=owner.id)
        return wid

    def test_rehash_fills_only_null(self, client, auth_headers, db):
        from cndb.plugins.files.models import FileOwner

        wid = self._prepare(client, auth_headers, db, "rehash", 2)
        result = _rehash(db, wid)
        assert result["updated"] == 2

        db.expire_all()
        rows = db.query(FileOwner).filter(FileOwner.workspace_id == wid).all()
        assert all(row.content_hash for row in rows)
        assert all(row.content_hash_algo == "sha256" for row in rows)

        again = _rehash(db, wid)
        assert again["scanned"] == 0

    def test_rehash_limit(self, client, auth_headers, db):
        from cndb.plugins.files.models import FileOwner

        wid = self._prepare(client, auth_headers, db, "rehashlimit", 3)
        result = _rehash(db, wid, limit=2)
        assert result["updated"] == 2

        db.expire_all()
        pending = db.query(FileOwner).filter(FileOwner.workspace_id == wid, FileOwner.content_hash.is_(None)).all()
        assert len(pending) == 1

    def test_rehash_reports_missing_files(self, client, auth_headers, db):
        from cndb.plugins.files.services import record_owner

        wid = _ws(client, auth_headers, "rehashmissing")
        record_owner(db, file_key="never-written.png", workspace_id=wid, uploaded_by_id=_user(db).id)

        result = _rehash(db, wid)
        assert result["updated"] == 0
        assert result["missing"] == ["never-written.png"]
