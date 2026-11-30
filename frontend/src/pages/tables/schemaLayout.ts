/** 关联图结构视图的确定性布局（ADR 0209 C5 / D6）.
 *
 * 与概览视图（echarts 力导向）的分工：力导向适合看「谁连谁」，但每次打开位置都在变，
 * 截图无法评审、字段行与连线也无法稳定对应。这里用**纯函数**算出一份可复现的布局：
 * 同一份数据 + 同一份筛选，输出逐坐标相等。
 *
 * 分层口径（对齐 dbdiagram / Salesforce Schema Builder 的阅读顺序）：
 * - 层号 = 沿「被引用」方向的最长链长度：没有任何表引用它的表在第 0 层（图的上方），
 *   引用了第 n 层的表落在第 n+1 层；
 * - 环（互相引用）用迭代上限兜底，不会无限下沉；
 * - 层内按「分组 → 原始顺序」排序后网格化，孤立表同样参与（摆在最后一层）；
 * - 列数随可视宽度自适应（`schemaColumnCount`），同一层内按行分组、行高取该行最高卡片，
 *   收起（collapsed）的卡片只占表头高度，因此上下不会留出无意义的空白。
 *
 * 连线口径（对齐 MySQL Workbench / dbdiagram 的 ERD 走线）：
 * - **只走正交折线**（水平 / 垂直），不使用贝塞尔曲线：曲线在多条边交汇时最容易糊成一团，
 *   正交线的拐点是可以逐段读的；
 * - 出线短段与纵向主干都落在**列间隙**里（所有卡片同宽 + 同一列网格 ⇒ 列间隙永远空着），
 *   横向过渡段落在**层间隙**里，于是线不会压住卡片；
 * - 同一张卡片发出的多条边按目标位置排序后分配不同的主干偏移，避免纵向段完全重叠；
 * - 箭头落在目标卡片的**表头**（左边缘或右边缘的表头中线）；卡片收起后源端也从字段行
 *   退化为表头中线——这就是「收起时箭头指向表头」的落点。
 *
 * 本模块不碰 DOM、不 import React：直接进 `pure` 测试清单跑 node 环境。
 */

import type { LinkGraphEdge, LinkSchemaField, LinkSchemaTable } from '@/api'

/** 卡片尺寸与间距（结构常数，不是视觉 token：布局算的是几何，不参与主题切换） */
export const SCHEMA_CARD_WIDTH = 260
export const SCHEMA_CARD_GAP_X = 72
export const SCHEMA_CARD_GAP_Y = 48
export const SCHEMA_CARD_HEADER_HEIGHT = 46
export const SCHEMA_FIELD_ROW_HEIGHT = 24
export const SCHEMA_CARD_PADDING = 10
/** 卡片字段区最多显示多少行（再多的靠卡片内部滚动） */
export const SCHEMA_MAX_VISIBLE_ROWS = 14
/** LOD 阈值：缩放低于该倍率时只画关键字段（对齐 Salesforce「Show only key fields」） */
export const SCHEMA_LOD_ZOOM = 0.6
/** 画布留白：给自关联回环、左侧进线（`target.x - stub`）留出正坐标空间 */
export const SCHEMA_CANVAS_PADDING = 32
/** 列数上限：再宽就得横向滚动，读起来不如多一层 */
export const SCHEMA_MAX_COLUMNS = 6
export const SCHEMA_MIN_COLUMNS = 1
/** 两侧都没有可用宽度时（首帧 / 单测）的默认列数，与改造前保持一致 */
export const SCHEMA_DEFAULT_COLUMNS = 4
/** 出线水平短段长度；同一卡片的多条边按主干序号递增，避免纵向段重叠 */
export const SCHEMA_LINK_STUB = 20
export const SCHEMA_LINK_LANE_GAP = 6
export const SCHEMA_LINK_LANE_MAX = 5
/** 横向过渡通道距卡片边缘的余量（落在层间隙里） */
export const SCHEMA_LINK_CHANNEL_GAP = 22

export type SchemaLod = 'key' | 'all'

export interface SchemaPoint {
  x: number
  y: number
}

export interface SchemaFieldRow {
  field: LinkSchemaField
  /** 该字段是否是「关键字段」（关联 / 引用 / 派生 / 必填）：LOD 收缩时保留它们 */
  key: boolean
  /** 在卡片内的行下标（0 起） */
  index: number
}

