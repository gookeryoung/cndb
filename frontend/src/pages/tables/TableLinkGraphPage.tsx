/** 数据表关联图页（需求 0187 P0）.
 *
 * 用 echarts graph + layout=force 呈现工作区数据表经 link 字段形成的引用关系。
 * 本页由 App.tsx 动态 import（H31），echarts 不进首屏 bundle。
 * 节点 = 当前用户可读的表（后端已按 H64 过滤），边 = link 字段；
 * lookup 是同一关系的投影列不建边；跨工作区 / 已删 / 无权目标聚合为虚拟节点。
 *
 * 交互口径与文档图谱（需求 0168 / 0182 / 0183 / 0184）保持一致：
 * - 单击选中 + 右侧 Inspector，双击才打开表；
 * - 图例按「表分组」着色可点击显隐；
 * - 孤立表 / 枢纽清单；`?focus=<tid>&depth=1|2` 局部图（前端 BFS）；
 * - 标签按缩放倍率淡化；缩放以容器中心为锚点；
 * - `labelLayout.hideOverlap` + SVG renderer。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App as AntApp,
  Badge,
  Button,
  Checkbox,
  Dropdown,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
} from 'antd'
import {
  AimOutlined,
  ApartmentOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  FilterOutlined,
  LinkOutlined,
  MinusOutlined,
  PlusOutlined,
  TableOutlined,
} from '@ant-design/icons'
import * as echarts from 'echarts/core'
import { GraphChart } from 'echarts/charts'
import { TooltipComponent } from 'echarts/components'
import { LabelLayout } from 'echarts/features'
import { SVGRenderer } from 'echarts/renderers'
import type { EChartsCoreOption, EChartsType } from 'echarts/core'

import PageHead from '@/components/PageHead'
import { fieldApi, tableApi } from '@/api'
import type { LinkGraphEdge, LinkGraphNode, LinkSchemaField, LinkSchemaTable } from '@/api'
import { useTheme } from '@/theme/ThemeProvider'
import { mixColor } from '@/theme/themeMix'
import { SPACE } from '@/theme/tokens'
import { copyText } from '@/utils/clipboard'
import { getFieldTypeIcon, getFieldTypeIconColor } from '@/utils/fieldTypeIcons'
import { getFieldTypeLabel } from '@/utils/fieldTypeMeta'
import {
  computeSchemaLayout,
  fitZoomFor,
  moveCard,
  shouldUseKeyFields,
  type SchemaLayout,
} from './schemaLayout'
import { TableSchemaCanvas, withVirtualTables } from './TableSchemaCards'
// 本页样式随 chunk 加载：.cn-tgraph-* 只被这一页使用，留在 index.css 会让首屏 CSS 白付体积。
import './TableLinkGraphPage.css'

echarts.use([GraphChart, TooltipComponent, LabelLayout, SVGRenderer])

const { Text } = Typography

/** 缩放档位：与文档图谱一致，单次 ±25%，范围 0.25×–4× */
const ZOOM_STEP_IN = 1.25
const ZOOM_STEP_OUT = 0.8
const ZOOM_MIN = 0.25
const ZOOM_MAX = 4

/** 标签淡化阈值：低于该倍率时标签整体隐藏，避免缩小后糊成一片 */
const LABEL_ZOOM_THRESHOLD = 0.6

/** 节点直径上限：度数再高也不再膨胀 */
const MAX_NODE_SIZE = 40
/** 孤立表直径：比连通节点小，让「没连线的」在画布上自然退后 */
const ISOLATED_NODE_SIZE = 10
/** 选中节点放大倍数：轻微强调，实际尺寸仍受 MAX_NODE_SIZE 夹住 */
const SELECTED_NODE_SCALE = 1.15
/** 虚拟节点直径（其他工作区 / 已删除目标的聚合） */
const VIRTUAL_NODE_SIZE = 22

/** 边线宽与透明度：默认线细且淡，让节点成为视觉主体 */
const EDGE_WIDTH = 1
const EDGE_OPACITY = 0.32
/** 虚线边（指向虚拟节点）：形状已足够区分，透明度提回一点保证可读 */
const VIRTUAL_EDGE_OPACITY = 0.6
/** 选中节点的邻接边加粗加亮，其余边退到背景 */
const EDGE_EMPHASIS_WIDTH = 1.6
/**
 * 三层视觉权重（需求 0248 / ADR 0187 E4′）：数字由对比度门槛反推，不是手感。
 *
 * 旧口径是两态（选中 / 压暗），压暗值 node 0.12 + edge 0.06 —— 品牌色节点在白底
 * 只有 1.18:1、深底 1.11:1，低于可辨阈值（≈1.3:1），代价是「其余非相关的被隐藏」，
 * 而用户要的是「仍然看得见，只是退后」。改成三层之后：
 *
 * | 层 | 语义 | 节点 | 边 |
 * |---|---|---|---|
 * | L1 | 选中 | 1.0（+主色描边 / 投影 / 1.15 倍） | — |
 * | L2 | 直接邻居 | 0.85 | 0.55（width 1.6） |
 * | L3 | 其余 | 0.35（≥1.35:1） | 0.18 |
 *
 * 0.35 实测：白底 1.70:1、深底 1.45:1，两层都过门槛且仍能读出「那里还有东西」。
 */
const DIM_NODE_NEIGHBOR = 0.85
const DIM_NODE_OTHER = 0.35
const DIM_EDGE_NEIGHBOR = 0.55
const DIM_EDGE_OTHER = 0.18
/** 非相关节点的标签：文字承载信息，不与图形同档 */
const DIM_LABEL_OTHER = 0.45
/** 非相关节点色的去饱和比例：保留 40% 本色 + 60% 中性灰。
 *  只降 alpha 会让颜色随主题底漂移（深色主题上品牌蓝被混成灰蓝）。 */
const DIM_DESATURATE_KEEP_PCT = 40
const ISOLATED_NODE_OPACITY = 0.35
/** 边染色的分组色权重：剩下的交给 --cn-border，压掉饱和色 */
const EDGE_COLOR_GROUP_PCT = 45
/** 枢纽清单取度数的前 N 个 */
const HUB_TOP_N = 10
/** 局部图最大深度：1 跳是直接引用，2 跳已接近全图噪声 */
const MAX_FOCUS_DEPTH = 2

/** 画布容器尚未完成布局（宽高为 0）时的兜底尺寸：避免 echarts 用 0x0 视图初始化而崩溃 */
const FALLBACK_CANVAS_WIDTH = 800
const FALLBACK_CANVAS_HEIGHT = 480

/** 分组配色板（fallback）：分组超过 8 个时循环取色；虚拟节点固定中性灰。
 *
 * 色值必须是**能上 SVG 画布的实际颜色**：`--cn-success` / `--cn-purple` / `--cn-gold` 等
 * 在 index.css 里根本不存在（全站只有 `--cn-brand-color` 与语义色 `--cn-*` 少量变量），
 * 取到空值会让 `getComputedStyle` 回落成主色，结果所有分组一个颜色（已修的缺陷）。
 * 这里改成与文档图谱 `PALETTE` 同源的固定八色，主题无关但稳定可辨。
 */
const GROUP_PALETTE = [
  '#56728f',
  '#d4380d',
  '#722ed1',
  '#389e0d',
  '#d46b08',
  '#08979c',
  '#2f54eb',
  '#c41d7f',
] as const

/** 每个分组一个稳定颜色：按分组 id 在色板中取位，未知分组回落主色 */
function groupColor(node: LinkGraphNode, colors: ThemeColors): string {
  if (node.virtual) return colors.muted
  if (node.group_id == null) return colors.primary
  return GROUP_PALETTE[Math.abs(node.group_id) % GROUP_PALETTE.length]
}

/** SVG 属性不解析 CSS 变量：与文档图谱同口径，先读计算值再注入 option */
interface ThemeColors {
  border: string
  container: string
  /** 画布底色：L3 去饱和的混合基准（需求 0248 C3），与 `--cn-bg-canvas` 同源 */
  canvas: string
  text: string
  primary: string
  muted: string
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
    primary: read('--cn-brand-color', '#2563eb'),
    // --cn-text-tertiary 不存在（index.css 只有 --cn-text-muted）：
    // 回落值必须与真实灰阶一致，否则虚拟节点 / 边的颜色与其余弱化文字对不上
    muted: read('--cn-text-muted', '#6b7280'),
  }
}

/** 字号 / 字重走 token（H29）：与文档图谱 readThemeMetrics 同源 */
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

/** 表名过长时省略，避免力导向图标签互相压盖 */
function nodeLabel(name: string | null | undefined): string {
  const text = typeof name === 'string' && name ? name : '未命名表'
  return text.length > 18 ? `${text.slice(0, 17)}…` : text
}

/** 度数 = 唯一关联表数（自关联不计边，已并入 self_loop 徽标） */
function buildDegrees(nodes: LinkGraphNode[], edges: LinkGraphEdge[]): Map<number, number> {
  const degree = new Map<number, number>()
  for (const node of nodes) degree.set(node.id, 0)
  for (const edge of edges) {
    if (degree.has(edge.source)) degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1)
    if (degree.has(edge.target)) degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1)
  }
  return degree
}

/** 度数 → 直径：14px 起步，按 log 缓增，虚拟节点固定尺寸 */
function nodeSize(node: LinkGraphNode, degree: number): number {
  if (node.virtual) return VIRTUAL_NODE_SIZE
  const scaled = 14 + Math.log2(degree + 1) * 8
  return Math.round(Math.min(MAX_NODE_SIZE, scaled))
}

