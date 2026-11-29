/**
 * 文档重命名就地化与入口可见化（需求 0197 C1–C7）：
 * 列表行 / 系列详情都有就地输入框、hover 铅笔、F2、右键菜单与批量重命名；
 * viewer 不出现写入口；空值 / 同值不发请求。
 */

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Routes, Route } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import DocumentsPage from './DocumentsPage'
import { renderProviders } from '@/test/render-providers'
import { mockDocuments, mockUser, server } from '@/test/msw'
import type { ResponsiveState } from '@/hooks/useResponsive'

const responsiveState: ResponsiveState = {
  deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
  width: 1280, height: 800,
}
vi.mock('@/hooks/useResponsive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
  return { ...actual, useResponsive: () => responsiveState }
})

function renderPage(route = '/w/10/documents?parent=1') {
  return renderProviders(
    <Routes>
      <Route path="/w/:wid/documents" element={<DocumentsPage />} />
    </Routes>,
    { route, initialAuth: { user: mockUser, token: 'fake-token' } },
  )
}

/** 记录 PATCH title 载荷，返回 mock 响应 */
function capturePatches() {
  const bodies: unknown[] = []
  server.use(
    http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ request }) => {
      bodies.push(await request.json())
      return HttpResponse.json(mockDocuments[1])
    }),
  )
  return bodies
}

describe('文档重命名就地化（需求 0197）', () => {
  it('C2 行悬停铅笔进入就地编辑；C1 回车提交 PATCH title', async () => {
    const bodies = capturePatches()
    renderPage()

    const pencil = await screen.findByTestId('doc-row-rename-btn-2')
    expect(pencil).toHaveAttribute('aria-label', '重命名 需求说明')
    fireEvent.click(pencil)

    const input = await screen.findByTestId('doc-rename-input')
    expect(input).toHaveValue('需求说明')
    fireEvent.change(input, { target: { value: '需求说明书' } })
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })

    await waitFor(() => expect(bodies).toEqual([{ title: '需求说明书' }]))
    // 就地编辑：不再出现重命名 Modal
    expect(screen.queryByText(/^重命名「/)).toBeNull()
  })

  it('C1 Esc 取消：不改标题、不发请求', async () => {
    const bodies = capturePatches()
    renderPage()

    fireEvent.click(await screen.findByTestId('doc-row-rename-btn-2'))
    const input = await screen.findByTestId('doc-rename-input')
    fireEvent.change(input, { target: { value: '不该保存' } })
    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' })

    await waitFor(() => expect(screen.queryByTestId('doc-rename-input')).toBeNull())
    expect(bodies).toEqual([])
  })

  it('C7 空值 / 与原标题相同：静默退出、不发请求', async () => {
    const bodies = capturePatches()
    renderPage()

    fireEvent.click(await screen.findByTestId('doc-row-rename-btn-2'))
    const input = await screen.findByTestId('doc-rename-input')
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })
    await waitFor(() => expect(screen.queryByTestId('doc-rename-input')).toBeNull())

    fireEvent.click(screen.getByTestId('doc-row-rename-btn-2'))
    const again = await screen.findByTestId('doc-rename-input')
    fireEvent.change(again, { target: { value: '需求说明' } })
    fireEvent.keyDown(again, { key: 'Enter', code: 'Enter' })
    await waitFor(() => expect(screen.queryByTestId('doc-rename-input')).toBeNull())

    expect(bodies).toEqual([])
  })

  it('C3 改名后可撤销：点「撤销」按原标题反向 PATCH（需求 0199 C3）', async () => {
    const bodies: unknown[] = []
    server.use(
      http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json(mockDocuments[1])
      }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('doc-row-rename-btn-2'))
    const input = await screen.findByTestId('doc-rename-input')
    fireEvent.change(input, { target: { value: '改错了' } })
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })
    await waitFor(() => expect(bodies).toEqual([{ title: '改错了' }]))

    const undo = await screen.findByTestId('doc-rename-undo')
    fireEvent.click(undo)
    await waitFor(() => expect(bodies).toEqual([{ title: '改错了' }, { title: '需求说明' }]))
  })

  it('C3 F2 对聚焦行进入就地编辑', async () => {
    capturePatches()
    renderPage()

    const row = await screen.findByTestId('doc-row-2')
    fireEvent.keyDown(row, { key: 'F2', code: 'F2' })
    expect(await screen.findByTestId('doc-rename-input')).toBeInTheDocument()
  })

  it('C4 行右键菜单复用「更多」项，重命名走就地编辑', async () => {
    capturePatches()
    renderPage()

    const row = await screen.findByTestId('doc-row-2')
    fireEvent.contextMenu(row)
    fireEvent.click(await screen.findByTestId('doc-row-rename-2'))
    expect(await screen.findByTestId('doc-rename-input')).toHaveValue('需求说明')
  })

  it('C5 viewer 不渲染铅笔与批量重命名，F2 无响应', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/capabilities', () =>
        HttpResponse.json({
          data_role: 'viewer',
          team_role: null,
          capabilities: ['READ'],
          sources: { data: 'workspace_member:viewer' },
        })),
    )
    renderPage()

    await screen.findByTestId('doc-row-2')
    expect(screen.queryByTestId('doc-row-rename-btn-2')).toBeNull()
    fireEvent.keyDown(screen.getByTestId('doc-row-2'), { key: 'F2', code: 'F2' })
    expect(screen.queryByTestId('doc-rename-input')).toBeNull()
    // 勾选后批量栏里也没有重命名
    fireEvent.click(screen.getByTestId('doc-select-2'))
    await screen.findByTestId('doc-batch-bar')
    expect(screen.queryByTestId('doc-batch-rename')).toBeNull()
  })

  it('C1 系列详情头部就地改名（保留 doc-series-rename-input 契约）', async () => {
    // 从根层进入系列详情后，改名落在系列详情头部的就地输入框
    const bodies = capturePatches()
    renderPage('/w/10/documents?parent=1&from=root')

    await screen.findByTestId('doc-series-detail')
    fireEvent.click(screen.getByTestId('doc-series-rename'))
    const input = await screen.findByTestId('doc-series-rename-input')
    fireEvent.change(input, { target: { value: '产品设计' } })
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })

    await waitFor(() => expect(bodies).toEqual([{ title: '产品设计' }]))
  })
})

