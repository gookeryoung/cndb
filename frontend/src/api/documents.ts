/** 文档管理 API — /api/v1/workspaces/{wid}/documents */

import api from './client'
import { parseContentDispositionFilename } from '@/utils/disposition'
import type { PdfOrientationInfo } from '@/pages/documents/assetOrientation'
import type { PptxPdfStatusResponse } from '@/pages/documents/pptxPdf'

// ── 类型 ──

export interface TocItem {
  level: number
  text: string
  line: number
}

export interface DocumentItem {
  id: number
  workspace_id: number
  parent_id: number | null
  title: string
  slug: string | null
  /** 渲染族：markdown / folder / pdf / image / xlsx / pptx（ADR 0025）/ scene（ADR 0203） */
  content_type: string
  /** 体裁（ADR 0203）：text / scene / asset / folder，决定正文用哪个渲染器 */
  kind?: 'text' | 'scene' | 'asset' | 'folder' | 'unknown'
  /** 原件族文档的 MIME（纯 Markdown 文档为空串），决定阅读器形态 */
  asset_mime?: string
  author: string
  summary: string
  toc_json: TocItem[]
  status: 'draft' | 'published' | 'archived'
  is_folder: boolean
  sort_order: number
  /** 文档级默认排版模板（ADR 0177 C6）：`builtin:<key>` 或导出模板 id；null = 跟随工作区默认 */
  export_template_ref?: string | null
  content_size: number
  created_at: string
  updated_at: string
  created_by_id: number | null
  updated_by_id: number | null
  tag_ids: number[]
  version_count: number
  /** 当前用户的个人置顶（非文档属性，按用户返回） */
  pinned: boolean
  /**
   * 可见性提示（后端计算）：workspace = 已发布（成员均可见）；
   * private = 未发布，仅自己与工作区所有者可见
   */
  visibility?: 'workspace' | 'private'
}

export interface DocumentDetail extends DocumentItem {
  content: string
  version_number?: number
  /** 当前用户的个人工作草稿（与最新版本一致时为 null） */
  draft?: DocumentDraftPayload | null
  /** 当前用户的写模式：direct 直编 / change_request 提交修改申请 */
  write_mode?: 'direct' | 'change_request' | 'denied'
}

/** 个人工作草稿：保存不生成版本，显式提交才落库 */
export interface DocumentDraftPayload {
  content: string
  content_size: number
  /** 开始编辑时所基于的版本号（提交时用于判断基准是否过期） */
  base_version_number: number
  current_version_number: number
  /** 基准已过期：期间文档又前进了版本 */
  stale: boolean
  updated_at: string | null
}

/** 显式提交结果：direct 落库为新版本；change_request 生成待审申请 */
export interface DocumentSubmitResult {
  mode: 'direct' | 'change_request'
  message: string
  change_request?: DocumentChangeRequestItem
  document?: DocumentDetail
  content?: string
  version_number?: number
}

export interface VersionItem {
  id: number
  document_id: number
  version_number: number
  content_size: number
  content_hash: string | null
  change_summary: string
  change_type: 'manual' | 'auto_import' | 'rollback'
  created_at: string
  created_by_id: number | null
}

export interface TagItem {
  id: number
  workspace_id: number
  name: string
  color: string
  description: string
  doc_count: number
}

export interface SearchHitItem {
  id: number
  title: string
  title_hit: string
  summary_hit: string
  workspace_id: number
  status: string
  updated_at: string
  rank: number
}

export interface ShareItem {
  id: number
  document_id: number
  token: string
  permission: 'viewer' | 'editor'
  has_password: boolean
  expires_at: string | null
  view_count: number
  is_active: boolean
  created_at: string
}

/** 反向链接项：引用了当前文档的其他文档 */
export interface BacklinkItem {
  id: number
  title: string
  summary: string
  status: string
  updated_at: string
}

/** 回收站条目：文档元数据 + 删除信息 */
export interface TrashItem extends DocumentItem {
  deleted_at: string | null
  deleted_by_id: number | null
}

/** 出链项：正文 [[标题#锚点|别名]] 指向的文档或断链 */
export interface OutgoingLinkItem {
  title: string
  document_id: number | null
  exists: boolean
  broken: boolean
  /** 锚点（# 之后），可为空 */
  anchor?: string
  /** 别名（| 之后），可为空 */
  alias?: string
  /** 正文中的原始写法，如 `[[标题#锚点|别名]]` */
  raw?: string
}

/** 知识图谱节点（需求 0168）：broken 为断链虚拟节点（负 id） */
export interface GraphNode {
  id: number
  title: string
  content_type: string
  status: string
  /** 文件夹节点：点击进入其文档列表而非编辑器 */
  is_folder: boolean
  broken: boolean
  /** 最近更新时间（需求 0191 C3，tooltip 用）；断链虚拟节点为 null */
  updated_at?: string | null
  /** 首个标签名（需求 0191 C4，色组 / tooltip 用）；无标签或断链为 null */
  tag?: string | null
}

/** 知识图谱边：source/target 为节点 id，ambiguous 表示同名多文档 */
export interface GraphEdge {
  source: number
  target: number
  broken: boolean
  ambiguous: boolean
  raw: string
}

export interface LinkGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  truncated: boolean
  total: number
  /** 截断时被丢弃的边数：指向「存在但在节点窗口外」的文档（需求 0182 C2） */
  edges_out_of_view?: number
}

/** 工作区附件（需求 0174） */
export interface AttachmentItem {
  file_key: string
  name: string
  size: number
  uploaded_at: number
  document_id: number | null
  document_title: string | null
  has_owner: boolean
  /** 内容指纹（ADR 0201）：小写 hex SHA-256；null = 尚未计算（显示「未计算」） */
  content_hash: string | null
  content_hash_algo: string | null
}