export interface SchemaCardBox {
  table: LinkSchemaTable
  x: number
  y: number
  width: number
  height: number
  /** 卡片所属层号（用于调试与断言） */
  layer: number
  /** 实际渲染的字段行（已按 LOD / 收起 / 行数上限裁剪） */
  rows: SchemaFieldRow[]
  /** 因 LOD / 行数上限而未渲染的字段数（卡片底部提示「还有 N 个字段」） */
  hiddenRowCount: number
  /** 收起态：只保留表头，字段行不渲染 */
  collapsed: boolean
}

export interface SchemaLinkLine {
  id: number
  fieldName: string
  /** 基数标签（1:1 / 1:N / N:M）；无法推导时为空串 */
  cardinality: string
  source: number
  target: number
  /** 起点（源字段行右边缘中点；卡片收起或字段行不可见时为表头中线） */
  from: SchemaPoint
  /** 终点（目标卡片表头边缘中点） */
  to: SchemaPoint
  /** 正交折线的全部拐点（含首尾）；直接喂给 `schemaLinkPath` */
  points: SchemaPoint[]
  /** 该边在同一源卡片里的主干序号（0 起）：用于错开纵向段 */
  laneIndex: number
  /** 原始边（拖动卡片后重算走线要用） */
  edge: LinkGraphEdge
  /** 目标态：非 ok 时前端画虚线且不显示目标表名 */
  targetState: LinkGraphEdge['target_state']
  /** 自关联回环（起点与终点同一张卡片） */
  selfLoop: boolean
}

export interface SchemaLayout {
  cards: SchemaCardBox[]
  lines: SchemaLinkLine[]
  /** 画布内容尺寸（供居中和滚动范围计算） */
  width: number
  height: number
}

export interface SchemaLayoutOptions {
  /** 收起的表 id：卡片只保留表头 */
  collapsed?: ReadonlySet<number>
  /** 可视宽度（结构视图滚动容器内容宽）：决定该层放几列 */
  availableWidth?: number
  /** 显式指定列数（优先于 availableWidth，主要给测试与导出用） */
  columns?: number
}

/** 关键字段判定：关联 / 引用 / 派生 / 必填 —— LOD 收缩时只保留这些 */
export function isKeyField(field: LinkSchemaField): boolean {
  if (field.field_type === 'link' || field.field_type === 'lookup' || field.field_type === 'formula') return true
  return Boolean(field.required)
}

/** 按 LOD 取要渲染的字段行（保持原始顺序；超过上限截断） */
export function visibleFieldRows(
  table: LinkSchemaTable,
  lod: SchemaLod,
): { rows: SchemaFieldRow[]; hiddenRowCount: number } {
  const source = lod === 'key' ? table.fields.filter(isKeyField) : table.fields
  const capped = source.slice(0, SCHEMA_MAX_VISIBLE_ROWS)
  const rows = capped.map((field, index) => ({ field, key: isKeyField(field), index }))
  return { rows, hiddenRowCount: Math.max(0, table.field_total - rows.length) }
}

/** 卡片高度：表头 + 字段行 + 内边距（行数下限 1，保证空表也有可点的行高） */
export function cardHeight(rowCount: number): number {
  const rows = Math.max(1, rowCount)
  return SCHEMA_CARD_HEADER_HEIGHT + rows * SCHEMA_FIELD_ROW_HEIGHT + SCHEMA_CARD_PADDING
}

/** 自适应列数：可视宽度能放下几列就放几列（夹在 [1, 6]，未知宽度用 4） */
export function schemaColumnCount(availableWidth?: number): number {
  if (availableWidth == null || !Number.isFinite(availableWidth) || availableWidth <= 0) {
    return SCHEMA_DEFAULT_COLUMNS
  }
  const fit = Math.floor(
    (availableWidth + SCHEMA_CARD_GAP_X) / (SCHEMA_CARD_WIDTH + SCHEMA_CARD_GAP_X),
  )
  return Math.min(SCHEMA_MAX_COLUMNS, Math.max(SCHEMA_MIN_COLUMNS, fit))
}

/** 「适应宽度」的缩放倍率：内容比视口宽才缩小，永不超过 100%（放大交给用户手动） */
export function fitZoomFor(availableWidth?: number, contentWidth?: number): number {
  if (availableWidth == null || contentWidth == null || availableWidth <= 0 || contentWidth <= 0) return 1
  return Math.min(1, Math.max(0.1, availableWidth / contentWidth))
}

