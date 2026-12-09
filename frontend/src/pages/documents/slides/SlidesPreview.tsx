/**
 * 演示文稿模板预览（ADR 0254 C5）.
 *
 * 模板预览只需要「看一眼长什么样」，所以只渲染**第一页**（其余页在新建后再看）。
 * 这里不 import 编辑器（H31：模板弹窗不该拉进编辑 chunk），只取求解器 + 渲染器。
 */
import { useMemo } from 'react'
import { Empty } from 'antd'

import SlideRenderer from './SlideRenderer'
import { parseDeck } from './deckSchema'
import { layoutDeck } from './slidesLayout'

export interface SlidesPreviewProps {
  content: string
  title?: string
}

export default function SlidesPreview({ content, title }: SlidesPreviewProps) {
  const deck = useMemo(() => parseDeck(content, title), [content, title])
  const tree = useMemo(() => (deck ? layoutDeck(deck) : null), [deck])
  if (!tree) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="无法解析演示文稿正文"
        data-testid="slides-preview-invalid"
      />
    )
  }
  return (
    <div data-testid="slides-preview-first">
      <SlideRenderer tree={tree} index={0} testId="slides-preview-page" />
    </div>
  )
}
