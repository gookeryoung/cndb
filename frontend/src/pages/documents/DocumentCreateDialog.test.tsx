/** 新建文档统一弹窗（需求 0250）.
 *
 * 覆盖三件事：
 * - 入口收敛：单击「新建」直接开弹窗，不再有下拉 / 子菜单 / 「从模板新建」独立入口；
 * - 类别 + 模板同屏：默认白板（0250 指定），右侧首格「空白」，其后是该体裁判下的模板，
 *   模板可搜索定位，选中后标题预填模板名、创建载荷取自模板；
 * - 类别 → 载荷的映射（`docCreateTypes` 单一来源）与 0250 之前逐条一致：思维导图仍落 markdown。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'

import DocumentCreateDialog from './DocumentCreateDialog'
import DocumentsPage from './DocumentsPage'
import {
  DEFAULT_DOC_CREATE_TYPE, DOC_CREATE_TYPES, contentTypeForCreate, hasTemplateSource,
} from './docCreateTypes'
import { renderProviders } from '@/test/render-providers'
import { mockDocuments, mockUser, server } from '@/test/msw'
import type { ResponsiveState } from '@/hooks/useResponsive'

const desktop: ResponsiveState = {
  deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
  width: 1280, height: 800,
}
vi.mock('@/hooks/useResponsive', () => ({ useResponsive: () => desktop }))

// 查看器懒加载 + 真引擎：jsdom 里起不来（bpmn-js 依赖 SVG 的 getBBox），换成桩只暴露收到的正文
vi.mock('./bpmn/BpmnViewer', () => ({
  default: ({ content }: { content: string }) => (
    <div data-testid="bpmn-viewer-stub" data-has-diagram={content.includes('BPMNDiagram') ? '1' : '0'} />
  ),
}))

const sceneLibrary = {
  categories: [
    {
      key: 'brainstorm',
      name: '头脑风暴',
      description: '发散与收敛',
      sort_order: 10,
      templates: [
        {
          ref: 'builtin:brainstorm.mindmap',
          key: 'brainstorm.mindmap',
          name: '脑暴发散图',
          description: '中心主题 + 四个分支',
          icon: '🧠',
          sort_order: 10,
          scene_json: '{"type":"excalidraw","elements":[]}',
        },
        {
          ref: 'builtin:brainstorm.kanban',
          key: 'brainstorm.kanban',
          name: '看板排期',
          description: '待办 / 进行中 / 完成',
          icon: '📋',
          sort_order: 20,
          scene_json: '{"type":"excalidraw","elements":[{"id":"a"}]}',
        },
      ],
    },
  ],
}

const bpmnLibrary = {
  categories: [
    {
      key: 'business',
      name: '业务流程',
      description: '端到端流程',
      sort_order: 10,
      templates: [
        {
          ref: 'builtin:business.approval',
          key: 'business.approval',
          name: '审批流程',
          description: '提交 - 审批 - 归档',
          // 后端内置流程图库的真实取值：Ant Design 图标名（不是 emoji）
          icon: 'AuditOutlined',
          sort_order: 10,
          summary: '3 个流程节点',
          bpmn_xml: '<?xml version="1.0"?><bpmn:definitions><bpmn:process id="tpl" /></bpmn:definitions>',
        },
      ],
    },
  ],
}

const contentLibrary = {
  categories: [
    {
      key: 'research-pm',
      name: '科研项目管理',
      description: '立项 → 执行 → 结题',
      sort_order: 10,
      templates: [
        {
          ref: 'builtin:research-pm.weekly-report',
          key: 'research-pm.weekly-report',
          name: '项目周报',
          description: '周度进展同步',
          icon: '🗓️',
          sort_order: 40,
          export_template_ref: 'builtin:research',
          content_markdown: '## 一、本周进展\n\n（填写）',
        },
      ],
    },
  ],
}

const customContentTemplates = {
  items: [
    {
      id: 7,
      workspace_id: 10,
      name: '会议纪要',
      content_markdown: '# 会议纪要\n\n## 议题',
      description: '周会用',
      icon: '📝',
      sort_order: 0,
      export_template_ref: 'builtin:thesis',
      created_by_id: 1,
      created_at: null,
      updated_at: null,
    },
  ],
  total: 1,
}

function renderPage(route = '/w/10/documents') {
  return renderProviders(
    <Routes>
      <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      <Route path="/w/:wid/documents/:docId" element={<div data-testid="editor-stub" />} />
    </Routes>,
    { route, initialAuth: { user: mockUser, token: 'fake-token' } },
  )
}

function renderDialog(overrides: Partial<React.ComponentProps<typeof DocumentCreateDialog>> = {}) {
  const onCreated = vi.fn()
  const onClose = vi.fn()
  renderProviders(
    <DocumentCreateDialog
      open
      workspaceId={10}
      parentId={null}
      onClose={onClose}
      onCreated={onCreated}
      {...overrides}
    />,
    { initialAuth: { user: mockUser, token: 'fake-token' } },
  )
  return { onCreated, onClose }
}

/** 打开列表页的新建弹窗（0250 C1：一次点击，无下拉） */
async function openCreateDialog() {
  renderPage()
  await userEvent.click(await screen.findByTestId('doc-create-menu'))
  return screen.findByTestId('doc-create-modal')
}

