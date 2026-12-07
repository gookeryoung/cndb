/** 待办收件箱（ADR 0229 P0/P3；布局口径见需求 0233）—— 分组 / 筛选 / 分页提示 / 跳转.
 *
 * 覆盖要点：
 * 1) 按 kind 分组渲染，空分组不出现（避免「0 条」占位）；
 * 2) 类型 chip 上的数字来自 `counts`，**不随筛选变化**（ADR 0229 边界 6）；
 * 3) 归属理由（整串单节点）与等待时长用中文展示；高优先级 / 期限 / 基准过期有标记；
 * 4) 整行与「去处理」按类型跳到正确路由；
 * 5) `partial` 与截断都有可见提示；
 * 6) 空态 / 错误态 / 加载态可恢复；
 * 7) 行内工作区名复用 `['workspaces']` 缓存（零新增请求）；
 * 8) 期限紧急度 `dueState` 三档。
 */

import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { Route, Routes, useLocation } from 'react-router-dom'

import InboxPage, { dueState, formatAge, itemHref, parseKinds, REASON_LABELS } from './InboxPage'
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
  return <span data-testid="location">{loc.pathname}{loc.search}</span>
}

function renderInbox(route = '/inbox') {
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
    { route },
  )
}

/** chip 文本把标签与数字放在同一层（`全部` + 数字胶囊），按 testid 取整块比对 */
function chipText(value: string): string {
  return screen.getByTestId(`inbox-chip-${value}`).textContent ?? ''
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
    // 分组盒统一走 SectionBox 的 flush 变体（0233 C2）
    expect(screen.getByTestId('inbox-group-issue')).toHaveClass('cn-box', 'cn-box--flush')
  })

  it('页头用 PageHead 原语，标题下给总数与最久等待', async () => {
    server.use(
      http.get('/api/v1/inbox', () =>
        HttpResponse.json(payload([item({ age_hours: 50 })], { counts: { total: 1 } as never })),
      ),
    )
    renderInbox()

    const head = await screen.findByTestId('inbox-page-head')
    expect(head).toHaveClass('cn-page-head')
    expect(within(head).getByRole('heading', { level: 1 })).toHaveTextContent('待我处理')
    // 副标题依赖载荷，等首次查询落地
    await waitFor(() => expect(head).toHaveTextContent('共 1 条 · 最久等待 2 天'))
  })

  it('归属理由（整串）/ 等待时长 / 优先级 / 期限 / 基准过期都有可见标记', async () => {
    server.use(
      http.get('/api/v1/inbox', () =>
        HttpResponse.json(
          payload(
            [
              item({
                reasons: ['table_owner', 'ws_owner'],
                priority: 'high',
                // 远期期限：不断言「已超期」，避免用例随真实时钟漂移
                due_at: '2099-12-01T00:00:00+00:00',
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

    // 归属理由保持单个文本节点（0233 C7）
    expect(await screen.findByText('我是表所有者 · 我是工作区所有者')).toBeInTheDocument()
    expect(screen.getByText('等待 2 天')).toBeInTheDocument()
    expect(screen.getByText('高')).toBeInTheDocument()
    expect(screen.getByText('期限 2099-12-01')).toBeInTheDocument()
    expect(screen.getByText('基准过期')).toBeInTheDocument()
  })

  it('行内补工作区名，复用 [workspaces] 缓存不额外请求', async () => {
    let workspaceCalls = 0
    server.use(
      http.get('/api/v1/workspaces', () => {
        workspaceCalls += 1
        return HttpResponse.json([{ id: 3, name: '科研项目管理' }])
      }),
      http.get('/api/v1/inbox', () =>
        HttpResponse.json(payload([item()], { counts: { total: 1 } as never })),
      ),
    )
    renderInbox()

    expect(await screen.findByText('科研项目管理')).toBeInTheDocument()
    expect(workspaceCalls).toBe(1)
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

  it('条目被截断时在盒脚说明「共 N 条」', async () => {
    server.use(
      http.get('/api/v1/inbox', () =>
        HttpResponse.json(payload([item()], { counts: { table_change_request: 5, total: 5 } as never })),
      ),
    )
    renderInbox()
    const note = await screen.findByTestId('inbox-truncated')
    expect(note).toHaveTextContent('共 5 条')
    // 提示落在分组盒脚，不悬挂页尾（0233 C8）
    expect(note.closest('.cn-box-foot')).not.toBeNull()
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

    await userEvent.click(screen.getByTestId('inbox-chip-issue'))
    await waitFor(() =>
      expect(screen.queryByTestId('inbox-group-table_change_request')).not.toBeInTheDocument(),
    )
    // 单一类型下只留一个「筛选结果」盒，不再重复类型名
    expect(screen.getByTestId('inbox-group-issue')).toHaveTextContent('筛选结果')
    // chip 上仍是全量 2 条
    expect(chipText('all')).toContain('2')
    expect(chipText('issue')).toContain('1')
    // 选中态写回 URL（ADR 0237 D4）：刷新 / 分享后仍是同一视图
    expect(screen.getByTestId('location')).toHaveTextContent('/inbox?kind=issue')
  })

  it('带 ?kind=issue 进页即筛好（ADR 0237 C4）', async () => {
    server.use(
      http.get('/api/v1/inbox', ({ request }) => {
        const kind = new URL(request.url).searchParams.get('kind')
        const all = [item({ target_id: 1 }), item({ kind: 'issue', target_id: 2, title: '问题一' })]
        return HttpResponse.json({
          items: kind ? all.filter(entry => entry.kind === kind) : all,
          counts: { ...payload([]).counts, table_change_request: 1, issue: 1, total: 2 },
          partial: false,
        })
      }),
    )
    renderInbox('/inbox?kind=issue')

    expect(await screen.findByTestId('inbox-group-issue')).toBeInTheDocument()
    expect(screen.queryByTestId('inbox-group-table_change_request')).toBeNull()
    expect(screen.getByTestId('inbox-chip-issue')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('inbox-chip-all')).toHaveAttribute('aria-pressed', 'false')
  })

  it('多个 kind（表 + 文档申请）可同时选中，两个分组都渲染', async () => {
    server.use(
      http.get('/api/v1/inbox', ({ request }) => {
        const kinds = new URL(request.url).searchParams.getAll('kind')
        const all = [
          item({ kind: 'table_change_request', target_id: 1 }),
          item({ kind: 'document_change_request', target_id: 3, table_id: null, title: '改文档' }),
          item({ kind: 'issue', target_id: 2, title: '问题一' }),
        ]
        return HttpResponse.json({
          items: kinds.length > 0 ? all.filter(entry => kinds.includes(entry.kind)) : all,
          counts: {
            ...payload([]).counts,
            table_change_request: 1,
            document_change_request: 1,
            issue: 1,
            total: 3,
          },
          partial: false,
        })
      }),
    )
    renderInbox('/inbox?kind=table_change_request,document_change_request')

    expect(await screen.findByTestId('inbox-group-table_change_request')).toBeInTheDocument()
    expect(screen.getByTestId('inbox-group-document_change_request')).toBeInTheDocument()
    // 两个勾选的 chip 同时高亮，全部不亮
    expect(screen.getByTestId('inbox-chip-table_change_request')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('inbox-chip-document_change_request')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('inbox-chip-all')).toHaveAttribute('aria-pressed', 'false')
  })

  it('未知 kind 忽略并回落「全部」（旧书签不报错）', async () => {
    server.use(
      http.get('/api/v1/inbox', () =>
        HttpResponse.json(payload([item()], { counts: { table_change_request: 1, total: 1 } as never })),
      ),
    )
    renderInbox('/inbox?kind=bogus_kind')

    expect(await screen.findByTestId('inbox-group-table_change_request')).toBeInTheDocument()
    expect(screen.getByTestId('inbox-chip-all')).toHaveAttribute('aria-pressed', 'true')
  })

  it('再点已选中的 chip 回到「全部」并清掉 URL 参数', async () => {
    server.use(
      http.get('/api/v1/inbox', () =>
        HttpResponse.json(payload([item()], { counts: { table_change_request: 1, total: 1 } as never })),
      ),
    )
    renderInbox('/inbox?kind=table_change_request')
    expect(await screen.findByTestId('inbox-chip-table_change_request')).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(screen.getByTestId('inbox-chip-table_change_request'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/inbox'))
    expect(screen.getByTestId('location').textContent).not.toContain('kind=')
    expect(screen.getByTestId('inbox-chip-all')).toHaveAttribute('aria-pressed', 'true')
  })

  it('0 值的类型 chip 可见但禁用', async () => {
    server.use(
      http.get('/api/v1/inbox', () =>
        HttpResponse.json(payload([item()], { counts: { table_change_request: 1, total: 1 } as never })),
      ),
    )
    renderInbox()
    const linkChip = await screen.findByTestId('inbox-chip-link_request')
    // chip 在载荷落地前全是 0（禁用），等 counts 到齐再断言
    await waitFor(() => expect(screen.getByTestId('inbox-chip-table_change_request')).toBeEnabled())
    expect(screen.getByTestId('inbox-chip-link_request')).toBeDisabled()
    expect(linkChip).toBeInTheDocument()
  })

  it('「去处理」按类型跳转到对应路由', async () => {
    server.use(
      http.get('/api/v1/inbox', () => HttpResponse.json(payload([item()], { counts: { total: 1 } as never }))),
    )
    renderInbox()
    const go = await screen.findByTestId('inbox-go-table_change_request')
    await userEvent.click(go)
    // 表修改申请 → /w/{wid}/tables/{tid}/change-requests（与 App.tsx 路由一致）
    expect(await screen.findByTestId('location')).toHaveTextContent('/w/3/tables/12/change-requests')
  })

  it('整行可点，落到同一路由', async () => {
    server.use(
      http.get('/api/v1/inbox', () => HttpResponse.json(payload([item()], { counts: { total: 1 } as never }))),
    )
    renderInbox()
    const row = await screen.findByTestId('inbox-item-table_change_request-88')
    expect(row).toHaveClass('cn-qc-row', 'cn-qc-row--selectable')
    await userEvent.click(row)
    expect(await screen.findByTestId('location')).toHaveTextContent('/w/3/tables/12/change-requests')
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

  it('dueState 三档：已超期 / 48 小时内 / 正常', () => {
    const now = Date.parse('2026-12-07T00:00:00Z')
    expect(dueState('2026-12-01T00:00:00Z', now)).toBe('overdue')
    expect(dueState('2026-12-08T00:00:00Z', now)).toBe('soon')
    expect(dueState('2026-12-20T00:00:00Z', now)).toBe('normal')
    // 无期限 / 非法值都归「正常」，不制造假紧急度
    expect(dueState(null, now)).toBe('normal')
    expect(dueState('not-a-date', now)).toBe('normal')
  })

  it('itemHref 覆盖五种 kind，且单表 / 工作区级两种入参', () => {
    expect(itemHref(item({ kind: 'table_change_request', table_id: 12 }))).toBe(
      '/w/3/tables/12/change-requests',
    )
    expect(itemHref(item({ kind: 'table_change_request', table_id: null }))).toBe(
      '/w/3/tables/change-requests',
    )
    // 文档修改申请只有工作区级列表（没有按文档收窄的路由）
    expect(itemHref(item({ kind: 'document_change_request', target_id: 7 }))).toBe(
      '/w/3/documents/change-requests',
    )
    // 问题：同上
    expect(itemHref(item({ kind: 'issue', table_id: 12 }))).toBe('/w/3/tables/12/issues')
    expect(itemHref(item({ kind: 'issue', table_id: null }))).toBe('/w/3/tables/issues')
    expect(itemHref(item({ kind: 'link_request' }))).toBe('/w/3/settings?section=links')
    expect(itemHref(item({ kind: 'doc_review_due', target_id: 9 }))).toBe('/w/3/documents/9')
  })

  it('parseKinds 接受逗号与重复参数，忽略未知值并去重', () => {
    expect(parseKinds(null)).toEqual([])
    expect(parseKinds(['issue'])).toEqual(['issue'])
    expect(parseKinds(['table_change_request,document_change_request'])).toEqual([
      'table_change_request',
      'document_change_request',
    ])
    expect(parseKinds(['issue', 'link_request'])).toEqual(['issue', 'link_request'])
    expect(parseKinds(['issue', 'issue'])).toEqual(['issue'])
    expect(parseKinds(['nope', 'issue'])).toEqual(['issue'])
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
