/** 思维导图的「树 ↔ 缩进文本」双向映射（ADR 0243 P0）—— 纯函数，零依赖.
 *
 * 三条硬口径（ADR 0243 I1–I4）：
 *
 * - **I1 正文唯一真相**：这里只做「文本 → 树 → 文本」的纯计算，不持有任何状态；
 *   面板读的写的是同一份 `content`，不存在第二份节点状态。
 * - **I2 围栏边界不可越**：只替换 mindmap 围栏**内部**的行。围栏前的标题、围栏后的
 *   正文、其它围栏（flowchart 等）逐字节不变 —— 因此一律按行定位，**不用正则替换整段**
 *   （正文里可能另有 ```mermaid flowchart 围栏，误伤即丢内容）。
 * - **I3 解析失败不破坏数据**：非法 / 无法解析 → 返回 `null`，调用方降级只读，
 *   **绝不**用解析结果覆盖正文。这是本模块唯一可能毁数据的地方。
 *
 * 层级口径（I4）：缩进单位恒为两个空格，与 ``markdownEdit.ts::INDENT_UNIT``、
 * 与新建骨架 ``docMindmap.ts`` 完全一致 —— 否则同一文件在面板里是两层、在文本里是三层。
 */

/** 缩进单位：两个空格（与 markdownEdit.INDENT_UNIT / docMindmap 骨架同口径） */
const UNIT = '  '

/** 节点形状（Mermaid mindmap 语法）：写回时必须还原，不能把用户的 `((圆))` 抹平成纯文本 */
export type MindShape = 'circle' | 'rounded' | 'square' | 'hexagon' | 'plain'

export interface MindNode {
  /** 稳定 key（面板 / dnd-kit 用）：由路径派生，**不持久化**，每次解析重新生成 */
  id: string
  /** Mermaid 节点 id（`root((x))` 里的 `root`）：用户原文，写回时原样保留 */
  nodeId?: string
  /** 节点文本（已剥离形状标记） */
  text: string
  shape: MindShape
  depth: number
  children: MindNode[]
}

/** 定位到的 mindmap 围栏：正文里围栏内文本的**行区间**（不含围栏行本身） */
export interface MindmapFence {
  /** 围栏内首行的行号（0 起） */
  codeStartLine: number
  /** 围栏内末行的**下一行**行号 */
  codeEndLine: number
  /** 围栏内文本（含缩进，不含尾部换行） */
  code: string
}

/** 面板可发起的编辑操作（ADR 0243 D7：面板只调 applyMindmapEdit，不自己拼文本） */
export type MindmapEdit =
  | { kind: 'set-text'; id: string; text: string }
  | { kind: 'set-shape'; id: string; shape: MindShape }
  | { kind: 'add-child'; id: string }
  | { kind: 'add-sibling'; id: string }
  | { kind: 'remove'; id: string }
  | { kind: 'move'; id: string; targetId: string }
  | { kind: 'indent'; id: string }
  | { kind: 'outdent'; id: string }

// ── 围栏定位（I2：按行，不按正则整段替换） ─────────────────────

const FENCE_OPEN = /^(\s{0,3})(`{3,}|~{3,})\s*([\w-]*)\s*$/
const MINDMAP_LANG = /^(mermaid|mmd)$/i

/**
 * 找到正文里**第一个** mindmap 围栏（`hasMindmapFence` 已判定存在的场景）。
 *
 * 逐行扫描并维护围栏开关：遇到 ```mermaid 且下一非空行是 `mindmap` 才认领；
 * 认领后遇到同长及以上的闭合围栏结束。找不到返回 null。
 */
export function locateMindmapFence(content: string | null | undefined): MindmapFence | null {
  if (!content) return null
  const lines = content.split('\n')
  let open: { char: string; len: number; startLine: number } | null = null

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]

    if (open === null) {
      const m = FENCE_OPEN.exec(line)
      if (!m) continue
      const [, , fence, lang] = m
      // 只关心 mermaid / mmd 围栏；其它语言的围栏整段跳过
      if (!MINDMAP_LANG.test(lang ?? '')) {
        // 跳过这个围栏：找到同长闭合行
        const close = findClose(lines, i + 1, fence[0], fence.length)
        if (close === -1) return null
        i = close
        continue
      }
      // 确认围栏内首个非空行是 mindmap
      const firstCode = firstNonEmpty(lines, i + 1, lines.length)
      if (firstCode === -1) return null
      if (!/^mindmap\s*$/i.test(lines[firstCode].trim())) {
        // 是 mermaid 但不是思维导图（flowchart 等）：整段跳过，继续找下一个
        const close = findClose(lines, i + 1, fence[0], fence.length)
        if (close === -1) return null
        i = close
        continue
      }
      open = { char: fence[0], len: fence.length, startLine: i }
      continue
    }

    // 已认领：找闭合
    if (isCloseOf(line, open.char, open.len)) {
      const codeStartLine = open.startLine + 1
      const codeEndLine = i
      const code = lines.slice(codeStartLine, codeEndLine).join('\n')
      return { codeStartLine, codeEndLine, code }
    }
  }
  return null
}

