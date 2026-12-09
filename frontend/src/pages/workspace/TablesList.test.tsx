/**
 * TablesList 页面组件测试 —— 工作区数据表列表.
 *
 * 覆盖：加载态 / 标题与列表渲染 / 空态 / 访问级别筛选 / 新建表成功回调 / 创建失败错误态
 * + 新建表表单校验（空名/超长截断）/ 编辑重命名 / 删除确认 / 复制表 /
 *   拥有者列渲染 / 筛选边界（owner 回退比对 / 各档位）/ 筛选空态 /
 *   API 建表入口.
 * 注：组件用 useParams 取 wid，必须包在 Routes 内渲染。
 */

import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest'
import { delay, http, HttpResponse } from 'msw'
import { Routes, Route, useLocation } from 'react-router-dom'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import TablesList from './TablesList'
import { renderProviders } from '@/test/render-providers'
import { server, mockUser } from '@/test/msw'
import type { TableSummary } from '@/api'
import type { ResponsiveState } from '@/hooks/useResponsive'

/** dnd-kit mock 共享状态：DndContext 挂载时捕获 onDragEnd，用例直接驱动拖拽完成回调
 *  （jsdom 无布局，碰撞检测永远命中不到 over，指针/键盘拖拽都无法走完真实链路） */
const dnd = vi.hoisted(() => ({
  dragEnd: null as ((event: { active: { id: unknown }; over: { id: unknown } | null }) => void) | null,
}))

vi.mock('@dnd-kit/core', () => ({
  DndContext: ({ children, onDragEnd }: { children: ReactNode; onDragEnd?: (e: unknown) => void }) => {
    dnd.dragEnd = onDragEnd ?? null
    return <>{children}</>
  },
  closestCenter: () => null,
  PointerSensor: class { },
  TouchSensor: class { },
  KeyboardSensor: class { },
  useSensor: () => ({}),
  useSensors: (...sensors: unknown[]) => sensors,
}))

vi.mock('@dnd-kit/sortable', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual, // 保留 arrayMove / verticalListSortingStrategy 真实现
    SortableContext: ({ children }: { children: ReactNode }) => <>{children}</>,
    useSortable: () => ({
      attributes: {},
      listeners: {},
      setNodeRef: () => { },
      setActivatorNodeRef: () => { },
      transform: null,
      transition: undefined,
      isDragging: false,
    }),
  }
})

// 可控 useResponsive mock：默认桌面端，移动端用例在 beforeEach 中切换
let responsiveState: ResponsiveState = {
  deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
  width: 1280, height: 800,
}
vi.mock('@/hooks/useResponsive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
  return { ...actual, useResponsive: () => responsiveState }
})

// 用例间复位视口：移动端用例会改变模块级状态，否则后续用例仍按移动端渲染
afterEach(() => {
  responsiveState = {
    deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
    width: 1280, height: 800,
  }
})

/** 访问级别 chips（需求 0228 C4：Segmented → chips）：按可访问名称取按钮，不受计数文本影响 */
function accessChip(label: string): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(`^${label}`) })
}

/** 位置探针：pathname + search（含 focus 等查询参数，便于断言深链） */
function LocationProbe() {
  const loc = useLocation()
  return <span data-testid="location">{`${loc.pathname}${loc.search}`}</span>
}

const WORKSPACE = {
  id: 10, name: '研发部工作区', description: '团队数据表', visibility: 'member', tags: [],
  allow_edit: true, created_by_id: 1, created_at: '', updated_at: '',
  owner: { id: 1, username: 'alice', nickname: null },
  table_count: 1, member_count: 1, view_count: 0, total_rows: 0,
  current_user_role: 'owner',
}

/** 两张不同访问级别的表（用于筛选用例） */
const TWO_TABLES: TableSummary[] = [
  { id: 100, name: '我方表', record_count: 1, field_count: 2, view_count: 1, my_access: 'owner' },
  { id: 101, name: '只读表', record_count: 0, field_count: 1, view_count: 0, my_access: 'read' },
]

function renderPage() {
  return renderProviders(
    <Routes>
      <Route path="/w/:wid/tables" element={<TablesList />} />
      <Route path="/w/:wid/tables/:tid" element={<LocationProbe />} />
      <Route path="/w/:wid/settings" element={<LocationProbe />} />
    </Routes>,
    { route: '/w/10/tables' },
  )
}

function setupWorkspace() {
  server.use(
    http.get('/api/v1/workspaces/10', () => HttpResponse.json(WORKSPACE)),
    // 行 hover 预取（onRow onMouseEnter → prefetchTable）会请求表详情，
    // 行操作用例（更多菜单等）必然触发，这里统一兜底避免 MSW unhandled 报错
    http.get('/api/v1/workspaces/10/tables/:tid', ({ params }) =>
      HttpResponse.json({ id: Number(params.tid), name: '客户表', description: '' })),
    // 表分组：默认无分组（用例内按需覆盖）
    http.get('/api/v1/workspaces/10/table-groups', () => HttpResponse.json([])),
  )
}

/** 版式用例的夹具：五张表覆盖四档访问级别（owner / write / read / 回退比对） */
const CHIP_TABLES: TableSummary[] = [
  { id: 1, name: '甲表', record_count: 0, field_count: 0, view_count: 0, my_access: 'owner' },
  { id: 2, name: '乙表', record_count: 0, field_count: 0, view_count: 0, my_access: 'write' },
  { id: 3, name: '丙表', record_count: 0, field_count: 0, view_count: 0, my_access: 'read' },
  { id: 4, name: '丁表', record_count: 0, field_count: 0, view_count: 0, owner: { id: 1, username: 'alice' } },
  { id: 5, name: '戊表', record_count: 0, field_count: 0, view_count: 0, owner: { id: 2, username: 'bob' } },
]

