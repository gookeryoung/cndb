/** 文档知识图谱页（需求 0168 首版 / 需求 0182 图谱探索器）.
 *
 * 用 echarts graph + layout=force 呈现工作区文档的 [[双链]] 关系。
 * 本页由 App.tsx 动态 import（H31），echarts 不进首屏 bundle。
 * 节点取自 /links/graph（后端已按 H33 过滤可见性），断链/歧义按语义区分样式。
 *
 * 需求 0182 在前述基础上补：
 * - C3 局部图 `?focus=<docId>&depth=1|2`（前端 BFS，不新增接口）
 * - C5 筛选栏（关键词 / 格式 / 状态 / 只看断链 / 只看孤立点）+ 页脚「显示 X / 共 Y」
 * - C6 单击选中 + 右侧 Inspector，**双击**才进入文档（原单击即跳转下线）
 * - C7 图例按格式着色可点击显隐，标签按缩放倍率淡化
 * - C8 孤岛 / 枢纽清单，点击选中并高亮其邻接
 * - C9 力参数面板（repulsion / edgeLength / gravity）+ 恢复默认
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Alert,
  App as AntApp,
  Button,
  Input,
  Select,
  Slider,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd'
import {
  AimOutlined,
  ApartmentOutlined,
  CompressOutlined,
  CopyOutlined,
  DisconnectOutlined,
  EyeInvisibleOutlined,
  FilterOutlined,
  FontSizeOutlined,
  MinusOutlined,
  NodeIndexOutlined,
  PlusOutlined,
  SlidersOutlined,
} from '@ant-design/icons'
import * as echarts from 'echarts/core'
import { GraphChart } from 'echarts/charts'
import { TooltipComponent } from 'echarts/components'
import { LabelLayout } from 'echarts/features'
import { SVGRenderer } from 'echarts/renderers'
import type { EChartsCoreOption, EChartsType } from 'echarts/core'

import { documentsApi } from '@/api/documents'
import type { GraphEdge, GraphNode } from '@/api/documents'
import PageHead from '@/components/PageHead'
import { DOC_FORMAT_META, formatMeta } from '@/components/Document/docFormat'
import { STATUS_LABELS } from './documentDisplay'
import { formatRelativeTime } from '@/utils/datetime'
import { useTheme } from '@/theme/ThemeProvider'
import { SPACE } from '@/theme/tokens'
import { mixColor } from '@/theme/themeMix'
import { copyText } from '@/utils/clipboard'
// 本页样式随 chunk 加载：.cn-graph-* 只被这一页使用，留在 index.css 会让首屏 CSS 白付体积。
import './DocumentGraphPage.css'

// LabelLayout 让 labelLayout.hideOverlap 生效：节点密集时自动丢弃互相压盖的标签，
// 这是「显示效果差」的主要来源之一（标签糊成一团）。
echarts.use([GraphChart, TooltipComponent, LabelLayout, SVGRenderer])

const { Text } = Typography

/** 缩放档位：与桌面图形类应用一致，单次 ±25%，范围 0.25×–4× */
const ZOOM_STEP_IN = 1.25
const ZOOM_STEP_OUT = 0.8
const ZOOM_MIN = 0.25
const ZOOM_MAX = 4
/** 复位 / 初始视图的放大档：力导向会留白，默认 1.0 时画布利用率偏低 */
const DEFAULT_ZOOM = 1.25
/** 隐藏孤立点后的放大档：节点变少，进一步利用画布高度 */
const HIDE_ISOLATED_ZOOM = 1.6

/** 标签淡化阈值（C7）：低于该倍率时标签整体隐藏，避免缩小后糊成一片 */
const LABEL_ZOOM_THRESHOLD = 0.6

/** 箭头淡化阈值（C7）：比标签更早收起，缩小后先丢的是细节噪声 */
const ARROW_ZOOM_THRESHOLD = 0.4

/** 边箭头尺寸：series 级与逐边覆盖共用同一常量 */
const EDGE_SYMBOL_SIZE = 7

/** 节点直径上限：度数再高也不再膨胀，避免单个超级枢纽吃掉整张画布 */
const MAX_NODE_SIZE = 40
/** 孤立点直径（C3）：比最小连通节点还小，让「没连线的」在画布上自然退后 */
const ISOLATED_NODE_SIZE = 10
/** 选中节点放大倍数（C1）：只做轻微强调，实际尺寸仍受 MAX_NODE_SIZE 夹住 */
const SELECTED_NODE_SCALE = 1.15

/** 边线宽与透明度（C6）：默认线细且淡，让节点成为视觉主体 */
const EDGE_WIDTH = 1
const EDGE_OPACITY = 0.32
/** 断链线：形状（虚线）与颜色（error）已足够区分，只把透明度提回一点保证可读 */
const BROKEN_EDGE_OPACITY = 0.6
/** 选中节点的邻接边：加粗加亮，其余边退到背景（需求 0248） */
const EDGE_EMPHASIS_WIDTH = 1.6
/**
 * 三层视觉权重（需求 0248 / ADR 0184 C2 修订）：数字由对比度门槛反推，不是手感。
 *
 * 旧口径（节点 0.12 / 边 0.06）下，品牌色节点
 * 对白底仅 1.18:1、深底 1.11:1，低于可辨阈值（≈1.3:1）—— 用户看到的是「其余的被隐藏」，
 * 而需求要的是「仍然看得见，只是退后」。
 *
 * | 层 | 语义 | 节点 | 边 |
 * |---|---|---|---|
 * | L1 | 选中 | 1.0（+主色描边 / 投影） | — |
 * | L2 | 直接邻居 | 0.85 | 0.55（width 1.6） |
 * | L3 | 其余 | 0.35（≥1.35:1） | 0.18 |
 */
const DIM_NODE_NEIGHBOR = 0.85
const DIM_NODE_OTHER = 0.35
const DIM_EDGE_NEIGHBOR = 0.55
const DIM_EDGE_OTHER = 0.18
/** 非相关节点的标签：文字承载信息，不与图形同档 */
const DIM_LABEL_OTHER = 0.45
/** 非相关节点色的去饱和比例：保留 40% 本色 + 60% 中性灰。
 *  只降 alpha 会让颜色随主题底漂移（深色主题上格式色被混成灰褐）。 */
const DIM_DESATURATE_KEEP_PCT = 40
/** 孤立点透明度（C3） */
const ISOLATED_NODE_OPACITY = 0.35

/** 标签底衬的最小度数（C7）：度数 ≥ 2 才加，避免满屏小方块 */
const LABEL_BACKPLATE_MIN_DEGREE = 2
/** 目录节点的高宽比（C9）：方形符号压扁成圆角方块，形状与颜色双编码 */
const FOLDER_SYMBOL_RATIO = 0.75
/** 边染色的格式色权重（C5）：剩下的权重交给 --cn-border，压掉饱和色 */
const EDGE_COLOR_FORMAT_PCT = 45
/** 枢纽清单取度数的前 N 个（C8） */
const HUB_TOP_N = 10

/** 局部图最大深度（C3）：1 跳是直接引用关系，2 跳已经接近全图噪声 */
const MAX_FOCUS_DEPTH = 2


export interface ForceParams {
  repulsion: number
  edgeLength: number
  gravity: number
}

const DEFAULT_FORCE: ForceParams = { repulsion: 220, edgeLength: 100, gravity: 0.08 }

/** 视图偏好 localStorage 键前缀（0191 C2）：按 workspace 隔离，避免 A 区偏好串到 B 区 */
const VIEW_PREF_PREFIX = 'cndb.graph.view.'

export interface GraphFilters {
  keyword: string
  statuses: string[]
  onlyBroken: boolean
  onlyIsolated: boolean
  hideIsolated?: boolean
}

const EMPTY_FILTERS: GraphFilters = {
  keyword: '',
  statuses: [],
  onlyBroken: false,
  onlyIsolated: false,
  hideIsolated: false,
}

/** 节点着色维度（0191 C4）：类型（默认）/ 标签 / 文件夹 */
type ColorBy = 'type' | 'tag' | 'folder'
const COLOR_BY_OPTIONS: { value: ColorBy; label: string }[] = [
  { value: 'type', label: '按类型' },
  { value: 'tag', label: '按标签' },
]

/** 色板（0191 C7）：tag / folder 维度的固定 8 色，中间明度色，浅色深色主题都可读。
 * 与 docFormat 同源取值，不引入新 token。 */
const PALETTE = [
  '#56728f', '#d4380d', '#722ed1', '#389e0d',
  '#d46b08', '#08979c', '#2f54eb', '#c41d7f',
]
const UNCATEGORIZED_KEY = '__uncategorized__'

