"""分发与审查（ADR 0229 P1/P2）：不可自审 / 无孤儿 / 指派 / 事件留痕 / 复审队列.

与 `test_inbox.py`（收件箱明细与同源口径）分开：本文件验**写路径**上的四条不变量
（I1 不可自审、I2 无孤儿、I3 审批留痕、I5 复审不阻断），以及指派与复审端点的权限口径。
"""

from __future__ import annotations

import datetime as dt

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from cndb.core.events import CoreEvent
from cndb.plugins.accounts.models import User
from cndb.plugins.change_requests.models import ChangeRequest
from cndb.plugins.tables.models import DataField, DataTable
from cndb.plugins.tables.services.core import ddl
from cndb.plugins.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole

CR = "/api/v1/workspaces/{ws}/tables/{tb}/change-requests"
DOCS = "/api/v1/workspaces/{ws}/documents"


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


class Env:
    def __init__(self, db: Session) -> None:
        self.owner = _make_user(db, "disp_owner")
        self.editor = _make_user(db, "disp_editor")
        self.viewer = _make_user(db, "disp_viewer")

        self.ws = Workspace(name="分发工作区", created_by_id=self.owner.id)
        db.add(self.ws)
        db.flush()
        for user, role in (
            (self.owner, WorkspaceRole.OWNER),
            (self.editor, WorkspaceRole.EDITOR),
            (self.viewer, WorkspaceRole.VIEWER),
        ):
            db.add(WorkspaceMember(workspace_id=self.ws.id, user_id=user.id, role=role))
        db.commit()
        db.refresh(self.ws)

        engine = db.get_bind()
        table = DataTable(workspace_id=self.ws.id, name="DispatchTable", owner_id=self.owner.id)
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
        self.table = table


@pytest.fixture()
def env(db: Session) -> Env:
    return Env(db)


def _submit(client: TestClient, env: Env, auth: dict[str, str], title: str = "申请") -> dict:
    r = client.post(
        CR.format(ws=env.ws.id, tb=env.table.id),
        json={"title": title, "items": [{"op": "create", "values": {"名称": "新行"}}]},
        headers=auth,
    )
    assert r.status_code == 201, r.text
    return r.json()


def _event_rows(db: Session, action: str) -> list[CoreEvent]:
    db.expire_all()
    return list(db.execute(select(CoreEvent).where(CoreEvent.action == action)).scalars())


class TestSelfReviewForbidden:
    """I1 / H87：提交人不得审批自己的申请；`close` 不受限。"""

    def test_submitter_cannot_merge_own_request(self, client: TestClient, env: Env) -> None:
        owner_auth = _login(client, env.owner.username)
        cr = _submit(client, env, owner_auth)
        r = client.post(
            f"{CR.format(ws=env.ws.id, tb=env.table.id)}/{cr['id']}/merge",
            json={"items": [{"item_id": cr["items"][0]["id"], "action": "apply"}], "comment": ""},
            headers=owner_auth,
        )
        assert r.status_code == 403, r.text
        assert r.json()["detail"]["code"] == "self_review_forbidden"

    def test_other_reviewer_can_merge(self, client: TestClient, env: Env) -> None:
        cr = _submit(client, env, _login(client, env.viewer.username))
        editor_auth = _login(client, env.editor.username)
        r = client.post(
            f"{CR.format(ws=env.ws.id, tb=env.table.id)}/{cr['id']}/merge",
            json={"items": [{"item_id": cr["items"][0]["id"], "action": "apply"}], "comment": "ok"},
            headers=editor_auth,
        )
        assert r.status_code == 200, r.text

    def test_submitter_can_still_close_own_request(self, client: TestClient, env: Env) -> None:
        owner_auth = _login(client, env.owner.username)
        cr = _submit(client, env, owner_auth)
        r = client.post(f"{CR.format(ws=env.ws.id, tb=env.table.id)}/{cr['id']}/close", headers=owner_auth)
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "closed"


