/** Markdown 编辑增强 —— 纯函数：在文本与选区上应用常见 Markdown 语法.
 *
 * 与编辑器解耦：输入 `(value, selectionStart, selectionEnd)`，输出新文本与新的选区，
 * 由调用方写回受控 state 并恢复光标。所有函数对空选区、越界选区、多行选区都安全。
 */

export interface MarkdownEditResult {
  /** 应用后的完整文本 */
  value: string
  /** 应用后应恢复的选区起点 */
  selectionStart: number
  /** 应用后应恢复的选区终点 */
  selectionEnd: number
}

/** 行首行内代码围栏标记 */
const CODE_FENCE = '```'

/** 选区越界与倒置归一化 */
function normalizeRange(value: string, start: number, end: number): [number, number] {
  const len = value.length
  const s = Math.max(0, Math.min(start, len))
  const e = Math.max(s, Math.min(end, len))
  return [s, e]
}

/** 选中文本两侧包裹（加粗 / 斜体 / 行内代码）；无选中时插入占位文本并选中它.
 *
 * 若选中内容已被同一对标记包裹，则视为「再次点击取消」（幂等切换）。
 */
export function wrapSelection(
  value: string,
  start: number,
  end: number,
  prefix: string,
  suffix: string = prefix,
  placeholder = '文本',
): MarkdownEditResult {
  const [s, e] = normalizeRange(value, start, end)
  const selected = value.slice(s, e)

  // 已包裹 → 取消（含选区包含标记本身，以及紧邻选区外侧即标记两种情形）
  const innerWrapped = selected.length >= prefix.length + suffix.length
    && selected.startsWith(prefix)
    && selected.endsWith(suffix)
  const outerWrapped = value.slice(s - prefix.length, s) === prefix && value.slice(e, e + suffix.length) === suffix
  if (innerWrapped) {
    const text = selected.slice(prefix.length, selected.length - suffix.length)
    const next = value.slice(0, s) + text + value.slice(e)
    return { value: next, selectionStart: s, selectionEnd: s + text.length }
  }
  if (outerWrapped) {
    const next = value.slice(0, s - prefix.length) + selected + value.slice(e + suffix.length)
    return { value: next, selectionStart: s - prefix.length, selectionEnd: e - prefix.length }
  }

  const text = selected || placeholder
  const next = value.slice(0, s) + prefix + text + suffix + value.slice(e)
  const selStart = s + prefix.length
  return { value: next, selectionStart: selStart, selectionEnd: selStart + text.length }
}

/** 把选区扩到完整行（可能跨多行），返回 [行首, 行尾] 偏移 */
function expandToLines(value: string, start: number, end: number): [number, number] {
  const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1
  const found = value.indexOf('\n', end)
  const lineEnd = found === -1 ? value.length : found
  return [lineStart, lineEnd]
}

/** 行前缀切换（无序列表 `- ` / 引用 `> `）：所选行全部带前缀则移除，否则补齐缺失行.
 *
 * 应用后选中整个受影响行块，便于连续操作（如再加一层引用）。
 */
export function toggleLinePrefix(value: string, start: number, end: number, prefix: string): MarkdownEditResult {
  const [s, e] = normalizeRange(value, start, end)
  const [lineStart, lineEnd] = expandToLines(value, s, e)
  const block = value.slice(lineStart, lineEnd)
  const lines = block.split('\n')
  const allHave = lines.every(line => line.startsWith(prefix))
  const next = lines
    .map(line => (allHave ? line.slice(prefix.length) : line.startsWith(prefix) ? line : prefix + line))
    .join('\n')
  return {
    value: value.slice(0, lineStart) + next + value.slice(lineEnd),
    selectionStart: lineStart,
    selectionEnd: lineStart + next.length,
  }
}

/** 有序列表 `1. 2. 3.`：全部已编号则移除，否则重新编号（保持既有顺序） */
export function toggleOrderedList(value: string, start: number, end: number): MarkdownEditResult {
  const [s, e] = normalizeRange(value, start, end)
  const [lineStart, lineEnd] = expandToLines(value, s, e)
  const block = value.slice(lineStart, lineEnd)
  const lines = block.split('\n')
  const orderedRe = /^\d+\.\s/
  const allHave = lines.every(line => orderedRe.test(line))
  const next = allHave
    ? lines.map(line => line.replace(orderedRe, '')).join('\n')
    : lines.map((line, i) => `${i + 1}. ${line.replace(orderedRe, '')}`).join('\n')
  return {
    value: value.slice(0, lineStart) + next + value.slice(lineEnd),
    selectionStart: lineStart,
    selectionEnd: lineStart + next.length,
  }
}

