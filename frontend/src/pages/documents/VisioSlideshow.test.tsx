/** Visio 放映（ADR 0238 D4 / D5 / C6 / C7）.
 *
 * Visio 的「页」= 转出 PDF 的页（D5）：本层只把页号拼进 PDF 的 `#page=N`，
 * 不解析 VSDX 内部结构。这里钉住三件事：
 *   · 翻页改变 iframe 的 `#page=`；
 *   · 页数来自后端 `X-Page-Count`（count=0 时给占位而不是空 iframe）；
 *   · Esc / 退出按钮都能回到阅读器（C7）。
 */

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import VisioSlideshow from './VisioSlideshow'

const PDF_URL = 'blob:test-pdf'

describe('VisioSlideshow', () => {
  it('首页渲染第 1 页并显示页码', () => {
    render(<VisioSlideshow pdfUrl={PDF_URL} count={5} title="网络拓扑" onClose={() => undefined} />)

    const page = screen.getByTestId('doc-visio-slide-page')
    expect(page.tagName).toBe('IFRAME')
    expect(page).toHaveAttribute('src', expect.stringContaining('#page=1'))
    expect(screen.getByTestId('doc-visio-slide-index')).toHaveTextContent('1 / 5')
  })

  it('翻页把 #page 换成对应页', async () => {
    render(<VisioSlideshow pdfUrl={PDF_URL} count={5} title="网络拓扑" onClose={() => undefined} />)

    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    await waitFor(() =>
      expect(screen.getByTestId('doc-visio-slide-index')).toHaveTextContent('2 / 5'),
    )
    expect(screen.getByTestId('doc-visio-slide-page')).toHaveAttribute(
      'src',
      expect.stringContaining('#page=2'),
    )
  })

  it('末页置灰下一页', async () => {
    render(<VisioSlideshow pdfUrl={PDF_URL} count={2} title="网络拓扑" onClose={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled(),
    )
  })

  it('count=0（页数未拿到）时给占位，不渲染空 iframe', () => {
    render(<VisioSlideshow pdfUrl={PDF_URL} count={0} title="网络拓扑" onClose={() => undefined} />)
    expect(screen.queryByTestId('doc-visio-slide-page')).not.toBeInTheDocument()
    expect(screen.getByText('正在准备放映…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
  })

  it('Esc 退出回阅读器（C7）', () => {
    const onClose = vi.fn()
    render(<VisioSlideshow pdfUrl={PDF_URL} count={3} title="网络拓扑" onClose={onClose} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('退出按钮退出回阅读器（C7）', () => {
    const onClose = vi.fn()
    render(<VisioSlideshow pdfUrl={PDF_URL} count={3} title="网络拓扑" onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: '退出放映' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('页码从 localStorage 恢复', () => {
    window.localStorage.setItem('visio-page', '2')
    render(
      <VisioSlideshow
        pdfUrl={PDF_URL}
        count={5}
        title="网络拓扑"
        storageKey="visio-page"
        onClose={() => undefined}
      />,
    )
    expect(screen.getByTestId('doc-visio-slide-index')).toHaveTextContent('3 / 5')
    window.localStorage.removeItem('visio-page')
  })
})
