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

describe('渲染样式（ADR 0258 P0 / I1 / I2）', () => {
  it('节点与连线取样式色板；切样式不改变节点几何', () => {
    const plain = `mindmap
%% cndb:type=orgchart
  root((季度目标))
    客户
    收入`
    const themed = `mindmap
%% cndb:type=orgchart
%% cndb:theme=ocean
  root((季度目标))
    客户
    收入`

    const { container: base } = render(<MindmapSprite code={plain} />)
    const { container: ocean } = render(<MindmapSprite code={themed} />)

    // 几何不变（I1 / H123）：节点 rect 的 x/y/width/height 完全相等
    const geom = (root: HTMLElement) =>
      [...root.querySelectorAll('[data-testid="cn-mindmap-node"] rect')].map(rect => [
        rect.getAttribute('x'),
        rect.getAttribute('y'),
        rect.getAttribute('width'),
        rect.getAttribute('height'),
      ])
    expect(geom(ocean)).toEqual(geom(base))

    // 涂装变化：ocean 根档 #0F3B5C、连线 #2C6E93
    const rootRect = ocean.querySelector('[data-testid="cn-mindmap-node"][data-depth="0"] rect')!
    expect(rootRect.getAttribute('fill')).toBe('#0F3B5C')
    expect(ocean.querySelector('.cn-mindmap-edges path')!.getAttribute('stroke')).toBe('#2C6E93')
  })

  it('分支着色：一级第 i 个分支取档 i，子树继承同档（I2）', () => {
    const code = `mindmap
%% cndb:type=tree
%% cndb:theme=classic
  root((根))
    甲
      甲一
    乙`
    const { container } = render(<MindmapSprite code={code} />)
    const fillOf = (branch: string, depth: string) =>
      container
        .querySelector(`[data-testid="cn-mindmap-node"][data-branch="${branch}"][data-depth="${depth}"] rect`)!
        .getAttribute('fill')
    // 分支 0 = levels[0]，分支 1 = levels[1]
    expect(fillOf('0', '1')).toBe('#E8EDF3')
    expect(fillOf('1', '1')).toBe('#E6F0EA')
    // 子树继承：分支 0 的第 2 层与分支 0 的第 1 层同色
    expect(fillOf('0', '2')).toBe(fillOf('0', '1'))
  })

  it('auto 用界面变量，不写死 hex（H106）', () => {
    const code = `mindmap
%% cndb:type=tree
  root((根))
    分支`
    const { container } = render(<MindmapSprite code={code} />)
    const rect = container.querySelector('[data-testid="cn-mindmap-node"][data-depth="1"] rect')!
    expect(rect.getAttribute('fill')).toMatch(/^var\(--cn-/)
  })
})

describe('MindmapSprite：线形随主题（ADR 0259）', () => {
  it('不同主题输出不同 d（线形由主题决定）', () => {
    const base = 'mindmap\n%% cndb:type=orgchart\n  root((中心))\n    分支一\n    分支二'
    const dOf = (theme: string) => {
      const { container, unmount } = render(
        <MindmapSprite code={`${base}\n%% cndb:theme=${theme}`} />,
      )
      const d = container.querySelector('.cn-mindmap-edges path')?.getAttribute('d') ?? ''
      unmount()
      return d
    }
    const elbow = dOf('classic')
    const rounded = dOf('ocean')
    const straight = dOf('mono')
    expect(elbow).not.toBe('')
    expect(rounded).not.toBe(elbow)
    expect(straight).not.toBe(elbow)
    // straight 只有两个折点（一个 L）
    expect(straight.match(/L/g)).toHaveLength(1)
  })

  it('线宽取主题值（C7 单源：不再写死 1.4）', () => {
    const { container } = render(
      <MindmapSprite code={'mindmap\n%% cndb:type=orgchart\n%% cndb:theme=ocean\n  root((中心))\n    分支'} />,
    )
    const path = container.querySelector('.cn-mindmap-edges path')!
    expect(Number(path.getAttribute('stroke-width'))).toBeCloseTo(2.0, 2)
  })

  it('ocean 主题带箭头（arrow=end → polygon）', () => {
    const { container, queryAllByTestId } = render(
      <MindmapSprite code={'mindmap\n%% cndb:type=orgchart\n%% cndb:theme=ocean\n  root((中心))\n    分支'} />,
    )
    expect(queryAllByTestId('mindmap-arrow').length).toBeGreaterThan(0)
    expect(container.querySelector('polygon[data-testid="mindmap-arrow"]')).not.toBeNull()
  })

  it('classic 主题无箭头', () => {
    const { queryAllByTestId } = render(
      <MindmapSprite code={'mindmap\n%% cndb:type=orgchart\n%% cndb:theme=classic\n  root((中心))\n    分支'} />,
    )
    expect(queryAllByTestId('mindmap-arrow')).toHaveLength(0)
  })

  it('默认（无主题指令行）按结构兜底 elbow，零回归', () => {
    const code = 'mindmap\n%% cndb:type=orgchart\n  root((中心))\n    分支'
    const { container } = render(<MindmapSprite code={code} />)
    const d = container.querySelector('.cn-mindmap-edges path')!.getAttribute('d') ?? ''
    // elbow 是轴对齐折线（去重后至少 2 段），且默认无箭头
    expect(d.match(/L/g)!.length).toBeGreaterThanOrEqual(2)
    expect(queryArrow(container)).toBe(0)
  })

  it('fishbone 忽略主题线形（斜肋保持原生走线）', () => {
    const code = 'mindmap\n%% cndb:type=fishbone\n%% cndb:theme=mono\n  root((缺陷))\n    人\n    机'
    const { container } = render(<MindmapSprite code={code} />)
    const d = container.querySelector('.cn-mindmap-edges path')!.getAttribute('d') ?? ''
    // mono 是 straight，但 fishbone 走 native：脊线 L 形（2 段以上）
    expect(d.match(/L/g)!.length).toBeGreaterThanOrEqual(2)
  })
})

function queryArrow(container: HTMLElement): number {
  return container.querySelectorAll('polygon[data-testid="mindmap-arrow"]').length
}
