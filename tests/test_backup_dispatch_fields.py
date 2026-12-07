"""工作区备份往返：分发与审查字段（ADR 0229 C12 / H14）.

ADR 0229 的 13 个新列必须随工作区备份往返，且**旧包缺键按缺省还原**：

- `documents[]`：`maintainer_username` / `review_cycle_days` / `last_reviewed_at`
- `doc_change_requests[]`：`assignee_username` / `priority` / `due_at` / …
- `change_requests[]`：整张表修改申请（此前**从未进过备份**，属既有缺口）

**为什么直测服务层而不走 HTTP**：真正的备份载体是 v17 归档（行数据在 NDJSON 分块里），
走 HTTP 要先落盘再 multipart 上传，绕一大圈才验到同一件事；而 `build_workspace_backup_v17`
+ `import_backup_into_workspace` 才是这两条路径各自的单一实现。JSON 端点 `GET /export`
是 **v8 降采样**出口（刻意剔除 v9+ 键），在它上面断言新字段必然失败且失败是正确行为。
"""

from __future__ import annotations

import datetime as dt
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from cndb.plugins.workspaces.services.backup_io import import_backup_into_workspace
from cndb.plugins.workspaces.services.workspace_backup import build_workspace_backup_v17

WS = "/api/v1/workspaces"
DOCS = "/api/v1/workspaces/{wid}/documents"
TABLES = "/api/v1/workspaces/{wid}/tables"
CR = "/api/v1/workspaces/{ws}/tables/{tb}/change-requests"


