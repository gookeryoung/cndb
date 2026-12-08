/**
 * 思维导图多类别布局（ADR 0256 P0）——**纯函数、零依赖、零 DOM**.
 *
 * 这里是「同一棵树，多种画法」的唯一布局口径（I4）：
 * 算法、常量、取整规则只在本文件与 `services/mindmap/layout.py` 各出现一次，
 * 两份实现由同一批 golden fixtures 对拍、容差 0（差异即缺陷，禁止只改一侧）。
 *
 * 三条必须先理解的口径：
 *
 * 1. **类别只改画法**（I1）：本文件只读 `MindNode` 的文本与层级，绝不改树。
 * 2. **判定单一入口**（I2）：`resolveMindmapKind()` 是唯一读指令行的地方；
 *    未知 / 畸形取值静默回落 `mindmap`，不报错、不改正文。
 * 3. **与字体无关**：节点宽度由字符宽度表推算（全角 13px / 半角 7px），
 *    不读任何字体度量 —— 这是 TS 与 Python 能逐像素对拍的前提。
 *
 * `mindmap`（放射）类别**不在本文件的布局族内**：预览继续走 Mermaid（ADR 0256 D8），
 * 导出走服务端放射布局（`layout.py::_layout_radial`），两侧只承诺内容 / 层级一致。
 */
import type { MindNode } from './mindmapTree'

/** 类别枚举（ADR 0256 D3）：XMind 结构全集减去非树语义项（时间线 / 矩阵 / 多父 DAG） */
export type MindmapKind =
  | 'mindmap'
  | 'balanced'
  | 'logic'
  | 'orgchart'
  | 'tree'
  | 'brace'
  | 'fishbone'

/** `logic` 专属方向；其余类别方向固定，写了也忽略（D4） */
export type MindmapDir = 'lr' | 'td' | 'rl' | 'bu'

/** 解析后的画法：`dir` 只在 `logic` 下有值 */
export interface MindmapStyle {
  kind: MindmapKind
  dir: MindmapDir | null
}

/** 布局结果的一个节点（坐标整数、单位为 px、以整幅图左上角为原点） */
export interface LayoutNode {
  id: string
  /** 节点文本（换行后的逐行，最多 2 行） */
  lines: string[]
  x: number
  y: number
  w: number
  h: number
  /** 层级（0 = 根），装饰与着色用 */
  depth: number
  /** `brace` 括号图的括号装饰标记（只到第 2 层，见边界 5） */
  brace?: boolean
}

/** 连线：折线取点（曲线在布局期折线化，渲染端只画折线） */
export interface LayoutEdge {
  from: string
  to: string
  path: Array<[number, number]>
}

export interface LayoutResult {
  width: number
  height: number
  nodes: LayoutNode[]
  edges: LayoutEdge[]
  /** 触发降级的原因（I6：降级必报，空数组 = 未降级） */
  degraded: string[]
}

// ── 常量表（唯一出处；Python 侧逐条同名） ───────────────────

/** 全角（CJK / 全角标点）字符宽度 */
export const FULL_WIDTH_PX = 13
/** 半角字符宽度 */
export const HALF_WIDTH_PX = 7
/** 节点最小宽度 */
export const NODE_MIN_W = 96
/** 节点最大宽度 */
export const NODE_MAX_W = 240
/** 文本左右内边距 */
export const NODE_PADDING_X = 24
/** 节点基础高度与每行增量 */
export const NODE_BASE_H = 20
export const NODE_LINE_H = 18
/** 每行最多容纳的全角宽度数 */
export const LINE_MAX_FULL_WIDTH = 12
/** 最多 2 行，超出截断 */
export const LINE_MAX = 2
/** 兄弟间距 */
export const SIBLING_GAP = 24
/** 层间距（一级以下） */
export const LAYER_GAP = 64
/** 根到一级的间距 */
export const ROOT_GAP = 72
/** `balanced` 左右两组之间的额外间隙 */
export const BALANCED_GROUP_GAP = 48
/** `fishbone` 肋长 / 肋角 / 子因行距 */
export const FISHBONE_RIB = 120
export const FISHBONE_ANGLE_DEG = 60
export const FISHBONE_CHILD_GAP = 20
/** `fishbone` 一级主因上限（超出并入「其它」肋） */
export const FISHBONE_MAX_RIBS = 6
/** 规模上限（ADR 0256 D9）：超出即降级，不画不可读的图 */
export const LIMIT_NODES = 300
export const LIMIT_DEPTH = 6

