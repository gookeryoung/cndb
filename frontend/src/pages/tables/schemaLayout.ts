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
 * - 层内按「分组 → 原始顺序」排序后网格化，孤立表同样参与（摆在最后一层）。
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
/** 每层最多几列：再宽就得横向滚动，读起来不如多一层 */
export const SCHEMA_LAYER_COLUMNS = 4

export type SchemaLod = 'key' | 'all'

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
  /** 实际渲染的字段行（已按 LOD 与上限裁剪） */
  rows: SchemaFieldRow[]
  /** 因 LOD / 行数上限而未渲染的字段数（卡片底部提示「还有 N 个字段」） */
  hiddenRowCount: number
}

export interface SchemaLinkLine {
  id: number
  fieldName: string
  /** 基数标签（1:1 / 1:N / N:M）；无法推导时为空串 */
  cardinality: string
  source: number
  target: number
  /** 起点（源字段行的右边缘中点）；字段行不可见时退化为卡片右边缘中点 */
  from: { x: number; y: number }
  /** 终点（目标卡片左边缘中点） */
  to: { x: number; y: number }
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

/** 结构视图布局（纯函数，无随机、无时间依赖） */
export function computeSchemaLayout(
  tables: LinkSchemaTable[],
  edges: LinkGraphEdge[],
  lod: SchemaLod,
): SchemaLayout {
  if (tables.length === 0) return { cards: [], lines: [], width: 0, height: 0 }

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
  const yByLayer = new Map<number, number>()
  const cardsByTable = new Map<number, SchemaCardBox>()
  const layerKeys = [...byLayer.keys()].sort((a, b) => a - b)
  let y = 0
  let maxRowWidth = 0

  for (const layer of layerKeys) {
    const bucket = byLayer.get(layer) ?? []
    const sorted = bucket.sort(
      (a, b) => a.group_name.localeCompare(b.group_name) || ordered.indexOf(a) - ordered.indexOf(b),
    )
    yByLayer.set(layer, y)
    let rowHeight = 0
    sorted.forEach((table, index) => {
      const x = (index % SCHEMA_LAYER_COLUMNS) * (SCHEMA_CARD_WIDTH + SCHEMA_CARD_GAP_X)
      const rowOffset = Math.floor(index / SCHEMA_LAYER_COLUMNS)
      const { rows, hiddenRowCount } = visibleFieldRows(table, lod)
      const height = cardHeight(rows.length)
      // 同一层的多行卡片按行累加（先按行分组算高度，再回填 y）
      const cardY = y + rowOffset * (cardHeight(SCHEMA_MAX_VISIBLE_ROWS) + SCHEMA_CARD_GAP_Y)
      const card: SchemaCardBox = {
        table,
        x,
        y: cardY,
        width: SCHEMA_CARD_WIDTH,
        height,
        layer,
        rows,
        hiddenRowCount,
      }
      cards.push(card)
      cardsByTable.set(table.id, card)
      rowHeight = Math.max(rowHeight, cardY + height - y)
      maxRowWidth = Math.max(maxRowWidth, x + SCHEMA_CARD_WIDTH)
    })
    y += (rowHeight || cardHeight(1)) + SCHEMA_CARD_GAP_Y
  }

  const lines: SchemaLinkLine[] = []
  for (const edge of edges) {
    const sourceCard = cardsByTable.get(edge.source)
    const targetCard = cardsByTable.get(edge.target)
    if (!sourceCard || !targetCard) continue
    // 起点对齐到「源字段行」：这就是结构视图与概览视图的关键差异（D5）
    const row = findFieldRow(sourceCard, edge.field_name)
    const fromY = row
      ? sourceCard.y + SCHEMA_CARD_HEADER_HEIGHT + row.index * SCHEMA_FIELD_ROW_HEIGHT + SCHEMA_FIELD_ROW_HEIGHT / 2
      : sourceCard.y + SCHEMA_CARD_HEADER_HEIGHT / 2
    const selfLoop = edge.source === edge.target
    lines.push({
      id: edge.id,
      fieldName: edge.field_name,
      cardinality: edge.cardinality ?? '',
      source: edge.source,
      target: edge.target,
      from: { x: sourceCard.x + sourceCard.width, y: fromY },
      to: {
        x: selfLoop ? sourceCard.x + sourceCard.width : targetCard.x,
        y: selfLoop ? fromY : targetCard.y + SCHEMA_CARD_HEADER_HEIGHT / 2,
      },
      targetState: edge.target_state,
      selfLoop,
    })
  }

  const width = Math.max(maxRowWidth, SCHEMA_CARD_WIDTH)
  return { cards, lines, width, height: Math.max(y - SCHEMA_CARD_GAP_Y, cardHeight(1)) }
}

/** 在卡片里找某条关联字段所在的行（找不到返回 undefined，调用方退化到卡片中点） */
export function findFieldRow(card: SchemaCardBox, fieldName: string): SchemaFieldRow | undefined {
  return card.rows.find(row => row.field.name === fieldName && row.field.field_type === 'link')
}

/** 缩放是否需要切到关键字段 LOD（低于阈值即收缩） */
export function shouldUseKeyFields(zoom: number): boolean {
  return zoom < SCHEMA_LOD_ZOOM
}

/** 关系线的 SVG path：普通边走三次贝塞尔，自关联画右侧小回环 */
export function schemaLinkPath(line: SchemaLinkLine): string {
  const { from, to } = line
  if (line.selfLoop) {
    const bulge = 46
    return `M ${from.x} ${from.y} C ${from.x + bulge} ${from.y - bulge}, ${from.x + bulge} ${from.y + bulge}, ${from.x} ${from.y + 12}`
  }
  const dx = Math.max(40, Math.abs(to.x - from.x) * 0.45)
  return `M ${from.x} ${from.y} C ${from.x + dx} ${from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`
}

/** 线标签位置：三次贝塞尔在 t=0.5 处即两端控制点的中点加权，取近似中点足够 */
export function schemaLinkLabelPosition(line: SchemaLinkLine): { x: number; y: number } {
  if (line.selfLoop) return { x: line.from.x + 52, y: line.from.y }
  return { x: (line.from.x + line.to.x) / 2, y: (line.from.y + line.to.y) / 2 }
}

/** 纯函数形式的坐标平移：拖动卡片后只改这张卡的位置，线随之重算（会话内，不持久化，D11） */
export function moveCard(layout: SchemaLayout, tableId: number, dx: number, dy: number): SchemaLayout {
  const cards = layout.cards.map(card =>
    card.table.id === tableId ? { ...card, x: card.x + dx, y: card.y + dy } : card,
  )
  const byId = new Map(cards.map(card => [card.table.id, card]))
  const lines = layout.lines.map(line => {
    const sourceCard = byId.get(line.source)
    const targetCard = byId.get(line.target)
    if (!sourceCard || !targetCard) return line
    const row = findFieldRow(sourceCard, line.fieldName)
    const fromY = row
      ? sourceCard.y + SCHEMA_CARD_HEADER_HEIGHT + row.index * SCHEMA_FIELD_ROW_HEIGHT + SCHEMA_FIELD_ROW_HEIGHT / 2
      : sourceCard.y + SCHEMA_CARD_HEADER_HEIGHT / 2
    const selfLoop = line.source === line.target
    return {
      ...line,
      from: { x: sourceCard.x + sourceCard.width, y: fromY },
      to: {
        x: selfLoop ? sourceCard.x + sourceCard.width : targetCard.x,
        y: selfLoop ? fromY : targetCard.y + SCHEMA_CARD_HEADER_HEIGHT / 2,
      },
    }
  })
  const width = Math.max(layout.width, ...cards.map(card => card.x + card.width))
  const height = Math.max(layout.height, ...cards.map(card => card.y + card.height))
  return { cards, lines, width, height }
}
