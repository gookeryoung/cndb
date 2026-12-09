"""工作区覆盖恢复（ADR 0075 D3/D4）：清空业务数据 + 按 v9 备份全量重建.

- ``clear_workspace_content``：删除工作区全部业务数据（含动态表 DDL drop、
  版本/草稿/回收站/议题/图表/同步任务/游标/会话/附件归属/流水线），**保留**
  ``workspaces_workspace`` 行与 ``workspaces_workspacemember``（成员是部署级资产）；
- ``restore_workspace_from_backup``：clear + 复用 ``import_backup_into_workspace``
  单一落库入口（I3），并把 workspace meta 按备份还原。
"""

from __future__ import annotations

import contextlib
import logging
from typing import Any

from sqlalchemy import delete, text
from sqlalchemy.orm import Session

from cndb.core.errors import ConflictError
from cndb.plugins.accounts.models import User
from cndb.plugins.workspaces.models import WorkspaceVisibility
from cndb.plugins.workspaces.schemas import WorkspaceImportResponse

logger = logging.getLogger(__name__)

__all__ = ["clear_workspace_content", "restore_workspace_from_backup"]


def clear_workspace_content(workspace_id: int, db: Session) -> None:
    """清空工作区全部业务数据（保留工作区行与成员关系）.

    DDL drop 前先 commit 释放 SQLite RESERVED 锁（与 backup_io 导入同款先例）。
    """
    from cndb.plugins.documents.models import (
        ContentTemplate,
        Document,
        DocumentChangeRequest,
        DocumentChart,
        DocumentDraft,
        DocumentIssue,
        DocumentIssueComment,
        DocumentIssueEvent,
        DocumentPin,
        DocumentShare,
        DocumentTag,
        DocumentVersion,
        SlidesTemplate,
        Tag,
    )
    from cndb.plugins.files.models import FileOwner
    from cndb.plugins.tables.models import (
        DataField,
        DataTable,
        DataView,
        GraphNode,
        RowPermission,
        TableGroup,
        TableMember,
        TablePermission,
    )

    doc_ids = [row[0] for row in db.query(Document.id).filter(Document.workspace_id == workspace_id).all()]
    dynamic_tables = db.query(DataTable.db_table_name).filter(DataTable.workspace_id == workspace_id).all()

    # 先清 FTS（需要 doc id），再删业务行
    if doc_ids:
        from cndb.plugins.documents.services.search import ensure_fts_schema

        ensure_fts_schema(db)
        placeholders = ",".join(str(int(i)) for i in doc_ids)
        db.execute(text(f"DELETE FROM documents_fts WHERE rowid IN ({placeholders})"))
        db.execute(text(f"DELETE FROM documents_fts_tri WHERE rowid IN ({placeholders})"))

    # 挂在文档下的表（无 workspace_id 列）：经 document_id 关联；评论/事件经 issue 关联
    if doc_ids:
        for model in (DocumentVersion, DocumentTag, DocumentShare, DocumentDraft, DocumentChangeRequest, DocumentPin):
            db.execute(delete(model).where(model.document_id.in_(doc_ids)))
        issue_ids = db.query(DocumentIssue.id).filter(DocumentIssue.document_id.in_(doc_ids)).all()
        issue_id_list = [row[0] for row in issue_ids]
        if issue_id_list:
            db.execute(delete(DocumentIssueComment).where(DocumentIssueComment.issue_id.in_(issue_id_list)))
            db.execute(delete(DocumentIssueEvent).where(DocumentIssueEvent.issue_id.in_(issue_id_list)))
    for model in (DocumentIssue, DocumentChart, Document, Tag, ContentTemplate, SlidesTemplate):
        db.execute(delete(model).where(model.workspace_id == workspace_id))

    db.execute(delete(FileOwner).where(FileOwner.workspace_id == workspace_id))

    # 流水线：版本 → 发现物 → run → workflow（定义与版本随备份重建）
    from cndb.plugins.pipeline.models import (
        PipelineFinding,
        PipelineRun,
        PipelineWorkflow,
        PipelineWorkflowVersion,
    )

    run_ids = [row[0] for row in db.query(PipelineRun.id).filter(PipelineRun.workspace_id == workspace_id).all()]
    if run_ids:
        db.execute(delete(PipelineFinding).where(PipelineFinding.run_id.in_(run_ids)))
    db.execute(delete(PipelineRun).where(PipelineRun.workspace_id == workspace_id))
    db.execute(delete(PipelineWorkflowVersion).where(PipelineWorkflowVersion.workspace_id == workspace_id))
    db.execute(delete(PipelineWorkflow).where(PipelineWorkflow.workspace_id == workspace_id))

    # 结构设计已随 ADR 0211 移除：表与模型都不存在，覆盖恢复无需清理

    # 表相关：先删引用行，再 commit，最后 drop 动态物理表 + 删元数据行
    table_ids = [row[0] for row in db.query(DataTable.id).filter(DataTable.workspace_id == workspace_id).all()]
    # 关联图节点标注（需求 0187 P2）随表一起清：它的唯一父是表，留着就是指向已删表的悬空行
    for model in (RowPermission, TablePermission, TableMember, DataView, DataField, GraphNode):
        if table_ids:
            db.execute(delete(model).where(model.table_id.in_(table_ids)))
    db.commit()

    # DDL drop（物理表已无元数据外键依赖；commit 后连接不持锁）
    bind: Any = db.get_bind()
    for (db_table_name,) in dynamic_tables:
        if db_table_name:
            try:
                with bind.connect() as conn:
                    conn.execute(text(f'DROP TABLE IF EXISTS "{db_table_name}"'))  # nosec B608 - 表名来自受管元数据白名单
                    conn.commit()
            except Exception:  # pragma: no cover - 物理表缺失/被占用时继续清元数据
                logger.warning("动态表 %s drop 失败，跳过", db_table_name, exc_info=True)

    if table_ids:
        db.execute(delete(DataTable).where(DataTable.id.in_(table_ids)))
    # 表分组（需求 0137）：表删完后再清分组，随备份重建
    db.execute(delete(TableGroup).where(TableGroup.workspace_id == workspace_id))
    db.commit()