/** 取整口径（I4）：`floor(x + 0.5)`。**禁止**用 Python 的 `round()`（银行家舍入） */
export function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5)
}

// ── 判定入口（I2） ──────────────────────────────────────

const KIND_SET: readonly MindmapKind[] = [
  'mindmap',
  'balanced',
  'logic',
  'orgchart',
  'tree',
  'brace',
  'fishbone',
]
const DIR_SET: readonly MindmapDir[] = ['lr', 'td', 'rl', 'bu']

/** 指令行：`%% cndb:type=<id>[ dir=<lr|td|rl|bu>]`（ADR 0256 D2） */
const DIRECTIVE_RE = /^\s*%%\s*cndb:type=([\w-]+)(?:\s+dir=([\w-]+))?\s*$/

/**
 * 从围栏正文解析画法（I2：唯一入口）。
 *
 * 容错口径（ADR 0256 §1）：取**第一条合法**指令行；未知 id 视为不存在（继续找下一行）；
 * 未知 `dir` 回落 `lr`；非 `logic` 类别的 `dir` 一律丢弃（方向固定）。
 */
export function resolveMindmapKind(code: string | null | undefined): MindmapStyle {
  const fallback: MindmapStyle = { kind: 'mindmap', dir: null }
  if (!code) return fallback
  for (const line of code.split('\n')) {
    const match = DIRECTIVE_RE.exec(line)
    if (!match) continue
    const kind = match[1].toLowerCase() as MindmapKind
    if (!KIND_SET.includes(kind)) continue // 未知 id：不是合法指令行，继续
    if (kind !== 'logic') return { kind, dir: null }
    const dir = (match[2] ?? '').toLowerCase() as MindmapDir
    return { kind, dir: DIR_SET.includes(dir) ? dir : 'lr' }
  }
  return fallback
}

// ── 文本度量与换行（确定性：不读字体） ────────────────────

/** 单字符宽度：全角 13 / 半角 7（与 Python 侧 `char_width` 逐值一致） */
export function charWidth(ch: string): number {
  const code = ch.codePointAt(0) ?? 0
  if (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1f64f) ||
    (code >= 0x1f900 && code <= 0x1f9ff)
  ) {
    return FULL_WIDTH_PX
  }
  return HALF_WIDTH_PX
}

/** 字符串像素宽度（逐字符累加） */
export function textWidth(text: string): number {
  let total = 0
  for (const ch of text) total += charWidth(ch)
  return total
}

/** 单行可容纳的像素宽度：12 个全角 */
const LINE_LIMIT_PX = LINE_MAX_FULL_WIDTH * FULL_WIDTH_PX

/** 按宽度切行（确定性：只在字符边界切，不做断词） */
function wrapText(text: string): string[] {
  const chars = Array.from(text)
  const lines: string[] = []
  let current = ''
  let width = 0
  for (const ch of chars) {
    const w = charWidth(ch)
    if (width + w > LINE_LIMIT_PX && current !== '') {
      lines.push(current)
      current = ''
      width = 0
    }
    current += ch
    width += w
  }
  lines.push(current)
  if (lines.length <= LINE_MAX) return lines
  const kept = lines.slice(0, LINE_MAX)
  // 两行都截：末行补省略号并回退到能放下的长度
  const ellipsis = '…'
  let last = kept[LINE_MAX - 1]
  while (last !== '' && textWidth(last) + charWidth(ellipsis) > LINE_LIMIT_PX) {
    last = Array.from(last).slice(0, -1).join('')
  }
  kept[LINE_MAX - 1] = last + ellipsis
  return kept
}

