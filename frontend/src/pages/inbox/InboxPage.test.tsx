/** 待办收件箱（ADR 0229 P0/P3）—— 分组 / 筛选 / 分页提示 / 跳转.
 *
 * 覆盖要点：
 * 1) 按 kind 分组渲染，空分组不出现（避免「0 条」占位）；
 * 2) 类型 chip 上的数字来自 `counts`，**不随筛选变化**（ADR 0229 边界 6）；
 * 3) 归属理由与等待时长用中文展示；高优先级 / 期限 / 基准过期有标记；
 * 4) 「去处理」按类型跳到正确路由；
 * 5) `partial` 与截断都有可见提示；
 * 6) 空态 / 错误态可恢复。
 */

import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { Route, Routes, useLocation } from 'react-router-dom'

import InboxPage, { formatAge, itemHref, REASON_LABELS } from './InboxPage'
import { renderProviders } from '@/test/render-providers'
import { server } from '@/test/msw'
import type { InboxItem, InboxPayload } from '@/api/inbox'

function item(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    kind: 'table_change_request',
    workspace_id: 3,
    table_id: 12,
    target_id: 88,
    title: '修改行 #1024',
    status: 'open',
    stale: false,
    assignee_id: null,
    priority: 'normal',
    due_at: null,
    age_hours: 31.5,
    reasons: ['table_owner'],
    ...overrides,
  }
}

function payload(items: InboxItem[], overrides: Partial<InboxPayload> = {}): InboxPayload {
  return {
    items,
    counts: {
      table_change_request: 0,
      document_change_request: 0,
      issue: 0,
      link_request: 0,
      doc_review_due: 0,
      total: items.length,
      ...overrides.counts,
    },
    partial: overrides.partial ?? false,
  }
}

function LocationProbe() {
  const loc = useLocation()
  return <span data-testid="location">{loc.pathname}</span>
}

function renderInbox() {
  return renderProviders(
    <Routes>
      <Route
        path="*"
        element={(
          <>
            <InboxPage />
            <LocationProbe />
          </>
        )}
      />
    </Routes>,
    { route: '/inbox' },
  )
}

describe('收件箱：分组与展示', () => {
  it('按类型分组；空分组不渲染', async () => {
    server.use(
      http.get('/api/v1/inbox', () =>
        HttpResponse.json(
          payload(
            [
              item({ kind: 'table_change_request', target_id: 1 }),
              item({ kind: 'issue', table_id: 12, target_id: 2, title: '数据疑似错误' }),
            ],
            { counts: { table_change_request: 1, issue: 1, total: 2 } as never },
          ),
        ),
      ),
    )
    renderInbox()

    expect(await screen.findByTestId('inbox-group-table_change_request')).toBeInTheDocument()
    expect(screen.getByTestId('inbox-group-issue')).toBeInTheDocument()
    // 没有的类别不出现
    expect(screen.queryByTestId('inbox-group-link_request')).not.toBeInTheDocument()
    expect(screen.queryByTestId('inbox-group-doc_review_due')).not.toBeInTheDocument()
  })

  it('归属理由 / 等待时长 / 优先级 / 期限 / 基准过期都有可见标记', async () => {
    server.use(
      http.get('/api/v1/inbox', () =>
        HttpResponse.json(
          payload(
            [
              item({
                reasons: ['table_owner', 'ws_owner'],
                priority: 'high',
                due_at: '2026-12-01T00:00:00+00:00',
                stale: true,
                age_hours: 50,
              }),
            ],
            { counts: { table_change_request: 1, total: 1 } as never },
          ),
        ),
      ),
    )
    renderInbox()

    expect(await screen.findByText('我是表所有者 · 我是工作区所有者')).toBeInTheDocument()
    expect(screen.getByText('等待 2 天')).toBeInTheDocument()
    expect(screen.getByText('高')).toBeInTheDocument()
    expect(screen.getByText('期限 2026-12-01')).toBeInTheDocument()
    expect(screen.getByText('基准过期')).toBeInTheDocument()
  })

  it('空态给出明确文案', async () => {
    server.use(http.get('/api/v1/inbox', () => HttpResponse.json(payload([]))))
    renderInbox()
    expect(await screen.findByTestId('inbox-empty')).toBeInTheDocument()
  })

  it('partial 时提示列表可能不完整', async () => {
    server.use(
      http.get('/api/v1/inbox', () =>
        HttpResponse.json(payload([item()], { partial: true, counts: { total: 1 } as never })),
      ),
    )
    renderInbox()
    expect(await screen.findByTestId('inbox-partial')).toBeInTheDocument()
  })

  it('条目被截断时说明「共 N 条」', async () => {
    server.use(
      http.get('/api/v1/inbox', () =>
        HttpResponse.json(payload([item()], { counts: { table_change_request: 5, total: 5 } as never })),
      ),
    )
    renderInbox()
    expect(await screen.findByTestId('inbox-truncated')).toHaveTextContent('共 5 条')
  })

  it('加载失败可重试', async () => {
    server.use(http.get('/api/v1/inbox', () => HttpResponse.json({ detail: 'boom' }, { status: 500 })))
    renderInbox()
    expect(await screen.findByTestId('inbox-error')).toBeInTheDocument()
  })
})

