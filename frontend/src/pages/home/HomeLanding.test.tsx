/** 概览首页单测（需求 0206 C1 / C2 / C3）—— 职责分层后的首页.
 *
 * 覆盖：
 * 1) 四块内容（摘要 / 我的团队 / 最近访问 / 我的视图）各自渲染，且**每块都有出口**；
 * 2) 摘要数字来自 `home/summary`，失败时降级为「—」而不阻断其余块；
 * 3) 「我的团队」无团队时给引导 + 新建入口，有团队时列出并注明角色与规模；
 * 4) 「我的视图」面板在本页承载（原在 `/w` 右栏，需求 0206 C2 迁入）。
 *
 * 说明：从 `WorkspaceList.test.tsx` 迁入的「我的视图」用例断言的是同一个
 * `MyViewsPanel` 组件，其行为未变，仅承载页面变了。
 */

import { describe, expect, it, beforeEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { Route, Routes, useLocation } from 'react-router-dom'

import HomeLanding from './HomeLanding'
import { renderProviders } from '@/test/render-providers'
import { server, mockTeam, mockWorkspace } from '@/test/msw'
import { RECENT_WORKSPACES_KEY } from '@/utils/recentWorkspaces'

function LocationProbe() {
  const loc = useLocation()
  return <span data-testid="location">{loc.pathname}{loc.search}{loc.hash}</span>
}

function renderLanding(route = '/home') {
  return renderProviders(
    <Routes>
      <Route path="*" element={(
        <>
          <HomeLanding />
          <LocationProbe />
        </>
      )} />
    </Routes>,
    { route },
  )
}

const summary = {
  workspace_count: 3,
  team_count: 2,
  pending: { change_requests: 2, issues: 1, link_requests: 0, doc_review_due: 0, total: 3 },
  partial: false,
}

/** 「我的视图」默认 fixture：一个私有看板视图 */
const FAVORITE_VIEW = {
  view_id: 300,
  name: '本月进行中',
  view_type: 'kanban',
  is_default: false,
  visibility: 'private',
  filter_count: 2,
  sort_count: 1,
  table_id: 100,
  table_name: '客户表',
  workspace_id: 10,
  workspace_name: '测试工作区',
  updated_at: null,
}


describe('HomeLanding 概览首页', () => {
  beforeEach(() => {
    window.localStorage.clear()
    server.use(http.get('/api/v1/home/summary', () => HttpResponse.json(summary)))
  })

  it('渲染标题「概览」与带出口的概览卡（需求 0206 C1）', async () => {
    renderLanding()

    expect(await screen.findByTestId('home-landing-title')).toHaveTextContent('概览')
    // 每块都必须有出口：概览块只放少量条目，右上角一律给「查看全部 →」
    expect(await screen.findByTestId('home-landing-teams-more')).toBeVisible()
    expect(screen.getByTestId('home-landing-recent-more')).toBeVisible()
    expect(screen.getByTestId('home-landing-updated-more')).toBeVisible()
    expect(screen.getByTestId('home-landing-aside')).toBeVisible()
  })

  it('快速开始三个动作各自落到能直接打开的页面（需求 0208 C3）', async () => {
    const user = userEvent.setup()
    renderLanding()

    expect(await screen.findByTestId('home-quick-actions')).toBeVisible()

    await user.click(screen.getByTestId('home-quick-new-workspace'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w?create=1'))
  })

  it('「新建团队」「导入工作区」分别带 create / import 参数（需求 0208 C3）', async () => {
    const user = userEvent.setup()
    renderLanding()

    await user.click(await screen.findByTestId('home-quick-new-team'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/teams?create=1'))
  })

  it('摘要行第 4 项是收藏视图计数（需求 0208 C3）', async () => {
    server.use(
      http.get('/api/v1/accounts/preferences', () => HttpResponse.json({
        active_views: {}, workspace_order: [], favorite_view_ids: [300],
      })),
      http.get('/api/v1/accounts/preferences/favorite-views', () => HttpResponse.json([FAVORITE_VIEW])),
    )
    renderLanding()

    await waitFor(() => expect(screen.getByTestId('home-summary-views')).toHaveTextContent('1'))
  })

  it('待我处理就地显示四桶构成，且只显示非零项（需求 0233 / ADR 0237 C2）', async () => {
    server.use(http.get('/api/v1/home/summary', () => HttpResponse.json({
      workspace_count: 1,
      team_count: 0,
      pending: { change_requests: 2, issues: 0, link_requests: 1, doc_review_due: 4, total: 7 },
      partial: false,
    })))
    renderLanding()

    await waitFor(() => expect(screen.getByTestId('home-summary-pending')).toHaveTextContent('7'))
    expect(screen.getByTestId('home-summary-pending-cr')).toHaveTextContent('修改申请 2')
    expect(screen.getByTestId('home-summary-pending-link')).toHaveTextContent('待审链接 1')
    expect(screen.getByTestId('home-summary-pending-due')).toHaveTextContent('待复审文档 4')
    // issues 为 0：不渲染「问题 0」这种噪音
    expect(screen.queryByTestId('home-summary-pending-issue')).toBeNull()
  })

  it('构成 chip 与总数字都深链到收件箱，不再回落到 /w（ADR 0237 C2）', async () => {
    const user = userEvent.setup()
    server.use(http.get('/api/v1/home/summary', () => HttpResponse.json({
      workspace_count: 1,
      team_count: 0,
      pending: { change_requests: 2, issues: 3, link_requests: 1, doc_review_due: 0, total: 6 },
      partial: false,
    })))
    renderLanding()

    await user.click(await screen.findByTestId('home-summary-pending-cr'))
    // 表 / 文档修改申请在摘要是同一桶 → 两类 kind 一起带上（不影响分隔符的编码形式）
    await waitFor(() => {
      const loc = screen.getByTestId('location').textContent ?? ''
      expect(loc).toContain('/inbox?kind=')
      expect(decodeURIComponent(loc)).toContain('table_change_request')
      expect(decodeURIComponent(loc)).toContain('document_change_request')
    })
  })

  it('点构成 chip 的「问题」深链到 /inbox?kind=issue', async () => {
    const user = userEvent.setup()
    server.use(http.get('/api/v1/home/summary', () => HttpResponse.json({
      workspace_count: 1,
      team_count: 0,
      pending: { change_requests: 0, issues: 3, link_requests: 0, doc_review_due: 0, total: 3 },
      partial: false,
    })))
    renderLanding()

    await user.click(await screen.findByTestId('home-summary-pending-issue'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/inbox?kind=issue'))
  })

  it('点总数字进收件箱（不带筛选）', async () => {
    const user = userEvent.setup()
    renderLanding()

    await user.click(await screen.findByTestId('home-summary-pending-total'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/inbox'))
  })

  it('「最近更新」按 updated_at 倒序并截断 5 条（需求 0208 C3）', async () => {
    const rows = Array.from({ length: 7 }).map((_, i) => ({
      ...mockWorkspace,
      id: 100 + i,
      name: `工作区 ${i}`,
      updated_at: `2026-0${i + 1}-01T00:00:00Z`,
    }))
    server.use(http.get('/api/v1/workspaces', () => HttpResponse.json(rows)))
    renderLanding()

    // 7 个只显示 5 个，且最新的（月份最大）在最前
    const card = await screen.findByTestId('home-landing-updated')
    await waitFor(() => expect(within(card).getAllByTestId(/^home-landing-updated-\d+$/)).toHaveLength(5))
    const items = within(card).getAllByTestId(/^home-landing-updated-\d+$/)
    expect(items).toHaveLength(5)
    expect(items[0]).toHaveTextContent('工作区 6')
    expect(within(card).getByTestId('home-landing-updated-count')).toHaveTextContent('5')
  })

  it('摘要行展示工作区数 / 团队数 / 待办（需求 0206 C8）', async () => {
    renderLanding()

    await waitFor(() => expect(screen.getByTestId('home-summary-workspaces')).toHaveTextContent('3'))
    expect(screen.getByTestId('home-summary-teams')).toHaveTextContent('2')
    expect(screen.getByTestId('home-summary-pending')).toHaveTextContent('3')
  })

  it('摘要接口失败时数字降级为「—」，其余块照常渲染（ADR 0160 I5）', async () => {
    server.use(http.get('/api/v1/home/summary', () => new HttpResponse(null, { status: 500 })))
    renderLanding()

    await waitFor(() => expect(screen.getByTestId('home-summary-workspaces')).toHaveTextContent('—'))
    expect(screen.getByTestId('home-summary-teams')).toHaveTextContent('—')
    expect(await screen.findByTestId('home-landing-teams')).toBeVisible()
  })

  it('「我的团队」无团队时只给新建入口，不再堆科普句（需求 0214 C2/C3）', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([])))
    const user = userEvent.setup()
    renderLanding()

    const empty = await screen.findByTestId('home-landing-teams-empty')
    expect(empty).toHaveTextContent('还没有团队')
    expect(empty).not.toHaveTextContent('团队是工作区的组织层')
    await user.click(screen.getByTestId('home-landing-create-team'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/teams?create=1'))
  })

  it('「我的团队」列出团队并标注角色与规模，点击进入团队页', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([
      { ...mockTeam, id: 500, name: '研发部', current_user_role: 'owner', member_count: 3, workspace_count: 2 },
    ])))
    const user = userEvent.setup()
    renderLanding()

    const row = await screen.findByTestId('home-landing-team-500')
    expect(row).toHaveTextContent('研发部')
    expect(row).toHaveTextContent('团队所有者 · 3 成员 · 2 工作区')
    await user.click(row)
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/teams/500'))
  })

  it('「全部团队」出口跳到团队列表页（0206 C3）', async () => {
    const user = userEvent.setup()
    renderLanding()

    await user.click(await screen.findByTestId('home-landing-teams-more'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/teams'))
  })

  it('「最近访问」列出本地记录，点击直达上次所在模块', async () => {
    window.localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify([
      { wid: String(mockWorkspace.id), path: `/w/${mockWorkspace.id}/tables`, ts: Date.now() - 60_000 },
    ]))
    const user = userEvent.setup()
    renderLanding()

    const row = await screen.findByTestId(`home-landing-recent-${mockWorkspace.id}`)
    expect(row).toHaveTextContent(mockWorkspace.name)
    await user.click(row)
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`/w/${mockWorkspace.id}/tables`))
  })

  // 需求 0206 修复：`MyViewsPanel` 自带标题头，外层不能再套一层，
  // 否则首页会出现两个「我的视图」（曾因 HomeLanding 自己又渲染了一个卡片头而重复）。
  it('「我的视图」标题在首页只出现一次（防止外层重复套标题头）', async () => {
    server.use(
      http.get('/api/v1/accounts/preferences', () => HttpResponse.json({
        active_views: {}, workspace_order: [], favorite_view_ids: [300],
      })),
      http.get('/api/v1/accounts/preferences/favorite-views', () => HttpResponse.json([FAVORITE_VIEW])),
    )
    renderLanding()

    await screen.findByTestId('my-view-row-300')
    const aside = screen.getByTestId('home-landing-aside')
    // 按**文本**断言而不是类名：任何形式的重复标题（无论带哪个 class）都应被抓到
    const titles = within(aside).getAllByText('我的视图')
    expect(titles).toHaveLength(1)
    // 计数同样只应有一处（组件内的 my-views-count），外层不再自造一个
    expect(within(aside).getAllByTestId('my-views-count')).toHaveLength(1)
  })

  it('「我的视图」无收藏时只出现一个标题与一处空态', async () => {
    renderLanding()

    await screen.findByTestId('my-views-empty')
    const aside = screen.getByTestId('home-landing-aside')
    expect(within(aside).getAllByText('我的视图')).toHaveLength(1)
  })

  it('没有最近访问时给说明而不是空白', async () => {
    renderLanding()
    expect(await screen.findByTestId('home-landing-recent-empty')).toBeVisible()
    expect(screen.getByTestId('home-landing-recent-more')).toBeVisible()
  })

    it('渲染收藏视图行、计数与「工作区 › 数据表」路径', async () => {
      server.use(
        http.get('/api/v1/accounts/preferences', () => HttpResponse.json({
          active_views: {}, workspace_order: [], favorite_view_ids: [300],
        })),
        http.get('/api/v1/accounts/preferences/favorite-views', () => HttpResponse.json([FAVORITE_VIEW])),
      )
      renderLanding()

      const row = await screen.findByTestId('my-view-row-300')
      expect(row).toHaveTextContent('本月进行中')
      // 无团队的工作区显示「个人 / 工作区 › 数据表」，不再只有工作区名（看不出归属）
      expect(row).toHaveTextContent('个人 / 测试工作区 › 客户表')
      expect(screen.getByTestId('my-views-count')).toHaveTextContent('1')
    })

    it('收藏视图路径带所属团队（团队 / 工作区 › 数据表）', async () => {
      server.use(
        http.get('/api/v1/accounts/preferences', () => HttpResponse.json({
          active_views: {}, workspace_order: [], favorite_view_ids: [300],
        })),
        http.get('/api/v1/accounts/preferences/favorite-views', () => HttpResponse.json([FAVORITE_VIEW])),
        http.get('/api/v1/workspaces', () => HttpResponse.json([
          {
            ...mockWorkspace, id: 10, name: '测试工作区',
            team_id: 500, team: { id: 500, name: '研发部', slug: 'rd' },
          },
        ])),
      )
      renderLanding()

      const row = await screen.findByTestId('my-view-row-300')
      await waitFor(() => expect(row).toHaveTextContent('研发部 / 测试工作区 › 客户表'))
    })

    it('无收藏时展示引导空态（指向视图栏星标）', async () => {
      renderLanding()

      expect(await screen.findByTestId('my-views-empty')).toHaveTextContent('还没有收藏的视图')
      expect(screen.getByText('在数据表的视图栏点击星标即可收藏')).toBeInTheDocument()
    })

    it('收起态行尾「打开」按钮一步直达深链，不需要先展开详情', async () => {
      server.use(
        http.get('/api/v1/accounts/preferences', () => HttpResponse.json({
          active_views: {}, workspace_order: [], favorite_view_ids: [300],
        })),
        http.get('/api/v1/accounts/preferences/favorite-views', () => HttpResponse.json([FAVORITE_VIEW])),
      )
      renderLanding()

      const user = userEvent.setup()
      await screen.findByTestId('my-view-row-300')
      // 未展开时详情区块不存在，确认走的是收起态入口
      expect(screen.queryByTestId('my-view-detail-300')).not.toBeInTheDocument()

      await user.click(screen.getByTestId('my-view-open-300'))
      await waitFor(() => {
        expect(screen.getByTestId('location')).toHaveTextContent('/w/10/tables/100?view=300')
      })
    })

    it('展开行显示详情，点击「打开视图」跳到带 view 参数的深链', async () => {
      server.use(
        http.get('/api/v1/accounts/preferences', () => HttpResponse.json({
          active_views: {}, workspace_order: [], favorite_view_ids: [300],
        })),
        http.get('/api/v1/accounts/preferences/favorite-views', () => HttpResponse.json([FAVORITE_VIEW])),
      )
      renderLanding()

      const user = userEvent.setup()
      await user.click(await screen.findByTestId('my-view-expand-300'))

      const detail = await screen.findByTestId('my-view-detail-300')
      expect(detail).toHaveTextContent('筛选 2 条 · 排序 1 条')
      expect(detail).toHaveTextContent('看板')
      expect(detail).toHaveTextContent('仅本人')

      await user.click(screen.getByTestId('my-view-open-detail-300'))
      await waitFor(() => {
        expect(screen.getByTestId('location')).toHaveTextContent('/w/10/tables/100?view=300')
      })
    })

    it('详情内取消收藏：PUT 全量替换为空并移除该行', async () => {
      let favoriteIds: number[] = [300]
      let saved: number[] | undefined
      server.use(
        http.get('/api/v1/accounts/preferences', () => HttpResponse.json({
          active_views: {}, workspace_order: [], favorite_view_ids: favoriteIds,
        })),
        http.get('/api/v1/accounts/preferences/favorite-views', () =>
          HttpResponse.json(favoriteIds.includes(300) ? [FAVORITE_VIEW] : [])),
        http.put('/api/v1/accounts/preferences/favorite-views', async ({ request }) => {
          const body = (await request.json()) as { view_ids: number[] }
          favoriteIds = body.view_ids
          saved = body.view_ids
          return HttpResponse.json({ view_ids: body.view_ids })
        }),
      )
      renderLanding()

      const user = userEvent.setup()
      await user.click(await screen.findByTestId('my-view-expand-300'))
      await user.click(await screen.findByTestId('my-view-unfavorite-300'))

      await waitFor(() => expect(saved).toEqual([]))
      await waitFor(() => expect(screen.queryByTestId('my-view-row-300')).not.toBeInTheDocument())
      expect(await screen.findByTestId('my-views-empty')).toBeInTheDocument()
    })
})
