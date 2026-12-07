/** 主页导航 rail 单测（需求 0160 C1/C4/C9 → 需求 0206 C4 收缩为纯导航）.
 *
 * 0206 起 rail 只有四项：首页（/home）/ 全部工作区（/w）/ 全部团队（/teams）/ 最近访问。
 * 原「我的工作区」完整清单、「收藏工作区」分组、「我的团队」清单、「我的视图」聚合入口
 * 全部迁到内容区（`/w` 列表、`/teams` 列表、`/home` 概览），rail 不再重复同一批对象。
 *
 * 覆盖：四个分区的存在与顺序、三条路径的高亮互斥、「最近访问」在概览页不渲染、
 * 最近访问单行 label 与「仍可读」过滤、待办徽标、移动端变体。
 */

import { describe, expect, it, beforeEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { Route, Routes, useLocation } from 'react-router-dom'

import HomeNav from './HomeNav'
import { renderProviders } from '@/test/render-providers'
import { server } from '@/test/msw'
import { RECENT_WORKSPACES_KEY } from '@/utils/recentWorkspaces'

function LocationProbe() {
  const loc = useLocation()
  return <span data-testid="location">{loc.pathname}{loc.search}{loc.hash}</span>
}

function renderNav(props: { mobile?: boolean } = {}, route = '/w') {
  return renderProviders(
    <Routes>
      <Route
        path="*"
        element={(
          <>
            <HomeNav {...props} />
            <LocationProbe />
          </>
        )}
      />
    </Routes>,
    { route },
  )
}

/** 条目所在的可选中 Menu 行（antd Menu 选中态落在 li 上） */
function menuRow(testid: string): HTMLElement | null {
  return screen.getByTestId(testid).closest('.ant-menu-item') as HTMLElement | null
}

const zeroSummary = {
  workspace_count: 1,
  team_count: 0,
  pending: { change_requests: 0, issues: 0, link_requests: 0, doc_review_due: 0, total: 0 },
  partial: false,
}

describe('HomeNav', () => {
  beforeEach(() => {
    window.localStorage.clear()
    server.use(http.get('/api/v1/home/summary', () => HttpResponse.json(zeroSummary)))
  })

  it('rail 只有四项：首页 / 全部工作区 / 全部团队 / 最近访问（需求 0206 C4）', async () => {
    server.use(http.get('/api/v1/accounts/preferences/favorite-views', () => HttpResponse.json([{
      view_id: 7, name: '本周待办', view_type: 'grid', is_default: false, visibility: 'table',
      filter_count: 0, sort_count: 0, table_id: 100, table_name: '任务', workspace_id: 10,
      workspace_name: '测试工作区', updated_at: null,
    }])))
    window.localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify([
      { wid: '10', path: '/w/10/tables', ts: Date.now() - 60_000 },
    ]))
    renderNav()

    const nav = await screen.findByTestId('sider-home')
    expect(nav).toHaveAttribute('aria-label', '主页导航')
    expect(within(nav).getByTestId('home-nav-home')).toHaveTextContent('首页')
    expect(within(nav).getByTestId('home-nav-all')).toHaveTextContent('全部工作区')
    expect(within(nav).getByTestId('home-nav-teams')).toHaveTextContent('全部团队')
    expect(await within(nav).findByTestId('home-nav-recent-10')).toBeVisible()

    // 0206 C4：这些清单/聚合入口已迁到内容区，rail 不再渲染
    expect(within(nav).queryByTestId('home-nav-ws-10')).toBeNull()
    expect(within(nav).queryByTestId('home-nav-pinned-10')).toBeNull()
    expect(within(nav).queryByTestId('home-nav-team-500')).toBeNull()
    expect(within(nav).queryByTestId('home-nav-views')).toBeNull()
    expect(within(nav).queryByText('我的工作区')).toBeNull()
    expect(within(nav).queryByText('我的团队')).toBeNull()
    expect(within(nav).queryByText('收藏工作区')).toBeNull()
  })

  it('/home 高亮「首页」，不同时高亮列表项', async () => {
    renderNav({}, '/home')
    await waitFor(() => expect(menuRow('home-nav-home')).toHaveClass('ant-menu-item-selected'))
    expect(menuRow('home-nav-all')).not.toHaveClass('ant-menu-item-selected')
    expect(menuRow('home-nav-teams')).not.toHaveClass('ant-menu-item-selected')
  })

  // 需求 0208 C2：antd Menu 只用 class 表达选中态，AT 读不到「当前页」——
  // 三个入口各自在 label 上补 aria-current，且同一时刻只有一项带它。
  it('当前入口带 aria-current="page"，其余入口不带（需求 0208 C2）', async () => {
    renderNav({}, '/w')

    await waitFor(() => expect(screen.getByTestId('home-nav-all')).toHaveAttribute('aria-current', 'page'))
    expect(screen.getByTestId('home-nav-home')).not.toHaveAttribute('aria-current')
    expect(screen.getByTestId('home-nav-teams')).not.toHaveAttribute('aria-current')
  })

  it('/teams 时「全部团队」带 aria-current（需求 0208 C2）', async () => {
    renderNav({}, '/teams')
    await waitFor(() => expect(screen.getByTestId('home-nav-teams')).toHaveAttribute('aria-current', 'page'))
    expect(screen.getByTestId('home-nav-all')).not.toHaveAttribute('aria-current')
  })

  it('/w 高亮「全部工作区」', async () => {
    renderNav({}, '/w')
    await waitFor(() => expect(menuRow('home-nav-all')).toHaveClass('ant-menu-item-selected'))
  })

  it('/teams 高亮「全部团队」', async () => {
    renderNav({}, '/teams')
    await waitFor(() => expect(menuRow('home-nav-teams')).toHaveClass('ant-menu-item-selected'))
  })

  it('/teams/:tid 也归属于「全部团队」层级（页面自身页签表达具体团队）', async () => {
    renderNav({}, '/teams/500?section=members')
    await waitFor(() => expect(menuRow('home-nav-teams')).toHaveClass('ant-menu-item-selected'))
  })

  it('点「全部团队」跳到 /teams 团队列表页（0206 C3 新增的列表层）', async () => {
    const user = userEvent.setup()
    renderNav()

    await user.click(await screen.findByTestId('home-nav-teams'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/teams'))
  })

  it('概览页（/home）不渲染「最近访问」——该块已由概览页自身承担（0206 C4）', async () => {
    window.localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify([
      { wid: '10', path: '/w/10/tables', ts: Date.now() - 60_000 },
    ]))
    renderNav({}, '/home')

    expect(await screen.findByTestId('home-nav-home')).toBeVisible()
    expect(screen.queryByText('最近访问')).toBeNull()
    expect(screen.queryByTestId('home-nav-recent-10')).toBeNull()
  })

  it('非概览页渲染「最近访问」（rail 承担跨工作区直达）', async () => {
    window.localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify([
      { wid: '10', path: '/w/10/tables', ts: Date.now() - 60_000 },
    ]))
    renderNav({}, '/w')

    expect(await screen.findByTestId('home-nav-recent-10')).toBeVisible()
  })

  it('最近访问为单行 label：名称 + 相对时间，并有完整 title 提示', async () => {
    window.localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify([
      { wid: '10', path: '/w/10/tables', ts: Date.now() - 60_000 },
    ]))
    renderNav()

    const item = await screen.findByTestId('home-nav-recent-10')
    // 单行结构：名称与相对时间同层（不再嵌套 block 双行，避免被 40px 行高裁掉）
    expect(item).toHaveClass('cn-home-nav-row')
    expect(item.querySelector('.cn-home-nav-row-name')).toHaveTextContent('测试工作区')
    expect(item.querySelector('.cn-home-nav-row-hint')).not.toBeEmptyDOMElement()
    expect(item).toHaveAttribute('title')
    expect(item.getAttribute('title')).toContain('测试工作区')
  })

  it('最近访问只展示仍可读的工作区（已移除的工作区自动隐去）', async () => {
    window.localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify([
      { wid: '10', path: '/w/10/tables', ts: Date.now() - 60_000 },
      { wid: '404', path: '/w/404/tables', ts: Date.now() - 120_000 },
    ]))
    renderNav()

    expect(await screen.findByTestId('home-nav-recent-10')).toBeVisible()
    expect(screen.queryByTestId('home-nav-recent-404')).toBeNull()
  })

  it('没有最近访问时不渲染「最近访问」分组', async () => {
    renderNav()

    expect(await screen.findByTestId('home-nav-all')).toBeVisible()
    expect(screen.queryByText('最近访问')).toBeNull()
  })

  it('当前项选中态：主页 /w 高亮全部工作区', async () => {
    renderNav({}, '/w')

    await waitFor(() => expect(menuRow('home-nav-all')).toHaveClass('ant-menu-item-selected'))
  })

  it('点击最近访问跳到上次所在模块，点击全部工作区回到 /w', async () => {
    window.localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify([
      { wid: '10', path: '/w/10/tables', ts: Date.now() - 60_000 },
    ]))
    renderNav({}, '/teams/500')

    await userEvent.click(await screen.findByTestId('home-nav-recent-10'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w/10/tables'))

    await userEvent.click(screen.getByTestId('home-nav-all'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w'))
  })

  it('移动端变体：只加上抽屉内边距，内容与桌面一致', async () => {
    renderNav({ mobile: true })

    const nav = await screen.findByTestId('sider-home')
    expect(nav).toHaveClass('cn-home-nav-mobile')
    // 内容与桌面一致：四个分区同样渲染（0206 C4 起不再有团队清单）
    expect(screen.getByTestId('home-nav-home')).toBeVisible()
    expect(screen.getByTestId('home-nav-all')).toBeVisible()
    expect(screen.getByTestId('home-nav-teams')).toBeVisible()
  })
  it('有待办时在「首页」右侧显示聚合徽标，并带分解提示（ADR 0160 P2）', async () => {
    server.use(http.get('/api/v1/home/summary', () => HttpResponse.json({
      workspace_count: 1,
      team_count: 0,
      pending: { change_requests: 2, issues: 3, link_requests: 1, doc_review_due: 4, total: 10 },
      partial: false,
    })))
    renderNav()

    const badge = await screen.findByTestId('home-nav-pending')
    expect(badge).toHaveTextContent('10')
    expect(badge).toHaveAttribute(
      'title',
      '待我处理：修改申请 2 · 问题 3 · 待审链接 1 · 待复审文档 4',
    )
  })

  it('没有待办时不渲染徽标（不占位、不显示 0）', async () => {
    renderNav()

    expect(await screen.findByTestId('home-nav-home')).toBeVisible()
    expect(screen.queryByTestId('home-nav-pending')).toBeNull()
  })

  it('聚合接口失败时静默隐藏徽标，其余入口仍可用', async () => {
    server.use(http.get('/api/v1/home/summary', () => new HttpResponse(null, { status: 500 })))
    renderNav()

    expect(await screen.findByTestId('home-nav-home')).toBeVisible()
    expect(screen.getByTestId('location')).toHaveTextContent('/w')
    expect(screen.queryByTestId('home-nav-pending')).toBeNull()
  })
})
