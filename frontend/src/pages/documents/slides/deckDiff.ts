/**
 * 演示文稿的结构化版本差异（ADR 0254 P2）.
 *
 * 为什么单独做：deck 正文是 JSON，`unified_diff` 出来的东西对人**不可读**——
 * 用户看到的是「一行三百个字符里有三个字符变了」。真正想知道的是：
 * 哪几页被加 / 删 / 换位、每页里哪块内容从什么改成了什么。
 *
 * 三条口径：
 * 1. **纯函数**：零 DOM、零依赖；同一对输入必然产出同一份结果；
 * 2. **页 id 优先、顺序其次**：先按 `id` 配对（同一页被改），配不上的按出现顺序
 *    视为「删除 + 新增」——避免把「插了一页」误报成「后面全部改了」；
 * 3. **块级只看文本类字段**：几何不存在 deck 里（I1），所以差异天然只有内容变化。
 */
import { parseDeck, type SlideBlock, type SlideDeck, type SlidePage } from './deckSchema'

/** 单块的变化：`changed` 表示同一 blockId 的字段变了，`added` / `removed` 表示增删 */
export interface BlockChange {
  kind: 'added' | 'removed' | 'changed'
  blockId: string
  type: string
  /** 变更前后的人工可读摘要（< 120 字） */
  before?: string
  after?: string
}

/** 单页的变化 */
export interface PageChange {
  kind: 'added' | 'removed' | 'changed'
  pageId: string
  /** 页标题（取第一个 text 块的首行，便于人读） */
  title: string
  /** 仅 `changed` 时非空 */
  blocks: BlockChange[]
  /** 版面 / 页型 / 讲稿的变化说明（空数组 = 没变） */
  meta: string[]
}

export interface DeckDiff {
  /** 两端是否都是合法 deck（否则调用方回退到文本 diff） */
  comparable: boolean
  addedPages: number
  removedPages: number
  changedPages: number
  /** 顺序：删除 → 修改 → 新增（人对「先少后多」的阅读更自然） */
  pages: PageChange[]
  /** 主题 / 页数等整体变化 */
  meta: string[]
}

/** 取页标题：第一个 text 块的首行（与导出 markdown 的取法一致） */
export function pageTitle(page: SlidePage): string {
  for (const block of page.blocks) {
    if (block.type === 'text' && block.text?.trim()) return block.text.trim().split('\n')[0].slice(0, 60)
    if (block.type === 'kpi') {
      const joined = `${block.value ?? ''} ${block.label ?? ''}`.trim()
      if (joined) return joined.slice(0, 60)
    }
  }
  return '（无标题）'
}

/** 块内容 → 人读摘要（只看语义字段，忽略 id / slot 这类结构字段） */
export function blockSummary(block: SlideBlock): string {
  if (block.type === 'bullets') return (block.items ?? []).join(' / ')
  if (block.type === 'kpi') return `${block.value ?? ''} ${block.label ?? ''}`.trim()
  if (block.type === 'quote') return block.quote ?? ''
  if (block.type === 'code') return block.code ?? ''
  if (block.type === 'image') return block.alt ?? ''
  if (block.type === 'tableRef') return block.tableId ? `表 #${block.tableId}` : ''
  if (block.type === 'chartRef') return '图表'
  return block.text ?? ''
}

/** 摘要截断，避免长文把面板撑爆 */
function clip(text: string, limit = 120): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length <= limit ? one : `${one.slice(0, limit)}…`
}

/** 两页的块级差异 */
function diffBlocks(base: SlidePage, head: SlidePage): BlockChange[] {
  const changes: BlockChange[] = []
  const baseById = new Map(base.blocks.map(block => [block.id, block]))
  const headById = new Map(head.blocks.map(block => [block.id, block]))

  for (const block of base.blocks) {
    const next = headById.get(block.id)
    if (!next) {
      changes.push({
        kind: 'removed',
        blockId: block.id,
        type: block.type,
        before: clip(blockSummary(block)),
      })
      continue
    }
    const before = blockSummary(block)
    const after = blockSummary(next)
    if (before !== after || block.type !== next.type) {
      changes.push({
        kind: 'changed',
        blockId: block.id,
        type: next.type,
        before: clip(before),
        after: clip(after),
      })
    }
  }
  for (const block of head.blocks) {
    if (baseById.has(block.id)) continue
    changes.push({
      kind: 'added',
      blockId: block.id,
      type: block.type,
      after: clip(blockSummary(block)),
    })
  }
  return changes
}

/** 页级元信息变化（版面 / 页型 / 讲稿） */
function diffPageMeta(base: SlidePage, head: SlidePage): string[] {
  const meta: string[] = []
  if (base.master !== head.master) meta.push(`页型：${base.master} → ${head.master}`)
  if (base.layout !== head.layout) meta.push(`版面：${base.layout} → ${head.layout}`)
  if ((base.notes ?? '') !== (head.notes ?? '')) meta.push('讲稿已修改')
  return meta
}

