"""主页待办聚合（ADR 0160 P2）—— `GET /api/v1/home/summary` 的判定与统计.

口径（ADR 0160 D1-D6 / I1-I5）：

- **只读**：只做 SELECT，不写业务表、不写 ``core_event``；
- **逐工作区同权**：每个工作区的计数都建立在既有判定之上
  （``readable_tables`` 表 READ、``can_write_directly`` 审批资格、``resolve_capabilities`` 的
  ``MANAGE_LINKS``），任一工作区不可读 → 该工作区不贡献计数，也不出现在载荷里；
- **不外泄**：响应只有聚合计数，不含工作区 id / 名称 / 条目标题 / 行数据；
- **降级**：单个工作区统计异常 → 该块计 0 并置 ``partial=True``，不整体 500（主页入口页不因辅助信息失败）；
- **缓存**：进程内 20s（≤30s），key 含 ``user_id``；写路径经 :func:`invalidate_home_summary` 主动失效；
- **计数同权**（ADR 0237 I1）：``pending`` 的四个桶覆盖收件箱全部五类（修改申请把表 / 文档两类
  合并成一桶），``total`` 由四桶派生，与 ``GET /api/v1/inbox`` 的 ``counts.total`` 恒等。
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from cndb.plugins.accounts.models import User
from cndb.plugins.workspaces.models import (
    Workspace,
    WorkspaceMember,
    WorkspaceRole,
    WorkspaceVisibility,
)

# 短 TTL：待办写路径分散在三个插件，主动失效为主、TTL 兜底（ADR 0160 D4 / I4）
HOME_SUMMARY_TTL_SECONDS = 20.0


def _cache() -> Any:
    from cndb.core.cache import list_cache

    return list_cache


def invalidate_home_summary() -> int:
    """失效所有用户的主页待办聚合缓存（待办 / 成员 / 工作区 / 团队写路径调用）."""
    from cndb.core.cache import cache_key, list_cache

    return list_cache.clear(cache_key("home-summary"))


def visible_workspaces(db: Session, user: User) -> list[Workspace]:
    """当前用户「可见工作区」——与 `GET /workspaces` 同口径（成员行 + 私有仅所有者）.

    团队派生的只读访问（团队策略默认角色 / 公开工作区）不建成员行，也不进工作区列表，
    这里同样不计入，保证两处口径一致（ADR 0160 I2）。
    """
    rows = db.execute(
        select(Workspace, WorkspaceMember)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user.id)
        .order_by(Workspace.id)
    ).all()
    workspaces: list[Workspace] = []
    for workspace, member in rows:
        # D6：私有工作区只对所有者出现在列表里（非 owner 成员 role 为 None）
        if workspace.visibility == WorkspaceVisibility.PRIVATE and member.role != WorkspaceRole.OWNER:
            continue
        workspaces.append(workspace)
    return workspaces


def _workspace_pending(db: Session, workspace: Workspace, user: User) -> dict[str, int]:
    """单个工作区的待办计数（ADR 0229 C2：判定已抽到 ``inbox.collect_pending``）.

    这里**只做字段名映射**，不再自己写计数查询 —— 否则 ``/home/summary`` 与 ``/inbox``
    会各有一套判定，数字一旦漂移就是用户可见的「13 项待办点进去只有 9 条」（ADR 0229 I4）。
    """
    from cndb.plugins.workspaces.services.inbox import collect_pending

    counts = collect_pending(db, workspace, user)["counts"]
    return {
        "change_requests": counts["table_change_request"] + counts["document_change_request"],
        "issues": counts["issue"],
        "link_requests": counts["link_request"],
        # ADR 0237 C1：五类必须全部映射。此前漏了这一桶，导致「待复审文档」在收件箱
        # 看得见却不进徽标 / 首页 KPI（ADR 0229 I4 的「同权」在数字面不成立）。
        "doc_review_due": counts["doc_review_due"],
    }


def build_home_summary(db: Session, user: User) -> dict[str, Any]:
    """聚合主页待办（返回值即响应载荷，字段白名单见 ADR 0160 D2）."""
    workspaces = visible_workspaces(db, user)
    team_ids = {workspace.team_id for workspace in workspaces if workspace.team_id}
    pending = {"change_requests": 0, "issues": 0, "link_requests": 0, "doc_review_due": 0}
    partial = False
    for workspace in workspaces:
        try:
            counts = _workspace_pending(db, workspace, user)
        except Exception as exc:
            import logging

            logging.getLogger(__name__).warning("home summary workspace %s failed: %s", workspace.id, exc)
            partial = True
            continue
        for key, value in counts.items():
            pending[key] += value
    # ADR 0237 C1 / I1：`total` 由四桶派生，不再手写相加——手写版会随新增桶默默漏数
    # （上一版漏掉 `doc_review_due` 就是这么来的）。
    pending["total"] = sum(pending.values())
    return {
        "workspace_count": len(workspaces),
        "team_count": len(team_ids),
        "pending": pending,
        "partial": partial,
    }


def cached_home_summary(db: Session, user: User) -> dict[str, Any]:
    """带进程内缓存的聚合入口（key 含 user_id 与库标识，ADR 0160 I4）."""
    from cndb.core.cache import cache_key

    cache = _cache()
    key = cache_key("home-summary", user.id, id(db.bind))
    cached = cache.get(key)
    if cached is not None:
        return cached
    data = build_home_summary(db, user)
    cache.set(key, data, HOME_SUMMARY_TTL_SECONDS)
    return data
