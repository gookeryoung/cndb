/**
 * 文档管理页测试 —— 顶层系列卡片总览 + 系列详情视图：
 * 纯函数聚合（buildSeriesStats）+ 顶层卡片网格渲染与导航 + 系列级操作（重命名/移动/删除）。
 * （需求 0065：页面内左树已移除、排序/筛选控件移入侧栏，正文系列卡片与列表保留。）
 */

import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Routes, Route } from 'react-router-dom'
import { message } from 'antd'
import { http, HttpResponse } from 'msw'
import DocumentsPage, { buildFolderStatusCounts, buildSeriesStats } from './DocumentsPage'
import { setDocTitleFilter } from './docTreeSort'
import { buildFolderSummaries } from './seriesStats'
import { renderProviders } from '@/test/render-providers'
import { mockDocuments, mockUser, server } from '@/test/msw'
import type { DocumentItem } from '@/api/documents'
import type { ResponsiveState } from '@/hooks/useResponsive'

// 可控 useResponsive mock：默认桌面端，移动端用例在内部切换（验证工具栏收敛）
let responsiveState: ResponsiveState = {
  deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
  width: 1280, height: 800,
}
vi.mock('@/hooks/useResponsive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
  return { ...actual, useResponsive: () => responsiveState }
})

describe('buildSeriesStats 纯函数', () => {
  it('空列表返回空数组', () => {
    expect(buildSeriesStats([])).toEqual([])
  })

  it('顶层文件夹聚合递归统计：文档数/子文件夹数/状态分布/最近更新', () => {
    const [series] = buildSeriesStats(mockDocuments)
    expect(series.folder.id).toBe(1)
    expect(series.folder.title).toBe('产品文档')
    expect(series.docCount).toBe(1) // 需求说明
    expect(series.subFolderCount).toBe(1) // 会议纪要
    expect(series.tagCount).toBe(0)
    expect(series.statusCounts).toEqual({ draft: 1 })
    expect(series.latestUpdate).toBe('2026-01-02T00:00:00Z')
  })

  it('顶层散文档与深层子孙均计入对应统计', () => {
    const deep: DocumentItem[] = [
      { ...mockDocuments[0], id: 1 }, // 根文件夹 A
      { ...mockDocuments[1], id: 2, parent_id: 1, status: 'published', tag_ids: [7, 8] }, // A 下文档
      { ...mockDocuments[2], id: 3, parent_id: 2 }, // A 下文件夹（嵌套）
      { ...mockDocuments[1], id: 4, parent_id: 3, status: 'archived', tag_ids: [8, 9], updated_at: '2026-03-01T00:00:00Z' }, // 深层文档
      { ...mockDocuments[1], id: 5, parent_id: null }, // 根级散文档（不进系列）
    ]
    const series = buildSeriesStats(deep)
    expect(series).toHaveLength(1) // 仅根文件夹 A 成系列
    expect(series[0].docCount).toBe(2) // id=2 与深层 id=4
    expect(series[0].subFolderCount).toBe(1) // id=3
    expect(series[0].tagCount).toBe(3) // 7/8/9 去重
    expect(series[0].statusCounts).toEqual({ published: 1, archived: 1 })
    expect(series[0].latestUpdate).toBe('2026-03-01T00:00:00Z')
  })
})

describe('buildFolderStatusCounts 纯函数', () => {
  it('文件夹状态按递归子孙文档聚合（子文件夹的子孙也计入）', () => {
    const items: DocumentItem[] = [
      { ...mockDocuments[0], id: 1, parent_id: null, is_folder: true, status: 'draft' },
      { ...mockDocuments[0], id: 2, parent_id: 1, is_folder: true, status: 'draft' },
      { ...mockDocuments[1], id: 3, parent_id: 2, status: 'published' },
      { ...mockDocuments[1], id: 4, parent_id: 2, status: 'published' },
      { ...mockDocuments[1], id: 5, parent_id: 1, status: 'draft' },
    ]

    const counts = buildFolderStatusCounts(items)
    // 子文件夹 B：自身 draft，但内部两篇已发布 → 父级列表应显示已发布
    expect(counts.get(2)).toEqual({ published: 2 })
    // 父文件夹 A：汇总 B 的已发布 + 自己的草稿
    expect(counts.get(1)).toEqual({ published: 2, draft: 1 })
  })

  it('空文件夹不回落自身 status（不误报为草稿）', () => {
    const items: DocumentItem[] = [
      { ...mockDocuments[0], id: 1, parent_id: null, is_folder: true, status: 'draft' },
      { ...mockDocuments[0], id: 2, parent_id: 1, is_folder: true, status: 'published' },
    ]

    const counts = buildFolderStatusCounts(items)
    expect(counts.get(1)).toEqual({})
    expect(counts.get(2)).toEqual({})
  })
})

describe('buildFolderSummaries 纯函数', () => {
  it('递归汇总文档数 / 子文件夹数 / 标签去重数', () => {
    const items: DocumentItem[] = [
      { ...mockDocuments[0], id: 1, parent_id: null, is_folder: true },
      { ...mockDocuments[1], id: 2, parent_id: 1, is_folder: false, tag_ids: [7, 8] },
      { ...mockDocuments[0], id: 3, parent_id: 1, is_folder: true },
      { ...mockDocuments[1], id: 4, parent_id: 3, is_folder: false, tag_ids: [8, 9] },
      { ...mockDocuments[1], id: 5, parent_id: null, is_folder: false },
    ]

    const summaries = buildFolderSummaries(items)
    expect(summaries.get(1)).toEqual({ docCount: 2, subFolderCount: 1, tagCount: 3 })
    expect(summaries.get(3)).toEqual({ docCount: 1, subFolderCount: 0, tagCount: 2 })
    // 根级散文档不属于任何文件夹
    expect(summaries.has(5)).toBe(false)
  })
})

