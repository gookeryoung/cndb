"""documents 插件 ORM 模型：文档 / 版本 / 标签 / 分享.

设计要点：
- 文档挂在工作区下，支持文件夹层级（parent_id 自引用）；
- 内容通过 document_versions 版本化，每次保存自动创建新版本；
- 全文检索由 SQLite FTS5 虚拟表承担（见迁移脚本中的 documents_fts + 触发器），
  ORM 不声明 FTS 虚拟表模型，检索走 services.search 中的原生 SQL；
- 权限完全继承工作区角色，不设文档级覆盖项。
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from cndb.models.base import Base, TimestampMixin
from cndb.plugins.issues.models import (
    ISSUE_CATEGORY_OTHER,
    ISSUE_STATUS_OPEN,
)

# ── 常量 ──

DOC_STATUS_DRAFT = "draft"
DOC_STATUS_PUBLISHED = "published"
DOC_STATUS_ARCHIVED = "archived"
DOC_STATUSES = (DOC_STATUS_DRAFT, DOC_STATUS_PUBLISHED, DOC_STATUS_ARCHIVED)

CONTENT_TYPE_MARKDOWN = "markdown"
CONTENT_TYPE_FOLDER = "folder"
#: 场景 / 白板（ADR 0203）：正文存场景 JSON，不进文本管线。
#: 取值用**中性格式名**而非第三方产品名（ADR 0203 D14）——Excalidraw 只是引擎与导入格式。
CONTENT_TYPE_SCENE = "scene"
#: 正式流程图（ADR 0212）：正文存 BPMN 2.0 XML，不进文本管线。
#: 同样用中性格式名——bpmn-js 只是渲染 / 编辑引擎，存的是标准交换格式。
CONTENT_TYPE_BPMN = "bpmn"
#: 演示文稿（ADR 0254）：正文存 deck JSON（结构化 block + 主题），不进双链 / 图谱，
#: 但**进全文检索**（标题 + 讲稿 + 页文本）。中性格式名（ADR 0203 D14）。
CONTENT_TYPE_SLIDES = "slides"
# 原件族（ADR 0025）：PDF / 图片 / Excel / PowerPoint 原样存档，正文只读
CONTENT_TYPE_PDF = "pdf"
CONTENT_TYPE_IMAGE = "image"
CONTENT_TYPE_XLSX = "xlsx"
CONTENT_TYPE_PPTX = "pptx"
CONTENT_TYPE_MHTML = "mhtml"
#: Word 原件存档（ADR 0087）：`.docx` 以 archive 模式导入时的渲染族
CONTENT_TYPE_WORD = "word"
#: Visio 图文档（ADR 0238）：`.vsdx` / `.vsd` 原样存档，正文只读。
#: 取值用**中性格式名**而非第三方产品名（ADR 0203 D14）——LibreOffice 只是转换引擎。
#: 查看走服务端转 PDF（复用 pdf-worker），不解析 VSDX 内部结构（D5）。
CONTENT_TYPE_VSDX = "vsdx"
#: 原件族集合：这些文档不参与 Markdown 写路径
ASSET_CONTENT_TYPES = (
    CONTENT_TYPE_PDF,
    CONTENT_TYPE_IMAGE,
    CONTENT_TYPE_XLSX,
    CONTENT_TYPE_PPTX,
    CONTENT_TYPE_MHTML,
    CONTENT_TYPE_WORD,
    CONTENT_TYPE_VSDX,
)

CHANGE_TYPE_MANUAL = "manual"
CHANGE_TYPE_IMPORT = "auto_import"
CHANGE_TYPE_ROLLBACK = "rollback"
#: 跨工作区移动后的引用修复（ADR 0156）：由系统改写正文生成的新版本
CHANGE_TYPE_MOVE_REPAIR = "move_repair"
CHANGE_TYPES = (CHANGE_TYPE_MANUAL, CHANGE_TYPE_IMPORT, CHANGE_TYPE_ROLLBACK, CHANGE_TYPE_MOVE_REPAIR)

SHARE_PERM_VIEWER = "viewer"
SHARE_PERM_EDITOR = "editor"

# 分级存储阈值（字节数）
INLINE_MAX_SIZE = 50 * 1024  # ≤50KB 直接存 DB
EXTERNAL_MIN_SIZE = 2 * 1024 * 1024  # >2MB 落文件系统，DB 存路径


class Document(TimestampMixin, Base):
    """文档：工作区下的 Markdown 文档或文件夹节点."""

    __tablename__ = "documents_document"
    __table_args__ = (
        Index("ix_documents_document_ws_parent", "workspace_id", "parent_id", "sort_order"),
        {"extend_existing": True},
    )

    workspace_id: Mapped[int] = mapped_column(
        ForeignKey("workspaces_workspace.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    parent_id: Mapped[int | None] = mapped_column(
        ForeignKey("documents_document.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    title: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    slug: Mapped[str | None] = mapped_column(String(500), nullable=True, unique=True)
    content_type: Mapped[str] = mapped_column(String(32), nullable=False, default=CONTENT_TYPE_MARKDOWN)

    # 解析提取的元数据
    author: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    toc_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)

    # 状态
    status: Mapped[str] = mapped_column(String(20), nullable=False, default=DOC_STATUS_DRAFT, index=True)
    is_folder: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, index=True)
    # 回收站元数据：删除时间与操作人（历史数据为 NULL，仅表示"删除时刻未知"）。
    # 文件夹级联删除时整棵子树写入同一个 deleted_at，恢复时据此精确还原同批次子项，
    # 不连带复活"先被单独删除"的节点。
    deleted_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    deleted_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )

    # 文档级默认排版模板（ADR 0177 P3）：``builtin:<key>`` 或本工作区导出模板 id，
    # NULL = 跟随工作区默认。不设外键：允许悬空引用，解析失败静默回落（D8 / I3）。
    export_template_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)

    # 大文件外存路径（NULL = 内容内联在 document_versions）
    content_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    content_size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    # 原件（ADR 0025）：非 Markdown 格式的文件原样存档，file_key 指向工作区上传目录
    asset_file_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    asset_mime: Mapped[str] = mapped_column(String(128), nullable=False, default="")

    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True, index=True
    )
    updated_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )

    # ── 维护责任人 + 复审节律（ADR 0229 P2）────────────────────
    # 解析链：maintainer_id → created_by_id → 工作区 owner（读时计算，不落冗余列）。
    maintainer_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # 复审周期（天）。NULL = 不参与复审（I5：只产收件箱条目，不阻断任何写路径）
    review_cycle_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_reviewed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # 关系
    versions: Mapped[list[DocumentVersion]] = relationship(
        back_populates="document",
        cascade="all, delete-orphan",
        order_by="DocumentVersion.version_number.desc()",
    )
    tags: Mapped[list[Tag]] = relationship(secondary="documents_documenttag", back_populates="documents")


class DocumentVersion(TimestampMixin, Base):
    """文档版本：每次保存自动创建的不可变内容快照."""

    __tablename__ = "documents_documentversion"
    __table_args__ = (
        UniqueConstraint("document_id", "version_number", name="uq_docver_doc_num"),
        {"extend_existing": True},
    )

    document_id: Mapped[int] = mapped_column(
        ForeignKey("documents_document.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    version_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    content_html: Mapped[str | None] = mapped_column(Text, nullable=True)  # 渲染缓存（预留）
    content_size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    content_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)

    change_summary: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    change_type: Mapped[str] = mapped_column(String(20), nullable=False, default=CHANGE_TYPE_MANUAL)

    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )

    document: Mapped[Document] = relationship(back_populates="versions")


class Tag(TimestampMixin, Base):
    """标签：工作区级，可关联多个文档."""

    __tablename__ = "documents_tag"
    __table_args__ = (
        UniqueConstraint("workspace_id", "name", name="uq_documents_tag_ws_name"),
        {"extend_existing": True},
    )

    workspace_id: Mapped[int] = mapped_column(
        ForeignKey("workspaces_workspace.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    color: Mapped[str] = mapped_column(String(7), nullable=False, default="#1890FF")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    doc_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    documents: Mapped[list[Document]] = relationship(secondary="documents_documenttag", back_populates="tags")


class DocumentTag(Base):
    """文档-标签关联."""

    __tablename__ = "documents_documenttag"
    __table_args__ = {"extend_existing": True}

    document_id: Mapped[int] = mapped_column(ForeignKey("documents_document.id", ondelete="CASCADE"), primary_key=True)
    tag_id: Mapped[int] = mapped_column(
        ForeignKey("documents_tag.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    tagged_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    tagged_by_id: Mapped[int | None] = mapped_column(ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True)


class DocumentShare(TimestampMixin, Base):
    """文档分享链接."""

    __tablename__ = "documents_share"
    __table_args__ = {"extend_existing": True}

    document_id: Mapped[int] = mapped_column(
        ForeignKey("documents_document.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    token: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    permission: Mapped[str] = mapped_column(String(20), nullable=False, default=SHARE_PERM_VIEWER)
    password_hash: Mapped[str | None] = mapped_column(String(200), nullable=True)
    expires_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    view_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, index=True)
    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )


# ── 文档个人草稿（保存不落版本；显式提交后才生成版本 / 修改申请） ──


class DocumentDraft(TimestampMixin, Base):
    """个人工作草稿：每位用户对每篇文档至多一份，仅供本人读写.

    设计意图（替代「保存即提交」）：
    - 保存只更新本表，不创建 ``DocumentVersion``，正式内容不受影响；
    - 显式提交时才把草稿落库为版本（有直编资格）或修改申请；
    - ``base_version_number`` 记录开始编辑时所基于的版本，提交时用于
      段落级三方合并与修改申请的基准漂移判定。
    """

    __tablename__ = "documents_draft"
    __table_args__ = (
        UniqueConstraint("document_id", "user_id", name="uq_documents_draft_doc_user"),
        {"extend_existing": True},
    )

    document_id: Mapped[int] = mapped_column(
        ForeignKey("documents_document.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(ForeignKey("accounts_user.id", ondelete="CASCADE"), nullable=False, index=True)
    content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    content_size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    base_version_number: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    def __repr__(self) -> str:  # pragma: no cover - 调试辅助
        return f"DocumentDraft(document_id={self.document_id}, user_id={self.user_id})"


# ── 文档修改申请（双轨制写入：viewer / 关闭直编的 editor 保存时生成） ──

DCR_STATUS_OPEN = "open"
# 优先级枚举：与表侧 change_requests.models 同值（ADR 0229 §1，两侧共用一套词）
DCR_PRIORITY_LOW = "low"
DCR_PRIORITY_NORMAL = "normal"
DCR_PRIORITY_HIGH = "high"
DCR_PRIORITIES = (DCR_PRIORITY_LOW, DCR_PRIORITY_NORMAL, DCR_PRIORITY_HIGH)
DCR_STATUS_MERGED = "merged"
DCR_STATUS_CLOSED = "closed"
DCR_STATUSES = (DCR_STATUS_OPEN, DCR_STATUS_MERGED, DCR_STATUS_CLOSED)


class DocumentChangeRequest(TimestampMixin, Base):
    """文档修改申请：对单篇文档正文的待审改动，通过后才生成新的文档版本.

    - ``base_version_number``：提交者编辑时所基于的版本号（0 = 空文档），
      merge 与 stale 判定均以它为基准；
    - ``proposed_content``：待审正文全文，未生效、不占用 document_versions；
    - 同一文档可并存多个 open 申请，版本前进一步后其余 open 申请置 ``stale``。
    """

    __tablename__ = "documents_changerequest"
    __table_args__ = (
        Index("ix_documents_changerequest_doc_status", "document_id", "status"),
        {"extend_existing": True},
    )

    document_id: Mapped[int] = mapped_column(
        ForeignKey("documents_document.id", ondelete="CASCADE"), nullable=False, index=True
    )
    workspace_id: Mapped[int] = mapped_column(
        ForeignKey("workspaces_workspace.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    # 待审正文全文 + 字节数（列表页展示规模，无需回读正文）
    proposed_content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    proposed_size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    change_summary: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    # 提交时的内容基准版本号（0 = 空文档）
    base_version_number: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=DCR_STATUS_OPEN, index=True)
    # 基准过期标记：提交后文档又前进了版本，合并前需刷新基准
    stale: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    submitted_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True, index=True
    )
    reviewed_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    review_comment: Mapped[str] = mapped_column(Text, nullable=False, default="")

    # ── 分发与审查（ADR 0229 P1，与表侧同口径）────────────────
    # NULL = 未指派，读取时回退派生规则；指派不改变审批资格（H64）。
    assignee_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True, index=True
    )
    assigned_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )
    assigned_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    priority: Mapped[str] = mapped_column(String(8), nullable=False, default=DCR_PRIORITY_NORMAL)
    due_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    def __repr__(self) -> str:  # pragma: no cover - 调试辅助
        return f"DocumentChangeRequest(id={self.id}, document_id={self.document_id}, status={self.status!r})"


# ── 文档问题清单（文档级 Issue：数据表问题清单的文档对应物） ──
# 类别 / 状态取值复用 issues 插件的常量，保证两类问题清单的前端标签一致；
# 载体独立：问题挂在文档上，随文档级联删除。

DI_ACTION_CREATED = "created"
DI_ACTION_CLOSED = "closed"
DI_ACTION_REOPENED = "reopened"


class DocumentPin(TimestampMixin, Base):
    """文档置顶（个人）：每个用户维护自己的置顶集合，互不影响.

    设计取舍：与「工作区置顶」一致做成**按用户**（`WorkspaceMember.pinned` 亦是个人偏好），
    避免某个成员置顶后影响整工作区的树顺序。
    """

    __tablename__ = "documents_pin"
    __table_args__ = (
        UniqueConstraint("document_id", "user_id", name="uq_documents_pin_doc_user"),
        {"extend_existing": True},
    )

    # id / created_at / updated_at 由 TimestampMixin 提供
    # （重复声明 id 会触发 pyrefly missing-override-decorator）
    document_id: Mapped[int] = mapped_column(
        ForeignKey("documents_document.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(ForeignKey("accounts_user.id", ondelete="CASCADE"), nullable=False, index=True)


class DocumentIssue(TimestampMixin, Base):
    """文档问题：文档上的反馈条目（数据错误/建议/疑问等）."""

    __tablename__ = "documents_issue"
    __table_args__ = (
        Index("ix_documents_issue_ws_status", "workspace_id", "status"),
        {"extend_existing": True},
    )

    workspace_id: Mapped[int] = mapped_column(
        ForeignKey("workspaces_workspace.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[int] = mapped_column(
        ForeignKey("documents_document.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    category: Mapped[str] = mapped_column(String(32), nullable=False, default=ISSUE_CATEGORY_OTHER)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=ISSUE_STATUS_OPEN, index=True)
    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True, index=True
    )

    comments: Mapped[list[DocumentIssueComment]] = relationship(back_populates="issue", cascade="all, delete-orphan")
    events: Mapped[list[DocumentIssueEvent]] = relationship(back_populates="issue", cascade="all, delete-orphan")

    def __repr__(self) -> str:  # pragma: no cover - 调试辅助
        return f"DocumentIssue(id={self.id}, document_id={self.document_id}, status={self.status!r})"


class DocumentIssueComment(TimestampMixin, Base):
    """文档问题评论."""

    __tablename__ = "documents_issuecomment"
    __table_args__ = {"extend_existing": True}

    issue_id: Mapped[int] = mapped_column(
        ForeignKey("documents_issue.id", ondelete="CASCADE"), nullable=False, index=True
    )
    content: Mapped[str] = mapped_column(Text, nullable=False)
    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )

    issue: Mapped[DocumentIssue] = relationship(back_populates="comments")


class DocumentChart(TimestampMixin, Base):
    """图表实例（ADR 0048）：模板 key + 用户 config，渲染在请求期完成.

    - 类别 / 模板是代码注册表（``services.charts.registry``），实例只存
      ``template_key + config``，模板升级后旧实例自动获得修复（I6）；
    - 无软删除：物理删除，正文引用处按 I5 降级为占位文字。
    """

    __tablename__ = "documents_chart"
    __table_args__ = (
        Index("ix_documents_chart_ws", "workspace_id"),
        {"extend_existing": True},
    )

    workspace_id: Mapped[int] = mapped_column(
        ForeignKey("workspaces_workspace.id", ondelete="CASCADE"),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    template_key: Mapped[str] = mapped_column(String(64), nullable=False)
    # 模板 schema 的完整配置：caption / labels / theme / data
    config: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )
    updated_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )

    def __repr__(self) -> str:  # pragma: no cover - 调试辅助
        return f"DocumentChart(id={self.id}, template_key={self.template_key!r})"


class DocumentIssueEvent(Base):
    """文档问题状态事件流水：记录谁在何时创建/关闭/重开问题."""

    __tablename__ = "documents_issueevent"
    __table_args__ = {"extend_existing": True}

    id: Mapped[int] = mapped_column(primary_key=True)
    issue_id: Mapped[int] = mapped_column(
        ForeignKey("documents_issue.id", ondelete="CASCADE"), nullable=False, index=True
    )
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    issue: Mapped[DocumentIssue] = relationship(back_populates="events")


class ExportTemplate(TimestampMixin, Base):
    """导出模板（ADR 0152）：工作区级的 Word / PDF 排版配置.

    - ``config`` 是 ``ExportTemplateConfig`` 的规范化 dump，写入前强校验；
    - 内置预设（``BUILTIN_TEMPLATES``）不列表，只能被引用或另存为自定义；
    - ``is_default`` 每工作区至多一条（由服务层在同一事务内保证），
      未设默认时导出走内置 ``research``（研究报告）。
    """

    __tablename__ = "documents_exporttemplate"
    __table_args__ = (
        UniqueConstraint("workspace_id", "name", name="uq_documents_exporttemplate_ws_name"),
        Index("ix_documents_exporttemplate_ws_default", "workspace_id", "is_default"),
        {"extend_existing": True},
    )

    workspace_id: Mapped[int] = mapped_column(
        ForeignKey("workspaces_workspace.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    config: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )

    def __repr__(self) -> str:  # pragma: no cover - 调试辅助
        return f"ExportTemplate(id={self.id}, name={self.name!r})"


class ContentTemplate(TimestampMixin, Base):
    """内容模板（需求 0169）：工作区级的「从模板新建文档」正文骨架.

    与 ``ExportTemplate``（docx/pdf 排版配置，ADR 0152）完全独立：本表只存 Markdown
    正文骨架，新建文档时作为初始 content 写入，不参与导出渲染，也不预置内置行。
    """

    __tablename__ = "documents_contenttemplate"
    __table_args__ = (
        UniqueConstraint("workspace_id", "name", name="uq_documents_contenttemplate_ws_name"),
        {"extend_existing": True},
    )

    workspace_id: Mapped[int] = mapped_column(
        ForeignKey("workspaces_workspace.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    content_markdown: Mapped[str] = mapped_column(Text, nullable=False, default="")
    description: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    icon: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    # 内容模板自带的排版模板（ADR 0177 P3）：「从模板新建」时写入新文档；
    # 格式与文档绑定列同源，NULL = 不绑定，建出的文档跟随工作区默认。
    export_template_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )

    def __repr__(self) -> str:  # pragma: no cover - 调试辅助
        return f"ContentTemplate(id={self.id}, name={self.name!r})"


class SlidesTemplate(TimestampMixin, Base):
    """演示文稿模板（ADR 0254 C12 / P2）：工作区级自定义 deck 骨架.

    与内置库（``services/slides_builtins.py``，代码常量）分工：内置库只读、随发版走；
    本表存用户「另存为模板」的产物，随工作区备份往返。

    **只存 deck 正文**：主题 / 页型 / 版面都在 deck JSON 里（C2 的单一真相），
    不再拆列，避免「表里的 theme 与正文里的 theme 打架」这类双源问题。
    """

    __tablename__ = "documents_slidestemplate"
    __table_args__ = (
        UniqueConstraint("workspace_id", "name", name="uq_documents_slidestemplate_ws_name"),
        {"extend_existing": True},
    )

    workspace_id: Mapped[int] = mapped_column(
        ForeignKey("workspaces_workspace.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    icon: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    #: deck JSON 正文（已过 slides.validate_deck，写入口校验）
    deck_json: Mapped[str] = mapped_column(Text, nullable=False, default="")
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts_user.id", ondelete="SET NULL"), nullable=True
    )

    def __repr__(self) -> str:  # pragma: no cover - 调试辅助
        return f"SlidesTemplate(id={self.id}, name={self.name!r})"


__all__ = [
    "ASSET_CONTENT_TYPES",
    "CHANGE_TYPES",
    "CHANGE_TYPE_IMPORT",
    "CHANGE_TYPE_MANUAL",
    "CHANGE_TYPE_MOVE_REPAIR",
    "CHANGE_TYPE_ROLLBACK",
    "CONTENT_TYPE_BPMN",
    "CONTENT_TYPE_FOLDER",
    "CONTENT_TYPE_IMAGE",
    "CONTENT_TYPE_MARKDOWN",
    "CONTENT_TYPE_PDF",
    "CONTENT_TYPE_PPTX",
    "CONTENT_TYPE_SCENE",
    "CONTENT_TYPE_VSDX",
    "CONTENT_TYPE_WORD",
    "CONTENT_TYPE_XLSX",
    "DCR_PRIORITIES",
    "DCR_PRIORITY_HIGH",
    "DCR_PRIORITY_LOW",
    "DCR_PRIORITY_NORMAL",
    "DCR_STATUSES",
    "DCR_STATUS_CLOSED",
    "DCR_STATUS_MERGED",
    "DCR_STATUS_OPEN",
    "DI_ACTION_CLOSED",
    "DI_ACTION_CREATED",
    "DI_ACTION_REOPENED",
    "DOC_STATUSES",
    "DOC_STATUS_ARCHIVED",
    "DOC_STATUS_DRAFT",
    "DOC_STATUS_PUBLISHED",
    "EXTERNAL_MIN_SIZE",
    "INLINE_MAX_SIZE",
    "SHARE_PERM_EDITOR",
    "SHARE_PERM_VIEWER",
    "ContentTemplate",
    "Document",
    "DocumentChangeRequest",
    "DocumentChart",
    "DocumentDraft",
    "DocumentIssue",
    "DocumentIssueComment",
    "DocumentIssueEvent",
    "DocumentPin",
    "DocumentShare",
    "DocumentTag",
    "DocumentVersion",
    "ExportTemplate",
    "SlidesTemplate",
    "Tag",
]
