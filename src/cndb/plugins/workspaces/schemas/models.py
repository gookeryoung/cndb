"""workspaces 插件 Pydantic schemas."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from cndb.plugins.workspaces.models import (
    DEFAULT_STORAGE_QUOTA_BYTES,
    DEFAULT_WORKSPACE_MODULES,
    LINK_DEFAULT_TTL_DAYS,
    LINK_MAX_TTL_DAYS,
    WorkspaceRole,
    WorkspaceVisibility,
)
from cndb.plugins.workspaces.modules import normalize_modules


class WorkspaceCreate(BaseModel):
    """创建工作区请求."""

    name: str
    description: str = ""
    visibility: WorkspaceVisibility = WorkspaceVisibility.MEMBER
    tags: list[str] = []
    allow_edit: bool = True
    modules: list[str] = DEFAULT_WORKSPACE_MODULES
    team_id: int | None = None

    @field_validator("modules", mode="before")
    @classmethod
    def _normalize_modules(cls, v: Any) -> list[str]:
        """模块集合校验：非空、白名单、去重、固定顺序（ADR 0080 I1）."""
        return normalize_modules(v)


class WorkspaceUpdate(BaseModel):
    """更新工作区请求（部分字段）."""

    model_config = ConfigDict(from_attributes=True)
    name: str | None = None
    description: str | None = None
    visibility: WorkspaceVisibility | None = None
    tags: list[str] | None = None
    allow_edit: bool | None = None
    modules: list[str] | None = None
    team_id: int | None = None

    @field_validator("modules", mode="before")
    @classmethod
    def _normalize_modules(cls, v: Any) -> list[str] | None:
        """None 表示不改；否则非空、白名单、去重、固定顺序（空集 / 非法值 422）."""
        if v is None:
            return None
        return normalize_modules(v)


class WorkspaceResponse(BaseModel):
    """工作区响应."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    description: str
    visibility: WorkspaceVisibility
    tags: list[str]
    allow_edit: bool
    modules: list[str] = DEFAULT_WORKSPACE_MODULES
    # 存储配额（字节），默认 100MB；由系统管理员在管理台「空间分配」调整
    storage_quota_bytes: int = DEFAULT_STORAGE_QUOTA_BYTES
    # 所属团队（ADR 0153 D3）：None = 个人工作区
    team_id: int | None = None
    team: dict[str, Any] | None = None
    created_by_id: int | None
    created_at: datetime
    updated_at: datetime


class WorkspaceWithPinnedResponse(WorkspaceResponse):
    """列表响应：附带当前用户的 pinned 状态、统计和在该工作区的角色."""

    pinned: bool = False
    table_count: int = 0
    member_count: int = 0
    # 文档计数（需求 0093；展开详情页展示；ADR 0211 移除 design_count）
    document_count: int = 0
    current_user_role: WorkspaceRole | None = None


class WorkspaceDetailResponse(WorkspaceResponse):
    """工作区详情响应：附带拥有者信息、统计和当前用户角色."""

    model_config = ConfigDict(from_attributes=True)
    # 拥有者简要信息
    owner: dict[str, Any] | None = None
    # 统计信息
    table_count: int = 0
    member_count: int = 0
    view_count: int = 0
    total_rows: int = 0
    # 文档计数（需求 0093）：文件夹与回收站内容不计入（ADR 0211 移除 design_count）
    document_count: int = 0
    # 已用存储空间（字节）：附件 + 文档外存内容
    storage_bytes: int = 0
    # 当前请求用户在该工作区的角色（null 表示非成员）
    current_user_role: WorkspaceRole | None = None


# ── 贡献统计 schemas（需求 0126） ──────────────────────


