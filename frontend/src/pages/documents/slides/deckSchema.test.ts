/**
 * deck schema 与常量镜像（ADR 0254 C2 / C4 / I1）.
 *
 * 关键断言：常量必须与后端 `services/slides/validate.py` 一致（两侧测试各锁一遍，
 * 任一漂移即红）；禁项键必须被拒（这是「内容与版式解耦」的可执行形态）。
 */
import { describe, expect, it } from 'vitest'

import {
  BLOCK_TYPES,
  DECK_KIND,
  DEFAULT_THEME,
  DESIGN_H,
  DESIGN_W,
  FORBIDDEN_BLOCK_KEYS,
  LAYOUT_TYPES,
  MASTER_TYPES,
  MAX_BLOCKS_PER_SLIDE,
  MAX_SLIDES,
  MAX_TEXT_LEN,
  OVERRIDE_KEYS,
  checkDeck,
  createEmptyDeck,
  looksLikeDeck,
  normalizeDeck,
  parseDeck,
  serializeDeck,
  type SlideDeck,
} from './deckSchema'
import { THEME_IDS, THEMES, resolveTheme, densityScale } from './theme'

describe('常量镜像（与后端 validate.py 一致）', () => {
  it('类别 / 层 / 块 / 主题数量', () => {
    expect(MASTER_TYPES).toHaveLength(4)
    expect(LAYOUT_TYPES).toHaveLength(3)
    expect(BLOCK_TYPES).toHaveLength(8)
    expect(THEME_IDS).toHaveLength(6)
  })

  it('设计空间是 16:9', () => {
    expect(DESIGN_W).toBe(1280)
    expect(DESIGN_H).toBe(720)
    expect(DESIGN_W / DESIGN_H).toBeCloseTo(16 / 9, 5)
  })

  it('上限与后端同值', () => {
    expect(MAX_SLIDES).toBe(100)
    expect(MAX_BLOCKS_PER_SLIDE).toBe(40)
    expect(MAX_TEXT_LEN).toBe(2000)
  })

  it('overrides 只允许三个维度（不给 xywh）', () => {
    expect([...OVERRIDE_KEYS].sort()).toEqual(['align', 'emphasis', 'gap'])
  })

  it('禁项键包含几何与原始样式', () => {
    for (const key of ['x', 'y', 'width', 'height', 'style', 'html']) {
      expect(FORBIDDEN_BLOCK_KEYS).toContain(key)
    }
  })
})

describe('主题（C4）', () => {
  it('每套主题都有完整色板与 8 档字号', () => {
    for (const id of THEME_IDS) {
      const theme = THEMES[id]
      expect(theme.fontSizes).toHaveLength(8)
      expect(theme.colors.surface).toMatch(/^#/)
      expect(theme.colors.brand).toMatch(/^#/)
      expect(theme.headingFont.length).toBeGreaterThan(0)
    }
  })

  it('未知主题回落默认（容错口径 §4 边界 3）', () => {
    expect(resolveTheme('nope').id).toBe(DEFAULT_THEME)
    expect(resolveTheme(null).id).toBe(DEFAULT_THEME)
  })

  it('密度只影响间距倍率，不改色板', () => {
    const compact = densityScale(THEMES.midnight)
    const airy = densityScale(THEMES.paper)
    expect(compact).toBeLessThan(airy)
  })
})

describe('parseDeck / 容错', () => {
  it('空正文给空白 deck（新建）', () => {
    const deck = parseDeck('')
    expect(deck).not.toBeNull()
    expect(deck!.slides).toHaveLength(1)
    expect(deck!.kind).toBe(DECK_KIND)
  })

  it('非法 JSON 返回 null（不覆盖用户数据）', () => {
    expect(parseDeck('not json')).toBeNull()
    expect(parseDeck('{"kind":"excalidraw"}')).toBeNull()
    expect(parseDeck('{"kind":"cndb-slides"}')).toBeNull()
  })

  it('缺失主题 / 非法 master 被归一化而不是报错', () => {
    const deck = parseDeck(
      JSON.stringify({
        kind: DECK_KIND,
        version: 1,
        size: { w: 1, h: 1 },
        slides: [{ id: 's1', master: 'poster', layout: 'nope', blocks: [] }],
      }),
    )!
    expect(deck.theme).toBe(DEFAULT_THEME)
    expect(deck.size).toEqual({ w: DESIGN_W, h: DESIGN_H })
    expect(deck.slides[0].master).toBe('content')
    expect(deck.slides[0].layout).toBe('bullets-only')
  })

  it('looksLikeDeck 快速判定', () => {
    expect(looksLikeDeck(serializeDeck(createEmptyDeck()))).toBe(true)
    expect(looksLikeDeck('# Markdown')).toBe(false)
    expect(looksLikeDeck(null)).toBe(false)
  })
})

describe('checkDeck（前端镜像）', () => {
  it('合法 deck 无问题', () => {
    expect(checkDeck(createEmptyDeck('标题')).problems).toEqual([])
  })

  it('block 带几何 / 样式键被拒（I1 可执行形态）', () => {
    const deck = createEmptyDeck()
    ;(deck.slides[0].blocks[0] as unknown as Record<string, unknown>).x = 10
    ;(deck.slides[0].blocks[0] as unknown as Record<string, unknown>).style = 'color:red'
    const { problems } = checkDeck(deck)
    expect(problems.join()).toContain('x')
    expect(problems.join()).toContain('style')
  })

  it('超页数 / 超块数 / 超长文本被报出', () => {
    const tooManySlides: SlideDeck = {
      ...createEmptyDeck(),
      slides: Array.from({ length: MAX_SLIDES + 1 }, (_, i) => ({
        id: `s${i}`,
        master: 'content' as const,
        layout: 'bullets-only' as const,
        blocks: [],
      })),
    }
    expect(checkDeck(tooManySlides).problems.length).toBeGreaterThan(0)

    const deck = createEmptyDeck()
    deck.slides[0].notes = 'x'.repeat(MAX_TEXT_LEN + 1)
    expect(checkDeck(deck).problems.join()).toContain('讲稿')
  })

  it('未知 override 维度被报出', () => {
    const deck = createEmptyDeck()
    ;(deck.slides[0].overrides as Record<string, string>) = { x: '1' }
    expect(checkDeck(deck).problems.join()).toContain('overrides')
  })
})

describe('serializeDeck / normalizeDeck', () => {
  it('序列化是稳定格式（便于 diff）', () => {
    const deck = createEmptyDeck('季度')
    const once = serializeDeck(deck)
    const twice = serializeDeck(parseDeck(once)!)
    expect(twice).toBe(once)
    expect(once.endsWith('\n')).toBe(true)
  })

  it('归一化补齐缺失 id / slot，不改已有内容', () => {
    const deck = normalizeDeck({
      kind: DECK_KIND,
      version: 1,
      size: { w: DESIGN_W, h: DESIGN_H },
      theme: 'paper',
      slides: [
        {
          id: '',
          master: 'cover',
          layout: 'title',
          blocks: [{ id: '', slot: '', type: 'text', text: '保留' }],
        },
      ],
    })
    expect(deck.theme).toBe('paper')
    expect(deck.slides[0].id).not.toBe('')
    expect(deck.slides[0].blocks[0].text).toBe('保留')
    expect(deck.slides[0].blocks[0].id).not.toBe('')
  })
})