describe('TablesList 页面版式（需求 0228）', () => {
  /** 已登录渲染：owner 回退比对（my_access 缺失时比对 owner.id）需要 user */
  function renderPageAsUser() {
    return renderProviders(
      <Routes>
        <Route path="/w/:wid/tables" element={<TablesList />} />
        <Route path="/w/:wid/tables/:tid" element={<LocationProbe />} />
      </Routes>,
      { route: '/w/10/tables', initialAuth: { user: mockUser, token: 'fake-token' } },
    )
  }

  it('页面根是 .cn-page + .cn-list-panel，且无内联 padding', async () => {
    setupWorkspace()
    renderPage()

    const page = await screen.findByTestId('tables-page')
    expect(page.className).toContain('cn-page')
    expect(page.getAttribute('style')).toBeNull()
    const panel = screen.getByTestId('tables-list-panel')
    expect(panel.className).toContain('cn-list-panel')
    // 面板包住工具行与列表（与全部工作区 / 全部团队同一把尺）
    expect(panel.contains(screen.getByTestId('tables-toolbar'))).toBe(true)
  })

  it('页头只留导入与主操作新建表：API 抓取 / 外部链接入口已移除', async () => {
    setupWorkspace()
    renderPage()
    await screen.findByTestId('tables-page')

    // 工作区元信息是异步 query，等标题从兜底文案变成真实工作区名
    await waitFor(() =>
      expect(document.querySelector('.cn-page-head-title')).toHaveTextContent('研发部工作区 · 数据表'))
    const head = document.querySelector('.cn-page-head') as HTMLElement
    const actions = head.querySelector('.cn-page-head-actions') as HTMLElement
    expect(actions).not.toBeNull()
    // 两个入口都在页头操作区，且顺序为「新建表 → 导入建表」
    const ids = ['table-create-entry', 'tables-import-entry']
    for (const id of ids) {
      expect(actions.querySelector(`[data-testid="${id}"]`)).not.toBeNull()
    }
    const buttons = Array.from(actions.querySelectorAll('button[data-testid]'))
    expect(buttons.map(b => b.getAttribute('data-testid'))).toEqual(['table-create-entry', 'tables-import-entry'])
    expect(screen.getByTestId('tables-import-entry')).toHaveTextContent('导入建表')
    // 简化设计：API 抓取与外部链接入口及其功能整体移除（页头与工具行都不再出现）
    expect(actions.querySelector('[data-testid="api-import-entry"]')).toBeNull()
    expect(actions.querySelector('[data-testid="workspace-links-entry"]')).toBeNull()
    expect(screen.queryByText('API 抓取 · 自动建表')).not.toBeInTheDocument()
    // 面板控制行不承载这些动作
    for (const id of ids) {
      expect(screen.getByTestId('tables-toolbar').querySelector(`[data-testid="${id}"]`)).toBeNull()
    }
  })

  it('搜索框与访问级别 chips、分组显示同处一行（同一控制行）', async () => {
    setupWorkspace()
    renderPage()
    await screen.findByTestId('tables-page')

    const toolbar = screen.getByTestId('tables-toolbar')
    // 同一容器：搜索、分组显示、chips、计数都在控制行里，不再拆成两行
    // （垂直对齐由 `.cn-tables-toolbar` 的 align-items: center + 清掉 chips 的段间
    //  外边距保证，jsdom 不加载样式表，此处只断言结构归属）
    expect(toolbar.querySelector('[data-testid="tables-search"]')).not.toBeNull()
    expect(toolbar.querySelector('[data-testid="tables-group-toggle"]')).not.toBeNull()
    expect(toolbar.contains(screen.getByRole('group', { name: '按我的访问级别筛选' }))).toBe(true)
    expect(toolbar.querySelector('[data-testid="tables-count"]')).not.toBeNull()
    // 搜索框在 chips 之前：从左到右「搜索 → 分组显示 → 筛选档位 → 计数」
    const search = toolbar.querySelector('[data-testid="tables-search"]') as HTMLElement
    const chips = toolbar.querySelector('.cn-ws-team-chips') as HTMLElement
    expect(search.compareDocumentPosition(chips) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('访问级别从 Segmented 改为带计数的 chips（需求 0228 C4）', async () => {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(CHIP_TABLES)))
    renderPageAsUser()

    await screen.findByText('共 5 / 5 张表')
    const chips = screen.getByRole('group', { name: '按我的访问级别筛选' })
    expect(within(chips).getByTestId('tables-access-chip-all')).toHaveTextContent('5')
    // owner: 甲表 + 丁表（回退比对）＝2；write: 甲/乙＝2；read: 甲/乙/丙＝3
    expect(within(chips).getByTestId('tables-access-chip-owner')).toHaveTextContent('2')
    expect(within(chips).getByTestId('tables-access-chip-write')).toHaveTextContent('2')
    expect(within(chips).getByTestId('tables-access-chip-read')).toHaveTextContent('3')
    // 单选互斥：当前档位带 aria-pressed
    expect(within(chips).getByTestId('tables-access-chip-all')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(chips).getByTestId('tables-access-chip-owner'))
    expect(within(chips).getByTestId('tables-access-chip-owner')).toHaveAttribute('aria-pressed', 'true')
    expect(within(chips).getByTestId('tables-access-chip-all')).toHaveAttribute('aria-pressed', 'false')
  })

  it('搜索匹配表名与描述，零命中给「清除筛选」出口（需求 0228 C5）', async () => {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json([
      { ...TWO_TABLES[0], description: '客户主数据' },
      { ...TWO_TABLES[1], description: '归档只读' },
    ])))
    renderPage()

    const search = await screen.findByTestId('tables-search')
    // 匹配名称
    fireEvent.change(search, { target: { value: '我方' } })
    expect(await screen.findByText('共 1 / 2 张表')).toBeInTheDocument()
    // 匹配描述（大小写不敏感）
    fireEvent.change(search, { target: { value: '归档' } })
    expect(await screen.findByText('共 1 / 2 张表')).toBeInTheDocument()
    expect(screen.getByText('只读表')).toBeInTheDocument()

    // 零命中：空态 + 清除筛选
    fireEvent.change(search, { target: { value: '不存在的表名' } })
    expect(await screen.findByText('当前筛选条件下没有表')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('tables-clear-filters'))
    expect(await screen.findByText('共 2 / 2 张表')).toBeInTheDocument()
    expect(screen.getByTestId('tables-search')).toHaveValue('')
  })

  it('列口径收敛：拥有者/我的角色合并、记录·字段·成员合成「结构」（需求 0228 C8）', async () => {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json([
      { ...TWO_TABLES[0], owner: { id: 1, username: 'alice' }, member_count: 3 },
    ])))
    renderPageAsUser()

    const table = await screen.findByRole('table')
    await waitFor(() => expect(document.querySelector('[data-testid^="table-row-"]')).not.toBeNull())
    const headers = within(table).getAllByRole('columnheader').map(th => th.textContent)
    expect(headers).toEqual(['', '表名', '描述', '拥有者 / 我的角色', '结构', '更新时间', '操作'])
    // 拥有者与访问级别在同一单元格
    const access = screen.getByTestId('table-access-100')
    expect(access).toHaveTextContent('所有者')
    expect(access.closest('td')).toHaveTextContent('alice')
    // 结构列三读数合并
    expect(within(table).getByText('1 条 · 2 字段 · 3 成员')).toBeInTheDocument()
  })

  it('拥有者 / 我的角色单行横排，不再堆两行抬高行高（需求 0235）', async () => {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json([
      { ...TWO_TABLES[0], owner: { id: 1, username: 'alice' }, member_count: 3 },
    ])))
    renderPageAsUser()

    await screen.findByRole('table')
    await waitFor(() => expect(document.querySelector('[data-testid^="table-row-"]')).not.toBeNull())

    const cell = screen.getByTestId('table-access-100').closest('.cn-table-owner-cell')
    expect(cell).not.toBeNull()
    // 0228 合列时这里是 flex-direction: column，把每行从 20px 撑到 ~44px；
    // 0235 回调成 row。断言方向而不是像素值：像素受 token / 主题影响，方向是契约。
    expect(window.getComputedStyle(cell as Element).flexDirection).toBe('row')
    // 头像限制在 16px：antd 的 size="small" 是 24px，会把 20px 行高又抬起来。
    // jsdom 不回退 CSS 变量（会拿到 var(--ant-avatar-container-size-sm) 字面量），
    // 所以断言「自定义尺寸生效了」（不再是 antd 默认变量）而不是具体像素。
    const avatar = cell!.querySelector('.ant-avatar')
    expect(avatar).not.toBeNull()
    expect(window.getComputedStyle(avatar as Element).width).not.toBe(
      'var(--ant-avatar-container-size-sm)',
    )
  })

  it('表格外壳与分组分节同一层容器，不再双层描边（需求 0228 C6）', async () => {
    setupWorkspace()
    server.use(
      http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json([
        { id: 100, name: '销售明细', record_count: 1, field_count: 2, view_count: 1, my_access: 'owner' as const, group_id: 5 },
      ])),
      http.get('/api/v1/workspaces/10/table-groups', () => HttpResponse.json([
        { id: 5, workspace_id: 10, name: '销售组', order: 0 },
      ])),
    )
    renderPage()

    await screen.findByText('销售明细')
    // 平铺态：表格面在面板内，不再是 .cn-grid-card（避免面板 + 卡片两层边框）
    expect(document.querySelector('.cn-table-surface')).not.toBeNull()
    expect(document.querySelector('.cn-grid-card')).toBeNull()
  })

  it('行菜单「查看关联关系」带 focus 跳关联图（需求 0228 C17）', async () => {
    setupWorkspace()
    renderPage()

    await openMoreMenu(100)
    fireEvent.click(await screen.findByText('查看关联关系'))
    expect(await screen.findByTestId('location')).toHaveTextContent('/w/10/tables/graph?focus=100')
  })

  it('深链 `#table-<id>` 高亮目标行并在 2s 后回落（需求 0228 C17）', async () => {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(TWO_TABLES)))
    const { unmount } = renderProviders(
      <Routes>
        <Route path="/w/:wid/tables" element={<TablesList />} />
      </Routes>,
      { route: '/w/10/tables#table-100' },
    )

    await waitFor(() =>
      expect(document.querySelector('.cn-table-row-targeted')).not.toBeNull())
    expect(document.querySelector('.cn-table-row-targeted')).toHaveAttribute('data-testid', 'table-row-100')
    unmount()
  })

  it('分组开关与分组管理入口同在工具行，计数也在工具行', async () => {
    setupWorkspace()
    renderPage()
    await screen.findByTestId('tables-toolbar')

    const toolbar = screen.getByTestId('tables-toolbar')
    expect(toolbar.querySelector('[data-testid="tables-group-toggle"]')).not.toBeNull()
    expect(toolbar.querySelector('[data-testid="table-groups-manage-btn"]')).not.toBeNull()
    expect(await screen.findByTestId('tables-count')).toHaveTextContent('共 1 / 1 张表')
  })
})