function isCloseOf(line: string, char: string, len: number): boolean {
  const trimmed = line.trim()
  if (trimmed.length < len) return false
  if (!trimmed.split('').every(ch => ch === char)) return false
  return trimmed.length >= len
}

function findClose(lines: string[], from: number, char: string, len: number): number {
  for (let i = from; i < lines.length; i += 1) {
    if (isCloseOf(lines[i], char, len)) return i
  }
  return -1
}

function firstNonEmpty(lines: string[], from: number, to: number): number {
  for (let i = from; i < to; i += 1) {
    if (lines[i].trim() !== '') return i
  }
  return -1
}

// ── 解析：围栏内文本 → 树（I3：失败一律 null） ─────────────────

interface RawLine {
  depth: number
  text: string
  shape: MindShape
  nodeId?: string
}

/**
 * Mermaid mindmap 的节点写法是 `id[形状](label)` / `id((label))` / `id[label]` …，
 * 也就是**标签可以带前导 id**（`root((x))` = id `root` + 圆节点 `x`）。
 * 这里只关心「标签」：有前导 id 时取括号内文本作为显示名，无 id 时取括号内文本。
 *
 * 顺序即优先级：`((x))` 必须先于 `(x)`，否则圆节点被圆角规则吃掉。
 */
const SHAPE_PATTERNS: { re: RegExp; shape: MindShape }[] = [
  { re: /^([\w\u4e00-\u9fa5_-]*)?\(\((.+)\)\)$/, shape: 'circle' },
  { re: /^([\w\u4e00-\u9fa5_-]*)?\{\{(.+)\}\}$/, shape: 'hexagon' },
  { re: /^([\w\u4e00-\u9fa5_-]*)?\((.+)\)$/, shape: 'rounded' },
  { re: /^([\w\u4e00-\u9fa5_-]*)?\[(.+)\]$/, shape: 'square' },
]

/** 剥离形状标记：`root((x))` → `{text:'x', shape:'circle'}` */
export function splitShape(raw: string): { text: string; shape: MindShape; id?: string } {
  const trimmed = raw.trim()
  for (const { re, shape } of SHAPE_PATTERNS) {
    const m = re.exec(trimmed)
    // 第 1 组是前导 id（可能为空），第 2 组是标签
    if (m) return { text: (m[2] ?? m[1]).trim(), shape, id: m[2] ? m[1] : undefined }
  }
  return { text: trimmed, shape: 'plain' }
}

/** 按形状包裹：序列化时还原用户写的形状标记 */
export function applyShape(text: string, shape: MindShape, nodeId?: string): string {
  const prefix = nodeId ?? ''
  switch (shape) {
    case 'circle':
      return `${prefix}((${text}))`
    case 'rounded':
      return `${prefix}(${text})`
    case 'square':
      return `${prefix}[${text}]`
    case 'hexagon':
      return `${prefix}{{${text}}}`
    default:
      return nodeId ? `${nodeId}[${text}]` : text
  }
}

/**
 * 围栏内文本 → 单根树。任何异常返回 null（I3）。
 *
 * 合法性要求：首行是 `mindmap`；至少一个节点；**只有一个根**（Mermaid 语法限制）；
 * 缩进必须是 UNIT 的正整数倍（多余 / 缺格的缩进视为非法，不猜）。
 */
