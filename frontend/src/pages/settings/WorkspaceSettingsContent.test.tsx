/**
 * WorkspaceSettingsContent 组件测试 —— 覆盖删除工作区后的路由跳转行为。
 *
 * 验收：
 *   删除工作区成功后，应自动 navigate('/w', { replace: true }) 回到工作区列表。
 *
 * 追加覆盖：Tab 切换与统计渲染 / 保存设置成功-失败-校验拦截 /
 * 成员管理（三区布局 / 添加成员 / 修改角色 / 移除成员）/ 编辑权限开关 /
 * viewer 只读权限分支 / editor 只读边界（管理操作收敛为 owner）。
 */

import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { act, screen, waitFor, fireEvent, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { within } from '@testing-library/react'
import WorkspaceSettingsContent from './WorkspaceSettingsContent'
import { createTestQueryClient } from '@/test/render-providers'
import { server } from '@/test/msw'
import { ThemeProvider } from '@/theme/ThemeProvider'
import { useAuthStore } from '@/store/auth'
import { workspaceApi } from '@/api'
import type { ResponsiveState } from '@/hooks/useResponsive'

// 可控 useResponsive mock：默认桌面端，移动端用例在内部切换（验证统计卡片与保存按钮布局）
let responsiveState: ResponsiveState = {
  deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
  width: 1280, height: 800,
}
vi.mock('@/hooks/useResponsive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
  return { ...actual, useResponsive: () => responsiveState }
})

/** Location 探针 —— 读取当前 pathname 供断言跳转 */
function LocationProbe() {
  const loc = useLocation()
  return <span data-testid="location">{loc.pathname}</span>
}

const WID = '10'

function setupWorkspaceHandlers() {
  server.use(
    http.get('/api/v1/workspaces/:wid', () =>
      HttpResponse.json({
        id: 10, name: '测试', description: '', visibility: 'member', tags: [],
        allow_edit: true, created_by_id: 1, created_at: '', updated_at: '',
        owner: { id: 1, username: 'alice', nickname: null },
        table_count: 0, member_count: 1, view_count: 0, total_rows: 0,
        current_user_role: 'owner',
      }),
    ),
    http.get('/api/v1/workspaces/:wid/members', () =>
      HttpResponse.json([
        {
          id: 1, workspace_id: 10, user_id: 1, role: 'owner', pinned: false,
          user: { id: 1, username: 'alice', nickname: null, email: null }
        },
      ]),
    ),
    http.get('/api/v1/workspaces/:wid/members/candidates', () =>
      HttpResponse.json({ results: [] }),
    ),
  )
}

describe('WorkspaceSettingsContent 删除路由跳转', () => {
  beforeEach(() => {
    setupWorkspaceHandlers()
    useAuthStore.setState({
      user: { id: 1, username: 'alice', email: null, role: 'system_admin', is_active: true },
      token: 'fake-token', loading: false,
    })
  })

  it('owner 删除工作区成功后 navigate 到 /w', async () => {
    const removeSpy = vi.spyOn(workspaceApi, 'remove').mockResolvedValue(undefined as never)
    const queryClient = createTestQueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <MemoryRouter
            future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
            initialEntries={[`/w/${WID}/settings`]}
          >
            <Routes>
              <Route path="/w" element={<LocationProbe />} />
              <Route path="/w/:wid/settings" element={<WorkspaceSettingsContent wid={WID} />} />
            </Routes>
          </MemoryRouter>
        </ThemeProvider>
      </QueryClientProvider>,
    )

    // 等待常规设置 Tab 出现（危险操作区已固定到内容底部）
    await waitFor(() => expect(screen.getByText('常规设置')).toBeVisible())
    await waitFor(() => expect(screen.getByText('危险操作')).toBeVisible())

    // 点击删除按钮触发 Popconfirm
    const deleteBtn = screen.getByRole('button', { name: /删除工作区/ })
    fireEvent.click(deleteBtn)

    // 等待 Popconfirm overlay
    await waitFor(() => {
      expect(document.querySelector('.ant-popconfirm')).not.toBeNull()
    }, { timeout: 5000 })

    // 点击确认按钮（okType='danger'）
    const confirmBtn = document.querySelector('.ant-popconfirm .ant-btn-dangerous, .ant-popconfirm .ant-btn-primary')!
    fireEvent.click(confirmBtn)

    // 等删除 mutation 被调用
    await waitFor(() => expect(removeSpy).toHaveBeenCalledWith(WID), { timeout: 5000 })

    // navigate 执行后 LocationProbe 应渲染
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/w')
    }, { timeout: 5000 })

    removeSpy.mockRestore()
  })
})