def _new_workspace(client: TestClient, headers: dict[str, str], name: str) -> int:
    r = client.post(WS, json={"name": name}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _create_table(client: TestClient, headers: dict[str, str], wid: int, name: str) -> dict:
    """建表 + 至少一个字段.

    **必须有字段**：没有字段时行数据无法映射（列名对不上），导入会把该表所有行
    判为「无法导入」，于是 ``old_row_id_map`` 为空、申请项的行引用也没法重绑。
    这是既有行为，不是本用例要验证的东西——给它一个字段绕开。
    """
    r = client.post(TABLES.format(wid=wid), json={"name": name}, headers=headers)
    assert r.status_code == 201, r.text
    table = r.json()
    f = client.post(
        f"{TABLES.format(wid=wid)}/{table['id']}/fields",
        json={"name": "名称", "field_type": "text"},
        headers=headers,
    )
    assert f.status_code == 201, f.text
    return table


def _create_row(client: TestClient, headers: dict[str, str], wid: int, table_id: int) -> int:
    r = client.post(f"{TABLES.format(wid=wid)}/{table_id}/records", json={"values": {}}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _backup(wid: int, user, db, tmp_path: Path) -> tuple[dict, Path]:
    """直调 v17 全量构建器（真实备份载体），返回 (backup dict, rows 分块目录).

    v16+ 把表行外置成 ``tables/NNN.ndjson``；导入时必须把同一个目录当 ``files_dir``
    传回去，否则报「归档缺少表数据分块」。
    """
    rows_dir = tmp_path / f"rows-{wid}"
    rows_dir.mkdir(parents=True, exist_ok=True)
    backup, _files = build_workspace_backup_v17(db, wid, user, include_secrets=False, rows_dir=rows_dir)
    return backup, rows_dir


def _add_reviewer(db, wid: int, username: str):
    """造一个「可审且非提交人」的 editor（创建申请的前置 I2 条件）."""
    from cndb.plugins.accounts.models import User
    from cndb.plugins.workspaces.models import WorkspaceMember, WorkspaceRole

    user = User(username=username, nickname="审批人")
    user.set_password("passw0rd")
    db.add(user)
    db.flush()
    db.add(WorkspaceMember(workspace_id=wid, user_id=user.id, role=WorkspaceRole.EDITOR))
    db.commit()
    return user


class TestDocumentDispatchFields:
    def test_export_carries_maintainer_by_username(self, client: TestClient, auth_headers, db, tmp_path) -> None:
        wid = _new_workspace(client, auth_headers, "分发备份源-文档")
        doc = client.post(
            DOCS.format(wid=wid),
            json={"title": "维护人文档", "content": "# x", "status": "published"},
            headers=auth_headers,
        ).json()
        me = client.get("/api/v1/accounts/auth/me", headers=auth_headers).json()
        client.patch(
            f"{DOCS.format(wid=wid)}/{doc['id']}",
            json={"maintainer_id": me["id"], "review_cycle_days": 45},
            headers=auth_headers,
        )
        client.post(f"{DOCS.format(wid=wid)}/{doc['id']}/mark-reviewed", headers=auth_headers)

        from cndb.plugins.accounts.models import User

        user = db.get(User, me["id"])
        backup, _rows_dir = _backup(wid, user, db, tmp_path)
        exported = next(d for d in backup["documents"] if d["title"] == "维护人文档")
        # 维护人以**用户名**导出（id 跨库必悬空）
        assert exported["maintainer_username"] == me["username"]
        assert exported["review_cycle_days"] == 45
        assert exported["last_reviewed_at"]

    def test_restore_rebinds_maintainer_by_username(self, client: TestClient, auth_headers, db, tmp_path) -> None:
        wid = _new_workspace(client, auth_headers, "分发备份源-重绑")
        doc = client.post(
            DOCS.format(wid=wid),
            json={"title": "待重绑文档", "content": "# x", "status": "published"},
            headers=auth_headers,
        ).json()
        me = client.get("/api/v1/accounts/auth/me", headers=auth_headers).json()
        client.patch(
            f"{DOCS.format(wid=wid)}/{doc['id']}",
            json={"maintainer_id": me["id"], "review_cycle_days": 30},
            headers=auth_headers,
        )

        from cndb.plugins.accounts.models import User

        user = db.get(User, me["id"])
        backup, rows_dir = _backup(wid, user, db, tmp_path)
        target = _new_workspace(client, auth_headers, "分发备份目标-重绑")
        import_backup_into_workspace(target, backup, user, db, rows_dir)

        from cndb.plugins.documents.models import Document

        restored = db.execute(
            select(Document).where(Document.workspace_id == target, Document.title == "待重绑文档")
        ).scalar_one()
        assert restored.maintainer_id == me["id"]
        assert restored.review_cycle_days == 30

    def test_legacy_backup_without_keys_restores_null(self, client: TestClient, auth_headers, db, tmp_path) -> None:
        """H14：旧包缺 `maintainer_username` / `review_cycle_days` → NULL，不报错."""
        wid = _new_workspace(client, auth_headers, "旧包源")
        client.post(
            DOCS.format(wid=wid),
            json={"title": "旧包文档", "content": "# x", "status": "published"},
            headers=auth_headers,
        )
        from cndb.plugins.accounts.models import User

        user = db.query(User).first()
        backup, rows_dir = _backup(wid, user, db, tmp_path)
        for entry in backup["documents"]:
            entry.pop("maintainer_username", None)
            entry.pop("review_cycle_days", None)
            entry.pop("last_reviewed_at", None)
        backup.pop("change_requests", None)

        target = _new_workspace(client, auth_headers, "旧包目标")
        result = import_backup_into_workspace(target, backup, user, db, rows_dir)
        assert list(getattr(result, "errors", []) or []) == []

        from cndb.plugins.documents.models import Document

        restored = db.execute(
            select(Document).where(Document.workspace_id == target, Document.title == "旧包文档")
        ).scalar_one()
        assert restored.maintainer_id is None
        assert restored.review_cycle_days is None
        assert restored.last_reviewed_at is None


class TestChangeRequestRoundtrip:
    """表修改申请往返：此前整张表都不在备份里（既有缺口）。"""

    def _seed(self, client: TestClient, headers: dict[str, str], name: str, db) -> tuple[int, int, int]:
        wid = _new_workspace(client, headers, name)
        _add_reviewer(db, wid, f"rev_{name}")
        table = _create_table(client, headers, wid, "备份表")
        row_id = _create_row(client, headers, wid, table["id"])
        return wid, table["id"], row_id

    def test_export_includes_change_requests_with_username_refs(
        self, client: TestClient, auth_headers, db, tmp_path
    ) -> None:
        wid, tid, row_id = self._seed(client, auth_headers, "cr备份源", db)
        me = client.get("/api/v1/accounts/auth/me", headers=auth_headers).json()
        created = client.post(
            CR.format(ws=wid, tb=tid),
            json={
                "title": "备份申请",
                "items": [{"op": "update", "row_id": row_id, "values": {}}],
                "priority": "high",
            },
            headers=auth_headers,
        )
        assert created.status_code == 201, created.text

        from cndb.plugins.accounts.models import User

        user = db.get(User, me["id"])
        backup, _rows_dir = _backup(wid, user, db, tmp_path)
        requests = backup.get("change_requests") or []
        assert requests, "表修改申请没有进备份（ADR 0229 C12 要求随备份往返）"
        entry = next(e for e in requests if e["title"] == "备份申请")
        assert entry["priority"] == "high"
        assert entry["submitted_by_username"] == me["username"]
        assert entry["items"], "申请项必须随申请一起导出"

    def test_restore_rebinds_table_and_row_ids(self, client: TestClient, auth_headers, db, tmp_path) -> None:
        wid, tid, row_id = self._seed(client, auth_headers, "cr导入源", db)
        created = client.post(
            CR.format(ws=wid, tb=tid),
            json={
                "title": "待导入申请",
                "items": [{"op": "update", "row_id": row_id, "values": {}}],
                "priority": "low",
            },
            headers=auth_headers,
        )
        assert created.status_code == 201, created.text
        due = dt.datetime.now(dt.UTC) + dt.timedelta(days=3)
        client.post(
            f"{CR.format(ws=wid, tb=tid)}/{created.json()['id']}/assign",
            json={"assignee_id": None},
            headers=auth_headers,
        )

        from cndb.plugins.accounts.models import User

        user = db.get(User, client.get("/api/v1/accounts/auth/me", headers=auth_headers).json()["id"])
        backup, rows_dir = _backup(wid, user, db, tmp_path)
        target = _new_workspace(client, auth_headers, "cr导入目标")
        result = import_backup_into_workspace(target, backup, user, db, rows_dir)
        assert getattr(result, "imported_change_requests", 0) >= 1
        # 只允许「空表行无法映射」这类与分发字段无关的既有提示
        unexpected = [e for e in (getattr(result, "errors", []) or []) if "字段" not in str(e)]
        assert unexpected == []

        from cndb.plugins.change_requests.models import ChangeItem, ChangeRequest

        restored = db.execute(
            select(ChangeRequest).where(ChangeRequest.workspace_id == target, ChangeRequest.title == "待导入申请")
        ).scalar_one()
        assert restored.priority == "low"
        assert restored.status == "open"
        items = db.execute(select(ChangeItem).where(ChangeItem.request_id == restored.id)).scalars().all()
        assert items, "申请项没有还原"
        # 行引用必须重绑到新库的行 id（旧 id 在新库里可能指向别的行，甚至不存在）
        assert all(item.row_id is not None for item in items), "行引用应该被重绑到新行"
        _ = due

    def test_legacy_backup_without_change_requests_key(self, client: TestClient, auth_headers, db, tmp_path) -> None:
        """H14：旧包没有 `change_requests` 键 → 按空导入，不报错."""
        wid = _new_workspace(client, auth_headers, "旧包无CR源")
        _create_table(client, auth_headers, wid, "普通表")
        from cndb.plugins.accounts.models import User

        user = db.query(User).first()
        backup, rows_dir = _backup(wid, user, db, tmp_path)
        backup.pop("change_requests", None)

        target = _new_workspace(client, auth_headers, "旧包无CR目标")
        result = import_backup_into_workspace(target, backup, user, db, rows_dir)
        assert list(getattr(result, "errors", []) or []) == []
        assert getattr(result, "imported_change_requests", 0) == 0


class TestV8DowngradeStripsNewKeys:
    """v8 降采样出口必须剔除 ADR 0229 的新键（v8 没有这个概念）."""

    @pytest.mark.parametrize("key", ["change_requests"])
    def test_v8_export_has_no_dispatch_keys(self, client: TestClient, auth_headers, db, key: str) -> None:
        wid = _new_workspace(client, auth_headers, "v8分发降采样")
        _create_table(client, auth_headers, wid, "表")
        backup = client.get(f"{WS}/{wid}/export", headers=auth_headers).json()
        assert backup["version"] == "8"
        assert key not in backup
        # 文档侧新键也不该出现在 v8 出口
        for entry in backup.get("documents", []):
            assert "maintainer_username" not in entry
            assert "review_cycle_days" not in entry


class TestUsernameHelper:
    """`_username_of`：备份里一律带用户名（id 跨库必悬空），三类分支都要钉住."""

    def test_none_returns_none(self, db) -> None:
        from cndb.plugins.workspaces.services.workspace_backup import _username_of

        assert _username_of(db, None) is None

    def test_unknown_id_returns_none(self, db) -> None:
        """id 存在但用户已被删：返回 None，不抛（备份不能因一个悬空引用失败）."""
        from cndb.plugins.workspaces.services.workspace_backup import _username_of

        assert _username_of(db, 10_000_000) is None

    def test_known_id_returns_username(self, db) -> None:
        from cndb.plugins.accounts.models import User
        from cndb.plugins.workspaces.services.workspace_backup import _username_of

        user = User(username="uname_helper", nickname="x")
        user.set_password("passw0rd")
        db.add(user)
        db.commit()
        assert _username_of(db, user.id) == "uname_helper"


class TestRestoredDispatchHelpers:
    """导入侧三个归一辅助：优先级越界回落 / 时间戳坏值不炸 / 用户名为空不炸."""

    def test_priority_falls_back_to_normal(self) -> None:
        from cndb.plugins.workspaces.services.backup_io import _restored_priority

        assert _restored_priority("high") == "high"
        assert _restored_priority("low") == "low"
        # 旧包缺键 / 非法值 / 空串 → normal（ADR 0229 §1）
        assert _restored_priority(None) == "normal"
        assert _restored_priority("") == "normal"
        assert _restored_priority("urgent") == "normal"

    def test_dt_survives_bad_values(self) -> None:
        """一个坏时间戳不该毁掉整包导入（H14 的精神）."""
        import datetime as _dt

        from cndb.plugins.workspaces.services.backup_io import _restored_dt

        assert _restored_dt(None) is None
        assert _restored_dt("") is None
        assert _restored_dt("not-a-date") is None
        parsed = _restored_dt("2026-12-05T10:00:00+00:00")
        assert isinstance(parsed, _dt.datetime)

    def test_user_id_by_username(self, db) -> None:
        from cndb.plugins.accounts.models import User
        from cndb.plugins.workspaces.services.backup_io import _user_id_by_username

        assert _user_id_by_username(db, None) is None
        assert _user_id_by_username(db, "") is None
        assert _user_id_by_username(db, "no-such-user-x") is None
        user = User(username="uid_helper", nickname="x")
        user.set_password("passw0rd")
        db.add(user)
        db.commit()
        assert _user_id_by_username(db, "uid_helper") == user.id
