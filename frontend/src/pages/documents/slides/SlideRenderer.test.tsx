/**
 * SlideRenderer（ADR 0254 C1 / I2）.
 *
 * 断言「只认布局树」与「无脚本注入面」：渲染出来的文本必须来自布局树 payload，
 * 且 SVG 里没有 script / on* 属性。几何一律不在此组件里重算。
 */
import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'

import SlideRenderer from './SlideRenderer'
import { DECK_KIND, DESIGN_H, DESIGN_W, type SlideDeck } from './deckSchema'
import { layoutDeck } from './slidesLayout'

function deck(): SlideDeck {
  return {
    kind: DECK_KIND,
    version: 1,
    size: { w: DESIGN_W, h: DESIGN_H },
    theme: 'graphite',
    slides: [
      {
        id: 's1',
        master: 'content',
        layout: 'bullets-only',
        blocks: [
          { id: 'b1', slot: 'title', type: 'text', text: '关键指标' },
          { id: 'b2', slot: 'body', type: 'bullets', items: ['收入 +23%', '留存 91%'] },
        ],
      },
      {
        id: 's2',
        master: 'content',
        layout: 'bullets-only',
        blocks: [{ id: 'b3', slot: 'title', type: 'kpi', label: '留存', value: '91%' }],
      },
    ],
  }
}

const tree = layoutDeck(deck())

describe('SlideRenderer', () => {
  it('按页号渲染对应内容', () => {
    const { getByTestId } = render(<SlideRenderer tree={tree} index={0} />)
    const svg = getByTestId('slide-renderer')
    expect(svg.tagName.toLowerCase()).toBe('svg')
    expect(svg.textContent).toContain('关键指标')
    expect(svg.textContent).toContain('收入 +23%')
  })

  it('viewBox 用设计空间（缩放交给外层）', () => {
    const { getByTestId } = render(<SlideRenderer tree={tree} index={0} />)
    expect(getByTestId('slide-renderer').getAttribute('viewBox')).toBe(`0 0 ${DESIGN_W} ${DESIGN_H}`)
  })

  it('KPI 块渲染数值与标签', () => {
    const { getByTestId } = render(<SlideRenderer tree={tree} index={1} />)
    const svg = getByTestId('slide-renderer')
    expect(svg.textContent).toContain('91%')
    expect(svg.textContent).toContain('留存')
  })

  it('无脚本注入面：没有 script / on* 属性 / iframe', () => {
    const { container, getByTestId } = render(<SlideRenderer tree={tree} index={0} />)
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('iframe')).toBeNull()
    const svg = getByTestId('slide-renderer')
    for (const element of Array.from(svg.querySelectorAll('*'))) {
      for (const attr of Array.from(element.attributes)) {
        expect(attr.name.toLowerCase().startsWith('on')).toBe(false)
      }
    }
  })

  it('页面底色来自主题（换主题跟着变）', () => {
    const midnight = layoutDeck({ ...deck(), theme: 'midnight' })
    const { getByTestId } = render(<SlideRenderer tree={midnight} index={0} />)
    expect(getByTestId('slide-renderer').style.background).toBeTruthy()
    expect(midnight.slides[0].background).not.toBe(tree.slides[0].background)
  })

  it('页码越界给出明确提示（不白屏）', () => {
    const { getByTestId } = render(<SlideRenderer tree={tree} index={9} />)
    expect(getByTestId('slide-renderer-empty')).toHaveTextContent('没有这一页')
  })
})