export function parseMindmapTree(code: string | null | undefined): MindNode | null {
  if (!code) return null
  const lines = code.split('\n')
  const start = firstNonEmpty(lines, 0, lines.length)
  if (start === -1) return null
  if (!/^mindmap\s*$/i.test(lines[start].trim())) return null

  const raws: RawLine[] = []
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]
    const indent = leadingSpaces(line)
    if (line.trim() === '') {
      // 完全没有缩进的空行 = 排版空行，跳过；
      // 只有缩进的空行 = 该层级的**空文本节点**，保留（否则空节点会被吃掉导致层级塌陷）
      if (indent === 0) continue
      if (indent % UNIT.length !== 0) return null
      raws.push({ depth: indent / UNIT.length, text: '', shape: 'plain' })
      continue
    }
    // 注释行（Mermaid 的 `%%`）忽略
    if (/^\s*%%/.test(line)) continue
    if (indent % UNIT.length !== 0) return null
    const depth = indent / UNIT.length
    const { text, shape, id: nodeId } = splitShape(line.slice(indent))
    raws.push({ depth, text, shape, nodeId })
  }

  if (raws.length === 0) return null
  // 根节点允许缩进 0 或 1：Mermaid 官方示例把根缩进两格（`mindmap` 下一行 `  root((x))`），
  // 我们的新建骨架（docMindmap.ts）也照此写。归一化：整体左移到根在 depth 0。
  const minDepth = Math.min(...raws.map(r => r.depth))
  if (minDepth > 1) return null
  for (const raw of raws) raw.depth -= minDepth
  // 不允许第二个根（多根 = 无法渲染，ADR 0243 边界 1）
  if (raws.filter(r => r.depth === 0).length > 1) return null
  if (raws[0].depth !== 0) return null
  // 深度不能跳级（0 → 2 非法）
  for (let i = 1; i < raws.length; i += 1) {
    if (raws[i].depth > raws[i - 1].depth + 1) return null
  }

  const root: MindNode = {
    id: '0',
    nodeId: raws[0].nodeId,
    text: raws[0].text,
    shape: raws[0].shape,
    depth: 0,
    children: [],
  }
  const stack: MindNode[] = [root]
  for (let i = 1; i < raws.length; i += 1) {
    const raw = raws[i]
    while (stack.length > raw.depth) stack.pop()
    if (stack.length !== raw.depth) return null
    const parent = stack[stack.length - 1]
    const node: MindNode = {
      id: `${parent.id}.${parent.children.length}`,
      nodeId: raw.nodeId,
      text: raw.text,
      shape: raw.shape,
      depth: raw.depth,
      children: [],
    }
    parent.children.push(node)
    stack.push(node)
  }
  return root
}

function leadingSpaces(line: string): number {
  let n = 0
  while (n < line.length && line[n] === ' ') n += 1
  return n
}

// ── 序列化：树 → 围栏内文本 ──────────────────────────────

/**
 * 树 → 围栏内文本（含 `mindmap` 首行；缩进 = depth × UNIT）。
 *
 * 形状按 node.shape 还原；**根节点若没有显式形状则不加标记**（保持用户原文）。
 *
 * `directives`（ADR 0256 D2 / I3 + ADR 0258 D6 / I5）：两条指令行
 * `%% cndb:type=…` 与 `%% cndb:theme=…` 都必须**逐字节原样**保留在 `mindmap` 行之后。
 * 任何面板写路径都会经过本函数，若这里不接指令行，用户改一个字节点就会把结构 /
 * 样式丢掉 —— 这是两个 ADR 共同标记的唯一数据丢失风险点。
 *
 * 兼容：仍接受旧签名（单条字符串），按结构指令行处理。
 */
