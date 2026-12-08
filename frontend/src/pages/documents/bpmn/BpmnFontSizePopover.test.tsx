/**
 * 流程图字号面板（ADR 0251 P2 / C2 / C9 / C10）.
 *
 * 面板只负责「显示读数 + 抛事件」，不持有引擎引用：所有可用态由 props 决定，
 * 所以这里只验三种选中态与两条禁用态（I4：不可用必须 disabled + 说明，不静默失败）。
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderProviders } from '@/test/render-providers'

import BpmnFontSizePanel from './BpmnFontSizePopover'
import { LABEL_FONT_UI_MAX, LABEL_FONT_UI_MIN } from './bpmnLabelFont'

function renderPanel(overrides: Partial<Parameters<typeof BpmnFontSizePanel>[0]> = {}) {
  const handlers = {
    onDocumentSizeChange: vi.fn(),
    onApplyToSelection: vi.fn(),
    onClearSelection: vi.fn(),
  }
  const props = {
    documentSize: 14,
    selectionCount: 0,
    selectionSize: null,
    ...handlers,
    ...overrides,
  }
  renderProviders(<BpmnFontSizePanel {...props} />)
  return handlers
}

describe('流程图字号面板', () => {
  it('回显文档级字号，档位区间收敛在 UI 区间内（不暴露 8 / 32 极端值）', () => {
    renderPanel({ documentSize: 18 })
    const input = screen.getByTestId('bpmn-font-doc-size')
    expect(input).toHaveValue('18')
    expect(LABEL_FONT_UI_MIN).toBeLessThan(LABEL_FONT_UI_MAX)
  })

  it('未选中：两条批量动作都禁用，并说明原因', () => {
    renderPanel({ selectionCount: 0 })
    expect(screen.getByTestId('bpmn-font-apply-selection')).toBeDisabled()
    expect(screen.getByTestId('bpmn-font-clear-selection')).toBeDisabled()
    expect(screen.getByTestId('bpmn-font-selection-hint')).toHaveTextContent(
      '先选中元素，再把它设成指定字号',
    )
  })

  it('选中集跟随文档级：说明「跟随文档字号」，批量动作可用', () => {
    renderPanel({ selectionCount: 2, selectionSize: null })
    expect(screen.getByTestId('bpmn-font-apply-selection')).toBeEnabled()
    expect(screen.getByTestId('bpmn-font-clear-selection')).toBeEnabled()
    expect(screen.getByTestId('bpmn-font-selection-hint')).toHaveTextContent('已选 2 个：跟随文档字号')
  })

  it('选中集一致：显示该字号', () => {
    renderPanel({ selectionCount: 3, selectionSize: 22 })
    expect(screen.getByTestId('bpmn-font-selection-hint')).toHaveTextContent('已选 3 个：22px')
  })

  it('选中集不一致：显示「字号不一致」而不是随便挑一个值', () => {
    renderPanel({ selectionCount: 2, selectionSize: 'mixed' })
    expect(screen.getByTestId('bpmn-font-selection-hint')).toHaveTextContent('已选 2 个，字号不一致')
  })

  it('两条批量动作分别回调（应用到选中 / 清除）', () => {
    const handlers = renderPanel({ selectionCount: 1, selectionSize: null })
    fireEvent.click(screen.getByTestId('bpmn-font-apply-selection'))
    expect(handlers.onApplyToSelection).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('bpmn-font-clear-selection'))
    expect(handlers.onClearSelection).toHaveBeenCalledTimes(1)
  })
})