describe('DocumentsPage 顶层列表总览', () => {
  it('桌面默认列表：文件夹行在前，递归统计齐全，不渲染 Empty', async () => {
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    const table = await screen.findByTestId('doc-folder-table')
    expect(within(table).getByText('产品文档')).toBeInTheDocument()
    expect(within(table).getByText('1 篇文档')).toBeInTheDocument()
    expect(within(table).getByText('1 个子文件夹')).toBeInTheDocument()
    expect(within(table).getByText('草稿 1')).toBeInTheDocument()
    // 树中「需求说明」为子级文档，不进顶层列表（mock 无根级散文档）
    expect(screen.queryByText('需求说明')).toBeNull()
    // 文件夹与文档分块：顶层只有文件夹块（无根级散文档）
    expect(screen.getByTestId('doc-folder-block')).toBeInTheDocument()
    expect(screen.queryByTestId('doc-file-block')).toBeNull()
    // 需求 0162：列表为默认视图，网格默认不渲染；工具栏提供视图切换
    expect(screen.queryByTestId('doc-series-grid')).toBeNull()
    expect(screen.getByTestId('doc-view-toggle')).toBeInTheDocument()
  })

  it('切到网格视图后恢复系列卡片，列表表格退场', async () => {
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    const toggle = await screen.findByTestId('doc-view-toggle')
    fireEvent.click(within(toggle).getAllByRole('radio')[1])

    expect(await screen.findByTestId('doc-series-grid')).toBeInTheDocument()
    expect(screen.getByTestId('doc-series-card-1')).toBeVisible()
    expect(screen.queryByTestId('doc-folder-table')).toBeNull()
  })

  it('父文件夹列表中的子文件夹状态按子孙聚合，与进入该文件夹后口径一致', async () => {
    const tree: DocumentItem[] = [
      { ...mockDocuments[0], id: 1, title: '父文件夹', parent_id: null, is_folder: true, status: 'draft' },
      { ...mockDocuments[0], id: 2, title: '子文件夹', parent_id: 1, is_folder: true, status: 'draft' },
      { ...mockDocuments[1], id: 3, title: '已发布文档', parent_id: 2, status: 'published' },
      { ...mockDocuments[1], id: 4, title: '草稿文档', parent_id: 2, status: 'draft' },
    ]
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/tree', () => HttpResponse.json({ items: tree })),
      http.get('/api/v1/workspaces/:wid/documents', () =>
        HttpResponse.json({ items: tree.filter(d => d.parent_id === 1), total: 1 })),
    )

    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents?parent=1', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    const folderBlock = await screen.findByTestId('doc-subfolder-block')
    // 子文件夹行显示聚合后的状态分布，而不是把文件夹自身保存的 draft 当成唯一状态
    expect(within(folderBlock).getByTestId('doc-list-status-2-published')).toHaveTextContent('已发布 1')
    expect(within(folderBlock).getByTestId('doc-list-status-2-draft')).toHaveTextContent('草稿 1')
    // 含未发布内容时仍提示「仅自己可见」
    expect(within(folderBlock).getByTestId('doc-list-visibility-2')).toBeInTheDocument()
  })

  it('点击文件夹行进入文件夹：列表展示子项', async () => {
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    fireEvent.click(await screen.findByTestId('doc-row-1'))

    // 子级列表渲染（list 端点按 parent_id=1 过滤），文件夹 / 文档分块展示
    expect(await screen.findByText('需求说明')).toBeInTheDocument()
    expect(screen.getByText('会议纪要')).toBeInTheDocument()
    const folderBlock = screen.getByTestId('doc-subfolder-block')
    const fileBlock = screen.getByTestId('doc-file-block')
    expect(within(folderBlock).getByText('会议纪要')).toBeInTheDocument()
    expect(within(folderBlock).queryByText('需求说明')).toBeNull()
    expect(within(fileBlock).getByText('需求说明')).toBeInTheDocument()
    expect(within(fileBlock).queryByText('会议纪要')).toBeNull()
    expect(within(folderBlock).getByText('文件夹')).toBeInTheDocument()
    expect(within(folderBlock).getByText('1 项')).toBeInTheDocument()
    expect(within(fileBlock).getByText('文档')).toBeInTheDocument()
    // 系列卡片网格退场
    expect(screen.queryByTestId('doc-series-card-1')).toBeNull()
    // 桌面列表：文件夹与文档各自成表（需求 0162）
    expect(screen.getByTestId('doc-subfolder-table')).toBeInTheDocument()
  })
})

describe('DocumentsPage 系列详情视图', () => {
  function renderPage() {
    return renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
    )
  }

  /** 进入「产品文档」文件夹（桌面默认列表：点击文件夹行） */
  async function enterSeries() {
    fireEvent.click(await screen.findByTestId('doc-row-1'))
    await screen.findByTestId('doc-series-detail')
  }

  it('系列详情头部：名称 + 递归统计 + 系列级操作', async () => {
    renderPage()
    await enterSeries()

    const detail = screen.getByTestId('doc-series-detail')
    expect(detail).toHaveTextContent('产品文档')
    expect(detail).toHaveTextContent('1 篇文档')
    expect(detail).toHaveTextContent('1 个子文件夹')
    expect(detail).toHaveTextContent('草稿 1')
    expect(screen.getByTestId('doc-series-rename')).toBeVisible()
    expect(screen.getByTestId('doc-series-move')).toBeVisible()
    expect(screen.getByTestId('doc-series-delete')).toBeVisible()
  })

  it('系列重命名：就地输入框回填原名，回车提交 PATCH title（需求 0197）', async () => {
    const bodies: unknown[] = []
    server.use(
      http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json(mockDocuments[0])
      }),
    )
    renderPage()
    await enterSeries()

    fireEvent.click(screen.getByTestId('doc-series-rename'))
    const input = await screen.findByTestId('doc-series-rename-input')
    expect(input).toHaveValue('产品文档')
    fireEvent.change(input, { target: { value: '产品设计' } })
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })

    await waitFor(() => {
      expect(bodies).toEqual([{ title: '产品设计' }])
    })
  })

  it('系列移动：默认目标为当前父级，改选根目录提交 PATCH parent_id=0', async () => {
    const patches: Array<{ id: string; body: unknown }> = []
    server.use(
      http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ params, request }) => {
        patches.push({ id: String(params.docId), body: await request.json() })
        return HttpResponse.json(mockDocuments[0])
      }),
    )
    renderPage()
    await enterSeries()

    fireEvent.click(screen.getByTestId('doc-series-move'))
    // 弹窗打开，TreeSelect 默认值 = 当前 parent（根级文件夹 → 0），直接确认即移回根
    await screen.findByText('移动系列「产品文档」到…')
    fireEvent.click(screen.getByRole('button', { name: /^移\s*动$/ }))

    await waitFor(() => {
      expect(patches).toEqual([{ id: '1', body: { parent_id: 0 } }])
    })
  })

  it('删除当前系列：确认后调用 DELETE 并回退总览', async () => {
    const deleted: string[] = []
    server.use(
      http.delete('/api/v1/workspaces/:wid/documents/:docId', ({ params }) => {
        deleted.push(String(params.docId))
        return HttpResponse.json({ id: 1, deleted: true })
      }),
    )
    renderPage()
    await enterSeries()

    fireEvent.click(screen.getByTestId('doc-series-delete'))
    // Popconfirm 确认（Button 两字文本渲染为「删 除」）
    fireEvent.click(await screen.findByRole('button', { name: /^删\s*除$/ }))

    await waitFor(() => {
      expect(deleted).toEqual(['1'])
    })
    // 当前层级已删，回退总览：列表刷新后重新出现
    await waitFor(() => {
      expect(screen.getByTestId('doc-folder-table')).toBeInTheDocument()
    })
  })
})