def restore_workspace_from_backup(
    workspace_id: int,
    backup: dict[str, Any],
    files_dir: Any | None,
    current_user: User,
    db: Session,
) -> WorkspaceImportResponse:
    """覆盖恢复：先清空再按备份全量重建（工作区 id 与成员保留，meta 按备份还原）."""
    from cndb.plugins.workspaces.models import Workspace
    from cndb.plugins.workspaces.services.backup_io import import_backup_into_workspace

    ws = db.get(Workspace, workspace_id)
    if ws is None:
        raise ConflictError("工作区不存在")

    clear_workspace_content(workspace_id, db)

    # workspace meta 按备份还原（成员关系不动，D4）
    meta = backup.get("workspace") or {}
    module_warning: str | None = None
    if isinstance(meta, dict) and meta:
        ws.name = meta.get("name") or ws.name
        ws.description = meta.get("description", "") or ""
        ws.tags = meta.get("tags", []) or []
        ws.allow_edit = bool(meta.get("allow_edit", True))
        with contextlib.suppress(ValueError, TypeError):
            ws.visibility = WorkspaceVisibility(meta.get("visibility", ws.visibility.value))
        # v12 写 modules；≤v11 备份按 workspace_type 映射，未知值回退全模块并记 errors（ADR 0080 D7）
        from cndb.plugins.workspaces.modules import workspace_modules_from_meta

        modules, module_warning = workspace_modules_from_meta(meta)
        ws.modules = modules
        db.add(ws)
        db.commit()

    result = import_backup_into_workspace(workspace_id, backup, current_user, db, files_dir=files_dir)
    if module_warning:
        result.errors.append(module_warning)
    return result