export interface AttachmentScanItem {
  file_key: string
  name: string
  size: number
  ref_count: number
  orphan: boolean
  /** 冗余副本（需求 0200 C3）：同内容已有一份在用，这份零引用可回收 */
  redundant: boolean
}

/** 单条补算内容指纹（ADR 0201 C8）的返回 */
export interface AttachmentHashResult {
  file_key: string
  content_hash: string
  content_hash_algo: string
  /** false = 已有哈希直接返回（幂等，未重算） */
  recomputed: boolean
}

export interface AttachmentScanResult {
  items: AttachmentScanItem[]
  total: number
  orphan_count: number
  orphan_bytes: number
  redundant_count: number
  redundant_bytes: number
}

export interface AttachmentPurgeResult {
  dry_run: boolean
  orphan_count: number
  orphan_bytes: number
  redundant_count: number
  redundant_bytes: number
  removed_files: number
  removed_bytes: number
  removed_redundant: number
}

/** 断链修复结果 */
export interface LinkRepairResult {
  document_id: number
  version_number: number
  repaired: { title: string; new_title: string; document_id: number; count: number }[]
  replaced: number
  document: DocumentItem
}

/** 彻底删除结果 */
export interface PurgeResult {
  id: number
  purged: boolean
  purged_count: number
  files_removed: number
  detached: number
}

/** 跨工作区移动的目标工作区（ADR 0155） */
export interface DocumentMoveTarget {
  id: number
  name: string
  role: string | null
  quota_bytes: number
  used_bytes: number
  remaining_bytes: number
}

export interface DocumentMovePayload {
  document_ids: number[]
  target_workspace_id: number
  /** 目标工作区内的文件夹 id；空 = 根目录 */
  parent_id?: number | null
  /** 移动后是否顺带修复跨工作区失效引用（ADR 0156） */
  repair_strategy?: ReferenceRepairStrategy
}

/** 引用修复策略（ADR 0156）：默认 none，显式选择才改正文 */
export type ReferenceRepairStrategy = 'none' | 'annotate' | 'snapshot'

/** 一条失效引用（诊断结果） */
export interface ReferenceIssue {
  document_id: number
  workspace_id: number
  kind: 'wikilink' | 'table_ref'
  raw: string
  reason:
    | 'target_left_behind'
    | 'target_moved'
    | 'target_not_found'
    | 'table_in_other_workspace'
    | 'table_deleted'
  target_workspace_id: number | null
  target_workspace_name: string | null
  target_title: string | null
  target_table_id: number | null
}

/** 一条引用的修复预览（原文 → 新文） */
export interface ReferenceRepairPreview {
  document_id: number
  raw: string
  next: string
  kind: 'wikilink' | 'table_ref'
  reason: ReferenceIssue['reason']
}

export interface ReferenceRepairPreviewResult {
  strategy: ReferenceRepairStrategy
  issues: ReferenceIssue[]
  previews: ReferenceRepairPreview[]
  affected_documents: number[]
}

export interface ReferenceRepairPayload {
  document_ids: number[]
  target_workspace_id: number
  strategy: ReferenceRepairStrategy
}

export interface ReferenceRepairResult {
  changed_documents: number
  changed_references: number
  skipped_documents: number
  truncated: boolean
  recomputed: boolean
  issues: ReferenceIssue[]
  previews: ReferenceRepairPreview[]
}

export interface DocumentMoveResult {
  document_ids: number[]
  target_workspace_id: number
  moved_nodes: number
  moved_files: number
  moved_change_requests: number
  moved_bytes: number
  missing_files: string[]
  /** 携带 repair_strategy 时返回修复结果（ADR 0156） */
  reference_repair?: ReferenceRepairResult | null
}

/** 文档导出格式：Markdown / Word / PDF（文本体裁） */
export type DocumentExportFormat = 'md' | 'docx' | 'pdf'

/** 白板（场景）导出格式（ADR 0203 C14）：SVG / PNG / 场景 JSON（.excalidraw） */
export type SceneExportFormat = 'svg' | 'png' | 'scene'

// ── 文档 AI 能力（ADR 0020 P1） ──
//
// 端点：POST /api/v1/workspaces/{wid}/documents/{doc_id}/ai/actions/{action}
// 权限与写回都在后端领域路由内完成；前端只负责「建议 → 预览 → 确认」，
// 改写结果仅改编辑器内存态，保存仍走既有草稿 / 提交（不自动保存）。

/** 文档 AI 动作名（与后端 documents/services/ai.py 注册的 ActionSpec 一一对应） */
export type DocumentAiAction = 'polish' | 'summarize' | 'suggest_tags'

/** 选区改写指令（polish 动作 instruction 白名单） */
export type DocumentAiInstruction = 'polish' | 'shorten' | 'expand' | 'formal' | 'translate'

/** AI 用量（上游未返回时各字段缺失 / 记 0，前端展示时需容错） */
export interface DocumentAiUsage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
}

/** AI 动作统一响应：动作名 / 调用留痕 id / 实际模型 / 用量 / 动作结果 */
export interface DocumentAiResponse<R> {
  /** 后端动作名，如 `document.polish` */
  action: string
  /** `llm_run` 留痕 id（排查与用量核对） */
  run_id: number
  /** 实际使用的模型 */
  model: string
  usage: DocumentAiUsage
  result: R
  /** 仅 summarize / suggest_tags：正文超过模型输入上限、只用了前 N 字（留痕 detail 同源） */
  truncated?: boolean
}

