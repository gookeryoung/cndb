/**
 * 演示文稿布局求解器的 golden fixtures（ADR 0254 C8 / I2 / H119 / P3）.
 *
 * `expected.json` 是**唯一裁判**：Python 侧 `services/slides/layout.py`（P3 的无头求解器）
 * 读同一份文件逐元素比对，容差 0。任何一侧改动导致几何 / 字号 / 配色变化都必须
 * 同时更新 `expected.json`，否则两侧测试之一必红——这正是「禁止只改一侧」的
 * 可执行形态（与 ADR 0256 的思维导图对拍同一范式）。
 *
 * `themes.json` 把主题 token 表也钉住：Python 侧镜像的主题必须逐值相等（C4 的
 * 「键集 / 取值单一来源」跨语言可校验）。
 *
 * 生成方式（仅在**两侧实现都确认正确**后执行）：
 *   UPDATE_FIXTURES=1 pnpm vitest run src/pages/documents/slides/slidesLayout.fixtures.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { DECK_KIND, DESIGN_H, DESIGN_W, MAX_TEXT_LEN, type SlideDeck } from './deckSchema'
import { layoutDeck, type SlideLayoutTree } from './slidesLayout'
import { THEMES, THEME_IDS } from './theme'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURE_DIR = join(HERE, '__fixtures__', 'layout')

interface FixtureDeck {
  id: string
  deck: SlideDeck
}

/** 覆盖：4 种 master × 3 种 layout、8 种 block、overrides 三个维度、未知 slot 归并 */
const DECKS: FixtureDeck[] = [
  {
    id: 'cover-title',
    deck: {
      kind: DECK_KIND,
      version: 1,
      size: { w: DESIGN_W, h: DESIGN_H },
      theme: 'graphite',
      slides: [
        {
          id: 's1',
          master: 'cover',
          layout: 'title',
          notes: '开场',
          blocks: [
            { id: 'b1', slot: 'title', type: 'text', text: '季度经营复盘' },
            { id: 'b2', slot: 'subtitle', type: 'text', text: '2026 Q4 · 产品部' },
          ],
        },
      ],
    },
  },
  {
    id: 'content-bullets',
    deck: {
      kind: DECK_KIND,
      version: 1,
      size: { w: DESIGN_W, h: DESIGN_H },
      theme: 'ocean',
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
      ],
    },
  },
  {
    id: 'split-left-mixed',
    deck: {
      kind: DECK_KIND,
      version: 1,
      size: { w: DESIGN_W, h: DESIGN_H },
      theme: 'paper',
      slides: [
        {
          id: 's1',
          master: 'content',
          layout: 'split-left',
          blocks: [
            { id: 'b1', slot: 'title', type: 'text', text: '对比' },
            { id: 'b2', slot: 'body', type: 'bullets', items: ['左文'] },
            { id: 'b3', slot: 'aside', type: 'chartRef', chart: { template: 'stacked-bar-horizontal' } },
          ],
        },
      ],
    },
  },
  {
    id: 'all-eight-blocks',
    deck: {
      kind: DECK_KIND,
      version: 1,
      size: { w: DESIGN_W, h: DESIGN_H },
      theme: 'sunrise',
      slides: [
        {
          id: 's1',
          master: 'content',
          layout: 'bullets-only',
          blocks: [
            { id: 'b1', slot: 'body', type: 'text', text: '正文' },
            { id: 'b2', slot: 'body', type: 'bullets', items: ['要点'] },
            { id: 'b3', slot: 'body', type: 'image', assetKey: 'k1', alt: '图' },
            { id: 'b4', slot: 'body', type: 'tableRef', tableId: 7 },
            { id: 'b5', slot: 'body', type: 'chartRef', chart: { template: 'line' } },
            { id: 'b6', slot: 'body', type: 'quote', quote: '引用内容' },
            { id: 'b7', slot: 'body', type: 'code', code: 'const a = 1' },
            { id: 'b8', slot: 'body', type: 'kpi', label: '留存', value: '91%' },
          ],
        },
      ],
    },
  },
  {
    id: 'overrides-emphasis-center',
    deck: {
      kind: DECK_KIND,
      version: 1,
      size: { w: DESIGN_W, h: DESIGN_H },
      theme: 'forest',
      slides: [
        {
          id: 's1',
          master: 'section',
          layout: 'title',
          overrides: { align: 'center', emphasis: 'high', gap: 'lg' },
          blocks: [
            { id: 'b1', slot: 'title', type: 'text', text: '第一部分' },
            { id: 'b2', slot: 'subtitle', type: 'text', text: '核心概念' },
          ],
        },
      ],
    },
  },
  {
    id: 'overrides-emphasis-low-right',
    deck: {
      kind: DECK_KIND,
      version: 1,
      size: { w: DESIGN_W, h: DESIGN_H },
      theme: 'midnight',
      slides: [
        {
          id: 's1',
          master: 'end',
          layout: 'title',
          overrides: { align: 'right', emphasis: 'low', gap: 'sm' },
          blocks: [{ id: 'b1', slot: 'title', type: 'text', text: '谢谢' }],
        },
      ],
    },
  },
  {
    id: 'orphan-slot-merged',
    deck: {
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
            { id: 'b1', slot: 'title', type: 'text', text: '标题' },
            { id: 'b9', slot: 'nowhere', type: 'text', text: '孤儿块' },
          ],
        },
      ],
    },
  },
  {
    id: 'multi-slide-deck',
    deck: {
      kind: DECK_KIND,
      version: 1,
      size: { w: DESIGN_W, h: DESIGN_H },
      theme: 'midnight',
      slides: [
        {
          id: 's1',
          master: 'cover',
          layout: 'title',
          blocks: [{ id: 'b1', slot: 'title', type: 'text', text: '封面' }],
        },
        {
          id: 's2',
          master: 'content',
          layout: 'bullets-only',
          blocks: [
            { id: 'b2', slot: 'title', type: 'text', text: '内容' },
            { id: 'b3', slot: 'body', type: 'bullets', items: ['一', '二', '三'] },
          ],
        },
        {
          id: 's3',
          master: 'end',
          layout: 'title',
          blocks: [{ id: 'b4', slot: 'title', type: 'text', text: '结尾' }],
        },
      ],
    },
  },
]

