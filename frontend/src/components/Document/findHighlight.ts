/** 查看态查找命中高亮 —— 纯逻辑 + 零依赖 rehype 插件（需求 0245 C2/C6）.
 *
 * 为什么自写：预览用 `react-markdown`，它只给元素级组件覆盖，没有文本级钩子；
 * 而包一层 `rehype-highlight` 之类会新增依赖（H96）并重复 `CodeBlock` 已经做过的
 * 词法着色。这里只做一件事：把 hast 文本节点按匹配区间切成 `mark` 节点。
 *
 * 约束：
 * - 匹配口径与编辑态**同一纯函数**（`documentSearch.findMatches`），不写第二套；
 * - 跳过 `pre` / `code` 子树：代码块已由 `codeHighlight.ts` 着色，再叠底色会花；
 * - 不解析 HTML、不改文本内容，只切节点，因此与 `transformWikilinks` 的预处理互不影响；
 * - 当前命中项**不由插件编号**：预览是分片渲染的（`{{table:…}}` / 图表块会被切开），
 *   片段内序号与正文偏移对不上。当前项由页面在渲染后按 DOM 顺序给第 N 个
 *   `[data-testid="doc-find-hit"]` 打标记，顺序与用户所见一致，也与分片无关；
 * - 插件不导入 `hast` / `unified` 类型包（仓内未直接依赖），DOM 结构用本地最小接口描述。
 */

import { findMatches } from './documentSearch'
import type { MatchRange } from './documentSearch'

/**
 * 去掉不参与高亮的内容（围栏代码块 + 行内代码），用于**查看态命中计数**。
 *
 * 为什么需要：预览是渲染后才知道哪里是 `pre` / `code`，而查找条需要在渲染前给出总数。
 * 若直接对原文计数，代码块里的同形文本会被算进「共 N 处」却永远不会被包裹，
 * 计数与可见命中就对不上了。这里按与插件相同的口径（围栏 / 行内代码）剥离后再计数，
 * 两边必然一致；偏移量对查看态无用（只用到总数与序号），因此不必保持长度不变。
 */
export function stripCodeForFind(text: string): string {
  // 围栏块（``` / ~~~）：整块替换为等量空行，保住段落边界
  const withoutFences = text.replace(/^[ ]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ ]{0,3}\1[ \t]*$|$)/gm, '')
  // 行内代码 `` `…` ``（含双反引号形式）；不跨行，避免吃掉正文
  return withoutFences.replace(/``[^`\n]+``|`[^`\n]+`/g, '')
}

/** 查看态匹配：剥离代码后再走 `findMatches`（与编辑态同一匹配口径） */
export function findViewMatches(
  content: string,
  query: string,
  options?: { caseSensitive?: boolean },
): MatchRange[] {
  return findMatches(stripCodeForFind(content), query, options)
}

/** hast 节点最小形状（只用到字段，避免为类型新增依赖） */
export interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

/** 不参与高亮的子树（代码块与行内代码已有着色） */
const SKIP_TAGS = new Set(['pre', 'code'])

/** 命中节点统一类名（样式见 index.css 的 `.doc-md-preview` 段） */
export const FIND_HIT_CLASS = 'cn-md-hit'
/** 命中节点 testid：页面据此按 DOM 顺序标当前项 / 滚动定位（`querySelectorAll`） */
export const FIND_HIT_TESTID = 'doc-find-hit'
/** 当前命中项的属性名（页面渲染后写入，样式 `[data-current]` 消费） */
export const FIND_HIT_CURRENT_ATTR = 'data-current'

export interface FindHighlightOptions {
  /** 查询串；空串 / 全空白视为不高亮 */
  query: string
  /** 是否区分大小写（与 FindReplaceBar 的开关同口径） */
  caseSensitive?: boolean
}

function isMarkableText(node: HastNode): boolean {
  return node.type === 'text' && typeof node.value === 'string' && node.value.length > 0
}

function markNode(text: string): HastNode {
  return {
    type: 'element',
    tagName: 'mark',
    properties: {
      className: [FIND_HIT_CLASS],
      'data-testid': FIND_HIT_TESTID,
    },
    children: [{ type: 'text', value: text }],
  }
}

/** 把一段文本按区间切成 [文本, mark, 文本, …]；区间越界自动裁剪 */
export function splitTextByRanges(
  text: string,
  ranges: ReadonlyArray<{ start: number; end: number }>,
): HastNode[] {
  const nodes: HastNode[] = []
  let cursor = 0
  for (const range of ranges) {
    const start = Math.max(cursor, Math.min(range.start, text.length))
    const end = Math.max(start, Math.min(range.end, text.length))
    if (end <= start) continue
    if (start > cursor) nodes.push({ type: 'text', value: text.slice(cursor, start) })
    nodes.push(markNode(text.slice(start, end)))
    cursor = end
  }
  if (cursor < text.length) nodes.push({ type: 'text', value: text.slice(cursor) })
  return nodes
}

/** 递归改写 hast 树：文本节点命中处包 `mark`（原地修改 children） */
export function highlightTree(tree: HastNode, options: FindHighlightOptions): HastNode {
  const { query, caseSensitive = false } = options
  if (!query.trim()) return tree

  const visit = (node: HastNode): void => {
    const children = node.children
    if (!children || children.length === 0) return
    const next: HastNode[] = []
    for (const child of children) {
      if (child.type === 'element' && child.tagName && SKIP_TAGS.has(child.tagName)) {
        next.push(child)
        continue
      }
      if (isMarkableText(child)) {
        const text = child.value as string
        const ranges = findMatches(text, query, { caseSensitive })
        if (ranges.length === 0) {
          next.push(child)
          continue
        }
        next.push(...splitTextByRanges(text, ranges))
        continue
      }
      visit(child)
      next.push(child)
    }
    node.children = next
  }

  visit(tree)
  return tree
}

/** rehype 插件：返回 transformer（react-markdown 的 `rehypePlugins` 直接用） */
export function rehypeFindHighlight(options: FindHighlightOptions) {
  return () => (tree: HastNode) => {
    highlightTree(tree, options)
  }
}

/** 插件列表的最小类型：仓内未直接依赖 `unified`，只用「可调用的插件」这一层 */
export type RehypePluginList = Array<() => (tree: HastNode) => void>

/** 元素节点判定（供其他 rehype 插件复用，避免各写一份） */
export function isElement(node: HastNode): boolean {
  return node.type === 'element'
}

/**
 * 渲染后把第 `index` 个命中标为当前项并滚动到它（DOM 顺序即用户所见顺序）。
 *
 * @returns 命中总数；`index` 越界时只清标记不滚动
 */
export function markActiveHit(root: ParentNode | null, index: number): number {
  if (!root) return 0
  const hits = Array.from(root.querySelectorAll<HTMLElement>(`[data-testid="${FIND_HIT_TESTID}"]`))
  hits.forEach((hit, i) => {
    if (i === index) hit.setAttribute(FIND_HIT_CURRENT_ATTR, 'true')
    else hit.removeAttribute(FIND_HIT_CURRENT_ATTR)
  })
  const active = index >= 0 ? hits[index] : undefined
  if (active && typeof active.scrollIntoView === 'function') {
    active.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  return hits.length
}
