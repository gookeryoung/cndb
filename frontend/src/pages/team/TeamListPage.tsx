/** 团队列表页（需求 0206 C3 建立 → **需求 0208 C4 对齐「全部工作区」的可用度**）.
 *
 * 为什么需要这一页：`/teams` 此前直接 `<Navigate>` 到第一个团队，于是
 *  ① 团队域只有「某团队详情」，缺列表层；
 *  ② 顶栏切换器底栏、移动端抽屉、主页 rail 里的「全部团队」入口在这个语义下
 *     实际是「跳到某一个团队」—— 入口名字与落地行为不符；
 *  ③ 团队多了以后无法在一个地方看全 / 比较（成员数、工作区数、我的角色）。
 *
 * **0208 C4 补齐的能力**（与 `WorkspaceList` 同范式，不另起一套视觉语言）：
 *  搜索（名称 / 描述 / slug）→ 角色筛选 chips（全部 / 所有者 / 管理员 / 成员）
 *  → 分组（可管理 / 仅参与，可折叠）→ 行展开详情（团队策略四项 + 进入入口）。
 *  空态与骨架屏也改为工作区列表的口径。
 *
 * 口径（与后端一致，不变）：
 * - `GET /teams` 只返回**本人所属**团队（非成员 404，ADR 0153 D4 / H49、H50）；
 *   因此本页不枚举、不搜索团队目录，也没有「加入团队」通道（属 0204 P2，须 ADR）；
 * - 团队单层扁平，列表**平铺无树**（ADR 0153 C1）；
 * - 删除团队在「团队详情 → 策略 · 危险区」，本页只做**管理入口的集合**，不复制危险动作。
 *
 * 与 `/teams/:tid` 的关系：本页只负责「选哪个团队」，选中后进入既有团队页（行为完全不变）。
 */

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Button, Empty, Form, Skeleton, Tag, Tooltip, Typography } from 'antd'
import {
  ApartmentOutlined, ArrowRightOutlined, CaretRightOutlined, PlusOutlined,
  SafetyCertificateOutlined, SettingOutlined, TeamOutlined, UserOutlined,
} from '@ant-design/icons'

import { teamApi } from '@/api'
import type { Team } from '@/api'
import CreateTeamModal, { type CreateTeamValues } from '@/components/CreateTeamModal'
import SearchInput from '@/components/SearchInput'
import { useTeamCreate } from '@/hooks/useTeamCreate'
import { useCreateParam } from '@/hooks/useCreateParam'
import { useResponsive } from '@/hooks/useResponsive'
import { usePersistedState } from '@/utils/persistedState'
import { TEAM_ROLE_COLOR, teamRoleLabel } from '@/utils/roleLabels'
import {
  allowedModulesLabel, canManageTeam, defaultWorkspaceRoleLabel, filterTeamsByRole,
  filterTeamsBySearch, groupTeamsByManageability, memberInviteLabel, storageQuotaLabel,
  teamRoleOptions, type TeamRoleFilter,
} from './teamListModel'
// 本页专属样式随 lazy chunk 加载，不占主入口 CSS 预算（docs/DESIGN_SYSTEM.md §1.1）
import './TeamListPage.css'

const { Title, Text } = Typography

