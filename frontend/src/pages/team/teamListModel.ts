/** 全部团队列表的纯逻辑（需求 0208 C4）—— 对齐「全部工作区」的可用度.
 *
 * 为什么单独成模块：搜索 / 角色筛选 / 分组 / 策略文案都是**判定**，不是渲染。
 * 抽成纯函数后可进 `pure-tests`（node 环境，比 jsdom 快约 7 倍），也让
 * 「团队多了怎么收窄」「谁能管理」这些口径只在一处定义。
 *
 * 口径约束（与后端一致，不变）：
 * - `GET /teams` 只返回**本人所属**团队（非成员 404，ADR 0153 D4 / H49 / H50），
 *   因此这里没有「搜索团队目录」「加入团队」这类能力，只是对**已有列表**的视图操作；
 * - 团队单层扁平、不嵌套（ADR 0153 C1），分组只有「可管理 / 仅参与」两档，
 *   不做树、不做任意分组。
 */

import type { Team, TeamRole } from '@/api'

/** 角色筛选取值：全部 / 具体团队角色 */
export type TeamRoleFilter = 'all' | TeamRole

/** 角色筛选 chips（全部 / 所有者 / 管理员 / 成员，带计数） */
export function teamRoleOptions(
  teams: readonly Team[],
): Array<{ value: TeamRoleFilter; label: string; count: number }> {
  const countOf = (role: TeamRole) => teams.filter(t => t.current_user_role === role).length
  return [
    { value: 'all', label: '全部', count: teams.length },
    { value: 'owner', label: '团队所有者', count: countOf('owner') },
    { value: 'admin', label: '团队管理员', count: countOf('admin') },
    { value: 'member', label: '团队成员', count: countOf('member') },
  ]
}

/** 按角色筛选（`all` 原样返回） */
export function filterTeamsByRole(teams: readonly Team[], role: TeamRoleFilter): Team[] {
  if (role === 'all') return [...teams]
  return teams.filter(t => t.current_user_role === role)
}

/** 按名称 / 描述搜索（大小写不敏感，去首尾空格；空查询原样返回） */
export function filterTeamsBySearch(teams: readonly Team[], query: string): Team[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...teams]
  return teams.filter(
    team =>
      (team.name ?? '').toLowerCase().includes(q) ||
      (team.description ?? '').toLowerCase().includes(q) ||
      (team.slug ?? '').toLowerCase().includes(q),
  )
}

/** 是否具备团队管理面（owner / admin）：与 `TeamPage` 的 `canManageMembers` 同口径 */
export function canManageTeam(team: Team): boolean {
  return team.current_user_role === 'owner' || team.current_user_role === 'admin'
}

export interface TeamGroup {
  key: 'manageable' | 'member'
  title: string
  /** 分组说明：解释这一组意味着什么（避免「可管理」被误读成能看到数据） */
  hint: string
  teams: Team[]
}

/**
 * 按「管理面」分组：可管理（owner+admin）→ 仅参与（member）。
 *
 * 排序口径与团队列表保持一致：组内按 `updated_at` 倒序（最近有活动的靠前），
 * 同值按名称稳定兜底（与 `workspaceGroups.compareTeams` 同一思路）。
 * 空组不返回 —— 避免出现「可管理 0」这种只占位的组头。
 */
export function groupTeamsByManageability(teams: readonly Team[]): TeamGroup[] {
  const sortRecent = (rows: Team[]) =>
    [...rows].sort((a, b) => {
      const ta = a.updated_at ? Date.parse(a.updated_at) : Number.NaN
      const tb = b.updated_at ? Date.parse(b.updated_at) : Number.NaN
      const va = Number.isNaN(ta) ? -Infinity : ta
      const vb = Number.isNaN(tb) ? -Infinity : tb
      if (va !== vb) return vb - va
      const byName = (a.name ?? '').localeCompare(b.name ?? '', 'zh-Hans-CN')
      if (byName !== 0) return byName
      return Number(a.id) - Number(b.id)
    })

  const groups: TeamGroup[] = []
  const manageable = sortRecent(teams.filter(canManageTeam))
  if (manageable.length > 0) {
    groups.push({
      key: 'manageable',
      title: '可管理',
      hint: '你能修改团队设置、成员与策略；数据读取仍由各工作区成员角色决定',
      teams: manageable,
    })
  }
  const participating = sortRecent(teams.filter(t => !canManageTeam(t)))
  if (participating.length > 0) {
    groups.push({
      key: 'member',
      title: '仅参与',
      hint: '你是团队成员，可查看团队与其中对你有权限的工作区',
      teams: participating,
    })
  }
  return groups
}

/** 默认工作区角色的中文口径（团队策略 → 人话） */
export function defaultWorkspaceRoleLabel(team: Team): string {
  const role = team.policy?.default_workspace_role ?? 'none'
  if (role === 'none') return '不可见（需显式加入工作区）'
  if (role === 'viewer') return '可查看（只读）'
  return '可编辑'
}

/** 允许模块的中文口径：`null` 表示不限制 */
export function allowedModulesLabel(team: Team): string {
  const allowed = team.policy?.allowed_modules
  if (!allowed || allowed.length === 0) return '不限（按工作区设置）'
  const LABEL: Record<string, string> = { tables: '数据表', documents: '文档', design: '设计' }
  return allowed.map(m => LABEL[m] ?? m).join(' · ')
}

/** 存储配额的中文口径：`null` / 0 表示跟随系统默认 */
export function storageQuotaLabel(team: Team): string {
  const quota = team.policy?.default_storage_quota_bytes
  if (quota == null || quota <= 0) return '跟随系统默认'
  const mb = quota / (1024 * 1024)
  if (mb >= 1024) return `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB`
  return `${Math.round(mb)} MB`
}

/** 成员邀请策略 */
export function memberInviteLabel(team: Team): string {
  return team.policy?.allow_member_invite ? '成员可邀请' : '仅管理员可邀请'
}