class WorkspaceContributionItem(BaseModel):
    """单个用户的贡献统计行."""

    user_id: int
    username: str | None = None
    nickname: str | None = None
    # 当前工作区角色；None = 已移出工作区的曾为编辑者
    role: WorkspaceRole | None = None
    is_member: bool = False
    # 当前不是 owner / editor（含已移出）但存在直接写活动
    is_former_editor: bool = False
    rows_created: int = 0
    rows_updated: int = 0
    documents_created: int = 0
    documents_edited: int = 0
    total: int = 0
    last_active_at: datetime | None = None


class WorkspaceContributionDailyItem(BaseModel):
    """按天时序中的非零计数项（近 12 个月）."""

    date: date
    user_id: int
    count: int


class WorkspaceContributionsResponse(BaseModel):
    """工作区贡献统计响应（累计全部时间，另附近 12 个月按天时序）."""

    generated_at: datetime
    #: 按天时序窗口（含端点）
    timeline_start: date
    timeline_end: date
    #: 仅含窗口内且计数非零的 (日期, 用户) 组合
    daily: list[WorkspaceContributionDailyItem] = []
    items: list[WorkspaceContributionItem] = []


class WorkspaceCapabilitiesResponse(BaseModel):
    """工作区能力位（ADR 0153 D5：前端门控唯一数据源）.

    ``team_role`` 在 P0 恒为 None（团队表未落地），P1 接入后只多取值、不改形状。
    """

    data_role: str | None
    team_role: str | None
    capabilities: list[str]
    sources: dict[str, str]


# ── 成员 schemas ──────────────────────────────────────


class MemberAddRequest(BaseModel):
    """添加成员请求."""

    username: str
    role: WorkspaceRole


class MemberBatchItem(BaseModel):
    """批量加成员的单项（ADR 0154 D12；角色不得为 owner）."""

    username: str
    role: WorkspaceRole = WorkspaceRole.VIEWER


class MemberBatchRequest(BaseModel):
    """批量加成员请求（上限 200，由服务层校验）."""

    items: list[MemberBatchItem]


class MemberBatchResponse(BaseModel):
    """批量加成员结果（逐项成败，便于前端提示）."""

    added: list[str] = []
    skipped: list[str] = []
    errors: list[dict[str, str]] = []


class MemberUpdateRequest(BaseModel):
    """修改成员角色请求."""

    role: WorkspaceRole


class WorkspaceOwnerTransferRequest(BaseModel):
    """转让工作区所有权请求."""

    user_id: int


class MemberUserBrief(BaseModel):
    """成员列表中的用户简要信息."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    username: str
    nickname: str
    email: str | None = None


class WorkspaceMemberResponse(BaseModel):
    """成员响应."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    workspace_id: int
    user_id: int
    role: WorkspaceRole
    pinned: bool
    created_at: datetime
    user: MemberUserBrief


# ── 团队 schemas（ADR 0153 P1） ───────────────────────


class TeamPolicyPayload(BaseModel):
    """团队策略载荷（缺键按默认值补齐，未知键丢弃；见 services/teams.normalize_team_policy）."""

    default_workspace_role: str = "none"
    allowed_modules: list[str] | None = None
    default_storage_quota_bytes: int | None = None
    allow_member_invite: bool = False


class TeamCreate(BaseModel):
    """创建团队请求（创建者自动成为 team_owner）."""

    name: str
    slug: str | None = None
    description: str = ""


class TeamUpdate(BaseModel):
    """更新团队请求（仅 team_owner；policy 缺省表示不改）."""

    name: str | None = None
    description: str | None = None
    policy: TeamPolicyPayload | None = None


class TeamResponse(BaseModel):
    """团队响应：附当前用户角色与统计（工作区数 / 成员数）."""

    id: int
    name: str
    slug: str
    description: str
    policy: dict[str, Any]
    created_by_id: int | None
    created_at: datetime
    updated_at: datetime
    current_user_role: str | None = None
    workspace_count: int = 0
    member_count: int = 0


class TeamMemberAddRequest(BaseModel):
    """添加团队成员请求."""

    username: str
    role: str = "member"