class TestNoOrphanRequest:
    """I2 / H88：没有「可审且非提交人」的用户时拒绝创建。"""

    def test_create_rejected_when_no_eligible_reviewer(self, client: TestClient, db: Session) -> None:
        solo = _make_user(db, "disp_solo")
        ws = Workspace(name="只有自己的工作区", created_by_id=solo.id)
        db.add(ws)
        db.flush()
        db.add(WorkspaceMember(workspace_id=ws.id, user_id=solo.id, role=WorkspaceRole.OWNER))
        db.commit()
        db.refresh(ws)
        engine = db.get_bind()
        table = DataTable(workspace_id=ws.id, name="SoloTable")
        table.ensure_db_name()
        db.add(table)
        db.flush()
        field = DataField(table_id=table.id, name="名称", field_type="text")
        field.ensure_db_name()
        db.add(field)
        db.commit()
        db.refresh(table)
        ddl.create_table(engine, table)

        r = client.post(
            f"/api/v1/workspaces/{ws.id}/tables/{table.id}/change-requests",
            json={"title": "无人可审", "items": [{"op": "create", "values": {"名称": "x"}}]},
            headers=_login(client, solo.username),
        )
        assert r.status_code == 400, r.text
        assert r.json()["detail"]["code"] == "no_eligible_reviewer"


class TestAssign:
    """指派 / 改派 / 撤销指派（§3）。"""

    def test_assignable_users_ordered_table_owner_first(self, client: TestClient, env: Env) -> None:
        r = client.get(
            f"{CR.format(ws=env.ws.id, tb=env.table.id)}/assignable-users",
            headers=_login(client, env.viewer.username),
        )
        assert r.status_code == 200, r.text
        ids = [item["id"] for item in r.json()["items"]]
        # 表 owner 在首位（派生顺序：表 owner → 字段 owner → 工作区 owner）
        assert ids[0] == env.owner.id

    def test_assign_then_reassign_and_clear(self, client: TestClient, env: Env) -> None:
        cr = _submit(client, env, _login(client, env.viewer.username))
        owner_auth = _login(client, env.owner.username)
        url = f"{CR.format(ws=env.ws.id, tb=env.table.id)}/{cr['id']}/assign"

        r = client.post(url, json={"assignee_id": env.editor.id}, headers=owner_auth)
        assert r.status_code == 200, r.text
        assert r.json()["assignee_id"] == env.editor.id

        r = client.post(url, json={"assignee_id": env.owner.id}, headers=owner_auth)
        assert r.json()["assignee_id"] == env.owner.id

        # null = 撤销指派
        r = client.post(url, json={"assignee_id": None}, headers=owner_auth)
        assert r.json()["assignee_id"] is None

    def test_assign_to_non_candidate_rejected(self, client: TestClient, env: Env, db: Session) -> None:
        stranger = _make_user(db, "disp_stranger")
        cr = _submit(client, env, _login(client, env.viewer.username))
        r = client.post(
            f"{CR.format(ws=env.ws.id, tb=env.table.id)}/{cr['id']}/assign",
            json={"assignee_id": stranger.id},
            headers=_login(client, env.owner.username),
        )
        assert r.status_code == 400, r.text
        assert r.json()["detail"]["code"] == "invalid_assignee"

    def test_viewer_cannot_assign(self, client: TestClient, env: Env) -> None:
        cr = _submit(client, env, _login(client, env.viewer.username))
        r = client.post(
            f"{CR.format(ws=env.ws.id, tb=env.table.id)}/{cr['id']}/assign",
            json={"assignee_id": env.editor.id},
            headers=_login(client, env.viewer.username),
        )
        assert r.status_code == 403, r.text


