/** 查看态查找命中高亮（需求 0245 C2）—— 纯逻辑层.
 *
 * 覆盖：按区间切分 / 跳过代码块 / 大小写口径与编辑态一致 /
 * 命中计数不含 `pre` `code` 子树 / DOM 后置标当前项。
 */

import { describe, expect, it, vi } from 'vitest'

import {
  FIND_HIT_CLASS,
  FIND_HIT_CURRENT_ATTR,
  FIND_HIT_TESTID,
  highlightTree,
  markActiveHit,
  rehypeFindHighlight,
  splitTextByRanges,
} from './findHighlight'
import type { HastNode } from './findHighlight'

/** 构造最小 hast 片段（p / pre / code / strong） */
function tree(children: HastNode[]): HastNode {
  return { type: 'root', children }
}

function text(value: string): HastNode {
  return { type: 'text', value }
}

function el(tagName: string, children: HastNode[] = []): HastNode {
  return { type: 'element', tagName, properties: {}, children }
}

/** 把 hast 摊平成纯文本（验证内容没被改写） */
function flatten(node: HastNode): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(flatten).join('')
}

/** 收集所有 mark 节点的文本 */
function marks(node: HastNode, out: string[] = []): string[] {
  for (const child of node.children ?? []) {
    if (child.type === 'element' && child.tagName === 'mark') out.push(flatten(child))
    else marks(child, out)
  }
  return out
}

describe('splitTextByRanges', () => {
  it('按区间切成文本 + mark 交替，保留未命中部分', () => {
    const nodes = splitTextByRanges('甲乙丙甲乙', [{ start: 0, end: 1 }, { start: 3, end: 4 }])
    expect(nodes.map(n => (n.tagName === 'mark' ? `[${flatten(n)}]` : n.value)).join('')).toBe(
      '[甲]乙丙[甲]乙',
    )
  })

  it('区间越界自动裁剪；已覆盖部分不被重复标记', () => {
    const nodes = splitTextByRanges('abc', [
      { start: 1, end: 99 },
      { start: 0, end: 2 },
    ])
    // `findMatches` 产出的区间天然有序不重叠；后到的重叠区间直接跳过，不重复标记
    expect(nodes.map(n => (n.tagName === 'mark' ? `[${flatten(n)}]` : n.value)).join('')).toBe(
      'a[bc]',
    )
  })

  it('mark 节点带统一类名与 testid（页面据此按 DOM 顺序定位）', () => {
    const nodes = splitTextByRanges('命中', [{ start: 0, end: 2 }])
    const mark = nodes[0]
    expect(mark?.tagName).toBe('mark')
    expect(mark?.properties?.className).toEqual([FIND_HIT_CLASS])
    expect(mark?.properties?.['data-testid']).toBe(FIND_HIT_TESTID)
  })
})

describe('highlightTree', () => {
  it('空查询 / 全空白不高亮', () => {
    const doc = tree([el('p', [text('正文')])])
    highlightTree(doc, { query: '' })
    highlightTree(doc, { query: '   ' })
    expect(marks(doc)).toEqual([])
  })

  it('不改变正文文本内容', () => {
    const doc = tree([el('p', [text('正文段落'), el('strong', [text('加粗正文')])])])
    const before = flatten(doc)
    highlightTree(doc, { query: '正文' })
    expect(flatten(doc)).toBe(before)
    expect(marks(doc)).toEqual(['正文', '正文'])
  })

  it('跳过 pre / code 子树（代码块已由 codeHighlight 着色）', () => {
    const doc = tree([
      el('p', [text('正文 const')]),
      el('pre', [el('code', [text('const x = 1')])]),
      el('p', [el('code', [text('const')])]),
    ])
    highlightTree(doc, { query: 'const' })
    expect(marks(doc)).toEqual(['const'])
  })

  it('大小写口径跟随 caseSensitive（与文档查找同一纯函数）', () => {
    const insensitive = tree([el('p', [text('Alpha alpha')])])
    highlightTree(insensitive, { query: 'alpha' })
    expect(marks(insensitive)).toEqual(['Alpha', 'alpha'])

    const sensitive = tree([el('p', [text('Alpha alpha')])])
    highlightTree(sensitive, { query: 'alpha', caseSensitive: true })
    expect(marks(sensitive)).toEqual(['alpha'])
  })

  it('标题 / 列表 / 链接文本同样参与高亮', () => {
    const doc = tree([
      el('h2', [text('需求说明')]),
      el('ul', [el('li', [text('说明要点')])]),
      el('p', [el('a', [text('说明链接')])]),
    ])
    highlightTree(doc, { query: '说明' })
    expect(marks(doc)).toEqual(['说明', '说明', '说明'])
  })

  it('rehype 插件：transformer 原地改写树', () => {
    const doc = tree([el('p', [text('正文')])])
    const transformer = rehypeFindHighlight({ query: '正文' })() as (tree: HastNode) => void
    transformer(doc)
    expect(marks(doc)).toEqual(['正文'])
  })
})