class TeamMemberUpdateRequest(BaseModel):
    """修改团队成员角色请求."""

    role: str


class TeamMemberResponse(BaseModel):
    """团队成员响应."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    team_id: int
    user_id: int
    role: str
    user: MemberUserBrief


class TeamWorkspaceItem(BaseModel):
    """团队下的工作区（平铺列表，无树：ADR 0153 C1）."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    description: str = ""
    visibility: WorkspaceVisibility
    modules: list[str] = DEFAULT_WORKSPACE_MODULES
    member_count: int = 0
    #: 当前用户是否已是该工作区成员（自助加入按钮的显隐依据，ADR 0153 P2）
    is_member: bool = False
    updated_at: datetime


# ── 团队迁入工作区 schemas（ADR 0239 P0） ───────────


class TeamImportCandidate(BaseModel):
    """迁入候选：本人为 owner 且不属于目标团队的工作区（ADR 0239 C3）."""

    id: int
    name: str
    visibility: WorkspaceVisibility
    modules: list[str] = DEFAULT_WORKSPACE_MODULES
    member_count: int = 0
    #: 迁入前的所属团队（None = 个人工作区）
    team: dict[str, Any] | None = None
    updated_at: datetime


class TeamImportEffectiveRead(BaseModel):
    """迁入后「团队成员（非工作区成员）」的数据面（只由可见性 + 策略推导，I2）."""

    role: str | None = None
    source: str | None = None


class TeamImportPreviewResponse(BaseModel):
    """迁入预检（只读，不写库 / 不写缓存 / 不写事件）."""

    workspace: TeamImportCandidate
    source_team: dict[str, Any] | None = None
    target_team: dict[str, Any]
    #: 目标团队策略不允许但工作区已启用的模块（非空 = 执行时 400，不静默裁剪）
    modules_blocked: list[str] = []
    effective_read: TeamImportEffectiveRead
    warnings: list[str] = []


class TeamImportRequest(BaseModel):
    """执行迁入：只带工作区 id（归属变更不携带其它字段，I1）."""

    workspace_id: int


class TeamImportResponse(BaseModel):
    """迁入结果：迁入后的工作区 + 源 / 目标团队 + 可见范围摘要."""

    workspace: TeamImportCandidate
    source_team: dict[str, Any] | None = None
    target_team: dict[str, Any]
    effective_read: TeamImportEffectiveRead
    warnings: list[str] = []


# ── 工作区链接 schemas（ADR 0154 P0） ───────────────


class WorkspaceLinkCreate(BaseModel):
    """发起链接申请（消费方）。"""

    source_workspace_id: int
    target_table_id: int
    target_view_id: int | None = None
    alias: str | None = Field(default=None, max_length=64)
    ttl_days: int = Field(default=LINK_DEFAULT_TTL_DAYS, ge=1, le=LINK_MAX_TTL_DAYS)
    note: str = Field(default="", max_length=200)
    #: 受众：members = 批量只读成员（A 期默认）/ team = 团队数据授权（B′）
    audience: Literal["members", "team"] = "members"
    #: audience=team 时必填：被授团队
    team_id: int | None = None


class TeamAccessCreate(BaseModel):
    """授「团队 = viewer / editor」（ADR 0163 D2）：仍只产数据面，有效期 1–365 天。"""

    team_id: int
    role: Literal["viewer", "editor"] = "viewer"
    ttl_days: int = Field(default=LINK_DEFAULT_TTL_DAYS, ge=1, le=LINK_MAX_TTL_DAYS)
    note: str = Field(default="", max_length=200)


class TeamAccessResponse(BaseModel):
    """团队数据授权响应."""

    id: int
    workspace_id: int
    team_id: int
    team_name: str = ""
    role: str
    expires_at: datetime | None = None
    active: bool = True
    note: str = ""
    granted_by_id: int | None = None
    created_at: datetime
    updated_at: datetime


