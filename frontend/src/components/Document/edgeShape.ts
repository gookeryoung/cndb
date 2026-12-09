/**
 * 思维导图连线线形（ADR 0259 P0 / P1）——**纯函数、零依赖、零 DOM**.
 *
 * 为什么有这一层：线形此前被写死在**布局期**（tidy-tree 的正交折线、balanced 的
 * 二次贝塞尔、fishbone 的斜肋），于是「换线形」只能改布局 —— 那会直接违反
 * H123（样式不碰几何）与 ADR 0256 I1（布局 fixtures 容差 0）。本模块把「画线」
 * 从布局产物里拆出来，改成渲染期的一次纯函数重塑：
 *
 * - 布局一行不改，`LayoutResult` 逐字节相等（I1）；
 * - 线形只在这里定义，前端与 Python 导出各一份、同一批 fixture 对拍容差 0（I2）；
 * - `auto`（`lineShape = null`）按结构取线形，结果与升级前逐点一致（I3）；
 * - 同一输入恒产出同一输出：无随机、无时间、无字体度量（I4）。
 *
 * 锚点口径（与 ADR 0259 §2 一致）：
 * - `elbow` / `rounded`：取**节点盒边界**，公式与布局 `orthogonalPath` 完全同源；
 * - `curve` / `straight`：取布局 `edge.path` 的**首末点**（tidy-tree 是盒边界、
 *   balanced 是盒中心 —— 保持与现状一致）。
 */
import type { LayoutEdge, LayoutNode, MindmapDir, MindmapKind } from './mindmapLayout'
import type { MindmapLineShape, MindmapPaint } from './mindmapTheme'

/** 线形或「原生走线」（`fishbone` 用后者，D6 / I5） */
export type ResolvedLineShape = MindmapLineShape | 'native'

/** 线宽夹取区间（标尺口径，改动要先改 ADR 0259 D7 / C9） */
export const LINE_WIDTH_MIN = 1.0
export const LINE_WIDTH_MAX = 2.4

/** 箭头尺寸（px）：长 8 / 半宽 3.5 */
export const ARROW_LENGTH = 8
export const ARROW_HALF_WIDTH = 3.5

/** 曲线折线段数（8 段 → 9 点，与布局 `bezierPath` 同口径） */
const CURVE_SEGMENTS = 8
/** 圆角折线段数（4 段） */
const ROUND_SEGMENTS = 4

/** 重塑后的连线：折线点 + 可选箭头三角形 */
export interface ShapedEdge {
  from: string
  to: string
  path: Array<[number, number]>
  /** 箭头的三个顶点（仅在 `arrow === 'end'` 且路径非退化时存在） */
  arrowHead?: Array<[number, number]>
}

/** 重塑上下文（只影响画法，不参与节点布局） */
export interface EdgeShapeContext {
  kind: MindmapKind
  dir: MindmapDir | null
  lineWidth: number
  arrow: 'none' | 'end'
  cornerRadius: number
}

/** 取整口径：与布局 `roundHalfUp` 同值（`floor(x + 0.5)`，不是银行家舍入） */
export function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5)
}

/** 线宽夹取：非有限值回落 1.4（主题预设之外的兜底），越界夹到 [1.0, 2.4] */
export function clampLineWidth(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return 1.4
  return Math.min(LINE_WIDTH_MAX, Math.max(LINE_WIDTH_MIN, value))
}

/**
 * 线形判定（唯一入口，I3 / I5）。
 *
 * 顺序：`fishbone` 原生 → 主题显式值 → 按结构兜底。
 * 「按结构兜底」必须与升级前的实际走线一致，否则 `auto` 会改变观感。
 */
export function resolveLineShape(kind: MindmapKind, paint: MindmapPaint): ResolvedLineShape {
  if (kind === 'fishbone') return 'native'
  // `null` / `undefined` 都算「未指定」（主题表容错，不因缺字段报错）
  if (paint.lineShape != null) return paint.lineShape
  if (kind === 'balanced') return 'curve'
  if (kind === 'mindmap') return 'straight'
  return 'elbow'
}

/**
 * 结构 → **有效方向**（D5 的前提）。
 *
 * 布局里 `orgchart` / `tree` / `brace` 一律走 `td`、`logic` 走 `dir ?? 'lr'`，
 * 其余（balanced / mindmap）按 `lr` 处理。重塑必须用同一个有效方向，否则
 * `elbow` 复现不出布局折线（`axesFor(null)` 与 `axesFor('td')` 的轴完全不同）。
 */
export function effectiveDir(kind: MindmapKind, dir: MindmapDir | null): MindmapDir | null {
  switch (kind) {
    case 'orgchart':
    case 'tree':
    case 'brace':
      return 'td'
    case 'logic':
      return dir ?? 'lr'
    default:
      return null
  }
}