describe('markActiveHit', () => {
  function fakeRoot(count: number) {
    const hits = Array.from({ length: count }, () => {
      const el = document.createElement('mark')
      el.setAttribute('data-testid', FIND_HIT_TESTID)
      el.scrollIntoView = vi.fn()
      return el
    })
    return {
      hits,
      root: { querySelectorAll: () => hits } as unknown as ParentNode,
    }
  }

  it('只给第 N 个命中打当前项标记', () => {
    const { hits, root } = fakeRoot(3)
    expect(markActiveHit(root, 1)).toBe(3)
    expect(hits.map(h => h.getAttribute(FIND_HIT_CURRENT_ATTR))).toEqual([null, 'true', null])
  })

  it('切换当前项时清除上一处标记', () => {
    const { hits, root } = fakeRoot(2)
    markActiveHit(root, 0)
    markActiveHit(root, 1)
    expect(hits.map(h => h.getAttribute(FIND_HIT_CURRENT_ATTR))).toEqual([null, 'true'])
  })

  it('序号越界只清标记、不滚动；index=-1 全清', () => {
    const { hits, root } = fakeRoot(2)
    markActiveHit(root, 9)
    expect(hits.some(h => h.getAttribute(FIND_HIT_CURRENT_ATTR) === 'true')).toBe(false)
    expect(hits[0]!.scrollIntoView).not.toHaveBeenCalled()

    markActiveHit(root, -1)
    expect(hits.some(h => h.hasAttribute(FIND_HIT_CURRENT_ATTR))).toBe(false)
  })

  it('命中存在时滚动到当前项', () => {
    const { hits, root } = fakeRoot(2)
    markActiveHit(root, 1)
    expect(hits[1]!.scrollIntoView).toHaveBeenCalled()
  })

  it('root 为空时安全返回 0', () => {
    expect(markActiveHit(null, 0)).toBe(0)
  })
})

describe('stripCodeForFind / findViewMatches（查看态计数口径）', () => {
  it('剥离围栏代码块，代码内同形文本不计数', async () => {
    const { stripCodeForFind } = await import('./findHighlight')
    const content = '正文\n\n```ts\nconst 正文 = 1\n```\n\n正文尾\n'
    expect(stripCodeForFind(content)).not.toContain('const 正文')
    expect(stripCodeForFind(content)).toContain('正文尾')
  })

  it('剥离行内代码，正文的同形文本仍计数', async () => {
    const { findViewMatches } = await import('./findHighlight')
    const content = '正文与 `正文` 与正文'
    // 行内代码里的那处不算，正文两处算
    expect(findViewMatches(content, '正文').length).toBe(2)
  })

  it('大小写开关透传（与编辑态同一匹配函数）', async () => {
    const { findViewMatches } = await import('./findHighlight')
    expect(findViewMatches('Alpha alpha', 'alpha').length).toBe(2)
    expect(findViewMatches('Alpha alpha', 'alpha', { caseSensitive: true }).length).toBe(1)
  })

  it('未闭合围栏被视为代码块（与插件「吃到文末」口径一致）', async () => {
    const { findViewMatches } = await import('./findHighlight')
    expect(findViewMatches('正文\n\n```\n正文未闭合\n', '正文').length).toBe(1)
  })
})