/** 节点盒子尺寸（w 夹取 / h 随行数） */
export function measureNode(text: string): { w: number; h: number; lines: string[] } {
  const lines = wrapText(text)
  const widest = Math.max(...lines.map(textWidth), 0)
  const w = Math.min(NODE_MAX_W, Math.max(NODE_MIN_W, widest + NODE_PADDING_X))
  const h = NODE_BASE_H + NODE_LINE_H * lines.length
  return { w, h, lines }
}

// ── 布局：tidy-tree（orgchart / logic / tree / brace 共用） ──

/** 布局朝向：`sibling` 是兄弟展开轴，`depth` 是层级推进轴 */
interface Axes {
  sibling: 'x' | 'y'
  depth: 'x' | 'y'
  /** 层级推进方向（+1 = 正向，-1 = 反向） */
  sign: 1 | -1
}

function axesFor(dir: MindmapDir): Axes {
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

/** 盒子在兄弟轴上的占位尺寸 */
function siblingSize(node: { w: number; h: number }, axes: Axes): number {
  return axes.sibling === 'x' ? node.w : node.h
}

/** 盒子在层级轴上的占位尺寸 */
function depthSize(node: { w: number; h: number }, axes: Axes): number {
  return axes.depth === 'x' ? node.w : node.h
}

type Draft = { id: string; lines: string[]; w: number; h: number; depth: number; x: number; y: number }

/** 预处理：整棵树换成带尺寸的草稿节点（顺序 = DFS 原文顺序） */
function draftTree(root: MindNode): {
  drafts: Draft[]
  byId: Map<string, Draft>
  kids: Map<string, string[]>
} {
  const drafts: Draft[] = []
  const byId = new Map<string, Draft>()
  const kids = new Map<string, string[]>()
  const walk = (node: MindNode, depth: number) => {
    const { w, h, lines } = measureNode(node.text)
    const draft: Draft = { id: node.id, lines, w, h, depth, x: 0, y: 0 }
    drafts.push(draft)
    byId.set(node.id, draft)
    kids.set(
      node.id,
      node.children.map(child => child.id),
    )
    for (const child of node.children) walk(child, depth + 1)
  }
  walk(root, 0)
  return { drafts, byId, kids }
}

/**
 * 后序累加叶子位置 + 父取子中点（ADR 0256 §2 tidy-tree 族）。
 *
 * 两遍：第一遍自底向上算每棵子树在兄弟轴上的**占位长度**（子节点之和 + 间距），
 * 第二遍自顶向下按占位把子节点排开、父节点落在子节点中点。
 * 不做线程优化 —— 规模上限 300 节点内足够，且确定性更好对拍。
 */
function tidyTree(
  rootId: string,
  byId: Map<string, Draft>,
  kids: Map<string, string[]>,
  axes: Axes,
): void {
  const extent = new Map<string, number>()

  const measureExtent = (id: string): number => {
    const node = byId.get(id) as Draft
    const children = kids.get(id) ?? []
    const own = siblingSize(node, axes)
    if (children.length === 0) {
      extent.set(id, own)
      return own
    }
    let sum = 0
    for (const child of children) sum += measureExtent(child)
    sum += SIBLING_GAP * (children.length - 1)
    const total = Math.max(own, sum)
    extent.set(id, total)
    return total
  }
  measureExtent(rootId)

  const place = (id: string, siblingStart: number, depthPos: number) => {
    const node = byId.get(id) as Draft
    const children = kids.get(id) ?? []
    const own = extent.get(id) ?? siblingSize(node, axes)
    // 自身在兄弟轴上居中于自己的占位区间
    const siblingPos = siblingStart + (own - siblingSize(node, axes)) / 2
    if (axes.depth === 'x') {
      node.x = depthPos
      node.y = siblingPos
    } else {
      node.x = siblingPos
      node.y = depthPos
    }
    if (children.length === 0) return
    const gap = node.depth === 0 ? ROOT_GAP : LAYER_GAP
    const nextDepth = depthPos + axes.sign * (depthSize(node, axes) + gap)
    let total = 0
    for (const child of children) total += extent.get(child) ?? 0
    total += SIBLING_GAP * (children.length - 1)
    let cursor = siblingStart + (own - total) / 2
    for (const child of children) {
      place(child, cursor, nextDepth)
      cursor += (extent.get(child) ?? 0) + SIBLING_GAP
    }
  }

  place(rootId, 0, 0)
}

/** 去掉相邻重复点（父子在层级轴上对齐时折点会退化，重复点让渲染端画零长线段） */
function dedupe(points: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (const point of points) {
    const last = out[out.length - 1]
    if (last && last[0] === point[0] && last[1] === point[1]) continue
    out.push(point)
  }
  return out
}

/** 折线：父节点在兄弟轴上的中点 → 子节点中点，两级折（正交观感） */
function orthogonalPath(parent: Draft, child: Draft, axes: Axes): Array<[number, number]> {
  const ps = axes.sibling === 'x' ? parent.x + parent.w / 2 : parent.y + parent.h / 2
  const cs = axes.sibling === 'x' ? child.x + child.w / 2 : child.y + child.h / 2
  const pd =
    axes.depth === 'x'
      ? axes.sign > 0
        ? parent.x + parent.w
        : parent.x
      : axes.sign > 0
        ? parent.y + parent.h
        : parent.y
  const cd =
    axes.depth === 'x'
      ? axes.sign > 0
        ? child.x
        : child.x + child.w
      : axes.sign > 0
        ? child.y
        : child.y + child.h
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

/** 二次贝塞尔折线化（8 段，ADR 0256 §2 balanced 族） */
function bezierPath(from: Draft, to: Draft, ctrl: [number, number]): Array<[number, number]> {
  const x0 = from.x + from.w / 2
  const y0 = from.y + from.h / 2
  const x2 = to.x + to.w / 2
  const y2 = to.y + to.h / 2
  const points: Array<[number, number]> = []
  for (let i = 0; i <= 8; i += 1) {
    const t = i / 8
    const mt = 1 - t
    const x = mt * mt * x0 + 2 * mt * t * ctrl[0] + t * t * x2
    const y = mt * mt * y0 + 2 * mt * t * ctrl[1] + t * t * y2
    points.push([x, y])
  }
  return dedupe(points)
}

// ── 各布局族 ────────────────────────────────────────────

/** 统计节点数与最大深度（降级判定用） */
function statTree(root: MindNode): { count: number; depth: number } {
  let count = 0
  let depth = 0
  const walk = (node: MindNode, d: number) => {
    count += 1
    depth = Math.max(depth, d)
    for (const child of node.children) walk(child, d + 1)
  }
  walk(root, 0)
  return { count, depth }
}

/** `orgchart` / `tree` / `brace` / `logic`：单一 tidy-tree */
function layoutTidy(root: MindNode, dir: MindmapDir, kind: MindmapKind): LayoutResult {
  const axes = axesFor(dir)
  const { drafts, byId, kids } = draftTree(root)
  tidyTree(root.id, byId, kids, axes)
  const edges: LayoutEdge[] = []
  for (const draft of drafts) {
    for (const childId of kids.get(draft.id) ?? []) {
      const child = byId.get(childId) as Draft
      edges.push({ from: draft.id, to: childId, path: orthogonalPath(draft, child, axes) })
    }
  }
  const result = normalize(drafts, edges)
  if (kind === 'brace') decorateBrace(result, drafts)
  return result
}

/** `brace` 装饰：只给第 1–2 层加括号（叠到 3 层会重叠，ADR 0256 §4 边界 5） */
function decorateBrace(result: LayoutResult, drafts: Draft[]): void {
  for (const draft of drafts) {
    if (draft.depth >= 2) continue
    const node = result.nodes.find(n => n.id === draft.id)
    if (node) node.brace = true
  }
}

/**
 * `balanced`：一级子节点按序**偶数右 / 奇数左**分组，各组横向 tidy-tree（ADR 0256 §2）。
 *
 * 两组的兄弟轴都是 y（上下展开），层级轴都是 x：右组 `+1`、左组 `-1`。
 * 组内每一级仍用 tidy-tree 的占位算法，只是入口不是「单棵树」而是「一组子树」。
 */
function layoutBalanced(root: MindNode): LayoutResult {
  const { drafts, byId, kids } = draftTree(root)
  const right = root.children.filter((_, i) => i % 2 === 0)
  const left = root.children.filter((_, i) => i % 2 === 1)

  const rootDraft = byId.get(root.id) as Draft
  rootDraft.x = -rootDraft.w / 2
  rootDraft.y = -rootDraft.h / 2

  const edges: LayoutEdge[] = []
  const placed = new Set<string>([root.id])

  /** 一组子树沿 y 居中排开；`sign` 决定 x 推进方向 */
  const layoutGroup = (children: MindNode[], sign: 1 | -1) => {
    if (children.length === 0) return
    const axes: Axes = { sibling: 'y', depth: 'x', sign }
    const extent = new Map<string, number>()
    const measureExtent = (id: string): number => {
      const node = byId.get(id) as Draft
      const grand = kids.get(id) ?? []
      const own = siblingSize(node, axes)
      if (grand.length === 0) {
        extent.set(id, own)
        return own
      }
      let sum = 0
      for (const child of grand) sum += measureExtent(child)
      sum += SIBLING_GAP * (grand.length - 1)
      const total = Math.max(own, sum)
      extent.set(id, total)
      return total
    }
    let span = 0
    for (const child of children) span += measureExtent(child.id)
    span += SIBLING_GAP * (children.length - 1)

    // 层级轴起点：组的第一个节点紧邻根节点外侧
    const depthStart =
      sign > 0 ? rootDraft.x + rootDraft.w + BALANCED_GROUP_GAP : rootDraft.x - BALANCED_GROUP_GAP

    const placeSubtree = (id: string, siblingStart: number, depthPos: number) => {
      const node = byId.get(id) as Draft
      const grand = kids.get(id) ?? []
      const own = extent.get(id) ?? siblingSize(node, axes)
      const siblingPos = siblingStart + (own - siblingSize(node, axes)) / 2
      // 层级轴：正向时左边缘对齐 depthPos；反向时右边缘对齐 depthPos
      node.x = sign > 0 ? depthPos : depthPos - node.w
      node.y = siblingPos
      placed.add(id)
      if (grand.length === 0) return
      const nextDepth = sign > 0 ? depthPos + node.w + LAYER_GAP : depthPos - node.w - LAYER_GAP
      let total = 0
      for (const childId of grand) total += extent.get(childId) ?? 0
      total += SIBLING_GAP * (grand.length - 1)
      let cursor = siblingStart + (own - total) / 2
      for (const childId of grand) {
        placeSubtree(childId, cursor, nextDepth)
        cursor += (extent.get(childId) ?? 0) + SIBLING_GAP
      }
    }

    let cursor = -span / 2
    for (const child of children) {
      placeSubtree(child.id, cursor, depthStart)
      cursor += (extent.get(child.id) ?? 0) + SIBLING_GAP
      placed.add(child.id)
      // 根 → 一级：二次贝塞尔折线化（8 段）
      const childDraft = byId.get(child.id) as Draft
      const rootCx = rootDraft.x + rootDraft.w / 2
      const rootCy = rootDraft.y + rootDraft.h / 2
      const childCx = childDraft.x + childDraft.w / 2
      edges.push({
        from: root.id,
        to: child.id,
        path: bezierPath(rootDraft, childDraft, [(rootCx + childCx) / 2, rootCy]),
      })
      // 子树内部的连线：与 tidy-tree 同口径的正交折线
      const walk = (parentId: string) => {
        for (const childId of kids.get(parentId) ?? []) {
          const parent = byId.get(parentId) as Draft
          const grand = byId.get(childId) as Draft
          edges.push({ from: parentId, to: childId, path: orthogonalPath(parent, grand, axes) })
          walk(childId)
        }
      }
      walk(child.id)
    }
  }

  layoutGroup(right, 1)
  layoutGroup(left, -1)

  const ordered = drafts.filter(draft => placed.has(draft.id))
  return normalize(ordered, edges)
}

/**
 * `fishbone`：脊线水平，一级主因交替上下 60° 斜肋，二级子因沿肋平行排布（ADR 0256 §2）。
 *
 * 坐标口径：**根节点中心恒在原点**，脊线从原点向 +x 延伸；第 i 条肋在脊线上
 * `slotX` 处出发，沿 60° 斜出去 `FISHBONE_RIB`。这样「根 → 肋」的连线天然是
 * 「沿脊线走一段再折出肋」的 L 形，不需要额外画脊线图元。
 */
function layoutFishbone(root: MindNode): LayoutResult {
  const drafts: Draft[] = []
  const edges: LayoutEdge[] = []
  const degraded: string[] = []

  const rootMeasure = measureNode(root.text)
  drafts.push({
    id: root.id,
    lines: rootMeasure.lines,
    w: rootMeasure.w,
    h: rootMeasure.h,
    depth: 0,
    x: -rootMeasure.w / 2,
    y: -rootMeasure.h / 2,
  })

  // 一级主因：超过 6 个并入「其它」肋（不丢内容，§4 边界 4）
  let ribs = root.children
  if (ribs.length > FISHBONE_MAX_RIBS) {
    degraded.push('fishbone-ribs')
    ribs = ribs.slice(0, FISHBONE_MAX_RIBS)
  }

  const ribStep = FISHBONE_RIB * 1.6
  const ribRad = (FISHBONE_ANGLE_DEG * Math.PI) / 180
  const dxRib = Math.cos(ribRad) * FISHBONE_RIB
  const dyRib = Math.sin(ribRad) * FISHBONE_RIB

  ribs.forEach((rib, index) => {
    // 交替上下：偶数向 -y、奇数向 +y
    const sign = index % 2 === 0 ? -1 : 1
    const slotX = ribStep * (index + 0.5)
    const measure = measureNode(rib.text)
    const tipX = slotX + dxRib
    const tipY = sign * dyRib
    drafts.push({
      id: rib.id,
      lines: measure.lines,
      w: measure.w,
      h: measure.h,
      depth: 1,
      x: tipX - measure.w / 2,
      y: tipY - measure.h / 2,
    })
    // 沿脊线走一段再折出肋
    edges.push({
      from: root.id,
      to: rib.id,
      path: dedupe([
        [0, 0],
        [slotX, 0],
        [tipX, tipY],
      ]),
    })

    // 二级子因沿肋平行排布；三级及以上不布局，只统计并触发降级
    rib.children.forEach((child, childIndex) => {
      const childMeasure = measureNode(child.text)
      const offset = (childIndex + 1) * FISHBONE_CHILD_GAP
      const attachX = slotX + dxRib * 0.5
      const attachY = sign * dyRib * 0.5 + sign * offset
      drafts.push({
        id: child.id,
        lines: childMeasure.lines,
        w: childMeasure.w,
        h: childMeasure.h,
        depth: 2,
        x: attachX + FISHBONE_CHILD_GAP - childMeasure.w / 2,
        y: attachY - childMeasure.h / 2,
      })
      edges.push({
        from: rib.id,
        to: child.id,
        path: dedupe([
          [slotX + dxRib, sign * dyRib],
          [attachX, attachY],
        ]),
      })
      if (child.children.length > 0) degraded.push('fishbone-depth')
    })
  })

  return { ...normalize(drafts, edges), degraded }
}

/** 归一化：整体平移到非负象限 + 取整（roundHalfUp） */
function normalize(drafts: Draft[], edges: LayoutEdge[]): LayoutResult {
  const minX = Math.min(...drafts.map(d => d.x))
  const minY = Math.min(...drafts.map(d => d.y))
  const dx = -minX
  const dy = -minY
  const nodes: LayoutNode[] = drafts.map(draft => ({
    id: draft.id,
    lines: draft.lines,
    x: roundHalfUp(draft.x + dx),
    y: roundHalfUp(draft.y + dy),
    w: roundHalfUp(draft.w),
    h: roundHalfUp(draft.h),
    depth: draft.depth,
  }))
  const width = roundHalfUp(Math.max(...drafts.map(d => d.x + d.w)) + dx)
  const height = roundHalfUp(Math.max(...drafts.map(d => d.y + d.h)) + dy)
  return {
    width: Math.max(width, NODE_MIN_W),
    height: Math.max(height, NODE_BASE_H),
    nodes,
    edges: edges.map(edge => ({
      from: edge.from,
      to: edge.to,
      path: edge.path.map(([x, y]) => [roundHalfUp(x + dx), roundHalfUp(y + dy)] as [number, number]),
    })),
    degraded: [],
  }
}

/**
 * 布局唯一入口（ADR 0256 §2）：`mindmap` 类别不走这里（预览走 Mermaid，导出走服务端放射）。
 *
 * 返回 `degraded` 非空表示发生过降级（I6：调用方必须提示 / 在导出响应头标记）。
 */
export function layoutMindmap(
  root: MindNode,
  style: MindmapStyle,
  _opts: { maxWidth?: number } = {},
): LayoutResult {
  const { count, depth } = statTree(root)
  if (count > LIMIT_NODES || depth > LIMIT_DEPTH) {
    return {
      width: 0,
      height: 0,
      nodes: [],
      edges: [],
      degraded: [count > LIMIT_NODES ? 'too-many-nodes' : 'too-deep'],
    }
  }

  switch (style.kind) {
    case 'balanced':
      return layoutBalanced(root)
    case 'fishbone': {
      const result = layoutFishbone(root)
      // 肋深超限按 `tree` 重排（需求方已接受，ADR 0256 D9）
      if (result.degraded.includes('fishbone-depth')) {
        const fallback = layoutTidy(root, 'td', 'tree')
        return { ...fallback, degraded: ['fishbone-depth'] }
      }
      return result
    }
    case 'logic':
      return layoutTidy(root, style.dir ?? 'lr', 'logic')
    case 'orgchart':
      return layoutTidy(root, 'td', 'orgchart')
    case 'tree':
      return layoutTidy(root, 'td', 'tree')
    case 'brace':
      return layoutTidy(root, 'td', 'brace')
    default:
      // `mindmap`（放射）不在本文件的布局族内：预览走 Mermaid、导出走服务端放射
      return { width: 0, height: 0, nodes: [], edges: [], degraded: [] }
  }
}

/** 类别 → 中文名（面板与帮助文案共用一份） */
export const MINDMAP_KIND_LABELS: Record<MindmapKind, string> = {
  mindmap: '思维导图',
  balanced: '平衡图',
  logic: '逻辑图',
  orgchart: '组织结构图',
  tree: '树状图',
  brace: '括号图',
  fishbone: '鱼骨图',
}
