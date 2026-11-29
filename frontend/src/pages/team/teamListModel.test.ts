/** 全部团队列表纯逻辑（需求 0208 C4）—— 搜索 / 筛选 / 分组 / 策略文案.
 *
 * 这些函数承载的是**判定**（谁能管理、默认角色是什么），不是渲染；
 * 抽出来单独测，比在组件里靠 DOM 断言更直接，也更快（进 `pure-tests`）。
 */

import { describe, expect, it } from 'vitest'

import type { Team } from '@/api'
import {
  allowedModulesLabel, canManageTeam, defaultWorkspaceRoleLabel, filterTeamsByRole,
  filterTeamsBySearch, groupTeamsByManageability, memberInviteLabel, storageQuotaLabel,
  teamRoleOptions,
} from './teamListModel'

function team(overrides: Partial<Team> = {}): Team {
  return {
    id: 1,
    name: '研发部',
    slug: 'rd',
    description: '',
    policy: {
      default_workspace_role: 'none',
      allowed_modules: null,
      default_storage_quota_bytes: null,
      allow_member_invite: false,
    },
    created_by_id: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    current_user_role: 'member',
    workspace_count: 0,
    member_count: 0,
    ...overrides,
  } as Team
}

const ownerTeam = team({ id: 1, name: '研发部', slug: 'rd', current_user_role: 'owner' })
const adminTeam = team({ id: 2, name: '市场部', slug: 'mkt', current_user_role: 'admin', updated_at: '2026-02-01T00:00:00Z' })
const memberTeam = team({ id: 3, name: '外部协作', slug: 'partner', current_user_role: 'member', description: '供应商对接' })

describe('canManageTeam', () => {
  it('owner 与 admin 可管理，member 不可', () => {
    expect(canManageTeam(ownerTeam)).toBe(true)
    expect(canManageTeam(adminTeam)).toBe(true)
    expect(canManageTeam(memberTeam)).toBe(false)
  })
})

describe('teamRoleOptions', () => {
  it('四个 chip（全部 / 所有者 / 管理员 / 成员）并带计数', () => {
    const options = teamRoleOptions([ownerTeam, adminTeam, memberTeam])
    expect(options.map(o => o.value)).toEqual(['all', 'owner', 'admin', 'member'])
    expect(options.find(o => o.value === 'all')?.count).toBe(3)
    expect(options.find(o => o.value === 'owner')?.count).toBe(1)
    expect(options.find(o => o.value === 'admin')?.count).toBe(1)
    expect(options.find(o => o.value === 'member')?.count).toBe(1)
  })

  it('空列表时计数全为 0（不抛错）', () => {
    expect(teamRoleOptions([]).every(o => o.count === 0)).toBe(true)
  })
})

describe('filterTeamsByRole', () => {
  const all = [ownerTeam, adminTeam, memberTeam]

  it('all 原样返回（且是新数组，调用方可安全排序）', () => {
    const result = filterTeamsByRole(all, 'all')
    expect(result).toEqual(all)
    expect(result).not.toBe(all)
  })

  it('按具体角色收窄', () => {
    expect(filterTeamsByRole(all, 'owner').map(t => t.id)).toEqual([1])
    expect(filterTeamsByRole(all, 'admin').map(t => t.id)).toEqual([2])
    expect(filterTeamsByRole(all, 'member').map(t => t.id)).toEqual([3])
  })
})

describe('filterTeamsBySearch', () => {
  const all = [ownerTeam, adminTeam, memberTeam]

  it('空查询原样返回', () => {
    expect(filterTeamsBySearch(all, '  ')).toEqual(all)
  })

  it('命中名称（大小写不敏感）', () => {
    expect(filterTeamsBySearch(all, '研发').map(t => t.id)).toEqual([1])
    expect(filterTeamsBySearch([team({ id: 9, name: 'R&D' })], 'r&d').map(t => t.id)).toEqual([9])
  })

  it('命中描述与 slug', () => {
    expect(filterTeamsBySearch(all, '供应商').map(t => t.id)).toEqual([3])
    expect(filterTeamsBySearch(all, 'rd').map(t => t.id)).toEqual([1])
  })

  it('无命中返回空数组', () => {
    expect(filterTeamsBySearch(all, '不存在的团队')).toEqual([])
  })
})