// ─────────────── Tab 渲染 / 保存 / 成员管理 / 权限分支 ───────────────

/** 成员 fixtures：owner（当前用户 alice）+ editor（carol） */
const MEMBERS = [
  {
    id: 1, workspace_id: 10, user_id: 1, role: 'owner', pinned: false,
    user: { id: 1, username: 'alice', nickname: null, email: 'alice@example.com' }
  },
  {
    id: 3, workspace_id: 10, user_id: 5, role: 'editor', pinned: false,
    user: { id: 5, username: 'carol', nickname: null, email: null }
  },
]

/** 按角色渲染设置内容（能力位 `/capabilities` 决定权限分支，detail 角色仅作展示回退） */
function renderContent(
  role: 'owner' | 'editor' | 'viewer' | 'team_admin' = 'owner',
  detailOverrides: Record<string, unknown> = {},
) {
  server.use(
    http.get('/api/v1/workspaces/10', () =>
      HttpResponse.json({
        id: 10, name: '测试', description: '', visibility: 'member', tags: ['研发'],
        allow_edit: true, created_by_id: 1, created_at: '2026-01-01T00:00:00Z', updated_at: '',
        owner: { id: 1, username: 'alice', nickname: null },
        table_count: 3, member_count: 2, view_count: 2, total_rows: 120,
        document_count: 8,
        current_user_role: role === 'team_admin' ? null : role,
        ...detailOverrides,
      })),
    // 能力位（ADR 0153）：门控唯一来源，与 detail.current_user_role 同步
    http.get('/api/v1/workspaces/10/capabilities', () =>
      HttpResponse.json(
        role === 'owner'
          ? {
            data_role: 'owner', team_role: null, sources: { data: 'workspace_member:owner' },
            capabilities: ['READ', 'WRITE', 'EXPORT', 'EDIT_SETTINGS', 'MANAGE_MEMBERS', 'RESTORE', 'DELETE_WORKSPACE', 'MANAGE_LINKS', 'MANAGE_ACCESS', 'TRANSFER_OWNERSHIP', 'WIDEN_ACCESS'],
          }
          : role === 'team_admin'
            ? {
              data_role: null, team_role: 'admin', sources: { manage: 'team_admin' },
              capabilities: ['EDIT_SETTINGS', 'MANAGE_MEMBERS'],
            }
          : role === 'editor'
            ? {
              data_role: 'editor', team_role: null, sources: { data: 'workspace_member:editor' },
              capabilities: ['READ', 'WRITE', 'EXPORT'],
            }
            : {
              data_role: 'viewer', team_role: null, sources: { data: 'workspace_member:viewer' },
              capabilities: ['READ'],
            },
      )),
    http.get('/api/v1/workspaces/10/members', () => HttpResponse.json(MEMBERS)),
    http.get('/api/v1/workspaces/10/members/candidates', () =>
      HttpResponse.json({ results: [{ id: 9, username: 'eve', email: 'eve@example.com' }] })),
  )
  const queryClient = createTestQueryClient()
  useAuthStore.setState({
    user: { id: 1, username: 'alice', email: null, role: 'system_admin', is_active: true },
    token: 'fake-token', loading: false,
  })
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MemoryRouter
          future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
          initialEntries={[`/w/${WID}/settings`]}
        >
          <Routes>
            <Route path="/w" element={<LocationProbe />} />
            <Route path="/w/:wid/settings" element={<WorkspaceSettingsContent wid={WID} />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
  return { ...utils, queryClient }
}

/** 等待工作区详情加载完成 —— 表单回填后才会解除禁用，避免用例与查询竞态 */
async function waitDetailLoaded() {
  await screen.findByDisplayValue('测试')
}

describe('WorkspaceSettingsContent 常规设置与保存', () => {
  it('修改名称后保存发起 PATCH 并提示设置已保存', async () => {
    let patched: Record<string, unknown> | undefined
    server.use(
      http.patch('/api/v1/workspaces/10', async ({ request }) => {
        patched = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 10 })
      }),
    )
    renderContent()
    await waitDetailLoaded()

    const nameInput = screen.getByLabelText('工作区名称') as HTMLInputElement
    expect(nameInput.value).toBe('测试')

    const user = userEvent.setup()
    await user.clear(nameInput)
    await user.type(nameInput, '新名称')
    await user.click(screen.getByRole('button', { name: '保存设置' }))

    expect(await screen.findByText('设置已保存')).toBeInTheDocument()
    expect(patched).toMatchObject({ name: '新名称' })
  })

  it('invalidate 重新取数不会冲掉未保存的输入（同一工作区内 detail 刷新不重置表单）', async () => {
    // 回归：本页有多处 invalidate('workspace-detail')（保存 / 切编辑权限 / 加成员 / 改角色）。
    // 回填 effect 曾依赖 `detail` 对象引用 → 每次 invalidate 都整体重置表单，
    // 用户正在编辑但未保存的字段被静默丢弃（与 2026-12-05 数据同步抽屉的 flaky 同源）。
    const { queryClient } = renderContent()
    await waitDetailLoaded()

    const nameInput = screen.getByLabelText('工作区名称') as HTMLInputElement
    const user = userEvent.setup()
    await user.clear(nameInput)
    await user.type(nameInput, '尚未保存的名称')

    // 触发一次 detail 重新取数（等价于「切了编辑权限开关」后的 invalidate）
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['workspace-detail', 10] })
    })

    // 关键断言：未保存的输入仍在（旧实现会变回服务端值「测试」）
    expect((screen.getByLabelText('工作区名称') as HTMLInputElement).value).toBe('尚未保存的名称')
  })

  it('选择「所属团队」后保存会把 team_id 写进 PATCH（回归：字段必须真的进入表单值）', async () => {
    // 回归：team_id 的 Form.Item 里除了 Select 还并列了「新建团队」按钮与空态提示，
    // 带 name 的 Form.Item 要求单一子元素，多子元素时 antd 不注入 value/onChange ——
    // 结果选择值不进入表单，PATCH 永远发 team_id: null，界面却提示「设置已保存」。
    let patched: Record<string, unknown> | undefined
    server.use(
      http.get('/api/v1/teams', () => HttpResponse.json([
        {
          id: 7, name: '研发部', slug: 'rd', description: '', policy: {},
          created_at: '', updated_at: '', current_user_role: 'owner',
          workspace_count: 0, member_count: 1,
        },
      ])),
      http.patch('/api/v1/workspaces/10', async ({ request }) => {
        patched = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 10 })
      }),
    )
    renderContent('owner', { team_id: null })
    await waitDetailLoaded()

    const select = await screen.findByTestId('ws-settings-team-select')
    await waitFor(() => expect(select.className).not.toContain('ant-select-disabled'))
    fireEvent.mouseDown(within(select).getByRole('combobox'))
    fireEvent.click(await screen.findByTitle('研发部'))
    await waitFor(() => expect(select.textContent).toContain('研发部'))

    await userEvent.setup().click(screen.getByRole('button', { name: '保存设置' }))

    expect(await screen.findByText('设置已保存')).toBeInTheDocument()
    expect(patched).toMatchObject({ team_id: 7 })
  })

  it('保存失败时提示后端错误信息', async () => {
    server.use(
      http.patch('/api/v1/workspaces/10', () =>
        HttpResponse.json({ detail: '名称与已有工作区重复' }, { status: 409 })),
    )
    renderContent()
    await waitDetailLoaded()

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))

    expect(await screen.findByText('名称与已有工作区重复')).toBeInTheDocument()
  })

  it('名称清空后保存被必填校验拦截且不发起 PATCH', async () => {
    let patchCount = 0
    server.use(
      http.patch('/api/v1/workspaces/10', () => {
        patchCount += 1
        return HttpResponse.json({ id: 10 })
      }),
    )
    renderContent()
    await waitDetailLoaded()

    const nameInput = screen.getByLabelText('工作区名称')
    const user = userEvent.setup()
    await user.clear(nameInput)
    await user.click(screen.getByRole('button', { name: '保存设置' }))

    expect(await screen.findByText('请输入名称')).toBeInTheDocument()
    // 等一拍确认没有发起 PATCH
    await waitFor(() => expect(patchCount).toBe(0))
  })
})