/**
 * 计算每张表的分层号。
 *
 * 语义：「引用别人的表」在下层。`layer(t) = 0`（不引用任何表）或 `1 + max(layer(被引用表))`——
 * 于是被引用最多的基础表（如「项目」）落在最上方第 0 层，引用它的「任务」在第 1 层。
 * 环用「至多 n 轮松弛」兜底：超过轮数仍变化的节点按当前值定层，绝不无限循环（I3：
 * 布局必须终止且可复现）。
 */
export function assignLayers(tableIds: number[], edges: LinkGraphEdge[]): Map<number, number> {
  const layers = new Map<number, number>(tableIds.map(id => [id, 0]))
  const outbound = new Map<number, number[]>()
  for (const edge of edges) {
    if (!layers.has(edge.source) || !layers.has(edge.target)) continue
    if (edge.source === edge.target) continue
    const list = outbound.get(edge.source)
    if (list) list.push(edge.target)
    else outbound.set(edge.source, [edge.target])
  }
  // 迭代上限 = 节点数：最长合法链不超过 n-1 跳，再多就是环
  for (let round = 0; round < tableIds.length; round += 1) {
    let changed = false
    for (const id of tableIds) {
      const targets = outbound.get(id)
      if (!targets || targets.length === 0) continue
      const candidate = Math.max(...targets.map(t => layers.get(t) ?? 0)) + 1
      if (candidate > (layers.get(id) ?? 0) && candidate < tableIds.length) {
        layers.set(id, candidate)
        changed = true
      }
    }
    if (!changed) break
  }
  return layers
}

/** 在卡片里找某条关联字段所在的行（找不到返回 undefined，调用方退化到表头中线） */
export function findFieldRow(card: SchemaCardBox, fieldName: string): SchemaFieldRow | undefined {
  return card.rows.find(row => row.field.name === fieldName && row.field.field_type === 'link')
}

/** 缩放是否需要切到关键字段 LOD（低于阈值即收缩） */
export function shouldUseKeyFields(zoom: number): boolean {
  return zoom < SCHEMA_LOD_ZOOM
}

// ── 正交走线 ────────────────────────────────────────────────────────────

function stubFor(laneIndex: number): number {
  const lane = Math.min(Math.max(laneIndex, 0), SCHEMA_LINK_LANE_MAX)
  return SCHEMA_LINK_STUB + lane * SCHEMA_LINK_LANE_GAP
}

/** 去掉重复 / 共线的相邻点：DOM 里少画无用线段，测试断言也更直观 */
function simplify(points: SchemaPoint[]): SchemaPoint[] {
  const out: SchemaPoint[] = []
  for (const point of points) {
    const last = out[out.length - 1]
    if (last && Math.abs(last.x - point.x) < 0.5 && Math.abs(last.y - point.y) < 0.5) continue
    out.push(point)
  }
  return out
}

/** 横向通道的 y：优先落在两张卡片之间的层间隙；纵向重叠时退到上方或下方外侧 */
export function linkChannelY(src: SchemaCardBox, tgt: SchemaCardBox): number {
  const srcTop = src.y
  const srcBottom = src.y + src.height
  const tgtTop = tgt.y
  const tgtBottom = tgt.y + tgt.height
  if (tgtBottom < srcTop) return (tgtBottom + srcTop) / 2
  if (tgtTop > srcBottom) return (srcBottom + tgtTop) / 2
  const above = Math.min(srcTop, tgtTop) - SCHEMA_LINK_CHANNEL_GAP
  if (above >= SCHEMA_CANVAS_PADDING / 2) return above
  return Math.max(srcBottom, tgtBottom) + SCHEMA_LINK_CHANNEL_GAP
}

/**
 * 一条边的正交折线（纯函数）：出线短段 → 纵向主干（列间隙）→ 横向通道（层间隙）
 * → 纵向进线段 → 表头边缘。自关联走「右侧上行 + 顶部折回」，箭头落在表头上边缘。
 */