/**
 * 逐页配对。
 *
 * 规则：**只要有任何 id 命中，就只按 id 配对**——未命中的分别报「删除 / 新增」。
 * 只有「一个 id 都没命中」（整份 deck 被重建过 id）时才退回按位置配对，
 * 那种情况下按内容顺序对齐是唯一有意义的解释。
 *
 * 为什么不能一律按位置兜底：插入一页后，按位置配对会把「新增」误报成
 * 「后面每一页都改了」，这是结构化 diff 最容易失真的地方。
 */
function pairPages(base: SlidePage[], head: SlidePage[]) {
  const headById = new Map(head.map(page => [page.id, page]))
  const paired: Array<{ base: SlidePage; head: SlidePage }> = []
  const unmatchedBase: SlidePage[] = []
  for (const page of base) {
    const match = headById.get(page.id)
    if (match) {
      paired.push({ base: page, head: match })
      headById.delete(page.id)
    } else {
      unmatchedBase.push(page)
    }
  }
  const remainingHead = head.filter(page => headById.has(page.id))

  if (paired.length === 0 && unmatchedBase.length > 0 && remainingHead.length > 0) {
    // 全量重建 id：按位置对齐（能对齐的算修改，多出来的分别算删除 / 新增）
    const byPosition: Array<{ base: SlidePage; head: SlidePage }> = []
    const shared = Math.min(unmatchedBase.length, remainingHead.length)
    for (let index = 0; index < shared; index += 1) {
      byPosition.push({ base: unmatchedBase[index], head: remainingHead[index] })
    }
    return {
      paired: byPosition,
      deleted: unmatchedBase.slice(shared),
      added: remainingHead.slice(shared),
    }
  }

  return { paired, deleted: unmatchedBase, added: remainingHead }
}

/**
 * 两份 deck 正文 → 结构化差异。
 *
 * 任一端解析失败时返回 `comparable: false`，由调用方回退到统一文本 diff
 * （不静默吞掉「正文坏了」这件事）。
 */
export function diffDecks(baseContent: string | null, headContent: string | null): DeckDiff {
  const base = parseDeck(baseContent)
  const head = parseDeck(headContent)
  if (!base || !head) {
    return { comparable: false, addedPages: 0, removedPages: 0, changedPages: 0, pages: [], meta: [] }
  }
  return diffDeckObjects(base, head)
}

/** 已解析的两份 deck → 结构化差异（测试与 UI 共用入口） */
export function diffDeckObjects(base: SlideDeck, head: SlideDeck): DeckDiff {
  const { paired, deleted, added } = pairPages(base.slides, head.slides)
  const pages: PageChange[] = []

  for (const page of deleted) {
    pages.push({ kind: 'removed', pageId: page.id, title: pageTitle(page), blocks: [], meta: [] })
  }
  for (const { base: before, head: after } of paired) {
    const blocks = diffBlocks(before, after)
    const meta = diffPageMeta(before, after)
    if (blocks.length === 0 && meta.length === 0) continue
    pages.push({
      kind: 'changed',
      pageId: after.id,
      title: pageTitle(after),
      blocks,
      meta,
    })
  }
  for (const page of added) {
    pages.push({ kind: 'added', pageId: page.id, title: pageTitle(page), blocks: [], meta: [] })
  }

  const meta: string[] = []
  if (base.theme !== head.theme) meta.push(`主题：${base.theme} → ${head.theme}`)
  // 页序只在**匹配页之间**比较相对顺序：删掉一页会让后续页的绝对下标平移，
  // 拿绝对下标比对几乎必然误报「页序变了」。
  if (paired.length > 1) {
    const baseOrder = base.slides.filter(p => paired.some(pair => pair.head.id === p.id)).map(p => p.id)
    const headOrder = head.slides.filter(p => paired.some(pair => pair.base.id === p.id)).map(p => p.id)
    if (baseOrder.join('|') !== headOrder.join('|')) meta.push('页序已调整')
  }
  if (base.slides.length !== head.slides.length) {
    meta.push(`页数：${base.slides.length} → ${head.slides.length}`)
  }

  const changedPages = pages.filter(page => page.kind === 'changed').length
  const addedPages = pages.filter(page => page.kind === 'added').length
  const removedPages = pages.filter(page => page.kind === 'removed').length

  // 稳定排序：删除 → 修改 → 新增
  const order = { removed: 0, changed: 1, added: 2 } as const
  pages.sort((a, b) => order[a.kind] - order[b.kind])

  return { comparable: true, addedPages, removedPages, changedPages, pages, meta }
}

/** 是否有任何差异（用于「无变更」提示） */
export function hasDeckChanges(diff: DeckDiff): boolean {
  return (
    diff.addedPages > 0 ||
    diff.removedPages > 0 ||
    diff.changedPages > 0 ||
    diff.meta.length > 0
  )
}