describe('WorkspaceSettingsContent 常规设置信息区', () => {
  it('常规设置不再渲染角色信息与工作区信息（已并入统计页），owner 可见危险操作区', async () => {
    renderContent('owner')
    await waitDetailLoaded()

    expect(screen.getByText('危险操作')).toBeInTheDocument()
    expect(screen.queryByText('角色信息')).not.toBeInTheDocument()
    expect(screen.queryByText('工作区信息（只读）')).not.toBeInTheDocument()
  })

  it('危险操作区位于内容底部：提供转让所有权与删除工作区两项', async () => {
    renderContent('owner')
    await waitDetailLoaded()

    const danger = document.querySelector('.cn-ws-settings-danger')!
    expect(danger.parentElement).toHaveClass('cn-ws-basic-settings')
    expect(danger.parentElement?.lastElementChild).toBe(danger)
    expect(
      within(danger as HTMLElement).getByText('转让所有权', { selector: '.cn-ws-settings-danger-row-title' }),
    ).toBeInTheDocument()
    expect(within(danger as HTMLElement).getByText('删除此工作区')).toBeInTheDocument()

    // 转让入口复用所有权转让弹窗
    fireEvent.click(within(danger as HTMLElement).getByRole('button', { name: /转让所有权/ }))
    expect(await screen.findByText('转让工作区所有权')).toBeInTheDocument()
  })

  it('团队管理员（有管理面无数据面）不见危险操作区，不能放宽可见性 / 开启编辑', async () => {
    renderContent('team_admin', { visibility: 'private', allow_edit: false })
    await waitDetailLoaded()

    // D3：放宽可见性 / 变更团队 / 转让 / 删除均需 owner 能力位
    expect(screen.queryByText('危险操作')).not.toBeInTheDocument()
    expect(screen.getByTestId('ws-settings-team-select')).toHaveClass('ant-select-disabled')

    // 切到权限页：编辑权限由关到开需 WIDEN_ACCESS；成员管理能力仍保留（D4 不推翻）
    fireEvent.click(screen.getByText('权限管理'))
    expect(await screen.findByRole('switch')).toBeDisabled()
    expect(screen.getAllByRole('button', { name: /添加成员/ }).length).toBeGreaterThan(0)
    expect(screen.queryByText('仅所有者可管理成员与权限')).not.toBeInTheDocument()
  })
})