/** 布局朝向（与 `mindmapLayout.ts::axesFor` 同名同值，D5） */
function axesFor(dir: MindmapDir | null): { sibling: 'x' | 'y'; depth: 'x' | 'y'; sign: 1 | -1 } {
  switch (dir) {
    case 'td':
      return { sibling: 'x', depth: 'y', sign: 1 }
    case 'bu':
      return { sibling: 'x', depth: 'y', sign: -1 }
    case 'rl':
      return { sibling: 'y', depth: 'x', sign: -1 }
    default:
      return { sibling: 'y', depth: 'x', sign: 1 }
  }
}

/** 去掉相邻重复点（轴对齐时折点会退化） */
function dedupe(points: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (const point of points) {
    const last = out[out.length - 1]
    if (last && last[0] === point[0] && last[1] === point[1]) continue
    out.push(point)
  }
  return out
}

/**
 * `elbow`：按布局同一套盒边界公式重算 4 点。
 *
 * 对 tidy-tree 族（orgchart / logic / tree / brace）这与 `LayoutResult.edges[].path`
 * **完全相等** —— fixture 里有一条专门断言这件事（I2 / I3 的关键）。
 */
function elbowPath(
  from: LayoutNode,
  to: LayoutNode,
  dir: MindmapDir | null,
): Array<[number, number]> {
  const axes = axesFor(dir)
  const ps = axes.sibling === 'x' ? from.x + from.w / 2 : from.y + from.h / 2
  const cs = axes.sibling === 'x' ? to.x + to.w / 2 : to.y + to.h / 2
  const pd =
    axes.depth === 'x'
      ? axes.sign > 0
        ? from.x + from.w
        : from.x
      : axes.sign > 0
        ? from.y + from.h
        : from.y
  const cd =
    axes.depth === 'x'
      ? axes.sign > 0
        ? to.x
        : to.x + to.w
      : axes.sign > 0
        ? to.y
        : to.y + to.h
  const mid = (pd + cd) / 2
  if (axes.depth === 'x') {
    return dedupe([
      [pd, ps],
      [mid, ps],
      [mid, cs],
      [cd, cs],
    ])
  }
  return dedupe([
    [ps, pd],
    [ps, mid],
    [cs, mid],
    [cs, cd],
  ])
}

/** `straight`：两端锚点直连 */
function straightPath(anchorA: [number, number], anchorB: [number, number]): Array<[number, number]> {
  return dedupe([anchorA, anchorB])
}

/**
 * `curve`：二次贝塞尔折线化 8 段（9 点）。
 *
 * 主轴取**层级轴**（`axesFor(dir).depth`）：主轴为 x 时控制点 `C = (mid, A.y)`，
 * 为 y 时 `C = (A.x, mid)`。这与布局 `bezierPath` 的控制点口径一致，因此
 * balanced（`auto` → `curve`）能逐点重建现状。
 */
function curvePath(
  anchorA: [number, number],
  anchorB: [number, number],
  dir: MindmapDir | null,
): Array<[number, number]> {
  const axes = axesFor(dir)
  const [ax, ay] = anchorA
  const [bx, by] = anchorB
  const ctrl: [number, number] =
    axes.depth === 'x' ? [(ax + bx) / 2, ay] : [ax, (ay + by) / 2]
  const points: Array<[number, number]> = []
  for (let index = 0; index <= CURVE_SEGMENTS; index += 1) {
    const t = index / CURVE_SEGMENTS
    const mt = 1 - t
    points.push([
      mt * mt * ax + 2 * mt * t * ctrl[0] + t * t * bx,
      mt * mt * ay + 2 * mt * t * ctrl[1] + t * t * by,
    ])
  }
  return dedupe(points)
}

/** 在 p0→p1 方向上从 p0 出发走 `distance`（`distance` 允许超过段长，调用方已夹取） */
function moveToward(
  p0: [number, number],
  p1: [number, number],
  distance: number,
): [number, number] {
  const dx = p1[0] - p0[0]
  const dy = p1[1] - p0[1]
  const length = Math.hypot(dx, dy)
  if (length === 0) return [p0[0], p0[1]]
  return [p0[0] + (dx / length) * distance, p0[1] + (dy / length) * distance]
}

/** 段长 */
function segLength(p0: [number, number], p1: [number, number]): number {
  return Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
}

/**
 * `rounded`：先算 `elbow` 的折线，再把每个**内角**替换为圆弧（折线化 4 段）。
 *
 * 半径 `r = min(cornerRadius, 相邻两段较短者 / 2)`，保证圆弧不吞掉整段；
 * `cornerRadius = 0` 退化为 `elbow`（§4 边界 4）。两端点不动。
 */
