/**
 * 双向链接（[[标题]] / [[标题#锚点]] / [[标题|别名]]）预处理：
 * 把双链语法转换为 Markdown 链接，由 MarkdownPreview 的 a 组件拦截
 * `#wikilink:` 前缀渲染为可点击跳转。代码围栏内的 [[...]] 视为字面文本，不参与转换。
 *
 * 三种成分的分工（对齐后端 `parse.parse_wikilink`）：
 * - target：跳转依据（站内按标题匹配；库内路径前缀已在导入时剥掉）；
 * - anchor：无别名时显示为「标题 › 锚点」；target 为空（`[[#小节]]`）时转为
 *   本文内锚点链接，由预览侧滚动定位；
 * - alias：有别名时**只显示别名**，与原库阅读观感一致。
 */

const WIKILINK_RE = /\[\[([^[\]]+)\]\]/g
const FENCE_RE = /^\s*(```|~~~)/

/** 双链转换后链接 href 的统一前缀（a 组件按此识别） */
export const WIKILINK_HREF_PREFIX = '#wikilink:'

export interface WikilinkParts {
  /** 跳转目标（文档标题）；空串表示本文内锚点 [[#标题]] */
  target: string
  /** 锚点（# 之后、| 之前），可为空 */
  anchor: string
  /** 别名（| 之后），可为空 */
  alias: string
}

/** 解析双链内层文本：`目标#锚点|别名`（三段都可缺省） */
export function parseWikilinkInner(inner: string): WikilinkParts {
  const text = inner.trim()
  const pipeAt = text.indexOf('|')
  const body = pipeAt >= 0 ? text.slice(0, pipeAt) : text
  const alias = pipeAt >= 0 ? text.slice(pipeAt + 1).trim() : ''
  const hashAt = body.indexOf('#')
  const target = (hashAt >= 0 ? body.slice(0, hashAt) : body).trim()
  const anchor = hashAt >= 0 ? body.slice(hashAt + 1).trim() : ''
  return { target, anchor, alias }
}

/** 展示文本：别名优先；无别名时带锚点后缀，让读者知道指向哪一节；
 *  本文内锚点（target 为空）只显示锚点 / 别名 */
export function wikilinkLabel(parts: WikilinkParts): string {
  if (parts.alias) return parts.alias
  if (!parts.target) return parts.anchor
  if (parts.anchor) return `${parts.target} › ${parts.anchor}`
  return parts.target
}

/** 正文中的双链替换为 Markdown 链接（目标标题 encodeURIComponent 编码进 href） */
function replaceLine(line: string): string {
  return line.replace(WIKILINK_RE, (raw, inner: string) => {
    const parts = parseWikilinkInner(inner)
    if (!parts.target) {
      // [[#本文锚点]]：转为文内锚点链接，预览侧滚动到同名标题
      if (!parts.anchor) return raw
      return `[${wikilinkLabel(parts)}](#${encodeURIComponent(parts.anchor)})`
    }
    return `[${wikilinkLabel(parts)}](${WIKILINK_HREF_PREFIX}${encodeURIComponent(parts.target)})`
  })
}

/** 全文双链转换：跳过 ``` / ~~~ 代码围栏行 */
export function transformWikilinks(content: string): string {
  const lines = content.split('\n')
  let inFence = false
  const out = lines.map(line => {
    if (FENCE_RE.test(line)) {
      inFence = !inFence
      return line
    }
    if (inFence) return line
    return replaceLine(line)
  })
  return out.join('\n')
}

/** 解析双链 href：非双链前缀返回 null，否则返回解码后的文档标题 */
export function parseWikilinkHref(href: string): string | null {
  if (!href.startsWith(WIKILINK_HREF_PREFIX)) return null
  try {
    return decodeURIComponent(href.slice(WIKILINK_HREF_PREFIX.length))
  } catch {
    return null
  }
}

// ── `[[` 补全候选（编辑器用；纯函数便于单测） ─────────────────────
//
// 只列「可被引用的文档」：文件夹不是文档，不能作为双链目标
// （与后端 /links、/backlinks、知识图谱的 is_folder 过滤同口径）。

export interface WikilinkTarget {
  id: number | string
  title: string
  is_folder?: boolean
}

export interface WikilinkOption {
  label: string
  apply: string
  type: 'text'
}

export function buildWikilinkOptions(
  targets: readonly WikilinkTarget[],
  typed: string,
): WikilinkOption[] {
  const needle = typed.trim().toLocaleLowerCase()
  const seen = new Set<string>()
  const options: WikilinkOption[] = []
  for (const target of targets) {
    const title = target.title?.trim()
    if (!title || target.is_folder || seen.has(title)) continue
    seen.add(title)
    // 替换从 `[[` 起的整段，Accept 后直接得到完整双链
    options.push({ label: title, apply: `[[${title}]]`, type: 'text' })
  }
  options.sort((a, b) => {
    const aPrefix = needle && a.label.toLocaleLowerCase().startsWith(needle) ? 0 : 1
    const bPrefix = needle && b.label.toLocaleLowerCase().startsWith(needle) ? 0 : 1
    if (aPrefix !== bPrefix) return aPrefix - bPrefix
    return a.label.localeCompare(b.label, 'zh-CN')
  })
  return options
}