describe('WorkspaceSettingsContent 成员管理（owner）', () => {
  it('编辑权限开关切换后发起 allow_edit 更新', async () => {
    let patched: Record<string, unknown> | undefined
    server.use(
      http.patch('/api/v1/workspaces/10', async ({ request }) => {
        patched = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 10 })
      }),
    )
    renderContent('owner')
    await waitDetailLoaded()

    fireEvent.click(screen.getByText('权限管理'))
    const sw = await screen.findByRole('switch')
    expect(sw).toBeEnabled()

    fireEvent.click(sw)

    expect(await screen.findByText('编辑权限已更新')).toBeInTheDocument()
    expect(patched).toMatchObject({ allow_edit: false })
  })

  it('三区布局：编辑者/查看者分区卡片按角色展示成员', async () => {
    renderContent('owner')
    await waitDetailLoaded()

    fireEvent.click(screen.getByText('权限管理'))

    // carol（editor）在编辑者区，owner（alice）仅在所有者区卡片、不在分区成员表
    const carolCell = await screen.findByText('carol')
    const editorCard = carolCell.closest('.ant-card')!
    expect(editorCard.querySelector('.ant-card-head-title')!.textContent).toContain('编辑者（1）')
    expect(editorCard.textContent).not.toContain('alice')
    expect(screen.getByText('暂无查看者')).toBeInTheDocument()
    // 转让入口已收敛到常规设置危险操作区，权限管理页不再提供
    expect(screen.queryByRole('button', { name: /转\s*让\s*所\s*有\s*权/ })).not.toBeInTheDocument()
  })

  it('添加成员：从编辑者区打开弹窗，搜索选择候选用户后发起 POST 并提示已添加成员', async () => {
    let postBody: Record<string, unknown> | undefined
    server.use(
      http.post('/api/v1/workspaces/10/members', async ({ request }) => {
        postBody = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 9, role: 'editor' })
      }),
    )
    renderContent('owner')
    await waitDetailLoaded()

    fireEvent.click(screen.getByText('权限管理'))
    // 编辑者区与查看者区各有一个「添加成员」按钮，取第一个（编辑者区，默认角色 editor）
    const addBtns = await screen.findAllByRole('button', { name: /添\s*加\s*成\s*员/ })
    fireEvent.click(addBtns[0]!)

    // 添加成员弹窗打开（标题断言，避免与"添加成员"入口按钮重名）
    await waitFor(() => expect(document.querySelector('.ant-modal-title')).toHaveTextContent('添加成员'))
    // antd 6：Modal 内容容器类由 .ant-modal-content 改为 .ant-modal-container
    const modal = document.querySelector('.ant-modal-container') as HTMLElement
    const okBtn = within(modal).getByRole('button', { name: /^添\s*加$/ })
    expect(okBtn).toBeDisabled()

    // 弹窗内第一个 combobox 是用户搜索 Select；'eve' 同时命中 rc-select 的
    // aria-live 副本与选项 label 的 <strong>，用 selector 限定后者（点击后冒泡选中）
    fireEvent.mouseDown(within(modal).getAllByRole('combobox')[0]!)
    fireEvent.click(await screen.findByText('eve', { selector: 'strong' }))
    // 每次轮询重新查询按钮节点，避免 re-render 替换节点导致旧引用失真
    await waitFor(() => expect(within(modal).getByRole('button', { name: /^添\s*加$/ })).toBeEnabled())

    fireEvent.click(within(modal).getByRole('button', { name: /^添\s*加$/ }))

    expect(await screen.findByText('已添加成员')).toBeInTheDocument()
    expect(postBody).toMatchObject({ username: 'eve', role: 'editor' })
  })

  it('修改成员角色：下拉选择查看者后发起 PATCH 并提示角色已更新', async () => {
    let patched: Record<string, unknown> | undefined
    server.use(
      http.patch('/api/v1/workspaces/10/members/3', async ({ request }) => {
        patched = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 3, role: 'viewer' })
      }),
    )
    renderContent('owner')
    await waitDetailLoaded()

    fireEvent.click(screen.getByText('权限管理'))

    // 编辑者区 carol 的角色 Select —— owner 可管理；未开弹窗时它是唯一可访问的 combobox。
    // optionRender 把角色名包在内层 div（直接文本节点），需用 selector 下钻到该节点
    fireEvent.mouseDown(await screen.findByRole('combobox'))
    fireEvent.click(await screen.findByText('查看者', { selector: '.ant-select-item-option-content div' }))

    expect(await screen.findByText('角色已更新')).toBeInTheDocument()
    expect(patched).toMatchObject({ role: 'viewer' })
  })

  it('移除成员：Popconfirm 确认后发起 DELETE 并提示已移除成员', async () => {
    let deleteCalled = false
    server.use(
      http.delete('/api/v1/workspaces/10/members/3', () => {
        deleteCalled = true
        return HttpResponse.json({})
      }),
    )
    renderContent('owner')
    await waitDetailLoaded()

    fireEvent.click(screen.getByText('权限管理'))

    // carol 行的移除按钮（图标按钮，danger 样式）；限定成员表格，避免命中常规设置侧列的危险操作按钮
    const removeBtn = await waitFor(() => {
      const btn = document.querySelector('.ant-table button.ant-btn-dangerous')
      expect(btn).not.toBeNull()
      return btn as HTMLElement
    })
    fireEvent.click(removeBtn)

    // Popconfirm 确认
    await waitFor(() => expect(document.querySelector('.ant-popconfirm')).not.toBeNull())
    fireEvent.click(document.querySelector('.ant-popconfirm .ant-btn-primary')!)

    await waitFor(() => expect(deleteCalled).toBe(true))
    expect(await screen.findByText('已移除成员')).toBeInTheDocument()
  })
})