describe('TablesList 工作区表列表页', () => {
  it('表列表请求未返回时表格显示加载态', async () => {
    setupWorkspace()
    server.use(
      http.get('/api/v1/workspaces/10/tables', async () => {
        await delay('infinite')
        return HttpResponse.json([])
      }),
    )
    renderPage()

    await waitFor(() => expect(document.querySelector('.ant-spin-spinning')).toBeInTheDocument())
  })

  it('渲染工作区标题与表列表', async () => {
    setupWorkspace()
    renderPage()

    expect(await screen.findByText('研发部工作区 · 数据表')).toBeInTheDocument()
    expect(await screen.findByText('客户表')).toBeInTheDocument()
    expect(screen.getByText('共 1 / 1 张表')).toBeInTheDocument()
  })

  it('空列表显示空态提示', async () => {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json([])))
    renderPage()

    expect(await screen.findByText(/还没有表/)).toBeInTheDocument()
  })

  it('按访问级别筛选：切到"我拥有的"后仅剩 owner 表', async () => {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(TWO_TABLES)))
    renderPage()

    expect(await screen.findByText('共 2 / 2 张表')).toBeInTheDocument()
    fireEvent.click(accessChip('我拥有的'))

    expect(await screen.findByText('共 1 / 2 张表')).toBeInTheDocument()
    expect(screen.queryByText('只读表')).not.toBeInTheDocument()
  })

  it('新建表：填写表名创建成功后提示并跳转新表', async () => {
    setupWorkspace()
    server.use(
      http.post('/api/v1/workspaces/10/tables', () =>
        HttpResponse.json({ id: 101, name: '订单表', description: '' }),
      ),
    )
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: /新\s*建\s*表/ }))
    await waitFor(() => expect(document.querySelector('.ant-modal-title')).toHaveTextContent('新建表'))

    fireEvent.change(screen.getByLabelText('表名'), { target: { value: '订单表' } })
    fireEvent.click(screen.getByRole('button', { name: /^创\s*建$/ }))

    // 全量并发下 mutation→message→navigate 链路可能超过默认 1s，放宽查找超时（断言语义不变）
    // message（portal）与 navigate（router）分属两套状态更新，先提示后跳转属正常时序，用 waitFor 等待
    expect(await screen.findByText(/已创建表/, {}, { timeout: 3000 })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w/10/tables/101'))
  })

  it('创建失败时显示后端错误信息', async () => {
    setupWorkspace()
    server.use(
      http.post('/api/v1/workspaces/10/tables', () =>
        HttpResponse.json({ detail: '表名已存在' }, { status: 500 }),
      ),
    )
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: /新\s*建\s*表/ }))
    await waitFor(() => expect(document.querySelector('.ant-modal-title')).toHaveTextContent('新建表'))

    fireEvent.change(screen.getByLabelText('表名'), { target: { value: '订单表' } })
    fireEvent.click(screen.getByRole('button', { name: /^创\s*建$/ }))

    expect(await screen.findByText('表名已存在')).toBeInTheDocument()
  })
})