/** 标题：把所选行设为 `#`×level；若已是该级别则取消为普通段落（幂等切换） */
export function toggleHeading(value: string, start: number, end: number, level: number): MarkdownEditResult {
  const [s, e] = normalizeRange(value, start, end)
  const [lineStart, lineEnd] = expandToLines(value, s, e)
  const block = value.slice(lineStart, lineEnd)
  const headingRe = /^(#{1,6})\s+/
  const lines = block.split('\n')
  const prefix = `${'#'.repeat(Math.max(1, Math.min(6, level)))} `
  const allSameLevel = lines.every(line => {
    const m = headingRe.exec(line)
    return m !== null && m[1].length === level
  })
  const next = lines
    .map(line => (allSameLevel ? line.replace(headingRe, '') : prefix + line.replace(headingRe, '')))
    .join('\n')
  return {
    value: value.slice(0, lineStart) + next + value.slice(lineEnd),
    selectionStart: lineStart,
    selectionEnd: lineStart + next.length,
  }
}

/** 标题级别：设为指定级别；`level = 0` 表示取消标题（变回普通段落） */
export function setHeadingLevel(
  value: string,
  start: number,
  end: number,
  level: number,
): MarkdownEditResult {
  const [s, e] = normalizeRange(value, start, end)
  const [lineStart, lineEnd] = expandToLines(value, s, e)
  const block = value.slice(lineStart, lineEnd)
  const headingRe = /^(#{1,6})\s+/
  const prefix = level > 0 ? `${'#'.repeat(Math.max(1, Math.min(6, level)))} ` : ''
  const lines = block.split('\n')
  const next = lines.map(line => prefix + line.replace(headingRe, '')).join('\n')
  return {
    value: value.slice(0, lineStart) + next + value.slice(lineEnd),
    selectionStart: lineStart,
    selectionEnd: lineStart + next.length,
  }
}

/** Markdown 表格骨架：表头 + 分隔行 + N 行空单元格（列数与行数由调用方给出） */
export function buildTableSkeleton(cols: number, rows: number): string {
  const safeCols = Math.max(1, Math.min(10, Math.floor(cols) || 1))
  const safeRows = Math.max(0, Math.min(20, Math.floor(rows) || 0))
  const header = `| ${Array.from({ length: safeCols }, (_, i) => `列 ${i + 1}`).join(' | ')} |`
  const divider = `| ${Array.from({ length: safeCols }, () => '---').join(' | ')} |`
  const body = Array.from(
    { length: safeRows },
    () => `| ${Array.from({ length: safeCols }, () => '\u00a0\u00a0').join(' | ')} |`,
  )
  return [header, divider, ...body].join('\n')
}

/** 代码块：所选内容包裹在围栏中（独占行）；无选中时插入空代码块并把光标置于其中 */
export function wrapCodeBlock(
  value: string,
  start: number,
  end: number,
  language = '',
): MarkdownEditResult {
  const [s, e] = normalizeRange(value, start, end)
  const selected = value.slice(s, e)
  const lines = selected ? selected.split('\n') : []
  const body = lines.join('\n')
  const fence = `${CODE_FENCE}${language}`
  const needsLeadingBreak = s > 0 && value[s - 1] !== '\n'
  const needsTrailingBreak = e < value.length && value[e] !== '\n'
  const block = `${needsLeadingBreak ? '\n' : ''}${fence}\n${body}\n${CODE_FENCE}${needsTrailingBreak ? '\n' : ''}`
  const nextValue = value.slice(0, s) + block + value.slice(e)
  // 光标落在代码块正文起始处（空代码块时即围栏下一行行首）
  const bodyStart = s + (needsLeadingBreak ? 1 : 0) + fence.length + 1
  const bodyEnd = bodyStart + body.length
  return { value: nextValue, selectionStart: bodyStart, selectionEnd: bodyEnd }
}

/** 链接：有选中文本时作为链接文字，否则用占位文字；光标选中 URL 位置便于直接粘贴 */
export function insertLink(
  value: string,
  start: number,
  end: number,
  placeholder = '链接文字',
  url = 'https://',
): MarkdownEditResult {
  const [s, e] = normalizeRange(value, start, end)
  const selected = value.slice(s, e)
  const text = selected || placeholder
  const snippet = `[${text}](${url})`
  const next = value.slice(0, s) + snippet + value.slice(e)
  const urlStart = s + 1 + text.length + 2
  return { value: next, selectionStart: urlStart, selectionEnd: urlStart + url.length }
}

// ── 需求 0242：工具栏补齐删除线 / 任务列表 / 分隔线 / 缩进 ──────────

/** 删除线 `~~…~~`（GFM）。仍复用 ``wrapSelection`` 的幂等切换语义，只是固定标记 */
export function toggleStrikethrough(value: string, start: number, end: number): MarkdownEditResult {
  return wrapSelection(value, start, end, '~~')
}

/** 任务列表标记：`- [ ] ` / `- [x] ` */
const TASK_RE = /^-(\s+)\[([ xX])\]\s/

/** 任务列表：全部已是任务项则移除标记，否则补齐为未勾选。
 *
 * 已有 ``- `` 无序列表项会被**升级**为任务项（不重复加 ``- ``），
 * 这样「先写成列表再改成待办」是自然操作。
 */
export function toggleTaskList(value: string, start: number, end: number): MarkdownEditResult {
  const [s, e] = normalizeRange(value, start, end)
  const [lineStart, lineEnd] = expandToLines(value, s, e)
  const block = value.slice(lineStart, lineEnd)
  const lines = block.split('\n')
  const allHave = lines.every(line => TASK_RE.test(line))
  const ulRe = /^[-*+]\s/
  const next = lines
    .map(line => {
      if (allHave) return line.replace(TASK_RE, '- ')
      if (TASK_RE.test(line)) return line.replace(/\[[xX]\]/, '[ ]')
      // 已是无序列表 → 升级；纯文本 → 加完整前缀
      return ulRe.test(line) ? line.replace(ulRe, '- [ ] ') : `- [ ] ${line}`
    })
    .join('\n')
  return {
    value: value.slice(0, lineStart) + next + value.slice(lineEnd),
    selectionStart: lineStart,
    selectionEnd: lineStart + next.length,
  }
}

/** 翻转单行的任务勾选状态（`- [ ]` ↔ `- [x]`）；非任务行原样返回。
 *
 * 供预览区点击复选框时回写正文（需求 0242 C3）。
 */
export function toggleTaskCheckedInLine(line: string): string {
  const match = TASK_RE.exec(line)
  if (!match) return line
  const checked = match[2].toLowerCase() === 'x'
  return line.replace(TASK_RE, `-${match[1]}[${checked ? ' ' : 'x'}] `)
}

/** 分隔线 `---`：作为独占段落插入（前后保证空行，避免被当成前置 setext 标题） */
export function insertHorizontalRule(value: string, start: number, end: number): MarkdownEditResult {
  const [s, e] = normalizeRange(value, start, end)
  // 行中插入时先换行断开；后面已经紧跟换行时不再多补一个，否则会多出空行
  const lead = s > 0 && value[s - 1] !== '\n' ? '\n' : ''
  const trailing = value.slice(e).startsWith('\n') ? '' : '\n'
  const snippet = `${lead}---\n${trailing}`
  const nextValue = value.slice(0, s) + snippet + value.slice(e)
  const cursor = s + snippet.length
  return { value: nextValue, selectionStart: cursor, selectionEnd: cursor }
}

/** 缩进单元（两个空格）：与列表 / 思维导图骨架的层级口径一致 */
export const INDENT_UNIT = '  '

/** 多行缩进 / 反缩进（需求 0242 C4）。
 *
 * ``outdent=false``：所选行前加两个空格（进一层）；
 * ``outdent=true``：去掉行首至多两个空格（或一个 Tab）。
 *
 * 只在**多行或整行**操作时由编辑器接管 Tab；单元格内 Tab 仍走浏览器默认的焦点导航（C4 边界）。
 */
export function indentLines(
  value: string,
  start: number,
  end: number,
  outdent = false,
): MarkdownEditResult {
  const [s, e] = normalizeRange(value, start, end)
  const [lineStart, lineEnd] = expandToLines(value, s, e)
  const block = value.slice(lineStart, lineEnd)
  const lines = block.split('\n')

  /** 单行实际位移量（正 = 加了几个字符，负 = 删了几个字符） */
  const shiftOf = (line: string): number => {
    if (!outdent) return line.length > 0 ? INDENT_UNIT.length : 0
    if (line.startsWith('\t')) return -1
    let removed = 0
    while (removed < INDENT_UNIT.length && line[removed] === ' ') removed += 1
    return -removed
  }

  const shifted = lines.map(line => {
    const delta = shiftOf(line)
    if (delta > 0) return INDENT_UNIT + line
    if (delta < 0) return line.slice(-delta)
    return line
  })
  const next = shifted.join('\n')

  // 字符级位移映射：按行算出「旧偏移 → 新偏移」，比按行数估算不容易错
  // （行内偏移不变，只在行首插入 / 剔除字符；被剔除区间内的偏移均归到行首）
  const mapOffset = (offset: number): number => {
    let oldCursor = lineStart
    let newCursor = lineStart
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const delta = shiftOf(line)
      const oldLineEnd = oldCursor + line.length
      if (offset <= oldLineEnd) {
        const inLine = offset - oldCursor
        // 选区起点落在行首（整行 / 整块选中的常见形态）时保持在行首，
        // 这样加完缩进后选区仍从行首开始，连续再缩一次不会越缩越窄。
        if (inLine === 0) return newCursor
        // 缩进：行内偏移整体后推；反缩进：落在被删区间内的归 0
        const shiftedInLine = delta >= 0 ? inLine + delta : Math.max(0, inLine + delta)
        return newCursor + Math.min(shiftedInLine, shifted[i].length)
      }
      oldCursor = oldLineEnd + 1
      newCursor += shifted[i].length + 1
    }
    return newCursor
  }

  return {
    value: value.slice(0, lineStart) + next + value.slice(lineEnd),
    selectionStart: mapOffset(s),
    selectionEnd: mapOffset(e),
  }
}
