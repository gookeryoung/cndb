"""documents 插件 Pydantic schemas：请求/响应 DTO."""

from __future__ import annotations

import datetime as dt
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

# ── 文档 ──


class DocumentCreate(BaseModel):
    """创建文档（或文件夹）."""

    title: str = Field(min_length=1, max_length=500)
    parent_id: int | None = None
    content: str = ""  # markdown 原文（scene 时为场景 JSON）；创建文件夹时忽略
    is_folder: bool = False
    # 文档体裁（ADR 0203 C2 / ADR 0254 C1）：白名单 ``markdown`` / ``scene`` / ``bpmn`` /
    # ``slides``，缺省 markdown。文件夹忽略该字段；非法取值由写入口
    # assert_writable_content_type 返回 400。
    content_type: str = Field(default="markdown", max_length=32)
    status: str = Field(default="draft", pattern="^(draft|published|archived)$")
    tag_ids: list[int] = Field(default_factory=list)
    sort_order: int = 0
    sort_order: int = 0
    # 文档级默认排版模板（ADR 0177 C6）：「从模板新建」透传内容模板上的绑定
    export_template_ref: str | None = Field(default=None, max_length=64)


class DocumentDuplicateRequest(BaseModel):
    """创建文档副本（需求 0172）：默认同级副本，可指定同工作区的目标文件夹."""

    parent_id: int | None = None


class DocumentUpdate(BaseModel):
    """更新文档元数据（不含内容；内容走 PUT content）."""

    title: str | None = Field(default=None, min_length=1, max_length=500)
    parent_id: int | None = None
    status: str | None = Field(default=None, pattern="^(draft|published|archived)$")
    sort_order: int | None = None
    tag_ids: list[int] | None = None  # None=不变；[] = 清空
    tag_ids: list[int] | None = None  # None=不变；[] = 清空
    # 文档级默认排版模板（ADR 0177 C6）：传 null = 清除绑定；不传 = 不变
    export_template_ref: str | None = Field(default=None, max_length=64)
    # 维护责任人 + 复审周期（ADR 0229 P2）：用 model_fields_set 区分「不传」与「传 null」
    maintainer_id: int | None = None
    review_cycle_days: int | None = Field(default=None, ge=1, le=3650)


class DocumentAiActionRequest(BaseModel):
    """文档 AI 动作请求（ADR 0020 P1）.

    ``polish`` 用 ``selection`` / ``instruction`` / ``language`` / ``context``；
    ``summarize`` / ``suggest_tags`` 忽略这些字段、直接读文档最新正文。
    """

    model_config = ConfigDict(str_strip_whitespace=True)

    selection: str | None = Field(default=None, max_length=8000, description="待改写片段（polish 必填）")
    instruction: str = Field(
        default="polish", max_length=32, description="polish / shorten / expand / formal / translate"
    )
    language: str | None = Field(default=None, max_length=16, description="translate 的目标语言")
    context: str | None = Field(default=None, max_length=500, description="可选的上下文（标题 / 所在小节）")


class DocumentBatchRequest(BaseModel):
    """文档批量操作（移动 / 删除 / 重命名）.

    重命名（需求 0197）三档规则：``prefix`` 加前缀 / ``suffix`` 加后缀 /
    ``replace`` 全文替换。``rename_value`` 是前缀、后缀或替换文本，
    ``rename_find`` 只用于 ``replace`` 的查找串。
    """

    action: Literal["move", "delete", "rename"]
    ids: list[int] = Field(min_length=1, max_length=200)
    # move 专用：目标父节点（0 或 None = 根目录）
    parent_id: int | None = None
    # rename 专用（需求 0197）
    rename_mode: Literal["prefix", "suffix", "replace"] | None = None
    rename_value: str | None = Field(default=None, max_length=500)
    rename_find: str | None = Field(default=None, max_length=500)


class SlideExportRequest(BaseModel):
    """演示文稿导出载荷（ADR 0254 D8）：携带前端求解出的版式数据.

    为什么不是队列 / 会话里的临时态：导出是幂等的一次性动作，几何只由
    ``slidesLayout.ts`` 求解（H119），服务端只校验 + 机械翻译。校验失败
    （页数不符 / 元素越界）由 ``slides.validate_layout_tree`` 返回 400。
    """

    layout: dict[str, Any] = Field(description="SlideLayoutTree：size / slides[].elements[]")


