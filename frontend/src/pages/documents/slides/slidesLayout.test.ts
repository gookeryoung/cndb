/**
 * 布局求解器（ADR 0254 C3 / C8 / I2 / H119）.
 *
 * 关键断言是「几何唯一且可用」：同一 deck 幂等、元素不越界、无重叠、
 * 字号只来自主题字号阶、payload 不带几何键（I1）。
 */
import { describe, expect, it } from 'vitest'

import {
  DECK_KIND,
  DESIGN_H,
  DESIGN_W,
  type SlideDeck,
  type SlidePage,
} from './deckSchema'
import { EMU_PER_PX, layoutDeck, pxToEmu } from './slidesLayout'
import { THEMES } from './theme'

function page(overrides: Partial<SlidePage> = {}): SlidePage {
  return {
    id: 's1',
    master: 'content',
    layout: 'bullets-only',
    blocks: [
      { id: 'b1', slot: 'title', type: 'text', text: '关键指标' },
      { id: 'b2', slot: 'body', type: 'bullets', items: ['收入 +23%', '留存 91%'] },
    ],
    ...overrides,
  }
}

function deck(pages: SlidePage[] = [page()], theme = 'graphite'): SlideDeck {
  return {
    kind: DECK_KIND,
    version: 1,
    size: { w: DESIGN_W, h: DESIGN_H },
    theme,
    slides: pages,
  }
}

describe('layoutDeck 基础口径', () => {
  it('输出 16:9 设计空间与主题快照', () => {
    const tree = layoutDeck(deck(), 'ocean')
    expect(tree.size).toEqual({ w: DESIGN_W, h: DESIGN_H })
    expect(tree.theme.id).toBe('ocean')
    expect(tree.theme.colors.brand).toBe(THEMES.ocean.colors.brand)
  })

  it('幂等：同一 deck + 同主题 → 逐字节相同', () => {
    const once = layoutDeck(deck(), 'graphite')
    const twice = layoutDeck(deck(), 'graphite')
    expect(JSON.stringify(once)).toBe(JSON.stringify(twice))
  })

  it('元素顺序 = slot 声明顺序 × slot 内块顺序（确定性）', () => {
    const tree = layoutDeck(deck())
    expect(tree.slides[0].elements.map(element => element.blockId)).toEqual(['b1', 'b2'])
  })

  it('坐标为整数（两端对拍的前提）', () => {
    for (const element of layoutDeck(deck()).slides[0].elements) {
      for (const value of Object.values(element.frame)) {
        expect(Number.isInteger(value)).toBe(true)
      }
      expect(Number.isInteger(element.fontSize)).toBe(true)
    }
  })
})

describe('几何约束（H119：越界 0 / 无重叠）', () => {
  const layouts = ['title', 'split-left', 'bullets-only'] as const
  const masters = ['cover', 'section', 'content', 'end'] as const

  it.each(layouts.flatMap(layout => masters.map(master => [master, layout] as const)))(
    '%s + %s：所有元素在页面内',
    (master, layout) => {
      const tree = layoutDeck(deck([page({ master, layout })]))
      for (const element of tree.slides[0].elements) {
        const { x, y, w, h } = element.frame
        expect(x).toBeGreaterThanOrEqual(0)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(x + w).toBeLessThanOrEqual(DESIGN_W + 1)
        expect(y + h).toBeLessThanOrEqual(DESIGN_H + 1)
        expect(w).toBeGreaterThan(0)
        expect(h).toBeGreaterThan(0)
      }
    },
  )

  it('同一页的元素不重叠', () => {
    const tree = layoutDeck(deck([page({ layout: 'bullets-only' })]))
    const frames = tree.slides[0].elements.map(element => element.frame)
    for (let i = 0; i < frames.length; i += 1) {
      for (let j = i + 1; j < frames.length; j += 1) {
        const a = frames[i]
        const b = frames[j]
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        expect(overlapX <= 0 || overlapY <= 0).toBe(true)
      }
    }
  })

  it('未知 slot 的块并入 body（不丢内容）', () => {
    const tree = layoutDeck(
      deck([
        page({
          blocks: [
            { id: 'b1', slot: 'title', type: 'text', text: '标题' },
            { id: 'b9', slot: 'nowhere', type: 'text', text: '孤儿块' },
          ],
        }),
      ]),
    )
    expect(tree.slides[0].elements.map(element => element.blockId)).toContain('b9')
  })
})

describe('字号与样式来自主题（不测量文本）', () => {
  it('标题字号取主题 pageTitle 档', () => {
    const tree = layoutDeck(deck(), 'graphite')
    const title = tree.slides[0].elements.find(element => element.blockId === 'b1')!
    expect(title.fontSize).toBe(THEMES.graphite.fontSizes[0])
  })

  it('换主题改变字号档与配色，不改页序与内容', () => {
    const graphite = layoutDeck(deck(), 'graphite')
    const midnight = layoutDeck(deck(), 'midnight')
    expect(midnight.slides[0].elements.map(e => e.blockId)).toEqual(
      graphite.slides[0].elements.map(e => e.blockId),
    )
    expect(midnight.slides[0].background).not.toBe(graphite.slides[0].background)
  })

  it('payload 不带几何 / 样式键（I1）', () => {
    const tree = layoutDeck(deck())
    for (const element of tree.slides[0].elements) {
      const payload = element.payload as Record<string, unknown>
      for (const key of ['x', 'y', 'width', 'height', 'style']) {
        expect(payload).not.toHaveProperty(key)
      }
    }
  })

  it('emphasis override 只放大标题类，正文不变', () => {
    const base = layoutDeck(deck())
    const emphasized = layoutDeck(
      deck([page({ overrides: { emphasis: 'high' } })]),
    )
    const baseTitle = base.slides[0].elements[0].fontSize
    const emphTitle = emphasized.slides[0].elements[0].fontSize
    expect(emphTitle).toBeGreaterThan(baseTitle)
    const baseBody = base.slides[0].elements[1].fontSize
    const emphBody = emphasized.slides[0].elements[1].fontSize
    expect(emphBody).toBe(baseBody)
  })
})

describe('EMU 换算（H119：1px = 9525 只写一处）', () => {
  it('常量与换算', () => {
    expect(EMU_PER_PX).toBe(9525)
    expect(pxToEmu(1)).toBe(9525)
    expect(pxToEmu(1280)).toBe(12192000)
  })
})