/** 选区改写请求体 */
export interface DocumentAiPolishPayload {
  /** 选中的原文片段（由前端从编辑器内存态读取，不来自已保存版本） */
  selection: string
  instruction: DocumentAiInstruction
  /** translate 时的目标语言 */
  language?: string
  /** 可选上下文（标题 / 位置），帮助模型保持术语一致 */
  context?: string
}

/** 选区改写结果：纯文本，由用户确认后替换编辑器选区 */
export interface DocumentAiPolishResult {
  text: string
}

/** 整篇摘要结果（摘要 / 要点 / 标签建议） */
export interface DocumentAiSummarizeResult {
  summary: string
  key_points: string[]
  suggested_tags: string[]
}

/** 标签建议结果（P1 只展示建议，不自动改文档元数据） */
export interface DocumentAiSuggestTagsResult {
  suggested_tags: string[]
}

/** 动作名 → 结果类型 */
export interface DocumentAiResults {
  polish: DocumentAiPolishResult
  summarize: DocumentAiSummarizeResult
  suggest_tags: DocumentAiSuggestTagsResult
}

/** 动作名 → 请求体类型（摘要 / 标签建议无请求体） */
export interface DocumentAiPayloads {
  polish: DocumentAiPolishPayload
  summarize: Record<string, never>
  suggest_tags: Record<string, never>
}

// ── Obsidian 文档库（vault）导入 / 导出 ──

/** 导入冲突策略：跳过同名 / 自动改名（追加「 (2)」）/ 覆盖生成新版本 */
export type VaultConflictPolicy = 'skip' | 'rename' | 'overwrite'

/** 文档树导出方式（需求 0088）：archive=压缩文档（默认），obsidian=Obsidian 库 */
export type VaultExportStyle = 'archive' | 'obsidian'

export interface VaultPreviewItem {
  /** 库内相对路径，如「笔记/设计稿.md」 */
  path: string
  title: string
  folder: string
  size: number
  tags: string[]
  status: 'new' | 'conflict'
  /** 来源类型：markdown / canvas / base（后两者由 .canvas / .base 转换）/ 原件渲染族（pdf / xlsx / word …） */
  kind: string
  /** true = 压缩文档里的原件（按原文件导入，只读） */
  is_asset?: boolean
  existing_document_id: number | null
}

export interface VaultFolderItem {
  path: string
  title: string
  status: 'new'
}

export interface VaultWarning {
  code: string
  message: string
  count?: number
  samples?: string[]
}

/** analyze 结果：只读预览，不写库 */
export interface VaultAnalyzeResult {
  filename: string
  /** zip 内的顶层目录（Obsidian 压缩包通常带一层库名目录） */
  root_dir: string
  total_notes: number
  /** 其中原生 markdown 笔记数 */
  total_markdown: number
  /** 其中由 .canvas / .base 转换的文档数 */
  total_converted: number
  /** 压缩文档里的原件（PDF / Office / 图片 / MHTML）数 */
  assets?: number
  /** 导入方式：archive=压缩文档 / obsidian=Obsidian 库 */
  style?: VaultExportStyle
  total_folders: number
  total_attachments: number
  total_attachment_bytes: number
  total_bytes: number
  ignored_files: number
  conflicts: number
  tags: string[]
  warnings: VaultWarning[]
  skipped: { path: string; reason: string }[]
  preview_truncated: boolean
  folders: VaultFolderItem[]
  items: VaultPreviewItem[]
}

/** import 结果：落库后的统计 */
export interface VaultImportResult {
  created: number
  updated: number
  skipped: number
  total: number
  folders_created: number
  /** 由 .canvas / .base 转换导入的文档数 */
  converted: number
  /** 按原件导入的只读文档数 */
  assets?: number
  attachments: number
  attachment_bytes: number
  tags_created: string[]
  documents: { id: number; title: string; path: string; kind?: string }[]
  skipped_notes: { path: string; title: string; reason: string }[]
  warnings: VaultWarning[]
}

export interface VaultImportOptions {
  /** 导入到哪个文件夹（空 = 根目录） */
  parentId?: number | null
  /** 导入方式（需求 0088）：archive=压缩文档（默认）/ obsidian=Obsidian 库 */
  style?: VaultExportStyle
  conflict?: VaultConflictPolicy
  importAttachments?: boolean
  importTags?: boolean
  status?: 'draft' | 'published' | 'archived'
}

// ── 通用文件导入（md / 纯文本族 / docx / html / mhtml）──

/** 支持导入的源文件后缀（与后端 SUPPORTED_SUFFIXES 对齐） */
export const FILE_IMPORT_ACCEPT =
  '.md,.markdown,.txt,.text,.log,.csv,.tsv,.json,.yaml,.yml,.xml,.ini,.conf,.properties,.rst,' +
  '.docx,.html,.htm,.mhtml,.mht,.pdf,.xlsx,.xls,.pptx,.ppt,.vsdx,.vsd,.png,.jpg,.jpeg,.gif,.webp,.svg,.bmp,' +
  // 白板场景（ADR 0203 P4）：.excalidraw 原生 / .canvas Obsidian 画布
  '.excalidraw,.canvas'

/** 一条待上传文件：浏览器 File + 批次内相对路径（文件夹模式取 webkitRelativePath） */
export interface FileImportEntry {
  file: File
  path: string
}

/** MHTML 处理方式（0061）：archive=原样存档，convert=转 Markdown；导入弹窗用统一「处理方式」同时下发 */
export type MhtmlImportMode = 'convert' | 'archive'

/** Word 处理方式（0087）：convert=转 Markdown，archive=原样存档；导入弹窗用统一「处理方式」同时下发 */
export type DocxImportMode = 'convert' | 'archive'

