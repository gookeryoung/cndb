"""tables 插件 Pydantic schemas."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

from cndb.plugins.tables.models import ViewVisibility

# ── DataTable schemas ─────────────────────────────────


class TableCreate(BaseModel):
    """创建数据表 —— 可选同时从其他表引入字段.

    三种引入方式互斥（优先级从高到低）：
    - import_field_ids: 精确指定源字段 id 列表
    - import_field_names: 按字段名匹配（优先级最低）
    - import_all_fields: True 时引入源表全部字段
    """

    name: str
    description: str = ""
    # 分组归属（可空 = 不分组，默认）；必须属于同一工作区
    group_id: int | None = None
    # 从其他表引入字段（可选）
    import_from_table_id: int | None = None
    import_field_ids: list[int] | None = None
    import_field_names: list[str] | None = None
    import_all_fields: bool = False


class TableUpdate(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    name: str | None = None
    description: str | None = None
    # None = 移出分组（未分组）；更新时显式传 null 才生效
    group_id: int | None = None
    order: int | None = None
    trashed: bool | None = None


class TableOwnerBrief(BaseModel):
    """表级拥有者简要信息（仅 id + username，用于数据表列表/详情返回）."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    username: str


class TableResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    workspace_id: int
    name: str
    db_table_name: str
    description: str = ""
    order: int
    # 分组归属（None = 未分组）
    group_id: int | None = None
    trashed: bool
    trashed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    # 可选统计字段 —— list_tables / get_table 按需填充
    field_count: int | None = None
    record_count: int | None = None
    view_count: int | None = None
    # 表级拥有者（DataTable.owner_id 关联的用户；owner_id 为空时为 None）
    owner: TableOwnerBrief | None = None
    # 数据表目录相关 —— 由 list_tables 聚合填充
    member_count: int | None = None
    my_access: str | None = None  # "owner" | "write" | "read" | "none"
    # 表级读取门槛（owner/editor/viewer；空串表示未配置，按工作区角色默认）
    read_role: str = ""
    # 是否对普通成员（viewer）受限：read_role 高于 viewer 时为 True（供管理员看「受限」标记）
    is_restricted: bool = False
    # 行级权限是否生效（默认档 row_filters 非空或存在任意 RowPermission）——
    # 评分矩阵据此判断是否禁用单元格录入，避免看不到已有行时重复建行（ADR 0136 D7）
    row_rules_active: bool = False


class ViewBrief(BaseModel):
    """视图精简摘要（嵌入 TableDetailResponse 用）."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    view_type: str
    is_default: bool
    # 可见性档位：前端据此展示「私有/指定成员/表内可见」三态标签（P3）
    visibility: ViewVisibility


class WorkspaceBrief(BaseModel):
    """表详情中嵌入的工作区精简摘要（避免前端再调一次 workspaceApi.get）."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    visibility: str = ""
    allow_edit: bool = True
    current_user_role: str | None = None