const updating = process.env.UPDATE_FIXTURES === '1'

describe('演示文稿布局 golden fixtures（H119 容差 0）', () => {
  if (updating) {
    it('重新生成 expected.json 与 themes.json', () => {
      const expected: Record<string, SlideLayoutTree> = {}
      for (const fixture of DECKS) expected[fixture.id] = layoutDeck(fixture.deck)
      writeFileSync(
        join(FIXTURE_DIR, 'expected.json'),
        `${JSON.stringify(expected, null, 2)}\n`,
        'utf8',
      )
      const themes: Record<string, unknown> = {}
      for (const id of THEME_IDS) themes[id] = THEMES[id]
      writeFileSync(
        join(FIXTURE_DIR, 'themes.json'),
        `${JSON.stringify(themes, null, 2)}\n`,
        'utf8',
      )
      // 输入也落盘：Python 侧要读同一份 deck 才能对拍（不复制 deck 定义）
      const inputs: Record<string, SlideDeck> = {}
      for (const fixture of DECKS) inputs[fixture.id] = fixture.deck
      writeFileSync(
        join(FIXTURE_DIR, 'decks.json'),
        `${JSON.stringify(inputs, null, 2)}\n`,
        'utf8',
      )
      expect(Object.keys(expected)).toHaveLength(DECKS.length)
    })
    return
  }

  const expected = JSON.parse(
    readFileSync(join(FIXTURE_DIR, 'expected.json'), 'utf8'),
  ) as Record<string, SlideLayoutTree>

  for (const fixture of DECKS) {
    it(`${fixture.id}：与期望布局一致`, () => {
      const want = expected[fixture.id]
      expect(want, `expected.json 缺少用例 ${fixture.id}`).toBeDefined()
      expect(layoutDeck(fixture.deck)).toEqual(want)
    })
  }

  it('每个 fixture 用例都在 expected.json 里有对应项（不留孤儿）', () => {
    const ids = new Set(DECKS.map(fixture => fixture.id))
    for (const key of Object.keys(expected)) expect(ids.has(key)).toBe(true)
  })

  it('主题表与 themes.json 一致（Python 镜像的比对面）', () => {
    const themes = JSON.parse(readFileSync(join(FIXTURE_DIR, 'themes.json'), 'utf8')) as Record<
      string,
      unknown
    >
    expect(Object.keys(themes).sort()).toEqual([...THEME_IDS].sort())
    for (const id of THEME_IDS) expect(themes[id]).toEqual(THEMES[id])
  })

  it('fixtures 都满足写入口上限（不会被 validate_deck 打回）', () => {
    for (const fixture of DECKS) {
      for (const slide of fixture.deck.slides) {
        expect(slide.blocks.length).toBeLessThanOrEqual(40)
        for (const block of slide.blocks) {
          expect((block.text ?? '').length).toBeLessThanOrEqual(MAX_TEXT_LEN)
        }
      }
    }
  })
})