export interface FileImportPayload {
  entries: FileImportEntry[]
  /** 导入到哪个文件夹（空 = 根目录） */
  parentId?: number | null
  conflict?: VaultConflictPolicy
  status?: 'draft' | 'published' | 'archived'
  importAttachments?: boolean
  /** MHTML 处理模式，缺省 archive（原样存档） */
  mhtmlMode?: MhtmlImportMode
  /** Word 处理模式，缺省 convert（转 Markdown）；archive = 原件存档 + 在线预览 */
  docxMode?: DocxImportMode
}

export interface FileImportPreviewItem {
  path: string
  title: string
  folder: string
  /** 源格式后缀，如 .md / .docx / .html */
  suffix: string
  /** 落库后的渲染族：markdown / pdf / image / xlsx / pptx / word */
  format: string
  /** true = 原样存档（只读，可预览 / 下载） */
  is_asset: boolean
  status: 'new' | 'conflict'
  existing_document_id: number | null
  warnings: string[]
}

export interface FileImportFolderItem {
  path: string
  title: string
  status: 'new'
}

export interface FileImportMessage {
  path: string
  message: string
}

export interface FileImportSkip {
  path: string
  reason: string
}

/** analyze 结果：只读预览，不写库 */
export interface FileImportAnalyzeResult {
  /** 上传的文件条目总数（含被忽略与解析失败的） */
  total_files: number
  /** 可导入的文档数 */
  total_documents: number
  /** 待新建文件夹数 */
  total_folders: number
  /** 原样存档的文件数（PDF / Office / 图片，以及选择原样存档的 Word / MHTML） */
  assets: number
  conflicts: number
  skipped: FileImportSkip[]
  warnings: FileImportMessage[]
  folders: FileImportFolderItem[]
  items: FileImportPreviewItem[]
  preview_truncated: boolean
}

/** import 结果：落库后的统计 */
export interface FileImportResult {
  created: number
  updated: number
  skipped: number
  total: number
  folders_created: number
  attachments: number
  attachment_bytes: number
  /** 原样存档的文件数（PDF / Office / 图片，以及选择原样存档的 Word / MHTML） */
  assets: number
  documents: { id: number; title: string; path: string; format?: string }[]
  skipped_files: FileImportSkip[]
  warnings: FileImportMessage[]
}

/** 把批次组装为 multipart 表单：files 与 paths 按下标一一对应 */
function buildFileImportForm(payload: FileImportPayload): FormData {
  const form = new FormData()
  for (const entry of payload.entries) {
    form.append('files', entry.file, entry.file.name)
    form.append('paths', entry.path)
  }
  if (payload.parentId != null) form.append('parent_id', String(payload.parentId))
  form.append('mhtml_mode', payload.mhtmlMode ?? 'archive')
  form.append('docx_mode', payload.docxMode ?? 'convert')
  return form
}

/** 文档修改申请（双轨制写入的待审载体） */
export interface DocumentChangeRequestItem {
  id: number
  workspace_id: number
  document_id: number
  document_title?: string
  document_deleted?: boolean
  title: string
  description: string
  change_summary: string
  status: 'open' | 'merged' | 'closed'
  /** 基准过期：提交后文档又前进了版本，需刷新基准才能通过 */
  stale: boolean
  base_version_number: number
  current_version_number: number
  proposed_size: number
  submitted_by_id: number | null
  reviewed_by_id: number | null
  reviewed_at: string | null
  review_comment: string
  created_at: string | null
  updated_at: string | null
  /** 详情接口附带：基准版本 → 待审正文的 unified diff */
  diff?: { diff: string; added: number; removed: number; base_size: number; proposed_size: number; base_version_number: number }
  /** 详情接口附带：待审正文全文 */
  proposed_content?: string
}

/** 保存转入修改申请时的 202 载荷 */
export interface DocumentChangeRequestDispatch {
  change_request: DocumentChangeRequestItem
  message: string
}

/** 判定保存响应是否为「转修改申请」载荷（区别于直编返回的文档详情） */
export function isChangeRequestDispatch(data: unknown): data is DocumentChangeRequestDispatch {
  return !!data && typeof data === 'object' && 'change_request' in (data as Record<string, unknown>)
}

/** 文档问题类别（取值与数据表问题清单一致） */
export type DocumentIssueCategory = 'data_error' | 'suggestion' | 'question' | 'other'

/** 文档问题清单条目 */
export interface DocumentIssueItem {
  id: number
  workspace_id: number
  document_id: number
  document_title?: string | null
  title: string
  description: string
  category: DocumentIssueCategory
  status: 'open' | 'closed'
  created_by_id: number | null
  comment_count: number
  created_at: string | null
  updated_at: string | null
}

/** 文档问题详情：本体 + 评论 + 状态事件 */
export interface DocumentIssueDetail extends DocumentIssueItem {
  comments: Array<{ id: number; content: string; created_by_id: number | null; created_at: string | null }>
  events: Array<{ id: number; action: string; actor_id: number | null; created_at: string | null }>
}

// ── API ──

const base = (wid: number | string) => `/v1/workspaces/${wid}/documents`
const crBase = (wid: number | string) => `/v1/workspaces/${wid}/document-change-requests`
const diBase = (wid: number | string) => `/v1/workspaces/${wid}/document-issues`