class OwnerBrief(BaseModel):
    """拥有者简要信息（对齐 WorkspaceDetailResponse.owner 的 dict 结构但保持类型安全）."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    username: str
    nickname: str = ""


class TableDetailResponse(TableResponse):
    fields: list[FieldResponse] = []
    views: list[ViewBrief] = []
    # 当前用户在该表上可执行的动作（由 check_action 批量计算）
    current_user_actions: list[str] = []
    # 表所属工作区的 owner（从 WorkspaceMember + User 查出，注意：与继承自 TableResponse 的表级 owner 区分）
    workspace_owner: OwnerBrief | None = None
    # 所属工作区摘要
    workspace: WorkspaceBrief | None = None


# ── TableGroup schemas ───────────────────────────────


class TableGroupCreate(BaseModel):
    """新建表分组."""

    name: str
    order: int | None = None


class TableGroupUpdate(BaseModel):
    """更新表分组（改名 / 排序）."""

    name: str | None = None
    order: int | None = None


class TableGroupResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    workspace_id: int
    name: str
    order: int
    # True = 系统「未分组」占位行（参与排序，不可改名 / 删除）
    is_ungrouped: bool = False


# ── DataField schemas ────────────────────────────────


class FieldCreate(BaseModel):
    name: str
    field_type: str
    config: dict[str, Any] = Field(default_factory=dict)
    required: bool = False
    is_unique: bool = False
    default_value: Any = None
    hidden: bool = False
    order: int = 0
    # 业务元数据（ADR 0188）：新建即可带上，缺省为空（「未填写」）
    business_meaning: str | None = None
    unit: str | None = None
    sensitivity: str | None = None
    owner_id: int | None = None
    standard_ref: str | None = None
    example_value: str | None = None


class FieldUpdate(BaseModel):
    name: str | None = None
    field_type: str | None = None
    config: dict[str, Any] | None = None
    required: bool | None = None
    is_unique: bool | None = None
    default_value: Any = None
    hidden: bool | None = None
    order: int | None = None
    trashed: bool | None = None
    # 业务元数据（ADR 0188）：显式传 null 表示清空
    business_meaning: str | None = None
    unit: str | None = None
    sensitivity: str | None = None
    owner_id: int | None = None
    standard_ref: str | None = None
    example_value: str | None = None


class FieldDetectOptionsRequest(BaseModel):
    """字段改为单选/多选时的「识别选项」请求体.

    target_type 决定识别语义（select 整值识别 / multiselect 按分隔符拆分）；
    delimiter 仅 multiselect 生效，默认半角逗号。
    """

    target_type: str
    delimiter: str = ","


class FieldDetectOptionsResponse(BaseModel):
    """识别结果：按首现顺序排列的唯一值列表（不持久化，由前端确认后保存）."""

    options: list[str] = Field(default_factory=list)


# ── 字段从其他表引入 schemas ─────────────────────────


class FieldImportRequest(BaseModel):
    """从其他表引入字段到当前表的请求体.

    三种字段来源互斥（优先级从高到低）：
    - field_ids:          精确指定源字段 id 列表
    - field_names:         按源字段名列表
    - import_all_fields:   True 时引入源表全部字段

    field_mapping 支持源字段 → 目标字段重命名 / 跳过：
    ``{"源字段名": "目标字段名"}`` — 重命名
    ``{"源字段名": null}``       — 跳过该源字段
    未显式列出的源字段按 源名 == 目标名 自动处理.
    """

    source_table_id: int
    field_ids: list[int] | None = None
    field_names: list[str] | None = None
    import_all_fields: bool = False
    exclude_trashed: bool = True
    skip_conflicts: bool = False
    field_mapping: dict[str, str | None] | None = None
    # 引入模式：copy=复制字段定义（默认，现状行为）；link=字段关联（自动建 link 字段 + lookup 字段，值实时解析）
    import_mode: Literal["copy", "link"] = "copy"
    # 预览模式：True 时只返回建议/缺口分析，不实际创建字段（前端先让用户确认映射再执行）
    preview_only: bool = False


class FieldImportResponse(BaseModel):
    """字段导入结果 —— 新建字段列表 + 跳过原因 + 可选的缺口分析/智能建议."""

    created: list[FieldResponse] = []
    skipped: list[str] = []
    total_source_count: int = 0
    # 总是返回 —— 前端用它渲染"参照对比"面板
    gap_analysis: dict[str, Any] | None = None
    # suggest_mapping 的建议列表，preview_only=True 时主要返回这个
    suggestions: list[dict[str, Any]] | None = None


class FieldResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    table_id: int
    name: str
    field_type: str
    db_column_name: str
    config: dict[str, Any]
    required: bool
    is_unique: bool
    default_value: Any = None
    hidden: bool = False
    order: int
    # 业务元数据（ADR 0188）
    business_meaning: str | None = None
    unit: str | None = None
    sensitivity: str | None = None
    owner_id: int | None = None
    owner_name: str | None = None
    standard_ref: str | None = None
    example_value: str | None = None
    # 分组归属（None = 未分组）
    group_id: int | None = None
    trashed: bool
    trashed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


# ── Record schemas ───────────────────────────────────


class RecordCreate(BaseModel):
    values: dict[str, Any]


class RecordUpdate(BaseModel):
    values: dict[str, Any]


class MatrixUpsertRequest(BaseModel):
    """评分矩阵单元格写入（ADR 0136）：按「对象 + 月份」upsert 一个得分.

    - ``row_value`` 是单选字段的存储值（不是展示标签）；
    - ``month`` 为 ``YYYY-MM``，服务端按 [当月1日, 次月1日) 匹配已有行；
    - ``value = None`` 表示清空已有行；没有行时不会创建空行。
    """

    row_field: str
    row_value: str
    month_field: str
    month: str
    value_field: str
    value: float | None = None


class RecordListRequest(BaseModel):
    filters: list[dict[str, Any]] = Field(default_factory=list)
    filter_logic: str = "AND"
    sorts: list[dict[str, str]] = Field(default_factory=list)
    limit: int = Field(default=100, ge=1, le=10000)
    offset: int = Field(default=0, ge=0)


class RecordListResponse(BaseModel):
    rows: list[dict[str, Any]]
    total: int
    limit: int
    offset: int
    #: keyset 游标（需求 0148）：本页满页时给出，客户端原样回传给 ``after``；末页为 None
    next_cursor: str | None = None

    @computed_field
    @property
    def items(self) -> list[dict[str, Any]]:
        """前端兼容别名 — items == rows."""
        return self.rows


class AutoIncrementPreviewResponse(BaseModel):
    """自动编号预览：字段名 → 建行时将生成的编号值（只读，不落库）."""

    values: dict[str, str] = Field(default_factory=dict)


class BulkDeleteRequest(BaseModel):
    """批量删除载荷：``row_ids`` 直传，或 ``select_all=True`` + 筛选条件（跨页全选）."""

    row_ids: list[int] = Field(default_factory=list)
    select_all: bool = False
    filters: list[dict[str, Any]] = Field(default_factory=list)
    filter_logic: str = Field(default="AND", pattern="^(AND|OR)$")


class BulkRowIds(BaseModel):
    """批量行操作载荷（回收站恢复 / 彻底删除，ADR 0139）：单次 ≤200 行."""

    row_ids: list[int] = Field(min_length=1, max_length=200)


class RecordCopyRequest(BaseModel):
    """复制行（需求 0092）：按源行原值批量复制，不触发字段自动填充 / 默认值."""

    row_ids: list[int] = Field(min_length=1, max_length=200)


# ── DataView schemas ──────────────────────────────────


class ViewCreate(BaseModel):
    name: str
    view_type: str = "grid"
    filter_type: str = "AND"
    filters: list[dict[str, Any]] = Field(default_factory=list)
    sortings: list[dict[str, str]] = Field(default_factory=list)
    field_options: dict[str, Any] = Field(default_factory=dict)
    field_order: list[str] = Field(default_factory=list)
    view_options: dict[str, Any] = Field(default_factory=dict)
    is_default: bool = False
    # 可见性档位（ADR 0003）：新建默认 private（仅创建者可见），
    # table = 继承表权限、shared = 指定成员
    visibility: ViewVisibility = ViewVisibility.PRIVATE
    # None 表示未指定顺序，创建时由后端追加到现有视图末尾
    order: int | None = None


class ViewUpdate(BaseModel):
    name: str | None = None
    view_type: str | None = None
    filter_type: str | None = None
    filters: list[dict[str, Any]] | None = None
    sortings: list[dict[str, str]] | None = None
    field_options: dict[str, Any] | None = None
    field_order: list[str] | None = None
    view_options: dict[str, Any] | None = None
    is_default: bool | None = None
    order: int | None = None
    # 乐观并发（ADR 0023 §2）：客户端带上最近一次读到的 updated_at，
    # 与库不一致时 409，避免两个编辑者互相覆盖画布配置。
    expected_updated_at: datetime | None = None


class DashboardDataRequest(BaseModel):
    """dashboard 批量取数请求（ADR 0023 §4）."""

    widget_ids: list[str] = Field(default_factory=list)
    globals: dict[str, Any] = Field(default_factory=dict)
    force: bool = False


class DashboardDataItem(BaseModel):
    widget_id: str
    dataset: dict[str, Any]
    meta: dict[str, Any]


class DashboardDataErrorItem(BaseModel):
    widget_id: str
    detail: str


class DashboardDataResponse(BaseModel):
    items: list[DashboardDataItem] = Field(default_factory=list)
    errors: list[DashboardDataErrorItem] = Field(default_factory=list)


class ViewMemberInput(BaseModel):
    """共享名单条目（开档时一次性提交，见 ``ViewVisibilityUpdate.members``）."""

    user_id: int
    role: Literal["viewer", "editor"] = "viewer"


class ViewMemberGrant(BaseModel):
    """单成员授权 / 改权请求体（``PUT /views/{id}/members/{user_id}``）."""

    role: Literal["viewer", "editor"] = "viewer"


class ViewMemberOut(BaseModel):
    """共享名单响应条目."""

    model_config = ConfigDict(from_attributes=True)
    user_id: int
    username: str = ""
    nickname: str = ""
    role: str  # viewer | editor
    # 授权当前是否有效（目标账号存在、且仍有该表 READ）。False = 已失效的残留授权，
    # 生效权实时求值，因此无需回填清理，但前端应提示并允许一键收回。
    available: bool = True


class ShareableMemberOut(BaseModel):
    """可被授权者（共享选择器数据源，``GET /views/{id}/shareable-members``）."""

    model_config = ConfigDict(from_attributes=True)
    user_id: int
    username: str = ""
    nickname: str = ""
    # 该成员是否有该表 EDIT_VIEWS —— False 时前端禁用 editor 选项（选了后端也会 422）
    can_edit_views: bool = False


class ViewVisibilityUpdate(BaseModel):
    """可见性变更请求体（``POST /views/{id}/visibility``）.

    一次完成「开档 + 授权」：

    - ``visibility`` 目标档位；切到 ``table`` 档额外需表 ``EDIT_VIEWS``（D4）
    - ``members`` 仅当目标档位为 ``shared`` 时可携带，**全量替换**共享名单；
      缺省 ``None`` 表示不动既有名单（切回 ``shared`` 时保留上次的授权）
    """

    visibility: ViewVisibility
    members: list[ViewMemberInput] | None = None


class ViewResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    table_id: int
    owner_id: int | None = None
    name: str
    view_type: str
    filter_type: str
    filters: list[dict[str, Any]]
    sortings: list[dict[str, str]]
    field_options: dict[str, Any]
    field_order: list[str]
    view_options: dict[str, Any]
    is_default: bool
    order: int
    visibility: ViewVisibility
    created_at: datetime
    updated_at: datetime
    # 当前用户对该视图的能力（由路由按三档判定填充，避免前端各写一套推断）。
    # 缺省 True 只对「刚创建/刚更新」的单视图响应成立；列表与详情一律显式覆盖。
    can_edit: bool = True
    can_manage: bool = True
    # 共享名单人数（仅 shared 档有意义）—— 列表页据此展示「已共享 N 人」
    grantee_count: int = 0


TableDetailResponse.model_rebuild()


# ── TablePermission schemas ──────────────────────────


class PermissionCreate(BaseModel):
    read_role: str = ""
    edit_records_role: str = ""
    edit_views_role: str = ""
    edit_schema_role: str = ""
    manage_data_role: str = ""
    hidden_fields: dict[str, Any] = Field(default_factory=dict)
    row_filters: list[dict[str, Any]] = Field(default_factory=list)
    row_filter_type: str = "AND"


class PermissionUpdate(BaseModel):
    read_role: str | None = None
    edit_records_role: str | None = None
    edit_views_role: str | None = None
    edit_schema_role: str | None = None
    manage_data_role: str | None = None
    hidden_fields: dict[str, Any] | None = None
    row_filters: list[dict[str, Any]] | None = None
    row_filter_type: str | None = None


class PermissionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    table_id: int
    read_role: str
    edit_records_role: str
    edit_views_role: str
    edit_schema_role: str
    manage_data_role: str
    hidden_fields: dict[str, Any]
    row_filters: list[dict[str, Any]]
    row_filter_type: str
    created_at: datetime
    updated_at: datetime


# ── RowPermission schemas（行级权限规则，ADR 0004）───────


class RowRuleCreate(BaseModel):
    """创建行级权限规则.

    ``subject_type`` + ``subject_id`` + ``action`` 是唯一键（D6），创建后不可改；
    改条件用 ``PATCH``（只接受 ``filters`` / ``filter_type``）。
    """

    subject_type: Literal["user", "member_role"]
    subject_id: str
    action: Literal["view", "edit"]
    filters: list[dict[str, Any]] = Field(default_factory=list)
    filter_type: Literal["AND", "OR"] = "AND"


class RowRuleUpdate(BaseModel):
    """修改行级权限规则（仅条件，主体 / 动作不可改）."""

    filters: list[dict[str, Any]] | None = None
    filter_type: Literal["AND", "OR"] | None = None


class RowRuleResponse(BaseModel):
    """行级权限规则响应."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    table_id: int
    subject_type: str
    subject_id: str
    action: str
    filters: list[dict[str, Any]]
    filter_type: str
    granted_by_id: int | None = None
    # 主体展示名（user 型为昵称/用户名，member_role 型为「查看者 / 编辑者」）
    subject_name: str = ""
    created_at: datetime
    updated_at: datetime


