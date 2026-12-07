/** 模板页容器测试（ADR 0177 C3 / D4；需求 0234 C3 反转 D4）.
 *
 * 覆盖：`?kind=export|content|bpmn|scene` 四分区切换、缺省与脏值回落导出模板、
 * 页内分区器（Segmented）的存在与只读徽标、以及 `resolveTemplateKind` 的纯函数口径。
 *
 * **与旧测试的关键差异**：`document-templates-page` 现在是**恒定存在的外层容器**
 * （它承载分区器），不再是「导出模板分区专属」的标记。分区断言改为看 Panel 自己的 testid。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Routes, Route, useLocation } from 'react-router-dom'
import { http, HttpResponse } from 'msw'

import DocumentTemplatesPage, { resolveTemplateKind } from './DocumentTemplatesPage'
import { renderProviders } from '@/test/render-providers'
import { mockUser, server } from '@/test/msw'

vi.mock('@/components/Document/MarkdownLiveEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea data-testid="template-markdown" value={value} onChange={e => onChange(e.target.value)} />
  ),
}))

/** 把当前 location.search 暴露成 testid，用于断言分区器是否写回 URL */
function SearchProbe() {
  const location = useLocation()
  return <div data-testid="search-probe">{location.search}</div>
}

function renderRoute(route: string) {
  return renderProviders(
    <Routes>
      <Route
        path="/w/:wid/documents/templates"
        element={
          <>
            <DocumentTemplatesPage />
            <SearchProbe />
          </>
        }
      />
    </Routes>,
    { route, initialAuth: { user: mockUser, token: 'fake-token' } },
  )
}

beforeEach(() => {
  server.use(
    http.get('/api/v1/workspaces', () =>
      HttpResponse.json([{ id: 1, name: '模板工作区', modules: ['documents'], current_user_role: 'owner' }]),
    ),
    http.get('/api/v1/workspaces/:wid/documents/templates', () =>
      HttpResponse.json({ items: [], total: 0, default_ref: 'builtin:research' }),
    ),
    http.get('/api/v1/workspaces/:wid/document-content-templates', () =>
      HttpResponse.json({ items: [], total: 0 }),
    ),
    http.get('/api/v1/workspaces/:wid/document-bpmn-templates/builtin', () =>
      HttpResponse.json({ categories: [] }),
    ),
  )
})

describe('resolveTemplateKind', () => {
  it('只认 content / scene / bpmn，缺省与脏值都按导出模板', () => {
    expect(resolveTemplateKind('content')).toBe('content')
    // ADR 0203 P3：白板模板是第三个分区；ADR 0215 P1：流程图模板是第四个分区
    expect(resolveTemplateKind('scene')).toBe('scene')
    expect(resolveTemplateKind('bpmn')).toBe('bpmn')
    expect(resolveTemplateKind('export')).toBe('export')
    expect(resolveTemplateKind(null)).toBe('export')
    expect(resolveTemplateKind('CONTENT')).toBe('export')
    expect(resolveTemplateKind('graph')).toBe('export')
  })
})

describe('页内分区器（需求 0234 C3）', () => {
  it('四个分区都在，且默认落在导出模板', async () => {
    renderRoute('/w/1/documents/templates')
    expect(await screen.findByTestId('template-kind-switch')).toBeInTheDocument()
    // 缺省 → 导出模板 Panel
    expect(await screen.findByTestId('template-list')).toBeInTheDocument()
  })

  it('只读分区（流程图 / 白板）挂「内置」徽标，可维护分区不挂', async () => {
    renderRoute('/w/1/documents/templates')
    await screen.findByTestId('template-kind-switch')
    // ADR 0215 D6 / ADR 0203 D8：这两类随应用发布、不可编辑，点进去之前就该知道
    expect(screen.getByTestId('template-kind-readonly-bpmn')).toHaveTextContent('内置')
    expect(screen.getByTestId('template-kind-readonly-scene')).toHaveTextContent('内置')
    expect(screen.queryByTestId('template-kind-readonly-content')).toBeNull()
    expect(screen.queryByTestId('template-kind-readonly-export')).toBeNull()
  })

  it('切到内容模板时写回 ?kind=content 并渲染对应 Panel', async () => {
    renderRoute('/w/1/documents/templates')
    await screen.findByTestId('template-kind-switch')

    fireEvent.click(screen.getByText('内容模板'))

    await waitFor(() => {
      expect(screen.getByTestId('search-probe')).toHaveTextContent('kind=content')
    })
    expect(await screen.findByTestId('document-content-templates-page')).toBeInTheDocument()
  })

  it('切回导出模板时移除 kind 参数（缺省即导出，URL 保持干净）', async () => {
    renderRoute('/w/1/documents/templates?kind=content')
    await screen.findByTestId('template-kind-switch')

    fireEvent.click(screen.getByText('导出模板'))

    await waitFor(() => {
      expect(screen.getByTestId('search-probe')).not.toHaveTextContent('kind=')
    })
    expect(await screen.findByTestId('template-list')).toBeInTheDocument()
  })
})

describe('四分区渲染（?kind= 仍是唯一来源，需求 0234 C6）', () => {
  it('?kind=scene 渲染白板模板，不渲染其它 Panel', async () => {
    renderRoute('/w/1/documents/templates?kind=scene')
    expect(await screen.findByTestId('scene-template-page')).toBeInTheDocument()
    expect(screen.queryByTestId('template-list')).not.toBeInTheDocument()
    expect(screen.queryByTestId('document-content-templates-page')).not.toBeInTheDocument()
    expect(screen.queryByTestId('bpmn-template-page')).not.toBeInTheDocument()
  })

  it('?kind=bpmn 渲染流程图模板，不渲染其它 Panel', async () => {
    renderRoute('/w/1/documents/templates?kind=bpmn')
    expect(await screen.findByTestId('bpmn-template-page')).toBeInTheDocument()
    expect(screen.queryByTestId('template-list')).not.toBeInTheDocument()
    expect(screen.queryByTestId('document-content-templates-page')).not.toBeInTheDocument()
    expect(screen.queryByTestId('scene-template-page')).not.toBeInTheDocument()
  })

  it('无 kind 参数时渲染导出模板', async () => {
    renderRoute('/w/1/documents/templates')
    expect(await screen.findByTestId('template-list')).toBeInTheDocument()
    expect(screen.queryByTestId('document-content-templates-page')).not.toBeInTheDocument()
  })

  it('?kind=content 时渲染内容模板', async () => {
    renderRoute('/w/1/documents/templates?kind=content')
    expect(await screen.findByTestId('document-content-templates-page')).toBeInTheDocument()
    expect(await screen.findByTestId('content-template-list')).toBeInTheDocument()
    expect(screen.queryByTestId('template-list')).not.toBeInTheDocument()
  })

  it('?kind= 脏值回落导出模板（不因非法值空白）', async () => {
    renderRoute('/w/1/documents/templates?kind=bogus')
    expect(await screen.findByTestId('template-list')).toBeInTheDocument()
  })
})
