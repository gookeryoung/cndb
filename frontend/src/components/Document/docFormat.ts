/** 文档格式映射：content_type → 图标 / 配色 / 标签（单点维护，ADR 0025）.
 *
 * 出现文档条目的地方（文档树、列表、回收站、工作区搜索）统一取本表，
 * 不就地写死图标 —— 新增格式只改这里。
 *
 * 配色为「格式专属色」而不是统一品牌色：形状已不同，配色进一步降低辨识成本；
 * 色值是中等明度色，浅色与深色主题下都可读。
 */
import {
  FileExcelOutlined,
  FileImageOutlined,
  FileMarkdownOutlined,
  FilePdfOutlined,
  FilePptOutlined,
  FileTextOutlined,
  FileWordOutlined,
  FolderOutlined,
  GlobalOutlined,
  HighlightOutlined,
  PartitionOutlined,
  PlaySquareOutlined,
} from '@ant-design/icons'
import type { CSSProperties, ComponentType } from 'react'

export interface DocFormatIconProps {
  style?: CSSProperties
  'aria-label'?: string
  'data-testid'?: string
  className?: string
}

/** 文档体裁（ADR 0203 I1）：与后端 ``documents/kinds.py`` 同口径镜像 */
export type DocKind = 'text' | 'scene' | 'bpmn' | 'slides' | 'asset' | 'folder' | 'unknown'

export interface DocFormatMeta {
  /** 展示名（工具提示 / 标签用） */
  label: string
  Icon: ComponentType<DocFormatIconProps>
  color: string
  /** 原件族：只读，正文走阅读器而非 Markdown 编辑器 */
  asset: boolean
  /** 体裁（ADR 0203）：决定正文用哪个渲染器 */
  kind: DocKind
}

/** 原件族 content_type：后端 models.ASSET_CONTENT_TYPES 的同口径副本 */
// Visio（ADR 0238 D1）：vsdx 与后端 ASSET_CONTENT_TYPES 同口径
export const DOC_ASSET_CONTENT_TYPES = ['pdf', 'image', 'xlsx', 'pptx', 'mhtml', 'word', 'vsdx'] as const

/** 场景（白板）content_type：后端 models.CONTENT_TYPE_SCENE 的同口径副本 */
export const DOC_SCENE_CONTENT_TYPE = 'scene'

/** 正式流程图（BPMN）content_type：后端 models.CONTENT_TYPE_BPMN 的同口径副本（ADR 0212） */
export const DOC_BPMN_CONTENT_TYPE = 'bpmn'

/** 演示文稿 content_type：后端 models.CONTENT_TYPE_SLIDES 的同口径副本（ADR 0254） */
export const DOC_SLIDES_CONTENT_TYPE = 'slides'

/**
 * 体裁判定（ADR 0203 I1 / I2）：与后端 ``kinds.kind_of`` 逐条对齐。
 *
 * 与后端唯一的差异：**未知取值返回 `unknown`**（后端读路径回落 `text`）。
 * 这是刻意的 fail-safe——前端遇到不认识的体裁时宁可只读提示，也不能
 * 当作 Markdown 打开并回写（那会把未来的新体裁数据毁掉，I2）。
 */
export function docKindOf(contentType?: string | null, isFolder = false): DocKind {
  if (isFolder) return 'folder'
  const key = (contentType ?? '').trim().toLowerCase()
  if (!key) return 'unknown'
  if (key === DOC_SCENE_CONTENT_TYPE) return 'scene'
  if (key === DOC_BPMN_CONTENT_TYPE) return 'bpmn'
  if (key === DOC_SLIDES_CONTENT_TYPE) return 'slides'
  if ((DOC_ASSET_CONTENT_TYPES as readonly string[]).includes(key)) return 'asset'
  if (key === 'markdown') return 'text'
  return 'unknown'
}