describe('DocumentsPage 回收站', () => {
  function renderPage() {
    return renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
    )
  }

  it('打开回收站抽屉：列出租户内软删除文档并可恢复', async () => {
    const restored: string[] = []
    server.use(
      http.post('/api/v1/workspaces/:wid/documents/:docId/restore', ({ params }) => {
        restored.push(String(params.docId))
        return HttpResponse.json({ ...mockDocuments[1], restored_count: 1, reparented_to_root: false })
      }),
    )
    renderPage()
    await screen.findByTestId('doc-trash-open')

    fireEvent.click(screen.getByTestId('doc-trash-open'))
    const item = await screen.findByTestId('doc-trash-item-2')
    expect(item).toHaveTextContent('需求说明')
    expect(item).toHaveTextContent('删除于')

    fireEvent.click(screen.getByTestId('doc-trash-restore-2'))
    await waitFor(() => {
      expect(restored).toEqual(['2'])
    })
  })

  it('彻底删除：Popconfirm 确认后调用 purge', async () => {
    const purged: string[] = []
    server.use(
      http.delete('/api/v1/workspaces/:wid/documents/:docId/purge', ({ params }) => {
        purged.push(String(params.docId))
        return HttpResponse.json({ id: 2, purged: true, purged_count: 1, files_removed: 0, detached: 0 })
      }),
    )
    renderPage()
    await screen.findByTestId('doc-trash-open')

    fireEvent.click(screen.getByTestId('doc-trash-open'))
    fireEvent.click(await screen.findByTestId('doc-trash-purge-2'))
    const pop = await screen.findByRole('tooltip')
    fireEvent.click(within(pop).getByRole('button', { name: '彻底删除' }))

    await waitFor(() => {
      expect(purged).toEqual(['2'])
    })
  })

  it('回收站为空时展示空态', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/trash', () =>
        HttpResponse.json({ items: [], total: 0 })),
    )
    renderPage()
    await screen.findByTestId('doc-trash-open')

    fireEvent.click(screen.getByTestId('doc-trash-open'))
    expect(await screen.findByText('回收站为空')).toBeInTheDocument()
  })

describe('DocumentsPage 排序与 URL 状态', () => {
    function renderPage(route = '/w/10/documents') {
        return renderProviders(
            <Routes>
                <Route path="/w/:wid/documents" element={<DocumentsPage />} />
            </Routes>,
            { route, initialAuth: { user: mockUser, token: 'fake-token' } },
        )
    }

    it('内容区顶部排序按钮与侧栏共享偏好：切「名称 A → Z」不写 URL（需求 0065 三次修订）', async () => {
        renderPage('/w/10/documents?parent=1')
        await screen.findByTestId('doc-series-detail')

        const sortBtn = screen.getByTestId('doc-content-sort')
        expect(sortBtn).toBeVisible()
        // 选中态来自共享偏好（docTreeSort 默认 manual）
        fireEvent.click(sortBtn)
        expect(await screen.findByText('名称 A → Z')).toBeInTheDocument()
        // 排序是本地偏好，不改 URL
        await waitFor(() => expect(window.location.search).not.toContain('order='))
    })

    it('?parent= 深链：直接进入该文件夹（顶栏出现「上一级」）', async () => {
        renderPage('/w/10/documents?parent=1')

        expect(await screen.findByRole('button', { name: /上一级/ })).toBeInTheDocument()
        // 文件夹标题出现在面包屑中（产品文档；页面标题与卡片也会出现该文本，故用 findAllByText）
        expect((await screen.findAllByText('产品文档')).length).toBeGreaterThan(0)
    })
})

describe('DocumentsPage 导航路径（需求 0202）', () => {
    function renderPage(route = '/w/10/documents') {
        return renderProviders(
            <Routes>
                <Route path="/w/:wid/documents" element={<DocumentsPage />} />
                <Route path="/w/:wid/documents/:docId" element={<div data-testid="editor-stub" />} />
            </Routes>,
            { route, initialAuth: { user: mockUser, token: 'fake-token' } },
        )
    }

    it('C1：每级都可点（根 + 全部中间层），当前层是纯文本 + aria-current', async () => {
        // 深链到「会议纪要」（id 3，父级 1）→ 路径 = 文档 / 产品文档 / 会议纪要
        renderPage('/w/10/documents?parent=3')
        await screen.findByTestId('doc-series-detail')

        const crumb = screen.getByTestId('doc-path-crumb')
        const root = within(crumb).getByTestId('doc-path-crumb-item-root')
        expect(root.tagName).toBe('A')
        expect(root).toHaveAttribute('href', '/w/10/documents')

        // 中间层「产品文档」必须可点（改造前这里是纯文本，无法跨级跳）
        const mid = within(crumb).getByTestId('doc-path-crumb-item-1')
        expect(mid.tagName).toBe('A')
        expect(mid).toHaveAttribute('href', '/w/10/documents?parent=1')

        // 当前层纯文本 + aria-current
        const current = within(crumb).getByTestId('doc-path-crumb-current')
        expect(current.tagName).toBe('SPAN')
        expect(current).toHaveAttribute('aria-current', 'page')
    })

    it('C1：点中间层跨级跳转（不经过「上一级」逐级退）', async () => {
        renderPage('/w/10/documents?parent=3')
        await screen.findByTestId('doc-series-detail')

        fireEvent.click(screen.getByTestId('doc-path-crumb-item-root'))
        await waitFor(() => expect(window.location.search).not.toContain('parent='))
    })

    it('C4：下钻时当前文件夹标题是页面 H1（不再只有一条浅色面包屑）', async () => {
        renderPage('/w/10/documents?parent=1')
        await screen.findByTestId('doc-series-detail')

        const title = screen.getByTestId('doc-path-title')
        expect(title.tagName).toBe('H1')
        expect(title).toHaveTextContent('产品文档')
    })

    it('C4：根层不渲染文件夹标题', async () => {
        renderPage('/w/10/documents')
        await screen.findByTestId('doc-toolbar-desktop')
        expect(screen.queryByTestId('doc-path-title')).toBeNull()
    })

    it('C5：深层路径折叠中间层，保留首尾', async () => {
        renderPage('/w/10/documents?parent=3')
        await screen.findByTestId('doc-series-detail')
        const crumb = screen.getByTestId('doc-path-crumb')
        // 3 段（文档 / 产品文档 / 会议纪要）：桌面不折叠，没有 … 按钮
        expect(within(crumb).queryByTestId('doc-path-crumb-ellipsis')).toBeNull()
        expect(within(crumb).getByTestId('doc-path-crumb-item-1')).toBeInTheDocument()
    })
})

