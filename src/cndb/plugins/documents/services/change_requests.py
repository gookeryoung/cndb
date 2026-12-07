"""文档修改申请服务：双轨制写入分派 + 申请生命周期 + 内容 DIFF 计算.

设计对齐数据表修改申请（change_requests 插件）：

- **直编条件**：owner 恒直编；editor 需工作区 ``allow_edit`` 开启；viewer 一律走修改申请；
- **申请只存待审正文**，不写入 ``document_versions``，合并通过后才生成新版本；
- **基准与漂移**：申请记录提交时的 ``base_version_number``，文档版本前进后其余 open
  申请置 ``stale``（见 :func:`mark_open_requests_stale`，由 content.update_content 触发），
  过期申请必须先刷新基准才能合并；
- **草稿删除**：仅待审核（open）申请可由提交人本人或工作区所有者物理删除。
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from cndb.core.errors import BadRequestError, ConflictError, NotFoundError, PermissionDeniedError
from cndb.core.textdiff import unified_diff
from cndb.plugins.accounts.models import User
from cndb.plugins.documents.models import (
    DCR_PRIORITY_NORMAL,
    DCR_STATUS_CLOSED,
    DCR_STATUS_MERGED,
    DCR_STATUS_OPEN,
    Document,
    DocumentChangeRequest,
    DocumentVersion,
)
from cndb.plugins.documents.services import content as content_service
from cndb.plugins.documents.services import parse as parse_service
from cndb.plugins.documents.services.bpmn import compare_diagram_elements
from cndb.plugins.documents.services.scene import compare_scene_elements
from cndb.plugins.workspaces.models import Workspace, WorkspaceRole
from cndb.plugins.workspaces.permissions import raise_permission_denied, workspace_data_role

# 写模式三态：与数据表双轨分派（change_requests.services.resolve_write_mode）语义一致
WRITE_MODE_DIRECT = "direct"
WRITE_MODE_CHANGE_REQUEST = "change_request"
WRITE_MODE_DENIED = "denied"

# 列表 scope：open（待审核）/ merged / closed / mine（我提交的，含全部状态）/ all
SCOPES = ("open", "merged", "closed", "mine", "all")


# ── 权限与写模式 ──────────────────────────────────────


def _get_workspace(db: Session, workspace_id: int) -> Workspace:
    ws = db.get(Workspace, workspace_id)
    if ws is None:
        raise NotFoundError("工作区不存在")
    return ws


def _require_member(db: Session, workspace_id: int, user: User) -> WorkspaceRole:
    """校验用户是工作区成员（任何成员都可提交/查看修改申请）."""
    ws = _get_workspace(db, workspace_id)
    role = workspace_data_role(user, ws, db)
    if role is None:
        # ADR 0047：403 文案带角色与拥有者指引（唯一出口，非成员走「申请加入」分支）
        raise_permission_denied(db, ws, user)
    return role


def _require_reviewer(db: Session, workspace_id: int, user: User) -> WorkspaceRole:
    """校验用户可审核（owner/editor）."""
    role = _require_member(db, workspace_id, user)
    if role not in (WorkspaceRole.OWNER, WorkspaceRole.EDITOR):
        # ADR 0047：403 文案带角色与拥有者指引（唯一出口）
        raise_permission_denied(
            db, _get_workspace(db, workspace_id), user, requirement="仅编辑者及以上角色可审核修改申请"
        )
    return role


def can_review_document_request(db: Session, doc: Document, user: User) -> bool:
    """能否审批该文档的修改申请（ADR 0229 I4：收件箱复用本判定，不另写一套）.

    口径与 :func:`_require_reviewer` 同源（工作区数据角色 owner/editor），
    额外排除自己提交的申请（I1 的收件箱侧：自己提交的不需要自己处理）。
    """
    from cndb.plugins.workspaces.models import Workspace

    workspace = db.get(Workspace, doc.workspace_id)
    if workspace is None:
        return False
    role = workspace_data_role(user, workspace, db)
    return role in (WorkspaceRole.OWNER, WorkspaceRole.EDITOR)


def assignable_users(db: Session, workspace_id: int, doc: Document) -> list[User]:
    """文档的候选审批人：维护人 → 创建人 → 工作区 owner（去重排序，不做放行）.

    与表侧的 :func:`change_requests.services.assignable_users` 同构：只排序候选，
    能否审批仍由 :func:`_require_reviewer` 决定（H64）。
    """
    from cndb.plugins.workspaces.models import WorkspaceMember

    ordered: list[User] = []
    seen: set[int] = set()

    def _push(candidate: User | None) -> None:
        if candidate is None or candidate.id in seen:
            return
        seen.add(candidate.id)
        ordered.append(candidate)

    _push(db.get(User, doc.maintainer_id) if getattr(doc, "maintainer_id", None) else None)
    _push(db.get(User, doc.created_by_id) if doc.created_by_id else None)
    owner_ids = [
        row[0]
        for row in db.query(WorkspaceMember.user_id)
        .filter(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.role == WorkspaceRole.OWNER,
        )
        .order_by(WorkspaceMember.id)
        .all()
    ]
    for owner_id in owner_ids:
        _push(db.get(User, owner_id))
    return ordered


def assert_not_self_review(cr: DocumentChangeRequest, user: User) -> None:
    """不可自审（ADR 0229 I1 / H87），文档侧同口径；``close`` 不受限."""
    if cr.submitted_by_id is not None and cr.submitted_by_id == user.id:
        # 复用项目统一的错误类型（403 + code），与表侧同口径（ADR 0229 I1 / H87）
        raise PermissionDeniedError(
            "不能审批自己提交的修改申请；可自行撤回（关闭），或由其他审批人处理", code="self_review_forbidden"
        )


def assign_request(
    db: Session,
    workspace_id: int,
    request_id: int,
    user: User,
    *,
    assignee_id: int | None,
    note: str = "",
) -> DocumentChangeRequest:
    """指派 / 改派 / 撤销指派（文档侧，ADR 0229 §3，与表侧同口径）.

    指派权 = owner/editor（与审批权同源）；目标须 ∈ :func:`assignable_users`；
    指派只表达「谁该审」，不改变「谁能审」（H64）。
    """
    _require_reviewer(db, workspace_id, user)
    cr = get_request_or_404(db, workspace_id, request_id, user)
    if cr.status != DCR_STATUS_OPEN:
        raise ConflictError("仅待审核的修改申请可指派")

    if assignee_id is not None:
        doc = content_service.get_document_any_state_or_404(db, workspace_id, cr.document_id)
        candidates = {candidate.id for candidate in assignable_users(db, workspace_id, doc)}
        if assignee_id not in candidates:
            raise BadRequestError("指派目标不在可审候选里（需具备该文档审批资格）", code="invalid_assignee")
    reassign = cr.assignee_id is not None and cr.assignee_id != assignee_id
    cr.assignee_id = assignee_id
    cr.assigned_by_id = user.id if assignee_id is not None else None
    cr.assigned_at = dt.datetime.now(dt.UTC) if assignee_id is not None else None

    from cndb.core.events import (
        ACTION_DOCUMENT_CHANGE_REQUEST_ASSIGN,
        ACTION_DOCUMENT_CHANGE_REQUEST_REASSIGN,
        TARGET_DOCUMENT_CHANGE_REQUEST,
        record_event,
    )

    # 事件尽力而为：写失败不影响指派结果（ADR 0229 I3）
    record_event(
        db,
        ACTION_DOCUMENT_CHANGE_REQUEST_REASSIGN if reassign else ACTION_DOCUMENT_CHANGE_REQUEST_ASSIGN,
        summary=f"{'改派' if reassign else '指派'}文档申请 #{cr.id}",
        target_type=TARGET_DOCUMENT_CHANGE_REQUEST,
        target_id=cr.id,
        workspace_id=workspace_id,
        actor_id=user.id,
        actor_name=user.nickname or user.username,
        detail={"assignee_id": assignee_id, "note": note},
        commit=False,
    )
    db.commit()
    db.refresh(cr)
    return cr


def require_member(db: Session, workspace_id: int, user: User) -> WorkspaceRole:
    """公开的工作区成员校验（路由层复用）."""
    return _require_member(db, workspace_id, user)


def resolve_write_mode(db: Session, workspace_id: int, user: User) -> str:
    """判定当前用户对工作区文档的写模式（供保存路径双轨分派）.

    Returns:
        ``direct``：直接保存落库；``change_request``：保存转为修改申请；
        ``denied``：非工作区成员（写操作 403）。
    """
    ws = _get_workspace(db, workspace_id)
    role = workspace_data_role(user, ws, db)
    if role is None:
        return WRITE_MODE_DENIED
    if role == WorkspaceRole.OWNER:
        return WRITE_MODE_DIRECT
    if role == WorkspaceRole.EDITOR and bool(ws.allow_edit):
        return WRITE_MODE_DIRECT
    return WRITE_MODE_CHANGE_REQUEST


# ── 查询 ──────────────────────────────────────────────


from cndb.plugins.documents.services import visibility as visibility_service  # noqa: E402


def _visible_document_or_404(db: Session, workspace_id: int, doc_id: int, user: User | None, **kwargs: Any) -> Any:
    """按文档可见性取文档（不可见 → 404，不泄露存在性）.

    修改申请携带**待审正文**与 DIFF，读取凭据必须与文档本身一致：
    看不见草稿的人不应仅凭"是工作区成员"就读到它的修改申请。
    """
    from cndb.plugins.documents.services import visibility

    return visibility.get_visible_document_or_404(db, workspace_id, doc_id, user, **kwargs)


def get_request_or_404(
    db: Session,
    workspace_id: int,
    request_id: int,
    user: User | None = None,
) -> DocumentChangeRequest:
    cr = db.get(DocumentChangeRequest, request_id)
    if cr is None or cr.workspace_id != workspace_id:
        raise NotFoundError("修改申请不存在")
    if user is not None:
        # 注意用"任意状态"取文档：文档可能已在回收站，此时仍应允许可见者读到申请
        # （merge/close 会给出"请先恢复文档"的业务提示），不可见者一律 404。
        doc = content_service.get_document_any_state_or_404(db, workspace_id, cr.document_id)
        if not visibility_service.can_view_document(db, doc, user):
            raise NotFoundError("修改申请不存在")
    return cr


def _current_version_number(db: Session, document_id: int) -> int:
    version = content_service.latest_version(db, document_id)
    return version.version_number if version else 0


def _load_base_content(db: Session, cr: DocumentChangeRequest, doc: Document) -> str:
    """读取申请基准版本的正文（0 表示空文档）."""
    if cr.base_version_number <= 0:
        return ""
    version = db.execute(
        select(DocumentVersion).where(
            DocumentVersion.document_id == doc.id,
            DocumentVersion.version_number == cr.base_version_number,
        )
    ).scalar_one_or_none()
    return content_service.load_content(version, doc) if version is not None else ""


def diff_payload(db: Session, cr: DocumentChangeRequest, doc: Document) -> dict[str, Any]:
    """计算「基准正文 → 待审正文」的 diff 载荷.

    ADR 0203 C20：场景（白板）走元素级摘要而不是逐行 unified diff——整份场景
    JSON 的逐行 diff 元素顺序一变就全文飘红，评审人不可读。摘要同为 ``diff``
    字段的子集形态，前端按 ``scene`` 键是否存在切换展示。

    ADR 0212 D10：正式流程图（BPMN 2.0 XML）同理——bpmn-js 保存会重排元素顺序并
    重写 DI 坐标段，逐行 diff 必然全文飘红；这里改走元素级摘要，载荷用 ``diagram`` 键。
    """
    base = _load_base_content(db, cr, doc)
    if is_scene_document(doc):
        scene_diff = compare_scene_elements(base, cr.proposed_content)
        return {
            "diff": scene_diff.summary(),
            "added": 0,
            "removed": 0,
            "base_size": len(base.encode("utf-8")),
            "proposed_size": cr.proposed_size,
            "base_version_number": cr.base_version_number,
            "scene": scene_diff.to_payload(),
        }
    if is_bpmn_document(doc):
        diagram_diff = compare_diagram_elements(base, cr.proposed_content)
        return {
            "diff": diagram_diff.summary(),
            "added": 0,
            "removed": 0,
            "base_size": len(base.encode("utf-8")),
            "proposed_size": cr.proposed_size,
            "base_version_number": cr.base_version_number,
            "diagram": diagram_diff.to_payload(),
        }
    diff_text, added, removed = unified_diff(base, cr.proposed_content)
    return {
        "diff": diff_text,
        "added": added,
        "removed": removed,
        "base_size": len(base.encode("utf-8")),
        "proposed_size": cr.proposed_size,
        "base_version_number": cr.base_version_number,
    }


def is_scene_document(doc: Document) -> bool:
    """该文档是否走场景（白板）路径（ADR 0203 判定唯一入口的薄包装）."""
    from cndb.plugins.documents.kinds import KIND_SCENE, kind_of

    return kind_of(doc.content_type, doc.is_folder) == KIND_SCENE


def is_bpmn_document(doc: Document) -> bool:
    """该文档是否走正式流程图（BPMN）路径（ADR 0212 D10 判定唯一入口的薄包装）."""
    from cndb.plugins.documents.kinds import KIND_BPMN, kind_of

    return kind_of(doc.content_type, doc.is_folder) == KIND_BPMN


def _dispatch_fields(cr: DocumentChangeRequest) -> dict[str, Any]:
    """分发字段（ADR 0229 P1）：与表侧同名字段，前端可共用一套展示逻辑."""
    return {
        "assignee_id": cr.assignee_id,
        "assigned_by_id": cr.assigned_by_id,
        "assigned_at": cr.assigned_at.isoformat() if cr.assigned_at else None,
        "priority": cr.priority or DCR_PRIORITY_NORMAL,
        "due_at": cr.due_at.isoformat() if cr.due_at else None,
    }


def serialize_request(
    db: Session,
    cr: DocumentChangeRequest,
    *,
    with_diff: bool = False,
    with_content: bool = False,
) -> dict[str, Any]:
    """序列化申请；``with_diff`` 附带内容 DIFF，``with_content`` 附带待审正文全文."""
    data: dict[str, Any] = {
        "id": cr.id,
        "workspace_id": cr.workspace_id,
        "document_id": cr.document_id,
        "title": cr.title,
        "description": cr.description,
        "change_summary": cr.change_summary,
        "status": cr.status,
        "stale": cr.stale,
        "base_version_number": cr.base_version_number,
        "current_version_number": _current_version_number(db, cr.document_id),
        "proposed_size": cr.proposed_size,
        "submitted_by_id": cr.submitted_by_id,
        "reviewed_by_id": cr.reviewed_by_id,
        "reviewed_at": cr.reviewed_at.isoformat() if cr.reviewed_at else None,
        "review_comment": cr.review_comment,
        **_dispatch_fields(cr),
        "created_at": cr.created_at.isoformat() if cr.created_at else None,
        "updated_at": cr.updated_at.isoformat() if cr.updated_at else None,
    }
    doc = db.get(Document, cr.document_id)
    if doc is not None:
        data["document_title"] = doc.title
        data["document_deleted"] = bool(doc.is_deleted)
        if with_diff:
            data["diff"] = diff_payload(db, cr, doc)
    if with_content:
        data["proposed_content"] = cr.proposed_content
    return data


def list_requests(
    db: Session,
    workspace_id: int,
    user: User,
    *,
    document_id: int | None = None,
    scope: str = "open",
) -> list[DocumentChangeRequest]:
    """按工作区 / 文档列出修改申请；``scope`` 取 open/merged/closed/mine/all."""
    _require_member(db, workspace_id, user)
    if scope not in SCOPES:
        raise BadRequestError(f"不支持的 scope: {scope}，可选 {'/'.join(SCOPES)}")

    from cndb.plugins.documents.services import visibility

    stmt = select(DocumentChangeRequest).where(DocumentChangeRequest.workspace_id == workspace_id)
    if document_id is not None:
        # 指定文档：仍受可见性约束 —— 不可见与不存在的文档一样返回空列表
        # （不抛 404，保持列表接口「0 条匹配」的既有语义，同时不泄露他人草稿的存在）
        stmt = stmt.where(DocumentChangeRequest.document_id == document_id)
    # 只列出「我能看见的文档」的申请（指定 document_id 时同样生效）
    stmt = stmt.where(
        DocumentChangeRequest.document_id.in_(
            select(Document.id).where(visibility.visible_condition(db, workspace_id, user))
        )
    )
    if scope == "mine":
        stmt = stmt.where(DocumentChangeRequest.submitted_by_id == user.id)
    elif scope in (DCR_STATUS_OPEN, DCR_STATUS_MERGED, DCR_STATUS_CLOSED):
        stmt = stmt.where(DocumentChangeRequest.status == scope)
    # scope == all 时不过滤状态
    stmt = stmt.order_by(DocumentChangeRequest.id.desc())
    return list(db.scalars(stmt).all())


# ── 生命周期 ──────────────────────────────────────────


def create_request(
    db: Session,
    workspace_id: int,
    doc_id: int,
    user: User,
    *,
    content: str,
    title: str = "",
    description: str = "",
    change_summary: str = "",
    base_version_number: int | None = None,
) -> DocumentChangeRequest:
    """创建修改申请（不落库为文档版本）.

    Args:
        content: 待审正文全文。
        base_version_number: 提交者编辑所基于的版本号；缺省取服务端当前最新版本。
    """
    _require_member(db, workspace_id, user)
    doc = _visible_document_or_404(db, workspace_id, doc_id, user)
    if doc.is_folder:
        raise ConflictError("文件夹没有内容")

    current = _current_version_number(db, doc.id)
    base = current if base_version_number is None else base_version_number
    if base > current:
        raise BadRequestError(f"基准版本不存在：v{base}（当前最新 v{current}）")

    # 未发生实际修改：不生成空的待审申请（与前端「未修改不可提交」一致）。
    current_text = content_service.load_content(content_service.latest_version(db, doc.id), doc)
    if parse_service.content_hash(content) == parse_service.content_hash(current_text):
        raise ConflictError("内容未发生变化，无需提交", code="no_changes")

    cr = DocumentChangeRequest(
        document_id=doc.id,
        workspace_id=workspace_id,
        title=(title or f"修改文档《{doc.title}》")[:255],
        description=description[:2000],
        proposed_content=content,
        proposed_size=len(content.encode("utf-8")),
        change_summary=change_summary[:500],
        base_version_number=base,
        status=DCR_STATUS_OPEN,
        stale=base != current,
        submitted_by_id=user.id,
    )
    db.add(cr)
    db.commit()
    db.refresh(cr)
    return cr


def merge_request(
    db: Session,
    workspace_id: int,
    request_id: int,
    user: User,
    *,
    review_comment: str = "",
) -> tuple[DocumentChangeRequest, int]:
    """通过申请：把待审正文落库为新版本，返回 (申请, 新版本号).

    Raises:
        ConflictError: 申请非 open；文档已删除；基准已过期（需先刷新基准）。
    """
    _require_reviewer(db, workspace_id, user)
    cr = get_request_or_404(db, workspace_id, request_id, user)
    # I1 / H87：不可自审（文档侧同口径；`close` 不受限）
    assert_not_self_review(cr, user)
    if cr.status != DCR_STATUS_OPEN:
        raise ConflictError("仅待审核的修改申请可通过")

    doc = content_service.get_document_any_state_or_404(db, workspace_id, cr.document_id)
    if not visibility_service.can_view_document(db, doc, user):
        # 看不见该文档（含"他人草稿"）→ 与文档接口一致返回 404
        raise NotFoundError("文档不存在")
    if doc.is_deleted:
        raise ConflictError("文档已在回收站中，请先恢复文档再处理申请")
    if doc.is_folder:
        raise ConflictError("文件夹没有内容")

    current = _current_version_number(db, doc.id)
    if current != cr.base_version_number:
        # 基准漂移：拒绝直接覆盖更新版本，需提交人刷新基准或重新提交
        cr.stale = True
        db.commit()
        raise ConflictError(
            f"文档已在提交后被修改（基准 v{cr.base_version_number}，当前 v{current}），请先刷新基准或重新提交",
            code="document_change_request_stale",
        )

    content_service.update_content(
        db,
        workspace_id,
        doc.id,
        user,
        content=cr.proposed_content,
        change_summary=cr.change_summary or f"合并修改申请 #{cr.id}",
        base_updated_at=None,
    )
    new_version = content_service.latest_version(db, doc.id)

    cr.status = DCR_STATUS_MERGED
    cr.stale = False
    cr.reviewed_by_id = user.id
    cr.reviewed_at = dt.datetime.now(dt.UTC)
    cr.review_comment = review_comment[:2000]
    db.commit()
    db.refresh(cr)
    return cr, (new_version.version_number if new_version else 0)


def close_request(
    db: Session,
    workspace_id: int,
    request_id: int,
    user: User,
    *,
    review_comment: str = "",
) -> DocumentChangeRequest:
    """驳回 / 关闭申请（owner/editor 或提交人本人）."""
    role = _require_member(db, workspace_id, user)
    cr = get_request_or_404(db, workspace_id, request_id, user)
    if cr.status != DCR_STATUS_OPEN:
        raise ConflictError("仅待审核的修改申请可关闭")
    is_submitter = cr.submitted_by_id is not None and cr.submitted_by_id == user.id
    if role not in (WorkspaceRole.OWNER, WorkspaceRole.EDITOR) and not is_submitter:
        # ADR 0047：403 文案带角色与拥有者指引（唯一出口）
        raise_permission_denied(db, _get_workspace(db, workspace_id), user, requirement="仅审核者或提交人可关闭该申请")

    cr.status = DCR_STATUS_CLOSED
    cr.reviewed_by_id = user.id
    cr.reviewed_at = dt.datetime.now(dt.UTC)
    cr.review_comment = review_comment[:2000]
    db.commit()
    db.refresh(cr)
    return cr


def delete_request(db: Session, workspace_id: int, request_id: int, user: User) -> None:
    """删除草稿（物理删除未生效的待审申请）.

    仅提交人本人或工作区所有者可删除；已合并 / 已关闭的申请保留作为处理留痕。
    """
    role = _require_member(db, workspace_id, user)
    cr = get_request_or_404(db, workspace_id, request_id, user)
    is_submitter = cr.submitted_by_id is not None and cr.submitted_by_id == user.id
    if not is_submitter and role != WorkspaceRole.OWNER:
        # ADR 0047：403 文案带角色与拥有者指引（唯一出口）
        raise_permission_denied(
            db, _get_workspace(db, workspace_id), user, requirement="仅提交人本人或工作区所有者可删除该草稿"
        )
    if cr.status != DCR_STATUS_OPEN:
        raise ConflictError("仅待审核的修改申请可作为草稿删除")
    db.delete(cr)
    db.commit()


def update_base(
    db: Session,
    workspace_id: int,
    request_id: int,
    user: User,
    *,
    base_version_number: int | None = None,
) -> DocumentChangeRequest:
    """刷新基准：以指定版本（缺省当前最新）为新基准，清除 stale（仅提交人本人）."""
    _require_member(db, workspace_id, user)
    cr = get_request_or_404(db, workspace_id, request_id, user)
    if cr.status != DCR_STATUS_OPEN:
        raise ConflictError("仅待审核的修改申请可刷新基准")
    if cr.submitted_by_id is None or cr.submitted_by_id != user.id:
        # ADR 0047：403 文案带角色与拥有者指引（唯一出口）
        raise_permission_denied(db, _get_workspace(db, workspace_id), user, requirement="仅提交人本人可刷新基准")

    current = _current_version_number(db, cr.document_id)
    target = current if base_version_number is None else base_version_number
    if target > current:
        raise BadRequestError(f"基准版本不存在：v{target}（当前最新 v{current}）")

    cr.base_version_number = target
    cr.stale = target != current
    db.commit()
    db.refresh(cr)
    return cr


def mark_open_requests_stale(db: Session, document_id: int, *, keep_request_id: int | None = None) -> int:
    """把指定文档的其它 open 申请标记为基准过期，返回本次置位的条数.

    由 ``content.update_content`` 在新版本落地后调用：同文档多个待审申请并存时，
    先合并者生效，其余申请基准即失效。
    """
    rows = list(
        db.scalars(
            select(DocumentChangeRequest).where(
                DocumentChangeRequest.document_id == document_id,
                DocumentChangeRequest.status == DCR_STATUS_OPEN,
            )
        ).all()
    )
    changed = 0
    for cr in rows:
        if keep_request_id is not None and cr.id == keep_request_id:
            continue
        if not cr.stale:
            cr.stale = True
            changed += 1
    if changed:
        db.commit()
    return changed


__all__ = [
    "SCOPES",
    "WRITE_MODE_CHANGE_REQUEST",
    "WRITE_MODE_DENIED",
    "WRITE_MODE_DIRECT",
    "close_request",
    "create_request",
    "delete_request",
    "diff_payload",
    "get_request_or_404",
    "list_requests",
    "mark_open_requests_stale",
    "merge_request",
    "require_member",
    "resolve_write_mode",
    "serialize_request",
    "update_base",
]