export function serializeMindmapTree(
  root: MindNode,
  directives?: string | MindmapDirectives | null,
): string {
  const out: string[] = ['mindmap']
  // 指令行写在 `mindmap` 之后、节点之前（与解析口径同位置）；结构行在前
  const resolved: MindmapDirectives =
    typeof directives === 'string' || directives === null || directives === undefined
      ? { kind: directives ?? null, theme: null }
      : directives
  if (resolved.kind) out.push(resolved.kind)
  if (resolved.theme) out.push(resolved.theme)
  const walk = (node: MindNode, depth: number) => {
    const label = applyShape(node.text, node.shape, node.nodeId)
    // 根节点缩进一层：Mermaid 官方示例与 docMindmap 骨架都这么写，
    // 保持一致才能让「解析 → 序列化」往返逐字节稳定（否则每次编辑都会重排根缩进）。
    out.push(`${UNIT.repeat(depth + 1)}${label === '' ? '' : label}`)
    for (const child of node.children) walk(child, depth + 1)
  }
  walk(root, 0)
  return out.join('\n')
}

/** 结构指令行正则：只认 `%% cndb:type=…`（可带 dir），其余注释行不碰 */
const KIND_DIRECTIVE_LINE = /^\s*%%\s*cndb:type=[\w-]+(?:\s+dir=[\w-]+)?\s*$/

/** 样式指令行正则：只认 `%% cndb:theme=…`（ADR 0258 D5） */
const THEME_DIRECTIVE_LINE = /^\s*%%\s*cndb:theme=[\w-]+\s*$/

/** 围栏内的两条指令行（ADR 0258 D6）：各自原样、互不覆盖 */
export interface MindmapDirectives {
  /** `%% cndb:type=…`（含可选 dir），无则 null */
  kind: string | null
  /** `%% cndb:theme=…`，无则 null */
  theme: string | null
}

/**
 * 从围栏正文里取出两条指令行（原样，含前导缩进）。
 *
 * 与旧 `readMindmapDirective` 的差别只有「不再只认一条」：结构行与样式行各取
 * **第一条合法**行（ADR 0258 I5）。任一缺失即 `null`。
 */
export function readMindmapDirectives(code: string | null | undefined): MindmapDirectives {
  const result: MindmapDirectives = { kind: null, theme: null }
  if (!code) return result
  for (const line of code.split('\n')) {
    if (result.kind === null && KIND_DIRECTIVE_LINE.test(line)) result.kind = line
    else if (result.theme === null && THEME_DIRECTIVE_LINE.test(line)) result.theme = line
  }
  return result
}

/** 从围栏正文里取出第一条结构指令行（兼容旧调用方；新代码用 `readMindmapDirectives`） */
export function readMindmapDirective(code: string | null | undefined): string | null {
  return readMindmapDirectives(code).kind
}

/**
 * 把**某一条**指令行替换 / 插入为 `directive`（`null` = 删除），另一条逐字节不动。
 *
 * `which` 只决定「改哪一条」：`'kind'` 认 `%% cndb:type=`，`'theme'` 认 `%% cndb:theme=`。
 * 这是 ADR 0258 I5 的唯一实现 —— 切样式不得改动结构行，反之亦然。
 * 其余注释行、节点行、缩进逐字节不变（I2 / I3）。
 */
function applyDirective(code: string, directive: string | null, which: 'kind' | 'theme'): string {
  const matcher = which === 'kind' ? KIND_DIRECTIVE_LINE : THEME_DIRECTIVE_LINE
  const lines = code.split('\n')
  // 找到 `mindmap` 首行位置，指令行紧跟其后
  const headIndex = lines.findIndex(line => /^\s*mindmap\s*$/i.test(line))
  if (headIndex === -1) return code
  const existing = lines.findIndex((line, index) => index > headIndex && matcher.test(line))
  const next = [...lines]
  if (existing !== -1) {
    if (directive === null) next.splice(existing, 1)
    else next[existing] = directive
  } else if (directive !== null) {
    // 插在「已有的另一条指令行」之后，保持两条相邻、**结构行在前**（与解析顺序一致）
    const other = which === 'kind' ? THEME_DIRECTIVE_LINE : KIND_DIRECTIVE_LINE
    const otherIndex = lines.findIndex((line, index) => index > headIndex && other.test(line))
    const insertAt = otherIndex !== -1 ? otherIndex + 1 : headIndex + 1
    next.splice(insertAt, 0, directive)
  }
  return next.join('\n')
}

