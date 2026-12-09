/**
 * 结构化版本差异（ADR 0254 P2）.
 *
 * 断言口径：页 / 块 / 元信息三层都要能被识别，且**不把「插一页」误报成
 * 「后面全部改了」**——这是 id 配对优于顺序配对的直接收益。
 */
import { describe, expect, it } from 'vitest'

import { diffDecks, diffDeckObjects, hasDeckChanges, pageTitle } from './deckDiff'
import { DECK_KIND, DESIGN_H, DESIGN_W, type SlideDeck, type SlidePage } from './deckSchema'

function page(id: string, title: string, extra: Partial<SlidePage> = {}): SlidePage {
  return {
    id,
    master: 'content',
    layout: 'bullets-only',
    blocks: [{ id: `${id}-title`, slot: 'title', type: 'text', text: title }],
    ...extra,
  }
}

function deck(pages: SlidePage[], theme = 'graphite'): SlideDeck {
  return {
    kind: DECK_KIND,
    version: 1,
    size: { w: DESIGN_W, h: DESIGN_H },
    theme,
    slides: pages,
  }
}

describe('pageTitle', () => {
  it('取第一个 text 块首行', () => {
    expect(pageTitle(page('s1', '季度复盘'))).toBe('季度复盘')
  })

  it('KPI 页回落数值 + 标签', () => {
    const kpiPage: SlidePage = {
      id: 's1',
      master: 'content',
      layout: 'bullets-only',
      blocks: [{ id: 'b1', slot: 'body', type: 'kpi', label: '留存', value: '91%' }],
    }
    expect(pageTitle(kpiPage)).toBe('91% 留存')
  })

  it('无可用块时给占位而不是空串', () => {
    expect(pageTitle({ ...page('s1', ''), blocks: [] })).toBe('（无标题）')
  })
})

describe('diffDecks：不可比对', () => {
  it('任一端不是合法 deck → comparable=false（不静默当成无差异）', () => {
    expect(diffDecks('not json', '{}').comparable).toBe(false)
    expect(diffDecks('{"kind":"excalidraw"}', '{}').comparable).toBe(false)
  })

  it('空正文按「空白 deck」处理（新建语义，不是非法）', () => {
    // parseDeck(null) 给 createEmptyDeck()，与写入口的容错口径一致
    expect(diffDecks(null, null).comparable).toBe(true)
    expect(diffDecks('', '').comparable).toBe(true)
  })

  it('两端都合法才是可比对', () => {
    const a = JSON.stringify(deck([page('s1', 'A')]))
    expect(diffDecks(a, a).comparable).toBe(true)
  })
})

describe('diffDeckObjects：页级', () => {
  it('内容一致 → 无变更', () => {
    const base = deck([page('s1', 'A'), page('s2', 'B')])
    const diff = diffDeckObjects(base, deck([page('s1', 'A'), page('s2', 'B')]))
    expect(hasDeckChanges(diff)).toBe(false)
  })

  it('新增页：只报 1 页新增（不把后面的页误报成改动）', () => {
    const base = deck([page('s1', 'A'), page('s2', 'B')])
    const head = deck([page('s1', 'A'), page('s3', '新页'), page('s2', 'B')])
    const diff = diffDeckObjects(base, head)
    expect(diff.addedPages).toBe(1)
    expect(diff.changedPages).toBe(0)
    expect(diff.removedPages).toBe(0)
  })

  it('删除页：只报 1 页删除', () => {
    const base = deck([page('s1', 'A'), page('s2', 'B'), page('s3', 'C')])
    const head = deck([page('s1', 'A'), page('s3', 'C')])
    const diff = diffDeckObjects(base, head)
    expect(diff.removedPages).toBe(1)
    expect(diff.changedPages).toBe(0)
  })

  it('页序调整被识别为整体变化（不误报成每页都改了）', () => {
    const base = deck([page('s1', 'A'), page('s2', 'B')])
    const head = deck([page('s2', 'B'), page('s1', 'A')])
    const diff = diffDeckObjects(base, head)
    // 内容没变，只有顺序变了 → 不该报「改了 2 页」
    expect(diff.changedPages).toBe(0)
    expect(diff.meta.join()).toContain('页序已调整')
    expect(hasDeckChanges(diff)).toBe(true)
  })
})

