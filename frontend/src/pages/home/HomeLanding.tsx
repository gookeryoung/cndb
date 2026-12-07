/** 概览首页（需求 0206 C1 建立 → **需求 0208 C3 丰富内容与布局**）—— 主页的「概览」层.
 *
 * 为什么单独成页：`/w` 此前既是首页又是工作区列表，于是首页该有的东西（我的团队、
 * 我的视图、最近访问）只能往列表页里塞，页面越堆越杂；而团队域又缺列表页，导致
 * 「全部团队」入口实际跳到某一个团队。职责分层后：
 *
 *   /home   概览（本页）      —— 快速开始 + 摘要 + 最近访问 + 最近更新 + 我的团队 + 我的视图
 *   /w      全部工作区（纯列表）
 *   /teams  全部团队（列表页）
 *
 * 设计口径：
 *  - **每块必须有出口**：概览块只放「最近 / 最相关」的少量条目，右上角一律给
 *    「查看全部 →」指向对应的纯列表页。没有出口的概览块是死胡同（GitHub / Vercel
 *    Dashboard 同款约束）。
 *  - **先能做事，再看数字**（0208 C3）：顶部「快速开始」三个动作（新建工作区 / 新建团队 /
 *    导入工作区）—— 同类应用（GitHub「Create repository」、Vercel「New Project」）都把
 *    动作放在概览页最上方，而不是让用户先去列表页找按钮。
 *  - **数字要能追下去**：待我处理不再是单个总数，就地展开三项构成（修改申请 / 问题 /
 *    待审链接），点击分别落到对应列表（Linear Inbox / GitHub notification reason 同思路）。
 *  - **刻意稀疏**：每个列表块最多 5 行；首页不承担管理工作台职责。
 *  - **降级不阻断**：`home/summary` 失败只让摘要数字显示为「—」，其余块照常
 *    （沿用 ADR 0160 I5「辅助信息失败不影响主入口」）。
 *  - **不新增请求**（0206 C6 不变量）：团队 / 工作区 / 收藏视图全部复用既有 queryKey，
 *    「最近更新」直接由 `workspaces[].updated_at` 本地排序得出，不打新接口。
 */

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Button, Tag, Tooltip, Typography } from 'antd'
import {
  ApartmentOutlined, ArrowRightOutlined, ClockCircleOutlined, FolderOpenOutlined,
  ImportOutlined, PlusOutlined, RiseOutlined, StarOutlined, TeamOutlined,
} from '@ant-design/icons'

import { homeApi, teamApi, workspaceApi } from '@/api'
import type { Team, Workspace } from '@/api'
import MyViewsPanel from '@/pages/workspace/MyViewsPanel'
import { readRecentWorkspaces } from '@/utils/recentWorkspaces'
import type { RecentWorkspaceEntry } from '@/utils/recentWorkspaces'
import { teamRoleLabel } from '@/utils/roleLabels'
import { formatRelativeTime } from '@/utils/datetime'
import { normalizeModules, WORKSPACE_MODULE_LABEL } from '@/utils/workspaceModules'
import { useResponsive } from '@/hooks/useResponsive'
import { useFavoriteViews } from '@/hooks/useFavoriteViews'
// 本页专属样式（快速开始 / 摘要构成 / 最近更新）随 lazy chunk 加载，不占主入口 CSS 预算
import './HomeLanding.css'

const { Title, Text } = Typography

/** 最近更新的展示条数（与「最近访问」同为 5；概览块不承担完整列表职责） */
const RECENT_LIMIT = 5
/** 「我的团队」展示条数 */
const TEAM_LIMIT = 5

/** 概览块通用外壳：标题 + 计数 + 右上「查看全部 →」（C1：每块必须有出口） */
function OverviewCard({
  icon, title, count, moreLabel, testid, hint, children, onMore,
}: {
  icon: React.ReactNode
  title: string
  count?: number
  moreLabel: string
  testid: string
  /** 一句说明：解释这块的口径（避免用户猜「最近更新」到底按什么排） */
  hint?: string
  children: React.ReactNode
  onMore: () => void
}) {
  return (
    <section className="cn-home-card" data-testid={testid} aria-label={title}>
      <header className="cn-home-card-head">
        {icon}
        <span className="cn-home-card-title">{title}</span>
        {count !== undefined && <span className="cn-myviews-count" data-testid={`${testid}-count`}>{count}</span>}
        {hint && (
          <Tooltip title={hint}>
            <span className="cn-home-card-hint" aria-label={hint}>?</span>
          </Tooltip>
        )}
        <span className="cn-home-card-head-spacer" />
        <Button
          type="link"
          size="small"
          data-testid={`${testid}-more`}
          onClick={onMore}
          aria-label={moreLabel}
        >
          {moreLabel} <ArrowRightOutlined />
        </Button>
      </header>
      {children}
    </section>
  )
}