describe('DocumentsPage 批量操作', () => {
    function renderPage(route = '/w/10/documents?parent=1') {
        return renderProviders(
            <Routes>
                <Route path="/w/:wid/documents" element={<DocumentsPage />} />
            </Routes>,
            { route, initialAuth: { user: mockUser, token: 'fake-token' } },
        )
    }

    it('勾选后出现批量栏；全选与取消选择可用', async () => {
        renderPage()
        // 文件夹内有两个子项（说明文档 + 需求文件夹）
        await screen.findByTestId('doc-select-2')

        expect(screen.queryByTestId('doc-batch-bar')).toBeNull()

        fireEvent.click(screen.getByTestId('doc-select-2'))
        expect(await screen.findByTestId('doc-batch-bar')).toHaveTextContent('已选 1 项')

        const total = screen.getAllByTestId(/^doc-select-/).length
        fireEvent.click(screen.getByTestId('doc-batch-select-all'))
        await waitFor(() => expect(screen.getByTestId('doc-batch-bar')).toHaveTextContent(`已选 ${total} 项`))

        fireEvent.click(screen.getByTestId('doc-batch-clear'))
        await waitFor(() => expect(screen.queryByTestId('doc-batch-bar')).toBeNull())
    })

    it('批量删除：确认后提交 action=delete 与所选 ids，并提示结果', async () => {
        const successSpy = vi.spyOn(message, 'success')
        const bodies: unknown[] = []
        server.use(
            http.post('/api/v1/workspaces/10/documents/batch', async ({ request }) => {
                bodies.push(await request.json())
                return HttpResponse.json({ action: 'delete', updated: 1, skipped: [] })
            }),
        )
        renderPage()
        await screen.findByTestId('doc-select-2')

        fireEvent.click(screen.getByTestId('doc-select-2'))
        fireEvent.click(await screen.findByTestId('doc-batch-delete'))
        // Popconfirm 确认
        // Popconfirm 确认（antd 两字按钮文本渲染为「删 除」）
        fireEvent.click(await screen.findByRole('button', { name: /^删\s*除$/ }))

        await waitFor(() => expect(bodies).toHaveLength(1))
        expect(bodies[0]).toMatchObject({ action: 'delete', ids: [2] })
        expect(successSpy).toHaveBeenCalledWith('已删除 1 项')
        await waitFor(() => expect(screen.queryByTestId('doc-batch-bar')).toBeNull())
        successSpy.mockRestore()
    })

    it('批量跨工作区移动：入口打开弹窗并带上所选 ids（ADR 0155）', async () => {
        server.use(
            http.get('/api/v1/workspaces/10/documents/move-targets', () =>
                HttpResponse.json({
                    items: [
                        {
                            id: 22,
                            name: '研发中心',
                            role: 'owner',
                            quota_bytes: 104857600,
                            used_bytes: 10485760,
                            remaining_bytes: 94371840,
                        },
                    ],
                }),
            ),
            http.get('/api/v1/workspaces/22/documents/tree', () => HttpResponse.json([])),
        )
        renderPage()
        await screen.findByTestId('doc-select-2')
        fireEvent.click(screen.getByTestId('doc-select-2'))
        fireEvent.click(await screen.findByTestId('doc-batch-move-workspace'))

        expect(await screen.findByTestId('move-document-modal')).toBeInTheDocument()
        // 目标工作区候选来自后端（不猜权限）
        expect(await screen.findByTestId('move-document-target')).toBeInTheDocument()
        expect(screen.getByTestId('move-document-body')).toHaveTextContent('共 1 项')
    })

    it('批量移动：提交 action=move 与目标 parent_id；被跳过项提示原因', async () => {
        const warnSpy = vi.spyOn(message, 'warning')
        const bodies: unknown[] = []
        server.use(
            http.post('/api/v1/workspaces/10/documents/batch', async ({ request }) => {
                bodies.push(await request.json())
                return HttpResponse.json({
                    action: 'move',
                    updated: 1,
                    skipped: [{ id: 3, reason: '不能将文档移动到自身子孙节点下' }],
                })
            }),
        )
        renderPage()
        await screen.findByTestId('doc-select-2')

        fireEvent.click(screen.getByTestId('doc-select-2'))
        fireEvent.click(await screen.findByTestId('doc-batch-move'))
        // Modal 确认（antd 两字按钮文本渲染为「移 动」）
        fireEvent.click(await screen.findByRole('button', { name: /^移\s*动$/ }))

        await waitFor(() => expect(bodies).toHaveLength(1))
        // 默认目标是当前层级（?parent=1）
        expect(bodies[0]).toMatchObject({ action: 'move', ids: [2], parent_id: 1 })
        // 跳过项以 warning 提示（用 spy 断言文案，避免依赖 antd 静态 message 的挂载时序）
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('跳过 1 项'))
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('子孙'))
        await waitFor(() => expect(screen.queryByTestId('doc-batch-bar')).toBeNull())
        warnSpy.mockRestore()
    })

describe('DocumentsPage 最近打开与置顶标识', () => {
    function renderPage(route = '/w/10/documents') {
        return renderProviders(
            <Routes>
                <Route path="/w/:wid/documents" element={<DocumentsPage />} />
            </Routes>,
            { route, initialAuth: { user: mockUser, token: 'fake-token' } },
        )
    }

    it('无历史时不渲染最近打开条', async () => {
        renderPage()
        await screen.findByTestId('doc-folder-table')
        expect(screen.queryByTestId('doc-recent')).toBeNull()
    })

    it('有历史时展示最近打开并可点击进入；清除后隐藏', async () => {
        window.localStorage.setItem(
            'cndb_recent_docs_v1:10',
            JSON.stringify([{ id: 2, title: '说明文档', at: 2000 }, { id: 999, title: '已删除文档', at: 1000 }]),
        )
        renderPage()

        const strip = await screen.findByTestId('doc-recent')
        expect(strip).toHaveTextContent('最近打开')
        // 已删除（不在树中）的条目被过滤，避免死链
        expect(screen.getByTestId('doc-recent-2')).toBeInTheDocument()
        expect(screen.queryByTestId('doc-recent-999')).toBeNull()

        fireEvent.click(screen.getByTestId('doc-recent-clear'))
        await waitFor(() => expect(screen.queryByTestId('doc-recent')).toBeNull())
        expect(window.localStorage.getItem('cndb_recent_docs_v1:10')).toBeNull()
    })

    it('置顶文档展示「置顶」标识', async () => {
        server.use(
            http.get('/api/v1/workspaces/10/documents/tree', () => HttpResponse.json({
                items: mockDocuments.map(d => ({ ...d, pinned: d.id === 1 })),
            })),
        )
        renderPage()

        await screen.findByTestId('doc-folder-table')
        expect(screen.getByTestId('doc-pinned-tag-1')).toHaveAttribute('aria-label', '置顶')
    })
})
})

