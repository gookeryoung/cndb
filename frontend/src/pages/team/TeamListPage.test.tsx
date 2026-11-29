/** 团队列表页单测（需求 0206 C3）—— 「全部团队」的管理入口.
 *
 * 覆盖：
 * 1) 渲染本人所属团队列表（名称 / 我的角色 / 成员数 / 工作区数）；
 * 2) 点击团队行进入 `/teams/:tid`（详情页行为不变）；
 * 3) 无团队时空态 + 新建入口；
 * 4) `?create=1` 打开共享新建弹窗，且全站只有一份创建表单。
 *
 * 关键回归点：**本页不再 `<Navigate>` 到第一个团队**（0206 C3 之前 `/teams` 的行为）。
 */

import { describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes, useLocation } from 'react-router-dom'

import TeamListPage from './TeamListPage'
import { renderProviders } from '@/test/render-providers'
import { mockTeam, server } from '@/test/msw'

function LocationProbe() {
  const loc = useLocation()
  return <span data-testid="location">{loc.pathname}{loc.search}</span>
}

function renderList(route = '/teams') {
  return renderProviders(
    <Routes>
      <Route path="*" element={(
        <>
          <TeamListPage />
          <LocationProbe />
        </>
      )} />
    </Routes>,
    { route },
  )
}

const teamA = {
  ...mockTeam, id: 500, name: '研发部', slug: 'rd',
  current_user_role: 'owner', member_count: 3, workspace_count: 2, description: '核心研发',
}
const teamB = {
  ...mockTeam, id: 501, name: '市场部', slug: 'mkt',
  current_user_role: 'member', member_count: 5, workspace_count: 1, description: '',
}