class ContentUpdate(BaseModel):
    """更新文档内容（乐观锁：客户端回传读取时的 updated_at）."""

    content: str
    change_summary: str = Field(default="", max_length=500)
    # 乐观锁版本戳：客户端上次读取/保存时拿到的 updated_at ISO 字符串
    base_updated_at: str | None = None
    # 无直编资格时转修改申请所用的内容基准版本号（缺省取服务端当前最新版本）
    base_version_number: int | None = Field(default=None, ge=0)


class DocumentDraftSave(BaseModel):
    """保存个人工作草稿（不生成版本）."""

    content: str
    # 开始编辑时所基于的版本号；超过服务端最新版本会被拒绝
    base_version_number: int | None = Field(default=None, ge=0)


class DocumentSubmit(BaseModel):
    """显式提交修改：直编落库为新版本，否则生成修改申请."""

    # 缺省取服务端已保存的个人草稿
    content: str | None = None
    change_summary: str = Field(default="", max_length=500)
    base_version_number: int | None = Field(default=None, ge=0)


class DocumentOut(BaseModel):
    """文档列表项 / 详情（不含内容正文）."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    workspace_id: int
    parent_id: int | None
    title: str
    slug: str | None
    content_type: str
    # 原件族（ADR 0025）的 MIME；纯 Markdown 文档为空串
    asset_mime: str = ""
    author: str
    summary: str
    toc_json: list[dict[str, Any]]
    status: str
    is_folder: bool
    sort_order: int
    # 文档级默认排版模板（ADR 0177 C6）：NULL = 跟随工作区默认
    export_template_ref: str | None = None
    # 维护责任人 + 复审节律（ADR 0229 P2）：NULL = 未指定 / 不参与复审
    maintainer_id: int | None = None
    review_cycle_days: int | None = None
    last_reviewed_at: dt.datetime | None = None
    content_size: int
    created_at: dt.datetime
    updated_at: dt.datetime
    created_by_id: int | None
    updated_by_id: int | None
    tag_ids: list[int] = Field(default_factory=list)
    version_count: int = 0
    # 当前用户个人置顶（个人偏好，非文档属性）
    pinned: bool = False


class DocumentDetail(DocumentOut):
    """文档详情：附带最新版本内容."""

    content: str = ""


# ── 版本 ──


class VersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    document_id: int
    version_number: int
    content_size: int
    content_hash: str | None
    change_summary: str
    change_type: str
    created_at: dt.datetime
    created_by_id: int | None


class VersionDetail(VersionOut):
    """版本详情：附带内容."""

    content: str


class DiffResponse(BaseModel):
    """两版本差异（unified diff 文本）.

    ``base_content`` / ``head_content``（ADR 0254 P2）：**仅** ``kind=slides`` 时填充，
    供前端做**结构化** diff（页 / 块级）。文本体裁继续只吃 ``diff``，字段保持缺省，
    因此是纯增量、向后兼容。
    """

    document_id: int
    base_version: int
    head_version: int
    diff: str
    added: int = 0
    removed: int = 0
    base_content: str | None = None
    head_content: str | None = None


class RollbackRequest(BaseModel):
    target_version: int


# ── 标签 ──


class TagCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    color: str = Field(default="#1890FF", pattern="^#[0-9A-Fa-f]{6}$")
    description: str = ""


class TagUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    color: str | None = Field(default=None, pattern="^#[0-9A-Fa-f]{6}$")
    description: str | None = None


class TagOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    workspace_id: int
    name: str
    color: str
    description: str
    doc_count: int


class TagIdsRequest(BaseModel):
    tag_ids: list[int] = Field(default_factory=list)


# ── 链接修复 ──


class LinkRepairItem(BaseModel):
    """单条断链修复：把正文中的 ``[[title]]`` 改指为 ``target_document_id``."""

    title: str = Field(min_length=1, max_length=500)
    target_document_id: int


class LinkRepairRequest(BaseModel):
    """断链修复请求（一次可修多条；全部未命中时返回 409）."""

    repairs: list[LinkRepairItem] = Field(min_length=1, max_length=100)


# ── 搜索 ──


class SearchHit(BaseModel):
    """单条搜索命中."""

    id: int
    title: str
    title_hit: str  # 高亮后标题
    summary_hit: str  # 高亮后摘要
    workspace_id: int
    status: str
    updated_at: dt.datetime
    rank: float


class SearchResponse(BaseModel):
    items: list[SearchHit]
    total: int
    query: str


# ── 权限 / 分享 ──


class ShareCreate(BaseModel):
    permission: str = Field(default="viewer", pattern="^(viewer|editor)$")
    password: str | None = Field(default=None, max_length=100)
    expires_at: dt.datetime | None = None


class ShareOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    document_id: int
    token: str
    permission: str
    has_password: bool = False
    expires_at: dt.datetime | None
    view_count: int
    is_active: bool
    created_at: dt.datetime


class ShareAccessRequest(BaseModel):
    """匿名访问分享（带密码时）."""

    password: str | None = None


# ── 文档修改申请（双轨制写入的待审载体） ──


class DocumentChangeRequestCreate(BaseModel):
    """手动发起文档修改申请（自动分派路径不经此 DTO）."""

    document_id: int
    content: str
    title: str = Field(default="", max_length=255)
    description: str = Field(default="", max_length=2000)
    change_summary: str = Field(default="", max_length=500)
    # 提交者编辑所基于的版本号；缺省取服务端当前最新版本
    base_version_number: int | None = Field(default=None, ge=0)


class DocumentChangeRequestReview(BaseModel):
    """通过 / 驳回修改申请时的审核意见（可省略请求体）."""

    review_comment: str = Field(default="", max_length=2000)


class DocumentChangeRequestUpdateBase(BaseModel):
    """刷新基准：以指定版本（缺省取当前最新）作为新的对比基准."""

    base_version_number: int | None = Field(default=None, ge=0)


class DocumentAssignPayload(BaseModel):
    """文档修改申请的指派 / 改派（ADR 0229）：``assignee_id=null`` 撤销指派."""

    model_config = ConfigDict(str_strip_whitespace=True)

    assignee_id: int | None = None
    note: str = Field(default="", max_length=500)


class DocumentMaintainerUpdate(BaseModel):
    """文档维护责任人 / 复审周期（ADR 0229 P2，两者都可置空）."""

    maintainer_id: int | None = None
    review_cycle_days: int | None = Field(default=None, ge=1, le=3650)


# ── 图表实例（ADR 0048） ──


class ChartCreate(BaseModel):
    """创建图表实例：template_key 须在注册表内，config 结构由注册表校验."""

    model_config = ConfigDict(str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=255)
    template_key: str = Field(min_length=1, max_length=64)
    config: dict[str, Any] = Field(default_factory=dict)


class ChartUpdate(ChartCreate):
    """全量覆盖图表实例（边界 8：put 整体替换，乐观展示靠 updated_at）."""


class ChartRenderPreview(BaseModel):
    """设计器实时预览请求（不落库，D5）."""

    template_key: str = Field(min_length=1, max_length=64)
    config: dict[str, Any] = Field(default_factory=dict)


class ChartOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    workspace_id: int
    title: str
    template_key: str
    category: str | None = None
    config: dict[str, Any]
    created_by_id: int | None
    updated_by_id: int | None
    created_at: dt.datetime
    updated_at: dt.datetime


# ── 文档问题清单（文档级 Issue） ──


class DocumentIssueCreate(BaseModel):
    """提交文档问题（类别合法性由服务层统一校验，与数据表问题清单一致）."""

    model_config = ConfigDict(str_strip_whitespace=True)

    document_id: int
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(default="", max_length=2000)
    category: str = "other"


class DocumentIssueCommentCreate(BaseModel):
    """文档问题评论."""

    model_config = ConfigDict(str_strip_whitespace=True)

    content: str = Field(min_length=1, max_length=2000)


class DocumentMoveRequest(BaseModel):
    """跨工作区移动请求（ADR 0155）：1..200 个根节点（可含文件夹，按子树整体迁移）."""

    document_ids: list[int] = Field(min_length=1, max_length=200)
    target_workspace_id: int
    parent_id: int | None = Field(default=None, description="目标工作区内的文件夹 id；空 = 根目录")
    #: 移动后是否顺带修复跨工作区失效引用（ADR 0156）：none / annotate / snapshot
    repair_strategy: Literal["none", "annotate", "snapshot"] = "none"


class ReferenceRepairRequest(BaseModel):
    """跨工作区移动后的引用修复请求（ADR 0156）."""

    document_ids: list[int] = Field(min_length=1, max_length=200)
    target_workspace_id: int
    strategy: Literal["none", "annotate", "snapshot"] = "none"


class ExportTemplateCreate(BaseModel):
    """新建导出模板（ADR 0152）：可用内置 ``preset_key`` 另存，或直接给 ``config``."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=200)
    preset_key: str | None = Field(default=None, max_length=32)
    config: dict[str, Any] | None = None