class WorkspaceLinkApprove(BaseModel):
    """批准链接（源工作区所有者）；可覆盖有效期。"""

    ttl_days: int | None = Field(default=None, ge=1, le=LINK_MAX_TTL_DAYS)


class WorkspaceLinkResponse(BaseModel):
    """链接响应（含来源 / 批准人与当前用户是否可读）。"""

    id: int
    workspace_id: int
    source_workspace_id: int
    source_workspace_name: str = ""
    target_type: str
    target_table_id: int
    target_table_name: str = ""
    target_view_id: int | None = None
    alias: str
    status: str
    ttl_days: int
    expires_at: datetime | None = None
    created_by_id: int | None = None
    approved_by_name: str | None = None
    approved_at: datetime | None = None
    note: str = ""
    #: 受众与（B′ 时）被授团队
    audience: str = "members"
    granted_team_id: int | None = None
    granted_team_name: str | None = None
    #: 当前用户能否读到源表数据（A 期 = 是否在源工作区有 READ）
    readable: bool = False
    created_at: datetime
    updated_at: datetime


class PinRequest(BaseModel):
    """钉住切换请求."""

    workspace_id: int


class PinToggleResponse(BaseModel):
    """钉住切换响应."""

    pinned: bool


# ── 工作区级导入导出 schemas ─────────────────────────


class WorkspaceExportResponse(BaseModel):
    """工作区整体导出 JSON 响应."""

    version: str
    exported_at: datetime
    workspace: dict[str, Any]
    tables: list[dict[str, Any]]


class WorkspaceImportRequest(BaseModel):
    """工作区整体导入请求（JSON body 或 FormData 文件解析后的 JSON）."""

    json_data: dict[str, Any]


class WorkspaceImportResponse(BaseModel):
    """工作区整体导入响应."""

    imported_tables: int
    imported_rows: int
    imported_views: int
    imported_documents: int = 0
    """成功导入的文档数（仅最新正文；旧版备份无 documents 键时为 0）。"""
    imported_sync_jobs: int = 0
    """成功导入的外部数据同步任务数（v5 起；旧版备份无 sync_jobs 键时为 0）。"""
    imported_charts: int = 0
    """成功导入的文档图表实例数（v8 起；旧版备份无 charts 键时为 0）。"""
    imported_pipelines: int = 0
    """成功导入的流水线定义数（v10 起；旧版备份无 pipelines 键时为 0）。"""
    imported_change_requests: int = 0
    """成功导入的表修改申请数（ADR 0229 起；旧版备份无 change_requests 键时为 0）。"""
    imported_templates: int = 0
    """成功导入的文档导出模板数（v17 起；旧版备份无 templates 键时为 0）。"""
    imported_content_templates: int = 0
    #: 演示文稿自定义模板（ADR 0254 P2）
    imported_slides_templates: int = 0
    """成功导入的文档内容模板数（需求 0169 起；旧版备份无 content_templates 键时为 0）。"""
    errors: list[str] = []
    """部分内容导入失败/跳过的明细（空列表表示全部成功）。"""


class WorkspaceArchiveTarget(BaseModel):
    """归档导入时可覆盖恢复的已有工作区（当前用户为 owner）."""

    id: int
    name: str
    role: WorkspaceRole = WorkspaceRole.OWNER


class WorkspaceArchiveInspectResponse(BaseModel):
    """归档导入前的预检信息（不落库）.

    前端据 ``existing_workspace`` 决定是否展示「覆盖恢复到已有工作区」入口：
    只有归档内工作区名与当前用户为 owner 的既有工作区同名时才返回该字段。
    """

    workspace_name: str
    backup_version: str
    created_at: datetime | None = None
    include_secrets: bool = True
    stats: dict[str, Any] = {}
    existing_workspace: WorkspaceArchiveTarget | None = None


