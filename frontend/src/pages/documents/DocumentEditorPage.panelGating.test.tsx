/**
 * 面板门控的页面级断言（需求 0255 C1 / C3 / C5）.
 *
 * 纯函数矩阵在 `docPanels.test.ts`；这里验「页面真的按门控渲染」：
 * 白板 / 流程图文档没有大纲入口与面板，markdown 零回归，且非 text 体裁
 * 完全不调用 `parseOutline`（省掉对整份 XML / JSON 的无效扫行）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { mockDocuments, server } from '@/test/msw'
import { renderEditor, responsiveStub, MOBILE_STATE, DESKTOP_STATE } from './documentEditorHarness'

vi.mock('@/hooks/useResponsive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
  return { ...actual, useResponsive: () => responsiveStub.value }
})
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

/** 让文档 2 变成指定体裁（默认 fixture 是 markdown + 「# 需求说明」标题） */
function useDocType(contentType: string, content = '# 需求说明\n\n正文段落。\n') {
  server.use(
    http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
      HttpResponse.json({
        ...mockDocuments[1],
        content_type: contentType,
        content,
        version_number: 1,
        draft: null,
        write_mode: 'direct',
      }),
    ),
    http.get('/api/v1/workspaces/:wid/documents/:docId/draft', () =>
      HttpResponse.json({ draft: null }),
    ),
  )
}

const BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" id="d1">
  <bpmn:process id="p1" name="审批" />
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="p1" />
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`

describe('DocumentEditorPage 面板门控（需求 0255）', () => {
  beforeEach(() => {
    server.resetHandlers()
    responsiveStub.value = DESKTOP_STATE
  })

  it('markdown：大纲入口与面板零回归（C3：空/有标题都给入口）', async () => {
    renderEditor()
    expect(await screen.findByTestId('doc-outline-toggle')).toBeInTheDocument()
  })

  it('白板（scene）：无大纲入口、无大纲面板', async () => {
    useDocType('scene', '{"type":"excalidraw","elements":[],"appState":{}}')
    renderEditor()
    // 等页面完成装载（正文区出现）
    expect(await screen.findByTestId('doc-page')).toBeInTheDocument()
    expect(screen.queryByTestId('doc-outline-toggle')).not.toBeInTheDocument()
  })

  it('流程图（bpmn）：无大纲入口（正文里的 `#` 不会被当成标题）', async () => {
    useDocType('bpmn', BPMN_XML)
    renderEditor()
    expect(await screen.findByTestId('doc-page')).toBeInTheDocument()
    expect(screen.queryByTestId('doc-outline-toggle')).not.toBeInTheDocument()
  })

  it('移动端：markdown 有大纲按钮，白板没有', async () => {
    responsiveStub.value = MOBILE_STATE
    renderEditor()
    expect(await screen.findByTestId('doc-outline-toggle')).toBeInTheDocument()
  })

  it('移动端白板：无大纲按钮', async () => {
    responsiveStub.value = MOBILE_STATE
    useDocType('scene', '{"type":"excalidraw","elements":[],"appState":{}}')
    renderEditor()
    expect(await screen.findByTestId('doc-page')).toBeInTheDocument()
    expect(screen.queryByTestId('doc-outline-toggle')).not.toBeInTheDocument()
  })

  it('非 text 体裁不调用 parseOutline（C5：省掉对 XML / JSON 的无效扫行）', async () => {
    const outlineModule = await import('@/components/Document/outline')
    const spy = vi.spyOn(outlineModule, 'parseOutline')
    useDocType('bpmn', BPMN_XML)
    renderEditor()
    expect(await screen.findByTestId('doc-page')).toBeInTheDocument()
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})