describe('DocumentsPage 标签筛选', () => {
    function renderPage(route = '/w/10/documents') {
        return renderProviders(
            <Routes>
                <Route path="/w/:wid/documents" element={<DocumentsPage />} />
            </Routes>,
            { route, initialAuth: { user: mockUser, token: 'fake-token' } },
        )
    }

    it('?tag= 深链：list 请求携带 tag_id，下拉回显所选标签', async () => {
        const tagIds: (string | null)[] = []
        server.use(
            http.get('/api/v1/workspaces/10/documents/tags', () =>
                HttpResponse.json({ items: [{ id: 7, name: '季度', doc_count: 2, color: null }] })),
            http.get('/api/v1/workspaces/10/documents', ({ request }) => {
                tagIds.push(new URL(request.url).searchParams.get('tag_id'))
                return HttpResponse.json({ items: [], total: 0 })
            }),
        )
        renderPage('/w/10/documents?parent=1&tag=7')

        await waitFor(() => expect(tagIds).toContain('7'))
    })

    it('根层按 ?tag= 过滤派生的散文档列表', async () => {
        const looseDocs = [
            { ...mockDocuments[1], id: 101, parent_id: null, is_folder: false, title: '带标签文档', tag_ids: [7] },
            { ...mockDocuments[1], id: 102, parent_id: null, is_folder: false, title: '无标签文档', tag_ids: [] },
        ]
        server.use(
            http.get('/api/v1/workspaces/10/documents/tags', () =>
                HttpResponse.json({ items: [{ id: 7, name: '季度', doc_count: 1, color: null }] })),
            http.get('/api/v1/workspaces/10/documents/tree', () => HttpResponse.json({ items: looseDocs })),
        )
        renderPage('/w/10/documents?tag=7')

        expect(await screen.findByText('带标签文档')).toBeInTheDocument()
        await waitFor(() => expect(screen.queryByText('无标签文档')).toBeNull())
        // 文件夹本身没有标签 → 按标签筛选时根层只展示命中的散文档（网格已移除，见 0065）
        expect(screen.queryByTestId('doc-series-grid')).toBeNull()
    })
})

describe('列表可见性提示', () => {
    it('未发布草稿标注「仅自己可见」，已发布不标注', async () => {
        const items = mockDocuments.map(d => {
            if (d.id === 2) {
                return { ...d, status: 'draft' as const, visibility: 'private' as const }
            }
            if (d.id === 3) {
                return { ...d, status: 'published' as const, visibility: 'workspace' as const }
            }
            return { ...d, status: 'published' as const, visibility: 'workspace' as const }
        })
        server.use(
            http.get('/api/v1/workspaces/10/documents/tree', () => HttpResponse.json({ items })),
            http.get('/api/v1/workspaces/10/documents', () => HttpResponse.json({ items, total: items.length })),
        )

        renderProviders(
            <Routes>
                <Route path="/w/:wid/documents" element={<DocumentsPage />} />
            </Routes>,
            { route: '/w/10/documents?parent=1', initialAuth: { user: mockUser, token: 'fake-token' } },
        )

        await screen.findByTestId('doc-series-detail')

        const privateTag = await screen.findByTestId('doc-list-visibility-2')
        expect(privateTag).toHaveAttribute('aria-label', '仅自己可见')
        // 悬浮说明"同事看不到"，避免误以为文档丢失
        fireEvent.mouseEnter(privateTag)
        expect(await screen.findByText(/仅你与工作区所有者可见/)).toBeInTheDocument()

        // 已发布子项不显示提示（成员均可见）；父文件夹含草稿时另有聚合提示
        expect(screen.queryByTestId('doc-list-visibility-3')).toBeNull()
    })
})