// ─────────────── 新建表表单校验 / 编辑 / 删除 / 复制 / 筛选边界 ───────────────

/** 打开"更多操作"下拉菜单（Dropdown 默认 hover 触发） */
async function openMoreMenu(tableId: number) {
  fireEvent.mouseEnter(await screen.findByTestId(`more-table-${tableId}`))
  // 菜单渲染在 React 树外的 portal 容器中，等待任意菜单项出现
  await screen.findByText('重命名/编辑')
}

/**
 * 重命名用例专用 render —— 两条路由共享同一个 element 实例.
 *
 * 原因：组件"重命名/编辑"菜单项缺少 domEvent.stopPropagation（复制/删除项均有），
 * React 合成事件会穿过 Dropdown portal 冒泡到行的 onClick 触发 navigate，
 * 导致页面卸载、编辑弹窗无法展示（生产代码问题，已另行上报）。
 * 共享 element 使路由切换时 TablesList 不卸载，弹窗状态得以保留，
 * 从而仍能验证弹窗回填 / 校验 / PATCH 逻辑。
 */
function renderKeepMounted() {
  const page = <TablesList />
  return renderProviders(
    <Routes>
      <Route path="/w/:wid/tables" element={page} />
      <Route path="/w/:wid/tables/:tid" element={page} />
    </Routes>,
    { route: '/w/10/tables' },
  )
}

describe('TablesList 新建表表单校验', () => {
  it('表名为空时提交被拦并提示请输入表名', async () => {
    setupWorkspace()
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: /新\s*建\s*表/ }))
    await waitFor(() => expect(document.querySelector('.ant-modal-title')).toHaveTextContent('新建表'))

    // 不填名称直接提交 → 必填校验拦截
    fireEvent.click(screen.getByRole('button', { name: /^创\s*建$/ }))
    expect(await screen.findByText('请输入表名')).toBeInTheDocument()
  })

  it('超长表名（70 字符）提交时触发 64 字符上限校验', async () => {
    setupWorkspace()
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: /新\s*建\s*表/ }))
    await waitFor(() => expect(document.querySelector('.ant-modal-title')).toHaveTextContent('新建表'))

    // 注：jsdom 程序化赋值绕过原生 maxLength 截断，antd 不再二次裁剪，
    // 因此这里验证表单 max 规则兜底拦截（而非输入框硬截断）
    fireEvent.change(screen.getByLabelText('表名'), { target: { value: '超'.repeat(70) } })
    fireEvent.click(screen.getByRole('button', { name: /^创\s*建$/ }))

    expect(await screen.findByText('表名不超过 64 字符')).toBeInTheDocument()
  })
})

describe('TablesList 行操作（编辑 / 删除 / 复制）', () => {
  it('重命名表：编辑弹窗回填原名，保存发起 PATCH 并提示已更新', async () => {
    setupWorkspace()
    let patched: Record<string, unknown> | undefined
    server.use(
      http.patch('/api/v1/workspaces/10/tables/100', async ({ request }) => {
        patched = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 100, name: '客户表-改' })
      }),
    )
    renderKeepMounted()

    await openMoreMenu(100)
    fireEvent.click(screen.getByText('重命名/编辑'))

    // 编辑弹窗打开且表名回填
    await waitFor(() => expect(document.querySelector('.ant-modal-title')).toHaveTextContent('编辑表'))
    const nameInput = screen.getByLabelText('表名') as HTMLInputElement
    expect(nameInput.value).toBe('客户表')

    fireEvent.change(nameInput, { target: { value: '客户表-改' } })
    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    expect(await screen.findByText('已更新')).toBeInTheDocument()
    expect(patched).toMatchObject({ name: '客户表-改' })
  })

  it('编辑表名校验：清空表名保存被拦', async () => {
    setupWorkspace()
    renderKeepMounted()

    await openMoreMenu(100)
    fireEvent.click(screen.getByText('重命名/编辑'))
    await waitFor(() => expect(document.querySelector('.ant-modal-title')).toHaveTextContent('编辑表'))

    fireEvent.change(screen.getByLabelText('表名'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    expect(await screen.findByText('请输入表名')).toBeInTheDocument()
  })

  it('删除表：确认弹窗确认后发起 DELETE 并提示已删除', async () => {
    setupWorkspace()
    let deleted = false
    server.use(
      http.delete('/api/v1/workspaces/10/tables/100', () => {
        deleted = true
        return HttpResponse.json({})
      }),
    )
    renderPage()

    await openMoreMenu(100)
    fireEvent.click(screen.getByText('删除表'))

    // Modal.confirm 静态确认框（渲染在 React 树外）
    expect(await screen.findAllByText(/删除表「客户表」/)).not.toHaveLength(0)
    fireEvent.click(await screen.findByRole('button', { name: /^删\s*除$/ }))

    expect(await screen.findByText('已删除')).toBeInTheDocument()
    expect(deleted).toBe(true)
  })

  it('复制表（仅结构）：子菜单触发 copy 请求并提示结果', async () => {
    setupWorkspace()
    let copyCalled = false
    server.use(
      http.post('/api/v1/workspaces/10/tables/100/copy', () => {
        copyCalled = true
        return HttpResponse.json({ id: 200, name: '客户表的副本' })
      }),
    )
    renderPage()

    await openMoreMenu(100)
    // 悬停"复制表"展开子菜单
    fireEvent.mouseEnter(screen.getByText('复制表'))
    fireEvent.click(await screen.findByText('仅复制表结构'))

    expect(await screen.findByText(/已复制为 "客户表的副本" \(仅结构\)/)).toBeInTheDocument()
    expect(copyCalled).toBe(true)
  })
})