describe('docCreateTypes 常量', () => {
  it('默认类别是白板（0250），每个类别各有一行短提示（0252 C2）', () => {
    expect(DEFAULT_DOC_CREATE_TYPE).toBe('scene')
    expect(DOC_CREATE_TYPES.map(t => t.desc)).toEqual([
      '可双链 · 可导出',
      '自由画布',
      '流程建模',
      '幻灯片',
      '层级大纲',
    ])
  })

  it('取值与后端写入口白名单一致（ADR 0203 I2），模板来源按体裁判定', () => {
    expect(DOC_CREATE_TYPES.map(t => t.value)).toEqual([
      'markdown',
      'scene',
      'bpmn',
      'slides',
      'mindmap',
    ])
    // 演示文稿是独立体裁（ADR 0254 C1），直通 slides
    expect(contentTypeForCreate('slides')).toBe('slides')
    expect(contentTypeForCreate('mindmap')).toBe('markdown')
    expect(contentTypeForCreate('scene')).toBe('scene')
    expect(contentTypeForCreate('bpmn')).toBe('bpmn')
    expect(contentTypeForCreate('markdown')).toBe('markdown')
    expect(hasTemplateSource('markdown')).toBe(true)
    expect(hasTemplateSource('scene')).toBe(true)
    expect(hasTemplateSource('bpmn')).toBe(true)
    // 思维导图没有模板库：只有空白骨架
    expect(hasTemplateSource('mindmap')).toBe(false)
  })
})

