/** 主页导航 rail（需求 0160 C1/C4/C9 → **需求 0206 C4 收缩为纯导航**）.
 *
 * 定位：`/home`、`/w`、`/teams*` 等**无工作区上下文**的页面左侧导航；进入 `/w/:wid/*` 后
 * 同一位置换回工作区级侧栏。同一时刻只有一条侧栏，不新增第三个导航轴。
 *
 * **0206 收缩口径**：职责分层后 rail 只做「去哪」，不再重复内容区已有的清单。
 * 分区固定四项（顺序即信息优先级）：
 *   1. **首页**（`/home`）—— 概览：摘要 / 我的团队 / 我的视图 / 最近访问；
 *   2. **全部工作区**（`/w`）—— 纯工作区列表，带工作区计数与**待办徽标**
 *      （ADR 0160 P2 聚合计数，只读、只有总数，不含 id / 标题；失败静默隐藏）；
 *   3. **全部团队**（`/teams`）—— 纯团队列表（0206 C3 新增的列表层），带团队计数；
 *   4. **最近访问**（≤5）—— 本地记录的跨工作区落地路径，直达入口。
 *
 * **明确不再渲染**（0206 C4：这些是内容区的职责，rail 再列一遍就是同一批对象的第二套视图）：
 *  - 「我的工作区」完整清单与「收藏工作区」分组 → 它们在 `/w` 的列表里（含收藏分组 / 团队分组 /
 *    拖拽排序 / 展开详情），rail 重复列会与列表页争夺同一批对象的呈现；
 *  - 「我的团队」团队清单 → 在 `/teams` 列表页与 `/home` 概览卡；
 *  - 「我的视图」聚合入口 → 在 `/home` 概览页右栏（同一数据源）。
 *
 * **不参与折叠**：只有四个分区，折叠后 group title 与文字全丢、只剩一排无语义图标。
 *
 * 口径保留：**新建工作区 / 新建团队**这类动作不进 rail（页内工具栏、顶栏切换器底部、
 * 概览页空态已各有一处；rail 只做导航）。
 */

import { useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Menu } from 'antd'
import type { MenuProps } from 'antd'
import {
  ApartmentOutlined,
  ClockCircleOutlined,
  FolderOpenOutlined,
  HomeOutlined,
  InboxOutlined,
} from '@ant-design/icons'
import { homeApi, teamApi, workspaceApi } from '@/api'
import type { Team, Workspace } from '@/api'
import { normalizeModules, WORKSPACE_MODULE_LABEL } from '@/utils/workspaceModules'
import { formatRelativeTime } from '@/utils/datetime'
import { readRecentWorkspaces } from '@/utils/recentWorkspaces'
import type { RecentWorkspaceEntry } from '@/utils/recentWorkspaces'

export interface HomeNavProps {
  /** 移动端抽屉：额外的上内边距，点击后由调用方收起抽屉 */
  mobile?: boolean
  /** 命中任一条目后的回调（移动端用来关闭抽屉） */
  onNavigate?: () => void
}

/** 当前项（0206 C4）：`/home` / `/w` / `/teams*` 三条前缀互斥高亮.
 *
 * `/teams/:tid` 也高亮「全部团队」——团队详情属于团队域，列表页是其层级入口；
 * 团队页自身另有分区页签表达「当前是哪个团队」，rail 不必再重复高亮。
 */