describe('TablesList 拥有者列与筛选边界', () => {
  /** 五张表覆盖各访问级别与 owner 回退场景 */
  const FIVE_TABLES: TableSummary[] = [
    { id: 1, name: '甲表', record_count: 0, field_count: 0, view_count: 0, my_access: 'owner' },
    { id: 2, name: '乙表', record_count: 0, field_count: 0, view_count: 0, my_access: 'write' },
    { id: 3, name: '丙表', record_count: 0, field_count: 0, view_count: 0, my_access: 'read' },
    { id: 4, name: '丁表', record_count: 0, field_count: 0, view_count: 0, owner: { id: 1, username: 'alice' } },
    { id: 5, name: '戊表', record_count: 0, field_count: 0, view_count: 0, owner: { id: 2, username: 'bob' } },
  ]

  function renderAsOwner() {
    return renderProviders(
      <Routes>
        <Route path="/w/:wid/tables" element={<TablesList />} />
        <Route path="/w/:wid/tables/:tid" element={<LocationProbe />} />
        <Route path="/w/:wid/settings" element={<LocationProbe />} />
      </Routes>,
      { route: '/w/10/tables', initialAuth: { user: mockUser, token: 'fake-token' } },
    )
  }

  it('拥有者列：本人带"我"标记，他人显示用户名，缺省显示未指定', async () => {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(FIVE_TABLES)))
    renderAsOwner()

    // 仅丁表 owner 是当前用户（alice）→ 一个 alice + 一个"我"标记
    expect(await screen.findByText('alice')).toBeInTheDocument()
    expect(screen.getAllByText('我')).toHaveLength(1)
    expect(screen.getByText('bob')).toBeInTheDocument()
    // 甲/乙/丙三表无 owner 信息 → 未指定
    expect(screen.getAllByText('未指定')).toHaveLength(3)
  })

  it('筛选档位：owner 回退比对 / write 含 owner / read 含 write', async () => {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(FIVE_TABLES)))
    renderAsOwner()

    expect(await screen.findByText('共 5 / 5 张表')).toBeInTheDocument()

    // 我拥有的：甲表(owner) + 丁表（无 my_access 回退比对 owner.id 命中）
    fireEvent.click(accessChip('我拥有的'))
    expect(await screen.findByText('共 2 / 5 张表')).toBeInTheDocument()
    expect(screen.getByText('丁表')).toBeInTheDocument()
    expect(screen.queryByText('丙表')).not.toBeInTheDocument()

    // 我可编辑的：owner/write 命中，丁表回退不参与该档位 → 甲表、乙表
    fireEvent.click(accessChip('我可编辑的'))
    expect(await screen.findByText('乙表')).toBeInTheDocument()
    expect(screen.queryByText('丁表')).not.toBeInTheDocument()
    expect(screen.queryByText('戊表')).not.toBeInTheDocument()

    // 我可读的：read/write/owner 命中 → 甲表、乙表、丙表
    fireEvent.click(accessChip('我可读的'))
    expect(await screen.findByText('丙表')).toBeInTheDocument()
    expect(screen.queryByText('戊表')).not.toBeInTheDocument()
    expect(screen.getByText('共 3 / 5 张表')).toBeInTheDocument()
  })

  it('筛选后无匹配时显示筛选空态提示', async () => {
    setupWorkspace()
    renderAsOwner()

    expect(await screen.findByText('客户表')).toBeInTheDocument()
    fireEvent.click(accessChip('我拥有的'))

    expect(await screen.findByText('当前筛选条件下没有表')).toBeInTheDocument()
    expect(screen.getByText('共 0 / 1 张表')).toBeInTheDocument()
  })
})

describe('TablesList 其他入口', () => {
  it('导入不弹下拉框：点击直接唤起文件选择器', async () => {
    setupWorkspace()
    const { container } = renderPage()

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(fileInput).not.toBeNull()
    const clickSpy = vi.spyOn(fileInput, 'click').mockImplementation(() => {})

    const user = userEvent.setup()
    await user.click(await screen.findByTestId('tables-import-entry'))

    expect(clickSpy).toHaveBeenCalledTimes(1)
    // 下拉菜单项文案不再出现
    expect(screen.queryByText('从文件导入（CSV / Excel / JSON）')).not.toBeInTheDocument()
  })
})