describe('批量重命名（需求 0197 Q1）', () => {
  it('勾选 1 项 → 批量栏「重命名」直接进就地编辑', async () => {
    capturePatches()
    renderPage()

    fireEvent.click(await screen.findByTestId('doc-select-2'))
    fireEvent.click(await screen.findByTestId('doc-batch-rename'))
    expect(await screen.findByTestId('doc-rename-input')).toHaveValue('需求说明')
    expect(screen.queryByTestId('doc-batch-rename-preview')).toBeNull()
  })

  it('勾选 2 项 → 前缀规则预览 → 提交 batch rename', async () => {
    const payloads: unknown[] = []
    server.use(
      http.post('/api/v1/workspaces/:wid/documents/batch', async ({ request }) => {
        payloads.push(await request.json())
        return HttpResponse.json({ action: 'rename', updated: 2, skipped: [] })
      }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('doc-select-2'))
    fireEvent.click(screen.getByTestId('doc-select-3'))
    fireEvent.click(await screen.findByTestId('doc-batch-rename'))

    const preview = await screen.findByTestId('doc-batch-rename-preview')
    fireEvent.change(screen.getByTestId('doc-batch-rename-value'), { target: { value: 'Q4-' } })
    // 预览表实时反映规则结果（旧名与新名同屏）
    expect(within(preview).getByText('Q4-需求说明')).toBeInTheDocument()
    expect(within(preview).getByText('Q4-会议纪要')).toBeInTheDocument()

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /重\s*命\s*名/ }))
    await waitFor(() =>
      expect(payloads).toEqual([
        { action: 'rename', ids: [2, 3], rename_mode: 'prefix', rename_value: 'Q4-' },
      ]),
    )
  })

  it('查找替换模式：未命中项在预览里标为「标题未变化」且不提交', async () => {
    const payloads: unknown[] = []
    server.use(
      http.post('/api/v1/workspaces/:wid/documents/batch', async ({ request }) => {
        payloads.push(await request.json())
        return HttpResponse.json({ action: 'rename', updated: 1, skipped: [{ id: 3, reason: '标题未变化' }] })
      }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('doc-select-2'))
    fireEvent.click(screen.getByTestId('doc-select-3'))
    fireEvent.click(await screen.findByTestId('doc-batch-rename'))
    await screen.findByTestId('doc-batch-rename-preview')

    fireEvent.click(screen.getByRole('radio', { name: '查找替换' }))
    fireEvent.change(screen.getByTestId('doc-batch-rename-find'), { target: { value: '需求' } })
    fireEvent.change(screen.getByTestId('doc-batch-rename-value'), { target: { value: '产品' } })

    const preview = screen.getByTestId('doc-batch-rename-preview')
    expect(within(preview).getByText('产品说明')).toBeInTheDocument()
    expect(within(preview).getByText('标题未变化')).toBeInTheDocument()
    expect(screen.getByTestId('doc-batch-rename-skip')).toBeInTheDocument()

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /重\s*命\s*名/ }))
    await waitFor(() =>
      expect(payloads).toEqual([
        { action: 'rename', ids: [2], rename_mode: 'replace', rename_value: '产品', rename_find: '需求' },
      ]),
    )
  })
})

describe('applyRenameRule / buildRenamePreview 纯函数', () => {
  it('三档规则与后端口径一致', async () => {
    const { applyRenameRule, buildRenamePreview } = await import('./BatchRenameModal')
    expect(applyRenameRule('周报', 'prefix', 'Q4-')).toBe('Q4-周报')
    expect(applyRenameRule('周报', 'suffix', '-归档')).toBe('周报-归档')
    expect(applyRenameRule('周报-周报', 'replace', '月', '周')).toBe('月报-月报')
    // 空查找串不替换（避免把整串清空）
    expect(applyRenameRule('周报', 'replace', 'x', '')).toBe('周报')

    const rows = buildRenamePreview(
      [{ id: 1, title: '周报' }, { id: 2, title: '月报' }],
      'replace',
      '月',
      '周',
    )
    // 第二项本来就叫「月报」：替换后与原名相同 → 预览标记为跳过（后端同样 skipped）
    expect(rows.map(r => [r.after, r.skipReason])).toEqual([
      ['月报', null],
      ['月报', '标题未变化'],
    ])

    const empty = buildRenamePreview([{ id: 3, title: '删掉' }], 'replace', '', '删掉')
    expect(empty[0].skipReason).toBe('新标题为空')
  })
})