/** 按当前时段给一句问候语（同类应用首页都有的轻量「人味」；失败/未知时段回落「你好」） */
export function greetingOf(hour: number): string {
  if (hour < 5) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

export default function HomeLanding() {
  const navigate = useNavigate()
  const { isMobile } = useResponsive()

  // 与切换器 / rail / 列表页共用 queryKey，同会话不重复请求
  const { data: workspaces = [] } = useQuery<Workspace[]>({
    queryKey: ['workspaces'],
    queryFn: () => workspaceApi.list(),
  })
  const { data: teams = [] } = useQuery<Team[]>({
    queryKey: ['teams'],
    queryFn: () => teamApi.list(),
    retry: false,
  })
  const { data: summary } = useQuery({
    queryKey: ['home-summary'],
    queryFn: homeApi.summary,
    staleTime: 20_000,
    retry: false,
  })
  // 与「我的视图」面板共用缓存：摘要行要显示收藏视图数量，不想为它单开一个请求
  const { data: favoriteViews = [] } = useFavoriteViews()

  /** 我担任 owner / admin 的团队数：`current_user_role` 已在载荷里，无需后端改动（0206 C8） */
  const managedTeamCount = teams.filter(
    t => t.current_user_role === 'owner' || t.current_user_role === 'admin',
  ).length

  const byId = new Map(workspaces.map(ws => [String(ws.id), ws]))
  const recentItems = readRecentWorkspaces()
    .map(entry => ({ entry, ws: byId.get(entry.wid) }))
    .filter((row): row is { entry: RecentWorkspaceEntry; ws: Workspace } => !!row.ws)
    .slice(0, RECENT_LIMIT)

  /** 「最近更新」：本地按 `updated_at` 倒序，不新增后端请求（0208 C3 非目标已说明） */
  const recentlyUpdated = useMemo(
    () =>
      [...workspaces]
        .filter(ws => !!ws.updated_at)
        .sort((a, b) => Date.parse(b.updated_at ?? '') - Date.parse(a.updated_at ?? ''))
        .slice(0, RECENT_LIMIT),
    [workspaces],
  )

  /** 工作区 → 团队名（「我的视图」面板要显示归属，避免只看到工作区名） */
  const teamByWorkspaceId = new Map(
    workspaces.filter(ws => ws.team).map(ws => [String(ws.id), ws.team!.name] as const),
  )

  const summaryNumber = (value: number | undefined) => (value === undefined ? '—' : String(value))
  const pending = summary?.pending
  const greeting = greetingOf(new Date().getHours())

  return (
    <div className="cn-page cn-home-page" data-testid="home-landing">
      <div className="cn-home-landing-head">
        <Title level={3} style={{ margin: 0 }} data-testid="home-landing-title">
          <FolderOpenOutlined style={{ marginRight: 8 }} />概览
        </Title>
        <Text type="secondary">
          {greeting}，从这里继续上次的工作、创建新的工作区，或查看待你处理的事项
        </Text>
      </div>

      {/* ── 快速开始（0208 C3）：动作放最上方，不必先去列表页找按钮 ── */}
      <div className="cn-home-quick" data-testid="home-quick-actions">
        <Button
          type="primary"
          icon={<PlusOutlined />}
          data-testid="home-quick-new-workspace"
          onClick={() => navigate('/w?create=1')}
          style={isMobile ? { flex: 1 } : undefined}
        >
          新建工作区
        </Button>
        <Button
          icon={<TeamOutlined />}
          data-testid="home-quick-new-team"
          onClick={() => navigate('/teams?create=1')}
          style={isMobile ? { flex: 1 } : undefined}
        >
          新建团队
        </Button>
        <Button
          icon={<ImportOutlined />}
          data-testid="home-quick-import"
          onClick={() => navigate('/w?import=1')}
          style={isMobile ? { flex: 1 } : undefined}
        >
          导入工作区
        </Button>
      </div>

      {/* 摘要行（0208 C3 扩为 4 项）：数字点得下去；待我处理就地给三构成 */}
      <div className="cn-home-summary" data-testid="home-summary">
        <button
          type="button"
          className="cn-home-summary-item"
          data-testid="home-summary-workspaces"
          onClick={() => navigate('/w')}
        >
          <span className="cn-home-summary-value">{summaryNumber(summary?.workspace_count)}</span>
          <span className="cn-home-summary-label">我的工作区</span>
        </button>
        <button
          type="button"
          className="cn-home-summary-item"
          data-testid="home-summary-teams"
          onClick={() => navigate('/teams')}
        >
          <span className="cn-home-summary-value">{summaryNumber(summary?.team_count)}</span>
          <span className="cn-home-summary-label">
            我的团队{managedTeamCount > 0 && ` · 可管理 ${managedTeamCount}`}
          </span>
        </button>
        {/* 待我处理：总数（可点进收件箱）+ 四桶构成（ADR 0237 C2）。任何一项为 0 时不显示该项，避免「0 条」噪音 */}
        <div className="cn-home-summary-item cn-home-summary-item-static" data-testid="home-summary-pending">
          <button
            type="button"
            className="cn-home-summary-pending-main"
            data-testid="home-summary-pending-total"
            onClick={() => navigate('/inbox')}
            title="查看待我处理明细"
          >
            <span className="cn-home-summary-value">{summaryNumber(pending?.total)}</span>
            <span className="cn-home-summary-label">待我处理</span>
          </button>
          <span className="cn-home-summary-breakdown">
            {[
              {
                key: 'cr',
                label: '修改申请',
                value: pending?.change_requests ?? 0,
                // 表 / 文档两类在摘要是同一桶，深链里得把两个 kind 一起带上
                to: '/inbox?kind=table_change_request,document_change_request',
              },
              { key: 'issue', label: '问题', value: pending?.issues ?? 0, to: '/inbox?kind=issue' },
              { key: 'link', label: '待审链接', value: pending?.link_requests ?? 0, to: '/inbox?kind=link_request' },
              { key: 'due', label: '待复审文档', value: pending?.doc_review_due ?? 0, to: '/inbox?kind=doc_review_due' },
            ]
              .filter(item => item.value > 0)
              .map(item => (
                <button
                  key={item.key}
                  type="button"
                  className="cn-home-summary-chip"
                  data-testid={`home-summary-pending-${item.key}`}
                  onClick={() => navigate(item.to)}
                  title={`在收件箱里只看${item.label}（${item.value}）`}
                >
                  {item.label} {item.value}
                </button>
              ))}
          </span>
        </div>
        <button
          type="button"
          className="cn-home-summary-item"
          data-testid="home-summary-views"
          onClick={() => {
            // 收藏视图没有独立列表页：滚到本页右栏的「我的视图」面板（锚点由组件提供）
            const anchor = document.getElementById('my-views')
            if (anchor) anchor.scrollIntoView({ block: 'start' })
          }}
        >
          <span className="cn-home-summary-value">{summaryNumber(favoriteViews.length)}</span>
          <span className="cn-home-summary-label">收藏视图</span>
        </button>
      </div>

      <div className={isMobile ? 'cn-home-landing-grid is-mobile' : 'cn-home-landing-grid'}>
        <div className="cn-home-landing-main">
          {/* 最近访问（≤5）：出口是 /w 全部工作区 */}
          <OverviewCard
            icon={<ClockCircleOutlined />}
            title="最近访问"
            count={recentItems.length}
            moreLabel="全部工作区"
            testid="home-landing-recent"
            hint="按你本机记录的最后打开顺序，只存 localStorage、不上传"
            onMore={() => navigate('/w')}
          >
            {recentItems.length === 0 ? (
              <p className="cn-home-card-empty-text" data-testid="home-landing-recent-empty">
                进入任意工作区后，这里会记录你最近打开的 5 个（只存本机，不上传）。
              </p>
            ) : (
              <div className="cn-home-landing-list">
                {recentItems.map(({ entry, ws }) => {
                  const modules = normalizeModules(ws.modules)
                  return (
                    <button
                      key={entry.wid}
                      type="button"
                      className="cn-home-landing-row"
                      data-testid={`home-landing-recent-${ws.id}`}
                      onClick={() => navigate(entry.path)}
                    >
                      <span className="cn-home-landing-row-name">{ws.name}</span>
                      <span className="cn-home-landing-row-hint">
                        {WORKSPACE_MODULE_LABEL[modules[0]] ?? ''}
                        {entry.ts ? ` · ${formatRelativeTime(new Date(entry.ts).toISOString())}` : ''}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </OverviewCard>

          {/* 最近更新（0208 C3 新增）：按工作区 updated_at 倒序，出口 /w */}
          <OverviewCard
            icon={<RiseOutlined />}
            title="最近更新"
            count={recentlyUpdated.length}
            moreLabel="全部工作区"
            testid="home-landing-updated"
            hint="按工作区最后更新时间排序（数据表 / 文档的任何改动都会更新它）"
            onMore={() => navigate('/w')}
          >
            {recentlyUpdated.length === 0 ? (
              <p className="cn-home-card-empty-text" data-testid="home-landing-updated-empty">
                还没有工作区。用上方「新建工作区」开始，或用「导入工作区」恢复已有备份。
              </p>
            ) : (
              <div className="cn-home-landing-list">
                {recentlyUpdated.map(ws => {
                  const modules = normalizeModules(ws.modules)
                  return (
                    <button
                      key={ws.id}
                      type="button"
                      className="cn-home-landing-row"
                      data-testid={`home-landing-updated-${ws.id}`}
                      onClick={() => navigate(`/w/${ws.id}`)}
                    >
                      <span className="cn-home-landing-row-name">{ws.name}</span>
                      <span className="cn-home-landing-row-tags">
                        {modules.map(m => (
                          <Tag key={m} className="cn-home-landing-row-tag">
                            {WORKSPACE_MODULE_LABEL[m]}
                          </Tag>
                        ))}
                      </span>
                      <span className="cn-home-landing-row-hint">
                        {ws.updated_at ? formatRelativeTime(ws.updated_at) : ''}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </OverviewCard>

          {/* 我的团队（≤5）：出口是 /teams 团队列表页（0206 C3 新增） */}
          <OverviewCard
            icon={<TeamOutlined />}
            title="我的团队"
            count={teams.length}
            moreLabel="全部团队"
            testid="home-landing-teams"
            onMore={() => navigate('/teams')}
          >
            {teams.length === 0 ? (
              <div className="cn-home-card-empty" data-testid="home-landing-teams-empty">
                <p className="cn-home-card-empty-text">还没有团队</p>
                <Button
                  type="primary"
                  icon={<PlusOutlined />}
                  data-testid="home-landing-create-team"
                  onClick={() => navigate('/teams?create=1')}
                >
                  新建团队
                </Button>
              </div>
            ) : (
              <div className="cn-home-landing-list">
                {teams.slice(0, TEAM_LIMIT).map(team => (
                  <button
                    key={team.id}
                    type="button"
                    className="cn-home-teams-row"
                    data-testid={`home-landing-team-${team.id}`}
                    onClick={() => navigate(`/teams/${team.id}`)}
                  >
                    <span className="cn-home-teams-icon" aria-hidden><ApartmentOutlined /></span>
                    <span className="cn-home-teams-name">{team.name}</span>
                    <span className="cn-home-teams-hint">
                      {teamRoleLabel(team.current_user_role)} · {team.member_count ?? 0} 成员 · {team.workspace_count ?? 0} 工作区
                    </span>
                    <ArrowRightOutlined className="cn-home-teams-arrow" aria-hidden />
                  </button>
                ))}
              </div>
            )}
          </OverviewCard>
        </div>

        <aside className="cn-home-landing-aside" data-testid="home-landing-aside">
          {/* 我的视图：`MyViewsPanel` **自带标题头**（星标 + 「我的视图」+ 计数），
              这里不能再套一层，否则页面上会出现两个「我的视图」（需求 0206 修复）。
              组件内还带 `id="my-views"` 深链锚点与滚动定位，外层重复头会干扰视觉层级。

              与「我的团队 / 最近访问」不同，本页**完整渲染**全部收藏视图而不是截断 ≤5：
              收藏视图没有独立的「全部视图」页可作出口，截断会让多出来的视图无处可去
              （概览块的「每块有出口」约束在此由「完整渲染」替代「查看全部 →」）。 */}
          <MyViewsPanel teamByWorkspaceId={teamByWorkspaceId} />
        </aside>
      </div>

      {/* 收藏视图入口的提示：摘要行滚到右栏若已在视口内，视觉上没有反馈，这里给一句说明 */}
      <p className="cn-home-footnote" data-testid="home-footnote">
        <StarOutlined /> 收藏视图在右侧「我的视图」中管理；在数据表的视图栏点星标即可收藏。
      </p>
    </div>
  )
}
