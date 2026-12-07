"""待办收件箱（ADR 0229 P0）—— 待我处理的**明细**单一查询入口.

为什么要有这一层
----------------
``home_summary`` 只给计数不给明细（ADR 0160 I3 明确排除条目与 id），于是用户看到
「13 项待处理」却不知道是哪 13 项，仍要逐工作区翻。本模块把计数与明细收进同一个查询
入口 :func:`collect_pending`，``/home/summary`` 取 ``counts``、``/inbox`` 取 ``items``
（ADR 0229 C2 / I4：**两处数字必须逐条相等**，不允许各写一份判定）。

三条硬口径（ADR 0229 I1–I5）：

- **同权不外泄**（I4）：条目集合恒等于「该用户在既有判定下本来就能处理的对象」。
  逐工作区复用 ``readable_tables`` / 文档可见性 / ``resolve_capabilities``，
  不可读工作区整块不出现（不返回 0 占位），载荷**不含字段名与行值**（H17 / H53）。
- **不可自审**（I1）：自己提交的申请不计入（不需要自己处理自己），与 0160 的既有排除一致。
- **降级不整体失败**（对齐 0160）：单工作区异常置 ``partial=True``，其余照常返回。
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from cndb.plugins.accounts.models import User

#: 五种条目类型（ADR 0229 §3 的 `kind` 枚举，顺序即收件箱的固定展示次序）
KIND_TABLE_CHANGE_REQUEST = "table_change_request"
KIND_DOCUMENT_CHANGE_REQUEST = "document_change_request"
KIND_ISSUE = "issue"
KIND_LINK_REQUEST = "link_request"
KIND_DOC_REVIEW_DUE = "doc_review_due"
KINDS: tuple[str, ...] = (
    KIND_TABLE_CHANGE_REQUEST,
    KIND_DOCUMENT_CHANGE_REQUEST,
    KIND_ISSUE,
    KIND_LINK_REQUEST,
    KIND_DOC_REVIEW_DUE,
)

#: 默认 / 上限条数（§3 `limit` 查询参）
DEFAULT_LIMIT = 100
MAX_LIMIT = 200


def _empty_counts() -> dict[str, int]:
    return dict.fromkeys(KINDS, 0)


def _iso(value: Any) -> str | None:
    return value.isoformat() if value is not None else None


def _age_hours(since: datetime | None, now: datetime) -> float:
    """等待时长（小时，1 位小数）。``since`` 为空按 0 处理，不报错。"""
    if since is None:
        return 0.0
    if since.tzinfo is None:
        since = since.replace(tzinfo=UTC)
    return round(max(0.0, (now - since).total_seconds() / 3600), 1)


def _item(
    *,
    kind: str,
    workspace_id: int,
    title: str,
    target_id: int | None,
    status: str,
    created_at: datetime | None,
    now: datetime,
    table_id: int | None = None,
    stale: bool = False,
    assignee_id: int | None = None,
    priority: str = "normal",
    due_at: datetime | None = None,
    reasons: list[str] | None = None,
) -> dict[str, Any]:
    """一条收件箱条目。**字段白名单**：只含定位信息与归属理由，不含字段名 / 行值（I4）。"""
    return {
        "kind": kind,
        "workspace_id": workspace_id,
        "table_id": table_id,
        "target_id": target_id,
        "title": title,
        "status": status,
        "stale": stale,
        "assignee_id": assignee_id,
        "priority": priority,
        "due_at": _iso(due_at),
        "age_hours": _age_hours(created_at, now),
        "reasons": reasons or [],
    }


def _table_change_request_items(
    db: Session, workspace_id: int, user: User, now: datetime
) -> tuple[list[dict[str, Any]], list[int]]:
    """表修改申请：只算「我能审」的 open，且排除自己提交的（I1 的收件箱侧）。"""
    from cndb.plugins.change_requests.models import CR_STATUS_OPEN, ChangeRequest
    from cndb.plugins.change_requests.services import can_write_directly
    from cndb.plugins.tables.services.core.access import readable_tables

    tables = readable_tables(db, workspace_id, user)
    reviewable = [table for table in tables if can_write_directly(db, table, user)]
    if not reviewable:
        return [], []
    by_id = {table.id: table for table in reviewable}
    rows = db.execute(
        select(ChangeRequest)
        .where(
            ChangeRequest.table_id.in_(list(by_id)),
            ChangeRequest.status == CR_STATUS_OPEN,
            ChangeRequest.submitted_by_id != user.id,
        )
        .order_by(ChangeRequest.created_at)
    ).scalars()
    items: list[dict[str, Any]] = []
    ids: list[int] = []
    for cr in rows:
        table = by_id[cr.table_id]
        ids.append(cr.id)
        items.append(
            _item(
                kind=KIND_TABLE_CHANGE_REQUEST,
                workspace_id=workspace_id,
                table_id=cr.table_id,
                target_id=cr.id,
                title=cr.title,
                status=cr.status,
                stale=bool(cr.stale),
                # P0 阶段这些列尚未迁移（ADR 0229 §8：P1 才补列）：用 getattr 兜底，
                # 缺列时按「未指派 / normal」呈现，让收件箱先可用（零迁移）。
                assignee_id=getattr(cr, "assignee_id", None),
                priority=getattr(cr, "priority", None) or "normal",
                due_at=getattr(cr, "due_at", None),
                created_at=cr.created_at,
                now=now,
                # 归属理由：为什么这条轮到我（表 owner / 字段 owner / 工作区 owner）
                reasons=_table_reasons(db, table, user),
            )
        )
    return items, ids


def _table_reasons(db: Session, table: Any, user: User) -> list[str]:
    """归属理由：只解释「为什么派到我」，**不参与放行**（放行仍只由 `_require_reviewer`）。

    理由直接取自 `assignable_users()` 的派生顺序（表 owner → 字段 owner → 工作区 owner），
    不在收件箱里重算归属（H64：判定只有一处）。
    """
    from cndb.plugins.change_requests.services import assignable_reasons

    return assignable_reasons(db, table, user)


def _document_change_request_items(
    db: Session, workspace_id: int, user: User, now: datetime
) -> tuple[list[dict[str, Any]], list[int]]:
    """文档修改申请：可见 + 我能审的 open，排除自己提交的。

    文档侧审批资格复用既有写权限判定（与 `documents/services/change_requests.py`
    的 `_require_reviewer` 同源），不在收件箱里另写一套。
    """
    from cndb.plugins.documents.models import Document, DocumentChangeRequest
    from cndb.plugins.documents.services import visibility
    from cndb.plugins.documents.services.change_requests import can_review_document_request

    rows = db.execute(
        select(DocumentChangeRequest, Document)
        .join(Document, Document.id == DocumentChangeRequest.document_id)
        .where(
            Document.workspace_id == workspace_id,
            DocumentChangeRequest.status == "open",
            DocumentChangeRequest.submitted_by_id != user.id,
        )
        .order_by(DocumentChangeRequest.created_at)
    ).all()
    items: list[dict[str, Any]] = []
    ids: list[int] = []
    for dcr, doc in rows:
        # 可见性与审批资格都复用既有判定（I4 / H64），收件箱不另写一套
        if not visibility.can_view_document(db, doc, user):
            continue
        if not can_review_document_request(db, doc, user):
            continue
        ids.append(dcr.id)
        items.append(
            _item(
                kind=KIND_DOCUMENT_CHANGE_REQUEST,
                workspace_id=workspace_id,
                target_id=dcr.id,
                title=f"文档修改申请：{doc.title}",
                status=dcr.status,
                stale=bool(getattr(dcr, "stale", False)),
                assignee_id=getattr(dcr, "assignee_id", None),
                priority=getattr(dcr, "priority", None) or "normal",
                due_at=getattr(dcr, "due_at", None),
                created_at=dcr.created_at,
                now=now,
                reasons=["doc_editor"],
            )
        )
    return items, ids


def _issue_items(db: Session, workspace_id: int, user: User, now: datetime) -> tuple[list[dict[str, Any]], list[int]]:
    """问题清单：可读表上的 open（所有成员都能看 / 回复，不额外要求审批资格）。"""
    from cndb.plugins.issues.models import ISSUE_STATUS_OPEN, Issue
    from cndb.plugins.tables.services.core.access import readable_tables

    readable = [table.id for table in readable_tables(db, workspace_id, user)]
    if not readable:
        return [], []
    rows = db.execute(
        select(Issue).where(Issue.table_id.in_(readable), Issue.status == ISSUE_STATUS_OPEN).order_by(Issue.created_at)
    ).scalars()
    items: list[dict[str, Any]] = []
    ids: list[int] = []
    for issue in rows:
        ids.append(issue.id)
        items.append(
            _item(
                kind=KIND_ISSUE,
                workspace_id=workspace_id,
                table_id=issue.table_id,
                target_id=issue.id,
                title=issue.title,
                status=issue.status,
                created_at=issue.created_at,
                now=now,
                reasons=["table_readable"],
            )
        )
    return items, ids


def _link_request_items(
    db: Session, workspace_id: int, user: User, now: datetime
) -> tuple[list[dict[str, Any]], list[int]]:
    """链接审批：源工作区的 MANAGE_LINKS（与 `/links/inbox` 同一判定）。"""
    from cndb.plugins.workspaces.models import Workspace, WorkspaceLink, WorkspaceLinkStatus
    from cndb.plugins.workspaces.permissions import WorkspaceCapability, resolve_capabilities

    workspace = db.get(Workspace, workspace_id)
    if workspace is None:
        return [], []
    if not resolve_capabilities(user, workspace, db).allows(WorkspaceCapability.MANAGE_LINKS):
        return [], []
    rows = db.execute(
        select(WorkspaceLink)
        .where(
            WorkspaceLink.source_workspace_id == workspace_id,
            WorkspaceLink.status == WorkspaceLinkStatus.PENDING,
        )
        .order_by(WorkspaceLink.created_at)
    ).scalars()
    items: list[dict[str, Any]] = []
    ids: list[int] = []
    for link in rows:
        ids.append(link.id)
        items.append(
            _item(
                kind=KIND_LINK_REQUEST,
                workspace_id=workspace_id,
                target_id=link.id,
                title=f"工作区链接申请 #{link.id}",
                status=link.status.value if hasattr(link.status, "value") else str(link.status),
                created_at=link.created_at,
                now=now,
                reasons=["manage_links"],
            )
        )
    return items, ids


def _doc_review_due_items(
    db: Session, workspace_id: int, user: User, now: datetime
) -> tuple[list[dict[str, Any]], list[int]]:
    """待复审文档：只对「我能编辑」的文档，且 `review_cycle_days` 非空（I5：不阻断任何写路径）。"""
    from datetime import timedelta

    from cndb.plugins.documents.models import Document
    from cndb.plugins.documents.services import visibility
    from cndb.plugins.workspaces.models import Workspace
    from cndb.plugins.workspaces.permissions import WorkspaceRole, workspace_data_role

    workspace = db.get(Workspace, workspace_id)
    if workspace is None:
        return [], []
    if workspace_data_role(user, workspace, db) not in (WorkspaceRole.OWNER, WorkspaceRole.EDITOR):
        return [], []
    # P0 阶段 `Document` 尚无 `maintainer_id` / `review_cycle_days` / `last_reviewed_at`
    # （ADR 0229 §8：P2 才补列）。缺列即该队列为空，不抛错、不影响其余四类。
    if not hasattr(Document, "review_cycle_days"):
        return [], []
    rows = db.execute(
        select(Document).where(
            Document.workspace_id == workspace_id,
            Document.is_deleted.is_(False),
            Document.review_cycle_days.is_not(None),
        )
    ).scalars()
    items: list[dict[str, Any]] = []
    ids: list[int] = []
    for doc in rows:
        if not visibility.can_view_document(db, doc, user):
            continue
        # `last_reviewed_at IS NULL` 按 `updated_at` 起算（§4 边界 5）
        anchor = doc.last_reviewed_at or doc.updated_at
        if anchor is None or doc.review_cycle_days is None:
            continue
        if anchor.tzinfo is None:
            anchor = anchor.replace(tzinfo=UTC)
        if anchor + timedelta(days=doc.review_cycle_days) > now:
            continue
        ids.append(doc.id)
        items.append(
            _item(
                kind=KIND_DOC_REVIEW_DUE,
                workspace_id=workspace_id,
                target_id=doc.id,
                title=f"待复审：{doc.title}",
                status=doc.status.value if hasattr(doc.status, "value") else str(doc.status),
                created_at=anchor,
                now=now,
                reasons=["doc_maintainer_or_editor"],
            )
        )
    return items, ids


def collect_pending(db: Session, workspace: Any, user: User) -> dict[str, Any]:
    """单个工作区的待办明细 + 计数（**唯一查询入口**，C2）."""
    now = datetime.now(UTC)
    workspace_id = workspace.id if hasattr(workspace, "id") else int(workspace)
    sources = (
        _table_change_request_items,
        _document_change_request_items,
        _issue_items,
        _link_request_items,
        _doc_review_due_items,
    )
    items: list[dict[str, Any]] = []
    counts = _empty_counts()
    for kind, source in zip(KINDS, sources, strict=True):
        found, _ids = source(db, workspace_id, user, now)
        counts[kind] = len(found)
        items.extend(found)
    counts["total"] = sum(counts[kind] for kind in KINDS)
    return {"counts": counts, "items": items}


def collect_inbox(
    db: Session,
    user: User,
    *,
    workspace_ids: list[int] | None = None,
    kinds: list[str] | None = None,
    limit: int = DEFAULT_LIMIT,
) -> dict[str, Any]:
    """跨工作区 / 指定工作区的收件箱聚合（`GET /api/v1/inbox` 与 `GET /{wid}/inbox` 共用）."""
    from cndb.plugins.workspaces.services.home_summary import visible_workspaces

    if workspace_ids is None:
        workspaces = visible_workspaces(db, user)
    else:
        workspaces = [w for w in visible_workspaces(db, user) if w.id in set(workspace_ids)]
    selected_kinds = set(kinds) if kinds else set(KINDS)
    items: list[dict[str, Any]] = []
    counts = _empty_counts()
    partial = False
    for workspace in workspaces:
        try:
            pending = collect_pending(db, workspace, user)
        except Exception:
            # 单工作区异常不整体失败（对齐 ADR 0160 的 partial 口径）
            partial = True
            continue
        for kind in KINDS:
            counts[kind] += pending["counts"][kind]
        items.extend(item for item in pending["items"] if item["kind"] in selected_kinds)
    counts["total"] = sum(counts[kind] for kind in KINDS)
    # 固定排序：等待最久的在前，同长度按 kind 次序（§4 边界 6）
    order = {kind: index for index, kind in enumerate(KINDS)}
    items.sort(key=lambda item: (-item["age_hours"], order.get(item["kind"], len(KINDS))))
    capped = max(1, min(limit, MAX_LIMIT))
    return {"items": items[:capped], "counts": counts, "partial": partial}


def overdue_summary(db: Session, *, now: datetime | None = None) -> dict[str, Any]:
    """超期申请摘要（`cndb ops tick --task inbox.overdue`）.

    只统计已过 ``due_at`` 的 open 申请，**不改状态、不升级优先级**（ADR 0229 边界 4）；
    结果写成一条聚合摘要而不是逐条事件，避免事件流被超期噪音淹没。
    """
    from cndb.plugins.change_requests.models import CR_STATUS_OPEN, ChangeRequest
    from cndb.plugins.documents.models import DCR_STATUS_OPEN, DocumentChangeRequest

    moment = now or datetime.now(UTC)
    table_count = int(
        db.scalar(
            select(func.count())
            .select_from(ChangeRequest)
            .where(
                ChangeRequest.status == CR_STATUS_OPEN,
                ChangeRequest.due_at.is_not(None),
                ChangeRequest.due_at < moment,
            )
        )
        or 0
    )
    doc_count = int(
        db.scalar(
            select(func.count())
            .select_from(DocumentChangeRequest)
            .where(
                DocumentChangeRequest.status == DCR_STATUS_OPEN,
                DocumentChangeRequest.due_at.is_not(None),
                DocumentChangeRequest.due_at < moment,
            )
        )
        or 0
    )
    total = table_count + doc_count
    return {
        "counts": {"table_change_request": table_count, "document_change_request": doc_count},
        "total": total,
        "message": f"超期待办 {total} 条（表 {table_count} / 文档 {doc_count}）",
    }


def workspace_counts(db: Session, workspace: Any, user: User) -> dict[str, int]:
    """只取计数（`/home/summary` 用）——与 :func:`collect_pending` 同源，不另写判定."""
    return collect_pending(db, workspace, user)["counts"]
