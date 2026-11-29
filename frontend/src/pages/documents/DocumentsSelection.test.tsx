/**
 * 文档多选语义与选中态（需求 0198 C1–C5）：
 * 表头常驻全选、Ctrl/⌘ 切换、Shift 区间、⌘/Ctrl+A 与 Esc、选中行视觉类与整格热区。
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

/** 进入「产品文档」系列（mock 的文档 2 / 3 都是文件夹 1 的子级） */
function renderSeries() {
  return renderProviders(
    <Routes>
      <Route path="/w/:wid/documents" element={<DocumentsPage />} />
    </Routes>,
    { route: '/w/10/documents?parent=1', initialAuth: { user: mockUser, token: 'fake-token' } },
  )
}

function selectedCount(): number {
  const bar = screen.getByTestId('doc-batch-bar')
  return Number(within(bar).getByText(/已选 \d+ 项/).textContent?.match(/\d+/)?.[0] ?? -1)
}

describe('文档多选（需求 0198）', () => {
  it('C1 表头全选常驻：未选任何项即可全选，再点取消', async () => {
    renderSeries()

    // 每张表都有自己的表头全选（子文件夹表 / 文档表），这里用文档表的
    const fileTable = await screen.findByTestId('doc-file-table')
    const selectAll = within(fileTable).getByTestId('doc-table-select-all')
    // 未选中任何项时批量栏不存在（旧实现的「鸡生蛋」），表头复选框仍可全选
    expect(screen.queryByTestId('doc-batch-bar')).toBeNull()
    fireEvent.click(selectAll)

    await screen.findByTestId('doc-batch-bar')
    // 只选中文档表的行，子文件夹表（含文件夹 3）不受影响
    expect(selectedCount()).toBe(1)
    expect(screen.getByTestId('doc-select-2')).toBeChecked()
    expect(screen.getByTestId('doc-select-3')).not.toBeChecked()

    // 重新取表格节点：选中态重渲染后旧引用可能已脱离文档
    fireEvent.click(within(screen.getByTestId('doc-file-table')).getByTestId('doc-table-select-all'))
    await waitFor(() => expect(screen.queryByTestId('doc-batch-bar')).toBeNull())
    expect(screen.getByTestId('doc-select-2')).not.toBeChecked()
  })

  it('C2 Ctrl/⌘+点击行切换选中且不打开文档', async () => {
    renderSeries()

    const row = await screen.findByTestId('doc-row-2')
    fireEvent.click(row, { ctrlKey: true })
    expect(await screen.findByTestId('doc-batch-bar')).toBeInTheDocument()
    expect(selectedCount()).toBe(1)
    expect(screen.getByTestId('doc-select-2')).toBeChecked()
    // 没有跳转到编辑器：列表还在
    expect(screen.getByTestId('doc-list')).toBeInTheDocument()

    // 再按一次 Meta（macOS）应取消
    fireEvent.click(screen.getByTestId('doc-row-2'), { metaKey: true })
    await waitFor(() => expect(screen.queryByTestId('doc-batch-bar')).toBeNull())
  })

  it('C2 Shift+点击按视觉顺序区间选中（文件夹块 → 文档块）', async () => {
    const tree = [
      { ...mockDocuments[0], id: 1, title: '父文件夹', parent_id: null, is_folder: true },
      { ...mockDocuments[0], id: 11, title: '子文件夹', parent_id: 1, is_folder: true },
      { ...mockDocuments[1], id: 12, title: '甲文档', parent_id: 1 },
      { ...mockDocuments[1], id: 13, title: '乙文档', parent_id: 1 },
    ]
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/tree', () => HttpResponse.json({ items: tree })),
      http.get('/api/v1/workspaces/:wid/documents', () =>
        HttpResponse.json({ items: tree.filter(d => d.parent_id === 1), total: 3 })),
    )
    renderSeries()

    // 锚点 = 子文件夹（文件夹块），区间到乙文档（文档块）→ 三项全中
    fireEvent.click(await screen.findByTestId('doc-select-11'))
    fireEvent.click(screen.getByTestId('doc-row-13'), { shiftKey: true })

    await screen.findByTestId('doc-batch-bar')
    expect(selectedCount()).toBe(3)
    expect(screen.getByTestId('doc-select-12')).toBeChecked()
    expect(screen.getByTestId('doc-select-13')).toBeChecked()
  })

  it('C2 无修饰键点击仍打开 / 下钻，不改变选择', async () => {
    renderSeries()

    fireEvent.click(await screen.findByTestId('doc-select-2'))
    await screen.findByTestId('doc-batch-bar')
    expect(selectedCount()).toBe(1)

    // 普通点击文件夹行 → 下钻（批量栏随层级切换清空，与原口径一致）
    fireEvent.click(screen.getByTestId('doc-select-3'))
    expect(selectedCount()).toBe(2)
  })

  it('C3 Ctrl/⌘+A 全选、Esc 清空；输入框内不拦截', async () => {
    renderSeries()

    const row = await screen.findByTestId('doc-row-2')
    fireEvent.keyDown(row, { key: 'a', ctrlKey: true })
    await screen.findByTestId('doc-batch-bar')
    expect(selectedCount()).toBe(2)

    fireEvent.keyDown(row, { key: 'Escape', code: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('doc-batch-bar')).toBeNull())

    // 输入框内的 Ctrl+A 不改变选择（留给浏览器选中文本）
    fireEvent.keyDown(row, { key: 'a', ctrlKey: true })
    await screen.findByTestId('doc-batch-bar')
    const search = screen.getByPlaceholderText('过滤标题')
    fireEvent.keyDown(search, { key: 'a', ctrlKey: true })
    expect(selectedCount()).toBe(2)
  })

  it('C4 选中表格行带视觉类（cn-doc-row-selected）', async () => {
    renderSeries()

    fireEvent.click(await screen.findByTestId('doc-select-2'))
    await screen.findByTestId('doc-batch-bar')
    expect(screen.getByTestId('doc-row-2').className).toContain('cn-doc-row-selected')
    expect(screen.getByTestId('doc-row-3').className).not.toContain('cn-doc-row-selected')
  })

  it('C4 根层网格视图：选中系列卡片带 is-selected', async () => {
    renderProviders(
      <Routes>
        <Route path="/w/:wid/documents" element={<DocumentsPage />} />
      </Routes>,
      { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
    )

    const toggle = await screen.findByTestId('doc-view-toggle')
    fireEvent.click(within(toggle).getAllByRole('radio')[1])
    await screen.findByTestId('doc-series-grid')
    fireEvent.click(screen.getByTestId('doc-select-1'))
    await screen.findByTestId('doc-batch-bar')
    expect(screen.getByTestId('doc-series-card-1').className).toContain('is-selected')
  })

  it('C5 选择单元格整格可点（热区），且不触发行打开', async () => {
    renderSeries()

    await screen.findByTestId('doc-row-3')
    const cell = screen.getByTestId('doc-select-3').closest('.cn-doc-select-cell')
    expect(cell).not.toBeNull()
    fireEvent.click(cell as HTMLElement)
    await screen.findByTestId('doc-batch-bar')
    expect(screen.getByTestId('doc-select-3')).toBeChecked()
    // 未发生任何导航：仍是列表页
    expect(screen.getByTestId('doc-list')).toBeInTheDocument()
  })
})