export interface GraphViewPrefs {
  labels: boolean
  arrows: boolean
  legendOpen: boolean
  force: ForceParams
  colorBy: ColorBy
  /** 筛选条（关键词 / 状态 / 只看断链 / 只看孤立点 / 隐藏孤立点） */
  filters: GraphFilters
  /** 图例里被关掉的格式键 */
  hiddenFormats: string[]
}

const DEFAULT_VIEW_PREFS: GraphViewPrefs = {
  labels: true,
  arrows: true,
  legendOpen: true,
  force: DEFAULT_FORCE,
  colorBy: 'type',
  filters: EMPTY_FILTERS,
  hiddenFormats: [],
}

function isForceParams(value: unknown): value is ForceParams {
  if (typeof value !== 'object' || value == null) return false
  const v = value as Record<string, unknown>
  return typeof v.repulsion === 'number' && typeof v.edgeLength === 'number' && typeof v.gravity === 'number'
}

function isColorBy(value: unknown): value is ColorBy {
  return value === 'type' || value === 'tag' || value === 'folder'
}

function isGraphFilters(value: unknown): value is GraphFilters {
  if (typeof value !== 'object' || value == null) return false
  const v = value as Record<string, unknown>
  return typeof v.keyword === 'string'
    && Array.isArray(v.statuses) && v.statuses.every(item => typeof item === 'string')
    && typeof v.onlyBroken === 'boolean'
    && typeof v.onlyIsolated === 'boolean'
    && (v.hideIsolated === undefined || typeof v.hideIsolated === 'boolean')
}

/** 读视图偏好：字段缺失或类型不合规逐项回退默认（JSON 容错，0191 C2） */
function loadViewPrefs(workspaceId: string): GraphViewPrefs {
  if (typeof window === 'undefined') return DEFAULT_VIEW_PREFS
  try {
    const raw = window.localStorage.getItem(VIEW_PREF_PREFIX + workspaceId)
    if (!raw) return DEFAULT_VIEW_PREFS
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return {
      labels: typeof parsed.labels === 'boolean' ? parsed.labels : DEFAULT_VIEW_PREFS.labels,
      arrows: typeof parsed.arrows === 'boolean' ? parsed.arrows : DEFAULT_VIEW_PREFS.arrows,
      legendOpen: typeof parsed.legendOpen === 'boolean' ? parsed.legendOpen : DEFAULT_VIEW_PREFS.legendOpen,
      force: isForceParams(parsed.force) ? parsed.force : DEFAULT_VIEW_PREFS.force,
      colorBy: isColorBy(parsed.colorBy) ? parsed.colorBy : DEFAULT_VIEW_PREFS.colorBy,
      filters: isGraphFilters(parsed.filters) ? parsed.filters : DEFAULT_VIEW_PREFS.filters,
      hiddenFormats: Array.isArray(parsed.hiddenFormats)
        ? parsed.hiddenFormats.filter((item): item is string => typeof item === 'string')
        : DEFAULT_VIEW_PREFS.hiddenFormats,
    }
  } catch {
    return DEFAULT_VIEW_PREFS
  }
}

function saveViewPrefs(workspaceId: string, prefs: GraphViewPrefs): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(VIEW_PREF_PREFIX + workspaceId, JSON.stringify(prefs))
  } catch {
    // 隐私模式 / 配额满：偏好不可持久化，不阻断页面
  }
}

function clearViewPrefs(workspaceId: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(VIEW_PREF_PREFIX + workspaceId)
  } catch {
    // 同上：删除失败不阻断
  }
}

/** 力导向边长的分布区间（C12）：单一值会让所有边等长、连成规整网格，给 0.6–1.4 倍留出疏密 */
const EDGE_LENGTH_RANGE_RATIO = 0.6

/** 把滑轨上的标量边长摊成 [min, max]，保留用户在 0182 C9 面板里的可调性 */
function edgeLengthRange(edgeLength: number): [number, number] {
  const min = Math.round(edgeLength * EDGE_LENGTH_RANGE_RATIO)
  return [min, Math.round(edgeLength * (2 - EDGE_LENGTH_RANGE_RATIO))]
}

/** 节点标题过长时省略，避免力导向图标签互相压盖 */
// 标题可能缺失（异常响应 / 空标题文档）：先兜底再取长度，否则 undefined.length 会整页崩溃。
function nodeLabel(title: string | null | undefined): string {
  const text = typeof title === 'string' && title ? title : '未命名文档'
  return text.length > 18 ? `${text.slice(0, 17)}…` : text
}

/** echarts 的 SVG 属性不解析 CSS 变量：与 ChartView 同口径，先读计算值再注入 option. */
interface ThemeColors {
  border: string
  /** 画布容器底色：标签底衬与节点分隔环都读它，让节点/标签从交叉边里「浮」出来（C4 / C7） */
  container: string
  /** 画布底色：L3 去饱和的混合基准（需求 0248 C3），与 `--cn-bg-canvas` 同源 */
  canvas: string
  text: string
  error: string
  warning: string
  primary: string
}

function readThemeColors(): ThemeColors {
  const read = (name: string, fallback: string): string => {
    if (typeof document === 'undefined') return fallback
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    return value || fallback
  }
  return {
    border: read('--cn-border', '#e5e7eb'),
    container: read('--cn-bg-container', '#ffffff'),
    canvas: read('--cn-bg-canvas', '#f5f7fa'),
    text: read('--cn-text-primary', '#1f2937'),
    error: read('--cn-error', '#cf1322'),
    warning: read('--cn-warning', '#faad14'),
    primary: read('--cn-brand-color', '#2563eb'),
  }
}

/**
 * 字号 / 字重（C8）：H29 要求样式只取 token，`fontSize: 11` 这种裸值不能出现在 option 里。
 * 与 readThemeColors 同源：直接读计算值，主题或字号偏好变化后随 colors 一起重算。
 */
interface ThemeMetrics {
  labelFontSize: number
  labelFontWeight: number
}

function readThemeMetrics(): ThemeMetrics {
  const read = (name: string, fallback: string): string => {
    if (typeof document === 'undefined') return fallback
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    return value || fallback
  }
  const size = Number.parseFloat(read('--cn-text-2xs', '11'))
  const weight = Number.parseInt(read('--cn-weight-medium', '500'), 10)
  return {
    labelFontSize: Number.isFinite(size) && size > 0 ? size : 11,
    labelFontWeight: Number.isFinite(weight) && weight > 0 ? weight : 500,
  }
}

/** 节点所属格式键：文件夹与断链优先，其余按 content_type */
function formatKey(node: GraphNode): string {
  if (node.broken) return 'broken'
  if (node.is_folder) return 'folder'
  const key = (node.content_type ?? '').toLowerCase()
  return DOC_FORMAT_META[key] ? key : 'markdown'
}

/** 色组维度键（0191 C4）：tag / folder 档的节点归组键 */
function colorGroupKey(node: GraphNode, colorBy: ColorBy): string {
  if (colorBy === 'tag') return node.tag || UNCATEGORIZED_KEY
  if (colorBy === 'folder') return node.is_folder ? 'folder' : 'doc'
  return formatKey(node)
}

/** 维度键 → 展示名与颜色：tag 档用色板哈希分配，folder 档固定两色 */
function colorGroupMeta(key: string, colorBy: ColorBy, colors: ThemeColors): { label: string; color: string } {
  if (colorBy === 'tag') {
    if (key === UNCATEGORIZED_KEY) return { label: '未分类', color: colors.border }
    let hash = 0
    for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
    return { label: key, color: PALETTE[hash % PALETTE.length] }
  }
  if (colorBy === 'folder') {
    if (key === 'folder') return { label: '文件夹', color: colors.warning }
    return { label: '文档', color: colors.primary }
  }
  if (key === 'broken') return { label: '断链', color: colors.error }
  if (key === 'folder') return { label: '文件夹', color: colors.warning }
  const color = DOC_FORMAT_META[key]?.color ?? DOC_FORMAT_META.markdown.color
  return {
    label: DOC_FORMAT_META[key]?.label ?? formatMeta(key).label,
    color: color.startsWith('var(') ? colors.primary : color,
  }
}

/** 节点度数：同类应用按连接数放大节点，孤立文档保持小尺寸，一眼能看出枢纽与孤岛 */
function buildDegrees(nodes: GraphNode[], edges: GraphEdge[]): Map<number, number> {
  const degree = new Map<number, number>()
  for (const node of nodes) degree.set(node.id, 0)
  for (const edge of edges) {
    if (degree.has(edge.source)) degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1)
    if (degree.has(edge.target)) degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1)
  }
  return degree
}

/** 折叠互引后的画布边：`mutual` 决定画两端箭头，`reverseRaw` 是反向那条边的原始写法（C1） */
export interface DisplayEdge extends GraphEdge {
  mutual: boolean
  reverseRaw?: string
}

