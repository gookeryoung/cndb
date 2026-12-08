/** MindmapPanel 组件测试（ADR 0243 P1）.
 *
 * 面板的口径是「只回调新正文，自己不改状态」（ADR 0243 D3 / D7），
 * 所以这里断言的是「点了什么 → onChange 收到什么」，而不是面板内部状态。
 */

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

import MindmapPanel from './MindmapPanel'
import { renderProviders } from '@/test/render-providers'
import { locateMindmapFence, parseMindmapTree } from './mindmapTree'

const DOC = `# 规划

\`\`\`mermaid
mindmap
  root((规划))
    分支一
      子项
    分支二
\`\`\`

正文结束。
`

function renderPanel(overrides: Partial<React.ComponentProps<typeof MindmapPanel>> = {}) {
  const onChange = vi.fn()
  renderProviders(<MindmapPanel content={DOC} onChange={onChange} {...overrides} />)
  return { onChange }
}

/** 从 onChange 收到的正文里解析出树，便于断言结构 */
function treeOf(next: string) {
  return parseMindmapTree(locateMindmapFence(next)!.code)!
}

describe('MindmapPanel', () => {
  it('无 mindmap 围栏时不渲染面板', () => {
    renderProviders(<MindmapPanel content="# 普通文档" onChange={() => {}} />)
    expect(screen.queryByTestId('mindmap-panel')).toBeNull()
  })

  it('渲染根与各级节点', () => {
    renderPanel()
    expect(screen.getByTestId('mindmap-panel')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-text-0')).toHaveTextContent('规划')
    expect(screen.getByTestId('mindmap-text-0.0')).toHaveTextContent('分支一')
    expect(screen.getByTestId('mindmap-text-0.0.0')).toHaveTextContent('子项')
    expect(screen.getByTestId('mindmap-text-0.1')).toHaveTextContent('分支二')
  })

  it('双击改名后回调新正文，围栏外不变', async () => {
    const { onChange } = renderPanel()
    fireEvent.doubleClick(screen.getByTestId('mindmap-text-0.0'))
    const input = await screen.findByTestId('mindmap-input-0.0')
    fireEvent.change(input, { target: { value: '改过的分支' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    const next = onChange.mock.calls[0]![0] as string
    expect(treeOf(next).children[0].text).toBe('改过的分支')
    // I2：围栏外逐字节不变
    expect(next.startsWith('# 规划\n\n')).toBe(true)
    expect(next.endsWith('```\n\n正文结束。\n')).toBe(true)
  })

  it('输入相同文本不触发回调（不产生空版本）', async () => {
    const { onChange } = renderPanel()
    fireEvent.doubleClick(screen.getByTestId('mindmap-text-0.0'))
    const input = await screen.findByTestId('mindmap-input-0.0')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(onChange).not.toHaveBeenCalled())
  })

  it('添加子节点 / 添加同级 / 删除都回调正确结构', async () => {
    const { onChange } = renderPanel()

    fireEvent.click(screen.getByTestId('mindmap-add-child-0.1'))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(treeOf(onChange.mock.calls[0]![0]).children[1].children.map(c => c.text)).toEqual(['新节点'])

    onChange.mockClear()
    fireEvent.click(screen.getByTestId('mindmap-add-sibling-0.0'))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(treeOf(onChange.mock.calls[0]![0]).children.map(c => c.text)).toEqual(['分支一', '新节点', '分支二'])

    onChange.mockClear()
    fireEvent.click(screen.getByTestId('mindmap-remove-0.0'))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(treeOf(onChange.mock.calls[0]![0]).children.map(c => c.text)).toEqual(['分支二'])
  })

  it('根节点不显示「删除」与「添加同级」，显示「添加子节点」', () => {
    renderPanel()
    expect(screen.queryByTestId('mindmap-remove-0')).toBeNull()
    expect(screen.queryByTestId('mindmap-add-sibling-0')).toBeNull()
    expect(screen.getByTestId('mindmap-add-child-0')).toBeInTheDocument()
  })

  it('层级按钮：降级 / 升级', async () => {
    const { onChange } = renderPanel()

    fireEvent.click(screen.getByTestId('mindmap-indent-0.1'))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(treeOf(onChange.mock.calls[0]![0]).children.map(c => c.text)).toEqual(['分支一'])

    onChange.mockClear()
    fireEvent.click(screen.getByTestId('mindmap-outdent-0.0.0'))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(treeOf(onChange.mock.calls[0]![0]).children.map(c => c.text)).toEqual(['分支一', '子项', '分支二'])
  })

  it('键盘 Tab / Shift+Tab 调层级', async () => {
    const { onChange } = renderPanel()
    fireEvent.keyDown(screen.getByTestId('mindmap-text-0.1'), { key: 'Tab' })
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(treeOf(onChange.mock.calls[0]![0]).children.map(c => c.text)).toEqual(['分支一'])
  })

  it('拖拽把节点移为目标节点的子节点', async () => {
    const { onChange } = renderPanel()
    fireEvent.dragStart(screen.getByTestId('mindmap-node-0.1'))
    fireEvent.dragOver(screen.getByTestId('mindmap-node-0.0'))
    fireEvent.drop(screen.getByTestId('mindmap-node-0.0'))

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    const tree = treeOf(onChange.mock.calls[0]![0])
    expect(tree.children.map(c => c.text)).toEqual(['分支一'])
    expect(tree.children[0].children.map(c => c.text)).toContain('分支二')
  })

  it('只读态：不渲染操作按钮，双击不进入编辑', () => {
    renderPanel({ readOnly: true })
    expect(screen.getByTestId('mindmap-readonly')).toBeInTheDocument()
    expect(screen.queryByTestId('mindmap-add-child-0.1')).toBeNull()
    fireEvent.doubleClick(screen.getByTestId('mindmap-text-0.0'))
    expect(screen.queryByTestId('mindmap-input-0.0')).toBeNull()
  })

  it('结构非法时降级为只读提示，不暴露任何操作', () => {
    // 多根 → parseMindmapTree 返回 null
    const broken = '```mermaid\nmindmap\n  a\n  b\n```'
    renderProviders(<MindmapPanel content={broken} onChange={() => {}} />)
    expect(screen.getByTestId('mindmap-panel-invalid')).toBeInTheDocument()
    expect(screen.queryByTestId('mindmap-tree')).toBeNull()
  })

  it('非法结构下任何操作都不回调（I3：不覆盖正文）', () => {
    const onChange = vi.fn()
    const broken = '```mermaid\nmindmap\n  a\n  b\n```'
    renderProviders(<MindmapPanel content={broken} onChange={onChange} />)
    expect(onChange).not.toHaveBeenCalled()
  })
})
