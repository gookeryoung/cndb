/** SelectableListRow 组件测试（ADR 0213 P1 / D7）：选中态、键盘、aria 与 class 契约. */

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import SelectableListRow from './SelectableListRow'

describe('SelectableListRow', () => {
  it('输出行态 class 契约（可选中 + 选中态）', () => {
    render(
      <SelectableListRow active testId="row-1" onClick={() => {}}>
        行内容
      </SelectableListRow>,
    )
    const row = screen.getByTestId('row-1')
    expect(row).toHaveClass('cn-qc-row', 'cn-qc-row--selectable', 'cn-qc-row--active')
    expect(row).toHaveAttribute('role', 'button')
    expect(row).toHaveAttribute('tabindex', '0')
  })

  it('未选中时不带 --active', () => {
    render(
      <SelectableListRow testId="row-2" onClick={() => {}}>
        行内容
      </SelectableListRow>,
    )
    expect(screen.getByTestId('row-2')).not.toHaveClass('cn-qc-row--active')
  })

  it('点击与 Enter / Space 都触发 onClick，且 Space 被 preventDefault', () => {
    const onClick = vi.fn()
    render(
      <SelectableListRow testId="row-3" onClick={onClick}>
        行内容
      </SelectableListRow>,
    )
    const row = screen.getByTestId('row-3')
    fireEvent.click(row)
    expect(onClick).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(row, { key: 'Enter' })
    expect(onClick).toHaveBeenCalledTimes(2)

    // Space 若不拦截会滚动页面（ADR 0213 D7）
    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    row.dispatchEvent(spaceEvent)
    expect(onClick).toHaveBeenCalledTimes(3)
    expect(spaceEvent.defaultPrevented).toBe(true)
  })

  it('as="button" 渲染原生按钮，键盘由浏览器翻成 click（不重复触发）', () => {
    const onClick = vi.fn()
    render(
      <SelectableListRow as="button" role="option" active testId="row-btn" onClick={onClick}>
        行内容
      </SelectableListRow>,
    )
    const row = screen.getByTestId('row-btn')
    expect(row.tagName).toBe('BUTTON')
    expect(row).toHaveAttribute('type', 'button')
    expect(row).toHaveAttribute('role', 'option')
    expect(row).toHaveAttribute('aria-selected', 'true')
    expect(row).not.toHaveAttribute('tabindex')
    fireEvent.click(row)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('role=option 时输出 aria-selected', () => {
    const { rerender } = render(
      <SelectableListRow role="option" active testId="row-4" onClick={() => {}}>
        行内容
      </SelectableListRow>,
    )
    expect(screen.getByTestId('row-4')).toHaveAttribute('aria-selected', 'true')

    rerender(
      <SelectableListRow role="option" active={false} testId="row-4" onClick={() => {}}>
        行内容
      </SelectableListRow>,
    )
    expect(screen.getByTestId('row-4')).toHaveAttribute('aria-selected', 'false')
  })

  it('扩展 className 与行级 data 属性透传', () => {
    render(
      <SelectableListRow
        testId="row-5"
        className="cn-list-item cn-qc-row--draggable"
        dataAttrs={{ 'data-drag-over': 'true' }}
        onClick={() => {}}
      >
        行内容
      </SelectableListRow>,
    )
    const row = screen.getByTestId('row-5')
    expect(row).toHaveClass('cn-qc-row', 'cn-list-item', 'cn-qc-row--draggable')
    expect(row).toHaveAttribute('data-drag-over', 'true')
  })
})