describe('DocumentsPage 移动端顶部工具栏', () => {
  beforeEach(() => {
    responsiveState = {
      deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
      width: 390, height: 844,
    }
  })

  afterEach(() => {
    // 标题过滤是模块级缓存（useDocTitleFilter），storage.clear() 不会复位
    act(() => setDocTitleFilter(''))
    responsiveState = {
      deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
      width: 1280, height: 800,
    }
  })

  it('默认单行：搜索收为图标，排序 / 筛选 / 新建 / 更多同行，筛选进底部抽屉', async () => {
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    const toolbar = await screen.findByTestId('doc-toolbar-mobile')
    expect(toolbar).toBeVisible()
    // 桌面常显的次级按钮不再直接渲染
    expect(screen.queryByTestId('doc-trash-open')).toBeNull()
    expect(screen.queryByTestId('doc-file-import')).toBeNull()
    expect(screen.queryByTestId('doc-order-select')).toBeNull()
    expect(screen.queryByTestId('doc-toolbar-filters')).toBeNull()
    // 0167 C1：工具栏只有一个 flex 行，不再有第二 / 第三行
    expect(toolbar.style.flexDirection).toBe('')
    expect(within(toolbar).getByTestId('doc-content-sort')).toBeVisible()
    expect(within(toolbar).getByTestId('doc-toolbar-search')).toBeVisible()
    expect(within(toolbar).queryByPlaceholderText('过滤标题')).toBeNull()
    const filterButton = within(toolbar).getByTestId('doc-toolbar-filter')
    expect(filterButton).toHaveAttribute('aria-expanded', 'false')
    expect(within(toolbar).getByTestId('doc-toolbar-create')).toBeVisible()

    // 0167 C2：搜索图标点击后原地展开，关闭后恢复图标
    fireEvent.click(within(toolbar).getByTestId('doc-toolbar-search'))
    expect(within(toolbar).getByPlaceholderText('过滤标题')).toBeVisible()
    fireEvent.click(within(toolbar).getByTestId('doc-toolbar-search-close'))
    expect(within(toolbar).queryByPlaceholderText('过滤标题')).toBeNull()

    // 0167 C4：筛选走底部抽屉，关闭后控件随之卸载
    fireEvent.click(filterButton)
    const drawer = await screen.findByTestId('doc-toolbar-filters')
    expect(drawer).toBeVisible()
    expect(within(drawer).getByTestId('doc-tag-filter')).toBeVisible()
    expect(within(drawer).getByTestId('doc-status-filter')).toBeVisible()
    expect(filterButton).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(within(drawer).getByRole('button', { name: /完\s*成/ }))
    await waitFor(() => expect(screen.queryByTestId('doc-toolbar-filters')).toBeNull())

    // 「更多」菜单承载回收站、导入与视图切换入口
    fireEvent.click(within(toolbar).getByTestId('doc-toolbar-more'))
    expect(await screen.findByText('回收站')).toBeInTheDocument()
    expect(screen.getByText('导入')).toBeInTheDocument()
    expect(screen.getByText('新建文件夹')).toBeInTheDocument()
    expect(screen.getByTestId('doc-view-toggle')).toBeInTheDocument()
  })

  it('?tag= 深链：筛选入口显示已应用数量，展开后回显标签', async () => {
    server.use(
      http.get('/api/v1/workspaces/10/documents/tags', () =>
        HttpResponse.json({ items: [{ id: 7, name: '需求', doc_count: 1, color: null }] })),
    )
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents?parent=1&tag=7', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    const toolbar = await screen.findByTestId('doc-toolbar-mobile')
    const filterButton = within(toolbar).getByTestId('doc-toolbar-filter')
    expect(filterButton).toHaveAttribute('aria-label', '筛选（已应用 1 项）')
    fireEvent.click(filterButton)
    const drawer = await screen.findByTestId('doc-toolbar-filters')
    expect(drawer).toBeVisible()
    // 标签下拉在底部抽屉里回显 URL 里的标签名
    expect(within(drawer).getByTestId('doc-tag-filter').textContent).toContain('需求')
  })

  it('?status= 深链：list 请求携带 status 参数（状态筛选写 URL，控件在侧栏）', async () => {
    const statuses: (string | null)[] = []
    server.use(
      http.get('/api/v1/workspaces/10/documents', ({ request }) => {
        statuses.push(new URL(request.url).searchParams.get('status'))
        return HttpResponse.json({ items: [], total: 0 })
      }),
    )
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents?parent=1&status=draft', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    await screen.findByTestId('doc-series-detail')
    await waitFor(() => expect(statuses[statuses.length - 1]).toBe('draft'))
  })

  it('移动端列表行：长文件名单行省略，状态/锁图标在行内且无描述行', async () => {
    const longTitle = '这是一个非常长的文档标题用于验证手机端列表单行省略显示不再折行错位'
    server.use(
      http.get('/api/v1/workspaces/10/documents', () =>
        HttpResponse.json({
          items: [{ ...mockDocuments[1], id: 2, title: longTitle, visibility: 'private' }],
          total: 1,
        }),
      ),
    )
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents?parent=1', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    await screen.findByTestId('doc-series-detail')
    const list = screen.getByTestId('doc-list')
    const strongNode = within(list).getByText(longTitle)
    // Text strong 渲染为 <span class="cn-doc-title-ellipsis"><strong>文本</strong></span>，
    // 文本节点命中内层 strong，断言挂到外层省略 span 上
    const title = strongNode.closest('.cn-doc-title-ellipsis')
    expect(title).not.toBeNull()
    expect(title).toHaveAttribute('title', longTitle)
    // 需求 0166 C1/C2/C4：描述行不再渲染；状态与可见性收敛为行内图标，语义在 aria-label
    expect(list.querySelector('.cn-list-meta-description')).toBeNull()
    expect(within(list).getByTestId('doc-list-status-2-draft')).toHaveAttribute('aria-label', '状态：草稿')
    expect(within(list).getByTestId('doc-list-visibility-2')).toHaveAttribute('aria-label', '仅自己可见')
    const time = within(list).getByText('2026-01-02')
    expect(time.getAttribute('title')).toContain('2026')
    // 行尾四枚操作收进单枚「更多」，展开后四项能力全部保留
    fireEvent.click(within(list).getByTestId('doc-row-more-2'))
    expect(await screen.findByTestId('doc-row-rename-2')).toBeInTheDocument()
    expect(screen.getByTestId('doc-row-move-2')).toBeInTheDocument()
    expect(screen.getByTestId('doc-row-pin-2')).toBeInTheDocument()
    expect(screen.getByTestId('doc-row-delete-2')).toBeInTheDocument()
  })

  it('移动端「⋯ → 详情」：大小 / 版本 / 完整时间不占列表行', async () => {
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents?parent=1', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    await screen.findByTestId('doc-series-detail')
    fireEvent.click(await screen.findByTestId('doc-row-more-2'))
    fireEvent.click(await screen.findByTestId('doc-row-detail-2'))
    const detail = await screen.findByTestId('doc-row-detail-modal')
    expect(detail.textContent).toContain('128 B')
    expect(detail.textContent).toContain('版本：v1')
    expect(detail.textContent).toContain('2026/1/2')
  })

  it('移动端多选模式：勾选框按需出现，整行点击只切换选中', async () => {
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    // 0167 C5：移动端默认列表视图，先切到网格再验证卡片多选
    fireEvent.click(screen.getByTestId('doc-toolbar-more'))
    fireEvent.click(await screen.findByTestId('doc-view-toggle'))
    await screen.findByTestId('doc-series-grid')
    expect(screen.queryByTestId('doc-select-1')).toBeNull()

    fireEvent.click(screen.getByTestId('doc-toolbar-more'))
    fireEvent.click(await screen.findByTestId('doc-toolbar-select-mode'))
    // antd 勾选框的真实 input 视觉隐藏，包裹层可见即可
    expect(await screen.findByTestId('doc-select-1')).toBeInTheDocument()
    // 多选态点整卡只选中，不下钻文件夹
    fireEvent.click(screen.getByTestId('doc-series-card-1'))
    expect(await screen.findByTestId('doc-batch-bar')).toBeVisible()
    expect(screen.queryByTestId('doc-series-detail')).toBeNull()

    fireEvent.click(screen.getByTestId('doc-toolbar-more'))
    fireEvent.click(await screen.findByText('退出多选'))
    await waitFor(() => expect(screen.queryByTestId('doc-select-1')).toBeNull())
    expect(screen.queryByTestId('doc-batch-bar')).toBeNull()
  })

  it('移动端行尾「更多」：删除走二次确认后调用 DELETE', async () => {
    const deleted: string[] = []
    server.use(
      http.delete('/api/v1/workspaces/:wid/documents/:docId', ({ params }) => {
        deleted.push(String(params.docId))
        return HttpResponse.json({ id: 2, deleted: true })
      }),
    )
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents?parent=1', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    await screen.findByTestId('doc-series-detail')
    fireEvent.click(await screen.findByTestId('doc-row-more-2'))
    fireEvent.click(await screen.findByTestId('doc-row-delete-2'))
    // Modal.confirm 的确认按钮文案与菜单项不同：这里是按钮角色
    fireEvent.click(await screen.findByRole('button', { name: /^删\s*除$/ }))
    await waitFor(() => expect(deleted).toEqual(['2']))
  })

  it('移动端文件夹卡片：最小宽度收窄到 150px（390px 屏两列）', async () => {
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    // 0167 C5：默认列表视图；切到网格后卡片仍保持 150px 最小宽度
    expect(await screen.findByTestId('doc-folder-block')).toBeVisible()
    expect(screen.queryByTestId('doc-series-grid')).toBeNull()
    fireEvent.click(await screen.findByTestId('doc-toolbar-more'))
    fireEvent.click(await screen.findByTestId('doc-view-toggle'))
    const grid = await screen.findByTestId('doc-series-grid')
    expect(grid.getAttribute('style')).toContain('minmax(150px, 1fr)')
  })

  it('移动端列表 / 网格切换：复用同一份 docView 偏好，切回列表后行表出现', async () => {
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    await screen.findByTestId('doc-folder-block')
    expect(screen.queryByTestId('doc-series-grid')).toBeNull()
    fireEvent.click(screen.getByTestId('doc-toolbar-more'))
    fireEvent.click(await screen.findByTestId('doc-view-toggle'))
    await screen.findByTestId('doc-series-grid')
    // 两种视图共用 doc-folder-block 外壳，用内部表格 / 网格区分
    expect(screen.queryByTestId('doc-folder-table')).toBeNull()
    fireEvent.click(screen.getByTestId('doc-toolbar-more'))
    fireEvent.click(await screen.findByTestId('doc-view-toggle'))
    expect(await screen.findByTestId('doc-folder-block')).toBeVisible()
  })

  it('移动端长按行：弹出与 ⋯ 同源的快捷菜单，点击后关闭', async () => {
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents?parent=1', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    await screen.findByTestId('doc-series-detail')
    const row = within(screen.getByTestId('doc-list')).getByText(mockDocuments[1].title).closest('.cn-list-item')
    expect(row).not.toBeNull()
    // 0167 C6：touchstart + 500ms 后弹底部菜单，touchend 不取消
    fireEvent.touchStart(row!, { touches: [{ clientX: 10, clientY: 10 }] })
    await waitFor(() => expect(screen.getByTestId('doc-quick-actions')).toBeVisible(), { timeout: 1500 })
    expect(screen.getByTestId('doc-row-rename-2')).toBeInTheDocument()
    expect(screen.getByTestId('doc-row-delete-2')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('doc-row-rename-2'))
    await waitFor(() => expect(screen.queryByTestId('doc-quick-actions')).toBeNull())
  })

  it('移动端按时间分组：置顶 / 今天 / 更早分组头可见，桌面不分组', async () => {
    const now = new Date()
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0).toISOString()
    const old = new Date(now.getFullYear(), now.getMonth() - 3, 1, 12, 0, 0).toISOString()
    server.use(
      http.get('/api/v1/workspaces/10/documents', () =>
        HttpResponse.json({
          items: [
            { ...mockDocuments[1], id: 21, title: '置顶文档', pinned: true, updated_at: old },
            { ...mockDocuments[1], id: 22, title: '今日文档', pinned: false, updated_at: today },
            { ...mockDocuments[1], id: 23, title: '旧文档', pinned: false, updated_at: old },
          ],
          total: 3,
        }),
      ),
    )
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents?parent=1', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    await screen.findByTestId('doc-series-detail')
    expect(screen.getByTestId('doc-time-group-pinned')).toBeVisible()
    expect(screen.getByTestId('doc-time-group-today')).toBeVisible()
    expect(screen.getByTestId('doc-time-group-earlier')).toBeVisible()
    expect(screen.queryByTestId('doc-time-group-week')).toBeNull()
  })

  it('移动端搜索命中标题片段高亮，完整标题仍在 title', async () => {
    server.use(
      http.get('/api/v1/workspaces/10/documents', () =>
        HttpResponse.json({
          items: [{ ...mockDocuments[1], id: 2, title: '需求说明文档' }],
          total: 1,
        }),
      ),
    )
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents?parent=1', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    await screen.findByTestId('doc-series-detail')
    const toolbar = screen.getByTestId('doc-toolbar-mobile')
    fireEvent.click(within(toolbar).getByTestId('doc-toolbar-search'))
    fireEvent.change(within(toolbar).getByPlaceholderText('过滤标题'), { target: { value: '需求' } })
    const mark = await screen.findByText('需求')
    expect(mark.tagName).toBe('MARK')
    expect(mark.closest('.cn-doc-title-ellipsis')).toHaveAttribute('title', '需求说明文档')
  })

  it('移动端系列详情：操作按钮图标化并保留无障碍名称', async () => {
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents?parent=1', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    await screen.findByTestId('doc-series-detail')
    expect(screen.getByTestId('doc-series-rename')).toHaveAttribute('aria-label', '重命名系列')
    expect(screen.getByTestId('doc-series-move')).toHaveAttribute('aria-label', '移动系列')
    expect(screen.getByTestId('doc-series-delete')).toHaveAttribute('aria-label', '删除系列')
  })
})