/** 无序节点对：互引的两条有向边落到同一个键上 */
function pairKey(edge: GraphEdge): string {
  return `${Math.min(edge.source, edge.target)}-${Math.max(edge.source, edge.target)}`
}

/**
 * 互引折叠（C1）：A→B 与 B→A 合成一条画布边，`mutual` 标记双向。
 * 只折叠方向相反的成对边；同向重复边（后端已去重，防御性保留）仍各自成线。
 * 折叠只作用于画布与聚合计数，`visible.edges` 的有向明细仍供 Inspector 使用（D6）。
 */
export function foldReciprocal(edges: GraphEdge[]): DisplayEdge[] {
  const folded: DisplayEdge[] = []
  const indexByKey = new Map<string, number>()
  for (const edge of edges) {
    const key = pairKey(edge)
    const at = indexByKey.get(key)
    if (at == null) {
      indexByKey.set(key, folded.length)
      folded.push({ ...edge, mutual: false })
      continue
    }
    const previous = folded[at]
    const reverse = previous.source === edge.target && previous.target === edge.source && edge.source !== edge.target
    const next: DisplayEdge = {
      ...previous,
      // 断链 / 同名多文档：任一方向成立即整体成立，折叠后只有一条线可着色
      broken: previous.broken || edge.broken,
      ambiguous: previous.ambiguous || edge.ambiguous,
      mutual: previous.mutual || reverse,
    }
    if (reverse) next.reverseRaw = edge.raw
    folded[at] = next
  }
  return folded
}

/** 度数 → 直径：12px 起步，按 log 缓增到 40px，避免单个超级枢纽吃掉整张画布 */
function nodeSize(node: GraphNode, degree: number): number {
  const base = node.broken ? 18 : 14
  const scaled = base + Math.log2(degree + 1) * 8
  return Math.round(Math.min(MAX_NODE_SIZE, scaled))
}

/**
 * 局部图扩邻（C3）：从中心节点按无向邻接做 BFS，深度 1–2。
 * 无向而非有向：出链与反链在「谁和谁相关」上是等价的，只取出链会漏掉被引用的一方。
 */
export function collectNeighborhood(
  edges: GraphEdge[],
  focusId: number,
  depth: number,
): Set<number> {
  const adjacency = new Map<number, number[]>()
  const link = (a: number, b: number) => {
    const list = adjacency.get(a)
    if (list) list.push(b)
    else adjacency.set(a, [b])
  }
  for (const edge of edges) {
    link(edge.source, edge.target)
    link(edge.target, edge.source)
  }
  const seen = new Set<number>([focusId])
  let frontier = [focusId]
  for (let level = 0; level < depth && frontier.length > 0; level += 1) {
    const next: number[] = []
    for (const id of frontier) {
      for (const peer of adjacency.get(id) ?? []) {
        if (seen.has(peer)) continue
        seen.add(peer)
        next.push(peer)
      }
    }
    frontier = next
  }
  return seen
}


interface FilterDeps {
  /** 中心节点集（C3 局部图）；null 表示全图 */
  scope: Set<number> | null
  /** 被图例关掉的格式键（C7） */
  hiddenFormats: Set<string>
  degrees: Map<number, number>
}

/** 一次遍历同时算可见节点与「两端都可见」的边：边不能只按源筛选，否则会挂到画布外 */
export function filterGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  filters: GraphFilters,
  deps: FilterDeps,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const keyword = filters.keyword.trim().toLowerCase()
  const kept = nodes.filter(node => {
    if (deps.scope && !deps.scope.has(node.id)) return false
    if (deps.hiddenFormats.has(formatKey(node))) return false
    if (keyword && !node.title.toLowerCase().includes(keyword)) return false
    if (filters.statuses.length > 0 && !node.broken && !filters.statuses.includes(node.status)) return false
    if (filters.onlyBroken && !node.broken) return false
    if (filters.onlyIsolated && (deps.degrees.get(node.id) ?? 0) > 0) return false
    if (filters.hideIsolated && (deps.degrees.get(node.id) ?? 0) === 0) return false
    return true
  })
  const ids = new Set(kept.map(node => node.id))
  if (filters.onlyBroken) {
    // 断链节点本身没有「出自己的边」，若只留断链节点，画出来是一堆孤点。
    // 保留「指向它的那条边」的源节点，用户才能看出是谁引用错了。
    const sourceIds = new Set<number>()
    for (const edge of edges) {
      if (ids.has(edge.target) && !ids.has(edge.source)) sourceIds.add(edge.source)
    }
    const sourceNodes = nodes.filter(node => sourceIds.has(node.id))
    const all = new Set<number>([...ids, ...sourceIds])
    return {
      nodes: [...kept, ...sourceNodes],
      edges: edges.filter(edge => all.has(edge.source) && all.has(edge.target)),
    }
  }
  return { nodes: kept, edges: edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)) }
}

/** 孤岛：度数为 0 且不是断链（断链天然没有边，混进来会淹没真正的孤岛） */
export function findIsolated(nodes: GraphNode[], degrees: Map<number, number>): GraphNode[] {
  return nodes.filter(node => !node.broken && (degrees.get(node.id) ?? 0) === 0)
}

/** 枢纽：按度数倒序取前 N，度数为 0 的不能算枢纽 */
export function findHubs(
  nodes: GraphNode[],
  degrees: Map<number, number>,
  limit = HUB_TOP_N,
): GraphNode[] {
  return nodes
    .filter(node => !node.broken && (degrees.get(node.id) ?? 0) > 0)
    .sort((a, b) => (degrees.get(b.id) ?? 0) - (degrees.get(a.id) ?? 0) || a.id - b.id)
    .slice(0, limit)
}

/**
 * 边的线色（C5）：取**源节点**的维度色，但要压到不抢节点与标签的程度 ——
 * 直接画 #d4380d 这种饱和色，一张图会变成彩色线团。所以与 `--cn-border`
 * 按 45:55 混一次（走 themeMix 兼容层：现代内核给 color-mix()，旧内核给字面量）。
 *
 * 断链仍由调用方走 `--cn-error` 虚线：形状 + 颜色双通道，不与普通线争权重。
 * `mixColor` 的入参必须是**已解析的颜色**（不能用 var()），否则 SVG 属性读不到值。
 */
function edgeColor(edge: DisplayEdge, source: GraphNode | undefined, colors: ThemeColors, colorBy: ColorBy): string {
  if (edge.broken) return colors.error
  if (!source) return colors.border
  const key = colorGroupKey(source, colorBy)
  return mixColor(colorGroupMeta(key, colorBy, colors).color, EDGE_COLOR_FORMAT_PCT, colors.border)
}