describe('groupTeamsByManageability', () => {
  it('可管理组在前、仅参与组在后；空组不返回', () => {
    const groups = groupTeamsByManageability([memberTeam, ownerTeam, adminTeam])
    expect(groups.map(g => g.key)).toEqual(['manageable', 'member'])
    expect(groups[0]!.teams.map(t => t.id).sort()).toEqual([1, 2])
    expect(groups[1]!.teams.map(t => t.id)).toEqual([3])
  })

  it('只有 member 团队时不出现「可管理」空组', () => {
    const groups = groupTeamsByManageability([memberTeam])
    expect(groups.map(g => g.key)).toEqual(['member'])
  })

  it('只有可管理团队时不出现「仅参与」空组', () => {
    const groups = groupTeamsByManageability([ownerTeam])
    expect(groups.map(g => g.key)).toEqual(['manageable'])
  })

  it('组内按 updated_at 倒序（最近有活动的靠前）', () => {
    const older = team({ id: 1, name: 'A', current_user_role: 'owner', updated_at: '2026-01-01T00:00:00Z' })
    const newer = team({ id: 2, name: 'B', current_user_role: 'owner', updated_at: '2026-05-01T00:00:00Z' })
    const groups = groupTeamsByManageability([older, newer])
    expect(groups[0]!.teams.map(t => t.id)).toEqual([2, 1])
  })

  it('updated_at 缺失时垫底，同值按名称稳定排序', () => {
    const noDate = team({ id: 1, name: 'B部', current_user_role: 'owner', updated_at: undefined as never })
    const withDate = team({ id: 2, name: 'A部', current_user_role: 'owner', updated_at: '2026-01-01T00:00:00Z' })
    const sameA = team({ id: 3, name: 'C部', current_user_role: 'owner', updated_at: '2026-01-01T00:00:00Z' })
    const groups = groupTeamsByManageability([noDate, withDate, sameA])
    // 有日期的两个按名称 A → C，无日期的 B 垫底
    expect(groups[0]!.teams.map(t => t.name)).toEqual(['A部', 'C部', 'B部'])
  })

  it('空列表返回空分组', () => {
    expect(groupTeamsByManageability([])).toEqual([])
  })
})

describe('策略文案（团队策略 → 人话）', () => {
  it('默认工作区角色三档', () => {
    expect(defaultWorkspaceRoleLabel(team({ policy: { ...team().policy, default_workspace_role: 'none' } })))
      .toBe('不可见（需显式加入工作区）')
    expect(defaultWorkspaceRoleLabel(team({ policy: { ...team().policy, default_workspace_role: 'viewer' } })))
      .toBe('可查看（只读）')
    expect(defaultWorkspaceRoleLabel(team({ policy: { ...team().policy, default_workspace_role: 'editor' } })))
      .toBe('可编辑')
  })

  it('允许模块：null / 空数组 = 不限', () => {
    expect(allowedModulesLabel(team({ policy: { ...team().policy, allowed_modules: null } }))).toBe('不限（按工作区设置）')
    expect(allowedModulesLabel(team({ policy: { ...team().policy, allowed_modules: [] } }))).toBe('不限（按工作区设置）')
    expect(allowedModulesLabel(team({ policy: { ...team().policy, allowed_modules: ['tables', 'documents'] } })))
      .toBe('数据表 · 文档')
  })

  it('存储配额：null / 0 = 跟随系统默认，MB / GB 分别格式化', () => {
    expect(storageQuotaLabel(team({ policy: { ...team().policy, default_storage_quota_bytes: null } }))).toBe('跟随系统默认')
    expect(storageQuotaLabel(team({ policy: { ...team().policy, default_storage_quota_bytes: 0 } }))).toBe('跟随系统默认')
    expect(storageQuotaLabel(team({ policy: { ...team().policy, default_storage_quota_bytes: 512 * 1024 * 1024 } })))
      .toBe('512 MB')
    expect(storageQuotaLabel(team({ policy: { ...team().policy, default_storage_quota_bytes: 2 * 1024 * 1024 * 1024 } })))
      .toBe('2 GB')
    expect(storageQuotaLabel(team({ policy: { ...team().policy, default_storage_quota_bytes: 1536 * 1024 * 1024 } })))
      .toBe('1.5 GB')
  })

  it('成员邀请策略两档', () => {
    expect(memberInviteLabel(team({ policy: { ...team().policy, allow_member_invite: true } }))).toBe('成员可邀请')
    expect(memberInviteLabel(team({ policy: { ...team().policy, allow_member_invite: false } }))).toBe('仅管理员可邀请')
  })
})
