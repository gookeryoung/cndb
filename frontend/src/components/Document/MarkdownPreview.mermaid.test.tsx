import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { renderProviders } from '@/test/render-providers'
import MarkdownPreview from './MarkdownPreview'

/** 正文里的 ```mermaid 围栏应渲染成图，而不是代码块（ADR 0212 P3） */
describe('MarkdownPreview 的 Mermaid 围栏', () => {
  it('mermaid 围栏换成图块，不再走代码块', async () => {
    renderProviders(
      <MarkdownPreview content={'前文\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\n后文\n'} />,
    )
    const block = await screen.findByTestId('cn-mermaid-block')
    expect(block).toBeInTheDocument()
    expect(screen.getByTestId('cn-mermaid-badge')).toHaveTextContent('Mermaid · 流程图')
    // 图上不该再出现代码块的复制按钮
    expect(screen.queryByTestId('cn-codeblock')).not.toBeInTheDocument()
    expect(screen.getByText('前文')).toBeInTheDocument()
  })

  it('白名单外的图类型仍出图块，但给占位而不是渲染', async () => {
    renderProviders(<MarkdownPreview content={'```mermaid\npie\n  "a": 1\n```\n'} />)
    expect(await screen.findByTestId('cn-mermaid-unsupported')).toBeInTheDocument()
    expect(screen.queryByTestId('cn-mermaid-svg')).not.toBeInTheDocument()
  })

  it('非 mermaid 的代码块保持原样', async () => {
    renderProviders(<MarkdownPreview content={'```ts\nconst a = 1\n```\n'} />)
    expect(await screen.findByTestId('cn-codeblock')).toBeInTheDocument()
    expect(screen.queryByTestId('cn-mermaid-block')).not.toBeInTheDocument()
  })

  it('渲染失败时正文其余部分照常显示（单块降级）', async () => {
    // jsdom 里没有布局能力，Mermaid 的真实渲染会失败——正好用来验证降级不阻断整篇
    renderProviders(
      <MarkdownPreview content={'标题前的正文\n\n```mermaid\nflowchart TD\n  A --> B\n```\n'} />,
    )
    expect(await screen.findByTestId('cn-mermaid-block')).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.queryByTestId('cn-mermaid-svg') ?? screen.queryByTestId('cn-mermaid-failed'),
      ).not.toBeNull(),
    )
    expect(screen.getByText('标题前的正文')).toBeInTheDocument()
  })
})
