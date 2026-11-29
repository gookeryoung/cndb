/** 团队 / 工作区统一切换器（需求 0157 C1 / C2 / C4；需求 0204 C3 扩展）。
 *
 * 顶栏「工作区名 ▾」与移动端导航共用：按团队分组列出工作区（团队单层、组内平铺，无树），
 * 组头提供团队页入口，底部提供「全部工作区 / 新建工作区 / 新建团队」。
 * 只消费 `GET /workspaces` 与 `GET /teams` 的既有载荷，不新增请求（C6）。
 * 无当前工作区（主页 / 团队页）时触发按钮显示动词短语「选择工作区」，
 * 表明这是入口而非层级标签。
 *
 * **0204 C3**：面板新增**常驻**的「我的团队」分组 —— 团队成员浮在分组里（组头带团队页入口），
 * 无团队时该分组只渲染一行空态说明 + 「新建团队」行。此前「团队」这个概念在面板里只以
 * 工作区分组标题的形式出现，无团队时整块不存在，未加入团队的用户完全感知不到它的存在。
 */

import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Input, Popover, Tooltip } from 'antd'
import {
  ApartmentOutlined, FolderOutlined, PlusOutlined, SearchOutlined, SettingOutlined,
  StarFilled,
} from '@ant-design/icons'

import type { Team, Workspace } from '@/api'
import { workspaceRoleLabel } from '@/utils/roleLabels'
import { groupWorkspacesByTeam } from '@/pages/workspace/workspaceGroups'

export interface ScopeSwitcherProps {
  teams: Team[]
  workspaces: Workspace[]
  /** 当前工作区 id（高亮 + 触发按钮文案） */
  currentWorkspaceId?: string | number
  /** 触发按钮是否显示文案（移动端仅图标） */
  showLabel?: boolean
  /** 触发按钮文案前缀（团队名 / 「个人」）：仅当顶栏团队面包屑收起时传入，
   * 避免团队名与面包屑重复出现；桌面完整档由面包屑承担归属信息。 */
  prefix?: string
  /** 工作区跳转地址（默认 `/w/<id>`；工作区上下文内传入“同一模块段”地址） */
  workspaceHref?: (workspace: Workspace) => string
  /** 团队页跳转（默认 `/teams/<id>`） */
  teamHref?: (team: { id: number | string; name: string }) => string
}