class WorkspaceCreateFromBackup(BaseModel):
    """从备份 JSON 创建工作区请求."""

    name: str | None = None
    """新工作区名称，为空则使用备份文件中的 workspace.name."""

    json_data: dict[str, Any]
    """备份文件的完整 JSON 内容."""


class WorkspaceCreateFromBackupResponse(BaseModel):
    """从备份创建工作区响应."""

    workspace: WorkspaceResponse
    imported_tables: int
    imported_rows: int
    imported_views: int
    imported_documents: int = 0
    """成功导入的文档数（仅最新正文；旧版备份无 documents 键时为 0）。"""
    imported_sync_jobs: int = 0
    """成功导入的外部数据同步任务数（v5 起；旧版备份无 sync_jobs 键时为 0）。"""
    imported_charts: int = 0
    """成功导入的文档图表实例数（v8 起；旧版备份无 charts 键时为 0）。"""
    imported_pipelines: int = 0
    """成功导入的流水线定义数（v10 起；旧版备份无 pipelines 键时为 0）。"""
    imported_change_requests: int = 0
    """成功导入的表修改申请数（ADR 0229 起；旧版备份无 change_requests 键时为 0）。"""
    errors: list[str] = []
    """部分内容导入失败/跳过的明细（空列表表示全部成功）。"""


# ── Role schemas ──────────────────────────────────────


class RoleCreate(BaseModel):
    """创建数据角色请求."""

    code: str
    name: str
    description: str = ""
    permissions: dict[str, bool] = {}

    @field_validator("permissions", mode="before")
    @classmethod
    def _strict_bool_perms(cls, v: Any) -> dict[str, bool]:
        if v is None:
            return {}
        if not isinstance(v, dict):
            raise ValueError("permissions 必须是对象")
        for key, val in v.items():
            if not isinstance(val, bool):
                raise ValueError(f"permissions.{key} 必须为 bool，实际为 {type(val).__name__}")
        return dict(v)


class RoleUpdate(BaseModel):
    """更新数据角色请求（部分字段）."""

    model_config = ConfigDict(from_attributes=True)
    name: str | None = None
    description: str | None = None
    permissions: dict[str, bool] | None = None

    @field_validator("permissions", mode="before")
    @classmethod
    def _strict_bool_perms(cls, v: Any) -> dict[str, bool] | None:
        if v is None:
            return None
        if not isinstance(v, dict):
            raise ValueError("permissions 必须是对象")
        for key, val in v.items():
            if not isinstance(val, bool):
                raise ValueError(f"permissions.{key} 必须为 bool，实际为 {type(val).__name__}")
        return dict(v)


class RoleResponse(BaseModel):
    """数据角色响应."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    code: str
    name: str
    description: str
    permissions: dict[str, bool]
    is_builtin: bool
    created_at: datetime
    updated_at: datetime


__all__ = [
    "MemberAddRequest",
    "MemberBatchItem",
    "MemberBatchRequest",
    "MemberBatchResponse",
    "MemberUpdateRequest",
    "MemberUserBrief",
    "PinRequest",
    "PinToggleResponse",
    "RoleCreate",
    "RoleResponse",
    "RoleUpdate",
    "TeamAccessCreate",
    "TeamAccessResponse",
    "TeamCreate",
    "TeamMemberAddRequest",
    "TeamMemberResponse",
    "TeamMemberUpdateRequest",
    "TeamPolicyPayload",
    "TeamResponse",
    "TeamUpdate",
    "TeamWorkspaceItem",
    "WorkspaceCapabilitiesResponse",
    "WorkspaceCreate",
    "WorkspaceCreateFromBackup",
    "WorkspaceCreateFromBackupResponse",
    "WorkspaceDetailResponse",
    "WorkspaceExportResponse",
    "WorkspaceImportRequest",
    "WorkspaceImportResponse",
    "WorkspaceMemberResponse",
    "WorkspaceOwnerTransferRequest",
    "WorkspaceResponse",
    "WorkspaceUpdate",
    "WorkspaceWithPinnedResponse",
]