describe('WorkspaceSettingsContent 权限分支', () => {
  it('viewer：表单只读提示、无保存按钮、成员管理受限、无危险操作区', async () => {
    renderContent('viewer')

    // 常规设置 Tab：只读提示 + 无保存按钮
    expect(await screen.findByText(/您的角色（查看者）仅能查看设置，无法修改/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '保存设置' })).not.toBeInTheDocument()

    // 权限管理 Tab：提示无权管理、无添加成员按钮、角色为纯 Tag 展示
    fireEvent.click(screen.getByText('权限管理'))
    expect(await screen.findByText('仅所有者可管理成员与权限')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /添\s*加\s*成\s*员/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    const carolCell = await screen.findByText('carol')
    const editorCard = carolCell.closest('.ant-card')!
    expect(editorCard.querySelector('.ant-card-head-title')!.textContent).toContain('编辑者（1）')

    // 编辑权限开关禁用
    expect(screen.getByRole('switch')).toBeDisabled()

    // 常规设置不再承载角色信息（已并入统计页），无危险操作区
    expect(screen.queryByText('角色信息')).not.toBeInTheDocument()
    expect(screen.queryByText('危险操作')).not.toBeInTheDocument()
  })

  it('editor：只读（管理操作收敛为 owner），无保存/添加成员/危险操作入口', async () => {
    renderContent('editor')
    await waitDetailLoaded()

    // 常规设置：editor 不可编辑 → 无保存按钮；无危险操作区
    expect(screen.queryByRole('button', { name: '保存设置' })).not.toBeInTheDocument()
    expect(screen.queryByText('危险操作')).not.toBeInTheDocument()

    // 权限管理 Tab：无添加成员入口，角色 Tag 展示；owner 卡片无"转让所有权"
    fireEvent.click(screen.getByText('权限管理'))
    await screen.findByText('仅所有者可管理成员与权限')
    expect(screen.queryByRole('button', { name: /添\s*加\s*成\s*员/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /转\s*让\s*所\s*有\s*权/ })).not.toBeInTheDocument()
  })
})

describe('WorkspaceSettingsContent 移动端布局', () => {
  beforeEach(() => {
    responsiveState = {
      deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
      width: 390, height: 844,
    }
  })

  afterEach(() => {
    responsiveState = {
      deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
      width: 1280, height: 800,
    }
  })

  it('保存按钮整行', async () => {
    renderContent('owner')
    await waitDetailLoaded()

    // 窄屏保存按钮占满整行，避免右下角小按钮难点
    expect(screen.getByRole('button', { name: '保存设置' })).toHaveClass('ant-btn-block')
  })
})