/** 内部：分组面板（Popover content） */
export function ScopeSwitcherPanel({
  teams, workspaces, currentWorkspaceId, onPickWorkspace, onPickTeam, onAllWorkspaces,
  onCreateWorkspace, onCreateTeam, onManageTeams, onClose,
}: {
  teams: Team[]
  workspaces: Workspace[]
  currentWorkspaceId?: string | number
  onPickWorkspace: (ws: Workspace) => void
  onPickTeam: (team: { id: number | string; name: string }) => void
  onAllWorkspaces: () => void
  onCreateWorkspace: () => void
  /** 需求 0204 C3：新建团队（一级动作，常驻分组内 + 底栏各一处） */
  onCreateTeam: () => void
  onManageTeams: () => void
  onClose: () => void
}) {
  const [keyword, setKeyword] = useState('')
  const showSearch = teams.length + workspaces.length > 8
  const q = keyword.trim().toLowerCase()

  const filtered = useMemo(() => {
    if (!q) return workspaces
    const teamNameHit = new Set(
      teams.filter(t => t.name.toLowerCase().includes(q)).map(t => String(t.id)),
    )
    return workspaces.filter(ws =>
      (ws.name ?? '').toLowerCase().includes(q)
      || (ws.description ?? '').toLowerCase().includes(q)
      || (ws.team_id != null && teamNameHit.has(String(ws.team_id))),
    )
  }, [workspaces, teams, q])

  const pinned = filtered.filter(ws => ws.pinned)
  const groups = useMemo(
    () => groupWorkspacesByTeam(filtered, teams),
    [filtered, teams],
  )

  const renderRow = (ws: Workspace) => {
    const active = currentWorkspaceId != null && String(ws.id) === String(currentWorkspaceId)
    return (
      <button
        key={ws.id}
        type="button"
        className={active ? 'cn-scope-row cn-scope-row-active' : 'cn-scope-row'}
        data-testid={`scope-ws-${ws.id}`}
        aria-current={active ? 'true' : undefined}
        onClick={() => { onPickWorkspace(ws); onClose() }}
      >
        <FolderOutlined className="cn-scope-row-icon" />
        <span className="cn-scope-row-name">{ws.name}</span>
        {ws.current_user_role && (
          <span className="cn-scope-row-role">{workspaceRoleLabel(ws.current_user_role)}</span>
        )}
      </button>
    )
  }

  return (
    <div
      className="cn-scope-panel"
      data-testid="scope-switcher-panel"
      role="dialog"
      aria-label="切换团队或工作区"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}
    >
      {showSearch && (
        <div className="cn-scope-search">
          <Input
            allowClear
            autoFocus
            size="small"
            prefix={<SearchOutlined />}
            placeholder="搜索团队 / 工作区…"
            aria-label="搜索团队或工作区"
            value={keyword}
            onChange={e => setKeyword(e.target.value)}
            data-testid="scope-search-input"
          />
        </div>
      )}

      <div className="cn-scope-body">
        {pinned.length > 0 && (
          <section className="cn-scope-section" data-testid="scope-group-starred">
            <div className="cn-scope-section-head">
              <StarFilled style={{ color: '#f59e0b' }} />
              <span>收藏工作区</span>
              <span className="cn-scope-count">{pinned.length}</span>
            </div>
            {pinned.map(renderRow)}
          </section>
        )}

        {/* 无团队时的一级引导（需求 0204 C3）—— 此前无团队时面板里根本看不到「团队」，
            未加入者无法感知这个层级存在。有团队时不渲染本块（团队已在下方工作区分组
            标题与底栏「全部团队」入口里出现，再列一遍就是重复堆叠同一入口）。 */}
        {teams.length === 0 && (
          <section className="cn-scope-section" data-testid="scope-group-teams-empty">
            <div className="cn-scope-section-head">
              <ApartmentOutlined />
              <span className="cn-scope-section-title">我的团队</span>
              <span className="cn-scope-count">0</span>
            </div>
            <div className="cn-scope-team-empty" data-testid="scope-team-empty">
              你还没有加入团队。团队用于统一管理工作区的成员与策略。
            </div>
            <button
              type="button"
              className="cn-scope-row cn-scope-row-action"
              data-testid="scope-team-empty-create"
              onClick={() => { onCreateTeam(); onClose() }}
            >
              <PlusOutlined className="cn-scope-row-icon" />
              <span className="cn-scope-row-name">新建团队</span>
            </button>
          </section>
        )}

        {groups.map(group => {
          const team = group.team
          return (
          <section
            key={group.key}
            className="cn-scope-section"
            data-testid={`scope-group-${group.key}`}
          >
            <div className="cn-scope-section-head">
              <ApartmentOutlined />
              <span className="cn-scope-section-title">{group.title}</span>
              <span className="cn-scope-count">{group.workspaces.length}</span>
              {!group.isPersonal && team && (
                <Tooltip title={`打开「${group.title}」团队页`}>
                  <Button
                    type="text"
                    size="small"
                    className="cn-scope-manage"
                    icon={<SettingOutlined />}
                    aria-label={`管理团队「${group.title}」`}
                    data-testid={`scope-manage-team-${team.id}`}
                    onClick={() => { onPickTeam(team); onClose() }}
                  />
                </Tooltip>
              )}
            </div>
            {group.workspaces.map(renderRow)}
          </section>
          )
        })}

        {filtered.length === 0 && (
          <div className="cn-scope-empty">没有匹配「{keyword.trim()}」的团队或工作区</div>
        )}
      </div>

      <div className="cn-scope-footer">
        <button
          type="button"
          className="cn-scope-footer-btn"
          data-testid="scope-all-workspaces"
          onClick={() => { onAllWorkspaces(); onClose() }}
        >
          全部工作区
        </button>
        <span className="cn-scope-footer-spacer" />
        <Button
          size="small"
          type="text"
          icon={<PlusOutlined />}
          data-testid="scope-create-workspace"
          onClick={() => { onCreateWorkspace(); onClose() }}
        >
          新建
        </Button>
        <Button
          size="small"
          type="text"
          icon={<PlusOutlined />}
          data-testid="scope-create-team"
          onClick={() => { onCreateTeam(); onClose() }}
        >
          新建团队
        </Button>
        <Button
          size="small"
          type="text"
          icon={<ApartmentOutlined />}
          data-testid="scope-manage-teams"
          onClick={() => { onManageTeams(); onClose() }}
        >
          全部团队
        </Button>
      </div>
    </div>
  )
}

/** 顶栏切换器 —— 触发按钮 + 分组面板 */
export default function ScopeSwitcher({
  teams, workspaces, currentWorkspaceId, showLabel = true, prefix, workspaceHref, teamHref,
  onCreateTeam,
}: ScopeSwitcherProps & {
  /** 新建团队（需求 0204 C3）：由壳层打开共享新建弹窗；缺省时回退为跳 `/teams` */
  onCreateTeam?: () => void
}) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const current = workspaces.find(ws => String(ws.id) === String(currentWorkspaceId))

  // 路由变化（如从面板跳转后返回）关闭面板，避免残留
  useEffect(() => { setOpen(false) }, [currentWorkspaceId])

  const content = (
    <ScopeSwitcherPanel
      teams={teams}
      workspaces={workspaces}
      currentWorkspaceId={currentWorkspaceId}
      onPickWorkspace={ws => navigate(workspaceHref ? workspaceHref(ws) : `/w/${ws.id}`)}
      onPickTeam={team => navigate(teamHref ? teamHref(team) : `/teams/${team.id}`)}
      onAllWorkspaces={() => navigate('/w')}
      onCreateWorkspace={() => navigate('/w?create=1')}
      onCreateTeam={() => { if (onCreateTeam) onCreateTeam(); else navigate('/teams') }}
      onManageTeams={() => navigate('/teams')}
      onClose={() => setOpen(false)}
    />
  )

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      placement="bottomLeft"
      arrow={false}
      content={content}
      overlayClassName="cn-scope-popover"
    >
      <Button
        type="text"
        icon={<FolderOutlined />}
        data-testid="ws-switch-btn"
        aria-label={current ? `切换工作区（当前：${current.name}）` : '切换工作区'}
        aria-expanded={open}
      >
        {showLabel && (current
          ? (
            <span className="cn-scope-trigger-label">
              {prefix && (
                <>
                  <span className="cn-scope-trigger-prefix">{prefix}</span>
                  <span className="cn-scope-trigger-sep" aria-hidden>/</span>
                </>
              )}
              <span className="cn-scope-trigger-name">{current.name}</span>
            </span>
          )
          : '选择工作区')}
      </Button>
    </Popover>
  )
}