class RowRuleSubjectOut(BaseModel):
    """可授权主体（``GET /row-permissions/subjects`` 的数据源）."""

    subject_type: str  # user | member_role
    subject_id: str
    name: str


class RowRulePreviewRequest(BaseModel):
    """规则命中行 dry-run 预览请求（只传条件，命中行与主体 / 动作无关）."""

    filters: list[dict[str, Any]] = Field(default_factory=list)
    filter_type: Literal["AND", "OR"] = "AND"


class RowRulePreviewResponse(BaseModel):
    """预览结果：命中行数 + 样例若干（均已在调用者读范围内）."""

    matched: int
    sample: list[dict[str, Any]] = Field(default_factory=list)


# ── TableMember / Owner Transfer schemas ───────────────


class MemberOut(BaseModel):
    """表成员详情 —— 列表响应."""

    model_config = ConfigDict(from_attributes=True)
    user_id: int
    username: str
    nickname: str = ""
    role: str  # "read" | "write"


class MemberCreate(BaseModel):
    """添加表成员."""

    user_id: int
    role: str = "read"


class MemberUpdate(BaseModel):
    """变更表成员角色（仅允许修改 role）."""

    role: str


class OwnerTransfer(BaseModel):
    """转让表所有权."""

    user_id: int


# ── 关联图节点标注 schemas（需求 0187 P2） ─────────────


