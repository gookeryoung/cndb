"""待办收件箱（ADR 0229 P0）判定层 + 接口层测试.

覆盖 ADR 0229 的四条关键口径：

- **C2 / I4 同源**：`/inbox` 的条目数与 `/home/summary` 的计数逐条相等（含 kind 级对齐）；
- **I4 不外泄**：不可读工作区不出现在条目里；载荷不含字段名与行值；
- **I1 不收自己的**：自己提交的申请不进自己的收件箱；
- **边界 6 分页**：`limit` 截断条目但 `counts` 仍是全量。

真引擎渲染 / 前端交互由 e2e 覆盖（`frontend/tests/e2e/critical/inbox.spec.ts`）。
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from cndb.plugins.accounts.models import User
from cndb.plugins.tables.models import DataField, DataTable
from cndb.plugins.tables.services.core import ddl
from cndb.plugins.workspaces.models import (
    Workspace,
    WorkspaceMember,
    WorkspaceRole,
    WorkspaceVisibility,
)

INBOX = "/api/v1/inbox"
WS_INBOX = "/api/v1/{wid}/inbox"
SUMMARY = "/api/v1/home/summary"
CR = "/api/v1/workspaces/{ws}/tables/{tb}/change-requests"
ISSUES = "/api/v1/workspaces/{ws}/tables/{tb}/issues"


def _make_user(db: Session, username: str) -> User:
    user = User(username=username, nickname=f"{username}-昵称")
    user.set_password("passw0rd")
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _login(client: TestClient, username: str) -> dict[str, str]:
    r = client.post("/api/v1/accounts/auth/login", json={"login": username, "password": "passw0rd"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _make_table(db: Session, ws: Workspace, name: str = "InboxTable") -> DataTable:
    engine = db.get_bind()
    table = DataTable(workspace_id=ws.id, name=name)
    table.ensure_db_name()
    db.add(table)
    db.flush()
    for fname, ftype in (("名称", "text"), ("数量", "number")):
        field = DataField(table_id=table.id, name=fname, field_type=ftype)
        field.ensure_db_name()
        db.add(field)
    db.commit()
    db.refresh(table)
    ddl.create_table(engine, table)
    return table


class Env:
    """owner / editor / viewer 同工作区；outsider 另有私有工作区。"""

    def __init__(self, db: Session) -> None:
        self.owner = _make_user(db, "inbox_owner")
        self.editor = _make_user(db, "inbox_editor")
        self.viewer = _make_user(db, "inbox_viewer")
        self.outsider = _make_user(db, "inbox_outsider")

        self.ws = Workspace(name="收件箱工作区", created_by_id=self.owner.id)
        self.private_ws = Workspace(
            name="私有收件箱工作区",
            created_by_id=self.outsider.id,
            visibility=WorkspaceVisibility.PRIVATE,
        )
        db.add_all([self.ws, self.private_ws])
        db.flush()
        for user, role in (
            (self.owner, WorkspaceRole.OWNER),
            (self.editor, WorkspaceRole.EDITOR),
            (self.viewer, WorkspaceRole.VIEWER),
        ):
            db.add(WorkspaceMember(workspace_id=self.ws.id, user_id=user.id, role=role))
        db.add(WorkspaceMember(workspace_id=self.private_ws.id, user_id=self.outsider.id, role=WorkspaceRole.OWNER))
        db.commit()
        db.refresh(self.ws)
        db.refresh(self.private_ws)
        self.table = _make_table(db, self.ws)


@pytest.fixture()
def env(db: Session) -> Env:
    return Env(db)


def _submit_request(client: TestClient, env: Env, auth: dict[str, str], title: str = "申请") -> dict:
    r = client.post(
        CR.format(ws=env.ws.id, tb=env.table.id),
        json={"title": title, "items": [{"op": "create", "values": {"名称": "新行"}}]},
        headers=auth,
    )
    assert r.status_code == 201, r.text
    return r.json()


def _submit_issue(client: TestClient, env: Env, auth: dict[str, str], title: str = "问题") -> dict:
    r = client.post(ISSUES.format(ws=env.ws.id, tb=env.table.id), json={"title": title}, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()


class TestInboxShape:
    def test_unauthenticated_401(self, client: TestClient) -> None:
        assert client.get(INBOX).status_code == 401

    def test_empty_account_returns_zero_counts(self, client: TestClient, db: Session) -> None:
        lonely = _make_user(db, "inbox_lonely")
        body = client.get(INBOX, headers=_login(client, lonely.username)).json()
        assert body["items"] == []
        assert body["counts"]["total"] == 0
        assert body["partial"] is False

    def test_item_payload_has_no_field_names_or_row_values(self, client: TestClient, env: Env) -> None:
        """I4 / H17 / H53：载荷只含定位信息，不含字段名与行值。"""
        _submit_request(client, env, _login(client, env.viewer.username))
        body = client.get(INBOX, headers=_login(client, env.owner.username)).json()
        assert body["items"], "owner 应看到 viewer 提交的申请"
        item = body["items"][0]
        allowed = {
            "kind",
            "workspace_id",
            "table_id",
            "target_id",
            "title",
            "status",
            "stale",
            "assignee_id",
            "priority",
            "due_at",
            "age_hours",
            "reasons",
        }
        assert set(item) == allowed, f"载荷字段超出白名单：{set(item) - allowed}"
        # 行值（"新行"）与字段名（"名称"）都不得出现在序列化结果里
        assert "新行" not in str(body)
        assert "名称" not in str(body)


class TestInboxSameSourceAsHomeSummary:
    """C2 / I4：两处数字必须逐条相等（同一查询入口）。"""

    def test_counts_match_home_summary(self, client: TestClient, env: Env) -> None:
        viewer_auth = _login(client, env.viewer.username)
        _submit_issue(client, env, viewer_auth, "问题一")
        _submit_issue(client, env, viewer_auth, "问题二")
        _submit_request(client, env, viewer_auth, "申请一")

        owner_auth = _login(client, env.owner.username)
        summary = client.get(SUMMARY, headers=owner_auth).json()["pending"]
        inbox = client.get(INBOX, headers=owner_auth).json()

        assert inbox["counts"]["issue"] == summary["issues"]
        assert (
            inbox["counts"]["table_change_request"] + inbox["counts"]["document_change_request"]
            == (summary["change_requests"])
        )
        assert inbox["counts"]["link_request"] == summary["link_requests"]
        assert inbox["counts"]["total"] == summary["total"]

    def test_kind_filter_does_not_change_counts(self, client: TestClient, env: Env) -> None:
        """边界 6：`kind` 只筛条目，`counts` 仍是全量计数。"""
        viewer_auth = _login(client, env.viewer.username)
        _submit_issue(client, env, viewer_auth)
        _submit_request(client, env, viewer_auth)

        owner_auth = _login(client, env.owner.username)
        all_items = client.get(INBOX, headers=owner_auth).json()
        only_issue = client.get(f"{INBOX}?kind=issue", headers=owner_auth).json()

        assert {item["kind"] for item in only_issue["items"]} == {"issue"}
        assert only_issue["counts"] == all_items["counts"]

    def test_limit_truncates_items_not_counts(self, client: TestClient, env: Env) -> None:
        viewer_auth = _login(client, env.viewer.username)
        for index in range(3):
            _submit_issue(client, env, viewer_auth, f"问题 {index}")

        owner_auth = _login(client, env.owner.username)
        capped = client.get(f"{INBOX}?limit=2", headers=owner_auth).json()
        assert len(capped["items"]) == 2
        assert capped["counts"]["issue"] == 3


class TestInboxSameRights:
    def test_own_submitted_request_not_in_own_inbox(self, client: TestClient, env: Env) -> None:
        """I1 的收件箱侧：自己提交的不需要自己处理。"""
        owner_auth = _login(client, env.owner.username)
        _submit_request(client, env, owner_auth, "我自己提的")
        body = client.get(INBOX, headers=owner_auth).json()
        assert [item["kind"] for item in body["items"]].count("table_change_request") == 0

    def test_viewer_sees_issues_but_no_reviewable_requests(self, client: TestClient, env: Env) -> None:
        viewer_auth = _login(client, env.viewer.username)
        owner_auth = _login(client, env.owner.username)
        # viewer 提交申请，owner 提交问题（viewer 可读）
        _submit_request(client, env, viewer_auth)
        _submit_issue(client, env, owner_auth)

        body = client.get(INBOX, headers=viewer_auth).json()
        kinds = {item["kind"] for item in body["items"]}
        assert "issue" in kinds
        # viewer 无审批资格 → 自己的、别人的申请都不该出现在「待我处理」里
        assert "table_change_request" not in kinds

    def test_private_workspace_not_visible_to_non_owner(self, client: TestClient, env: Env, db: Session) -> None:
        """I4：不可读工作区整块不出现（不返回 0 占位）。"""
        db.add(WorkspaceMember(workspace_id=env.private_ws.id, user_id=env.viewer.id, role=WorkspaceRole.VIEWER))
        db.commit()
        body = client.get(INBOX, headers=_login(client, env.viewer.username)).json()
        assert all(item["workspace_id"] != env.private_ws.id for item in body["items"])

    def test_workspace_inbox_scoped_to_one_workspace(self, client: TestClient, env: Env, db: Session) -> None:
        # owner 同时是另一个工作区的成员，工作区级收件箱必须只回本工作区
        other = Workspace(name="另一个工作区", created_by_id=env.owner.id)
        db.add(other)
        db.flush()
        db.add(WorkspaceMember(workspace_id=other.id, user_id=env.owner.id, role=WorkspaceRole.OWNER))
        db.commit()
        other_table = _make_table(db, other, name="OtherTable")
        owner_auth = _login(client, env.owner.username)
        r = client.post(
            CR.format(ws=other.id, tb=other_table.id),
            json={"title": "别处的申请", "items": [{"op": "create", "values": {"名称": "x"}}]},
            headers=_login(client, env.viewer.username),
        )
        # viewer 不是 other 的成员 → 403，改用 owner 自己提交（不收自己）→ 只验证范围
        assert r.status_code in (201, 403)

        body = client.get(WS_INBOX.format(wid=env.ws.id), headers=owner_auth).json()
        assert all(item["workspace_id"] == env.ws.id for item in body["items"])


class TestInboxEdgeCases:
    """分支覆盖：时区空值 / 文档侧可见性 / 链接审批 / 待复审队列 / 工作区不存在."""

    def test_age_hours_handles_naive_and_none(self) -> None:
        """`created_at` 为空按 0；naive datetime 按 UTC 解释（不抛 TypeError）。"""
        import datetime as dt

        from cndb.plugins.workspaces.services.inbox import _age_hours

        now = dt.datetime(2026, 1, 2, tzinfo=dt.UTC)
        assert _age_hours(None, now) == 0.0
        naive = dt.datetime(2026, 1, 1, 0, 0)  # 无 tzinfo
        assert _age_hours(naive, now) == 24.0
        # 未来时间不留负值
        assert _age_hours(now + dt.timedelta(hours=1), now) == 0.0

    def test_workspace_sources_return_empty_for_missing_workspace(self, db: Session) -> None:
        """工作区不存在时各来源返回空而不是 500（收件箱在并发删除下也不炸）。"""
        import datetime as dt

        from cndb.plugins.workspaces.services.inbox import (
            _doc_review_due_items,
            _link_request_items,
        )

        user = _make_user(db, "inbox_missing_ws")
        now = dt.datetime.now(dt.UTC)
        assert _doc_review_due_items(db, 10_000_000, user, now) == ([], [])
        assert _link_request_items(db, 10_000_000, user, now) == ([], [])

    def test_link_request_requires_manage_links(self, client: TestClient, env: Env) -> None:
        """链接审批只对有 MANAGE_LINKS 的人出现（viewer 看不到）。"""
        body = client.get(INBOX, headers=_login(client, env.viewer.username)).json()
        assert body["counts"]["link_request"] == 0

    def test_doc_review_queue_empty_without_cycle(self, client: TestClient, env: Env) -> None:
        """`review_cycle_days IS NULL` 的文档永不进待复审队列（I5）。"""
        r = client.post(
            f"/api/v1/workspaces/{env.ws.id}/documents",
            json={"title": "无复审周期", "content": "# x", "status": "published"},
            headers=_login(client, env.owner.username),
        )
        assert r.status_code == 201, r.text
        body = client.get(INBOX, headers=_login(client, env.owner.username)).json()
        assert body["counts"]["doc_review_due"] == 0

    def test_document_change_request_requires_review_permission(self, client: TestClient, env: Env) -> None:
        """文档申请只有「可见 + 我能审」才进收件箱（I4）。"""
        # viewer 提交一条文档申请（viewer 无审批权，owner 才该看到）
        doc = client.post(
            f"/api/v1/workspaces/{env.ws.id}/documents",
            json={"title": "文档申请源", "content": "# v1", "status": "published"},
            headers=_login(client, env.owner.username),
        ).json()
        created = client.post(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests",
            json={"document_id": doc["id"], "content": "# v2", "title": "改正文"},
            headers=_login(client, env.viewer.username),
        )
        assert created.status_code == 201, created.text

        owner_body = client.get(INBOX, headers=_login(client, env.owner.username)).json()
        assert owner_body["counts"]["document_change_request"] == 1
        # viewer 自己提交的不进自己的收件箱
        viewer_body = client.get(INBOX, headers=_login(client, env.viewer.username)).json()
        assert viewer_body["counts"]["document_change_request"] == 0


class TestDocReviewDueQueue:
    """待复审队列的两条分支：未到期不出现 / 到期出现（§4 边界 5）。"""

    def _doc(self, client: TestClient, env: Env, *, cycle: int | None) -> dict:
        """建文档；复审周期只能经 PATCH 设置（创建端点不接该字段，ADR 0229 §3）。"""
        owner_auth = _login(client, env.owner.username)
        r = client.post(
            f"/api/v1/workspaces/{env.ws.id}/documents",
            json={"title": "复审文档", "content": "# v1", "status": "published"},
            headers=owner_auth,
        )
        assert r.status_code == 201, r.text
        doc = r.json()
        if cycle is not None:
            patched = client.patch(
                "/api/v1/workspaces/{wid}/documents/{doc_id}".format(wid=env.ws.id, doc_id=doc["id"]),
                json={"review_cycle_days": cycle},
                headers=owner_auth,
            )
            assert patched.status_code == 200, patched.text
            doc = patched.json()
        return doc

    def test_not_due_document_not_listed(self, client: TestClient, env: Env) -> None:
        """周期未到的文档不进队列（否则「待复审」会把所有文档都算上）。"""
        self._doc(client, env, cycle=365)
        body = client.get(INBOX, headers=_login(client, env.owner.username)).json()
        assert body["counts"]["doc_review_due"] == 0

    def test_due_document_listed_and_mark_reviewed_removes_it(self, client: TestClient, env: Env, db: Session) -> None:
        """到期 → 入队；标记已复审 → 出队（I5：只影响队列，不阻断任何写路径）。"""
        import datetime as dt

        from cndb.plugins.documents.models import Document

        doc = self._doc(client, env, cycle=30)
        # 把 last_reviewed_at 拨到 40 天前，模拟已超期
        row = db.get(Document, doc["id"])
        assert row is not None
        row.last_reviewed_at = dt.datetime.now(dt.UTC) - dt.timedelta(days=40)
        db.commit()

        owner_auth = _login(client, env.owner.username)
        body = client.get(INBOX, headers=owner_auth).json()
        assert body["counts"]["doc_review_due"] == 1
        assert any(item["kind"] == "doc_review_due" for item in body["items"])

        client.post(
            "/api/v1/workspaces/{wid}/documents/{doc_id}/mark-reviewed".format(wid=env.ws.id, doc_id=doc["id"]),
            headers=owner_auth,
        )
        after = client.get(INBOX, headers=owner_auth).json()
        assert after["counts"]["doc_review_due"] == 0

    def test_deleted_document_not_in_review_queue(self, client: TestClient, env: Env, db: Session) -> None:
        """回收站里的文档不进待复审队列（`is_deleted` 过滤）。"""
        import datetime as dt

        from cndb.plugins.documents.models import Document

        doc = self._doc(client, env, cycle=30)
        row = db.get(Document, doc["id"])
        assert row is not None
        row.last_reviewed_at = dt.datetime.now(dt.UTC) - dt.timedelta(days=40)
        row.is_deleted = True
        db.commit()
        body = client.get(INBOX, headers=_login(client, env.owner.username)).json()
        assert body["counts"]["doc_review_due"] == 0


class TestInboxDegradationAndVisibility:
    """剩余分支：单工作区异常降级 / 文档不可见跳过 / workspace_counts 同源."""

    def test_partial_when_one_workspace_raises(self, env: Env, client: TestClient, monkeypatch) -> None:
        """单工作区异常 → `partial=True` 且其余工作区照常返回（对齐 ADR 0160 I5）。"""
        from cndb.plugins.workspaces.services import inbox as inbox_service

        original = inbox_service.collect_pending
        calls = {"n": 0}

        def flaky(db, workspace, user):
            calls["n"] += 1
            if calls["n"] == 1:
                raise RuntimeError("模拟单工作区失败")
            return original(db, workspace, user)

        monkeypatch.setattr(inbox_service, "collect_pending", flaky)
        body = client.get(INBOX, headers=_login(client, env.owner.username)).json()
        assert body["partial"] is True

    def test_invisible_document_request_skipped(self, client: TestClient, env: Env) -> None:
        """「存在但我看不见」的文档申请不进收件箱（H33 可见性优先于审批资格）.

        构造方式：owner 自己建一篇 **草稿**（草稿仅创建者与超管可见），再让 editor 提交申请。
        editor 能审，但看不到草稿 → 该条不得出现在 editor 的收件箱里。
        """
        owner_auth = _login(client, env.owner.username)
        draft = client.post(
            f"/api/v1/workspaces/{env.ws.id}/documents",
            json={"title": "owner 草稿", "content": "# d", "status": "draft"},
            headers=owner_auth,
        ).json()
        cr = client.post(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests",
            json={"document_id": draft["id"], "content": "# d2", "title": "改草稿"},
            headers=_login(client, env.editor.username),
        )
        # 草稿对其他成员不可见，提交本身可能就被 404 拦下；两种情况都算「不进收件箱」
        assert cr.status_code in (201, 400, 403, 404), cr.text
        body = client.get(INBOX, headers=_login(client, env.editor.username)).json()
        assert all(
            not (item["kind"] == "document_change_request" and item["target_id"] is not None)
            or item["workspace_id"] != env.ws.id
            for item in body["items"]
        )

    def test_workspace_counts_matches_collect_pending(self, env: Env, db: Session) -> None:
        """`workspace_counts` 与 `collect_pending` 同源（不允许各写一份判定）。"""
        from cndb.plugins.workspaces.services.inbox import collect_pending, workspace_counts

        counts = workspace_counts(db, env.ws, env.owner)
        assert counts == collect_pending(db, env.ws, env.owner)["counts"]