describe('TeamListPage 团队列表', () => {
  it('渲染标题「全部团队」与本人所属团队列表（需求 0206 C3）', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([teamA, teamB])))
    renderList()

    expect(await screen.findByTestId('team-list-title')).toHaveTextContent('全部团队')
    const rowA = await screen.findByTestId('team-list-row-500')
    expect(rowA).toHaveTextContent('研发部')
    expect(rowA).toHaveTextContent('团队所有者')
    expect(rowA).toHaveTextContent('3 成员 · 2 工作区')
    expect(rowA).toHaveTextContent('核心研发')

    const rowB = screen.getByTestId('team-list-row-501')
    expect(rowB).toHaveTextContent('市场部')
    expect(rowB).toHaveTextContent('团队成员')
  })

  it('按管理面分组：可管理（owner/admin）与仅参与（member）（需求 0208 C4）', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([teamA, teamB])))
    renderList()

    const groupManageable = await screen.findByTestId('team-list-group-manageable')
    expect(groupManageable).toHaveTextContent('可管理')
    expect(within(groupManageable).getByTestId('team-list-row-500')).toBeInTheDocument()
    // owner 与 admin 同属「可管理」组
    expect(within(groupManageable).queryByTestId('team-list-row-501')).toBeNull()

    const groupMember = screen.getByTestId('team-list-group-member')
    expect(groupMember).toHaveTextContent('仅参与')
    expect(within(groupMember).getByTestId('team-list-row-501')).toBeInTheDocument()
  })

  it('角色筛选 chips 带计数，点击收窄列表，再点回到全部（需求 0208 C4）', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([teamA, teamB])))
    const user = userEvent.setup()
    renderList()

    const chipAll = await screen.findByTestId('team-list-role-chip-all')
    expect(chipAll).toHaveTextContent('2')
    expect(screen.getByTestId('team-list-role-chip-owner')).toHaveTextContent('1')
    expect(screen.getByTestId('team-list-role-chip-member')).toHaveTextContent('1')

    await user.click(screen.getByTestId('team-list-role-chip-owner'))
    await waitFor(() => expect(screen.queryByTestId('team-list-row-501')).toBeNull())
    expect(screen.getByTestId('team-list-row-500')).toBeInTheDocument()
    expect(screen.getByTestId('team-list-filtered-count')).toHaveTextContent('筛选出 1 / 2 个团队')
    // 再点同一 chip 回到全部
    await user.click(screen.getByTestId('team-list-role-chip-owner'))
    expect(await screen.findByTestId('team-list-row-501')).toBeInTheDocument()
  })

  it('搜索命中名称与描述，无命中时给清除筛选入口（需求 0208 C4）', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([teamA, teamB])))
    const user = userEvent.setup()
    renderList()

    const box = await screen.findByTestId('team-list-search')
    await user.type(box, '核心研发')
    await waitFor(() => expect(screen.queryByTestId('team-list-row-501')).toBeNull())
    expect(screen.getByTestId('team-list-row-500')).toBeInTheDocument()

    await user.clear(box)
    await user.type(box, '不存在的团队')
    expect(await screen.findByTestId('team-list-no-match')).toBeInTheDocument()
    await user.click(screen.getByTestId('team-list-clear-filter'))
    expect(await screen.findByTestId('team-list-row-500')).toBeInTheDocument()
  })

  it('行展开显示团队策略四项（默认工作区角色 / 模块 / 邀请 / 配额）（需求 0208 C4）', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([teamA])))
    const user = userEvent.setup()
    renderList()

    await user.click(await screen.findByTestId('team-list-expand-500'))
    const detail = await screen.findByTestId('team-list-detail-500')
    expect(detail).toHaveTextContent('默认工作区角色')
    expect(screen.getByTestId('team-list-detail-role-500')).toHaveTextContent('不可见')
    expect(screen.getByTestId('team-list-detail-modules-500')).toHaveTextContent('不限')
    expect(screen.getByTestId('team-list-detail-invite-500')).toHaveTextContent('仅管理员可邀请')
    expect(screen.getByTestId('team-list-detail-quota-500')).toHaveTextContent('跟随系统默认')
    // 详情内「打开团队」直达详情页
    await user.click(screen.getByTestId('team-list-enter-500'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/teams/500'))
  })

  it('展开详情里的「团队策略」直达 policy 分区（需求 0208 C4）', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([teamA])))
    const user = userEvent.setup()
    renderList()

    await user.click(await screen.findByTestId('team-list-expand-500'))
    await user.click(await screen.findByTestId('team-list-policy-500'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/teams/500?section=policy'))
  })

  it('分组可折叠（需求 0208 C4）', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([teamA])))
    const user = userEvent.setup()
    renderList()

    await screen.findByTestId('team-list-group-manageable')
    await user.click(screen.getByTestId('team-list-group-toggle-manageable'))
    await waitFor(() => expect(screen.queryByTestId('team-list-row-500')).toBeNull())
    await user.click(screen.getByTestId('team-list-group-toggle-manageable'))
    expect(await screen.findByTestId('team-list-row-500')).toBeInTheDocument()
  })

  it('不再重定向到第一个团队：列表页停在 /teams（0206 C3 关键回归）', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([teamA, teamB])))
    renderList()

    await screen.findByTestId('team-list-row-500')
    // 旧实现会 <Navigate to="/teams/500">；现在必须留在列表页
    expect(screen.getByTestId('location')).toHaveTextContent('/teams')
  })

  it('点击团队行进入团队详情页（详情页行为不变）', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([teamA, teamB])))
    const user = userEvent.setup()
    renderList()

    await user.click(await screen.findByTestId('team-list-row-501'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/teams/501'))
  })

  it('无团队时空态给解释 + 新建入口', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([])))
    renderList()

    expect(await screen.findByTestId('team-list-empty')).toBeVisible()
    expect(screen.getByTestId('team-list-empty-create')).toHaveTextContent('新建团队')
  })

  it('?create=1 打开共享新建弹窗，且全站只有一份创建表单（0204 C4）', async () => {
    server.use(http.get('/api/v1/teams', () => HttpResponse.json([teamA])))
    renderList('/teams?create=1')

    expect(await screen.findByTestId('create-team-modal')).toBeVisible()
    expect(screen.getAllByTestId('create-team-modal')).toHaveLength(1)
  })

  it('点工具栏「新建团队」打开同一弹窗并提交', async () => {
    server.use(
      http.get('/api/v1/teams', () => HttpResponse.json([teamA])),
      http.post('/api/v1/teams', async () => HttpResponse.json(
        { ...teamA, id: 900, name: '新部门', slug: 'new-dept' }, { status: 201 },
      )),
    )
    const user = userEvent.setup()
    renderList()

    await user.click(await screen.findByTestId('team-list-create'))
    await user.type(await screen.findByTestId('create-team-name'), '新部门')
    await user.click(screen.getByRole('button', { name: /^创\s*建$/ }))

    expect(await screen.findByText(/已创建团队/)).toBeInTheDocument()
  })
})
