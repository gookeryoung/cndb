"""团队「迁入工作区」接口层与判定层单测（ADR 0239 P0）.

覆盖的不变量：

- **I1 迁入即改归属**：只改 `team_id`，工作区 id / 成员 / 表 / 文档 / 模块 / 可见性不变；
- **I2 权限不放大**：迁入不新增成员、不改可见性；团队管理员迁入后仍读不到数据；
- **I3 双主体同意**：目标团队 `owner`/`admin` 且源工作区 owner，四条反例各自 403 / 404；
- **I4 策略可拦不静默改**：`allowed_modules` 越界 400 且不裁剪工作区模块；
- 候选只回「本人为 owner 且不属于本团队」的工作区（C3）。
"""

from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from cndb.plugins.accounts.models import User
from cndb.plugins.workspaces.models import Team, TeamMember, TeamRole, Workspace, WorkspaceMember, WorkspaceRole

TEAMS = "/api/v1/teams"
WORKSPACES = "/api/v1/workspaces"


def _login(client: TestClient, username: str) -> dict[str, str]:
    r = client.post("/api/v1/accounts/auth/login", json={"login": username, "password": "passw0rd"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _make_user(db: Session, username: str) -> User:
    u = User(username=username, nickname=username)
    u.set_password("passw0rd")
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


class Env:
    """目标团队（owner / admin）+ 源个人工作区（owner）+ 另一个团队（owner）+ 局外人."""

    def __init__(self, db: Session) -> None:
        self.target_owner = _make_user(db, "imp_target_owner")
        self.target_admin = _make_user(db, "imp_target_admin")
        self.member = _make_user(db, "imp_member")
        self.outsider = _make_user(db, "imp_outsider")

        self.team = Team(
            name="目标团队", slug="imp-target", description="", policy={}, created_by_id=self.target_owner.id
        )
        self.source_team = Team(
            name="源团队", slug="imp-source", description="", policy={}, created_by_id=self.target_owner.id
        )
        db.add_all([self.team, self.source_team])
        db.flush()
        db.add(TeamMember(team_id=self.team.id, user_id=self.target_owner.id, role=TeamRole.OWNER))
        db.add(TeamMember(team_id=self.team.id, user_id=self.target_admin.id, role=TeamRole.ADMIN))
        db.add(TeamMember(team_id=self.team.id, user_id=self.member.id, role=TeamRole.MEMBER))
        db.add(TeamMember(team_id=self.source_team.id, user_id=self.target_owner.id, role=TeamRole.OWNER))

        # 个人工作区（源 owner = target_owner，个人工作区 = team_id 为空）
        self.personal = Workspace(name="个人工作区", created_by_id=self.target_owner.id)
        # 已属源团队的工作区
        self.in_source_team = Workspace(
            name="源团队工作区", created_by_id=self.target_owner.id, team_id=self.source_team.id
        )
        # 已属目标团队（应被候选排除）
        self.already_in_target = Workspace(
            name="已在目标团队", created_by_id=self.target_owner.id, team_id=self.team.id
        )
        # 别人拥有的工作区（跨主体）
        self.foreign = Workspace(name="别人的工作区", created_by_id=self.member.id)
        db.add_all([self.personal, self.in_source_team, self.already_in_target, self.foreign])
        db.flush()
        for ws in (self.personal, self.in_source_team, self.already_in_target):
            db.add(WorkspaceMember(workspace_id=ws.id, user_id=self.target_owner.id, role=WorkspaceRole.OWNER))
        db.add(WorkspaceMember(workspace_id=self.foreign.id, user_id=self.member.id, role=WorkspaceRole.OWNER))
        db.commit()
        for row in (
            self.team,
            self.source_team,
            self.personal,
            self.in_source_team,
            self.already_in_target,
            self.foreign,
        ):
            db.refresh(row)


class TestCandidates:
    def test_candidates_exclude_target_team_and_keep_own_workspaces(self, client, db):
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        r = client.get(f"{TEAMS}/{env.team.id}/imports/candidates", headers=auth)
        assert r.status_code == 200, r.text
        names = {item["name"] for item in r.json()}
        assert names == {"个人工作区", "源团队工作区"}
        # 已在目标团队的不出现；别人拥有的不出现
        assert "已在目标团队" not in names and "别人的工作区" not in names
        # 带来源团队信息，便于弹窗标注「从哪个团队迁来」
        personal = next(item for item in r.json() if item["name"] == "个人工作区")
        assert personal["team"] is None
        from_source = next(item for item in r.json() if item["name"] == "源团队工作区")
        assert from_source["team"]["name"] == "源团队"

    def test_candidates_support_name_search(self, client, db):
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        r = client.get(f"{TEAMS}/{env.team.id}/imports/candidates", params={"q": "源团队"}, headers=auth)
        assert r.status_code == 200, r.text
        assert [item["name"] for item in r.json()] == ["源团队工作区"]

    def test_candidates_hide_unknown_team(self, client, db):
        env = Env(db)
        auth = _login(client, env.outsider.username)
        assert client.get(f"{TEAMS}/{env.team.id}/imports/candidates", headers=auth).status_code == 404


class TestPreview:
    def test_preview_is_read_only_and_reports_effective_read(self, client, db):
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        r = client.get(f"{TEAMS}/{env.team.id}/imports/preview", params={"workspace_id": env.personal.id}, headers=auth)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["workspace"]["id"] == env.personal.id
        assert body["source_team"] is None
        assert body["effective_read"] == {"role": None, "source": None}
        assert body["modules_blocked"] == []
        # 只读：预检不得改归属
        db.expire_all()
        assert db.get(Workspace, env.personal.id).team_id is None

    def test_preview_public_workspace_grants_viewer(self, client, db):
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        db.query(Workspace).filter(Workspace.id == env.personal.id).update({"visibility": "public"})
        db.commit()
        r = client.get(f"{TEAMS}/{env.team.id}/imports/preview", params={"workspace_id": env.personal.id}, headers=auth)
        assert r.status_code == 200, r.text
        assert r.json()["effective_read"] == {"role": "viewer", "source": "workspace_public"}
        assert any("团队成员" in w for w in r.json()["warnings"])

    def test_preview_private_workspace_grants_nothing(self, client, db):
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        db.query(Workspace).filter(Workspace.id == env.personal.id).update({"visibility": "private"})
        db.commit()
        r = client.get(f"{TEAMS}/{env.team.id}/imports/preview", params={"workspace_id": env.personal.id}, headers=auth)
        assert r.status_code == 200, r.text
        assert r.json()["effective_read"] == {"role": None, "source": None}

    def test_preview_team_policy_default_role(self, client, db):
        env = Env(db)
        owner_auth = _login(client, env.target_owner.username)
        client.patch(
            f"{TEAMS}/{env.team.id}", json={"policy": {"default_workspace_role": "editor"}}, headers=owner_auth
        )
        r = client.get(
            f"{TEAMS}/{env.team.id}/imports/preview", params={"workspace_id": env.personal.id}, headers=owner_auth
        )
        assert r.status_code == 200, r.text
        assert r.json()["effective_read"] == {"role": "editor", "source": "team_default:editor"}

    def test_preview_already_in_team_is_400(self, client, db):
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        r = client.get(
            f"{TEAMS}/{env.team.id}/imports/preview", params={"workspace_id": env.already_in_target.id}, headers=auth
        )
        assert r.status_code == 400, r.text
        assert "已属于团队" in r.json()["detail"]

    def test_preview_unknown_workspace_is_404(self, client, db):
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        r = client.get(f"{TEAMS}/{env.team.id}/imports/preview", params={"workspace_id": 999999}, headers=auth)
        assert r.status_code == 404


class TestImport:
    def test_import_personal_workspace_keeps_everything(self, client, db):
        """I1：只改归属，id / 成员 / 模块 / 可见性 / 名称全部不变。"""
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        before = {
            "id": env.personal.id,
            "name": env.personal.name,
            "visibility": env.personal.visibility,
            "modules": list(env.personal.modules),
        }
        r = client.post(
            f"{TEAMS}/{env.team.id}/imports/workspaces", json={"workspace_id": env.personal.id}, headers=auth
        )
        assert r.status_code == 201, r.text
        body = r.json()
        assert body["workspace"]["id"] == before["id"]
        assert body["workspace"]["name"] == before["name"]
        assert body["target_team"]["id"] == env.team.id
        assert body["source_team"] is None

        db.expire_all()
        ws = db.get(Workspace, before["id"])
        assert ws.team_id == env.team.id
        assert ws.name == before["name"]
        assert ws.visibility == before["visibility"]
        assert list(ws.modules) == before["modules"]
        # I2：不新增成员（仍只有原 owner 一条）
        members = db.query(WorkspaceMember).filter(WorkspaceMember.workspace_id == ws.id).all()
        assert [m.user_id for m in members] == [env.target_owner.id]

    def test_import_from_another_team(self, client, db):
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        r = client.post(
            f"{TEAMS}/{env.team.id}/imports/workspaces", json={"workspace_id": env.in_source_team.id}, headers=auth
        )
        assert r.status_code == 201, r.text
        assert r.json()["source_team"]["id"] == env.source_team.id
        assert r.json()["target_team"]["id"] == env.team.id
        db.expire_all()
        assert db.get(Workspace, env.in_source_team.id).team_id == env.team.id

    def test_import_is_visible_in_team_list_immediately(self, client, db):
        """C8：迁入后团队工作区列表与 `?team_id=` 过滤立即一致（缓存已失效）。"""
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        # 先读一次，把列表缓存写热
        assert client.get(f"{TEAMS}/{env.team.id}/workspaces", headers=auth).status_code == 200
        assert client.get(WORKSPACES, params={"team_id": env.team.id}, headers=auth).status_code == 200

        r = client.post(
            f"{TEAMS}/{env.team.id}/imports/workspaces", json={"workspace_id": env.personal.id}, headers=auth
        )
        assert r.status_code == 201, r.text

        team_ids = {item["id"] for item in client.get(f"{TEAMS}/{env.team.id}/workspaces", headers=auth).json()}
        listed_ids = {
            item["id"] for item in client.get(WORKSPACES, params={"team_id": env.team.id}, headers=auth).json()
        }
        assert env.personal.id in team_ids
        assert env.personal.id in listed_ids

    def test_import_emits_event(self, client, db):
        from cndb.core.events import CoreEvent

        env = Env(db)
        auth = _login(client, env.target_owner.username)
        r = client.post(
            f"{TEAMS}/{env.team.id}/imports/workspaces", json={"workspace_id": env.personal.id}, headers=auth
        )
        assert r.status_code == 201, r.text
        db.expire_all()
        event = (
            db.query(CoreEvent)
            .filter(CoreEvent.action == "team.workspace_import")
            .order_by(CoreEvent.id.desc())
            .first()
        )
        assert event is not None
        assert event.detail["workspace_id"] == env.personal.id
        assert event.detail["target_team_id"] == env.team.id
        # H38：detail 不落工作区内容
        assert "name" not in event.detail

    def test_import_already_in_team_is_400(self, client, db):
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        r = client.post(
            f"{TEAMS}/{env.team.id}/imports/workspaces", json={"workspace_id": env.already_in_target.id}, headers=auth
        )
        assert r.status_code == 400, r.text

    def test_import_admin_of_team_can_import_own_workspace(self, client, db):
        """I3 正向：团队 admin + 自己拥有的工作区 → 允许。"""
        env = Env(db)
        db.flush()
        own = Workspace(name="admin 自己的工作区", created_by_id=env.target_admin.id)
        db.add(own)
        db.flush()
        db.add(WorkspaceMember(workspace_id=own.id, user_id=env.target_admin.id, role=WorkspaceRole.OWNER))
        db.commit()
        auth = _login(client, env.target_admin.username)
        r = client.post(f"{TEAMS}/{env.team.id}/imports/workspaces", json={"workspace_id": own.id}, headers=auth)
        assert r.status_code == 201, r.text


class TestImportPermissions:
    """I3 四条反例：缺任一侧都不允许。"""

    def test_outsider_not_in_team_is_404(self, client, db):
        env = Env(db)
        auth = _login(client, env.outsider.username)
        r = client.post(
            f"{TEAMS}/{env.team.id}/imports/workspaces", json={"workspace_id": env.foreign.id}, headers=auth
        )
        assert r.status_code == 404, r.text

    def test_plain_member_cannot_import(self, client, db):
        """团队成员但非 owner / admin → 403（团队管理面不足）。"""
        env = Env(db)
        own = Workspace(name="member 自己的工作区", created_by_id=env.member.id)
        db.add(own)
        db.flush()
        db.add(WorkspaceMember(workspace_id=own.id, user_id=env.member.id, role=WorkspaceRole.OWNER))
        db.commit()
        auth = _login(client, env.member.username)
        r = client.post(f"{TEAMS}/{env.team.id}/imports/workspaces", json={"workspace_id": own.id}, headers=auth)
        assert r.status_code == 403, r.text
        assert "团队" in r.json()["detail"]

    def test_team_admin_cannot_import_someone_elses_workspace(self, client, db):
        """跨主体：团队 admin 不是源工作区 owner → 403，文案给出处置路径（C10）。"""
        env = Env(db)
        admin_as_member = WorkspaceMember(
            workspace_id=env.foreign.id, user_id=env.target_admin.id, role=WorkspaceRole.EDITOR
        )
        db.add(admin_as_member)
        db.commit()
        auth = _login(client, env.target_admin.username)
        r = client.post(
            f"{TEAMS}/{env.team.id}/imports/workspaces", json={"workspace_id": env.foreign.id}, headers=auth
        )
        assert r.status_code == 403, r.text
        detail = r.json()["detail"]
        assert "所有者" in detail
        assert "转让" in detail

    def test_viewer_of_workspace_cannot_import(self, client, db):
        env = Env(db)
        db.add(WorkspaceMember(workspace_id=env.foreign.id, user_id=env.target_owner.id, role=WorkspaceRole.VIEWER))
        db.commit()
        auth = _login(client, env.target_owner.username)
        r = client.post(
            f"{TEAMS}/{env.team.id}/imports/workspaces", json={"workspace_id": env.foreign.id}, headers=auth
        )
        assert r.status_code == 403, r.text


class TestImportPolicy:
    def test_allowed_modules_blocks_import_without_trimming(self, client, db):
        """I4：策略越界 400 并列出模块，工作区 modules 不被静默裁剪。"""
        env = Env(db)
        owner_auth = _login(client, env.target_owner.username)
        r = client.patch(f"{TEAMS}/{env.team.id}", json={"policy": {"allowed_modules": ["tables"]}}, headers=owner_auth)
        assert r.status_code == 200, r.text

        r = client.post(
            f"{TEAMS}/{env.team.id}/imports/workspaces", json={"workspace_id": env.personal.id}, headers=owner_auth
        )
        assert r.status_code == 400, r.text
        assert "documents" in r.json()["detail"]

        db.expire_all()
        ws = db.get(Workspace, env.personal.id)
        assert ws.team_id is None  # 未迁入
        assert "documents" in list(ws.modules)  # 未裁剪

    def test_preview_reports_blocked_modules(self, client, db):
        env = Env(db)
        owner_auth = _login(client, env.target_owner.username)
        client.patch(f"{TEAMS}/{env.team.id}", json={"policy": {"allowed_modules": ["tables"]}}, headers=owner_auth)
        r = client.get(
            f"{TEAMS}/{env.team.id}/imports/preview", params={"workspace_id": env.personal.id}, headers=owner_auth
        )
        assert r.status_code == 200, r.text
        assert r.json()["modules_blocked"] == ["documents"]
        assert any("不允许这些模块" in w for w in r.json()["warnings"])


class TestPatchTeamIdUnchanged:
    """ADR 0239 D3：PATCH 路径语义不变（服务函数抽取不破行为）。"""

    def test_patch_still_moves_workspace(self, client, db):
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        r = client.patch(f"{WORKSPACES}/{env.personal.id}", json={"team_id": env.team.id}, headers=auth)
        assert r.status_code == 200, r.text
        assert r.json()["team_id"] == env.team.id

    def test_patch_still_rejects_foreign_team(self, client, db):
        env = Env(db)
        other = Team(name="别人的团队", slug="imp-other", description="", policy={}, created_by_id=env.outsider.id)
        db.add(other)
        db.flush()
        db.add(TeamMember(team_id=other.id, user_id=env.outsider.id, role=TeamRole.OWNER))
        db.commit()
        auth = _login(client, env.target_owner.username)
        r = client.patch(f"{WORKSPACES}/{env.personal.id}", json={"team_id": other.id}, headers=auth)
        assert r.status_code == 403, r.text

    def test_patch_still_rejects_policy_blocked_modules(self, client, db):
        env = Env(db)
        auth = _login(client, env.target_owner.username)
        client.patch(f"{TEAMS}/{env.team.id}", json={"policy": {"allowed_modules": ["tables"]}}, headers=auth)
        r = client.patch(f"{WORKSPACES}/{env.personal.id}", json={"team_id": env.team.id}, headers=auth)
        assert r.status_code == 400, r.text
