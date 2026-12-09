/**
 * SlidesEditor（ADR 0254 C1 / C2 / P0）.
 *
 * 断言「deck 是唯一真相」：所有操作只回调新正文，编辑器不自持内容状态；
 * 几何不写进正文（I1）；导出把布局树交给宿主（D8）。
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderProviders } from '@/test/render-providers'

import SlidesEditor from './SlidesEditor'
import { DECK_KIND, DESIGN_H, DESIGN_W, parseDeck, serializeDeck, createEmptyDeck } from './deckSchema'

function deckContent() {
  return serializeDeck({
    kind: DECK_KIND,
    version: 1,
    size: { w: DESIGN_W, h: DESIGN_H },
    theme: 'graphite',
    slides: [
      {
        id: 's1',
        master: 'cover',
        layout: 'title',
        blocks: [
          { id: 'b1', slot: 'title', type: 'text', text: '季度经营复盘' },
          { id: 'b2', slot: 'subtitle', type: 'text', text: '2026 Q4' },
        ],
      },
      {
        id: 's2',
        master: 'content',
        layout: 'bullets-only',
        blocks: [{ id: 'b3', slot: 'title', type: 'text', text: '关键指标' }],
      },
    ],
  })
}

function setup(overrides: Partial<Parameters<typeof SlidesEditor>[0]> = {}) {
  const onChange = vi.fn()
  const onExport = vi.fn()
  renderProviders(
    <SlidesEditor content={deckContent()} onChange={onChange} onExport={onExport} {...overrides} />,
  )
  return { onChange, onExport }
}

describe('SlidesEditor', () => {
  it('渲染页列表与画布（页数与正文一致）', () => {
    setup()
    expect(screen.getByTestId('slides-editor')).toBeInTheDocument()
    expect(screen.getByTestId('slides-page-0')).toBeInTheDocument()
    expect(screen.getByTestId('slides-page-1')).toBeInTheDocument()
    expect(screen.getByTestId('slides-preview')).toBeInTheDocument()
  })

  it('切换页只改选中页，不写正文', () => {
    const { onChange } = setup()
    fireEvent.click(screen.getByTestId('slides-page-1'))
    expect(screen.getByTestId('slides-inspector')).toHaveTextContent('关键指标')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('改正文文本回调新 deck 且不含几何键（I1）', () => {
    const { onChange } = setup()
    const area = screen.getByTestId('slides-text-b1')
    fireEvent.change(area, { target: { value: '改后的标题' } })
    expect(onChange).toHaveBeenCalled()
    const next = onChange.mock.calls[0][0] as string
    expect(next).toContain('改后的标题')
    // 正文里绝不出现布局坐标
    const parsed = parseDeck(next)!
    for (const block of parsed.slides.flatMap(slide => slide.blocks)) {
      for (const key of ['x', 'y', 'width', 'height', 'style']) {
        expect(block).not.toHaveProperty(key)
      }
    }
  })

  it('换主题回调新 deck，页与块数不变（C4：只改视觉）', () => {
    const { onChange } = setup()
    fireEvent.mouseDown(screen.getByTestId('slides-theme-select'))
    fireEvent.click(screen.getByTitle('午夜'))
    const next = parseDeck(onChange.mock.calls[0][0] as string)!
    expect(next.theme).toBe('midnight')
    expect(next.slides).toHaveLength(2)
    expect(next.slides[0].blocks).toHaveLength(2)
  })

  it('换 layout 只改该页属性', () => {
    const { onChange } = setup()
    fireEvent.mouseDown(screen.getByTestId('slides-layout-select'))
    fireEvent.click(screen.getByTitle('左文右图'))
    const next = parseDeck(onChange.mock.calls[0][0] as string)!
    expect(next.slides[0].layout).toBe('split-left')
    expect(next.slides[1].layout).toBe('bullets-only')
  })

  it('新增页：回调 3 页且新页是内容页', () => {
    const { onChange } = setup()
    fireEvent.click(screen.getByTestId('slides-add-page'))
    const next = parseDeck(onChange.mock.calls[0][0] as string)!
    expect(next.slides).toHaveLength(3)
    expect(next.slides[2].master).toBe('content')
  })

  it('删除页：回调少一页（受控组件不回改自身，另起一次渲染验删除）', () => {
    const onChange = vi.fn()
    renderProviders(<SlidesEditor content={deckContent()} onChange={onChange} />)
    fireEvent.click(screen.getByTestId('slides-page-1'))
    fireEvent.click(screen.getByTestId('slides-remove-page'))
    const next = parseDeck(onChange.mock.calls[0][0] as string)!
    expect(next.slides).toHaveLength(1)
    expect(next.slides[0].id).toBe('s1')
  })

  it('添加内容块写入语义字段，不带几何', () => {
    const { onChange } = setup()
    fireEvent.click(screen.getByTestId('slides-add-block-kpi'))
    const next = parseDeck(onChange.mock.calls[0][0] as string)!
    const added = next.slides[0].blocks.at(-1)!
    expect(added.type).toBe('kpi')
    expect(added).not.toHaveProperty('x')
  })

  it('讲稿可编辑并进正文（D11：讲稿纳入检索面）', () => {
    const { onChange } = setup()
    fireEvent.change(screen.getByTestId('slides-notes'), {
      target: { value: '开场 30 秒' },
    })
    const next = parseDeck(onChange.mock.calls[0][0] as string)!
    expect(next.slides[0].notes).toBe('开场 30 秒')
  })

  it('导出把布局树交给宿主（D8：服务端只做机械翻译）', () => {
    const { onExport } = setup()
    fireEvent.click(screen.getByTestId('slides-export-pptx'))
    expect(onExport).toHaveBeenCalledTimes(1)
    const [format, tree] = onExport.mock.calls[0] as [string, { slides: unknown[] }]
    expect(format).toBe('pptx')
    expect(tree.slides).toHaveLength(2)
  })

  it('只读态不出现新增 / 删除 / 导出入口', () => {
    const onChange = vi.fn()
    renderProviders(<SlidesEditor content={deckContent()} onChange={onChange} readOnly />)
    expect(screen.queryByTestId('slides-add-page')).not.toBeInTheDocument()
    expect(screen.queryByTestId('slides-remove-page')).not.toBeInTheDocument()
  })

  it('正文非法时不覆盖用户数据，给出只读提示（I3 口径）', () => {
    const onChange = vi.fn()
    renderProviders(<SlidesEditor content="not a deck" onChange={onChange} />)
    expect(screen.getByTestId('slides-invalid')).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('空正文按空白 deck 渲染（新建场景）', () => {
    const onChange = vi.fn()
    renderProviders(<SlidesEditor content="" onChange={onChange} title="我的演示" />)
    expect(screen.getByTestId('slides-editor')).toBeInTheDocument()
    // 空 deck 的封面标题取文档标题
    expect(screen.getByTestId('slides-preview')).toHaveTextContent('我的演示')
  })

  it('createEmptyDeck 输出可被 parseDeck 往返', () => {
    const raw = serializeDeck(createEmptyDeck('往返'))
    expect(parseDeck(raw)!.slides[0].blocks[0].text).toBe('往返')
  })
})

describe('SlidesEditor：另存为模板（ADR 0254 P2）', () => {
  it('按钮把当前 deck 正文交给宿主', () => {
    const onChange = vi.fn()
    const onSaveAsTemplate = vi.fn()
    renderProviders(
      <SlidesEditor
        content={deckContent()}
        onChange={onChange}
        onSaveAsTemplate={onSaveAsTemplate}
      />,
    )
    fireEvent.click(screen.getByTestId('slides-save-as-template'))
    expect(onSaveAsTemplate).toHaveBeenCalledTimes(1)
    const deckJson = onSaveAsTemplate.mock.calls[0][0] as string
    const parsed = parseDeck(deckJson)!
    expect(parsed.kind).toBe(DECK_KIND)
    expect(parsed.slides).toHaveLength(2)
  })

  it('不传回调时不显示入口（分享 / 只读场景）', () => {
    const onChange = vi.fn()
    renderProviders(<SlidesEditor content={deckContent()} onChange={onChange} />)
    expect(screen.queryByTestId('slides-save-as-template')).not.toBeInTheDocument()
  })

  it('只读态不显示入口', () => {
    const onChange = vi.fn()
    const onSaveAsTemplate = vi.fn()
    renderProviders(
      <SlidesEditor content={deckContent()} onChange={onChange} readOnly onSaveAsTemplate={onSaveAsTemplate} />,
    )
    expect(screen.queryByTestId('slides-save-as-template')).not.toBeInTheDocument()
  })
})