class TestAuditTrail:
    """I3 / H89：提交 / 指派 / 改派 / merge / close / reopen 各留一条 core_event。"""

    def test_create_assign_merge_close_leave_events(self, client: TestClient, env: Env, db: Session) -> None:
        viewer_auth = _login(client, env.viewer.username)
        owner_auth = _login(client, env.owner.username)
        editor_auth = _login(client, env.editor.username)
        base = CR.format(ws=env.ws.id, tb=env.table.id)

        cr = _submit(client, env, viewer_auth)
        client.post(f"{base}/{cr['id']}/assign", json={"assignee_id": env.editor.id}, headers=owner_auth)
        client.post(f"{base}/{cr['id']}/assign", json={"assignee_id": env.owner.id}, headers=owner_auth)
        client.post(f"{base}/{cr['id']}/close", json={}, headers=owner_auth)
        client.post(f"{base}/{cr['id']}/reopen", headers=owner_auth)
        client.post(
            f"{base}/{cr['id']}/merge",
            json={"items": [{"item_id": cr["items"][0]["id"], "action": "apply"}], "comment": ""},
            headers=editor_auth,
        )

        for action in (
            "change_request.create",
            "change_request.assign",
            "change_request.reassign",
            "change_request.close",
            "change_request.reopen",
            "change_request.merge",
        ):
            assert _event_rows(db, action), f"缺少事件 {action}"

    def test_event_carries_actor_and_target(self, client: TestClient, env: Env, db: Session) -> None:
        cr = _submit(client, env, _login(client, env.viewer.username))
        rows = _event_rows(db, "change_request.create")
        assert rows
        event = rows[-1]
        assert event.actor_id == env.viewer.id
        assert event.target_type == "change_request"
        assert event.target_id == str(cr["id"])


