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
import { screen, waitFor } from '@testing-library/react'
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
