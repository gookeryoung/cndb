/** PDF 放映适配层（ADR 0240 D2）.
 *
 * 这一层让 PPTX 与 Visio 共用同一份「按页渲染 PDF」的实现。这里钉住四件事：
 *   · 页号拼进 `#page=N`（不引入 pdf.js）；
 *   · `count=0`（仍在转换）时给占位而不是空 iframe；
 *   · 页码记忆键生效，且越界钳制到末页；
 *   · 自定义 testid 前缀不串味（PPTX 用 `doc-pptx-pdf`，Visio 用 `doc-visio`）。
 */

import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import PdfSlideshow from './PdfSlideshow'

const PDF_URL = 'blob:test-pdf'

describe('PdfSlideshow', () => {
  it('默认 testid 前缀为 doc-visio（兼容既有 Visio 断言）', () => {
    render(<PdfSlideshow pdfUrl={PDF_URL} count={3} title="拓扑" onClose={() => undefined} />)

    expect(screen.getByTestId('doc-visio-slide-page')).toHaveAttribute(
      'src',
      expect.stringContaining('#page=1'),
    )
    expect(screen.getByTestId('doc-visio-slide-index')).toHaveTextContent('1 / 3')
  })

  it('自定义前缀与页面 testid 生效（PPTX 放映用）', () => {
    render(
      <PdfSlideshow
        pdfUrl={PDF_URL}
        count={4}
        title="胶片"
        onClose={() => undefined}
        testIdPrefix="doc-pptx-pdf"
        pageTestId="doc-pptx-pdf-slide-page"
      />,
    )

    expect(screen.getByTestId('doc-pptx-pdf-slide-page').tagName).toBe('IFRAME')
    expect(screen.getByTestId('doc-pptx-pdf-slide-index')).toHaveTextContent('1 / 4')
  })

  it('页数未知（仍在转换）时给占位而不是空 iframe', () => {
    render(<PdfSlideshow pdfUrl={PDF_URL} count={0} title="胶片" onClose={() => undefined} />)

    expect(screen.queryByTestId('doc-visio-slide-page')).not.toBeInTheDocument()
    expect(screen.getByText('正在准备放映…')).toBeInTheDocument()
  })

  it('翻页改变 #page 且末页置灰下一页', async () => {
    render(<PdfSlideshow pdfUrl={PDF_URL} count={2} title="胶片" onClose={() => undefined} />)

    fireEvent.click(screen.getByRole('button', { name: '下一页' }))

    await waitFor(() =>
      expect(screen.getByTestId('doc-visio-slide-page')).toHaveAttribute(
        'src',
        expect.stringContaining('#page=2'),
      ),
    )
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
  })

  it('页码记忆：从 localStorage 恢复，越界钳制到末页', () => {
    window.localStorage.setItem('test-present-page', '99')

    render(
      <PdfSlideshow
        pdfUrl={PDF_URL}
        count={3}
        title="胶片"
        storageKey="test-present-page"
        onClose={() => undefined}
      />,
    )

    expect(screen.getByTestId('doc-visio-slide-index')).toHaveTextContent('3 / 3')
    window.localStorage.removeItem('test-present-page')
  })

  it('退出按钮触发 onClose', () => {
    let closed = false
    render(<PdfSlideshow pdfUrl={PDF_URL} count={2} title="胶片" onClose={() => { closed = true }} />)

    fireEvent.click(screen.getByRole('button', { name: '退出放映' }))

    expect(closed).toBe(true)
  })
})