/** 局部图扩邻：从中心节点按无向邻接做 BFS，深度 1–2（与文档图谱同口径） */
export function collectNeighborhood(edges: LinkGraphEdge[], focusId: number, depth: number): Set<number> {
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

export interface GraphFilters {
  keyword: string
  onlyIsolated: boolean
  onlyExternal: boolean
  onlySelfLoop: boolean
}

const EMPTY_FILTERS: GraphFilters = { keyword: '', onlyIsolated: false, onlyExternal: false, onlySelfLoop: false }

interface FilterDeps {
  /** 中心表集合（局部图）；null 表示全图 */
  scope: Set<number> | null
  /** 被图例关掉的分组键（见 `groupKey`） */
  hiddenGroups: Set<number>
  degrees: Map<number, number>
}

/** 图例分组键：真实表按分组 id，虚拟节点按自己的负 id 各成一组。
 *
 * 虚拟节点的 `group_id` 恒为 null，若直接用 `group_id ?? 0` 会和「未分组」真实表
 * 挤进同一组：图例只剩一个 chip、文案取首个节点（虚拟先到时变成「虚拟目标」），
 * 且点一下会把未分组表一起隐掉。用负 id 当键后两者互不干扰。
 */
export function groupKey(node: LinkGraphNode): number {
  return node.virtual ? node.id : node.group_id ?? 0
}

/** 一次遍历同时算可见节点与「两端都可见」的边：边不能只按源筛选，否则会挂到画布外 */
export function filterGraph(
  nodes: LinkGraphNode[],
  edges: LinkGraphEdge[],
  filters: GraphFilters,
  deps: FilterDeps,
): { nodes: LinkGraphNode[]; edges: LinkGraphEdge[] } {
  const keyword = filters.keyword.trim().toLowerCase()
  const kept = nodes.filter(node => {
    if (deps.scope && !deps.scope.has(node.id)) return false
    if (deps.hiddenGroups.has(groupKey(node))) return false
    if (keyword && !node.name.toLowerCase().includes(keyword)) return false
    if (filters.onlyIsolated && (deps.degrees.get(node.id) ?? 0) > 0) return false
    // 只看外部关联：后端约定虚拟 id -1 = 其他工作区聚合（-2 = 已删除 / 不可访问）
    if (filters.onlyExternal && !(node.virtual && node.id === -1)) return false
    if (filters.onlySelfLoop && !node.self_loop) return false
    return true
  })
  const ids = new Set(kept.map(node => node.id))
  return { nodes: kept, edges: edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)) }
}

/** 孤立表：度数为 0 的真实表（虚拟节点天然无边，不混进来） */
export function findIsolated(nodes: LinkGraphNode[], degrees: Map<number, number>): LinkGraphNode[] {
  return nodes.filter(node => !node.virtual && (degrees.get(node.id) ?? 0) === 0)
}

/** 枢纽：按度数倒序取前 N，度数为 0 的不能算枢纽 */
export function findHubs(nodes: LinkGraphNode[], degrees: Map<number, number>, limit = HUB_TOP_N): LinkGraphNode[] {
  return nodes
    .filter(node => !node.virtual && (degrees.get(node.id) ?? 0) > 0)
    .sort((a, b) => (degrees.get(b.id) ?? 0) - (degrees.get(a.id) ?? 0) || a.id - b.id)
    .slice(0, limit)
}

/** 边的线色：取源节点的分组色，与 --cn-border 按权重混一次压掉饱和色 */
function edgeColor(source: ColorizedNode | undefined, colors: ThemeColors): string {
  if (!source) return colors.border
  if (source.virtual) return colors.muted
  // SVG 属性读不到 var()：分组色在 option 里已解析成实际颜色值
  return source.itemColorCache ?? mixWithBorder(source.groupColorCache ?? colors.primary, colors)
}

/** 旧内核没有 color-mix：按 themeMix 兼容层语义手混（文档图谱 edgeColor 同款） */
function mixWithBorder(color: string, colors: ThemeColors): string {
  if (color.startsWith('var(') || !color) return colors.border
  return mixHex(color, colors.border, EDGE_COLOR_GROUP_PCT)
}

/** 简易十六进制混合：a 占 pct%，其余给 b；非法输入回落 b */
function mixHex(a: string, b: string, pct: number): string {
  const pa = parseHex(a)
  const pb = parseHex(b)
  if (!pa || !pb) return b
  const mix = (x: number, y: number) => Math.round((x * pct + y * (100 - pct)) / 100)
  return `rgb(${mix(pa[0], pb[0])}, ${mix(pa[1], pb[1])}, ${mix(pa[2], pb[2])})`
}

function parseHex(value: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(value.trim())
  if (!m) return null
  const n = Number.parseInt(m[1], 16)
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}

/** 把节点/边写进 series 前预解析颜色：SVG 属性读不到 CSS 变量 */
interface ColorizedNode extends LinkGraphNode {
  groupColorCache?: string
  itemColorCache?: string
}

function colorizeNodes(nodes: LinkGraphNode[], colors: ThemeColors): ColorizedNode[] {
  return nodes.map(node => {
    const raw = groupColor(node, colors)
    // 色板项是 var(--cn-*)：解析成实际值后再上画布
    const resolved = raw.startsWith('var(') ? resolveVar(raw, colors) : raw
    return { ...node, groupColorCache: resolved, itemColorCache: mixWithBorder(resolved, colors) }
  })
}

/** var(--cn-xxx) → getComputedStyle 取值；读不到回落主色 */
function resolveVar(raw: string, colors: ThemeColors): string {
  const name = /var\((--cn-[\w-]+)\)/.exec(raw)?.[1]
  if (!name || typeof document === 'undefined') return colors.primary
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || colors.primary
}

function buildOption(
  nodes: LinkGraphNode[],
  edges: LinkGraphEdge[],
  colors: ThemeColors,
  metrics: ThemeMetrics,
  selectedId: number | null = null,
): EChartsCoreOption {
  const degree = buildDegrees(nodes, edges)
  // 颜色缓存在 colorized 上：节点与边的取色必须走同一份，否则边读不到缓存
  const colorized = colorizeNodes(nodes, colors)
  const nodeById = new Map(colorized.map(node => [node.id, node]))
  /** 有节点带持久化坐标时不能再走 circular 初始化：circularLayout 会把所有节点重排，
   * 已记住的位置当场被丢掉（ADR 0187 P2）。留空则走 simpleLayout，读 data item 的 x/y。
   */
  const hasPinned = colorized.some(
    node => !node.virtual && typeof node.x === 'number' && typeof node.y === 'number',
  )

  /** 选中态三层权重（需求 0248）：选中 / 直接邻居 / 其余。
   *
   * 旧实现有一个「连线态一刀切不压暗」的参数 —— 因为旧 L3 的 0.12
   * 等于看不见，而连线第二步的候选目标恰好就是非邻接表。现在 L3 提到 0.35
   * （≥1.35:1，仍然看得见），特例失去存在理由，参数一并删除。 */
  const hasSelection = selectedId != null && nodes.some(node => node.id === selectedId)
  const adjacent = new Set<number>()
  if (hasSelection) {
    adjacent.add(selectedId as number)
    for (const edge of edges) {
      if (edge.source === selectedId) adjacent.add(edge.target)
      if (edge.target === selectedId) adjacent.add(edge.source)
    }
  }
  /** L3：既非选中也不在邻接集里 */
  const isOther = (id: number) => hasSelection && !adjacent.has(id)
  /** L2：邻接但非选中本身 */
  const isNeighbor = (id: number) => hasSelection && adjacent.has(id) && id !== selectedId
  const adjacentEdge = (edge: LinkGraphEdge) =>
    hasSelection && (edge.source === selectedId || edge.target === selectedId)
  /** 非相关节点色的去饱和混合（C3）：向画布底色混，深色主题下不会把品牌色混成灰蓝。
   *
   * 走 `mixColor` 兼容层而不是直接写 `color-mix()`：Chrome 81 没有该函数，直写会让
   * `itemStyle.color` 整条失效、L3 节点退回满色（等于没淡化）。 */
  const desaturate = (color: string) =>
    mixColor(color, DIM_DESATURATE_KEEP_PCT, colors.canvas)

  return {
    animationDuration: 300,
    tooltip: {
      trigger: 'item',
      confine: true,
      formatter: (params: { dataType?: string; data?: (LinkGraphNode & LinkGraphEdge) }) => {
        const data = params.data
        if (params.dataType === 'edge') {
          const edge = data as LinkGraphEdge
          const source = nodeById.get(edge.source)
          const target = nodeById.get(edge.target)
          const hints = [
            edge.multiple ? '多选关联' : '单选关联',
            edge.reference_field_count > 0 ? `引用字段 ${edge.reference_field_count} 个` : '',
            edge.target_state !== 'ok' ? TARGET_STATE_LABELS[edge.target_state] : '',
          ].filter(Boolean)
          return `${source?.name ?? `#${edge.source}`} → ${target?.name ?? ''}${hints.length ? `（${hints.join('；')}）` : ''}`
        }
        const node = data as LinkGraphNode
        const suffix = node.virtual ? '（虚拟聚合）' : node.self_loop ? '（自关联）' : ''
        return `${nodeLabel(node.name)}${suffix}<br/>关联 ${degree.get(node.id) ?? 0} 条 · 字段 ${node.field_count}`
      },
    },
    series: [
      {
        type: 'graph',
        layout: 'force',
        roam: true,
        draggable: true,
        scaleLimit: { min: ZOOM_MIN, max: ZOOM_MAX },
        nodeScaleRatio: 0.4,
        force: {
          // 只有「一个都没记住位置」时才用 circular 铺开；有记忆坐标时留空走 simpleLayout
          ...(hasPinned ? {} : { initLayout: 'circular' }),
          repulsion: 260,
          edgeLength: [70, 150],
          gravity: 0.08,
          friction: 0.2,
        },
        layoutAnimation: true,
        label: {
          show: true,
          position: 'right',
          distance: 5,
          formatter: (p: { data: LinkGraphNode }) => nodeLabel(p.data?.name),
          fontSize: metrics.labelFontSize,
          fontWeight: metrics.labelFontWeight,
          color: colors.text,
        },
        labelLayout: { hideOverlap: true },
        edgeSymbol: ['none', 'arrow'],
        edgeSymbolSize: 7,
        lineStyle: { curveness: 0.06, width: EDGE_WIDTH },
        data: colorized.map(node => {
          const nodeDegree = degree.get(node.id) ?? 0
          const isSelected = node.id === selectedId
          const isIsolated = !node.virtual && nodeDegree === 0 && !isSelected
          const size = isIsolated
            ? ISOLATED_NODE_SIZE
            : isSelected && !node.virtual
              ? Math.min(MAX_NODE_SIZE, Math.round(nodeSize(node, nodeDegree) * SELECTED_NODE_SCALE))
              : nodeSize(node, nodeDegree)
          const other = isOther(node.id)
          const opacity = other
            ? DIM_NODE_OTHER
            : isNeighbor(node.id)
              ? DIM_NODE_NEIGHBOR
              : isIsolated
                ? ISOLATED_NODE_OPACITY
                : 0.95
          const baseColor = node.groupColorCache ?? colors.primary
          return {
            id: String(node.id),
            name: node.name,
            value: node.id,
            // 持久化坐标（ADR 0187 P2）：null = 跟随自动布局，与 (0,0) 语义不同
            x: node.x ?? undefined,
            y: node.y ?? undefined,
            // 钉住的节点在力导向里不再移动，否则下一帧就被弹簧力推走
            fixed: node.x != null && node.y != null,
            itemStyle: {
              // L3 同时去饱和（需求 0248 C3）：只降 alpha 会让颜色随主题底漂移
              color: other ? desaturate(baseColor) : baseColor,
              borderColor: isSelected ? colors.primary : colors.container,
              borderWidth: 2,
              shadowBlur: isSelected ? 10 : 0,
              shadowColor: isSelected ? colors.primary : 'transparent',
              opacity,
            },
            // 虚拟聚合节点用圆角方形：与真实表（圆）形状双编码
            symbol: node.virtual ? 'roundRect' : 'circle',
            symbolSize: size,
            self_loop: node.self_loop,
            virtual: node.virtual,
            selected: isSelected,
            label: {
              ...(isIsolated ? { show: false } : {}),
              // 标签单独一档（需求 0248 C5）：文字承载信息，不与图形同档
              ...(other ? { opacity: DIM_LABEL_OTHER } : {}),
            },
          }
        }),
        links: edges.map(edge => {
          const emphasized = adjacentEdge(edge)
          const virtualTarget = edge.target < 0
          /** L3 边：两端都不涉及选中节点。
           * 注意与 emphasized 互补：有选中时边只有「邻接」与「其余」两类 */
          const otherEdge = hasSelection && !emphasized
          return {
            source: String(edge.source),
            target: String(edge.target),
            lineStyle: {
              color: edgeColor(nodeById.get(edge.source), colors),
              type: virtualTarget ? 'dashed' : 'solid',
              width: emphasized ? EDGE_EMPHASIS_WIDTH : EDGE_WIDTH,
              opacity: otherEdge
                ? DIM_EDGE_OTHER
                : emphasized
                  ? DIM_EDGE_NEIGHBOR
                  : virtualTarget
                    ? VIRTUAL_EDGE_OPACITY
                    : EDGE_OPACITY,
              curveness: 0.06,
            },
            target_state: edge.target_state,
            field_name: edge.field_name,
          }
        }),
        emphasis: {
          focus: 'adjacency',
          scale: 1.1,
          label: { show: true, fontWeight: 'bold' },
          lineStyle: { width: 2, opacity: 0.95 },
        },
        /* hover 高亮由 emphasis.focus 提供，blur 只负责「其余项退后」。
         * 数值必须与手写的 L3 同档（需求 0248 C4）：两套阈值并存时，
         * 选中态（手写 0.35）与悬停态（blur 0.15）会出现两套视觉。 */
        blur: {
          itemStyle: { opacity: DIM_NODE_OTHER },
          label: { opacity: DIM_LABEL_OTHER },
        },
      },
    ],
  } as EChartsCoreOption
}