class TestDocumentMaintainer:
    """P2：文档维护责任人 / 复审周期 / 标记已复审（I5）。"""

    def _create_doc(self, client: TestClient, env: Env) -> int:
        r = client.post(
            DOCS.format(ws=env.ws.id),
            # 发布状态：viewer 也要能看到它，否则维护人复审会被可见性挡成 404（H33 优先）
            json={"title": "维护人文档", "content": "# 正文", "status": "published"},
            headers=_login(client, env.owner.username),
        )
        assert r.status_code == 201, r.text
        return r.json()["id"]

    def test_set_maintainer_and_review_cycle(self, client: TestClient, env: Env) -> None:
        doc_id = self._create_doc(client, env)
        owner_auth = _login(client, env.owner.username)
        r = client.patch(
            f"{DOCS.format(ws=env.ws.id)}/{doc_id}",
            json={"maintainer_id": env.editor.id, "review_cycle_days": 90},
            headers=owner_auth,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["maintainer_id"] == env.editor.id
        assert body["review_cycle_days"] == 90

    def test_viewer_cannot_set_maintainer(self, client: TestClient, env: Env) -> None:
        doc_id = self._create_doc(client, env)
        r = client.patch(
            f"{DOCS.format(ws=env.ws.id)}/{doc_id}",
            json={"maintainer_id": env.viewer.id},
            headers=_login(client, env.viewer.username),
        )
        assert r.status_code == 403, r.text

    def test_mark_reviewed_writes_timestamp_and_does_not_touch_content(
        self, client: TestClient, env: Env, db: Session
    ) -> None:
        """I5：复审只写 `last_reviewed_at`，不产生版本、不改正文。"""
        doc_id = self._create_doc(client, env)
        owner_auth = _login(client, env.owner.username)
        before = client.get(f"{DOCS.format(ws=env.ws.id)}/{doc_id}/versions", headers=owner_auth).json()
        r = client.post(f"{DOCS.format(ws=env.ws.id)}/{doc_id}/mark-reviewed", headers=owner_auth)
        assert r.status_code == 200, r.text
        assert r.json()["last_reviewed_at"] is not None
        after = client.get(f"{DOCS.format(ws=env.ws.id)}/{doc_id}/versions", headers=owner_auth).json()
        # 版本数不变（复审不是一次内容修改）
        assert len(after["items"]) == len(before["items"])

    def test_maintainer_can_mark_reviewed(self, client: TestClient, env: Env) -> None:
        """维护人可能只是 viewer，但「我维护的文档我来复审」成立。"""
        doc_id = self._create_doc(client, env)
        owner_auth = _login(client, env.owner.username)
        client.patch(
            f"{DOCS.format(ws=env.ws.id)}/{doc_id}",
            json={"maintainer_id": env.viewer.id},
            headers=owner_auth,
        )
        r = client.post(
            f"{DOCS.format(ws=env.ws.id)}/{doc_id}/mark-reviewed", headers=_login(client, env.viewer.username)
        )
        assert r.status_code == 200, r.text


class TestOverdueSummary:
    def test_overdue_counts_only_open_past_due(self, client: TestClient, env: Env, db: Session) -> None:
        from cndb.plugins.workspaces.services.inbox import overdue_summary

        cr = _submit(client, env, _login(client, env.viewer.username))
        row = db.get(ChangeRequest, cr["id"])
        assert row is not None
        assert overdue_summary(db)["total"] == 0
        row.due_at = dt.datetime.now(dt.UTC) - dt.timedelta(hours=2)
        db.commit()
        summary = overdue_summary(db)
        assert summary["total"] == 1
        assert "超期" in summary["message"]


class TestDocumentAssignAndAssignableUsers:
    """文档侧指派端点与候选列表（P3 前端下拉的后端契约）。"""

    def _doc(self, client: TestClient, env: Env) -> int:
        r = client.post(
            DOCS.format(ws=env.ws.id),
            json={"title": "指派文档", "content": "# v1", "status": "published"},
            headers=_login(client, env.owner.username),
        )
        assert r.status_code == 201, r.text
        return r.json()["id"]

    def test_assignable_users_lists_maintainer_first(self, client: TestClient, env: Env) -> None:
        doc_id = self._doc(client, env)
        owner_auth = _login(client, env.owner.username)
        # 维护人设为 editor → 候选中 editor 排在创建人（owner）之前
        client.patch(
            f"{DOCS.format(ws=env.ws.id)}/{doc_id}",
            json={"maintainer_id": env.editor.id},
            headers=owner_auth,
        )
        r = client.get(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests/assignable-users",
            params={"document_id": doc_id},
            headers=owner_auth,
        )
        assert r.status_code == 200, r.text
        ids = [item["id"] for item in r.json()["items"]]
        assert ids[0] == env.editor.id, ids
        assert env.owner.id in ids

    def test_assign_document_request(self, client: TestClient, env: Env) -> None:
        doc_id = self._doc(client, env)
        created = client.post(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests",
            json={"document_id": doc_id, "content": "# v2", "title": "改正文"},
            headers=_login(client, env.viewer.username),
        )
        assert created.status_code == 201, created.text
        cr_id = created.json()["id"]

        owner_auth = _login(client, env.owner.username)
        # 文档侧候选 = 维护人 → 创建人 → 工作区 owner；editor 不是 owner，
        # 需要先被设为维护人才可指派（这正是「派生顺序」的语义）
        client.patch(
            f"{DOCS.format(ws=env.ws.id)}/{doc_id}",
            json={"maintainer_id": env.editor.id},
            headers=owner_auth,
        )
        r = client.post(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests/{cr_id}/assign",
            json={"assignee_id": env.editor.id},
            headers=owner_auth,
        )
        assert r.status_code == 200, r.text
        assert r.json()["assignee_id"] == env.editor.id
        assert r.json()["priority"] == "normal"

        # 撤销指派
        r = client.post(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests/{cr_id}/assign",
            json={"assignee_id": None},
            headers=owner_auth,
        )
        assert r.json()["assignee_id"] is None


class TestInboxOverdueTick:
    """`ops tick --task inbox.overdue`：超期时写一条聚合事件，无超期不写。"""

    def _ctx(self, db: Session):
        import argparse

        from cndb.cli.ops.registry import TaskContext

        return TaskContext(db=db, args=argparse.Namespace(stage="tick", write=True, limit=200))

    def test_tick_writes_event_only_when_overdue(self, client: TestClient, env: Env, db: Session) -> None:
        from cndb.cli.ops.tasks.tick import tick_inbox_overdue

        result = tick_inbox_overdue(self._ctx(db))
        assert result["total"] == 0
        assert not _event_rows(db, "inbox.overdue")

        cr = _submit(client, env, _login(client, env.viewer.username))
        row = db.get(ChangeRequest, cr["id"])
        assert row is not None
        row.due_at = dt.datetime.now(dt.UTC) - dt.timedelta(days=1)
        db.commit()

        result = tick_inbox_overdue(self._ctx(db))
        assert result["total"] == 1
        assert "超期" in result["message"]
        assert _event_rows(db, "inbox.overdue")


class TestDocumentDispatchGuards:
    """文档侧指派 / 自审的负向分支（与表侧同口径，逐条钉住）。"""

    def _doc_and_request(self, client: TestClient, env: Env) -> tuple[int, int]:
        doc = client.post(
            DOCS.format(ws=env.ws.id),
            json={"title": "守卫文档", "content": "# v1", "status": "published"},
            headers=_login(client, env.owner.username),
        ).json()
        created = client.post(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests",
            json={"document_id": doc["id"], "content": "# v2", "title": "改正文"},
            headers=_login(client, env.viewer.username),
        )
        assert created.status_code == 201, created.text
        return doc["id"], created.json()["id"]

    def test_document_self_review_forbidden(self, client: TestClient, env: Env) -> None:
        """I1：文档侧也不能审批自己提交的申请（403 self_review_forbidden）。"""
        doc = client.post(
            DOCS.format(ws=env.ws.id),
            json={"title": "自审文档", "content": "# v1", "status": "published"},
            headers=_login(client, env.owner.username),
        ).json()
        owner_auth = _login(client, env.owner.username)
        cr = client.post(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests",
            json={"document_id": doc["id"], "content": "# v2", "title": "自己改"},
            headers=owner_auth,
        )
        assert cr.status_code == 201, cr.text
        r = client.post(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests/{cr.json()['id']}/merge",
            json={},
            headers=owner_auth,
        )
        assert r.status_code == 403, r.text
        assert r.json()["code"] == "self_review_forbidden"

    def test_assign_non_candidate_rejected(self, client: TestClient, env: Env, db: Session) -> None:
        _doc_id, cr_id = self._doc_and_request(client, env)
        stranger = _make_user(db, "doc_dispatch_stranger")
        r = client.post(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests/{cr_id}/assign",
            json={"assignee_id": stranger.id},
            headers=_login(client, env.owner.username),
        )
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "invalid_assignee"

    def test_viewer_cannot_assign_document_request(self, client: TestClient, env: Env) -> None:
        _doc_id, cr_id = self._doc_and_request(client, env)
        r = client.post(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests/{cr_id}/assign",
            json={"assignee_id": env.editor.id},
            headers=_login(client, env.viewer.username),
        )
        assert r.status_code == 403, r.text

    def test_assign_closed_request_conflicts(self, client: TestClient, env: Env) -> None:
        """非 open 的申请不允许指派（409）。"""
        _doc_id, cr_id = self._doc_and_request(client, env)
        owner_auth = _login(client, env.owner.username)
        client.post(f"/api/v1/workspaces/{env.ws.id}/document-change-requests/{cr_id}/close", headers=owner_auth)
        r = client.post(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests/{cr_id}/assign",
            json={"assignee_id": env.owner.id},
            headers=owner_auth,
        )
        assert r.status_code == 409, r.text

    def test_assignable_users_missing_document_404(self, client: TestClient, env: Env) -> None:
        r = client.get(
            f"/api/v1/workspaces/{env.ws.id}/document-change-requests/assignable-users",
            params={"document_id": 10_000_000},
            headers=_login(client, env.owner.username),
        )
        assert r.status_code == 404, r.text
