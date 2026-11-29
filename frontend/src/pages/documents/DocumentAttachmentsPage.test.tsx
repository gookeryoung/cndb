/** 工作区附件页测试（需求 0174 / 0200）.
 *
 * 覆盖：列表渲染与归属文档、体检结果展示、owner 回收孤儿、viewer 不显示回收入口；
 * 以及 0200 的冗余副本标记与合并回收文案。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import DocumentAttachmentsPage from './DocumentAttachmentsPage'
import { renderProviders } from '@/test/render-providers'
import { mockUser, server } from '@/test/msw'
import type { ResponsiveState } from '@/hooks/useResponsive'

const desktop: ResponsiveState = {
  deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
  width: 1280, height: 800,
}
vi.mock('@/hooks/useResponsive', () => ({ useResponsive: () => desktop }))

function renderPage() {
  return renderProviders(
    <Routes>
      <Route path="/w/:wid/documents/attachments" element={<DocumentAttachmentsPage />} />
    </Routes>,
    { route: '/w/10/documents/attachments', initialAuth: { user: mockUser, token: 'fake-token' } },
  )
}

const LIST = {
  items: [
    {
      file_key: 'aaa.png',
      name: 'aaa.png',
      size: 2048,
      uploaded_at: 1760000000,
      document_id: 7,
      document_title: '图片文档',
      has_owner: true,
      content_hash: 'a'.repeat(64),
      content_hash_algo: 'sha256',
    },
    {
      file_key: 'orphan.png',
      name: 'orphan.png',
      size: 30,
      uploaded_at: 1760000100,
      document_id: null,
      document_title: null,
      has_owner: false,
      content_hash: null,
      content_hash_algo: null,
    },
  ],
  total: 2,
}

describe('工作区附件页（需求 0174）', () => {
  let purged: Record<string, unknown> | null = null

  beforeEach(() => {
    purged = null
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/attachments', () => HttpResponse.json(LIST)),
      http.get('/api/v1/workspaces/:wid/capabilities', () => HttpResponse.json({ data_role: 'owner' })),
      http.post('/api/v1/workspaces/:wid/documents/attachments/scan', () =>
        HttpResponse.json({
          items: [
            { file_key: 'aaa.png', name: 'aaa.png', size: 2048, ref_count: 1, orphan: false, redundant: false },
            { file_key: 'orphan.png', name: 'orphan.png', size: 30, ref_count: 0, orphan: true, redundant: false },
          ],
          total: 2,
          orphan_count: 1,
          orphan_bytes: 30,
          redundant_count: 0,
          redundant_bytes: 0,
        }),
      ),
      http.post('/api/v1/workspaces/:wid/documents/attachments/purge', async ({ request }) => {
        purged = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({
          dry_run: false,
          orphan_count: 1,
          orphan_bytes: 30,
          redundant_count: 0,
          redundant_bytes: 0,
          removed_files: 1,
          removed_bytes: 30,
          removed_redundant: 0,
        })
      }),
    )
  })

  it('列出附件与归属文档，体检后标记孤儿并可回收', async () => {
    renderPage()
    expect(await screen.findByText('aaa.png')).toBeInTheDocument()
    expect(screen.getByText('图片文档')).toBeInTheDocument()
    expect(screen.getByText('未登记归属')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('attachment-scan'))
    expect(await screen.findByText(/孤儿 1 个/)).toBeInTheDocument()
    expect(screen.getAllByText('孤儿').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByTestId('attachment-purge'))
    fireEvent.click(await screen.findByRole('button', { name: /^回\s*收$/ }))
    await waitFor(() => expect(purged).toEqual({ dry_run: false }))
  })

  it('冗余副本：体检后单独标记并从合并回收里清掉（需求 0200 C3/C6）', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/attachments', () =>
        HttpResponse.json({
          items: [
            { ...LIST.items[0], file_key: 'keep.png', name: 'keep.png' },
            { ...LIST.items[0], file_key: 'dup.png', name: 'dup.png', document_id: 8, document_title: '旧副本' },
          ],
          total: 2,
        })),
      http.post('/api/v1/workspaces/:wid/documents/attachments/scan', () =>
        HttpResponse.json({
          items: [
            { file_key: 'keep.png', name: 'keep.png', size: 2048, ref_count: 1, orphan: false, redundant: false },
            { file_key: 'dup.png', name: 'dup.png', size: 2048, ref_count: 0, orphan: false, redundant: true },
          ],
          total: 2,
          orphan_count: 0,
          orphan_bytes: 0,
          redundant_count: 1,
          redundant_bytes: 2048,
        })),
      http.post('/api/v1/workspaces/:wid/documents/attachments/purge', async ({ request }) => {
        purged = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({
          dry_run: false,
          orphan_count: 0,
          orphan_bytes: 0,
          redundant_count: 1,
          redundant_bytes: 2048,
          removed_files: 1,
          removed_bytes: 2048,
          removed_redundant: 1,
        })
      }),
    )
    renderPage()

    fireEvent.click(screen.getByTestId('attachment-scan'))
    const summary = await screen.findByTestId('attachment-scan-summary')
    // 汇总同时给孤儿与冗余副本两类计数
    expect(summary).toHaveTextContent('冗余副本 1 个')
    expect(await screen.findByTestId('attachment-redundant-dup.png')).toHaveTextContent('冗余副本')
    expect(screen.queryByTestId('attachment-orphan-dup.png')).toBeNull()

    // 回收按钮在有冗余副本时也可用，确认文案区分两类
    fireEvent.click(screen.getByTestId('attachment-purge'))
    expect(await screen.findByText(/孤儿 0 个 \+ 冗余副本 1 个/)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: /^回\s*收$/ }))
    await waitFor(() => expect(purged).toEqual({ dry_run: false }))
    // 回收成功后清空体检结果（列表重新拉取），汇总条随之消失
    await waitFor(() => expect(screen.queryByTestId('attachment-scan-summary')).toBeNull())
  })

  it('唯一标识列：有哈希显示短形并可复制，无哈希显示「未计算」+ 计算（ADR 0201 C5/C8）', async () => {
    const computed: string[] = []
    const written: string[] = []
    server.use(
      http.post('/api/v1/workspaces/:wid/documents/attachments/hash', async ({ request }) => {
        const body = (await request.json()) as { file_key: string }
        computed.push(body.file_key)
        return HttpResponse.json({
          file_key: body.file_key,
          content_hash: 'b'.repeat(64),
          content_hash_algo: 'sha256',
          recomputed: true,
        })
      }),
    )
    // jsdom 没有 clipboard，注入桩以断言「复制的是全长」
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { written.push(text) } },
    })

    renderPage()

    const hashed = await screen.findByTestId('attachment-hash-aaa.png')
    // 短形 12 位 + 省略号，不是全长
    expect(hashed).toHaveTextContent('sha256:aaaaaaaaaaaa…')
    expect(hashed).not.toHaveTextContent('a'.repeat(64))
    fireEvent.click(hashed)
    await waitFor(() => expect(written).toEqual(['a'.repeat(64)]))

    // 无哈希项：显示「未计算」+ 计算按钮，点击触发补算
    expect(screen.getByText('未计算')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('attachment-hash-compute-orphan.png'))
    await waitFor(() => expect(computed).toEqual(['orphan.png']))
  })

  it('viewer 不显示回收入口', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/capabilities', () => HttpResponse.json({ data_role: 'viewer' })),
    )
    renderPage()
    expect(await screen.findByText('aaa.png')).toBeInTheDocument()
    expect(screen.queryByTestId('attachment-purge')).toBeNull()
    expect(screen.getByTestId('attachment-scan')).toBeInTheDocument()
  })
})
