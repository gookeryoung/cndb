/** PageHead 组件测试（ADR 0213 P1）：class 契约 + 槽位 + testId 透传. */

import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import PageHead from './PageHead'

describe('PageHead', () => {
  it('输出与手写页头一致的 DOM 与 class', () => {
    const { container } = render(
      <PageHead
        icon={<span data-testid="icon" />}
        title="内容模板"
        subtitle="Markdown 正文骨架"
        actions={<button type="button">新建</button>}
        testId="content-head"
      />,
    )
    const header = container.querySelector('header.cn-page-head')
    expect(header).not.toBeNull()
    expect(header).toHaveAttribute('data-testid', 'content-head')
    expect(container.querySelector('.cn-page-head-main')).not.toBeNull()
    expect(container.querySelector('.cn-page-head-icon')).not.toBeNull()
    expect(container.querySelector('.cn-page-head-text')).not.toBeNull()
    expect(container.querySelector('.cn-page-head-sub')).toHaveTextContent('Markdown 正文骨架')
    expect(container.querySelector('.cn-page-head-actions')).not.toBeNull()
  })

  it('meta 渲染为 cn-page-head-meta 并保留 title 悬停', () => {
    const { container } = render(
      <PageHead title="导出模板" meta={<span title="完整说明">左清单右配置</span>} />,
    )
    const meta = container.querySelector('.cn-page-head-meta')
    expect(meta).not.toBeNull()
    expect(meta).toHaveTextContent('左清单右配置')
  })

  it('图标 / 副标题 / 操作区缺失时不留空壳', () => {
    const { container } = render(<PageHead title="纯标题" />)
    expect(container.querySelector('.cn-page-head-icon')).toBeNull()
    expect(container.querySelector('.cn-page-head-sub')).toBeNull()
    expect(container.querySelector('.cn-page-head-actions')).toBeNull()
    expect(container.querySelector('.cn-page-head-title')).toHaveTextContent('纯标题')
  })

  it('标题渲染为 h1（保持既有语义）', () => {
    const { container } = render(<PageHead title="白板模板" />)
    expect(container.querySelector('h1.cn-page-head-title')).not.toBeNull()
  })
})
