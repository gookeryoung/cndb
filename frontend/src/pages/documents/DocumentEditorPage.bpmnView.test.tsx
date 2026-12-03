/**
 * 正式流程图（BPMN）在文档编辑器里的只读分派（ADR 0212 P1）.
 *
 * P1 只解决「能存、能看、能导出 XML」，编辑能力属 P2，所以这里的关键断言是**减法**：
 * bpmn 文档不该出现「编辑」入口、不该走 Markdown 渲染、导出菜单只有 XML 一项。
 * 引擎换成桩（真引擎要 SVG 布局 API，jsdom 起不来），只验证宿主的体裁分派。
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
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

/** 让文档查询返回一份流程图文档 */
function useBpmnDocument(content = BPMN) {
  server.use(
    http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
      HttpResponse.json({
        id: 2,
        title: '采购审批流程',
        content_type: 'bpmn',
        kind: 'bpmn',
        status: 'draft',
        is_folder: false,
        version_number: 1,
        content,
        draft: null,
        write_mode: 'direct',
        tag_ids: [],
        version_count: 1,
      }),
    ),
  )
}

describe('流程图：正文走只读查看器', () => {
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

  it('P1 不给编辑入口：模式切换只保留「查看」', async () => {
    server.resetHandlers()
    useBpmnDocument()
    renderEditor()
    await screen.findByTestId('bpmn-view-stub')

    const switcher = screen.queryByTestId('doc-mode-switch')
    if (switcher) {
      // 若切换器仍在（桌面布局），「编辑」不得可选
      expect(switcher).not.toHaveTextContent('编辑')
    }
    // 源码模式是文本体裁专用的入口，流程图不该有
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