export function linkPoints(
  src: SchemaCardBox,
  tgt: SchemaCardBox,
  from: SchemaPoint,
  laneIndex = 0,
): SchemaPoint[] {
  const stub = stubFor(laneIndex)
  if (src.table.id === tgt.table.id) {
    const laneX = src.x + src.width + stub
    const overY = Math.max(SCHEMA_CANVAS_PADDING / 2, src.y - SCHEMA_LINK_CHANNEL_GAP)
    const centerX = src.x + src.width / 2
    return simplify([
      from,
      { x: laneX, y: from.y },
      { x: laneX, y: overY },
      { x: centerX, y: overY },
      { x: centerX, y: src.y },
    ])
  }
  const channelY = linkChannelY(src, tgt)
  const outX = src.x + src.width + stub
  // 从目标哪一侧进线：靠近一侧进线，横向段最短（同列时会退化成一条 L 形）
  const approachLeft = tgt.x + tgt.width / 2 < src.x + src.width / 2
  const inX = approachLeft ? tgt.x - stub : tgt.x + tgt.width + stub
  const toX = approachLeft ? tgt.x : tgt.x + tgt.width
  const toY = tgt.y + SCHEMA_CARD_HEADER_HEIGHT / 2
  return simplify([
    from,
    { x: outX, y: from.y },
    { x: outX, y: channelY },
    { x: inX, y: channelY },
    { x: inX, y: toY },
    { x: toX, y: toY },
  ])
}

/** 一组卡片 + 边 → 全部走线（源卡片内按目标位置排序分配主干，结果稳定可复现） */
export function buildLinkLines(cards: Map<number, SchemaCardBox>, edges: LinkGraphEdge[]): SchemaLinkLine[] {
  const bySource = new Map<number, LinkGraphEdge[]>()
  for (const edge of edges) {
    if (!cards.has(edge.source) || !cards.has(edge.target)) continue
    const list = bySource.get(edge.source)
    if (list) list.push(edge)
    else bySource.set(edge.source, [edge])
  }

  const lines: SchemaLinkLine[] = []
  for (const [sourceId, list] of bySource) {
    const sourceCard = cards.get(sourceId)
    if (!sourceCard) continue
    const sorted = [...list].sort((a, b) => {
      const ta = cards.get(a.target)!
      const tb = cards.get(b.target)!
      return ta.y - tb.y || ta.x - tb.x || a.id - b.id
    })
    sorted.forEach((edge, laneIndex) => {
      const targetCard = cards.get(edge.target)!
      const row = findFieldRow(sourceCard, edge.field_name)
      const fromY = row
        ? sourceCard.y +
          SCHEMA_CARD_HEADER_HEIGHT +
          row.index * SCHEMA_FIELD_ROW_HEIGHT +
          SCHEMA_FIELD_ROW_HEIGHT / 2
        : sourceCard.y + SCHEMA_CARD_HEADER_HEIGHT / 2
      const from = { x: sourceCard.x + sourceCard.width, y: fromY }
      const points = linkPoints(sourceCard, targetCard, from, laneIndex)
      lines.push({
        id: edge.id,
        fieldName: edge.field_name,
        cardinality: edge.cardinality ?? '',
        source: edge.source,
        target: edge.target,
        from,
        to: points[points.length - 1] ?? from,
        points,
        laneIndex,
        edge,
        targetState: edge.target_state,
        selfLoop: edge.source === edge.target,
      })
    })
  }
  // 输出顺序按边 id：与边的输入顺序无关，diff / 断言都稳定
  return lines.sort((a, b) => a.id - b.id)
}

/** 关系线的 SVG path：逐拐点 `L`，没有任何曲线段 */
export function schemaLinkPath(line: SchemaLinkLine): string {
  const points = line.points.length >= 2 ? line.points : [line.from, line.to]
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ')
}

/** 线标签位置：取最长一段的中点（横向段略微上移，纵向段略微右移，避免压线） */
export function schemaLinkLabelPosition(line: SchemaLinkLine): { x: number; y: number } {
  const points = line.points.length >= 2 ? line.points : [line.from, line.to]
  let best = { x: points[0]!.x, y: points[0]!.y, horizontal: true }
  let bestLength = -1
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!
    const b = points[index]!
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y)
    if (length > bestLength) {
      bestLength = length
      best = {
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        horizontal: Math.abs(b.x - a.x) >= Math.abs(b.y - a.y),
      }
    }
  }
  return best.horizontal ? { x: best.x, y: best.y - 6 } : { x: best.x + 6, y: best.y }
}