describe('文档列表边缘线与行操作', () => {
  function renderPage(route = '/w/10/documents?parent=1') {
    return renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route, initialAuth: { user: mockUser, token: 'fake-token' } },
    )
  }

  it('列表容器挂 GitHub 式边缘线样式类', async () => {
    renderPage()
    // antd 0074 迁移后 testid 在外层 wrapper，cn-doc-list 挂在内层 Listy 根
    const wrapper = await screen.findByTestId('doc-list')
    expect(wrapper.querySelector('.cn-doc-list')).not.toBeNull()
  })

  it('桌面端列表：标题单行省略，大小与更新时间分列右对齐', async () => {
    renderPage()
    // 标题单行省略：完整文件名保留在 title 悬停提示
    const title = (await screen.findByText('需求说明')).closest('.ant-typography')
    expect(title).not.toBeNull()
    expect(title).toHaveClass('cn-doc-title-single')
    expect(title).toHaveAttribute('title', '需求说明')

    // 需求 0162：大小 / 更新时间各自成列；文件夹大小用占位符对齐
    const row = screen.getByTestId('doc-row-2')
    expect(within(row).getByText('128 B')).toBeInTheDocument()
    expect(within(row).getByText('2026-01-02')).toBeInTheDocument()
    const folderRow = screen.getByTestId('doc-row-3')
    expect(within(folderRow).getAllByText('—').length).toBeGreaterThan(0)

    // 状态圆点 + 文本仍在行内；摘要与版本号不再进入列表行
    expect(screen.getAllByText('草稿').length).toBeGreaterThan(0)
    const list = screen.getByTestId('doc-list')
    expect(list.querySelector('.cn-list-meta-description')).toBeNull()
    expect(within(list as HTMLElement).queryByText(/^v\d+$/)).toBeNull()
  })

  it('行内重命名：菜单入口 → 就地输入框回填原标题，回车提交 PATCH title（需求 0197）', async () => {
    const bodies: unknown[] = []
    server.use(
      http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json(mockDocuments[1])
      }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('doc-row-more-2'))
    fireEvent.click(await screen.findByTestId('doc-row-rename-2'))
    const input = await screen.findByTestId('doc-rename-input')
    expect(input).toHaveValue('需求说明')
    fireEvent.change(input, { target: { value: '需求说明书' } })
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })

    await waitFor(() => expect(bodies).toEqual([{ title: '需求说明书' }]))
  })

  it('行内移动：改选根目录后提交 PATCH parent_id=0', async () => {
    const patches: Array<{ id: string; body: unknown }> = []
    server.use(
      http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ params, request }) => {
        patches.push({ id: String(params.docId), body: await request.json() })
        return HttpResponse.json(mockDocuments[1])
      }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('doc-row-more-2'))
    fireEvent.click(await screen.findByTestId('doc-row-move-2'))
    await screen.findByText('移动「需求说明」到…')
    // antd 6：Select 根节点即 data-testid 宿主（.ant-select-selector 已移除）
    const selector = screen.getByTestId('doc-row-move-target')
    expect(selector).not.toBeNull()
    fireEvent.mouseDown(selector as Element)
    fireEvent.click(await screen.findByText('（根目录）'))
    fireEvent.click(screen.getByRole('button', { name: /^移\s*动$/ }))

    await waitFor(() => expect(patches).toEqual([{ id: '2', body: { parent_id: 0 } }]))
  })

  it('行内置顶：调用 POST /{docId}/pin', async () => {
    const pinned: string[] = []
    server.use(
      http.post('/api/v1/workspaces/:wid/documents/:docId/pin', ({ params }) => {
        pinned.push(String(params.docId))
        return HttpResponse.json({ document_id: 2, pinned: true })
      }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('doc-row-more-2'))
    fireEvent.click(await screen.findByTestId('doc-row-pin-2'))
    await waitFor(() => expect(pinned).toEqual(['2']))
  })
})