class GraphAnnotationUpdate(BaseModel):
    """写入一张表在图上的坐标与备注.

    字段缺省与显式 ``null`` **语义不同**，路由用 ``model_fields_set`` 区分：
    - 缺省（不传）：保持原值不动（前端拖完只提交 ``x`` / ``y``，不碰备注）；
    - 显式传 ``null``：取消钉住，回到自动布局；
    - ``note`` 缺省视作空串（清空备注）。
    """

    x: float | None = None
    y: float | None = None
    note: str | None = None


class GraphAnnotationOut(BaseModel):
    """节点标注的读写结果（与图节点上的三个字段同构）."""

    x: float | None = None
    y: float | None = None
    note: str = ""


__all__ = [
    "BulkDeleteRequest",
    "FieldCreate",
    "FieldImportRequest",
    "FieldImportResponse",
    "FieldResponse",
    "FieldUpdate",
    "GraphAnnotationOut",
    "GraphAnnotationUpdate",
    "MemberCreate",
    "MemberOut",
    "MemberUpdate",
    "OwnerBrief",
    "OwnerTransfer",
    "PermissionCreate",
    "PermissionResponse",
    "PermissionUpdate",
    "RecordCreate",
    "RecordListRequest",
    "RecordListResponse",
    "RecordUpdate",
    "RowRuleCreate",
    "RowRulePreviewRequest",
    "RowRulePreviewResponse",
    "RowRuleResponse",
    "RowRuleSubjectOut",
    "RowRuleUpdate",
    "ShareableMemberOut",
    "TableCreate",
    "TableDetailResponse",
    "TableOwnerBrief",
    "TableResponse",
    "TableUpdate",
    "ViewBrief",
    "ViewCreate",
    "ViewMemberGrant",
    "ViewMemberInput",
    "ViewMemberOut",
    "ViewResponse",
    "ViewUpdate",
    "ViewVisibilityUpdate",
    "WorkspaceBrief",
]


