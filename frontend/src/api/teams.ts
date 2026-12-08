/** 团队 API — /api/v1/teams/*（ADR 0153 P1） */

import api from './client'
import type {
  Team, TeamCreate, TeamImportCandidate, TeamImportPreview, TeamImportResult, TeamMember, TeamUpdate, TeamWorkspace,
} from './types'

export const teamApi = {
  list: () => api.get<Team[]>('/v1/teams').then(r => r.data),
  create: (data: TeamCreate) => api.post<Team>('/v1/teams', data).then(r => r.data),
  get: (tid: number | string) => api.get<Team>(`/v1/teams/${tid}`).then(r => r.data),
  update: (tid: number | string, data: TeamUpdate) =>
    api.patch<Team>(`/v1/teams/${tid}`, data).then(r => r.data),
  remove: (tid: number | string) => api.delete(`/v1/teams/${tid}`).then(r => r.data),
  members: (tid: number | string) =>
    api.get<TeamMember[]>(`/v1/teams/${tid}/members`).then(r => r.data),
  addMember: (tid: number | string, username: string, role: string) =>
    api.post<TeamMember>(`/v1/teams/${tid}/members`, { username, role }).then(r => r.data),
  updateMember: (tid: number | string, memberId: number | string, role: string) =>
    api.patch<TeamMember>(`/v1/teams/${tid}/members/${memberId}`, { role }).then(r => r.data),
  removeMember: (tid: number | string, memberId: number | string) =>
    api.delete(`/v1/teams/${tid}/members/${memberId}`).then(r => r.data),
  /** 团队内跨工作区检索（只返回用户可读工作区，ADR 0153 P2） */
  search: (tid: number | string, q: string, limit = 10) =>
    api.get<{
      query: string
      documents: Array<{ id: number; title: string; workspace_id: number; workspace_name: string }>
      tables: Array<{ id: number; name: string; workspace_id: number; workspace_name: string }>
      rows: Array<{ table_name: string; title: string; row_id: number; workspace_id: number; workspace_name: string }>
    }>(`/v1/teams/${tid}/search`, { params: { q, limit } }).then(r => r.data),
  /** 团队下的工作区平铺列表（无树：C1） */
  workspaces: (tid: number | string) =>
    api.get<TeamWorkspace[]>(`/v1/teams/${tid}/workspaces`).then(r => r.data),
  /** 迁入候选：本人为 owner 且不属于该团队的工作区（ADR 0239 C3） */
  importCandidates: (tid: number | string, q = '') =>
    api.get<TeamImportCandidate[]>(`/v1/teams/${tid}/imports/candidates`, { params: q ? { q } : undefined })
      .then(r => r.data),
  /** 迁入预检（只读）：权限 / 模块拦截 / 迁入后团队成员可见范围（C7） */
  importPreview: (tid: number | string, wid: number | string) =>
    api.get<TeamImportPreview>(`/v1/teams/${tid}/imports/preview`, { params: { workspace_id: wid } })
      .then(r => r.data),
  /** 把既有工作区迁入本团队（ADR 0239 P0；双条件授权 I3） */
  importWorkspace: (tid: number | string, wid: number | string) =>
    api.post<TeamImportResult>(`/v1/teams/${tid}/imports/workspaces`, { workspace_id: wid }).then(r => r.data),
}

export default teamApi