function roundedPath(
  elbow: Array<[number, number]>,
  cornerRadius: number,
): Array<[number, number]> {
  if (elbow.length < 3 || cornerRadius <= 0) return elbow
  const out: Array<[number, number]> = [elbow[0]]
  for (let index = 1; index < elbow.length - 1; index += 1) {
    const prev = elbow[index - 1]
    const corner = elbow[index]
    const next = elbow[index + 1]
    const r = Math.min(
      cornerRadius,
      segLength(prev, corner) / 2,
      segLength(corner, next) / 2,
    )
    if (r <= 0) {
      out.push(corner)
      continue
    }
    const start = moveToward(corner, prev, r)
    const end = moveToward(corner, next, r)
    out.push([roundHalfUp(start[0]), roundHalfUp(start[1])])
    // 二次贝塞尔近似圆弧：控制点就是原折点
    for (let step = 1; step <= ROUND_SEGMENTS; step += 1) {
      const t = step / ROUND_SEGMENTS
      const mt = 1 - t
      out.push([
        roundHalfUp(mt * mt * start[0] + 2 * mt * t * corner[0] + t * t * end[0]),
        roundHalfUp(mt * mt * start[1] + 2 * mt * t * corner[1] + t * t * end[1]),
      ])
    }
  }
  out.push(elbow[elbow.length - 1])
  return dedupe(out)
}

/**
 * 箭头三角形（D8：SVG `<polygon>` / 导出 `Prim(kind="path", fill=…)`，零新依赖）。
 *
 * 方向取末两点的方向；退化路径（点数 < 2 或长度为 0）返回 `undefined`（不画箭头）。
 */
function arrowHeadFor(path: Array<[number, number]>): Array<[number, number]> | undefined {
  if (path.length < 2) return undefined
  const tip = path[path.length - 1]
  const prev = path[path.length - 2]
  const dx = tip[0] - prev[0]
  const dy = tip[1] - prev[1]
  const length = Math.hypot(dx, dy)
  if (length === 0) return undefined
  const ux = dx / length
  const uy = dy / length
  // 法向
  const nx = -uy
  const ny = ux
  const baseX = tip[0] - ux * ARROW_LENGTH
  const baseY = tip[1] - uy * ARROW_LENGTH
  return [
    [roundHalfUp(tip[0]), roundHalfUp(tip[1])],
    [roundHalfUp(baseX + nx * ARROW_HALF_WIDTH), roundHalfUp(baseY + ny * ARROW_HALF_WIDTH)],
    [roundHalfUp(baseX - nx * ARROW_HALF_WIDTH), roundHalfUp(baseY - ny * ARROW_HALF_WIDTH)],
  ]
}

/**
 * 重塑全部连线（唯一入口，I4）。
 *
 * `shape === 'native'` 时原样返回布局点（只补箭头 / 线宽这类不碰几何的项），
 * 这是 `fishbone` 的例外口径（I5）。
 */
export function shapeEdges(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  shape: ResolvedLineShape,
  ctx: EdgeShapeContext,
): ShapedEdge[] {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const arrow = ctx.arrow === 'end'
  // 重塑与布局必须共用同一个有效方向（D5），否则 elbow 重建会翻轴
  const dir = effectiveDir(ctx.kind, ctx.dir)

  return edges.map(edge => {
    const points: Array<[number, number]> =
      shape === 'native'
        ? dedupe(edge.path.map(([x, y]) => [x, y] as [number, number]))
        : (() => {
            const from = byId.get(edge.from)
            const to = byId.get(edge.to)
            const anchorA: [number, number] = [edge.path[0]?.[0] ?? 0, edge.path[0]?.[1] ?? 0]
            const lastPoint = edge.path[edge.path.length - 1]
            const anchorB: [number, number] = [lastPoint?.[0] ?? 0, lastPoint?.[1] ?? 0]
            if (shape === 'straight') return straightPath(anchorA, anchorB)
            if (shape === 'curve') return curvePath(anchorA, anchorB, dir)
            // elbow / rounded 需要两端节点盒；缺节点时退回布局点（不猜）
            if (!from || !to) return dedupe(edge.path.map(([x, y]) => [x, y] as [number, number]))
            const elbow = elbowPath(from, to, dir)
            if (shape === 'rounded') return roundedPath(elbow, ctx.cornerRadius)
            return elbow
          })()

    const rounded = points.map(([x, y]) => [roundHalfUp(x), roundHalfUp(y)] as [number, number])
    const result: ShapedEdge = { from: edge.from, to: edge.to, path: rounded }
    if (arrow) {
      const head = arrowHeadFor(rounded)
      if (head) result.arrowHead = head
    }
    return result
  })
}

/** 折线 → SVG `d`（渲染端与测试共用，避免两处拼串规则漂移） */
export function pathData(points: Array<[number, number]>): string {
  if (points.length === 0) return ''
  const [first, ...rest] = points
  return `M${first[0]} ${first[1]}${rest.map(([x, y]) => ` L${x} ${y}`).join('')}`
}

/** 箭头三角形 → SVG `points` 属性 */
export function polygonPoints(head: Array<[number, number]>): string {
  return head.map(([x, y]) => `${x},${y}`).join(' ')
}