describe('TablesList 移动端适配', () => {
  beforeEach(() => {
    responsiveState = {
      deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
      width: 375, height: 667,
    }
  })

  it('移动端改为卡片列表：不再渲染表格，表名/记录/访问标签/操作齐全', async () => {
    setupWorkspace()
    renderPage()

    expect(await screen.findByTestId('tables-mobile-list')).toBeInTheDocument()
    expect(document.querySelector('.ant-table')).toBeNull()
    // 默认 mockTable（客户表）以卡片形式渲染
    const cards = await screen.findAllByTestId(/^table-card-/)
    expect(cards.length).toBeGreaterThan(0)
    expect(cards[0]).toHaveTextContent('客户表')
    expect(cards[0]).toHaveTextContent('条')
  })

  it('桌面端保留表格与横向滚动兜底（scroll.x）；窄屏则无表格', async () => {
    setupWorkspace()
    // 桌面端
    responsiveState = {
      deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
      width: 1280, height: 800,
    }
    const { unmount } = renderPage()
    expect(await screen.findByText('客户表')).toBeInTheDocument()
    expect(document.querySelector('.ant-table-content')).not.toBeNull()
    unmount()

    // 窄屏：卡片列表，无表格
    responsiveState = {
      deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
      width: 375, height: 667,
    }
    renderPage()
    await screen.findByTestId('tables-mobile-list')
    expect(document.querySelector('.ant-table')).toBeNull()
  })

describe('TablesList 窄屏卡片列表', () => {
  beforeEach(() => {
    responsiveState = {
      deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
      width: 390, height: 844,
    }
  })

  it('窄屏渲染卡片列表：表名 / 描述 / 记录·字段·成员 / 访问标签 / 操作', async () => {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(TWO_TABLES)))
    renderPage()

    const card = await screen.findByTestId('table-card-100')
    expect(document.querySelector('.ant-table')).toBeNull()
    expect(card).toHaveTextContent('我方表')
    expect(card).toHaveTextContent('1 条 · 2 字段 · 0 成员')
    expect(card).toHaveTextContent('所有者')
    expect(card).toHaveTextContent('打开')
    expect(screen.getByTestId('table-card-101')).toHaveTextContent('只读表')
  })

  it('窄屏点击卡片进入该表；卡片内操作菜单与表格一致', async () => {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(TWO_TABLES)))
    renderPage()

    const card = await screen.findByTestId('table-card-100')

    // 先验卡片内操作菜单（点击卡片会离开本页，故顺序在导航断言之前）
    fireEvent.click(screen.getByTestId('more-table-100'))
    for (const label of ['重命名/编辑', '复制表', '删除表']) {
      expect(await screen.findByText(label)).toBeInTheDocument()
    }
    fireEvent.keyDown(document.body, { key: 'Escape' })

    // 再验证点击卡片进入该表
    fireEvent.click(card)
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w/10/tables/100'))
  })

  it('桌面端仍为表格，不渲染卡片列表', async () => {
    responsiveState = {
      deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
      width: 1280, height: 800,
    }
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(TWO_TABLES)))
    renderPage()

    expect(await screen.findByText('我方表')).toBeInTheDocument()
    expect(screen.queryByTestId('tables-mobile-list')).toBeNull()
    expect(document.querySelector('.ant-table')).toBeTruthy()
  })
})
})

describe('表列表受限标记', () => {
    it('对普通成员受限的表显示「受限」，开放表不显示', async () => {
        const base = {
            workspace_id: 10,
            db_table_name: 't_x',
            order: 0,
            trashed: false,
            trashed_at: null,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
            field_count: 1,
            record_count: 0,
            view_count: 1,
            member_count: 1,
            owner: { id: 1, username: 'owner' },
            my_access: 'read' as const,
        }
        server.use(
            http.get('/api/v1/workspaces/10/tables', () =>
                HttpResponse.json([
                    { ...base, id: 41, name: '开放表', read_role: '', is_restricted: false },
                    { ...base, id: 42, name: '受限表', read_role: 'owner', is_restricted: true },
                ])),
        )

        renderPage()

        expect(await screen.findByTestId('table-restricted-42')).toBeInTheDocument()
        expect(screen.queryByTestId('table-restricted-41')).toBeNull()
        // 悬浮说明"为什么别人找不到这张表"
        fireEvent.mouseEnter(screen.getByTestId('table-restricted-42'))
        expect(await screen.findByText(/读取门槛：所有者及以上；普通成员不可见/)).toBeInTheDocument()
    })
})

/**
 * 表顺序拖拽 —— 拖动入口只在把手上（避免与「点击进表」抢手势）。
 * jsdom 下指针拖拽不可靠，用 dnd-kit 的 KeyboardSensor 驱动同一条 dragEnd 链路。
 */
describe('TablesList 表顺序拖拽', () => {
  /** 四张表：owner 两张（100/102）夹着 read 两张（101/103），用于验证「筛选态下合并回全量顺序」 */
  const MIXED: TableSummary[] = [
    { id: 100, name: '表一', record_count: 0, field_count: 0, view_count: 0, my_access: 'owner' },
    { id: 101, name: '表二', record_count: 0, field_count: 0, view_count: 0, my_access: 'read' },
    { id: 102, name: '表三', record_count: 0, field_count: 0, view_count: 0, my_access: 'owner' },
    { id: 103, name: '表四', record_count: 0, field_count: 0, view_count: 0, my_access: 'read' },
  ]

  function setupMixed() {
    const bodies: unknown[] = []
    setupWorkspace()
    server.use(
      http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(MIXED)),
      http.post('/api/v1/workspaces/10/tables/reorder', async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json([])
      }),
    )
    return bodies
  }

  it('桌面端每行渲染拖拽把手', async () => {
    setupMixed()
    renderPage()

    expect(await screen.findByTestId('table-drag-100')).toBeInTheDocument()
    expect(screen.getByTestId('table-drag-103')).toBeInTheDocument()
  })

  it('只读角色（viewer）不提供拖拽入口', async () => {
    setupMixed()
    server.use(
      http.get('/api/v1/workspaces/10', () => HttpResponse.json({ ...WORKSPACE, current_user_role: 'viewer' })),
    )
    renderPage()

    expect(await screen.findByText('表一')).toBeInTheDocument()
    expect(screen.queryByTestId('table-drag-100')).toBeNull()
  })

  /** 驱动 dnd-kit onDragEnd（真实拖拽手势在 jsdom 走不通，直接触发完成回调） */
  function fireDragEnd(activeId: number, overId: number | null) {
    expect(dnd.dragEnd).not.toBeNull()
    dnd.dragEnd!({ active: { id: String(activeId) }, over: overId === null ? null : { id: String(overId) } })
  }

  it('把第一行下移一位：提交全量顺序 [101,100,102,103]', async () => {
    const bodies = setupMixed()
    renderPage()

    await screen.findByText('表一')
    fireDragEnd(100, 101)

    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual([101, 100, 102, 103])
  })

  it('筛选态下拖动：只重排命中项，未命中表保持原位', async () => {
    const bodies = setupMixed()
    renderPage()

    expect(await screen.findByText('表三')).toBeInTheDocument()
    // 「我拥有的」只留 100 / 102，把 102 拖到 100 之前
    fireEvent.click(accessChip('我拥有的'))
    expect(await screen.findByText('共 2 / 4 张表')).toBeInTheDocument()

    fireDragEnd(102, 100)

    await waitFor(() => expect(bodies).toHaveLength(1))
    // 101 / 103 原位不动，100 / 102 交换
    expect(bodies[0]).toEqual([102, 101, 100, 103])
  })

  it('拖回原位或拖出列表时不提交；排序失败时提示错误', async () => {
    const bodies = setupMixed()
    renderPage()

    await screen.findByText('表一')
    fireDragEnd(100, 100)
    fireDragEnd(100, null)
    expect(bodies).toHaveLength(0)

    server.use(
      http.post('/api/v1/workspaces/10/tables/reorder', () =>
        HttpResponse.json({ detail: '无权限' }, { status: 403 })),
    )
    fireDragEnd(100, 101)
    expect(await screen.findByText(/无权限|排序失败/)).toBeInTheDocument()
  })

  it('窄屏卡片同样提供把手（长按拖动）', async () => {
    responsiveState = {
      deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
      width: 390, height: 844,
    }
    setupMixed()
    renderPage()

    expect(await screen.findByTestId('table-card-100')).toBeInTheDocument()
    expect(screen.getByTestId('table-drag-100')).toBeInTheDocument()
    expect(screen.getByTestId('table-drag-103')).toBeInTheDocument()
  })
})