function buildOption(
  nodes: GraphNode[],
  edges: DisplayEdge[],
  colors: ThemeColors,
  metrics: ThemeMetrics,
  force: ForceParams,
  selectedId: number | null = null,
  colorBy: ColorBy = 'type',
  onlyIsolated = false,
  zoomLevel: number = DEFAULT_ZOOM,
): EChartsCoreOption {
  const degree = buildDegrees(nodes, edges)
  const nodeById = new Map(nodes.map(node => [node.id, node]))

  /**
   * 选中态常驻邻接聚焦（C1 / C2）：单击后整张图只留「这个节点 + 它的直接邻居」，
   * 其余压暗而不是消失 —— 保留位置线索，用户仍知道图有多大。
   * 邻接按折叠后的无向边算：互引只算一条线（与 0183 C3 的口径一致）。
   */
  const hasSelection = selectedId != null && nodes.some(node => node.id === selectedId)
  const adjacent = new Set<number>()
  if (hasSelection) {
    adjacent.add(selectedId as number)
    for (const edge of edges) {
      if (edge.source === selectedId) adjacent.add(edge.target)
      if (edge.target === selectedId) adjacent.add(edge.source)
    }
  }
  const isDimmed = (id: number) => hasSelection && !adjacent.has(id)
  /** L2：邻接但非选中本身（需求 0248） */
  const isNeighbor = (id: number) => hasSelection && adjacent.has(id) && id !== selectedId
  const dimmedEdge = (edge: DisplayEdge) =>
    hasSelection && edge.source !== selectedId && edge.target !== selectedId
  const adjacentEdge = (edge: DisplayEdge) =>
    hasSelection && (edge.source === selectedId || edge.target === selectedId)
  /** L3 节点色去饱和（需求 0248 C3）：向画布底色混合。
   *
   * 走 `mixColor` 兼容层而不是直接写 `color-mix()`：Chrome 81 没有该函数，直写会让
   * `itemStyle.color` 整条失效、L3 节点退回满色（等于没淡化）。现代内核仍拿到原生
   * color-mix，旧内核拿到等价字面量（ADR 0117 / H30）。 */
  const desaturate = (color: string) =>
    mixColor(color, DIM_DESATURATE_KEEP_PCT, colors.canvas)

  return {
    animationDuration: 300,
    // 力导向布局在空中飘：收敛后停住，交互时才继续，避免整页一直抖动
    tooltip: {
      trigger: 'item',
      confine: true,
      formatter: (params: { dataType?: string; data?: GraphNode | (GraphEdge & { name?: string }) }) => {
        const data = params.data
        if (params.dataType === 'edge') {
          const edge = data as DisplayEdge
          const raw = edge.reverseRaw ? `${edge.raw} ⇄ ${edge.reverseRaw}` : edge.raw
          const hints = [
            ...(edge.broken ? ['断链'] : []),
            ...(edge.ambiguous ? ['同名多文档，指向首个'] : []),
            ...(edge.mutual ? ['互相引用'] : []),
          ]
          return `${raw || '双链引用'}${hints.length ? `（${hints.join('；')}）` : ''}`
        }
        const node = data as GraphNode
        const suffix = node.broken ? '（断链目标，尚未创建）' : node.is_folder ? '（文件夹）' : ''
        const links = degree.get(node.id) ?? 0
        const lines = [`${nodeLabel(node.title)}${suffix}`]
        // 需求 0191 C3：状态 / 标签 / 更新时间，悬停即看
        if (!node.broken && node.status) lines.push(`状态：${STATUS_LABELS[node.status] ?? node.status}`)
        if (node.tag) lines.push(`标签：${node.tag}`)
        if (node.updated_at) lines.push(`更新：${formatRelativeTime(node.updated_at)}`)
        lines.push(`关联 ${links} 条`)
        return lines.join('<br/>')
      },
    },
    series: [
      {
        type: 'graph',
        layout: 'force',
        roam: true,
        draggable: true,
        // 初始 / 复位放大档：默认 1.0 时节点只占中间一小块，画布高度利用不足
        zoom: zoomLevel,
        // 缩放上下限：无限制时滚轮会把图缩成一个点或放大到只剩一个节点
        scaleLimit: { min: ZOOM_MIN, max: ZOOM_MAX },
        // 缩放时节点尺寸变化幅度（1 = 完全随缩放，0 = 尺寸恒定）
        nodeScaleRatio: 0.4,
        force: {
          // 从环形初值起步（C12）：随机初值每次收敛结果不同，重建后图形会「换一张脸」
          initLayout: 'circular',
          repulsion: force.repulsion,
          edgeLength: edgeLengthRange(force.edgeLength),
          gravity: force.gravity,
          friction: 0.2,
        },
        // 布局变化走动画过渡（C12）：节点小步挪动比瞬间跳到新位置更不易丢失方位感
        layoutAnimation: true,
        // formatter 的 params.data 是写进 series.data 的原始项：必须带 title，
        // 只写 name 时 p.data.title 为 undefined（曾经的整页崩溃点）。
        label: {
          show: true,
          position: 'right',
          distance: 5,
          formatter: (p: { data: GraphNode }) => nodeLabel(p.data?.title),
          fontSize: metrics.labelFontSize,
          fontWeight: metrics.labelFontWeight,
          color: colors.text,
        },
        labelLayout: { hideOverlap: true },
        // 单向：一个箭头指向被引用方；互引折叠成一条线时由逐边 symbol 补成两端箭头（C2）
        edgeSymbol: ['none', 'arrow'],
        edgeSymbolSize: EDGE_SYMBOL_SIZE,
        lineStyle: { curveness: 0.06, opacity: 0.55, width: 1.2 },
        data: nodes.map(node => {
          const nodeDegree = degree.get(node.id) ?? 0
          const isSelected = node.id === selectedId
          // 孤立点（非断链且度 0）：画布上退后，侧栏清单仍可点进来（C3）
          const isIsolated = !node.broken && nodeDegree === 0 && !isSelected
          // 只看孤立点时按「有 1 条连线的正常节点」取尺寸，与图里关联的点保持同一档大小
          const sizingDegree = onlyIsolated && isIsolated ? Math.max(nodeDegree, 1) : nodeDegree
          const size = isIsolated && !onlyIsolated
            ? ISOLATED_NODE_SIZE
            : isSelected
              ? Math.min(MAX_NODE_SIZE, Math.round(nodeSize(node, sizingDegree) * SELECTED_NODE_SCALE))
              : nodeSize(node, sizingDegree)
          const other = isDimmed(node.id)
          const opacity = other
            ? DIM_NODE_OTHER
            : isNeighbor(node.id)
              ? DIM_NODE_NEIGHBOR
              : isIsolated && !onlyIsolated
                ? ISOLATED_NODE_OPACITY
                : 0.95
          // 需求 0191 C4：节点色跟著着色维度走；0191 C5：断链虚拟节点用虚线边框 + 淡色
          const groupColor = colorGroupMeta(colorGroupKey(node, colorBy), colorBy, colors).color
          return {
            id: String(node.id),
            name: node.title,
            title: node.title,
            value: node.id,
            is_folder: node.is_folder,
            itemStyle: {
              // L3 同时去饱和（需求 0248 C3）：只降 alpha 会让格式色在深色主题上漂移
              color: other ? desaturate(groupColor) : groupColor,
              // 选中靠描边与投影表达（H24 选中语义），不用换填充色，维度色仍是主信息
              borderColor: isSelected ? colors.primary : colors.container,
              // 分隔环（C4）：容器底色 2px，节点与交叉边之间留一圈留白；选中换成主色
              borderWidth: 2,
              // 断链虚拟节点（0191 C5）：虚线边框 + 半透明填充，视觉上与已创建文档区分
              ...(node.broken
                ? { borderType: 'dashed' as const, borderColor: colors.error, opacity: 0.55 }
                : {}),
              shadowBlur: isSelected ? 10 : 0,
              shadowColor: isSelected ? colors.primary : 'transparent',
              opacity,
            },
            // 目录用圆角方形（C9）：形状与颜色双编码，缩小时颜色糊在一起也能分出文件夹
            symbol: node.is_folder ? 'roundRect' : 'circle',
            symbolSize: node.is_folder
              ? [size, Math.round(size * FOLDER_SYMBOL_RATIO)]
              : size,
            broken: node.broken,
            isolated: isIsolated,
            selected: isSelected,
            // 标签底衬（C7）：度数 ≥2 才加，避免满屏小方块压住边。
            // 不写 show：显隐仍由「标签 / 缩放」那次独立 setOption 统管，逐项 show 会覆盖它。
            // 孤立点默认也显示名称，但与节点一样半透明（不抢连通节点的注意力）；
            // 「只看孤立点」时没有连通节点可参照，改为完全不透明 + 正常尺寸。
            // 不写 show：显隐仍由「标签 / 缩放」那次独立 setOption 统管。
            label: {
              // 需求 0248 C5：非相关节点标签单独一档；L3 优先于孤立点档，
              // 否则孤立点在选中态会拿到 0.35 而其他非相关节点是 0.45，同一层内两套值
              ...(other
                ? { opacity: DIM_LABEL_OTHER }
                : isIsolated
                  ? { opacity: onlyIsolated ? 1 : ISOLATED_NODE_OPACITY }
                  : {}),
              backgroundColor:
                nodeDegree >= LABEL_BACKPLATE_MIN_DEGREE ? colors.container : 'transparent',
              padding: [2, 4],
              borderRadius: 3,
            },
          }
        }),
        links: edges.map(edge => {
          // 有选中时：邻接边加粗加亮，其余退到背景（需求 0248 的三层权里 L3）
          const emphasized = adjacentEdge(edge)
          const dimmed = dimmedEdge(edge)
          return {
            source: String(edge.source),
            target: String(edge.target),
            // link 级 symbol 逐条覆盖 series 默认：两端箭头即互引（C2），无需拆第二个 series（D2）
            ...(edge.mutual ? { symbol: ['arrow', 'arrow'] } : {}),
            lineStyle: {
              // 线色跟源节点维度走（0191 C4）：一眼看出「谁连出去的是哪类文档」
              color: edgeColor(edge, nodeById.get(edge.source), colors, colorBy),
              type: edge.broken ? 'dashed' : 'solid',
              width: emphasized ? EDGE_EMPHASIS_WIDTH : EDGE_WIDTH,
              opacity: dimmed
                ? DIM_EDGE_OTHER
                : emphasized
                  ? DIM_EDGE_NEIGHBOR
                  : edge.broken
                    ? BROKEN_EDGE_OPACITY
                    : EDGE_OPACITY,
              curveness: 0.06,
            },
            broken: edge.broken,
            ambiguous: edge.ambiguous,
            raw: edge.raw,
            reverseRaw: edge.reverseRaw,
            mutual: edge.mutual,
          }
        }),
        // 悬停一个节点时压暗无关部分，只看它的邻接关系
        emphasis: {
          focus: 'adjacency',
          scale: 1.1,
          label: { show: true, fontWeight: 'bold' },
          lineStyle: { width: 2, opacity: 0.95 },
        },
        /* hover 高亮由 emphasis.focus 提供，blur 只负责「其余项退后」。
         * 数值必须与手写的 L3 同档（需求 0248 C4），否则选中态与悬停态两套视觉。 */
        blur: {
          itemStyle: { opacity: DIM_NODE_OTHER },
          label: { opacity: DIM_LABEL_OTHER },
        },
      },
    ],
  } as EChartsCoreOption
}