describe('DocumentsPage 文档导出（需求 0088：只用压缩包）', () => {
  function renderPage() {
    return renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
    )
  }

  /** 进入「产品文档」系列详情（导出按钮在详情工具栏） */
  async function enterSeries() {
    fireEvent.click(await screen.findByTestId('doc-row-1'))
    await screen.findByTestId('doc-series-detail')
  }

  /** mock 浏览器下载链路：createObjectURL + <a download>.click，收集实际下载文件名 */
  function spyDownload(): string[] {
    const clicked: string[] = []
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.download)
    })
    return clicked
  }

  /** mock 导出端点：记录 style 参数，回带 Content-Disposition 统一命名 */
  function mockExportEndpoint(requests: string[]) {
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/export/vault', ({ request }) => {
        requests.push(new URL(request.url).searchParams.get('style') ?? '')
        return new HttpResponse(new Blob(['zip']), {
          headers: {
            'Content-Disposition':
              "attachment; filename=\"vault.zip\"; filename*=UTF-8''%E4%BA%A7%E5%93%81%E6%96%87%E6%A1%A3-documents-20261030-1200.zip",
          },
        })
      }),
    )
  }

  afterEach(() => vi.restoreAllMocks())

  it('点导出弹窗默认「压缩文档」，确认后下载后端统一命名的 zip', async () => {
    const requests: string[] = []
    mockExportEndpoint(requests)
    const clicked = spyDownload()
    renderPage()
    await enterSeries()

    fireEvent.click(await screen.findByTestId('doc-toolbar-more-desktop'))
    fireEvent.click(await screen.findByTestId('doc-vault-export'))
    await screen.findByTestId('doc-export-style')
    // 需求 0088：默认选中「压缩文档」；两种方式都是 .zip
    const checked = screen.getByTestId('doc-export-style').querySelector('.ant-radio-wrapper-checked')
    expect(checked).toHaveTextContent('压缩文档（.zip）')
    expect(screen.getByText('Obsidian 库（.zip）')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('doc-export-confirm'))
    await waitFor(() => expect(requests).toEqual(['archive']))
    expect(clicked).toEqual(['产品文档-documents-20261030-1200.zip'])
  })

  it('改选 Obsidian 库后导出携带 style=obsidian', async () => {
    const requests: string[] = []
    mockExportEndpoint(requests)
    spyDownload()
    renderPage()
    await enterSeries()

    fireEvent.click(await screen.findByTestId('doc-toolbar-more-desktop'))
    fireEvent.click(await screen.findByTestId('doc-vault-export'))
    fireEvent.click(await screen.findByText('Obsidian 库（.zip）'))
    fireEvent.click(screen.getByTestId('doc-export-confirm'))

    await waitFor(() => expect(requests).toEqual(['obsidian']))
  })
})
})

describe('桌面窄屏工具栏（需求 0162 C3）', () => {
  it('900–1100px：标签 / 状态收进筛选气泡，打开后仍可操作', async () => {
    responsiveState = {
      deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
      width: 1000, height: 800,
    }
    try {
      renderProviders(
        <Routes>
          <Route path="/w/:wid/documents" element={<DocumentsPage />} />
        </Routes>,
        { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
      )

      await screen.findByTestId('doc-folder-table')
      // 窄桌面：两个下拉收进气泡，避免工具栏折行
      expect(screen.queryByTestId('doc-tag-filter')).toBeNull()
      expect(screen.queryByTestId('doc-status-filter')).toBeNull()

      fireEvent.click(screen.getByTestId('doc-filter-menu'))
      expect(await screen.findByTestId('doc-tag-filter')).toBeInTheDocument()
      expect(screen.getByTestId('doc-status-filter')).toBeInTheDocument()
    } finally {
      responsiveState = {
        deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
        width: 1280, height: 800,
      }
    }
  })
})
