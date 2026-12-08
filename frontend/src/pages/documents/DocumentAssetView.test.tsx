/** 原件族阅读器测试（ADR 0025 / 0087）：PDF / 图片 / Office / 预览失败态. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import DocumentAssetView, { assetSuffix } from './DocumentAssetView'
import { renderProviders } from '@/test/render-providers'
import { documentsApi, type DocumentItem } from '@/api/documents'

// PPTX 渲染库体积大，单测只验证挂载分派；真实渲染由 PptxPreview.test.tsx 覆盖
vi.mock('./PptxPreview', () => ({
  default: ({ title }: { title: string }) => <div data-testid="pptx-preview-stub">{title}</div>,
}))
vi.mock('./PptxSlideshow', () => ({
  default: ({ title, onClose }: { title: string; onClose: () => void }) => (
    <div data-testid="pptx-slideshow-stub">
      {title}
      <button type="button" onClick={onClose}>退出放映</button>
    </div>
  ),
}))

const PDF_DOC: DocumentItem = {
  id: 31,
  workspace_id: 7,
  parent_id: null,
  title: '季度报告',
  slug: null,
  content_type: 'pdf',
  asset_mime: 'application/pdf',
  author: '',
  summary: '',
  toc_json: [],
  status: 'draft',
  is_folder: false,
  sort_order: 0,
  content_size: 2048,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-02T00:00:00Z',
  created_by_id: 1,
  updated_by_id: 1,
  tag_ids: [],
  version_count: 1,
  pinned: false,
}

function docOf(patch: Partial<DocumentItem>): DocumentItem {
  return { ...PDF_DOC, ...patch }
}

const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

function pptxDoc(): DocumentItem {
  return docOf({ content_type: 'pptx', asset_mime: PPTX_MIME, title: '胶片' })
}

const VISIO_MIME = 'application/vnd.ms-visio.drawing'

function visioDoc(): DocumentItem {
  return docOf({
    content_type: 'vsdx',
    asset_mime: VISIO_MIME,
    title: '网络拓扑图',
  })
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['%PDF-1.4'], { type: 'application/pdf' }))
  vi.spyOn(documentsApi, 'assetPreviewBlob').mockResolvedValue(new Blob(['<html><body>预览</body></html>'], { type: 'text/html' }))
  vi.spyOn(documentsApi, 'assetPreviewText').mockResolvedValue(
    '<html><head><style>.cn-sheet-panel{display:none}</style></head><body><table class="sheet"><tbody><tr><td>预览</td></tr></tbody></table></body></html>',
  )
  // 默认「服务端 PDF 未启用」：除新增 PDF 用例外，PPTX 用例保持 0128 客户端预览行为
  vi.spyOn(documentsApi, 'assetPdf').mockResolvedValue({ status: 409, data: null })
  vi.spyOn(documentsApi, 'assetPdfStatus').mockResolvedValue({ state: 'disabled', cache: 'miss' })
  vi.spyOn(documentsApi, 'requestAssetPdf').mockResolvedValue({ status: 409 })
  // ADR 0164：PDF 方向信息与派生副本（默认竖置、无声明旋转）
  vi.spyOn(documentsApi, 'assetOrientation').mockResolvedValue({
    page_count: 1,
    uniform_rotate: 0,
    uniform_aspect: 'portrait',
    pages: [{ rotate: 0, width: 595, height: 842 }],
  })
  vi.spyOn(documentsApi, 'assetRotated').mockResolvedValue(
    new Blob(['%PDF-1.7 rotated'], { type: 'application/pdf' }),
  )
})

describe('DocumentAssetView 原件阅读器', () => {
  it('PDF 走 iframe 内联渲染，并显示格式标签（下载入口在顶栏，不再有内嵌下载按钮）', async () => {
    renderProviders(<DocumentAssetView workspaceId={7} doc={docOf({})} />)

    expect(await screen.findByTestId('doc-asset-pdf')).toBeInTheDocument()
    // 格式 / 只读标识统一在文档页顶栏，阅读器内部不再重复一行
    expect(screen.queryByTestId('doc-asset-format')).not.toBeInTheDocument()
    expect(screen.queryByTestId('doc-asset-download')).not.toBeInTheDocument()
    expect(documentsApi.assetBlob).toHaveBeenCalledWith(7, 31)
  })

  it('原件在 staleTime 内复用缓存，重挂载不重复下载', async () => {
    const doc = docOf({})
    const first = renderProviders(<DocumentAssetView workspaceId={7} doc={doc} />)
    await screen.findByTestId('doc-asset-pdf')
    expect(documentsApi.assetBlob).toHaveBeenCalledTimes(1)

    first.unmount()
    render(
      <QueryClientProvider client={first.queryClient}>
        <DocumentAssetView workspaceId={7} doc={doc} />
      </QueryClientProvider>,
    )
    await screen.findByTestId('doc-asset-pdf')
    expect(documentsApi.assetBlob).toHaveBeenCalledTimes(1)
  })

  it('图片走 <img> 渲染（不用 object，避免 SVG 脚本执行）', async () => {
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({ content_type: 'image', asset_mime: 'image/svg+xml', title: '图标' })}
      />,
    )

    const image = await screen.findByTestId('doc-asset-image')
    expect(image.tagName).toBe('IMG')
    expect(image).toHaveAttribute('alt', '图标')
    expect(screen.queryByTestId('doc-asset-format')).not.toBeInTheDocument()
  })

  it('xlsx 走后端 HTML 内联预览（Shadow DOM），不再给下载卡也不再套 iframe', async () => {
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({
          content_type: 'xlsx',
          asset_mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          title: '明细',
        })}
      />,
    )

    const host = await screen.findByTestId('doc-asset-office')
    expect(host.tagName).toBe('DIV')
    // 内容进影子根：样式隔离、正文区只有一条滚动条（与 PPTX 同模型）
    expect(host.shadowRoot?.innerHTML).toContain('<table class="sheet">')
    expect(host.shadowRoot?.innerHTML).toContain('.cn-sheet-panel{display:none}')
    expect(document.querySelector('iframe[data-testid="doc-asset-office"]')).toBeNull()
    expect(screen.queryByTestId('doc-asset-format')).not.toBeInTheDocument()
    expect(screen.queryByTestId('doc-asset-download-card')).not.toBeInTheDocument()
    expect(documentsApi.assetPreviewText).toHaveBeenCalledWith(7, 31)
  })

  it('Word PDF 就绪时渲染 PDF iframe（ADR 0249 C1）', async () => {
    vi.spyOn(documentsApi, 'assetPdfStatus').mockResolvedValue({
      state: 'ready',
      cache: 'hit',
      page_count: 2,
    })
    vi.spyOn(documentsApi, 'assetPdf').mockResolvedValue({
      status: 200,
      data: new Blob(['%PDF-1.4'], { type: 'application/pdf' }),
      pageCount: 2,
    })
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({
          content_type: 'word',
          asset_mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          title: '说明书',
        })}
      />,
    )

    const frame = await screen.findByTestId('doc-asset-word-pdf')
    expect(frame.tagName).toBe('IFRAME')
    // PDF 就绪后不再白拉一份没人看的简化 HTML
    expect(documentsApi.assetPreviewText).not.toHaveBeenCalled()
    expect(screen.queryByTestId('doc-asset-office')).not.toBeInTheDocument()
  })

  it('Word 转换失败时静默回落简化 HTML，不弹错误也不出下载卡（I1 降级）', async () => {
    vi.spyOn(documentsApi, 'assetPdfStatus').mockResolvedValue({ state: 'failed', cache: 'miss' })
    vi.spyOn(documentsApi, 'assetPdf').mockResolvedValue({ status: 422, data: null })
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({
          content_type: 'word',
          asset_mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          title: '说明书',
        })}
      />,
    )

    expect((await screen.findByTestId('doc-asset-office')).tagName).toBe('DIV')
    expect(screen.queryByTestId('doc-asset-word-pdf')).not.toBeInTheDocument()
    expect(screen.queryByTestId('doc-asset-download-card')).not.toBeInTheDocument()
    expect(screen.queryByTestId('doc-asset-error')).not.toBeInTheDocument()
  })

  it('Word 转换中显示简化 HTML + 「正在生成高清预览」角标', async () => {
    vi.spyOn(documentsApi, 'assetPdfStatus').mockResolvedValue({ state: 'pending', cache: 'miss' })
    vi.spyOn(documentsApi, 'assetPdf').mockResolvedValue({ status: 202, data: null })
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({
          content_type: 'word',
          asset_mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          title: '说明书',
        })}
      />,
    )

    await screen.findByTestId('doc-asset-office')
    expect(await screen.findByTestId('doc-word-pdf-pending')).toBeInTheDocument()
  })

  it('archive 存档的 Word 文档同样走预览 iframe', async () => {
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({
          content_type: 'word',
          asset_mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          title: '说明书',
        })}
      />,
    )

    expect((await screen.findByTestId('doc-asset-office')).tagName).toBe('DIV')
    expect(screen.queryByTestId('doc-asset-format')).not.toBeInTheDocument()
    expect(assetSuffix(docOf({ content_type: 'word', asset_mime: '' }))).toBe('docx')
  })

  it('Office 预览失败退化下载卡（原件仍可下载）', async () => {
    vi.spyOn(documentsApi, 'assetPreviewText').mockRejectedValue(new Error('400'))
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({
          content_type: 'xlsx',
          asset_mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          title: '坏表',
        })}
      />,
    )

    const card = await screen.findByTestId('doc-asset-download-card')
    expect(card).toHaveTextContent('原件无法在线预览')
    expect(screen.queryByTestId('doc-asset-office')).not.toBeInTheDocument()
    expect(screen.queryByTestId('doc-asset-error')).not.toBeInTheDocument()
  })

  it('旧版 .xls / .ppt 给下载卡而不是内联预览', async () => {
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({ content_type: 'xlsx', asset_mime: 'application/vnd.ms-excel', title: '数据' })}
      />,
    )

    expect(await screen.findByTestId('doc-asset-download-card')).toHaveTextContent('不支持在线预览')
    expect(screen.queryByTestId('doc-asset-office')).not.toBeInTheDocument()
    expect(screen.queryByTestId('doc-pptx-present')).not.toBeInTheDocument()
  })

  it('PPTX 走懒加载在线预览，不再给下载卡', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(
      new Blob(['PK'], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }),
    )
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({
          content_type: 'pptx',
          asset_mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          title: '胶片',
        })}
      />,
    )

    expect(await screen.findByTestId('pptx-preview-stub')).toHaveTextContent('胶片')
    expect(screen.queryByTestId('doc-asset-download-card')).not.toBeInTheDocument()
    // 放映入口已上移到文档页顶栏，阅读器内部不再重复按钮
    expect(screen.queryByTestId('doc-pptx-present')).not.toBeInTheDocument()
  })

  it('PPTX 放映覆盖层由页面状态驱动（presenting / onPresentingChange）', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(
      new Blob(['PK'], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }),
    )
    const onPresentingChange = vi.fn()
    const { rerender, ...utils } = renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({
          content_type: 'pptx',
          asset_mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          title: '胶片',
        })}
        presenting
        onPresentingChange={onPresentingChange}
      />,
    )

    expect(await screen.findByTestId('pptx-slideshow-stub')).toHaveTextContent('胶片')
    fireEvent.click(screen.getByRole('button', { name: '退出放映' }))
    expect(onPresentingChange).toHaveBeenCalledWith(false)

    // 关闭后（presenting=false）不再渲染覆盖层
    rerender(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({
          content_type: 'pptx',
          asset_mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          title: '胶片',
        })}
      />,
    )
    await waitFor(() => expect(screen.queryByTestId('pptx-slideshow-stub')).not.toBeInTheDocument())
    void utils
  })

  it('服务端 PDF 就绪后从客户端预览原位切换为 PDF iframe（ADR 0129）', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['PK'], { type: PPTX_MIME }))
    let releasePdf!: (value: { status: number; data: Blob | null }) => void
    vi.spyOn(documentsApi, 'assetPdf').mockReturnValue(new Promise(resolve => { releasePdf = resolve }))

    renderProviders(<DocumentAssetView workspaceId={7} doc={pptxDoc()} />)

    // 首屏不等待 PDF：先出 0128 客户端预览
    expect(await screen.findByTestId('pptx-preview-stub')).toHaveTextContent('胶片')
    expect(screen.queryByTestId('doc-asset-pptx-pdf')).not.toBeInTheDocument()

    releasePdf({ status: 200, data: new Blob(['%PDF-1.7'], { type: 'application/pdf' }) })

    const frame = await screen.findByTestId('doc-asset-pptx-pdf')
    expect(frame.tagName).toBe('IFRAME')
    expect(frame).toHaveAttribute('src', expect.stringContaining('blob:'))
    expect(screen.queryByTestId('pptx-preview-stub')).not.toBeInTheDocument()
  })

  it('转换中只显示轻量提示，客户端预览保持可用', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['PK'], { type: PPTX_MIME }))
    vi.spyOn(documentsApi, 'assetPdf')
      .mockResolvedValueOnce({ status: 202, data: null })
      .mockResolvedValue({ status: 409, data: null })

    const { unmount } = renderProviders(<DocumentAssetView workspaceId={7} doc={pptxDoc()} />)

    expect(await screen.findByTestId('pptx-preview-stub')).toHaveTextContent('胶片')
    expect(await screen.findByTestId('doc-pptx-pdf-pending')).toHaveTextContent('正在生成高清预览')
    expect(screen.queryByTestId('doc-asset-pptx-pdf')).not.toBeInTheDocument()
    unmount()
  })

  it.each([409, 413, 422, 503] as const)('PDF 不可用（HTTP %s）静默保留客户端预览', async status => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['PK'], { type: PPTX_MIME }))
    vi.spyOn(documentsApi, 'assetPdf').mockResolvedValue({ status, data: null })

    renderProviders(<DocumentAssetView workspaceId={7} doc={pptxDoc()} />)

    expect(await screen.findByTestId('pptx-preview-stub')).toHaveTextContent('胶片')
    await waitFor(() => expect(documentsApi.assetPdf).toHaveBeenCalled())
    expect(screen.queryByTestId('doc-asset-pptx-pdf')).not.toBeInTheDocument()
    expect(screen.queryByTestId('doc-asset-error')).not.toBeInTheDocument()
  })

  it('转换失败后可手动重试一次（POST 触发 + 重新读取状态）', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['PK'], { type: PPTX_MIME }))
    vi.spyOn(documentsApi, 'assetPdf')
      .mockResolvedValueOnce({ status: 422, data: null })
      .mockResolvedValue({ status: 409, data: null })
    const requestSpy = vi.spyOn(documentsApi, 'requestAssetPdf').mockResolvedValue({ status: 202 })

    renderProviders(<DocumentAssetView workspaceId={7} doc={pptxDoc()} />)

    fireEvent.click(await screen.findByTestId('doc-pptx-pdf-retry'))

    await waitFor(() => expect(requestSpy).toHaveBeenCalledWith(7, 31))
    await waitFor(() => expect(documentsApi.assetPdf).toHaveBeenCalledTimes(2))
  })

  it('PDF objectURL 在卸载时释放', async () => {
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['PK'], { type: PPTX_MIME }))
    vi.spyOn(documentsApi, 'assetPdf').mockResolvedValue({
      status: 200,
      data: new Blob(['%PDF-1.7'], { type: 'application/pdf' }),
    })

    const { unmount } = renderProviders(<DocumentAssetView workspaceId={7} doc={pptxDoc()} />)
    await screen.findByTestId('doc-asset-pptx-pdf')
    unmount()

    expect(revokeSpy).toHaveBeenCalledWith(expect.stringContaining('blob:'))
  })

  it('缓存命中：直接渲染 PDF，不拉原件、不挂载客户端预览（ADR 0240 I1）', async () => {
    const assetSpy = vi.spyOn(documentsApi, 'assetBlob')
    vi.spyOn(documentsApi, 'assetPdfStatus').mockResolvedValue({
      state: 'ready',
      cache: 'hit',
      page_count: 12,
      bytes: 4096,
      generated_at: 1_700_000_000,
    })
    vi.spyOn(documentsApi, 'assetPdf').mockResolvedValue({
      status: 200,
      data: new Blob(['%PDF-1.7'], { type: 'application/pdf' }),
      pageCount: 12,
    })

    renderProviders(<DocumentAssetView workspaceId={7} doc={pptxDoc()} />)

    const frame = await screen.findByTestId('doc-asset-pptx-pdf')
    expect(frame.tagName).toBe('IFRAME')
    expect(screen.queryByTestId('pptx-preview-stub')).not.toBeInTheDocument()
    expect(assetSpy).not.toHaveBeenCalled()
  })

  it('缓存未命中：仍然先出客户端预览（ADR 0129 D10 的既有路径不变）', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['PK'], { type: PPTX_MIME }))
    vi.spyOn(documentsApi, 'assetPdfStatus').mockResolvedValue({ state: 'pending', cache: 'miss' })

    renderProviders(<DocumentAssetView workspaceId={7} doc={pptxDoc()} />)

    expect(await screen.findByTestId('pptx-preview-stub')).toHaveTextContent('胶片')
    expect(screen.queryByTestId('doc-asset-pptx-pdf')).not.toBeInTheDocument()
  })

  it('状态端点失败按未命中降级，不出现错误页', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['PK'], { type: PPTX_MIME }))
    vi.spyOn(documentsApi, 'assetPdfStatus').mockRejectedValue(new Error('500'))

    renderProviders(<DocumentAssetView workspaceId={7} doc={pptxDoc()} />)

    expect(await screen.findByTestId('pptx-preview-stub')).toHaveTextContent('胶片')
    expect(screen.queryByTestId('doc-asset-error')).not.toBeInTheDocument()
  })

  it('放映优先走衍生 PDF（ADR 0240 D2）：不再挂载客户端放映器', async () => {
    const assetSpy = vi.spyOn(documentsApi, 'assetBlob')
    vi.spyOn(documentsApi, 'assetPdfStatus').mockResolvedValue({
      state: 'ready',
      cache: 'hit',
      page_count: 5,
      bytes: 2048,
      generated_at: 1_700_000_000,
    })
    vi.spyOn(documentsApi, 'assetPdf').mockResolvedValue({
      status: 200,
      data: new Blob(['%PDF-1.7'], { type: 'application/pdf' }),
      pageCount: 5,
    })

    renderProviders(<DocumentAssetView workspaceId={7} doc={pptxDoc()} presenting />)

    // 放映层是 PDF 适配层（doc-pptx-pdf 前缀），客户端放映器不出现
    expect(await screen.findByTestId('doc-pptx-pdf-slideshow')).toBeInTheDocument()
    expect(screen.queryByTestId('pptx-slideshow-stub')).not.toBeInTheDocument()
    expect(screen.getByTestId('doc-pptx-pdf-slide-index')).toHaveTextContent('1 / 5')
    expect(assetSpy).not.toHaveBeenCalled()
  })

  it('PDF 未就绪时放映回退到客户端渲染器（H45 降级口径不变）', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['PK'], { type: PPTX_MIME }))
    vi.spyOn(documentsApi, 'assetPdfStatus').mockResolvedValue({ state: 'pending', cache: 'miss' })

    renderProviders(<DocumentAssetView workspaceId={7} doc={pptxDoc()} presenting />)

    expect(await screen.findByTestId('pptx-slideshow-stub')).toHaveTextContent('胶片')
    expect(screen.queryByTestId('doc-pptx-pdf-slideshow')).not.toBeInTheDocument()
  })

  it('旧版二进制 PPT 仍回落下载卡（纯前端渲染只支持 .pptx）', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(
      new Blob(['\xd0\xcf'], { type: 'application/vnd.ms-powerpoint' }),
    )
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({ content_type: 'pptx', asset_mime: 'application/vnd.ms-powerpoint', title: '旧版胶片' })}
      />,
    )

    expect(await screen.findByTestId('doc-asset-download-card')).toHaveTextContent('不支持在线预览')
    expect(screen.queryByTestId('pptx-preview-stub')).not.toBeInTheDocument()
    // 旧版 .ppt 不进入服务端转换链路
    expect(documentsApi.assetPdf).not.toHaveBeenCalled()
  })

  it('MIME 缺失时按 content_type 兜底扩展名（assetSuffix 共用于顶栏下载与下载卡）', () => {
    expect(assetSuffix(docOf({ content_type: 'pptx', asset_mime: '', title: '胶片' }))).toBe('pptx')
    expect(
      assetSuffix(
        docOf({
          content_type: 'xlsx',
          asset_mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          title: '明细',
        }),
      ),
    ).toBe('xlsx')
    expect(assetSuffix(docOf({}))).toBe('pdf')
    expect(assetSuffix(docOf({ content_type: 'mhtml', asset_mime: 'multipart/related' }))).toBe('')
  })

  it('原件读取失败显示「原件缺失」而非空白', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockRejectedValue(new Error('404'))
    renderProviders(<DocumentAssetView workspaceId={7} doc={docOf({})} />)

    expect(await screen.findByTestId('doc-asset-error')).toBeInTheDocument()
    expect(screen.getByText('原件缺失或无法读取')).toBeInTheDocument()
    expect(screen.queryByTestId('doc-asset-pdf')).not.toBeInTheDocument()
  })

  it('MHTML 走预览端点 + 沙箱 iframe（0064 C3）', async () => {
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({ content_type: 'mhtml', asset_mime: 'multipart/related', title: '网页存档' })}
      />,
    )

    const frame = await screen.findByTestId('doc-asset-mhtml')
    expect(frame.tagName).toBe('IFRAME')
    expect(frame).toHaveAttribute('sandbox', '')
    // 预览单独走 preview 端点（下载在顶栏走原件端点）
    expect(documentsApi.assetPreviewBlob).toHaveBeenCalledWith(7, 31)
  })

  it('MHTML 预览失败退化为「原件缺失」提示', async () => {
    vi.spyOn(documentsApi, 'assetPreviewBlob').mockRejectedValue(new Error('400'))
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({ content_type: 'mhtml', asset_mime: 'multipart/related', title: '网页存档' })}
      />,
    )

    expect(await screen.findByTestId('doc-asset-error')).toBeInTheDocument()
    expect(screen.queryByTestId('doc-asset-mhtml')).not.toBeInTheDocument()
  })
})

describe('DocumentAssetView 方向控件（ADR 0164）', () => {
  it('PDF 右侧出现自动旋转（默认开启）+ 并列的旋转 90° / 水平镜像按钮', async () => {
    renderProviders(<DocumentAssetView workspaceId={7} doc={docOf({})} />)
    await screen.findByTestId('doc-asset-pdf')

    expect(screen.getByTestId('doc-rotate-auto')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('doc-rotate-90')).toHaveAttribute('aria-label', '顺时针旋转 90°')
    expect(screen.getByTestId('doc-rotate-flip')).toHaveAttribute('aria-label', '水平镜像翻转')
  })

  it('非 PDF / 图片原件不出现方向控件', async () => {
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({
          content_type: 'xlsx',
          asset_mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          title: '明细',
        })}
      />,
    )
    await screen.findByTestId('doc-asset-office')
    expect(screen.queryByTestId('doc-rotate-controls')).not.toBeInTheDocument()
  })

  it('手动旋转请求派生副本并替换 iframe 地址', async () => {
    const rotated = vi.spyOn(documentsApi, 'assetRotated')
    renderProviders(<DocumentAssetView workspaceId={7} doc={docOf({})} />)

    const frame = await screen.findByTestId('doc-asset-pdf')
    const before = frame.getAttribute('src')
    fireEvent.click(screen.getByTestId('doc-rotate-90'))

    await waitFor(() =>
      expect(rotated).toHaveBeenCalledWith(7, 31, 90, false, expect.anything()),
    )
    await waitFor(() =>
      expect(screen.getByTestId('doc-asset-pdf').getAttribute('src')).not.toBe(before),
    )
  })

  it('水平镜像请求 flip=true；连续 4 次旋转回到原始方向', async () => {
    const rotated = vi.spyOn(documentsApi, 'assetRotated')
    renderProviders(<DocumentAssetView workspaceId={7} doc={docOf({})} />)
    const frame = await screen.findByTestId('doc-asset-pdf')
    const originalSrc = frame.getAttribute('src')

    fireEvent.click(screen.getByTestId('doc-rotate-flip'))
    await waitFor(() => expect(rotated).toHaveBeenCalledWith(7, 31, 0, true, expect.anything()))

    for (let i = 0; i < 4; i += 1) fireEvent.click(screen.getByTestId('doc-rotate-90'))
    await waitFor(() =>
      expect(screen.getByTestId('doc-asset-pdf').getAttribute('src')).toBe(originalSrc),
    )
  })

  it('关闭自动旋转回到原始方向（清空手动调整）', async () => {
    renderProviders(<DocumentAssetView workspaceId={7} doc={docOf({})} />)
    const frame = await screen.findByTestId('doc-asset-pdf')
    const originalSrc = frame.getAttribute('src')

    fireEvent.click(screen.getByTestId('doc-rotate-90'))
    await waitFor(() =>
      expect(screen.getByTestId('doc-asset-pdf').getAttribute('src')).not.toBe(originalSrc),
    )

    fireEvent.click(screen.getByTestId('doc-rotate-auto'))
    expect(screen.getByTestId('doc-rotate-auto')).toHaveAttribute('aria-pressed', 'false')
    await waitFor(() =>
      expect(screen.getByTestId('doc-asset-pdf').getAttribute('src')).toBe(originalSrc),
    )
  })

  it('派生副本失败时提示且保留上一次可用方向', async () => {
    vi.spyOn(documentsApi, 'assetRotated').mockRejectedValue(new Error('422'))
    renderProviders(<DocumentAssetView workspaceId={7} doc={docOf({})} />)
    await screen.findByTestId('doc-asset-pdf')

    fireEvent.click(screen.getByTestId('doc-rotate-90'))
    expect(await screen.findByTestId('doc-rotate-error')).toHaveTextContent('该 PDF 无法旋转')
  })

  it('切换文档后方向状态重置（再次旋转从 90° 起算）', async () => {
    const rotated = vi.spyOn(documentsApi, 'assetRotated')
    const first = renderProviders(<DocumentAssetView workspaceId={7} doc={docOf({})} />)
    await screen.findByTestId('doc-asset-pdf')
    fireEvent.click(screen.getByTestId('doc-rotate-90'))
    await waitFor(() => expect(rotated).toHaveBeenLastCalledWith(7, 31, 90, false, expect.anything()))

    first.rerender(
      <DocumentAssetView workspaceId={7} doc={docOf({ id: 32, title: '第二份' })} />,
    )
    await screen.findByTestId('doc-asset-pdf')
    fireEvent.click(screen.getByTestId('doc-rotate-90'))
    await waitFor(() => expect(rotated).toHaveBeenLastCalledWith(7, 32, 90, false, expect.anything()))
  })

  it('图片旋转是纯前端显示变换，不请求派生副本', async () => {
    renderProviders(
      <DocumentAssetView
        workspaceId={7}
        doc={docOf({ content_type: 'image', asset_mime: 'image/png', title: '照片' })}
      />,
    )
    await screen.findByTestId('doc-asset-image')

    fireEvent.click(screen.getByTestId('doc-rotate-90'))
    await waitFor(() =>
      expect(screen.getByTestId('doc-asset-image').style.transform).toContain('rotate(90deg)'),
    )
    fireEvent.click(screen.getByTestId('doc-rotate-flip'))
    await waitFor(() =>
      expect(screen.getByTestId('doc-asset-image').style.transform).toContain('scaleX(-1)'),
    )
    expect(documentsApi.assetRotated).not.toHaveBeenCalled()
  })
})

describe('DocumentAssetView Visio（ADR 0238 P1）', () => {
  it('PDF 就绪后渲染 iframe，不做前端渲染', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['PK'], { type: VISIO_MIME }))
    vi.spyOn(documentsApi, 'assetPdf').mockResolvedValue({
      status: 200,
      data: new Blob(['%PDF-1.7'], { type: 'application/pdf' }),
    })

    renderProviders(<DocumentAssetView workspaceId={7} doc={visioDoc()} />)

    const frame = await screen.findByTestId('doc-asset-visio-pdf')
    expect(frame.tagName).toBe('IFRAME')
    // 不出现 PPTX 的客户端预览 / PDF iframe（两套 testid 互斥）
    expect(screen.queryByTestId('pptx-preview-stub')).not.toBeInTheDocument()
    expect(screen.queryByTestId('doc-asset-pptx-pdf')).not.toBeInTheDocument()
  })

  it('转换中就绪前给降级提示，不出现空白页', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['PK'], { type: VISIO_MIME }))
    vi.spyOn(documentsApi, 'assetPdf').mockResolvedValue({ status: 202, data: null })

    renderProviders(<DocumentAssetView workspaceId={7} doc={visioDoc()} />)

    expect(await screen.findByTestId('doc-asset-visio-placeholder')).toBeInTheDocument()
    expect(screen.queryByTestId('doc-asset-visio-pdf')).not.toBeInTheDocument()
    // 降级态必须给下载出口，不能只留一句提示
    expect(screen.getByRole('link', { name: /下载原件/ })).toBeInTheDocument()
  })

  it('转换失败时给重试按钮', async () => {
    vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(new Blob(['PK'], { type: VISIO_MIME }))
    vi.spyOn(documentsApi, 'assetPdf').mockResolvedValue({ status: 422, data: null })

    renderProviders(<DocumentAssetView workspaceId={7} doc={visioDoc()} />)

    expect(await screen.findByTestId('doc-visio-pdf-retry')).toBeInTheDocument()
  })
})
