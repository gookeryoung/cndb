"""团队「迁入工作区」的唯一判定与落库入口（ADR 0239 P0）.

「迁入」= 把**既有工作区**的团队归属（``Workspace.team_id``）从「个人 / 另一个团队」
改为目标团队：只改一列，工作区 id、成员、表 / 文档 / 版本 / 附件、配额、可见性、
模块一律原样保留（I1：不复制、不重建、不走归档导入）。

三条硬口径（ADR 0239 I1–I5）：

- **I1 迁入即改归属**：只写 ``team_id``（与 ``updated_at``），不触碰任何子表；
- **I2 权限不放大**：不新增工作区成员、不改 ``visibility``；团队成员可见性仍完全由
  ``resolve_capabilities`` 与既有可见性 / 团队策略决定（H49 / H50 不变）；
- **I3 双主体同意**：目标团队 ``owner``/``admin`` **且** 源工作区所有者
  （``DELETE_WORKSPACE`` 能力位）同时成立，任一侧都不能单方面拉 / 被拉。

判定复用既有函数，不另写一套：团队侧 ``require_team_role``、工作区侧
``require_capability``、策略侧 ``ensure_modules_allowed``。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from cndb.core.errors import PermissionDeniedError
from cndb.core.events import record_event
from cndb.plugins.workspaces.models import (
    MODULE_LABELS,
    Team,
    TeamRole,
    Workspace,
    WorkspaceMember,
    WorkspaceRole,
    WorkspaceVisibility,
)
from cndb.plugins.workspaces.permissions import (
    WorkspaceCapability,
    resolve_capabilities,
)
from cndb.plugins.workspaces.services.teams import (
    ensure_modules_allowed,
    require_team_role,
    team_policy_for,
)

if TYPE_CHECKING:
    from cndb.plugins.accounts.models import User

#: 事件动作（``team.*``，与 ADR 0153 P2 团队事件同域）
ACTION_TEAM_WORKSPACE_IMPORT = "team.workspace_import"


@dataclass
class EffectiveRead:
    """迁入后「团队成员（且非工作区成员）」能拿到的数据面（I2 / C7）.

    只按 **可见性 + 团队策略** 推导，**不查成员行**——否则会把「操作者本人在源工作区的
    成员角色」误当成「团队成员可读」的理由，弹窗上就会给出错误承诺。
    """

    role: str | None
    source: str | None

    def to_payload(self) -> dict[str, Any]:
        return {"role": self.role, "source": self.source}


@dataclass
class TeamImportPreview:
    """预检结果（只读，不写库、不写缓存、不写事件）."""

    workspace: Workspace
    source_team: Team | None
    target_team: Team
    modules_blocked: list[str] = field(default_factory=list)
    effective_read: EffectiveRead = field(default_factory=lambda: EffectiveRead(None, None))
    warnings: list[str] = field(default_factory=list)


def _team_brief(team: Team | None) -> dict[str, Any] | None:
    if team is None:
        return None
    return {"id": team.id, "name": team.name, "slug": team.slug}


def effective_read_for(workspace: Workspace, team: Team) -> EffectiveRead:
    """按「可见性 + 团队策略」推导团队成员的数据面（不看成员行，见 :class:`EffectiveRead`）."""
    visibility = workspace.visibility
    if visibility is WorkspaceVisibility.PRIVATE:
        # 私有工作区只对所有者开放（ADR 0153 D6），迁入不放宽
        return EffectiveRead(None, None)
    if visibility is WorkspaceVisibility.PUBLIC:
        return EffectiveRead(WorkspaceRole.VIEWER.value, "workspace_public")
    default_role = team_policy_for(team).get("default_workspace_role")
    if isinstance(default_role, str) and default_role in {WorkspaceRole.VIEWER.value, WorkspaceRole.EDITOR.value}:
        return EffectiveRead(default_role, f"team_default:{default_role}")
    return EffectiveRead(None, None)


def _blocked_modules(workspace: Workspace, team: Team) -> list[str]:
    """团队策略不允许但工作区已启用的模块（**不裁剪**，交给调用方决定是否报错）."""
    policy = team_policy_for(team)
    allowed = policy.get("allowed_modules")
    if not isinstance(allowed, list):
        return []
    return [m for m in (workspace.modules or []) if m not in allowed]


def list_import_candidates(
    db: Session,
    team: Team,
    user: User,
    *,
    q: str = "",
    limit: int = 200,
) -> list[dict[str, Any]]:
    """候选工作区：本人为 owner 且不属于目标团队的工作区（C3）.

    只回「本人有权处置的工作区」，不枚举无权工作区、不返回占位（同 ADR 0153 I6 口径）。
    """
    stmt = (
        db.query(Workspace)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .filter(
            WorkspaceMember.user_id == user.id,
            WorkspaceMember.role == WorkspaceRole.OWNER,
            or_(Workspace.team_id.is_(None), Workspace.team_id != team.id),
        )
    )
    keyword = q.strip()
    if keyword:
        stmt = stmt.filter(Workspace.name.icontains(keyword))
    rows = stmt.order_by(Workspace.updated_at.desc(), Workspace.id.desc()).limit(limit).all()
    if not rows:
        return []

    ws_ids = [ws.id for ws in rows]
    member_counts: dict[int, int] = {
        int(row[0]): int(row[1])
        for row in (
            db.query(WorkspaceMember.workspace_id, func.count(WorkspaceMember.id))
            .filter(WorkspaceMember.workspace_id.in_(ws_ids))
            .group_by(WorkspaceMember.workspace_id)
            .all()
        )
    }
    team_ids = {ws.team_id for ws in rows if ws.team_id}
    teams: dict[int, Team] = {}
    if team_ids:
        teams = {t.id: t for t in db.query(Team).filter(Team.id.in_(team_ids)).all()}

    return [
        {
            "id": ws.id,
            "name": ws.name,
            "visibility": ws.visibility,
            "modules": list(ws.modules or []),
            "member_count": member_counts.get(ws.id, 0),
            "team": _team_brief(teams.get(ws.team_id) if ws.team_id else None),
            "updated_at": ws.updated_at,
        }
        for ws in rows
    ]


def require_can_import(db: Session, team: Team, workspace: Workspace, user: User) -> None:
    """I3 双条件校验（预检与执行共用，避免两条路径漂移）.

    1. 目标团队 ``owner`` / ``admin``（非团队成员按 404，不泄露团队存在性）；
    2. 源工作区 ``DELETE_WORKSPACE``（仅工作区所有者本人，ADR 0161 D3）；
       不满足时给出正确处置路径（C10：本期不做跨主体申请-批准）。
    """
    require_team_role(
        db,
        team,
        user,
        TeamRole.ADMIN,
        requirement="仅团队所有者或管理员可迁入工作区",
    )
    caps = resolve_capabilities(user, workspace, db)
    if not caps.allows(WorkspaceCapability.DELETE_WORKSPACE):
        raise _cross_subject_denied(db, workspace, team)


def _ensure_not_already_in_team(team: Team, workspace: Workspace) -> None:
    if workspace.team_id == team.id:
        from fastapi import HTTPException, status

        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"工作区「{workspace.name}」已属于团队「{team.name}」",
        )


def preview_import(db: Session, team: Team, workspace: Workspace, user: User) -> TeamImportPreview:
    """预检：权限 + 已在目标团队 + 策略拦截 + 迁入后可见范围（只读，不写任何东西）."""
    require_can_import(db, team, workspace, user)
    _ensure_not_already_in_team(team, workspace)

    blocked = _blocked_modules(workspace, team)
    warnings: list[str] = []
    if blocked:
        labels = "、".join(MODULE_LABELS.get(m, m) for m in blocked)
        warnings.append(f"目标团队策略不允许这些模块：{labels}；迁入将被拒绝，需先在团队策略中放开或关闭这些模块")
    effective = effective_read_for(workspace, team)
    if effective.role is not None:
        warnings.append(
            f"迁入后团队成员（非工作区成员）将获得{_role_label(effective.role)}权限，来源：{effective.source}"
        )
    else:
        warnings.append("迁入后团队成员（非工作区成员）不会获得数据访问权限")

    source_team = db.get(Team, workspace.team_id) if workspace.team_id else None
    return TeamImportPreview(
        workspace=workspace,
        source_team=source_team,
        target_team=team,
        modules_blocked=blocked,
        effective_read=effective,
        warnings=warnings,
    )


def _role_label(role: str) -> str:
    from cndb.plugins.workspaces.models import WORKSPACE_ROLE_LABELS

    return WORKSPACE_ROLE_LABELS.get(role, role)


@dataclass
class TeamImportResult:
    """迁入结果（由路由层转换为响应模型）."""

    workspace: Workspace
    source_team: Team | None
    target_team: Team
    effective_read: EffectiveRead
    warnings: list[str] = field(default_factory=list)


def import_workspace_into_team(db: Session, team: Team, workspace: Workspace, user: User) -> TeamImportResult:
    """执行迁入：双条件校验 → 策略校验 → 只改 ``team_id`` → 事件 → 提交（I1 / I3 / I4）."""
    preview = preview_import(db, team, workspace, user)
    # 策略越界直接 400 并列出模块，**不静默裁剪**工作区模块（I4）
    ensure_modules_allowed(team_policy_for(team), list(workspace.modules or []))

    source_team = preview.source_team
    workspace.team_id = team.id
    record_event(
        db,
        ACTION_TEAM_WORKSPACE_IMPORT,
        summary=(
            f"把工作区「{workspace.name}」迁入团队「{team.name}」"
            + (f"（来自团队「{source_team.name}」）" if source_team is not None else "（来自个人工作区）")
        ),
        target_type="workspace",
        target_id=workspace.id,
        workspace_id=workspace.id,
        actor_id=user.id,
        actor_name=user.nickname or user.username,
        # H38：detail 只放定位信息，不落工作区内容
        detail={
            "workspace_id": workspace.id,
            "source_team_id": source_team.id if source_team is not None else None,
            "target_team_id": team.id,
            "effective_read": preview.effective_read.to_payload(),
        },
        commit=False,
    )
    db.commit()
    db.refresh(workspace)
    return TeamImportResult(
        workspace=workspace,
        source_team=source_team,
        target_team=team,
        effective_read=preview.effective_read,
        warnings=preview.warnings,
    )


def attach_workspace_to_team(
    db: Session,
    workspace: Workspace,
    team_id: int | None,
    user: User,
    *,
    modules: list[str] | None = None,
) -> None:
    """``PATCH /workspaces/{wid}`` 的归属校验序列（唯一实现，迁入端点与 PATCH 共用）.

    只做校验、不改字段：目标团队存在（404）→ 调用者是目标团队成员（403）→
    策略允许模块（400）。工作区级 owner 门控由调用方先做（ADR 0161 D3）。
    """
    if team_id is None:
        return
    from cndb.plugins.workspaces.routers.deps import _require_team_for_workspace

    target_team = _require_team_for_workspace(db, team_id, user, requirement="仅目标团队成员可把工作区迁入该团队")
    if target_team is None:  # pragma: no cover - team_id 非 None 时不会返回 None
        return
    ensure_modules_allowed(team_policy_for(target_team), modules or list(workspace.modules or []))


def _cross_subject_denied(db: Session, workspace: Workspace, team: Team) -> PermissionDeniedError:
    """跨主体迁入的 403（源 owner 不是调用者）：把正确处置路径写进文案（C10 / 边界 §4.3）."""
    from cndb.plugins.workspaces.permissions import get_workspace_owner_display_name

    owner_name = get_workspace_owner_display_name(db, workspace) or "该工作区所有者"
    return PermissionDeniedError(
        f"仅工作区所有者本人可把工作区「{workspace.name}」迁入团队（当前所有者：【{owner_name}】）。"
        f"可请所有者自行迁入团队「{team.name}」，或先在工作区设置中把所有权转让给你"
    )


__all__ = [
    "ACTION_TEAM_WORKSPACE_IMPORT",
    "EffectiveRead",
    "TeamImportPreview",
    "TeamImportResult",
    "attach_workspace_to_team",
    "effective_read_for",
    "import_workspace_into_team",
    "list_import_candidates",
    "preview_import",
    "require_can_import",
]