/** 把围栏正文的**结构**指令行替换 / 插入为 `directive`（`null` = 删除）；样式行不动 */
export function applyMindmapKind(code: string, directive: string | null): string {
  return applyDirective(code, directive, 'kind')
}

/** 把围栏正文的**样式**指令行替换 / 插入为 `directive`（`null` = 删除）；结构行不动 */
export function applyMindmapTheme(code: string, directive: string | null): string {
  return applyDirective(code, directive, 'theme')
}

// ── 树遍历辅助（面板与编辑操作用） ────────────────────────

/** 按 id 找节点 */
export function findNode(root: MindNode, id: string): MindNode | null {
  if (root.id === id) return root
  for (const child of root.children) {
    const hit = findNode(child, id)
    if (hit) return hit
  }
  return null
}

/** 节点的父节点（根返回 null） */
export function findParent(root: MindNode, id: string): MindNode | null {
  for (const child of root.children) {
    if (child.id === id) return root
    const hit = findParent(child, id)
    if (hit) return hit
  }
  return null
}

/** targetId 是否是 id 的子孙（拖拽改父级时挡环，ADR 0243 已知坑 ⑤） */
export function isDescendant(root: MindNode, id: string, targetId: string): boolean {
  const node = findNode(root, id)
  if (!node) return false
  return findNode(node, targetId) !== null
}

/** 重建 id（结构变化后按路径重排，保证 id 稳定可预期） */
function reindex(root: MindNode): MindNode {
  const walk = (node: MindNode, id: string, depth: number): MindNode => ({
    id,
    nodeId: node.nodeId,
    text: node.text,
    shape: node.shape,
    depth,
    children: node.children.map((child, i) => walk(child, `${id}.${i}`, depth + 1)),
  })
  return walk(root, '0', 0)
}

/** 深拷贝（避免编辑时改动调用方的树） */
function clone(root: MindNode): MindNode {
  return {
    id: root.id,
    nodeId: root.nodeId,
    text: root.text,
    shape: root.shape,
    depth: root.depth,
    children: root.children.map(clone),
  }
}

// ── 编辑操作（唯一入口，ADR 0243 D7） ─────────────────────

export interface MindmapEditResult {
  value: string
  changed: boolean
}

/** 空编辑 / 找不到节点 / 非法操作 → changed:false 且 value 与入参**逐字节相同**（I1 / I2 可测形态） */
export function applyMindmapEdit(content: string, edit: MindmapEdit): MindmapEditResult {
  const unchanged: MindmapEditResult = { value: content, changed: false }
  const fence = locateMindmapFence(content)
  if (!fence) return unchanged
  const root = parseMindmapTree(fence.code)
  if (!root) return unchanged // I3：解析失败绝不回写

  const node = clone(root)
  const target = findNode(node, edit.id)
  if (!target) return unchanged

  switch (edit.kind) {
    case 'set-text': {
      target.text = edit.text.replace(/[\r\n]+/g, ' ').trim()
      break
    }
    case 'set-shape': {
      target.shape = edit.shape
      break
    }
    case 'add-child': {
      target.children.push({ id: '', text: '新节点', shape: 'plain', depth: 0, children: [] })
      break
    }
    case 'add-sibling': {
      const parent = findParent(node, edit.id)
      if (!parent) return unchanged // 根节点没有同级（ADR 0243 边界 2）
      const idx = parent.children.findIndex(c => c.id === edit.id)
      parent.children.splice(idx + 1, 0, { id: '', text: '新节点', shape: 'plain', depth: 0, children: [] })
      break
    }
    case 'remove': {
      const parent = findParent(node, edit.id)
      if (!parent) return unchanged // 根节点不可删（ADR 0243 边界 2）
      parent.children = parent.children.filter(c => c.id !== edit.id)
      break
    }
    case 'move': {
      if (edit.id === edit.targetId) return unchanged
      // 拖到自己的子孙上会成环（已知坑 ⑤）
      if (isDescendant(node, edit.id, edit.targetId)) return unchanged
      const anchor = findNode(node, edit.targetId)
      const parent = findParent(node, edit.id)
      if (!anchor || !parent) return unchanged
      parent.children = parent.children.filter(c => c.id !== edit.id)
      // 移动后保持被拖节点的子树；形状与文本不变
      anchor.children.push(target)
      break
    }
    case 'indent': {
      // 与上一个兄弟交换：成为它的最后一个子节点
      const parent = findParent(node, edit.id)
      if (!parent) return unchanged
      const idx = parent.children.findIndex(c => c.id === edit.id)
      if (idx <= 0) return unchanged // 首个子节点无法再缩进
      const prevSibling = parent.children[idx - 1]
      parent.children.splice(idx, 1)
      prevSibling.children.push(target)
      break
    }
    case 'outdent': {
      const parent = findParent(node, edit.id)
      if (!parent) return unchanged
      const grand = findParent(node, parent.id)
      if (!grand) return unchanged // 父节点是根：根的子节点已在最外层
      const idx = parent.children.findIndex(c => c.id === edit.id)
      parent.children.splice(idx, 1)
      const parentIdx = grand.children.findIndex(c => c.id === parent.id)
      grand.children.splice(parentIdx + 1, 0, target)
      break
    }
  }

  // 重建 id + 序列化 + 按行拼回围栏内（I2：围栏外原样）
  // 两条指令行原样带回（ADR 0256 I3 / ADR 0258 I5）：
  // 漏了任一条，「改一个节点文本」就会静默丢掉结构或样式
  const nextCode = serializeMindmapTree(reindex(node), readMindmapDirectives(fence.code))
  if (nextCode === fence.code) return unchanged

  const lines = content.split('\n')
  const rebuilt = [
    ...lines.slice(0, fence.codeStartLine),
    ...nextCode.split('\n'),
    ...lines.slice(fence.codeEndLine),
  ].join('\n')
  return { value: rebuilt, changed: rebuilt !== content }
}