class ExportTemplateUpdate(BaseModel):
    """更新导出模板：字段均可选，未传表示保持不变."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=200)
    config: dict[str, Any] | None = None
    is_default: bool | None = None


class ExportTemplatePreview(BaseModel):
    """示例预览：传未保存的 ``config`` 或已存在模板的 ``ref``（二选一）."""

    config: dict[str, Any] | None = None
    ref: str | None = Field(default=None, max_length=64)


class SlidesTemplateCreate(BaseModel):
    """新建演示文稿模板（ADR 0254 P2）：工作区内名称唯一，正文必须是合法 deck."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    deck_json: str = ""
    description: str = Field(default="", max_length=200)
    icon: str = Field(default="", max_length=32)
    sort_order: int = 0


class SlidesTemplateUpdate(BaseModel):
    """更新演示文稿模板：只改显式传的键（None = 不修改）."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=80)
    deck_json: str | None = None
    description: str | None = Field(default=None, max_length=200)
    icon: str | None = Field(default=None, max_length=32)
    sort_order: int | None = None


class ContentTemplateCreate(BaseModel):
    """新建内容模板（需求 0169）：工作区内名称唯一."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    content_markdown: str = ""
    description: str = Field(default="", max_length=200)
    icon: str = Field(default="", max_length=32)
    sort_order: int = 0
    # 内容模板自带的排版模板（ADR 0177 C6）：非法 / 跨区 400
    export_template_ref: str | None = Field(default=None, max_length=64)


