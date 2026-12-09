/**
 * 分享页演示文稿只读视图（ADR 0254 D14）.
 *
 * 三条断言：payload 内容按页渲染、翻页只在页数内、**没有写入口**（无编辑器 / 无导出）。
 * 另外钉住「正文非法时不白屏」这条降级口径。
 */
import { describe, expect, it } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderProviders } from '@/test/render-providers'

import ShareSlidesView from './ShareSlidesView'
import { DECK_KIND, DESIGN_H, DESIGN_W, serializeDeck } from '@/pages/documents/slides/deckSchema'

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
        blocks: [{ id: 'b1', slot: 'title', type: 'text', text: '第一页标题' }],
      },
      {
        id: 's2',
        master: 'content',
        layout: 'bullets-only',
        blocks: [{ id: 'b2', slot: 'title', type: 'text', text: '第二页标题' }],
      },
    ],
  })
}

describe('ShareSlidesView', () => {
  it('渲染首屏内容', () => {
    renderProviders(<ShareSlidesView content={deckContent()} title="分享的演示" />)
    expect(screen.getByTestId('share-slides-page')).toBeInTheDocument()
    expect(screen.getByTestId('share-slides-page')).toHaveTextContent('第一页标题')
  })

  it('翻页：下一页 / 上一页，且页码正确', () => {
    renderProviders(<ShareSlidesView content={deckContent()} />)
    expect(screen.getByTestId('share-slides-index')).toHaveTextContent('1 / 2')
    // 首页时「上一页」禁用
    expect(screen.getByTestId('share-slides-prev')).toBeDisabled()

    fireEvent.click(screen.getByTestId('share-slides-next'))
    expect(screen.getByTestId('share-slides-page')).toHaveTextContent('第二页标题')
    expect(screen.getByTestId('share-slides-index')).toHaveTextContent('2 / 2')
    // 末页时「下一页」禁用
    expect(screen.getByTestId('share-slides-next')).toBeDisabled()

    fireEvent.click(screen.getByTestId('share-slides-prev'))
    expect(screen.getByTestId('share-slides-page')).toHaveTextContent('第一页标题')
  })

  it('单页时不渲染翻页控件', () => {
    const onePage = serializeDeck({
      kind: DECK_KIND,
      version: 1,
      size: { w: DESIGN_W, h: DESIGN_H },
      theme: 'graphite',
      slides: [
        {
          id: 's1',
          master: 'cover',
          layout: 'title',
          blocks: [{ id: 'b1', slot: 'title', type: 'text', text: '只有一页' }],
        },
      ],
    })
    renderProviders(<ShareSlidesView content={onePage} />)
    expect(screen.queryByTestId('share-slides-next')).not.toBeInTheDocument()
  })

  it('没有写入口（D14：分享只读）', () => {
    renderProviders(<ShareSlidesView content={deckContent()} />)
    // 编辑器与导出按钮都不该出现
    expect(screen.queryByTestId('slides-editor')).not.toBeInTheDocument()
    expect(screen.queryByTestId('slides-export-pptx')).not.toBeInTheDocument()
    expect(screen.queryByTestId('slides-add-page')).not.toBeInTheDocument()
  })

  it('正文非法时给出可读提示而不是白屏', () => {
    renderProviders(<ShareSlidesView content="not a deck" />)
    expect(screen.getByTestId('share-slides-invalid')).toBeInTheDocument()
  })

  it('无脚本注入面（公开页安全）', () => {
    const { container } = renderProviders(<ShareSlidesView content={deckContent()} />)
    expect(container.querySelector('script')).toBeNull()
  })
})