export default function DocumentGraphPage() {
  const { wid } = useParams<{ wid: string }>()
  const workspaceId = wid ?? ''
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { message } = AntApp.useApp()
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<EChartsType | null>(null)
  /** 当前缩放倍率：只用于界面上「100%」这类读数，真值由 echarts 自己维护 */
  // 需求 0191 C2：标签 / 箭头 / 图例 / 力参数 / 着色维度 / 筛选是稳定偏好，挂载时从 localStorage 恢复。
  // workspaceId 路由段在页面生命周期内不变，只在挂载读一次（刻意不进依赖）
  const initialPrefs = useMemo(() => loadViewPrefs(workspaceId), []) // eslint-disable-line react-hooks/exhaustive-deps
  const zoomRef = useRef(DEFAULT_ZOOM)
  const [zoomPct, setZoomPct] = useState(Math.round(DEFAULT_ZOOM * 100))
  const [filters, setFilters] = useState<GraphFilters>(initialPrefs.filters)
  const [hiddenFormats, setHiddenFormats] = useState<Set<string>>(() => new Set(initialPrefs.hiddenFormats))
  const [force, setForce] = useState<ForceParams>(initialPrefs.force)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [showLabels, setShowLabels] = useState(initialPrefs.labels)
  const [showArrows, setShowArrows] = useState(initialPrefs.arrows)
  /** 布局参数折叠区（0189 C5）：随缩放控件一起进画布右下控制簇，默认收起（会话态，不持久化） */
  const [forcePanelOpen, setForcePanelOpen] = useState(false)
  /** 图例收起态（0189 C8）：默认展开，可按需收起；收起态属稳定偏好（0191 C2） */
  const [legendOpen, setLegendOpen] = useState(initialPrefs.legendOpen)
  /** 着色维度（0191 C4）：类型（默认）/ 标签 / 文件夹 */
  const [colorBy, setColorBy] = useState<ColorBy>(initialPrefs.colorBy)

  const graphQuery = useQuery({
    queryKey: ['document-link-graph', workspaceId],
    queryFn: () => documentsApi.linkGraph(workspaceId),
  })
  const graph = graphQuery.data
  const nodes = useMemo(() => graph?.nodes ?? [], [graph])
  const edges = useMemo(() => graph?.edges ?? [], [graph])

  /** 中心文档（C3）：URL 即状态，刷新与分享都能复现同一张局部图 */
  const focusId = useMemo(() => {
    const raw = searchParams.get('focus')
    const parsed = Number(raw)
    return raw && Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }, [searchParams])
  const focusDepth = useMemo(() => {
    const parsed = Number(searchParams.get('depth'))
    if (!Number.isFinite(parsed)) return 1
    return Math.min(MAX_FOCUS_DEPTH, Math.max(1, Math.round(parsed)))
  }, [searchParams])

  /** 度数按折叠后的唯一关联数算（C3）：互引只算一条线，读数与画布才不打架（D3） */
  const folded = useMemo(() => foldReciprocal(edges), [edges])
  const degrees = useMemo(() => buildDegrees(nodes, folded), [nodes, folded])
  const scope = useMemo(
    () => (focusId != null ? collectNeighborhood(edges, focusId, focusDepth) : null),
    [edges, focusId, focusDepth],
  )
  /** 中心文档不在图里（已删除 / 超出 500 上限）：不能静默画全图，否则用户以为在看局部图 */
  const focusMissing = focusId != null && nodes.length > 0 && !nodes.some(n => n.id === focusId)

  const visible = useMemo(
    () => filterGraph(nodes, edges, filters, { scope, hiddenFormats, degrees }),
    [nodes, edges, filters, scope, hiddenFormats, degrees],
  )

  /** 画布与关系计数都走折叠后的边（C1/C4）；Inspector 仍读 `visible.edges` 的有向明细 */
  const displayEdges = useMemo(() => foldReciprocal(visible.edges), [visible.edges])
  const mutualCount = useMemo(() => displayEdges.filter(edge => edge.mutual).length, [displayEdges])
  /** 折叠后每条线只保留首次出现的朝向：判断某条有向明细是否属互引要两头都比 */
  const mutualPairs = useMemo(
    () => new Set(displayEdges.filter(edge => edge.mutual).map(edge => `${edge.source}-${edge.target}`)),
    [displayEdges],
  )
  const isMutual = useCallback(
    (edge: GraphEdge) => mutualPairs.has(`${edge.source}-${edge.target}`) || mutualPairs.has(`${edge.target}-${edge.source}`),
    [mutualPairs],
  )

  const { mode: themeMode } = useTheme()
  const colors = useMemo(
    () => readThemeColors(),
    // themeMode 进依赖：切换主题后 getComputedStyle 才拿到新的 --cn-* 值
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [themeMode],
  )
  const metrics = useMemo(
    () => readThemeMetrics(),
    // themeMode 进依赖同 colors：字号偏好随主题档位可能不同，切回后要重读
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [themeMode],
  )
  const option = useMemo(
    // 用 zoomRef 而不是 targetZoom：选中节点 / 搜索等重建 series 时保留用户当前缩放，
    // 只有显式切换筛选（下方 handler 先改 zoomRef）才按新档位复位。
    () => buildOption(visible.nodes, displayEdges, colors, metrics, force, selectedId, colorBy, filters.onlyIsolated, zoomRef.current),
    [visible.nodes, displayEdges, colors, metrics, force, selectedId, colorBy, filters.onlyIsolated],
  )

  /** 视图偏好变更写回 localStorage（0191 C2）：集中一处，避免每个 setter 各写一遍 */
  useEffect(() => {
    saveViewPrefs(workspaceId, {
      labels: showLabels,
      arrows: showArrows,
      legendOpen,
      force,
      colorBy,
      filters,
      hiddenFormats: [...hiddenFormats],
    })
  }, [workspaceId, showLabels, showArrows, legendOpen, force, colorBy, filters, hiddenFormats])

  /** 图例条目按「当前着色维度 + 当前可见图里有出现的组」生成（0191 C4：图例随维度联动） */
  const legend = useMemo(() => {
    const keys = new Set<string>()
    for (const node of nodes) {
      if (scope && !scope.has(node.id)) continue
      keys.add(colorGroupKey(node, colorBy))
    }
    if (colorBy === 'type') {
      return ['markdown', 'folder', 'pdf', 'image', 'xlsx', 'pptx', 'mhtml', 'word', 'broken']
        .filter(key => keys.has(key))
    }
    // tag / folder 档：按出现顺序列出，未分类固定在最后
    const ordered = [...keys]
    const at = ordered.indexOf(UNCATEGORIZED_KEY)
    if (at >= 0) {
      ordered.splice(at, 1)
      ordered.push(UNCATEGORIZED_KEY)
    }
    return ordered
  }, [nodes, scope, colorBy])

  const isolated = useMemo(() => findIsolated(nodes, degrees), [nodes, degrees])
  const hubs = useMemo(() => findHubs(nodes, degrees), [nodes, degrees])

  const selected = useMemo(
    () => visible.nodes.find(node => node.id === selectedId) ?? null,
    [visible.nodes, selectedId],
  )

  /** 选中节点的出链 / 入链都从当前图推导：图外的边本来也看不见，不额外打接口 */
  const selectionLinks = useMemo(() => {
    if (!selected) return { out: [] as GraphEdge[], in: [] as GraphEdge[] }
    return {
      out: visible.edges.filter(edge => edge.source === selected.id),
      in: visible.edges.filter(edge => edge.target === selected.id),
    }
  }, [visible.edges, selected])

  /** 选中项被筛掉时清空，否则 Inspector 会显示一个画布上根本不存在的文档 */
  useEffect(() => {
    if (selectedId != null && !visible.nodes.some(node => node.id === selectedId)) setSelectedId(null)
  }, [visible.nodes, selectedId])

  const syncZoomPct = useCallback(() => {
    setZoomPct(Math.round(zoomRef.current * 100))
  }, [])

  const nodeTitleById = useCallback(
    (id: number) => nodes.find(node => node.id === id)?.title ?? '',
    [nodes],
  )

  /**
   * 以画布中心为锚点缩放。
   * echarts 的 graphRoam 是「相对增量」语义：zoom 与当前倍率相乘，且 originX/originY
   * 缺失时会以 (0,0) 为锚点（左上角），表现为缩放时整张图往一个角飞出去。
   * 必须显式带上视口中心坐标。
   */
  const zoomBy = useCallback(
    (factor: number) => {
      const chart = chartRef.current
      if (!chart) return
      const box = containerRef.current
      const originX = (box?.clientWidth ?? 0) / 2
      const originY = (box?.clientHeight ?? 0) / 2
      const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoomRef.current * factor))
      // 已到上下限时不再派发，避免倍率读数与实际视图脱节
      if (next === zoomRef.current) return
      zoomRef.current = next
      chart.dispatchAction({ type: 'graphRoam', zoom: factor, originX, originY })
      syncZoomPct()
    },
    [syncZoomPct],
  )

  useEffect(() => {
    if (!containerRef.current || !graph) return
    const chart = echarts.init(containerRef.current, undefined, { renderer: 'svg' })
    chartRef.current = chart
    // 单击只选中：图谱里点错一下就跳走是首版最被诟病的交互（需求 0182 C6）
    chart.on('click', params => {
      // 点画布空白处取消选中（C2）：选中态会压暗整张图，必须留一条退出的路
      if (params.dataType !== 'node') {
        setSelectedId(null)
        return
      }
      const data = params.data as { value?: number } | null
      const docId = data?.value
      if (typeof docId !== 'number') return
      setSelectedId(docId)
    })
    chart.on('dblclick', params => {
      if (params.dataType !== 'node') return
      const data = params.data as { value?: number; is_folder?: boolean } | null
      const docId = data?.value
      if (typeof docId !== 'number' || docId <= 0) return  // 断链虚拟节点（负 id）不进文档
      if (data?.is_folder) navigate(`/w/${workspaceId}/documents?parent=${docId}`)
      else navigate(`/w/${workspaceId}/documents/${docId}`)
    })
    // 滚轮 / 拖拽缩放由 RoamController 直接改视图，这里同步倍率读数。
    // getOption() 的返回类型是松散的 {}，取 series[0].zoom 需显式收窄。
    chart.on('graphroam', () => {
      const series = (chart.getOption() as { series?: { zoom?: number }[] }).series
      const zoom = series?.[0]?.zoom
      if (typeof zoom === 'number') {
        zoomRef.current = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom))
        syncZoomPct()
      }
    })
    const resize = () => chart.resize()
    window.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('resize', resize)
      chart.dispose()
      chartRef.current = null
    }
  }, [graph, navigate, workspaceId, syncZoomPct])

  useEffect(() => {
    // merge 而非 notMerge（C12）：全量重建会让力导向重新收敛，选中 / 筛选一次就整张图重排跳动。
    // 但 series 必须 replaceMerge：筛选 / 聚焦会让节点数变少，普通 merge 按下标合并数据，
    // 被移除的节点会以旧状态残留 / 与保留节点叠在一起，画布出现「节点丢了」的假象
    //（e2e 只看断链用例间歇失败的本因）。replaceMerge 只替换 series，option 其余组件仍走 merge，
    // 力导向在子图上重新收敛——结构本来就变了，重排是预期行为。
    chartRef.current?.setOption(option, { replaceMerge: ['series'] })
  }, [option])

  /**
   * 标签与箭头的显隐单独下发：把它们塞进主 option 会让每次缩放都 notMerge 重建，
   * 力导向布局随之重排，画布会「跳」一下。两者合成一次下发，互不覆盖。
   */
  const labelsVisible = showLabels && zoomPct >= LABEL_ZOOM_THRESHOLD * 100
  // 箭头比标签更早收起（C7）：缩小后先丢的是细节噪声
  const arrowsVisible = showArrows && zoomPct >= ARROW_ZOOM_THRESHOLD * 100
  useEffect(() => {
    chartRef.current?.setOption({
      series: [{
        label: { show: labelsVisible },
        edgeSymbol: arrowsVisible ? ['none', 'arrow'] : 'none',
        edgeSymbolSize: arrowsVisible ? EDGE_SYMBOL_SIZE : 0,
      }],
    })
  }, [labelsVisible, arrowsVisible, option])

  /** 复位：'restore' 会把 option 重置回初始提交态，同时让力导向重新收敛；
   * 需求 0191 C2：复位同时清空持久化偏好，回到默认视图 */
  const reset = useCallback(() => {
    zoomRef.current = filters.hideIsolated ? HIDE_ISOLATED_ZOOM : DEFAULT_ZOOM
    syncZoomPct()
    chartRef.current?.dispatchAction({ type: 'restore' })
    setShowLabels(DEFAULT_VIEW_PREFS.labels)
    setShowArrows(DEFAULT_VIEW_PREFS.arrows)
    setLegendOpen(DEFAULT_VIEW_PREFS.legendOpen)
    setForce(DEFAULT_VIEW_PREFS.force)
    setColorBy(DEFAULT_VIEW_PREFS.colorBy)
    setFilters({ ...DEFAULT_VIEW_PREFS.filters })
    setHiddenFormats(new Set())
    clearViewPrefs(workspaceId)
  }, [syncZoomPct, workspaceId, filters.hideIsolated])

  /** 定位到某个节点：echarts 没有「把节点移到中心」的公开能力，用它自带的邻接聚焦代替 */
  const focusNode = useCallback((nodeId: number) => {
    setSelectedId(nodeId)
    const dataIndex = (chartRef.current?.getOption() as { series?: { data?: unknown[] }[] } | undefined)
      ?.series?.[0]?.data
    const index = Array.isArray(dataIndex) ? dataIndex.findIndex((item) => (item as { value?: number })?.value === nodeId) : -1
    if (index >= 0) {
      chartRef.current?.dispatchAction({ type: 'focusNodeAdjacency', seriesIndex: 0, dataIndex: index })
    }
  }, [])

  const setFocus = useCallback(
    (docId: number | null, depth = 1) => {
      const next = new URLSearchParams(searchParams)
      if (docId == null) next.delete('focus')
      else next.set('focus', String(docId))
      if (docId != null) next.set('depth', String(depth))
      else next.delete('depth')
      setSearchParams(next, { replace: true })
    },
    [searchParams, setSearchParams],
  )

  const copyShareLink = useCallback(async () => {
    if (!selected) return
    if (typeof window === 'undefined') return
    const link = `${window.location.origin}/w/${workspaceId}/documents/graph?focus=${selected.id}&depth=1`
    if (await copyText(link)) message.success('已复制图谱链接')
  }, [selected, workspaceId, message])

  const toggleFormat = useCallback((key: string) => {
    setHiddenFormats(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const openDocument = useCallback(
    (node: GraphNode) => {
      if (node.broken || node.id <= 0) return
      if (node.is_folder) navigate(`/w/${workspaceId}/documents?parent=${node.id}`)
      else navigate(`/w/${workspaceId}/documents/${node.id}`)
    },
    [navigate, workspaceId],
  )

  const hiddenCount = Math.max(0, (graph?.nodes?.length ?? 0) - visible.nodes.length)

  /** 画布视图控制簇（0189 C5）：标签 / 箭头 / 缩放 / 复位 / 布局参数都在这里，
   * 它们是「怎么摆这张图」的视图级动作，不该与页级动作混在页头（D2 / D4）。 */
  const viewControls = (
    <div className="cn-graph-controls" data-testid="graph-view-controls">
      <Space.Compact size="small" className="cn-graph-controls-group">
        <Tooltip title={showLabels ? '隐藏标签' : '显示标签'}>
          <Button
            size="small"
            icon={<FontSizeOutlined />}
            type={showLabels ? 'default' : 'primary'}
            aria-label={showLabels ? '隐藏标签' : '显示标签'}
            aria-pressed={showLabels}
            data-testid="graph-labels-toggle"
            onClick={() => setShowLabels(v => !v)}
          />
        </Tooltip>
        <Tooltip title={showArrows ? '隐藏箭头' : '显示箭头'}>
          <Button
            size="small"
            icon={<NodeIndexOutlined />}
            type={showArrows ? 'default' : 'primary'}
            aria-label={showArrows ? '隐藏箭头' : '显示箭头'}
            aria-pressed={showArrows}
            data-testid="graph-arrows-toggle"
            onClick={() => setShowArrows(v => !v)}
          />
        </Tooltip>
        <Tooltip title={filters.onlyBroken ? '取消只看断链' : '只看断链'}>
          <Button
            size="small"
            icon={<DisconnectOutlined />}
            type={filters.onlyBroken ? 'primary' : 'default'}
            aria-label="只看断链"
            aria-pressed={filters.onlyBroken}
            data-testid="graph-filter-broken"
            onClick={() => setFilters(prev => ({ ...prev, onlyBroken: !prev.onlyBroken }))}
          />
        </Tooltip>
        <Tooltip title={filters.onlyIsolated ? '取消只看孤立点' : '只看孤立点'}>
          <Button
            size="small"
            icon={<AimOutlined />}
            type={filters.onlyIsolated ? 'primary' : 'default'}
            aria-label="只看孤立点"
            aria-pressed={filters.onlyIsolated}
            data-testid="graph-filter-isolated"
            onClick={() => {
              zoomRef.current = DEFAULT_ZOOM
              syncZoomPct()
              setFilters(prev => ({ ...prev, onlyIsolated: !prev.onlyIsolated, hideIsolated: false }))
            }}
          />
        </Tooltip>
        <Tooltip title={filters.hideIsolated ? '显示孤立点' : '隐藏孤立点'}>
          <Button
            size="small"
            icon={<EyeInvisibleOutlined />}
            type={filters.hideIsolated ? 'primary' : 'default'}
            aria-label="隐藏孤立点"
            aria-pressed={filters.hideIsolated}
            data-testid="graph-filter-hide-isolated"
            onClick={() => {
              const next = !filters.hideIsolated
              zoomRef.current = next ? HIDE_ISOLATED_ZOOM : DEFAULT_ZOOM
              syncZoomPct()
              setFilters(prev => ({ ...prev, hideIsolated: next, onlyIsolated: false }))
            }}
          />
        </Tooltip>
      </Space.Compact>
      <Space.Compact size="small" className="cn-graph-controls-group">
        <Button
          size="small"
          icon={<MinusOutlined />}
          aria-label="缩小"
          disabled={zoomPct <= ZOOM_MIN * 100}
          data-testid="graph-zoom-out"
          onClick={() => zoomBy(ZOOM_STEP_OUT)}
        />
        <span className="cn-graph-controls-readout" data-testid="graph-zoom-pct">{zoomPct}%</span>
        <Button
          size="small"
          icon={<PlusOutlined />}
          aria-label="放大"
          disabled={zoomPct >= ZOOM_MAX * 100}
          data-testid="graph-zoom-in"
          onClick={() => zoomBy(ZOOM_STEP_IN)}
        />
      </Space.Compact>
      <Space.Compact size="small" className="cn-graph-controls-group">
        {/* 本地图谱（0191 C1）：选中节点后一键进入局部图；复用 ?focus=&depth= 深链，不新增模式 */}
        <Tooltip title={selectedId != null ? '以选中为中心看局部图' : '先单击选中一个文档'}>
          <Button
            size="small"
            icon={<ApartmentOutlined />}
            aria-label="本地图谱"
            data-testid="graph-local-focus"
            disabled={selectedId == null}
            onClick={() => selectedId != null && setFocus(selectedId, 1)}
          />
        </Tooltip>
        <Tooltip title="复位视图">
          <Button
            size="small"
            icon={<CompressOutlined />}
            aria-label="复位视图"
            data-testid="graph-reset"
            onClick={reset}
          />
        </Tooltip>
        <Tooltip title="布局参数">
          <Button
            size="small"
            icon={<SlidersOutlined />}
            type={forcePanelOpen ? 'primary' : 'default'}
            aria-label="布局参数"
            aria-pressed={forcePanelOpen}
            data-testid="graph-force-toggle"
            onClick={() => setForcePanelOpen(v => !v)}
          />
        </Tooltip>
        {/* 着色维度（0191 C4）：类型（默认）/ 标签 / 文件夹；切维度不重置力布局 */}
        <Select
          size="small"
          value={colorBy}
          aria-label="着色维度"
          data-testid="graph-color-by"
          options={COLOR_BY_OPTIONS}
          onChange={value => setColorBy(value)}
          style={{ width: 92 }}
        />
      </Space.Compact>
      {forcePanelOpen && (
        <div className="cn-graph-force" data-testid="graph-force-panel">
          <div className="cn-graph-force-row">
            <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>斥力</Text>
            <span style={{ flex: 1 }} data-testid="graph-force-repulsion-wrap">
              <Slider
                min={40}
                max={600}
                step={20}
                value={force.repulsion}
                onChange={(value: number) => setForce(prev => ({ ...prev, repulsion: value }))}
              />
            </span>
          </div>
          <div className="cn-graph-force-row">
            <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>边长</Text>
            <span style={{ flex: 1 }} data-testid="graph-force-edge-length-wrap">
              <Slider
                min={40}
                max={300}
                step={10}
                value={force.edgeLength}
                onChange={(value: number) => setForce(prev => ({ ...prev, edgeLength: value }))}
              />
            </span>
          </div>
          <div className="cn-graph-force-row">
            <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>向心</Text>
            <span style={{ flex: 1 }} data-testid="graph-force-gravity-wrap">
              <Slider
                min={0}
                max={0.5}
                step={0.01}
                value={force.gravity}
                onChange={(value: number) => setForce(prev => ({ ...prev, gravity: value }))}
              />
            </span>
          </div>
          <Button size="small" data-testid="graph-force-reset" onClick={() => setForce(DEFAULT_FORCE)}>
            恢复默认
          </Button>
        </div>
      )}
    </div>
  )

  return (
    <div className="cn-page cn-graph-page" data-testid="document-graph-page">
      {/* 页头只留身份信息（0189 C4）：画布动作全部下沉到画布内控制簇，
          交互提示（单击选中 / 双击进入 / 拖拽平移）收进副标题（C6）。 */}
      <PageHead
        icon={<ApartmentOutlined />}
        title="知识图谱"
        subtitle={
          <>
            工作区内可见文档与 [[双链]] 关系 · 单击选中、双击进入文档、拖拽平移、滚轮缩放 · 虚线为断链
          </>
        }
        actions={
          <>
            <Input
              allowClear
              size="small"
              placeholder="按标题筛选"
              prefix={<FilterOutlined />}
              value={filters.keyword}
              data-testid="graph-filter-keyword"
              onChange={e => setFilters(prev => ({ ...prev, keyword: e.target.value }))}
              style={{ width: 200 }}
            />
            <Select
              allowClear
              size="small"
              mode="multiple"
              placeholder="状态"
              value={filters.statuses}
              data-testid="graph-filter-status"
              onChange={(value: string[]) => setFilters(prev => ({ ...prev, statuses: value }))}
              options={Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))}
              style={{ minWidth: 140 }}
              maxTagCount="responsive"
            />
          </>
        }
        actionsTestId="graph-head-filters"
      />

      {/* 三条提示不再各带 marginBottom（0189 C11）：纵向节奏统一由 .cn-page 的 gap 承担 */}
      {graph?.truncated && (
        <Alert
          type="warning"
          showIcon
          title={`文档超过 500 个，仅展示最近更新的 500 个（共 ${graph.total} 个）${
            graph.edges_out_of_view
              ? `；另有 ${graph.edges_out_of_view} 条关系指向未展示的文档`
              : ''
          }`}
          data-testid="graph-truncated-alert"
        />
      )}
      {focusMissing && (
        <Alert
          type="warning"
          showIcon
          title="作为中心的文档不在当前图谱范围内（可能已删除或超出节点上限），已显示全图"
          action={
            <Button size="small" data-testid="graph-clear-focus" onClick={() => setFocus(null)}>
              回到全图
            </Button>
          }
        />
      )}
      {graphQuery.isError && <Alert type="error" showIcon title="图谱加载失败" />}

      {/* 统计融入图 UI（0189 C6 修订）：读数变成画布右上角的胶囊簇，与图例 / 控制簇同一浮层语言；
          中心文档 Tag 也收进来，筛选条整体取消 */}
      <div className="cn-graph-body">
        <div className="cn-graph-canvas-wrap">
          <div className="cn-graph-stats" data-testid="graph-filter-bar">
            {focusId != null && (
              <Tag closable data-testid="graph-focus-tag" onClose={() => setFocus(null)}>
                中心：{nodeTitleById(focusId) || `#${focusId}`} · {focusDepth} 跳
              </Tag>
            )}
            {/* 读数跟随筛选（0189 C6）：读数回答的是「这次筛选还剩多少」；
                testid 挂在整簇上，节点 / 关系 / 互引 / 隐藏四项都在同一读数内 */}
            <span className="cn-graph-stats-item" data-testid="graph-footer-stats">
              <span className="cn-graph-stats-num">{visible.nodes.length}</span>
              <span className="cn-graph-stats-dim">/ {graph?.nodes?.length ?? 0} 节点</span>
            </span>
            <span className="cn-graph-stats-item" data-testid="graph-footer-edges">
              <span className="cn-graph-stats-num">{displayEdges.length}</span>
              <span className="cn-graph-stats-dim">关系</span>
            </span>
            {mutualCount > 0 && (
              <span className="cn-graph-stats-item" data-testid="graph-footer-mutual">
                <span className="cn-graph-stats-num">{mutualCount}</span>
                <span className="cn-graph-stats-dim">互引</span>
              </span>
            )}
            {hiddenCount > 0 && (
              <span className="cn-graph-stats-item cn-graph-stats-item-hidden" data-testid="graph-footer-hidden">
                <span className="cn-graph-stats-num">{hiddenCount}</span>
                <span className="cn-graph-stats-dim">隐藏</span>
              </span>
            )}
          </div>
          {/* 加载态与空态走 .cn-state（0189 C10 / H30）：无提示的空白画布让人以为图坏了 */}
          {graphQuery.isPending && (
            <div className="cn-state" data-testid="graph-loading-state">正在加载知识图谱…</div>
          )}
          {!graphQuery.isPending && nodes.length === 0 && (
            <div className="cn-state" data-testid="graph-empty-state">
              <p>这个工作区还没有文档，所以还没有可画的 [[双链]] 关系。</p>
              <Button size="small" onClick={() => navigate(`/w/${workspaceId}/documents`)}>
                去新建文档
              </Button>
            </div>
          )}
          <div
            ref={containerRef}
            data-testid="document-graph-canvas"
            className="cn-graph-canvas"
          />
          {/* 图例（0189 C8）：默认展开、可收起；从左上改到左下，避开节点云最密的中心区 */}
          <div className="cn-graph-legend" data-testid="graph-legend">
            <button
              type="button"
              className="cn-graph-legend-toggle"
              data-testid="graph-legend-toggle"
              aria-expanded={legendOpen}
              onClick={() => setLegendOpen(v => !v)}
            >
              图例 {legendOpen ? '▾' : '▸'}
            </button>
            {legendOpen && legend.map(key => {
              const off = hiddenFormats.has(key)
              const meta = colorGroupMeta(key, colorBy, colors)
              return (
                <button
                  key={key}
                  type="button"
                  className={`cn-graph-legend-item${off ? ' cn-graph-legend-item-off' : ''}`}
                  data-testid={`graph-legend-${key}`}
                  aria-pressed={!off}
                  onClick={() => toggleFormat(key)}
                >
                  <span className="cn-graph-legend-dot" style={{ background: meta.color }} />
                  {meta.label}
                </button>
              )
            })}
            {legendOpen && (
              <span className="cn-graph-legend-note" data-testid="graph-legend-edge-direction">
                → 引用 · ⇄ 互引
              </span>
            )}
          </div>
          {viewControls}
        </div>

        <aside className="cn-graph-inspector" data-testid="graph-inspector">
          {/* 详情优先（0189 C9）：布局参数已随视图控件下沉到画布，Inspector 第一屏回到「这是什么文档」 */}
          {selected ? (
            <div className="cn-graph-inspector-detail" data-testid="graph-inspector-detail">
              <div className="cn-graph-inspector-head">
                <strong data-testid="graph-inspector-title">{selected.title || '未命名文档'}</strong>
                {selected.broken && <Tag color="error">断链目标</Tag>}
              </div>
              <div className="cn-graph-inspector-meta">
                <Tag>{formatMeta(selected.content_type, selected.is_folder).label}</Tag>
                {!selected.broken && <Tag>{STATUS_LABELS[selected.status] ?? selected.status}</Tag>}
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                  关联 {degrees.get(selected.id) ?? 0} 条
                </Text>
              </div>
              <div className="cn-graph-inspector-section">
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>出链 {selectionLinks.out.length}</Text>
                {selectionLinks.out.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>（无）</Text>
                ) : (
                  <ul className="cn-graph-inspector-list">
                    {selectionLinks.out.map(edge => (
                      <li key={`out-${edge.source}-${edge.target}`}>
                        <a
                          onClick={() => focusNode(edge.target)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={e => { if (e.key === 'Enter') focusNode(edge.target) }}
                        >
                          {nodeTitleById(edge.target) || edge.raw || `#${edge.target}`}
                        </a>
                        {edge.broken && <Tag color="error">断链</Tag>}
                        {isMutual(edge) && <Tag>⇄ 互引</Tag>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="cn-graph-inspector-section">
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>反链 {selectionLinks.in.length}</Text>
                {selectionLinks.in.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>（无）</Text>
                ) : (
                  <ul className="cn-graph-inspector-list">
                    {selectionLinks.in.map(edge => (
                      <li key={`in-${edge.source}-${edge.target}`}>
                        <a
                          onClick={() => focusNode(edge.source)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={e => { if (e.key === 'Enter') focusNode(edge.source) }}
                        >
                          {nodeTitleById(edge.source) || `#${edge.source}`}
                        </a>
                        {isMutual(edge) && <Tag>⇄ 互引</Tag>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Space wrap size={SPACE.xs}>
                {selected.broken ? (
                  /* 断链虚拟节点（0191 C5）：目标尚未创建，给「去创建」预填标题 */
                  <Button
                    size="small"
                    type="primary"
                    data-testid="graph-inspector-create"
                    onClick={() =>
                      navigate(
                        `/w/${workspaceId}/documents?create=1&title=${encodeURIComponent(selected.title)}`,
                      )
                    }
                  >
                    去创建「{selected.title}」
                  </Button>
                ) : (
                  <>
                    <Button
                      size="small"
                      type="primary"
                      data-testid="graph-inspector-open"
                      disabled={selected.id <= 0}
                      onClick={() => openDocument(selected)}
                    >
                      打开文档
                    </Button>
                    <Button
                      size="small"
                      icon={<AimOutlined />}
                      data-testid="graph-inspector-focus"
                      disabled={selected.id <= 0}
                      onClick={() => setFocus(selected.id, focusDepth)}
                    >
                      设为中心
                    </Button>
                  </>
                )}
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  data-testid="graph-inspector-copy"
                  onClick={() => void copyShareLink()}
                >
                  复制链接
                </Button>
              </Space>
            </div>
          ) : (
            <div className="cn-graph-overview" data-testid="graph-overview">
              <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                选中节点可看详情与关联，也可从下面的清单直接定位。
              </Text>
              {/* 孤立文档：只展示前 20 条，清单本身不再自设滚动条（见 .cn-stat-list 注释） */}
              <div className="cn-graph-inspector-section">
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                  孤立文档 {isolated.length}（无任何双链）
                </Text>
                {isolated.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>（全都有连接）</Text>
                ) : (
                  <ul className="cn-stat-list" data-testid="graph-isolated-list">
                    {isolated.slice(0, HUB_TOP_N * 2).map(node => (
                      <li key={`iso-${node.id}`} className="cn-stat-list-row">
                        <Tooltip title="点击定位">
                          <a
                            className="cn-stat-list-link"
                            onClick={() => focusNode(node.id)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={e => { if (e.key === 'Enter') focusNode(node.id) }}
                          >
                            {nodeLabel(node.title)}
                          </a>
                        </Tooltip>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {/* 枢纽文档：排名 + 度数柱，让「谁最中心、第一名领先多少」一眼可比 */}
              <div className="cn-graph-inspector-section">
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                  枢纽文档 top {Math.min(HUB_TOP_N, hubs.length)}
                </Text>
                {hubs.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>（暂无连接）</Text>
                ) : (
                  <ol className="cn-stat-list cn-stat-hub-list" data-testid="graph-hub-list">
                    {hubs.map((node, index) => {
                      const degree = degrees.get(node.id) ?? 0
                      // 度数柱按首位归一：一眼比出「第一名比别人强多少」
                      const top = hubs[0] ? degrees.get(hubs[0].id) ?? 0 : 0
                      const ratio = top > 0 ? Math.min(1, degree / top) : 0
                      return (
                        <li key={`hub-${node.id}`} className="cn-stat-list-row">
                          <span className="cn-stat-list-rank" aria-hidden>{index + 1}</span>
                          <a
                            className="cn-stat-list-link"
                            onClick={() => focusNode(node.id)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={e => { if (e.key === 'Enter') focusNode(node.id) }}
                          >
                            {nodeLabel(node.title)}
                          </a>
                          {/* 度数柱：纯装饰，真实数值仍由右侧数字给出 */}
                          <span
                            className="cn-stat-list-bar"
                            aria-hidden
                            style={{ '--cn-stat-ratio': ratio } as React.CSSProperties}
                          />
                          <span className="cn-stat-list-count">{degree}</span>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
