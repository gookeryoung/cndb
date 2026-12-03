import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { renderProviders } from '@/test/render-providers'
import MermaidBlock from './MermaidBlock'

const engine = vi.hoisted(() => ({
  calls: [] as Array<{ id: string; text: string }>,
  fail: false,
  svg: '<svg viewBox="0 0 10 10"><script>alert(1)</script><rect onload="x()" width="10" height="10"/></svg>',
}))

vi.mock('mermaid', () => ({
  default: {
    initialize: () => {},
    render: async (id: string, text: string) => {
      engine.calls.push({ id, text })
      if (engine.fail)
        throw new Error('Parse error on line 2:\n... expecting TITLE')
      return { svg: engine.svg }
    },
  },
}))

const reset = () => {
  engine.calls.length = 0
  engine.fail = false
}

describe('Mermaid 代码块', () => {
  it('白名单图类型渲染为 SVG，并去掉脚本与行内事件', async () => {
    reset()
    renderProviders(<MermaidBlock code={'flowchart TD\n  A --> B\n'} language="mermaid" />)
    expect(screen.getByTestId('cn-mermaid-loading')).toBeInTheDocument()
    const svgBox = await screen.findByTestId('cn-mermaid-svg')
    expect(svgBox.innerHTML).toContain('<rect')
    expect(svgBox.innerHTML).not.toContain('<script')
    expect(svgBox.innerHTML).not.toContain('onload')
    expect(screen.getByTestId('cn-mermaid-badge')).toHaveTextContent('Mermaid · 流程图')
    // 交给引擎的是去掉末尾换行的原文
    expect(engine.calls[0].text).toBe('flowchart TD\n  A --> B')
  })

  it('白名单外的图类型不加载引擎，保留源码并说明原因', async () => {
    reset()
    renderProviders(<MermaidBlock code={'pie\n  "a": 1\n'} language="mermaid" />)
    const box = await screen.findByTestId('cn-mermaid-unsupported')
    expect(box).toHaveTextContent('暂不支持 pie 图')
    expect(screen.queryByTestId('cn-mermaid-svg')).not.toBeInTheDocument()
    expect(engine.calls).toHaveLength(0)
  })

  it('解析失败单块降级：给出可读原因并保留源码，不抛到外层', async () => {
    reset()
    engine.fail = true
    renderProviders(<MermaidBlock code={'sequenceDiagram\n  A->>B: hi\n'} language="mermaid" />)
    const failed = await screen.findByTestId('cn-mermaid-failed')
    expect(failed).toHaveTextContent('这张图没能渲染出来')
    expect(failed).toHaveTextContent('Parse error on line 2:')
    expect(failed).toHaveTextContent('A->>B: hi')
  })

  it('源码变化后重新渲染（编辑器里改一行就应更新整张图）', async () => {
    reset()
    const { rerender } = renderProviders(<MermaidBlock code={'flowchart TD\n  A --> B'} language="mermaid" />)
    await screen.findByTestId('cn-mermaid-svg')
    rerender(<MermaidBlock code={'flowchart LR\n  A --> C'} language="mermaid" />)
    await waitFor(() => expect(engine.calls).toHaveLength(2))
    expect(engine.calls[1].text).toBe('flowchart LR\n  A --> C')
  })
})