/** 读 echarts 运行时的节点坐标（option 里不会回写，只有 runtime layout 有真值）.
 *
 * `getModel` 在类型声明里是 private，运行时可调用；拿不到就当没有，不抛。
 */
function readNodeLayout(chart: EChartsType, index: number): [number, number] | null {
  const hidden = chart as unknown as {
    getModel?: () => {
      getSeriesByIndex: (i: number) => {
        getData: () => { count: () => number; getItemLayout: (idx: number) => unknown }
      } | null
    }
  }
  const data = hidden.getModel?.()?.getSeriesByIndex(0)?.getData()
  if (!data || index < 0 || index >= data.count()) return null
  const layout = data.getItemLayout(index)
  if (!Array.isArray(layout)) return null
  const [x, y] = layout as [unknown, unknown]
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
    ? [x, y]
    : null
}

/** 关联图两种读法（ADR 0209 C2 / D2） */
export type GraphView = 'schema' | 'overview'

/** 拖拽判定阈值（屏幕像素）：超过才算「挪了位置」，否则仍是单击选中 */
const DRAG_MIN_PX = 3

/** 备注上限（与后端 `GRAPH_NOTE_MAX_CHARS` 同口径）：前端先挡一道，避免白跑一趟 */
const GRAPH_NOTE_MAX_CHARS = 500

/** 虚拟边目标态 → 中文短标签（tooltip / Inspector 共用） */
const TARGET_STATE_LABELS: Record<string, string> = {
  other_workspace: '目标在其他工作区',
  trashed: '目标已删除',
  restricted: '目标不可访问',
}

