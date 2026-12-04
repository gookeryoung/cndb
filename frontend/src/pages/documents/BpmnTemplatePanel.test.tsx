/** 流程图模板面板（ADR 0215 P1）：内置库只读 + 用它新建流程图 + 导出 XML.
 *
 * 真引擎在 jsdom 里起不来（bpmn-js 依赖 SVG 的 getBBox / getScreenCTM），
 * 这里把懒加载的查看器换成桩：只断言「面板选中哪套模板、把哪份 XML 交给它」，
 * 真渲染由 e2e（`document-bpmn-diagram.spec.ts`）覆盖。
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import BpmnTemplatePanel from './BpmnTemplatePanel'

const APPROVAL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  id="d1">
  <bpmn:process id="p1" name="审批流程" />
  <bpmndi:BPMNDiagram id="dd1"><bpmndi:BPMNPlane id="dp1" bpmnElement="p1" /></bpmndi:BPMNDiagram>
</bpmn:definitions>`

const SWIMLANE_XML = APPROVAL_XML.replace('name="审批流程"', 'name="协作"')

const LIBRARY = {
  categories: [
    {
      key: 'process',
      name: '业务流程',
      description: '正式流程图',
      sort_order: 10,
      templates: [
        {
          ref: 'builtin:approval',
          key: 'approval',
          name: '审批流程',
          description: '提交 → 审批 → 通过 / 驳回',
          icon: 'AuditOutlined',
          sort_order: 10,
          summary: '1 个流程',
          bpmn_xml: APPROVAL_XML,
        },
      ],
    },
    {
      key: 'collaboration',
      name: '协作与泳道',
      description: '池与泳道',
      sort_order: 20,
      templates: [
        {
          ref: 'builtin:swimlane',
          key: 'swimlane',
          name: '跨部门协作（泳道）',
          description: '两个池 + 消息流',
          icon: 'BranchesOutlined',
          sort_order: 20,
          summary: '2 个流程 · 1 个协作（池 / 泳道）',
          bpmn_xml: SWIMLANE_XML,
        },
      ],
    },
  ],
}

const navigateMock = vi.fn()
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigateMock }
})

// 查看器懒加载 + 真引擎：测试里换成桩，只暴露「收到的正文」
vi.mock('./bpmn/BpmnViewer', () => ({
  default: ({ content }: { content: string }) => (
    <div data-testid="bpmn-viewer-stub">{content.includes('BPMNDiagram') ? 'has-di' : 'no-di'}</div>
  ),
}))

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/w/1/documents/templates?kind=bpmn']}>
        <Routes>
          <Route path="/w/:wid/documents/templates" element={<BpmnTemplatePanel />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function mockLibrary() {
  server.use(
    http.get('/api/v1/workspaces/:wid/document-bpmn-templates/builtin', () =>
      HttpResponse.json(LIBRARY),
    ),
  )
}

describe('BpmnTemplatePanel', () => {
  it('渲染内置库分组与条目，默认选中第一个并给出摘要', async () => {
    mockLibrary()
    renderPanel()
    expect(await screen.findByTestId('bpmn-tpl-group-process')).toBeInTheDocument()
    expect(screen.getByTestId('bpmn-tpl-item-approval')).toBeInTheDocument()
    expect(screen.getByTestId('bpmn-tpl-item-swimlane')).toBeInTheDocument()
    // 行与选中态复用内容模板原语
    expect(screen.getByTestId('bpmn-tpl-item-approval')).toHaveClass('cn-qc-row', 'cn-qc-row--active')
    expect(screen.getByTestId('bpmn-tpl-name')).toHaveTextContent('审批流程')
    // 内部 ref 不暴露给用户
    await waitFor(() => expect(screen.getByTestId('bpmn-tpl-summary')).toHaveTextContent('内置 · 1 个流程'))
    expect(screen.getByTestId('bpmn-tpl-summary')).not.toHaveTextContent('builtin:')
  })

  it('预览把模板正文交给查看器（已带 BPMNDiagram）', async () => {
    mockLibrary()
    renderPanel()
    const stub = await screen.findByTestId('bpmn-viewer-stub')
    expect(stub).toHaveTextContent('has-di')
  })

  it('点击其它模板切换详情与预览正文', async () => {
    mockLibrary()
    renderPanel()
    await screen.findByTestId('bpmn-tpl-item-swimlane')
    fireEvent.click(screen.getByTestId('bpmn-tpl-item-swimlane'))
    await waitFor(() =>
      expect(screen.getByTestId('bpmn-tpl-summary')).toHaveTextContent('2 个流程 · 1 个协作'),
    )
    expect(screen.getByTestId('bpmn-tpl-item-swimlane')).toHaveClass('cn-qc-row--active')
    expect(screen.getByTestId('bpmn-tpl-item-approval')).not.toHaveClass('cn-qc-row--active')
    expect(screen.getByTestId('bpmn-tpl-meta')).toHaveTextContent('两个池 + 消息流')
  })

  it('搜索按名称 / 描述过滤', async () => {
    mockLibrary()
    renderPanel()
    await screen.findByTestId('bpmn-tpl-item-approval')
    fireEvent.change(within(screen.getByTestId('bpmn-template-search')).getByRole('searchbox'), {
      target: { value: '泳道' },
    })
    await waitFor(() =>
      expect(screen.queryByTestId('bpmn-tpl-item-approval')).not.toBeInTheDocument(),
    )
    expect(screen.getByTestId('bpmn-tpl-item-swimlane')).toBeInTheDocument()
    // 过滤后仍能切换分组
  })

  it('「用它新建流程图」以 bpmn 体裁提交并跳转（ADR 0215 C3）', async () => {
    mockLibrary()
    let posted: Record<string, unknown> = {}
    server.use(
      http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
        posted = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(
          { id: 42, title: '审批流程', content_type: 'bpmn', kind: 'bpmn' },
          { status: 201 },
        )
      }),
    )
    renderPanel()
    await screen.findByTestId('bpmn-tpl-create')
    fireEvent.click(screen.getByTestId('bpmn-tpl-create'))
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/w/1/documents/42'))
    expect(posted).toMatchObject({ title: '审批流程', content_type: 'bpmn' })
    // 正文必须是带图形信息的 BPMN XML（否则建出来就是「加载失败」）
    expect(String(posted.content)).toContain('bpmn:definitions')
    expect(String(posted.content)).toContain('BPMNDiagram')
  })

  it('导出 XML 用 .bpmn 扩展名', async () => {
    mockLibrary()
    const names: string[] = []
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:mock'), revokeObjectURL: vi.fn() })
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        names.push(this.download)
      })
    renderPanel()
    await screen.findByTestId('bpmn-tpl-export')
    fireEvent.click(screen.getByTestId('bpmn-tpl-export'))
    expect(names).toEqual(['审批流程.bpmn'])
    clickSpy.mockRestore()
  })

  it('过滤到空时给空态', async () => {
    mockLibrary()
    renderPanel()
    await screen.findByTestId('bpmn-template-search')
    fireEvent.change(within(screen.getByTestId('bpmn-template-search')).getByRole('searchbox'), {
      target: { value: '不存在的模板' },
    })
    expect(await screen.findByText('没有匹配的模板')).toBeInTheDocument()
  })
})