export default function TeamListPage() {
  const navigate = useNavigate()
  const { isMobile } = useResponsive()

  const [createOpen, setCreateOpen] = useState(false)
  const [createForm] = Form.useForm<CreateTeamValues>()
  // 与 0204 一致：`/teams?create=1` 打开共享新建弹窗（rail / 命令面板 / 首页快速动作的落点）
  useCreateParam(() => setCreateOpen(true))

  const [search, setSearch] = useState('')
  /** 角色筛选持久化：与工作区列表的 `cndb_home_scope` 同口径（刷新后保持） */
  const [roleFilter, setRoleFilter] = usePersistedState<TeamRoleFilter>('cndb_team_role_filter', 'all')
  /** 折叠的分组 key：默认全部展开，只记用户手动收起过的组 */
  const [collapsedGroups, setCollapsedGroups] = usePersistedState<string[]>(
    'cndb_team_group_collapsed', [],
  )
  /** 已展开的团队 id 集合（允许多行同时展开，与工作区列表一致） */
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())

  const { data: teams = [], isLoading } = useQuery<Team[]>({
    queryKey: ['teams'],
    queryFn: () => teamApi.list(),
  })

  // 需求 0204 C4：全站共用同一 hook 与同一弹窗组件
  const { create, creating } = useTeamCreate({
    onCreated: () => { setCreateOpen(false); createForm.resetFields() },
  })

  /** 持久化取值可能已失效（团队角色变化）：归一为合法筛选，避免列表空白 */
  const effectiveRole: TeamRoleFilter = useMemo(() => {
    if (roleFilter === 'all') return 'all'
    const valid = teamRoleOptions(teams).some(o => o.value === roleFilter && o.count > 0)
    return valid ? roleFilter : 'all'
  }, [roleFilter, teams])

  const roleChips = useMemo(() => teamRoleOptions(teams), [teams])
  const filtered = useMemo(
    () => filterTeamsByRole(filterTeamsBySearch(teams, search), effectiveRole),
    [teams, search, effectiveRole],
  )
  const groups = useMemo(() => groupTeamsByManageability(filtered), [filtered])

  const toggleGroup = (key: string) => {
    setCollapsedGroups(prev => (
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    ))
  }
  const toggleExpand = (id: number | string) => {
    const key = String(id)
    setExpandedIds(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const enterTeam = (team: Team) => navigate(`/teams/${team.id}`)

  /** 单行：收起态只给名称 / 角色 / 规模 + 展开箭头，展开后才是策略细节（与工作区列表一致） */
  const renderRow = (team: Team) => {
    const expanded = expandedIds.has(String(team.id))
    const manageable = canManageTeam(team)
    return (
      <div
        key={team.id}
        className={`cn-team-list-item${expanded ? ' is-expanded' : ''}`}
        data-testid={`team-list-item-${team.id}`}
      >
        <div className="cn-team-list-row-main">
          <Tooltip title={expanded ? '收起详情' : '展开详情'}>
            <Button
              type="text"
              size="small"
              aria-expanded={expanded}
              aria-label={`${expanded ? '收起' : '展开'}「${team.name}」`}
              data-testid={`team-list-expand-${team.id}`}
              icon={<CaretRightOutlined rotate={expanded ? 90 : 0} />}
              onClick={event => { event.stopPropagation(); toggleExpand(team.id) }}
            />
          </Tooltip>

          <button
            type="button"
            className="cn-team-list-row"
            data-testid={`team-list-row-${team.id}`}
            onClick={() => enterTeam(team)}
          >
            <span className="cn-team-list-icon" aria-hidden>
              {manageable ? <SafetyCertificateOutlined /> : <ApartmentOutlined />}
            </span>
            <span className="cn-team-list-main">
              <span className="cn-team-list-name">
                <span className="cn-team-list-name-text" title={team.name}>{team.name}</span>
                <Tag color={TEAM_ROLE_COLOR[team.current_user_role ?? 'member']}>
                  {teamRoleLabel(team.current_user_role)}
                </Tag>
              </span>
              <span className="cn-team-list-meta">
                {team.member_count ?? 0} 成员 · {team.workspace_count ?? 0} 工作区
                {team.description ? ` · ${team.description}` : ''}
              </span>
            </span>
            <ArrowRightOutlined className="cn-team-list-arrow" aria-hidden />
          </button>
        </div>

        {expanded && (
          <div className="cn-team-detail" data-testid={`team-list-detail-${team.id}`}>
            <dl className="cn-team-detail-grid">
              <div>
                <dt><UserOutlined /> 默认工作区角色</dt>
                <dd data-testid={`team-list-detail-role-${team.id}`}>{defaultWorkspaceRoleLabel(team)}</dd>
              </div>
              <div>
                <dt>可用模块</dt>
                <dd data-testid={`team-list-detail-modules-${team.id}`}>{allowedModulesLabel(team)}</dd>
              </div>
              <div>
                <dt>成员邀请</dt>
                <dd data-testid={`team-list-detail-invite-${team.id}`}>{memberInviteLabel(team)}</dd>
              </div>
              <div>
                <dt>存储配额</dt>
                <dd data-testid={`team-list-detail-quota-${team.id}`}>{storageQuotaLabel(team)}</dd>
              </div>
            </dl>
            <Text type="secondary" className="cn-team-detail-note">
              团队角色只决定管理面；能否读写某个工作区，仍由该工作区的成员角色决定。
            </Text>
            <div className="cn-team-detail-actions">
              <Button
                size="small"
                type="primary"
                icon={<ArrowRightOutlined />}
                data-testid={`team-list-enter-${team.id}`}
                onClick={() => enterTeam(team)}
              >
                打开团队
              </Button>
              {manageable && (
                <Button
                  size="small"
                  icon={<SettingOutlined />}
                  data-testid={`team-list-policy-${team.id}`}
                  onClick={() => navigate(`/teams/${team.id}?section=policy`)}
                >
                  团队策略
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="cn-page cn-page-width" data-testid="team-list-page">
      {/* 单板块：本页只做「团队列表」一件事（需求 0206 C3）。
          0208 C4 续修：外壳与「全部工作区」共用同一把尺 `.cn-list-panel`
          （标题 + 搜索 + 主操作 + 角色筛选 + 列表收进同一张卡片），
          两页同一层级，切页时左右边界与留白不再跳。 */}
      <div className="cn-list-panel" data-testid="team-list-panel">
        {/* 工具栏 —— 与「全部工作区」同口径：移动端纵向堆叠（标题整行、搜索框占满、
            按钮均分），桌面端标题在左、搜索与主操作在右，避免固定宽度导致横向溢出 */}
        <div
          className="cn-team-list-toolbar"
          data-testid="team-list-toolbar"
          style={{
            flexDirection: isMobile ? 'column' : 'row',
            justifyContent: 'space-between',
            alignItems: isMobile ? 'stretch' : 'center',
          }}
        >
          <div className="cn-team-list-head">
            <Title level={3} style={{ margin: 0 }} data-testid="team-list-title">
              <TeamOutlined style={{ marginRight: 8 }} />全部团队
            </Title>
            <Text type="secondary" className="cn-team-list-sub">
              团队是工作区的组织层：统一管理成员、策略与团队内工作区；数据权限仍在各工作区
            </Text>
          </div>
          <div className="cn-team-list-actions">
            {!isLoading && teams.length > 0 && (
              <SearchInput
                size="middle"
                placeholder="搜索团队名称 / 描述…"
                style={{ width: isMobile ? '100%' : 260 }}
                value={search}
                onChange={event => setSearch((event.target as HTMLInputElement).value)}
                data-testid="team-list-search"
              />
            )}
            <Button
              type="primary"
              icon={<PlusOutlined />}
              data-testid="team-list-create"
              onClick={() => setCreateOpen(true)}
              style={isMobile ? { flex: 1 } : undefined}
            >
              新建团队
            </Button>
          </div>
        </div>

        {/* 角色筛选 chips + 筛选结果计数（与全部工作区的团队 chips 同一套样式与位置：
            紧贴工具栏下方、列表之上） */}
        {!isLoading && teams.length > 0 && (
          <div className="cn-ws-team-chips" role="group" aria-label="按我的团队角色筛选">
            {roleChips.map(chip => {
              const active = String(effectiveRole) === String(chip.value)
              return (
                <button
                  key={String(chip.value)}
                  type="button"
                  className={active ? 'cn-ws-team-chip cn-ws-team-chip-active' : 'cn-ws-team-chip'}
                  aria-pressed={active}
                  data-testid={`team-list-role-chip-${chip.value}`}
                  onClick={() => setRoleFilter(active ? 'all' : chip.value)}
                >
                  {chip.label}
                  <span className="cn-ws-team-chip-count">{chip.count}</span>
                </button>
              )
            })}
            <span className="cn-team-list-toolbar-hint" data-testid="team-list-filtered-count">
              {filtered.length === teams.length
                ? `共 ${teams.length} 个团队`
                : `筛选出 ${filtered.length} / ${teams.length} 个团队`}
            </span>
          </div>
        )}

        {isLoading ? (
        /* 骨架屏改为行式，与工作区列表同口径（此前是 3 行段落骨架，切换页面会跳动） */
        <div data-testid="team-list-skeleton" role="status">
          <span style={{
            position: 'absolute', width: 1, height: 1, overflow: 'hidden',
            clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap',
          }}>加载中…</span>
          <div className="cn-team-list">
            {Array.from({ length: 6 }).map((_, index) => (
              <div className="cn-team-list-item" key={index}>
                <div className="cn-team-list-row-main">
                  <Skeleton active title={false} paragraph={{ rows: 1, width: '60%' }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : teams.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="还没有团队。团队用于统一管理多个工作区的成员与策略（不会改变工作区内的数据权限）。"
          data-testid="team-list-empty"
        >
          <Button
            type="primary"
            icon={<PlusOutlined />}
            data-testid="team-list-empty-create"
            onClick={() => setCreateOpen(true)}
          >
            新建团队
          </Button>
        </Empty>
      ) : filtered.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={search ? `没有匹配「${search}」的团队` : '当前筛选下没有团队'}
          data-testid="team-list-no-match"
        >
          <Button
            data-testid="team-list-clear-filter"
            onClick={() => { setSearch(''); setRoleFilter('all') }}
          >
            清除筛选
          </Button>
        </Empty>
      ) : (
        <div className="cn-team-list" data-testid="team-list">
          {groups.map(group => {
            const collapsed = collapsedGroups.includes(group.key)
            return (
              <section
                key={group.key}
                className="cn-team-list-group"
                data-testid={`team-list-group-${group.key}`}
                data-collapsed={collapsed ? 'true' : undefined}
              >
                <div className="cn-team-list-group-head">
                  <button
                    type="button"
                    className="cn-ws-group-toggle"
                    aria-expanded={!collapsed}
                    aria-label={`${collapsed ? '展开' : '收起'}「${group.title}」`}
                    data-testid={`team-list-group-toggle-${group.key}`}
                    onClick={() => toggleGroup(group.key)}
                  >
                    <CaretRightOutlined rotate={collapsed ? 0 : 90} />
                  </button>
                  <span className="cn-team-list-group-title">{group.title}</span>
                  <span className="cn-ws-group-count">{group.teams.length}</span>
                  <span className="cn-team-list-group-hint">{group.hint}</span>
                </div>
                {!collapsed && (
                  <div className="cn-team-list-rows">{group.teams.map(renderRow)}</div>
                )}
              </section>
            )
          })}
        </div>
        )}
      </div>

      <CreateTeamModal
        open={createOpen}
        form={createForm}
        loading={creating}
        onCancel={() => { setCreateOpen(false); createForm.resetFields() }}
        onOk={values => create(values)}
      />
    </div>
  )
}