class ContentTemplateUpdate(BaseModel):
    """更新内容模板：字段均可选，未传表示保持不变."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=80)
    content_markdown: str | None = None
    description: str | None = Field(default=None, max_length=200)
    icon: str | None = Field(default=None, max_length=32)
    sort_order: int | None = None
    sort_order: int | None = None
    # 传 null = 清除绑定；不传 = 不变（ADR 0177 C6）
    export_template_ref: str | None = Field(default=None, max_length=64)


__all__ = [
    "ChartCreate",
    "ChartOut",
    "ChartRenderPreview",
    "ChartUpdate",
    "ContentTemplateCreate",
    "ContentTemplateUpdate",
    "ContentUpdate",
    "DiffResponse",
    "DocumentAssignPayload",
    "DocumentChangeRequestCreate",
    "DocumentChangeRequestReview",
    "DocumentChangeRequestUpdateBase",
    "DocumentCreate",
    "DocumentDetail",
    "DocumentDraftSave",
    "DocumentDuplicateRequest",
    "DocumentIssueCommentCreate",
    "DocumentIssueCreate",
    "DocumentMaintainerUpdate",
    "DocumentMoveRequest",
    "DocumentOut",
    "DocumentSubmit",
    "DocumentUpdate",
    "ExportTemplateCreate",
    "ExportTemplatePreview",
    "ExportTemplateUpdate",
    "LinkRepairItem",
    "LinkRepairRequest",
    "ReferenceRepairRequest",
    "RollbackRequest",
    "SearchHit",
    "SearchResponse",
    "ShareAccessRequest",
    "ShareCreate",
    "ShareOut",
    "TagCreate",
    "TagIdsRequest",
    "TagOut",
    "TagUpdate",
    "VersionDetail",
    "VersionOut",
]