describe('diffDeckObjects：块级', () => {
  it('同 blockId 文本变化 → 一条 changed，带前后摘要', () => {
    const base = deck([page('s1', '旧标题')])
    const head = deck([page('s1', '新标题')])
    const diff = diffDeckObjects(base, head)
    const change = diff.pages[0].blocks[0]
    expect(change.kind).toBe('changed')
    expect(change.before).toBe('旧标题')
    expect(change.after).toBe('新标题')
  })

  it('新增 / 删除块分别识别', () => {
    const base = deck([page('s1', '标题')])
    const headPage = page('s1', '标题')
    headPage.blocks.push({ id: 'extra', slot: 'body', type: 'bullets', items: ['要点一'] })
    const diff = diffDeckObjects(base, deck([headPage]))
    const kinds = diff.pages[0].blocks.map(block => block.kind)
    expect(kinds).toContain('added')

    const removedDiff = diffDeckObjects(deck([headPage]), base)
    expect(removedDiff.pages[0].blocks.map(block => block.kind)).toContain('removed')
  })

  it('要点列表逐项变化能被看到', () => {
    const basePage: SlidePage = {
      ...page('s1', '标题'),
      blocks: [{ id: 'b1', slot: 'body', type: 'bullets', items: ['收入 +10%', '留存 80%'] }],
    }
    const headPage: SlidePage = {
      ...page('s1', '标题'),
      blocks: [{ id: 'b1', slot: 'body', type: 'bullets', items: ['收入 +23%', '留存 91%'] }],
    }
    const diff = diffDeckObjects(deck([basePage]), deck([headPage]))
    expect(diff.pages[0].blocks[0].before).toContain('+10%')
    expect(diff.pages[0].blocks[0].after).toContain('+23%')
  })

  it('版面 / 页型 / 讲稿变化进 meta', () => {
    const base = deck([page('s1', 'A', { layout: 'title', master: 'cover', notes: '旧讲稿' })])
    const head = deck([page('s1', 'A', { layout: 'split-left', master: 'content', notes: '新讲稿' })])
    const meta = diffDeckObjects(base, head).pages[0].meta.join('，')
    expect(meta).toContain('版面')
    expect(meta).toContain('页型')
    expect(meta).toContain('讲稿')
  })
})

describe('diffDeckObjects：整体元信息', () => {
  it('主题变化进顶层 meta', () => {
    const base = deck([page('s1', 'A')], 'graphite')
    const head = deck([page('s1', 'A')], 'midnight')
    const diff = diffDeckObjects(base, head)
    expect(diff.meta.join()).toContain('主题')
    expect(hasDeckChanges(diff)).toBe(true)
  })

  it('页数变化进顶层 meta', () => {
    const diff = diffDeckObjects(deck([page('s1', 'A')]), deck([page('s1', 'A'), page('s2', 'B')]))
    expect(diff.meta.join()).toContain('页数')
  })
})

describe('排序与稳定性', () => {
  it('删除 → 修改 → 新增 的阅读顺序', () => {
    const base = deck([page('s1', 'A'), page('s2', 'B'), page('s3', 'C')])
    const head = deck([page('s1', 'A 改'), page('s3', 'C'), page('s4', 'D')])
    const kinds = diffDeckObjects(base, head).pages.map(page => page.kind)
    // 删除了 s2，修改了 s1，新增了 s4
    expect(kinds.indexOf('removed')).toBeLessThan(kinds.indexOf('changed'))
    expect(kinds.indexOf('changed')).toBeLessThan(kinds.indexOf('added'))
  })

  it('同一对输入幂等', () => {
    const base = deck([page('s1', 'A'), page('s2', 'B')])
    const head = deck([page('s1', 'A 改'), page('s3', 'C')])
    expect(JSON.stringify(diffDeckObjects(base, head))).toBe(
      JSON.stringify(diffDeckObjects(base, head)),
    )
  })
})
