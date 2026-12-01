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
/** 卡片字段区最多显示多少行；再多的收成一行「还有 N 个字段」的提示（卡片内**不滚动**） */
export const SCHEMA_MAX_VISIBLE_ROWS = 14
/** 「还有 N 个字段」提示行的高度：计入卡片高度，否则字段区会溢出出滚动条 */
export const SCHEMA_CARD_MORE_HEIGHT = 18
/** LOD 阈值：缩放低于该倍率时只画关键字段（对齐 Salesforce「Show only key fields」） */
export const SCHEMA_LOD_ZOOM = 0.6
/** 画布留白：给自关联回环、左侧进线（`target.x - stub`）留出正坐标空间 */
export const SCHEMA_CANVAS_PADDING = 32
/** 列数上限：再宽就得横向滚动，读起来不如多一层 */
export const SCHEMA_MAX_COLUMNS = 6
export const SCHEMA_MIN_COLUMNS = 1
/** 两侧都没有可用宽度时（首帧 / 单测）的默认列数，与改造前保持一致 */
export const SCHEMA_DEFAULT_COLUMNS = 4
/** 出线水平短段长度；同一走廊的多条纵向段按车道序号递增，避免叠在一条线上 */
export const SCHEMA_LINK_STUB = 18
export const SCHEMA_LINK_LANE_GAP = 5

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
  /** 所在行（同一行卡片等高摆放）的上下边界：横向走线只允许落在行间隙里 */
  rowTop: number
  rowBottom: number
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
  /** 进线侧的车道序号（目标卡片）：同样用于错开纵向段 */
  inLaneIndex: number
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

/**
 * 卡片高度：表头 + 字段行 + 内边距 + 可选的「还有 N 个字段」提示行。
 *
 * 提示行必须计入高度：卡片字段区**不再滚动**（要求「数据表面板不出现滚动条」），
 * 高度算小了就会把最后一行 / 提示行裁掉，算大了就白留一段空白。
 */
