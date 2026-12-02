/** 白板模板面板（ADR 0203 P3）：内置库只读 + 用它新建 + 导出 JSON. */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import SceneTemplatePanel from './SceneTemplatePanel'

const SCENE = JSON.stringify({
  type: 'excalidraw',
  version: 1,
  elements: [
    { id: 'a', type: 'text', x: 0, y: 0, text: '开始' },
    { id: 'b', type: 'rectangle', x: 0, y: 40, width: 80, height: 40 },
  ],
  appState: { viewBackgroundColor: '#ffffff' },
})

const LIBRARY = {
  categories: [
    {
      key: 'diagram',
      name: '常用图',
      description: '流程图 / 架构图',
      sort_order: 10,
      templates: [
        {
          ref: 'builtin:flowchart',
          key: 'flowchart',
          name: '流程图',
          description: '开始 → 处理 → 结束',
          icon: 'NodeIndexOutlined',
          sort_order: 10,
          scene_json: SCENE,
        },
        {
          ref: 'builtin:timeline',
          key: 'timeline',
          name: '时间线',
          description: '横向里程碑',
          icon: 'FieldTimeOutlined',
          sort_order: 20,
          scene_json: SCENE,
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

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/w/1/documents/templates?kind=scene']}>
        <Routes>
          <Route path="/w/:wid/documents/templates" element={<SceneTemplatePanel />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function mockLibrary() {
  server.use(
    http.get('/api/v1/workspaces/:wid/document-scene-templates/builtin', () => HttpResponse.json(LIBRARY)),
  )
}

describe('SceneTemplatePanel', () => {
  it('渲染内置库分组与模板条目', async () => {
    mockLibrary()
    renderPanel()
    expect(await screen.findByTestId('scene-tpl-group-diagram')).toBeInTheDocument()
    expect(screen.getByTestId('scene-tpl-item-flowchart')).toBeInTheDocument()
    expect(screen.getByTestId('scene-tpl-item-timeline')).toBeInTheDocument()
    // 行 / 选中态与内容模板共用 cn-qc-row（左侧品牌色指示条）
    expect(screen.getByTestId('scene-tpl-item-flowchart')).toHaveClass(
      'cn-qc-row',
      'cn-qc-row--active',
    )
  })

  it('默认选中第一个模板并展示预览（img 而非内联注入）', async () => {
    mockLibrary()
    renderPanel()
    await screen.findByTestId('scene-tpl-name')
    expect(screen.getByTestId('scene-tpl-name')).toHaveTextContent('流程图')
    expect(screen.getByTestId('scene-tpl-meta')).toHaveTextContent('2 个元素')
    // 内部 ref（builtin:flowchart）不直接暴露给用户
    expect(screen.getByTestId('scene-tpl-ref')).toHaveTextContent('内置 · 流程图')
    expect(screen.getByTestId('scene-tpl-ref')).not.toHaveTextContent('builtin:')
    const img = screen.getByTestId('scene-tpl-preview').querySelector('img') as HTMLImageElement
    expect(img.src.startsWith('data:image/svg+xml')).toBe(true)
  })

  it('点击其它模板切换详情', async () => {
    mockLibrary()
    renderPanel()
    await screen.findByTestId('scene-tpl-item-timeline')
    fireEvent.click(screen.getByTestId('scene-tpl-item-timeline'))
    await waitFor(() => expect(screen.getByTestId('scene-tpl-name')).toHaveTextContent('时间线'))
    expect(screen.getByTestId('scene-tpl-item-timeline')).toHaveClass('cn-qc-row--active')
    expect(screen.getByTestId('scene-tpl-item-flowchart')).not.toHaveClass('cn-qc-row--active')
  })

  it('搜索过滤模板', async () => {
    mockLibrary()
    renderPanel()
    await screen.findByTestId('scene-tpl-item-flowchart')
    fireEvent.change(within(screen.getByTestId('scene-template-search')).getByRole('searchbox'), {
      target: { value: '时间' },
    })
    await waitFor(() => expect(screen.queryByTestId('scene-tpl-item-flowchart')).not.toBeInTheDocument())
    expect(screen.getByTestId('scene-tpl-item-timeline')).toBeInTheDocument()
  })

  it('「用它新建白板」以 scene 体裁提交并跳转', async () => {
    mockLibrary()
    let posted: Record<string, unknown> = {}
    server.use(
      http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
        posted = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 42, title: '流程图', content_type: 'scene', kind: 'scene' }, { status: 201 })
      }),
    )
    renderPanel()
    await screen.findByTestId('scene-tpl-create')
    fireEvent.click(screen.getByTestId('scene-tpl-create'))
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/w/1/documents/42'))
    expect(posted).toMatchObject({ title: '流程图', content_type: 'scene' })
    expect(String(posted.content)).toContain('excalidraw')
  })

  it('导出 JSON 走 blob 下载', async () => {
    mockLibrary()
    const createObjectURL = vi.fn(() => 'blob:mock')
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() })
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    renderPanel()
    await screen.findByTestId('scene-tpl-export')
    fireEvent.click(screen.getByTestId('scene-tpl-export'))
    // 列表已移除缩略图，只有「导出 JSON」创建 1 次 Blob URL
    expect(createObjectURL.mock.calls.length).toBeGreaterThanOrEqual(1)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    clickSpy.mockRestore()
  })

  it('空库（模板全被过滤）给空态', async () => {
    mockLibrary()
    renderPanel()
    await screen.findByTestId('scene-template-search')
    fireEvent.change(within(screen.getByTestId('scene-template-search')).getByRole('searchbox'), {
      target: { value: '不存在的模板' },
    })
    expect(await screen.findByText('没有匹配的模板')).toBeInTheDocument()
  })
})