function selectedKey(pathname: string): string[] {
  if (pathname === '/home') return ['/home']
  if (pathname === '/w') return ['/w']
  if (pathname === '/teams' || /^\/teams\//.test(pathname)) return ['/teams']
  return []
}

export default function HomeNav({ mobile = false, onNavigate }: HomeNavProps) {
  const navigate = useNavigate()
  const location = useLocation()
  /** 概览页（`/home`）自带「最近访问」块，rail 不再重复（0206 C4） */
  const onHomeLanding = location.pathname === '/home'

  // 与 WorkspaceList 共用同一 queryKey：主页与会话内已加载的列表不会重复请求
  const { data: workspaces = [] } = useQuery<Workspace[]>({
    queryKey: ['workspaces'],
    queryFn: () => workspaceApi.list(),
  })

  // 待办聚合（ADR 0160）：失败静默（retry:false + 无错误提示），主页其它内容不受影响
  const { data: summary } = useQuery({
    queryKey: ['home-summary'],
    queryFn: homeApi.summary,
    staleTime: 20_000,
    retry: false,
  })
  const pendingTotal = summary?.pending.total ?? 0

  // 我的团队（2026-11-26 新增）：与 TeamPage / ScopeSwitcher 共用 ['teams']，同会话不重复请求；
  // 失败静默隐藏分组，不阻断主页其它导航
  const { data: teams = [] } = useQuery<Team[]>({
    queryKey: ['teams'],
    queryFn: () => teamApi.list(),
    retry: false,
  })

  const byId = useMemo(() => new Map(workspaces.map(ws => [String(ws.id), ws])), [workspaces])

  /** 最近访问：只展示仍然可读的工作区（退出 / 被移除的条目自动隐去，不发额外请求） */
  const recentItems = useMemo(() => {
    const rows: Array<{ entry: RecentWorkspaceEntry; ws: Workspace }> = []
    for (const entry of readRecentWorkspaces()) {
      const ws = byId.get(entry.wid)
      if (ws) rows.push({ entry, ws })
    }
    return rows.slice(0, 5)
  }, [byId])

  /** 当前项语义（需求 0208 C2）：antd Menu 只用 class 表达选中态，AT 得不到「当前页」，
   *  这里给 `aria-current="page"`，与 0202 面包屑「只有当前项是纯文本 + aria-current」同口径。 */
  const currentAria = (pathname: string): { 'aria-current'?: 'page' } =>
    selectedKey(location.pathname)[0] === pathname ? { 'aria-current': 'page' } : {}

  const items: MenuProps['items'] = []

  /** 各分区之间插入分隔线（仅当前面已有分区时） */
  const pushWithDivider = (group: NonNullable<MenuProps['items']>[number]) => {
    if (items.length > 0) items.push({ type: 'divider' })
    items.push(group)
  }

  // ── 分区 1：首页（概览）──
  pushWithDivider({
    type: 'group',
    label: '概览',
    children: [{
      key: '/home',
      icon: <HomeOutlined />,
      label: (
        <span
          className="cn-home-nav-row"
          data-testid="home-nav-home"
          title="首页 · 概览：快速开始 / 摘要 / 最近访问 / 最近更新 / 我的团队"
          {...currentAria('/home')}
        >
          <span className="cn-home-nav-row-name">首页</span>
        </span>
      ),
    }],
  })

  // ── 分区 1b：待办收件箱（ADR 0229 P0）──
  // 徽标现在挂在这一项上：数字点进去就是明细（以前挂在「首页」上，点进去只有概览，还得再找）。
  pushWithDivider({
    type: 'group',
    label: '待办',
    children: [
      {
        key: '/inbox',
        icon: <InboxOutlined />,
        label: (
          <span
            className="cn-home-nav-row"
            data-testid="home-nav-inbox"
            title="待我处理 · 明细：表/文档修改申请、问题、链接审批、待复审文档"
            {...currentAria('/inbox')}
          >
            <span className="cn-home-nav-row-name">待我处理</span>
            {pendingTotal > 0 && (
              <span
                className="cn-home-nav-pending"
                data-testid="home-nav-pending"
                title={`待我处理：修改申请 ${summary?.pending.change_requests ?? 0} · 问题 ${summary?.pending.issues ?? 0} · 待审链接 ${summary?.pending.link_requests ?? 0} · 待复审文档 ${summary?.pending.doc_review_due ?? 0}`}
              >
                {pendingTotal}
              </span>
            )}
          </span>
        ),
      },
    ],
  })

  // ── 分区 2 / 3：两条列表页入口（0206 C4：只做导航，不再平铺清单）──
  pushWithDivider({
    type: 'group',
    label: '列表',
    children: [
      {
        key: '/w',
        icon: <FolderOpenOutlined />,
        label: (
          <span
            className="cn-home-nav-row"
            data-testid="home-nav-all"
            title="全部工作区（列表与筛选）"
            {...currentAria('/w')}
          >
            <span className="cn-home-nav-row-name">全部工作区</span>
            <span className="cn-ws-group-count" title={`共 ${workspaces.length} 个`}>
              {workspaces.length}
            </span>
          </span>
        ),
      },
      {
        key: '/teams',
        icon: <ApartmentOutlined />,
        label: (
          <span
            className="cn-home-nav-row"
            data-testid="home-nav-teams"
            title="全部团队（列表与筛选）"
            {...currentAria('/teams')}
          >
            <span className="cn-home-nav-row-name">全部团队</span>
            <span className="cn-ws-group-count" title={`共 ${teams.length} 个`}>
              {teams.length}
            </span>
          </span>
        ),
      },
    ],
  })

  // ── 分区 4：最近访问（2026-12-02 用户确认：只在非概览页由 rail 承担，概览页已有同名块）──
  if (!onHomeLanding && recentItems.length > 0) {
    pushWithDivider({
      type: 'group',
      label: '最近访问',
      children: recentItems.map(({ entry, ws }) => {
        const modules = normalizeModules(ws.modules)
        const moduleLabel = WORKSPACE_MODULE_LABEL[modules[0]] ?? ''
        const relative = formatRelativeTime(new Date(entry.ts).toISOString())
        return {
          // 命名空间键：最近访问路径可能与列表页条目相同，直接用 path 做 Menu key 会撞
          // antd 的 Duplicated key 告警（路径在 onClick 里还原）
          key: `recent:${entry.wid}`,
          icon: <ClockCircleOutlined />,
          label: (
            <span
              className="cn-home-nav-row"
              data-testid={`home-nav-recent-${ws.id}`}
              title={`${ws.name}${moduleLabel ? ` · ${moduleLabel}` : ''}${relative ? ` · ${relative}` : ''}`}
            >
              <span className="cn-home-nav-row-name">{ws.name}</span>
              <span className="cn-home-nav-row-hint">{relative}</span>
            </span>
          ),
        }
      }),
    })
  }

  const go = (path: string) => {
    navigate(path)
    onNavigate?.()
  }

  return (
    <nav
      className={`cn-table-nav cn-home-nav${mobile ? ' cn-home-nav-mobile' : ''}`}
      aria-label="主页导航"
      data-testid="sider-home"
    >
      <Menu
        mode="inline"
        selectedKeys={selectedKey(location.pathname)}
        items={items}
        onClick={({ key }) => {
          // `recent:` 前缀键还原为记录的落地路径（见最近访问分组的键说明）
          if (key.startsWith('recent:')) {
            const row = recentItems.find(r => `recent:${r.entry.wid}` === key)
            if (row) { go(row.entry.path); return }
          }
          go(key)
        }}
      />
    </nav>
  )
}
