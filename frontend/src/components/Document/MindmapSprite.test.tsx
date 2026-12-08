/**
 * 思维导图多类别渲染器（ADR 0256 P0 / C1 / I6）.
 *
 * 三条断言口径：
 * 1. **不加载 Mermaid**：非 `mindmap` 类别走自研 SVG，`mindmap` 类别应交给 `MermaidBlock`
 *    （由 `MarkdownPreview` 分派，本组件对同类返回 null）；
 * 2. **降级保留源码**：解析失败 / 超限时给提示 + 源码块，不假装出图成功；
 * 3. **无脚本注入面**：SVG 里只有几何图元与文本，分享页同样安全。
 */
import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'

import MindmapSprite from './MindmapSprite'

const ORGCHART = `mindmap
%% cndb:type=orgchart
  root((季度目标))
    客户
      新签
    收入`

const PLAIN = `mindmap
  root((中心))
    分支`

const TOO_MANY = `mindmap
%% cndb:type=tree
  root((根))
${Array.from({ length: 305 }, (_, i) => `    子${i}`).join('\n')}`

describe('MindmapSprite', () => {
  it('非 mindmap 类别渲染出自研 SVG，节点数与层级正确', () => {
    const { container, getByTestId } = render(<MindmapSprite code={ORGCHART} />)
    expect(getByTestId('cn-mindmap-block')).toBeInTheDocument()
    // 4 个节点（根 / 客户 / 新签 / 收入）
    expect(container.querySelectorAll('[data-testid="cn-mindmap-node"]')).toHaveLength(4)
    expect(getByTestId('cn-mindmap-badge')).toHaveTextContent('组织结构图')
    // 有连线折线
    expect(container.querySelectorAll('.cn-mindmap-edges path').length).toBeGreaterThan(0)
  })

  it('不加载 Mermaid：DOM 里没有 mermaid 容器与脚本', () => {
    const { container, queryByTestId } = render(<MindmapSprite code={ORGCHART} />)
    expect(queryByTestId('cn-mermaid-block')).not.toBeInTheDocument()
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('[onclick]')).toBeNull()
  })

  it('mindmap 类别自身不渲染（由 MarkdownPreview 分流给 MermaidBlock）', () => {
    const { container } = render(<MindmapSprite code={PLAIN} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('结构无法解析：提示 + 保留源码（I3 / I6）', () => {
    // 带类别指令行才会走到本组件（`mindmap` 类别由 MermaidBlock 兜底报错，D8）
    const bad = `mindmap
%% cndb:type=tree
  root((一))
  other((二))`
    const { getByTestId } = render(<MindmapSprite code={bad} />)
    expect(getByTestId('cn-mindmap-failed')).toBeInTheDocument()
    expect(getByTestId('cn-mindmap-failed')).toHaveTextContent('结构无法解析')
    // 源码保留（Multi-root 原文仍在，不丢内容）
    expect(getByTestId('cn-mindmap-failed')).toHaveTextContent('other')
  })

  it('超出节点上限：降级为提示 + 源码，不画出不可读的图（D9）', () => {
    const { getByTestId, queryByTestId } = render(<MindmapSprite code={TOO_MANY} />)
    expect(getByTestId('cn-mindmap-degraded')).toBeInTheDocument()
    expect(queryByTestId('cn-mindmap-svg')).not.toBeInTheDocument()
  })

  it('括号图带括号装饰（只到第 2 层，边界 5）', () => {
    const brace = `mindmap
%% cndb:type=brace
  root((整机))
    硬件
      主板
    软件`
    const { container } = render(<MindmapSprite code={brace} />)
    // 第 0 层（根）与第 1 层（硬件 / 软件）有括号，第 2 层（主板）没有
    expect(container.querySelectorAll('.cn-mindmap-brace')).toHaveLength(3)
  })
})