export const DOC_FORMAT_META: Record<string, DocFormatMeta> = {
  markdown: { label: 'Markdown', Icon: FileMarkdownOutlined, color: '#56728f', asset: false, kind: 'text' },
  folder: { label: '文件夹', Icon: FolderOutlined, color: 'var(--cn-warning, #faad14)', asset: false, kind: 'folder' },
  // 场景（白板，ADR 0203）：正文是场景 JSON，走白板渲染器而不是 Markdown 编辑器
  scene: { label: '白板', Icon: HighlightOutlined, color: '#d4691e', asset: false, kind: 'scene' },
  // 正式流程图（ADR 0212）：正文是 BPMN 2.0 XML，走 bpmn-js 查看器而不是 Markdown 编辑器
  bpmn: { label: '流程图', Icon: PartitionOutlined, color: '#9254de', asset: false, kind: 'bpmn' },
  // 演示文稿（ADR 0254）：正文是 deck JSON，走 slides 渲染器而不是 Markdown 编辑器
  slides: { label: '演示文稿', Icon: PlaySquareOutlined, color: '#c41d7f', asset: false, kind: 'slides' },
  pdf: { label: 'PDF', Icon: FilePdfOutlined, color: '#d4380d', asset: true, kind: 'asset' },
  image: { label: '图片', Icon: FileImageOutlined, color: '#722ed1', asset: true, kind: 'asset' },
  xlsx: { label: 'Excel', Icon: FileExcelOutlined, color: '#389e0d', asset: true, kind: 'asset' },
  pptx: { label: 'PowerPoint', Icon: FilePptOutlined, color: '#d46b08', asset: true, kind: 'asset' },
  // MHTML 网页存档（0061）：原样存档时是原件族，阅读器 iframe 预览 / 下载
  mhtml: { label: 'MHTML', Icon: GlobalOutlined, color: '#08979c', asset: true, kind: 'asset' },
  // word：archive 模式导入的 .docx 原件（ADR 0087）；默认 convert 导入仍是 markdown
  word: { label: 'Word', Icon: FileWordOutlined, color: '#2f54eb', asset: true, kind: 'asset' },
  // Visio 图文档（ADR 0238）：.vsd / .vsdx 原样存档，查看走服务端转 PDF
  vsdx: { label: 'Visio', Icon: FilePptOutlined, color: '#3955a3', asset: true, kind: 'asset' },
}

/** 未知体裁：只读提示，**不可**当 Markdown 打开（ADR 0203 I2） */
const FALLBACK: DocFormatMeta = {
  label: '未知格式',
  Icon: FileTextOutlined,
  color: 'var(--cn-brand-color)',
  asset: true,
  kind: 'unknown',
}

/** 取格式元数据；文件夹固定走文件夹图标，未知类型回退通用文件图标 */
export function formatMeta(contentType?: string | null, isFolder = false): DocFormatMeta {
  if (isFolder) return DOC_FORMAT_META.folder
  const key = (contentType ?? '').toLowerCase()
  return DOC_FORMAT_META[key] ?? FALLBACK
}

/** 是否原件族（只读、可预览 / 下载，不可编辑正文） */
export function isAssetContentType(contentType?: string | null): boolean {
  return docKindOf(contentType) === 'asset'
}

/** 是否场景（白板）文档（ADR 0203） */
export function isSceneContentType(contentType?: string | null): boolean {
  return docKindOf(contentType) === 'scene'
}

/** 是否正式流程图（BPMN）文档（ADR 0212） */
export function isBpmnContentType(contentType?: string | null): boolean {
  return docKindOf(contentType) === 'bpmn'
}

/** 是否演示文稿（ADR 0254） */
export function isSlidesContentType(contentType?: string | null): boolean {
  return docKindOf(contentType) === 'slides'
}

/** 是否未知体裁（前端应只读兜底并提示升级，ADR 0203 I2） */
export function isUnknownContentType(contentType?: string | null, isFolder = false): boolean {
  return docKindOf(contentType, isFolder) === 'unknown'
}