/**
 * 分页（需求 0082 C1/C2）：客户端分页，桌面表格与窄屏卡片共用同一页态；
 * 空列表或不足一页时分页器不渲染。
 */
describe('TablesList 分页', () => {
  beforeEach(() => {
    // 前序用例可能把 responsiveState 留在移动端，本组默认桌面端
    responsiveState = {
      deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
      width: 1280, height: 800,
    }
  })

  /** 生成 60 张表（默认每页 50，出两页） */
  function manyTables(n: number): TableSummary[] {
    return Array.from({ length: n }, (_, i) => ({
      id: i + 1, name: `表${String(i + 1).padStart(3, '0')}`,
      record_count: 0, field_count: 0, view_count: 0, my_access: 'read' as const,
    }))
  }

  function setupMany(n = 60) {
    setupWorkspace()
    server.use(http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(manyTables(n))))
  }

  it('超过一页时渲染分页器：第一页仅 50 行，翻页后显示剩余 10 行', async () => {
    setupMany()
    renderPage()

    await screen.findByText('表001')
    const pager = screen.getByTestId('tables-list-pagination')
    expect(pager).toBeInTheDocument()
    expect(document.querySelectorAll('[data-testid^="table-row-"]')).toHaveLength(50)
    expect(screen.queryByText('表060')).toBeNull()

    fireEvent.click(document.querySelector('.ant-pagination-item-2')!)
    expect(await screen.findByText('表060')).toBeInTheDocument()
    expect(document.querySelectorAll('[data-testid^="table-row-"]')).toHaveLength(10)
  })

  it('不足一页时不渲染分页器（0082 C1）', async () => {
    setupMany(3)
    renderPage()

    await screen.findByText('表001')
    expect(screen.queryByTestId('tables-list-pagination')).toBeNull()
  })

  it('修改每页条数后当前页行数随之变化（0082 C1）', async () => {
    setupMany()
    renderPage()

    await screen.findByText('表001')
    // 每页条数切到 10：antd 以「10 条/页」文本承载 Select
    fireEvent.mouseDown(screen.getByText('50 条/页'))
    const option = await screen.findByText('10 条/页')
    fireEvent.click(option)
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="table-row-"]')).toHaveLength(10))
    expect(screen.getByText('表010')).toBeInTheDocument()
    expect(screen.queryByText('表011')).toBeNull()
  })

  it('切换筛选档位后回到第一页（0082 C1）', async () => {
    setupMany()
    renderPage()

    await screen.findByText('表001')
    fireEvent.click(document.querySelector('.ant-pagination-item-2')!)
    expect(await screen.findByText('表060')).toBeInTheDocument()

    // 切到「我拥有的」：60 张全是 read，筛选后为空，回到第一页并显示筛选空态
    fireEvent.click(accessChip('我拥有的'))
    expect(await screen.findByText('当前筛选条件下没有表')).toBeInTheDocument()
    expect(screen.queryByTestId('tables-list-pagination')).toBeNull()
  })

  it('窄屏卡片列表同样受分页控制（0082 C2）', async () => {
    responsiveState = {
      deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
      width: 390, height: 844,
    }
    setupMany()
    renderPage()

    await screen.findByTestId('tables-mobile-list')
    // 等表数据返回后再断言分页与卡片数量
    await screen.findByTestId('table-card-1')
    expect(screen.getByTestId('tables-list-pagination')).toBeInTheDocument()
    expect(screen.getAllByTestId(/^table-card-/)).toHaveLength(50)
  })
})


// ─────────────── 表分组（需求 0137） ───────────────

const GROUPED_TABLES: TableSummary[] = [
  { id: 100, name: '销售明细', record_count: 1, field_count: 2, view_count: 1, my_access: 'owner', group_id: 5 },
  { id: 101, name: '零散表', record_count: 0, field_count: 1, view_count: 0, my_access: 'owner', group_id: null },
]
const GROUPS = [{ id: 5, workspace_id: 10, name: '销售组', order: 0 }]

