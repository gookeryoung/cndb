/** PathCrumb 组件测试（需求 0202 C1 / C2 / C5 / C7）.
 *
 * 三条同类应用共识是本组用例的主线：每级可点、每级是真控件、溢出折叠中间保留首尾。
 */

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PathCrumb, { planCrumb, type PathCrumbItem } from './PathCrumb'
import { renderProviders } from '@/test/render-providers'

/** 造 n 段路径（不含 current） */
function items(n: number): PathCrumbItem[] {
  return Array.from({ length: n }, (_, i) => ({
    key: `n${i}`,
    label: `层级${i}`,
    href: `/w/10/documents?parent=${i + 1}`,
    onNavigate: vi.fn(),
  }))
}

describe('planCrumb 折叠规划', () => {
  it('段数不足时不折叠（桌面 ≤3 段 / 紧凑 ≤2 段全展示）', () => {
    // items 2（+ current = 3 段）：桌面不折叠
    const desktop = planCrumb(items(2), false)
    expect(desktop.hidden).toEqual([])
    expect(desktop.head.map(i => i.key)).toEqual(['n0', 'n1'])
    // items 1（+ current = 2 段）：紧凑也不折叠
    const compact = planCrumb(items(1), true)
    expect(compact.hidden).toEqual([])
    expect(compact.head.map(i => i.key)).toEqual(['n0'])
  })

  it('桌面超过 3 段：保留首 1 + 末 2，中间进折叠', () => {
    const plan = planCrumb(items(5), false)
    expect(plan.head.map(i => i.key)).toEqual(['n0'])
    expect(plan.hidden.map(i => i.key)).toEqual(['n1', 'n2'])
    expect(plan.tail.map(i => i.key)).toEqual(['n3', 'n4'])
  })

  it('紧凑（移动端）超过 2 段：只保留首 1 + 末 1，折叠更激进', () => {
    const plan = planCrumb(items(4), true)
    expect(plan.head.map(i => i.key)).toEqual(['n0'])
    expect(plan.hidden.map(i => i.key)).toEqual(['n1', 'n2'])
    expect(plan.tail.map(i => i.key)).toEqual(['n3'])
  })

  it('首尾必留（折叠段只来自中间）', () => {
    for (const count of [1, 2, 3, 4, 5, 8]) {
      for (const compact of [true, false]) {
        const all = items(count)
        const plan = planCrumb(all, compact)
        const kept = [...plan.head, ...plan.tail].map(i => i.key)
        expect(kept).toContain(all[0]!.key)
        expect(kept).toContain(all[all.length - 1]!.key)
      }
    }
  })
})

describe('PathCrumb 渲染与交互', () => {
  it('每一级都是可聚焦的真链接（带 href），不是纯文本', () => {
    renderProviders(
      <PathCrumb items={items(2)} current="当前文件夹" testId="crumb" />,
    )
    const first = screen.getByTestId('crumb-item-n0')
    expect(first.tagName).toBe('A')
    expect(first).toHaveAttribute('href', '/w/10/documents?parent=1')
    // 键盘可达
    first.focus()
    expect(document.activeElement).toBe(first)
  })

  it('当前项是纯文本 + aria-current="page"，不可点', () => {
    renderProviders(
      <PathCrumb items={items(1)} current="当前文件夹" testId="crumb" />,
    )
    const current = screen.getByTestId('crumb-current')
    expect(current.tagName).toBe('SPAN')
    expect(current).toHaveAttribute('aria-current', 'page')
    expect(current).toHaveTextContent('当前文件夹')
    expect(screen.queryByTestId('crumb-item-current')).toBeNull()
  })

  it('点击某级走 SPA 导航（preventDefault），修饰键点击交回浏览器', async () => {
    const list = items(2)
    renderProviders(<PathCrumb items={list} testId="crumb" />)
    const link = screen.getByTestId('crumb-item-n1')

    // 普通点击：走 onNavigate
    fireEvent.click(link)
    expect(list[1]!.onNavigate).toHaveBeenCalledTimes(1)

    // ⌘ / Ctrl 点击（新标签打开）：不拦默认行为，也不走 SPA 导航
    const navigations = (list[1]!.onNavigate as ReturnType<typeof vi.fn>).mock.calls.length
    fireEvent.click(link, { metaKey: true })
    fireEvent.click(link, { ctrlKey: true })
    expect((list[1]!.onNavigate as ReturnType<typeof vi.fn>).mock.calls.length).toBe(navigations)
  })

  it('溢出时渲染可点开的「…」，下拉列出被折叠层级且可跳转', async () => {
    const list = items(5)
    renderProviders(<PathCrumb items={list} testId="crumb" />)

    const ellipsis = screen.getByTestId('crumb-ellipsis')
    expect(ellipsis).toHaveTextContent('…')
    // 首尾仍在、中间不在
    expect(screen.getByTestId('crumb-item-n0')).toBeInTheDocument()
    expect(screen.queryByTestId('crumb-item-n1')).toBeNull()
    expect(screen.queryByTestId('crumb-item-n2')).toBeNull()
    expect(screen.getByTestId('crumb-item-n3')).toBeInTheDocument()
    expect(screen.getByTestId('crumb-item-n4')).toBeInTheDocument()

    await userEvent.click(ellipsis)
    const hidden1 = await screen.findByText('层级1')
    expect(hidden1).toBeInTheDocument()
    fireEvent.click(hidden1)
    expect(list[1]!.onNavigate).toHaveBeenCalled()
  })

  it('悬停 / 聚焦某级触发 onHoverItem，移出复位为 null（C7 侧栏联动）', async () => {
    const onHoverItem = vi.fn()
    renderProviders(<PathCrumb items={items(2)} testId="crumb" onHoverItem={onHoverItem} />)

    const link = screen.getByTestId('crumb-item-n0')
    await userEvent.hover(link)
    expect(onHoverItem).toHaveBeenCalledWith('n0')
    await userEvent.unhover(link)
    expect(onHoverItem).toHaveBeenCalledWith(null)

    // 键盘聚焦同样联动（读屏 / 纯键盘用户）
    onHoverItem.mockClear()
    fireEvent.focus(link)
    expect(onHoverItem).toHaveBeenCalledWith('n0')
  })
})