describe('收件箱：筛选与跳转', () => {
  it('类型筛选只看该类型，但 chip 数字仍是全量（边界 6）', async () => {
    server.use(
      http.get('/api/v1/inbox', ({ request }) => {
        const url = new URL(request.url)
        const kind = url.searchParams.get('kind')
        const all = [item({ target_id: 1 }), item({ kind: 'issue', target_id: 2, title: '问题一' })]
        const filtered = kind ? all.filter(entry => entry.kind === kind) : all
        return HttpResponse.json({
          items: filtered,
          counts: { ...payload([]).counts, table_change_request: 1, issue: 1, total: 2 },
          partial: false,
        })
      }),
    )
    renderInbox()
    expect(await screen.findByTestId('inbox-group-issue')).toBeInTheDocument()

    await userEvent.click(screen.getByText(/问题 1/))
    await waitFor(() =>
      expect(screen.queryByTestId('inbox-group-table_change_request')).not.toBeInTheDocument(),
    )
    // chip 上仍是全量 2 条
    expect(screen.getByText(/全部 2/)).toBeInTheDocument()
  })

  it('「去处理」按类型跳转到对应路由', async () => {
    server.use(
      http.get('/api/v1/inbox', () => HttpResponse.json(payload([item()], { counts: { total: 1 } as never }))),
    )
    renderInbox()
    const go = await screen.findByTestId('inbox-go-table_change_request')
    await userEvent.click(go)
    // 表修改申请 → /w/{wid}/t/{tid}/change-requests
    expect(await screen.findByTestId('location')).toHaveTextContent('/w/3/t/12/change-requests')
  })
})

describe('格式化与路由映射（纯函数）', () => {
  it('formatAge 分档：小时 / 天 / 月', () => {
    expect(formatAge(0.2)).toBe('刚刚')
    expect(formatAge(3)).toBe('3 小时')
    expect(formatAge(47.9)).toBe('47 小时')
    expect(formatAge(50)).toBe('2 天')
    expect(formatAge(24 * 70)).toBe('2 个月')
  })

  it('itemHref 覆盖五种 kind', () => {
    expect(itemHref(item({ kind: 'document_change_request', target_id: 7 }))).toBe(
      '/w/3/documents/7/change-requests',
    )
    expect(itemHref(item({ kind: 'issue', table_id: 12 }))).toBe('/w/3/t/12/issues')
    expect(itemHref(item({ kind: 'link_request' }))).toBe('/w/3/settings?section=links')
    expect(itemHref(item({ kind: 'doc_review_due', target_id: 9 }))).toBe('/w/3/documents/9')
  })

  it('REASON_LABELS 覆盖后端全部理由标签', () => {
    // 后端可能新增标签；新增时前端必须同步文案（否则退化为原始英文标签）
    for (const reason of [
      'table_owner',
      'field_owner',
      'ws_owner',
      'editor',
      'doc_editor',
      'doc_maintainer_or_editor',
      'table_readable',
      'manage_links',
    ]) {
      expect(REASON_LABELS[reason]).toBeTruthy()
    }
  })
})