class AggregateMetric(BaseModel):
    """单个聚合指标（需求 0147）：``field`` 留空仅合法用于 ``count``."""

    field: str | None = None
    agg: str = "count"
    alias: str | None = None


class AggregateRequest(BaseModel):
    """服务端聚合 / 分组请求（需求 0147）.

    - ``group_by``：字段名列表（物理列）；为空表示整表一行汇总；
    - ``metrics``：指标列表；``count`` 可不填 ``field``（计行数）；
    - ``filters`` / ``filter_logic``：与列表同构，行级权限与软删过滤无条件生效；
    - ``order_by``：``{"by": "group"|"metric", "index": n, "direction": "asc"|"desc"}``。
    """

    group_by: list[str] = Field(default_factory=list)
    metrics: list[AggregateMetric] = Field(default_factory=list)
    filters: list[dict[str, Any]] = Field(default_factory=list)
    filter_logic: str = Field(default="AND", pattern="^(AND|OR)$")
    order_by: dict[str, Any] | None = None
    limit: int = Field(default=100, ge=1, le=1000)


class BulkReplaceRequest(BaseModel):
    """批量查找替换（需求 0149）：默认 dry_run 只预览，确认后才写库."""

    field: str
    find: str = Field(min_length=1)
    replace: str = ""
    match: str = Field(default="contains", pattern="^(contains|exact|regex)$")
    filters: list[dict[str, Any]] = Field(default_factory=list)
    filter_logic: str = Field(default="AND", pattern="^(AND|OR)$")
    dry_run: bool = True


class BulkUpdateRequest(BaseModel):
    """批量改行载荷：``row_ids`` 直传，或 ``select_all=True`` + 筛选条件（跨页全选）.

    与批量删除同口径：``select_all`` 时目标行由服务端按与列表同一份 WHERE 展开，
    上限见路由层 ``SELECT_ALL_MAX_ROWS``。
    """

    row_ids: list[int] = Field(default_factory=list)
    values: dict[str, Any] = Field(default_factory=dict)
    select_all: bool = False
    filters: list[dict[str, Any]] = Field(default_factory=list)
    filter_logic: str = Field(default="AND", pattern="^(AND|OR)$")