describe('TablesList 表分组', () => {
  it('默认不分组：有分组数据时列表仍平铺', async () => {
    setupWorkspace()
    server.use(
      http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(GROUPED_TABLES)),
      http.get('/api/v1/workspaces/10/table-groups', () => HttpResponse.json(GROUPS)),
    )
    renderPage()

    expect(await screen.findByText('销售明细')).toBeInTheDocument()
    expect(await screen.findByText('零散表')).toBeInTheDocument()
    // 默认平铺：不出现分组分节与「未分组」标题
    expect(screen.queryByTestId('tables-grouped-list')).toBeNull()
    expect(screen.queryByText('未分组')).toBeNull()
    expect(screen.getByTestId('tables-group-toggle')).toBeInTheDocument()
  })

  it('打开分组显示：按分组分节展示，未分组单独一节', async () => {
    setupWorkspace()
    server.use(
      http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(GROUPED_TABLES)),
      http.get('/api/v1/workspaces/10/table-groups', () => HttpResponse.json(GROUPS)),
    )
    renderPage()

    expect(await screen.findByText('销售明细')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('tables-group-toggle'))

    expect(await screen.findByTestId('tables-grouped-list')).toBeInTheDocument()
    expect(screen.getByTestId('table-group-5')).toHaveTextContent('销售组')
    expect(screen.getByTestId('table-group-ungrouped')).toHaveTextContent('未分组')
    expect(screen.getByTestId('table-group-5')).toHaveTextContent('销售明细')
    expect(screen.getByTestId('table-group-ungrouped')).toHaveTextContent('零散表')
  })

  it('分组显示开关持久化：按工作区记忆，刷新后保持开启', async () => {
    window.localStorage.setItem('cndb_tables_grouped:10', 'true')
    setupWorkspace()
    server.use(
      http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(GROUPED_TABLES)),
      http.get('/api/v1/workspaces/10/table-groups', () => HttpResponse.json(GROUPS)),
    )
    renderPage()

    // 未点开关即直接进入分组分节（模拟刷新后恢复上次状态）
    expect(await screen.findByTestId('tables-grouped-list')).toBeInTheDocument()
    expect(screen.getByTestId('table-group-5')).toHaveTextContent('销售组')
  })

  it('切换分组显示开关写入 localStorage', async () => {
    setupWorkspace()
    server.use(
      http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(GROUPED_TABLES)),
      http.get('/api/v1/workspaces/10/table-groups', () => HttpResponse.json(GROUPS)),
    )
    renderPage()

    expect(await screen.findByText('销售明细')).toBeInTheDocument()
    expect(window.localStorage.getItem('cndb_tables_grouped:10')).toBeNull()
    fireEvent.click(screen.getByTestId('tables-group-toggle'))
    await screen.findByTestId('tables-grouped-list')
    expect(window.localStorage.getItem('cndb_tables_grouped:10')).toBe('true')
    fireEvent.click(screen.getByTestId('tables-group-toggle'))
    await waitFor(() => expect(window.localStorage.getItem('cndb_tables_grouped:10')).toBe('false'))
  })

  it('记忆为开启但已无真实分组时回落平铺', async () => {
    window.localStorage.setItem('cndb_tables_grouped:10', 'true')
    setupWorkspace()
    server.use(
      http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(GROUPED_TABLES)),
      http.get('/api/v1/workspaces/10/table-groups', () => HttpResponse.json([])),
    )
    renderPage()

    expect(await screen.findByText('销售明细')).toBeInTheDocument()
    expect(screen.queryByTestId('tables-grouped-list')).toBeNull()
  })

  it('行菜单「移动到分组」发 PATCH 更新 group_id', async () => {
    setupWorkspace()
    let patched: unknown = null
    server.use(
      http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(GROUPED_TABLES)),
      http.get('/api/v1/workspaces/10/table-groups', () => HttpResponse.json(GROUPS)),
      http.patch('/api/v1/workspaces/10/tables/101', async ({ request }) => {
        patched = await request.json()
        return HttpResponse.json({ id: 101, name: '零散表', group_id: 5 })
      }),
    )
    renderPage()

    await openMoreMenu(101)
    fireEvent.mouseEnter(screen.getByText('移动到分组'))
    fireEvent.click(await screen.findByText('销售组'))

    expect(await screen.findByText('已更新表分组')).toBeInTheDocument()
    expect(patched).toEqual({ group_id: 5 })
  })

  it('分组管理：新建分组调用 POST 并刷新列表', async () => {
    setupWorkspace()
    let created: unknown = null
    server.use(
      http.get('/api/v1/workspaces/10/table-groups', () => HttpResponse.json(GROUPS)),
      http.post('/api/v1/workspaces/10/table-groups', async ({ request }) => {
        created = await request.json()
        return HttpResponse.json({ id: 6, workspace_id: 10, name: '运营组', order: 1 })
      }),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('table-groups-manage-btn'))
    fireEvent.change(await screen.findByTestId('table-group-name-input'), { target: { value: '运营组' } })
    fireEvent.click(screen.getByRole('button', { name: /新建分组/ }))

    expect(await screen.findByText('已创建分组「运营组」')).toBeInTheDocument()
    expect(created).toEqual({ name: '运营组' })
  })
})


// ─────────────── 未分组参与排序（需求 0137 追加） ───────────────

const ORDERED_GROUPS = [
  { id: 9, workspace_id: 10, name: '__ungrouped__', order: 0, is_ungrouped: true },
  { id: 5, workspace_id: 10, name: '销售组', order: 1, is_ungrouped: false },
]

describe('TablesList 未分组参与排序', () => {
  it('分组分节按占位行位置展示：未分组可以在分组之前', async () => {
    setupWorkspace()
    server.use(
      http.get('/api/v1/workspaces/10/tables', () => HttpResponse.json(GROUPED_TABLES)),
      http.get('/api/v1/workspaces/10/table-groups', () => HttpResponse.json(ORDERED_GROUPS)),
    )
    renderPage()

    await screen.findByText('销售明细')
    fireEvent.click(screen.getByTestId('tables-group-toggle'))

    const grouped = await screen.findByTestId('tables-grouped-list')
    const sections = Array.from(grouped.querySelectorAll('.cn-table-group'))
    expect(sections[0]).toHaveAttribute('data-testid', 'table-group-9')
    expect(sections[0]).toHaveTextContent('未分组')
    expect(sections[0]).toHaveTextContent('零散表')
    expect(sections[1]).toHaveAttribute('data-testid', 'table-group-5')
    expect(sections[1]).toHaveTextContent('销售组')
  })

  it('分组管理显示未分组占位行且不可改名 / 删除', async () => {
    setupWorkspace()
    server.use(
      http.get('/api/v1/workspaces/10/table-groups', () => HttpResponse.json(ORDERED_GROUPS)),
    )
    renderPage()

    fireEvent.click(await screen.findByTestId('table-groups-manage-btn'))
    const reserved = await screen.findByTestId('table-group-mgr-9')
    expect(reserved).toHaveTextContent('未分组（系统占位）')
    expect(within(reserved).queryByText('重命名')).toBeNull()
    expect(reserved.querySelector('.anticon-delete')).toBeNull()
    // 真实分组仍可重命名
    expect(within(screen.getByTestId('table-group-mgr-5')).getByText('重命名')).toBeInTheDocument()
  })
})

describe('TablesList 外部链接入口已移除', () => {
  it('页头无外部链接入口，链接面板与抽屉都不再渲染', async () => {
    setupWorkspace()
    renderPage()

    expect(await screen.findByText('客户表')).toBeInTheDocument()
    expect(screen.queryByTestId('workspace-links-entry')).not.toBeInTheDocument()
    expect(screen.queryByTestId('workspace-links-panel')).not.toBeInTheDocument()
  })
})
