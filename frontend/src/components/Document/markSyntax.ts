/** Markdown 高亮标记 `==文本==` —— 单一解析（需求 0247 / ADR 0247 I1）.
 *
 * 为什么单独一个模块：同一语法要在三处生效（查看态渲染、实时编辑器装饰、docx / pdf 导出）。
 * 三处各写一份正则必然漂移（`codeHighlight.ts` 已经确立了「同一词法一个模块」的范式），
 * 所以区间判定只在这里做，其余消费方只负责「按区间切文本 + 套样式」。
 *
 * 语法口径（ADR 0247 D1 / D8）：
 * - 定界符 `==` 不得与相邻的 `=` 连写（`a===b` / `====` 不匹配），但可以紧跟正文；
 * - 内容不允许以空白开头 / 结尾（`== x ==` 不匹配），也不允许为空；
 * - 未闭合的 `==x` 保持原文 —— 流式输入必然出现半截标记，吞字符会让正文「凭空消失」；
 * - 围栏代码块与行内代码内的 `==` 一律视为字面量（I2）。
 */

/** 一处高亮：`from`/`to` 含定界符，`innerFrom`/`innerTo` 是可见内容 */
export interface MarkRange {
  /** 起始 `=` 的下标（含） */
  from: number
  /** 结束 `=` 之后的下标（不含） */
  to: number
  /** 内容起始下标（含） */
  innerFrom: number
  /** 内容结束下标（不含） */
  innerTo: number
}

/** 行首 / 行尾围栏（``` 或 ~~~，允许前导空格） */
const FENCE_RE = /^\s{0,3}(```|~~~)/
/** 行内代码：`` `…` `` 与 ```` ``…`` ````（不跨行） */
const INLINE_CODE_RE = /``[^`\n]+``|`[^`\n]+`/g
/** 单行内的 `==高亮==`（边界口径见模块注释） */
const MARK_RE = /(?<!=)==(?=\S)(.+?)(?<=\S)==(?!=)/g

/** 把一行里落在行内代码区间内的下标标出来（`==` 判定前排除） */
function inlineCodeRanges(line: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  INLINE_CODE_RE.lastIndex = 0
  for (const match of line.matchAll(INLINE_CODE_RE)) {
    ranges.push([match.index, match.index + match[0].length])
  }
  return ranges
}

/** 单行内的全部高亮区间（不含换行；行内代码内的 `==` 被跳过） */
export function parseMarksInLine(line: string): MarkRange[] {
  if (!line.includes('==')) return []
  const codes = inlineCodeRanges(line)
  const inCode = (pos: number) => codes.some(([start, end]) => pos >= start && pos < end)
  const ranges: MarkRange[] = []
  MARK_RE.lastIndex = 0
  for (const match of line.matchAll(MARK_RE)) {
    const from = match.index
    const to = from + match[0].length
    // 定界符起点落在行内代码里 → 不是高亮
    if (inCode(from) || inCode(to - 1)) continue
    ranges.push({
      from,
      to,
      innerFrom: from + 2,
      innerTo: to - 2,
    })
  }
  return ranges
}

/** 整篇正文的高亮区间（按正文偏移；围栏代码块内整体跳过） */
export function parseMarks(text: string): MarkRange[] {
  if (!text.includes('==')) return []
  const ranges: MarkRange[] = []
  let offset = 0
  let inFence = false
  for (const line of text.split('\n')) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence
      offset += line.length + 1
      continue
    }
    if (!inFence) {
      for (const range of parseMarksInLine(line)) {
        ranges.push({
          from: range.from + offset,
          to: range.to + offset,
          innerFrom: range.innerFrom + offset,
          innerTo: range.innerTo + offset,
        })
      }
    }
    offset += line.length + 1
  }
  return ranges
}

/**
 * 把一段文本按高亮区间切成「文本 / 高亮内容」交替的片段（供 React 与 widget 渲染）。
 *
 * 与 `parseMarksInLine` 的区别：这里吃的是**单段文本**（已由调用方保证不含围栏），
 * 返回的片段只保留可见内容，定界符被吃掉。
 */
export function splitMarksInLine(line: string): Array<{ text: string; marked: boolean }> {
  const ranges = parseMarksInLine(line)
  if (ranges.length === 0) return line ? [{ text: line, marked: false }] : []
  const parts: Array<{ text: string; marked: boolean }> = []
  let cursor = 0
  for (const range of ranges) {
    if (range.from > cursor) parts.push({ text: line.slice(cursor, range.from), marked: false })
    parts.push({ text: line.slice(range.innerFrom, range.innerTo), marked: true })
    cursor = range.to
  }
  if (cursor < line.length) parts.push({ text: line.slice(cursor), marked: false })
  return parts
}

// ── 查看态渲染（rehype 插件）─────────────────────────────

/** hast 节点最小形状（与 findHighlight 共用口径，避免新增类型依赖） */
export interface MarkHastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: MarkHastNode[]
}

/** 高亮节点统一类名（样式见 index.css 的 `.doc-md-preview` 段） */
export const MARK_CLASS = 'cn-md-mark'
/** 高亮节点 testid（测试与调试定位用） */
export const MARK_TESTID = 'doc-md-mark'

/** 不参与高亮的子树（代码已由 codeHighlight 着色，`==` 也是字面量） */
const SKIP_TAGS = new Set(['pre', 'code'])

/** 文本节点 → 「文本 / `<mark class="cn-md-mark">`」序列 */
export function splitMarkText(text: string): MarkHastNode[] {
  return splitMarksInLine(text).map(part =>
    part.marked
      ? {
        type: 'element',
        tagName: 'mark',
        properties: { className: [MARK_CLASS], 'data-testid': MARK_TESTID },
        children: [{ type: 'text', value: part.text }],
      }
      : { type: 'text', value: part.text },
  )
}

/** 递归改写 hast：文本节点里的 `==x==` 包成 `mark`（原地修改 children） */
export function markTree(node: MarkHastNode): MarkHastNode {
  const children = node.children
  if (!children || children.length === 0) return node
  const next: MarkHastNode[] = []
  for (const child of children) {
    if (child.type === 'element' && child.tagName && SKIP_TAGS.has(child.tagName)) {
      next.push(child)
      continue
    }
    if (child.type === 'text' && typeof child.value === 'string' && child.value.includes('==')) {
      next.push(...splitMarkText(child.value))
      continue
    }
    markTree(child)
    next.push(child)
  }
  node.children = next
  return node
}

/** rehype 插件：把 `==x==` 渲染为 `<mark class="cn-md-mark">`（需求 0247 C1） */
export function rehypeMarkHighlight() {
  return () => (tree: MarkHastNode) => {
    markTree(tree)
  }
}