describe('DocumentCreateDialog 布局与类别切换', () => {
  it('四个类别竖排，默认白板；白板面板有搜索框与「空白白板」首格', async () => {
    renderDialog()
    expect(await screen.findByTestId('doc-create-modal')).toBeInTheDocument()
    expect(screen.getByTestId('doc-create-type-scene')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('doc-create-type-markdown')).toHaveAttribute('aria-selected', 'false')
    // 模板库是异步加载的：网格出现后才断言首格（loading 时是骨架）
    expect(await screen.findByTestId('doc-create-blank')).toHaveTextContent('空白白板')
    expect(screen.getByTestId('doc-create-template-search')).toBeInTheDocument()
    // 0252 C1 / C2：不再有「初始 Markdown 内容」框与「X 是独立体裁」说明
    expect(screen.queryByTestId('doc-create-body')).toBeNull()
    expect(screen.queryByText(/是独立体裁/)).toBeNull()
    expect(screen.queryByText(/初始 Markdown/)).toBeNull()
    // 左栏每项只有名称 + 一行短提示
    expect(within(screen.getByTestId('doc-create-type-scene')).getByText('自由画布')).toBeInTheDocument()
    expect(within(screen.getByTestId('doc-create-type-markdown')).getByText('可双链 · 可导出')).toBeInTheDocument()
  })

  it('思维导图没有模板库：不渲染搜索框，也没有正文框 / 预览区', async () => {
    renderDialog()
    await userEvent.click(await screen.findByTestId('doc-create-type-mindmap'))
    expect(screen.queryByTestId('doc-create-template-search')).toBeNull()
    expect(screen.queryByTestId('doc-create-body')).toBeNull()
    expect(screen.queryByTestId('doc-create-selected-template')).toBeNull()
    expect(screen.getByTestId('doc-create-blank')).toHaveTextContent('空白思维导图')
  })

  it('切换类别会清空已选模板并保留同名空白首格', async () => {
    server.use(http.get('/api/v1/workspaces/:wid/document-scene-templates/builtin', () => HttpResponse.json(sceneLibrary)))
    renderDialog()
    await userEvent.click(await screen.findByTestId('doc-create-template-scene-builtin:brainstorm.mindmap'))
    expect(screen.getByTestId('doc-create-selected-template')).toHaveTextContent('脑暴发散图')

    await userEvent.click(screen.getByTestId('doc-create-type-bpmn'))
    expect(screen.queryByTestId('doc-create-selected-template')).toBeNull()
    expect(screen.getByTestId('doc-create-blank')).toHaveTextContent('空白流程图')
  })

  it('「改用空白」收起预览并回到空白动作（0252 C4）', async () => {
    server.use(http.get('/api/v1/workspaces/:wid/document-scene-templates/builtin', () => HttpResponse.json(sceneLibrary)))
    renderDialog()
    await userEvent.click(await screen.findByTestId('doc-create-template-scene-builtin:brainstorm.mindmap'))
    const preview = screen.getByTestId('doc-create-selected-template')
    expect(preview).toBeInTheDocument()
    // 白板预览是只读 SVG（data URL + <img>，不执行脚本）
    const image = await within(preview).findByRole('img')
    expect(image.getAttribute('src')).toMatch(/^data:image\/svg\+xml[;,]/)

    await userEvent.click(within(preview).getByRole('button', { name: /改用空白/ }))
    expect(screen.queryByTestId('doc-create-selected-template')).toBeNull()
    expect(screen.getByTestId('doc-create-blank')).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('DocumentCreateDialog 模板列表与搜索', () => {
  it('白板内置模板按分类分组，选中后标题预填模板名', async () => {
    server.use(http.get('/api/v1/workspaces/:wid/document-scene-templates/builtin', () => HttpResponse.json(sceneLibrary)))
    renderDialog()
    const group = await screen.findByTestId('doc-create-group-builtin-brainstorm')
    expect(group).toHaveTextContent('头脑风暴')
    expect(within(group).getByText('脑暴发散图')).toBeInTheDocument()

    await userEvent.click(screen.getByTestId('doc-create-template-scene-builtin:brainstorm.mindmap'))
    expect((screen.getByTestId('doc-create-title') as HTMLInputElement).value).toBe('脑暴发散图')
  })

  it('搜索按名称 / 说明过滤，空结果给出提示', async () => {
    server.use(http.get('/api/v1/workspaces/:wid/document-scene-templates/builtin', () => HttpResponse.json(sceneLibrary)))
    renderDialog()
    const search = await screen.findByTestId('doc-create-template-search')
    await userEvent.type(search, '看板')
    expect(await screen.findByTestId('doc-create-template-scene-builtin:brainstorm.kanban')).toBeInTheDocument()
    expect(screen.queryByTestId('doc-create-template-scene-builtin:brainstorm.mindmap')).toBeNull()

    await userEvent.clear(search)
    await userEvent.type(search, '不存在的模板')
    expect(await screen.findByTestId('doc-create-templates-nomatch')).toBeInTheDocument()
  })

  it('标题被手改过之后，切换模板不再覆盖标题', async () => {
    server.use(http.get('/api/v1/workspaces/:wid/document-scene-templates/builtin', () => HttpResponse.json(sceneLibrary)))
    renderDialog()
    await userEvent.type(await screen.findByTestId('doc-create-title'), '我的手写标题')
    await userEvent.click(await screen.findByTestId('doc-create-template-scene-builtin:brainstorm.mindmap'))
    expect((screen.getByTestId('doc-create-title') as HTMLInputElement).value).toBe('我的手写标题')
  })

  it('模板加载失败时给出重试入口，不阻塞空白创建', async () => {
    server.use(http.get(
      '/api/v1/workspaces/:wid/document-scene-templates/builtin',
      () => HttpResponse.json({ detail: 'boom' }, { status: 500 }),
    ))
    renderDialog()
    expect(await screen.findByText('模板加载失败')).toBeInTheDocument()
    // antd 给两个汉字的按钮自动加空格，按正则匹配
    expect(screen.getByRole('button', { name: /重\s*试/ })).toBeInTheDocument()
    expect(screen.getByTestId('doc-create-blank')).toBeInTheDocument()
  })
})

describe('DocumentsPage 新建入口（0250 C1 / C2）', () => {
  beforeEach(() => {
    server.use(http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
      const body = await request.json() as Record<string, unknown>
      return HttpResponse.json({ ...mockDocuments[1], id: 900, title: String(body.title), content_type: body.content_type })
    }))
  })

  it('单击「新建」直接开弹窗，页面上不再有「从模板新建」与模板弹层', async () => {
    await openCreateDialog()
    expect(screen.getByTestId('doc-create-type-scene')).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText('从模板新建')).toBeNull()
    expect(screen.queryByTestId('from-template-doc')).toBeNull()
    expect(screen.queryByTestId('content-template-picker')).toBeNull()
  })

  it('白板为空态时仍可建空白白板：content_type=scene 且正文是场景 JSON', async () => {
    const posted: Array<Record<string, unknown>> = []
    server.use(http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
      const body = await request.json() as Record<string, unknown>
      posted.push(body)
      return HttpResponse.json({ ...mockDocuments[1], id: 901, title: String(body.title), content_type: 'scene' })
    }))

    await openCreateDialog()
    expect(await screen.findByTestId('doc-create-templates-empty')).toHaveTextContent('还没有内置模板')
    await userEvent.type(screen.getByTestId('doc-create-title'), '我的白板')
    await userEvent.click(screen.getByTestId('doc-create-submit'))

    await waitFor(() => expect(posted.length).toBe(1))
    expect(posted[0]).toMatchObject({ title: '我的白板', content_type: 'scene', is_folder: false })
    expect(String(posted[0].content)).toContain('excalidraw')
  })

  it('选白板内置模板：载入模板正文并以 scene 体裁创建', async () => {
    const posted: Array<Record<string, unknown>> = []
    server.use(
      http.get('/api/v1/workspaces/:wid/document-scene-templates/builtin', () => HttpResponse.json(sceneLibrary)),
      http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
        const body = await request.json() as Record<string, unknown>
        posted.push(body)
        return HttpResponse.json({ ...mockDocuments[1], id: 902, title: String(body.title), content_type: 'scene' })
      }),
    )

    await openCreateDialog()
    await userEvent.click(await screen.findByTestId('doc-create-template-scene-builtin:brainstorm.kanban'))
    await userEvent.click(screen.getByTestId('doc-create-submit'))

    await waitFor(() => expect(posted.length).toBe(1))
    expect(posted[0]).toMatchObject({
      title: '看板排期',
      content: '{"type":"excalidraw","elements":[{"id":"a"}]}',
      content_type: 'scene',
    })
  })

  it('选流程图内置模板：以 bpmn 体裁创建并带模板 XML', async () => {
    const posted: Array<Record<string, unknown>> = []
    server.use(
      http.get('/api/v1/workspaces/:wid/document-bpmn-templates/builtin', () => HttpResponse.json(bpmnLibrary)),
      http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
        const body = await request.json() as Record<string, unknown>
        posted.push(body)
        return HttpResponse.json({ ...mockDocuments[1], id: 903, title: String(body.title), content_type: 'bpmn' })
      }),
    )

    await openCreateDialog()
    await userEvent.click(screen.getByTestId('doc-create-type-bpmn'))
    expect(screen.queryByText(/是独立体裁/)).toBeNull()
    await userEvent.click(await screen.findByTestId('doc-create-template-bpmn-builtin:business.approval'))
    // 0252 C4：选中即预览；bpmn 走懒加载的只读查看器
    expect(await screen.findByTestId('doc-create-template-preview')).toBeInTheDocument()
    expect(await screen.findByTestId('bpmn-viewer-stub')).toBeInTheDocument()
    // 0252 C3：图标名解析成图标组件，不再把 AuditOutlined 显示成文字
    const card = screen.getByTestId('doc-create-template-bpmn-builtin:business.approval')
    expect(card).not.toHaveTextContent('AuditOutlined')
    expect(card.querySelector('.anticon')).not.toBeNull()
    await userEvent.click(screen.getByTestId('doc-create-submit'))

    await waitFor(() => expect(posted.length).toBe(1))
    expect(posted[0]).toMatchObject({ title: '审批流程', content_type: 'bpmn' })
    expect(String(posted[0].content)).toContain('bpmn:definitions')
  })

  it('Markdown 类别的模板分「内置分类 + 我的模板」，选中后带正文与排版绑定创建', async () => {
    const posted: Array<Record<string, unknown>> = []
    server.use(
      http.get('/api/v1/workspaces/:wid/document-content-templates/builtin', () => HttpResponse.json(contentLibrary)),
      http.get('/api/v1/workspaces/:wid/document-content-templates', () => HttpResponse.json(customContentTemplates)),
      http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
        const body = await request.json() as Record<string, unknown>
        posted.push(body)
        return HttpResponse.json({ ...mockDocuments[1], id: 904, title: String(body.title), content_type: 'markdown' })
      }),
    )

    await openCreateDialog()
    await userEvent.click(screen.getByTestId('doc-create-type-markdown'))
    expect(await screen.findByTestId('doc-create-group-builtin-research-pm')).toHaveTextContent('科研项目管理')
    expect(screen.getByTestId('doc-create-group-custom')).toHaveTextContent('我的模板')
    // 0252 C1：Markdown 类别也不再收正文
    expect(screen.queryByTestId('doc-create-body')).toBeNull()

    await userEvent.click(screen.getByTestId('doc-create-template-content-7'))
    // 0252 C4：Markdown 模板就地渲染正文预览
    const preview = await screen.findByTestId('doc-create-template-preview')
    expect(await within(preview).findByText('会议纪要')).toBeInTheDocument()
    await userEvent.click(screen.getByTestId('doc-create-submit'))

    await waitFor(() => expect(posted.length).toBe(1))
    expect(posted[0]).toMatchObject({
      title: '会议纪要',
      content: '# 会议纪要\n\n## 议题',
      export_template_ref: 'builtin:thesis',
      content_type: 'markdown',
      is_folder: false,
    })
  })

  it('空白 Markdown：弹窗不再收正文，提交空内容（0252 C1）', async () => {
    const posted: Array<Record<string, unknown>> = []
    server.use(http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
      const body = await request.json() as Record<string, unknown>
      posted.push(body)
      return HttpResponse.json({ ...mockDocuments[1], id: 906, title: String(body.title), content_type: 'markdown' })
    }))

    await openCreateDialog()
    await userEvent.click(screen.getByTestId('doc-create-type-markdown'))
    await userEvent.click(await screen.findByTestId('doc-create-blank'))
    await userEvent.type(screen.getByTestId('doc-create-title'), '空白文档')
    await userEvent.click(screen.getByTestId('doc-create-submit'))

    await waitFor(() => expect(posted.length).toBe(1))
    expect(posted[0]).toMatchObject({ title: '空白文档', content: '', content_type: 'markdown' })
  })

  it('Markdown 无模板时空态可跳模板页管理', async () => {
    await openCreateDialog()
    await userEvent.click(screen.getByTestId('doc-create-type-markdown'))
    const empty = await screen.findByTestId('doc-create-templates-empty')
    expect(empty).toHaveTextContent('还没有内容模板')
    expect(within(empty).getByRole('button', { name: '去创建模板' })).toBeInTheDocument()
  })

  it('思维导图：落库 content_type=markdown，正文由弹窗在提交时生成骨架', async () => {
    const posted: Array<Record<string, unknown>> = []
    server.use(http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
      const body = await request.json() as Record<string, unknown>
      posted.push(body)
      return HttpResponse.json({ ...mockDocuments[1], id: 905, title: String(body.title), content_type: 'markdown' })
    }))

    await openCreateDialog()
    await userEvent.type(screen.getByTestId('doc-create-title'), '季度规划')
    await userEvent.click(screen.getByTestId('doc-create-type-mindmap'))

    await userEvent.click(screen.getByTestId('doc-create-submit'))
    await waitFor(() => expect(posted.length).toBe(1))
    expect(posted[0].content_type).toBe('markdown')
    expect(String(posted[0].content)).toContain('```mermaid')
    expect(String(posted[0].content)).toContain('mindmap')
    expect(String(posted[0].content)).toContain('季度规划')
  })

  it('取消后再次打开，类别复位为白板、标题清空', async () => {
    await openCreateDialog()
    await userEvent.click(screen.getByTestId('doc-create-type-bpmn'))
    await userEvent.type(screen.getByTestId('doc-create-title'), '临时标题')
    await userEvent.click(screen.getByRole('button', { name: /取\s*消|Cancel/ }))
    // jsdom 不跑 CSS 动画，关闭后内容会留在 DOM 里直到过渡结束；这里不断言 DOM 移除，
    // 而是重新打开后验证「每次打开都复位」（0250：类别回白板、标题清空）
    await screen.findByTestId('doc-create-submit')
    fireEvent.click(screen.getByTestId('doc-create-menu'))
    await screen.findByTestId('doc-create-modal')
    expect(screen.getByTestId('doc-create-type-scene')).toHaveAttribute('aria-selected', 'true')
    expect((screen.getByTestId('doc-create-title') as HTMLInputElement).value).toBe('')
  })

  it('新建文件夹仍是独立小弹窗（不出现类别选择）', async () => {
    renderPage()
    await userEvent.click(await screen.findByTestId('doc-create-folder'))
    expect(await screen.findByPlaceholderText('文件夹名称')).toBeInTheDocument()
    expect(screen.queryByTestId('doc-create-types')).toBeNull()
  })

  it('?create=1&title= 仍打开同一弹窗并预填标题', async () => {
    renderPage('/w/10/documents?create=1&title=%E6%96%AD%E9%93%BE%E6%96%87%E6%A1%A3')
    await screen.findByTestId('doc-create-modal')
    expect((screen.getByTestId('doc-create-title') as HTMLInputElement).value).toBe('断链文档')
  })
})