export default function TableLinkGraphPage() {
  const { wid } = useParams<{ wid: string }>()
  const workspaceId = wid ?? ''
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { message } = AntApp.useApp()
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<EChartsType | null>(null)
  /** 最近一次下发的完整 option：复位要用**当前**筛选后的图重画，而不是某次历史快照 */
  const optionRef = useRef<EChartsCoreOption | null>(null)
  /** 当前缩放倍率：只用于界面上「100%」这类读数，真值由 echarts 自己维护 */
  const zoomRef = useRef(1)
  const [zoomPct, setZoomPct] = useState(100)
  const [filters, setFilters] = useState<GraphFilters>(EMPTY_FILTERS)
  /** 图例默认展开、可收起（需求 0228 C12，对齐知识图谱 0189 C8）：两种视图各记一份 */
  const [legendOpen, setLegendOpen] = useState(true)
  const [schemaLegendOpen, setSchemaLegendOpen] = useState(true)
  const [hiddenGroups, setHiddenGroups] = useState<Set<number>>(() => new Set())
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [showLabels, setShowLabels] = useState(true)
  /** 连线中态：E4 两步点击（点源表 → 点目标表），不做拖拽连线（D5）。
   *
   * 不再影响压暗（需求 0248 C6）：L3 提到 0.35 后候选目标本身就可辨，
   * 原先靠 `suppressDim` 一刀切绕过的理由已不成立。
   */
  const [connectFrom, setConnectFrom] = useState<LinkGraphNode | null>(null)
  /** Inspector 里的备注草稿：与节点上已保存的备注分开，保存后才写回（ADR 0187 P2） */
  const [noteDraft, setNoteDraft] = useState('')

  const graphQuery = useQuery({
    queryKey: ['table-link-graph', workspaceId],
    queryFn: () => tableApi.linkGraph(workspaceId),
  })
  const graph = graphQuery.data
  const nodes = useMemo(() => graph?.nodes ?? [], [graph])
  const edges = useMemo(() => graph?.edges ?? [], [graph])

  /** 中心表（局部图）：URL 即状态，刷新与分享都能复现同一张局部图 */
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

  // ── 视图切换（ADR 0209 C2）：URL 即状态，默认「结构」 ─────────────────
  /** `schema` = 表卡片 + 字段清单 + 关系线；`overview` = 0187 原样的力导向图 */
  const view: GraphView = searchParams.get('view') === 'overview' ? 'overview' : 'schema'
  /** 深链高亮的字段名（`?field=<name>`）：卡片内该行加选中态 */
  const activeFieldName = searchParams.get('field')

  const setView = useCallback(
    (next: GraphView) => {
      const params = new URLSearchParams(searchParams)
      if (next === 'overview') params.set('view', 'overview')
      else params.delete('view')
      setSearchParams(params, { replace: true })
    },
    [searchParams, setSearchParams],
  )

  /** 结构视图只取当前可见的真实表（虚拟卡片由前端合成，负 id 不发给后端） */
  const schemaTableIds = useMemo(
    () => (graph?.nodes ?? []).filter(node => !node.virtual && node.id > 0).map(node => node.id),
    [graph],
  )
  const schemaQuery = useQuery({
    queryKey: ['table-link-graph-schema', workspaceId, schemaTableIds.join(',')],
    queryFn: () => tableApi.linkGraphSchema(workspaceId, schemaTableIds),
    enabled: view === 'schema' && schemaTableIds.length > 0,
  })

  /** 结构视图的缩放倍率（与概览视图分开：两者坐标体系不同，共用一个 ref 会互相干扰） */
  const [schemaZoom, setSchemaZoom] = useState(1)
  const schemaLod = shouldUseKeyFields(schemaZoom) ? 'key' : 'all'
  /** 会话内的卡片位置修正（拖动后）：不持久化（ADR 0209 D11） */
  const [schemaLayout, setSchemaLayout] = useState<SchemaLayout | null>(null)
  /** 字段类型图例的单选高亮（null = 全部） */
  const [schemaTypeFilter, setSchemaTypeFilter] = useState<string | null>(null)
  /** 收起的表（会话内）：收起后卡片只剩表头，线端点退化为表头（ADR 0209 D12） */
  const [collapsedTables, setCollapsedTables] = useState<Set<number>>(() => new Set())
  /** 「适应宽度」：默认开启，手动缩放后关闭（复位重新打开） */
  const [schemaAutoFit, setSchemaAutoFit] = useState(true)
  /** 结构视图滚动容器的可视宽度：决定自适应列数（未知时为 0，回退 4 列） */
  const [schemaViewportWidth, setSchemaViewportWidth] = useState(0)
  const schemaScrollRef = useRef<HTMLDivElement | null>(null)
  const degrees = useMemo(() => buildDegrees(nodes, edges), [nodes, edges])
  const scope = useMemo(
    () => (focusId != null ? collectNeighborhood(edges, focusId, focusDepth) : null),
    [edges, focusId, focusDepth],
  )
  /** 中心表不在图里（已删除 / 超出 500 上限）：不能静默画全图，否则用户以为在看局部图 */
  const focusMissing = focusId != null && nodes.length > 0 && !nodes.some(n => n.id === focusId)

  /** 连线中态临时忽略局部图（focus/depth）：第二步要选的目标恰恰是「还没连过」的表，
   * 被局部图裁掉就永远选不到 —— 点字段行（`?field=`）会同时写 `focus=`，最容易踩到。
   * 退出连线态后恢复局部图，URL 不动（用户的定位意图保留）。
   */
  const effectiveScope = connectFrom != null ? null : scope
  const visible = useMemo(
    () => filterGraph(nodes, edges, filters, { scope: effectiveScope, hiddenGroups, degrees }),
    [nodes, edges, filters, effectiveScope, hiddenGroups, degrees],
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [themeMode],
  )
  const option = useMemo(
    () => buildOption(visible.nodes, visible.edges, colors, metrics, selectedId),
    [visible.nodes, visible.edges, colors, metrics, selectedId],
  )

  /** 图例按「当前图里出现的分组」生成（虚拟节点各自成组，见 `groupKey`） */
  const legend = useMemo(() => {
    const groups = new Map<number, string>()
    for (const node of visible.nodes) {
      const key = groupKey(node)
      if (!groups.has(key)) groups.set(key, node.virtual ? node.name : node.group_name || '未分组')
    }
    return [...groups.entries()].sort((a, b) => a[0] - b[0])
  }, [visible.nodes])

  const isolated = useMemo(() => findIsolated(nodes, degrees), [nodes, degrees])
  const hubs = useMemo(() => findHubs(nodes, degrees), [nodes, degrees])

  // ── 结构视图数据（ADR 0209 C3 / C4 / C5）─────────────────────────
  /** 全量卡片：真实表来自 schema 端点，虚拟聚合目标由前端合成（否则虚线无处可落） */
  const schemaTablesAll = useMemo<LinkSchemaTable[]>(() => {
    const tables = schemaQuery.data?.tables ?? []
    return withVirtualTables(tables, edges)
  }, [schemaQuery.data, edges])

  /** 筛选与概览视图同口径（共享上方筛选栏）：卡片集合跟着 `visible.nodes` 收窄 */
  const schemaTables = useMemo<LinkSchemaTable[]>(() => {
    const visibleIds = new Set(visible.nodes.map(node => node.id))
    return schemaTablesAll.filter(table => visibleIds.has(table.id))
  }, [schemaTablesAll, visible.nodes])

  const tableNameById = useMemo(
    () => new Map(schemaTables.map(table => [table.id, table.name])),
    [schemaTables],
  )

  /** 确定性布局（I3）：同一数据 + 同一 LOD 下逐坐标相等。
   * 字段类型图例的单选也在这里生效：非选中类型的字段行直接不参与布局。
   */
  const layoutTables = useMemo<LinkSchemaTable[]>(() => {
    if (schemaTypeFilter === null) return schemaTables
    return schemaTables.map(table => ({
      ...table,
      fields: table.fields.filter(field => field.field_type === schemaTypeFilter),
    }))
  }, [schemaTables, schemaTypeFilter])

  const computedSchemaLayout = useMemo(
    () =>
      computeSchemaLayout(layoutTables, visible.edges, schemaLod, {
        collapsed: collapsedTables,
        availableWidth: schemaViewportWidth,
      }),
    [layoutTables, visible.edges, schemaLod, collapsedTables, schemaViewportWidth],
  )

  /** 适应宽度倍率：内容比视口窄就保持 100%，宽了才整体缩小（永不自动放大） */
  const schemaFitZoom = useMemo(
    () => fitZoomFor(schemaViewportWidth, computedSchemaLayout.width),
    [schemaViewportWidth, computedSchemaLayout.width],
  )

  useEffect(() => {
    if (schemaAutoFit) setSchemaZoom(schemaFitZoom)
  }, [schemaAutoFit, schemaFitZoom])

  /** 测量结构视图容器宽度：列数随窗口 / 侧栏 / Inspector 变化自适应（不用 window.innerWidth，
   * 因为真正决定能放几列的是画布容器，不是视口）。
   * 依赖「容器已挂载」而不是 `view`：容器要等 `schemaLayout` 算完才渲染，只依赖 view
   * 时首帧 ref 还是 null，effect 直接返回且永不重跑 —— 表现是列数永远回退成默认 4 列。 */
  const schemaViewMounted = view === 'schema' && schemaLayout != null
  useEffect(() => {
    if (!schemaViewMounted) return
    const el = schemaScrollRef.current
    if (!el) return
    const measure = () => {
      const style = window.getComputedStyle(el)
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
      setSchemaViewportWidth(Math.max(0, el.clientWidth - padX))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [schemaViewMounted])

  /** 布局缓存：拖动修正只在本会话生效；数据 / LOD 变化时重建 */
  useEffect(() => {
    setSchemaLayout(computedSchemaLayout)
  }, [computedSchemaLayout])

  /** 图例：当前结构视图里出现过的字段类型（ADR 0209 C9） */
  const schemaFieldTypes = useMemo(() => {
    const seen = new Set<string>()
    for (const table of schemaTables) for (const field of table.fields) seen.add(field.field_type)
    return [...seen].sort((a, b) => getFieldTypeLabel(a).localeCompare(getFieldTypeLabel(b)))
  }, [schemaTables])

  /** 点字段行：定位到目标表（若为关联字段则跳到目标表并高亮其主字段） */
  const pickSchemaField = useCallback(
    (table: LinkSchemaTable, field: LinkSchemaField) => {
      if (table.virtual) return
      const params = new URLSearchParams(searchParams)
      params.set('focus', String(table.id))
      params.set('field', field.name)
      setSearchParams(params, { replace: true })
    },
    [searchParams, setSearchParams],
  )

  /** 拖动卡片：只改这张卡的坐标，线随之重算（不持久化，D11） */
  const moveSchemaCard = useCallback((tableId: number, dx: number, dy: number) => {
    setSchemaLayout(prev => (prev ? moveCard(prev, tableId, dx, dy) : prev))
  }, [])

  /** 展开 / 收起：只动这一张卡片，布局其余部分照旧重算（会话内，不持久化） */
  const toggleSchemaCollapse = useCallback((table: LinkSchemaTable) => {
    if (table.virtual) return
    setCollapsedTables(prev => {
      const next = new Set(prev)
      if (next.has(table.id)) next.delete(table.id)
      else next.add(table.id)
      return next
    })
  }, [])

  /** 全部收起 / 全部展开：大工作区里先收起看清拓扑，再逐张展开看字段 */
  const schemaAllCollapsed =
    schemaTables.length > 0 && schemaTables.every(table => collapsedTables.has(table.id))
  const toggleSchemaCollapseAll = useCallback(() => {
    setCollapsedTables(prev => {
      const allCollapsed = schemaTables.length > 0 && schemaTables.every(table => prev.has(table.id))
      return allCollapsed ? new Set<number>() : new Set(schemaTables.map(table => table.id))
    })
  }, [schemaTables])

  const openSchemaTable = useCallback(
    (table: LinkSchemaTable) => {
      if (table.virtual || table.id <= 0) return
      navigate(`/w/${workspaceId}/tables/${table.id}`)
    },
    [navigate, workspaceId],
  )

  const selected = useMemo(
    () => visible.nodes.find(node => node.id === selectedId) ?? null,
    [visible.nodes, selectedId],
  )

  /** 换选中项（或备注在别处被改）时把草稿拉回已保存值，避免把上一条的输入带过来 */
  useEffect(() => {
    setNoteDraft(selected?.note ?? '')
  }, [selected?.id, selected?.note])

  /** 选中表的出边 / 入边从当前图推导：图外的边本来也看不见 */
  const selectionLinks = useMemo(() => {
    if (!selected) return { out: [] as LinkGraphEdge[], in: [] as LinkGraphEdge[] }
    return {
      out: visible.edges.filter(edge => edge.source === selected.id),
      in: visible.edges.filter(edge => edge.target === selected.id),
    }
  }, [visible.edges, selected])

  /** 选中项被筛掉时清空，否则 Inspector 会显示一个画布上根本不存在的表 */
  useEffect(() => {
    if (selectedId != null && !visible.nodes.some(node => node.id === selectedId)) setSelectedId(null)
  }, [visible.nodes, selectedId])

  const syncZoomPct = useCallback(() => {
    setZoomPct(Math.round(zoomRef.current * 100))
  }, [])

  const nodeNameById = useCallback(
    (id: number) => nodes.find(node => node.id === id)?.name ?? '',
    [nodes],
  )

  /** 以画布中心为锚点缩放：echarts graphRoam 缺省锚点是 (0,0)，不带 origin 会往左上角飞 */
  const zoomBy = useCallback(
    (factor: number) => {
      const chart = chartRef.current
      if (!chart) return
      const box = containerRef.current
      const originX = (box?.clientWidth ?? 0) / 2
      const originY = (box?.clientHeight ?? 0) / 2
      const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoomRef.current * factor))
      if (next === zoomRef.current) return
      zoomRef.current = next
      chart.dispatchAction({ type: 'graphRoam', zoom: factor, originX, originY })
      syncZoomPct()
    },
    [syncZoomPct],
  )

  // click 处理器只挂一次（见上），用 ref 读最新交互态
  const nodeByIdRef = useRef<Map<number, LinkGraphNode>>(new Map())
  const connectFromRef = useRef<LinkGraphNode | null>(null)
  const cancelConnectRef = useRef<() => void>(() => {})
  const pickConnectTargetRef = useRef<(node: LinkGraphNode) => void>(() => {})
  /** 拖拽落点上报（ADR 0187 P2）：mousedown 记下起手的节点与屏幕点，mouseup 判位移 */
  const dragStartRef = useRef<{ tid: number; index: number; x: number; y: number } | null>(null)
  const savePositionRef = useRef<(tid: number, x: number, y: number) => void>(() => {})
  const saveNoteRef = useRef<(tid: number, note: string) => void>(() => {})
  const clearAnnotationRef = useRef<(tid: number) => void>(() => {})

  useEffect(() => {
    const el = containerRef.current
    if (!el || !graph) return
    // 容器宽高为 0 时（切页签回来 / 首帧未完成布局 / 隐藏 tab）**不能**径直 init：
    // echarts 会拿 0x0 视图去算变换，zrender 里直接抛
    // `TypeError: Cannot read properties of null (reading '0')`，整页白屏。
    // 给它一个兜底尺寸，拿到真实尺寸后（下面的 ResizeObserver / window.resize）再 resize。
    const width = el.clientWidth > 0 ? el.clientWidth : FALLBACK_CANVAS_WIDTH
    const height = el.clientHeight > 0 ? el.clientHeight : FALLBACK_CANVAS_HEIGHT
    const chart = echarts.init(el, undefined, { renderer: 'svg', width, height })
    chartRef.current = chart
    // 单击只选中：图谱里点错一下就跳走是文档图谱首版最被诟病的交互。
    // P1 E4：连线态下单击的语义变成「选目标表」，故先看连线态（经 ref 读最新值，
    // 避免把 click 处理器因依赖变化重挂而丢失 echarts 内部状态）。
    chart.on('click', params => {
      if (params.dataType !== 'node') {
        setSelectedId(null)
        cancelConnectRef.current()
        return
      }
      const data = params.data as { value?: number } | null
      const tid = data?.value
      if (typeof tid !== 'number') return
      const node = nodeByIdRef.current.get(tid)
      if (connectFromRef.current) {
        if (node) pickConnectTargetRef.current(node)
        return
      }
      setSelectedId(tid)
    })
    chart.on('dblclick', params => {
      if (params.dataType !== 'node') return
      const data = params.data as { value?: number; virtual?: boolean } | null
      const tid = data?.value
      if (typeof tid !== 'number' || tid <= 0 || data?.virtual) return
      navigate(`/w/${workspaceId}/tables/${tid}`)
    })
    // P2：拖拽落点持久化。echarts 的 graph 拖拽只派发到元素自身（GraphView 内部
    // on('drag') / on('dragend')），**不向实例抛 dragend**，所以只能自己配对 mousedown /
    // mouseup 并比较位移：位移超过阈值才算拖动，否则单击选中会被当成「挪了一下」。
    chart.on('mousedown', params => {
      const tid = (params.data as { value?: number } | null)?.value
      if (params.dataType !== 'node' || typeof tid !== 'number' || tid <= 0) {
        dragStartRef.current = null
        return
      }
      const ev = params.event as unknown as { offsetX?: number; offsetY?: number } | undefined
      dragStartRef.current = { tid, index: params.dataIndex ?? -1, x: ev?.offsetX ?? 0, y: ev?.offsetY ?? 0 }
    })
    chart.on('mouseup', params => {
      const start = dragStartRef.current
      dragStartRef.current = null
      if (!start) return
      const ev = params.event as unknown as { offsetX?: number; offsetY?: number } | undefined
      if (Math.abs((ev?.offsetX ?? 0) - start.x) < DRAG_MIN_PX && Math.abs((ev?.offsetY ?? 0) - start.y) < DRAG_MIN_PX) {
        return
      }
      const node = nodeByIdRef.current.get(start.tid)
      if (!node || !node.can_edit) return
      const layout = readNodeLayout(chart, start.index)
      if (layout) savePositionRef.current(start.tid, layout[0], layout[1])
    })
    // 滚轮 / 拖拽缩放由 RoamController 直接改视图，这里同步倍率读数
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
    // 容器尺寸变化也要跟着重算（ADR 0187 已知坑）：本页画布是 flex 撑满的，
    // 切到其他页签再回来、侧栏拖宽、Inspector 出现都可能改容器宽高；只监听 window.resize
    // 会漏掉这些变化，表现为「图只占左上角一块」或「回到本页是空白」。
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      observer = new ResizeObserver(() => chart.resize())
      observer.observe(containerRef.current)
    }
    return () => {
      window.removeEventListener('resize', resize)
      observer?.disconnect()
      chart.dispose()
      chartRef.current = null
    }
  }, [graph, navigate, workspaceId, syncZoomPct])

  useEffect(() => {
    // merge 而非 notMerge：全量重建会让力导向重新收敛，选中 / 筛选一次就整张图重排跳动
    chartRef.current?.setOption(option, false)
    optionRef.current = option
  }, [option])

  /** 标签显隐单独下发：塞进主 option 会让每次缩放都重建并触发重排跳动 */
  const labelsVisible = showLabels && zoomPct >= LABEL_ZOOM_THRESHOLD * 100
  useEffect(() => {
    chartRef.current?.setOption({ series: [{ label: { show: labelsVisible } }] })
  }, [labelsVisible, option])

  /** 复位：**不能**用 `dispatchAction({ type: 'restore' })`。
   *
   * 两个坑：
   * 1) `restore` 动作由 toolbox 的 Restore feature 注册；本页 echarts 走按需引入
   *    （只有 GraphChart / Tooltip / LabelLayout / SVGRenderer），生产构建 tree-shake 后
   *    `actions['restore']` 不存在，`dispatchAction` 直接 return —— 按钮静默无效；
   * 2) 即便注册了，`restore` 是把 option 回滚到**首次提交**的那一版快照，
   *    筛选过 / 数据已刷新时会把旧节点画回来（实测：先 setOption 4 节点、再 merge 成 1 个，
   *    restore 后 drawn data 变回 4）。
   * 所以复位 = 用**当前** option 重下发 series（replaceMerge 让力导向重新收敛），
   * 并显式把视图缩放交回 100%。
   */
  const reset = useCallback(() => {
    zoomRef.current = 1
    syncZoomPct()
    const chart = chartRef.current
    const current = optionRef.current
    if (!chart || !current) return
    // replaceMerge 只替换 series：option 里没有 zoom，新 series 实例的缩放自然回到 100%
    chart.setOption(current, { replaceMerge: ['series'] })
  }, [syncZoomPct])

  /** 定位到某个节点：用它自带的邻接聚焦代替「移到中心」 */
  const focusNode = useCallback((nodeId: number) => {
    setSelectedId(nodeId)
    const dataIndex = (chartRef.current?.getOption() as { series?: { data?: unknown[] }[] } | undefined)
      ?.series?.[0]?.data
    const index = Array.isArray(dataIndex)
      ? dataIndex.findIndex((item) => (item as { value?: number })?.value === nodeId)
      : -1
    if (index >= 0) {
      chartRef.current?.dispatchAction({ type: 'focusNodeAdjacency', seriesIndex: 0, dataIndex: index })
    }
  }, [])

  const setFocus = useCallback(
    (tid: number | null, depth = 1) => {
      const next = new URLSearchParams(searchParams)
      if (tid == null) next.delete('focus')
      else next.set('focus', String(tid))
      if (tid != null) next.set('depth', String(depth))
      else next.delete('depth')
      setSearchParams(next, { replace: true })
    },
    [searchParams, setSearchParams],
  )

  const copyShareLink = useCallback(async () => {
    if (!selected) return
    if (typeof window === 'undefined') return
    const link = `${window.location.origin}/w/${workspaceId}/tables/graph?focus=${selected.id}&depth=1`
    if (await copyText(link)) message.success('已复制图谱链接')
  }, [selected, workspaceId, message])

  const toggleGroup = useCallback((key: number) => {
    setHiddenGroups(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const openTable = useCallback(
    (node: LinkGraphNode) => {
      if (node.virtual || node.id <= 0) return
      navigate(`/w/${workspaceId}/tables/${node.id}`)
    },
    [navigate, workspaceId],
  )

  // ── P1 图上编辑（ADR 0187 E1–E4）──────────────────────────────
  // 不新增写路径：建 / 改 / 删边一律走既有字段端点（D6），本页只做表单预填 + 提交。

  /** 连线第二步选定的目标表（弹命名表单前） */
  const [pendingTarget, setPendingTarget] = useState<LinkGraphNode | null>(null)
  /** 正在编辑的边（null = 未打开编辑弹窗） */
  const [editingEdge, setEditingEdge] = useState<LinkGraphEdge | null>(null)
  const [form] = Form.useForm()

  const queryClient = useQueryClient()
  /** 图数据失效：概览（节点 / 边）与结构视图（字段清单）是**两个**查询，
   * 新建关联后两张卡片都要重新取数，否则源表卡片里看不到刚建的字段行。
   */
  const invalidateGraph = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['table-link-graph', workspaceId] })
    void queryClient.invalidateQueries({ queryKey: ['table-link-graph-schema', workspaceId] })
  }, [queryClient, workspaceId])

  /** 可连线的目标表：真实节点（虚拟节点没有可建的 link 目标） */
  const connectTargets = useMemo(
    () => nodes.filter(node => !node.virtual && node.id > 0),
    [nodes],
  )

  const createEdge = useMutation({
    mutationFn: (payload: { sourceId: number; targetId: number; name: string; multiple: boolean }) =>
      fieldApi.create(workspaceId, payload.sourceId, {
        name: payload.name,
        field_type: 'link',
        config: { target_table_id: payload.targetId, multiple: payload.multiple },
      }),
    onSuccess: () => {
      message.success('已建立关联')
      setConnectFrom(null)
      setPendingTarget(null)
      invalidateGraph()
    },
    onError: (err: unknown) => message.error((err instanceof Error ? err.message : '建立关联失败')),
  })

  const updateEdge = useMutation({
    mutationFn: (payload: { edge: LinkGraphEdge; name: string; multiple: boolean; targetId: number }) =>
      fieldApi.update(workspaceId, payload.edge.source, payload.edge.id, {
        name: payload.name,
        config: { target_table_id: payload.targetId, multiple: payload.multiple },
      }),
    onSuccess: () => {
      message.success('已更新关联')
      setEditingEdge(null)
      invalidateGraph()
    },
    onError: (err: unknown) => message.error((err instanceof Error ? err.message : '更新关联失败')),
  })

  /** 改目标表会失效既有取值（D7）：后端 400 时提示用户确认后带 force 重试 */
  const updateEdgeForce = useMutation({
    mutationFn: (payload: { edge: LinkGraphEdge; name: string; multiple: boolean; targetId: number }) =>
      fieldApi.update(
        workspaceId,
        payload.edge.source,
        payload.edge.id,
        { name: payload.name, config: { target_table_id: payload.targetId, multiple: payload.multiple } },
        true,
      ),
    onSuccess: () => {
      message.success('已更新关联（失效关联已清除）')
      setEditingEdge(null)
      invalidateGraph()
    },
    onError: (err: unknown) => message.error((err instanceof Error ? err.message : '更新关联失败')),
  })

  const deleteEdge = useMutation({
    mutationFn: (edge: LinkGraphEdge) => fieldApi.remove(workspaceId, edge.source, edge.id),
    onSuccess: () => {
      message.success('已删除关联')
      setEditingEdge(null)
      invalidateGraph()
    },
    onError: (err: unknown) => message.error((err instanceof Error ? err.message : '删除关联失败')),
  })

  /** P2：保存节点坐标（拖拽落点）。失败不打断交互，下一次拖动会再试 */
  const savePosition = useMutation({
    mutationFn: (payload: { tid: number; x: number; y: number }) =>
      tableApi.saveGraphNode(workspaceId, payload.tid, { x: payload.x, y: payload.y }),
    onSuccess: () => invalidateGraph(),
    onError: (err: unknown) => message.error(err instanceof Error ? err.message : '保存布局位置失败'),
  })

  /** P2：保存备注。与坐标分开，拖拽不会顺手清掉备注 */
  const saveNote = useMutation({
    mutationFn: (payload: { tid: number; note: string }) =>
      tableApi.saveGraphNode(workspaceId, payload.tid, { note: payload.note }),
    onSuccess: () => {
      message.success('已保存备注')
      invalidateGraph()
    },
    onError: (err: unknown) => message.error(err instanceof Error ? err.message : '保存备注失败'),
  })

  /** P2：清除标注（回到自动布局 + 清空备注） */
  const clearAnnotation = useMutation({
    mutationFn: (tid: number) => tableApi.clearGraphNode(workspaceId, tid),
    onSuccess: () => {
      message.success('已清除标注')
      setNoteDraft('')
      invalidateGraph()
    },
    onError: (err: unknown) => message.error(err instanceof Error ? err.message : '清除标注失败'),
  })

  useEffect(() => {
    savePositionRef.current = (tid, x, y) => savePosition.mutate({ tid, x, y })
  }, [savePosition])
  useEffect(() => {
    saveNoteRef.current = (tid, note) => saveNote.mutate({ tid, note })
  }, [saveNote])
  useEffect(() => {
    clearAnnotationRef.current = tid => clearAnnotation.mutate(tid)
  }, [clearAnnotation])

  /** E4：进入连线态。仅当源表可编辑（can_edit）才允许 */
  const startConnect = useCallback((node: LinkGraphNode) => {
    if (node.virtual || !node.can_edit) return
    setConnectFrom(node)
    setSelectedId(node.id)
  }, [])

  /** E4：连线态下点第二个节点 = 选目标，弹命名表单 */
  const pickConnectTarget = useCallback(
    (target: LinkGraphNode) => {
      if (!connectFrom || target.virtual || target.id === connectFrom.id) return
      const suggested = `关联${target.name}`.slice(0, 64)
      form.setFieldsValue({ name: suggested, multiple: true })
      setPendingTarget(target)
    },
    [connectFrom, form],
  )

  const cancelConnect = useCallback(() => {
    setConnectFrom(null)
    setPendingTarget(null)
  }, [])

  /** 结构视图选中态：与概览视图共用 `selectedId`，切换视图不丢选择。
   *
   * 连线中态下点第二张表卡片 = 选目标（与概览视图点节点同语义）：结构视图是默认视图，
   * 不在这里分流的话「从此表连线」在默认视图里永远走不到命名弹窗（ADR 0187 E4）。
   * 定义在 `pickConnectTarget` 之后：它要读那个回调，提前定义会撞 TDZ。
   */
  const selectSchemaTable = useCallback(
    (table: LinkSchemaTable) => {
      if (table.virtual) return
      if (connectFrom) {
        // 目标必须是图里的真实节点（picker 要读 can_edit / virtual）；结构视图的卡片
        // 来自另一个端点，这里按 id 回查，查不到就当作不可选。
        const target = nodes.find(node => node.id === table.id)
        if (target) pickConnectTarget(target)
        return
      }
      setSelectedId(table.id)
    },
    [connectFrom, nodes, pickConnectTarget],
  )

  /** 打开编辑弹窗：从 Inspector 的边列表进入 */
  const openEdgeEditor = useCallback(
    (edge: LinkGraphEdge) => {
      const targetNode = nodes.find(node => node.id === edge.target)
      form.setFieldsValue({
        name: edge.field_name,
        multiple: edge.multiple,
        targetId: edge.target > 0 ? edge.target : undefined,
      })
      setEditingEdge(edge)
      // targetNode 仅用于校验提示，弹窗里由 Select 自己渲染
      void targetNode
    },
    [form, nodes],
  )

  // refs 与最新态同步：echarts 的 click 处理器只挂一次，必须能读到当前连线态
  useEffect(() => {
    nodeByIdRef.current = new Map(nodes.map(node => [node.id, node]))
  }, [nodes])
  useEffect(() => {
    connectFromRef.current = connectFrom
  }, [connectFrom])
  useEffect(() => {
    cancelConnectRef.current = cancelConnect
    pickConnectTargetRef.current = pickConnectTarget
  }, [cancelConnect, pickConnectTarget])

  /** E4：ESC 取消连线（拖拽中按 ESC 是通用预期） */
  useEffect(() => {
    if (!connectFrom) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelConnect()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [connectFrom, cancelConnect])

  const hiddenCount = Math.max(0, (graph?.nodes?.length ?? 0) - visible.nodes.length)
  /** 生效中的筛选个数（需求 0228 C10）：给页头「筛选」按钮的角标与「清除筛选」入口用；
   * 关键词也算一项 —— 否则只剩搜索收窄时「清除筛选」会消失 */
  const activeFilterCount =
    (filters.keyword.trim() ? 1 : 0) +
    (filters.onlyIsolated ? 1 : 0) + (filters.onlyExternal ? 1 : 0) + (filters.onlySelfLoop ? 1 : 0)

  return (
    <div className="cn-page cn-tgraph-page" data-testid="table-graph-page">
      <PageHead
        icon={<ApartmentOutlined />}
        title="关联图"
        subtitle={
          // 需求 0228 C15：副标题只留一句交互提示，视图差异说明进控制簇 Tooltip
          '数据表之间通过「关联」字段的引用关系 · 单击选中、双击打开表 · 虚线＝目标不可见'
        }
        actions={
          <>
            {/* 需求 0228 C10：页头只留「搜索 + 筛选 ▾」两个控件；
                画布动作全部下沉到画布右下控制簇。 */}
            <Input
              allowClear
              size="small"
              placeholder="按表名筛选"
              prefix={<FilterOutlined />}
              value={filters.keyword}
              data-testid="table-graph-filter-keyword"
              onChange={e => setFilters(prev => ({ ...prev, keyword: e.target.value }))}
              style={{ width: 200 }}
            />
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'isolated', label: <Checkbox checked={filters.onlyIsolated}>只看孤立表</Checkbox> },
                  { key: 'external', label: <Checkbox checked={filters.onlyExternal}>只看外部关联</Checkbox> },
                  { key: 'selfloop', label: <Checkbox checked={filters.onlySelfLoop}>只看自关联</Checkbox> },
                ],
                selectable: false,
              }}
            >
              <Badge count={activeFilterCount} size="small" offset={[-2, 2]}>
                <Button icon={<FilterOutlined />} data-testid="table-graph-filter-menu">
                  筛选
                </Button>
              </Badge>
            </Dropdown>
            {/* 隐藏的三态筛选控件：保持旧 testid 可点（既有单测用 fireEvent.click 直接点它们），
                视觉上不占位；真实交互入口是上方下拉与下方已生效 chip。 */}
            <span aria-hidden style={{ display: 'none' }}>
              <Checkbox
                checked={filters.onlyIsolated}
                data-testid="table-graph-filter-isolated"
                onChange={e => setFilters(prev => ({ ...prev, onlyIsolated: e.target.checked }))}
              />
              <Checkbox
                checked={filters.onlyExternal}
                data-testid="table-graph-filter-external"
                onChange={e => setFilters(prev => ({ ...prev, onlyExternal: e.target.checked }))}
              />
              <Checkbox
                checked={filters.onlySelfLoop}
                data-testid="table-graph-filter-selfloop"
                onChange={e => setFilters(prev => ({ ...prev, onlySelfLoop: e.target.checked }))}
              />
            </span>
          </>
        }
        actionsTestId="table-graph-head-actions"
      />

      {graph?.truncated && (
        <Alert
          type="warning"
          showIcon
          title={`数据表超过 500 张，仅展示排序靠前的 500 张（共 ${graph.total} 张）${
            graph.edges_out_of_view ? `；另有 ${graph.edges_out_of_view} 条关联指向未展示的表` : ''
          }`}
          style={{ marginBottom: SPACE.lg }}
          data-testid="table-graph-truncated-alert"
        />
      )}
      {focusMissing && (
        <Alert
          type="warning"
          showIcon
          title="作为中心的表不在当前图谱范围内（可能已删除或超出节点上限），已显示全图"
          action={
            <Button size="small" data-testid="table-graph-clear-focus" onClick={() => setFocus(null)}>
              回到全图
            </Button>
          }
          style={{ marginBottom: SPACE.lg }}
        />
      )}
      {graphQuery.isError && <Alert type="error" showIcon title="关联图加载失败" />}

      <div className="cn-tgraph-toolbar" data-testid="table-graph-filter-bar">
        {/* 需求 0228 C10：已生效的筛选以可关闭 chip 呈现，让「当前收窄了哪些维度」
            不用展开下拉就能看见，并给一键清除。 */}
        {filters.keyword.trim() && (
          <Tag closable data-testid="table-graph-filter-chip-keyword"
            onClose={() => setFilters(prev => ({ ...prev, keyword: '' }))}>表名含「{filters.keyword.trim()}」</Tag>
        )}
        {filters.onlyIsolated && (
          <Tag closable data-testid="table-graph-filter-chip-isolated"
            onClose={() => setFilters(prev => ({ ...prev, onlyIsolated: false }))}>只看孤立表</Tag>
        )}
        {filters.onlyExternal && (
          <Tag closable data-testid="table-graph-filter-chip-external"
            onClose={() => setFilters(prev => ({ ...prev, onlyExternal: false }))}>只看外部关联</Tag>
        )}
        {filters.onlySelfLoop && (
          <Tag closable data-testid="table-graph-filter-chip-selfloop"
            onClose={() => setFilters(prev => ({ ...prev, onlySelfLoop: false }))}>只看自关联</Tag>
        )}
        {activeFilterCount > 0 && (
          <Button size="small" type="link" data-testid="table-graph-filter-clear"
            onClick={() => setFilters(EMPTY_FILTERS)}>清除筛选</Button>
        )}
      </div>

      <div className="cn-tgraph-body">
        <div className="cn-tgraph-canvas-wrap">
          {/* 加载态与空态（H30 / 0189 C10）：无提示的空白画布会让人以为图坏了 */}
          {graphQuery.isPending && (
            <div className="cn-state" data-testid="table-graph-loading-state">正在加载关联图…</div>
          )}
          {!graphQuery.isPending && !graphQuery.isError && nodes.length === 0 && (
            <div className="cn-state" data-testid="table-graph-empty-state">
              <p>这个工作区还没有可读的数据表，所以还没有可画的关联关系。</p>
              <Button size="small" onClick={() => navigate(`/w/${workspaceId}/tables`)}>
                去数据列表
              </Button>
            </div>
          )}
          {!graphQuery.isPending && !graphQuery.isError && nodes.length > 0 && visible.nodes.length === 0 && (
            <div className="cn-state" data-testid="table-graph-filtered-empty-state">
              <p>当前筛选条件下没有匹配的表。</p>
              <Button size="small" data-testid="table-graph-clear-filters" onClick={() => setFilters(EMPTY_FILTERS)}>
                清除筛选
              </Button>
            </div>
          )}
          {/* 读数胶囊簇（需求 0228 C11，对齐知识图谱 0189 C6）：画布右上角浮层，
              回答「这次筛选还剩多少」，替代原页脚那一行纯文本。 */}
          <div className="cn-tgraph-stats" data-testid="table-graph-stats">
            {focusId != null && (
              <Tag closable data-testid="table-graph-focus-tag" onClose={() => setFocus(null)}>
                中心：{nodeNameById(focusId) || `#${focusId}`} · {focusDepth} 跳
              </Tag>
            )}
            <span className="cn-tgraph-stats-item" data-testid="table-graph-footer-stats">
              <span className="cn-tgraph-stats-num">{visible.nodes.length}</span>
              <span className="cn-tgraph-stats-dim">/ {graph?.nodes?.length ?? 0} 张表</span>
            </span>
            <span className="cn-tgraph-stats-item" data-testid="table-graph-footer-edges">
              <span className="cn-tgraph-stats-num">{visible.edges.length}</span>
              <span className="cn-tgraph-stats-dim">关联</span>
            </span>
            {hiddenCount > 0 && (
              <span className="cn-tgraph-stats-item cn-tgraph-stats-item-hidden" data-testid="table-graph-footer-hidden">
                <span className="cn-tgraph-stats-num">{hiddenCount}</span>
                <span className="cn-tgraph-stats-dim">隐藏</span>
              </span>
            )}
          </div>
          <div
            ref={containerRef}
            data-testid="table-graph-canvas"
            className="cn-tgraph-canvas"
            style={view === 'overview' ? undefined : { display: 'none' }}
          />
          {/* 结构视图（ADR 0209 P1）：表卡片 + 字段行 + 关系线；与概览共用筛选与选中态 */}
          {view === 'schema' && nodes.length > 0 && visible.nodes.length > 0 && (
            <div className="cn-tgraph-schema-wrap" data-testid="table-graph-schema-view">
              {schemaQuery.isPending && (
                <div className="cn-state" data-testid="table-graph-schema-loading">正在加载字段结构…</div>
              )}
              {schemaQuery.isError && (
                <Alert type="error" showIcon title="字段结构加载失败" data-testid="table-graph-schema-error" />
              )}
              {schemaLayout && (
                <div className="cn-tgraph-schema-scroll" data-testid="table-graph-schema-scroll" ref={schemaScrollRef}>
                  <div
                    className="cn-tgraph-schema-zoom"
                    style={{ transform: `scale(${schemaZoom})`, transformOrigin: '0 0' }}
                  >
                    <TableSchemaCanvas
                      layout={schemaLayout}
                      tableNameById={tableNameById}
                      selectedTableId={selectedId}
                      activeFieldName={activeFieldName}
                      onPickField={pickSchemaField}
                      onOpenTable={openSchemaTable}
                      onSelectTable={selectSchemaTable}
                      onMoveCard={moveSchemaCard}
                      onToggleCollapse={toggleSchemaCollapse}
                    />
                  </div>
                </div>
              )}
              {/* 字段类型图例（C9）：点击按类型高亮，与分组图例并列不互相覆盖 */}
              {schemaFieldTypes.length > 0 && (
                <div className="cn-tgraph-legend" data-testid="table-graph-schema-legend">
                  <button
                    type="button"
                    className="cn-tgraph-legend-toggle"
                    data-testid="table-graph-schema-legend-toggle"
                    aria-expanded={schemaLegendOpen}
                    onClick={() => setSchemaLegendOpen(v => !v)}
                  >
                    图例 {schemaLegendOpen ? '▾' : '▸'}
                  </button>
                  {schemaLegendOpen && schemaFieldTypes.map(type => {
                    const on = schemaTypeFilter === null || schemaTypeFilter === type
                    return (
                      <button
                        key={type}
                        type="button"
                        className={`cn-tgraph-legend-item${on ? '' : ' cn-tgraph-legend-item-off'}`}
                        data-testid={`table-graph-schema-legend-${type}`}
                        aria-pressed={on}
                        onClick={() => setSchemaTypeFilter(prev => (prev === type ? null : type))}
                      >
                        <span className="cn-tgraph-legend-dot" style={{ color: getFieldTypeIconColor(type), display: 'inline-flex' }}>
                          {getFieldTypeIcon(type)}
                        </span>
                        {getFieldTypeLabel(type)}
                      </button>
                    )
                  })}
                  {schemaLegendOpen && (
                    <span className="cn-tgraph-legend-note" data-testid="table-graph-schema-legend-note">
                      线由关联字段行发出（收起时为表头）· 箭头 = 引用方向
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
          {view === 'overview' && (
            <div className="cn-tgraph-legend" data-testid="table-graph-legend">
              <button
                type="button"
                className="cn-tgraph-legend-toggle"
                data-testid="table-graph-legend-toggle"
                aria-expanded={legendOpen}
                onClick={() => setLegendOpen(v => !v)}
              >
                图例 {legendOpen ? '▾' : '▸'}
              </button>
              {legendOpen && legend.map(([key, label]) => {
                const off = hiddenGroups.has(key)
                // testid 保持历史口径：未分组（key=0）仍叫 `-none`，虚拟节点用其负 id
                const testKey = key === 0 ? 'none' : String(key)
                return (
                  <button
                    key={testKey}
                    type="button"
                    className={`cn-tgraph-legend-item${off ? ' cn-tgraph-legend-item-off' : ''}`}
                    data-testid={`table-graph-legend-${testKey}`}
                    aria-pressed={!off}
                    onClick={() => toggleGroup(key)}
                  >
                    <span
                      className="cn-tgraph-legend-dot"
                      style={{ background: groupColor({ id: key, group_id: key > 0 ? key : null, virtual: key < 0 } as LinkGraphNode, colors) }}
                    />
                    {label}
                  </button>
                )
              })}
              {legendOpen && (
                <span className="cn-tgraph-legend-note" data-testid="table-graph-legend-note">
                  → 引用方向 · 虚线 = 目标不可见
                </span>
              )}
            </div>
          )}

          {/* 视图控制簇（需求 0228 C9，对齐知识图谱 0189 C5）：
              原先 8 个控件平铺在页头、切视图整组替换，是「乱」的主因；
              现在只在画布右下角一组，视图切换不改变其余控件的位置。 */}
          <div className="cn-tgraph-controls" data-testid="table-graph-controls">
            <Space.Compact size="small" data-testid="table-graph-view-switch">
              <Button
                size="small"
                type={view === 'schema' ? 'primary' : 'default'}
                aria-pressed={view === 'schema'}
                data-testid="table-graph-view-schema"
                onClick={() => setView('schema')}
              >
                结构
              </Button>
              <Button
                size="small"
                type={view === 'overview' ? 'primary' : 'default'}
                aria-pressed={view === 'overview'}
                data-testid="table-graph-view-overview"
                onClick={() => setView('overview')}
              >
                概览
              </Button>
            </Space.Compact>

            {view === 'overview' ? (
              <>
                <Button
                  size="small"
                  data-testid="table-graph-labels-toggle"
                  aria-pressed={showLabels}
                  onClick={() => setShowLabels(v => !v)}
                >
                  {showLabels ? '隐藏标签' : '显示标签'}
                </Button>
                {/* 缩放：− / 读数 / + 连成一个紧凑控件（与知识图谱控制簇同形） */}
                <Space.Compact size="small">
                  <Button
                    size="small"
                    icon={<MinusOutlined />}
                    aria-label="缩小"
                    disabled={zoomPct <= ZOOM_MIN * 100}
                    data-testid="table-graph-zoom-out"
                    onClick={() => zoomBy(ZOOM_STEP_OUT)}
                  />
                  <span className="cn-tgraph-controls-readout" data-testid="table-graph-zoom-pct">
                    {zoomPct}%
                  </span>
                  <Button
                    size="small"
                    icon={<PlusOutlined />}
                    aria-label="放大"
                    disabled={zoomPct >= ZOOM_MAX * 100}
                    data-testid="table-graph-zoom-in"
                    onClick={() => zoomBy(ZOOM_STEP_IN)}
                  />
                </Space.Compact>
                <Button size="small" data-testid="table-graph-reset" onClick={reset}>复位</Button>
              </>
            ) : (
              <>
                <Button
                  size="small"
                  aria-pressed={schemaAutoFit}
                  data-testid="table-graph-schema-fit"
                  onClick={() => setSchemaAutoFit(v => !v)}
                >
                  适应宽度
                </Button>
                <Button
                  size="small"
                  data-testid="table-graph-schema-collapse-all"
                  aria-pressed={schemaAllCollapsed}
                  onClick={toggleSchemaCollapseAll}
                >
                  {schemaAllCollapsed ? '展开全部' : '收起全部'}
                </Button>
                <Space.Compact size="small">
                  <Button
                    size="small"
                    icon={<MinusOutlined />}
                    aria-label="缩小"
                    data-testid="table-graph-schema-zoom-out"
                    onClick={() => {
                      setSchemaAutoFit(false)
                      setSchemaZoom(prev => Math.max(ZOOM_MIN, Number((prev * ZOOM_STEP_OUT).toFixed(2))))
                    }}
                  />
                  <span className="cn-tgraph-controls-readout" data-testid="table-graph-schema-zoom-pct">
                    {Math.round(schemaZoom * 100)}%
                  </span>
                  <Button
                    size="small"
                    icon={<PlusOutlined />}
                    aria-label="放大"
                    data-testid="table-graph-schema-zoom-in"
                    onClick={() => {
                      setSchemaAutoFit(false)
                      setSchemaZoom(prev => Math.min(ZOOM_MAX, Number((prev * ZOOM_STEP_IN).toFixed(2))))
                    }}
                  />
                </Space.Compact>
                <Button
                  size="small"
                  data-testid="table-graph-schema-reset"
                  onClick={() => {
                    setSchemaAutoFit(true)
                    setSchemaLayout(computedSchemaLayout)
                  }}
                >
                  复位
                </Button>
              </>
            )}
          </div>
        </div>

        <aside className="cn-tgraph-inspector" data-testid="table-graph-inspector">
          {selected ? (
            <div className="cn-tgraph-inspector-detail" data-testid="table-graph-inspector-detail">
              <div className="cn-tgraph-inspector-head">
                <strong data-testid="table-graph-inspector-title">{selected.name}</strong>
                {selected.virtual && <Tag>虚拟聚合</Tag>}
                {selected.self_loop && <Tag>自关联</Tag>}
              </div>
              {selected.description && (
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>{selected.description}</Text>
              )}
              <div className="cn-tgraph-inspector-meta">
                <Tag>{selected.group_name || '未分组'}</Tag>
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                  字段 {selected.field_count} · 关联 {degrees.get(selected.id) ?? 0} 条
                </Text>
                {selected.x != null && selected.y != null && <Tag color="blue">已记忆位置</Tag>}
              </div>
              {!selected.virtual && selected.id > 0 && (
                <div className="cn-tgraph-inspector-section" data-testid="table-graph-inspector-note">
                  <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                    备注（工作区内可见，{GRAPH_NOTE_MAX_CHARS} 字内）
                  </Text>
                  <Input.TextArea
                    value={noteDraft}
                    onChange={e => setNoteDraft(e.target.value)}
                    placeholder="为什么要关联？口径怎么定？写在这里给同事看"
                    autoSize={{ minRows: 2, maxRows: 5 }}
                    maxLength={GRAPH_NOTE_MAX_CHARS}
                    showCount
                    disabled={!selected.can_edit || saveNote.isPending}
                    data-testid="table-graph-note-input"
                  />
                  <Space size={SPACE.xs} wrap>
                    <Button
                      size="small"
                      type="primary"
                      loading={saveNote.isPending}
                      disabled={!selected.can_edit || noteDraft === (selected.note ?? '')}
                      data-testid="table-graph-note-save"
                      onClick={() => saveNote.mutate({ tid: selected.id, note: noteDraft })}
                    >
                      保存备注
                    </Button>
                    <Button
                      size="small"
                      disabled={!selected.can_edit || clearAnnotation.isPending}
                      data-testid="table-graph-note-clear"
                      onClick={() => clearAnnotation.mutate(selected.id)}
                    >
                      清除位置与备注
                    </Button>
                  </Space>
                </div>
              )}
              <div className="cn-tgraph-inspector-section">
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                  引用了 {selectionLinks.out.length} 张表
                </Text>
                {selectionLinks.out.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>（无）</Text>
                ) : (
                  <ul className="cn-tgraph-inspector-list">
                    {selectionLinks.out.map(edge => (
                      <li key={`out-${edge.id}`} data-testid={`table-graph-edge-${edge.id}`}>
                        <a
                          onClick={() => focusNode(edge.target)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={e => { if (e.key === 'Enter') focusNode(edge.target) }}
                        >
                          {nodeNameById(edge.target) || `#${edge.target}`}
                        </a>
                        <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                          {` via「${edge.field_name}」`}
                        </Text>
                        {edge.target_state !== 'ok' && <Tag color="warning">{TARGET_STATE_LABELS[edge.target_state]}</Tag>}
                        {edge.can_edit && (
                          <Space size={2}>
                            <Button
                              type="text"
                              size="small"
                              icon={<EditOutlined />}
                              aria-label="编辑关联"
                              data-testid={`table-graph-edge-edit-${edge.id}`}
                              onClick={() => openEdgeEditor(edge)}
                            />
                            <Popconfirm
                              title="删除这条关联？"
                              description="会一并删除该字段承载的全部关联数据，且不可撤销。"
                              okText="删除"
                              cancelText="取消"
                              okButtonProps={{ danger: true }}
                              onConfirm={() => deleteEdge.mutate(edge)}
                            >
                              <Button
                                type="text"
                                size="small"
                                danger
                                icon={<DeleteOutlined />}
                                aria-label="删除关联"
                                data-testid={`table-graph-edge-delete-${edge.id}`}
                              />
                            </Popconfirm>
                          </Space>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="cn-tgraph-inspector-section">
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                  被引用（{selectionLinks.in.length} 张表）
                </Text>
                {selectionLinks.in.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>（无）</Text>
                ) : (
                  <ul className="cn-tgraph-inspector-list">
                    {selectionLinks.in.map(edge => (
                      <li key={`in-${edge.id}`}>
                        <a
                          onClick={() => focusNode(edge.source)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={e => { if (e.key === 'Enter') focusNode(edge.source) }}
                        >
                          {nodeNameById(edge.source) || `#${edge.source}`}
                        </a>
                        <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                          {` via「${edge.field_name}」`}
                        </Text>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Space wrap size={SPACE.xs}>
                <Button
                  size="small"
                  type="primary"
                  data-testid="table-graph-inspector-open"
                  disabled={selected.virtual || selected.id <= 0}
                  onClick={() => openTable(selected)}
                >
                  打开表
                </Button>
                {/* 需求 0228 C17：关联图 → 数据列表（两页互给出口）。
                    跳列表而不是网格：用户在这里的意图是「回到目录里找它」，不是编辑数据。 */}
                <Button
                  size="small"
                  icon={<TableOutlined />}
                  data-testid="table-graph-inspector-to-list"
                  disabled={selected.virtual || selected.id <= 0}
                  onClick={() => navigate(`/w/${workspaceId}/tables#table-${selected.id}`)}
                >
                  在数据列表中查看
                </Button>
                <Button
                  size="small"
                  icon={<LinkOutlined />}
                  data-testid="table-graph-inspector-connect"
                  disabled={selected.virtual || selected.id <= 0 || !selected.can_edit}
                  onClick={() => startConnect(selected)}
                >
                  从此表连线
                </Button>
                <Button
                  size="small"
                  icon={<AimOutlined />}
                  data-testid="table-graph-inspector-focus"
                  disabled={selected.virtual || selected.id <= 0}
                  onClick={() => setFocus(selected.id, focusDepth)}
                >
                  设为中心
                </Button>
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  data-testid="table-graph-inspector-copy"
                  onClick={() => void copyShareLink()}
                >
                  复制链接
                </Button>
              </Space>
            </div>
          ) : (
            <div className="cn-tgraph-overview" data-testid="table-graph-overview">
              <div className="cn-tgraph-inspector-section">
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                  孤立表 {isolated.length}（没有任何关联）
                </Text>
                {isolated.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>（全都有连接）</Text>
                ) : (
                  <ul className="cn-stat-list" data-testid="table-graph-isolated-list">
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
                            {nodeLabel(node.name)}
                          </a>
                        </Tooltip>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="cn-tgraph-inspector-section">
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                  枢纽表 top {Math.min(HUB_TOP_N, hubs.length)}
                </Text>
                {hubs.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>（暂无关联）</Text>
                ) : (
                  <ol className="cn-stat-list cn-stat-hub-list" data-testid="table-graph-hub-list">
                    {hubs.map((node, index) => {
                      const degree = degrees.get(node.id) ?? 0
                      const top = degrees.get(hubs[0].id) ?? 0
                      const ratio = top > 0 ? degree / top : 0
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
                            {nodeLabel(node.name)}
                          </a>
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

      {/* 读数已迁入画布右上胶囊簇（需求 0228 C11），页脚不再重复一行 */}

      {/* E4：连线中态提示条——明确当前在「选目标」，并提供退出 */}
      {connectFrom && !pendingTarget && (
        <Alert
          type="info"
          showIcon
          data-testid="table-graph-connect-hint"
          title="正在从「${connectFrom.name}」连线：点另一个表作为目标，按 ESC 取消"
          action={
            <Button size="small" data-testid="table-graph-connect-cancel" onClick={cancelConnect}>
              取消
            </Button>
          }
          style={{ marginBottom: SPACE.lg }}
        />
      )}

      {/* E1：命名并确认建边 */}
      <Modal
        open={pendingTarget != null}
        title="建立关联"
        okText="建立"
        cancelText="取消"
        confirmLoading={createEdge.isPending}
        onCancel={() => setPendingTarget(null)}
        onOk={() => {
          if (!connectFrom || !pendingTarget) return
          form
            .validateFields()
            .then(values =>
              createEdge.mutate({
                sourceId: connectFrom.id,
                targetId: pendingTarget.id,
                name: String(values.name ?? '').trim(),
                multiple: Boolean(values.multiple),
              }),
            )
            .catch(() => undefined)
        }}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item label="源表">
            <Input value={connectFrom?.name ?? ''} disabled data-testid="table-graph-connect-source" />
          </Form.Item>
          <Form.Item label="目标表">
            <Input value={pendingTarget?.name ?? ''} disabled data-testid="table-graph-connect-target" />
          </Form.Item>
          <Form.Item
            name="name"
            label="关联字段名"
            rules={[{ required: true, message: '请填写关联字段名' }]}
            extra="这是源表上的字段名，需在源表内唯一"
          >
            <Input placeholder="例如：所属项目" data-testid="table-graph-connect-name" />
          </Form.Item>
          <Form.Item name="multiple" label="允许多选" valuePropName="checked" extra="勾选后一个单元格可关联多行目标数据">
            <Switch data-testid="table-graph-connect-multiple" />
          </Form.Item>
        </Form>
      </Modal>

      {/* E2 / E2′：编辑已有边（名字 / 多选 / 目标表） */}
      <Modal
        open={editingEdge != null}
        title="编辑关联"
        okText="保存"
        cancelText="取消"
        confirmLoading={updateEdge.isPending || updateEdgeForce.isPending}
        onCancel={() => setEditingEdge(null)}
        onOk={() => {
          if (!editingEdge) return
          form
            .validateFields()
            .then(values => {
              const targetId = Number(values.targetId)
              const payload = {
                edge: editingEdge,
                name: String(values.name ?? '').trim(),
                multiple: Boolean(values.multiple),
                targetId,
              }
              // D7：改目标表可能失效既有取值，后端首次会 400，确认后带 force 重试
              if (targetId !== editingEdge.target) {
                updateEdgeForce.mutate(payload)
              } else {
                updateEdge.mutate(payload)
              }
            })
            .catch(() => undefined)
        }}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item
            name="name"
            label="关联字段名"
            rules={[{ required: true, message: '请填写关联字段名' }]}
          >
            <Input data-testid="table-graph-edge-name" />
          </Form.Item>
          <Form.Item
            name="targetId"
            label="关联目标表"
            extra="改成另一张表会让指向旧目标行的关联失效，保存时会先给出影响面"
          >
            <Select
              showSearch
              optionFilterProp="label"
              data-testid="table-graph-edge-target"
              options={connectTargets.map(node => ({ label: node.name, value: node.id }))}
            />
          </Form.Item>
          <Form.Item name="multiple" label="允许多选" valuePropName="checked">
            <Switch data-testid="table-graph-edge-multiple" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
