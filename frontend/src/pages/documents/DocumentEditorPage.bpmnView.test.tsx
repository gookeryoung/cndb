/**
 * 正式流程图（BPMN）在文档编辑器里的体裁分派（ADR 0212 P1 只读 / P2 可编辑）.
 *
 * 关键断言是「不走 Markdown 管线」：查看态用只读查看器、编辑态用 bpmn-js Modeler，
 * 导出菜单只有 XML 一项，正文里的 BPMN XML 绝不能被当文本渲染。
 * 两个引擎都换成桩（真引擎要 SVG 布局 API，jsdom 起不来），只验证宿主的接线。
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/msw'
import { renderEditor, responsiveStub } from './documentEditorHarness'

vi.mock('@/hooks/useResponsive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
  return { ...actual, useResponsive: () => responsiveStub.value }
})

vi.mock('./bpmn/BpmnViewer', () => ({
  default: ({ content, title }: { content: string; title?: string }) => (
    <div data-testid="bpmn-view-stub">
      <span data-testid="bpmn-view-stub-title">{title}</span>
      <span data-testid="bpmn-view-stub-length">{content.length}</span>
    </div>
  ),
}))

vi.mock('./bpmn/BpmnEditor', () => ({
  default: ({ content, title }: { content: string; title?: string }) => (
    <div data-testid="bpmn-edit-stub">
      <span data-testid="bpmn-edit-stub-title">{title}</span>
      <span data-testid="bpmn-edit-stub-length">{content.length}</span>
    </div>
  ),
}))

vi.mock('./PptxPreview', () => ({
  default: ({ title }: { title: string }) => <div data-testid="pptx-preview-stub">{title}</div>,
}))
vi.mock('./PptxSlideshow', () => ({
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="pptx-slideshow-stub">
      <button type="button" onClick={onClose}>退出放映</button>
    </div>
  ),
}))

const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs_1">
  <bpmn:process id="Process_1" name="审批流程" isExecutable="false" />
</bpmn:definitions>`

/**
 * 让文档查询返回一份流程图文档。
 *
 * 默认给「已发布过（版本号 2）」：编辑器对版本号 1 的草稿会**默认进编辑态**，
 * 拿 v1 测只读态会测不到东西。要测只读态应显式传 `versionNumber: 1`（从未提交过的新文档）。
 */
function useBpmnDocument(
  content = BPMN,
  { versionNumber = 2, status = 'published', draft = null as null | { content: string } } = {},
) {
  server.use(
    http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
      HttpResponse.json({
        id: 2,
        title: '采购审批流程',
        content_type: 'bpmn',
        kind: 'bpmn',
        status,
        is_folder: false,
        version_number: versionNumber,
        content,
        draft,
        write_mode: 'direct',
        tag_ids: [],
        version_count: versionNumber,
      }),
    ),
  )
}

describe('流程图：正文走流程图引擎', () => {
  it('bpmn 文档渲染流程图查看器，不渲染 Markdown 正文', async () => {
    server.resetHandlers()
    useBpmnDocument()
    renderEditor()

    const stub = await screen.findByTestId('bpmn-view-stub')
    expect(stub).toBeInTheDocument()
    expect(screen.getByTestId('bpmn-view-stub-title')).toHaveTextContent('采购审批流程')
    expect(screen.getByTestId('bpmn-view-stub-length')).toHaveTextContent(String(BPMN.length))
    // XML 不能被当成正文渲染出来
    expect(screen.queryByText(/bpmn:definitions/)).not.toBeInTheDocument()
  })

  it('查看态不渲染编辑引擎，也不给源码模式开关', async () => {
    server.resetHandlers()
    useBpmnDocument()
    renderEditor()
    await screen.findByTestId('bpmn-view-stub')

    expect(screen.queryByTestId('bpmn-edit-stub')).not.toBeInTheDocument()
    // 源码模式是文本体裁专用的入口，流程图不该有
    expect(screen.queryByTestId('doc-source-toggle')).not.toBeInTheDocument()
  })

  it('P2 起可编辑：切到编辑态用 bpmn-js 编辑器，正文原样交给它', async () => {
    server.resetHandlers()
    useBpmnDocument()
    renderEditor()
    await screen.findByTestId('bpmn-view-stub')

    const switcher = await screen.findByTestId('doc-mode-switch')
    // 流程图不是文本体裁：不该出现「源码」页签
    expect(switcher).not.toHaveTextContent('源码')
    fireEvent.click(within(switcher).getByText('编辑'))

    const editor = await screen.findByTestId('bpmn-edit-stub')
    expect(editor).toBeInTheDocument()
    expect(screen.getByTestId('bpmn-edit-stub-title')).toHaveTextContent('采购审批流程')
    expect(screen.getByTestId('bpmn-edit-stub-length')).toHaveTextContent(String(BPMN.length))
    // 编辑态不应再挂只读查看器（两个引擎同时存在会各自建一个画布）
    expect(screen.queryByTestId('bpmn-view-stub')).not.toBeInTheDocument()
  })

  it('从未提交过的新流程图直接进编辑态（与白板 / Markdown 同口径）', async () => {
    server.resetHandlers()
    useBpmnDocument(BPMN, { versionNumber: 1, status: 'draft' })
    renderEditor()

    const editor = await screen.findByTestId('bpmn-edit-stub')
    expect(editor).toBeInTheDocument()
    expect(screen.queryByTestId('bpmn-view-stub')).not.toBeInTheDocument()
    // 草稿态必须有「草稿」相关入口，不能把流程图当只读原件
    expect(screen.queryByTestId('doc-source-toggle')).not.toBeInTheDocument()
  })
})

describe('流程图：导出菜单', () => {
  it('导出下拉只有 BPMN XML 一项，没有 Markdown / Word / PDF / 白板格式', async () => {
    server.resetHandlers()
    useBpmnDocument()

    let requestedUrl = ''
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/:docId/export', ({ request }) => {
        requestedUrl = request.url
        return new HttpResponse(new Blob(['<xml/>']), { status: 200 })
      }),
    )

    renderEditor()
    await screen.findByTestId('bpmn-view-stub')

    fireEvent.click(screen.getByTestId('doc-export-btn'))

    expect(await screen.findByText('导出 BPMN XML（.bpmn）')).toBeInTheDocument()
    expect(screen.queryByText('导出 Markdown (.md)')).not.toBeInTheDocument()
    expect(screen.queryByText('导出 Word (.docx)')).not.toBeInTheDocument()
    expect(screen.queryByText('导出 PNG（位图）')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('导出 BPMN XML（.bpmn）'))

    await waitFor(() => expect(requestedUrl).toContain('format=xml'))
    expect(requestedUrl).toContain('/documents/2/export')
  })
})
