/** 概览首页（需求 0206 C1）—— 主页的「概览」层，与工作区列表 / 团队列表分离.
 *
 * 为什么单独成页：`/w` 此前既是首页又是工作区列表，于是首页该有的东西（我的团队、
 * 我的视图、最近访问）只能往列表页里塞，页面越堆越杂；而团队域又缺列表页，导致
 * 「全部团队」入口实际跳到某一个团队（`TeamPage.tsx` 的 `<Navigate>`）。职责分层后：
 *
 *   /home   概览（本页）      —— 摘要 + 我的团队 + 我的视图 + 最近访问，每块都有「查看全部 →」
 *   /w      全部工作区（纯列表）
 *   /teams  全部团队（列表页）
 *
 * 设计口径：
 *  - **每块必须有出口**：概览块只放「最近 / 最相关」的少量条目，右上角一律给
 *    「查看全部 →」指向对应的纯列表页。没有出口的概览块是死胡同（GitHub / Vercel
 *    Dashboard 同款约束）。
 *  - **刻意稀疏**：摘要行一行 3 项，列表块最多 5 行；首页不承担管理工作台职责。
 *  - **降级不阻断**：`home/summary` 失败只让摘要数字显示为「—」，其余块照常
 *    （沿用 ADR 0160 I5「辅助信息失败不影响主入口」）。
 *  - **不新增请求**：团队 / 工作区 / 收藏视图全部复用既有 queryKey，与顶部切换器、
 *    rail、列表页同会话共享缓存（C6「不新增后端调用」）。
 */

import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Button, Tooltip, Typography } from 'antd'
import {
  ApartmentOutlined, ArrowRightOutlined, ClockCircleOutlined, FolderOpenOutlined,
  PlusOutlined, TeamOutlined,
} from '@ant-design/icons'

import { homeApi, teamApi, workspaceApi } from '@/api'
import type { Team, Workspace } from '@/api'
import MyViewsPanel from '@/pages/workspace/MyViewsPanel'
import { useFavoriteViews } from '@/hooks/useFavoriteViews'
import { readRecentWorkspaces } from '@/utils/recentWorkspaces'
import type { RecentWorkspaceEntry } from '@/utils/recentWorkspaces'
import { teamRoleLabel } from '@/utils/roleLabels'
import { formatRelativeTime } from '@/utils/datetime'
import { normalizeModules, WORKSPACE_MODULE_LABEL } from '@/utils/workspaceModules'
import { useResponsive } from '@/hooks/useResponsive'

const { Title, Text } = Typography

/** 概览块通用外壳：标题 + 计数 + 右上「查看全部 →」（C1：每块必须有出口） */
function OverviewCard({
  icon, title, count, moreHref, moreLabel, testid, children, onMore,
}: {
  icon: React.ReactNode
  title: string
  count?: number
  moreHref?: string
  moreLabel: string
  testid: string
  children: React.ReactNode
  onMore: () => void
}) {
  return (
    <section className="cn-home-card" data-testid={testid} aria-label={title}>
      <header className="cn-home-card-head">
        {icon}
        <span className="cn-home-card-title">{title}</span>
        {count !== undefined && <span className="cn-myviews-count" data-testid={`${testid}-count`}>{count}</span>}
        <span className="cn-home-card-head-spacer" />
        <Button
          type="link"
          size="small"
          data-testid={`${testid}-more`}
          onClick={onMore}
          aria-label={`${moreLabel}（${moreHref ?? ''}）`}
        >
          {moreLabel} <ArrowRightOutlined />
        </Button>
      </header>
      {children}
    </section>
  )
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
  const { data: favoriteViews = [] } = useFavoriteViews()

  /** 我担任 owner / admin 的团队数：`current_user_role` 已在载荷里，无需后端改动（C8） */
  const managedTeamCount = teams.filter(
    t => t.current_user_role === 'owner' || t.current_user_role === 'admin',
  ).length

  const byId = new Map(workspaces.map(ws => [String(ws.id), ws]))
  const recentItems = readRecentWorkspaces()
    .map(entry => ({ entry, ws: byId.get(entry.wid) }))
    .filter((row): row is { entry: RecentWorkspaceEntry; ws: Workspace } => !!row.ws)
    .slice(0, 5)

  /** 工作区 → 团队名（「我的视图」面板要显示归属，避免只看到工作区名） */
  const teamByWorkspaceId = new Map(
    workspaces.filter(ws => ws.team).map(ws => [String(ws.id), ws.team!.name] as const),
  )

  const summaryNumber = (value: number | undefined) => (value === undefined ? '—' : String(value))

  return (
    <div className="cn-page cn-home-page" data-testid="home-landing">
      <div className="cn-home-landing-head">
        <Title level={3} style={{ margin: 0 }} data-testid="home-landing-title">
          <FolderOpenOutlined style={{ marginRight: 8 }} />概览
        </Title>
        <Text type="secondary">从这里进入工作区、团队或继续上次的工作</Text>
      </div>

      {/* 摘要行：一行三项，刻意稀疏（C1）。待办聚合失败只把数字降级为「—」 */}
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
        <Tooltip
          title={`待我处理：修改申请 ${summary?.pending.change_requests ?? 0} · 问题 ${summary?.pending.issues ?? 0} · 待审链接 ${summary?.pending.link_requests ?? 0}`}
        >
          <button
            type="button"
            className="cn-home-summary-item"
            data-testid="home-summary-pending"
            onClick={() => navigate('/w')}
          >
            <span className="cn-home-summary-value">{summaryNumber(summary?.pending.total)}</span>
            <span className="cn-home-summary-label">待我处理</span>
          </button>
        </Tooltip>
      </div>

      <div className={isMobile ? 'cn-home-landing-grid is-mobile' : 'cn-home-landing-grid'}>
        <div className="cn-home-landing-main">
          {/* 我的团队（≤5）：出口是 /teams 团队列表页（0206 C3 新增） */}
          <OverviewCard
            icon={<TeamOutlined />}
            title="我的团队"
            count={teams.length}
            moreHref="/teams"
            moreLabel="全部团队"
            testid="home-landing-teams"
            onMore={() => navigate('/teams')}
          >
            {teams.length === 0 ? (
              <div className="cn-home-card-empty" data-testid="home-landing-teams-empty">
                <p className="cn-home-card-empty-text">
                  团队是工作区的组织层：统一管理成员、策略与团队内工作区。
                  团队成员默认仍看不到工作区数据，数据权限始终由各工作区成员角色决定。
                </p>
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
                {teams.slice(0, 5).map(team => (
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

          {/* 最近访问（≤5）：出口是 /w 全部工作区 */}
          <OverviewCard
            icon={<ClockCircleOutlined />}
            title="最近访问"
            count={recentItems.length}
            moreHref="/w"
            moreLabel="全部工作区"
            testid="home-landing-recent"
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
        </div>

        <aside className="cn-home-landing-aside" data-testid="home-landing-aside">
          {/* 我的视图（复用既有面板：拖拽排序 / 展开详情 / 深链全部保留） */}
          <div className="cn-home-card-aside-wrap">
            <div className="cn-home-card-head cn-home-card-head-aside">
              <span className="cn-home-card-title">我的视图</span>
              <span className="cn-myviews-count">{favoriteViews.length}</span>
            </div>
            <MyViewsPanel teamByWorkspaceId={teamByWorkspaceId} />
          </div>
        </aside>
      </div>
    </div>
  )
}
