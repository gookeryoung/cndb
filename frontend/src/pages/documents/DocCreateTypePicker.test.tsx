/** 新建文档的体裁选择器（需求 0241 C1 / C2 / C5 / C8）.
 *
 * 覆盖三件事：
 * - 弹出即可选，默认 Markdown（C2：不复用上次选择）；
 * - 三种体裁提交的 `content_type` 与初始正文正确；
 * - 类别切到白板 / 流程图后，Markdown 正文框消失、对应说明出现（C5）。
 */

import { describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'

import DocCreateTypePicker from './DocCreateTypePicker'
import DocumentsPage from './DocumentsPage'
import { DOC_CREATE_TYPES, DEFAULT_DOC_CREATE_TYPE, contentTypeForCreate, hasMarkdownBody } from './docCreateTypes'
import { renderProviders } from '@/test/render-providers'
import { mockUser, server } from '@/test/msw'
import type { ResponsiveState } from '@/hooks/useResponsive'

// 固定桌面断点：移动端走另一套工具栏（`doc-toolbar-more`），这里测桌面下拉
const desktop: ResponsiveState = {
  deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
  width: 1280, height: 800,
}
vi.mock('@/hooks/useResponsive', () => ({ useResponsive: () => desktop }))

function renderPage() {
  return renderProviders(
    <Routes>
      <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      <Route path="/w/:wid/documents/:docId" element={<div data-testid="editor-stub" />} />
    </Routes>,
    { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
  )
}

describe('docCreateTypes 常量', () => {
  it('默认体裁是 markdown；Markdown 与思维导图都走正文输入框', () => {
    expect(DEFAULT_DOC_CREATE_TYPE).toBe('markdown')
    expect(hasMarkdownBody('markdown')).toBe(true)
    expect(hasMarkdownBody('mindmap')).toBe(true)
    expect(hasMarkdownBody('scene')).toBe(false)
    expect(hasMarkdownBody('bpmn')).toBe(false)
  })

  it('取值与后端写入口白名单一致（ADR 0203 I2）', () => {
    // 思维导图不在后端白名单里——它落库是 markdown（见 contentTypeForCreate）
    expect(DOC_CREATE_TYPES.map(t => t.value)).toEqual(['markdown', 'scene', 'bpmn', 'mindmap'])
    expect(contentTypeForCreate('mindmap')).toBe('markdown')
    expect(contentTypeForCreate('scene')).toBe('scene')
    expect(contentTypeForCreate('bpmn')).toBe('bpmn')
    expect(contentTypeForCreate('markdown')).toBe('markdown')
  })
})

describe('DocCreateTypePicker', () => {
  it('渲染四项，aria-checked 落在当前值上', () => {
    renderProviders(
      <DocCreateTypePicker value="markdown" onChange={() => {}} />,
    )
    expect(screen.getByTestId('doc-create-type-markdown')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('doc-create-type-scene')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('doc-create-type-bpmn')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('doc-create-type-mindmap')).toHaveAttribute('aria-checked', 'false')
  })

  it('点击与键盘（Enter）都能切换', async () => {
    const picked: string[] = []
    renderProviders(
      <DocCreateTypePicker value="markdown" onChange={v => picked.push(v)} />,
    )
    await userEvent.click(screen.getByTestId('doc-create-type-scene'))
    screen.getByTestId('doc-create-type-bpmn').focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(screen.getByTestId('doc-create-type-mindmap'))
    expect(picked).toEqual(['scene', 'bpmn', 'mindmap'])
  })

  it('disabled 时不触发 onChange', async () => {
    const picked: string[] = []
    renderProviders(
      <DocCreateTypePicker value="markdown" onChange={v => picked.push(v)} disabled />,
    )
    await userEvent.click(screen.getByTestId('doc-create-type-scene'))
    expect(picked).toEqual([])
  })
})

describe('DocumentsPage 新建弹窗体裁选择（需求 0241）', () => {
  async function openCreateModal() {
    renderPage()
    await userEvent.click(await screen.findByTestId('doc-create-menu'))
    await userEvent.click(await screen.findByTestId('doc-create-menu-doc'))
    return screen.findByTestId('doc-create-modal')
  }

  it('打开即默认 Markdown，并显示初始正文框', async () => {
    await openCreateModal()
    await waitFor(() => {
      expect(screen.getByTestId('doc-create-type-markdown')).toHaveAttribute('aria-checked', 'true')
    })
    expect(screen.getByPlaceholderText('初始 Markdown 内容（可选）')).toBeInTheDocument()
  })

  it('切到白板：正文框消失、体裁说明出现，提交 content_type=scene', async () => {
    const posted: Array<Record<string, unknown>> = []
    server.use(http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
      const body = await request.json() as Record<string, unknown>
      posted.push(body)
      return HttpResponse.json({ id: 999, title: body.title, content_type: 'scene', is_folder: false }, { status: 201 })
    }))

    await openCreateModal()
    await userEvent.click(screen.getByTestId('doc-create-type-scene'))
    expect(screen.queryByPlaceholderText('初始 Markdown 内容（可选）')).toBeNull()
    expect(screen.getByText('白板是独立体裁')).toBeInTheDocument()

    await userEvent.type(screen.getByTestId('doc-create-title'), '我的白板')
    await userEvent.click(screen.getByRole('button', { name: /确\s*定|OK/ }))
    await waitFor(() => expect(posted.length).toBe(1))
    expect(posted[0].content_type).toBe('scene')
    // 白板正文是空白场景 JSON，不是 Markdown 输入框的内容
    expect(String(posted[0].content)).toContain('excalidraw')
  })

  it('切到流程图：提交 content_type=bpmn 与 BPMN 空白正文', async () => {
    const posted: Array<Record<string, unknown>> = []
    server.use(http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
      const body = await request.json() as Record<string, unknown>
      posted.push(body)
      return HttpResponse.json({ id: 998, title: body.title, content_type: 'bpmn', is_folder: false }, { status: 201 })
    }))

    await openCreateModal()
    await userEvent.click(screen.getByTestId('doc-create-type-bpmn'))
    expect(screen.getByText('流程图是独立体裁')).toBeInTheDocument()

    await userEvent.type(screen.getByTestId('doc-create-title'), '我的流程')
    await userEvent.click(screen.getByRole('button', { name: /确\s*定|OK/ }))
    await waitFor(() => expect(posted.length).toBe(1))
    expect(posted[0].content_type).toBe('bpmn')
    expect(String(posted[0].content)).toContain('bpmn:definitions')
  })

  it('取消后再次打开，体裁复位为 Markdown（C2）', async () => {
    await openCreateModal()
    await userEvent.click(screen.getByTestId('doc-create-type-bpmn'))
    await userEvent.click(screen.getByRole('button', { name: /取\s*消|Cancel/ }))

    await userEvent.click(await screen.findByTestId('doc-create-menu'))
    await userEvent.click(await screen.findByTestId('doc-create-menu-doc'))
    await screen.findByTestId('doc-create-modal')
    expect(screen.getByTestId('doc-create-type-markdown')).toHaveAttribute('aria-checked', 'true')
  })

  it('思维导图：预填 mindmap 骨架，落库 content_type=markdown（需求 0241 延伸）', async () => {
    const posted: Array<Record<string, unknown>> = []
    server.use(http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
      const body = await request.json() as Record<string, unknown>
      posted.push(body)
      return HttpResponse.json({ id: 997, title: body.title, content_type: 'markdown', is_folder: false }, { status: 201 })
    }))

    await openCreateModal()
    await userEvent.type(screen.getByTestId('doc-create-title'), '季度规划')
    await userEvent.click(screen.getByTestId('doc-create-type-mindmap'))

    // 正文框仍在（思维导图就是 Markdown），且已预填骨架
    const textarea = screen.getByPlaceholderText(/思维导图骨架/)
    expect((textarea as HTMLTextAreaElement).value).toContain('mindmap')
    expect((textarea as HTMLTextAreaElement).value).toContain('季度规划')

    await userEvent.click(screen.getByRole('button', { name: /确\s*定|OK/ }))
    await waitFor(() => expect(posted.length).toBe(1))
    // 不是独立体裁：落库 markdown
    expect(posted[0].content_type).toBe('markdown')
    expect(String(posted[0].content)).toContain('```mermaid')
    expect(String(posted[0].content)).toContain('mindmap')
  })

  it('顶层菜单不再出现「新建白板 / 新建流程图」（C3）', async () => {
    renderPage()
    await userEvent.click(await screen.findByTestId('doc-create-menu'))
    await screen.findByTestId('doc-create-menu-doc')
    expect(screen.queryByText('新建白板')).toBeNull()
    expect(screen.queryByText('新建流程图（BPMN）')).toBeNull()
    // 「从模板新建」子菜单仍在（C7）
    expect(screen.getByText('从模板新建')).toBeInTheDocument()
  })
})