export function cardHeight(rowCount: number, hasMore = false): number {
  const rows = Math.max(1, rowCount)
  return (
    SCHEMA_CARD_HEADER_HEIGHT +
    rows * SCHEMA_FIELD_ROW_HEIGHT +
    SCHEMA_CARD_PADDING +
    (hasMore ? SCHEMA_CARD_MORE_HEIGHT : 0)
  )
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
//
// 走线模型（对齐 MySQL Workbench / dbdiagram 的 ERD 走线）：
//
//   源卡片 ─①出线短段─→ ②纵向主干（列间隙里的专用车道）
//                          ↓
//                        ③横向走廊（行间隙里的专用车道）
//                          ↓
//                        ④纵向进线段 → ⑤进线短段 → 目标表头
//
// 三条硬约束，缺一就会出现「拐弯处交叉 / 线叠在一起」：
//
// 1. **横向段只落在行间隙里**：若把走廊取成「两张卡片之间的整段空白」，跨多行的边
//    会得到一条几百像素高的带，横向段于是穿过中间若干行卡片的卡体；
// 2. **同一条走廊里的纵向段必须分车道**：按 y 区间做区间图着色（区间重叠的才分到
//    不同车道），于是同一条列间隙里再多的线也只是并排，不会叠成一条；
// 3. **同一条走廊里的横向段同理**：按 x 区间着色。
//
// 车道序号只由几何排序决定（带 edge id 兜底），因此布局仍逐坐标可复现（I3）。

/** 出线 / 进线在哪一侧：-1 = 卡片左侧，1 = 卡片右侧 */
type LinkSide = -1 | 1

/** 卡片所在列（按 x 反推） */
export function columnIndexOf(card: SchemaCardBox): number {
  return Math.round((card.x - SCHEMA_CANVAS_PADDING) / (SCHEMA_CARD_WIDTH + SCHEMA_CARD_GAP_X))
}

/**
 * 走廊里「除出线短段之外」还能排几条车道的横向余量。
 *
 * 最外列的**外侧**走廊只有画布留白（32px）可用，不能按列间隙（72px）算，
 * 否则纵向段会跑到画布外、被滚动容器裁掉。
 */
function corridorSpan(card: SchemaCardBox, side: LinkSide, columns: number): number {
  const column = columnIndexOf(card)
  const outerLeft = side < 0 && column === 0
  const outerRight = side > 0 && column >= columns - 1
  const available = outerLeft || outerRight ? SCHEMA_CANVAS_PADDING : SCHEMA_CARD_GAP_X
  return Math.max(6, available - SCHEMA_LINK_STUB - 6)
}

/** 走廊内第 `lane` 条车道的 x：从卡片边缘向外递增，车道多时间距自动收窄 */
function corridorX(
  card: SchemaCardBox,
  side: LinkSide,
  lane: number,
  laneCount: number,
  columns: number,
): number {
  const span = corridorSpan(card, side, columns)
  const spacing = laneCount > 1 ? Math.min(SCHEMA_LINK_LANE_GAP, span / (laneCount - 1)) : 0
  const offset = SCHEMA_LINK_STUB + lane * spacing
  return side > 0 ? card.x + card.width + offset : card.x - offset
}

/**
 * 区间分车道：**跨度小的先占内圈车道**（lane 0 最贴卡片），跨度大的被挤到外圈。
 *
 * 为什么不是「按起点排序 + 首条空闲车道」：那样先出现的区间（往往正是**包住**别人的
 * 大跨度区间）会占掉内圈，于是内圈那条线的横向短段必须从卡片边缘一路穿过外圈所有
 * 纵向段 —— 拐弯处的交叉几乎都来自这里。反过来让小跨度区间贴卡片，大跨度区间在外，
 * 每个区间的两端都落在别人的纵向段之外，交叉自然消失（区间嵌套是干净的 laminar 解）。
 *
 * 车道序号只由跨度 + edge id 决定，因此结果仍逐坐标可复现（I3）。
 */
function packLanes<T>(
  items: T[],
  start: (item: T) => number,
  end: (item: T) => number,
  id: (item: T) => number,
): Map<number, number> {
  const sorted = [...items].sort(
    (a, b) => Math.abs(end(a) - start(a)) - Math.abs(end(b) - start(b)) || id(a) - id(b),
  )
  const lanes = new Map<number, number>()
  const occupancy: { from: number; to: number }[][] = []
  const overlaps = (lane: number, from: number, to: number): boolean =>
    occupancy[lane]!.some(span => Math.min(span.to, to) - Math.max(span.from, from) > 0.5)
  for (const item of sorted) {
    const from = Math.min(start(item), end(item))
    const to = Math.max(start(item), end(item))
    let lane = 0
    while (lane < occupancy.length && overlaps(lane, from, to)) lane += 1
    if (lane === occupancy.length) occupancy.push([])
    occupancy[lane]!.push({ from, to })
    lanes.set(id(item), lane)
  }
  return lanes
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

/**
 * 一条边要用的横向走廊：与**源卡片相邻**的那条行间隙（目标在上方取上方间隙，
 * 在下方取下方间隙；同一行横向相邻时优先上方，最上一行退到下方）。
 *
 * 走廊按「物理 y」归一键：上一行的「下方间隙」与下一行的「上方间隙」是同一条带，
 * 用不同键会给同一条带算两套车道，横向段照样重叠。
 */
export function linkChannelBand(
  src: SchemaCardBox,
  tgt: SchemaCardBox,
): { top: number; bottom: number; key: string } {
  const gap = SCHEMA_CARD_GAP_Y
  const above = { top: src.rowTop - gap, bottom: src.rowTop, key: `gap:${src.rowTop - gap}` }
  const below = { top: src.rowBottom, bottom: src.rowBottom + gap, key: `gap:${src.rowBottom}` }
  if (tgt.rowBottom <= src.rowTop) return above
  if (tgt.rowTop >= src.rowBottom) return below
  if (src.rowTop - gap >= SCHEMA_CANVAS_PADDING / 2) return above
  return below
}

/** 横向通道的 y：走廊中线（供外部复用与测试断言） */
export function linkChannelY(src: SchemaCardBox, tgt: SchemaCardBox): number {
  const band = linkChannelBand(src, tgt)
  return (band.top + band.bottom) / 2
}

/**
 * 出线方向：朝目标所在列。同列时走**列外侧**（第 0 列走左侧留白，其余走右侧）——
 * 同列边若也挤列间走廊，它的长纵向段会横穿所有跨列边的横向段。
 */
function exitSide(src: SchemaCardBox, tgt: SchemaCardBox): LinkSide {
  const srcCx = src.x + src.width / 2
  const tgtCx = tgt.x + tgt.width / 2
  if (Math.abs(srcCx - tgtCx) < 1) return columnIndexOf(src) === 0 ? -1 : 1
  return tgtCx < srcCx ? -1 : 1
}

/** 进线方向：从朝向源头的那一侧进入表头（同列时与出线同侧） */
function entrySide(src: SchemaCardBox, tgt: SchemaCardBox, outSide: LinkSide): LinkSide {
  const srcCx = src.x + src.width / 2
  const tgtCx = tgt.x + tgt.width / 2
  if (Math.abs(srcCx - tgtCx) < 1) return outSide
  return tgtCx > srcCx ? -1 : 1
}

/**
 * 一条边的正交折线（纯函数，供自关联与外部复用）：出线短段 → 纵向主干 → 横向走廊
 * → 纵向进线段 → 表头边缘。自关联走「右侧上行 + 顶部折回」，箭头落在表头上边缘。
 */
export function linkPoints(
  src: SchemaCardBox,
  tgt: SchemaCardBox,
  from: SchemaPoint,
  laneIndex = 0,
  channelY = linkChannelY(src, tgt),
  inLaneIndex = laneIndex,
): SchemaPoint[] {
  const offset = (lane: number) => SCHEMA_LINK_STUB + lane * SCHEMA_LINK_LANE_GAP
  if (src.table.id === tgt.table.id) {
    const laneX = src.x + src.width + offset(laneIndex)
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
  const outSide = exitSide(src, tgt)
  const inSide = entrySide(src, tgt, outSide)
  const outX = outSide > 0 ? src.x + src.width + offset(laneIndex) : src.x - offset(laneIndex)
  const inX = inSide < 0 ? tgt.x - offset(inLaneIndex) : tgt.x + tgt.width + offset(inLaneIndex)
  const toX = inSide < 0 ? tgt.x : tgt.x + tgt.width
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

/** 走廊带内第 `lane` 条横向车道的 y：n 条在 n+1 个空档上均匀摊开，首尾不贴边 */
function bandYCopy(band: { top: number; bottom: number }, lane: number, span: number): number {
  return band.top + ((lane + 1) / (span + 1)) * (band.bottom - band.top)
}

/** 一条边的走线意图（分车道之前） */
interface LinkRoute {
  edge: LinkGraphEdge
  fromCard: SchemaCardBox
  toCard: SchemaCardBox
  outSide: LinkSide
  inSide: LinkSide
  band: { top: number; bottom: number; key: string }
  fromY: number
  toY: number
  outCorridor: string
  inCorridor: string
  selfLoop: boolean
}

/** 源端 y：关联字段所在行中线；字段行不可见（收起 / LOD / 类型筛选）时退化为表头中线 */
function sourceAnchorY(card: SchemaCardBox, fieldName: string): number {
  const row = findFieldRow(card, fieldName)
  return row
    ? card.y + SCHEMA_CARD_HEADER_HEIGHT + row.index * SCHEMA_FIELD_ROW_HEIGHT + SCHEMA_FIELD_ROW_HEIGHT / 2
    : card.y + SCHEMA_CARD_HEADER_HEIGHT / 2
}

/**
 * 一组卡片 + 边 → 全部走线（结果稳定可复现）。
 *
 * 两趟：先给所有纵向段 / 横向段分车道（区间图着色，重叠才分车），再按车道算坐标。
 * 分两趟是必要的：纵向车道决定横向段的 x 区间，横向段的 y 又依赖走廊车道数。
 */
export function buildLinkLines(
  cards: Map<number, SchemaCardBox>,
  edges: LinkGraphEdge[],
): SchemaLinkLine[] {
  const routed = edges.filter(edge => cards.has(edge.source) && cards.has(edge.target))
  /** 实际列数（由卡片 x 反推）：最外列要按画布留白宽度排车道 */
  const columns = cards.size > 0 ? Math.max(...[...cards.values()].map(columnIndexOf)) + 1 : 1
  // 边 id 排序作为一切分配的基准：与输入顺序无关，diff / 断言都稳定
  routed.sort((a, b) => a.id - b.id)

  const routes: LinkRoute[] = routed.map(edge => {
    const fromCard = cards.get(edge.source)!
    const toCard = cards.get(edge.target)!
    const selfLoop = edge.source === edge.target
    const outSide = selfLoop ? 1 : exitSide(fromCard, toCard)
    const inSide = selfLoop ? 1 : entrySide(fromCard, toCard, outSide)
    return {
      edge,
      fromCard,
      toCard,
      outSide,
      inSide,
      band: linkChannelBand(fromCard, toCard),
      fromY: selfLoop
        ? fromCard.y + SCHEMA_CARD_HEADER_HEIGHT / 2
        : sourceAnchorY(fromCard, edge.field_name),
      toY: toCard.y + SCHEMA_CARD_HEADER_HEIGHT / 2,
      outCorridor: `${columnIndexOf(fromCard)}:${outSide}`,
      inCorridor: `${columnIndexOf(toCard)}:${inSide}`,
      selfLoop,
    }
  })

  // ① 车道分配：纵向段按 y 区间、横向段按 x 区间各自区间图着色。两者互为输入
  //   （横向段的 x 区间取决于纵向车道，纵向段的 y 区间取决于横向车道），所以迭代
  //   收敛：先给一个稳定的初值，再重算两轮——输入相同则结果相同，可复现。
  interface VerticalRun {
    key: number
    corridor: string
    y1: number
    y2: number
    /** 进线段优先占内侧车道：进线段末端要横切回卡片边缘，车道越靠内，被它横切的
     *  纵向段越少；出线段则让到外侧。 */
    role: 'out' | 'in'
  }
  interface HorizontalRun {
    key: number
    band: string
    x1: number
    x2: number
  }

  const bandYOf = new Map<number, number>(
    routes.map(route => [route.edge.id, (route.band.top + route.band.bottom) / 2]),
  )
  let verticalLanes = new Map<string, number>()
  let verticalSpan = new Map<string, number>()
  let horizontalLanes = new Map<string, number>()
  let horizontalSpan = new Map<string, number>()

  const verticalXOf = (route: LinkRoute, role: 'out' | 'in'): number => {
    const corridor = role === 'out' ? route.outCorridor : route.inCorridor
    const card = role === 'out' ? route.fromCard : route.toCard
    const side = role === 'out' ? route.outSide : route.inSide
    const key = route.edge.id * 2 + (role === 'out' ? 0 : 1)
    return corridorX(
      card,
      side,
      verticalLanes.get(`${corridor}#${key}`) ?? 0,
      verticalSpan.get(corridor) ?? 1,
      columns,
    )
  }

  // 迭代到不动点：两套车道的 y / x 区间互相依赖，固定 3 轮会残留「同车道却重叠」
  // 的纵向段（表现为两条线画在同一条 x 上）。收敛判据是全量键值相等，最多 8 轮兜底。
  for (let round = 0; round < 8; round += 1) {
    const before = `${serialize(verticalLanes)}|${serialize(horizontalLanes)}`

    // 横向段（依赖纵向车道 → x 区间）
    const horizontals: HorizontalRun[] = []
    for (const route of routes) {
      if (route.selfLoop) continue
      const x1 = verticalXOf(route, 'out')
      const x2 = verticalXOf(route, 'in')
      horizontals.push({
        key: route.edge.id,
        band: route.band.key,
        x1: Math.min(x1, x2),
        x2: Math.max(x1, x2),
      })
    }
    horizontalLanes = new Map<string, number>()
    horizontalSpan = new Map<string, number>()
    for (const [band, list] of groupBy(horizontals, run => run.band)) {
      const lanes = packLanes(list, run => run.x1, run => run.x2, run => run.key)
      for (const [key, lane] of lanes) horizontalLanes.set(`${band}#${key}`, lane)
      horizontalSpan.set(band, Math.max(0, ...lanes.values()) + 1)
    }
    // 横向段的 y 由车道决定（同一条带里均匀摊开，不叠在一条线上）
    for (const route of routes) {
      if (route.selfLoop) continue
      const lane = horizontalLanes.get(`${route.band.key}#${route.edge.id}`) ?? 0
      const span = horizontalSpan.get(route.band.key) ?? 1
      bandYOf.set(
        route.edge.id,
        bandYCopy(route.band, lane, span),
      )
    }
    // 纵向段（依赖横向车道 → y 区间）
    const verticals: VerticalRun[] = []
    for (const route of routes) {
      if (route.selfLoop) continue
      const bandY = bandYOf.get(route.edge.id) ?? (route.band.top + route.band.bottom) / 2
      verticals.push({ key: route.edge.id * 2, corridor: route.outCorridor, y1: route.fromY, y2: bandY, role: 'out' })
      verticals.push({ key: route.edge.id * 2 + 1, corridor: route.inCorridor, y1: bandY, y2: route.toY, role: 'in' })
    }
    verticalLanes = new Map<string, number>()
    verticalSpan = new Map<string, number>()
    for (const [corridor, list] of groupBy(verticals, run => run.corridor)) {
      const lanes = packLanes(
        list,
        run => Math.min(run.y1, run.y2),
        run => Math.max(run.y1, run.y2),
        run => run.key,
      )
      for (const [key, lane] of lanes) verticalLanes.set(`${corridor}#${key}`, lane)
      verticalSpan.set(corridor, Math.max(0, ...lanes.values()) + 1)
    }
    if (round > 0 && before === `${serialize(verticalLanes)}|${serialize(horizontalLanes)}`) break
  }

  const lines: SchemaLinkLine[] = []
  for (const route of routes) {
    const fromX = route.selfLoop || route.outSide > 0 ? route.fromCard.x + route.fromCard.width : route.fromCard.x
    const from = { x: fromX, y: route.fromY }
    let points: SchemaPoint[]
    if (route.selfLoop) {
      points = linkPoints(route.fromCard, route.toCard, from)
    } else {
      const bandY = bandYOf.get(route.edge.id) ?? (route.band.top + route.band.bottom) / 2
      const outX = verticalXOf(route, 'out')
      const inX = verticalXOf(route, 'in')
      const toX = route.inSide < 0 ? route.toCard.x : route.toCard.x + route.toCard.width
      points = simplify([
        from,
        { x: outX, y: from.y },
        { x: outX, y: bandY },
        { x: inX, y: bandY },
        { x: inX, y: route.toY },
        { x: toX, y: route.toY },
      ])
    }
    lines.push({
      id: route.edge.id,
      fieldName: route.edge.field_name,
      cardinality: route.edge.cardinality ?? '',
      source: route.edge.source,
      target: route.edge.target,
      from,
      to: points[points.length - 1] ?? from,
      points,
      laneIndex: verticalLanes.get(`${route.outCorridor}#${route.edge.id * 2}`) ?? 0,
      inLaneIndex: verticalLanes.get(`${route.inCorridor}#${route.edge.id * 2 + 1}`) ?? 0,
      edge: route.edge,
      targetState: route.edge.target_state,
      selfLoop: route.selfLoop,
    })
  }
  // 输出顺序按边 id：与边的输入顺序无关，diff / 断言都稳定
  return lines.sort((a, b) => a.id - b.id)
}

/** 车道表序列化（仅用于收敛判断，键排序保证可比） */
function serialize(lanes: Map<string, number>): string {
  return [...lanes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).join(',')
}

/** 按 key 分组（保持首次出现顺序，结果确定） */
function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const k = key(item)
    const list = groups.get(k)
    if (list) list.push(item)
    else groups.set(k, [item])
  }
  return groups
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
        const height = isCollapsed
          ? SCHEMA_CARD_HEADER_HEIGHT
          : cardHeight(rows.length, hiddenRowCount > 0)
        return {
          table,
          x: SCHEMA_CANVAS_PADDING + index * (SCHEMA_CARD_WIDTH + SCHEMA_CARD_GAP_X),
          y,
          width: SCHEMA_CARD_WIDTH,
          height,
          layer,
          rowTop: y,
          rowBottom: y,
          rows,
          hiddenRowCount,
          collapsed: isCollapsed,
        } satisfies SchemaCardBox
      })
      const rowHeight = Math.max(SCHEMA_CARD_HEADER_HEIGHT, ...rowCards.map(card => card.height))
      for (const card of rowCards) {
        card.rowBottom = y + rowHeight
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
