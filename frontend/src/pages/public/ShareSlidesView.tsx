/**
 * 分享页的演示文稿只读视图（ADR 0254 D14）.
 *
 * 三条口径：
 * 1. **不加载编辑器**：这里只 import 布局求解器与 `SlideRenderer`，绝不碰
 *    `SlidesEditor`（H31 / H96：公开页不该拉进编辑 chunk）。
 * 2. **无写入口**：没有页列表交互、没有导出；分享是只读浏览场景（与白板 / 流程图同口径）。
 * 3. **正文非法时不白屏**：deck 解析失败给出可读提示，而不是渲染空页。
 */
import { useMemo, useState } from 'react'
import { Alert, Button, Space, Typography } from 'antd'
import { LeftOutlined, RightOutlined } from '@ant-design/icons'

import SlideRenderer from '@/pages/documents/slides/SlideRenderer'
import { parseDeck } from '@/pages/documents/slides/deckSchema'
import { layoutDeck } from '@/pages/documents/slides/slidesLayout'

const { Text } = Typography

export interface ShareSlidesViewProps {
  content: string
  title?: string
}

export default function ShareSlidesView({ content, title }: ShareSlidesViewProps) {
  const deck = useMemo(() => parseDeck(content, title), [content, title])
  const [index, setIndex] = useState(0)

  const tree = useMemo(() => (deck ? layoutDeck(deck) : null), [deck])
  if (!deck || !tree) {
    return (
      <Alert
        type="warning"
        showIcon
        data-testid="share-slides-invalid"
        title="演示文稿无法渲染"
        description="正文不是合法的演示文稿数据；内容仍完整保存在文档版本里。"
      />
    )
  }

  const total = tree.slides.length
  const safeIndex = Math.min(index, total - 1)
  const canPrev = safeIndex > 0
  const canNext = safeIndex < total - 1

  return (
    <div data-testid="share-slides">
      <div
        style={{
          border: '1px solid var(--cn-border)',
          borderRadius: 'var(--cn-radius-base)',
          overflow: 'hidden',
          background: tree.slides[safeIndex]?.background,
        }}
      >
        <SlideRenderer tree={tree} index={safeIndex} testId="share-slides-page" />
      </div>
      {total > 1 && (
        <Space style={{ marginTop: 12, width: '100%', justifyContent: 'center' }}>
          <Button
            size="small"
            icon={<LeftOutlined />}
            disabled={!canPrev}
            aria-label="上一页"
            data-testid="share-slides-prev"
            onClick={() => setIndex(i => Math.max(0, i - 1))}
          />
          <Text type="secondary" data-testid="share-slides-index">
            {safeIndex + 1} / {total}
          </Text>
          <Button
            size="small"
            icon={<RightOutlined />}
            disabled={!canNext}
            aria-label="下一页"
            data-testid="share-slides-next"
            onClick={() => setIndex(i => Math.min(total - 1, i + 1))}
          />
        </Space>
      )}
    </div>
  )
}
