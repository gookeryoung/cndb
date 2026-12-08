/** 通用放映层（ADR 0238 D4）.
 *
 * 这里验的是**放映态**本身：翻页 / 边界 / 键盘 / 缩放 / 页码记忆 / 退出。
 * 渲染归调用方（PPTX 用 pptx-preview，Visio 用 PDF iframe），所以用最简单的
 * 文本页充当 `renderPage`，避免测试被引擎细节绑架。
 *
 * PPTX 的历史行为由 `PptxSlideshow.test.tsx` 单独守住 —— 那组用例在重构后
 * 必须零改动全绿（ADR 0238 D4 的验收线）。
 */

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import Slideshow from './Slideshow'

/** 受控包装：把页码状态放在外面，模拟真实调用方 */
function Harness({
  count = 3,
  onClose = () => undefined,
  storageKey,
  loading = false,
  error = null,
  extraControls,
}: {
  count?: number
  onClose?: () => void
  storageKey?: string
  loading?: boolean
  error?: string | null
  extraControls?: React.ReactNode
}) {
  const [index, setIndex] = useState(0)
  return (
    <Slideshow
      title="演示"
      count={count}
      index={index}
      onPageChange={setIndex}
      onClose={onClose}
      loading={loading}
      error={error}
      storageKey={storageKey}
      extraControls={extraControls}
      renderPage={page => <div data-testid="slide-page">第 {page + 1} 页</div>}
    />
  )
}

describe('Slideshow 通用放映层', () => {
  it('渲染覆盖层与页码', () => {
    render(<Harness />)
    expect(screen.getByTestId('doc-slideshow-slideshow')).toBeInTheDocument()
    expect(screen.getByTestId('doc-slideshow-slide-index')).toHaveTextContent('1 / 3')
    expect(screen.getByTestId('slide-page')).toHaveTextContent('第 1 页')
  })

  it('按钮翻页并在首末页置灰', async () => {
    render(<Harness />)
    const prev = screen.getByRole('button', { name: '上一页' })
    const next = screen.getByRole('button', { name: '下一页' })
    expect(prev).toBeDisabled()
    expect(next).toBeEnabled()

    fireEvent.click(next)
    await waitFor(() => expect(screen.getByTestId('doc-slideshow-slide-index')).toHaveTextContent('2 / 3'))

    fireEvent.click(next)
    await waitFor(() => expect(screen.getByTestId('doc-slideshow-slide-index')).toHaveTextContent('3 / 3'))
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
  })

  it('键盘翻页：→ 下一页、← 上一页', async () => {
    render(<Harness />)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => expect(screen.getByTestId('doc-slideshow-slide-index')).toHaveTextContent('2 / 3'))

    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    await waitFor(() => expect(screen.getByTestId('doc-slideshow-slide-index')).toHaveTextContent('1 / 3'))
  })

  it('左右点击区与按钮同效', async () => {
    render(<Harness />)
    expect(screen.getByRole('button', { name: '点击左侧上一页' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '点击右侧下一页' }))
    await waitFor(() => expect(screen.getByTestId('doc-slideshow-slide-index')).toHaveTextContent('2 / 3'))
  })

  it('缩放按钮与重置', () => {
    render(<Harness />)
    const reset = screen.getByRole('button', { name: '重置缩放' })
    expect(reset).toHaveTextContent('100%')

    fireEvent.click(screen.getByRole('button', { name: '放大' }))
    expect(screen.getByRole('button', { name: '重置缩放' })).toHaveTextContent('125%')

    fireEvent.click(screen.getByRole('button', { name: '重置缩放' }))
    expect(screen.getByRole('button', { name: '重置缩放' })).toHaveTextContent('100%')
  })

  it('Esc 触发关闭', () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('退出按钮触发关闭', () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: '退出放映' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('页码写入 localStorage', async () => {
    render(<Harness storageKey="demo-page" />)
    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    await waitFor(() => expect(window.localStorage.getItem('demo-page')).toBe('1'))
  })

  it('count 为 0 时禁用翻页并显示占位页码', () => {
    render(<Harness count={0} />)
    expect(screen.getByTestId('doc-slideshow-slide-index')).toHaveTextContent('—')
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled()
  })

  it('error 时用文案替代舞台', () => {
    render(<Harness error="原件已损坏" />)
    expect(screen.getByText('原件已损坏')).toBeInTheDocument()
    expect(screen.queryByTestId('slide-page')).not.toBeInTheDocument()
  })

  it('extraControls 插槽渲染在控制条内（PPTX 标记笔走这里）', () => {
    render(<Harness extraControls={<button type="button">标记笔</button>} />)
    expect(screen.getByRole('button', { name: '标记笔' })).toBeInTheDocument()
  })
})