export const documentsApi = {
  list: (wid: number | string, params?: Record<string, unknown>) =>
    api.get<{ items: DocumentItem[]; total: number }>(base(wid), { params }).then(r => r.data),

  tree: (wid: number | string) =>
    api
      .get<{ items: DocumentItem[] }>(`${base(wid)}/tree`)
      .then(r => r.data.items),

  create: (wid: number | string, data: Partial<DocumentItem> & { content?: string }) =>
    api.post<DocumentItem>(base(wid), data).then(r => r.data),

  get: (wid: number | string, docId: number | string) =>
    api.get<DocumentItem>(`${base(wid)}/${docId}`).then(r => r.data),

  getContent: (wid: number | string, docId: number | string) =>
    api.get<DocumentDetail>(`${base(wid)}/${docId}/content`).then(r => r.data),

  updateContent: (
    wid: number | string,
    docId: number | string,
    data: {
      content: string
      change_summary?: string
      base_updated_at?: string | null
      /** 无直编资格时作为申请的内容基准版本号 */
      base_version_number?: number | null
    },
  ) =>
    api
      .put<DocumentDetail | DocumentChangeRequestDispatch>(`${base(wid)}/${docId}/content`, data)
      .then(r => r.data),

  // 个人工作草稿（保存与提交解耦）：保存只写草稿表，不生成版本/修改申请
  getDraft: (wid: number | string, docId: number | string) =>
    api
      .get<{ draft: DocumentDraftPayload | null }>(`${base(wid)}/${docId}/draft`)
      .then(r => r.data),

  saveDraft: (
    wid: number | string,
    docId: number | string,
    data: { content: string; base_version_number?: number | null },
  ) =>
    api
      .put<{ draft: DocumentDraftPayload | null; message?: string }>(`${base(wid)}/${docId}/draft`, data)
      .then(r => r.data),

  discardDraft: (wid: number | string, docId: number | string) =>
    api.delete(`${base(wid)}/${docId}/draft`),

  /** 草稿 diff（ADR 0057）：「编辑基准版本 → 草稿」unified diff，只读 */
  getDraftDiff: (wid: number | string, docId: number | string) =>
    api
      .get<{
        base_version: number
        diff: string
        added: number
        removed: number
        stale: boolean
        /** 仅 slides 体裁返回（ADR 0254 P2）：基准正文与草稿正文，供结构化比对 */
        base_content?: string | null
        head_content?: string | null
      }>(`${base(wid)}/${docId}/draft/diff`)
      .then(r => r.data),

  /** 显式提交修改：直编 200 / 转修改申请 202；未修改时后端返回 409（code=no_changes） */
  submit: (
    wid: number | string,
    docId: number | string,
    data: { content?: string; change_summary?: string; base_version_number?: number | null },
  ) =>
    api.post<DocumentSubmitResult>(`${base(wid)}/${docId}/submit`, data).then(r => r.data),

  /** 文档 AI 动作（ADR 0020 P1）：选区改写 / 整篇摘要 / 标签建议.
   *
   * 结果只作为「建议」返回，不写文档；改写由前端应用到编辑器内存态，
   * 摘要 / 标签建议由用户手动决定是否落到元数据（P1 不自动应用）。
   */
  aiAction: <A extends DocumentAiAction>(
    wid: number | string,
    docId: number | string,
    action: A,
    payload?: DocumentAiPayloads[A],
  ) =>
    api
      .post<DocumentAiResponse<DocumentAiResults[A]>>(
        `${base(wid)}/${docId}/ai/actions/${action}`,
        payload ?? {},
      )
      .then(r => r.data),

  // 文档修改申请（双轨制写入的待审载体）
  changeRequests: (wid: number | string, params?: { document_id?: number; scope?: string }) =>
    api
      .get<{ items: DocumentChangeRequestItem[]; total: number }>(crBase(wid), { params })
      .then(r => r.data),

  changeRequest: (wid: number | string, requestId: number | string) =>
    api.get<DocumentChangeRequestItem>(`${crBase(wid)}/${requestId}`).then(r => r.data),

  mergeChangeRequest: (wid: number | string, requestId: number | string, reviewComment?: string) =>
    api
      .post<{ request: DocumentChangeRequestItem; version_number: number }>(`${crBase(wid)}/${requestId}/merge`, {
        review_comment: reviewComment ?? '',
      })
      .then(r => r.data),

  closeChangeRequest: (wid: number | string, requestId: number | string, reviewComment?: string) =>
    api
      .post<DocumentChangeRequestItem>(`${crBase(wid)}/${requestId}/close`, {
        review_comment: reviewComment ?? '',
      })
      .then(r => r.data),

  updateChangeRequestBase: (wid: number | string, requestId: number | string) =>
    api
      .post<DocumentChangeRequestItem>(`${crBase(wid)}/${requestId}/update-base`, {})
      .then(r => r.data),

  deleteChangeRequest: (wid: number | string, requestId: number | string) =>
    api.delete(`${crBase(wid)}/${requestId}`).then(r => r.data),

  // 文档问题清单（文档级 Issue，与数据表问题清单同构）
  issues: (wid: number | string, params?: { document_id?: number; status?: string }) =>
    api
      .get<{ items: DocumentIssueItem[]; total: number }>(diBase(wid), { params })
      .then(r => r.data),

  issue: (wid: number | string, issueId: number | string) =>
    api.get<DocumentIssueDetail>(`${diBase(wid)}/${issueId}`).then(r => r.data),

  createIssue: (
    wid: number | string,
    data: { document_id: number; title: string; description?: string; category?: DocumentIssueCategory },
  ) => api.post<DocumentIssueDetail>(diBase(wid), data).then(r => r.data),

  addIssueComment: (wid: number | string, issueId: number | string, content: string) =>
    api
      .post<{ id: number; content: string; created_by_id: number | null; created_at: string | null }>(
        `${diBase(wid)}/${issueId}/comments`,
        { content },
      )
      .then(r => r.data),

  closeIssue: (wid: number | string, issueId: number | string) =>
    api.post<DocumentIssueDetail>(`${diBase(wid)}/${issueId}/close`).then(r => r.data),

  reopenIssue: (wid: number | string, issueId: number | string) =>
    api.post<DocumentIssueDetail>(`${diBase(wid)}/${issueId}/reopen`).then(r => r.data),

  // ── 跨工作区移动（ADR 0155）──

  /** 可移动目标工作区（有写权限 + 已启用文档模块 + 配额余量） */
  moveTargets: (wid: number | string) =>
    api.get<{ items: DocumentMoveTarget[] }>(`${base(wid)}/move-targets`).then(r => r.data),

  /** 把文档 / 多篇 / 文件夹（子树整体）移动到目标工作区 */
  moveToWorkspace: (wid: number | string, payload: DocumentMovePayload) =>
    api.post<DocumentMoveResult>(`${base(wid)}/move-to-workspace`, payload).then(r => r.data),

  /** 预览跨工作区移动后的引用修复（ADR 0156，不落库） */
  previewReferenceRepair: (wid: number | string, payload: ReferenceRepairPayload) =>
    api.post<ReferenceRepairPreviewResult>(`${base(wid)}/references/preview`, payload).then(r => r.data),

  /** 执行引用修复：按最新版本重算并生成新版本（可回滚） */
  repairReferences: (wid: number | string, payload: ReferenceRepairPayload) =>
    api.post<ReferenceRepairResult>(`${base(wid)}/references/repair`, payload).then(r => r.data),

  // 导出：Markdown / Word / PDF 文件字节流（文件名由调用方拼装）
  // template（ADR 0152）：`builtin:<key>` 或模板 id，仅对 docx / pdf 生效，md 忽略
  exportFile: (
    wid: number | string,
    docId: number | string,
    format: DocumentExportFormat,
    template?: string,
  ) =>
    api
      .get<Blob>(`${base(wid)}/${docId}/export`, {
        params: template ? { format, template } : { format },
        responseType: 'blob',
      })
      .then(r => r.data),

  // 演示文稿导出（ADR 0254 D8）：pptx / pdf / png 需要携带前端求解的 LayoutTree，
  // 因此走 POST；``slides`` / ``md`` 仍用上面的 GET 通道（与服务端语义一致）。
  exportSlides: (
    wid: number | string,
    docId: number | string,
    format: 'pptx' | 'pdf' | 'png',
    layout: unknown,
  ) =>
    api
      .post<Blob>(`${base(wid)}/${docId}/export`, { layout }, {
        params: { format },
        responseType: 'blob',
      })
      .then(r => r.data),

  /** 演示文稿 PNG 逐页打包（ADR 0254 C6 / D6）：浏览器侧快照 → 服务端 zip（零新依赖） */
  exportSlidesPages: (
    wid: number | string,
    docId: number | string,
    pages: Array<{ name: string; blob: Blob }>,
  ) => {
    const form = new FormData()
    for (const page of pages) form.append('files', page.blob, page.name)
    return api
      .post<Blob>(`${base(wid)}/${docId}/export/pages`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        responseType: 'blob',
      })
      .then(r => r.data)
  },

  // 个人置顶（仅影响当前用户的树/列表顺序）
  pinDocument: (wid: number | string, docId: number | string) =>
    api.post<{ document_id: number; pinned: boolean }>(`${base(wid)}/${docId}/pin`).then(r => r.data),

  unpinDocument: (wid: number | string, docId: number | string) =>
    api.delete(`${base(wid)}/${docId}/pin`).then(r => r.data),

  updateMeta: (wid: number | string, docId: number | string, data: Record<string, unknown>) =>
    api.patch<DocumentItem>(`${base(wid)}/${docId}`, data).then(r => r.data),

  /** 批量移动 / 删除 / 重命名：逐项校验，失败项在 skipped 中返回（不中断整批） */
  batch: (
    wid: number | string,
    payload: {
      action: 'move' | 'delete' | 'rename'
      ids: number[]
      parent_id?: number | null
      /** 重命名规则（需求 0197）：加前缀 / 加后缀 / 全文替换 */
      rename_mode?: 'prefix' | 'suffix' | 'replace'
      rename_value?: string
      rename_find?: string
    },
  ) =>
    api.post<{ action: string; updated: number; skipped: { id: number; reason: string }[] }>(
      `${base(wid)}/batch`,
      payload,
    ).then(r => r.data),

  remove: (wid: number | string, docId: number | string) =>
    api.delete<{ id: number; deleted: boolean }>(`${base(wid)}/${docId}`).then(r => r.data),

  // 版本
  versions: (wid: number | string, docId: number | string) =>
    api.get<{ items: VersionItem[]; total: number }>(`${base(wid)}/${docId}/versions`).then(r => r.data),

  getVersion: (wid: number | string, docId: number | string, num: number) =>
    api.get<VersionItem & { content: string }>(`${base(wid)}/${docId}/versions/${num}`).then(r => r.data),

  /**
   * 两版本差异。`base_content` / `head_content` **仅在 `kind=slides` 时返回**
   * （ADR 0254 P2）：幻灯片正文是 JSON，unified diff 不可读，前端据此做结构化比对。
   */
  diff: (wid: number | string, docId: number | string, baseNum: number, headNum: number) =>
    api
      .get<{
        diff: string
        added: number
        removed: number
        base_content?: string | null
        head_content?: string | null
      }>(`${base(wid)}/${docId}/diff`, {
        params: { base: baseNum, head: headNum },
      })
      .then(r => r.data),

  rollback: (wid: number | string, docId: number | string, targetVersion: number) =>
    api.post<DocumentItem>(`${base(wid)}/${docId}/rollback`, { target_version: targetVersion }).then(r => r.data),

  // 标签
  tags: (wid: number | string) =>
    api.get<{ items: TagItem[] }>(`${base(wid)}/tags`).then(r => r.data.items),
  createTag: (wid: number | string, data: { name: string; color?: string; description?: string }) =>
    api
      .post<TagItem>(`/v1/workspaces/${wid}/document-tags`, data)
      .then(r => r.data),
  deleteTag: (wid: number | string, tagId: number) =>
    api.delete(`/v1/workspaces/${wid}/document-tags/${tagId}`).then(r => r.data),
  setDocTags: (wid: number | string, docId: number | string, tagIds: number[]) =>
    api.post<DocumentItem>(`${base(wid)}/${docId}/tags`, { tag_ids: tagIds }).then(r => r.data),

  // 搜索
  search: (wid: number | string, q: string, params?: Record<string, unknown>) =>
    api
      .get<{ items: SearchHitItem[]; total: number; query: string }>(`${base(wid)}/search`, {
        params: { q, ...params },
      })
      .then(r => r.data),

  /** 创建文档 / 文件夹子树副本（需求 0172） */
  duplicate: (wid: number | string, docId: number | string, parentId?: number | null) =>
    api
      .post<DocumentItem>(`${base(wid)}/${docId}/duplicate`, { parent_id: parentId ?? null })
      .then(r => r.data),

  /** 工作区附件列表（需求 0174，editor+） */
  listAttachments: (wid: number | string, params?: { q?: string; limit?: number; offset?: number }) =>
    api
      .get<{ items: AttachmentItem[]; total: number }>(`${base(wid)}/attachments`, { params })
      .then(r => r.data),

  /** 补算单个附件的内容指纹（editor+，幂等）：列表里「未计算」项的懒回填入口（ADR 0201 C8） */
  computeAttachmentHash: (wid: number | string, fileKey: string) =>
    api
      .post<AttachmentHashResult>(`${base(wid)}/attachments/hash`, { file_key: fileKey })
      .then(r => r.data),

  /** 附件体检（editor+，只读） */
  scanAttachments: (wid: number | string) =>
    api.post<AttachmentScanResult>(`${base(wid)}/attachments/scan`).then(r => r.data),

  /** 回收孤儿附件（owner；dry_run 默认 true） */
  purgeAttachments: (wid: number | string, dryRun = true) =>
    api
      .post<AttachmentPurgeResult>(`${base(wid)}/attachments/purge`, { dry_run: dryRun })
      .then(r => r.data),

  // 知识图谱聚合（需求 0168）：可见文档为节点、双链为边，30s 缓存
  linkGraph: (wid: number | string) =>
    api.get<LinkGraph>(`${base(wid)}/links/graph`).then(r => r.data),

  // 反向链接：谁在正文中引用了 [[本文档标题]]
  backlinks: (wid: number | string, docId: number | string) =>
    api
      .get<{ items: BacklinkItem[]; total: number }>(`${base(wid)}/${docId}/backlinks`)
      .then(r => r.data.items),

  // 出链解析：正文 [[标题]] 的命中 / 断链清单
  links: (wid: number | string, docId: number | string) =>
    api
      .get<{ items: OutgoingLinkItem[]; total: number; broken: number }>(`${base(wid)}/${docId}/links`)
      .then(r => r.data),

  // 断链修复：把正文 [[旧标题]] 改指为现存文档（生成新版本）
  repairLinks: (
    wid: number | string,
    docId: number | string,
    repairs: { title: string; target_document_id: number }[],
  ) => api.post<LinkRepairResult>(`${base(wid)}/${docId}/links/repair`, { repairs }).then(r => r.data),

  // 回收站：软删除列表 / 恢复 / 彻底删除
  trash: (wid: number | string, params?: Record<string, unknown>) =>
    api.get<{ items: TrashItem[]; total: number }>(`${base(wid)}/trash`, { params }).then(r => r.data),

  restore: (wid: number | string, docId: number | string) =>
    api
      .post<DocumentItem & { restored_count: number; reparented_to_root: boolean }>(
        `${base(wid)}/${docId}/restore`,
      )
      .then(r => r.data),

  purge: (wid: number | string, docId: number | string) =>
    api.delete<PurgeResult>(`${base(wid)}/${docId}/purge`).then(r => r.data),

  // 分享
  shares: (wid: number | string, docId: number | string) =>
    api.get<{ items: ShareItem[] }>(`${base(wid)}/${docId}/share`).then(r => r.data.items),
  createShare: (
    wid: number | string,
    docId: number | string,
    data: { permission?: 'viewer' | 'editor'; password?: string | null; expires_at?: string | null },
  ) => api.post<ShareItem>(`${base(wid)}/${docId}/share`, data).then(r => r.data),
  revokeShare: (wid: number | string, docId: number | string, shareId: number) =>
    api.delete(`${base(wid)}/${docId}/share/${shareId}`).then(r => r.data),

  // ── Obsidian 文档库导入 / 导出 ──
  // 注意：实例默认头是 application/json，multipart 必须显式声明 multipart/form-data，
  // 请求拦截器会删掉它再由浏览器补 boundary（否则后端解析不了表单 → 422）。

  /** 原件预览 HTML（文本）：Office（xlsx / word）内联渲染用，不经过 blob / iframe */
  assetPreviewText: (wid: number | string, docId: number | string) =>
    api
      .get<string>(`${base(wid)}/${docId}/asset/preview`, {
        responseType: 'text',
        transformResponse: [(data: string) => data],
      })
      .then(r => r.data),

  /** 上传 zip 解析预览（只读，不落库）：条目数 / 冲突 / 标签 / 告警 */
  vaultAnalyze: (
    wid: number | string,
    file: File,
    parentId?: number | null,
    style: VaultExportStyle = 'obsidian',
  ) => {
    const form = new FormData()
    form.append('file', file)
    if (parentId != null) form.append('parent_id', String(parentId))
    form.append('style', style)
    return api
      .post<VaultAnalyzeResult>(`${base(wid)}/import/analyze`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then(r => r.data)
  },

  /** 按确认后的策略把库导入为文档树 */
  vaultImport: (wid: number | string, file: File, options: VaultImportOptions = {}) => {
    const form = new FormData()
    form.append('file', file)
    if (options.parentId != null) form.append('parent_id', String(options.parentId))
    form.append('conflict', options.conflict ?? 'rename')
    form.append('import_attachments', String(options.importAttachments ?? true))
    form.append('import_tags', String(options.importTags ?? true))
    form.append('status', options.status ?? 'draft')
    form.append('style', options.style ?? 'obsidian')
    return api
      .post<VaultImportResult>(`${base(wid)}/import`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then(r => r.data)
  },

  /** 导出当前工作区文档树为 zip 压缩包（archive=压缩文档，默认；obsidian=Obsidian 库） */
  vaultExport: (wid: number | string, style: VaultExportStyle = 'archive') =>
    api
      .get<Blob>(`${base(wid)}/export/vault`, { params: { style }, responseType: 'blob' })
      .then(r => ({ blob: r.data, filename: parseContentDispositionFilename(r.headers?.['content-disposition']) })),

  // ── 通用文件导入（md / docx / html，单文件与文件夹模式）──

  /** 上传文件批次解析预览（只读，不落库）：篇数 / 文件夹 / 冲突 / 跳过 / 告警 */
  fileImportAnalyze: (wid: number | string, payload: FileImportPayload) => {
    const form = buildFileImportForm(payload)
    return api
      .post<FileImportAnalyzeResult>(`${base(wid)}/import/files/analyze`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then(r => r.data)
  },

  /** 按确认后的策略把文件批次导入为文档树 */
  fileImport: (wid: number | string, payload: FileImportPayload) => {
    const form = buildFileImportForm(payload)
    form.append('conflict', payload.conflict ?? 'rename')
    form.append('status', payload.status ?? 'draft')
    form.append('import_attachments', String(payload.importAttachments ?? true))
    return api
      .post<FileImportResult>(`${base(wid)}/import/files`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then(r => r.data)
  },

  // ── 原件族（PDF / Office / 图片，ADR 0025）──

  /** 取原件二进制（前端用 blob + objectURL 走阅读器，避免裸链接绕过鉴权） */
  assetBlob: (wid: number | string, docId: number) =>
    api.get<Blob>(`${base(wid)}/${docId}/asset`, { responseType: 'blob' }).then(r => r.data),

  // ── PDF 方向与派生副本（ADR 0164）──

  /** PDF 每页 `/Rotate` 与页面尺寸，用于自动旋转判定 */
  assetOrientation: (wid: number | string, docId: number) =>
    api
      .get<PdfOrientationInfo>(`${base(wid)}/${docId}/asset/orientation`)
      .then(r => r.data),

  /** PDF 旋转 / 水平镜像后的派生副本（不改原件） */
  assetRotated: (
    wid: number | string,
    docId: number,
    rotate: number,
    flip: boolean,
    signal?: AbortSignal,
  ) =>
    api
      .get<Blob>(`${base(wid)}/${docId}/asset/rotated`, {
        params: { rotate, flip },
        responseType: 'blob',
        signal,
      })
      .then(r => r.data),

  // ── PPTX 服务端 PDF 衍生预览（ADR 0129）──

  /**
   * 衍生 PDF 的轻量状态（ADR 0240 D5）：只回 JSON，不返字节。
   *
   * 前端拿它在**拉原件之前**决定渲染路径 —— 命中就直接上 PDF，未命中才走
   * 「客户端预览 + 后台转换」，这是 ADR 0240 I1「命中即直用」的入口。
   */
  assetPdfStatus: (wid: number | string, docId: number, signal?: AbortSignal): Promise<PptxPdfStatusResponse> =>
    api
      .get<PptxPdfStatusResponse>(`${base(wid)}/${docId}/asset/pdf/status`, {
        signal,
        validateStatus: status => status === 200,
      })
      .then(r => r.data),

  /**
   * 读取服务端生成的 PDF 预览（PPTX 专用）。
   *
   * 200 返回 PDF blob；202 = 转换中；409 / 413 / 422 / 503 是「PDF 不可用」的
   * 业务状态，由调用方降级到客户端预览，因此统一接受而不抛错。
   */
  assetPdf: (
    wid: number | string,
    docId: number,
    signal?: AbortSignal,
  ): Promise<{ status: number; data: Blob | null; pageCount?: number }> =>
    api
      .get<Blob>(`${base(wid)}/${docId}/asset/pdf`, {
        responseType: 'blob',
        signal,
        validateStatus: status => [200, 202, 409, 413, 422, 503].includes(status),
      })
      .then(r => ({
        status: r.status,
        data: r.status === 200 ? r.data : null,
        // ADR 0238 C6：放映层需要总页数；缺头时 undefined，调用方退化为单页放映
        pageCount: Number(r.headers?.['x-page-count']) || undefined,
      })),

  /** 手动请求 / 重试一次 PDF 转换（POST 不返回文件字节，只返回状态码） */
  requestAssetPdf: (wid: number | string, docId: number) =>
    api
      .post(`${base(wid)}/${docId}/asset/pdf`, undefined, {
        validateStatus: status => [200, 202, 409, 413, 422, 503].includes(status),
      })
      .then(r => ({ status: r.status })),

  /** 取 MHTML 原件的自包含预览 HTML（0064：后端把图片内联为 data URI，前端沙箱 iframe 渲染） */
  assetPreviewBlob: (wid: number | string, docId: number) =>
    api.get<Blob>(`${base(wid)}/${docId}/asset/preview`, { responseType: 'blob' }).then(r => r.data),
}