// ── 布局 ────────────────────────────────────────────────────────────────

/** 结构视图布局（纯函数，无随机、无时间依赖） */
export function computeSchemaLayout(
  tables: LinkSchemaTable[],
  edges: LinkGraphEdge[],
  lod: SchemaLod,
  options: SchemaLayoutOptions = {},
): SchemaLayout {
  if (tables.length === 0) return { cards: [], lines: [], width: 0, height: 0 }

  const columns = Math.min(
    SCHEMA_MAX_COLUMNS,
    Math.max(
      SCHEMA_MIN_COLUMNS,
      options.columns ?? schemaColumnCount(options.availableWidth),
    ),
  )
  const collapsed = options.collapsed ?? new Set<number>()
  const ordered = [...tables]
  const layers = assignLayers(
    ordered.map(t => t.id),
    edges,
  )

  // 层内排序：分组名 → 组内原顺序（`ordered` 已是后端给的可读表顺序，稳定可复现）
  const byLayer = new Map<number, LinkSchemaTable[]>()
  for (const table of ordered) {
    const layer = layers.get(table.id) ?? 0
    const bucket = byLayer.get(layer)
    if (bucket) bucket.push(table)
    else byLayer.set(layer, [table])
  }

  const cards: SchemaCardBox[] = []
  const cardsByTable = new Map<number, SchemaCardBox>()
  const layerKeys = [...byLayer.keys()].sort((a, b) => a - b)
  let y = SCHEMA_CANVAS_PADDING
  let maxRowWidth = 0

  for (const layer of layerKeys) {
    const bucket = byLayer.get(layer) ?? []
    const sorted = bucket.sort(
      (a, b) => a.group_name.localeCompare(b.group_name) || ordered.indexOf(a) - ordered.indexOf(b),
    )
    // 行长 = 自适应列数；同一行的高度取该行最高卡片，收起态不会留下空洞
    for (let start = 0; start < sorted.length; start += columns) {
      const rowTables = sorted.slice(start, start + columns)
      const rowCards = rowTables.map((table, index) => {
        const isCollapsed = collapsed.has(table.id)
        const { rows, hiddenRowCount } = isCollapsed
          ? { rows: [] as SchemaFieldRow[], hiddenRowCount: 0 }
          : visibleFieldRows(table, lod)
        const height = isCollapsed ? SCHEMA_CARD_HEADER_HEIGHT : cardHeight(rows.length)
        return {
          table,
          x: SCHEMA_CANVAS_PADDING + index * (SCHEMA_CARD_WIDTH + SCHEMA_CARD_GAP_X),
          y,
          width: SCHEMA_CARD_WIDTH,
          height,
          layer,
          rows,
          hiddenRowCount,
          collapsed: isCollapsed,
        } satisfies SchemaCardBox
      })
      const rowHeight = Math.max(SCHEMA_CARD_HEADER_HEIGHT, ...rowCards.map(card => card.height))
      for (const card of rowCards) {
        cards.push(card)
        cardsByTable.set(card.table.id, card)
        maxRowWidth = Math.max(maxRowWidth, card.x + card.width)
      }
      y += rowHeight + SCHEMA_CARD_GAP_Y
    }
  }

  const lines = buildLinkLines(cardsByTable, edges)
  const width = Math.max(maxRowWidth, SCHEMA_CARD_WIDTH) + SCHEMA_CANVAS_PADDING
  return {
    cards,
    lines,
    width,
    height: Math.max(y - SCHEMA_CARD_GAP_Y, cardHeight(1)) + SCHEMA_CANVAS_PADDING,
  }
}

/** 纯函数形式的坐标平移：拖动卡片后只改这张卡的位置，线随之重算（会话内，不持久化，D11） */
export function moveCard(layout: SchemaLayout, tableId: number, dx: number, dy: number): SchemaLayout {
  const cards = layout.cards.map(card =>
    card.table.id === tableId ? { ...card, x: card.x + dx, y: card.y + dy } : card,
  )
  const byId = new Map(cards.map(card => [card.table.id, card]))
  const lines = buildLinkLines(
    byId,
    layout.lines.map(line => line.edge),
  )
  const width = Math.max(layout.width, ...cards.map(card => card.x + card.width))
  const height = Math.max(layout.height, ...cards.map(card => card.y + card.height))
  return { cards, lines, width, height }
}
