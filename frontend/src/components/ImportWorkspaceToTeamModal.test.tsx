/** 「迁入工作区」弹窗（ADR 0239 P1）—— 候选、预检、执行三条链路.
 *
 * 关键断言：
 * - 打开即拉候选，不带「已在目标团队」的项（后端已过滤，前端只展示）；
 * - 选中后必须展示预检警告（C7：迁入后团队成员可见范围要让人签字前看到）；
 * - 策略拦住模块时「迁入」按钮禁用并给出处理路径（I4：不静默裁剪）；
 * - 成功后回传工作区名，由父级失效 query。
 */

import { describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import ImportWorkspaceToTeamModal from './ImportWorkspaceToTeamModal'
import { renderProviders } from '@/test/render-providers'
import { mockTeam, server } from '@/test/msw'

function renderModal(overrides: Partial<React.ComponentProps<typeof ImportWorkspaceToTeamModal>> = {}) {
  const onCancel = vi.fn()
  const onImported = vi.fn()
  const onError = vi.fn()
  renderProviders(
    <ImportWorkspaceToTeamModal
      open
      teamId={mockTeam.id}
      teamName={mockTeam.name}
      onCancel={onCancel}
      onImported={onImported}
      onError={onError}
      {...overrides}
    />,
  )
  return { onCancel, onImported, onError }
}

describe('ImportWorkspaceToTeamModal', () => {
  it('打开即列出候选工作区，并标注来源（个人 / 其他团队）', async () => {
    server.use(http.get('/api/v1/teams/:tid/imports/candidates', () => HttpResponse.json([
      {
        id: 999, name: '个人工作区', visibility: 'member', modules: ['tables', 'documents'],
        member_count: 2, team: null, updated_at: '2026-01-03T00:00:00Z',
      },
      {
        id: 1000, name: '源团队工作区', visibility: 'member', modules: ['tables'],
        member_count: 3, team: { id: 600, name: '源团队', slug: 'src' }, updated_at: '2026-01-02T00:00:00Z',
      },
    ])))
    renderModal()
    const list = await screen.findByTestId('team-import-candidates')
    expect(list).toHaveTextContent('个人工作区')
    expect(list).toHaveTextContent('源团队工作区')
    expect(screen.getByText('来自团队「源团队」')).toBeInTheDocument()
  })

  it('选中候选后展示预检警告（迁入后团队成员可见范围）', async () => {
    renderModal()
    const row = await screen.findByTestId('team-import-candidate-999')
    await userEvent.click(row)

    const preview = await screen.findByTestId('team-import-preview')
    expect(preview).toHaveTextContent('迁入影响')
    expect(screen.getByTestId('team-import-warnings')).toHaveTextContent('不会获得数据访问权限')
  })

  it('策略拦住模块时禁用迁入并给出处理路径', async () => {
    server.use(http.get('/api/v1/teams/:tid/imports/preview', () => HttpResponse.json({
      workspace: {
        id: 999, name: '个人工作区', visibility: 'member', modules: ['tables', 'documents'],
        member_count: 2, team: null, updated_at: '2026-01-03T00:00:00Z',
      },
      source_team: null,
      target_team: { id: mockTeam.id, name: mockTeam.name, slug: mockTeam.slug },
      modules_blocked: ['documents'],
      effective_read: { role: null, source: null },
      warnings: [],
    })))
    renderModal()
    await userEvent.click(await screen.findByTestId('team-import-candidate-999'))

    expect(await screen.findByTestId('team-import-blocked')).toHaveTextContent('文档')
    await waitFor(() => expect(screen.getByTestId('team-import-submit')).toBeDisabled())
  })

  it('确认迁入后把工作区名回传给父级', async () => {
    const { onImported } = renderModal()
    await userEvent.click(await screen.findByTestId('team-import-candidate-999'))
    await screen.findByTestId('team-import-preview')

    await userEvent.click(screen.getByTestId('team-import-submit'))
    await waitFor(() => expect(onImported).toHaveBeenCalledWith('个人工作区'))
  })

  it('候选为空时给出可解释的空态', async () => {
    server.use(http.get('/api/v1/teams/:tid/imports/candidates', () => HttpResponse.json([])))
    renderModal()
    expect(await screen.findByTestId('team-import-empty')).toHaveTextContent('没有可迁入的工作区')
  })

  it('候选按名称搜索时把关键字带给后端', async () => {
    let received = ''
    server.use(http.get('/api/v1/teams/:tid/imports/candidates', ({ request }) => {
      received = new URL(request.url).searchParams.get('q') ?? ''
      return HttpResponse.json([])
    }))
    renderModal()
    const input = await screen.findByPlaceholderText('按名称搜索我的工作区')
    await userEvent.type(input, '研发{enter}')
    await waitFor(() => expect(received).toBe('研发'))
  })
})