/**
 * 切换类别（ADR 0256 C8 / D7）：独立入口，不走 `MindmapEdit`。
 *
 * 为什么单独一个函数：`applyMindmapEdit` 的所有分支都先 `findNode(edit.id)`，
 * 而「切类别」不是节点操作（现状 #5）。这里只改指令行 + 按行拼回围栏内，
 * **围栏外的正文逐字节不变**（I2）。
 */
export function applyMindmapKindContent(content: string, kind: string, dir?: string | null): MindmapEditResult {
  const fence = locateMindmapFence(content)
  if (!fence) return { value: content, changed: false }
  const directive = kind === 'mindmap' ? null : `%% cndb:type=${kind}${dir ? ` dir=${dir}` : ''}`
  const nextCode = applyMindmapKind(fence.code, directive)
  if (nextCode === fence.code) return { value: content, changed: false }
  const lines = content.split('\n')
  const rebuilt = [
    ...lines.slice(0, fence.codeStartLine),
    ...nextCode.split('\n'),
    ...lines.slice(fence.codeEndLine),
  ].join('\n')
  return { value: rebuilt, changed: rebuilt !== content }
}

/**
 * 切换样式（ADR 0258 D6）：独立入口，只改 `%% cndb:theme=` 行。
 *
 * 与 `applyMindmapKindContent` 严格对称：**结构行与围栏外正文逐字节不变**（I5）。
 */
export function applyMindmapThemeContent(content: string, theme: string | null): MindmapEditResult {
  const fence = locateMindmapFence(content)
  if (!fence) return { value: content, changed: false }
  const directive = theme === null || theme === 'auto' ? null : `%% cndb:theme=${theme}`
  const nextCode = applyMindmapTheme(fence.code, directive)
  if (nextCode === fence.code) return { value: content, changed: false }
  const lines = content.split('\n')
  const rebuilt = [
    ...lines.slice(0, fence.codeStartLine),
    ...nextCode.split('\n'),
    ...lines.slice(fence.codeEndLine),
  ].join('\n')
  return { value: rebuilt, changed: rebuilt !== content }
}

/** 当前正文是否可结构化编辑（供面板门控；等价于「有围栏且能解析」） */
export function canEditMindmap(content: string | null | undefined): boolean {
  const fence = locateMindmapFence(content)
  return fence !== null && parseMindmapTree(fence.code) !== null
}

export { UNIT as MINDMAP_INDENT_UNIT }
